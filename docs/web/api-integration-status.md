# Trạng thái API thật / Integration Pending của các màn hình web

Tài liệu này là kết quả rà soát issue **#164** cho các màn hình
**#84, #88, #89, #71, #70, #83**. Mục đích:

- Xác định operation nào đang dùng **API thật** (OpenAPI hoặc `matrix-api.md`).
- Đánh dấu phần **Integration Pending** khi contract chưa có operation.
- Đánh dấu phần **Deferred/OUT** theo `demo-scope.md` (không mock, không hiển thị số liệu giả).

## Nguồn sự thật

Thứ tự ưu tiên theo `agent.md` §2:

1. `api-contract/api-contract.yaml`
2. `api-contract/matrix-api.md`
3. `service/*/readme.md`
4. `readme.md`

Khi OpenAPI chưa có nhưng `matrix-api.md` đã khai báo operation thì coi là **API thật**
(UI được gọi, mock chỉ mô phỏng đúng contract). Khi cả hai đều chưa có thì là
**Integration Pending** — UI phải read-only/disabled và gắn nhãn, không mô phỏng lưu thành công.

## Quy tắc hiển thị (tóm tắt #164)

1. API thiếu → read-only / disabled / nhãn `Integration Pending`; không toast/modal success giả.
2. Chỉ hiển thị KPI có endpoint; F098–F105, F112 là OUT, không mock số liệu.
3. Permission matrix Admin (#84) read-only cho tới khi contract có role-assignment/role-permission.
4. Reminder monitoring (#88) giữ Integration Pending cho tới khi có jobs/delivery-log API.
5. Dữ liệu mẫu trong PNG chỉ là placeholder; mock phải khớp contract.
6. Không thêm role ngoài 5 Actor gốc.
7. Kết quả khám chỉ hiển thị sau khi Clinical publish (`MedicalEncounterPublished`).
8. Map lỗi theo `code` Problem Details; xử lý đủ loading/empty/error/success.

## Tổng hợp theo màn hình

### #84 — Quản trị người dùng, role và permission

| Phân loại | Nội dung |
| --- | --- |
| API thật | `listUsers`, `getUser`, `updateUser`, `setUserStatus`, `listUserSessions`, `revokeSession`, `listIdentityAuditLogs` (matrix-api.md) |
| Integration Pending | Không có operation mới; phần role/permission CRUD nằm trong F007/F008 |
| Deferred/OUT | F007/F008: gán role, thay permission, role-permission → **read-only** (`Permission Preview (Chỉ đọc)` + badge `Deferred (F007/F008)`) |
| Theo dõi | #159 (identity contract, deferred) |

**Trạng thái UI:** đúng quy tắc — không có nút lưu role/permission giả, phần deferred chỉ đọc.

### #88 — Cấu hình thông báo và reminder

| Phân loại | Nội dung |
| --- | --- |
| API thật | `listNotificationChannels`, `createNotificationChannel`, `getNotificationChannel`, `updateNotificationChannel`; `listNotificationTemplates`, `createNotificationTemplate`, `getNotificationTemplate`, `updateNotificationTemplate` (OpenAPI) |
| Integration Pending | `listReminderJobs`, `createReminderJob`, `getReminderJob`, `cancelReminderJob`, `listReminderAttempts`, `listNotificationDeliveryLogs`, `listNotificationAuditLogs` — **chưa có trong contract** |
| Pending do sai operation | `PATCH /notification-channels/{id}/enabled` và `PATCH /notification-templates/{id}/status` không có trong contract; phải dùng `PATCH` gốc với `isActive`. Sửa nội dung template qua `PATCH` không được phép (content bất biến — phải tạo version mới bằng `POST`) |
| Deferred/OUT | Không |
| Theo dõi | #161 (reminder jobs/attempts/delivery logs/notification audit) |

**Trạng thái UI hiện tại:** channels/templates là API thật; reminder jobs, attempts, delivery logs,
notification audit đang đọc từ mock và vẫn cho **Hủy job** như thành công thật.
Đây là phần cần chuyển sang **Integration Pending / disabled** khi chạm lại màn hình (rule 1 & 4),
cho tới khi #161 bổ sung operation.

### #89 — Dashboard vận hành và audit

| Phân loại | Nội dung |
| --- | --- |
| API thật | Audit theo service: Identity, Provider, Patient profile, Scheduling, Clinical (`matrix-api.md` / OpenAPI) |
| Integration Pending | `listNotificationAuditLogs` — tab Notification chưa có operation |
| Deferred/OUT | F098–F105, F112: KPI, biểu đồ, wait-time, patient count → hiển thị `Deferred`, **không mock dữ liệu** |
| Theo dõi | #161 (notification audit), #160 (queue wait-time, F103 OUT) |

**Trạng thái UI:** KPI đã là alert `Deferred`; các tab audit còn lại dùng API thật.
Tab Notification đang dùng mock nên cần giữ nhãn Integration Pending.

### #71 — Chỉ định & kết quả xét nghiệm

| Phân loại | Nội dung |
| --- | --- |
| API thật | `listTestCatalog`, `listEncounterTestOrders`, `createEncounterTestOrder`, `listTestOrderItems`, `createTestOrderItem`, `changeTestOrderItemStatus`, `listTestResults`, `createTestResult`, `updateTestResult`, `verifyTestResult`, `listDiagnosticFiles`, `createDiagnosticFile` (OpenAPI) |
| Integration Pending | `getTestOrder` (không dùng trong UI); đồng bộ LIS (chưa có tích hợp thật) |
| Deferred/OUT | Không |
| Theo dõi | #163 (clinical contract: getTestOrder) |

**Trạng thái UI:** đúng quy tắc — LIS chỉ là ghi chú `Tích hợp LIS…` và
`không giả lập kết quả tự động`; không tạo kết quả y tế giả.

### #70 — Workspace lần khám

| Phân loại | Nội dung |
| --- | --- |
| API thật | `createEncounter`, `listEncounters`, `getEncounter`, `updateEncounter`; CRUD notes/symptoms/findings/diagnoses (OpenAPI) |
| Integration Pending | Không |
| Deferred/OUT | Không |
| Theo dõi | — |

**Trạng thái UI:** lưu rõ ràng (nút lưu) + cảnh báo unsaved changes; không log PHI.

### #83 — Hoàn tất và công bố hồ sơ

| Phân loại | Nội dung |
| --- | --- |
| API thật | `completeEncounter`, `publishEncounter`, `listMedicalRecordVersions`, `listClinicalAuditLogs` (OpenAPI) |
| Integration Pending | `getEncounterSummary` — **chưa có trong contract**, UI đang gọi `/summary` qua mock |
| Deferred/OUT | Không |
| Theo dõi | #163 (clinical contract: getEncounterSummary) |

**Trạng thái UI:** complete/publish/versions/audit là API thật; checklist/canPublish đang
phụ thuộc `/summary`. Khi chạm lại màn hình, hoặc chờ #163 hoặc tính summary từ dữ liệu
encounter đã có và gắn nhãn Integration Pending cho phần chưa có operation.

## Việc cần làm khi backend bổ sung operation

Khi các issue contract/API dưới đây hoàn tất:

- **#159** — role-assignment/role-permission/list permissions (F007/F008): gỡ read-only ở #84.
- **#161** — reminder jobs/attempts/delivery logs/notification audit: gỡ Integration Pending ở #88, #89.
- **#163** — `getEncounterSummary`, `getTestOrder`: thay mock `/summary` ở #83; dùng `getTestOrder` nếu cần ở #71.
- **#160** — queue wait-time (F103 OUT): chỉ bật khi hết OUT.

Sau mỗi lần bổ sung operation, cập nhật lại tài liệu này và checklist trong issue màn hình tương ứng.
