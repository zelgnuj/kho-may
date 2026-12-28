import { expect, test, type Page } from '@playwright/test';
import { idb, importSample, mockApis } from './helpers';

/** Ghi lại kiểu của từng lượt chuyển trang và những phần được chuyển động riêng */
async function spy(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __vt: string[] };
    const d = document as unknown as { startViewTransition?: (cb: unknown) => { ready: Promise<void> } };
    w.__vt = [];
    const orig = d.startViewTransition?.bind(document);
    if (!orig) return;
    d.startViewTransition = (cb) => {
      const t = orig(cb);
      t.ready.then(() => {
        const cam = document.getAnimations().some((a) => (a.effect as KeyframeEffect | null)?.pseudoElement === '::view-transition-new(cam)');
        w.__vt.push(document.documentElement.dataset.vt + (cam ? '+cam' : ''));
      }, () => {});
      return t;
    };
  });
}
const kinds = (page: Page) => page.evaluate(() => (window as unknown as { __vt: string[] }).__vt);
/** Hết chuyển động thì không được để sót gì trên trang */
const clean = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.dataset.vt === undefined
  && !document.querySelector('.leaving, [style*="view-transition-name"]'))).toBe(true);

test('mở máy: ảnh phóng to từ danh sách, quay lại thì thu về; đổi mục và trang con có kiểu riêng', async ({ page }) => {
  await spy(page);
  await mockApis(page);
  await importSample(page);
  await page.goto('/');
  await page.locator('.grid .card').first().click();
  await expect(page.locator('.showcase-title')).toBeVisible();
  await expect.poll(() => kinds(page)).toEqual(['open+cam']);
  await clean(page);
  await page.getByRole('button', { name: 'Quay lại' }).click();
  await expect(page.locator('.grid .card')).toHaveCount(3);
  await expect.poll(() => kinds(page)).toEqual(['open+cam', 'close+cam']);
  await clean(page);
  await page.locator('.nav-item', { hasText: 'Cài đặt' }).click();
  await expect.poll(() => kinds(page)).toHaveLength(3);
  await clean(page);
  await page.locator('a[href="/cai-dat/tai-khoan"]').first().click();
  await expect.poll(() => kinds(page)).toHaveLength(4);
  await clean(page);
  await page.locator('.back-link').click();
  await expect.poll(() => kinds(page)).toEqual(['open+cam', 'close+cam', 'tab', 'push', 'pop']);
  await clean(page);
});

test('đi tới đi lui thật nhanh: dừng đúng trang cuối, không kẹt', async ({ page }) => {
  await mockApis(page);
  await importSample(page);
  // máy đã bán không có trong danh sách, và mã máy ngẫu nhiên nên không lấy đại máy đầu tiên
  const id = (await idb<{ id: string; status: string }>(page, 'cameras')).find((c) => c.status === 'owned')!.id;
  await page.goto('/');
  await expect(page.locator('.grid .card')).toHaveCount(3);
  await page.evaluate(async (to) => {
    const go = (href: string) => document.querySelector<HTMLElement>(`a[href="${href}"]`)?.click();
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    go('/film'); go('/wishlist'); await wait(30);
    go('/cai-dat'); await wait(60);
    go('/'); await wait(120);
    while (!document.querySelector(`a[href="/may/${to}"]`)) await wait(10); // máy chạy test bận thì danh sách hiện chậm
    go(`/may/${to}`); await wait(20);
    // lùi chạy ngầm: phải đợi lùi xong rồi mới tiến, không thì lệnh tiến bị bỏ qua khi máy bận
    const back = new Promise((r) => addEventListener('popstate', r, { once: true }));
    history.back(); await back; await wait(20);
    history.forward();
  }, id);
  await expect(page).toHaveURL(new RegExp(`/may/${id}$`));
  await expect(page.locator('.showcase-title')).toBeVisible();
  await expect(page.locator('.bottom-nav')).toHaveCount(0);
  await clean(page);
  await page.getByRole('button', { name: 'Quay lại' }).click();
  await expect(page.locator('.grid .card')).toHaveCount(3);
});

test('bảng trượt: đóng xong không để lại gì, mở lại bấm được ngay', async ({ page }) => {
  await mockApis(page);
  await importSample(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Làm nhanh' }).click();
  await page.getByRole('button', { name: 'Đóng' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Làm nhanh' }).click();
  await page.getByRole('button', { name: /Lắp film/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.getByRole('button', { name: 'Đóng' }).click();
  await clean(page);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
});

test.describe('máy bật "Giảm chuyển động"', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test('đổi trang và mở bảng ngay, không chuyển động', async ({ page }) => {
    await spy(page);
    await mockApis(page);
    await importSample(page);
    await page.goto('/');
    await page.locator('.grid .card').first().click();
    await expect(page.locator('.showcase-title')).toBeVisible();
    await page.getByRole('button', { name: 'Quay lại' }).click();
    await page.getByRole('button', { name: 'Làm nhanh' }).click();
    expect(await page.getByRole('dialog').evaluate((el) => el.getAnimations().length)).toBe(0);
    await page.getByRole('button', { name: 'Đóng' }).click();
    await expect(page.locator('.leaving')).toHaveCount(0);
    expect(await kinds(page)).toEqual([]);
  });
});
