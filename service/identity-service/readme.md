# identity-service

> Trạng thái: Auth core đang được triển khai trong PR của issue #6.
> Vai trò: quản lý danh tính, xác thực và phân quyền
> API prefix: `/api/v1/auth`; admin API prefix: `/api/v1/admin`

## 1. Trách nhiệm

- Đăng ký, đăng nhập, đăng xuất, refresh token.
- Quản lý tài khoản, trạng thái tài khoản, vai trò và quyền.
- Phát hành access token (JWT) ngắn hạn và refresh token xoay vòng.
- Publish JWKS at `/.well-known/jwks.json` for API Gateway and downstream token verification; support cache and key rotation.
- Audit các sự kiện đăng nhập/đổi mật khẩu/khoá tài khoản.

## 2. Không thuộc trách nhiệm

- Không lưu hồ sơ người bệnh (thuộc `consumer-service`).
- Không lưu hồ sơ bác sĩ/cơ sở (thuộc `provider-service`).
- Không chứa dữ liệu bệnh án (thuộc `clinical-service`).

## 3. Dữ liệu sở hữu

| Entity | Mô tả | Ghi chú |
| --- | --- | --- |
| `User` | Tài khoản: email, phone, password hash, status | Không chứa hồ sơ y tế |
| `user_patient_profiles` | Bảng ánh xạ giữa Identity `user_id` và Consumer-owned `patient_id` | Được cập nhật từ `consumer.patient.profile.created.v1`; Identity chỉ đọc mapping khi phát token và trả `/auth/me` |
| `Role` / `Permission` | Vai trò và quyền | `consumer`, `provider`, `staff`, `admin` |
| `RefreshSession` | Refresh token hash, thời hạn, thiết bị | Xoay vòng, thu hồi được |
| `VerificationToken` | Token xác minh email/SMS | Một lần, có TTL |
| `AuditEvent` | Sự kiện bảo mật | Không chứa token/password |

## 4. API ownership

Các API xác thực công khai dùng `/api/v1/auth`; API quản trị dùng `/api/v1/admin`. Hợp đồng Identity gồm đăng ký, đăng nhập, làm mới token, đăng xuất, xem tài khoản hiện tại, đổi mật khẩu, quản trị tài khoản và vai trò, tra cứu quyền, quản trị phiên đăng nhập và tìm kiếm nhật ký Identity. Admin user, role, permission, session, data-scope, and audit APIs are implemented with GLOBAL-scope authorization. Forgot/reset password remains deferred. `listUsers`/`getUser` trả thêm `dataScopes[]` ({roleCode, scopeType, scopeId}) từ `user_role_scopes` để Admin UI hiển thị phạm vi hiện tại (doctorId với ASSIGNED, branchId với BRANCH).

- JWKS: `GET /.well-known/jwks.json` (public; `kid`-based keys with cache and rotation support).
- Internal Gateway session check: `POST /api/v1/internal/auth/introspect` (requires bearer access token and service credential; keep private to the service network).

## 5. Event

Identity tiêu thụ `consumer.patient.profile.created.v1` qua durable queue `q.identity.patient-profile-created`; event là nguồn duy nhất cập nhật `user_patient_profiles` và việc xử lý idempotent. Lỗi tạm thời được RabbitMQ chuyển qua DLX để retry sau 5 giây, 30 giây và 5 phút; nếu vẫn lỗi sau lần retry cuối, message vào DLQ. Register vẫn gọi Consumer đồng bộ để tạo hồ sơ, nhưng Identity chỉ lấy `patientId` từ mapping nội bộ sau khi event được xử lý. Login, refresh và `/auth/me` chỉ đọc mapping nội bộ, không gọi Consumer. Trong thời gian chờ event, token không có quyền SELF cho hồ sơ bệnh nhân.

Khi nâng cấp RabbitMQ đã chạy consumer phiên bản cũ, cần tạm dừng luồng event, xử lý hết message đang chờ rồi tạo lại queue chính và ba retry queue để áp dụng DLX arguments mới. RabbitMQ không cho đổi arguments của durable queue bằng cách khai báo lại; chỉ restart Identity trên broker cũ sẽ khiến topology setup thất bại. CI dùng broker mới nên không thay thế bước migration này.

## 6. Phụ thuộc

- Database riêng của service.
- Secret manager cho khoá ký JWT.
- Email/SMS provider cho xác minh và reset mật khẩu (qua adapter, có thể là `reminder-service`).

## 7. Bảo mật

- Hash mật khẩu bằng Argon2id (hoặc bcrypt cost đủ cao), không bao giờ log mật khẩu.
- Access token TTL ngắn (mặc định 15 phút); refresh token TTL 7 ngày, xoay vòng mỗi lần dùng.
- Phát hiện refresh token reuse: thu hồi toàn bộ session của user, trả `401`/`409` theo contract.
- Login sai trả thông báo chung, không tiết lộ email có tồn tại hay không.
- Rate limit login chặt (mặc định 5 request/phút/IP), có thể thêm captcha/lockout tạm thời.
- Không đưa `passwordHash` hoặc token vào log/tracing.

## 8. Cấu hình

| Biến môi trường | Mô tả |
| --- | --- |
| `IDENTITY_DB_URL` | Connection string database riêng |
| `IDENTITY_RABBITMQ_URL` | RabbitMQ connection string để nhận event Consumer |
| `IDENTITY_RABBITMQ_ENABLED` | Đặt `false` để tắt consumer event |
| `IDENTITY_RABBITMQ_PREFETCH` | Số message consumer nhận trước khi ACK; mặc định `1` |
| `JWT_ISSUER` | Giá trị `iss` |
| `JWT_AUDIENCE` | Giá trị `aud` |
| `JWT_ACCESS_TOKEN_TTL` | Mặc định `15m` |
| `JWT_REFRESH_TOKEN_TTL` | Default `30d` |
| `JWT_SIGNING_PRIVATE_KEY` / `JWT_SIGNING_PUBLIC_KEY` | RS256 PEM key pair; private key stays in a secret manager outside local development |
| `JWT_KEY_ID` / `JWT_PREVIOUS_PUBLIC_KEYS_JSON` | Active `kid` and public keys retained during rotation |
| `IDENTITY_CONSUMER_SERVICE_TOKEN` | RS256 service JWT (permission `patient.create`) signed with `JWT_SIGNING_PRIVATE_KEY`, used to call Consumer profile creation during registration; mint with `npm run token:service` |
| `IDENTITY_INTROSPECTION_TOKEN` | Shared service credential for Gateway session introspection |
| `IDEMPOTENCY_ENCRYPTION_KEY` | Base64 encoding of a random 32-byte AES-256-GCM key |
| `LOG_LEVEL` | Mức log |

### Sinh `IDENTITY_CONSUMER_SERVICE_TOKEN`

Consumer xác thực Bearer bằng JWT (JWKS) và yêu cầu quyền `patient.create`, nên token tĩnh sẽ luôn bị từ chối (401) và đăng ký bệnh nhân trả 503 `CONSUMER_UNAVAILABLE`. Sinh token từ thư mục service này (cần khoá riêng RS256 khớp `JWT_SIGNING_PUBLIC_KEY` đã cấu hình):

```bash
JWT_SIGNING_PRIVATE_KEY_FILE=/path/to/id-private.pem npm run token:service
# IDENTITY_CONSUMER_SERVICE_TOKEN=eyJ...
```

Mặc định token có `sub=service:identity`, `clientId=identity-service`, permissions `patient.create`, hạn 30 ngày; tuỳ chỉnh bằng `--permissions`, `--expiry-days`, `--subject`, `--client-id`, `--env-name` (xem header của `scripts/generate-service-token.mjs`). Dán dòng output vào `.env` (không commit token thật) và khởi động lại identity-service.

## 9. Hợp đồng & kiểm thử

- Contract: [`api-contract.yaml`](../../api-contract/api-contract.yaml), tag `Identity`.
- Ma trận: [`matrix-api.md`](../../api-contract/matrix-api.md), mục 5.
- CI runs typecheck, build, unit tests, schema migration/constraint integration tests, auth-flow tests, and RabbitMQ topology/DLX tests using temporary PostgreSQL and RabbitMQ services.
- Realtime: [`realtime-contract.md`](../../api-contract/realtime-contract.md), permission `realtime.auth` cho token refresh.
- Tính nhất quán khi đăng ký: [`0001-registration-saga.md`](../../docs/adr/0001-registration-saga.md); Identity gọi Consumer Service đồng bộ kèm idempotency key.
- Hợp đồng event: Identity tiêu thụ `consumer.patient.profile.created.v1` để cập nhật mapping; Identity hiện không phát event. Đăng ký vẫn dùng REST saga đã nêu ở trên.
- Phạm vi demo: [`demo-scope.md`](../../demo-scope.md), F002 Đăng nhập là MUST.

## Database bootstrap and migrations

- Fresh database: apply [`identity_access.sql`](./identity_access.sql).
- Existing seven-table database: apply [`migrations/001_complete_identity_schema.sql`](./migrations/001_complete_identity_schema.sql); it is repeatable and migrates refresh tokens into sessions.
- Then apply [`migrations/002_assigned_scope_ids.sql`](./migrations/002_assigned_scope_ids.sql) to support Provider-owned doctor IDs in ASSIGNED scope grants. Existing ASSIGNED grants without an ID remain fail-closed until replaced with a real doctor ID.
- Then apply [`migrations/003_patient_profile_identity.sql`](./migrations/003_patient_profile_identity.sql) on upgraded databases to create the account-to-profile mapping used by `/auth/me` and SELF tokens.
- Apply [`migrations/004_processed_events.sql`](./migrations/004_processed_events.sql) after database bootstrap on fresh and upgraded databases to enable event idempotency.
- Seed catalog: apply [`seeds/identity_roles_permissions.sql`](./seeds/identity_roles_permissions.sql).
- Demo scope assignments require real user IDs, a Provider-owned doctor ID, and a Provider-owned branch ID; use [`seeds/demo_role_scopes.template.sql`](./seeds/demo_role_scopes.template.sql).

## Auth service

The NestJS service implements the six demo auth operations: patient registration, login, refresh rotation, logout, current account, and password change. It uses Argon2id for passwords, opaque random refresh tokens stored as SHA-256 hashes, RS256 access tokens, `kid`-based JWKS, and the `identity_audit_logs` table. Admin user/role/permission/session/scope/audit endpoints require GLOBAL-scoped grants and audit mutations. Forgot/reset password remains deferred.

Run from this directory with `npm install`, then `npm run start:dev`. Copy `.env.example` to `.env`; configure a real RSA key pair, a 32-byte base64 `IDEMPOTENCY_ENCRYPTION_KEY`, a seeded Identity database, and the Consumer service token. Never commit populated secrets. Access tokens default to 15 minutes and refresh tokens to 30 days.

Registration reserves the user as `PENDING`, assigns the seeded PATIENT role and SELF scope, then calls Consumer with the same `Idempotency-Key` and `X-Correlation-Id`. Identity validates the Consumer response but does not write the returned `patientId` to its local mapping. Consumer remains the source of truth and publishes `consumer.patient.profile.created.v1`; only that event updates the mapping idempotently. Login, refresh, and `/auth/me` read only the local mapping. Until the event projection arrives, the token omits `patientId` and unlinked patient grants are removed; Consumer patient-resource access returns a controlled `403` meanwhile.

## 10. Việc cần làm

- [ ] Chọn tech stack và scaffold.
- [ ] Chốt chính sách mật khẩu và MFA.
- [ ] Chốt mô hình role/permission (RBAC hay RBAC + resource policy).
- [x] Complete the repeatable database migration and role/permission seed.
- [ ] Xác định feature mới thuộc mức MUST / SHOULD / OUT theo demo-scope.md.
- [x] Add the demo scope template; provide real IDs when assigning scopes.
