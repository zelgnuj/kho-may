import { expect, test } from '@playwright/test';
import { fixture, idb, importSample, mockApis } from './helpers';

test.beforeEach(async ({ page }) => { await mockApis(page); });

test('nhập CSV, nhận dạng từ thư viện, hiện bảng thông số', async ({ page }) => {
  await importSample(page);
  const cams = await idb<{ id: string; brand: string; model: string; type: string; status: string; lens?: { focal?: number } }>(page, 'cameras');
  expect(cams).toHaveLength(4);
  const xa = cams.find((c) => c.model === 'XA')!;
  expect(xa.type).toBe('RF');
  expect(xa.lens?.focal).toBe(35);
  expect(cams.find((c) => c.model === 'OM-2N')!.type).toBe('SLR');

  await expect(page.locator('.grid-card, .card, a[href^="/may/"]').first()).toBeVisible();
  await page.locator(`a[href="/may/${xa.id}"]`).first().click();
  await expect(page.locator('.spec-card')).toBeVisible();
  await expect(page.locator('.quality-chip')).toHaveText('Đã đối chiếu');
});

test('đóng góp đầu tiên (pin Canon AE-1) đã vào thư viện', async ({ page }) => {
  await importSample(page);
  const ae1 = (await idb<{ id: string; model: string }>(page, 'cameras')).find((c) => c.model === 'AE-1')!;
  await page.goto(`/may/${ae1.id}`);
  await expect(page.locator('.spec-rows div', { hasText: 'Pin' })).toContainText('4LR44');
});

test('chọn Hãng / Mẫu từ thư viện, chịu gõ sai', async ({ page }) => {
  await page.goto('/them');
  await page.getByRole('button', { name: /Chọn hãng/ }).click();
  await page.getByLabel('Tìm hãng').fill('olimpus');
  await page.locator('[aria-label="Danh sách hãng"] .pick-row').first().click();
  await page.getByLabel('Tìm mẫu').fill('xa');
  await page.locator('[aria-label="Danh sách mẫu"] .pick-row').first().click();
  await expect(page.locator('.input.picker')).toHaveText(['Olympus', 'XA']);
  await expect(page.getByText('Có trong thư viện')).toBeVisible();

  await page.getByRole('button', { name: 'XA' }).click();
  await page.getByLabel('Tìm mẫu').fill('Máy Tự Chế 1');
  await page.locator('.pick-free').click();
  await expect(page.locator('.input.picker').nth(1)).toHaveText('Máy Tự Chế 1');
});

test('ảnh: lưới dùng ảnh thu nhỏ lưu sẵn trên máy', async ({ page }) => {
  await mockApis(page);
  await importSample(page);
  const xa = (await idb<{ id: string; model: string }>(page, 'cameras')).find((c) => c.model === 'XA')!;
  await page.goto(`/may/${xa.id}`);
  await page.locator('input[type=file]').first().setInputFiles(fixture('photo.jpg'));
  await expect(page.locator('.hero-scroll img').first()).toBeVisible();
  await page.goto('/');
  await expect(page.locator(`a[href="/may/${xa.id}"] img.thumb-img`)).toBeVisible();
  const thumbs = await idb<{ id: string; blob: Blob }>(page, 'thumbs');
  expect(thumbs).toHaveLength(1);
  const sizes = await page.evaluate(() => new Promise<number[]>((res) => {
    const r = indexedDB.open('kho-may');
    r.onsuccess = () => {
      const t = r.result.transaction(['thumbs', 'photos']);
      const a = t.objectStore('thumbs').getAll(); const b = t.objectStore('photos').getAll();
      t.oncomplete = () => { r.result.close(); res([a.result[0].blob.size, b.result[0].blob.size]); };
    };
  }));
  expect(sizes[0]).toBeGreaterThan(0);
  expect(sizes[0]).toBeLessThanOrEqual(sizes[1]);
  // mở lại app: ảnh thu nhỏ có sẵn, không tạo lại
  await page.reload();
  await expect(page.locator(`a[href="/may/${xa.id}"] img.thumb-img`)).toBeVisible();
  expect(await idb(page, 'thumbs')).toHaveLength(1);
});

test('lùi từ trang chi tiết về Kho máy: giữ vị trí cuộn, nội dung hiện đủ', async ({ page }) => {
  await mockApis(page);
  await importSample(page);
  await page.setViewportSize({ width: 390, height: 500 });
  await page.goto('/');
  await expect(page.locator('a[href^="/may/"]').first()).toBeVisible();
  await page.waitForTimeout(300);
  await page.evaluate(() => window.scrollTo(0, 300));
  await page.waitForTimeout(200);
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(100);
  await page.locator('a[href^="/may/"]').last().click();
  await page.waitForURL('**/may/**');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Kho máy' })).toBeAttached();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 5);
  await expect(page.locator('a[href^="/may/"]').first()).toBeAttached();
});

test('đã xem gần đây: xem xong quay ra máy vẫn ở chỗ cũ, mở lại app mới xếp lại', async ({ page }) => {
  await page.clock.install();
  await importSample(page);
  await expect(page.locator('.sort-btn')).toHaveText('Đã xem gần đây');
  const order = () => page.locator('.grid .card').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
  await expect(page.locator('.grid .card')).toHaveCount(3);
  const before = await order();
  const viewed = async (href: string) => {
    await page.locator(`.grid .card[href="${href}"]`).click();
    await page.waitForURL(`**${href}`);
    await expect.poll(async () => !!(await idb<{ id: string; lastViewedAt?: number }>(page, 'cameras')).find((c) => href.endsWith(c.id))!.lastViewedAt).toBe(true);
    await page.getByRole('button', { name: 'Quay lại' }).click();
    await expect(page.locator('.grid .card')).toHaveCount(3);
    await page.clock.runFor(500);
  };
  await viewed(before[2]!);
  expect(await order()).toEqual(before);
  await viewed(before[1]!);
  expect(await order()).toEqual(before);

  // app nằm nền: ngắn thì giữ yên, lâu thì xếp lại
  const away = (min: number) => page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }).then(() => page.clock.fastForward(min * 60000)).then(() => page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }));
  await away(5);
  expect(await order()).toEqual(before);
  await away(40);
  await expect.poll(order).toEqual([before[1], before[2], before[0]]);

  await viewed(before[0]!);
  expect(await order()).toEqual([before[1], before[2], before[0]]);
  await page.reload();
  await expect.poll(order).toEqual([before[0], before[1], before[2]]);
});

test('sửa ảnh: xoá ảnh cũ, thêm ảnh mới, lưu → ảnh bìa ngoài lưới là ảnh mới', async ({ page }) => {
  await mockApis(page);
  await importSample(page);
  const xa = (await idb<{ id: string; model: string }>(page, 'cameras')).find((c) => c.model === 'XA')!;
  await page.goto(`/may/${xa.id}`);
  await page.locator('input[type=file]').first().setInputFiles(fixture('photo.jpg'));
  await expect.poll(async () => (await idb(page, 'photos')).length).toBe(1);
  const [oldPhoto] = await idb<{ id: string }>(page, 'photos');
  await page.goto('/');
  await expect(page.locator(`a[href="/may/${xa.id}"] img.thumb-img`)).toBeVisible();
  const oldSrc = await page.locator(`a[href="/may/${xa.id}"] img.thumb-img`).getAttribute('src');

  // Sửa máy: xoá ảnh cũ, thêm ảnh mới, đổi ghi chú, lưu
  await page.goto(`/may/${xa.id}/sua`);
  await page.getByRole('button', { name: 'Bỏ ảnh' }).first().click();
  await page.locator('section[aria-label="Ảnh"] input[type=file]').last().setInputFiles(fixture('photo2.jpg'));
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await page.waitForURL(`**/may/${xa.id}`);

  const cam = (await idb<{ id: string; coverPhotoId: string }>(page, 'cameras')).find((c) => c.id === xa.id)!;
  const photos = await idb<{ id: string }>(page, 'photos');
  expect(photos).toHaveLength(1);
  expect(photos[0].id).not.toBe(oldPhoto.id);
  expect(cam.coverPhotoId).toBe(photos[0].id);

  await page.goto('/');
  const img = page.locator(`a[href="/may/${xa.id}"] img.thumb-img`);
  await expect(img).toBeVisible();
  expect(await img.getAttribute('src')).not.toBe(oldSrc);

  // xoá hết ảnh → lưới quay về hình vẽ / ảnh mẫu, không để ô trống
  await page.goto(`/may/${xa.id}/sua`);
  await page.getByRole('button', { name: 'Bỏ ảnh' }).first().click();
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await page.waitForURL(`**/may/${xa.id}`);
  expect((await idb<{ id: string; coverPhotoId: string | null }>(page, 'cameras')).find((c) => c.id === xa.id)!.coverPhotoId).toBeNull();
  await page.goto('/');
  await expect(page.locator(`a[href="/may/${xa.id}"] .thumb-wait`)).toHaveCount(0);
});

test('thẻ máy mặc định không hiện giá, chọn giá thị trường hoặc giá mua trong Giao diện', async ({ page }) => {
  await importSample(page);
  await expect(page.locator('.grid .card').first()).toBeVisible();
  await expect(page.locator('.grid .card .val')).toHaveCount(0);
  await page.goto('/cai-dat/giao-dien');
  const group = page.getByRole('radiogroup', { name: 'Giá trên thẻ máy' });
  await group.getByRole('radio', { name: 'Thị trường' }).click();
  await expect(group.getByRole('radio', { name: 'Thị trường' })).toHaveAttribute('aria-checked', 'true');
  await page.goto('/');
  await expect(page.locator('.grid .card .val').first()).toBeVisible();
  await expect(page.locator('.grid .card .chg', { hasText: 'giá mua' })).toHaveCount(0);

  // Giá mua: sample.csv có máy giá 1,5 triệu
  await page.goto('/cai-dat/giao-dien');
  await group.getByRole('radio', { name: 'Giá mua' }).click();
  await expect(group.getByRole('radio', { name: 'Giá mua' })).toHaveAttribute('aria-checked', 'true');
  await page.goto('/');
  await expect(page.locator('.grid .card', { hasText: 'giá mua' }).first()).toBeVisible();
  await expect(page.locator('.grid .card .val', { hasText: '1,5 tr' })).toHaveCount(1);
});

test('thêm mẫu vào thư viện: chọn được Half-frame và máy số', async ({ page }) => {
  await page.goto('/them');
  await page.getByRole('button', { name: /Chọn hãng/ }).click();
  await page.getByLabel('Tìm hãng').fill('olympus');
  await page.locator('[aria-label="Danh sách hãng"] .pick-row').first().click();
  await page.getByLabel('Tìm mẫu').fill('Pen Thử Nghiệm');
  await page.locator('.pick-free').click();
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await page.waitForURL(/\/may\//);

  await page.getByRole('button', { name: 'Tự nhập thông số' }).click();
  const kind = page.getByLabel('Loại máy');
  const options = await kind.locator('option').allTextContents();
  expect(options).toEqual(expect.arrayContaining(['Half-frame', 'DSLR', 'Mirrorless', 'Compact số']));
  await kind.selectOption('half');
  await page.getByLabel('Tên nguồn').fill('Sách hướng dẫn');
  await page.getByRole('button', { name: 'Lưu đóng góp' }).click();

  await expect.poll(async () => {
    const rows = await idb<{ key: string; value: { c: { set: { camera_type?: string; media?: string; film?: { frame_sizes_mm?: { mode?: string }[] } } } }[] }>(page, 'settings');
    const s = rows.find((r) => r.key === 'catalogContrib')?.value?.[0]?.c?.set;
    return s ? [s.media, s.camera_type, s.film?.frame_sizes_mm?.[0]?.mode] : null;
  }).toEqual(['film', 'compact', 'half_frame']);
});

test('sửa thông số: tự điền lại nguồn lần trước, không bắt nhập lại', async ({ page }) => {
  await importSample(page);
  const ae1 = (await idb<{ id: string; model: string }>(page, 'cameras')).find((c) => c.model === 'AE-1')!;
  await page.goto(`/may/${ae1.id}`);
  await page.getByRole('button', { name: 'Sửa thông số' }).click();
  const name = page.getByLabel('Tên nguồn');
  await expect(name).not.toHaveValue('');
  const prev = await name.inputValue();
  await expect(page.getByText('Đang dùng lại nguồn lần trước')).toBeVisible();
  await page.getByLabel('Ghi chú', { exact: true }).fill('Thử sửa');
  await page.getByRole('button', { name: 'Lưu đóng góp' }).click();
  await expect.poll(async () => {
    const rows = await idb<{ key: string; value: { c: { id: string; source?: { name?: string } } }[] }>(page, 'settings');
    return rows.find((r) => r.key === 'catalogContrib')?.value?.find((x) => x.c.id === 'canon-ae-1')?.c.source?.name ?? null;
  }).toBe(prev);
});

test('ảnh mẫu: chỉ nhận ảnh Wikimedia Commons, link nơi khác bị báo', async ({ page }) => {
  await importSample(page);
  const ae1 = (await idb<{ id: string; model: string }>(page, 'cameras')).find((c) => c.model === 'AE-1')!;
  await page.goto(`/may/${ae1.id}`);
  await page.getByRole('button', { name: 'Sửa thông số' }).click();
  const img = page.getByLabel(/link ảnh trên Wikimedia Commons/);
  await img.fill('https://lh3.googleusercontent.com/abc123?purpose=fullsize');
  await page.getByRole('button', { name: 'Lưu đóng góp' }).click();
  await expect(page.getByText(/chỉ nhận ảnh trên Wikimedia Commons/)).toBeVisible();

  await img.fill('https://upload.wikimedia.org/wikipedia/commons/thumb/1/1a/Canon_AE-1_Program.jpg/800px-Canon_AE-1_Program.jpg');
  await page.getByRole('button', { name: 'Lưu đóng góp' }).click();
  await expect.poll(async () => {
    const rows = await idb<{ key: string; value: { c: { id: string; set: { commons_file?: string } } }[] }>(page, 'settings');
    return rows.find((r) => r.key === 'catalogContrib')?.value?.find((x) => x.c.id === 'canon-ae-1')?.c.set.commons_file ?? null;
  }).toBe('Canon AE-1 Program.jpg');
});

test('giá mua: gõ số nguyên, tự chèn dấu nghìn, nút 000, đổi tiền không lệch số', async ({ page }) => {
  await importSample(page);
  const xa = (await idb<{ id: string; model: string }>(page, 'cameras')).find((c) => c.model === 'XA')!;
  await page.goto(`/may/${xa.id}/sua`);
  const price = page.locator('#price');
  await price.fill('');
  await price.pressSequentially('3200');
  await expect(price).toHaveValue('3.200');
  await page.getByRole('button', { name: 'Thêm 000' }).click();
  await expect(price).toHaveValue('3.200.000');
  // sửa giữa chuỗi: con trỏ không nhảy về cuối
  await price.evaluate((el: HTMLInputElement) => el.setSelectionRange(1, 1));
  await page.keyboard.type('5');
  await expect(price).toHaveValue('35.200.000');
  await page.keyboard.press('Backspace');
  await expect(price).toHaveValue('3.200.000');
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await expect.poll(async () => (await idb<{ id: string; purchasePrice: number }>(page, 'cameras')).find((c) => c.id === xa.id)!.purchasePrice).toBe(3200000);

  // ¥ không nhóm khác, $ cho phép số lẻ bằng dấu phẩy
  await page.goto(`/may/${xa.id}/sua`);
  await page.getByRole('button', { name: '$' }).click();
  await price.fill('120,5');
  await expect(price).toHaveValue('120.5');
});

test('bảng nhập thông số: AI điền sẵn, chọn ảnh mẫu từ Commons rồi lưu đóng góp', async ({ page }) => {
  let specCalls = 0;
  await page.route('**/api/specs', (r) => {
    specCalls++;
    expect(r.request().postDataJSON()).toEqual({ brand: 'Fujifilm', model: 'Cardia Mini Tiara Thử' });
    return r.fulfill({ json: {
      found: true, match: 'exact', verified: true, grounded: true, brand: 'Fujifilm', model: 'Cardia Mini Tiara Thử', aliases: ['Fujifilm Tiara'], year: 1994, month: null, kind: 'compact', film_format: '135',
      lens_kind: 'built_in', mount: null, focal_min_mm: 28, focal_max_mm: 28, aperture_wide: 3.5, aperture_tele: 3.5, elements: 4, groups: 4,
      shutter_slowest: '1/4', shutter_fastest: '1/450', iso_min: 50, iso_max: 1600, focus_vi: 'Lấy nét tự động', exposure_vi: 'Tự động', battery_vi: '1 × CR2',
      width_mm: 112, height_mm: 60, depth_mm: 32, weight_g: 160, note_vi: 'Thân titan', confidence: 'high',
      sources: [{ name: 'camera-wiki', url: 'https://camera-wiki.org/wiki/Fujifilm_Tiara' }, { name: 'google', url: 'https://vertexaisearch.cloud.google.com/x' }]
    } });
  });
  await page.route('**/api/image?list=1*', (r) => {
    const u = new URL(r.request().url());
    expect(u.searchParams.get('model')).toBe('Cardia Mini Tiara Thử');
    return r.fulfill({ json: { items: [
      { file: 'Fujifilm Tiara front.jpg', thumb: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', url: '', page: 'https://commons.wikimedia.org/wiki/File:Fujifilm_Tiara_front.jpg', artist: 'Ann', license: 'CC BY-SA 4.0', licenseUrl: '', w: 1600, h: 1200 },
      { file: 'Fujifilm Tiara top.jpg', thumb: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', url: '', page: '', artist: 'Bob', license: 'CC0', licenseUrl: '', w: 1600, h: 1200 },
      { source: 'openverse', provider: 'Flickr', file: '', thumb: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', url: 'https://live.staticflickr.com/tiara.jpg', page: 'https://flickr.com/p/1', artist: 'Cam', license: 'CC BY-SA 2.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0/', w: 2000, h: 1500 }
    ] } });
  });

  await page.goto('/them');
  await page.getByRole('button', { name: /Chọn hãng/ }).click();
  await page.getByLabel('Tìm hãng').fill('fujifilm');
  await page.locator('[aria-label="Danh sách hãng"] .pick-row').first().click();
  await page.getByLabel('Tìm mẫu').fill('Cardia Mini Tiara Thử');
  await page.locator('.pick-free').click();
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await page.waitForURL(/\/may\//);

  await page.getByRole('button', { name: 'Tự nhập thông số' }).click();
  await page.getByRole('button', { name: 'Tìm thông số bằng AI' }).click();
  // điền sẵn và tô viền những ô AI điền
  await expect(page.locator('.ai-panel')).toContainText('Đã điền sẵn');
  await expect(page.getByLabel('Năm ra mắt')).toHaveValue('1994');
  await expect(page.getByLabel('Tiêu cự (mm)')).toHaveValue('28');
  await expect(page.getByLabel('Pin')).toHaveValue('1 × CR2');
  await expect(page.getByLabel('Nhanh nhất')).toHaveValue('1/450');
  await expect(page.getByLabel('Năm ra mắt')).toHaveClass(/ai-filled/);
  await expect(page.getByLabel('Link', { exact: true })).toHaveValue('https://camera-wiki.org/wiki/Fujifilm_Tiara');
  await expect(page.locator('.ai-sources a')).toHaveCount(2);

  // chọn ảnh mẫu
  await page.getByRole('button', { name: /Tìm ảnh mẫu/ }).click();
  await page.getByRole('option', { name: 'Fujifilm Tiara front.jpg' }).click();
  await expect(page.getByRole('option', { name: 'Fujifilm Tiara front.jpg' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'Lưu đóng góp' }).click();
  await expect.poll(async () => {
    const rows = await idb<{ key: string; value: { c: { action: string; set: Record<string, any>; source: { url?: string } } }[] }>(page, 'settings');
    const c = rows.find((r) => r.key === 'catalogContrib')?.value?.[0]?.c;
    return c ? { action: c.action, year: c.set.release?.year, focal: c.set.lens?.configurations?.[0]?.focal_length_min_mm, img: c.set.commons_file, aliases: c.set.aliases, src: c.source.url, battery: c.set.text_vi?.battery } : null;
  }).toEqual({ action: 'add', year: 1994, focal: 28, img: 'Fujifilm Tiara front.jpg', aliases: ['Fujifilm Tiara'], src: 'https://camera-wiki.org/wiki/Fujifilm_Tiara', battery: '1 × CR2' });

  // mở lại: dùng kết quả đã lưu trên máy, không tra lại
  expect(specCalls).toBe(1);
});

test('AI trả lời theo trí nhớ, chưa chắc máy có thật: không tự lưu, xem được số liệu kèm cảnh báo', async ({ page }) => {
  await page.route('**/api/specs', (r) => r.fulfill({ json: { found: true, match: 'exact', verified: false, brand: 'Pentax', model: 'Espio Mini Thử', year: 1994, kind: 'compact', confidence: 'low', grounded: false, sources: [] } }));
  await page.goto('/them');
  await page.getByRole('button', { name: /Chọn hãng/ }).click();
  await page.getByLabel('Tìm hãng').fill('pentax');
  await page.locator('[aria-label="Danh sách hãng"] .pick-row').first().click();
  await page.getByLabel('Tìm mẫu').fill('Espio Mini Thử');
  await page.locator('.pick-free').click();
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await page.waitForURL(/\/may\//);
  await page.getByRole('button', { name: 'Tìm thông số' }).click();
  await expect(page.locator('.model-check')).toContainText('Chưa tìm được trang nào nói về “Pentax Espio Mini Thử”');
  await page.getByRole('button', { name: 'Xem thông số AI đoán' }).click();
  await expect(page.getByLabel('Năm ra mắt')).toHaveValue('1994');
  await expect(page.locator('.ai-panel')).toContainText('theo trí nhớ của AI');
  await expect(page.getByLabel('Tên nguồn')).toHaveValue('Kiến thức chung');
  await expect(page.getByLabel(/Bạn sửa gì/)).toHaveValue('');
  // không có mã đóng góp: lưu trên máy này là xong, không báo lỗi
  await page.getByRole('button', { name: 'Lưu đóng góp' }).click();
  await expect(page.locator('.toast')).toContainText('Đã lưu trên máy này');
  await expect(page.locator('.spec-rows')).toContainText('1994');
  await expect.poll(async () => {
    const rows = await idb<{ key: string; value: { c: { source: { name?: string }; note?: string } }[] }>(page, 'settings');
    const c = rows.find((r) => r.key === 'catalogContrib')?.value?.[0]?.c;
    return c ? [c.source.name, c.note ?? null] : null;
  }).toEqual(['Kiến thức chung', null]);
});

test('ảnh mẫu từ Flickr (Openverse): chọn được, lưu thành sample_image kèm ghi công', async ({ page }) => {
  await page.route('**/api/image?list=1*', (r) => r.fulfill({ json: { items: [
    { source: 'openverse', provider: 'Flickr', file: '', thumb: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', url: 'https://live.staticflickr.com/espio.jpg', page: 'https://flickr.com/p/9', artist: 'Cam', license: 'CC BY 2.0', licenseUrl: '', w: 2000, h: 1500 }
  ] } }));
  await page.goto('/them');
  await page.getByRole('button', { name: /Chọn hãng/ }).click();
  await page.getByLabel('Tìm hãng').fill('pentax');
  await page.locator('[aria-label="Danh sách hãng"] .pick-row').first().click();
  await page.getByLabel('Tìm mẫu').fill('Espio Ảnh Thử');
  await page.locator('.pick-free').click();
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await page.waitForURL(/\/may\//);
  await page.getByRole('button', { name: 'Tự nhập thông số' }).click();
  await page.getByRole('button', { name: /Tìm ảnh mẫu/ }).click();
  await page.getByRole('option', { name: 'Flickr: Cam' }).click();
  await expect(page.locator('.pic-file')).toContainText('Flickr · Cam');
  await page.getByRole('button', { name: 'Lưu đóng góp' }).click();
  await expect.poll(async () => {
    const rows = await idb<{ key: string; value: { c: { set: Record<string, any> } }[] }>(page, 'settings');
    return rows.find((r) => r.key === 'catalogContrib')?.value?.[0]?.c?.set?.sample_image ?? null;
  }).toEqual({ url: 'https://live.staticflickr.com/espio.jpg', page: 'https://flickr.com/p/9', artist: 'Cam', license: 'CC BY 2.0', provider: 'Flickr' });
  // ảnh mẫu hiện ngay ở trang máy, ghi công đúng nguồn
  await expect(page.locator('.spec-card')).toContainText('Cam, CC BY 2.0 · Flickr');
});
