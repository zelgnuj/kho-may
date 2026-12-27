/**
 * Trang tham khảo về một mẫu máy trên camera-wiki.org và Wikipedia (cổng tra công khai, không cần khoá).
 * Hai việc: đưa cho AI đọc để điền thông số theo trang thật, và làm bằng chứng là mẫu máy có thật.
 */
export interface Ref { site: string; title: string; url: string; text: string }

const SITES = [
  { site: 'Camera-wiki.org', api: 'https://camera-wiki.org/api.php', page: 'https://camera-wiki.org/wiki/' },
  { site: 'Wikipedia', api: 'https://en.wikipedia.org/w/api.php', page: 'https://en.wikipedia.org/wiki/' }
];
const MAX_PAGE = 7000;

/** "μ[mju:]-II", "Zuikō" → chữ thường không dấu */
export const plain = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[μµ]/g, 'u');
export const squash = (s: string) => plain(s).replace(/[^a-z0-9]/g, '');

/** Cụm chữ và cụm số: "AE-1" → ae, 1 · "FM2n" → fm, 2, n */
const parts = (s: string) => plain(s).match(/[a-z]+|\d+/g) ?? [];

/** Tên mẫu có xuất hiện nguyên vẹn không: "XA" không khớp "XA2", "AE-1" khớp "AE1" và "AE 1" */
export function mentions(text: string, model: string): number {
  const p = parts(model);
  if (!p.length) return -1;
  const m = new RegExp(`(?:^|[^a-z0-9])(${p.join('[^a-z0-9]{0,4}')})(?![a-z0-9])`).exec(plain(text));
  return m ? m.index : -1;
}

/** Hãng có nhiều cách gọi: Fujifilm / Fuji, Konica Minolta / Minolta… → chỉ cần khớp phần đầu của một từ */
function aboutBrand(ref: Ref, brand: string) {
  const text = plain(`${ref.title} ${ref.text.slice(0, 2500)}`);
  return parts(brand).filter((w) => w.length > 1).some((w) => text.includes(w.slice(0, Math.max(3, Math.min(4, w.length)))));
}

/** Trang này có nói về đúng mẫu máy đó không */
export const confirms = (ref: Ref, brand: string, model: string) =>
  aboutBrand(ref, brand) && (mentions(ref.title, model) >= 0 || mentions(ref.text, model) >= 0);

/** Bỏ khung ảnh, thẻ HTML, chú thích và liên kết của wiki, giữ lại chữ */
export function wikiText(raw: string) {
  return raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>]*\/>|<ref[\s\S]*?<\/ref>/gi, '')
    .replace(/\{\{\s*flickr[\s\S]*?\}\}/gi, '')
    .replace(/\[\[(?:file|image|category):[^\]]*\]\]/gi, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/\[https?:\/\/\S+\s+([^\]]*)\]/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/'{2,}/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

/** Trang dài (cả một dòng máy): lấy phần mở đầu và đoạn quanh chỗ nhắc tới mẫu máy */
function excerpt(text: string, model: string) {
  if (text.length <= MAX_PAGE) return text;
  const at = mentions(text.slice(2000), model);
  if (at < 0) return text.slice(0, MAX_PAGE);
  const from = 2000 + Math.max(0, at - 500);
  return `${text.slice(0, 2000)}\n…\n${text.slice(from, from + MAX_PAGE - 2000)}`;
}

interface Page { title: string; index?: number; missing?: boolean; revisions?: { slots?: { main?: { content?: string } } }[] }
const raw = (p: Page) => p.revisions?.[0]?.slots?.main?.content ?? '';

async function pages(api: string, q: Record<string, string>): Promise<Page[]> {
  const qs = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', prop: 'revisions', rvprop: 'content', rvslots: 'main', ...q });
  try {
    const r = await fetch(`${api}?${qs}`, { headers: { 'user-agent': 'camera-catalog-app/1.0' }, signal: AbortSignal.timeout(7000) });
    return r.ok ? ((await r.json())?.query?.pages ?? []) : [];
  } catch { return []; }
}

async function search(site: (typeof SITES)[number], brand: string, model: string): Promise<Ref[]> {
  const hits = (await pages(site.api, { generator: 'search', gsrsearch: `${brand} ${model}`, gsrlimit: '8' })).sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
  // "Olympus XA2" chỉ là trang chuyển hướng sang "Olympus XA": giữ tên cũ làm bằng chứng, lấy chữ của trang đích
  const target = (p: Page) => raw(p).match(/^\s*#redirect:?\s*\[\[([^\]|#]+)/i)?.[1].trim();
  const moved = hits.filter((p) => target(p) && mentions(p.title, model) >= 0).slice(0, 2);
  const have = new Map(hits.map((p) => [p.title, raw(p)]));
  const need = [...new Set(moved.map((p) => target(p)!))].filter((t) => !have.has(t));
  if (need.length) (await pages(site.api, { titles: need.join('|') })).forEach((p) => have.set(p.title, raw(p)));
  return hits.filter((p) => !target(p) || moved.includes(p)).map((p) => {
    const to = target(p);
    return {
      site: site.site, title: p.title, url: site.page + encodeURIComponent((to ?? p.title).replace(/ /g, '_')),
      text: wikiText(to ? have.get(to) ?? '' : raw(p))
    };
  });
}

/** Tối đa 3 trang nói về đúng mẫu máy này, trang có tên mẫu ngay trên tiêu đề đứng trước */
export async function findRefs(brand: string, model: string): Promise<Ref[]> {
  const found = (await Promise.all(SITES.map((s) => search(s, brand, model)))).flat();
  return found
    .filter((r) => r.text.length > 80 && confirms(r, brand, model))
    .map((r) => ({ r, s: (mentions(r.title, model) >= 0 ? 0 : 1000) + Math.abs(squash(r.title).length - squash(brand + model).length) }))
    .sort((a, b) => a.s - b.s)
    .filter(({ r }, i, all) => all.findIndex((x) => x.r.url === r.url) === i)
    .slice(0, 3)
    .map(({ r }) => ({ ...r, text: excerpt(r.text, model) }));
}
