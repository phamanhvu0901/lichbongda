# Thêm đội tuyển Việt Nam và U23 Việt Nam (tự động)

## Mục đích
Chủ trang muốn xem mọi trận của đội tuyển Việt Nam (nam) và U23 Việt Nam trên trang lịch bóng đá, và muốn lịch cùng tỷ số tự cập nhật, không nhập tay.

## Mục tiêu
- Hai mục giải mới trên trang: `DTVN` (Đội tuyển Việt Nam) và `U23VN` (U23 Việt Nam), có trong bộ lọc, có màu áo đỏ/vàng.
- Lịch và tỷ số do GitHub Actions tự lấy, ghi vào `docs/results.json`.

## Không phải mục tiêu
- Đội tuyển nữ, U20, U19 và các lứa trẻ khác.
- Đội hình và thống kê chi tiết cho các trận đội tuyển (làm sau nếu cần).

## Điều kiện thất bại
- Trận bị lặp hoặc lệch tên đội trên trang.
- Làm hỏng phần cập nhật châu Âu và AFC đang chạy tốt.
- Dùng hết 100 lượt/ngày của Highlightly khiến tỷ số AFC ngừng cập nhật.

## Ràng buộc đã kiểm tra
- `applyResults` trong `docs/index.html` đã tự thêm trận chưa có trong `RAW` khi gặp trong `results.json`, nên không cần đổi cấu trúc trang; chỉ thêm nhãn giải, màu và bộ lọc.
- football-data.org (gói đang dùng) chỉ có các giải châu Âu, nên nguồn dữ liệu đội tuyển phải là Highlightly.
- Tài liệu Highlightly không nói rõ có đủ đội tuyển/U23 và tham số lọc theo đội. Chưa kiểm chứng được vì khóa API chỉ nằm trong GitHub Secrets.

## Các cách đã cân nhắc
1. Nhập lịch tay như ACL2, tỷ số tự động. Ít rủi ro nhưng phải nhập mỗi khi có lịch mới. (Chủ trang không chọn.)
2. Tự động cả lịch và tỷ số qua Highlightly. (Chủ trang chọn.)
3. Nhập tay trước, tự động sau. (Chủ trang không chọn.)

## Thiết kế
1. **Kiểm tra dữ liệu trước (không đổi trang):** thêm một workflow chạy tay (`workflow_dispatch`) chỉ để ghi log: tìm đội "Vietnam" và "Vietnam U23" trong Highlightly, in ra id và vài trận gần nhất/sắp tới. Tốn vài lượt gọi.
2. **Nếu có dữ liệu:** thêm một bước vào `scripts/update.js` hỏi trận theo đội (mỗi lần chạy giới hạn số yêu cầu, tính trong hạn mức đã dùng cho AFC), ghi vào `results.json` với `lg` là `DTVN` hoặc `U23VN`. Thêm nhãn, màu, bộ lọc ở `docs/index.html`.
3. **Nếu không có dữ liệu:** quay lại cách 1 (nhập lịch tay, tỷ số tự động) và báo cho chủ trang.

## Việc để người làm quyết định
Tên hiển thị tiếng Việt, mã màu chính xác, giới hạn số yêu cầu mỗi lần chạy.
