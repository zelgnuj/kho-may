import { cameraMatches } from '../lib/search';
import { BackupReminder } from '../components/Backup';
import { EdcMini, EdcSection } from '../components/Edc';
import { loanStatus } from '../lib/loans';
import { calm, useCount, useListMotion, useStuck } from '../lib/motion';
import { refreshViewOrder, useViewOrder, viewedAt } from '../lib/viewOrder';
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { cardPriceMode, db, useCameras, useSettings, type Camera } from '../db';
import { TYPE_LABEL, TYPE_ORDER, isZoom, lensLabel, purchaseVND, valueLabel } from '../lib/format';
import { changePct, groupPrices } from '../lib/stats';
import { CameraThumb, Money } from '../components/ui';
import { IconFilm, IconGrid, IconList, IconPlay, IconSearch, IconShare, IconShelf, IconSort } from '../components/Icons';
import { ShareSheet, type ShareTarget } from '../components/ShareSheet';
import { tx } from '../lib/i18n';

type View = 'grid' | 'list' | 'shelf';
const SORTS = [
  { k: 'value', label: tx("Giá trị: cao → thấp") },
  { k: 'viewed', label: tx("Đã xem gần đây") },
  { k: 'recent', label: tx("Mới thêm gần đây") },
  { k: 'brand', label: tx("Hãng: A → Z") },
  { k: 'type', label: tx("Theo loại máy") },
  { k: 'focal', label: tx("Tiêu cự: rộng → hẹp") }
] as const;

function readLS(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeLS(key: string, v: string) {
  try { localStorage.setItem(key, v); } catch { /* bỏ qua */ }
}

export default function Collection() {
  const cams = useCameras();
  const prices = useLiveQuery(() => db.prices.toArray(), []);
  const settings = useSettings();
  const nav = useNavigate();
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);
  const priceMode = cardPriceMode(settings.cardPrice);
  const cardValue = (c: Camera) => priceMode === 'purchase'
    ? valueLabel(purchaseVND(c, settings.rates))
    : c.status === 'sold' ? '—' : valueLabel(c.marketValue);
  const [params, setParams] = useSearchParams();
  const filter = params.get('loc') ?? 'all';
  const [q, setQ] = useState('');
  const [view, setView] = useState<View>(() => (readLS('kho-view') as View) || settings.defaultView);
  const [sortIdx, setSortIdx] = useState(() => { const saved = readLS('kho-sort'); return saved != null ? Number(saved) % SORTS.length : Math.max(0, SORTS.findIndex((x) => x.k === 'viewed')); });

  const byCam = useMemo(() => groupPrices(prices), [prices]);
  const all = cams ?? [];
  const owned = all.filter((c) => c.status === 'owned');

  const match = (c: Camera, f: string) => {
    if (f === 'sold') return c.status === 'sold';
    if (c.status !== 'owned') return false;
    if (f === 'all') return true;
    if (f === 'film') return !!c.film;
    if (f === 'loan') return !!c.loan;
    if (f === 'zoom') return isZoom(c.lens);
    if (f === 'noprice') return c.marketValue == null;
    if (f === 'untyped') return !c.type;
    return c.type === f;
  };

  const chips = useMemo(() => {
    const out: { k: string; label: string; n: number }[] = [{ k: 'all', label: tx("Tất cả"), n: owned.length }];
    TYPE_ORDER.forEach((t) => {
      const n = owned.filter((c) => c.type === t).length;
      if (n) out.push({ k: t || 'untyped', label: TYPE_LABEL[t], n });
    });
    const zoom = owned.filter((c) => isZoom(c.lens)).length;
    if (zoom) out.push({ k: 'zoom', label: 'Zoom', n: zoom });
    const film = owned.filter((c) => c.film).length;
    if (film) out.push({ k: 'film', label: tx("Có film"), n: film });
    const lent = owned.filter((c) => c.loan).length;
    if (lent) out.splice(1, 0, { k: 'loan', label: tx("Cho mượn"), n: lent });
    const noprice = owned.filter((c) => c.marketValue == null).length;
    if (noprice) out.push({ k: 'noprice', label: tx("Chưa có giá"), n: noprice });
    const sold = all.filter((c) => c.status === 'sold').length;
    if (sold) out.push({ k: 'sold', label: tx("Đã bán"), n: sold });
    return out;
  }, [all, owned]);

  const viewOrder = useViewOrder();
  const items = useMemo(() => {
    all.forEach(viewedAt); // ghi nhận cả máy đang bị lọc, để đổi bộ lọc cũng không xáo thứ tự
    const list = all.filter((c) => match(c, filter) && cameraMatches(c, q));
    const sk = SORTS[sortIdx].k;
    list.sort((a, b) => {
      if (sk === 'value') return (b.marketValue ?? -1) - (a.marketValue ?? -1);
      if (sk === 'recent') return b.createdAt - a.createdAt;
      if (sk === 'viewed') return viewedAt(b) - viewedAt(a) || b.createdAt - a.createdAt;
      if (sk === 'focal') return (a.lens?.focal ?? 9999) - (b.lens?.focal ?? 9999) || a.brand.localeCompare(b.brand);
      if (sk === 'type') return TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || a.brand.localeCompare(b.brand);
      return a.brand.localeCompare(b.brand) || a.model.localeCompare(b.model);
    });
    return list;
  }, [all, filter, q, sortIdx, viewOrder]);

  const listRef = useRef<HTMLDivElement>(null);
  useListMotion(listRef, items.map((c) => c.id).join(), view);

  // Phần đầu trang cuộn đi thì thu lại thành thanh mỏng: nút tìm, bộ lọc, ảnh các máy đang mang
  const dockRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const stuck = useStuck(dockRef, all.length > 0);
  const toSearch = () => {
    searchRef.current?.focus({ preventScroll: true }); // ngay trong cú bấm thì iPhone mới mở bàn phím
    searchRef.current?.parentElement?.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' });
  };

  const total = owned.reduce((s, c) => s + (c.marketValue ?? 0), 0);
  const loaded = owned.filter((c) => c.film).length;
  const overdue = owned.filter((c) => c.loan && loanStatus(c.loan).overdue);
  const waitingDev = useLiveQuery(() => db.rolls.where('status').equals('shot').filter((r) => !r.deletedAt).count(), []) ?? 0;

  const pickView = (v: View) => { setView(v); writeLS('kho-view', v); };
  const cycleSort = () => { const n = (sortIdx + 1) % SORTS.length; if (SORTS[n].k === 'viewed') refreshViewOrder(); setSortIdx(n); writeLS('kho-sort', String(n)); };
  const setFilter = (k: string) => {
    setParams(k === 'all' ? {} : { loc: k }, { replace: true });
    const dock = dockRef.current;
    if (!stuck || !dock) return;
    // đang ở giữa danh sách: đưa về đầu danh sách mới, thanh lọc vẫn dính tại chỗ
    const above = dock.previousElementSibling!.getBoundingClientRect().bottom + window.scrollY;
    const gap = parseFloat(getComputedStyle(dock.parentElement!).rowGap) || 0;
    requestAnimationFrame(() => window.scrollTo(0, above + gap - parseFloat(getComputedStyle(dock).paddingTop) + 2));
  };

  if (cams === undefined) return <div className="page" />;

  const ownerLine = settings.ownerName ? tx("Bộ sưu tập của {0}", settings.ownerName) : tx("Bộ sưu tập");

  return (
    <div className="page">
      <header className="page-head px tuck">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="eyebrow">{ownerLine}</span>
          <h1 className="title-xl">{tx("Kho máy")}</h1>
        </div>
        {owned.length > 0 && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="icon-btn" aria-label={tx("Chia sẻ bộ sưu tập")} onClick={() => setShareTarget({ kind: 'collection', cameras: all })}><IconShare size={19} /></button>
            <button type="button" className="icon-btn accent" aria-label={tx("Trình diễn")} onClick={() => nav('/trung-bay')}><IconPlay size={17} /></button>
          </div>
        )}
      </header>
      <ShareSheet target={shareTarget} onClose={() => setShareTarget(null)} />

      {overdue.length > 0 && (
        <div className="px loan-nudge" role="status">
          <button type="button" className="loan-card overdue" style={{ width: '100%', textAlign: 'left', font: 'inherit', color: 'inherit', cursor: 'pointer' }} onClick={() => setFilter('loan')}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>{overdue.length === 1 ? tx("{0} giữ {1} quá hẹn {2} ngày", overdue[0].loan!.to, overdue[0].model, -loanStatus(overdue[0].loan!).left!) : tx("{0} máy cho mượn đã quá hẹn trả", overdue.length)}</span>
            <span className="muted" style={{ fontSize: 12 }}>{tx("Bấm để xem các máy đang cho mượn")}</span>
          </button>
        </div>
      )}
      {all.length > 0 && <BackupReminder />}

      {all.length === 0 ? (
        <div className="empty">
          <p style={{ fontSize: 15, lineHeight: 1.55, color: 'var(--text-2)' }}>
            {tx("Kho đang trống. Nhập danh sách có sẵn (CSV từ CamDex hoặc file sao lưu), hoặc thêm từng máy.")}</p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Link to="/cai-dat/nhap-xuat" className="btn">{tx("Nhập CSV")}</Link>
            <Link to="/them" className="btn secondary">{tx("Thêm máy đầu tiên")}</Link>
          </div>
        </div>
      ) : (
        <>
          <Stats count={owned.length} total={total} loaded={loaded} waitingDev={waitingDev} />

          <EdcSection cams={all} />

          <div className="px">
            <label className="search">
              <IconSearch size={18} />
              <span className="sr-only">{tx("Tìm máy")}</span>
              <input ref={searchRef} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx("Tìm hãng, mẫu, ngàm, serial…")} />
            </label>
          </div>

          <div ref={dockRef} className={'dock' + (stuck ? ' stuck' : '')}>
            {stuck && <button type="button" className={'dock-search' + (q ? ' on' : '')} aria-label={tx("Về ô tìm máy")} onClick={toSearch}><IconSearch size={18} /></button>}
            <div className="chips" role="group" aria-label={tx("Lọc nhanh")}>
              {chips.map((c) => (
                <button key={c.k} type="button" className={'chip' + (filter === c.k ? ' on' : '')} aria-pressed={filter === c.k} onClick={() => setFilter(c.k)}>
                  {c.label}<span className="n">{c.n}</span>
                </button>
              ))}
            </div>
            {stuck && <EdcMini cams={all} />}
          </div>

          <div className="toolbar px">
            <button type="button" className="sort-btn" onClick={cycleSort}><IconSort size={18} /><span>{SORTS[sortIdx].label}</span></button>
            <div className="views" role="group" aria-label={tx("Kiểu hiển thị")}>
              <button type="button" aria-label={tx("Lưới")} aria-pressed={view === 'grid'} onClick={() => pickView('grid')}><IconGrid size={18} /></button>
              <button type="button" aria-label={tx("Danh sách")} aria-pressed={view === 'list'} onClick={() => pickView('list')}><IconList size={18} /></button>
              <button type="button" aria-label={tx("Kệ trưng bày")} aria-pressed={view === 'shelf'} onClick={() => pickView('shelf')}><IconShelf size={18} /></button>
            </div>
          </div>

          {items.length === 0 && <p className="px muted" style={{ fontSize: 14 }}>{tx("Không có máy nào khớp.")}</p>}

          {view === 'grid' && (
            <div ref={listRef} className="grid px">
              {items.map((c) => {
                const pct = priceMode === 'market' ? changePct(byCam.get(c.id)) : null;
                return (
                  <Link key={c.id} to={`/may/${c.id}`} className="card">
                    <div className="tile">
                      <CameraThumb camera={c} artWidth={104} />
                      <span className="badge">{c.type === 'DIG' ? 'Digital' : c.format}</span>
                      {c.status === 'sold' && <span className="pill">{tx("Đã bán")}</span>}
                      {c.film && <span className="film-tag"><IconFilm size={12} />{c.film.stock}</span>}
                      {c.loan && <span className={'loan-tag' + (loanStatus(c.loan).overdue ? ' overdue' : '')}>{c.loan.to} {' '}{tx("mượn")}</span>}
                    </div>
                    <div className="meta">
                      <span className="sub">{c.brand} · {TYPE_LABEL[c.type]}</span>
                      <span className="name">{c.model}</span>
                      {lensLabel(c.lens) && <span className="lens-spec">{lensLabel(c.lens)}</span>}
                      {priceMode !== 'off' && (
                        <div className="row">
                          <span className="val">{cardValue(c)}</span>
                          {priceMode === 'purchase' && <span className="chg">{tx("giá mua")}</span>}
                          {pct != null && <span className={'chg ' + (pct > 0 ? 'up' : pct < 0 ? 'down' : '')}>{pct > 0 ? '▲' : pct < 0 ? '▼' : '–'} {Math.abs(pct)}%</span>}
                        </div>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          )}

          {view === 'list' && (
            <div ref={listRef} className="list px">
              {items.map((c) => (
                <Link key={c.id} to={`/may/${c.id}`} className="list-row">
                  <div className="list-thumb">
                    <CameraThumb camera={c} artWidth={52} strokeWidth={3} />
                    {c.film && <span className="dot" aria-label={tx("Đang lắp film")} />}
                  </div>
                  <div className="list-main">
                    <span className="name">{c.brand} {c.model}</span>
                    <span className="spec">{[TYPE_LABEL[c.type], lensLabel(c.lens) ?? (c.type === 'DIG' ? 'Digital' : c.format), c.lens?.kind === 'interchangeable' ? c.mount : ''].filter(Boolean).join(' · ')}</span>
                  </div>
                  <div className="list-side">
                    {priceMode !== 'off' ? <span className="mono" style={{ fontSize: 13 }}>{cardValue(c)}</span>
                      : c.year ? <span className="mono muted" style={{ fontSize: 12 }}>{c.year}</span> : null}
                    <span style={{ color: c.status === 'sold' ? 'var(--muted)' : c.loan ? '#7FB8FF' : 'var(--up)' }}>{c.status === 'sold' ? tx("Đã bán") : c.loan ? tx("{0} mượn", c.loan.to) : tx("Trong kho")}</span>
                  </div>
                </Link>
              ))}
            </div>
          )}

          {view === 'shelf' && (
            <div ref={listRef} className="shelf px">
              {items.map((c) => (
                <Link key={c.id} to={`/may/${c.id}`} className="card" style={{ gap: 6 }}>
                  <div className="tile">
                    <CameraThumb camera={c} artWidth={72} strokeWidth={2.5} />
                    {c.film && <span className="dot" aria-label={tx("Đang lắp film")} />}
                  </div>
                  <span className="name">{c.model}</span>
                </Link>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Tách riêng để con số chạy mà không phải vẽ lại cả danh sách */
function Stats({ count, total, loaded, waitingDev }: { count: number; total: number; loaded: number; waitingDev: number }) {
  const n = useCount('count', count);
  const vnd = useCount('total', total);
  return (
    <section className="stats px tuck" aria-label={tx("Tổng quan")}>
      <div className="stat"><span className="k">{tx("Số máy")}</span><span className="v">{n}</span></div>
      <Link to="/gia-tri" className="stat"><span className="k">{tx("Ước tính")}</span><span className="v"><Money vnd={vnd} /></span></Link>
      <Link to="/film" className="stat">
        <span className="k">Film{waitingDev ? tx(" · {0} chờ tráng", waitingDev) : ''}</span><span className="v" style={{ color: 'var(--accent)' }}>{loaded}<small> {' '}{tx("lắp")}</small></span>
      </Link>
    </section>
  );
}
