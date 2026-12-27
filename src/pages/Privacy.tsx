import type { ReactNode } from 'react';
import { SubPage } from '../components/SubPage';
import { locale, tx } from '../lib/i18n';

/** Đổi chỗ app lưu hoặc gửi dữ liệu thì sửa trang này và ngày ở đây */
const UPDATED = new Date(2026, 11, 28);
const CONTACT = 'https://github.com/zelgnuj/kho-may/issues';

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <section className="section px prose" style={{ gap: 8 }}><h2 className="h-mono">{title}</h2>{children}</section>;
}

/** Trang quyền riêng tư. Mở được không cần đăng nhập ở /quyen-rieng-tu. */
export default function Privacy({ inSettings }: { inSettings?: boolean }) {
  return (
    <SubPage title={tx("Quyền riêng tư")} {...(inSettings ? {} : { back: '/', backLabel: 'Camera Cabinet' })}>
      <section className="section px prose" style={{ gap: 8 }}>
        <p>{tx("Camera Cabinet không có quảng cáo, không theo dõi bạn và không bán dữ liệu.")}</p>
        <p className="muted mono" style={{ fontSize: 11 }}>{tx("Cập nhật")}{' '}{UPDATED.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
      </section>

      <Part title={tx("APP LƯU GÌ")}>
        <p>{tx("Những gì bạn nhập: máy ảnh, ảnh, serial, giá mua, nơi mua, ghi chú, người mượn, cuộn film, wishlist. Chưa đăng nhập thì chúng chỉ nằm trên máy của bạn.")}</p>
        <p>{tx("Khi bạn tạo tài khoản, email, mật khẩu (đã băm, không đọc ngược được) và một bản sao dữ liệu trên được lưu ở Supabase, máy chủ tại Singapore, để đồng bộ giữa các máy. Tài khoản khác không xem được. Dữ liệu không mã hoá đầu cuối, nên về kỹ thuật người quản lý máy chủ có thể xem được.")}</p>
        <p>{tx("Ảnh được nén lại trước khi lưu, bước này bỏ vị trí chụp kèm trong ảnh. Ảnh nào máy không nén được thì giữ nguyên bản gốc.")}</p>
      </Part>

      <Part title={tx("APP GỬI GÌ RA NGOÀI")}>
        <ul>
          <li>{tx("Tra giá: hãng và tên mẫu máy gửi tới CompSniper hoặc eBay.")}</li>
          <li>{tx("Thông số máy: khi bạn đã đăng nhập và thêm một mẫu thư viện chưa có thông số, app tự gửi hãng và tên mẫu tới Google (Gemini), Wikipedia, Camera-wiki và eBay để kiểm tra tên và tìm thông số. Máy có thật thì được lưu vào thư viện chung, công khai trên GitHub, không kèm tên hay tài khoản của bạn.")}</li>
          <li>{tx("Ảnh mẫu: tên mẫu máy gửi tới Wikimedia và Openverse. Ảnh tải thẳng từ trang chứa ảnh nên trang đó thấy địa chỉ IP của bạn.")}</li>
          <li>{tx("Tỷ giá: lấy từ open.er-api.com, trang này cũng thấy địa chỉ IP của bạn.")}</li>
          <li>{tx("Đóng góp thư viện: thông số, nguồn và tên hiển thị bạn gửi được công khai trên GitHub.")}</li>
          <li>{tx("Thư xác nhận tài khoản và đặt lại mật khẩu: gửi từ một hộp thư Gmail của app, nên Google thấy địa chỉ email của bạn. Thư đã gửi còn bản lưu trong hộp thư đó, kể cả sau khi bạn xoá tài khoản.")}</li>
        </ul>
        <p>{tx("Ảnh của bạn, giá mua, serial và ghi chú không gửi tới các nơi này. Tách nền ảnh chạy ngay trên máy.")}</p>
        <p>{tx("App chạy trên Vercel. Vercel và Supabase có nhật ký truy cập kỹ thuật, gồm địa chỉ IP. Máy chủ cũng đếm số lượt tra của mỗi tài khoản, số này tự hết hạn sau khoảng một tháng.")}</p>
      </Part>

      <Part title={tx("LẤY LẠI VÀ XOÁ DỮ LIỆU")}>
        <p>{tx("Lấy toàn bộ dữ liệu: Cài đặt → Sao lưu & khôi phục, hoặc Nhập / xuất bảng tính.")}</p>
        <p>{tx("Xoá tài khoản: Cài đặt → Tài khoản → Xoá tài khoản. Email, bản ghi và ảnh bị xoá khỏi máy chủ ngay. Nhà cung cấp máy chủ có thể còn giữ bản sao lưu kỹ thuật trong một thời gian ngắn.")}</p>
        <p>{tx("Thông số đã đóng góp vào thư viện chung không bị xoá theo tài khoản.")}</p>
      </Part>

      <Part title={tx("LIÊN HỆ")}>
        <p>{tx("Hỏi hoặc báo vấn đề tại")}{' '}<a className="text-link" href={CONTACT} target="_blank" rel="noreferrer">GitHub</a>{tx(". Trang đó công khai, đừng ghi thông tin riêng vào.")}</p>
      </Part>
    </SubPage>
  );
}
