// Tra thông số: kiểm tra tên máy, chỉ lưu máy có thật vào thư viện chung. Chạy: npm test
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { applyAi, applyContributions } from '../../scripts/catalog-merge.mjs';

registerHooks({ resolve: (s, ctx, next) => next(s.startsWith('./_') && s.endsWith('.js') ? s.replace(/\.js$/, '.ts') : s, ctx) });
console.warn = () => {};
Object.assign(process.env, { GEMINI_API_KEY: 'test-gemini', PRICE_TOKEN: 'test-owner', GITHUB_TOKEN: 'test-gh', GITHUB_REPO: 'a/b', EBAY_CLIENT_ID: 'test-id', EBAY_CLIENT_SECRET: 'test-secret' });
for (const k of ['GEMINI_MODEL', 'GEMINI_SEARCH', 'AI_LIBRARY_BRANCH']) delete process.env[k];
const { default: specs } = await import('../../api/specs.ts');
const { default: library } = await import('../../api/library.ts');
const { mentions, wikiText } = await import('../../api/_refs.ts');

/* ---------- Máy chủ ngoài giả ---------- */
let wiki, ai, ebay, repo, asked, puts, github;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const say = (o) => json({ candidates: [{ content: { parts: [{ text: '```json\n' + JSON.stringify(o) + '\n```' }] } }] });
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  if (url.pathname.endsWith('/api.php')) {
    if (url.host !== 'camera-wiki.org') return json({}, 429); // Wikipedia hay chặn khi hỏi dồn
    const q = url.searchParams.get('gsrsearch') ?? url.searchParams.get('titles');
    const pages = (Object.entries(wiki).find(([k]) => k.toLowerCase() === q.toLowerCase())?.[1] ?? []).map(([title, content], i) => ({ title, index: i + 1, revisions: [{ slots: { main: { content } } }] }));
    return json(pages.length ? { query: { pages } } : { batchcomplete: true });
  }
  if (url.host === 'generativelanguage.googleapis.com') { const p = JSON.parse(init.body).contents[0].parts[0].text; asked.push(p); return say(ai(p)); }
  if (url.host === 'api.ebay.com') return url.pathname.includes('oauth2') ? json({ access_token: 'x' }) : json({ itemSummaries: ebay });
  if (url.host === 'api.github.com') {
    if (github === 'down') return json({}, 500);
    assert.match(url.pathname, /^\/repos\/a\/b\/contents\/(catalog-ai\.json)?$/);
    if (init.method === 'PUT') {
      const b = JSON.parse(init.body);
      assert.equal(b.branch, 'thu-vien-ai');
      puts++;
      if (b.sha !== repo.sha) return json({}, 409);
      if (github === 'race') { github = 'ok'; repo = { sha: 'other', text: JSON.stringify({ models: [{ id: 'nguoi-khac', action: 'add', ai: true, set: {} }] }) }; return json({}, 409); }
      repo = { sha: `s${puts}`, text: Buffer.from(b.content, 'base64').toString('utf8') };
      return json({});
    }
    assert.equal(url.searchParams.get('ref'), 'thu-vien-ai');
    return url.pathname.endsWith('.json') ? new Response(repo.text) : json([{ name: 'catalog-ai.json', sha: repo.sha }]);
  }
  throw new Error('không được gọi ra ngoài: ' + url);
};
beforeEach(() => { wiki = {}; ebay = []; asked = []; puts = 0; github = 'ok'; repo = { sha: 's0', text: '{"models":[]}' }; });
const saved = () => JSON.parse(repo.text).models;
async function call(handler, method, body) {
  let status = 200, data; const headers = {};
  const res = { status(n) { status = n; return res; }, json(b) { data = b; return res; }, setHeader(k, v) { headers[k] = v; } };
  await handler({ method, headers: { 'x-kho-token': 'test-owner' }, body }, res);
  return { status, data, headers };
}
const look = async (brand, model, more = {}) => (await call(specs, 'POST', { brand, model, ...more })).data;
const full = (o) => ({
  match: 'exact', suggestions: [], aliases: [], year: 1990, kind: 'compact', film_format: '135', lens_kind: 'built_in', focal_min_mm: 38, focal_max_mm: 38, aperture_wide: 2.8, aperture_tele: 2.8,
  elements: 5, groups: 4, focus_method: 'autofocus', min_focus_m: 0.7, exposure_modes: ['program'], shutter_slowest: '1s', shutter_fastest: '1/500', flash_built_in: true,
  batteries: [{ type: 'CR123A', count: 1 }], width_mm: 119, height_mm: 66, depth_mm: 33, weight_g: 295, note_vi: 'Thân titan', from_memory: [], confidence: 'high', ...o
});
const page = (name) => [[name, `The '''${name}''' is a [[35mm]] camera with a lens and a shutter. `.repeat(4)]];

test('máy có thật, thư viện chưa có: AI đọc trang wiki, tự lưu vào kho chung, người sau thấy ngay', async () => {
  wiki['Contax T2'] = page('Contax T2');
  ai = () => full({ brand: 'Contax', model: 'T2' });
  const r = await look('contax', 't2');
  assert.match(asked[0], /REFERENCE 1: Contax T2 \(Camera-wiki\.org\)[\s\S]*is a 35mm camera/);
  assert.equal(r.match, 'exact'); assert.equal(r.verified, true); assert.equal(r.shared, true);
  assert.equal(r.sources[0].url, 'https://camera-wiki.org/wiki/Contax_T2');
  const [e] = saved();
  assert.equal(e.id, 'contax-t2'); assert.equal(e.action, 'add'); assert.equal(e.thin, undefined);
  assert.deepEqual(e.set.lens.configurations[0], { role: 'taking_lens', focal_length_min_mm: 38, focal_length_max_mm: 38, max_aperture_wide_f: 2.8, max_aperture_tele_f: 2.8, elements: 5, groups: 4 });
  assert.deepEqual(e.set.shutter, { slowest_s: 1, fastest_s: 0.002 });
  assert.equal(JSON.stringify(e).includes('null'), false);
  // tra lại không ghi trùng; app đọc được qua /api/library
  await look('Contax', 'T2', { fresh: true });
  assert.equal(saved().length, 1); assert.equal(puts, 1);
  const lib = await call(library, 'GET');
  assert.equal(lib.data.models[0].id, 'contax-t2'); assert.match(lib.headers['cache-control'], /s-maxage/);
});

test('gõ sai tên: trả về tên đúng, đọc trang của máy đúng rồi mới điền số, chỉ lưu tên đúng', async () => {
  wiki['Yashica T4'] = page('Yashica T4');
  ai = (p) => (/REFERENCE 1/.test(p) ? full({ brand: 'Yashica', model: 'T4', weight_g: 190 }) : full({ match: 'typo', brand: 'Yashica', model: 'T4', weight_g: 999 }));
  const r = await look('Yashika', 'T4');
  assert.equal(r.match, 'typo'); assert.equal(`${r.brand} ${r.model}`, 'Yashica T4'); assert.equal(r.weight_g, 190);
  assert.equal(asked.length, 2);
  assert.deepEqual(saved().map((e) => e.id), ['yashica-t4']);
});

test('AI bảo đúng tên nhưng lại trả về máy khác: vẫn coi là gõ sai', async () => {
  wiki['Contax T3'] = page('Contax T3');
  ai = () => full({ match: 'exact', brand: 'Contax', model: 'T3' });
  assert.equal((await look('Contex', 'T3')).match, 'typo');
});

test('máy không có thật: không lưu, chỉ gợi ý máy có trong thư viện', async () => {
  ai = () => ({ match: 'none', suggestions: [{ brand: 'Canon', model: 'AE-1' }, { brand: 'Canon', model: 'AE-98 Bịa' }] });
  const r = await look('Canon', 'AE-99');
  assert.equal(r.found, false); assert.equal(r.match, 'none');
  assert.deepEqual(r.suggestions, [{ brand: 'Canon', model: 'AE-1' }]);
  assert.equal(puts, 0);
});

test('AI bịa thông số cho máy không có thật: không có bằng chứng thì không lưu', async () => {
  ai = () => full({ brand: 'Nikon', model: 'SuperShot 9000' });
  const r = await look('Nikon', 'SuperShot 9000');
  assert.equal(r.found, true); assert.equal(r.verified, false); assert.equal(r.confidence, 'low'); assert.equal(r.entry, undefined);
  assert.equal(puts, 0);
});

test('máy mới chưa có trang wiki: nhiều người bán trên eBay thì tính là có thật; AI không chắc thì chỉ lưu tên', async () => {
  const item = (seller, title = 'Kodak Ektar H35 Half Frame Film Camera') => ({ title, seller: { username: seller }, categories: [{ categoryName: 'Film Cameras' }] });
  ebay = [item('a'), item('b'), item('c')];
  ai = () => full({ brand: 'Kodak', model: 'Ektar H35', confidence: 'low' });
  const r = await look('Kodak', 'Ektar H35');
  assert.equal(r.verified, true); assert.equal(r.grounded, false); assert.equal(r.confidence, 'low');
  assert.equal(saved()[0].thin, true); assert.equal(saved()[0].set.body, undefined);
  // lần sau tra được đầy đủ thì thay bản chỉ có tên
  wiki['Kodak Ektar H35'] = page('Kodak Ektar H35');
  ai = () => full({ brand: 'Kodak', model: 'Ektar H35' });
  await look('Kodak', 'Ektar H35', { fresh: true });
  assert.equal(saved().length, 1); assert.equal(saved()[0].thin, undefined); assert.equal(saved()[0].set.body.weights[0].g, 295);
  // một shop đăng ba tin thì chưa đủ
  ebay = [item('a', 'Leica M99 camera'), item('a', 'Leica M99 camera'), item('a', 'Leica M99 camera')];
  ai = () => full({ brand: 'Leica', model: 'M99' });
  assert.equal((await look('Leica', 'M99')).verified, false);
});

test('mẫu đã có thông số từ hãng: tra được nhưng không ghi đè', async () => {
  wiki['Canon AE-1'] = page('Canon AE-1');
  ai = () => full({ brand: 'Canon', model: 'AE-1', kind: 'slr' });
  assert.equal((await look('Canon', 'AE-1')).entry, undefined);
  assert.equal(puts, 0);
});

test('mẫu thư viện mới có tên: điền thêm vào đúng mã cũ', async () => {
  wiki['Nikon FM2'] = page('Nikon FM2');
  ai = () => full({ brand: 'Nikon', model: 'FM2', kind: 'slr', lens_kind: 'interchangeable', mount: 'Nikon F' });
  const { entry } = await look('nikon', 'fm2');
  assert.equal(entry.action, 'edit'); assert.equal(entry.set.brand, undefined); assert.equal(entry.set.lens.mount, 'Nikon F');
});

test('số vô lý và link lạ trong câu trả lời bị bỏ', async () => {
  wiki['Olympus XA2'] = [['Olympus XA2', '#REDIRECT [[Olympus XA]]']];
  wiki['Olympus XA'] = page('Olympus XA');
  ai = () => full({ brand: 'Olympus', model: 'XA2', weight_g: 9e9, year: 3000, shutter_fastest: 'nhanh', focal_min_mm: '35', note_vi: 'Mua tại https://spam.example ngay', kind: 'tàu vũ trụ' });
  const r = await look('Olympus', 'XA2');
  assert.equal(r.verified, true); // trang chuyển hướng cũng là bằng chứng máy có thật
  assert.equal(r.sources[0].url, 'https://camera-wiki.org/wiki/Olympus_XA');
  for (const k of ['weight_g', 'year', 'shutter_fastest', 'focal_min_mm', 'kind']) assert.equal(r[k], null, k);
  assert.equal(r.note_vi, 'Mua tại ngay');
});

test('hai người lưu cùng lúc: không mất mẫu của ai; GitHub hỏng: vẫn có kết quả và lần sau lưu bù', async () => {
  wiki['Contax G1'] = page('Contax G1');
  ai = () => full({ brand: 'Contax', model: 'G1' });
  github = 'race';
  assert.equal((await look('Contax', 'G1')).shared, true);
  assert.deepEqual(saved().map((e) => e.id), ['nguoi-khac', 'contax-g1']);

  wiki['Contax G2'] = page('Contax G2');
  ai = () => full({ brand: 'Contax', model: 'G2' });
  github = 'down';
  const r = await look('Contax', 'G2');
  assert.equal(r.found, true); assert.equal(r.shared, false); assert.equal(r.entry.id, 'contax-g2');
  assert.equal((await call(library, 'GET')).status, 503);
  github = 'ok';
  assert.equal((await look('Contax', 'G2')).shared, true);
  assert.equal(saved().at(-1).id, 'contax-g2');
});

test('nhận tên máy trong trang: đúng nguyên tên, không lẫn máy khác', () => {
  assert.ok(mentions('The Canon AE1 and AE 1 Program', 'AE-1') >= 0);
  assert.ok(mentions('Olympus μ[mju:]-II', 'mju II') >= 0);
  assert.equal(mentions('Olympus XA2', 'XA'), -1);
  assert.equal(mentions('Canon AE-1', 'AE-10'), -1);
  assert.equal(wikiText("'''XA''' by [[Olympus|Olympus Co.]] <ref>x</ref>{{Flickr image|a=b}}").trim(), 'XA by Olympus Co.');
});

test('gộp vào thư viện: AI xếp dưới số liệu có người kiểm tra', () => {
  const base = [{ id: 'a-1', brand: 'A', model: '1', quality: 'metadata_only' }, { id: 'a-2', brand: 'A', model: '2', quality: 'manual_reviewed', release: { year: 1980 } }];
  const ai2 = [
    { id: 'a-1', action: 'edit', set: { release: { year: 1970 } }, source: { name: 'W', url: 'https://w' } },
    { id: 'a-2', action: 'edit', set: { release: { year: 1999 } } },
    { id: 'a-3', action: 'add', set: { brand: 'A', model: '3' }, thin: true },
    { id: 'a-hai', action: 'add', set: { brand: 'a', model: ' 2' } }
  ];
  const out = applyAi(base, ai2);
  assert.deepEqual(out.map((m) => [m.id, m.quality, m.release?.year]), [['a-1', 'ai', 1970], ['a-2', 'manual_reviewed', 1980], ['a-3', 'metadata_only', undefined]]);
  assert.equal(out[0].sources[0].url, 'https://w');
  // có người sửa rồi thì không còn là mục của AI
  const [m] = applyContributions(out, [{ id: 'a-1', action: 'edit', at: '2026-01-01', set: { release: { year: 1971 } } }]);
  assert.equal(m.quality, 'community_reviewed'); assert.equal(m.ai, undefined); assert.equal(m.release.year, 1971);
});
