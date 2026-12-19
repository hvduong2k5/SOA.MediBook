# Reminder & Notification Service

## Delivery monitoring

Admin monitoring is available through `GET /api/v1/admin/reminder/jobs`, `GET /api/v1/admin/reminder/jobs/{jobId}/attempts`, `GET /api/v1/admin/notification-delivery-logs`, and `GET /api/v1/admin/notification-audit-logs`. The first three require `reminder.monitor.read` with GLOBAL scope; notification audit requires `notification.audit.read` with GLOBAL scope.

The APIs support pagination and operational filters. Responses include normalized error codes only; raw error text, notification bodies, contact details, and free-form audit metadata are excluded. The Gateway returns 429 with `Retry-After` when the client rate limit is reached.

> Trạng thái: Contract/database, notification APIs, RabbitMQ consumers, reminder worker và SSE runtime đã được triển khai trên các feature branch; RabbitMQ/PostgreSQL integration và E2E còn chờ kiểm chứng.
> Stack: NestJS 11, TypeScript, PostgreSQL 16, TypeORM 0.3; RabbitMQ 4 cho môi trường phát triển.

## Trách nhiệm

- Sở hữu inbox notification, preferences/opt-outs, channel/template, reminder jobs/attempts, event dedupe và audit trong database riêng `reminder_notification_db`.
- Consume domain events theo contract đã công bố; không sở hữu Appointment, Patient hoặc Medical Record.
- Phát SSE projection qua `clinic.realtime` theo permission + data scope. Không lưu replay history.
- Inbox/preferences, admin channel/template APIs, and delivery monitoring live in `src/notifications/`; Reminder checks JWT permissions and GLOBAL scope for monitoring endpoints.
- Domain event consumers và due-reminder worker nằm trong `src/reminder-events/`; broker queue/routing contract lấy từ `api-contract/event-api.yaml` và `event-matrix.md`.

## Hợp đồng chuẩn

- [`api-contract.yaml`](../../api-contract/api-contract.yaml): 14 notification REST operations và `GET /api/v1/realtime/stream`.
- [`matrix-api.md`](../../api-contract/matrix-api.md): permission, scope, empty/error behavior.
- [`realtime-contract.md`](../../api-contract/realtime-contract.md): SSE event names, envelope, heartbeat, reconnect, auth/error handling.
- [`event-api.yaml`](../../api-contract/event-api.yaml): routing key/version/payload; [`event-matrix.md`](../../api-contract/event-matrix.md): hành vi nghiệp vụ/idempotency.
- [ADR-0001](../../docs/adr/0001-reminder-service-implementation-foundation.md): stack, migration và fan-out decisions.

## Database model

SQL baseline tại `reminder_notification.sql` được thực thi bởi migration đầu tiên `src/database/migrations/1764000000000-ReminderNotificationBaseline.ts`. Không chạy SQL file thủ công song song với migration. TypeORM `synchronize` và auto-run migrations đều tắt; schema chỉ đổi qua migration versioned.

Database đã bootstrap từ SQL baseline phải áp đủ chuỗi migration trước khi bật consumer, đặc biệt `1764200000000-ReminderEventAggregateEventVersions` (khóa chính `reminder_event_aggregate_versions` chuyển sang `(aggregate_id, event_type)`). Thiếu migration này, `ON CONFLICT (aggregate_id, event_type)` của event handler lỗi trên mọi event và message sẽ retry rồi vào DLQ. `npm run db:parity` kiểm tra cả khóa chính này chứ không chỉ danh sách cột.

Dữ liệu demo: sau migration, áp `seeds/demo_account_links.sql` để liên kết tài khoản nhận cho bệnh nhân demo (`00000000-0000-4000-8000-000000000201` → user `00000000-0000-4000-8000-000000000101`). Hồ sơ demo được seed thẳng bằng SQL nên không có `consumer.patient.profile.created.v1`; nếu projection trống, mọi event scheduling/clinical của bệnh nhân demo sẽ thất bại với `patient_account_link_not_available` và không tạo được reminder job.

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

Để gọi API protected, cấu hình `REMINDER_JWT_ISSUER`, `REMINDER_JWT_AUDIENCE` và một trong `REMINDER_JWKS_URL` (JWKS RS256) hoặc `REMINDER_JWT_HS256_SECRET` (chỉ local/test; base64url, tối thiểu 32 byte). Token phải có `sub` là UUID, `exp` và `grants`; service dựng permission/scope compatibility views từ grants. Realtime cần actor claim `patientId`, `doctorId` hoặc grant `branchIds` tương ứng với scope. Các API channel/template quản trị cần grant `channel.manage` hoặc `template.manage` tương ứng với scope `GLOBAL`; kiểm tra quyền và scope phải dựa trên cùng một grant. API self vẫn dùng `sub` làm chủ sở hữu.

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
| `PORT` | `8086` | Cổng NestJS (khớp mặc định `REMINDER_SERVICE_URL` của gateway) |
| `REMINDER_DB_URL` | PostgreSQL local trong `.env.example` | URL kết nối (ưu tiên khi được đặt) |
| `REMINDER_DB_HOST/PORT/NAME/USER/PASSWORD` | localhost / 5433 / reminder_notification_db / reminder | Kết nối theo từng trường khi không dùng URL |
| `REMINDER_DB_SSL` | `false` | Bật TLS ngoài local khi cần |
| `REMINDER_RABBITMQ_URL` | `amqp://guest:guest@localhost:5673` | Broker local cho Group 3/4 |
| `REMINDER_RABBITMQ_ENABLED` | `true` | Tắt consumer bằng `false` trong môi trường chỉ cần REST API |
| `REMINDER_RABBITMQ_PREFETCH` | `1` | Số delivery chưa ACK trên mỗi channel |
| `REMINDER_SSE_MAX_CONNECTIONS` | `500` | Giới hạn stream đồng thời trên mỗi instance |
| `REMINDER_SSE_MAX_PER_USER` | `3` | Giới hạn stream đồng thời cho một principal trên mỗi instance |
| `REMINDER_SSE_MAX_PER_IP` | `20` | Giới hạn stream đồng thời từ một địa chỉ IP trên mỗi instance |
| `REMINDER_SSE_RATE_LIMIT_PER_MINUTE` | `10` | Số lần mở stream được chấp nhận tối đa mỗi phút theo principal (request bị 429 không tính) |
| `REMINDER_SSE_MAX_EVENT_BYTES` | `16384` | Kích thước tối đa của projection SSE |
| `REMINDER_WORKER_ENABLED` | `true` | Tắt due-reminder worker bằng `false` |
| `REMINDER_WORKER_POLL_MS` | `1000` | Chu kỳ claim job đến hạn |
| `REMINDER_SCHEDULING_API_URL` | — | Base URL service nội bộ, có thể kết thúc ở service root, `/api` hoặc `/api/v1`; worker gọi `GET /api/v1/appointments/{appointmentId}` trước khi gửi reminder |
| `REMINDER_SCHEDULING_API_TOKEN` | — | Bearer token service-to-service cần permission `appointment.read.all`; khi API timeout/lỗi dùng appointment snapshot từ event |
| `REMINDER_PROVIDER_API_URL` | — | URL trực tiếp của Provider cho fallback phân giải doctor ID sang IAM account ID khi projection chưa có liên kết. Patient ID được phân giải từ bảng projection local. |
| `REMINDER_PROVIDER_API_TOKEN` | — | Service token cho endpoint nội bộ của Provider; không log hoặc đưa qua Gateway công khai. |

## Domain events và reminder worker

For fast local integration checks, set `REMINDER_OFFSETS=3s,2s` (largest offset first). Supported units are `s`, `m`, and `h`; the production defaults remain 24 hours and 2 hours. Leave this variable empty outside shortened-time test runs.

- Consumer khai báo durable queues theo đúng routing keys của 17 event trong contract (không bind `provider.doctor.schedule.changed.v1`). Mỗi message được kiểm tra envelope/version và các field cần cho nghiệp vụ trước khi xử lý.
- Liên kết tài khoản nhận thông báo được duy trì bằng projection local: `patient_account_links` cập nhật từ `consumer.patient.profile.created.v1`, `doctor_account_links` cập nhật từ `provider.doctor.account-linked.v1`. Khi projection chưa có bác sĩ, Reminder fallback sang `GET /api/v1/internal/doctors/{doctorId}/account` của Provider; patient chưa có liên kết trên các event scheduling/clinical được coi là lỗi tạm thời để retry qua cơ chế retry/DLQ sẵn có.
- `processed_events` và các hiệu ứng cục bộ được commit trong cùng transaction trước ACK. `reminder_event_aggregate_versions` loại event đến muộn theo `aggregateVersion`; duplicate event ID được ACK mà không lặp tác động.
- Lỗi xử lý được retry tối đa 3 lần với delay 5s, 30s, 5m; sau đó message vào durable queue `.dlq`. Event sai contract vào DLQ ngay. Log chỉ có routing key/ID vận hành, không in body.
- Appointment tạo/đổi lịch tạo job T-24h/T-2h theo instant ISO-8601 có offset; hủy/expired/reschedule hủy các job đang chờ trong cùng transaction với dedupe. Follow-up dùng `reminderAt`. Job claim dùng `FOR UPDATE SKIP LOCKED` để nhiều worker không gửi trùng.
- Worker kiểm tra status/`scheduledAt` với Scheduling API khi đã cấu hình URL và service token. URL có thể gồm sẵn `/api` hoặc `/api/v1`; worker ghép đúng `GET /api/v1/appointments/{appointmentId}`. Nếu API vắng mặt hoặc timeout, dùng snapshot status/time trong event theo fallback của issue #47. Email/SMS không gọi provider; demo chỉ tạo in-app khi channel `IN_APP` đang active và preference không opt-out.
- Event envelope yêu cầu `correlationId` là chuỗi không rỗng tối đa 128 ký tự, không bắt buộc UUID và không chứa CR/LF; nếu có RabbitMQ headers thì `x-correlation-id` phải khớp. Field tùy chọn kết thúc bằng `Id` có thể vắng mặt hoặc `null`; ID bắt buộc trong `REQUIRED_DATA` vẫn phải là UUID hợp lệ.
- Hoàn thiện `components.messages`/`components.schemas` cho hai event Clinical còn thiếu; các schema còn lại dựa trên payload examples đã công bố. Consumer Service/Scheduling Service chưa có service-token contract đã chốt; cấu hình token/endpoint thật khi các service công bố cách xác thực.
- `queue.ticket.completed.v1` chưa thể gửi riêng cho Receptionist: payload hiện không có `receptionistUserId`/recipient list và chưa có API tra recipient theo branch. Event được dedupe và đánh dấu `IGNORED` thay vì đoán người nhận. Broker integration/retry/reorder tests chưa chạy trong bước này.

Scheduling events may omit `specialtyId` when none is assigned and `roomId` when no room is assigned. Reminder validates only fields required by the event contract; publishers omit unknown optional identifiers instead of sending `null`.

## SSE realtime

- `GET /api/v1/realtime/stream` xác thực Bearer JWT ở Reminder Service; token phải có `exp`. Stream không nhận query parameters, không hỗ trợ replay `Last-Event-ID`, gửi `retry: 5000` và heartbeat `: ping` mỗi 25 giây.
- Subscription yêu cầu permission `realtime.*.subscribe`, permission đọc nguồn và `dataScopes` phù hợp. Patient tự khớp `patientId` claim; doctor khớp `doctorId`; Receptionist khớp `branchIds`; Admin cần `GLOBAL`. Projection được tạo bằng field allowlist trước khi publish.
- Mỗi instance tạo queue RabbitMQ riêng, exclusive và auto-delete, bind vào exchange fanout `clinic.realtime`; vì vậy một projection được chuyển tới mọi instance đang giữ stream. Event domain chỉ ACK sau khi publish được broker confirm.
- Hạn mức connection/rate được áp dụng riêng trên từng instance. Token hết hạn sẽ đóng stream. Identity chưa công bố cơ chế thu hồi JWT/introspection, nên việc đóng stream ngay khi token bị thu hồi còn chờ contract đó.
- Rate giới hạn theo cửa sổ trượt 60 giây cho principal và IP, chỉ ghi nhận các lần mở stream được chấp nhận; request bị từ chối không kéo dài cửa sổ nên client không tự khóa mình bằng retry. Cửa sổ của principal được xóa khi stream cuối cùng của principal đó đóng: reconnect sau tab reload, chuyển tài khoản hay mất mạng là kết nối mới chứ không phải churn, nên không bị 429 vì các lần mở trước đó. Cửa sổ IP vẫn đếm mọi lần mở đã được chấp nhận để chặn client mở/đóng liên tục. Response 429 trả `Retry-After` (thời gian còn lại của cửa sổ rate, hoặc 60 giây khi vượt số connection đồng thời) cùng `X-RateLimit-*`; client phải chờ theo các header này rồi mới reconnect.
- Response SSE đặt `X-Accel-Buffering: no`; deployment Gateway/reverse proxy vẫn cần giữ header này và tắt buffering cho endpoint.
- Khi reconnect, client phải tải REST snapshot; stream không lưu lịch sử. RabbitMQ topology hai instance và permission-isolation chưa được kiểm thử tích hợp.

## Việc còn lại

- [x] Chạy lint OpenAPI và xác nhận toàn bộ `$ref`.
- [x] Chạy migration từ PostgreSQL rỗng, rollback, kiểm tra entity/schema parity và unique constraints.
- [x] Group 2: implement notification/preferences/admin APIs; kiểm chứng typecheck/build và HTTP auth/ownership/validation tests.
- [x] Group 3: consume RabbitMQ domain events và tạo reminders (integration chưa chạy).
- [x] Group 4: triển khai SSE fan-out, authorization runtime, giới hạn connection và payload allowlist.
- [ ] Group 4: đóng stream khi JWT bị thu hồi; chờ Identity Service công bố introspection/revocation contract.
- [ ] Group 5: integration/E2E tests với PostgreSQL và RabbitMQ thật.
