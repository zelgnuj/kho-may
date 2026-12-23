/**
 * GET /api/image?list=1&brand=Olympus&model=XA → tối đa 8 ảnh ứng viên để chọn
 * GET /api/image?qid=Q123&file=Tên_file.jpg&q=Olympus%20XA
 * Lấy ảnh mẫu có giấy phép tự do từ Wikimedia Commons cho một mẫu máy:
 *  - `file`: tên file Commons (người dùng đóng góp) — ưu tiên
 *  - `qid`: mã Wikidata của mẫu máy → thuộc tính P18 (ảnh)
 *  - `q`: tên máy (khi chưa có mã) → tìm trên Wikidata, chỉ nhận mục có nhãn TRÙNG KHỚP tên
 * Trả về đường dẫn ảnh thu nhỏ + tác giả + giấy phép để ghi công.
 * Kết quả được CDN của Vercel lưu 30 ngày nên mỗi mẫu chỉ hỏi Wikimedia một lần.
 */

const UA = 'KhoMay/0.1 (https://kho-may.vercel.app; personal camera collection app)';

function stripHtml(s: string) {
  return s.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
}

async function fileFromWikidata(qid: string): Promise<string | null> {
  const r = await fetch(`https://www.wikidata.org/wiki/Special:EntityData/${encodeURIComponent(qid)}.json`, { headers: { 'user-agent': UA } });
  if (!r.ok) return null;
  const d = await r.json();
  const claims = d?.entities?.[qid]?.claims?.P18;
  const v = claims?.[0]?.mainsnak?.datavalue?.value;
  return typeof v === 'string' ? v : null;
}

const squash = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

async function qidFromName(q: string): Promise<string | null> {
  const u = new URL('https://www.wikidata.org/w/api.php');
  u.searchParams.set('action', 'wbsearchentities');
  u.searchParams.set('search', q);
  u.searchParams.set('language', 'en');
  u.searchParams.set('type', 'item');
  u.searchParams.set('limit', '7');
  u.searchParams.set('format', 'json');
  const r = await fetch(u, { headers: { 'user-agent': UA } });
  if (!r.ok) return null;
  const d = await r.json();
  const want = squash(q);
  const hit = (d?.search ?? []).find((x: any) => squash(x.label ?? '') === want || (x.aliases ?? []).some((a: string) => squash(a) === want));
  return hit?.id ?? null;
}

type Candidate = { source: 'commons' | 'openverse'; file: string; thumb: string; url: string; page: string; artist: string; license: string; licenseUrl: string; provider: string; w: number; h: number };

const FREE = /^(cc0|cc[- ]by|cc[- ]by[- ]sa|public domain|pd|attribution|gfdl)/i;

/** Đổi kết quả imageinfo của Commons thành ứng viên; bỏ file không phải ảnh chụp hoặc không rõ giấy phép tự do */
function toCandidate(page: any): Candidate | null {
  const info = page?.imageinfo?.[0];
  if (!info || !/^image\/(jpeg|png|webp)$/.test(info.mime ?? '')) return null;
  if ((info.width ?? 0) < 400 || (info.height ?? 0) < 300) return null;
  const meta = info.extmetadata ?? {};
  const license = meta.LicenseShortName?.value ?? '';
  if (license && !FREE.test(license)) return null;
  return {
    source: 'commons', provider: 'Wikimedia Commons',
    file: String(page.title).replace(/^File:/, ''),
    thumb: info.thumburl ?? info.url, url: info.url, page: info.descriptionurl,
    artist: meta.Artist?.value ? stripHtml(meta.Artist.value).slice(0, 120) : 'Wikimedia Commons',
    license, licenseUrl: meta.LicenseUrl?.value ?? '', w: info.width, h: info.height
  };
}

async function commonsInfo(params: Record<string, string>) {
  const api = new URL('https://commons.wikimedia.org/w/api.php');
  Object.entries({ action: 'query', prop: 'imageinfo', iiprop: 'url|extmetadata|size|mime', iiurlwidth: '480', format: 'json', ...params })
    .forEach(([k, v]) => api.searchParams.set(k, v));
  const r = await fetch(api, { headers: { 'user-agent': UA } });
  if (!r.ok) return [];
  const d = await r.json();
  return Object.values(d?.query?.pages ?? {}).sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0));
}

/** Chuyên mục Commons mang tên máy (vd "Category:Pentax Espio Mini"): ảnh trong đó là ảnh chụp CHÍNH chiếc máy, dù tên file là DSC_1234 */
async function categoryFiles(brand: string, name: string): Promise<any[]> {
  const want = squash(name);
  const cats = await commonsQuery({ list: 'search', srnamespace: '14', srlimit: '5', srsearch: `${brand} ${name}` });
  const cat = (cats?.query?.search ?? []).map((x: any) => String(x.title))
    .find((t: string) => squash(t).includes(want) && !/taken with|photographs (taken )?(by|with)|shot with|sample/i.test(t));
  if (!cat) return [];
  return commonsInfo({ generator: 'categorymembers', gcmtitle: cat, gcmtype: 'file', gcmlimit: '20' });
}

async function commonsQuery(params: Record<string, string>) {
  const api = new URL('https://commons.wikimedia.org/w/api.php');
  Object.entries({ action: 'query', format: 'json', ...params }).forEach(([k, v]) => api.searchParams.set(k, v));
  const r = await fetch(api, { headers: { 'user-agent': UA } });
  return r.ok ? r.json() : null;
}

/**
 * Openverse: kho ảnh giấy phép tự do (gom Flickr và nhiều nơi khác), không cần khoá.
 * Chỉ nhận giấy phép cho dùng lại và sửa (CC BY, CC BY-SA, CC0, public domain); tiêu đề phải có tên máy.
 */
async function openverse(brand: string, name: string): Promise<Candidate[]> {
  const u = new URL('https://api.openverse.org/v1/images/');
  u.searchParams.set('q', `${brand} ${name}`);
  u.searchParams.set('license', 'by,by-sa,cc0,pdm');
  u.searchParams.set('page_size', '20');
  u.searchParams.set('mature', 'false');
  const r = await fetch(u, { headers: { 'user-agent': UA, accept: 'application/json' } });
  if (!r.ok) return [];
  const d = await r.json();
  const want = squash(name);
  const LIC: Record<string, string> = { by: 'CC BY', 'by-sa': 'CC BY-SA', cc0: 'CC0', pdm: 'Public domain' };
  return (d?.results ?? [])
    .filter((x: any) => squash(String(x.title ?? '')).includes(want) && (x.width ?? 1000) >= 400 && x.source !== 'wikimedia')
    .map((x: any): Candidate => ({
      source: 'openverse', provider: String(x.provider ?? x.source ?? 'Openverse').replace(/^\w/, (c) => c.toUpperCase()),
      file: '', thumb: x.thumbnail ?? x.url, url: x.url, page: x.foreign_landing_url ?? x.detail_url ?? x.url,
      artist: String(x.creator ?? 'Openverse').slice(0, 120),
      license: `${LIC[x.license] ?? String(x.license ?? '').toUpperCase()}${x.license_version && x.license !== 'pdm' && x.license !== 'cc0' ? ` ${x.license_version}` : ''}`,
      licenseUrl: x.license_url ?? '', w: x.width ?? 0, h: x.height ?? 0
    }));
}

/**
 * Nhiều ảnh ứng viên cho một mẫu máy (tối đa 8), theo thứ tự đáng tin:
 * 1. ảnh chính của mẫu trên Wikidata · 2. ảnh trong chuyên mục Commons mang tên máy
 * 3. file Commons có TÊN MÁY trong tiêu đề (tìm theo tiêu đề để không lẫn ảnh "chụp bằng máy X")
 * 4. Openverse (Flickr…), khi Commons còn thiếu. Mỗi nguồn lỗi thì bỏ qua, không làm hỏng cả danh sách.
 */
async function candidates(brand: string, model: string, qid: string, aliases: string[]): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const push = (c: Candidate | null) => { const k = c ? c.file || c.url : ''; if (c && !seen.has(k) && out.length < 8) { seen.add(k); out.push(c); } };
  const safe = async <T,>(f: () => Promise<T>, fallback: T) => { try { return await f(); } catch { return fallback; } };
  const names = [...new Set([model, ...aliases].filter(Boolean))].slice(0, 3);

  if (!qid) qid = (await safe(() => qidFromName(`${brand} ${model}`), null)) ?? '';
  if (qid) {
    const f = await safe(() => fileFromWikidata(qid), null);
    if (f) (await safe(() => commonsInfo({ titles: `File:${f}` }), [])).forEach((p) => push(toCandidate(p)));
  }
  for (const n of names) {
    if (out.length >= 8) break;
    (await safe(() => categoryFiles(brand, n), [])).forEach((p) => push(toCandidate(p)));
  }
  for (const n of names) {
    if (out.length >= 8) break;
    const pages = await safe(() => commonsInfo({ generator: 'search', gsrnamespace: '6', gsrlimit: '20', gsrsearch: `intitle:"${n.replace(/"/g, '')}" ${brand} filetype:bitmap` }), []);
    const want = squash(n);
    pages.filter((p: any) => squash(String(p.title)).includes(want)).forEach((p) => push(toCandidate(p)));
  }
  for (const n of names) {
    if (out.length >= 8) break;
    (await safe(() => openverse(brand, n), [])).forEach(push);
  }
  return out;
}

export default async function handler(req: any, res: any) {
  let qid = String(req.query?.qid ?? '').trim();
  let file = String(req.query?.file ?? '').trim().replace(/^File:/i, '');
  const q = String(req.query?.q ?? '').trim().slice(0, 80);
  // ?list=1&brand=…&model=…[&qid=…&alias=…]: trả nhiều ảnh để người dùng chọn
  if (req.query?.list) {
    const brand = String(req.query?.brand ?? '').trim().slice(0, 60);
    const model = String(req.query?.model ?? '').trim().slice(0, 80);
    const alias = ([] as string[]).concat(req.query?.alias ?? []).map((a) => String(a).slice(0, 80));
    if (!model) return res.status(400).json({ error: 'Thiếu tên mẫu' });
    if (qid && !/^Q\d+$/.test(qid)) return res.status(400).json({ error: 'qid không hợp lệ' });
    try {
      const items = await candidates(brand, model, qid, alias);
      res.setHeader('Cache-Control', items.length ? 'public, s-maxage=604800, stale-while-revalidate=86400' : 'public, s-maxage=3600');
      return res.status(200).json({ items });
    } catch (e) {
      return res.status(502).json({ error: e instanceof Error ? e.message : 'Lỗi' });
    }
  }
  if (!qid && !file && !q) return res.status(400).json({ error: 'Thiếu qid, file hoặc q' });
  if (qid && !/^Q\d+$/.test(qid)) return res.status(400).json({ error: 'qid không hợp lệ' });

  res.setHeader('Cache-Control', 'public, s-maxage=2592000, stale-while-revalidate=604800');
  try {
    if (!file && !qid && q) qid = (await qidFromName(q)) ?? '';
    if (!file && qid) file = (await fileFromWikidata(qid)) ?? '';
    if (!file) return res.status(200).json({ found: false });

    const api = new URL('https://commons.wikimedia.org/w/api.php');
    api.searchParams.set('action', 'query');
    api.searchParams.set('titles', `File:${file}`);
    api.searchParams.set('prop', 'imageinfo');
    api.searchParams.set('iiprop', 'url|extmetadata');
    api.searchParams.set('iiurlwidth', '1000');
    api.searchParams.set('format', 'json');
    const r = await fetch(api, { headers: { 'user-agent': UA } });
    const d = await r.json();
    const page: any = Object.values(d?.query?.pages ?? {})[0];
    const info = page?.imageinfo?.[0];
    if (!info) return res.status(200).json({ found: false });
    const meta = info.extmetadata ?? {};
    return res.status(200).json({
      found: true,
      url: info.thumburl ?? info.url,
      page: info.descriptionurl,
      artist: meta.Artist?.value ? stripHtml(meta.Artist.value) : 'Wikimedia Commons',
      license: meta.LicenseShortName?.value ?? '',
      licenseUrl: meta.LicenseUrl?.value ?? ''
    });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: e instanceof Error ? e.message : 'Lỗi' });
  }
}
