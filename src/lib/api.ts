import { supabase } from './supabase';
import { tx } from './i18n';

/* Gọi các API tốn lượt (tra giá, tra thông số): gửi kèm phiên đăng nhập để máy chủ biết là ai. */

/** Phiên hiện tại; tự gia hạn nếu đã hết. null = chưa đăng nhập. */
async function accessToken(): Promise<string | null> {
  const res = await Promise.race([
    supabase.auth.getSession(),
    new Promise<null>((r) => setTimeout(() => r(null), 6000))
  ]);
  if (!res) throw new Error('timeout');
  return res.data.session?.access_token ?? null;
}

/** ownerCode: mã PRICE_TOKEN của chủ dự án, thường để trống. Ném lỗi khi không tới được máy chủ. */
export async function postApi(path: '/api/price' | '/api/specs', body: unknown, ownerCode = ''): Promise<{ ok: boolean; status: number; data: any }> {
  const jwt = await accessToken();
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(jwt ? { authorization: `Bearer ${jwt}` } : {}),
      ...(ownerCode ? { 'x-kho-token': ownerCode } : {})
    },
    body: JSON.stringify(body)
  });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
}

/** Câu báo lỗi cho người dùng, theo ngôn ngữ của app */
export function apiMessage(status: number, data: { code?: string; error?: string; limit?: number; per?: string } | null): string {
  if (data?.code === 'login') return tx("Cần đăng nhập ở Cài đặt → Tài khoản để tra tự động");
  if (data?.code === 'busy') return tx("Máy chủ tài khoản đang bận, thử lại sau ít phút");
  if (data?.code === 'limit' && data.per === 'day') return tx("Hôm nay tài khoản này đã dùng hết {0} lượt tra, mai thử lại", data.limit ?? 0);
  if (data?.code === 'limit') return tx("Đã dùng hết {0} lượt tra giá của tháng này", data.limit ?? 0);
  return data?.error ?? tx("Lỗi {0}", status);
}
