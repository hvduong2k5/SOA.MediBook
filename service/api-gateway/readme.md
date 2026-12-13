# API Gateway

## Client rate limiting

The Gateway applies fixed-window limits to routed API requests. Requests with a verified JWT are bucketed by the token's `sub` claim; anonymous requests fall back to the client IP. The general default is 120 requests per 60 seconds (`GATEWAY_RATE_LIMIT_MAX_REQUESTS` / `GATEWAY_RATE_LIMIT_WINDOW_MS`).

Sensitive auth routes (`POST /api/v1/auth/login`, `POST /api/v1/auth/register`, `POST /api/v1/auth/refresh`) additionally pass through a stricter bucket (`GATEWAY_AUTH_RATE_LIMIT_MAX_REQUESTS` / `GATEWAY_AUTH_RATE_LIMIT_WINDOW_MS`, default 10 per 60 seconds).

Responses carry `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` (epoch seconds). A limit response is Problem Details (`application/problem+json`) with code `RATE_LIMITED`, plus `Retry-After`.

When the Gateway is behind a trusted reverse proxy, set `GATEWAY_TRUST_PROXY=true` to use the first `X-Forwarded-For` address. Leave it disabled when clients connect directly. Counters are held per Gateway process.

## CORS

Allowed origins come from `GATEWAY_CORS_ORIGINS` (comma-separated; default `http://localhost:5173,http://localhost:4173`). Only a matching `Origin` receives `Access-Control-Allow-Origin`. Preflight `OPTIONS` requests are terminated at the Gateway (204) before authentication/routing; a disallowed origin gets no `Access-Control-Allow-Origin` header. Requests without an `Origin` header are not treated as CORS requests.

## Health, readiness, and shutdown

- `GET /health` — shallow liveness (200 `{ "status": "ok" }`).
- `GET /ready` — shallow readiness (200 `{ "status": "ready" }`); returns 503 Problem Details while shutting down. It never calls downstream services.

On `SIGTERM`/`SIGINT` the Gateway stops accepting connections, closes the proxy, and waits for in-flight requests to drain up to `GATEWAY_SHUTDOWN_TIMEOUT_MS` (default 10000), then forces connections closed and exits. Startup, shutdown start/completion, and forced close are logged.

## Realtime (SSE) connection limit

Concurrent `GET /api/v1/realtime/stream` connections are capped by `GATEWAY_SSE_MAX_CONNECTIONS` (default 1000). Beyond the cap the Gateway returns 503 Problem Details (`SSE_CONNECTION_LIMIT_EXCEEDED`) with `Retry-After`. The slot is released when the response closes or finishes. SSE keeps `proxyTimeout: 0` and `X-Accel-Buffering: no`.

## Logging and security headers

Every response carries `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer`; `Strict-Transport-Security` is added only when `NODE_ENV=production`. `x-powered-by` stays disabled.

Requests are logged as structured JSON via `pino` (`GATEWAY_LOG_LEVEL`, default `info`) with `correlationId`, `method`, `path`, `status`, and `durationMs` only — never `Authorization`, tokens, bodies, or PII.

Client-supplied identity/internal headers are stripped before proxying: all `x-user-*`, `x-data-scopes`, `x-identity-service-token`, and any `x-internal-*`.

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
- Gateway xóa các header danh tính do client tự gửi trước khi proxy (`x-user-*`, `x-data-scopes`, `x-identity-service-token`, `x-internal-*`).
- Request thông thường có timeout proxy 10 giây. SSE `GET /api/v1/realtime/stream` không đặt timeout proxy và trả header `X-Accel-Buffering: no`, `Cache-Control: no-cache` để hỗ trợ stream liên tục.
- Lỗi downstream được trả về dưới dạng Problem Details với correlation ID.
- Mọi response lỗi do Gateway tự sinh dùng `application/problem+json` (issue #77).
- Không retry tự động khi upstream lỗi (issue #75): `http-proxy` đã pipe `IncomingMessage` single-use nên gọi lại `proxy.web` trên cùng request không an toàn; retry an toàn cần buffering request/custom agent. Gateway trả 503 Problem Details thay vì retry mù.
- Timeout/retry hiện tại: chỉ timeout 10s ở trên, không retry.

## Cấu hình

Các URL service có giá trị mặc định cho môi trường local; có thể ghi đè bằng biến môi trường. JWT bắt buộc cấu hình:

| Biến | Mô tả |
| --- | --- |
| `GATEWAY_PORT` | Cổng lắng nghe, mặc định `8080` |
| `GATEWAY_RATE_LIMIT_MAX_REQUESTS` | Requests per user `sub` (or client IP when anonymous) per window, default `120` |
| `GATEWAY_RATE_LIMIT_WINDOW_MS` | Rate limit window in milliseconds, default `60000` |
| `GATEWAY_AUTH_RATE_LIMIT_MAX_REQUESTS` | Stricter limit for `POST /api/v1/auth/login|register|refresh`, default `10` |
| `GATEWAY_AUTH_RATE_LIMIT_WINDOW_MS` | Auth rate limit window in milliseconds, default `60000` |
| `GATEWAY_CORS_ORIGINS` | Comma-separated CORS allowlist, default `http://localhost:5173,http://localhost:4173` |
| `GATEWAY_SSE_MAX_CONNECTIONS` | Max concurrent `/api/v1/realtime/stream` connections (`0` rejects all), default `1000` |
| `GATEWAY_SHUTDOWN_TIMEOUT_MS` | Graceful-shutdown drain budget before forcing close, default `10000` |
| `GATEWAY_LOG_LEVEL` | `pino` level, default `info` |
| `GATEWAY_TRUST_PROXY` | Set `true` only behind a trusted proxy to read `X-Forwarded-For` |
| `JWT_JWKS_COOLDOWN_MS` | JWKS refresh cooldown in milliseconds, default `5000` |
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
