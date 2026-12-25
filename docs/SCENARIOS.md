# Hướng dẫn đối chiếu 7 kịch bản bảo mật API (DocVault)

Ứng dụng **DocVault** mô phỏng một cổng quản lý tài liệu doanh nghiệp bình thường trên localhost (`127.0.0.1`), vận hành song song hai chế độ:
- **Vulnerable (`LAB_MODE=vulnerable`, cổng `3101`):** Tái hiện các lỗi lập trình bảo mật thực tế.
- **Secure (`LAB_MODE=secure`, cổng `3100`):** Áp dụng đầy đủ các cơ chế bảo vệ phía máy chủ.

Tài khoản mẫu (seed trong `backend/db.js`):
- `alice` / `Alice@123` (`USER`, sở hữu Doc `#101`, `#103`)
- `bob` / `Bob@123` (`USER`, sở hữu Doc `#102`)
- `admin` / `Admin@123` (`ADMIN`, sở hữu Doc `#104`)

*(Lưu ý: Trang kiểm thử nhanh `/lab` được ẩn khỏi thanh menu chính, nhưng vẫn truy cập trực tiếp được qua URL `/lab` khi cần.)*

## 1. TC01 – Broken Authentication (`API2:2023`)
- **API:** `POST /api/login` (`backend/index.js`)
- **Lỗi thực tế (Vulnerable):** Quên từ khóa `await` trước `bcrypt.compare(password, user.password_hash)` → nhận về đối tượng `Promise` (luôn `truthy`), khiến mật khẩu sai vẫn đăng nhập được và nhận JWT.
- **Khắc phục (Secure):** Dùng `await bcrypt.compare(...)`; sai mật khẩu trả `HTTP 401`.

## 2. TC02 – Broken Object Level Authorization / BOLA (`API1:2023`)
- **API:** `GET /api/documents/:id`
- **Lỗi thực tế (Vulnerable):** Truy vấn tài liệu theo `:id` mà bỏ qua kiểm tra quyền sở hữu / công khai → Alice truy cập `/documents/102` xem được tài liệu riêng tư của Bob (`HTTP 200`).
- **Khắc phục (Secure):** Chỉ cho phép đọc nếu `row.owner_id === req.user.id || row.is_public`; tài liệu riêng tư người khác trả `HTTP 403`.

## 3. TC03 – Excessive Data Exposure (`API3:2023`)
- **API:** `GET /api/profile`
- **Lỗi thực tế (Vulnerable):** Giao diện `/profile` chỉ hiển thị 5 thông tin cơ bản bình thường, nhưng backend dùng `SELECT *` và trả kèm `password_hash`, `phone_encrypted`, `national_id_encrypted`, `phone`, `national_id` → lộ toàn bộ khi soi **F12 → Network** hoặc **Postman**.
- **Khắc phục (Secure):** Tạo DTO phản hồi chỉ gồm 5 trường `id`, `username`, `full_name`, `email`, `role`.

## 4. TC04 – Broken Function Level Authorization / BFLA (`API5:2023`)
- **API:** `GET /api/admin/stats` (và `/api/admin/documents`)
- **Lỗi thực tế (Vulnerable):** Giao diện đã **ẩn nút Quản trị** với tài khoản `USER` (Alice/Bob), nhưng backend chỉ kiểm tra đã đăng nhập JWT mà không kiểm tra `req.user.role === "ADMIN"` → Alice tự gõ URL `http://127.0.0.1:3101/admin` vẫn xem được bảng điều khiển quản trị (`HTTP 200`).
- **Khắc phục (Secure):** Kiểm tra `req.user.role === "ADMIN"` tại mọi route `/api/admin/*`, sai vai trò trả `HTTP 403`.

## 5. TC05 – Mass Assignment (`API3:2023`) & Tác động thực tế của `is_public`
- **API:** `PATCH /api/documents/:id`
- **Lỗi thực tế (Vulnerable):** Form sửa tài liệu chỉ có `title` và `content` (quyền bật `Public` thuộc về Admin trên `/admin`), nhưng backend Vulnerable nhận luôn `is_public` / `owner_id` từ JSON body. Khi Alice gửi `{"is_public": true}` lên Doc `#101` → Bob đăng nhập vào `/documents` **lập tức nhìn thấy và mở đọc được tài liệu `#101` của Alice**!
- **Khắc phục (Secure):** Lọc allowlist `["title", "content"]`; gửi trường ngoài danh sách trả `HTTP 400`, tài liệu giữ nguyên trạng thái `Private`.

## 6. TC06 – Unrestricted Resource Consumption (`API4:2023`)
- **API:** `POST /api/activity/export` *(giữ alias tương thích `POST /api/reports/preview`)* — gắn với trang nghiệp vụ **`Nhật ký hoạt động`** (`/activity`), giao diện chỉ cho xuất tối đa `10 / 20 / 50` dòng log gần nhất.
- **Lỗi thực tế (Vulnerable):** Mỗi dòng nhật ký xuất ra được ký nối chuỗi SHA-256 chống giả mạo (`~1 ms/dòng`). Bản Vulnerable bỏ giới hạn nghiệp vụ `> 50` và không có Rate Limiting → kẻ tấn công sửa `limit = 4000` qua Postman/script làm chiếm dụng Event Loop Node.js ~3–4 giây, khiến `/api/health` và các người dùng khác bị **treo / timeout không phản hồi** *(vẫn giữ trần an toàn `6000` để máy tự nhả ra)*.
- **Khắc phục (Secure):** Chặn `limit > 50` ngay bằng `HTTP 413` (< 2 ms) kết hợp **Rate Limiting** (`20 requests / 15 giây` → trả `HTTP 429 Too Many Requests`), giữ `/api/health` phản hồi tức thì (~1–5 ms).

## 7. TC07 – SQL Injection (`OWASP Injection`)
- **API:** `GET /api/documents/search?q=...` (ô tìm kiếm bình thường trên `/documents`)
- **Lỗi thực tế (Vulnerable):** Nối thẳng chuỗi `q` vào câu SQL `LIKE` → nhập `' OR 1=1 --` phá điều kiện `owner_id`, làm lộ tài liệu riêng tư `#102` của Bob.
- **Khắc phục (Secure):** Dùng truy vấn tham số hóa (`placeholder ?`), trả về danh sách rỗng `[]`.

## Chạy kiểm thử tự động & Demo quá tải
```powershell
# 1. Kiểm thử toàn diện 24 điều kiện (cả 7 kịch bản + is_public + overload + rate limit)
node .\scripts\check-seven.js

# 2. Demo trực quan máy chủ Vulnerable bị treo/timeout vs Secure vẫn phản hồi mượt mà
node .\scripts\demo-overload.js
```
