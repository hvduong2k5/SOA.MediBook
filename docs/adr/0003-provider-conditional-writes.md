# Provider v2: bắt buộc phiên bản khi ghi

Ngày: 12/12/2026. Trạng thái: áp dụng trong PR #166.

V1 đã công bố header phiên bản tùy chọn; ép required ngay trên v1 sẽ làm hỏng client cũ. Bổ sung 11 mutation `/api/v2/provider`: PATCH và đổi status hospital/branch/specialty/room, PATCH/publish/cancel lịch. Đọc snapshot và version từ GET v1, gửi mutation v2 với `X-Expected-Updated-At` hoặc `X-Expected-Schedule-Version` bắt buộc. V2 dùng cùng DTO, ErrorEnvelope, quyền, scope, reason, transaction, constraint và event như v1. Không có fallback tự động về v1.

Thiếu/sai header trả 400; version cũ trả 409 trước ghi/audit/outbox. Web chuyển toàn bộ bảy lời gọi mutation có phiên bản sang v2; bốn route status v2 cũng hỗ trợ client quản trị khác. Kiểm tra auth/permission trước validation như v1. Path v2 đi qua Gateway và luôn protected. Không thêm public route GET v2.

Contract thêm `x-provider-action` để chỉ định nghiệp vụ v1 được tái sử dụng. Đây là mapping tĩnh trong contract, không lấy từ request. Validation dùng operation v2; dispatch nghiệp vụ dùng action gốc. Version được so sánh sau khóa hàng trong transaction hiện có nên hai request cùng version chỉ một request ghi thành công. Không nhân bản logic dữ liệu và không thay retry/DLQ.

V1 mặc định vẫn hoạt động cho client cũ và còn cho phép mutation thiếu header. Sau khi thống kê và chuyển tất cả client sang v2, cấu hình Provider `PROVIDER_ALLOW_LEGACY_WRITES=false` để từ chối 11 mutation v1 tương ứng với 409 PROVIDER_V2_REQUIRED, kể cả caller gửi header; GET/create/credential v1 không bị chặn. V2 không bị ảnh hưởng. Đây là công tắc cắt đường ghi cũ tại service sở hữu, không chỉ ở UI/Gateway. Khi chưa bật công tắc, không được coi mọi client v1 đã chống lost update. Việc cắt traffic cũ phải được thực hiện ở đợt triển khai đã kiểm chứng tương thích.
