# scheduling-service

> Trạng thái: 🚧 Khung - chưa triển khai
> Vai trò: nguồn sự thật của lịch trống và lịch hẹn
> API prefix: `/v1/availability`, `/v1/appointments`

## 1. Trách nhiệm

- Sinh slot và quản lý sức chứa dựa trên lịch làm việc do Provider sở hữu.
- Đặt, xác nhận, huỷ, đổi lịch hẹn.
- Chống đặt trùng slot (concurrency), hỗ trợ idempotency khi đặt lịch.
- Quản lý trạng thái lịch hẹn và lịch sử thay đổi.
- Phát event để `reminder-service` và `clinical-service` xử lý tiếp.

## 2. Không thuộc trách nhiệm

- Không lưu hồ sơ bác sĩ/người bệnh; chỉ tham chiếu ID.
- Không lưu bệnh án hoặc kết quả khám.
- Không gửi thông báo trực tiếp; publish event cho reminder.

## 3. Dữ liệu sở hữu

| Entity | Mô tả | Ghi chú |
| --- | --- | --- |
| `AvailabilitySlot` | Slot cụ thể sau khi materialize | Có trạng thái `open`, `held`, `booked` |
| `Appointment` | Lịch hẹn | Tham chiếu `providerId`, `consumerId`, `dependentId` |
| `AppointmentStatusHistory` | Lịch sử trạng thái | Audit |
| `IdempotencyRecord` | Key + response đã xử lý | TTL 24 giờ |

## 4. Trạng thái lịch hẹn

```text
booked ──> confirmed ──> checked_in ──> completed
   │            │              │
   ├────────────┴──────────────┴──> cancelled
   └───────────────────────────────> no_show
```

- Chỉ chuyển trạng thái theo bảng trên; chuyển sai trả `409`.
- Huỷ sau mốc cho phép có thể trả `422` kèm `code` chính sách.
- Mọi thay đổi ghi `AppointmentStatusHistory` trong cùng transaction.

## 5. API dự kiến

Xem contract tag `Scheduling` và ma trận mục 8.

- `GET /v1/availability` - slot trống theo provider/khoảng thời gian.
- `POST /v1/appointments` - đặt lịch (yêu cầu `Idempotency-Key`).
- `GET /v1/appointments/{appointmentId}` - chi tiết lịch hẹn.
- `POST /v1/appointments/{appointmentId}/cancel` - huỷ lịch.
- `POST /v1/appointments/{appointmentId}/reschedule` - đổi lịch.
- `GET /api/v1/affected-appointments` - lịch hẹn còn hiệu lực trên slot bị huỷ do bác sĩ đổi/huỷ ca, để quầy (BRANCH) xử lý (#120).
- `POST /api/v1/affected-appointments/{affectedId}/resolve` - quầy đánh dấu đã xử lý; huỷ hoặc đổi lịch hẹn cũng tự đánh dấu.
- (TBD) API cho provider xem lịch làm việc, check-in, đánh dấu hoàn tất/no-show.

## 6. Chống trùng slot

- Ràng buộc unique ở DB cho `(providerId, startAt)` với appointment đang hoạt động.
- Dùng transaction + row lock/optimistic version khi giữ slot.
- Nếu hai request đồng thời: một request thắng, request còn lại nhận `409` với
  `code = SLOT_ALREADY_BOOKED`.
- `Idempotency-Key` replay trả đúng response cũ; cùng key nhưng payload khác trả `409`.

## 7. Event

| Event | Publish / Subscribe | Mô tả |
| --- | --- | --- |
| `appointment.booked` | Publish | Reminder tạo nhắc hẹn, clinical chuẩn bị encounter |
| `appointment.rescheduled` | Publish | Reminder cập nhật lịch nhắc |
| `appointment.cancelled` | Publish | Reminder huỷ nhắc, giải phóng slot |
| `appointment.completed` | Publish | Clinical có thể tạo encounter |
| `appointment.no_show` | Publish | Phục vụ thống kê |
| `provider.doctor.schedule.changed.v1` | Subscribe | Điều chỉnh slot tương lai theo `scheduleId` và `scheduleVersion`, theo [Event Matrix](../../api-contract/event-matrix.md). |

## 8. Phụ thuộc

- Database riêng.
- `provider-service`: đọc lịch làm việc bằng `getProviderAvailability` với service JWT và đồng bộ thay đổi qua event.
- `consumer-service`: validate người bệnh/người phụ thuộc (read model hoặc API có timeout).
- Message broker cho event.

## 9. Cấu hình

| Biến môi trường | Mô tả |
| --- | --- |
| `SCHEDULING_DB_URL` | Connection string database riêng |
| `PROVIDER_SERVICE_URL` | Kiểm tra provider khi cần |
| `CONSUMER_SERVICE_URL` | Kiểm tra consumer/dependent khi cần |
| `BOOKING_HOLD_TTL` | Thời gian giữ slot tạm, ví dụ `5m` |
| `LOG_LEVEL` | Mức log |

## 10. Hợp đồng & kiểm thử

- Contract: [`api-contract.yaml`](../../api-contract/api-contract.yaml), tag `Scheduling`.
- Ma trận: [`matrix-api.md`](../../api-contract/matrix-api.md), mục 8.
- Realtime: [`realtime-contract.md`](../../api-contract/realtime-contract.md), SSE `queue.board.updated` cho doctor/receptionist.
- Event: [`event-api.yaml`](../../api-contract/event-api.yaml), kênh `scheduling.appointment.created.v1` v.v.
- Ma trận event: [`event-matrix.md`](../../api-contract/event-matrix.md), Thứ tự gọi hàng đợi, rule 9 DoctorScheduleChanged.
- Phạm vi demo: [`demo-scope.md`](../../demo-scope.md), F033 Đặt lịch online là MUST, F034 Đặt lịch tại quầy là SHOULD.

## 11. Việc cần làm

- [ ] Chọn tech stack và scaffold.
- [ ] Chốt mô hình sinh slot (materialize theo ngày hay tính on-the-fly).
- [ ] Chốt chính sách huỷ/đổi lịch và múi giờ.
- [ ] Chốt chiến lược cache provider/consumer (read model qua event).
- [ ] Thiết kế job giải phóng slot hết hạn giữ chỗ.
- [ ] Xác định feature mới thuộc mức MUST / SHOULD / OUT theo demo-scope.md.
- [ ] Triển khai outbox migration `scheduling_queue_outbox.sql` và publisher confirm logic.

## 12. Chạy service và test

Stack: NestJS 10 + `pg` (cùng stack với Consumer và Clinical). Đã cài: `GET/PUT /api/v1/admin/booking-policy`, `GET/PUT /api/v1/admin/queue-policy`, `GET /api/v1/admin/scheduling-audit-logs` (issue #31).

**Cấu hình.** Code không có giá trị mặc định; thiếu key thì service in lỗi màu đỏ, nêu tên key và dừng (exit 1).
- `config.json`: cấu hình không nhạy cảm (`port`, `jwt.issuer`, `jwt.audience`, `rateLimit.*`, `pagination.*`).
- `.env` (git-ignored): chỉ secret, `SCHEDULING_DB_URL` và `JWT_SIGNING_KEY`. Mẫu ở `.env.example`.
- Biến môi trường ghi đè cả hai, ví dụ `PORT`, `JWT_ISSUER`, `RATE_LIMIT_MAX`, `PAGINATION_MAX_SIZE`.
- Xác thực token (`jwt.verification`, #206):
  - `jwks`: kiểm tra chữ ký RS256/ES256 bằng public key Identity công bố tại `jwt.jwksUrl` (lấy theo `kid` của token).
    Key được giữ trong bộ nhớ; gặp `kid` lạ thì tải lại JWKS, tối đa một lần mỗi `jwt.jwksRefreshIntervalMs`.
    Không tải được JWKS thì trả `503 AUTH_KEYS_UNAVAILABLE`. Chế độ này không cần `JWT_SIGNING_KEY`.
  - `hs256`: khoá bí mật dùng chung `JWT_SIGNING_KEY`, chỉ dùng cho dev và test.
  - Hai chế độ không bao giờ chấp nhận token của nhau: ở chế độ `jwks`, token HS256 luôn bị từ chối.

**Chạy.**
```bash
cd service/scheduling-service
npm ci
psql "$SCHEDULING_DB_URL" -X -v ON_ERROR_STOP=1 -f scheduling_queue.sql
psql "$SCHEDULING_DB_URL" -X -v ON_ERROR_STOP=1 -v doctor_id_1=<uuid> -v doctor_id_2=<uuid> -v branch_id=<uuid> -f seeds/scheduling_seed.sql
npm run build && npm run start:prod
```

**Test.** Chỉ chạy trên database **trống, dùng một lần**: test tự áp schema, đặt lại policy DEFAULT và xoá dữ liệu.
```bash
SCHEDULING_DB_URL=<db test> JWT_SIGNING_KEY=<key bất kỳ> npm run test:e2e   # Jest: unit config + e2e API
psql "<db test>" -X -v ON_ERROR_STOP=1 -v doctor_id_1=<uuid> -v doctor_id_2=<uuid> -v branch_id=<uuid> -f tests/scheduling_queue_test.sql   # chạy từ thư mục tests/
```

CI: [`scheduling-ci.yml`](../../.github/workflows/scheduling-ci.yml) chạy build, Jest và test SQL trên `postgres:17` cho mọi PR đổi `service/scheduling-service/**`.
