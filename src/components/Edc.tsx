import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Camera } from '../db';
import { canCarry, carryLabel, carrying, edcList, setCarry } from '../lib/edc';
import { tx } from '../lib/i18n';
import { IconBag, IconFilm } from './Icons';
import { CameraChooser } from './QuickActions';
import { CameraThumb } from './ui';

/** Mục EDC trên trang Kho máy: máy đang mang bên người */
export function EdcSection({ cams }: { cams: Camera[] }) {
  // các máy đang mang lúc mở bảng chọn: đứng đầu, và không nhảy chỗ trong lúc bấm chọn
  const [first, setFirst] = useState<string[] | null>(null);
  const list = edcList(cams);
  if (!cams.some(canCarry)) return null;
  const open = () => setFirst(list.map((c) => c.id));
  return (
    <section className="edc tuck" aria-label="EDC" data-spot="edc">
      {list.length > 0 ? (
        <>
          <div className="section-head px">
            <h2 className="h2">EDC <span className="edc-sub">{tx("đang mang bên người")}</span></h2>
            <button type="button" className="link-btn" onClick={open}>{tx("Đổi máy")}</button>
          </div>
          <div className={'edc-row' + (list.length > 2 ? ' cols' : '')}>
            {list.map((c) => (
              <Link key={c.id} to={`/may/${c.id}`} className="card edc-card">
                <span className="tile"><CameraThumb camera={c} artWidth={list.length > 2 ? 70 : 46} strokeWidth={2} /></span>
                <span className="edc-text">
                  <span className="sub">{c.brand}</span>
                  <span className="name">{c.model}</span>
                  {c.type !== 'DIG' && <span className={'edc-film' + (c.film ? ' on' : '')}><IconFilm size={12} /><span>{c.film ? c.film.stock : tx("Chưa lắp film")}</span></span>}
                </span>
              </Link>
            ))}
          </div>
        </>
      ) : (
        <div className="px">
          <button type="button" className="dashed edc-empty" onClick={open}>
            <IconBag size={18} /><span><b>EDC</b> · {tx("hôm nay mang máy nào?")}</span>
          </button>
        </div>
      )}
      <CameraChooser open={first !== null} title={tx("Đang mang máy nào?")} onClose={() => setFirst(null)}
        only={canCarry} first={first ?? []} picked={carrying} onPick={(c) => { setCarry(c, !carrying(c)); }} />
    </section>
  );
}

/** Lúc cuộn xuống, mục EDC thu lại thành mấy ảnh tròn trên thanh dính */
export function EdcMini({ cams }: { cams: Camera[] }) {
  const list = edcList(cams);
  if (!list.length) return null;
  return (
    <div className="edc-mini" role="group" aria-label={tx("Máy đang mang")} data-spot="dock">
      {list.slice(0, 3).map((c) => (
        <Link key={c.id} to={`/may/${c.id}`} aria-label={`${c.brand} ${c.model}`}>
          <span className="tile"><CameraThumb camera={c} artWidth={22} strokeWidth={4} /></span>
        </Link>
      ))}
      {list.length > 3 && <span className="edc-more">+{list.length - 3}</span>}
    </div>
  );
}

/** Công tắc ở trang chi tiết máy */
export function EdcToggle({ cam }: { cam: Camera }) {
  if (!canCarry(cam)) return null;
  const on = carrying(cam);
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={tx("Mang theo bên người")} className="edc-toggle" onClick={() => { setCarry(cam, !on); }}>
      <IconBag size={20} />
      <span className="edc-toggle-text">
        <b>{tx("Mang theo bên người")}</b>
        <span className="muted">{on ? carryLabel(cam.edcAt!) : tx("Bật để máy hiện trong mục EDC")}</span>
      </span>
      <span className="switch" aria-hidden="true" />
    </button>
  );
}
