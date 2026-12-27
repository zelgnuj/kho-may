import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { db, patchCamera, type Camera } from '../db';
import { catalogFormat, catalogType, findModel, guessLens, squash } from './catalog';
import { cachedSpecs, keepTypedName, lookupSpecs, type SpecLookup } from './specLookup';

/* ======================================================================
 * Kiểm tra tên máy và tìm thông số khi người dùng nhập một mẫu thư viện chưa có.
 * Trạng thái nằm ngoài component: lưu máy rồi sang trang chi tiết thì lượt đang tra vẫn chạy tiếp và hiện ở đó.
 * ====================================================================== */

export type Check = { state: 'busy' } | { state: 'done'; r: SpecLookup } | { state: 'error'; msg: string };

const checks = new Map<string, Check>();
const listeners = new Set<() => void>();
const keyOf = (brand: string, model: string) => squash(`${brand} ${model}`);
const put = (key: string, c: Check) => { checks.set(key, c); listeners.forEach((l) => l()); };

export async function runCheck(brand: string, model: string, force = false) {
  const key = keyOf(brand, model);
  if (checks.get(key)?.state === 'busy') return;
  put(key, { state: 'busy' });
  try {
    const r = await lookupSpecs(brand, model, force);
    if (r.entry) await fillFromLibrary();
    put(key, { state: 'done', r });
  } catch (e) {
    put(key, { state: 'error', msg: e instanceof Error ? e.message : String(e) });
  }
}

/** auto: tự tra khi chưa có kết quả nào. Không auto thì chỉ hiện lượt đang tra hoặc kết quả đã giữ trên máy. */
export function useModelCheck(brand: string, model: string, auto: boolean): [Check | null, (force?: boolean) => void] {
  const key = keyOf(brand, model);
  const check = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => checks.get(key) ?? null);
  useEffect(() => {
    if (!brand || !model || checks.has(key)) return;
    let gone = false;
    cachedSpecs(brand, model).then((r) => {
      if (gone || checks.has(key)) return;
      if (r) put(key, { state: 'done', r });
      else if (auto && navigator.onLine) void runCheck(brand, model);
    }).catch(() => {});
    return () => { gone = true; };
  }, [key, auto]); // eslint-disable-line react-hooks/exhaustive-deps
  return [check, useCallback((force = false) => { void runCheck(brand, model, force); }, [key])]; // eslint-disable-line react-hooks/exhaustive-deps
}

/** Người dùng chọn giữ tên mình gõ: không hỏi lại nữa */
export async function keepName(brand: string, model: string) {
  const r = await keepTypedName(brand, model);
  if (r) put(keyOf(brand, model), { state: 'done', r });
}

/** Thư viện vừa có thêm thông số: điền loại máy và ống kính cho máy trong kho còn trống hai ô này (không đè số đã nhập) */
export async function fillFromLibrary() {
  for (const c of await db.cameras.filter((x) => !x.deletedAt).toArray()) {
    const m = findModel(c.brand, c.model);
    if (!m) continue;
    const patch: Partial<Camera> = {};
    const type = c.type || catalogType(m);
    if (!c.type && type) { patch.type = type; patch.format = (catalogFormat(m) as Camera['format'] | undefined) ?? c.format; }
    if (!c.lens || (c.lens.focal == null && c.lens.kind !== 'interchangeable')) {
      const lens = guessLens(c.brand, c.model, type);
      if (lens) patch.lens = lens;
    }
    if (Object.keys(patch).length) await patchCamera(c.id, patch);
  }
}
