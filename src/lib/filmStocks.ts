import { tx } from './i18n';
/* Thư viện film phổ biến. ISO là ISO hộp; formats: khổ có bán. */

export type FilmKind = 'color' | 'bw' | 'slide' | 'cine' | 'instant';
export type FilmFormat = '135' | '120' | 'instax-mini' | 'instax-wide' | 'instax-square' | 'polaroid-600' | 'polaroid-i' | 'polaroid-sx70';

export interface FilmStock { name: string; brand: string; iso: number; kind: FilmKind; formats: FilmFormat[]; shots?: number; note?: string }

export const KIND_LABEL: Record<FilmKind, string> = { color: tx("Màu"), bw: tx("Đen trắng"), slide: tx("Dương bản"), cine: 'Cine', instant: 'Instant' };
export const KIND_DEV: Record<FilmKind, string> = { color: 'C-41', bw: tx("Đen trắng"), slide: 'E-6', cine: tx("C-41 (đã bỏ lớp remjet) / ECN-2"), instant: tx("Tự hiện") };

const B = (brand: string, list: [string, number, FilmKind, FilmFormat[], string?][]): FilmStock[] =>
  list.map(([name, iso, kind, formats, note]) => ({ name, brand, iso, kind, formats, note }));

const OFF = tx("Đã ngừng sản xuất");
const REDSCALE = tx("Redscale, ảnh ngả đỏ cam");
const NEW_NAME = (old: string) => tx("Tên mới của {0}", old);

// Thêm film: giữ nguyên tên cũ (cuộn đã ghi nhớ film theo tên); loại đã ngừng bán xếp cuối mỗi hãng
export const FILM_STOCKS: FilmStock[] = [
  ...B('Kodak', [
    ['Portra 160', 160, 'color', ['135', '120']],
    ['Portra 400', 400, 'color', ['135', '120']],
    ['Portra 800', 800, 'color', ['135', '120']],
    ['Ektar 100', 100, 'color', ['135', '120']],
    ['Gold 200', 200, 'color', ['135', '120']],
    ['Ultramax 400', 400, 'color', ['135']],
    ['ColorPlus 200', 200, 'color', ['135']],
    ['Pro Image 100', 100, 'color', ['135']],
    ['Kodacolor 100', 100, 'color', ['135']],
    ['Kodacolor 200', 200, 'color', ['135']],
    ['Ektacolor Pro 160', 160, 'color', ['135', '120'], NEW_NAME('Portra 160')],
    ['Ektacolor Pro 400', 400, 'color', ['135', '120'], NEW_NAME('Portra 400')],
    ['Ektacolor Pro 800', 800, 'color', ['135', '120'], NEW_NAME('Portra 800')],
    ['Ektachrome E100', 100, 'slide', ['135', '120']],
    ['Tri-X 400', 400, 'bw', ['135', '120']],
    ['T-Max 100', 100, 'bw', ['135', '120']],
    ['T-Max 400', 400, 'bw', ['135', '120']],
    ['T-Max P3200', 3200, 'bw', ['135'], tx("ISO thật ~800, thường đẩy 3200")],
    ['Ektapan 100', 100, 'bw', ['135', '120'], NEW_NAME('T-Max 100')],
    ['Ektapan 400', 400, 'bw', ['135', '120'], NEW_NAME('T-Max 400')],
    ['Ektapan P3200', 3200, 'bw', ['135'], NEW_NAME('T-Max P3200')],
    ['Double-X 5222', 250, 'bw', ['135']],
    ['Vision3 50D', 50, 'cine', ['135']],
    ['Vision3 250D', 250, 'cine', ['135']],
    ['Vision3 500T', 500, 'cine', ['135'], tx("Cân bằng đèn tungsten")],
    ['Vision3 200T', 200, 'cine', ['135'], tx("Cân bằng đèn tungsten")],
    ['Gold 100', 100, 'color', ['135'], OFF],
    ['Gold 400', 400, 'color', ['135'], OFF],
    ['Max Zoom 800', 800, 'color', ['135'], OFF],
    ['Royal Gold 100', 100, 'color', ['135'], OFF],
    ['Royal Gold 400', 400, 'color', ['135'], OFF],
    ['Ektar 25', 25, 'color', ['135'], OFF],
    ['Ultra Color 100UC', 100, 'color', ['135'], OFF],
    ['Ultra Color 400UC', 400, 'color', ['135'], OFF],
    ['Portra 160NC', 160, 'color', ['135', '120'], OFF],
    ['Portra 160VC', 160, 'color', ['135', '120'], OFF],
    ['Portra 400NC', 400, 'color', ['135', '120'], OFF],
    ['Portra 400VC', 400, 'color', ['135'], OFF],
    ['BW400CN', 400, 'bw', ['135'], OFF],
    ['Plus-X 125', 125, 'bw', ['135', '120'], OFF],
    ['Elite Chrome 100', 100, 'slide', ['135'], OFF],
    ['Ektachrome E100G', 100, 'slide', ['135', '120'], OFF],
    ['Ektachrome E100VS', 100, 'slide', ['135', '120'], OFF],
    ['Kodachrome 64', 64, 'slide', ['135'], tx("Đã ngừng sản xuất, không còn nơi tráng màu")]
  ]),
  ...B('Fujifilm', [
    ['Fujicolor 100', 100, 'color', ['135'], tx("Hàng nội địa Nhật")],
    ['Industrial 100', 100, 'color', ['135'], tx("Hàng nội địa Nhật, cùng loại Fujicolor 100")],
    ['Fujicolor 200', 200, 'color', ['135']],
    ['Fujicolor 400', 400, 'color', ['135']],
    ['Superia X-TRA 400', 400, 'color', ['135']],
    ['Superia Premium 400', 400, 'color', ['135'], tx("Hàng nội địa Nhật")],
    ['Fujicolor C200', 200, 'color', ['135']],
    ['Pro 400H', 400, 'color', ['135', '120'], tx("Đã ngừng sản xuất")],
    ['Velvia 50', 50, 'slide', ['135', '120']],
    ['Velvia 100', 100, 'slide', ['135', '120']],
    ['Provia 100F', 100, 'slide', ['135', '120']],
    ['Acros 100 II', 100, 'bw', ['135', '120']],
    ['Industrial 400', 400, 'color', ['135'], OFF],
    ['Superia 100', 100, 'color', ['135'], OFF],
    ['Superia 200', 200, 'color', ['135'], OFF],
    ['Superia X-TRA 800', 800, 'color', ['135'], OFF],
    ['Superia Venus 800', 800, 'color', ['135'], OFF],
    ['Superia 1600', 1600, 'color', ['135'], OFF],
    ['Natura 1600', 1600, 'color', ['135'], OFF],
    ['Reala 100', 100, 'color', ['135', '120'], OFF],
    ['Pro 160NS', 160, 'color', ['135', '120'], OFF],
    ['Pro 160S', 160, 'color', ['135', '120'], OFF],
    ['Pro 160C', 160, 'color', ['135', '120'], OFF],
    ['Pro 800Z', 800, 'color', ['135', '120'], OFF],
    ['Velvia 100F', 100, 'slide', ['135', '120'], OFF],
    ['Astia 100F', 100, 'slide', ['135', '120'], OFF],
    ['Provia 400X', 400, 'slide', ['135', '120'], OFF],
    ['Sensia 100', 100, 'slide', ['135'], OFF],
    ['Sensia 200', 200, 'slide', ['135'], OFF],
    ['Sensia 400', 400, 'slide', ['135'], OFF],
    ['Acros 100', 100, 'bw', ['135', '120'], OFF],
    ['Neopan SS 100', 100, 'bw', ['135', '120'], OFF],
    ['Neopan 400', 400, 'bw', ['135', '120'], OFF],
    ['Neopan 1600', 1600, 'bw', ['135'], OFF],
    ['Instax Mini', 800, 'instant', ['instax-mini']],
    ['Instax Wide', 800, 'instant', ['instax-wide']],
    ['Instax Square', 800, 'instant', ['instax-square']]
  ]),
  ...B('Ilford', [
    ['HP5 Plus', 400, 'bw', ['135', '120']],
    ['FP4 Plus', 125, 'bw', ['135', '120']],
    ['Delta 100', 100, 'bw', ['135', '120']],
    ['Delta 400', 400, 'bw', ['135', '120']],
    ['Delta 3200', 3200, 'bw', ['135', '120'], tx("ISO thật ~1000")],
    ['Pan F Plus 50', 50, 'bw', ['135', '120']],
    ['XP2 Super 400', 400, 'bw', ['135', '120'], tx("Đen trắng tráng C-41")],
    ['SFX 200', 200, 'bw', ['135', '120'], tx("Nhạy hồng ngoại gần")],
    ['Ortho Plus 80', 80, 'bw', ['135', '120']],
    ['Pan 100', 100, 'bw', ['135']],
    ['Pan 400', 400, 'bw', ['135']],
    ['Ilfocolor 400', 400, 'color', ['135']],
    ['Ilfochrome 100', 100, 'slide', ['135']]
  ]),
  ...B('Kentmere', [['Pan 100', 100, 'bw', ['135', '120']], ['Pan 200', 200, 'bw', ['135', '120']], ['Pan 400', 400, 'bw', ['135', '120']]]),
  ...B('Harman', [
    ['Phoenix 200', 200, 'color', ['135', '120']],
    ['Phoenix II 200', 200, 'color', ['135', '120']],
    ['Phoenix 125', 125, 'color', ['135']],
    ['Red 125', 125, 'color', ['135', '120'], REDSCALE],
    ['Switch Azure 125', 125, 'color', ['135', '120'], tx("Đổi màu, đỏ thành xanh")]
  ]),
  ...B('CineStill', [
    ['800T', 800, 'cine', ['135', '120'], tx("Tungsten, quầng đỏ quanh đèn")],
    ['400D', 400, 'cine', ['135', '120'], tx("400Dynamic, chụp được ISO 200–800")],
    ['50D', 50, 'cine', ['135', '120']],
    ['BwXX', 250, 'bw', ['135', '120'], 'Double-X 5222'],
    ['REDRUM', 200, 'color', ['120'], 'Red scale']
  ]),
  ...B('Cyberpunk', [
    ['100D', 100, 'cine', ['135'], tx("Vision3 50D, đã bỏ remjet, tráng C-41")],
    ['320T', 320, 'cine', ['135'], tx("Vision3 500T, tungsten, tráng C-41")],
    ['400D', 400, 'cine', ['135'], tx("Vision3 250D, đã bỏ remjet, tráng C-41")],
    ['640T', 640, 'cine', ['135'], tx("Vision3 500T, tungsten, tráng C-41")],
    ['800T', 800, 'cine', ['135'], tx("Vision3 500T, tungsten, tráng C-41")]
  ]),
  ...B('Yes!Star', [
    ['Supreme 200', 200, 'color', ['135']],
    ['Supreme 400', 400, 'color', ['135']]
  ]),
  ...B('Rosfilm', [['400', 400, 'color', ['135']]]),
  ...B('Lucky', [
    ['SHD 100', 100, 'bw', ['135', '120']],
    ['SHD 400', 400, 'bw', ['135', '120']],
    ['Color 200', 200, 'color', ['135', '120'], tx("Còn gọi là C200")],
    ['C400', 400, 'color', ['135']],
    ['Mono 400', 400, 'bw', ['135'], tx("Đen trắng tráng C-41")]
  ]),
  ...B('Shanghai', [
    ['GP3 100', 100, 'bw', ['135', '120']],
    ['GP3 400', 400, 'bw', ['135', '120']],
    ['Shenguang 400', 400, 'color', ['135']]
  ]),
  ...B('Lomography', [
    ['Color Negative 100', 100, 'color', ['135', '120']],
    ['Color Negative 400', 400, 'color', ['135', '120']],
    ['Color Negative 800', 800, 'color', ['135', '120']],
    ['LomoChrome Purple', 400, 'color', ['135', '120'], tx("Chụp được ISO 100–400")],
    ['LomoChrome Metropolis', 400, 'color', ['135', '120'], tx("Chụp được ISO 100–400")],
    ['Lady Grey 400', 400, 'bw', ['135', '120']],
    ['LomoChrome Turquoise', 400, 'color', ['135', '120'], tx("Chụp được ISO 100–400")],
    ['LomoChrome Color \'92', 400, 'color', ['135', '120']],
    ['LomoChrome Classicolor 200', 200, 'color', ['135']],
    ['Redscale XR 50-200', 200, 'color', ['135', '120'], REDSCALE],
    ['Earl Grey 100', 100, 'bw', ['135', '120']],
    ['Berlin 400', 400, 'bw', ['135', '120']],
    ['Potsdam 100', 100, 'bw', ['135', '120']],
    ['Fantôme Kino 8', 8, 'bw', ['135']],
    ['Babylon Kino 13', 13, 'bw', ['135']]
  ]),
  ...B('Foma', [['Fomapan 100', 100, 'bw', ['135', '120']], ['Fomapan 200', 200, 'bw', ['135', '120']], ['Fomapan 400', 400, 'bw', ['135', '120']], ['Ortho 400', 400, 'bw', ['135', '120']], ['Fomapan R 100', 100, 'slide', ['135'], tx("Dương bản đen trắng")], ['Retropan 320', 320, 'bw', ['135', '120'], OFF]]),
  ...B('Rollei', [['Retro 80S', 80, 'bw', ['135', '120']], ['Retro 400S', 400, 'bw', ['135', '120']], ['RPX 400', 400, 'bw', ['135', '120']],
    ['RPX 25', 25, 'bw', ['135', '120']],
    ['RPX 100', 100, 'bw', ['135', '120']],
    ['Ortho 25 Plus', 25, 'bw', ['135', '120']],
    ['Superpan 200', 200, 'bw', ['135', '120']],
    ['Infrared 400', 400, 'bw', ['135', '120'], tx("Nhạy hồng ngoại gần")],
    ['Redbird 400', 400, 'color', ['135'], REDSCALE],
    ['CN 200', 200, 'color', ['135', '120'], OFF]
  ]),
  ...B('Agfa', [['APX 100', 100, 'bw', ['135', '120']], ['APX 400', 400, 'bw', ['135', '120']], ['APX 200', 200, 'bw', ['135']], ['Color 400', 400, 'color', ['135']],
    ['Vista Plus 200', 200, 'color', ['135'], OFF], ['Vista 100', 100, 'color', ['135'], OFF], ['Vista 400', 400, 'color', ['135'], OFF], ['Vista 800', 800, 'color', ['135'], OFF]
  ]),
  ...B('ADOX', [
    ['CMS 20 II', 20, 'bw', ['135', '120']],
    ['HR-50', 50, 'bw', ['135', '120']],
    ['CHS 100 II', 100, 'bw', ['135', '120']],
    ['Scala 50', 50, 'slide', ['135'], tx("Dương bản đen trắng")],
    ['Color Mission 200', 200, 'color', ['135']]
  ]),
  ...B('Wolfen', [
    ['NC500', 400, 'color', ['135']],
    ['NC400', 400, 'color', ['135']],
    ['UN54', 100, 'bw', ['135']],
    ['NP100', 100, 'bw', ['135', '120']],
    ['P400', 250, 'bw', ['135']]
  ]),
  ...B('Ferrania', [['P30', 80, 'bw', ['135', '120']], ['P33', 160, 'bw', ['135']], ['Orto 50', 50, 'bw', ['135', '120']]]),
  ...B('Kosmo Foto', [['Mono 100', 100, 'bw', ['135', '120']], ['Agent Shadow 400', 400, 'bw', ['135']]]),
  ...B('JCH', [['StreetPan 400', 400, 'bw', ['135', '120']]]),
  ...B('Bergger', [['Pancro 400', 400, 'bw', ['135', '120']]]),
  ...B('Flic Film', [
    ['Elektra 100', 100, 'color', ['135']],
    ['Aurora 400', 400, 'color', ['135']],
    ['Aurora 800', 800, 'color', ['135']],
    ['UltraPan 100', 100, 'bw', ['135', '120']],
    ['UltraPan 200', 200, 'bw', ['135', '120']],
    ['UltraPan 400', 400, 'bw', ['135', '120']],
    ['Chrome 100', 100, 'slide', ['135']]
  ]),
  ...B('Optik Oldschool', [
    ['OptiColour 200', 200, 'color', ['135', '120']],
    ['SantaColor 100', 100, 'color', ['135']],
    ['SantaColor 800', 800, 'color', ['135']]
  ]),
  ...B('Kono!', [
    ['Color 200', 200, 'color', ['135']],
    ['Kolorit 400 Tungsten', 400, 'cine', ['135'], tx("Cân bằng đèn tungsten")],
    ['Monolit 64', 64, 'bw', ['135']]
  ]),
  ...B('dubblefilm', [['Daily Color 400', 400, 'color', ['135']], ['Daily Black & White 400', 400, 'bw', ['135']], ['Apollo', 200, 'color', ['135']], ['Bubblegum', 200, 'color', ['135']]]),
  ...B('Svema', [
    ['FN 64', 64, 'bw', ['135', '120']],
    ['Foto 100', 100, 'bw', ['135', '120']],
    ['Foto 200', 200, 'bw', ['135']],
    ['Foto 400', 400, 'bw', ['135']],
    ['Color 125', 125, 'color', ['135']]
  ]),
  ...B('Konica', [['Centuria 100', 100, 'color', ['135'], OFF], ['Centuria 200', 200, 'color', ['135'], OFF], ['Centuria 400', 400, 'color', ['135'], OFF], ['Centuria 800', 800, 'color', ['135'], OFF]]),
  ...B('Polaroid', [['600', 640, 'instant', ['polaroid-600']], ['i-Type', 640, 'instant', ['polaroid-i']], ['SX-70', 160, 'instant', ['polaroid-sx70']]])
];

export const stockLabel = (s: Pick<FilmStock, 'brand' | 'name'>) => `${s.brand} ${s.name}`;

/** Bỏ dấu cách, gạch, chấm than… để "yes star", "yesstar", "Yes!Star" đều khớp */
export const squashFilm = (t: string) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

export function searchStocks(q: string, list = FILM_STOCKS) {
  const k = squashFilm(q);
  if (!k) return list;
  const words = q.split(/\s+/).map(squashFilm).filter(Boolean);
  return list.filter((s) => {
    const label = squashFilm(stockLabel(s));
    return label.includes(k) || words.every((w) => label.includes(w)) || String(s.iso) === q.trim();
  });
}

export function findStock(label: string): FilmStock | null {
  const k = squashFilm(label);
  return FILM_STOCKS.find((s) => squashFilm(stockLabel(s)) === k) ?? FILM_STOCKS.find((s) => squashFilm(s.name) === k && (s.kind === 'instant' || /[a-z]/.test(k))) ?? null; // gõ mỗi "400" thì không đoán là hãng nào
}

/** Đoán ISO từ tên film tự nhập: "Portra 400" → 400 */
export function isoFromName(label: string): number | null {
  const s = findStock(label);
  if (s) return s.iso;
  const m = label.match(/(?:^|\D)(25|32|50|64|80|100|125|160|200|250|320|400|500|640|800|1600|3200)(?:\D|$)/);
  return m ? Number(m[1]) : null;
}

/** Khổ film của máy (theo trường format trong app) → khổ trong thư viện film */
export function cameraFilmFormats(format: string, type: string): FilmFormat[] | null {
  if (type === 'DIG') return [];
  if (format === '120') return ['120'];
  if (format === '35mm' || type === 'HALF') return ['135'];
  if (format === 'Instant' || type === 'INST') return ['instax-mini', 'instax-wide', 'instax-square', 'polaroid-600', 'polaroid-i', 'polaroid-sx70'];
  return null;
}

/** Số kiểu mặc định của một cuộn */
export function defaultShots(stock: FilmStock | null, format: string, type: string): number {
  if (stock?.kind === 'instant') return stock.formats[0].startsWith('instax') ? 10 : 8;
  if (format === '120') return 12;
  return type === 'HALF' ? 72 : 36;
}

/** Push / pull: số stop từ ISO hộp sang ISO chụp */
export function stops(box: number, ei: number) {
  return Math.round(Math.log2(ei / box) * 3) / 3;
}
