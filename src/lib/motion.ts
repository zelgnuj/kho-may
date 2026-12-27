import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { Location, NavigationType } from 'react-router-dom';

/* ======================================================================
 * Chuyển động của app. Nguyên tắc: ngắn (0,2–0,35 giây), không bao giờ bắt người dùng chờ,
 * và tắt hết khi điện thoại bật "Giảm chuyển động".
 * Phần nhìn (thời lượng, hướng trượt) nằm ở cuối styles.css.
 * ====================================================================== */

/** Đường cong giống các bảng trượt của iOS: vào nhanh, dừng êm */
export const EASE = 'cubic-bezier(.32,.72,0,1)';

export const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Vị trí cuộn ---------- */

const scrollMemory = new Map<string, number>();
const keyOf = (l: Location) => l.pathname + l.search;
/** Trang mới lên đầu; bấm lùi thì về đúng chỗ cũ */
export const scrollTarget = (l: Location, type: NavigationType) => (type === 'POP' ? scrollMemory.get(keyOf(l)) ?? 0 : 0);

/** Đổi bộ lọc trong cùng một trang: địa chỉ khác đi nhưng vẫn đứng yên chỗ đang xem */
export const keepScroll = (l: Location) => { scrollMemory.set(keyOf(l), window.scrollY); };

/** Nhớ vị trí cuộn của trang đang xem. Gỡ ngay khi đổi trang, trước khi trình duyệt tự kéo cuộn về. */
export function useScrollMemory(real: Location, shown: Location) {
  const here = keyOf(real) === keyOf(shown) ? keyOf(shown) : null;
  useLayoutEffect(() => {
    if (!here) return;
    const save = () => scrollMemory.set(here, window.scrollY);
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, [here]);
}

/* ---------- Thanh dính trên cùng ---------- */

let lastStuck = false;
// useNavigationType() bên trong <Routes location> luôn trả 'POP', nên nhớ lại kiểu thật ở usePageMotion
let arrivedBy: NavigationType | null = null;

/** Khung `position: sticky; top: 0` đã chạm mép trên chưa. Lùi về trang cũ thì bắt đầu bằng trạng thái lúc rời đi. */
export function useStuck(bar: RefObject<HTMLElement>, ready: boolean) {
  const [stuck, setStuck] = useState(arrivedBy === 'POP' && lastStuck);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    lastStuck = stuck;
    // Không dùng IntersectionObserver: cuộn vụt từ lúc thanh ló một phần ở mép dưới lên thẳng mép trên thì nó không báo
    const check = () => { lastStuck = el.getBoundingClientRect().top < 0.5; setStuck(lastStuck); };
    window.addEventListener('scroll', check, { passive: true });
    return () => window.removeEventListener('scroll', check);
  }, [bar, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  return stuck;
}

/* ---------- Chuyển trang (View Transitions) ---------- */

type Kind = 'open' | 'close' | 'push' | 'pop' | 'tab';
interface Transition { ready: Promise<void>; finished: Promise<void>; updateCallbackDone: Promise<void>; skipTransition(): void }
type Doc = Document & { startViewTransition?: (cb: () => Promise<void>) => Transition };

const TABS = ['/', '/film', '/wishlist', '/cai-dat'];
const cameraId = (path: string) => /^\/may\/([^/]+)$/.exec(path)?.[1] ?? null;
const inView = (el: Element, min = 24) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.bottom > min && r.top < window.innerHeight - min; };

// Một máy có thể nằm ở hai chỗ trên cùng trang (mục EDC và danh sách bên dưới): nhớ chỗ vừa bấm để ảnh phóng to từ đó và thu về đúng đó
let spot: string | undefined;
const spotOf = (a: Element) => a.closest<HTMLElement>('[data-spot]')?.dataset.spot;
document.addEventListener('click', (e) => {
  const a = (e.target as Element).closest?.('a[href^="/may/"]');
  if (a) spot = spotOf(a);
}, true);

/** Ô ảnh của một máy đang hiện trên màn hình */
function tileOf(id: string): HTMLElement | null {
  const seen = [...document.querySelectorAll(`a[href="/may/${CSS.escape(id)}"]`)].filter((a) => { const t = a.querySelector('.tile, .list-thumb'); return t && inView(t); });
  return (seen.find((a) => spotOf(a) === spot) ?? seen[0])?.querySelector<HTMLElement>('.tile, .list-thumb') ?? null;
}
/** Ảnh lớn ở trang chi tiết */
const heroOf = () => document.querySelector<HTMLElement>('.showcase > .hero-scroll, .showcase > .showcase-sample') ?? document.querySelector<HTMLElement>('.showcase');

function kindOf(from: string, to: string, type: NavigationType, delta: number): Kind {
  if (TABS.includes(from) && TABS.includes(to)) return 'tab';
  if (type === 'REPLACE') return 'tab';
  if (type === 'POP') return delta > 0 ? 'push' : 'pop';
  // nút "‹ Cài đặt" là link tới trang mẹ: với người dùng đó là lùi lại
  return to === '/' || from.startsWith(`${to}/`) ? 'pop' : 'push';
}

/** Trang mới đọc dữ liệu trên máy mất vài chục ms; chụp lúc còn trống thì chuyển động từ ảnh sang màn hình đen */
async function settled(done: () => boolean, max = 350) {
  const end = performance.now() + max;
  while (!done() && performance.now() < end) await new Promise((r) => setTimeout(r, 8));
}
const loadedImg = (sel: string) => { const i = document.querySelector<HTMLImageElement>(sel); return !!i?.complete && i.naturalWidth > 0; };

let turn = 0;
let running: Transition | null = null;
// Lúc đang chuyển động trình duyệt không nhận bấm vào trang. Chạm tiếp thì bỏ qua phần còn lại để cú chạm đó có tác dụng.
document.addEventListener('pointerdown', () => { running?.skipTransition(); }, true);

/**
 * Trang đang hiện, đi sau địa chỉ thật một nhịp để kịp chụp trang cũ rồi chuyển động sang trang mới.
 * Trình duyệt chưa hỗ trợ, trang chạy nền, hoặc người dùng tắt chuyển động: đổi ngay như bình thường.
 */
export function usePageMotion(real: Location, type: NavigationType): Location {
  const [shown, setShown] = useState(real);
  const latest = useRef(real);
  const idx = useRef<number>(window.history.state?.idx ?? 0);
  const swiped = useRef(false);
  latest.current = real;
  arrivedBy = type;

  useEffect(() => {
    // Vuốt cạnh màn hình để lùi: iPhone đã tự trượt trang rồi, đừng chuyển động thêm lần nữa
    const onPop = (e: PopStateEvent) => { swiped.current = !!(e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition; };
    // App tự đặt lại vị trí cuộn khi đổi trang; lúc tải lại trang thì trả việc đó về cho trình duyệt
    const onHide = () => { window.history.scrollRestoration = 'auto'; };
    window.addEventListener('popstate', onPop, true);
    window.addEventListener('pagehide', onHide);
    return () => { window.removeEventListener('popstate', onPop, true); window.removeEventListener('pagehide', onHide); };
  }, []);

  useLayoutEffect(() => {
    if (real === shown) return;
    const now = window.history.state?.idx ?? 0;
    const delta = now - idx.current;
    idx.current = now;
    window.history.scrollRestoration = 'manual';
    const doc = document as Doc;
    const byHand = swiped.current;
    swiped.current = false;
    if (real.pathname === shown.pathname || !doc.startViewTransition || byHand || calm() || document.visibilityState !== 'visible') { setShown(real); return; }

    const html = document.documentElement;
    const mine = ++turn;
    const named: HTMLElement[] = [];
    const name = (el: HTMLElement | null) => { if (el) { el.style.setProperty('view-transition-name', 'cam'); named.push(el); } };
    const to = cameraId(real.pathname), from = cameraId(shown.pathname);
    let kind = kindOf(shown.pathname, real.pathname, type, delta);

    let photo = false;
    if (to && kind === 'push') {
      const tile = tileOf(to);
      if (tile) { kind = 'open'; photo = !!tile.querySelector('img.thumb-img:not(.sample)'); name(tile); }
    } else if (from && kind === 'pop') {
      const hero = heroOf();
      if (hero && inView(hero, 160)) { kind = 'close'; name(hero); }
    }
    html.dataset.vt = kind;

    const t = doc.startViewTransition(async () => {
      const next = latest.current;
      flushSync(() => setShown(next));
      await settled(() => !document.querySelector('.app > .page:empty')
        && (kind !== 'open' || (photo ? loadedImg('.hero-scroll img') : loadedImg('.showcase-sample') || !!document.querySelector('.showcase-empty'))));
      window.scrollTo(0, scrollTarget(next, type));
      if (kind === 'open') name(heroOf());
      if (kind === 'close') {
        const tile = tileOf(from!);
        if (tile) name(tile); else if (mine === turn) html.dataset.vt = 'pop';
      }
    });
    const end = () => {
      named.forEach((el) => el.style.removeProperty('view-transition-name'));
      if (mine === turn) { delete html.dataset.vt; running = null; }
    };
    t.updateCallbackDone.then(() => { if (mine === turn) running = t; }, () => {});
    t.ready.catch(() => {}); // bị lượt chuyển trang sau thay thế
    t.finished.then(end, end);
  }, [real]); // eslint-disable-line react-hooks/exhaustive-deps

  return shown;
}

/* ---------- Danh sách: đổi bộ lọc, sắp xếp thì các ô trượt về chỗ mới ---------- */

let greeted = false;

/** list: khung chứa các thẻ <a>. sig: đổi khi thứ tự hoặc nội dung danh sách đổi. view: kiểu hiển thị. */
export function useListMotion(list: RefObject<HTMLElement>, sig: string, view: string) {
  const last = useRef<{ view: string; at: Map<string, { x: number; y: number }> } | null>(null);
  useLayoutEffect(() => {
    const box = list.current;
    if (!box) { last.current = null; return; }
    const at = new Map<string, { x: number; y: number }>();
    const els = [...box.children] as HTMLElement[];
    // offsetTop không đổi theo cuộn và theo chuyển động đang chạy dở
    els.forEach((el) => at.set(el.getAttribute('href') ?? '', { x: el.offsetLeft, y: el.offsetTop }));
    const before = last.current;
    last.current = { view, at };
    const first = !before && !greeted;
    greeted = true;
    if ((!before && !first) || calm() || !box.animate) return; // quay lại từ trang khác: chuyển trang đã lo rồi
    let n = 0;
    for (const el of els) {
      const now = at.get(el.getAttribute('href') ?? '')!;
      const old = before?.view === view ? before.at.get(el.getAttribute('href') ?? '') : undefined;
      if (old) {
        const dx = old.x - now.x, dy = Math.max(-320, Math.min(320, old.y - now.y));
        if ((dx || dy) && inView(el, -320)) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 320, easing: EASE });
      } else if (inView(el, 0) && n < 12) {
        el.animate([{ opacity: 0, transform: first ? 'translateY(16px)' : 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: first ? 420 : 240, delay: first ? n * 35 : n * 12, easing: EASE, fill: 'backwards' });
        n++;
      }
    }
  }, [sig, view]); // eslint-disable-line react-hooks/exhaustive-deps
}

/* ---------- Con số chạy tới giá trị mới ---------- */

const counted = new Map<string, number>();

/** Nhớ số lần trước theo tên, nên thêm máy xong quay ra vẫn thấy số chạy lên. Lần đầu mở app thì hiện luôn. */
export function useCount(name: string, value: number): number {
  const [n, setN] = useState(() => counted.get(name) ?? value);
  useEffect(() => {
    const from = counted.get(name) ?? value;
    counted.set(name, value);
    if (from === value || calm()) { setN(value); return; }
    const t0 = performance.now();
    let raf = requestAnimationFrame(function step(t) {
      const p = Math.min(1, Math.max(0, (t - t0) / 600));
      setN(p === 1 ? value : Math.round(from + (value - from) * (1 - (1 - p) ** 3)));
      if (p < 1) raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [name, value]);
  return n;
}
