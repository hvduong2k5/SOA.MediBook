# Consumer Service

Consumer quản lý hồ sơ hành chính của bệnh nhân trong `consumer_db`: hồ sơ, liên hệ, địa chỉ, liên hệ khẩn cấp và audit. Có 18 operation HTTP dưới `/api/v1/patients`; operation thống kê thứ 19 `/api/v1/statistics/patients` (F098) đếm bệnh nhân theo `profileStatus`, phạm vi GLOBAL (chỉ vai trò ADMIN, quyền `patient.statistics.read`), lọc theo `from`/`to` trên `created_at`.

[OpenAPI](../../api-contract/api-contract.yaml) · [API Matrix](../../api-contract/matrix-api.md) · [ADR scope](../../docs/adr/ADR-001-consumer-assigned-branch-scope.md)

## Hợp đồng dữ liệu

- `POST /api/v1/patients` bắt buộc `firstName` và `lastName`. `patientCode` là tùy chọn: service sinh mã unique khi bỏ trống; mã đã cấp không được đổi sang giá trị khác qua PATCH.
- `userId` có thể bỏ trống hoặc là `null` cho bệnh nhân walk-in. Các field nullable của hồ sơ, địa chỉ, liên hệ khẩn cấp và audit được mô tả bằng union với `null` trong OpenAPI 3.1.
- Các POST/PATCH nhận `reason` tùy chọn, tối đa 500 ký tự. Service ghi lý do này vào audit; nếu không cung cấp thì dùng lý do mặc định của thao tác.
- Contact, address và emergency-contact lấy `patientId` từ URL. Body không chứa lại parent ID. PATCH contact không đổi `contactType`.
- Danh sách dùng `page` từ 0 và `size`, trả `{ data, meta }`. Runtime nhận thêm alias `pageSize` để tương thích client. Khi rỗng, `data=[]`, `meta.totalElements=0`.
- Audit có thể trả `beforeData=null` khi tạo và `afterData=null` khi xóa. Dữ liệu audit thuộc quyền `patient.audit.read` và scope được cấp.
- Lỗi dùng `application/problem+json`, có `code` và `traceId`; lỗi field có `message` theo schema và giữ `reason` để tương thích client cũ. Rate limit trả `Retry-After` và `X-RateLimit-*`.

Ví dụ tạo hồ sơ walk-in; mã bệnh nhân được service sinh:

```json
{
  "firstName": "An",
  "lastName": "Nguyễn",
  "userId": null,
  "reason": "Tạo hồ sơ mẫu tại quầy"
}
```

Gửi Bearer token có quyền/scope phù hợp và `Idempotency-Key` cho `createPatient`. Retry cùng principal, key và payload phát lại kết quả còn hiệu lực trong 48 giờ. Dữ liệu replay được mã hóa trong ứng dụng.

## Dữ liệu và tích hợp

Schema và migration chạy lại được nằm trong [consumer.sql](consumer.sql), seed giả trong [seed.sql](seed.sql). Consumer không lưu credential, bệnh án hoặc lịch hẹn và không truy cập database của service khác.

Scope SELF dựa vào liên kết `patients.user_id`. Scope ASSIGNED/BRANCH dùng resolver Scheduling theo [ADR](../../docs/adr/ADR-001-consumer-assigned-branch-scope.md); lỗi dependency không mở rộng quyền truy cập. Mutation ghi audit trong cùng transaction với thay đổi dữ liệu.

Outbox phát `consumer.patient.profile.created.v1` cho hồ sơ đã liên kết IAM, theo [AsyncAPI](../../api-contract/event-api.yaml). Walk-in chưa có `userId` không phát event thiếu định danh IAM. Publisher dùng RabbitMQ confirm và retry cùng event ID.

## Cấu hình

| Biến | Ý nghĩa |
| --- | --- |
| `CONSUMER_DB_URL` | PostgreSQL database riêng của Consumer. |
| `JWT_SIGNING_KEY`, `JWT_ISSUER`, `JWT_AUDIENCE` | Xác minh token truy cập theo cấu hình môi trường. |
| `IDEMPOTENCY_ENCRYPTION_KEY`, `IDEMPOTENCY_KEY_VERSION` | Khóa và phiên bản khóa mã hóa replay. |
| `SCHEDULING_SERVICE_URL` | Base URL cho resolver phạm vi bệnh nhân. |
| `ASSIGNMENT_HTTP_TIMEOUT_MS`, `ASSIGNMENT_CACHE_TTL_MS` | Timeout và TTL cache của resolver. |
| `RABBITMQ_URL`, `OUTBOX_WORKER_ENABLED` | Broker và bật/tắt vòng lặp publisher. |

## Kiểm thử

Dùng PostgreSQL 17 và RabbitMQ với database/broker kiểm thử riêng. Từ thư mục `service/consumer-service`, đặt các biến kết nối và khóa kiểm thử rồi chạy:

```sh
npm ci
psql "$CONSUMER_DB_URL" -X -v ON_ERROR_STOP=1 -f consumer.sql -f seed.sql -f test_consumer_db.sql
npm run build
npx tsc --noEmit -p tsconfig.json
npm run test:e2e
```

E2E dùng HTTP NestJS, PostgreSQL và RabbitMQ thật. Suite contract kiểm tra response theo OpenAPI cho đủ 19 operation đã triển khai, validate JSON body của các POST/PATCH, kiểm tra field nullable, mã tự sinh, lý do audit, body 204 và lỗi RFC 9457. Statistics (F098) được kiểm tra đếm theo trạng thái, khoảng trống trả `data=[]`, từ chối principal ngoài phạm vi GLOBAL và khoảng ngày ngược (422). Test khác kiểm tra scope, idempotency, TTL, mã hóa replay, outbox và PII-safe logging.

[Consumer CI](../../.github/workflows/consumer-ci.yml) tạo dependency kiểm thử riêng và chạy lại schema SQL, build, typecheck và E2E khi Consumer hoặc contract thay đổi.

## Đồng bộ giao diện và API

Khi tạo hồ sơ, có thể gửi kèm `phone` và `address`. Mỗi trường cần quyền tương ứng `patient.contact.manage.all` hoặc `patient.address.manage.all`. Giao dịch khởi tạo liên hệ và địa chỉ chính cùng bệnh nhân. Gửi lại cùng khóa idempotency không tạo bản ghi trùng. Danh sách chỉ trả hai trường khi có quyền tương ứng trong phạm vi truy cập.
