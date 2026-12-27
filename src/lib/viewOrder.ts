import { useSyncExternalStore } from 'react';
import type { Camera } from '../db';

/* ======================================================================
 * Thứ tự "Đã xem gần đây" được chụp lại một lần rồi giữ yên: xem một máy xong quay ra, các máy vẫn ở đúng chỗ cũ.
 * Chỉ xếp lại khi mở app, khi app nằm nền từ 30 phút trở lên, hoặc khi người dùng chọn lại kiểu sắp xếp này.
 * ====================================================================== */

const AWAY = 30 * 60000;
const seen = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;
let hiddenAt = 0;

export function refreshViewOrder() {
  seen.clear();
  version++;
  listeners.forEach((l) => l());
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt >= AWAY) refreshViewOrder();
});

/** Lần xem gần nhất tính đến lúc chụp thứ tự; máy mới xuất hiện sau đó thì chụp ngay khi thấy */
export function viewedAt(c: Camera): number {
  let t = seen.get(c.id);
  if (t === undefined) { t = c.lastViewedAt ?? 0; seen.set(c.id, t); }
  return t;
}

/** Đổi giá trị khi thứ tự được xếp lại, để danh sách đang mở vẽ lại theo */
export function useViewOrder() {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => version);
}
