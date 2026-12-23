/**
 * Giữ Supabase không bị tạm dừng: gói miễn phí tự dừng dự án khi ~1 tuần không có truy vấn.
 * Vercel Cron gọi endpoint này mỗi ngày (vercel.json → crons); nó đọc 1 dòng của bảng records bằng anon key.
 * RLS chặn hết nên kết quả luôn rỗng, nhưng vẫn tính là có hoạt động. Không ghi, không đọc dữ liệu của ai.
 */
export default async function handler(_req: unknown, res: { status: (n: number) => { json: (b: unknown) => void } }) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return res.status(500).json({ ok: false, error: 'missing env' });
  try {
    const r = await fetch(`${url}/rest/v1/records?select=id&limit=1`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    res.status(r.ok ? 200 : 502).json({ ok: r.ok, status: r.status, at: new Date().toISOString() });
  } catch (e) {
    res.status(502).json({ ok: false, error: String(e) });
  }
}
