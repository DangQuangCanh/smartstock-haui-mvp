# Hướng dẫn triển khai LotFlow HAUI MVP lên Google Apps Script (Test trên điện thoại)

Toàn bộ mã nguồn đã đồng bộ sẵn với **8 Google Sheets chuẩn LotFlow v2.0** (`nguoi_dung`, `kho`, `vi_tri`, `mat_hang`, `lo_hang`, `phieu_nghiep_vu`, `giao_dich`, `ton_kho_hien_tai`) và tự động tạo dữ liệu mẫu Công ty HAUI (3 Kho, 90 Locator, 52 Catalog SKU, 74 Lô) ngay lần mở đầu tiên.

## Bước 1: Tạo Google Sheet mới
1. Mở [sheets.new](https://sheets.new) và đặt tên file: `LotFlow HAUI - Quan Ly Kho`.
2. Trên thanh menu Google Sheets, chọn **Tiện ích mở rộng (Extensions) → Apps Script**.

## Bước 2: Dán 4 file mã nguồn từ thư mục `gas/`
Trong trình soạn thảo Apps Script (`script.google.com`):
1. Mở file **`Code.gs`** mặc định → xóa hết nội dung cũ → dán toàn bộ nội dung từ `gas/Code.gs`.
2. Bấm dấu **`+`** bên cạnh chữ *Tệp (Files)* → chọn **HTML** và tạo lần lượt **3 file tên chính xác (phân biệt chữ hoa/thường)**:
   - **`Index`** → dán toàn bộ nội dung `gas/Index.html`
   - **`Styles`** → dán toàn bộ nội dung `gas/Styles.html`
   - **`App`** → dán toàn bộ nội dung `gas/App.html`
3. Nhấn **`Ctrl + S`** để lưu toàn bộ dự án.

## Bước 3: Triển khai Web App (Deploy)
1. Bấm nút **Triển khai (Deploy) → Tùy chọn triển khai mới (New deployment)**.
2. Bấm biểu tượng bánh răng chọn loại: **Ứng dụng web (Web app)**.
3. Cấu hình quyền:
   - **Mô tả:** `LotFlow HAUI MVP v2.0`
   - **Thực thi dưới tư cách (Execute as):** **Tôi (Me)**
   - **Người có quyền truy cập (Who has access):** **Bất kỳ ai (Anyone)** *(để mở nhanh trên điện thoại mà không bị lỗi đăng nhập tài khoản Google phụ)*.
4. Bấm **Triển khai (Deploy)** → bấm **Cấp quyền truy cập (Authorize access)** → chọn tài khoản Google của bạn → nếu thấy màn hình cảnh báo *"Google hasn't verified this app"*, bấm **Nâng cao (Advanced) → Đi tới ... (không an toàn) → Cho phép (Allow)**.
5. Sao chép đường link **Ứng dụng web (`/exec`)** hiện ra.

## Bước 4: Test trực tiếp trên điện thoại & Quét QR
1. Gửi đường link `/exec` sang điện thoại (qua Zalo/Messenger hoặc tự tạo mã QR từ link đó) rồi mở bằng **Chrome (Android)** hoặc **Safari (iOS)**.
2. Lần đầu mở link, hệ thống sẽ mất khoảng 3–5 giây để **tự động tạo 8 sheet + 3 Kho + 90 Locator + 52 SKU Catalog HAUI** vào file Google Sheet của bạn.
3. **Cách test Quét QR trên điện thoại:**
   - Mở tab **📷 Quét & In Tem QR** trên máy tính (từ cùng link `/exec`), chọn in/hiển thị một tem QR bất kỳ (vd `LOC:K1-A-K01-T1-01` hoặc `LOT:...`).
   - Trên điện thoại, vào tab **📷 Quét & In Tem QR**:
     - Thử bấm **📷 Bật Camera quét** để quét trực tiếp vào màn hình máy tính.
     - Nếu trình duyệt trên điện thoại chặn camera trong iframe Google, bấm nút **🖼️ Chụp ảnh QR (Tối ưu di động)** — nút này gọi thẳng camera sau gốc của điện thoại, chụp 1 tấm là đọc mã QR chính xác 100% trên cả iPhone lẫn Android!
4. Thử nhập/xuất 1 lô trên điện thoại → quay lại Google Sheet hoặc bấm **↻ Đồng bộ** trên máy tính sẽ thấy dữ liệu cập nhật đồng thời!

> **Lưu ý khi chỉnh sửa code về sau:** Mỗi lần bạn sửa code trên Apps Script, hãy bấm **Triển khai → Quản lý các bản triển khai (Manage deployments) → biểu tượng bút chì → Phiên bản mới (New version) → Triển khai** để giữ nguyên đường link `/exec` cũ không cần gửi lại cho điện thoại.
