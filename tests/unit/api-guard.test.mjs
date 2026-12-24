// API tra giá / thông số: phải đăng nhập, đếm lượt theo tài khoản, kết quả dùng chung. Chạy: npm test
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// File trong api/ import nhau bằng đuôi .js (Vercel cần vậy); Node chạy thẳng TypeScript thì phải đổi về .ts
registerHooks({ resolve: (s, ctx, next) => next(s.startsWith('./_') && s.endsWith('.js') ? s.replace(/\.js$/, '.ts') : s, ctx) });
console.warn = () => {}; // "Runtime Cache unavailable": trên máy dùng bộ nhớ trong tiến trình

for (const k of ['PRICE_TOKEN', 'EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET', 'ANTHROPIC_API_KEY']) delete process.env[k];
process.env.COMPSNIPER_API_KEY = 'test-comp';
process.env.GEMINI_API_KEY = 'test-gemini';
process.env.PRICE_LIMIT = '3';
process.env.SPECS_LIMIT = '2';
const { default: price } = await import('../../api/price.ts');
const { default: specs } = await import('../../api/specs.ts');

/* ---------- Máy chủ ngoài giả ---------- */
let calls, comps, supabase, gemini;
const sold = (title, n = 5) => Array.from({ length: n }, (_, i) => ({ title, url: 'https://ebay.com/x', soldPrice: 90 + i * 5, soldCurrency: 'USD', conditionId: 3000 }));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  if (url.pathname === '/auth/v1/user') {
    calls.auth++;
    if (supabase !== 'ok') { if (supabase === 'down') throw new Error('down'); return json({}, supabase); }
    const jwt = init.headers.authorization.slice(7);
    return json(JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url')).user);
  }
  if (url.host === 'api.compsniper.com') { calls.comps++; await new Promise((r) => setTimeout(r, 2)); return comps(url.searchParams.get('keyword')); }
  if (url.host === 'generativelanguage.googleapis.com') { calls.gemini++; return gemini(); }
  if (url.host === 'open.er-api.com') return json({ rates: { VND: 25000 } });
  throw new Error('không được gọi ra ngoài: ' + url);
};
beforeEach(() => {
  calls = { auth: 0, comps: 0, gemini: 0 };
  supabase = 'ok';
  comps = (k) => json({ items: sold(k) });
  gemini = () => json({ candidates: [{ content: { parts: [{ text: '```json\n{"found":true,"brand":"Pentax","model":"17","year":2024,"confidence":"high","sources":[]}\n```' }] } }] });
});

const jwt = (uid, { exp = Date.now() / 1000 + 3600, ...user } = {}) =>
  `h.${Buffer.from(JSON.stringify({ sub: uid, exp, user: { id: uid, ...user } })).toString('base64url')}.s`;
async function call(handler, body, headers = {}) {
  let status = 200, data;
  const res = { status(n) { status = n; return res; }, json(b) { data = b; return res; } };
  await handler({ method: 'POST', headers, body }, res);
  return { status, data };
}
const as = (uid, opts) => ({ authorization: `Bearer ${jwt(uid, opts)}` });
const cam = (model) => ({ brand: 'Olympus', model, type: 'COMPACT' });

test('không đăng nhập, phiên hết hạn, phiên giả, tài khoản ẩn danh: bị chặn, không tốn lượt nguồn giá', async () => {
  for (const h of [{}, { authorization: 'Bearer rác' }, as('u', { exp: 1000 })]) {
    const r = await call(price, cam('A1'), h);
    assert.equal(r.status, 401); assert.equal(r.data.code, 'login');
  }
  assert.equal(calls.auth, 0); // chuỗi vô nghĩa thì khỏi hỏi Supabase
  supabase = 403;
  assert.equal((await call(price, cam('A1'), as('u'))).status, 401);
  supabase = 'ok';
  assert.equal((await call(price, cam('A1'), as('u', { is_anonymous: true }))).status, 401);
  assert.equal((await call(specs, { brand: 'Pentax', model: '17' })).status, 401);
  assert.equal(calls.comps + calls.gemini, 0);
});

test('Supabase không trả lời: báo bận chứ không bảo đăng nhập lại', async () => {
  for (const s of ['down', 500]) {
    supabase = s;
    const r = await call(price, cam('A2'), as('u'));
    assert.equal(r.status, 503); assert.equal(r.data.code, 'busy');
  }
});

test('một người tra, người sau dùng lại giá đó và không mất lượt', async () => {
  const a = await call(price, cam('XA-2'), as('share-a'));
  assert.equal(a.status, 200);
  assert.equal(a.data.usd.median, 100); assert.equal(a.data.vnd.median, 2500000);
  assert.deepEqual(a.data.quota, { used: 1, limit: 3, per: 'month' });
  const b = await call(price, { brand: ' olympus ', model: 'xa 2', type: 'COMPACT' }, as('share-b'));
  assert.equal(b.data.usd.median, 100);
  assert.equal(b.data.compsniperUsed, false);
  assert.equal(b.data.quota.used, 0);
  assert.equal(calls.comps, 1);
});

test('hết lượt: chặn tài khoản đó, mẫu đã có giá chung vẫn xem được, người khác không ảnh hưởng', async () => {
  for (const m of ['Q1', 'Q2', 'Q3']) assert.equal((await call(price, cam(m), as('heavy'))).status, 200);
  const r = await call(price, cam('Q4'), as('heavy'));
  assert.equal(r.status, 429); assert.equal(r.data.code, 'limit'); assert.equal(r.data.limit, 3);
  assert.equal(calls.comps, 3);
  assert.equal((await call(price, cam('Q1'), as('heavy'))).status, 200);
  assert.equal((await call(price, cam('Q4'), as('other'))).status, 200);
});

test('gọi dồn nhiều lượt cùng lúc cũng không vượt hạn mức', async () => {
  const all = await Promise.all(Array.from({ length: 12 }, (_, i) => call(price, cam(`P${i}`), as('burst'))));
  assert.equal(all.filter((r) => r.status === 200).length, 3);
  assert.equal(calls.comps, 3);
});

test('nguồn giá hết lượt hoặc hỏng: trả lại lượt, không ghi nhớ là "không có dữ liệu"', async () => {
  comps = () => json({}, 429);
  const gone = await call(price, cam('R1'), as('refund'));
  assert.equal(gone.status, 503); assert.equal(gone.data.compsniperExhausted, true); assert.equal(gone.data.quota.used, 0);
  comps = () => json({}, 500);
  const broken = await call(price, cam('R1'), as('refund'));
  assert.equal(broken.status, 502); assert.equal(broken.data.quota.used, 0);
  comps = (k) => json({ items: sold(k) });
  assert.equal((await call(price, cam('R1'), as('refund'))).data.usd.median, 100);
});

test('tra được nhưng không đủ dữ liệu: ghi nhớ để không tra lại hoài', async () => {
  comps = () => json({ items: [] });
  assert.equal((await call(price, cam('N1'), as('none'))).data.vnd.median, null);
  assert.equal((await call(price, cam('N1'), as('none'))).status, 200);
  assert.equal(calls.comps, 1);
});

test('mã của chủ dự án: không cần đăng nhập, không bị đếm; mã sai thì vẫn phải đăng nhập', async () => {
  process.env.PRICE_TOKEN = 'test-owner';
  try {
    for (const m of ['O1', 'O2', 'O3', 'O4']) {
      const r = await call(price, cam(m), { 'x-kho-token': 'test-owner' });
      assert.equal(r.status, 200); assert.equal(r.data.quota, undefined);
    }
    assert.equal((await call(price, cam('O5'), { 'x-kho-token': 'sai' })).status, 401);
  } finally { delete process.env.PRICE_TOKEN; }
});

test('kiểm tra kết nối: không tốn lượt, trả về số lượt đang có', async () => {
  const r = await call(price, { ping: true }, as('ping'));
  assert.deepEqual(r.data.providers, ['compsniper']);
  assert.deepEqual(r.data.quota, { used: 0, limit: 3, per: 'month' });
  assert.equal(calls.comps, 0);
});

test('thông số: dùng chung kết quả, bấm tra lại thì tra mới, có hạn mức mỗi ngày', async () => {
  const m = { brand: 'Pentax', model: '17' };
  assert.equal((await call(specs, m, as('s1'))).data.year, 2024);
  assert.equal((await call(specs, m, as('s2'))).data.year, 2024);
  assert.equal(calls.gemini, 1);
  await call(specs, { ...m, fresh: true }, as('s1'));
  assert.equal(calls.gemini, 2);
  const r = await call(specs, { ...m, fresh: true }, as('s1'));
  assert.equal(r.status, 429); assert.equal(r.data.per, 'day');
});
