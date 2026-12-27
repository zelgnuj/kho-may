import { useSyncExternalStore } from 'react';
import { liveQuery } from 'dexie';
import type { Session } from '@supabase/supabase-js';
import { ensureCover, db, type SyncMeta, type Camera, type Photo, type PricePoint, type Roll, type ServiceEntry, type WishItem } from '../db';
import { linkClient, supabase } from './supabase';
import { forgetThumb } from './thumbCache';
import { isMergeKind, mergeRecord, sameRecord, type MergeKind } from './merge';
import { tx } from './i18n';

/* ======================================================================
 * Đồng bộ local-first với Supabase
 *
 * - Dữ liệu chính vẫn nằm trong IndexedDB trên máy; app chạy được khi mất mạng.
 * - Mỗi bản ghi có "phiên bản" (thời điểm sửa). syncMeta nhớ phiên bản đã đồng bộ.
 * - Mỗi lần đồng bộ: KÉO thay đổi mới từ máy chủ trước, rồi ĐẨY những gì khác syncMeta.
 * - Bản ghi có trong syncMeta mà không còn trên máy → đã bị xoá → gửi "bia mộ".
 * - Hai thiết bị cùng sửa một máy / wishlist / cuộn film: gộp từng ô (merge.ts), cùng một ô thì bản sửa sau thắng.
 *   Một bên xoá, một bên sửa: bản sau thắng.
 * - Bản đẩy lên luôn mang thời điểm lớn hơn bản đã thấy trên máy chủ, kể cả khi đồng hồ điện thoại chạy chậm.
 * - Ảnh: tệp lưu ở Storage (photos/{user}/{id}), bản ghi chỉ chứa thông tin.
 *   Tệp tải hụt được ghi vào syncMissedPhotos và thử lại ở các lần đồng bộ sau.
 * ====================================================================== */

type Kind = 'camera' | 'price' | 'service' | 'photo' | 'wish' | 'roll' | 'setting';

/** Cài đặt được đồng bộ giữa các thiết bị (mã bí mật & bộ đệm thì không) */
const SYNCED_SETTINGS = ['ownerName', 'accent', 'defaultView', 'rates', 'autoPrice', 'autoPriceDays', 'autoBudget', 'monthlyQuota', 'contribName', 'backupEvery', 'displayCurrency', 'cardPrice'];

interface RemoteRow { kind: Kind; id: string; data: unknown; updated_at: number; deleted: boolean; server_ts: string }

const hash = (v: unknown) => {
  const s = JSON.stringify(v) ?? '';
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return String(h >>> 0);
};

/* ---------- Trạng thái ---------- */

export interface SyncState { session: Session | null; ready: boolean; running: boolean; lastAt: number | null; error: string | null; detail: string }
let state: SyncState = { session: null, ready: false, running: false, lastAt: null, error: null, detail: '' };
const listeners = new Set<() => void>();
const emit = (p: Partial<SyncState>) => { state = { ...state, ...p }; listeners.forEach((l) => l()); };
export function useSync() {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => state);
}
export const syncState = () => state;

/* ---------- Đọc dữ liệu trên máy theo từng loại ---------- */

interface Local { id: string; ver: string; updated_at: number; data: unknown; deleted: boolean }

async function localRows(kind: Kind): Promise<Local[]> {
  switch (kind) {
    case 'camera': return (await db.cameras.toArray()).map((c) => ({ id: c.id, ver: String(c.updatedAt), updated_at: c.updatedAt, data: c, deleted: !!c.deletedAt }));
    case 'wish': return (await db.wishlist.toArray()).map((w) => ({ id: w.id, ver: String(w.updatedAt), updated_at: w.updatedAt, data: w, deleted: !!w.deletedAt }));
    case 'roll': return (await db.rolls.toArray()).map((r) => ({ id: r.id, ver: String(r.updatedAt), updated_at: r.updatedAt, data: r, deleted: !!r.deletedAt }));
    case 'price': return (await db.prices.toArray()).map((p) => ({ id: p.id, ver: String(p.date), updated_at: p.date, data: p, deleted: false }));
    case 'service': return (await db.service.toArray()).map((s) => ({ id: s.id, ver: String(s.createdAt), updated_at: s.createdAt, data: s, deleted: false }));
    case 'photo': {
      // không đọc blob ở đây cho nhẹ; chỉ khoá + thời điểm
      const rows: Local[] = [];
      await db.photos.each((p) => { rows.push({ id: p.id, ver: String(p.createdAt), updated_at: p.createdAt, data: { id: p.id, cameraId: p.cameraId, createdAt: p.createdAt, type: p.blob?.type || 'image/jpeg' }, deleted: false }); });
      return rows;
    }
    case 'setting': {
      const all = await db.settings.where('key').anyOf(SYNCED_SETTINGS).toArray();
      return all.map((s) => ({ id: s.key, ver: hash(s.value), updated_at: 0, data: { value: s.value }, deleted: false }));
    }
  }
}

/** Một bản ghi trên máy theo id (dùng khi áp dữ liệu kéo về) */
async function localOne(kind: Kind, id: string): Promise<Local | undefined> {
  switch (kind) {
    case 'camera': { const c = await db.cameras.get(id); return c && { id, ver: String(c.updatedAt), updated_at: c.updatedAt, data: c, deleted: !!c.deletedAt }; }
    case 'wish': { const w = await db.wishlist.get(id); return w && { id, ver: String(w.updatedAt), updated_at: w.updatedAt, data: w, deleted: !!w.deletedAt }; }
    case 'roll': { const r = await db.rolls.get(id); return r && { id, ver: String(r.updatedAt), updated_at: r.updatedAt, data: r, deleted: !!r.deletedAt }; }
    case 'price': { const p = await db.prices.get(id); return p && { id, ver: String(p.date), updated_at: p.date, data: p, deleted: false }; }
    case 'service': { const v = await db.service.get(id); return v && { id, ver: String(v.createdAt), updated_at: v.createdAt, data: v, deleted: false }; }
    case 'photo': { const n = await db.photos.where('id').equals(id).count(); if (!n) return undefined; const p = (await db.photos.get(id))!; return { id, ver: String(p.createdAt), updated_at: p.createdAt, data: { cameraId: p.cameraId }, deleted: false }; }
    case 'setting': { const st = await db.settings.get(id); return st && { id, ver: hash(st.value), updated_at: 0, data: { value: st.value }, deleted: false }; }
  }
}

const KINDS: Kind[] = ['setting', 'camera', 'wish', 'roll', 'price', 'service', 'photo'];

/* ---------- Ảnh tải hụt ---------- */

/** Mốc đồng bộ vẫn nhích qua ảnh tải lỗi (để không kẹt cả hàng), nên phải nhớ riêng những ảnh còn thiếu. */
type PhotoRow = Pick<RemoteRow, 'id' | 'data' | 'updated_at'>;
interface MissedPhoto extends PhotoRow { tries: number; next: number }
/** checked: đã dò đủ một lượt xem máy còn thiếu ảnh nào (bản app cũ bỏ qua ảnh lỗi mà không ghi lại) */
interface MissedPhotos { checked: boolean; items: MissedPhoto[] }
export const MISSED_PHOTOS = 'syncMissedPhotos';

const readMissed = async () => ((await db.settings.get(MISSED_PHOTOS))?.value as MissedPhotos | undefined) ?? { checked: false, items: [] };
const saveMissed = (value: MissedPhotos) => db.settings.put({ key: MISSED_PHOTOS, value });

/** Đồng bộ tự động: thử lại sau 1, 2, 4… phút, tối đa 1 ngày (tệp có thể không còn trên máy chủ) */
const retryDelay = (tries: number) => Math.min(86400000, 60000 * 2 ** (tries - 1));
/** Bấm "Đồng bộ ngay" hoặc vừa có mạng lại: thử hết, không chờ */
let retryAllPhotos = false;

async function downloadPhoto(uid: string, r: PhotoRow): Promise<boolean> {
  const d = r.data as { id: string; cameraId: string; createdAt: number; type?: string };
  let blob: Blob | null = null;
  try { blob = (await supabase.storage.from('photos').download(`${uid}/${d.id}`)).data; } catch { /* đứt mạng giữa chừng */ }
  if (!blob) return false;
  await db.photos.put({ id: d.id, cameraId: d.cameraId, createdAt: d.createdAt, blob: blob.type ? blob : new Blob([blob], { type: d.type || 'image/jpeg' }) } as Photo);
  await db.syncMeta.put({ kind: 'photo', id: r.id, ver: String(r.updated_at) });
  return true;
}

/** Đã có trên máy, hoặc vừa xoá trên máy mà chưa kịp báo máy chủ (còn syncMeta) → không tải lại */
const photoKnown = async (id: string) => !!(await db.photos.where('id').equals(id).count()) || !!(await db.syncMeta.get(['photo', id]));

/** Dò một lượt mọi ảnh trên tài khoản, trả về những ảnh máy này chưa có */
async function findMissingPhotos(skip: Set<string>): Promise<MissedPhoto[]> {
  const out: MissedPhoto[] = [];
  const PAGE = 500;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('records').select('id,data,updated_at')
      .eq('kind', 'photo').eq('deleted', false).order('id', { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as PhotoRow[];
    for (const r of rows) if (!skip.has(r.id) && !(await photoKnown(r.id))) out.push({ ...r, tries: 0, next: 0 });
    if (rows.length < PAGE) return out;
  }
}

async function retryMissedPhotos(uid: string) {
  const missed = await readMissed();
  let items = missed.items;
  if (!missed.checked) {
    // máy mới (chưa có mốc) sẽ kéo lại từ đầu nên không cần dò
    if (await db.settings.get('syncCursor')) items = [...items, ...await findMissingPhotos(new Set(items.map((x) => x.id)))];
    await saveMissed({ checked: true, items });
  }
  const all = retryAllPhotos;
  retryAllPhotos = false;
  if (!items.length) return;
  const left: MissedPhoto[] = [];
  for (const it of items) {
    if (!all && it.next > Date.now()) { left.push(it); continue; }
    if (await photoKnown(it.id) || await downloadPhoto(uid, it)) continue;
    const tries = it.tries + 1;
    left.push({ ...it, tries, next: Date.now() + retryDelay(tries) });
  }
  await saveMissed({ checked: true, items: left });
}

/* ---------- Kéo ---------- */

async function pull(uid: string) {
  const cursorRow = await db.settings.get('syncCursor');
  let cursor = (cursorRow?.value as string | undefined) ?? '1970-01-01T00:00:00Z';
  // lùi 2 phút để không lỡ các dòng được ghi đồng thời
  const since = new Date(new Date(cursor).getTime() - 120000).toISOString();
  let from = 0;
  const PAGE = 500;
  let applied = 0;
  const missed = new Map<string, MissedPhoto>();
  const seenPhotos = new Set<string>();
  for (;;) {
    const { data, error } = await supabase.from('records').select('kind,id,data,updated_at,deleted,server_ts')
      .gt('server_ts', since).order('server_ts', { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as RemoteRow[];
    for (const r of rows) {
      const res = await applyRemote(uid, r);
      if (r.kind === 'photo') {
        seenPhotos.add(r.id);
        if (res === 'missed') missed.set(r.id, { id: r.id, data: r.data, updated_at: r.updated_at, tries: 1, next: Date.now() + retryDelay(1) });
      }
      if (res === true) applied++;
      if (r.server_ts > cursor) cursor = r.server_ts;
    }
    if (rows.length < PAGE) break;
    from += PAGE;
    emit({ detail: tx("Đang tải về… {0}", from) });
  }
  // ghi ảnh hụt TRƯỚC khi nhích mốc: app bị tắt giữa chừng cũng không quên ảnh nào
  if (seenPhotos.size) {
    const cur = await readMissed();
    const old = new Map(cur.items.map((x) => [x.id, x]));
    // ảnh vừa thấy lại: đã tải được / đã bị xoá thì bỏ khỏi danh sách; vẫn hụt thì giữ số lần đã thử
    const items = cur.items.filter((x) => !seenPhotos.has(x.id));
    for (const m of missed.values()) items.push(old.get(m.id) ?? m);
    await saveMissed({ ...cur, items });
  }
  await db.settings.put({ key: 'syncCursor', value: cursor });
  return applied;
}

/** Áp một bản ghi từ máy chủ nếu nó mới hơn bản trên máy. Trả về true nếu có thay đổi, 'missed' nếu chưa tải được tệp ảnh. */
async function applyRemote(uid: string, r: RemoteRow): Promise<boolean | 'missed'> {
  const metaKey: [string, string] = [r.kind, r.id];
  const meta = await db.syncMeta.get(metaKey);
  const local = await localOne(r.kind, r.id);

  if (r.kind === 'setting') {
    const value = (r.data as { value: unknown }).value;
    // máy này đã sửa cài đặt sau lần đồng bộ trước → giữ bản trên máy (sẽ được đẩy lên)
    if (local && meta && local.ver !== meta.ver) { await db.syncMeta.put({ ...meta, at: r.updated_at }); return false; }
    const changed = local?.ver !== hash(value);
    if (changed) await db.settings.put({ key: r.id, value });
    await db.syncMeta.put({ kind: r.kind, id: r.id, ver: hash(value), at: r.updated_at });
    return changed;
  }

  // máy này đã xoá bản ghi (chưa kịp gửi bia mộ) và máy chủ không có bản mới hơn → giữ trạng thái đã xoá
  if (!local && meta && r.updated_at <= Number(meta.ver)) return false;

  if (r.deleted) {
    // bia mộ: xoá trên máy nếu máy chưa sửa sau thời điểm xoá
    if (local && local.updated_at > r.updated_at) return false;
    if (local) await tableFor(r.kind).delete(r.id);
    if (r.kind === 'photo' && local) {
      const cameraId = (local.data as { cameraId?: string } | null)?.cameraId ?? (r.data as { cameraId?: string })?.cameraId;
      await db.thumbs.delete(r.id); await db.cutouts.delete(r.id); forgetThumb(r.id);
      if (cameraId) await ensureCover(cameraId);
    }
    await db.syncMeta.delete(metaKey);
    return !!local;
  }
  if (isMergeKind(r.kind)) return applyRecord(r.kind, r);
  if (local && local.updated_at >= r.updated_at) {
    if (!meta && local.updated_at === r.updated_at) await db.syncMeta.put({ kind: r.kind, id: r.id, ver: local.ver });
    return false;
  }
  if (r.kind === 'photo') return (await downloadPhoto(uid, r)) || 'missed';
  await tableFor(r.kind).put(r.data as never);
  await db.syncMeta.put({ kind: r.kind, id: r.id, ver: String(r.updated_at) });
  return true;
}

/** Máy / wishlist / cuộn film từ máy chủ. Đọc và ghi trong một giao dịch để không đè lên chỗ người dùng vừa sửa. */
async function applyRecord(kind: MergeKind, r: RemoteRow): Promise<boolean> {
  const table = tableFor(kind);
  const remote = r.data as Camera;
  return db.transaction('rw', table, db.syncMeta, async () => {
    const local = await localOne(kind, r.id);
    const meta = await db.syncMeta.get([kind, r.id]);
    const synced: SyncMeta = { kind, id: r.id, ver: String(r.updated_at), base: remote };
    const edited = !!local && !!meta && local.ver !== meta.ver;
    // máy chủ không có gì mới; bản sửa trên máy sẽ được đẩy lên
    if (edited && r.updated_at <= Number(meta.ver)) return false;
    if (edited && meta.base && !local.deleted) {
      const merged = mergeRecord(kind, meta.base, local.data as Camera, remote);
      // gộp xong giống hệt máy chủ thì thôi, khác thì đánh dấu mới hơn cả hai để đẩy lên
      const updatedAt = sameRecord(merged, remote) ? r.updated_at : Math.max(local.updated_at, r.updated_at) + 1;
      await table.put({ ...merged, updatedAt });
      await db.syncMeta.put(synced);
      return true;
    }
    if (local && local.updated_at >= r.updated_at) {
      if (!meta && local.updated_at === r.updated_at) await db.syncMeta.put(synced);
      return false;
    }
    await table.put(remote);
    await db.syncMeta.put(synced);
    return true;
  });
}

function tableFor(kind: Kind) {
  switch (kind) {
    case 'camera': return db.cameras as unknown as typeof db.cameras;
    case 'wish': return db.wishlist as unknown as typeof db.cameras;
    case 'roll': return db.rolls as unknown as typeof db.cameras;
    case 'price': return db.prices as unknown as typeof db.cameras;
    case 'service': return db.service as unknown as typeof db.cameras;
    case 'photo': return db.photos as unknown as typeof db.cameras;
    default: throw new Error(kind);
  }
}

/* ---------- Đẩy ---------- */

/** Đồng hồ máy chạy chậm: bản sửa mang giờ cũ hơn bản trên máy chủ nên sẽ bị từ chối → nâng lên cho mới hơn */
async function bumpVersion(kind: MergeKind, r: Local, updatedAt: number) {
  await tableFor(kind).where('id').equals(r.id).and((x) => x.updatedAt === r.updated_at).modify({ updatedAt });
  r.data = { ...(r.data as object), updatedAt };
  r.updated_at = updatedAt;
  r.ver = String(updatedAt);
}

/**
 * Máy chủ từ chối vài dòng: thiết bị khác vừa ghi bản mới hơn sau lúc máy này kéo về → lấy bản đó gộp vào.
 * Dòng đã bị xoá trên máy chủ (vd. khôi phục sao lưu một máy đã xoá) thì để yên trên máy này.
 */
async function takeNewer(kind: MergeKind, sent: Map<string, number>): Promise<Set<string>> {
  const refused = new Set<string>();
  const ids = [...sent.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from('records').select('kind,id,data,updated_at,deleted,server_ts').eq('kind', kind).in('id', ids.slice(i, i + 100));
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as RemoteRow[]) {
      if (r.deleted || r.updated_at <= (sent.get(r.id) ?? Infinity)) continue;
      refused.add(r.id);
      await applyRecord(kind, r);
    }
  }
  return refused;
}

async function push(uid: string) {
  let pushed = 0;
  for (const kind of KINDS) {
    const rows = await localRows(kind);
    const metas = new Map((await db.syncMeta.where('kind').equals(kind).toArray()).map((m) => [m.id, m]));
    const out: { row: { kind: Kind; id: string; data: unknown; updated_at: number; deleted: boolean }; meta: SyncMeta | null }[] = [];
    const missingBase: SyncMeta[] = [];
    const now = Date.now();
    for (const r of rows) {
      const m = metas.get(r.id);
      metas.delete(r.id);
      if (m?.ver === r.ver) {
        // đồng bộ từ bản app cũ (chưa lưu bản gốc): ghi lại để lần sau gộp được
        if (isMergeKind(kind) && !m.base && !r.deleted) missingBase.push({ ...m, base: r.data as object });
        continue;
      }
      if (isMergeKind(kind) && m && r.updated_at <= Number(m.ver)) await bumpVersion(kind, r, Number(m.ver) + 1);
      const updated = kind === 'setting' ? Math.max(now, (m?.at ?? 0) + 1) : r.updated_at;
      if (kind === 'photo') {
        const p = await db.photos.get(r.id);
        if (!p?.blob) continue;
        const { error } = await supabase.storage.from('photos').upload(`${uid}/${r.id}`, p.blob, { upsert: true, contentType: p.blob.type || 'image/jpeg' });
        if (error && !/exists/i.test(error.message)) throw new Error(tx("Tải ảnh lên: {0}", error.message));
      }
      out.push({
        row: { kind, id: r.id, data: r.data, updated_at: updated, deleted: r.deleted },
        meta: { kind, id: r.id, ver: r.ver, ...(isMergeKind(kind) ? { base: r.data as object } : {}), ...(kind === 'setting' ? { at: updated } : {}) }
      });
    }
    // còn trong syncMeta nhưng không còn trên máy → đã xoá
    for (const m of metas.values()) {
      out.push({ row: { kind, id: m.id, data: {}, updated_at: Math.max(now, kind === 'setting' ? 0 : (Number(m.ver) || 0) + 1), deleted: true }, meta: null });
      if (kind === 'photo') await supabase.storage.from('photos').remove([`${uid}/${m.id}`]);
    }
    for (let i = 0; i < out.length; i += 200) {
      const chunk = out.slice(i, i + 200);
      const { data: accepted, error } = await supabase.rpc('sync_push', { rows: chunk.map((x) => x.row) });
      if (error) throw new Error(error.message);
      const refused = isMergeKind(kind) && typeof accepted === 'number' && accepted < chunk.length
        ? await takeNewer(kind, new Map(chunk.map((x) => [x.row.id, x.row.updated_at]))) : new Set<string>();
      if (refused.size) pending = true; // vừa gộp xong, đồng bộ thêm lượt nữa để đẩy bản gộp
      await db.syncMeta.bulkPut(chunk.flatMap((x) => (x.meta && !refused.has(x.row.id) ? [x.meta] : [])));
      await db.syncMeta.bulkDelete(chunk.flatMap((x) => (x.meta ? [] : [[kind, x.row.id] as [string, string]])));
      emit({ detail: tx("Đang tải lên… {0}", pushed + i + chunk.length) });
    }
    pushed += out.length;
    if (missingBase.length) await db.syncMeta.bulkPut(missingBase);
  }
  return pushed;
}

/* ---------- Điều phối ---------- */

let pending = false;
let blocked = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function syncNow(opts: { manual?: boolean } = {}): Promise<void> {
  if (opts.manual) retryAllPhotos = true;
  const session = state.session;
  if (!session || !navigator.onLine || blocked) return;
  if (state.running) { pending = true; return; }
  emit({ running: true, error: null, detail: '' });
  try {
    const uid = session.user.id;
    const owner = (await db.settings.get('syncUser'))?.value;
    if (owner && owner !== uid) {
      // Dữ liệu trên máy thuộc tài khoản khác (đã lưu trên tài khoản đó) → dọn sạch rồi tải dữ liệu của tài khoản này.
      // Chỉ dữ liệu CHƯA từng gắn với tài khoản nào (dùng app trước khi đăng nhập) mới được đưa lên tài khoản mới.
      await clearAccountData();
    }
    await db.settings.put({ key: 'syncUser', value: uid });
    await retryMissedPhotos(uid);
    await pull(uid);
    await push(uid);
    emit({ lastAt: Date.now(), detail: '' });
    await db.settings.put({ key: 'syncLastAt', value: Date.now() });
  } catch (e) {
    emit({ error: e instanceof Error ? e.message : tx("Lỗi đồng bộ") });
  } finally {
    emit({ running: false });
    if (pending) { pending = false; setTimeout(() => { syncNow(); }, 500); }
  }
}

let debounce: number | undefined;
export function scheduleSync(ms = 4000) {
  if (!state.session) return;
  window.clearTimeout(debounce);
  debounce = window.setTimeout(() => { syncNow(); }, ms);
}

/** Phiên đăng nhập lưu sẵn trên máy (dùng khi máy chủ chưa trả lời, để không bị đẩy ra màn đăng nhập) */
function storedSession(): Session | null {
  try {
    const v = JSON.parse(localStorage.getItem('camera-cabinet-auth') || 'null');
    const s = v?.currentSession ?? v;
    if (s?.access_token && s?.user) return s as Session;
  } catch { /* bỏ qua */ }
  return null;
}

/** Có lỗi gì lúc khởi động đồng bộ thì vẫn cho app hiện ra */
export function syncReady() { if (!state.ready) emit({ ready: true }); }

/** Gọi một lần khi mở app */
export async function startSync() {
  const last = (await db.settings.get('syncLastAt'))?.value as number | undefined;
  emit({ lastAt: last ?? null });
  // Máy chủ chậm/tạm dừng/mất mạng: không bắt app chờ. Dữ liệu nằm trên máy, mở ngay; đồng bộ chạy sau.
  let session: Session | null = null;
  try {
    const res = await Promise.race([
      supabase.auth.getSession(),
      new Promise<null>((r) => setTimeout(() => r(null), 2500))
    ]);
    session = res ? res.data.session : storedSession();
  } catch { session = storedSession(); }
  emit({ session, ready: true });
  supabase.auth.onAuthStateChange((event, s) => {
    emit({ session: s });
    if (event === 'SIGNED_IN') syncNow();
  });
  if (session) syncNow();

  // dữ liệu trên máy đổi → đồng bộ sau vài giây (bỏ qua thay đổi do chính bộ đồng bộ ghi)
  let first = true;
  liveQuery(async () => {
    const [c, w, r, p, s, ph, st] = await Promise.all([
      db.cameras.toArray(), db.wishlist.toArray(), db.rolls.toArray(), db.prices.count(), db.service.count(), db.photos.count(),
      db.settings.where('key').anyOf(SYNCED_SETTINGS).toArray()
    ]);
    const mx = (xs: { updatedAt: number }[]) => xs.reduce((m, x) => Math.max(m, x.updatedAt ?? 0), 0);
    return `${c.length}:${mx(c)}:${w.length}:${mx(w)}:${r.length}:${mx(r)}:${p}:${s}:${ph}:${hash(st)}`;
  }).subscribe(() => {
    if (first) { first = false; return; }
    if (!state.running) scheduleSync();
  });

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleSync(800); });
  window.addEventListener('online', () => { retryAllPhotos = true; scheduleSync(800); });
  window.setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 5 * 60 * 1000);
}

/* ---------- Đăng nhập bằng email + mật khẩu ---------- */

const SITE = typeof window !== 'undefined' ? window.location.origin : 'https://kho-may.vercel.app';

/** Lỗi không tới được máy chủ: Safari "Load failed", Chrome "Failed to fetch", Firefox "NetworkError", hoặc máy chủ tạm dừng (5xx) */
export function isNetworkError(msg: string) {
  return /load failed|failed to fetch|networkerror|network request failed|fetch failed|timed? ?out|^\{\}$|upstream|5\d\d|service unavailable/i.test(msg);
}
export const NETWORK_MSG = () => tx("Không kết nối được máy chủ đồng bộ (có thể máy chủ đang tạm nghỉ hoặc mạng chập chờn). Dữ liệu trên máy vẫn an toàn — thử lại sau ít phút.");

function authError(msg: string): Error {
  if (!msg || isNetworkError(msg)) return new Error(NETWORK_MSG());
  if (/invalid login credentials/i.test(msg)) return new Error(tx("Sai email hoặc mật khẩu"));
  if (/email not confirmed/i.test(msg)) return new Error(tx("Email chưa được xác nhận. Mở thư Camera Cabinet gửi, bấm link, rồi đăng nhập lại. Không thấy thư thì tìm trong Thư rác (Spam)."));
  if (/already registered|already exists/i.test(msg)) return new Error(tx("Email này đã có tài khoản — chuyển sang Đăng nhập"));
  if (/different from the old/i.test(msg)) return new Error(tx("Mật khẩu mới phải khác mật khẩu cũ"));
  if (/password should be|at least 6/i.test(msg)) return new Error(tx("Mật khẩu cần ít nhất 6 ký tự"));
  if (/not authorized|error sending/i.test(msg)) return new Error(tx("Chưa gửi được thư tới email này. Kiểm tra lại địa chỉ, hoặc thử lại sau ít phút."));
  if (/rate|seconds|too many/i.test(msg)) return new Error(tx("Thao tác hơi nhiều — đợi một chút rồi thử lại"));
  return new Error(msg);
}

/** Tạo tài khoản. Trả về true nếu cần xác nhận email trước khi đăng nhập. */
export async function signUp(email: string, password: string): Promise<boolean> {
  const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: `${SITE}/xac-nhan` } });
  if (error) throw authError(error.message);
  // Supabase trả user không có identities khi email đã tồn tại (để không lộ thông tin)
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw authError('already registered');
  return !data.session;
}

export async function signIn(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw authError(error.message);
}

export async function sendReset(email: string) {
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${SITE}/dat-lai-mat-khau` });
  if (error) throw authError(error.message);
}

/**
 * Link trong email có hai dạng:
 * - ?token_hash=… (mẫu thư của app, supabase/email): chỉ xác thực khi người dùng bấm nút trên trang. Dịch vụ email hay
 *   điện thoại mở link để quét / xem trước thì mã vẫn còn dùng được.
 * - #access_token=… hoặc #error=… (mẫu mặc định của Supabase): máy chủ đã xác thực ngay lúc mở link.
 */
export type EmailLink = { token_hash: string } | { access_token: string; refresh_token: string };

/** Đọc link trong email. Không đụng tới phiên đang đăng nhập. */
export function readEmailLink(): { link: EmailLink | null; failed: boolean } {
  const h = new URLSearchParams(window.location.hash.slice(1));
  const q = new URLSearchParams(window.location.search);
  if (h.get('error_description') || q.get('error_description')) return { link: null, failed: true };
  const token_hash = q.get('token_hash');
  if (token_hash) return { link: { token_hash }, failed: false };
  const access_token = h.get('access_token');
  const refresh_token = h.get('refresh_token');
  if (!access_token || !refresh_token) return { link: null, failed: false };
  forgetEmailLink();
  return { link: { access_token, refresh_token }, failed: false };
}

/** Gỡ mã khỏi thanh địa chỉ */
const forgetEmailLink = () => history.replaceState(null, '', window.location.pathname);

export const badLink = (kind: 'confirm' | 'reset') => new Error(kind === 'reset'
  ? tx("Link đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Gửi lại link từ app.")
  : tx("Link này đã dùng rồi hoặc đã hết hạn. Nếu bạn vừa bấm link trước đó thì email đã được xác nhận: quay lại app và đăng nhập. App vẫn báo chưa xác nhận thì bấm Tạo tài khoản lần nữa, đúng email và mật khẩu đó, để nhận thư mới."));

/** Đổi link lấy phiên tạm (chỉ nằm trong bộ nhớ của trang). Mã chỉ dùng được một lần. */
async function openEmailLink(kind: 'confirm' | 'reset', link: EmailLink) {
  const client = linkClient();
  const { error } = 'token_hash' in link
    ? await client.auth.verifyOtp({ token_hash: link.token_hash, type: kind === 'reset' ? 'recovery' : 'email' })
    : await client.auth.setSession(link);
  if (error) throw /rate|too many/i.test(error.message) || isNetworkError(error.message) ? authError(error.message) : badLink(kind);
  forgetEmailLink();
  return client;
}

export async function confirmEmail(link: EmailLink) { await openEmailLink('confirm', link); }

/** Trả về hàm lưu mật khẩu mới; gọi lại được khi mật khẩu bị từ chối (mã trong link chỉ đổi một lần). */
export function resetWith(link: EmailLink): (password: string) => Promise<void> {
  let opened: ReturnType<typeof linkClient> | null = null;
  return async (password) => {
    opened ??= await openEmailLink('reset', link);
    const { error } = await opened.auth.updateUser({ password });
    if (error) throw authError(error.message);
    // đổi mật khẩu thì mọi máy đang đăng nhập tài khoản đó phải đăng nhập lại
    try { await opened.auth.signOut(); } catch { /* mật khẩu đã đổi xong */ }
  };
}

/** Xoá toàn bộ dữ liệu thuộc tài khoản trên máy (máy, ảnh, giá, nhật ký, wishlist, cuộn film, cài đặt đồng bộ) */
async function clearAccountData() {
  await Promise.all([
    db.cameras.clear(), db.photos.clear(), db.thumbs.clear(), db.cutouts.clear(), db.prices.clear(), db.service.clear(), db.wishlist.clear(), db.rolls.clear(),
    db.syncMeta.clear(), db.settings.bulkDelete(['syncCursor', 'syncLastAt', 'lastBackup', MISSED_PHOTOS, ...SYNCED_SETTINGS])
  ]);
}

/**
 * Đăng xuất.
 * - Giữ dữ liệu: đồng bộ lần cuối, dữ liệu trên máy vẫn gắn với tài khoản này. Đăng nhập lại đúng tài khoản thì dùng tiếp;
 *   đăng nhập tài khoản KHÁC thì dữ liệu này được dọn khỏi máy (vẫn còn nguyên trên tài khoản cũ).
 * - Xoá dữ liệu: dọn sạch máy.
 */
export async function signOut(wipeLocal: boolean) {
  if (!wipeLocal && state.session && navigator.onLine) {
    await syncNow();
    while (state.running) await new Promise((r) => setTimeout(r, 100));
  }
  blocked = true;
  window.clearTimeout(debounce);
  try {
    while (state.running) await new Promise((r) => setTimeout(r, 100));
    try { await supabase.auth.signOut(); } catch { /* mất mạng vẫn đăng xuất trên máy */ }
    if (wipeLocal) {
      await clearAccountData();
      await db.settings.delete('syncUser');
    }
  } finally {
    blocked = false;
  }
  emit({ session: null, lastAt: null, error: null });
}

/* ---------- Xoá tài khoản ---------- */

/** Tải nốt dữ liệu trên tài khoản về máy trước khi xoá. Trả về số ảnh vẫn chưa tải được. */
export async function pullBeforeDelete(): Promise<number> {
  while (state.running) await sleep(100);
  await syncNow({ manual: true });
  while (state.running) await sleep(100);
  if (state.error || !navigator.onLine) throw new Error(tx("Chưa tải đủ dữ liệu về máy này nên app chưa xoá gì. Thử lại khi có mạng, hoặc chọn xoá luôn dữ liệu trên máy."));
  return (await readMissed()).items.length;
}

/** Đúng là chủ tài khoản: gõ lại mật khẩu */
export async function confirmPassword(password: string) {
  const email = state.session?.user.email;
  if (!email) throw new Error(tx("Bạn chưa đăng nhập"));
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw /invalid login credentials/i.test(error.message) ? new Error(tx("Sai mật khẩu")) : authError(error.message);
}

/** Máy chủ trả true khi đã xoá, false khi còn tệp ảnh (chưa xoá gì) */
async function deleteAccountRow(): Promise<boolean> {
  const { data, error } = await supabase.rpc('delete_my_account');
  if (!error) return data === true;
  if (error.code === 'PGRST202') throw new Error(tx("Máy chủ chưa bật tính năng xoá tài khoản. Chưa có gì bị xoá."));
  // mất mạng đúng lúc nhận trả lời: hỏi lại xem tài khoản còn không
  const { error: gone } = await supabase.auth.getUser();
  if (gone?.code === 'user_not_found') return true;
  throw authError(error.message);
}

/** Xoá mọi tệp ảnh của tài khoản ở Storage */
async function deleteCloudPhotos(uid: string) {
  const bucket = supabase.storage.from('photos');
  for (let before = ''; ;) {
    const { data, error } = await bucket.list(uid, { limit: 500 });
    if (error) throw authError(error.message);
    if (!data.length) return;
    const names = data.map((f) => f.name).join();
    if (names === before) throw new Error(tx("Không xoá được ảnh trên máy chủ. Tài khoản vẫn còn, thử lại sau ít phút."));
    before = names;
    const { error: failed } = await bucket.remove(data.map((f) => `${uid}/${f.name}`));
    if (failed) throw authError(failed.message);
  }
}

/**
 * Xoá hẳn tài khoản: ảnh, mọi bản ghi, rồi chính tài khoản. Hỏi máy chủ trước khi đụng tới ảnh,
 * nên máy chủ chưa có hàm xoá thì không mất gì.
 * Giữ dữ liệu trên máy: gỡ dấu "thuộc tài khoản cũ" để sau này đăng nhập tài khoản mới thì được đưa lên, không bị dọn.
 */
export async function deleteAccount(wipeLocal: boolean) {
  const session = state.session;
  if (!session) throw new Error(tx("Bạn chưa đăng nhập"));
  blocked = true;
  window.clearTimeout(debounce);
  let photosGone = false;
  try {
    while (state.running) await sleep(100);
    if (!(await deleteAccountRow())) {
      photosGone = true;
      await deleteCloudPhotos(session.user.id);
      if (!(await deleteAccountRow())) throw new Error(tx("Không xoá được ảnh trên máy chủ. Tài khoản vẫn còn, thử lại sau ít phút."));
    }
    try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* tài khoản không còn */ }
    try { localStorage.removeItem('camera-cabinet-auth'); } catch { /* bỏ qua */ }
    if (wipeLocal) await clearAccountData();
    else {
      await db.syncMeta.clear();
      await db.settings.bulkDelete(['syncCursor', 'syncLastAt', MISSED_PHOTOS]);
    }
    await db.settings.delete('syncUser');
  } catch (e) {
    // hỏng giữa chừng, tài khoản vẫn còn: đánh dấu để lần đồng bộ sau đưa lại ảnh từ máy này lên
    if (photosGone) await db.syncMeta.where('kind').equals('photo').modify({ ver: '0' });
    throw e;
  } finally {
    blocked = false;
  }
  emit({ session: null, lastAt: null, error: null });
}

/**
 * Xoá dữ liệu trên máy mà KHÔNG xoá trên tài khoản (lần đồng bộ sau sẽ tải lại).
 * Chặn đồng bộ trong lúc xoá để không bao giờ gửi nhầm "đã xoá tất cả" lên máy chủ.
 */
export async function wipeLocalKeepCloud(clearTables: () => Promise<unknown>) {
  blocked = true;
  window.clearTimeout(debounce);
  try {
    while (state.running) await new Promise((r) => setTimeout(r, 100));
    await db.syncMeta.clear();
    await db.settings.bulkDelete(['syncCursor', MISSED_PHOTOS]);
    await clearTables();
  } finally {
    blocked = false;
  }
  if (state.session) scheduleSync(300);
}

export type { Camera, PricePoint, ServiceEntry, WishItem, Roll };
