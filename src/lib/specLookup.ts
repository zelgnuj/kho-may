import { db } from '../db';
import { fold } from './search';
import { tx } from './i18n';

/** Kết quả tra thông số từ /api/specs (Gemini + Google Search). Mọi số đều có thể null. */
export interface SpecLookup {
  found: boolean;
  brand?: string; model?: string; aliases?: string[];
  year?: number | null; month?: number | null;
  kind?: string | null; film_format?: string | null;
  lens_kind?: 'built_in' | 'interchangeable' | null; mount?: string | null;
  focal_min_mm?: number | null; focal_max_mm?: number | null; aperture_wide?: number | null; aperture_tele?: number | null;
  elements?: number | null; groups?: number | null;
  shutter_slowest?: string | null; shutter_fastest?: string | null;
  iso_min?: number | null; iso_max?: number | null;
  focus_vi?: string | null; exposure_vi?: string | null; battery_vi?: string | null;
  width_mm?: number | null; height_mm?: number | null; depth_mm?: number | null; weight_g?: number | null;
  note_vi?: string | null;
  confidence?: 'high' | 'medium' | 'low';
  /** false: Gemini trả lời theo hiểu biết sẵn, không tra web (gói miễn phí bị chặn tra Google) */
  grounded?: boolean;
  sources?: { name: string; url: string }[];
}

const DAY = 86400000;

/** Tra thông số một mẫu máy trên web. Lưu kết quả trên máy 30 ngày để mở lại không phải tra (và tốn lượt) lần nữa. */
export async function lookupSpecs(brand: string, model: string, force = false): Promise<SpecLookup> {
  const key = `specs:${fold(brand)}:${fold(model)}`;
  if (!force) {
    const cached = (await db.settings.get(key))?.value as { r: SpecLookup; at: number } | undefined;
    // Kết quả chưa tra web chỉ giữ 1 ngày, để hôm sau thử tra web lại
    if (cached && Date.now() - cached.at < (cached.r.grounded === false ? DAY : 30 * DAY)) return cached.r;
  }
  if (!navigator.onLine) throw new Error(tx("Đang không có mạng"));
  const s = await db.settings.get('priceToken');
  const token = typeof s?.value === 'string' ? s.value : '';
  let res: Response;
  try {
    res = await fetch('/api/specs', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { 'x-kho-token': token } : {}) },
      body: JSON.stringify({ brand, model })
    });
  } catch { throw new Error(tx("Không kết nối được máy chủ")); }
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error ?? tx("Tra không được ({0})", res.status));
  await db.settings.put({ key, value: { r: d, at: Date.now() } });
  return d as SpecLookup;
}

export interface ImageCandidate { source: 'commons' | 'openverse'; file: string; thumb: string; url: string; page: string; artist: string; license: string; licenseUrl: string; provider: string; w: number; h: number }

/** Tối đa 8 ảnh mẫu giấy phép tự do (Wikimedia Commons, rồi Openverse/Flickr) để người dùng chọn */
export async function listSampleImages(brand: string, model: string, qid?: string, aliases: string[] = []): Promise<ImageCandidate[]> {
  const qs = new URLSearchParams({ list: '1', brand, model });
  if (qid) qs.set('qid', qid);
  aliases.slice(0, 2).forEach((a) => qs.append('alias', a));
  const r = await fetch(`/api/image?${qs}`);
  if (!r.ok) throw new Error(tx("Không tải được danh sách ảnh"));
  const d = await r.json();
  return Array.isArray(d.items) ? d.items : [];
}
