# Xuất điểm: Đã nộp / Chưa nộp / Tất cả

Module bổ sung cho phần mềm luyện thi. Đây **không phải** toàn bộ mã nguồn của web.

## Các file
- `xuat-diem.js`: phần lọc và xuất Excel
- `demo.html`: trang chạy thử với dữ liệu giả (cần có mạng để tải SheetJS)

## Chạy thử
Để `demo.html` và `xuat-diem.js` cùng một thư mục, mở `demo.html` bằng trình duyệt và bấm từng nút.

## Ghép vào phần mềm
1. Chép `xuat-diem.js` vào thư mục chứa file giao diện (thư mục được web phục vụ công khai).
2. Ở trang giáo viên, thêm SheetJS và `xuat-diem.js` như trong `demo.html`.
3. Thêm 3 nút, truyền danh sách học sinh và bài nộp thật vào `xuatDiem(...)`.
4. Đổi tên trường (`id`, `name`, `className`, `studentId`, `score`, `submittedAt`) cho khớp dữ liệu của bạn.

Nếu web dùng React/Vue hoặc tạo Excel ở máy chủ thì cần chỉnh lại cách ghép.

## Lưu ý bảo mật
Không đưa dữ liệu thật của học sinh, mật khẩu hay khóa API lên GitHub.
