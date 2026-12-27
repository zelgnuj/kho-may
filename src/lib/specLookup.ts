import { db } from '../db';
import { rememberAi } from './catalog';
import type { AiEntry } from './catalogTypes';
import { fold } from './search';
import { apiMessage, postApi } from './api';
import { tx } from './i18n';

/** Kết quả từ /api/specs (Gemini đọc trang wiki về mẫu máy đó). Mọi số đều có thể null. */
export interface SpecLookup {
  found: boolean;
  /** exact: đúng tên · typo: tên gõ sai, brand/model là tên đúng · none: không tìm ra máy nào */
  match?: 'exact' | 'typo' | 'none';
  /** Có bằng chứng máy có thật (trang wiki, tin bán, hoặc thư viện đã có tên) */
  verified?: boolean;
  /** match = none: vài máy có thật tên gần giống */
  suggestions?: { brand: string; model: string }[];
  /** Mục máy chủ đã lưu vào thư viện chung */
  entry?: AiEntry;
  /** Người dùng đã chọn giữ tên mình gõ (chỉ lưu trên máy này) */
  kept?: boolean;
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
  /** false: không có trang nào để đọc, AI trả lời theo hiểu biết sẵn */
  grounded?: boolean;
  sources?: { name: string; url: string }[];
}

const DAY = 86400000;

const cacheKey = (brand: string, model: string) => `specs:${fold(brand)}:${fold(model)}`;

/** Kết quả đã giữ trên máy: 30 ngày nếu chắc máy có thật, 1 ngày nếu chưa */
export async function cachedSpecs(brand: string, model: string): Promise<SpecLookup | null> {
  const c = (await db.settings.get(cacheKey(brand, model)))?.value as { r: SpecLookup; at: number } | undefined;
  // bản cũ của app chưa kiểm tra tên máy (không có match) thì tra lại
  if (!c?.r.match) return null;
  return Date.now() - c.at < (c.r.verified || c.r.kept ? 30 * DAY : DAY) ? c.r : null;
}

export async function keepTypedName(brand: string, model: string): Promise<SpecLookup | null> {
  const r = await cachedSpecs(brand, model);
  if (!r) return null;
  const kept = { ...r, kept: true };
  await db.settings.put({ key: cacheKey(brand, model), value: { r: kept, at: Date.now() } });
  return kept;
}

const running = new Map<string, Promise<SpecLookup>>();

/** Tra một mẫu máy; máy chủ lưu được vào thư viện thì máy này cũng có ngay. Đang tra rồi thì chờ chung lượt đó. */
export function lookupSpecs(brand: string, model: string, force = false): Promise<SpecLookup> {
  const key = cacheKey(brand, model);
  const now = running.get(key);
  if (now) return now;
  const p = lookup(brand, model, force).finally(() => running.delete(key));
  running.set(key, p);
  return p;
}

async function lookup(brand: string, model: string, force: boolean): Promise<SpecLookup> {
  if (!force) {
    const cached = await cachedSpecs(brand, model);
    if (cached) return cached;
  }
  if (!navigator.onLine) throw new Error(tx("Đang không có mạng"));
  const s = await db.settings.get('priceToken');
  const token = typeof s?.value === 'string' ? s.value : '';
  // force: người dùng bấm tra lại → bỏ qua cả kết quả máy chủ đang giữ chung
  const res = await postApi('/api/specs', { brand, model, ...(force ? { fresh: true } : {}) }, token).catch(() => null);
  if (!res) throw new Error(tx("Không kết nối được máy chủ"));
  if (!res.ok) throw new Error(apiMessage(res.status, res.data));
  const r = res.data as SpecLookup;
  await db.settings.put({ key: cacheKey(brand, model), value: { r, at: Date.now() } });
  if (r.entry) await rememberAi(r.entry);
  return r;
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
