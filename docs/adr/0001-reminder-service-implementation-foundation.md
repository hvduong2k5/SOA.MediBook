# Chốt nền tảng triển khai Reminder & Notification Service

**Status:** accepted
**Scope:** Epic #42, issues #43–#49

Sử dụng NestJS/TypeScript cho backend Reminder Service, React cho web hiện có và PostgreSQL cho `reminder_notification_db`. Chọn TypeORM làm persistence integration của NestJS và TypeORM migrations làm nguồn chuẩn duy nhất cho lịch sử schema; migration được viết SQL-first để bám sát schema PostgreSQL hiện có. Tắt schema auto-sync (`synchronize: false`). `reminder_notification.sql` là SQL baseline được thực thi bởi migration đầu tiên; không chạy file này như bootstrap riêng. Database đã bootstrap chỉ được đánh dấu baseline sau khi đối chiếu schema, không chạy lại migration tạo bảng.

Môi trường phát triển dùng Docker Compose để chạy PostgreSQL và RabbitMQ với named volumes và health checks. Chạy NestJS và React ngoài Compose trong quá trình phát triển. PostgreSQL local chỉ cần database riêng `reminder_notification_db`; production deployment nằm ngoài quyết định này. Secret và URL môi trường để trong file local không commit.

Tái sử dụng RabbitMQ cho SSE fan-out, không thêm Redis. Domain events tiếp tục đi qua exchange `clinic.events`. Reminder Service phát các SSE projection đã lọc dữ liệu nhạy cảm qua exchange riêng `clinic.realtime` kiểu `fanout`; mỗi instance có queue riêng, exclusive và auto-delete để mọi instance đang chạy đều nhận projection. Không dùng queue dùng chung giữa các instance vì RabbitMQ sẽ phân phối message cho một consumer thay vì broadcast tới tất cả. Projection không được coi là lịch sử/replay; khi reconnect client lấy REST snapshot theo `realtime-contract.md`. Kiểm chứng topology bằng hai instance trong issue #48/#49.

Với domain events, `api-contract/event-api.yaml` là nguồn chuẩn cho routing key, version và payload schema; `api-contract/event-matrix.md` là nguồn chuẩn cho hành vi, idempotency và quy tắc nghiệp vụ. Cập nhật các service readme cho khớp hai contract này trước khi viết consumers. Các tên wire event giữ version như contract công bố; không tự tạo alias hoặc đổi sang tên trong readme cũ. SSE event là projection riêng theo `realtime-contract.md`, không phải routing key RabbitMQ.

Không tạo `outbox_events` trong Group 1: Reminder Service hiện chỉ consume domain events và phát SSE projection, không publish domain events. Nếu sau này service cần publish domain events, cần ADR riêng và outbox migration trước khi bật publisher.

## Hệ quả

- Backend framework và ORM chưa có trong scaffold; Group 1 phải thêm NestJS/TypeORM PostgreSQL setup theo quyết định này.
- Group 1 phải tạo baseline migration dùng `reminder_notification.sql`; mọi thay đổi schema sau đó đi qua migration có version.
- Local developer cần Docker Compose và Docker Engine/Desktop để chạy PostgreSQL/RabbitMQ.
- `clinic.realtime` là kênh nội bộ giữa các instance Reminder Service, tách khỏi event nghiệp vụ `clinic.events`.
- Tài liệu event hiện có tên chưa đồng nhất; issue #47 bị chặn cho đến khi contract và service readme được đối chiếu, đồng bộ.

## Checklist tiếp tục Epic #42

Các mục dưới đây chưa được triển khai. Giữ mỗi group trong branch riêng tạo từ `dev`; PR của từng group nhắm vào `dev`. Không gộp issues khác kỹ thuật và không đánh dấu hoàn tất nếu acceptance criteria chưa được kiểm chứng.

### Group 1 — Contract + Database (#43, #44)

- [x] Bổ sung 14 notification operations và `GET /api/v1/realtime/stream` vào OpenAPI; đồng bộ matrix và SSE contract.
- [x] Đối chiếu API operationId, permission, scope, request/response/error schema với issue #43.
- [x] Chốt model database cho `opt_outs`, `idempotency_records`, `processed_events`, reminder jobs, notification delivery attempts/logs và template versioning.
- [x] Tạo baseline migration từ SQL; tắt TypeORM schema auto-sync; xác minh migration từ database rỗng và schema parity.
- [x] Thêm constraints/indexes; seed channels, 8 template và preference demo; kiểm tra uniqueness cho event, job, template và notification.
- [x] Không thêm `outbox_events` vì service hiện chỉ consume domain events; cần ADR/outbox migration nếu trách nhiệm publish domain event được thêm sau này.
- [x] Lint OpenAPI, resolve mọi `$ref`, chạy migration/rollback trên PostgreSQL rỗng và kiểm thử uniqueness.

### Group 2 — Notification APIs (#45, #46)

- [x] Triển khai sáu inbox/preferences operations theo SELF scope, ownership, pagination, empty response và read idempotency.
- [x] Ghi/đọc opt-out; chỉ cho chọn channel hợp lệ và active; không bật lại channel bị global-disable.
- [x] Triển khai tám admin channel/template operations với permission, unique code, audit và template versioning.
- [x] Áp dụng placeholder whitelist; không lưu secrets plaintext; kiểm thử lỗi theo từng issue.

Group 2 local implementation note: JWT được xác minh trong service bằng JWKS (RS256/ES256) hoặc local-only HS256; yêu cầu `iss`, `aud`, UUID `sub`, `permissions[]` và `dataScopes[]`. Identity/Gateway hiện chưa có claim contract/JWKS endpoint dùng chung, nên cấu hình issuer/JWKS thực tế vẫn cần nối khi tích hợp. `PUT /notification-preferences/me` thay thế toàn bộ lựa chọn trên các channel active; channel bị global-disable không thể được gửi trong request. `Idempotency-Key` cho hai API create được lưu cùng response trong `idempotency_records`. Template placeholder allowlist: `appointmentDate`, `appointmentTime`, `clinicName`, `doctorDisplayName`, `patientDisplayName`, `deepLink`.

### Group 3 — Reminder Events (#47)

- [x] Đồng bộ queue cho event expired giữa `event-api.yaml` và `event-matrix.md`; consumer bind 16 event, không consume `provider.doctor.schedule.changed.v1`.
- [x] Tạo durable consumer queues, kiểm tra envelope/payload cần thiết và dedupe bằng `processed_events` trước ACK.
- [x] Commit thay đổi cục bộ trước ACK; retry theo 5s/30s/5m rồi DLQ; lỗi contract được đưa vào DLQ, không loop.
- [x] Lập/hủy reminder idempotent; event cũ bị loại theo `aggregateVersion`; reschedule/cancel/expired hủy job chưa gửi.
- [ ] Bật kiểm tra trạng thái appointment qua Scheduling API bằng service URL/token; fallback từ event snapshot nếu dependency timeout.
- [ ] Contact lookup cần service-token/endpoint contract từ Consumer Service; không log PII/PHI; email/SMS không gọi provider thật.
- [ ] Chạy RabbitMQ/PostgreSQL integration cases cho duplicate, retry, poison/DLQ, out-of-order, cancel/reschedule và due reminder.
- [ ] Đồng bộ payload/recipient contract cho `queue.ticket.completed.v1`; hiện chưa có recipient Receptionist nên event chưa thể gửi notification cá nhân.

### Group 4 — SSE Realtime (#48)

- [x] Cài authenticated stream, permission + data-scope filtering phía server, payload whitelist và heartbeat 25 giây.
- [x] Phát projection qua `clinic.realtime`; queue exclusive/auto-delete riêng mỗi instance; giới hạn kết nối và rate limit.
- [x] Đóng stream khi token hết hạn; response đặt `X-Accel-Buffering: no`.
- [x] Không triển khai replay `Last-Event-ID` cho MVP; yêu cầu REST snapshot sau reconnect.
- [ ] Đóng stream tức thì khi token bị thu hồi; chờ Identity Service công bố revocation/introspection contract.
- [ ] Kiểm thử hai instance, isolation Patient/Doctor/Receptionist, heartbeat, reconnect, 401/403/429.

### Group 5 — Integration + E2E (#49)

- [ ] Dùng PostgreSQL/RabbitMQ thật trong integration environment và `REMINDER_OFFSETS` rút gọn cho lịch test.
- [ ] Kiểm thử booking, T-24h/T-2h, cancel/reschedule, duplicate event, check-in, call-next và encounter published.
- [ ] Kiểm thử SSE delivery, reconnect và REST snapshot nhất quán với Scheduling (`position`, `estimatedWaitMinutes`).
- [ ] Xác nhận channel email/SMS disabled không gây lỗi; log/SSE không chứa token, contact hoặc PHI.
- [ ] Báo cáo kết quả từng acceptance criterion và nêu rõ dependency/test chưa chạy được.

## Workflow đã chốt

Tạo branch implementation từ `dev`, không làm trực tiếp trên `dev` hay `main`; mỗi group có branch/PR riêng và PR nhắm vào `dev`. Merge từ `dev` hoặc branch khác vào `main` cần ít nhất một reviewer approve. Không push trực tiếp lên `dev`/`main`. Chưa có commit, push, PR hoặc merge nào được thực hiện bởi ADR này.
