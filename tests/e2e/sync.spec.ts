import { expect, test, type Page } from '@playwright/test';
import { fixture, idb, importSample, mockApis } from './helpers';
import { FakeSupabase } from './fakeSupabase';

async function login(page: Page, opts: { create?: boolean; server?: FakeSupabase } = {}) {
  await page.goto('/cai-dat/tai-khoan');
  if (opts.create) {
    await page.getByRole('radio', { name: 'Tạo tài khoản' }).click();
    await page.getByLabel('Email').fill('lam@example.com');
    await page.getByLabel('Mật khẩu').fill('123');
    await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
    await expect(page.getByText('Mật khẩu cần ít nhất 6 ký tự')).toBeVisible();
    await page.getByLabel('Mật khẩu').fill('phim-35mm');
    await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
    // Supabase mặc định: phải xác nhận email trước
    await expect(page.locator('.info-box')).toContainText('Đã gửi thư xác nhận');
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).last().click();
    await expect(page.getByText('Email chưa được xác nhận')).toBeVisible();
    opts.server!.confirmed.add('lam@example.com'); // bấm link trong email
  } else {
    await page.getByLabel('Email').fill('lam@example.com');
    await page.getByLabel('Mật khẩu').fill('sai-mat-khau');
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).last().click();
    await expect(page.getByText('Sai email hoặc mật khẩu')).toBeVisible();
    await page.getByLabel('Mật khẩu').fill('phim-35mm');
  }
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).last().click();
  await expect(page.getByRole('button', { name: 'Đồng bộ ngay' })).toBeVisible();
  await expect(page.locator('.rows')).toContainText('vừa xong', { timeout: 15000 });
}

const syncNow = async (page: Page) => {
  await page.goto('/cai-dat/tai-khoan');
  await page.getByRole('button', { name: 'Đồng bộ ngay' }).click();
  await expect(page.getByRole('button', { name: 'Đồng bộ ngay' })).toBeEnabled({ timeout: 15000 });
};

test('đồng bộ giữa hai thiết bị: máy, ảnh, cuộn film, sửa, xoá', async ({ browser }) => {
  test.setTimeout(90_000);
  const server = new FakeSupabase();
  server.confirmEmail = true;
  const mk = async () => {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    await server.attach(ctx);
    const page = await ctx.newPage();
    await mockApis(page);
    return { ctx, page };
  };

  // Máy A: có dữ liệu sẵn, rồi mới đăng nhập
  const A = await mk();
  await importSample(A.page);
  const xa = (await idb<{ id: string; model: string }>(A.page, 'cameras')).find((c) => c.model === 'XA')!;
  await A.page.goto(`/may/${xa.id}`);
  await A.page.locator('input[type=file]').first().setInputFiles(fixture('photo.jpg'));
  await expect.poll(async () => (await idb(A.page, 'photos')).length).toBe(1);
  await A.page.getByRole('button', { name: '+ Lắp film vào máy này' }).click();
  await A.page.getByLabel('Tìm film').fill('hp5');
  await A.page.locator('[aria-label="Danh sách film"] .pick-row').first().click();
  await A.page.getByRole('button', { name: 'Lắp film', exact: true }).click();
  await expect.poll(async () => (await idb(A.page, 'rolls')).length).toBe(1);
  await login(A.page, { create: true, server });
  await A.page.getByLabel('Tên hiển thị').fill('Lâm');
  await A.page.getByLabel('Tên hiển thị').blur();
  await expect.poll(() => server.rows.get('setting:ownerName')?.data, { timeout: 15000 }).toEqual({ value: 'Lâm' });
  expect([...server.rows.values()].filter((r) => r.kind === 'camera')).toHaveLength(4);
  expect(server.files.size).toBe(1);

  // Máy B: trống, đăng nhập → kéo về đủ
  const B = await mk();
  await login(B.page);
  expect(await idb(B.page, 'cameras')).toHaveLength(4);
  const photos = await idb<{ cameraId: string }>(B.page, 'photos');
  expect(photos).toHaveLength(1);
  expect(photos[0].cameraId).toBe(xa.id);
  expect((await idb<{ stock: string }>(B.page, 'rolls'))[0].stock).toContain('HP5');
  await B.page.goto('/');
  await expect(B.page.locator('.eyebrow').first()).toContainText('Lâm');
  await B.page.goto(`/may/${xa.id}`);
  await expect(B.page.locator('.film-card')).toContainText('HP5');

  // B sửa ghi chú → tự đồng bộ sau vài giây → A thấy
  await B.page.evaluate((id) => new Promise<void>((res) => {
    const r = indexedDB.open('kho-may');
    r.onsuccess = () => {
      const s = r.result.transaction('cameras', 'readwrite').objectStore('cameras');
      const q = s.get(id);
      q.onsuccess = () => { const c = q.result; c.notes = 'sửa từ máy B'; c.updatedAt = Date.now(); s.put(c).onsuccess = () => { r.result.close(); res(); }; };
    };
  }), xa.id);
  await syncNow(B.page); // sửa thẳng IndexedDB nên app không tự thấy thay đổi; sửa qua giao diện thì app tự đồng bộ
  await expect.poll(() => (server.rows.get(`camera:${xa.id}`)?.data as { notes?: string })?.notes, { timeout: 15000 }).toBe('sửa từ máy B');
  await syncNow(A.page);
  expect((await idb<{ id: string; notes: string }>(A.page, 'cameras')).find((c) => c.id === xa.id)?.notes).toBe('sửa từ máy B');

  // A xoá ảnh → B mất ảnh
  await A.page.goto(`/may/${xa.id}/sua`);
  await A.page.getByRole('button', { name: 'Bỏ ảnh' }).first().click();
  await expect.poll(async () => (await idb(A.page, 'photos')).length).toBe(0);
  await syncNow(A.page);
  await expect.poll(() => server.rows.get(`photo:${(photos[0] as unknown as { id: string }).id}`)?.deleted, { timeout: 15000 }).toBe(true);
  await syncNow(B.page);
  expect(await idb(B.page, 'photos')).toHaveLength(0);

  // Xoá dữ liệu trên máy B (không xoá tài khoản) → đồng bộ lại tải về đủ
  await B.page.goto('/cai-dat/sao-luu');
  B.page.once('dialog', (d) => d.accept());
  await B.page.getByRole('button', { name: /Xóa dữ liệu trên máy|Xóa toàn bộ dữ liệu/ }).click();
  // máy chủ không mất gì, và máy B tự tải lại đủ
  expect([...server.rows.values()].filter((r) => r.kind === 'camera' && !r.deleted)).toHaveLength(4);
  await expect.poll(async () => (await idb(B.page, 'cameras')).length, { timeout: 15000 }).toBe(4);
  expect([...server.rows.values()].filter((r) => r.deleted).map((r) => r.kind)).toEqual(['photo']);

  // Đăng xuất & xoá trên máy B → tài khoản vẫn nguyên
  await B.page.goto('/cai-dat/tai-khoan');
  B.page.once('dialog', (d) => d.accept());
  await B.page.getByRole('button', { name: 'Đăng xuất và xoá dữ liệu trên máy này' }).click();
  await expect(B.page.getByRole('radio', { name: 'Tạo tài khoản' })).toBeVisible();
  await expect.poll(async () => (await idb(B.page, 'cameras')).length).toBe(0);
  expect([...server.rows.values()].filter((r) => r.kind === 'camera' && !r.deleted)).toHaveLength(4);

  await A.ctx.close(); await B.ctx.close();
});

test('ảnh tải hụt khi đồng bộ: lần đồng bộ sau tự tải lại, kể cả ảnh đã hụt từ bản app cũ', async ({ browser }) => {
  test.setTimeout(90_000);
  const server = new FakeSupabase();
  server.confirmEmail = true;
  const mk = async () => {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    await server.attach(ctx);
    const page = await ctx.newPage();
    await mockApis(page);
    return { ctx, page };
  };
  const photosOf = async (page: Page) => (await idb(page, 'photos')).length;

  const A = await mk();
  await importSample(A.page);
  const xa = (await idb<{ id: string; model: string }>(A.page, 'cameras')).find((c) => c.model === 'XA')!;
  await A.page.goto(`/may/${xa.id}`);
  await A.page.locator('input[type=file]').first().setInputFiles(fixture('photo.jpg'));
  await expect.poll(() => photosOf(A.page)).toBe(1);
  await login(A.page, { create: true, server });
  await expect.poll(() => server.files.size, { timeout: 15000 }).toBe(1);

  // Máy B: thông tin về đủ nhưng tệp ảnh tải lỗi. Vài phút sau A lại sửa gì đó nên mốc đồng bộ của B đi qua ảnh này.
  const B = await mk();
  server.failDownloads = true;
  await login(B.page);
  expect(await idb(B.page, 'cameras')).toHaveLength(4);
  expect(await photosOf(B.page)).toBe(0);
  server.clock += 10 * 60_000;
  await A.page.getByLabel('Tên hiển thị').fill('Lâm');
  await A.page.getByLabel('Tên hiển thị').blur();
  await expect.poll(() => server.rows.get('setting:ownerName')?.data, { timeout: 15000 }).toEqual({ value: 'Lâm' });
  await syncNow(B.page);
  expect(await photosOf(B.page)).toBe(0);

  // Mạng ổn lại → ảnh tự về, hiện được trong trang máy
  server.failDownloads = false;
  await syncNow(B.page);
  await expect.poll(() => photosOf(B.page), { timeout: 10000 }).toBe(1);
  await B.page.goto(`/may/${xa.id}`);
  await expect(B.page.locator('img[src^="blob:"]').first()).toBeVisible();

  // Có đủ rồi thì không tải lại nữa
  const before = server.downloads;
  await syncNow(B.page);
  expect(server.downloads).toBe(before);

  // Máy đã bị hụt ảnh từ bản app cũ: không có ảnh, không có dấu vết gì → vẫn tìm ra và tải về
  await B.page.evaluate(() => new Promise<void>((res) => {
    const r = indexedDB.open('kho-may');
    r.onsuccess = () => {
      const t = r.result.transaction(['photos', 'syncMeta', 'settings'], 'readwrite');
      t.objectStore('photos').clear();
      t.objectStore('syncMeta').delete(IDBKeyRange.bound(['photo', ''], ['photo', '\uffff']));
      t.objectStore('settings').delete('syncMissedPhotos');
      t.oncomplete = () => { r.result.close(); res(); };
    };
  }));
  server.failDownloads = true;
  await syncNow(B.page);
  expect(await photosOf(B.page)).toBe(0);
  // có mạng lại → tự tải, không cần bấm gì
  server.failDownloads = false;
  await B.page.evaluate(() => { window.dispatchEvent(new Event('online')); });
  await expect.poll(() => photosOf(B.page), { timeout: 10000 }).toBe(1);

  // Ảnh bị xoá ở máy khác trong lúc đang chờ tải lại → thôi không tải nữa, và không máy nào mất gì thêm
  const C = await mk();
  server.failDownloads = true;
  await login(C.page);
  expect(await photosOf(C.page)).toBe(0);
  await A.page.goto(`/may/${xa.id}/sua`);
  await A.page.getByRole('button', { name: 'Bỏ ảnh' }).first().click();
  await expect.poll(() => photosOf(A.page)).toBe(0);
  await syncNow(A.page);
  await syncNow(C.page);
  const asked = server.downloads;
  await syncNow(C.page);
  expect(server.downloads).toBe(asked);
  expect([...server.rows.values()].filter((r) => r.deleted).map((r) => r.kind)).toEqual(['photo']);

  await A.ctx.close(); await B.ctx.close(); await C.ctx.close();
});

test('link trong email: xác nhận tài khoản & đặt lại mật khẩu', async ({ browser }) => {
  const server = new FakeSupabase();
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  await server.attach(ctx);
  const page = await ctx.newPage();
  const s = server.session();
  const hash = (type: string) => `#access_token=${s.access_token}&refresh_token=${s.refresh_token}&expires_in=3600&token_type=bearer&type=${type}`;
  await page.goto('/xac-nhan' + hash('signup'));
  await expect(page.locator('.info-box')).toContainText('Email đã được xác nhận');
  await page.goto('/dat-lai-mat-khau' + hash('recovery'));
  await page.getByLabel('Mật khẩu mới').fill('moi-123456');
  await page.getByRole('button', { name: 'Lưu mật khẩu mới' }).click();
  await expect(page.locator('.info-box')).toContainText('Đã đổi mật khẩu');
  await page.goto('/xac-nhan#error=access_denied&error_description=Email+link+is+invalid+or+has+expired');
  await expect(page.getByText('Email link is invalid or has expired')).toBeVisible();
  await ctx.close();
});

test('đăng xuất giữ dữ liệu rồi đăng nhập tài khoản khác: không lẫn dữ liệu', async ({ browser }) => {
  test.setTimeout(150_000);
  const server = new FakeSupabase();
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  await server.attach(ctx);
  const page = await ctx.newPage();
  await mockApis(page);

  const account = async (email: string, create: boolean) => {
    await page.goto('/cai-dat/tai-khoan');
    if (create) await page.getByRole('radio', { name: 'Tạo tài khoản' }).click();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Mật khẩu').fill('phim-35mm');
    await page.getByRole('button', { name: create ? 'Tạo tài khoản' : 'Đăng nhập', exact: true }).last().click();
    await expect(page.getByRole('button', { name: 'Đồng bộ ngay' })).toBeVisible();
    await expect(page.locator('.rows')).toContainText('vừa xong', { timeout: 15000 });
  };
  const signOutKeep = async () => {
    await page.goto('/cai-dat/tai-khoan');
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Đăng xuất, giữ dữ liệu trên máy' }).click();
    await expect(page.getByRole('radio', { name: 'Tạo tài khoản' })).toBeVisible();
  };

  // Tài khoản A: dữ liệu có sẵn trên máy được đưa lên
  await importSample(page);
  await account('lam@example.com', true);
  expect([...server.rowsByEmail('lam@example.com').values()].filter((r) => r.kind === 'camera')).toHaveLength(4);

  // Đăng xuất giữ dữ liệu → đăng nhập tài khoản B
  await signOutKeep();
  expect(await idb(page, 'cameras')).toHaveLength(4);
  await account('ban@example.com', true);
  expect(server.rowsByEmail('ban@example.com').size).toBe(0); // B không nhận dữ liệu của A
  expect(await idb(page, 'cameras')).toHaveLength(0);         // máy chỉ còn dữ liệu của B (trống)

  // B thêm một máy
  await page.goto('/them');
  await page.getByRole('button', { name: /Chọn hãng/ }).click();
  await page.getByLabel('Tìm hãng').fill('nikon');
  await page.locator('[aria-label="Danh sách hãng"] .pick-row').first().click();
  await page.getByLabel('Tìm mẫu').fill('FM2');
  await page.locator('[aria-label="Danh sách mẫu"] .pick-row').first().click();
  await page.getByRole('button', { name: 'Lưu máy' }).click();
  await expect.poll(() => [...server.rowsByEmail('ban@example.com').values()].filter((r) => r.kind === 'camera').length, { timeout: 15000 }).toBe(1);

  // Quay lại A: thấy đúng 4 máy của A, không có máy của B
  await signOutKeep();
  await account('lam@example.com', false);
  const cams = await idb<{ model: string }>(page, 'cameras');
  expect(cams).toHaveLength(4);
  expect(cams.some((c) => c.model.includes('FM2'))).toBe(false);
  expect([...server.rowsByEmail('lam@example.com').values()].filter((r) => r.kind === 'camera')).toHaveLength(4);
  await ctx.close();
});

test('máy chủ đồng bộ tạm dừng / không trả lời: app vẫn mở ngay bằng dữ liệu trên máy, không đẩy ra màn đăng nhập', async ({ page }) => {
  await mockApis(page, { welcome: true });
  // Supabase treo: không bao giờ trả lời
  await page.route('**/*.supabase.co/**', () => { /* để treo */ });
  await page.addInitScript(() => {
    const exp = Math.floor(Date.now() / 1000) - 60; // token đã hết hạn → thư viện sẽ cố làm mới qua mạng
    localStorage.setItem('camera-cabinet-auth', JSON.stringify({
      access_token: 'x', refresh_token: 'y', expires_at: exp, expires_in: 3600, token_type: 'bearer',
      user: { id: 'u1', email: 'lam@example.com', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' }
    }));
  });
  const t0 = Date.now();
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Điều hướng chính' })).toBeVisible({ timeout: 8000 });
  expect(Date.now() - t0).toBeLessThan(8000);
  await expect(page.getByRole('button', { name: /Đăng nhập/ })).toHaveCount(0);
});
