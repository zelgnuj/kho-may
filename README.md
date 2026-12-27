# Camera Cabinet

Web app (PWA) quản lý bộ sưu tập máy ảnh film. Cài được lên màn hình chính điện thoại, chạy cả khi không có mạng.

## Tính năng (bản 0.1)

- Kho máy: lưới / danh sách / kệ trưng bày, tìm kiếm, lọc theo loại (PNS, Rangefinder, SLR, Half-frame, Máy số…), sắp xếp
- EDC: các máy đang mang bên người, ghim ở đầu trang Kho máy (bật ở trang máy hoặc bấm "Đổi máy"); cho mượn hoặc bán thì tự rời EDC. Cuộn xuống, đầu trang thu lại thành một thanh mỏng: tìm, bộ lọc, máy đang mang
- Chi tiết máy: ảnh, trạng thái, film đang lắp, giá thị trường + lịch sử, giá mua, ống kính, nhật ký bảo dưỡng
- Cập nhật giá bán tự động: mở sẵn eBay (đã bán), Yahoo! Auction JP, Google; nhập 1–3 giá, app lấy giá giữa
- Giá trị bộ sưu tập theo thời gian, theo loại máy, theo hãng
- Nhập CSV từ CamDex (tự nhận dạng loại máy, tách ngày mua / nơi mua / ống kính từ ghi chú)
- Xuất CSV, sao lưu / khôi phục JSON (kèm ảnh nếu muốn)
- Tỷ giá ¥ / $ → VNĐ tự động (open.er-api.com) hoặc nhập tay

Dữ liệu lưu trên thiết bị (IndexedDB). Mỗi bản ghi có `id`, `updatedAt`, `deletedAt` để sau này đồng bộ lên tài khoản.

## Chạy trên máy

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # bản production trong dist/
```

## Deploy

Vercel: Import repo → Framework "Vite" → Deploy (`vercel.json` đã có rewrite cho router).

### Tự tra giá thị trường

`api/price.ts` thử lần lượt các nguồn, nguồn nào có đủ dữ liệu thì dùng:

1. **CompSniper** — giá **đã bán** trên eBay (gói miễn phí 100 lượt/tháng, 1 lượt = 1 máy).
2. **eBay Browse API** — giá **đang rao** (đồ cũ, Mua ngay), dùng khi CompSniper hết lượt hoặc thiếu dữ liệu.
3. **Claude + tìm kiếm web** — tùy chọn, tốn phí, chỉ chạy cho người gửi đúng `PRICE_TOKEN`.

Tra giá và tra thông số chỉ dành cho người đã đăng nhập (`api/_guard.ts` hỏi Supabase xem phiên có thật không):

- Mỗi tài khoản có 60 lượt tra giá mới mỗi tháng và 40 lượt tra thông số mỗi ngày. Nguồn ngoài hỏng thì không mất lượt.
- Kết quả giữ chung cho mọi tài khoản: giá 14 ngày, thông số 30 ngày. Mẫu vừa có người tra thì dùng lại, không tốn lượt.
- Số lượt và kết quả chung nằm trong Vercel Runtime Cache, không cần cài gì. Đây là bộ nhớ đệm: khi đầy, Vercel có thể bỏ mục lâu không dùng (khi đó tra lại, hoặc đếm lại từ đầu).

Mỗi nguồn đều lọc tiêu đề đúng mẫu (loại biến thể như XA2, OM-2 SP, R1s), loại máy hỏng / phụ kiện / lô, bỏ giá ngoại lai (IQR) rồi lấy trung vị.

Biến môi trường trong Vercel → Settings → Environment Variables (cần ít nhất một nguồn):

| Biến | Ghi chú |
|---|---|
| `COMPSNIPER_API_KEY` | Khóa `cs_…` từ compsniper.com |
| `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` | Keyset **Production** trên developer.ebay.com |
| `PRICE_TOKEN` | Tùy chọn; mã của chủ dự án, nhập giống hệt vào Cài đặt trong app thì không bị đếm lượt |
| `PRICE_LIMIT` / `SPECS_LIMIT` | Tùy chọn; đổi số lượt mỗi tài khoản (mặc định 60 mỗi tháng / 40 mỗi ngày) |
| `ANTHROPIC_API_KEY` | Tùy chọn; dự phòng bằng Claude (chỉ chạy cho người gửi đúng `PRICE_TOKEN`) |

Yahoo! Auction JP không còn API công khai (đóng từ 2/2018) nên không được tích hợp tự động; màn Nhập tay vẫn có link mở trang kết quả đã bán của Yahoo.

Sau khi thêm biến, Redeploy một lần.

## Thư viện mẫu máy

- `data/catalog.json` — dữ liệu gốc (4.613 mẫu, 425 mẫu có thông số), nhập một lần bằng `scripts/import-dataset.mjs`.
- `data/catalog-contrib.json` — các đóng góp sửa/thêm, mỗi dòng ghi người góp, ngày, nguồn.
- `scripts/build-catalog.mjs` chạy trước `dev`/`build`, gộp hai file thành `src/generated/catalog.json` (không commit).
- Nhãn chất lượng: Đã đối chiếu · Trích tự động từ trang hãng · Thông tin một phần · Mới có tên mẫu.
- Ảnh mẫu lấy qua `/api/image` từ Wikimedia Commons (file đóng góp → Wikidata → tìm theo tên khớp chính xác), luôn kèm tác giả và giấy phép.

### Máy thư viện chưa có: AI tự tra và tự lưu

Người đã đăng nhập thêm một mẫu lạ (hoặc mẫu mới có tên) → app gọi `/api/specs`, không chặn việc lưu máy:

1. Tìm trang nói về đúng mẫu đó trên Camera-wiki và Wikipedia, đưa cho Gemini đọc để điền thông số. Không có trang thì xem eBay có từ 3 tin bán của ít nhất 2 người không.
2. Tên gõ sai → hỏi "Có phải là …?". Không có máy nào như vậy → báo không tìm thấy, gợi ý máy gần giống có trong thư viện. Người dùng vẫn giữ được tên mình gõ.
3. Máy có thật → lưu vào `catalog-ai.json` trên nhánh `thu-vien-ai` (cần `GITHUB_TOKEN`, `GITHUB_REPO` ở dưới). App của mọi người tải qua `/api/library` khi mở. Máy không có bằng chứng là có thật thì không lưu.

Mục AI luôn xếp dưới số liệu của hãng và đóng góp của người. Muốn bỏ một mục sai: xoá dòng của nó trong file đó trên GitHub. Nhánh này không được gộp vào `main`, và không làm Vercel build lại.

### Đóng góp từ trong app

Đóng góp được lưu ngay trên máy, rồi `/api/contribute` commit vào `data/catalog-contrib.json` trên GitHub → Vercel tự build lại.

| Biến môi trường | Ý nghĩa |
|---|---|
| `GITHUB_TOKEN` | Fine-grained token, chỉ repo này, quyền Contents: Read and write (dùng cho cả đóng góp và mẫu AI) |
| `GITHUB_REPO` | `zelgnuj/kho-may` |
| `CONTRIB_TOKEN` | Mã đóng góp tự đặt; nhập cùng mã trong Cài đặt → Thư viện mẫu máy |
| `GITHUB_BRANCH` | Tùy chọn, mặc định `main` |

## Film

Mỗi cuộn là một bản ghi (bảng `rolls`): đang lắp → chờ tráng → đã tráng (lab, chi phí, link scan). Thư viện film ở `src/lib/filmStocks.ts` (ISO hộp, loại, khổ). Khi lắp, app đối chiếu với thông số máy: máy đọc DX chỉ có vài mức ISO, dải ISO đo sáng, push/pull, film cine cần ECN-2, film hết hạn. Trang `/film` gom các cuộn đang lắp, chờ tráng, đã tráng và thống kê.

## Wishlist

Trang `/wishlist`: máy đang săn, mức độ muốn, giá muốn mua, link tin rao. Giá thị trường tra như máy trong kho (chung lượt; mẫu đã có trong kho thì dùng luôn giá đó, không tốn thêm lượt) và so với giá muốn mua. "Đã mua được" mở form Thêm máy điền sẵn, lưu xong mục wishlist chuyển sang "đã săn được".

## Sao lưu

Cài đặt → Sao lưu tạo một file `.zip` gồm `backup.json` + thư mục `photos/` (ảnh gốc). Trên iPhone, file được lưu thẳng vào Tệp / iCloud Drive qua bảng chia sẻ. Khôi phục gộp theo `updatedAt`: thêm cái chưa có, giữ bản sửa mới hơn, không xoá gì. Vẫn đọc được file JSON cũ. App nhắc sao lưu khi có thay đổi mà đã quá 7/14/30 ngày (chỉnh được).

## Tài khoản & đồng bộ (Supabase)

- Project Supabase `camera-cabinet` (Singapore). Schema ở `supabase/migrations/001_sync.sql`: một bảng `records` (mỗi bản ghi của app là một dòng, RLS theo `auth.uid()`), hàm `sync_push` (chỉ ghi khi bản gửi lên mới hơn), bucket riêng tư `photos/{user_id}/{photo_id}`.
- App vẫn local-first (IndexedDB). `src/lib/sync.ts`: kéo thay đổi mới trước, rồi đẩy những bản ghi khác với `syncMeta`; bản ghi biến mất trên máy → gửi bia mộ. Tự đồng bộ vài giây sau khi dữ liệu đổi, khi mở app, khi có mạng lại, và mỗi 5 phút.
- Hai thiết bị cùng sửa một máy / món wishlist / cuộn film: `src/lib/merge.ts` so cả hai với bản ở lần đồng bộ trước (`syncMeta.base`) rồi gộp từng ô; cùng một ô thì bản sửa sau thắng, danh sách (thẻ, ống kính, link) giữ phần thêm của cả hai. Một bên xoá, một bên sửa: bản sau thắng. Thêm ô mới chỉ có nghĩa khi đi cùng ô khác (như giá + loại tiền) → khai báo trong `GROUPS`. Form sửa chỉ ghi các ô đã đổi (`changedFields`), không ghi cả bản lúc mở form.
- Đăng nhập bằng email + mật khẩu ngay trong app (link/mã qua email không hợp với app ngoài màn hình chính iPhone, và Supabase chỉ cho sửa mẫu email khi có SMTP riêng). Email chỉ dùng để xác nhận tài khoản (`/xac-nhan`) và đặt lại mật khẩu (`/dat-lai-mat-khau`); hai trang này không đăng nhập vào app (`linkClient`), nên link của tài khoản khác không đổi tài khoản đang dùng. Supabase → Authentication → URL Configuration: Site URL `https://kho-may.vercel.app`, Redirect URLs `https://kho-may.vercel.app/**`.
- Xoá tài khoản (Cài đặt → Tài khoản → Xoá tài khoản, `deleteAccount` trong `src/lib/sync.ts`): gõ lại mật khẩu, app xoá tệp ảnh ở Storage rồi gọi hàm `delete_my_account` (`supabase/migrations/002_delete_account.sql`) xoá dòng `auth.users`, mọi `records` bị xoá theo. Hàm từ chối khi còn ảnh; máy chủ chưa cài hàm thì app báo và không xoá gì. Mặc định giữ bộ sưu tập trên máy và gỡ dấu tài khoản cũ, đăng nhập tài khoản mới thì được đưa lên.
- Khoá `anon` nằm trong `src/lib/supabase.ts` (công khai theo thiết kế của Supabase; ghi đè được bằng `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`).
- Thư xác nhận và đặt lại mật khẩu gửi qua một Gmail riêng của app (Supabase → Authentication → Emails → SMTP Settings: `smtp.gmail.com`, cổng 465, mật khẩu ứng dụng chỉ nằm trong Supabase). Đổi mật khẩu Gmail đó thì mật khẩu ứng dụng mất hiệu lực, phải tạo lại. Gmail giới hạn khoảng 500 thư/ngày, Supabase mặc định 30 thư/giờ; đông người thì mua tên miền và chuyển sang dịch vụ như Resend.
- Mẫu thư ở `supabase/email/*.html` (dòng đầu ghi tiêu đề). Link trong thư mang `token_hash` và chỉ được dùng khi người dùng bấm nút trên trang của app, nên dịch vụ email mở link để quét cũng không làm hỏng link; đừng đổi lại thành `{{ .ConfirmationURL }}`. Supabase không tự đọc các file này: sửa xong phải dán vào Authentication → Emails → Templates.

## Quyền riêng tư

Trang `/quyen-rieng-tu` (`src/pages/Privacy.tsx`) mở được không cần đăng nhập, có link ở ô đăng nhập và cuối trang Cài đặt. Đổi chỗ app lưu hoặc gửi dữ liệu (thêm API ngoài, thống kê, báo lỗi…) thì sửa trang này và ngày cập nhật.

## Ngôn ngữ (tiếng Anh / tiếng Việt)

- Mặc định theo ngôn ngữ trình duyệt: máy tiếng Việt → tiếng Việt, còn lại → tiếng Anh. Đổi tay ở Cài đặt → Giao diện → Ngôn ngữ, hoặc nút EN | VI ở màn chào.
- Chuỗi giao diện viết bằng tiếng Việt và bọc `tx("…")` (`src/lib/i18n.ts`); bản tiếng Anh nằm ở `src/i18n/en.ts`, key chính là câu tiếng Việt. Tham số dạng `{0}`.
- Thêm/sửa chữ: chạy `node scripts/i18n-extract.mjs` — thiếu bản dịch thì báo lỗi (CI cũng chạy bước này). `--missing` in danh sách cần dịch.
- Giá trị máy hiển thị bằng VNĐ hoặc USD (Cài đặt → Giao diện), mặc định theo ngôn ngữ; dữ liệu vẫn lưu bằng VNĐ, quy đổi theo tỷ giá.
- Test `tests/e2e/english.spec.ts` duyệt mọi màn hình ở en-US, bắt chữ Việt sót lại.

## Ảnh chia sẻ (collage · pop art · sticker · phim)

- Vẽ trên máy bằng canvas (`src/lib/shareCard.ts`), xuất JPEG mới nên không kèm EXIF/GPS.
- Tách nền ảnh máy ngay trên điện thoại, chạy trong Web Worker bằng `onnxruntime-web` (WebAssembly), ảnh không gửi đi đâu:
  - Mặc định: U²-Net bản nhỏ `public/models/u2netp.onnx` (~4,6 MB, Apache-2.0, nguồn xuebinqin/U-2-Net qua danielgatis/rembg).
  - Chất lượng cao: ISNet general-use (~179 MB, Apache-2.0, nguồn xuebinqin/DIS qua danielgatis/rembg), chia 4 phần trong `public/models/isnet/` (mỗi phần < 50 MB, có `manifest.json`). Người dùng tải ở Cài đặt → Tách nền ảnh máy; lưu trong IndexedDB (bảng `models`), sau đó app tách sẵn các ảnh bìa khi rảnh.
  - Ảnh đã tách lưu ở bảng `cutouts` kèm nhãn mô hình (không đồng bộ).

## Kiểm thử

- `npm test` — tra giá và thông số với máy chủ giả, logic gộp đóng góp + kiểm tra toàn vẹn `data/` (chặn đóng góp lỗi)
- `npm run build && npm run test:e2e` — Playwright trên khung iPhone: nhập CSV, chọn hãng/mẫu, sao lưu → khôi phục, lời nhắc, film, wishlist, và đồng bộ hai thiết bị với Supabase giả lập (`tests/e2e/fakeSupabase.ts`)
- GitHub Actions (`.github/workflows/ci.yml`) chạy cả hai mỗi lần push

## Cấu trúc

- `src/db.ts` — schema Dexie, kiểu dữ liệu, cài đặt
- `src/lib/` — định dạng tiền/ngày, nhận dạng loại máy, CSV, ảnh, tỷ giá, thống kê
- `src/pages/` — Kho máy, Chi tiết, Thêm/Sửa, Giá trị, Dữ liệu, Cài đặt
