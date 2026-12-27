# Camera Cabinet (kho-may)

PWA quản lý bộ sưu tập máy ảnh film của Lâm. Production: https://kho-may.vercel.app (Vercel, tự deploy khi push `main`). README.md có chi tiết tính năng, ROADMAP.md có việc để sau.

## Làm việc với chủ dự án

- Trả lời bằng tiếng Việt, ngắn, thẳng; ít chữ thừa.
- Không bao giờ hỏi xin API key, token, mật khẩu trong chat. Secret chỉ nằm trong Vercel env vars, do chủ dự án tự đặt.
- Hành động xoá/ghi đè dữ liệu người dùng (IndexedDB, Supabase, file) phải hỏi trước.
- Mỗi thay đổi: build → test → commit → push `main` → xem CI (`gh run list -L 1`) và deploy Vercel.

## Stack

- React 18 + Vite 5 + TypeScript, `vite-plugin-pwa` (Workbox). Không framework UI; CSS ở `src/styles.css`, chỉ có theme tối.
- Dữ liệu chính nằm trên máy: Dexie (IndexedDB) DB `kho-may`, schema ở `src/db.ts`. Thêm bảng/chỉ mục → tăng version Dexie.
- Đồng bộ tuỳ chọn qua Supabase (`src/lib/sync.ts`, migration `supabase/migrations`). App phải mở được khi Supabase chậm/tạm dừng (gói free tự dừng sau ~1 tuần không dùng): không bao giờ chặn giao diện chờ máy chủ.
- API serverless trên Vercel ở `api/`:
  - `_guard.ts` (không phải địa chỉ gọi được): `price` và `specs` bắt buộc đăng nhập, đếm lượt theo tài khoản, giữ kết quả dùng chung bằng Vercel Runtime Cache. API mới mà tốn tiền/lượt thì cũng phải đi qua đây. File trong `api/` import nhau bằng đuôi `.js`.
  - `price.ts`: tra giá (CompSniper → eBay Browse API bằng app token → Claude dự phòng). Env: `COMPSNIPER_API_KEY`, `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `ANTHROPIC_API_KEY`, `CLAUDE_MODEL`, `PRICE_TOKEN` (mã chủ dự án, không bị đếm lượt), `PRICE_LIMIT`.
  - `contribute.ts`: đóng góp mẫu máy vào thư viện (ghi lên GitHub, `GITHUB_BRANCH`). Có thể có commit từ xa chen vào → luôn `git pull --rebase` trước khi push.
  - `image.ts`: ảnh mẫu từ Wikimedia Commons (`?list=1` trả tối đa 8 ảnh ứng viên, chỉ giấy phép tự do, tên file phải chứa tên mẫu).
  - `specs.ts`: kiểm tra tên và tra thông số mẫu máy. Tìm trang trên camera-wiki/Wikipedia (`_refs.ts`) → Gemini đọc và điền → máy có thật (có trang nhắc đúng tên, hoặc nhiều người bán trên eBay, `_ebay.ts`) thì tự lưu vào kho chung (`_library.ts`); tên gõ sai trả `match: 'typo'`, không có thật trả `'none'` và không lưu. Đổi hình dạng kết quả → tăng số trong khoá `specs:v2:`. Env: `GEMINI_API_KEY`, `GEMINI_MODEL` (mặc định gemini-3.5-flash-lite; model bị ngừng thì tự chuyển sang model Google gợi ý), `GEMINI_SEARCH` (gói trả phí mới đặt), `SPECS_LIMIT`, dùng chung `PRICE_TOKEN`, `GITHUB_TOKEN`, `GITHUB_REPO`.
  - `library.ts`: đọc kho mẫu do AI tra. Kho là `catalog-ai.json` trên **nhánh `thu-vien-ai`** (không ở `main`, để mỗi lần lưu không làm app build lại). Đừng xoá hay gộp nhánh đó vào `main`.
  - `keepalive.ts`: Vercel Cron mỗi ngày đọc 1 dòng Supabase để dự án free không bị tạm dừng.
- App gửi dữ liệu tới một nơi mới (API ngoài, báo lỗi, thống kê) thì cập nhật trang quyền riêng tư `src/pages/Privacy.tsx`.
- Client env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.

## Quy ước code

- Chuỗi giao diện viết tiếng Việt trong `tx("…")`; bản tiếng Anh ở `src/i18n/en.ts`. Thêm/sửa chuỗi → thêm key vào `en.ts`. CI chạy `node scripts/i18n-extract.mjs` và fail nếu thiếu (`--missing` để liệt kê).
- Tiền: lưu số nguyên VND (giá mua có thể kèm `purchaseCurrency`). Ô nhập tiền dùng `MoneyInput` (`src/components/ui.tsx`) + `parseMoney`, gõ số nguyên, không có quy ước "4,5 = 4,5 triệu".
- Font tự host qua `@fontsource` (`src/fonts.ts`), không gọi Google Fonts.
- Thứ tự gộp thư viện (`src/lib/catalog.ts`): file build → mẫu AI (`applyAi`, chỉ thêm mẫu chưa có hoặc điền cho `metadata_only`) → đóng góp trên máy. Số liệu có người kiểm tra luôn thắng AI. App tự tra khi thêm máy lạ (`src/lib/modelCheck.ts`, `ModelCheck.tsx`), chỉ khi đã đăng nhập, không bao giờ chặn việc lưu máy.
- Thư viện mẫu máy: `data/*.json` → `scripts/build-catalog.mjs` sinh `src/generated/catalog.json` (chạy tự động trước `dev`/`build`). Ảnh mẫu chỉ nhận file Wikimedia Commons.
- Tách nền ảnh (ảnh chia sẻ): chạy trên máy người dùng bằng onnxruntime-web (wasm) trong Web Worker (`src/workers/cutout.worker.ts`, `src/lib/cutout.ts`). Mô hình u2netp có sẵn; ISNet (~179 MB, `public/models/isnet/part-*.bin`) người dùng tự tải trong Cài đặt → lưu IndexedDB. WebGPU hiện lỗi trong worker, đừng bật lại khi chưa thử kỹ.
- Chuyển động: điều khiển ở `src/lib/motion.ts` (chuyển trang bằng View Transitions, danh sách trượt chỗ, số chạy), phần nhìn ở cuối `src/styles.css`, bảng trượt trong `Sheet` (`ui.tsx`; lúc đóng có một bản sao `.leaving` trượt xuống ~0,2 giây). Ngắn (0,2–0,35 giây), không bắt chờ, tắt hết khi máy bật "Giảm chuyển động". Vuốt cạnh để lùi trên iPhone thì không chuyển động thêm (iOS đã tự trượt).
- EDC (máy đang mang bên người): ô `edcAt` trên máy, logic ở `src/lib/edc.ts`, giao diện ở `src/components/Edc.tsx`; `patchCamera` tự xoá `edcAt` khi bán hoặc đổi trạng thái mượn. Thanh dính trên trang Kho máy là `.dock` (`useStuck` trong `motion.ts`). Đổi bộ lọc không được làm trang nhảy lên đầu.
- Ảnh chia sẻ vẽ bằng canvas ở `src/lib/shareCard.ts`; đo chữ bằng `actualBoundingBoxAscent` để dấu tiếng Việt không chồng dòng.

## Lệnh

```bash
npm ci
npm run dev                      # chạy local
npm run build                    # tsc -b + vite build (tự sinh catalog)
npm test                         # unit test (node --test)
node scripts/i18n-extract.mjs    # kiểm tra đủ bản dịch
npm run test:e2e                 # Playwright, chạy trên bản build (build trước)
npx playwright test tests/e2e/film.spec.ts -g "tên test"
```

E2E dùng `tests/e2e/helpers.ts` (`mockApis`, `importSample`, `idb`) và `fakeSupabase.ts`. Test mới cho mỗi luồng thay đổi. Khi sửa giao diện, chụp màn hình bằng một spec tạm (xoá sau khi xem) để soi bằng mắt ở khổ điện thoại.

## Commit

- Message tiếng Anh, dòng đầu ngắn, thân giải thích vì sao.
