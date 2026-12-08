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
| `user_patient_profiles` | Map `user_id` to Consumer-owned `patient_id` | Identity owns the link, Consumer owns the patient record |
| `Role` / `Permission` | Vai trò và quyền | `consumer`, `provider`, `staff`, `admin` |
| `RefreshSession` | Refresh token hash, thời hạn, thiết bị | Xoay vòng, thu hồi được |
| `VerificationToken` | Token xác minh email/SMS | Một lần, có TTL |
| `AuditEvent` | Sự kiện bảo mật | Không chứa token/password |

## 4. API ownership

Public auth operations use `/api/v1/auth`; admin operations use `/api/v1/admin`. The Identity contract includes register, login, refresh, logout, current account, password change, account and role administration, permission listing, session administration, and identity audit search. Admin CRUD/RBAC, session administration, audit search, and reset-password operations are marked deferred for this demo sprint.

- JWKS: `GET /.well-known/jwks.json` (public; `kid`-based keys with cache and rotation support).
- Internal Gateway session check: `POST /api/v1/internal/auth/introspect` (requires bearer access token and service credential; keep private to the service network).

## 5. Event

Identity does not publish domain events in this sprint. Patient registration uses REST orchestration with Consumer Service as documented in the registration saga ADR. The service has no outbox table or publisher yet.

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
| `JWT_ISSUER` | Giá trị `iss` |
| `JWT_AUDIENCE` | Giá trị `aud` |
| `JWT_ACCESS_TOKEN_TTL` | Mặc định `15m` |
| `JWT_REFRESH_TOKEN_TTL` | Default `30d` |
| `JWT_SIGNING_PRIVATE_KEY` / `JWT_SIGNING_PUBLIC_KEY` | RS256 PEM key pair; private key stays in a secret manager outside local development |
| `JWT_KEY_ID` / `JWT_PREVIOUS_PUBLIC_KEYS_JSON` | Active `kid` and public keys retained during rotation |
| `IDENTITY_CONSUMER_SERVICE_TOKEN` | Shared service credential for Consumer profile creation and patient ID lookup |
| `IDENTITY_INTROSPECTION_TOKEN` | Shared service credential for Gateway session introspection |
| `IDEMPOTENCY_ENCRYPTION_KEY` | Base64 encoding of a random 32-byte AES-256-GCM key |
| `LOG_LEVEL` | Mức log |

## 9. Hợp đồng & kiểm thử

- Contract: [`api-contract.yaml`](../../api-contract/api-contract.yaml), tag `Identity`.
- Ma trận: [`matrix-api.md`](../../api-contract/matrix-api.md), mục 5.
- Realtime: [`realtime-contract.md`](../../api-contract/realtime-contract.md), permission `realtime.auth` cho token refresh.
- Registration consistency: [`0001-registration-saga.md`](../../docs/adr/0001-registration-saga.md); Identity calls Consumer Service synchronously with an idempotency key.
- Event contract: Identity currently publishes no events; registration uses the REST saga documented above.
- Phạm vi demo: [`demo-scope.md`](../../demo-scope.md), F002 Đăng nhập là MUST.

## Database bootstrap and migrations

- Fresh database: apply [`identity_access.sql`](./identity_access.sql).
- Existing seven-table database: apply [`migrations/001_complete_identity_schema.sql`](./migrations/001_complete_identity_schema.sql); it is repeatable and migrates refresh tokens into sessions.
- Then apply [`migrations/002_assigned_scope_ids.sql`](./migrations/002_assigned_scope_ids.sql) to support Provider-owned doctor IDs in ASSIGNED scope grants. Existing ASSIGNED grants without an ID remain fail-closed until replaced with a real doctor ID.
- Then apply [`migrations/003_patient_profile_identity.sql`](./migrations/003_patient_profile_identity.sql) to store the Consumer-owned patient ID linked to each Identity patient account. Existing patient accounts resolve their mapping from Consumer on the next login or refresh.
- Seed catalog: apply [`seeds/identity_roles_permissions.sql`](./seeds/identity_roles_permissions.sql).
- Demo scope assignments require real user IDs, a Provider-owned doctor ID, and a Provider-owned branch ID; use [`seeds/demo_role_scopes.template.sql`](./seeds/demo_role_scopes.template.sql).

## Auth service

The NestJS service implements the six demo auth operations: patient registration, login, refresh rotation, logout, current account, and password change. It uses Argon2id for passwords, opaque random refresh tokens stored as SHA-256 hashes, RS256 access tokens, `kid`-based JWKS, and the `identity_audit_logs` table. Forgot/reset password and admin RBAC endpoints remain deferred.

Run from this directory with `npm install`, then `npm run start:dev`. Copy `.env.example` to `.env`; configure a real RSA key pair, a 32-byte base64 `IDEMPOTENCY_ENCRYPTION_KEY`, a seeded Identity database, and the Consumer service token. Never commit populated secrets. Access tokens default to 15 minutes and refresh tokens to 30 days.

Registration reserves the user as `PENDING`, assigns the seeded PATIENT role and SELF scope, then calls Consumer with the same `Idempotency-Key` and `X-Correlation-Id`. It stores the returned Consumer `patientId` as the linked profile ID, then activates the account and issues tokens with that value in the `patientId` claim. Existing PATIENT/SELF accounts resolve and cache their Consumer profile ID on the next login or refresh. A missing or unavailable mapping fails closed with `503`; the same registration key can retry the pending registration.

## 10. Việc cần làm

- [ ] Chọn tech stack và scaffold.
- [ ] Chốt chính sách mật khẩu và MFA.
- [ ] Chốt mô hình role/permission (RBAC hay RBAC + resource policy).
- [x] Complete the repeatable database migration and role/permission seed.
- [ ] Xác định feature mới thuộc mức MUST / SHOULD / OUT theo demo-scope.md.
- [x] Add the demo scope template; provide real IDs when assigning scopes.
