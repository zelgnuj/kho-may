/**
 * GET /api/library — những mẫu máy do AI tra được, dùng chung cho mọi người (xem _library.ts).
 * App tải khi mở và gộp vào thư viện trên máy. Vercel giữ bản này ở máy chủ biên 5 phút nên GitHub không bị hỏi liên tục.
 */
import { readLibrary } from './_library.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Chỉ nhận GET' });
  const models = await readLibrary();
  if (!models) { res.setHeader('cache-control', 'no-store'); return res.status(503).json({ error: 'Chưa đọc được thư viện chung' }); }
  res.setHeader('cache-control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400');
  return res.status(200).json({ models });
}
