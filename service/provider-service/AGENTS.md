# Quy tắc phát triển Provider Service

Áp dụng cho code và tài liệu dưới `service/provider-service/`: NestJS 12, TypeScript ESM và PostgreSQL qua `pg`. Đọc [quy tắc toàn repo](../../agent.md), [README Provider](readme.md) và [kế hoạch triển khai](implementation.md) trước khi bắt đầu phần việc.

## Hợp đồng trước khi viết code

- Tìm `operationId`, request, response, các mã lỗi và trường `x-*` trong [OpenAPI](../../api-contract/api-contract.yaml). Đối chiếu [API Matrix](../../api-contract/matrix-api.md) và [demo-scope](../../demo-scope.md) để chọn phạm vi và test. Với event, đối chiếu [AsyncAPI](../../api-contract/event-api.yaml) và [Event Matrix](../../api-contract/event-matrix.md).
- Khi tài liệu và code lệch nhau, sửa tài liệu trước phần triển khai liên quan. Nếu hành vi nghiệp vụ còn mơ hồ, ghi quyết định cần chốt vào [kế hoạch](implementation.md) và tiếp tục phần có contract rõ. Khi đổi HTTP, đồng bộ OpenAPI, ma trận và README service. Khi đổi event, đồng bộ AsyncAPI, Event Matrix và consumer liên quan.
- API nghiệp vụ dùng `/api/v1/provider`, JSON `camelCase`, UUID và thời điểm ISO 8601 UTC. Dùng shape riêng của từng operation. Các trang dùng `page` từ 0, `size` và `{ data, meta }`. `getProviderAvailability` trả mảng trực tiếp. Lỗi nghiệp vụ v1 dùng `application/json` và `ErrorEnvelope` với `error.code`, `error.message`, `error.requestId`. Truyền `X-Correlation-Id` sang các lời gọi và event liên quan.
- Phân biệt lỗi cú pháp `400`, quy tắc nghiệp vụ `422`, xung đột `409` và dependency không sẵn sàng `503` theo operation. Dùng mã lỗi ổn định và thông báo an toàn. Dùng `404` cho tài nguyên thiếu theo contract và `403` cho principal đã xác thực nhưng thiếu quyền hoặc scope theo quy tắc API của repo.

## NestJS, dữ liệu và quyền

- Tổ chức module theo nghiệp vụ khi có use case thực. Controller nhận DTO và chuyển kết quả sang HTTP. Use case kiểm tra quyền, trạng thái và quyết định ranh giới transaction. Persistence chạy SQL tham số hóa, ánh xạ cột `snake_case` sang DTO và lấy cột sắp xếp từ allowlist. Giữ thứ tự phân trang ổn định bằng khóa phụ khi giá trị sort trùng.
- Truy vấn trong một transaction dùng cùng `PoolClient`. Giữ `COMMIT`, `ROLLBACK` và trả client về pool trong phạm vi thao tác. Dùng constraint của PostgreSQL cho các quy tắc phải đúng khi ghi đồng thời. Khi đổi schema, kiểm tra tạo DB mới và nâng cấp DB đã có dữ liệu. Seed dùng dữ liệu giả và chạy lại được.
- Provider sở hữu lịch làm việc, phân công và danh mục trong `provider_db`. Lịch hẹn, slot, reservation và sức chứa thuộc Scheduling. Tài khoản và credential đăng nhập thuộc Identity. Kiểm tra các liên kết xuyên service qua API hoặc event theo hợp đồng.
- Với route protected, xác thực loại JWT phù hợp, kiểm tra permission theo logic ALL hoặc ANY và lọc dữ liệu theo scope đã được cấp tại Provider. Áp scope trước khi đọc hoặc thay đổi tài nguyên. Với thao tác theo bác sĩ, tra liên kết `doctors.user_id` và phân công khi contract yêu cầu. Internal availability chỉ nhận service JWT đã xác thực. Public DTO dùng allowlist field đã duyệt.
- Giữ token, secret, payload nhạy cảm và dữ liệu thật ngoài log, fixture và Git. Ghi audit theo hành vi được yêu cầu, với principal tin cậy và phần thay đổi đã lọc.

## Ghi dữ liệu và phát event

- Chỉ bắt buộc `Idempotency-Key` cho operation khai báo `x-idempotency-required: true`. Kiểm tra quyền trước khi phát lại kết quả. Phạm vi key gồm principal, `operationId` và header. Cùng key và payload trả lại kết quả gốc. Payload khác trả `409 IDEMPOTENCY_KEY_REUSED`. Bảo vệ việc ghi, lưu kết quả và xử lý retry đồng thời bằng ràng buộc và transaction phù hợp.
- Kiểm tra `startsAt < endsAt`, hiệu lực phân công và sự nhất quán branch/room/shift khi thay đổi lịch. Duy trì exclusion constraint cho lịch `PUBLISHED` cùng bác sĩ theo khoảng `[start, end)`. Lịch liền kề được phép.
- Với thay đổi cần phát `provider.doctor.schedule.changed.v1`, ghi nghiệp vụ, phiên bản lịch và outbox trong cùng transaction. Mỗi lần retry giữ nguyên `eventId` và payload đã lưu. Publisher chỉ ghi `published_at` sau RabbitMQ publisher confirm. Bên Scheduling xử lý message trùng hoặc cũ theo `eventId`, `scheduleId` và `scheduleVersion`.

## Trước khi hoàn thành thay đổi

- Chạy `npm ci` khi lockfile đổi và `npm run build` khi chạm code. Chạy seed và smoke SQL theo [README](readme.md) khi chạm dữ liệu.
- Với operation đã triển khai, kiểm thử qua HTTP và PostgreSQL cho các nhánh trong ma trận có liên quan. Kiểm thử permission và sai scope với token phù hợp. Với luồng event, xác minh rollback, broker gián đoạn, retry, duplicate và xử lý tại Scheduling theo phần thay đổi.
- Cập nhật trạng thái và bằng chứng trong [kế hoạch](implementation.md) sau khi kiểm thử. Dùng [skill API](../../.agents/skills/medibook-provider-api/SKILL.md) hoặc [skill lịch và outbox](../../.agents/skills/medibook-provider-scheduling/SKILL.md) để tra quy trình chuyên biệt.
