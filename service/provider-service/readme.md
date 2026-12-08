# Provider Service

Provider dùng NestJS 12, TypeScript ESM và PostgreSQL 17. Source triển khai 67 operation dưới `/api/v1/provider`, gồm 65 operation ban đầu và hai operation `GET/PATCH /doctors/me`. Request được xác thực và kiểm tra theo OpenAPI tại runtime. [OpenAPI](../../api-contract/api-contract.yaml) · [Quy tắc](AGENTS.md) · [Trạng thái và quyết định triển khai](implementation.md)

## Khởi chạy

Dùng Node.js từ 22.12, npm và Docker Desktop. Chạy từ thư mục `service/provider-service`.

```powershell
$env:PROVIDER_DB_PASSWORD = [System.Net.NetworkCredential]::new(
    '', (Read-Host 'Mật khẩu PostgreSQL local' -AsSecureString)
).Password
docker compose up -d --wait
npm ci
npm run build
npm run db:migrate
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U provider -d provider_db -f /opt/provider/seeds/demo.sql
npm start
```

Migration tự nhận diện DB trống để chạy bootstrap. Với volume đã có schema, migration thêm bảng `credentials`, giữ dữ liệu và nâng TTL idempotency lên 48 giờ. Lần nâng cấp gia hạn 24 giờ cho các bản ghi còn hiệu lực. Seed tạo danh mục mẫu và lịch `PUBLISHED` cho 14 ngày tiếp theo theo `Asia/Ho_Chi_Minh`. Chạy lại để bổ sung các ngày còn thiếu trong cửa sổ demo.

Migration `003_effective_periods.sql` kiểm tra dữ liệu cũ trước khi thêm ràng buộc phân công và giá. Nếu có xung đột, migration rollback và báo ID của cặp bản ghi đầu tiên trong trường `DETAIL` của PostgreSQL. Đối soát các khoảng hiệu lực với dữ liệu nghiệp vụ rồi chạy lại migration. Migration khóa ghi và đọc hai bảng trong lúc đối soát và tạo ràng buộc, nên lên lịch chạy phù hợp với thời gian bảo trì của DB.

Phân công chồng lấn khi cùng bác sĩ, chi nhánh và phòng. Các phân công không chỉ định phòng được so với nhau. Giá chồng lấn khi cùng dịch vụ, kể cả khi khác đơn vị tiền tệ. Cả hai loại khoảng đều tính cả ngày kết thúc; bỏ trống ngày kết thúc nghĩa là hiệu lực vô thời hạn. Tạo hoặc cập nhật gây chồng lấn trả `409`. Chỉ xóa được giá có ngày bắt đầu sau ngày hiện tại theo `Asia/Ho_Chi_Minh`.

Migration `003_effective_periods.sql` kiểm tra dữ liệu cũ trước khi thêm ràng buộc phân công và giá. Nếu có xung đột, migration rollback và báo ID của cặp bản ghi đầu tiên trong trường `DETAIL` của PostgreSQL. Đối soát các khoảng hiệu lực với dữ liệu nghiệp vụ rồi chạy lại migration. Migration khóa ghi và đọc hai bảng trong lúc đối soát và tạo ràng buộc, nên lên lịch chạy phù hợp với thời gian bảo trì của DB.

Phân công chồng lấn khi cùng bác sĩ, chi nhánh và phòng. Các phân công không chỉ định phòng được so với nhau. Giá chồng lấn khi cùng dịch vụ, kể cả khi khác đơn vị tiền tệ. Cả hai loại khoảng đều tính cả ngày kết thúc; bỏ trống ngày kết thúc nghĩa là hiệu lực vô thời hạn. Tạo hoặc cập nhật gây chồng lấn trả `409`. Chỉ xóa được giá có ngày bắt đầu sau ngày hiện tại theo `Asia/Ho_Chi_Minh`.

```powershell
Invoke-RestMethod http://127.0.0.1:8083/health
Invoke-RestMethod http://127.0.0.1:8083/health/ready
Invoke-RestMethod http://127.0.0.1:8083/api/v1/provider/specialties
```

`/health` kiểm tra tiến trình HTTP. `/health/ready` kiểm tra schema cần cho API, trả `503` khi DB hoặc migration chưa sẵn sàng. Runtime đọc contract từ `api-contract/` trong repo. Khi đóng gói triển khai, mang theo contract và các SQL migration cùng ứng dụng.

## Cấu hình

| Biến môi trường | Ý nghĩa |
| --- | --- |
| `PROVIDER_HOST`, `PROVIDER_PORT` | Mặc định `127.0.0.1:8083`. |
| `PROVIDER_DB_URL` | URL PostgreSQL do hạ tầng cấp. |
| `PROVIDER_DB_PASSWORD`, `PROVIDER_DB_PORT` | Kết nối local nếu bỏ trống URL, mặc định cổng `55433`, user `provider`, DB `provider_db`. |
| `PROVIDER_JWT_ISSUER` | Mặc định `https://identity.medibook.local`. |
| `PROVIDER_JWKS_URL` | Endpoint JWKS do IAM cấp, dùng xác minh RS256. |
| `PROVIDER_JWKS_JSON` | Public JWKS cho môi trường local/test khi bỏ trống URL. |
| `PROVIDER_IDENTITY_URL`, `PROVIDER_IDENTITY_SERVICE_TOKEN` | Adapter kiểm tra tài khoản trước khi liên kết `doctors.user_id`. |
| `PROVIDER_RABBITMQ_URL` | AMQP URL cho worker outbox. |
| `PROVIDER_CONTRACT_PATH` | Override đường dẫn OpenAPI khi đóng gói khác cấu trúc repo. |

JWT chứa `sub`, `iss`, `aud`, `iat`, `exp`, `jti`, `tokenUse` và `grants`, header có `kid`. User token có `tokenUse=access`, audience `medibook-api`. Service token có `tokenUse=service`, audience `provider-service`.

Mỗi grant gắn permission với scope, ví dụ `{ "permission": "doctor.schedule.manage.self", "scope": "SELF" }` hoặc `{ "permission": "doctor.assignment.manage", "scope": "BRANCH", "branchIds": ["UUID-v4"] }`. `ASSIGNED` dùng `doctorIds`. Quyền toàn hệ thống cần `GLOBAL` trên permission tương ứng.

Khi thay đổi trạng thái bệnh viện, cơ sở, chuyên khoa, phòng hoặc hủy lịch làm việc, gửi `reason`. Mutation thành công ghi actor, lý do, dữ liệu trước và sau vào audit. Bệnh viện và cơ sở còn phòng `ACTIVE` hoặc lịch tương lai đã công bố không thể chuyển sang `INACTIVE`.

Để tránh ghi đè bản cập nhật mới, gửi `X-Expected-Updated-At` bằng `updatedAt` đọc từ API khi cập nhật danh mục hoặc `X-Expected-Schedule-Version` bằng `scheduleVersion` đã đọc khi cập nhật, publish, hủy lịch. Giá trị cũ trả `409 STALE_RESOURCE_VERSION`. Thiếu header giữ hành vi cập nhật trực tiếp.

Adapter IAM gọi `GET /api/v1/identity/internal/users/{userId}` với service Bearer token, timeout 2 giây mỗi lần gọi và tối đa hai lần thử, nhận `{ data: { userId, status } }`. User phải tồn tại và `ACTIVE`. Đây là interface cần đội IAM cung cấp khi tích hợp.

Danh mục công khai trả tài nguyên `ACTIVE` với phân trang `page` từ 0 và `size`. Các route giá công khai lọc theo ngày hiệu lực được yêu cầu hoặc ngày hiện tại tại `Asia/Ho_Chi_Minh`. Quản trị viên có thể xem các trạng thái và kỳ giá theo scope được cấp.

Catalog hỗ trợ tìm tên hoặc mã cơ sở và dịch vụ. Cơ sở có bộ lọc tỉnh/thành và quận/huyện. Dịch vụ có thể khai báo `branchIds` khi tạo hoặc cập nhật. Dịch vụ toàn hệ thống dùng mảng rỗng. Giá có `branchId` tùy chọn khi tạo, với hiệu lực độc lập theo từng chi nhánh. Khi người dùng chọn chi nhánh, API ưu tiên giá riêng hiệu lực và dùng giá mặc định nếu chưa có giá riêng.

Tạo và cập nhật phân công yêu cầu nguồn lực đang hoạt động. Duyệt nghỉ trả `affectedScheduleIds` để bên gọi biết các lịch gốc bị hủy. Provider chuyển lịch ảnh hưởng và lịch thay thế sang Scheduling qua outbox.

## Worker và RabbitMQ

```powershell
$env:PROVIDER_BROKER_PASSWORD = [System.Net.NetworkCredential]::new(
    '', (Read-Host 'Mật khẩu RabbitMQ local' -AsSecureString)
).Password
docker compose -f compose.yaml -f compose.events.yaml up -d --wait
# Đặt PROVIDER_RABBITMQ_URL theo credentials môi trường.
npm run start:worker
```

Broker local nghe cổng `56739`, user `provider`. Worker phát persistent message lên topic exchange `clinic.events`, routing key `provider.doctor.schedule.changed.v1`. Scheduling cần bind durable queue `q.scheduling.doctor-schedule-changed` trước khi nghiệm thu.

Seed Provider ghi event `PUBLISHED` cho lịch mẫu trong cùng transaction. Khởi động consumer Scheduling và worker Provider để sinh slot từ các lịch đó.

Worker dùng lease 30 giây, publisher confirm 5 giây và xử lý return khi message thiếu route. Sau lần gửi đầu, worker thử lại sau 5 giây, 30 giây và 5 phút, giữ nguyên event ID. Nếu hết lượt, worker gửi event vào durable queue `dlq.provider.outbox`. Worker giữ bản ghi chờ chuyển DLQ nếu broker vẫn lỗi và ghi `dead_lettered_at` khi broker xác nhận. Log lỗi từng event có event ID, correlation ID và routing key. Bản ghi chưa xử lý quá 5 phút tạo log `OUTBOX_DELAYED`.

## Kiểm thử

```powershell
npm run check:contract
# Đặt PROVIDER_TEST_DB_URL là URL PostgreSQL có quyền tạo DB test riêng.
# Đặt PROVIDER_TEST_RABBITMQ_URL để chạy phần kiểm thử broker.
npm test
```

Để chạy thêm kiểm thử Provider → RabbitMQ → Scheduling, cài dependency và chạy `npm run build` trong `service/scheduling-service`. Sau đó đặt `PROVIDER_TEST_SCHEDULING=1` cùng hai URL kiểm thử rồi chạy lại `npm test` trong Provider. Suite tạo một database Scheduling riêng và dùng queue kiểm thử riêng cho consumer.

Suite tự tạo DB tên `provider_test_*` rồi xóa đúng DB đó sau khi chạy. Chạy bootstrap, seed hai lần, migration hai lần, HTTP qua NestJS và validate response với OpenAPI. Test có JWKS và IAM fixture riêng.

Suite kiểm tra success cho đủ 67 operation, xác thực trên mọi route protected, phạm vi SELF/BRANCH, DTO public, query lỗi, replay đồng thời, rollback, lịch chồng giờ, tách nghỉ một phần, availability và audit. Khi có RabbitMQ URL, kiểm tra confirm, thiếu route, connection lỗi, lease hết hạn và duplicate sau confirm. Test broker hiển thị skip nếu thiếu URL.

Kiểm thử PostgreSQL seed riêng:

```powershell
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U provider -d provider_db -f /opt/provider/tests/database-smoke.sql
```

## Ranh giới triển khai

Provider lưu nguồn lực và lịch làm việc. Scheduling lưu slot, reservation, sức chứa, lịch hẹn và hàng đợi. IAM lưu tài khoản và cấp JWT. Mỗi service có thể chọn stack riêng theo [ADR](../../docs/adr/0001-provider-service-runtime.md).

Provider đã có contract test cho IAM và kiểm thử publish với RabbitMQ thật. Nghiệm thu toàn hệ thống cần runtime Gateway/IAM/Scheduling của nhóm, đặc biệt consumer dedupe/reconciliation và xử lý lịch hẹn bị ảnh hưởng theo [Event Matrix](../../api-contract/event-matrix.md).
