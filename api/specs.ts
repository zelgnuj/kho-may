/**
 * POST /api/specs { brand, model } — nhờ Gemini tra Google (camera-wiki, trang hãng, sách hướng dẫn…) rồi trả về
 * thông số của một mẫu máy ảnh, đúng các ô của bảng "Thêm mẫu / Sửa thông số" trong app, kèm nguồn.
 * App chỉ ĐIỀN SẴN vào bảng; người dùng xem lại rồi mới lưu đóng góp vào thư viện.
 *
 * Biến môi trường trên Vercel:
 *   GEMINI_API_KEY — bắt buộc (Google AI Studio, gói miễn phí dùng được)
 *   GEMINI_MODEL   — tùy chọn, mặc định gemini-3.5-flash-lite (Google ngừng model cũ thì tự chuyển sang model họ gợi ý)
 *   PRICE_TOKEN    — tùy chọn; nếu đặt, app phải gửi đúng mã này trong header x-kho-token (chống người lạ dùng hết hạn mức)
 */

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

const KINDS = ['compact', 'rangefinder', 'slr', 'half', 'tlr', 'instant', 'dig-compact', 'dig-mirrorless', 'dig-slr', 'dig-rangefinder'];

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function prompt(brand: string, model: string) {
  return `Find the technical specifications of the camera "${brand} ${model}".
Search reliable sources: camera-wiki.org, the manufacturer's site or museum, the original instruction manual (e.g. butkus.org), lens-db, reputable reviews. Search as needed.
Only report values a source actually states for THIS exact model (not a sibling or variant). Use null for anything not found. Do not guess.

Reply with ONLY one JSON object in a \`\`\`json block:
{
  "found": boolean,                      // false if you cannot identify this exact camera
  "brand": string, "model": string,      // canonical spelling
  "aliases": string[],                   // other market names, e.g. Japanese/US names
  "year": number|null, "month": number|null,
  "kind": ${KINDS.map((k) => `"${k}"`).join('|')},   // "half" = half-frame film camera
  "film_format": "135"|"120"|"110"|"126"|"127"|"APS"|"instant"|string|null,
  "lens_kind": "built_in"|"interchangeable",
  "mount": string|null,                  // only if interchangeable
  "focal_min_mm": number|null, "focal_max_mm": number|null,
  "aperture_wide": number|null, "aperture_tele": number|null,
  "elements": number|null, "groups": number|null,
  "shutter_slowest": string|null,        // e.g. "1/8" or "2"
  "shutter_fastest": string|null,        // e.g. "1/500"
  "iso_min": number|null, "iso_max": number|null,
  "focus_vi": string|null,               // Vietnamese, short: e.g. "Lấy nét tự động, gần nhất 0,35 m"
  "exposure_vi": string|null,            // Vietnamese, short: e.g. "Tự động (program), đo sáng CdS"
  "battery_vi": string|null,             // e.g. "1 × CR2"
  "width_mm": number|null, "height_mm": number|null, "depth_mm": number|null,
  "weight_g": number|null,
  "note_vi": string|null,                // Vietnamese, ≤ 200 chars: what makes it notable
  "confidence": "high"|"medium"|"low",
  "sources": [{"name": string, "url": string}]   // the pages you actually used, best first
}`;
}

const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const strOrNull = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Chỉ nhận POST' });
  const apiKey = process.env.GEMINI_API_KEY;
  const token = process.env.PRICE_TOKEN;
  if (!apiKey) return res.status(503).json({ error: 'Máy chủ chưa bật tra thông số (cần GEMINI_API_KEY trên Vercel)' });
  if (token && !safeEqual(String(req.headers['x-kho-token'] ?? ''), token)) return res.status(401).json({ error: 'Sai mã truy cập' });

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {};
  const brand = String(body.brand ?? '').trim().slice(0, 60);
  const model = String(body.model ?? '').trim().slice(0, 80);
  if (!brand || !model) return res.status(400).json({ error: 'Thiếu hãng hoặc tên mẫu' });

  try {
    const call = (name: string) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(name)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt(brand, model) }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 4096 }
      })
    });
    let r = await call(process.env.GEMINI_MODEL || DEFAULT_MODEL);
    let data = await r.json();
    // Google ngừng một model thì báo kèm tên model thay thế ("…please use models/gemini-x…") → thử lại một lần với model đó
    if (!r.ok) {
      const next = String(data?.error?.message ?? '').match(/use\s+models\/([a-z0-9.\-]+)/i)?.[1];
      if (next && /no longer available|deprecated|not found|not supported/i.test(data?.error?.message ?? '')) { r = await call(next); data = await r.json(); }
    }
    if (r.status === 429) return res.status(429).json({ error: 'Hết lượt tra miễn phí hôm nay của Gemini — thử lại sau' });
    if (!r.ok) throw new Error(data?.error?.message ?? `Gemini API lỗi ${r.status}`);
    const cand = data?.candidates?.[0];
    const text: string = (cand?.content?.parts ?? []).map((x: { text?: string }) => x.text ?? '').join('\n');
    const m = text.match(/```json\s*([\s\S]*?)```/i);
    let p: Record<string, any>;
    try { p = JSON.parse(m ? m[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { return res.status(200).json({ found: false }); }
    if (!p || p.found === false) return res.status(200).json({ found: false });

    // Nguồn: những trang Gemini ghi, rồi tới những trang Google Search nó thật sự dùng (groundingChunks)
    const seen = new Set<string>();
    const sources: { name: string; url: string }[] = [];
    const add = (url?: string, name?: string) => {
      if (!url || !/^https?:\/\//.test(url) || seen.has(url) || sources.length >= 6) return;
      seen.add(url); sources.push({ name: (name || new URL(url).hostname).slice(0, 120), url });
    };
    (Array.isArray(p.sources) ? p.sources : []).forEach((s: any) => add(s?.url, s?.name));
    (cand?.groundingMetadata?.groundingChunks ?? []).forEach((c: { web?: { uri?: string; title?: string } }) => add(c.web?.uri, c.web?.title));

    return res.status(200).json({
      found: true,
      brand: strOrNull(p.brand, 60) ?? brand, model: strOrNull(p.model, 80) ?? model,
      aliases: (Array.isArray(p.aliases) ? p.aliases : []).filter((a: unknown) => typeof a === 'string').slice(0, 6),
      year: numOrNull(p.year), month: numOrNull(p.month),
      kind: KINDS.includes(p.kind) ? p.kind : null,
      film_format: strOrNull(p.film_format, 20),
      lens_kind: p.lens_kind === 'interchangeable' ? 'interchangeable' : p.lens_kind === 'built_in' ? 'built_in' : null,
      mount: strOrNull(p.mount, 60),
      focal_min_mm: numOrNull(p.focal_min_mm), focal_max_mm: numOrNull(p.focal_max_mm),
      aperture_wide: numOrNull(p.aperture_wide), aperture_tele: numOrNull(p.aperture_tele),
      elements: numOrNull(p.elements), groups: numOrNull(p.groups),
      shutter_slowest: strOrNull(p.shutter_slowest, 12), shutter_fastest: strOrNull(p.shutter_fastest, 12),
      iso_min: numOrNull(p.iso_min), iso_max: numOrNull(p.iso_max),
      focus_vi: strOrNull(p.focus_vi), exposure_vi: strOrNull(p.exposure_vi), battery_vi: strOrNull(p.battery_vi, 80),
      width_mm: numOrNull(p.width_mm), height_mm: numOrNull(p.height_mm), depth_mm: numOrNull(p.depth_mm),
      weight_g: numOrNull(p.weight_g),
      note_vi: strOrNull(p.note_vi, 300),
      confidence: ['high', 'medium', 'low'].includes(p.confidence) ? p.confidence : 'low',
      sources
    });
  } catch (e) {
    return res.status(502).json({ error: e instanceof Error ? e.message : 'Lỗi' });
  }
}
