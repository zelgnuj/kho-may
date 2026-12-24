/**
 * Gác cổng cho các API tốn lượt (price, specs). File bắt đầu bằng "_" nên Vercel không mở thành địa chỉ gọi được.
 *
 * - Chỉ người đã đăng nhập mới gọi được: hỏi Supabase xem phiên có thật không.
 * - Mỗi tài khoản có số lượt riêng, để một người không xài hết phần của mọi người.
 * - Kết quả tra được giữ chung cho mọi tài khoản: một người tra, người sau dùng lại, không tốn lượt.
 *
 * Số lượt và kết quả chung nằm trong Vercel Runtime Cache (có sẵn, không phải cài gì). Đây là bộ nhớ đệm, không phải
 * cơ sở dữ liệu: khi đầy, Vercel có thể bỏ mục lâu không dùng, lúc đó tra lại hoặc đếm lại từ đầu.
 *
 * Biến môi trường tuỳ chọn:
 *   PRICE_TOKEN  — mã của chủ dự án; gửi đúng mã thì không cần đăng nhập và không bị đếm lượt
 *   PRICE_LIMIT  — lượt tra giá mới mỗi tháng cho một tài khoản (mặc định 60)
 *   SPECS_LIMIT  — lượt tra thông số mỗi ngày cho một tài khoản (mặc định 40)
 */
import { getCache } from '@vercel/functions';

// Khoá "anon" công khai theo thiết kế của Supabase (cũng nằm trong src/lib/supabase.ts)
export const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://ejatxebyfupvvhhjptcm.supabase.co';
export const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVqYXR4ZWJ5ZnVwdnZoaGpwdGNtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE1MjE2MzgsImV4cCI6MjEwNzA5NzYzOH0.cTIM1mqqJTQECwqiG-d-ZtBJhhUHsYuTbns1REowSUI';

export const DAY = 86400;

/* ---------- Ai đang gọi ---------- */

export type Caller = { owner: true } | { owner: false; uid: string };
export interface Denied { status: number; code: 'login' | 'busy'; error: string }

const LOGIN: Denied = { status: 401, code: 'login', error: 'Cần đăng nhập tài khoản để dùng phần này. Đã đăng nhập rồi thì đóng app mở lại để lấy bản mới.' };
const BUSY: Denied = { status: 503, code: 'busy', error: 'Máy chủ tài khoản đang bận, thử lại sau ít phút' };

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Loại sớm chuỗi vô nghĩa và phiên đã hết hạn, khỏi hỏi Supabase */
function looksAlive(jwt: string) {
  try {
    const { sub, exp } = JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof sub === 'string' && typeof exp === 'number' && exp * 1000 > Date.now();
  } catch { return false; }
}

export async function identify(req: { headers: Record<string, unknown> }): Promise<Caller | Denied> {
  const secret = process.env.PRICE_TOKEN;
  if (secret && safeEqual(String(req.headers['x-kho-token'] ?? ''), secret)) return { owner: true };

  const jwt = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  if (!looksAlive(jwt)) return LOGIN;
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(6000)
    });
    if (r.status === 401 || r.status === 403) return LOGIN;
    if (!r.ok) return BUSY;
    const u = await r.json();
    return typeof u?.id === 'string' && !u.is_anonymous ? { owner: false, uid: u.id } : LOGIN;
  } catch { return BUSY; }
}

/* ---------- Bộ nhớ chung ---------- */

const store = () => getCache({ namespace: 'kho-may' });

/** Bộ nhớ chung lỗi thì coi như chưa có, không làm hỏng lượt tra */
export async function readShared<T>(key: string): Promise<T | null> {
  try { return ((await store().get(key)) as T | null | undefined) ?? null; } catch { return null; }
}

export async function writeShared(key: string, value: unknown, ttl: number) {
  // đặt tên chung: mặc định Vercel lấy cả khoá làm tên hiển thị, mà khoá có mã tài khoản và chữ có dấu
  try { await store().set(key, value, { ttl, name: key.split(':')[0] }); } catch { /* lần sau tra lại */ }
}

/** "Olympus OM-2" và "olympus om 2" là một mẫu */
export const modelSlug = (...parts: string[]) =>
  parts.map((s) => s.normalize('NFKC').toLowerCase().replace(/[\s\-_/.]+/g, ' ').trim()).join('|');

/* ---------- Đếm lượt theo tài khoản ---------- */

export type Metered = 'price' | 'specs';
export interface Quota { used: number; limit: number; per: 'month' | 'day' }

const positive = (v: string | undefined, fallback: number) => (Number(v) > 0 ? Math.floor(Number(v)) : fallback);
const rule = (what: Metered) => (what === 'price'
  ? { limit: positive(process.env.PRICE_LIMIT, 60), per: 'month' as const, ttl: 32 * DAY, period: new Date().toISOString().slice(0, 7) }
  : { limit: positive(process.env.SPECS_LIMIT, 40), per: 'day' as const, ttl: 2 * DAY, period: new Date().toISOString().slice(0, 10) });

// Bản đếm ngay trong tiến trình: nhiều lượt gọi cùng lúc đọc bộ nhớ chung sẽ thấy cùng một số cũ
const live = new Map<string, number>();
const countKey = (uid: string, what: Metered, period: string) => `quota:${what}:${period}:${uid}`;
const savedCount = async (key: string) => Number(await readShared<number>(key)) || 0;

/** Số lượt đã dùng; chủ dự án (PRICE_TOKEN) không bị đếm nên không có */
export async function quotaOf(who: Caller, what: Metered): Promise<Quota | undefined> {
  if (who.owner) return undefined;
  const { limit, per, period } = rule(what);
  const key = countKey(who.uid, what, period);
  const saved = await savedCount(key);
  return { used: Math.min(limit, Math.max(saved, live.get(key) ?? 0)), limit, per };
}

/** Lấy một lượt. ok = false: đã hết, đừng gọi nguồn ngoài. */
export async function takeOne(who: Caller, what: Metered): Promise<{ ok: boolean; quota?: Quota }> {
  if (who.owner) return { ok: true };
  const { limit, per, ttl, period } = rule(what);
  const key = countKey(who.uid, what, period);
  const saved = await savedCount(key);
  // từ đây tới live.set không được có await, để hai lượt gọi cùng lúc không lấy trùng một số
  const n = Math.max(saved, live.get(key) ?? 0) + 1;
  if (n > limit) return { ok: false, quota: { used: limit, limit, per } };
  live.set(key, n);
  await writeShared(key, n, ttl);
  return { ok: true, quota: { used: n, limit, per } };
}

/** Nguồn ngoài hỏng hoặc hết lượt: trả lại lượt vừa lấy */
export async function giveBack(who: Caller, what: Metered): Promise<Quota | undefined> {
  if (who.owner) return undefined;
  const { limit, per, ttl, period } = rule(what);
  const key = countKey(who.uid, what, period);
  const n = Math.max(0, (live.get(key) ?? 1) - 1);
  live.set(key, n);
  await writeShared(key, n, ttl);
  return { used: n, limit, per };
}

export const outOfQuota = (q: Quota) => ({
  code: 'limit', limit: q.limit, per: q.per, quota: q,
  error: q.per === 'month' ? `Tài khoản này đã dùng hết ${q.limit} lượt tra giá của tháng này` : `Hôm nay tài khoản này đã dùng hết ${q.limit} lượt tra thông số, mai thử lại`
});
