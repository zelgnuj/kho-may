import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { confirmPassword, deleteAccount, isNetworkError, NETWORK_MSG, pullBeforeDelete, useSync } from '../lib/sync';
import { toast } from '../lib/toast';
import { tx } from '../lib/i18n';
import { SubPage } from './SubPage';

/** Xoá hẳn tài khoản: nói rõ mất gì, gõ lại mật khẩu, hỏi lần cuối rồi mới xoá */
export function DeleteAccountPage() {
  const sync = useSync();
  const nav = useNavigate();
  const [password, setPassword] = useState('');
  const [wipe, setWipe] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const email = sync.session?.user.email;

  const run = async () => {
    setErr('');
    try {
      setBusy(tx("Đang kiểm tra…"));
      await confirmPassword(password);
      let missing = 0;
      if (!wipe) { setBusy(tx("Đang tải nốt dữ liệu về máy…")); missing = await pullBeforeDelete(); }
      const ask = [
        tx("Xoá vĩnh viễn tài khoản {0}? Không lấy lại được.", email),
        wipe ? tx("Dữ liệu trên máy này cũng bị xoá.") : tx("Bộ sưu tập vẫn còn trên máy này."),
        missing ? tx("Có {0} ảnh chưa tải được về máy này, xoá là mất hẳn.", missing) : ''
      ].filter(Boolean).join('\n\n');
      if (!window.confirm(ask)) return;
      setBusy(tx("Đang xoá tài khoản…"));
      await deleteAccount(wipe);
      toast(tx("Đã xoá tài khoản"));
      nav('/', { replace: true });
    } catch (x) {
      const m = x instanceof Error ? x.message : '';
      setErr(!m || isNetworkError(m) ? NETWORK_MSG() : m);
    } finally { setBusy(''); }
  };

  return (
    <SubPage title={tx("Xoá tài khoản")} back="/cai-dat/tai-khoan" backLabel={tx("Tài khoản")}>
      {!email ? (
        <section className="section px"><p className="muted" style={{ fontSize: 14, lineHeight: 1.55 }}>{tx("Bạn chưa đăng nhập")}</p></section>
      ) : (
        <section className="section px" style={{ gap: 14 }}>
          <p className="muted" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{email}</p>
          <div className="prose">
            <p>{tx("Trên máy chủ, app xoá hẳn và không lấy lại được:")}</p>
            <ul>
              <li>{tx("email và mật khẩu của bạn")}</li>
              <li>{tx("mọi máy, giá, nhật ký, cuộn film, wishlist, cài đặt")}</li>
              <li>{tx("mọi ảnh đã đồng bộ")}</li>
            </ul>
            <p>{tx("Không xoá được: thông số bạn đã đóng góp vào thư viện chung, và bản nằm trên các máy khác từng đăng nhập.")}</p>
            <p><Link to="/cai-dat/sao-luu" className="text-link">{tx("Sao lưu trước khi xoá")}</Link></p>
          </div>
          <div className="rows">
            <label className="check"><span>{tx("Xoá luôn dữ liệu trên máy này")}</span><input type="checkbox" checked={wipe} disabled={!!busy} onChange={(e) => setWipe(e.target.checked)} /></label>
          </div>
          <form style={{ display: 'contents' }} onSubmit={(e) => { e.preventDefault(); if (password && !busy) run(); }}>
            <label className="field">{tx("Gõ lại mật khẩu để xác nhận")}
              <input className="input" type="password" autoComplete="current-password" value={password} disabled={!!busy} onChange={(e) => { setPassword(e.target.value); setErr(''); }} />
            </label>
            {err && <p className="down" role="alert" style={{ fontSize: 13, lineHeight: 1.5 }}>{err}</p>}
            <button type="submit" className="btn danger" disabled={!!busy || !password}>{busy || tx("Xoá vĩnh viễn tài khoản")}</button>
          </form>
        </section>
      )}
    </SubPage>
  );
}
