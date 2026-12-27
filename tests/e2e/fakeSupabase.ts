import type { BrowserContext, Route } from '@playwright/test';

/** Như cột jsonb của Postgres: khoá của object bị xếp lại (ngắn trước, rồi theo chữ cái) */
const jsonb = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(jsonb);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)).map(([k, x]) => [k, jsonb(x)]));
};

/** Supabase giả trong bộ nhớ, dùng chung cho nhiều "thiết bị" (context) trong một test */
export class FakeSupabase {
  store = new Map<string, Map<string, { kind: string; id: string; data: unknown; updated_at: number; deleted: boolean; server_ts: string }>>();
  ids = new Map<string, string>([['lam@example.com', '11111111-1111-1111-1111-111111111111']]);
  rowsOf(uid: string) { if (!this.store.has(uid)) this.store.set(uid, new Map()); return this.store.get(uid)!; }
  rowsByEmail(email: string) { return this.rowsOf(this.idOf(email)); }
  /** dữ liệu của tài khoản mặc định (lam@example.com) */
  get rows() { return this.rowsOf(this.user.id); }
  idOf(email: string) { if (!this.ids.has(email)) this.ids.set(email, `22222222-2222-2222-2222-${String(this.ids.size).padStart(12, '0')}`); return this.ids.get(email)!; }
  files = new Map<string, { body: Buffer; type: string }>();
  clock = Date.parse('2026-10-09T00:00:00Z');
  user = { id: '11111111-1111-1111-1111-111111111111', email: 'lam@example.com' };
  accounts = new Map<string, string>();
  /** true: tạo tài khoản xong phải xác nhận email (như Supabase mặc định) */
  confirmEmail = false;
  confirmed = new Set<string>();
  /** true: máy chủ không gửi được thư (Gmail từ chối, hết lượt trong ngày) */
  failMail = false;
  /** mã dùng một lần trong link email (token_hash → email) */
  links = new Map<string, string>();
  /** true: tải ảnh về bị lỗi (mạng chập chờn, máy chủ quá tải) */
  failDownloads = false;
  /** true: máy chủ dữ liệu không phản hồi (giả lập hai máy cùng sửa lúc chưa đồng bộ được) */
  down = false;
  /** chạy một lần ngay trước khi ghi lượt đẩy tới (giả lập thiết bị khác ghi chen vào giữa) */
  beforePush: (() => void) | null = null;
  /** false: máy chủ chưa cài hàm xoá tài khoản (migration 002) */
  canDelete = true;
  /** true: ảnh đã xoá xong nhưng bước xoá tài khoản bị lỗi */
  failDelete = false;
  deleteCalls = 0;
  /** số lần app hỏi tải ảnh */
  downloads = 0;

  private ts() { this.clock += 7; return new Date(this.clock).toISOString(); }

  session(email = this.user.email) {
    const user = { id: this.idOf(email), email };
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const exp = Math.floor(Date.now() / 1000) + 3600 * 24;
    const access_token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', exp })}.sig`;
    return {
      access_token, token_type: 'bearer', expires_in: 86400, expires_at: exp, refresh_token: 'fake-refresh',
      user: { id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email, app_metadata: { provider: 'email' }, user_metadata: {}, created_at: '2026-10-09T00:00:00Z' }
    };
  }

  async attach(ctx: BrowserContext) {
    await ctx.route('https://ejatxebyfupvvhhjptcm.supabase.co/**', (route) => this.handle(route));
  }

  private async handle(route: Route) {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const bearer = (req.headers()['authorization'] ?? '').replace(/^Bearer /i, '');
    let uid = '';
    try { uid = JSON.parse(Buffer.from(bearer.split('.')[1] ?? '', 'base64url').toString()).sub ?? ''; } catch { /* anon */ }
    const mine = this.rowsOf(uid || 'anon');

    if (p === '/auth/v1/signup') {
      const b = req.postDataJSON();
      if (this.accounts.has(b.email)) return json({ ...this.session(b.email).user, identities: [] });
      if (this.failMail) return json({ code: 500, error_code: 'unexpected_failure', msg: 'Error sending confirmation email' }, 500);
      this.accounts.set(b.email, b.password);
      if (this.confirmEmail) return json({ ...this.session(b.email).user, identities: [{ id: 'x' }], confirmation_sent_at: new Date().toISOString() });
      this.confirmed.add(b.email);
      return json({ ...this.session(b.email), user: { ...this.session(b.email).user, identities: [{ id: 'x' }] } });
    }
    if (p === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const b = req.postDataJSON();
      if (this.accounts.get(b.email) !== b.password) return json({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
      if (!this.confirmed.has(b.email)) return json({ code: 400, error_code: 'email_not_confirmed', msg: 'Email not confirmed' }, 400);
      return json(this.session(b.email));
    }
    if (p === '/auth/v1/verify') {
      const { token_hash } = req.postDataJSON();
      const email = this.links.get(token_hash);
      if (!email) return json({ code: 403, error_code: 'otp_expired', msg: 'Email link is invalid or has expired' }, 403);
      this.links.delete(token_hash);
      this.confirmed.add(email);
      return json(this.session(email));
    }
    if (p.startsWith('/auth/v1/logout')) return route.fulfill({ status: 204 });
    if (p.startsWith('/auth/v1/user')) {
      const email = [...this.ids].find(([, id]) => id === uid)?.[0] ?? this.user.email;
      if (req.method() === 'PUT') {
        const { password } = req.postDataJSON();
        if (this.accounts.get(email) === password) return json({ code: 422, error_code: 'same_password', msg: 'New password should be different from the old password.' }, 422);
        this.accounts.set(email, password);
      }
      return json(this.session(email).user);
    }
    if (p.startsWith('/auth/v1/token')) return json(this.session());

    if (this.down && p.startsWith('/rest/')) return json({ message: 'down' }, 500);
    if (p === '/rest/v1/rpc/sync_push') {
      const hook = this.beforePush; this.beforePush = null; hook?.();
      const { rows } = req.postDataJSON() as { rows: { kind: string; id: string; data: unknown; updated_at: number; deleted?: boolean }[] };
      let n = 0;
      for (const r of rows) {
        const k = `${r.kind}:${r.id}`;
        const cur = mine.get(k);
        if (cur && cur.updated_at > r.updated_at) continue;
        mine.set(k, { kind: r.kind, id: r.id, data: jsonb(r.data), updated_at: r.updated_at, deleted: !!r.deleted, server_ts: this.ts() });
        n++;
      }
      return json(n);
    }
    if (p === '/rest/v1/rpc/delete_my_account') {
      this.deleteCalls++;
      if (!this.canDelete) return json({ code: 'PGRST202', message: 'Could not find the function public.delete_my_account without parameters in the schema cache' }, 404);
      if ([...this.files.keys()].some((k) => k.startsWith(`${uid}/`))) return json(false);
      if (this.failDelete) return json({ code: 'XX000', message: 'lỗi máy chủ' }, 400);
      const email = [...this.ids].find(([, id]) => id === uid)?.[0] ?? '';
      this.accounts.delete(email); this.confirmed.delete(email); this.ids.delete(email); this.store.delete(uid);
      return json(true);
    }
    if (p === '/rest/v1/records') {
      const gt = (url.searchParams.get('server_ts') ?? 'gt.1970-01-01T00:00:00Z').slice(3);
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 1000);
      const kind = url.searchParams.get('kind')?.replace(/^eq\./, '');
      const deleted = url.searchParams.get('deleted')?.replace(/^eq\./, '');
      const ids = url.searchParams.get('id')?.match(/^in\.\((.*)\)$/)?.[1].split(',');
      const all = [...mine.values()]
        .filter((r) => r.server_ts > gt && (!ids || ids.includes(r.id)) && (!kind || r.kind === kind) && (!deleted || String(r.deleted) === deleted))
        .sort((a, b) => a.server_ts.localeCompare(b.server_ts));
      return json(all.slice(offset, offset + limit));
    }
    const obj = p.match(/^\/storage\/v1\/object\/(?:authenticated\/)?photos\/(.+)$/);
    if (obj) {
      const key = decodeURIComponent(obj[1]);
      if (req.method() === 'POST' || req.method() === 'PUT') {
        this.files.set(key, { body: req.postDataBuffer() ?? Buffer.alloc(0), type: req.headers()['content-type'] || 'image/jpeg' });
        return json({ Key: `photos/${key}` });
      }
      if (req.method() === 'GET') {
        this.downloads++;
        if (this.failDownloads) return json({ error: 'upstream' }, 500);
        const f = this.files.get(key);
        return f ? route.fulfill({ status: 200, contentType: f.type, body: f.body }) : json({ error: 'not found' }, 404);
      }
    }
    if (p === '/storage/v1/object/list/photos') {
      const { prefix, limit } = req.postDataJSON() as { prefix: string; limit: number };
      return json([...this.files.keys()].filter((k) => k.startsWith(`${prefix}/`)).slice(0, limit).map((k) => ({ name: k.slice(prefix.length + 1), id: k })));
    }
    if (p === '/storage/v1/object/photos' && req.method() === 'DELETE') {
      for (const k of (req.postDataJSON().prefixes ?? []) as string[]) this.files.delete(k);
      return json([]);
    }
    return json({ error: `fake: chưa hỗ trợ ${req.method()} ${p}` }, 501);
  }
}
