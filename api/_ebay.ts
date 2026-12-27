/** Phần eBay dùng chung cho tra giá (price.ts) và kiểm tra mẫu máy có thật (specs.ts). */

let ebayToken: { value: string; exp: number } | null = null;

export async function getEbayToken(id: string, secret: string) {
  if (ebayToken && ebayToken.exp > Date.now() + 60_000) return ebayToken.value;
  const r = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64')
    },
    body: 'grant_type=client_credentials&scope=' + encodeURIComponent('https://api.ebay.com/oauth/api_scope')
  });
  const d = await r.json();
  if (!r.ok || !d.access_token) throw new Error(`eBay từ chối khóa (${d.error_description ?? d.error ?? r.status})`);
  ebayToken = { value: d.access_token, exp: Date.now() + (d.expires_in ?? 7200) * 1000 };
  return ebayToken.value;
}

function tokens(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9µμ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
}

/** Tiêu đề phải chứa đủ các "từ khóa" của tên mẫu, và không mang hậu tố biến thể khác (vd "OM-2N" ≠ "OM-2 SP") */
export function titleMatches(title: string, brand: string, model: string) {
  const T = tokens(title);
  const N = tokens(model);
  if (!N.length) return false;
  const okBrand = tokens(brand).every((w) => T.includes(w));
  if (!okBrand) return false;
  // 1) Các từ của tên mẫu đứng liền nhau, nguyên từ: "electro 35 gx"
  for (let i = 0; i + N.length <= T.length; i++) {
    if (N.every((w, j) => T[i + j] === w)) return true;
  }
  // 2) Viết dính / tách khác nhau: "om2n" ~ "om 2n", "pc35af" ~ "pc 35 af"
  const joined = N.join('');
  for (let i = 0; i < T.length; i++) {
    let s = '';
    for (let j = i; j < Math.min(T.length, i + 4); j++) {
      s += T[j];
      if (s === joined) return true;
      if (s.length >= joined.length) break;
    }
  }
  return false;
}

/**
 * Có người đang bán máy mang đúng tên này không: từ 3 tin trong mục máy ảnh trở lên thì coi như máy có thật.
 * Dùng cho mẫu chưa có trang wiki (máy mới, máy hiếm). Chưa cấu hình eBay hoặc eBay lỗi thì trả về false.
 */
export async function soldOnEbay(brand: string, model: string): Promise<boolean> {
  const { EBAY_CLIENT_ID: id, EBAY_CLIENT_SECRET: secret } = process.env;
  if (!id || !secret) return false;
  try {
    const token = await getEbayToken(id, secret);
    const qs = new URLSearchParams({ q: `${brand} ${model} camera`.slice(0, 100), limit: '50' });
    const r = await fetch(`https://api.ebay.com/buy/browse/v1/item_summary/search?${qs}`, {
      headers: { authorization: `Bearer ${token}`, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' }, signal: AbortSignal.timeout(7000)
    });
    if (!r.ok) return false;
    const items: { title: string; categories?: { categoryName: string }[]; seller?: { username?: string } }[] = (await r.json())?.itemSummaries ?? [];
    const hits = items.filter((it) => titleMatches(it.title, brand, model) && (it.categories ?? []).some((c) => /camera/i.test(c.categoryName)));
    // nhiều người bán khác nhau, để một shop gõ sai tên hàng loạt không thành bằng chứng
    return hits.length >= 3 && new Set(hits.map((h, i) => h.seller?.username ?? i)).size >= 2;
  } catch { return false; }
}
