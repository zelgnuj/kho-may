/* ======================================================================
 * Gộp hai bản sửa của cùng một bản ghi (máy, wishlist, cuộn film)
 *
 * So cả hai với bản gốc (bản ở lần đồng bộ trước):
 * - Chỉ một bên sửa ô nào thì lấy ô đó của bên ấy.
 * - Cả hai cùng sửa một ô thì bên sửa sau thắng.
 * - Danh sách (nhãn, ống kính…) giữ phần thêm của cả hai, bỏ phần một bên đã xoá.
 * - Các ô chỉ có nghĩa khi đi cùng nhau (giá + loại tiền) luôn lấy từ một bên.
 *
 * File này không import gì để chạy thẳng được trong unit test.
 * ====================================================================== */

export type MergeKind = 'camera' | 'wish' | 'roll';
type Rec = Record<string, unknown>;

const MARKET = ['marketValue', 'marketLow', 'marketHigh', 'marketUpdatedAt', 'marketCheckedAt', 'marketSource', 'marketNote', 'marketBasis', 'marketConfidence', 'marketSources'];

const GROUPS: Record<MergeKind, string[][]> = {
  camera: [['brand', 'model'], ['purchasePrice', 'purchaseCurrency'], MARKET],
  wish: [['brand', 'model'], ['acquiredAt', 'acquiredCameraId'], MARKET],
  roll: [['stock', 'kind', 'iso']]
};
const LISTS: Record<MergeKind, string[]> = { camera: ['tags', 'lenses', 'loanHistory'], wish: ['links'], roll: [] };

/** Không phải nội dung người dùng sửa */
const SKIP = new Set(['id', 'createdAt', 'updatedAt', 'lastViewedAt']);

export const isMergeKind = (k: string): k is MergeKind => k === 'camera' || k === 'wish' || k === 'roll';

/** Chuỗi so sánh: không phụ thuộc thứ tự khoá (Postgres jsonb tự xếp lại khoá), ô trống = null = không có */
function canon(v: unknown): string {
  if (v == null) return 'null';
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Rec;
    return `{${Object.keys(o).filter((k) => o[k] != null).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}
const same = (a: unknown, b: unknown) => canon(a) === canon(b);

/** Các ô xếp theo nhóm phải đi cùng nhau; ô lẻ là nhóm một phần tử */
function units(kind: MergeKind, ...recs: Rec[]): string[][] {
  const keys = new Set(recs.flatMap((r) => Object.keys(r)).filter((k) => !SKIP.has(k)));
  const grouped = new Set(GROUPS[kind].flat());
  return [...GROUPS[kind], ...[...keys].filter((k) => !grouped.has(k)).map((k) => [k])];
}

function mergeList(base: unknown, first: unknown, second: unknown): unknown[] {
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const inBase = new Set(arr(base).map(canon)), inFirst = new Set(arr(first).map(canon)), inSecond = new Set(arr(second).map(canon));
  return [
    ...arr(first).filter((x) => !inBase.has(canon(x)) || inSecond.has(canon(x))),
    ...arr(second).filter((x) => !inBase.has(canon(x)) && !inFirst.has(canon(x)))
  ];
}

const num = (v: unknown) => (typeof v === 'number' ? v : 0);

export function mergeRecord<T extends object>(kind: MergeKind, base: object, local: T, remote: T): T {
  const b = base as Rec, l = local as Rec, r = remote as Rec;
  const localLater = num(l.updatedAt) > num(r.updatedAt);
  const out: Rec = { ...r };
  for (const u of units(kind, b, l, r)) {
    const mine = u.some((k) => !same(b[k], l[k]));
    const theirs = u.some((k) => !same(b[k], r[k]));
    if (!mine) continue;
    if (theirs && LISTS[kind].includes(u[0])) {
      out[u[0]] = localLater ? mergeList(b[u[0]], l[u[0]], r[u[0]]) : mergeList(b[u[0]], r[u[0]], l[u[0]]);
      continue;
    }
    // giá thị trường: theo lúc có giá, không theo lúc sửa máy (app tự tra giá nền không được đè giá nhập tay sau đó)
    const priceGap = u === MARKET ? num(l.marketUpdatedAt) - num(r.marketUpdatedAt) : 0;
    if (theirs && !(priceGap ? priceGap > 0 : localLater)) continue;
    for (const k of u) { if (l[k] === undefined) delete out[k]; else out[k] = l[k]; }
  }
  if (Array.isArray(out.loanHistory)) {
    const history = out.loanHistory as { id?: string; returnedAt?: string }[];
    // một bên đã nhận lại máy, bên kia sửa lần mượn đó → vẫn là đã nhận lại
    if (out.loan && history.some((x) => x.id === (out.loan as { id?: string }).id)) out.loan = null;
    out.loanHistory = [...history].sort((x, y) => String(y.returnedAt ?? '').localeCompare(String(x.returnedAt ?? '')));
  }
  const seen = Math.max(num(l.lastViewedAt), num(r.lastViewedAt));
  if (seen) out.lastViewedAt = seen;
  return out as T;
}

/** Hai bản có cùng nội dung không (bỏ qua thời điểm sửa / xem) */
export function sameRecord(a: object, b: object) {
  const body = (o: object) => Object.fromEntries(Object.entries(o).filter(([k]) => !SKIP.has(k)));
  return same(body(a), body(b));
}

/** Những ô thật sự đổi so với lúc mở form (cả nhóm nếu một ô trong nhóm đổi) → chỉ ghi các ô này khi lưu */
export function changedFields<T extends object>(kind: MergeKind, before: T, after: Partial<T>): Partial<T> {
  const b = before as Rec, a = after as Rec, out: Rec = {};
  for (const u of units(kind, a)) {
    const ks = u.filter((k) => k in a);
    if (ks.some((k) => !same(b[k], a[k]))) for (const k of ks) out[k] = a[k];
  }
  return out as Partial<T>;
}
