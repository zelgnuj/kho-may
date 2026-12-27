import type { ReactNode } from 'react';
import { findModel, squash, useCatalogVersion } from '../lib/catalog';
import { keepName, useModelCheck } from '../lib/modelCheck';
import { tx } from '../lib/i18n';

/**
 * Hộp nhỏ cho mẫu máy thư viện chưa có (hoặc mới có tên): kiểm tra tên, tìm thông số, hỏi lại khi tên có vẻ gõ sai.
 * Tìm được thì thư viện trên máy cập nhật ngay và trang cha tự hiện thông số thay cho hộp này.
 *
 * - Trong form thêm máy: không có onManual, tự chạy khi auto, không bao giờ cản việc lưu máy.
 * - Ở trang chi tiết: có onManual (mở bảng nhập tay; true = điền sẵn những gì AI đưa ra).
 */
export function ModelCheck({ brand, model, auto = false, idle, onRename, onManual }: {
  brand: string;
  model: string;
  auto?: boolean;
  idle: ReactNode;
  onRename: (brand: string, model: string) => void;
  onManual?: (withAi: boolean) => void;
}) {
  useCatalogVersion();
  const [check, run] = useModelCheck(brand, model, auto);
  const typed = `${brand} ${model}`;
  const box = (body: ReactNode, buttons?: ReactNode) => (
    <div className="dashed model-check" aria-live="polite">
      <span>{body}</span>
      {buttons && <div className="model-check-btns">{buttons}</div>}
    </div>
  );
  const manual = onManual && <button type="button" className="link-btn" onClick={() => onManual(false)}>{tx("Tự nhập thông số")}</button>;

  if (check?.state === 'busy') {
    return (
      <div className="dashed" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <span>{onManual ? tx("Đang tìm thông số… (khoảng 10–30 giây)") : tx("Đang kiểm tra tên và tìm thông số. Bạn cứ điền tiếp hoặc lưu luôn.")}</span>
      </div>
    );
  }
  if (check?.state === 'error' && onManual) {
    return box(check.msg, <><button type="button" className="pill-btn accent" onClick={() => run()}>{tx("Thử lại")}</button>{manual}</>);
  }

  const r = check?.state === 'done' ? check.r : null;
  if (!r) {
    return box(idle, onManual && <><button type="button" className="pill-btn accent" onClick={() => run()}>{tx("✦ Tìm thông số")}</button>{manual}</>);
  }

  if (!r.found) {
    return box(
      <>{tx("Không tìm thấy máy nào tên “{0}”. Bạn xem lại tên giúp mình.", typed)} <span className="muted">{tx("Máy hiếm hoặc máy độ thì cứ để vậy.")}</span></>,
      (!!r.suggestions?.length || onManual) && (
        <>
          {r.suggestions?.map((s) => <button key={s.brand + s.model} type="button" className="pill-btn" onClick={() => onRename(s.brand, s.model)}>{s.brand} {s.model}</button>)}
          {onManual && <button type="button" className="link-btn" onClick={() => run(true)}>{tx("Tìm lại")}</button>}
          {manual}
        </>
      )
    );
  }

  // Tên đúng khác tên đã gõ, và thư viện cũng không nhận ra tên đã gõ
  const right = `${r.brand} ${r.model}`;
  if (!r.kept && r.brand && r.model && squash(right) !== squash(typed) && !findModel(brand, model)) {
    return box(
      r.match === 'typo' ? <>{tx("Không có máy nào tên “{0}”. Có phải là", typed)} <b>{right}</b>?</> : <>{tx("Máy này thường được ghi là")} <b>{right}</b>.</>,
      <>
        <button type="button" className="pill-btn accent" onClick={() => onRename(r.brand!, r.model!)}>{tx("Dùng tên này")}</button>
        <button type="button" className="link-btn" onClick={() => keepName(brand, model)}>{tx("Giữ tên đã gõ")}</button>
      </>
    );
  }
  if (r.verified === false && !r.kept) {
    return box(
      <>{tx("Chưa tìm được trang nào nói về “{0}”, nên app chưa lưu máy này vào thư viện.", typed)} {tx("Bạn xem lại tên giúp mình.")}</>,
      onManual && <><button type="button" className="pill-btn" onClick={() => onManual(true)}>{tx("Xem thông số AI đoán")}</button><button type="button" className="link-btn" onClick={() => run(true)}>{tx("Tìm lại")}</button></>
    );
  }
  return box(
    r.kept ? idle : tx("Có máy này, nhưng chưa tìm được đủ thông số."),
    onManual && <>{!r.kept && <button type="button" className="pill-btn" onClick={() => run(true)}>{tx("Tìm lại")}</button>}{manual}</>
  );
}
