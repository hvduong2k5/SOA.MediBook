# MediBook - Nền tảng y tế theo kiến trúc SOA

MediBook kết nối người bệnh với nhà cung cấp dịch vụ y tế: tìm bác sĩ, đặt lịch khám,
quản lý hồ sơ bệnh án và nhận nhắc hẹn. Repo được tổ chức theo hướng **contract-first**
cho API và **mock-first** cho frontend.

> Trạng thái: khung dự án theo hướng contract-first. Provider Service có ứng dụng nền NestJS, schema PostgreSQL và seed demo.

## 1. Mục tiêu

- Tách miền nghiệp vụ thành các service độc lập, mỗi service sở hữu dữ liệu riêng.
- Frontend có thể phát triển song song với backend nhờ mock và API contract.
- Mọi thay đổi API đều đi qua contract và ma trận hành vi (`matrix-api.md`).
- Không commit secret, dữ liệu bệnh nhân thật hoặc file build.

## 2. Kiến trúc tổng quan

```mermaid
flowchart TB
    WEB[Web App] -->|REST| GW[API Gateway]
    WEB -.->|khi WEB_USE_MOCK=true| MOCK[Mock data / Mock API]

    GW --> ID[identity-service]
    GW --> CS[consumer-service]
    GW --> PS[provider-service]
    GW --> SS[scheduling-service]
    GW --> CL[clinical-service]
    GW --> RM[reminder-service]

    SS -.->|appointment events| MQ[(Message Broker)]
    PS -.->|doctor schedule changes| MQ
    MQ -.-> SS
    CL -.->|clinical events| MQ
    ID -.->|identity events| MQ
    MQ -.-> RM
```

- **Đồng bộ:** client → API Gateway → service qua REST theo OpenAPI.
- **Bất đồng bộ:** các service publish/consume event qua message broker.
- **Xác thực:** Bearer JWT do `identity-service` phát hành, Gateway kiểm tra chữ ký.
- **Lỗi:** thống nhất theo RFC 9457 (`application/problem+json`).

## 3. Cấu trúc thư mục

```text
SOA.MediBook/
├── mock/                       # Mock data + mock API cho frontend
│   └── .gitkeep
├── web/                        # Thiết kế & triển khai giao diện frontend
│   └── .gitkeep
├── api-contract/
│   ├── api-contract.yaml       # Nguồn sự thật của API (OpenAPI 3.1)
│   └── matrix-api.md           # Ma trận hành vi/response của từng operation
├── service/
│   ├── api-gateway/
│   │   └── readme.md
│   ├── identity-service/
│   │   └── readme.md
│   ├── consumer-service/
│   │   └── readme.md
│   ├── provider-service/
│   │   └── readme.md
│   ├── scheduling-service/
│   │   └── readme.md
│   ├── clinical-service/
│   │   └── readme.md
│   └── reminder-service/
│       └── readme.md
├── .env.example                # Mẫu biến môi trường local
├── .gitignore
├── agent.md                    # Hướng dẫn cho AI coding agent
└── readme.md
```

## 4. Thành phần

| Thành phần | Trách nhiệm chính | API prefix (qua Gateway) | Tài liệu |
| --- | --- | --- | --- |
| `api-gateway` | Cửa ngõ duy nhất, routing, xác thực JWT, rate limit, CORS, tracing | Theo OpenAPI, `/health` | [readme](service/api-gateway/readme.md) |
| `identity-service` | Tài khoản, đăng nhập, token, vai trò, quyền | `/v1/identity/*` | [readme](service/identity-service/readme.md) |
| `consumer-service` | Hồ sơ người bệnh, người phụ thuộc, liên hệ | `/v1/consumers/*` | [readme](service/consumer-service/readme.md) |
| `provider-service` | Danh mục bệnh viện, hồ sơ bác sĩ, phân công và lịch làm việc | `/api/v1/provider/*` | [readme](service/provider-service/readme.md) |
| `scheduling-service` | Lịch trống, đặt/huỷ/đổi lịch hẹn | `/v1/availability/*`, `/v1/appointments/*` | [readme](service/scheduling-service/readme.md) |
| `clinical-service` | Buổi khám, bệnh án, ghi chú, đơn thuốc | `/v1/clinical/*` | [readme](service/clinical-service/readme.md) |
| `reminder-service` | Nhắc hẹn, thông báo đa kênh | `/v1/reminders/*` | [readme](service/reminder-service/readme.md) |
| `mock` | Dữ liệu giả lập và mock API cho frontend | - | `mock/` |
| `web` | Giao diện người dùng | - | `web/` |

## 5. Quy trình làm việc

1. **Thiết kế API:** cập nhật `api-contract/api-contract.yaml` và thêm dòng tương ứng
   vào `api-contract/matrix-api.md` trong cùng một PR.
2. **Thiết kế giao diện:** dựng UI từ mock trong `mock/`; mock phải khớp schema contract.
3. **Triển khai service:** đọc readme của service để nắm ranh giới trách nhiệm, dữ liệu
   sở hữu và event.
4. **Kiểm thử:** bổ sung test cho happy path, empty, validation, auth, conflict và lỗi
   server theo ma trận.

## 6. Quy ước chung

- **Ngôn ngữ:** tài liệu bằng tiếng Việt; tên biến, endpoint, field JSON bằng tiếng Anh.
- **API:** REST, version trong path (`/v1`), JSON `camelCase`.
- **Thời gian:** ISO 8601 UTC, ví dụ `2026-01-31T08:00:00Z`.
- **ID:** UUID v4.
- **Danh sách:** `page`, `pageSize`; response `{ items, page, pageSize, total }`.
- **Lỗi:** Problem Details + `code` ổn định + `traceId`.
- **Idempotency:** POST tạo giao dịch nhận `Idempotency-Key`.
- **Tracing:** `X-Correlation-Id` xuyên suốt client → gateway → service → event.
- **Secrets:** chỉ đặt trong `.env` hoặc secret manager, không commit.

## 7. Bắt đầu

```powershell
# 1. Tạo file môi trường local
Copy-Item .env.example .env

# 2. Đọc contract và ma trận API
#    api-contract/api-contract.yaml
#    api-contract/matrix-api.md
```

Để chạy ứng dụng NestJS, nạp seed và kiểm thử dữ liệu mẫu của Provider, xem
[README Provider Service](service/provider-service/readme.md). Mỗi service có thể chọn stack riêng và tích hợp qua các hợp đồng chung. [Quyết định về runtime Provider](docs/adr/0001-provider-service-runtime.md)

### RabbitMQ dùng chung cho local dev

Một broker RabbitMQ cho toàn bộ service, đúng khai báo trong
`api-contract/event-api.yaml` (exchange `clinic.events`, cổng AMQP `5672`):

```powershell
# 1. Dựng broker (đọc RABBITMQ_DEFAULT_USER/PASS, BROKER_PORT từ .env)
docker compose -f compose.broker.yaml up -d --wait

# 2. Kiểm tra nhanh: publish/consume thử một event qua management API
node scripts/broker-smoke.mjs
```

- Management UI: `http://localhost:15672` (đăng nhập bằng `RABBITMQ_DEFAULT_USER` / `RABBITMQ_DEFAULT_PASS` trong `.env`).
- Compose chỉ provision exchange durable (`clinic.events`, `clinic.realtime`, `reminder.retry.return`, `reminder.dlx`) từ `deploy/broker/definitions.json`. Queue do từng service tự khai báo khi khởi động với argument riêng — không khai báo queue trong compose để tránh `PRECONDITION_FAILED`.
- Chạy service với `.env` đã trỏ về `localhost:5672` là đủ; không cần sửa code. Smoke test cần Reminder đã chạy ít nhất một lần để queue `q.notification.patient-profile-created` tồn tại.
- Broker riêng trong `service/provider-service/compose.events.yaml` (cổng `56739`) và `service/reminder-service/docker-compose.yml` (cổng `5673`) chỉ dùng cho integration test isolated, không phải broker chung.
- Reset sạch: `docker compose -f compose.broker.yaml down -v` rồi `up -d --wait` lại.

## 8. Tài liệu

- [API contract](api-contract/api-contract.yaml)
- [Ma trận API](api-contract/matrix-api.md)
- [Hướng dẫn cho AI agent](agent.md)
- [Phạm vi demo](demo-scope.md) – Phân loại F001–F112 là MUST / SHOULD / OUT
