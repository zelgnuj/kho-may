import { expect, test } from '@playwright/test';
import { fixture, idb, importSample, mockApis } from './helpers';

test.beforeEach(async ({ page }) => { await mockApis(page); await importSample(page); });

test('nút +: chụp ảnh rồi gắn vào máy có sẵn', async ({ page }) => {
  await page.getByRole('button', { name: 'Làm nhanh' }).click();
  await expect(page.getByRole('button', { name: /Chụp ảnh máy/ })).toBeVisible();
  await page.locator('.bottom-nav input[type=file], input[capture]').first().setInputFiles(fixture('photo.jpg'));
  await expect(page.getByRole('dialog', { name: /Ảnh này của máy nào/ })).toBeVisible();
  // ảnh nhỏ phải nằm gọn trong ô của từng máy (không tràn ra ngoài danh sách)
  await page.locator('[aria-label="Chọn máy"] .pick-row').first().waitFor();
  const boxes = await page.locator('.chooser-thumb').evaluateAll((els) => els.map((el) => {
    const b = el.getBoundingClientRect(); const img = el.querySelector('img, svg, span');
    const i = img ? img.getBoundingClientRect() : b;
    return i.top >= b.top - 1 && i.bottom <= b.bottom + 1 && i.left >= b.left - 1 && i.right <= b.right + 1;
  }));
  expect(boxes.every(Boolean)).toBe(true);
  await page.getByLabel('Tìm máy trong kho').fill('xa');
  await page.locator('[aria-label="Chọn máy"] .pick-row').first().click();
  await page.waitForURL('**/may/**');
  const xa = (await idb<{ id: string; model: string; coverPhotoId?: string }>(page, 'cameras')).find((c) => c.model === 'XA')!;
  expect(page.url()).toContain(xa.id);
  expect(xa.coverPhotoId).toBeTruthy();
  expect(await idb(page, 'photos')).toHaveLength(1);
});

test('nút +: chụp ảnh cho máy mới', async ({ page }) => {
  await page.getByRole('button', { name: 'Làm nhanh' }).click();
  await page.locator('input[capture]').first().setInputFiles(fixture('photo.jpg'));
  await page.getByRole('button', { name: /Máy mới, chưa có trong kho/ }).click();
  await page.waitForURL('**/them?anh=1');
  await expect(page.locator('.photo-row img')).toHaveCount(1);
});

test('nút +: lắp film và thêm wishlist', async ({ page }) => {
  await page.getByRole('button', { name: 'Làm nhanh' }).click();
  await page.getByRole('button', { name: /Lắp film/ }).click();
  await page.locator('[aria-label="Chọn máy"] .pick-row', { hasText: 'OM-2N' }).click();
  await page.getByLabel('Tìm film').fill('portra 400');
  await page.locator('[aria-label="Danh sách film"] .pick-row').first().click();
  await page.getByRole('button', { name: 'Lắp film', exact: true }).click();
  const om = (await idb<{ model: string; film?: { stock: string } }>(page, 'cameras')).find((c) => c.model === 'OM-2N')!;
  expect(om.film?.stock).toBe('Kodak Portra 400');

  await page.goto('/wishlist');
  await page.getByRole('button', { name: 'Làm nhanh' }).click();
  await expect(page.locator('.quick-tile').first()).toContainText('Thêm vào Wishlist');
  await page.locator('.quick-tile').first().click();
  await page.waitForURL('**/wishlist/them');
});

test('nút + → lắp film: tìm máy không phân biệt gạch nối, khoảng trắng, dấu; ô tìm luôn nằm trong khung', async ({ page }) => {
  await page.getByRole('button', { name: 'Làm nhanh' }).click();
  await page.getByRole('button', { name: /Lắp film/ }).click();
  const search = page.getByLabel('Tìm máy trong kho');
  const rows = page.locator('[aria-label="Chọn máy"] .pick-row');
  for (const [q, hit] of [['om2n', 'OM-2N'], ['OM 2', 'OM-2N'], ['olympus om', 'OM-2N'], ['ricohr1', 'R1'], ['ricoh r-1', 'R1'], ['XA', 'XA']] as const) {
    await search.fill(q);
    await expect(rows.filter({ hasText: hit })).toHaveCount(1);
  }
  await search.fill('nikon');
  await expect(rows).toHaveCount(0);
  await expect(page.getByText('Không có máy nào khớp.')).toBeVisible();
  // khi danh sách ngắn lại, tiêu đề và ô tìm vẫn ở trong màn hình
  const head = await page.getByRole('dialog', { name: 'Lắp film vào máy nào?' }).locator('.sheet-head').boundingBox();
  const box = await search.boundingBox();
  expect(head!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThan(head!.y);
  await search.fill('xa');
  await rows.first().click();
  await expect(page.getByRole('dialog', { name: /Lắp film/ })).toBeVisible();
  await expect(page.getByLabel('Tìm film')).toBeVisible();
});

test('kho máy: ô tìm cũng hiểu "om2n", "ae 1"', async ({ page }) => {
  await page.getByPlaceholder(/Tìm/).first().fill('om2n');
  await expect(page.locator('.cam-card, .card').filter({ hasText: 'OM-2N' }).first()).toBeVisible();
});

test('bàn phím iPhone mở: sheet chọn máy co lại nằm trên bàn phím, tiêu đề và ô tìm không bị che', async ({ page }) => {
  // Giả lập visualViewport của iOS: cửa sổ giữ nguyên, vùng nhìn thấy co lại khi bàn phím bật
  await page.addInitScript(() => {
    const vv = new EventTarget() as EventTarget & { height: number; offsetTop: number; width: number };
    vv.height = window.innerHeight; vv.offsetTop = 0; vv.width = window.innerWidth;
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    (window as unknown as { __kb: (h: number, top: number) => void }).__kb = (h, top) => { vv.height = h; vv.offsetTop = top; vv.dispatchEvent(new Event('resize')); };
  });
  await page.reload();
  await page.getByRole('button', { name: 'Làm nhanh' }).click();
  await page.getByRole('button', { name: /Lắp film/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Lắp film vào máy nào?' });
  await page.getByLabel('Tìm máy trong kho').focus();
  await page.evaluate(() => (window as unknown as { __kb: (h: number, top: number) => void }).__kb(330, 120));
  await page.getByLabel('Tìm máy trong kho').fill('om');
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished))); // đợi sheet trượt lên xong rồi mới đo
  const sheet = await dialog.boundingBox();
  const head = await dialog.locator('.sheet-head').boundingBox();
  const search = await page.getByLabel('Tìm máy trong kho').boundingBox();
  expect(sheet!.y + sheet!.height).toBeLessThanOrEqual(120 + 330 + 1);
  expect(head!.y).toBeGreaterThanOrEqual(120 - 1);
  expect(search!.y + search!.height).toBeLessThanOrEqual(120 + 330);
  // bàn phím đóng → trở lại như cũ
  await page.evaluate(() => (window as unknown as { __kb: (h: number, top: number) => void }).__kb(window.innerHeight, 0));
  await expect(page.locator('.sheet-backdrop')).not.toHaveAttribute('style', /height/);
});

test('chọn film: cuộn danh sách thì ô tìm vẫn ở trên, gõ tiếp thì về đầu kết quả', async ({ page }) => {
  await page.getByRole('button', { name: 'Làm nhanh' }).click();
  await page.getByRole('button', { name: /Lắp film/ }).click();
  await page.getByRole('dialog').getByRole('option', { name: /R1/ }).click();
  const search = page.getByLabel('Tìm film');
  const sheet = page.locator('.sheet-backdrop:not(.leaving) .sheet');
  await search.fill('fuji');
  await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await sheet.evaluate((el) => el.scrollTo(0, 900));
  const head = (await sheet.locator('.sheet-head').boundingBox())!, box = (await search.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(head.y + head.height - 1);
  expect(box.y).toBeLessThan(head.y + head.height + 30);
  await search.pressSequentially(' 1');
  await expect.poll(() => sheet.evaluate((el) => el.scrollTop)).toBe(0);
  // phần dưới bảng (sau bàn phím trong suốt của iPhone) được phủ kín, không lộ trang phía sau
  const under = await page.locator('.sheet-backdrop:not(.leaving)').evaluate((el) => { const c = getComputedStyle(el, '::after'); return [c.backgroundColor, parseFloat(c.height) > 300]; });
  expect(under).toEqual(['rgb(21, 20, 19)', true]);
});
