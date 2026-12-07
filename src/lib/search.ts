import type { Camera } from '../db';
import { findModel } from './catalog';
import { TYPE_LABEL, isZoom, lensLabel } from './format';

/** Bỏ dấu, chữ thường, bỏ khoảng trắng/gạch: "OM-2N" → "om2n", "Máy đỏ" → "maydo", "μ[mju:] II" → "mjuii" */
export function fold(s: string) {
  return s.toLowerCase().replace(/đ/g, 'd').replace(/μ/g, 'mju').normalize('NFD').replace(/[^a-z0-9]/g, '');
}

/** Chuỗi để tìm của một máy: tên, tên gọi khác trong thư viện, ngàm, serial, ghi chú, thẻ, film đang lắp… */
export function cameraHaystack(c: Camera) {
  const model = findModel(c.brand, c.model);
  return [
    `${c.brand} ${c.model}`, c.model, c.brand, ...(model?.aliases ?? []), model ? `${model.brand} ${model.model}` : '',
    c.mount, c.serial, c.notes, c.tags.join(' '), c.film?.stock ?? '', TYPE_LABEL[c.type] ?? '', lensLabel(c.lens) ?? '', isZoom(c.lens) ? 'zoom' : ''
  ].map((x) => fold(x ?? '')).join('|');
}

/** Mỗi từ gõ vào phải có trong máy: "olympus om2" khớp "Olympus OM-2N" */
export function cameraMatches(c: Camera, q: string) {
  const words = q.trim().split(/\s+/).map(fold).filter(Boolean);
  if (!words.length) return true;
  const hay = cameraHaystack(c);
  return words.every((w) => hay.includes(w));
}
