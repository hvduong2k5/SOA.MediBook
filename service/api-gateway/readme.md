# API Gateway

## Client rate limiting

The Gateway applies a fixed-window limit to routed API requests per client address. The default is 120 requests per 60 seconds. Configure it with `GATEWAY_RATE_LIMIT_MAX_REQUESTS` and `GATEWAY_RATE_LIMIT_WINDOW_MS`. A limit response is Problem Details with code `RATE_LIMITED`, `Retry-After`, and `RateLimit-*` headers.

When the Gateway is behind a trusted reverse proxy, set `GATEWAY_TRUST_PROXY=true` to use the first `X-Forwarded-For` address. Leave it disabled when clients connect directly. Counters are held per Gateway process.

API Gateway là điểm vào HTTP cho các service MediBook. Gateway định tuyến theo `api-contract/api-contract.yaml`, kiểm tra JWT cho route cần xác thực, kiểm tra trạng thái session với Identity và chuyển tiếp correlation ID.

## Định tuyến

| Nhóm endpoint | Service đích |
| --- | --- |
| `/api/v1/auth`, `/api/v1/admin/{users,roles,permissions,data-scopes,sessions,identity-audit-logs}`, `/.well-known/jwks.json` | Identity |
| `/api/v1/patients`, `/api/v1/statistics/patients` | Consumer |
| `/api/v1/provider` | Provider |

Các endpoint đánh dấu `x-internal-only` trong contract (ví dụ introspect của Identity và tra cứu tài khoản nội bộ) không được định tuyến qua Gateway công khai; service gọi trực tiếp theo URL nội bộ.
| `/api/v1/appointments`, `/api/v1/affected-appointments`, `/api/v1/slots`, `/api/v1/slot-reservations`, `/api/v1/queue-tickets`, `/api/v1/check-ins`, `/api/v1/walk-ins`, `/api/v1/queue-transfer-histories`, `/api/v1/statistics` (trừ thống kê Consumer và Clinical) | Scheduling |
| `/api/v1/clinical`, `/api/v1/statistics/clinical` | Clinical |
| `/api/v1/notifications`, `/api/v1/notification-preferences`, `/api/v1/admin/reminder`, `/api/v1/admin/notification-*`, `/api/v1/realtime` | Reminder & Notification |

Mọi path công khai trong OpenAPI contract được kiểm tra có route tương ứng trong test Gateway. Các route có cùng tiền tố được so khớp theo ranh giới segment để tránh nhận nhầm những path gần giống.

## Xác thực và proxy

- JWKS, đăng ký, đăng nhập, refresh, danh mục Provider công khai và tra cứu slot còn trống được mở theo cấu hình trong `src/main.ts`.
- Route còn lại yêu cầu Bearer JWT hợp lệ theo issuer, audience và JWKS đã cấu hình; Gateway kiểm tra session còn hiệu lực qua endpoint nội bộ của Identity.
- Gateway xóa các header danh tính do client tự gửi trước khi proxy.
- Request thông thường có timeout proxy 10 giây. SSE `GET /api/v1/realtime/stream` không đặt timeout proxy và trả header `X-Accel-Buffering: no`, `Cache-Control: no-cache` để hỗ trợ stream liên tục.
- Lỗi downstream được trả về dưới dạng Problem Details với correlation ID.

## Cấu hình

Các URL service có giá trị mặc định cho môi trường local; có thể ghi đè bằng biến môi trường. JWT bắt buộc cấu hình:

| Biến | Mô tả |
| --- | --- |
| `GATEWAY_PORT` | Cổng lắng nghe, mặc định `8080` |
| `GATEWAY_RATE_LIMIT_MAX_REQUESTS` | Requests per client per window, default `120` |
| `GATEWAY_RATE_LIMIT_WINDOW_MS` | Rate limit window in milliseconds, default `60000` |
| `GATEWAY_TRUST_PROXY` | Set `true` only behind a trusted proxy to read `X-Forwarded-For` |
| `IDENTITY_SERVICE_URL` | URL Identity, mặc định `http://localhost:8081` |
| `CONSUMER_SERVICE_URL` | URL Consumer, mặc định `http://localhost:8082` |
| `PROVIDER_SERVICE_URL` | URL Provider, mặc định `http://localhost:8083` |
| `SCHEDULING_SERVICE_URL` | URL Scheduling, mặc định `http://localhost:8084` |
| `CLINICAL_SERVICE_URL` | URL Clinical, mặc định `http://localhost:8085` |
| `REMINDER_SERVICE_URL` | URL Reminder, mặc định `http://localhost:8086` |
| `JWT_ISSUER` | Issuer mong đợi trong JWT |
| `JWT_AUDIENCE` | Audience mong đợi trong JWT |
| `JWT_JWKS_URL` | URL JWKS của Identity; phải dùng HTTPS trong production |
| `IDENTITY_INTROSPECTION_TOKEN` | Token nội bộ dùng để kiểm tra session tại Identity |

Mẫu biến môi trường nằm trong [`.env.example`](.env.example).

## Chạy và kiểm tra

```bash
npm ci
npm run build
npm test
```

Workflow `gateway-ci.yml` chạy build và test khi Gateway hoặc API contract thay đổi.
