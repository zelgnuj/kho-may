import { expect, test, type Browser, type Page } from '@playwright/test';
import { fixture, idb, importSample, mockApis } from './helpers';
import { FakeSupabase } from './fakeSupabase';

const EMAIL = 'lam@example.com';
const PASSWORD = 'phim-35mm';

/** Máy có 4 máy ảnh + 1 ảnh, đã tạo tài khoản và đồng bộ xong */
async function signedIn(browser: Browser) {
  const server = new FakeSupabase();
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  await server.attach(ctx);
  const page = await ctx.newPage();
  await mockApis(page);
  await importSample(page);
  const xa = (await idb<{ id: string; model: string }>(page, 'cameras')).find((c) => c.model === 'XA')!;
  await page.goto(`/may/${xa.id}`);
  await page.locator('input[type=file]').first().setInputFiles(fixture('photo.jpg'));
  await expect.poll(async () => (await idb(page, 'photos')).length).toBe(1);
  await signUp(page, EMAIL);
  await expect.poll(() => server.files.size).toBe(1);
  return { server, ctx, page };
}

async function signUp(page: Page, email: string) {
  await page.goto('/cai-dat/tai-khoan');
  await page.getByRole('radio', { name: 'Tạo tài khoản' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Mật khẩu').fill(PASSWORD);
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).last().click();
  await expect(page.locator('.rows')).toContainText('vừa xong', { timeout: 15000 });
}

async function askDelete(page: Page, password: string) {
  await page.getByLabel('Gõ lại mật khẩu để xác nhận').fill(password);
  await page.getByRole('button', { name: 'Xoá vĩnh viễn tài khoản' }).click();
}

const cameras = (server: FakeSupabase, email: string) => [...server.rowsByEmail(email).values()].filter((r) => r.kind === 'camera');

test('xoá tài khoản, giữ dữ liệu trên máy: máy chủ sạch, tài khoản mới nhận lại bộ sưu tập', async ({ browser }) => {
  test.setTimeout(90_000);
  const { server, ctx, page } = await signedIn(browser);
  await page.getByRole('link', { name: 'Xoá tài khoản' }).click();

  // sai mật khẩu, hoặc bấm Huỷ ở câu hỏi cuối: không xoá gì
  await askDelete(page, 'sai-mat-khau');
  await expect(page.getByRole('alert')).toHaveText('Sai mật khẩu');
  page.once('dialog', (d) => d.dismiss());
  await askDelete(page, PASSWORD);
  await expect(page.getByRole('button', { name: 'Xoá vĩnh viễn tài khoản' })).toBeEnabled({ timeout: 15000 });
  expect(server.deleteCalls).toBe(0);
  expect(server.accounts.has(EMAIL)).toBe(true);
  expect(server.files.size).toBe(1);

  let question = '';
  page.once('dialog', (d) => { question = d.message(); return d.accept(); });
  await askDelete(page, PASSWORD);
  await expect(page.locator('.toast')).toHaveText('Đã xoá tài khoản', { timeout: 15000 });
  expect(question).toContain(EMAIL);
  expect(question).toContain('Bộ sưu tập vẫn còn trên máy này');
  expect(server.accounts.size).toBe(0);
  expect([...server.store.values()].reduce((n, rows) => n + rows.size, 0)).toBe(0);
  expect(server.files.size).toBe(0);

  // vẫn thấy bộ sưu tập, đã đăng xuất, mở lại app cũng không tự đăng nhập
  expect(await idb(page, 'cameras')).toHaveLength(4);
  expect(await idb(page, 'photos')).toHaveLength(1);
  await page.reload();
  await expect(page.getByText('Chưa đăng nhập · dữ liệu chỉ lưu trên máy này')).toBeVisible();

  await signUp(page, 'moi@example.com');
  await expect.poll(() => cameras(server, 'moi@example.com').length, { timeout: 15000 }).toBe(4);
  expect(server.files.size).toBe(1);
  expect(await idb(page, 'cameras')).toHaveLength(4);
  await ctx.close();
});

test('xoá tài khoản kèm dữ liệu trên máy: về màn chào, máy trống', async ({ browser }) => {
  const { server, ctx, page } = await signedIn(browser);
  await page.goto('/cai-dat/xoa-tai-khoan');
  await page.getByLabel('Xoá luôn dữ liệu trên máy này').check();
  page.once('dialog', (d) => d.accept());
  await askDelete(page, PASSWORD);
  await expect(page.locator('.toast')).toHaveText('Đã xoá tài khoản', { timeout: 15000 });
  for (const t of ['cameras', 'photos', 'prices', 'syncMeta']) expect(await idb(page, t), t).toHaveLength(0);
  expect(server.accounts.size).toBe(0);
  expect(server.files.size).toBe(0);
  await ctx.close();
});

test('xoá tài khoản hỏng: máy chủ chưa có hàm xoá thì không đụng ảnh; lỗi giữa chừng thì ảnh được đưa lên lại', async ({ browser }) => {
  test.setTimeout(90_000);
  const { server, ctx, page } = await signedIn(browser);
  await page.goto('/cai-dat/xoa-tai-khoan');
  page.on('dialog', (d) => d.accept());

  server.canDelete = false;
  await askDelete(page, PASSWORD);
  await expect(page.getByRole('alert')).toContainText('Chưa có gì bị xoá', { timeout: 15000 });
  expect(server.files.size).toBe(1);

  server.canDelete = true;
  server.failDelete = true;
  await askDelete(page, PASSWORD);
  await expect(page.getByRole('alert')).toContainText('lỗi máy chủ', { timeout: 15000 });
  expect(server.accounts.has(EMAIL)).toBe(true);
  await page.goto('/cai-dat/tai-khoan');
  await page.getByRole('button', { name: /Đồng bộ ngay|Đang đồng bộ/ }).click();
  await expect.poll(() => server.files.size, { timeout: 15000 }).toBe(1);
  expect(cameras(server, EMAIL)).toHaveLength(4);
  await ctx.close();
});

test('trang quyền riêng tư mở được khi chưa đăng nhập, từ màn chào và từ Cài đặt', async ({ page }) => {
  await mockApis(page, { welcome: true });
  await page.goto('/quyen-rieng-tu');
  await expect(page.getByRole('heading', { name: 'Quyền riêng tư' })).toBeVisible();
  await page.getByRole('link', { name: 'Camera Cabinet' }).click();
  await page.getByRole('button', { name: 'Dùng luôn trên trình duyệt này →' }).click();
  await page.getByRole('link', { name: 'Quyền riêng tư' }).click();
  await expect(page.getByText('không theo dõi bạn')).toBeVisible();

  await page.evaluate(() => sessionStorage.setItem('skip-login', '1'));
  await page.goto('/cai-dat');
  await page.getByRole('link', { name: 'Quyền riêng tư' }).click();
  await expect(page).toHaveURL(/\/cai-dat\/quyen-rieng-tu$/);
});

test('không gửi được thư xác nhận: báo rõ, không tạo tài khoản, gửi lại được', async ({ browser }) => {
  const server = new FakeSupabase();
  server.confirmEmail = true;
  server.failMail = true;
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  await server.attach(ctx);
  const page = await ctx.newPage();
  await mockApis(page);
  await page.goto('/cai-dat/tai-khoan');
  await page.getByRole('radio', { name: 'Tạo tài khoản' }).click();
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Mật khẩu').fill(PASSWORD);
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await expect(page.getByText('Chưa gửi được thư tới email này')).toBeVisible();
  expect(server.accounts.size).toBe(0);
  server.failMail = false;
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await expect(page.locator('.info-box')).toContainText('Tìm trong Thư rác (Spam)');
  await ctx.close();
});

test('mở link email của tài khoản khác: không đổi tài khoản đang dùng, không mất phần chưa đồng bộ', async ({ browser }) => {
  const { server, ctx, page } = await signedIn(browser);
  const other = 'ban@example.com';
  server.accounts.set(other, 'mat-khau-cu');
  const s = server.session(other);
  const link = (path: string, type: string) => `${path}#access_token=${s.access_token}&refresh_token=${s.refresh_token}&expires_in=3600&token_type=bearer&type=${type}`;
  const stillMine = async () => {
    await page.goto('/cai-dat/tai-khoan');
    await expect(page.getByText(EMAIL)).toBeVisible();
    await page.waitForTimeout(1500); // đủ lâu để app kịp đồng bộ nếu nó đã đổi tài khoản
    expect(await idb(page, 'cameras')).toHaveLength(4);
    expect(await idb(page, 'photos')).toHaveLength(1);
    expect(server.rowsByEmail(other).size).toBe(0);
  };

  await page.goto(link('/xac-nhan', 'signup'));
  await expect(page.locator('.info-box')).toContainText('Email đã được xác nhận');
  expect(page.url()).not.toContain('access_token');
  await stillMine();

  await page.goto(link('/dat-lai-mat-khau', 'recovery'));
  await page.getByLabel('Mật khẩu mới').fill('moi-123456');
  await page.getByRole('button', { name: 'Lưu mật khẩu mới' }).click();
  await expect(page.locator('.info-box')).toContainText('Đã đổi mật khẩu');
  expect(server.accounts.get(other)).toBe('moi-123456');
  expect(server.accounts.get(EMAIL)).toBe(PASSWORD);
  await stillMine();
  await ctx.close();
});

test('link trong thư của app: mở để xem trước không làm mất link, bấm nút mới xác nhận, dùng một lần', async ({ browser }) => {
  const server = new FakeSupabase();
  server.confirmEmail = true;
  server.accounts.set(EMAIL, PASSWORD);
  server.links.set('ma-xac-nhan', EMAIL).set('ma-mat-khau', EMAIL);
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  await server.attach(ctx);
  const page = await ctx.newPage();

  // Mở rồi đóng (dịch vụ email quét link, điện thoại xem trước): chưa xác nhận, mã vẫn còn
  const confirm = '/xac-nhan?token_hash=ma-xac-nhan&type=email';
  await page.goto(confirm);
  await expect(page.getByRole('button', { name: 'Xác nhận email' })).toBeVisible();
  expect(server.confirmed.has(EMAIL)).toBe(false);
  await page.goto(confirm);
  await page.getByRole('button', { name: 'Xác nhận email' }).click();
  await expect(page.locator('.info-box')).toContainText('Email đã được xác nhận');
  expect(server.confirmed.has(EMAIL)).toBe(true);
  expect(page.url()).not.toContain('token_hash');

  // Bấm lại link cũ: nói rõ là có thể đã xác nhận rồi
  await page.goto(confirm);
  await page.getByRole('button', { name: 'Xác nhận email' }).click();
  await expect(page.getByRole('alert')).toContainText('quay lại app và đăng nhập');

  // Đặt lại mật khẩu: bị từ chối vì trùng mật khẩu cũ thì gõ lại được ngay, không cần xin link mới
  await page.goto('/dat-lai-mat-khau?token_hash=ma-mat-khau&type=recovery');
  await page.getByLabel('Mật khẩu mới').fill(PASSWORD);
  await page.getByRole('button', { name: 'Lưu mật khẩu mới' }).click();
  await expect(page.getByRole('alert')).toContainText('Mật khẩu mới phải khác mật khẩu cũ');
  await page.getByLabel('Mật khẩu mới').fill('moi-123456');
  await page.getByRole('button', { name: 'Lưu mật khẩu mới' }).click();
  await expect(page.locator('.info-box')).toContainText('Đã đổi mật khẩu');
  expect(server.accounts.get(EMAIL)).toBe('moi-123456');
  await page.goto('/dat-lai-mat-khau');
  await expect(page.getByText('Link đặt lại mật khẩu không hợp lệ')).toBeVisible();
  await ctx.close();
});
