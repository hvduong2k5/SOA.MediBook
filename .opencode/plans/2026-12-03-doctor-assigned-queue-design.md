# Thiết kế — Bảng queue được phân công (#69)

Ngày: 2026-12-03 · Phạm vi: `web/` · Trạng thái: đã duyệt

## 1. Mục tiêu

Bác sĩ mở `/doctor/queue` thấy **chỉ phiếu được phân công cho mình**, gọi lượt tiếp
theo, bắt đầu và hoàn tất lượt khám, đổi trạng thái làm việc, và thấy cập nhật
realtime. Backend là nguồn quyết định thứ tự và người được gọi — frontend không tự
sắp, không tự tính vị trí.

## 2. Phạm vi

| Trong | Ngoài |
| --- | --- |
| F049–F055, F061–F062 (màn bác sĩ) | F056–F060 (màn lễ tân — #67, đã xong) |
| Card lượt tiếp theo + nút Gọi / Bắt đầu / Hoàn tất | "Báo vắng mặt / Chuyển lượt sau" (không nằm trong 10 operation) |
| Bảng phiếu ASSIGNED + công tắc trạng thái | Sửa contract, backend, SSE server |
| Mock + test | Phiếu bác sĩ khác (AC: không hiển thị) |

## 3. Quyết định đã chốt

1. **Lọc theo `doctorId = user.doctorId`** + `date = hôm nay`. Không hiển thị A014
   (thuộc bác sĩ Hà) dù mockup có. Đây là AC của issue.
2. **Bỏ link "Báo vắng mặt / Chuyển lượt sau"** — không có operation nào trong 10
   operation của issue cho phép làm vậy. Không mock feature ngoài scope.
3. **Một PR hoàn chỉnh**, đi theo pattern #67 (reception board) đã merge: page-local
   CSS + BEM, không Tailwind (repo không dùng Tailwind).
4. **Query key đều bắt đầu `['queue-tickets', …]`** để kế thừa SSE invalidate và
   reconnect refetch của `EVENT_TOPIC_MAP` (đã map 4 event + reconnect invalidate sẵn).
5. **Không tự sort client.** Dùng `mergeQueueOrdered` từ `queueBoardModel.ts` để hợp
   các nhóm đã được server sắp (`priorityScore DESC, checkedInAt ASC, ticketNumber ASC`).

## 4. Thiết kế

### 4.1 Route & điều hướng
- Thay `RoleLandingPage` ở `/doctor/queue` (`router.tsx`) bằng `DoctorAssignedQueuePage`.
- `RouteGuard roles={['DOCTOR']}` giữ nguyên. Nav đã có sẵn "Hàng đợi khám" → `/doctor/queue`.
- Bọc `StaffShell` + `PageHeader` breadcrumb "Doctor Workspace / Hàng đợi được phân công".

### 4.2 Nguồn dữ liệu (đều là query key `queue-tickets`)
| Dữ liệu | API | Key |
| --- | --- | --- |
| Tất cả phiếu hôm nay của bác sĩ | `listQueueTickets({ doctorId, date, pageSize: 100 })` | `['queue-tickets','assigned',doctorId,date]` |
| Tên bệnh nhân | `patientsApi.listPatients({ branchId, pageSize: 100 })` | `['queue-tickets','patients',branchId]` |
| Trạng thái vận hành | `getDoctorOperationalStatus(doctorId)` | `['queue-tickets','doctor-status',doctorId]` |
| Phòng | `catalogApi.listRooms({ branchId })` | `['queue-tickets','rooms',branchId]` |

- 404 trạng thái vận hành → hiện "Chưa khởi tạo", mặc định cho phép thao tác.
- Không có `branchId` → `ErrorState` "Tài khoản chưa được gán cơ sở".

### 4.3 Lượt tiếp theo & bảng
- Chia phiếu theo trạng thái: `WAITING/LATE` (có thể gọi), `CALLED/IN_PROGRESS` (đang khám), `COMPLETED` (đã xong).
- "Lượt tiếp theo" lấy phần tử đầu của nhóm `WAITING/LATE` **sau khi merge** —
  đây chỉ là dự đoán để hiển thị; nút Gọi gọi **call-next** để backend tự chọn.
  Không dùng `position` từ event để tự xếp.
- Card: mã phiếu (A012), badge trạng thái, tên bệnh nhân (che bớt: "Nguyễn Minh A."),
  giờ check-in, điểm ưu tiên + nhãn (300 Đúng giờ / 200 Đến trễ / 100 Walk-in / khác → Tuỳ chỉnh).
- Bảng: 4 cột Số phiếu / Bệnh nhân / Check-in / Ưu tiên / Trạng thái, tô dòng đang là next.
- Ghi chú dưới bảng: "Call-next do backend chọn theo priority_score DESC, checked_in_at ASC, ticket_number ASC."

### 4.4 Thao tác (confirm + loading + disable sai state)
| Nút | Operation | State hợp lệ | Ghi chú |
| --- | --- | --- | --- |
| Gọi bệnh nhân (next) | `callNextQueueTicket` | có WAITING/LATE | 409 `QUEUE_ORDER_CONFLICT` → hiện "Không còn lượt phù hợp / bác sĩ đang bận" + refetch |
| Bắt đầu khám | `startQueueTicket` | `CALLED` | 409 `INVALID_STATE_TRANSITION` → cảnh báo + refetch |
| Hoàn tất | `completeQueueTicket` | `IN_PROGRESS` | xong → status card về AVAILABLE, refetch |
| Tạm dừng nhận / Tiếp nhận | `setDoctorOperationalStatus` | PUT `AVAILABLE`/`ON_BREAK` | 409 nếu đang giữ CALLED/IN_PROGRESS → chỉ cho BUSY |

- Nút bị **disable** khi sai state hoặc đang loading; có confirm trước khi gọi.
- Map lỗi theo `code` từ Problem Details (`QUEUE_ORDER_CONFLICT`, `INVALID_STATE_TRANSITION`,
  `FORBIDDEN`, `VALIDATION_ERROR`, mặc định). Không so sánh message hiển thị.
- Không gửi Idempotency-Key (10 operation đều `x-idempotency-required: false`).

### 4.5 Realtime
- Không đăng ký event riêng; mọi query key bắt đầu `queue-tickets` → tự invalidate khi
  có `queue.ticket.updated/called`, `queue.board.updated`, `doctor.status.updated`.
- Reconnect: cơ chế hiện có invalidate `queue-tickets` → refetch snapshot; ticket COMPLETED
  bị loại khỏi danh sách đang chờ/khám (hiện ở nhóm "đã xong").

## 5. Mock & test
- Bổ sung handler: `POST call-next`, `/call`, `/start`, `/complete`, `PUT operational-status`
  cập nhật fixture, trả 409 khi sai state; `GET /events`, `/assignments` trả mảng rỗng.
- Bổ sung permission `queue.call`, `queue.start`, `queue.complete` cho `doctor.demo`.
- Test `web/src/test/doctorAssignedQueue.test.tsx` (~10 case): chỉ thấy phiếu của mình +
  không thấy A014; thứ tự server; next-ticket đúng; call-next 409; start/complete đúng
  state + complete trả AVAILABLE; status toggle; disable sai state; reconnect refetch;
  empty/error/loading; không log PII/token.

## 6. Tệp thay đổi
- Mới: `DoctorAssignedQueuePage.tsx`, `.css`, `doctorAssignedQueue.test.tsx`.
- Sửa: `api/endpoints/queue.ts` (7 method), `api/types.ts` (nếu thiếu type),
  `app/router.tsx`, `mocks/handlers.ts`, `mocks/fixtures/auth.ts`, `mocks/fixtures/queueBoard.ts`.
- Không sửa: contract, matrix, event-api (đã đủ), realtime (đã map sẵn), css repo.
