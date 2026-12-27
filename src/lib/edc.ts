import { patchCamera, type Camera } from '../db';
import { tx } from './i18n';

/* EDC (everyday carry): các máy đang mang bên người. Đã bán hoặc đang cho mượn thì không tính là đang mang. */

export const canCarry = (c: Camera) => c.status === 'owned' && !c.loan;
export const carrying = (c: Camera) => canCarry(c) && !!c.edcAt;

/** Máy mang trước đứng trước, nên thêm bớt không làm xáo chỗ các máy còn lại */
export const edcList = (cams: Camera[]) => cams.filter(carrying).sort((a, b) => a.edcAt! - b.edcAt!);

export const setCarry = (c: Camera, on: boolean) => patchCamera(c.id, { edcAt: on ? Date.now() : null });

export function carryLabel(at: number) {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((day(Date.now()) - day(at)) / 86400000);
  return days <= 0 ? tx("Từ hôm nay") : days === 1 ? tx("Từ hôm qua") : tx("{0} ngày rồi", days);
}
