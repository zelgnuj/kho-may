import { expect, test, type Page } from '@playwright/test';
import { idb, importSample, mockApis } from './helpers';

interface Cam { id: string; model: string; edcAt?: number | null }
const cam = async (page: Page, model: string) => (await idb<Cam>(page, 'cameras')).find((c) => c.model === model)!;
const edc = (page: Page) => page.locator('section[aria-label="EDC"]');
const names = (page: Page) => edc(page).locator('.edc-card .name').allTextContents();

/** Thêm vài máy có sẵn dữ liệu để danh sách đủ dài mà cuộn */
const fill = (page: Page, n: number, carry: string[]) => page.evaluate(([count, names]) => new Promise<void>((res) => {
  const r = indexedDB.open('kho-may');
  r.onsuccess = () => {
    const t = r.result.transaction('cameras', 'readwrite'); const s = t.objectStore('cameras');
    s.getAll().onsuccess = (e) => {
      const all = (e.target as IDBRequest).result as Record<string, unknown>[];
      const base = all.find((c) => c.model === 'XA')!;
      for (let i = 0; i < count; i++) s.put({ ...base, id: `them-${i}`, model: `Máy ${i}`, type: i % 2 ? 'SLR' : 'PNS', createdAt: 1000 + i });
      all.forEach((c) => { const at = names.indexOf(c.model as string); if (at >= 0) s.put({ ...c, edcAt: 1000 + at }); });
    };
    t.oncomplete = () => { r.result.close(); res(); };
  };
}), [n, carry] as const);

test.beforeEach(async ({ page }) => { await mockApis(page); await importSample(page); await page.goto('/'); });

test('EDC: chọn nhiều máy, dòng vừa bấm không nhảy chỗ, bấm lại để bỏ', async ({ page }) => {
  await edc(page).getByRole('button', { name: /hôm nay mang máy nào/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Đang mang máy nào?' });
  const rows = sheet.getByRole('option');
  await expect(rows).toHaveCount(3); // máy đã bán (AE-1) không chọn được
  const before = await rows.allTextContents();
  await rows.filter({ hasText: 'XA' }).click();
  await expect(rows.filter({ hasText: 'XA' })).toHaveAttribute('aria-selected', 'true');
  await rows.filter({ hasText: 'R1' }).click();
  await expect(rows.filter({ hasText: 'R1' })).toHaveAttribute('aria-selected', 'true');
  expect(await rows.allTextContents()).toEqual(before);
  await sheet.getByRole('button', { name: 'Xong' }).click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => names(page)).toEqual(['XA', 'R1']);
  await expect(page.locator('.grid .card')).toHaveCount(3); // danh sách bên dưới vẫn đủ máy

  // đổi máy: máy đang mang đứng đầu, bỏ XA
  await edc(page).getByRole('button', { name: 'Đổi máy' }).click();
  await expect(rows.nth(2)).toHaveAttribute('aria-selected', 'false');
  await rows.filter({ hasText: 'XA' }).click();
  await expect(rows.filter({ hasText: 'XA' })).toHaveAttribute('aria-selected', 'false');
  await sheet.getByRole('button', { name: 'Xong' }).click();
  await expect.poll(() => names(page)).toEqual(['R1']);

  // mở lại app vẫn còn
  await page.reload();
  await expect.poll(() => names(page)).toEqual(['R1']);
});

test('EDC: bật ở trang máy, cho mượn hoặc bán thì tự rời EDC', async ({ page }) => {
  const xa = await cam(page, 'XA');
  await page.locator(`.grid a[href="/may/${xa.id}"]`).click();
  const sw = page.getByRole('switch', { name: 'Mang theo bên người' });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(sw).toContainText('Từ hôm nay');
  await expect(page.locator('.status-chip', { hasText: 'EDC' })).toBeVisible();
  await page.getByRole('button', { name: 'Quay lại' }).click();
  await expect.poll(() => names(page)).toEqual(['XA']);
  await expect(edc(page).locator('.edc-film')).toHaveText('Chưa lắp film');

  // vào từ mục EDC rồi cho mượn
  await edc(page).locator('.edc-card').click();
  await page.getByRole('button', { name: 'Cho bạn mượn máy này' }).click();
  await page.getByLabel('Người mượn').fill('Minh');
  await page.getByRole('button', { name: 'Cho mượn', exact: true }).click();
  await expect(page.locator('.loan-card')).toBeVisible();
  await expect(sw).toHaveCount(0);
  expect((await cam(page, 'XA')).edcAt ?? null).toBeNull();
  await page.goto('/');
  await expect(edc(page).getByRole('button', { name: /hôm nay mang máy nào/ })).toBeVisible();
});

test('EDC: máy có ở cả hai chỗ, ảnh phóng to từ đúng chỗ vừa bấm và thu về đúng chỗ đó', async ({ page }) => {
  await edc(page).getByRole('button', { name: /hôm nay mang/ }).click();
  await page.getByRole('option', { name: /XA/ }).click();
  await page.getByRole('button', { name: 'Xong' }).click();
  await expect(page.locator('.leaving')).toHaveCount(0);
  const xa = await cam(page, 'XA');
  await page.evaluate(() => {
    const w = window as unknown as { __from: string[] };
    w.__from = [];
    // ghi lại ô nào được gắn tên chuyển động trong danh sách
    new MutationObserver((ms) => ms.forEach((m) => {
      const el = m.target as HTMLElement;
      if (el.classList.contains('tile') && el.style.getPropertyValue('view-transition-name') === 'cam') w.__from.push(el.closest('[data-spot]') ? 'edc' : 'list');
    })).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['style'] });
  });
  const visit = async (sel: string) => {
    // cuộn như người dùng thật: dừng lại rồi mới bấm (app kịp nhớ vị trí cuộn)
    await page.locator(sel).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(100);
    await page.locator(sel).click();
    await expect(page.locator('.showcase-title')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.vt)).toBeUndefined();
    await page.getByRole('button', { name: 'Quay lại' }).click();
    await expect(page.locator('.grid .card')).toHaveCount(3);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.vt)).toBeUndefined();
  };
  const from = () => page.evaluate(() => (window as unknown as { __from: string[] }).__from.splice(0));
  await visit(`.grid a[href="/may/${xa.id}"]`);
  expect(await from()).toEqual(['list', 'list']);
  await visit(`.edc-card[href="/may/${xa.id}"]`);
  expect(await from()).toEqual(['edc', 'edc']);
});

test('cuộn xuống: đầu trang thu thành thanh mỏng có nút tìm, bộ lọc và máy đang mang', async ({ page }) => {
  await fill(page, 24, ['XA', 'R1', 'OM-2N']);
  await page.reload();
  await expect(page.locator('.grid .card')).toHaveCount(27);
  await expect(page.locator('.backup-nudge')).toBeVisible(); // hiện sau danh sách một nhịp, đợi xong mới đo vị trí cuộn
  // ba máy nằm gọn trong màn hình, không phải vuốt ngang
  await expect(edc(page).locator('.edc-card')).toHaveCount(3);
  expect(await page.locator('.edc-row').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  const dock = page.locator('.dock'), minis = page.locator('.edc-mini a');
  const y = () => page.evaluate(() => Math.round(window.scrollY));
  await expect(minis).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 1400));
  await expect(dock).toHaveClass(/stuck/);
  await expect(minis).toHaveCount(3);
  expect((await dock.boundingBox())!.y).toBeLessThanOrEqual(0);
  expect((await dock.boundingBox())!.height).toBeLessThan(60);

  // mở máy từ thanh mỏng rồi quay ra: vẫn đứng chỗ cũ, thanh vẫn thu gọn
  const before = await y();
  await minis.first().click();
  await expect(page.locator('.showcase-title')).toHaveText('XA');
  await page.getByRole('button', { name: 'Quay lại' }).click();
  await expect(minis).toHaveCount(3);
  await expect.poll(async () => Math.abs((await y()) - before)).toBeLessThanOrEqual(2);

  // lọc khi đang ở giữa danh sách: về đầu danh sách mới, không nhảy lên đầu trang
  await dock.getByRole('button', { name: /^SLR/ }).click();
  await expect(page.locator('.grid .card')).toHaveCount(13);
  await expect(dock).toHaveClass(/stuck/);
  const gap = async () => (await page.locator('.toolbar').boundingBox())!.y - ((await dock.boundingBox())!.y + (await dock.boundingBox())!.height);
  await expect.poll(gap).toBeGreaterThanOrEqual(0);
  expect(await gap()).toBeLessThan(40);

  // nút tìm đưa về ô tìm và đặt con trỏ vào đó
  await page.getByRole('button', { name: 'Về ô tìm máy' }).click();
  await expect(page.getByPlaceholder(/Tìm hãng/)).toBeFocused();
  await expect(dock).not.toHaveClass(/stuck/);
  await expect(page.getByPlaceholder(/Tìm hãng/)).toBeInViewport();
});
