# Reminder & Notification Service

> Trạng thái: Group 1 (#43 Contract + #44 Database) và Group 2 (#45 Inbox/Preferences + #46 Admin Channels/Templates) đã implement local; chưa commit/push. Consumers và SSE runtime thuộc Group 3–4.
> Stack: NestJS 11, TypeScript, PostgreSQL 16, TypeORM 0.3; RabbitMQ 4 cho môi trường phát triển.

## Trách nhiệm

- Sở hữu inbox notification, preferences/opt-outs, channel/template, reminder jobs/attempts, event dedupe và audit trong database riêng `reminder_notification_db`.
- Consume domain events theo contract đã công bố; không sở hữu Appointment, Patient hoặc Medical Record.
- Phát SSE projection qua `clinic.realtime` theo permission + data scope. Không lưu replay history.
- Inbox/preferences và admin channel/template APIs được triển khai tại `src/notifications/`; authorization JWT/permission được kiểm tra tại Reminder Service.

## Hợp đồng chuẩn

- [`api-contract.yaml`](../../api-contract/api-contract.yaml): 14 notification REST operations và `GET /api/v1/realtime/stream`.
- [`matrix-api.md`](../../api-contract/matrix-api.md): permission, scope, empty/error behavior.
- [`realtime-contract.md`](../../api-contract/realtime-contract.md): SSE event names, envelope, heartbeat, reconnect, auth/error handling.
- [`event-api.yaml`](../../api-contract/event-api.yaml): routing key/version/payload; [`event-matrix.md`](../../api-contract/event-matrix.md): hành vi nghiệp vụ/idempotency.
- [ADR-0001](../../docs/adr/0001-reminder-service-implementation-foundation.md): stack, migration và fan-out decisions.

## Database model

SQL baseline tại `reminder_notification.sql` được thực thi bởi migration đầu tiên `src/database/migrations/1764000000000-ReminderNotificationBaseline.ts`. Không chạy SQL file thủ công song song với migration. TypeORM `synchronize` và auto-run migrations đều tắt; schema chỉ đổi qua migration versioned.

Các bảng: `notification_channels`, `notification_templates`, `notification_preferences`, `opt_outs`, `notifications`, `notification_delivery_logs`, `reminder_jobs`, `reminder_attempts`, `processed_events`, `idempotency_records`, `notification_audit_logs`.

Ràng buộc chính: dedupe processed event theo `(consumer_name, event_id)`; unique reminder target/type/time và idempotency key; unique template channel/code/locale/version; unique opt-out user/channel; notification event-recipient-type unique; inbox index theo recipient/read/created. `outbox_events` không nằm trong schema vì service hiện không publish domain events.

8 template tiếng Việt cho kênh IN_APP được seed với version 1. EMAIL/SMS/PUSH mặc định tắt. Preference demo dùng đúng principal ID trong `web/src/mocks/fixtures/auth.ts`: IN_APP bật, EMAIL tắt. Khi Identity thay đổi demo account ID, cập nhật seed cùng fixture.

## Chạy local

PowerShell từ thư mục này:

```powershell
Copy-Item .env.example .env
docker compose up -d postgres rabbitmq
npm install
npm run db:check
npm run migration:show
npm run migration:run
```

Để gọi API protected, cấu hình `REMINDER_JWT_ISSUER`, `REMINDER_JWT_AUDIENCE` và một trong `REMINDER_JWKS_URL` (JWKS RS256/ES256) hoặc `REMINDER_JWT_HS256_SECRET` (chỉ local/test; base64url, tối thiểu 32 byte). Token phải có `sub` là UUID, `permissions` là mảng permission code và `dataScopes` là mảng scope. Admin channel/template cần scope `GLOBAL` hoặc `REQUIRED`; self API luôn dùng `sub` làm owner. Khi Identity Service công bố JWKS/claim contract, cập nhật các giá trị này theo issuer thực tế.

Protected operations: inbox GET/list/read/read-all, preference GET/replace, channel GET/list/create/update và template GET/list/create/update. Create channel/template yêu cầu `Idempotency-Key`. Template mới tạo version kế tiếp và vô hiệu hóa version đang active; nội dung cũ vẫn giữ nguyên. Placeholder cho phép: `appointmentDate`, `appointmentTime`, `clinicName`, `doctorDisplayName`, `patientDisplayName`, `deepLink`. `notification_channels.secret_reference` chỉ lưu URI tham chiếu secret manager; API chỉ trả `secretConfigured`. Config JSONB từ API từ chối key có tên gợi ý secret/password/token/credential/private key.

Preference PUT là thay thế toàn bộ lựa chọn trên các channel đang active: channel không gửi trong request trở thành opt-out. Channel inactive/không tồn tại bị từ chối 422; bật lại một channel globally disabled không được phép. Group 3 consumer phải kiểm tra cả `notification_preferences.is_enabled` và vắng mặt trong `opt_outs` trước khi lên lịch/gửi.

PostgreSQL lắng nghe `localhost:5433`; RabbitMQ AMQP `localhost:5673`, management UI `http://localhost:15673` (user/password mặc định của image). Không dùng thông tin local này cho môi trường chia sẻ/production. `docker compose down` giữ named volumes; `docker compose down -v` xóa dữ liệu local.

```powershell
npm run start:dev
npm run typecheck
npm run build
npm test
npm run test:integration
```

`npm test` chạy HTTP tests với PostgreSQL fake; integration command cần PostgreSQL đã migrate trong Compose và thực hiện cleanup dữ liệu test sau khi chạy.

`db:check` chỉ kiểm tra kết nối và phiên bản PostgreSQL. Baseline phải được kiểm tra trên database rỗng; không đánh dấu một DB cũ là đã bootstrap nếu chưa đối chiếu schema parity.

## Cấu hình

| Biến | Mặc định local | Ý nghĩa |
|---|---|---|
| `PORT` | `3006` | Cổng NestJS |
| `REMINDER_DB_URL` | PostgreSQL local trong `.env.example` | URL kết nối (ưu tiên khi được đặt) |
| `REMINDER_DB_HOST/PORT/NAME/USER/PASSWORD` | localhost / 5433 / reminder_notification_db / reminder | Kết nối theo từng trường khi không dùng URL |
| `REMINDER_DB_SSL` | `false` | Bật TLS ngoài local khi cần |
| `REMINDER_RABBITMQ_URL` | `amqp://guest:guest@localhost:5673` | Broker local cho Group 3/4 |

## Việc còn lại

- [x] Chạy lint OpenAPI và xác nhận toàn bộ `$ref`.
- [x] Chạy migration từ PostgreSQL rỗng, rollback, kiểm tra entity/schema parity và unique constraints.
- [x] Group 2: implement notification/preferences/admin APIs; kiểm chứng typecheck/build và HTTP auth/ownership/validation tests.
- [ ] Group 3: consume RabbitMQ domain events và tạo reminders.
- [ ] Group 4: triển khai SSE fan-out và authorization runtime.
- [ ] Group 5: integration/E2E tests với PostgreSQL và RabbitMQ thật.
