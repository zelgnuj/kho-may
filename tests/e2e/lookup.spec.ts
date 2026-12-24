import { expect, test } from '@playwright/test';
import { idb, importSample, mockApis } from './helpers';
import { FakeSupabase } from './fakeSupabase';

const LOGIN = { status: 401, json: { code: 'login', error: 'Cần đăng nhập' } };

test('tra giá khi chưa đăng nhập: không tự gọi máy chủ, bấm tra thì chỉ chỗ đăng nhập', async ({ page }) => {
  await mockApis(page);
  let calls = 0;
  await page.route('**/api/price', (r) => { calls++; return r.fulfill(LOGIN); });
  await importSample(page);
  await page.goto('/');
  await page.waitForTimeout(2500); // app tự tra sau 1,5 giây
  expect(calls).toBe(0);

  const xa = (await idb<{ id: string; model: string }>(page, 'cameras')).find((c) => c.model === 'XA')!;
  await page.goto(`/may/${xa.id}`);
  await page.getByRole('button', { name: 'Tự tra giá' }).click();
  await expect(page.locator('.toast')).toContainText('Cần đăng nhập ở Cài đặt → Tài khoản');
  expect(calls).toBe(1);
});

test('tra giá khi đã đăng nhập: gửi phiên đăng nhập, số lượt lấy theo máy chủ, hết lượt thì dừng', async ({ page, context }) => {
  const server = new FakeSupabase();
  await server.attach(context);
  const session = server.session();
  await mockApis(page);
  const auth: (string | undefined)[] = [];
  let used = 40, pings = 0;
  await page.route('**/api/price', (r) => {
    if (r.request().postDataJSON().ping) { pings++; return r.fulfill({ json: { ok: true, providers: ['compsniper'], quota: { used, limit: 40 } } }); }
    auth.push(r.request().headers()['authorization']);
    if (auth.length > 1) return r.fulfill({ status: 429, json: { code: 'limit', per: 'month', limit: 40, quota: { used: 40, limit: 40 } } });
    return r.fulfill({ json: {
      usd: { low: 80, median: 100, high: 120 }, vnd: { low: 2000000, median: 2400000, high: 3000000 }, basis: 'sold', confidence: 'medium', includes: '', note: 'test', sources: [],
      compsniperUsed: true, quota: { used: 39, limit: 40 }
    } });
  });
  await importSample(page); // 4 máy chưa có giá
  await page.evaluate((s) => localStorage.setItem('camera-cabinet-auth', s), JSON.stringify(session));
  await page.goto('/');
  await expect.poll(() => auth.length, { timeout: 15000 }).toBe(2);
  expect(auth).toEqual([`Bearer ${session.access_token}`, `Bearer ${session.access_token}`]);
  await expect.poll(async () => (await idb<{ marketValue?: number }>(page, 'cameras')).filter((c) => c.marketValue === 2400000).length).toBe(1);

  await page.goto('/cai-dat/tra-gia');
  await expect(page.getByText('40 / 40')).toBeVisible();
  await expect(page.getByText('Mỗi tài khoản có 40 lượt tra mới mỗi tháng')).toBeVisible();
  await expect.poll(() => pings).toBe(1); // mở lại app: chỉ hỏi còn lượt không
  await page.waitForTimeout(500);
  expect(auth).toHaveLength(2);

  used = 0; // máy chủ sang kỳ mới, số trên máy là số cũ → tự lấy lại, không bị kẹt ở "hết lượt"
  await page.reload();
  await expect.poll(() => auth.length, { timeout: 8000 }).toBe(3);
});
