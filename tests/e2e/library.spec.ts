import { expect, test, type Page } from '@playwright/test';
import { FakeSupabase } from './fakeSupabase';
import { idb, mockApis } from './helpers';

/* Thêm máy thư viện chưa có: tự kiểm tra tên, tự tìm thông số và lưu vào thư viện */

const T2 = {
  id: 'contax-t2', action: 'add', at: '2026-12-28', ai: true,
  source: { name: 'Camera-wiki.org: Contax T2', url: 'https://camera-wiki.org/wiki/Contax_T2' },
  set: {
    brand: 'Contax', model: 'T2', media: 'film', camera_type: 'compact', release: { year: 1990 }, film: { format: '135' },
    lens: { kind: 'built_in', configurations: [{ role: 'taking_lens', focal_length_min_mm: 38, focal_length_max_mm: 38, max_aperture_wide_f: 2.8, max_aperture_tele_f: 2.8, elements: 5, groups: 4 }] },
    shutter: { slowest_s: 1, fastest_s: 0.002 }, body: { weights: [{ g: 295 }] }, power: { batteries: [{ type: 'CR123A', count: 1 }] }
  }
};
const found = { found: true, match: 'exact', verified: true, grounded: true, brand: 'Contax', model: 'T2', confidence: 'high', sources: [T2.source], entry: T2, shared: true };

async function start(page: Page, reply: (b: { brand: string; model: string; fresh?: boolean }) => unknown, opts: { signedIn?: boolean; wait?: Promise<void> } = {}) {
  await mockApis(page);
  const server = new FakeSupabase();
  await server.attach(page.context());
  if (opts.signedIn !== false) await page.addInitScript((s) => localStorage.setItem('camera-cabinet-auth', s), JSON.stringify(server.session()));
  const asked: string[] = [];
  await page.route('**/api/specs', async (r) => {
    const b = r.request().postDataJSON();
    asked.push(`${b.brand} ${b.model}`);
    await opts.wait;
    await r.fulfill({ json: reply(b) });
  });
  return asked;
}
async function pick(page: Page, brand: string, model: string) {
  await page.getByRole('button', { name: /Chọn hãng/ }).click();
  await page.getByLabel('Tìm hãng').fill(brand);
  await page.locator('[aria-label="Danh sách hãng"] .pick-row').first().click();
  await page.getByLabel('Tìm mẫu').fill(model);
  await page.locator('.pick-free').click();
}

test('máy thư viện chưa có: tự tìm, tự điền, lần sau tìm là ra', async ({ page }) => {
  const asked = await start(page, () => found);
  await page.goto('/them');
  await pick(page, 'contax', 'T2');
  await expect(page.getByText('Có trong thư viện:')).toContainText('Contax T2');
  await expect(page.locator('.toggle.on').first()).toHaveText('PNS');
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await page.waitForURL(/\/may\//);
  await expect(page.locator('.spec-rows')).toContainText('295');
  await expect(page.locator('.quality-chip')).toHaveCount(0);
  await expect(page.locator('.spec-card')).toContainText('Thông số do AI tổng hợp');
  const [cam] = await idb<{ type: string; lens: { focal: number } }>(page, 'cameras');
  expect([cam.type, cam.lens.focal]).toEqual(['PNS', 38]);

  await page.goto('/them');
  await page.getByRole('button', { name: /Chọn mẫu/ }).click();
  await page.getByLabel('Tìm mẫu').fill('contax t2');
  await expect(page.locator('[aria-label="Danh sách mẫu"] .pick-row').first()).toContainText('Contax T2');
  expect(asked).toEqual(['Contax T2']);
});

test('lưu máy khi đang tìm: trang chi tiết chờ tiếp rồi hiện thông số, điền loại máy', async ({ page }) => {
  let go = () => {};
  await start(page, () => found, { wait: new Promise<void>((r) => { go = r; }) });
  await page.goto('/them');
  await pick(page, 'contax', 'T2');
  await expect(page.getByText('Đang kiểm tra tên và tìm thông số')).toBeVisible();
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await page.waitForURL(/\/may\//);
  await expect(page.getByText('Đang tìm thông số…')).toBeVisible();
  go();
  await expect(page.locator('.spec-rows')).toContainText('295');
  await expect.poll(async () => (await idb<{ type: string; lens: { focal: number } }>(page, 'cameras')).map((c) => [c.type, c.lens.focal])).toEqual([['PNS', 38]]);
});

test('gõ sai tên: hỏi lại, bấm là đổi sang tên đúng', async ({ page }) => {
  await start(page, () => ({ ...found, match: 'typo' }));
  await page.goto('/them');
  await pick(page, 'contax', 'TT2');
  await expect(page.locator('.model-check')).toContainText('Không có máy nào tên “Contax TT2”. Có phải là Contax T2?');
  await page.getByRole('button', { name: 'Dùng tên này' }).click();
  await expect(page.locator('.input.picker')).toHaveText(['Contax', 'T2']);
  await expect(page.getByText('Có trong thư viện:')).toContainText('Contax T2');
});

test('gõ sai tên nhưng đã lưu: trang chi tiết vẫn hỏi, giữ tên thì không hỏi lại nữa', async ({ page }) => {
  await start(page, () => ({ ...found, match: 'typo' }));
  await page.goto('/them');
  await pick(page, 'contax', 'TT2');
  await expect(page.locator('.model-check')).toContainText('Có phải là');
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await page.waitForURL(/\/may\//);
  await page.reload();
  await expect(page.locator('.model-check')).toContainText('Có phải là Contax T2?');
  await page.getByRole('button', { name: 'Giữ tên đã gõ' }).click();
  await expect(page.locator('.model-check')).toContainText('Mẫu này chưa có trong thư viện');
  await page.reload();
  await expect(page.locator('.model-check')).toContainText('Mẫu này chưa có trong thư viện');
  await expect(page.locator('.model-check')).not.toContainText('Có phải là');
});

test('máy không có thật: báo không tìm thấy, gợi ý máy gần giống, vẫn lưu được', async ({ page }) => {
  const asked = await start(page, () => ({ found: false, match: 'none', suggestions: [{ brand: 'Canon', model: 'AE-1' }] }));
  await page.goto('/them');
  await pick(page, 'canon', 'AE-99');
  await expect(page.locator('.model-check')).toContainText('Không tìm thấy máy nào tên “Canon AE-99”');
  await expect(page.locator('.model-check').getByRole('button', { name: 'Canon AE-1' })).toBeVisible();
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await page.waitForURL(/\/may\//);
  await page.locator('.model-check').getByRole('button', { name: 'Canon AE-1' }).click();
  await expect(page.locator('.spec-card')).toContainText('Canon AE-1');
  expect((await idb<{ model: string }>(page, 'cameras')).map((c) => c.model)).toEqual(['AE-1']);
  expect(asked).toHaveLength(1);
});

test('mẫu người khác đã tra: tải về khi mở app, dùng được cả khi máy chủ lỗi', async ({ page }) => {
  await start(page, () => found, { signedIn: false });
  await page.route('**/api/library', (r) => r.fulfill({ json: { models: [T2, { id: 'hong' }] } }));
  await page.goto('/them');
  await expect.poll(async () => (await idb<{ key: string }>(page, 'settings')).some((s) => s.key === 'aiLibrary')).toBe(true);
  await page.route('**/api/library', (r) => r.fulfill({ status: 503, json: {} }));
  await page.reload();
  await page.getByRole('button', { name: /Chọn mẫu/ }).click();
  await page.getByLabel('Tìm mẫu').fill('contax t2');
  await expect(page.locator('[aria-label="Danh sách mẫu"] .pick-row').first()).toContainText('Thông số');
});

test('chưa đăng nhập: không tự gửi tên máy đi đâu, thêm máy như thường', async ({ page }) => {
  const asked = await start(page, () => found, { signedIn: false });
  await page.goto('/them');
  await pick(page, 'contax', 'T2');
  await expect(page.locator('.leaving')).toHaveCount(0); // bảng chọn mẫu trượt xuống xong (trong đó cũng có dòng chữ này)
  await expect(page.getByText('Chưa có trong thư viện')).toBeVisible();
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await page.waitForURL(/\/may\//);
  expect(asked).toEqual([]);
});

test('sửa mẫu do AI tra: đóng góp giữ cả phần AI đã điền', async ({ page }) => {
  await start(page, () => found);
  await page.goto('/them');
  await pick(page, 'contax', 'T2');
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await page.waitForURL(/\/may\//);
  await page.getByRole('button', { name: 'Sửa thông số' }).click();
  await page.getByLabel('Khối lượng (g)').fill('300');
  await page.getByRole('button', { name: 'Lưu đóng góp' }).click();
  await expect(page.locator('.spec-rows')).toContainText('300');
  await expect(page.locator('.spec-rows')).toContainText('CR123A');
  const rows = await idb<{ key: string; value: { c: { action: string; set: Record<string, any> } }[] }>(page, 'settings');
  const c = rows.find((r) => r.key === 'catalogContrib')!.value[0].c;
  expect([c.action, c.set.brand, c.set.release.year, c.set.body.weights[0].g]).toEqual(['add', 'Contax', 1990, 300]);
});

test('gõ gần đúng: danh sách nói rõ là mẫu gần giống', async ({ page }) => {
  await start(page, () => found);
  await page.goto('/them');
  await page.getByRole('button', { name: /Chọn mẫu/ }).click();
  await page.getByLabel('Tìm mẫu').fill('olympsu xa');
  await expect(page.getByText('Không có tên nào đúng như vậy. Ý bạn là:')).toBeVisible();
  await expect(page.locator('[aria-label="Danh sách mẫu"] .pick-row').first()).toContainText('Olympus XA');
});

test('mở danh sách trước khi thư viện tải xong: tải xong là hiện mẫu, không báo nhầm là không có', async ({ page }) => {
  await start(page, () => found);
  let go = () => {};
  const wait = new Promise<void>((r) => { go = r; });
  await page.route('**/assets/catalog-*.js', async (r) => { await wait; await r.continue(); });
  await page.goto('/them');
  await page.getByRole('button', { name: /Chọn mẫu/ }).click();
  await page.getByLabel('Tìm mẫu').fill('olympus xa');
  await expect(page.locator('[aria-label="Danh sách mẫu"] .pick-row')).toHaveCount(0);
  go();
  await expect(page.locator('[aria-label="Danh sách mẫu"] .pick-row').first()).toContainText('Olympus XA');
});
