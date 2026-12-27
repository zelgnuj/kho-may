import Dexie, { type Table } from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { forgetThumb } from './lib/thumbCache';
import { lang } from './lib/i18n';

export type CamType = 'PNS' | 'RF' | 'SLR' | 'HALF' | 'TLR' | 'MF' | 'INST' | 'DIG' | 'OTHER' | '';
export type Status = 'owned' | 'sold';
export type Currency = 'VND' | 'JPY' | 'USD';

export interface Lens { name: string }

/** Thông số ống kính liền (PNS, rangefinder ống liền, half-frame, máy số…) */
export interface LensSpec {
  kind: 'fixed' | 'interchangeable';
  /** Tiêu cự (mm). Zoom: focal → focalMax */
  focal: number | null;
  focalMax: number | null;
  /** Khẩu độ lớn nhất (f/). Zoom: aperture ở góc rộng → apertureMax ở tele */
  aperture: number | null;
  apertureMax: number | null;
  /** Điền tự động từ thư viện mẫu máy (nên kiểm tra lại) */
  auto?: boolean;
}

/**
 * Mọi bản ghi đều có id (uuid), createdAt/updatedAt và deletedAt (xóa mềm)
 * để sau này đồng bộ lên tài khoản mà không phải đổi cấu trúc.
 */
export interface Loan { id: string; to: string; since: string; due?: string; note?: string }

export interface Camera {
  id: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
  brand: string;
  model: string;
  type: CamType;
  format: string;
  mount: string;
  serial: string;
  year?: number | null;
  condition: string;
  status: Status;
  purchasePrice?: number | null;
  purchaseCurrency: Currency;
  purchaseDate: string;
  purchaseFrom: string;
  tags: string[];
  notes: string;
  /** Đang cho mượn */
  loan?: Loan | null;
  /** Các lần cho mượn đã trả */
  loanHistory?: (Loan & { returnedAt: string })[];
  /** Đang mang bên người (mục EDC): thời điểm bắt đầu mang */
  edcAt?: number | null;
  /** Cuộn đang lắp (bản tóm tắt; chi tiết ở bảng rolls) */
  film?: { stock: string; loadedAt: string; rollId?: string; iso?: number | null; ei?: number | null } | null;
  lenses: Lens[];
  lens?: LensSpec | null;
  coverPhotoId?: string | null;
  /** Giá thị trường mới nhất, VNĐ */
  marketValue?: number | null;
  marketLow?: number | null;
  marketHigh?: number | null;
  marketUpdatedAt?: number | null;
  /** Lần cuối app thử tự tra giá (kể cả khi không tìm được) */
  marketCheckedAt?: number | null;
  /** Lần cuối mở trang chi tiết (dùng cho sắp xếp Đã xem gần đây) */
  lastViewedAt?: number | null;
  marketSource?: 'auto' | 'manual' | null;
  marketNote?: string;
  marketBasis?: string;
  marketConfidence?: string;
  marketSources?: PriceSource[];
}

export interface PriceSource { url: string; title: string }
export interface PriceMeta {
  source: 'auto' | 'manual';
  note?: string;
  basis?: string;
  confidence?: string;
  sources?: PriceSource[];
  usdMedian?: number | null;
}

export interface Photo { id: string; cameraId: string; blob: Blob; createdAt: number }
export interface PricePoint { id: string; cameraId: string; date: number; value: number; low?: number | null; high?: number | null; note?: string; meta?: PriceMeta }
export interface ServiceEntry { id: string; cameraId: string; date: string; text: string; cost?: string; createdAt: number }
export interface Setting { key: string; value: unknown }

/**
 * Phiên bản đã đồng bộ của từng bản ghi (để biết cái gì cần đẩy lên / đã bị xoá).
 * base: nội dung lúc đó (máy, wishlist, cuộn film), làm gốc để gộp khi hai thiết bị cùng sửa.
 * at: thời điểm sửa trên máy chủ (chỉ dùng cho cài đặt, vì ver của cài đặt là mã băm).
 */
export interface SyncMeta { kind: string; id: string; ver: string; base?: object; at?: number }

/** 1 = rất muốn, 2 = muốn, 3 = để ngắm */
export type WishPriority = 1 | 2 | 3;
export interface WishItem {
  id: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
  brand: string;
  model: string;
  type: CamType;
  priority: WishPriority;
  /** Giá muốn mua, VNĐ */
  targetPrice?: number | null;
  /** Tình trạng / phiên bản muốn (màu đen, còn hộp…) */
  wantNote: string;
  notes: string;
  links: { url: string; label?: string }[];
  marketValue?: number | null;
  marketLow?: number | null;
  marketHigh?: number | null;
  marketUpdatedAt?: number | null;
  marketCheckedAt?: number | null;
  marketNote?: string;
  marketSources?: PriceSource[];
  /** Đã mua được → máy trong kho */
  acquiredAt?: number | null;
  acquiredCameraId?: string | null;
}

class KhoMayDB extends Dexie {
  cameras!: Table<Camera, string>;
  photos!: Table<Photo, string>;
  prices!: Table<PricePoint, string>;
  service!: Table<ServiceEntry, string>;
  settings!: Table<Setting, string>;
  wishlist!: Table<WishItem, string>;
  rolls!: Table<Roll, string>;
  syncMeta!: Table<SyncMeta, [string, string]>;
  thumbs!: Table<{ id: string; blob: Blob }, string>;
  /** Ảnh đã tách nền (PNG trong suốt), tạo trên máy, không đồng bộ */
  cutouts!: Table<{ id: string; blob: Blob; v: number | string }, string>;
  /** Model AI tải về máy (vd. ISNet tách nền), không đồng bộ */
  models!: Table<{ id: string; blob: Blob; version: number; size: number; at: number }, string>;

  constructor() {
    super('kho-may');
    this.version(1).stores({
      cameras: 'id, brand, type, status, createdAt, updatedAt',
      photos: 'id, cameraId, createdAt',
      prices: 'id, cameraId, date',
      service: 'id, cameraId, date',
      settings: 'key'
    });
    this.version(2).stores({
      wishlist: 'id, createdAt, updatedAt, priority'
    });
    this.version(3).stores({
      rolls: 'id, cameraId, status, loadedAt, updatedAt'
    });
    this.version(4).stores({
      syncMeta: '[kind+id], kind'
    });
    // ảnh thu nhỏ: bộ nhớ đệm trên máy (không đồng bộ, không sao lưu, tự tạo lại khi thiếu)
    this.version(5).stores({
      thumbs: 'id'
    });
    // ảnh tách nền cho ảnh chia sẻ: cũng là bộ nhớ đệm, tạo lại được
    this.version(6).stores({
      cutouts: 'id'
    });
    this.version(7).stores({
      models: 'id'
    });
  }
}

export const db = new KhoMayDB();

export const uid = () =>
  (crypto as Crypto & { randomUUID?: () => string }).randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function blankCamera(): Camera {
  const now = Date.now();
  return {
    id: uid(), createdAt: now, updatedAt: now, deletedAt: null,
    brand: '', model: '', type: '', format: '35mm', mount: '', serial: '', year: null,
    condition: '', status: 'owned',
    purchasePrice: null, purchaseCurrency: lang === 'vi' ? 'VND' : 'USD', purchaseDate: '', purchaseFrom: '',
    tags: [], notes: '', film: null, lenses: [], lens: null, coverPhotoId: null,
    marketValue: null, marketLow: null, marketHigh: null, marketUpdatedAt: null
  };
}

export async function saveCamera(c: Camera) {
  await db.cameras.put({ ...c, updatedAt: Date.now() });
}

export async function patchCamera(id: string, patch: Partial<Camera>) {
  // bán, cho mượn (hay vừa nhận lại) thì không phải đang mang bên người
  const left: Partial<Camera> = patch.status === 'sold' || 'loan' in patch ? { edcAt: null } : {};
  await db.cameras.update(id, { ...left, ...patch, updatedAt: Date.now() });
}

export async function deleteCamera(id: string) {
  await patchCamera(id, { deletedAt: Date.now() });
}

export async function addPrice(cameraId: string, value: number, low?: number | null, high?: number | null, meta: PriceMeta = { source: 'manual' }) {
  const date = Date.now();
  await db.transaction('rw', db.prices, db.cameras, async () => {
    await db.prices.put({ id: uid(), cameraId, date, value, low, high, meta });
    await patchCamera(cameraId, {
      marketValue: value, marketLow: low ?? null, marketHigh: high ?? null, marketUpdatedAt: date, marketCheckedAt: date,
      marketSource: meta.source, marketNote: meta.note ?? '', marketBasis: meta.basis ?? '', marketConfidence: meta.confidence ?? '',
      marketSources: meta.sources ?? []
    });
  });
}

export async function addPhotos(cameraId: string, blobs: Blob[]) {
  const now = Date.now();
  const rows = blobs.map((blob, i) => ({ id: uid(), cameraId, blob, createdAt: now + i }));
  await db.photos.bulkPut(rows);
  await ensureCover(cameraId);
}

export async function deletePhoto(photo: Photo) {
  await db.photos.delete(photo.id);
  await db.thumbs.delete(photo.id);
  await db.cutouts.delete(photo.id);
  forgetThumb(photo.id);
  await ensureCover(photo.cameraId);
}

/** Ảnh bìa luôn trỏ tới một ảnh còn tồn tại (hoặc không có nếu máy hết ảnh) */
export async function ensureCover(cameraId: string) {
  const cam = await db.cameras.get(cameraId);
  if (!cam) return;
  const ids = (await db.photos.where('cameraId').equals(cameraId).sortBy('createdAt')).map((p) => p.id);
  const ok = cam.coverPhotoId && ids.includes(cam.coverPhotoId);
  const next = ok ? cam.coverPhotoId : ids[0] ?? null;
  if (next !== (cam.coverPhotoId ?? null)) await patchCamera(cameraId, { coverPhotoId: next });
}

/* ---------- Cuộn film ---------- */

export type RollStatus = 'loaded' | 'shot' | 'developed';
export interface Roll {
  id: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
  cameraId: string;
  stock: string;
  kind?: string;
  /** ISO hộp */
  iso?: number | null;
  /** ISO chụp (push/pull); trống = như ISO hộp */
  ei?: number | null;
  shots?: number | null;
  expired?: boolean;
  /** Chủ đề / chuyến đi */
  note: string;
  status: RollStatus;
  loadedAt: string;
  shotAt?: string;
  devAt?: string;
  lab?: string;
  devCost?: number | null;
  scansUrl?: string;
}

export async function loadRoll(cam: Camera, r: Omit<Roll, 'id' | 'createdAt' | 'updatedAt' | 'cameraId' | 'status'>) {
  const now = Date.now();
  const roll: Roll = { ...r, id: uid(), createdAt: now, updatedAt: now, cameraId: cam.id, status: 'loaded' };
  await db.transaction('rw', db.rolls, db.cameras, async () => {
    if (cam.film?.rollId) await db.rolls.update(cam.film.rollId, { status: 'shot', shotAt: todayISOLocal(), updatedAt: now });
    await db.rolls.put(roll);
    await patchCamera(cam.id, { film: { stock: roll.stock, loadedAt: roll.loadedAt, rollId: roll.id, iso: roll.iso ?? null, ei: roll.ei ?? null } });
  });
  return roll;
}

/** Chụp xong / tháo film: cuộn chuyển sang "chờ tráng" */
export async function finishRoll(cam: Camera, shotAt: string) {
  const now = Date.now();
  await db.transaction('rw', db.rolls, db.cameras, async () => {
    if (cam.film?.rollId) await db.rolls.update(cam.film.rollId, { status: 'shot', shotAt, updatedAt: now });
    await patchCamera(cam.id, { film: null });
  });
}

export async function patchRoll(id: string, patch: Partial<Roll>) {
  await db.rolls.update(id, { ...patch, updatedAt: Date.now() });
}

/** Ghi một cuộn đã chụp từ trước (không đụng tới film đang lắp của máy) */
export async function addPastRoll(r: Omit<Roll, 'id' | 'createdAt' | 'updatedAt'>) {
  const now = Date.now();
  const roll: Roll = { ...r, id: uid(), createdAt: now, updatedAt: now };
  await db.rolls.put(roll);
  return roll;
}

/** Sửa cuộn; nếu là cuộn đang lắp thì cập nhật luôn bản tóm tắt trên máy */
export async function saveRoll(id: string, patch: Partial<Roll>) {
  await db.transaction('rw', db.rolls, db.cameras, async () => {
    const before = await db.rolls.get(id);
    if (!before) return;
    const after = { ...before, ...patch, updatedAt: Date.now() };
    await db.rolls.put(after);
    const cam = await db.cameras.get(after.cameraId);
    if (cam?.film?.rollId === id && after.status === 'loaded') {
      await patchCamera(cam.id, { film: { stock: after.stock, loadedAt: after.loadedAt, rollId: id, iso: after.iso ?? null, ei: after.ei ?? null } });
    }
  });
}

/** Xoá cuộn; nếu đang lắp thì tháo khỏi máy */
export async function deleteRoll(id: string) {
  await db.transaction('rw', db.rolls, db.cameras, async () => {
    const r = await db.rolls.get(id);
    if (!r) return;
    await db.rolls.update(id, { deletedAt: Date.now(), updatedAt: Date.now() });
    const cam = await db.cameras.get(r.cameraId);
    if (cam?.film?.rollId === id) await patchCamera(cam.id, { film: null });
  });
}

export function useRolls() {
  return useLiveQuery(() => db.rolls.filter((r) => !r.deletedAt).toArray(), []);
}

function todayISOLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Film đang lắp từ bản cũ (chưa có cuộn) → tạo cuộn tương ứng, chạy một lần */
export async function migrateFilmToRolls(guess?: (stock: string) => { iso: number | null; kind?: string }) {
  const cams = await db.cameras.filter((c) => !!c.film && !c.film.rollId).toArray();
  for (const c of cams) {
    const now = Date.now();
    const g = guess?.(c.film!.stock);
    const roll: Roll = { id: uid(), createdAt: now, updatedAt: now, cameraId: c.id, stock: c.film!.stock, iso: g?.iso ?? null, kind: g?.kind, note: '', status: 'loaded', loadedAt: c.film!.loadedAt || todayISOLocal() };
    await db.rolls.put(roll);
    await db.cameras.update(c.id, { film: { ...c.film!, rollId: roll.id, iso: roll.iso ?? null } });
  }
}

/* ---------- Wishlist ---------- */

export function blankWish(): WishItem {
  const now = Date.now();
  return { id: uid(), createdAt: now, updatedAt: now, brand: '', model: '', type: '', priority: 2, targetPrice: null, wantNote: '', notes: '', links: [] };
}

export async function saveWish(w: WishItem) {
  await db.wishlist.put({ ...w, updatedAt: Date.now() });
}

export async function patchWish(id: string, patch: Partial<WishItem>) {
  await db.wishlist.update(id, { ...patch, updatedAt: Date.now() });
}

export function useWishlist() {
  return useLiveQuery(() => db.wishlist.filter((w) => !w.deletedAt).toArray(), []);
}

/* ---------- Cài đặt ---------- */

export interface Settings {
  ownerName: string;
  accent: string;
  defaultView: 'grid' | 'list' | 'shelf';
  /** Số VNĐ cho 1 đơn vị ngoại tệ */
  rates: { JPY: number | null; USD: number | null; updatedAt: number | null };
  /** Mã truy cập cho /api/price (PRICE_TOKEN trên Vercel) */
  priceToken: string;
  autoPrice: boolean;
  /** Tra lại giá sau bao nhiêu ngày */
  autoPriceDays: number;
  /** Lượt tra giá mới mỗi tháng của tài khoản; máy chủ báo số khác thì app theo máy chủ (api/_guard.ts) */
  monthlyQuota: number;
  /** Số lượt dành cho tự động mỗi tháng; phần còn lại để bạn tự bấm */
  autoBudget: number;
  priceUsage: { month: string; total: number; auto: number; day: string; dayAuto: number; exhausted: boolean };
  /** Mã đóng góp thư viện (CONTRIB_TOKEN trên Vercel) */
  contribToken: string;
  /** Tên hiển thị khi đóng góp */
  contribName: string;
  /** Tiền hiển thị giá trị máy; null = theo ngôn ngữ */
  displayCurrency: 'VND' | 'USD' | null;
  /** Hiện giá thị trường trên thẻ máy ở Kho máy (mặc định ẩn cho đỡ giống sàn bán hàng) */
  cardPrice: CardPrice;
}

export type CardPrice = 'off' | 'market' | 'purchase';
/** Bản cũ lưu true/false */
export const cardPriceMode = (v: unknown): CardPrice => (v === true ? 'market' : v === 'market' || v === 'purchase' ? v : 'off');

export const DEFAULT_SETTINGS: Settings = {
  ownerName: '',
  accent: '#F2A33A',
  defaultView: 'grid',
  cardPrice: 'off',
  rates: { JPY: null, USD: null, updatedAt: null },
  priceToken: '',
  autoPrice: true,
  autoPriceDays: 60,
  monthlyQuota: 60,
  autoBudget: 60,
  priceUsage: { month: '', total: 0, auto: 0, day: '', dayAuto: 0, exhausted: false },
  contribToken: '',
  contribName: '',
  displayCurrency: null
};

export function useSettings(): Settings {
  const rows = useLiveQuery(() => db.settings.toArray(), []);
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  rows?.forEach((r) => { s[r.key] = r.value; });
  return s as unknown as Settings;
}

export async function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  await db.settings.put({ key, value });
}

export async function getSettings(): Promise<Settings> {
  const rows = await db.settings.toArray();
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  rows.forEach((r) => { s[r.key] = r.value; });
  return s as unknown as Settings;
}

/* ---------- Truy vấn ---------- */

export function useCameras() {
  return useLiveQuery(() => db.cameras.filter((c) => !c.deletedAt).toArray(), []);
}

/** Một lần: điền thông số ống kính liền cho các máy đã có từ thư viện mẫu máy */
export async function backfillLensSpecs(guess: (b: string, m: string, t: string) => LensSpec | null) {
  const done = await db.settings.get('lensBackfill3');
  if (done) return;
  const cams = await db.cameras.toArray();
  for (const c of cams) {
    // Bỏ qua máy đã có thông số do người dùng nhập; điền cho máy còn trống
    if (c.lens && (c.lens.focal != null || c.lens.kind === 'interchangeable') && !c.lens.auto) continue;
    if (c.lens?.focal != null) continue;
    const g = guess(c.brand, c.model, c.type);
    const kind = c.type === 'SLR' || c.type === 'MF' ? 'interchangeable' : 'fixed';
    await db.cameras.update(c.id, { lens: g ?? { kind, focal: null, focalMax: null, aperture: null, apertureMax: null } });
  }
  await db.settings.put({ key: 'lensBackfill3', value: true });
}
