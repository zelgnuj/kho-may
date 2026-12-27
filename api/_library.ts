/**
 * Thư viện mẫu máy ở phía máy chủ: đổi kết quả AI thành một mục thư viện và lưu cho mọi người dùng chung.
 *
 * Mục do AI tra nằm ở file catalog-ai.json trên nhánh riêng `thu-vien-ai` của repo, không nằm trên main:
 * mỗi lần lưu không làm Vercel build lại (build lại thì app đang mở trên máy người dùng cũng tải lại trang).
 * App đọc file đó qua /api/library. Dùng chung GITHUB_TOKEN / GITHUB_REPO với contribute.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { squash } from './_refs.js';

const FILE = 'catalog-ai.json';
const branch = () => process.env.AI_LIBRARY_BRANCH || 'thu-vien-ai';

/** thin: chỉ mới biết máy có thật, chưa đủ thông số; lần sau tra được đầy đủ hơn thì thay */
export interface AiEntry { id: string; action: 'add' | 'edit'; at: string; ai: true; thin?: true; set: Record<string, any>; source?: { name: string; url: string } }
interface Known { id: string; brand: string; model: string; aliases?: string[]; quality?: string }

/* ---------- Thư viện có sẵn lúc build ---------- */

let known: Known[] | null = null;
export function catalog(): Known[] {
  if (known) return known;
  try {
    const base = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/catalog.json'), 'utf8')).models as Known[];
    const contrib = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/catalog-contrib.json'), 'utf8')).contributions as { id: string; action: string; set: Known }[];
    const byId = new Map(base.map((m) => [m.id, m]));
    for (const c of contrib) byId.set(c.id, { ...byId.get(c.id), ...(c.action === 'add' ? c.set : {}), id: c.id, quality: 'community_reviewed' } as Known);
    known = [...byId.values()];
  } catch { known = []; }
  return known;
}

/** Mẫu này đã có trong thư viện chưa (theo tên hoặc tên gọi khác) */
export function inCatalog(brand: string, model: string): Known | null {
  const k = squash(brand + model);
  return catalog().find((m) => squash(m.brand + m.model) === k)
    ?? catalog().find((m) => m.aliases?.some((a) => squash(a) === k || squash(m.brand + a) === k)) ?? null;
}

/* ---------- Kết quả AI → mục thư viện ---------- */

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const seconds = (s: unknown): number | undefined => {
  const t = String(s ?? '').trim();
  const f = t.match(/^1\s*\/\s*(\d+(?:\.\d+)?)/);
  const n = f ? 1 / Number(f[1]) : parseFloat(t);
  return Number.isFinite(n) && n > 0 && n <= 3600 ? n : undefined;
};
const KIND: Record<string, [media: string, type: string]> = {
  compact: ['film', 'compact'], rangefinder: ['film', 'rangefinder'], slr: ['film', 'slr'], half: ['film', 'compact'], tlr: ['film', 'tlr'], instant: ['film', 'instant'],
  'dig-compact': ['digital', 'compact'], 'dig-mirrorless': ['digital', 'mirrorless'], 'dig-slr': ['digital', 'slr'], 'dig-rangefinder': ['digital', 'rangefinder']
};

/** Bỏ ô trống ở mọi tầng; nhóm không còn gì thì bỏ luôn */
function tidy(v: any): any {
  if (Array.isArray(v)) { const a = v.map(tidy).filter((x) => x !== undefined); return a.length ? a : undefined; }
  if (v && typeof v === 'object') {
    const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tidy(x)]).filter(([, x]) => x !== undefined));
    return Object.keys(o).length ? o : undefined;
  }
  return v === null || v === '' ? undefined : v;
}

export function toEntry(r: Record<string, any>): AiEntry | null {
  const have = inCatalog(r.brand, r.model);
  // Mẫu đã có thông số từ hãng hoặc có người sửa: để nguyên, AI không ghi thêm
  if (have && have.quality !== 'metadata_only') return null;
  const id = have?.id ?? `${slug(r.brand)}-${slug(r.model)}`.slice(0, 80);
  if (!/^[a-z0-9][a-z0-9-]{1,80}$/.test(id)) return null;
  const [media, type] = KIND[r.kind] ?? [];
  const digital = media === 'digital';
  const frame = r.kind === 'half' ? { mode: 'half_frame', width_mm: 18, height_mm: 24 }
    : r.frame_width_mm && r.frame_height_mm ? { width_mm: r.frame_width_mm, height_mm: r.frame_height_mm }
      : r.film_format === '135' ? { width_mm: 36, height_mm: 24 } : null;
  const taken = new Set(catalog().filter((m) => m.id !== id).map((m) => squash(m.brand + m.model)));
  const aliases = [...(have?.aliases ?? []), ...(r.aliases ?? []) as string[]].filter((a, i, all) => {
    const k = squash(a);
    return k && k !== squash(r.model) && k !== squash(r.brand + r.model) && !taken.has(k) && !taken.has(squash(r.brand + a)) && all.findIndex((x) => squash(x) === k) === i;
  }).slice(0, 10);
  const set = tidy({
    ...(have ? {} : { brand: r.brand, model: r.model }),
    aliases,
    release: { year: r.year, month: r.year ? r.month : null },
    discontinued_year: r.discontinued_year,
    media, camera_type: type,
    film: digital ? null : { format: r.film_format, frame_sizes_mm: [frame], iso_min: r.iso_min, iso_max: r.iso_max, iso_setting: r.iso_setting, advance: r.film_advance },
    digital: digital ? { sensor_type: r.sensor_type, sensor_format: r.sensor_format, effective_megapixels: r.megapixels, iso_min: r.iso_min, iso_max: r.iso_max } : null,
    lens: {
      kind: r.lens_kind, mount: r.lens_kind === 'interchangeable' ? r.mount : null,
      configurations: r.lens_kind !== 'interchangeable' && r.focal_min_mm ? [{
        role: 'taking_lens', focal_length_min_mm: r.focal_min_mm, focal_length_max_mm: r.focal_max_mm ?? r.focal_min_mm,
        max_aperture_wide_f: r.aperture_wide, max_aperture_tele_f: r.aperture_tele ?? r.aperture_wide, min_aperture_f: r.aperture_min,
        elements: r.elements, groups: r.groups, filter_thread_mm: r.filter_mm, equivalent_35mm_min_mm: r.equiv_min_mm, equivalent_35mm_max_mm: r.equiv_max_mm
      }] : null
    },
    focus: { method: r.focus_method, minimum_distance_m: r.min_focus_m },
    exposure: { modes: r.exposure_modes, meter_sensor: r.meter_sensor },
    shutter: { type: r.shutter_type, control: r.shutter_control, slowest_s: seconds(r.shutter_slowest), fastest_s: seconds(r.shutter_fastest), bulb: r.bulb || null },
    viewfinder: { type: r.viewfinder_type, magnification_x: r.viewfinder_magnification, coverage_percent: r.viewfinder_coverage },
    flash: { built_in: r.flash_built_in, guide_number_m_iso100: r.flash_gn, hot_shoe: r.hot_shoe },
    power: { batteries: r.batteries },
    body: { measurements: r.width_mm && r.height_mm ? [{ width_mm: r.width_mm, height_mm: r.height_mm, depth_mm: r.depth_mm }] : null, weights: r.weight_g ? [{ g: r.weight_g }] : null },
    text_vi: { focus: r.focus_vi, exposure: r.exposure_vi, battery: r.battery_vi, note: r.note_vi }
  }) ?? {};
  // Chỉ mới có tên, năm và loại máy thì chưa đáng gọi là có thông số: máy mới thì ghi tên để lần sau tìm ra, máy có sẵn thì thôi
  const thin = ['lens', 'shutter', 'body', 'power', 'digital', 'focus', 'exposure'].filter((k) => set[k]).length < 2;
  if (thin && have) return null;
  return { id, action: have ? 'edit' : 'add', at: new Date().toISOString().slice(0, 10), ai: true, ...(thin ? { thin } : {}), set, ...(r.sources?.[0] ? { source: r.sources[0] } : {}) } as AiEntry;
}

/** Gợi ý của AI cho tên gõ sai: chỉ giữ mẫu có trong thư viện, để không gợi ý thêm một máy bịa khác */
export const realOnes = (list: unknown): { brand: string; model: string }[] => (Array.isArray(list) ? list : [])
  .map((x) => (typeof x?.brand === 'string' && typeof x?.model === 'string' ? inCatalog(x.brand, x.model) : null))
  .filter((m, i, all): m is Known => !!m && all.findIndex((y) => y?.id === m.id) === i)
  .slice(0, 3).map(({ brand, model }) => ({ brand, model }));

/* ---------- Kho chung trên GitHub ---------- */

const gh = (url: string, init: RequestInit = {}) => fetch(`https://api.github.com${url}`, {
  ...init, signal: AbortSignal.timeout(9000),
  headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'camera-catalog-app', ...(init.headers ?? {}) }
});
const repo = () => process.env.GITHUB_REPO;
export const canShare = () => !!process.env.GITHUB_TOKEN && !!repo();

/** null: chưa đọc được (khác với danh sách trống) */
export async function readLibrary(): Promise<AiEntry[] | null> {
  if (!canShare()) return null;
  try {
    // "raw" đọc được file tới 100 MB, kiểu mặc định chỉ tới 1 MB
    const r = await gh(`/repos/${repo()}/contents/${FILE}?ref=${branch()}`, { headers: { accept: 'application/vnd.github.raw+json' } });
    if (!r.ok) return null;
    const d = JSON.parse(await r.text());
    return Array.isArray(d?.models) ? d.models : null;
  } catch { return null; }
}

async function fileSha(): Promise<string | null> {
  const r = await gh(`/repos/${repo()}/contents/?ref=${branch()}`);
  if (!r.ok) return null;
  const list = await r.json();
  return (Array.isArray(list) ? list : []).find((f: { name: string }) => f.name === FILE)?.sha ?? null;
}

/** Lưu vào kho chung. Mẫu đã có người khác lưu trước thì giữ bản cũ. Không ném lỗi: lưu hỏng thì người dùng vẫn có kết quả. */
export async function shareEntry(e: AiEntry): Promise<boolean> {
  if (!canShare()) return false;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      // lấy sha trước khi đọc: ai ghi chen vào giữa thì GitHub từ chối (409) và mình đọc lại
      const sha = await fileSha();
      const list = sha ? await readLibrary() : null;
      if (!sha || !list) return false;
      const old = list.find((x) => x.id === e.id);
      if (old && (e.thin || !old.thin)) return true;
      // mỗi mẫu một dòng để lịch sử trên GitHub dễ xem
      const body = `{"models":[\n${[...list.filter((x) => x !== old), e].map((x) => JSON.stringify(x)).join(',\n')}\n]}\n`;
      const put = await gh(`/repos/${repo()}/contents/${FILE}`, {
        method: 'PUT',
        body: JSON.stringify({ message: `AI: ${e.set.brand ?? ''} ${e.set.model ?? e.id}`.replace(/\s+/g, ' '), content: Buffer.from(body, 'utf8').toString('base64'), sha, branch: branch() })
      });
      if (put.ok) return true;
      if (put.status !== 409 && put.status !== 422) return false;
    }
  } catch { /* mạng hoặc GitHub lỗi */ }
  return false;
}
