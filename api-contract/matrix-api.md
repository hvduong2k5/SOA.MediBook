# API Matrix – Clinic Appointment & Real-time Queue Management

**Base URL:** API Gateway (`http://localhost:8080`)  
**Contract:** [`api-contract.yaml`](./api-contract.yaml) – OpenAPI 3.1.0  
**Persistence source:** 6 PostgreSQL schema files under `clinic_6_services_db/sql/`.  
**API Gateway:** thành phần độc lập; không sở hữu database và không được tính là một trong 6 Microservices.

## 1. Quy ước chung

- Protected operation dùng `Authorization: Bearer <accessToken>`; internal worker route dùng service JWT riêng. Public routes được đánh dấu `security: []`.
- Mỗi operation khai báo `x-owner-service`, `x-required-permissions` hoặc `x-any-of-permissions`, `x-data-scope`, `x-idempotency-required` trong OpenAPI. `x-any-of-permissions` yêu cầu ít nhất một quyền trong danh sách.
- Quyền được đánh giá bằng **permission + data scope**, không chỉ dựa vào role. Ví dụ Patient chỉ đọc resource của chính mình; Doctor chỉ thao tác lượt được phân công; Receptionist theo branch; Admin chỉ có quyền toàn cục khi được cấp.
- `200` cho danh sách rỗng phải trả `data: []` và `meta.totalElements: 0`; đây không phải lỗi `404`.
- `404` dùng khi resource ID không tồn tại hoặc không được phép tiết lộ.
- `400` dùng cho cú pháp/query/path không hợp lệ; `422` dùng cho field validation và business rule.
- `409` dùng cho unique conflict, slot hết chỗ, idempotency conflict hoặc chuyển trạng thái không hợp lệ.
- Các operation đều có `429` khi vượt rate limit và `500/503` khi lỗi nội bộ/dependency.
- Với `DELETE`, success là `204 No Content`; không trả body.
- Với các operation Provider yêu cầu idempotency, `Idempotency-Key` là header bắt buộc. Cùng principal, operation, key và payload trả kết quả ban đầu. Payload khác trả `409 IDEMPOTENCY_KEY_REUSED`.
- `getProviderAvailability` trả mảng trực tiếp. Khi nguồn lực rỗng, response là `200 []`.
- Thay đổi `status` của bệnh viện, cơ sở, chuyên khoa hoặc phòng và hủy lịch làm việc cần `reason`. Thiếu lý do hợp lệ trả `422`. Audit mutation ghi actor, lý do, trước và sau.
- PATCH cập nhật và đổi trạng thái bệnh viện, cơ sở, chuyên khoa, phòng hỗ trợ `X-Expected-Updated-At`. Các PATCH Provider khác không hỗ trợ header này. PATCH, publish và cancel lịch làm việc hỗ trợ `X-Expected-Schedule-Version`. Nếu gửi giá trị cũ, trả `409 STALE_RESOURCE_VERSION`; header sai định dạng trả `400`.
- Chuyển bệnh viện hoặc cơ sở sang `INACTIVE` khi còn phòng `ACTIVE` hoặc lịch tương lai đã công bố trả `409`.
- Provider giữ kết quả theo `Idempotency-Key` trong 48 giờ cho operation có `x-idempotency-required: true`. DTO bác sĩ công khai không chứa chứng chỉ hành nghề.
- Tạo hoặc cập nhật phân công trả `409` nếu khoảng hiệu lực chồng lấn trong cùng bộ bác sĩ, chi nhánh và phòng. Các phân công không chỉ định phòng được so với nhau.
- Tạo hoặc cập nhật giá trả `409` nếu khoảng hiệu lực chồng lấn trong cùng dịch vụ, kể cả khi khác tiền tệ. Xóa giá trả `409` nếu ngày bắt đầu bằng hoặc trước ngày hiện tại theo `Asia/Ho_Chi_Minh`. Khoảng hiệu lực của phân công và giá tính cả ngày kết thúc, bỏ trống ngày kết thúc nghĩa là vô thời hạn.
- Thay đổi `status` của bệnh viện, cơ sở, chuyên khoa hoặc phòng và hủy lịch làm việc cần `reason`. Thiếu lý do hợp lệ trả `422`. Audit mutation ghi actor, lý do, trước và sau.
- Các PATCH danh mục hỗ trợ `X-Expected-Updated-At`. PATCH, publish và cancel lịch làm việc hỗ trợ `X-Expected-Schedule-Version`. Nếu gửi giá trị cũ, trả `409 STALE_RESOURCE_VERSION`.
- Chuyển bệnh viện hoặc cơ sở sang `INACTIVE` khi còn phòng `ACTIVE` hoặc lịch tương lai đã công bố trả `409`.
- Provider giữ kết quả theo `Idempotency-Key` trong 48 giờ cho operation có `x-idempotency-required: true`. DTO bác sĩ công khai không chứa chứng chỉ hành nghề.
- Danh mục công khai trả bản ghi `ACTIVE`. Chi tiết bản ghi ngừng hoạt động trả `404`. Quản trị viên đọc theo quyền và scope.
- Hospital, specialty và medical service là nguồn lực toàn hệ thống: private view và mutation cần `catalog.manage` với scope `GLOBAL`. Token BRANCH đọc các nguồn lực này theo public view như Guest, không bị trả danh sách rỗng vì thiếu scope toàn hệ thống; không được đọc INACTIVE hoặc `branchIds` quản trị. Các nguồn lực có phạm vi chi nhánh/bác sĩ tiếp tục áp dụng scope tương ứng.
- Khi đọc giá công khai, dùng ngày `effectiveOn` hoặc ngày hiện tại theo `Asia/Ho_Chi_Minh`. Chi tiết giá ngoài thời hạn trả `404`.
- `listBranches` lọc theo `keyword`, `province` và `district`. `listMedicalServices` lọc theo `keyword` và `branchId`. Dịch vụ không khai báo `branchIds` áp dụng toàn hệ thống.
- Với `branchId`, danh sách giá công khai ưu tiên giá của chi nhánh đang hiệu lực và dùng giá mặc định khi không có giá riêng. Mỗi dịch vụ có khoảng hiệu lực riêng cho giá mặc định và cho từng chi nhánh. Quản trị viên lọc giá đúng chi nhánh, trong scope được cấp.
- Phân công chỉ dùng bác sĩ, chi nhánh, chuyên khoa và phòng đang hoạt động. Duyệt nghỉ trả danh sách lịch bị ảnh hưởng qua `affectedScheduleIds`. Thay đổi ngày nghỉ xung đột với lịch tương lai đã công bố trả `409`.

### Hợp đồng dữ liệu Consumer

- `createPatient` chỉ bắt buộc `firstName` và `lastName`; service sinh `patientCode` unique khi caller không cung cấp mã. ID bệnh nhân của contact/address/emergency-contact lấy từ path, không lặp trong body.
- Các POST/PATCH Consumer hỗ trợ `reason` tùy chọn, tối đa 500 ký tự, để ghi audit. Field nullable của hồ sơ, địa chỉ, liên hệ khẩn cấp và audit nhận/trả `null` theo schema; snapshot trước thao tác tạo và sau thao tác xóa có thể là `null`.

## 2. Ma trận API

Ký hiệu: `✓` = mã lỗi có thể xảy ra khi điều kiện tương ứng xuất hiện; `—` = không áp dụng. 401 = thiếu/sai token; 403 = thiếu quyền/scope; 404 = không tìm thấy; 409 = xung đột dữ liệu/trạng thái; 429 = rate limit; 500/503 = lỗi nội bộ hoặc dependency. Cột Empty ghi rõ danh sách rỗng hoặc resource không tồn tại.

| Operation | Service | Permission | Scope | Success | Empty | Invalid 400/422 | 401 | 403 | 404 | 409 | 429 | Server 500/503 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `POST /api/v1/auth/register`<br>`registerPatient` | Identity & Access Service | PUBLIC | PUBLIC | 201 | — | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/auth/login`<br>`login` | Identity & Access Service | PUBLIC | PUBLIC | 200 | — | 400, 422 | ✓ | ✓ | — | — | ✓ | ✓ |
| `POST /api/v1/auth/refresh`<br>`refreshSession` | Identity & Access Service | PUBLIC | PUBLIC | 200 | — | 400, 422 | ✓ | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/auth/logout`<br>`logout` | Identity & Access Service | `account.self.update` | SELF | 200 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/auth/forgot-password`<br>`forgotPassword` | Identity & Access Service | PUBLIC | PUBLIC | 202 | — | 400, 422 | — | — | — | — | ✓ | ✓ |
| `POST /api/v1/auth/reset-password`<br>`resetPassword` | Identity & Access Service | PUBLIC | PUBLIC | 200 | — | 400, 422 | ✓ | — | — | ✓ | ✓ | ✓ |
| `GET /api/v1/auth/me`<br>`getCurrentAccount` | Identity & Access Service | `account.self.read` | SELF | 200 | 401 nếu không có principal | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `PATCH /api/v1/auth/me/password`<br>`changeOwnPassword` | Identity & Access Service | `account.self.update` | SELF | 200 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/users`<br>`listUsers` | Identity & Access Service | `account.manage` | GLOBAL | 200 | 200 data=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/admin/users`<br>`createUser` | Identity & Access Service | `account.manage` | GLOBAL | 201 | — | 400, 422, 409 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/users/{userId}`<br>`getUser` | Identity & Access Service | `account.manage` | GLOBAL | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/admin/users/{userId}`<br>`updateUser` | Identity & Access Service | `account.manage` | GLOBAL | 200 | 404 resource not found | 400, 422, 409 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/admin/users/{userId}/status`<br>`setUserStatus` | Identity & Access Service | `account.manage` | GLOBAL | 200 | 404 user not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/roles`<br>`listRoles` | Identity & Access Service | `role.manage` | GLOBAL | 200 | 200 data=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/admin/roles`<br>`createRole` | Identity & Access Service | `role.manage` | GLOBAL | 201 | — | 400, 422, 409 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/roles/{roleId}`<br>`getRole` | Identity & Access Service | `role.manage` | GLOBAL | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/admin/roles/{roleId}`<br>`updateRole` | Identity & Access Service | `role.manage` | GLOBAL | 200 | 404 resource not found | 400, 422, 409 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/users/{userId}/sessions`<br>`listUserSessions` | Identity & Access Service | `account.manage` | GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/admin/sessions/{sessionId}`<br>`revokeSession` | Identity & Access Service | `account.manage` | GLOBAL | 204 | 404 session not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/identity-audit-logs`<br>`listIdentityAuditLogs` | Identity & Access Service | `audit.identity.read` | GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/permissions`<br>`listPermissions` | Identity & Access Service | `permission.read` | GLOBAL | 200 | 200 `data=[]` | 400, 422 | ✓ | ✓ | ✓ | — | ✓ | ✓ |
| `PUT /api/v1/admin/roles/{roleId}/permissions`<br>`replaceRolePermissions` | Identity & Access Service | `role.manage` | GLOBAL | 200 | — | 400, 422 | ✓ | ✓ | ✓ | — | ✓ | ✓ |
| `PUT /api/v1/admin/users/{userId}/roles`<br>`replaceUserRoles` | Identity & Access Service | ALL: `account.manage`, `role.manage` | GLOBAL | 200 | — | 400, 422 | ✓ | ✓ | ✓ | — | ✓ | ✓ |
| `GET /api/v1/admin/data-scopes`<br>`listDataScopes` | Identity & Access Service | `permission.read` | GLOBAL | 200 | 200 data=[] | 400 | ✓ | ✓ | — | — | ✓ | ✓ |
| `PUT /api/v1/admin/users/{userId}/data-scopes`<br>`replaceUserDataScopes` | Identity & Access Service | ALL: `account.manage`, `role.manage` | GLOBAL | 200 | — | 400, 404, 409, 422 | ✓ | ✓ | ✓ | — | ✓ | ✓ |
| `GET /.well-known/jwks.json`<br>`getIdentityJwks` | Identity & Access Service | PUBLIC | PUBLIC | 200 | — | — | — | — | — | — | — | 503 |
| `POST /api/v1/internal/auth/introspect`<br>`introspectIdentitySession` | Identity & Access Service | Internal service credential + bearer token | SERVICE_IDENTITY | 200 | — | — | ✓ | — | — | — | — | 503 |
| `GET /api/v1/internal/doctors/{doctorId}/account`<br>`getDoctorAccountIdentity` | Provider / Resource Service | Internal bearer token | SERVICE_PROVIDER_LOOKUP | 200 | 200 `data.userId=null` nếu chưa liên kết | — | ✓ | — | ✓ | — | — | ✓ |
| `GET /api/v1/internal/scope/patients`<br>`getScopedPatientIds` | Scheduling & Queue Service | Internal only (no end-user token) | SERVICE_SCHEDULING_SCOPE | 200 | 200 `patientIds=[]` khi ngoài scope | 400 | — | — | — | — | — | ✓ |
| `GET /api/v1/internal/queue-tickets/{queueTicketId}`<br>`getInternalQueueTicket` | Scheduling & Queue Service | Internal only (no end-user token) | SERVICE_SCHEDULING_LOOKUP | 200 | — | — | — | — | ✓ | — | — | ✓ |
| `GET /api/v1/identity/internal/users/{userId}`<br>`getInternalIdentityUser` | Identity & Access Service | Internal bearer token | SERVICE_IDENTITY | 200 | — | — | ✓ | — | ✓ | — | — | ✓ |
| `GET /api/v1/patients`<br>`listPatients` | Consumer Service | ANY: `patient.read.assigned`, `patient.read.all` | REQUIRED (BRANCH: `branchId` tùy chọn chỉ thu hẹp trong phạm vi đã cấp; receptionist truyền `branchId` ngoài `branchIds` của principal → 403 `DATA_SCOPE_FORBIDDEN`) | 200 | 200 `data=[]`, `meta.totalElements=0` (kể cả khi lọc `branchId`/`keyword` không khớp) | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/patients`<br>`createPatient` | Consumer Service | `patient.create` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/patients/{patientId}`<br>`getPatient` | Consumer Service | ANY: `patient.read.self`, `patient.read.assigned`, `patient.read.all` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/patients/{patientId}`<br>`updatePatient` | Consumer Service | ANY: `patient.update.self`, `patient.update.all` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/patients/me`<br>`getMyPatientProfile` | Consumer Service | `patient.read.self` | SELF | 200 | 404 chưa có hồ sơ Patient liên kết | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/patients/{patientId}/contacts`<br>`listPatientContacts` | Consumer Service | ANY: `patient.contact.manage.self`, `patient.contact.manage.all` | SELF_OR_ASSIGNED | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/patients/{patientId}/contacts`<br>`createPatientContact` | Consumer Service | ANY: `patient.contact.manage.self`, `patient.contact.manage.all` | SELF_OR_ASSIGNED | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/patients/{patientId}/contacts/{contactId}`<br>`updatePatientContact` | Consumer Service | ANY: `patient.contact.manage.self`, `patient.contact.manage.all` | SELF_OR_ASSIGNED | 200 | 404 patient/contact not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/patients/{patientId}/contacts/{contactId}`<br>`deletePatientContact` | Consumer Service | ANY: `patient.contact.manage.self`, `patient.contact.manage.all` | SELF_OR_ASSIGNED | 204 | 404 patient/contact not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/patients/{patientId}/addresses`<br>`listPatientAddresses` | Consumer Service | ANY: `patient.address.manage.self`, `patient.address.manage.all` | SELF_OR_ASSIGNED | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/patients/{patientId}/addresses`<br>`createPatientAddress` | Consumer Service | ANY: `patient.address.manage.self`, `patient.address.manage.all` | SELF_OR_ASSIGNED | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/patients/{patientId}/addresses/{addressId}`<br>`updatePatientAddress` | Consumer Service | ANY: `patient.address.manage.self`, `patient.address.manage.all` | SELF_OR_ASSIGNED | 200 | 404 patient/address not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/patients/{patientId}/addresses/{addressId}`<br>`deletePatientAddress` | Consumer Service | ANY: `patient.address.manage.self`, `patient.address.manage.all` | SELF_OR_ASSIGNED | 204 | 404 patient/address not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/patients/{patientId}/emergency-contacts`<br>`listEmergencyContacts` | Consumer Service | ANY: `patient.emergency.manage.self`, `patient.emergency.manage.all` | SELF_OR_ASSIGNED | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/patients/{patientId}/emergency-contacts`<br>`createEmergencyContact` | Consumer Service | ANY: `patient.emergency.manage.self`, `patient.emergency.manage.all` | SELF_OR_ASSIGNED | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/patients/{patientId}/emergency-contacts/{emergencyContactId}`<br>`updateEmergencyContact` | Consumer Service | ANY: `patient.emergency.manage.self`, `patient.emergency.manage.all` | SELF_OR_ASSIGNED | 200 | 404 patient/contact not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/patients/{patientId}/emergency-contacts/{emergencyContactId}`<br>`deleteEmergencyContact` | Consumer Service | ANY: `patient.emergency.manage.self`, `patient.emergency.manage.all` | SELF_OR_ASSIGNED | 204 | 404 patient/contact not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/patients/{patientId}/audit-logs`<br>`listPatientProfileAudit` | Consumer Service | `patient.audit.read` | ASSIGNED_OR_GLOBAL | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/statistics/patients`<br>`getPatientCountStatistics` | Consumer Service | `patient.statistics.read` | GLOBAL | 200 | 200 `data=[]` | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/hospitals`<br>`listHospitals` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/hospitals`<br>`createHospital` | Provider / Resource Service | `catalog.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/hospitals/{hospitalId}`<br>`getHospital` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 404 resource not found | 400, 422 | — | — | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/hospitals/{hospitalId}`<br>`updateHospital` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/hospitals/{hospitalId}/status`<br>`changeHospitalStatus` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/branches`<br>`listBranches` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/branches`<br>`createBranch` | Provider / Resource Service | `catalog.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/branches/{branchId}`<br>`getBranch` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 404 resource not found | 400, 422 | — | — | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/branches/{branchId}`<br>`updateBranch` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/branches/{branchId}/status`<br>`changeBranchStatus` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/specialties`<br>`listSpecialties` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/specialties`<br>`createSpecialty` | Provider / Resource Service | `catalog.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/specialties/{specialtyId}`<br>`getSpecialty` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 404 resource not found | 400, 422 | — | — | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/specialties/{specialtyId}`<br>`updateSpecialty` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/specialties/{specialtyId}/status`<br>`changeSpecialtyStatus` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/rooms`<br>`listRooms` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/rooms`<br>`createRoom` | Provider / Resource Service | `catalog.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/rooms/{roomId}`<br>`getRoom` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 404 resource not found | 400, 422 | — | — | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/rooms/{roomId}`<br>`updateRoom` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/rooms/{roomId}/status`<br>`changeRoomStatus` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/doctors/me`<br>`getMyDoctorProfile` | Provider / Resource Service | `doctor.profile.read.self` | SELF | 200 | 404 doctor profile not linked | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/doctors/me`<br>`updateMyDoctorProfile` | Provider / Resource Service | `doctor.profile.update.self` | SELF | 200 | 404 doctor profile not linked | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/doctors`<br>`listDoctors` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/doctors`<br>`createDoctor` | Provider / Resource Service | `doctor.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/doctors/{doctorId}`<br>`getDoctor` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 404 resource not found | 400, 422 | — | — | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/doctors/{doctorId}`<br>`updateDoctor` | Provider / Resource Service | `doctor.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/doctors/{doctorId}/status`<br>`changeDoctorStatus` | Provider / Resource Service | `doctor.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/doctors/{doctorId}/specialties`<br>`listDoctorSpecialties` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | — | — | ✓ | ✓ | ✓ | ✓ |
| `PUT /api/v1/provider/doctors/{doctorId}/specialties`<br>`replaceDoctorSpecialties` | Provider / Resource Service | `doctor.manage` | GLOBAL | 200 | 404 doctor not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/doctor-assignments`<br>`listDoctorAssignments` | Provider / Resource Service | `doctor.read.assigned` | REQUIRED | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/doctor-assignments`<br>`createDoctorAssignment` | Provider / Resource Service | `doctor.assignment.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/doctor-assignments/{doctorAssignmentId}`<br>`getDoctorAssignment` | Provider / Resource Service | `doctor.read.assigned` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/doctor-assignments/{doctorAssignmentId}`<br>`updateDoctorAssignment` | Provider / Resource Service | `doctor.assignment.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/provider/doctor-assignments/{doctorAssignmentId}`<br>`deleteDoctorAssignment` | Provider / Resource Service | `doctor.assignment.manage` | REQUIRED | 204 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/medical-services`<br>`listMedicalServices` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/medical-services`<br>`createMedicalService` | Provider / Resource Service | `catalog.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/medical-services/{medicalServiceId}`<br>`getMedicalService` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 404 resource not found | 400, 422 | — | — | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/medical-services/{medicalServiceId}`<br>`updateMedicalService` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/medical-services/{medicalServiceId}/status`<br>`changeMedicalServiceStatus` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/service-prices`<br>`listServicePrices` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/service-prices`<br>`createServicePrice` | Provider / Resource Service | `catalog.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/service-prices/{servicePriceId}`<br>`getServicePrice` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 404 resource not found | 400, 422 | — | — | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/service-prices/{servicePriceId}`<br>`updateServicePrice` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/provider/service-prices/{servicePriceId}`<br>`deleteServicePrice` | Provider / Resource Service | `catalog.manage` | REQUIRED | 204 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/work-shifts`<br>`listWorkShifts` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/work-shifts`<br>`createWorkShift` | Provider / Resource Service | `catalog.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/work-shifts/{workShiftId}`<br>`getWorkShift` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 404 resource not found | 400, 422 | — | — | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/work-shifts/{workShiftId}`<br>`updateWorkShift` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/work-shifts/{workShiftId}/status`<br>`changeWorkShiftStatus` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/doctor-schedules`<br>`listDoctorSchedules` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/doctor-schedules`<br>`createDoctorSchedule` | Provider / Resource Service | ANY: `doctor.schedule.manage.self`, `doctor.schedule.manage.all` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/doctor-schedules/{doctorScheduleId}`<br>`getDoctorSchedule` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 404 resource not found | 400, 422 | — | — | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/doctor-schedules/{doctorScheduleId}`<br>`updateDoctorSchedule` | Provider / Resource Service | ANY: `doctor.schedule.manage.self`, `doctor.schedule.manage.all` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/doctor-schedules/{scheduleId}/publish`<br>`publishDoctorSchedule` | Provider / Resource Service | ANY: `doctor.schedule.manage.self`, `doctor.schedule.manage.all` | REQUIRED | 200 | 404 schedule not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/doctor-schedules/{scheduleId}/cancel`<br>`cancelDoctorSchedule` | Provider / Resource Service | ANY: `doctor.schedule.manage.self`, `doctor.schedule.manage.all` | REQUIRED | 200 | 404 schedule not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/doctor-leaves`<br>`listDoctorLeaves` | Provider / Resource Service | `doctor.schedule.read` | REQUIRED | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/doctor-leaves`<br>`createDoctorLeave` | Provider / Resource Service | `doctor.leave.create.self` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/doctor-leaves/{doctorLeaveId}`<br>`getDoctorLeave` | Provider / Resource Service | ANY: `doctor.schedule.read`, `doctor.leave.review` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/doctor-leaves/{doctorLeaveId}`<br>`updateDoctorLeave` | Provider / Resource Service | ANY: `doctor.leave.review`, `doctor.schedule.manage.all` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/doctor-leaves/{leaveId}/decision`<br>`decideDoctorLeave` | Provider / Resource Service | `doctor.leave.review` | GLOBAL | 200 | 404 leave not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/holidays`<br>`listHolidays` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/holidays`<br>`createHoliday` | Provider / Resource Service | `catalog.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/holidays/{holidayId}`<br>`getHoliday` | Provider / Resource Service | PUBLIC | PUBLIC | 200 | 404 resource not found | 400, 422 | — | — | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/holidays/{holidayId}`<br>`updateHoliday` | Provider / Resource Service | `catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/provider/holidays/{holidayId}`<br>`deleteHoliday` | Provider / Resource Service | `catalog.manage` | REQUIRED | 204 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/resources/availability`<br>`getProviderAvailability` | Provider / Resource Service | SERVICE_IDENTITY | SERVICE_IDENTITY | 200 | 200 `[]` | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/audit-logs`<br>`listProviderAuditLogs` | Provider / Resource Service | `provider.audit.read` | GLOBAL | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/slots/availability`<br>`getSlotAvailability` | Scheduling & Queue Service | PUBLIC | PUBLIC | 200 | 200 data.items=[] | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `GET /api/v1/slots`<br>`listSlots` | Scheduling & Queue Service | PUBLIC | PUBLIC | 200 | 200 data.items=[] | 400, 422 | — | — | — | ✓ | ✓ | ✓ |
| `POST /api/v1/slots/sync-from-provider-schedule`<br>`syncSlotsFromProviderSchedule` | Scheduling & Queue Service | `slot.manage` | GLOBAL | 202 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/slots/{slotId}`<br>`getSlot` | Scheduling & Queue Service | PUBLIC | PUBLIC | 200 | 404 slot not found | 400, 422 | — | — | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/slots/{slotId}/status`<br>`changeSlotStatus` | Scheduling & Queue Service | `slot.manage` | GLOBAL | 200 | 404 slot not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/slot-reservations`<br>`createSlotReservation` | Scheduling & Queue Service | ANY: `appointment.create.self`, `appointment.create.on_behalf` | SELF_OR_RECEPTION | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/slot-reservations/{reservationId}`<br>`getSlotReservation` | Scheduling & Queue Service | ANY: `appointment.read.self`, `appointment.read.assigned`, `appointment.read.all` | SELF_OR_RECEPTION | 200 | 404 reservation not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/slot-reservations/{reservationId}/release`<br>`releaseSlotReservation` | Scheduling & Queue Service | ANY: `appointment.update.self`, `appointment.manage` | SELF_OR_RECEPTION | 200 | 404 reservation not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/slot-reservations/{reservationId}/convert`<br>`convertSlotReservation` | Scheduling & Queue Service | ANY: `appointment.create.self`, `appointment.create.on_behalf` | SELF_OR_RECEPTION | 201 | 404 reservation not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/appointments`<br>`listAppointments` | Scheduling & Queue Service | ANY: `appointment.read.self`, `appointment.read.assigned`, `appointment.read.all` | SELF/ASSIGNED/GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/appointments`<br>`createAppointment` | Scheduling & Queue Service | ANY: `appointment.create.self`, `appointment.create.on_behalf` | SELF_OR_RECEPTION | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/appointments/{appointmentId}`<br>`getAppointment` | Scheduling & Queue Service | ANY: `appointment.read.self`, `appointment.read.assigned`, `appointment.read.all` | SELF/ASSIGNED/GLOBAL | 200 | 404 appointment not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/appointments/{appointmentId}/reschedule`<br>`rescheduleAppointment` | Scheduling & Queue Service | ANY: `appointment.update.self`, `appointment.manage` | SELF_OR_RECEPTION | 200 | 404 appointment not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/appointments/{appointmentId}/cancel`<br>`cancelAppointment` | Scheduling & Queue Service | ANY: `appointment.cancel.self`, `appointment.manage` | SELF_OR_RECEPTION | 200 | 404 appointment not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/appointments/{appointmentId}/confirm`<br>`confirmAppointment` | Scheduling & Queue Service | `appointment.manage` | ASSIGNED/GLOBAL | 200 | 404 appointment not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/appointments/{appointmentId}/history`<br>`listAppointmentHistory` | Scheduling & Queue Service | ANY: `appointment.read.self`, `appointment.read.assigned`, `scheduling.audit.read` | SELF/ASSIGNED/GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/affected-appointments`<br>`listScheduleAffectedAppointments` | Scheduling & Queue Service | `appointment.read.all` | BRANCH/GLOBAL | 200 | 200 `data=[]`, `meta.totalElements=0` | 400, 422 | ✓ | ✓ | — | — | ✓ | ✓ |
| `POST /api/v1/affected-appointments/{affectedId}/resolve`<br>`resolveScheduleAffectedAppointment` | Scheduling & Queue Service | `appointment.manage` | BRANCH/GLOBAL | 200 | 404 affected appointment not found | 400 | ✓ | ✓ | ✓ | — | ✓ | ✓ |
| `GET /api/v1/check-ins`<br>`listCheckIns` | Scheduling & Queue Service | ANY: `queue.read.assigned`, `queue.read.all` | BRANCH/ASSIGNED | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/check-ins`<br>`checkInPatient` | Scheduling & Queue Service | `queue.checkin` | BRANCH | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/walk-ins`<br>`createWalkInTicket` | Scheduling & Queue Service | `queue.walkin.create` | BRANCH | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/queue-tickets`<br>`listQueueTickets` | Scheduling & Queue Service | ANY: `queue.read.assigned`, `queue.read.all` | ASSIGNED/BRANCH/GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/queue-tickets/call-next`<br>`callNextQueueTicket` | Scheduling & Queue Service | `queue.call` | ASSIGNED | 200 | 409 nếu không có ticket đủ điều kiện | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/queue-tickets/me`<br>`listMyQueueTickets` | Scheduling & Queue Service | `queue.read.self` | SELF | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/queue-tickets/{queueTicketId}`<br>`getQueueTicket` | Scheduling & Queue Service | ANY: `queue.read.self`, `queue.read.assigned`, `queue.read.all` | SELF/ASSIGNED/BRANCH | 200 | 404 ticket not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/queue-tickets/{queueTicketId}/call`<br>`callQueueTicket` | Scheduling & Queue Service | `queue.call` | ASSIGNED | 200 | 404 ticket not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/queue-tickets/{queueTicketId}/start`<br>`startQueueTicket` | Scheduling & Queue Service | `queue.start` | ASSIGNED | 200 | 404 ticket not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/queue-tickets/{queueTicketId}/complete`<br>`completeQueueTicket` | Scheduling & Queue Service | `queue.complete` | ASSIGNED | 200 | 404 ticket not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/queue-tickets/{queueTicketId}/mark-late`<br>`markQueueTicketLate` | Scheduling & Queue Service | `queue.reprioritize` | BRANCH | 200 | 404 ticket not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/queue-tickets/{queueTicketId}/mark-no-show`<br>`markQueueTicketNoShow` | Scheduling & Queue Service | `queue.reprioritize` | BRANCH | 200 | 404 ticket not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/queue-tickets/{queueTicketId}/dispatch`<br>`dispatchQueueTicket` | Scheduling & Queue Service | `queue.dispatch` | BRANCH | 200 | 404 ticket not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/queue-tickets/{queueTicketId}/transfer`<br>`transferQueueTicket` | Scheduling & Queue Service | `queue.transfer` | BRANCH | 200 | 404 ticket not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/queue-tickets/{queueTicketId}/reprioritize`<br>`reprioritizeQueueTicket` | Scheduling & Queue Service | `queue.reprioritize` | BRANCH | 200 | 404 ticket not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/queue-tickets/{queueTicketId}/events`<br>`listQueueEvents` | Scheduling & Queue Service | ANY: `scheduling.audit.read`, `queue.read.assigned`, `queue.read.all` | ASSIGNED/BRANCH/GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/queue-tickets/{queueTicketId}/assignments`<br>`listQueueAssignments` | Scheduling & Queue Service | ANY: `scheduling.audit.read`, `queue.read.assigned`, `queue.read.all` | ASSIGNED/BRANCH/GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/queue-transfer-histories`<br>`listQueueTransfers` | Scheduling & Queue Service | ANY: `scheduling.audit.read`, `queue.read.all` | BRANCH/GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/doctors/{doctorId}/operational-status`<br>`getDoctorOperationalStatus` | Scheduling & Queue Service | ANY: `queue.read.assigned`, `queue.read.all` | ASSIGNED/BRANCH | 200 | 404 trạng thái chưa được khởi tạo | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PUT /api/v1/doctors/{doctorId}/operational-status`<br>`setDoctorOperationalStatus` | Scheduling & Queue Service | ANY: `doctor.status.manage.self`, `doctor.status.manage.all` | SELF_OR_ADMIN | 200 | 404 doctor not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/booking-policy`<br>`getBookingPolicy` | Scheduling & Queue Service | `booking_policy.manage` | GLOBAL | 200 | 404 chưa cấu hình policy | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `PUT /api/v1/admin/booking-policy`<br>`updateBookingPolicy` | Scheduling & Queue Service | `booking_policy.manage` | GLOBAL | 200 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/queue-policy`<br>`getQueuePolicy` | Scheduling & Queue Service | `queue.policy.manage` | GLOBAL | 200 | 404 chưa cấu hình policy | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `PUT /api/v1/admin/queue-policy`<br>`updateQueuePolicy` | Scheduling & Queue Service | `queue.policy.manage` | GLOBAL | 200 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/statistics/appointments/daily`<br>`getAppointmentDailyStatistics` | Scheduling & Queue Service | `appointment.read.all` | GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/statistics/queues/daily`<br>`getQueueDailyStatistics` | Scheduling & Queue Service | `queue.statistics.read` | BRANCH/GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/statistics/queues/no-shows`<br>`getNoShowStatistics` | Scheduling & Queue Service | `queue.statistics.read` | BRANCH/GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/statistics/queues/wait-times`<br>`getQueueWaitTimeStatistics` | Scheduling & Queue Service | `queue.statistics.read` | BRANCH/GLOBAL | 200 | 200 data.ticketsSampled=0 | 400, 422 | ✓ | ✓ | — | — | ✓ | ✓ |
| `GET /api/v1/admin/scheduling-audit-logs`<br>`listSchedulingAuditLogs` | Scheduling & Queue Service | `scheduling.audit.read` | GLOBAL (ADMIN) / BRANCH (RECEPTIONIST, lọc theo `branch_id`) | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/encounters`<br>`createEncounter` | Clinical Service | `encounter.create` | INTERNAL_OR_ASSIGNED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/encounters`<br>`listEncounters` | Clinical Service | ANY: `encounter.read.assigned`, `clinical.audit.read` | ASSIGNED/GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/encounters/me`<br>`listMyPublishedEncounters` | Clinical Service | `encounter.read.self` | SELF | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/encounters/{encounterId}`<br>`getEncounter` | Clinical Service | ANY: `encounter.read.self`, `encounter.read.assigned` | SELF/ASSIGNED | 200 | 404 encounter not found hoặc chưa được công bố với Patient | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/encounters/{encounterId}`<br>`updateEncounter` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 200 | 404 encounter not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/encounters/{encounterId}/complete`<br>`completeEncounter` | Clinical Service | `encounter.publish` | ASSIGNED | 200 | 404 encounter not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/encounters/{encounterId}/publish`<br>`publishEncounter` | Clinical Service | `encounter.publish` | ASSIGNED | 200 | 404 encounter not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/encounters/{encounterId}/notes`<br>`listEncounterNotes` | Clinical Service | ANY: `encounter.read.self`, `encounter.read.assigned` | ASSIGNED/SELF_PUBLISHED | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/encounters/{encounterId}/notes`<br>`createEncounterNote` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/encounters/{encounterId}/notes/{noteId}`<br>`updateEncounterNote` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 200 | 404 encounter/note not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/clinical/encounters/{encounterId}/notes/{noteId}`<br>`deleteEncounterNote` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 204 | 404 encounter/note not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/encounters/{encounterId}/symptoms`<br>`listEncounterSymptoms` | Clinical Service | ANY: `encounter.read.self`, `encounter.read.assigned` | ASSIGNED/SELF_PUBLISHED | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/encounters/{encounterId}/symptoms`<br>`createEncounterSymptom` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/encounters/{encounterId}/symptoms/{symptomId}`<br>`updateEncounterSymptom` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 200 | 404 encounter/symptom not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/clinical/encounters/{encounterId}/symptoms/{symptomId}`<br>`deleteEncounterSymptom` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 204 | 404 encounter/symptom not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/encounters/{encounterId}/findings`<br>`listEncounterFindings` | Clinical Service | ANY: `encounter.read.self`, `encounter.read.assigned` | ASSIGNED/SELF_PUBLISHED | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/encounters/{encounterId}/findings`<br>`createEncounterFinding` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/encounters/{encounterId}/findings/{findingId}`<br>`updateEncounterFinding` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 200 | 404 encounter/finding not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/clinical/encounters/{encounterId}/findings/{findingId}`<br>`deleteEncounterFinding` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 204 | 404 encounter/finding not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/encounters/{encounterId}/diagnoses`<br>`listEncounterDiagnoses` | Clinical Service | ANY: `encounter.read.self`, `encounter.read.assigned` | ASSIGNED/SELF_PUBLISHED | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/encounters/{encounterId}/diagnoses`<br>`createEncounterDiagnosis` | Clinical Service | `diagnosis.manage` | ASSIGNED | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/encounters/{encounterId}/diagnoses/{diagnosisId}`<br>`updateEncounterDiagnosis` | Clinical Service | `diagnosis.manage` | ASSIGNED | 200 | 404 encounter/diagnosis not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/clinical/encounters/{encounterId}/diagnoses/{diagnosisId}`<br>`deleteEncounterDiagnosis` | Clinical Service | `diagnosis.manage` | ASSIGNED | 204 | 404 encounter/diagnosis not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/encounters/{encounterId}/test-orders`<br>`listEncounterTestOrders` | Clinical Service | ANY: `encounter.read.self`, `encounter.read.assigned` | ASSIGNED/SELF_PUBLISHED | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/encounters/{encounterId}/test-orders`<br>`createEncounterTestOrder` | Clinical Service | `diagnostic.manage` | ASSIGNED | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/encounters/{encounterId}/test-orders/{testOrderId}`<br>`updateEncounterTestOrder` | Clinical Service | `diagnostic.manage` | ASSIGNED | 200 | 404 encounter/test-order not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/encounters/{encounterId}/prescriptions`<br>`listEncounterPrescriptions` | Clinical Service | ANY: `encounter.read.self`, `encounter.read.assigned` | ASSIGNED/SELF_PUBLISHED | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/encounters/{encounterId}/prescriptions`<br>`createEncounterPrescription` | Clinical Service | `prescription.manage` | ASSIGNED | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/encounters/{encounterId}/prescriptions/{prescriptionId}`<br>`updateEncounterPrescription` | Clinical Service | `prescription.manage` | ASSIGNED | 200 | 404 encounter/prescription not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/encounters/{encounterId}/follow-ups`<br>`listEncounterFollowUps` | Clinical Service | ANY: `encounter.read.self`, `encounter.read.assigned` | ASSIGNED/SELF_PUBLISHED | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/encounters/{encounterId}/follow-ups`<br>`createEncounterFollowUp` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/encounters/{encounterId}/follow-ups/{followUpId}`<br>`updateEncounterFollowUp` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 200 | 404 encounter/follow-up not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/clinical/encounters/{encounterId}/follow-ups/{followUpId}`<br>`deleteEncounterFollowUp` | Clinical Service | `encounter.update.assigned` | ASSIGNED | 204 | 404 encounter/follow-up not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/test-catalog`<br>`listTestCatalog` | Clinical Service | `diagnostic.manage` | REQUIRED | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/test-catalog`<br>`createTestCatalogItem` | Clinical Service | `test_catalog.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/test-catalog/{testCatalogItemId}`<br>`getTestCatalogItem` | Clinical Service | `diagnostic.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/test-catalog/{testCatalogItemId}`<br>`updateTestCatalogItem` | Clinical Service | `test_catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/test-catalog/{testCatalogItemId}/status`<br>`changeTestCatalogItemStatus` | Clinical Service | `test_catalog.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/test-orders/{testOrderId}/items`<br>`listTestOrderItems` | Clinical Service | `diagnostic.manage` | ASSIGNED_OR_LAB | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/test-orders/{testOrderId}/items`<br>`createTestOrderItem` | Clinical Service | `diagnostic.manage` | ASSIGNED_OR_LAB | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/test-order-items/{itemId}/status`<br>`changeTestOrderItemStatus` | Clinical Service | `diagnostic.manage` | ASSIGNED_OR_LAB | 200 | 404 test item not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/test-order-items/{itemId}/results`<br>`listTestResults` | Clinical Service | `diagnostic.manage` | ASSIGNED_OR_LAB | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/test-order-items/{itemId}/results`<br>`createTestResult` | Clinical Service | `diagnostic.manage` | ASSIGNED_OR_LAB | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/test-results/{resultId}`<br>`updateTestResult` | Clinical Service | `diagnostic.manage` | ASSIGNED_OR_LAB | 200 | 404 result not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/test-results/{resultId}/verify`<br>`verifyTestResult` | Clinical Service | `diagnostic.manage` | AUTHORIZED_LAB_OR_DOCTOR | 200 | 404 result not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/test-results/{resultId}/files`<br>`listDiagnosticFiles` | Clinical Service | `diagnostic.manage` | ASSIGNED_OR_LAB | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/test-results/{resultId}/files`<br>`createDiagnosticFile` | Clinical Service | `diagnostic.manage` | AUTHORIZED_LAB_OR_DOCTOR | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/clinical/diagnostic-files/{fileId}`<br>`deleteDiagnosticFile` | Clinical Service | `diagnostic.manage` | AUTHORIZED_LAB_OR_DOCTOR | 204 | 404 file not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/prescriptions/{prescriptionId}`<br>`getPrescription` | Clinical Service | ANY: `encounter.read.self`, `encounter.read.assigned` | SELF/ASSIGNED | 200 | 404 prescription not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/prescriptions/{prescriptionId}/issue`<br>`issuePrescription` | Clinical Service | `prescription.manage` | ASSIGNED | 200 | 404 prescription not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/prescriptions/{prescriptionId}/items`<br>`listPrescriptionItems` | Clinical Service | ANY: `encounter.read.self`, `encounter.read.assigned` | SELF/ASSIGNED | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/clinical/prescriptions/{prescriptionId}/items`<br>`createPrescriptionItem` | Clinical Service | `prescription.manage` | ASSIGNED | 201 | — | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/clinical/prescription-items/{itemId}`<br>`updatePrescriptionItem` | Clinical Service | `prescription.manage` | ASSIGNED | 200 | 404 prescription item not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/v1/clinical/prescription-items/{itemId}`<br>`deletePrescriptionItem` | Clinical Service | `prescription.manage` | ASSIGNED | 204 | 404 prescription item not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/encounters/{encounterId}/versions`<br>`listMedicalRecordVersions` | Clinical Service | `clinical.audit.read` | ASSIGNED/GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/clinical/encounters/{encounterId}/audit-logs`<br>`listClinicalAuditLogs` | Clinical Service | `clinical.audit.read` | ASSIGNED/GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/statistics/clinical/completed-by-doctor`<br>`getCompletedEncountersByDoctor` | Clinical Service | `encounter.statistics.read` | GLOBAL | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/realtime/stream`<br>`streamRealtimeEvents` | Reminder & Notification Service | `realtime.*.subscribe` + quyền đọc dữ liệu nguồn | REQUIRED (SELF / ASSIGNED / BRANCH / GLOBAL theo principal) | 200 `text/event-stream` | Không áp dụng; reconnect phải lấy REST snapshot | 400 query/header sai | ✓ | ✓ | — | — | ✓ `Retry-After` | ✓ |
| `GET /api/v1/notifications`<br>`listMyNotifications` | Reminder & Notification Service | `notification.read.self` | SELF | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/notifications/{notificationId}`<br>`getMyNotification` | Reminder & Notification Service | `notification.read.self` | SELF | 200 | 404 notification not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/notifications/{notificationId}/read`<br>`markNotificationRead` | Reminder & Notification Service | `notification.read.self` | SELF | 200 | 404 notification not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/notifications/read-all`<br>`markAllNotificationsRead` | Reminder & Notification Service | `notification.read.self` | SELF | 200 | 200 không có thông báo cần cập nhật | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/notification-preferences/me`<br>`getMyNotificationPreferences` | Reminder & Notification Service | `notification.preference.manage.self` | SELF | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `PUT /api/v1/notification-preferences/me`<br>`replaceMyNotificationPreferences` | Reminder & Notification Service | `notification.preference.manage.self` | SELF | 200 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/notification-channels`<br>`listNotificationChannels` | Reminder & Notification Service | `channel.manage` | REQUIRED | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/admin/notification-channels`<br>`createNotificationChannel` | Reminder & Notification Service | `channel.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/notification-channels/{notificationChannelId}`<br>`getNotificationChannel` | Reminder & Notification Service | `channel.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/admin/notification-channels/{notificationChannelId}`<br>`updateNotificationChannel` | Reminder & Notification Service | `channel.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/notification-templates`<br>`listNotificationTemplates` | Reminder & Notification Service | `template.manage` | REQUIRED | 200 | 200 data.items=[] | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `POST /api/v1/admin/notification-templates`<br>`createNotificationTemplate` | Reminder & Notification Service | `template.manage` | REQUIRED | 201 | — | 400, 422 | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/notification-templates/{notificationTemplateId}`<br>`getNotificationTemplate` | Reminder & Notification Service | `template.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/admin/notification-templates/{notificationTemplateId}`<br>`updateNotificationTemplate` | Reminder & Notification Service | `template.manage` | REQUIRED | 200 | 404 resource not found | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/admin/reminder/jobs`<br>`listReminderJobs` | Reminder & Notification Service | `reminder.monitor.read` | GLOBAL | 200 data.items=[] | — | 400 date range/query sai | ✓ | ✓ | — | — | ✓ | ✓ |
| `GET /api/v1/admin/reminder/jobs/{jobId}/attempts`<br>`listReminderJobAttempts` | Reminder & Notification Service | `reminder.monitor.read` | GLOBAL | 200 data.items=[] | 404 reminder job not found | 400 query sai | ✓ | ✓ | ✓ | — | ✓ | ✓ |
| `GET /api/v1/admin/notification-delivery-logs`<br>`listNotificationDeliveryLogs` | Reminder & Notification Service | `reminder.monitor.read` | GLOBAL | 200 data.items=[] | — | 400 date range/query sai | ✓ | ✓ | — | — | ✓ | ✓ |
| `GET /api/v1/admin/notification-audit-logs`<br>`listNotificationAuditLogs` | Reminder & Notification Service | `notification.audit.read` | GLOBAL | 200 data.items=[] | — | 400 date range/query sai | ✓ | ✓ | — | — | ✓ | ✓ |

## Chứng chỉ hành nghề Provider (bổ sung theo thiết kế ban đầu)

Quyền và trạng thái theo [ADR chứng chỉ](../docs/adr/0002-provider-professional-credentials.md). SELF chỉ đọc/sửa/nộp tài liệu của mình; quyết định cần doctor.manage/GLOBAL, cấm tự duyệt. GET ghi audit an toàn và no-store; metadata/document revision dùng expectedVersion, stale 409. VERIFIED cần tài liệu hoàn tất, chưa hết hạn và đã được cấp; sai điều kiện 422. Storage lỗi hoặc bucket không versioning trả 503, không thay đổi chứng chỉ. Lịch sử bất biến; public Doctor không chứa chứng chỉ. Không thay đổi điều kiện publish lịch v1.

| Operation | Service | Permission | Scope | Success | Empty | Validation | 401 | 403 | 404 | 409 | 429 | 500 | 503 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/v1/provider/credentials`<br>`listCredentials` | Provider / Resource Service | doctor.manage OR doctor.profile.read.self | GLOBAL/SELF | 200 | 200 data=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/credentials`<br>`createCredential` | Provider / Resource Service | doctor.manage OR doctor.profile.update.self | GLOBAL/SELF | 201 | 404 | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/credentials/{credentialId}`<br>`getCredential` | Provider / Resource Service | doctor.manage OR doctor.profile.read.self | GLOBAL/SELF | 200 | 404 | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v1/provider/credentials/{credentialId}`<br>`updateCredential` | Provider / Resource Service | doctor.manage OR doctor.profile.update.self | GLOBAL/SELF | 200 | 404 | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/credentials/{credentialId}/verify`<br>`verifyCredential` | Provider / Resource Service | doctor.manage | GLOBAL | 200 | 404 | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/credentials/{credentialId}/verifications`<br>`listCredentialVerifications` | Provider / Resource Service | doctor.manage OR doctor.profile.read.self | GLOBAL/SELF | 200 | 200 data=[] | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/credentials/{credentialId}/document-uploads`<br>`createCredentialDocumentUpload` | Provider / Resource Service | doctor.manage OR doctor.profile.update.self | GLOBAL/SELF | 201 | 404 | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v1/provider/credentials/{credentialId}/documents/{documentId}/complete`<br>`completeCredentialDocument` | Provider / Resource Service | doctor.manage OR doctor.profile.update.self | GLOBAL/SELF | 200 | 404 | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /api/v1/provider/credentials/{credentialId}/documents/{documentId}/download`<br>`getCredentialDocumentDownload` | Provider / Resource Service | doctor.manage OR doctor.profile.read.self | GLOBAL/SELF | 200 | 404 | 400, 422 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## Provider v2 — cập nhật có điều kiện

Chỉ bổ sung mutation; đọc snapshot/version từ GET v1. Bắt buộc X-Expected-Updated-At hoặc X-Expected-Schedule-Version; thiếu/sai trả 400, stale trả 409 trước ghi dữ liệu, audit hoặc outbox. Auth/scope/state/reason theo operation v1 tương ứng. API Gateway giữ JWT và correlation ID khi chuyển nguyên path v2.

| Operation | Service | Permission | Scope | Success | Empty | Validation | 401 | 403 | 404 | 409 | 429 | 500 | 503 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `PATCH /api/v2/provider/hospitals/{hospitalId}`<br>`updateHospitalV2` | Provider / Resource Service | catalog.manage | REQUIRED | 200 | 404 | 400 header/query; 422 body/business | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v2/provider/hospitals/{hospitalId}/status`<br>`changeHospitalStatusV2` | Provider / Resource Service | catalog.manage | REQUIRED | 200 | 404 | 400 header/query; 422 body/business | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v2/provider/branches/{branchId}`<br>`updateBranchV2` | Provider / Resource Service | catalog.manage | REQUIRED | 200 | 404 | 400 header/query; 422 body/business | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v2/provider/branches/{branchId}/status`<br>`changeBranchStatusV2` | Provider / Resource Service | catalog.manage | REQUIRED | 200 | 404 | 400 header/query; 422 body/business | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v2/provider/specialties/{specialtyId}`<br>`updateSpecialtyV2` | Provider / Resource Service | catalog.manage | REQUIRED | 200 | 404 | 400 header/query; 422 body/business | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v2/provider/specialties/{specialtyId}/status`<br>`changeSpecialtyStatusV2` | Provider / Resource Service | catalog.manage | REQUIRED | 200 | 404 | 400 header/query; 422 body/business | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v2/provider/rooms/{roomId}`<br>`updateRoomV2` | Provider / Resource Service | catalog.manage | REQUIRED | 200 | 404 | 400 header/query; 422 body/business | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v2/provider/rooms/{roomId}/status`<br>`changeRoomStatusV2` | Provider / Resource Service | catalog.manage | REQUIRED | 200 | 404 | 400 header/query; 422 body/business | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `PATCH /api/v2/provider/doctor-schedules/{doctorScheduleId}`<br>`updateDoctorScheduleV2` | Provider / Resource Service | doctor.schedule.manage.self OR doctor.schedule.manage.all | REQUIRED | 200 | 404 | 400 header/query; 422 body/business | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v2/provider/doctor-schedules/{scheduleId}/publish`<br>`publishDoctorScheduleV2` | Provider / Resource Service | doctor.schedule.manage.self OR doctor.schedule.manage.all | REQUIRED | 200 | 404 | 400 header/query; 422 body/business | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /api/v2/provider/doctor-schedules/{scheduleId}/cancel`<br>`cancelDoctorScheduleV2` | Provider / Resource Service | doctor.schedule.manage.self OR doctor.schedule.manage.all | REQUIRED | 200 | 404 | 400 header/query; 422 body/business | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

### Thông tin đi kèm hồ sơ và lượt khám

- Khi tạo hồ sơ, có thể gửi kèm `phone` và `address`. Mỗi trường cần quyền tương ứng `patient.contact.manage.all` hoặc `patient.address.manage.all`. Giao dịch khởi tạo liên hệ và địa chỉ chính cùng bệnh nhân. Gửi lại cùng khóa idempotency không tạo bản ghi trùng. Danh sách chỉ trả hai trường khi có quyền tương ứng trong phạm vi truy cập.
- Chi tiết lượt khám trả `summary` và `summaryNoteId` từ ghi chú `SUMMARY` mới nhất. Các loại ghi chú khác không thay thế tóm tắt. Bản công bố lưu nội dung tóm tắt tại thời điểm ký. Tạo lịch tái khám cần `reminderAt` kèm múi giờ. Giao diện đề xuất 08 giờ ngày tái khám theo giờ Việt Nam và cho phép đổi giờ trước khi tạo. API đính kèm chỉ nhận thông tin của tệp đã có trong kho, gồm `fileName`, `objectStorageKey`, `contentType` và `fileSizeBytes`.
