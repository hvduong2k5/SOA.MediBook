# Thiết kế — Check-in bệnh nhân có lịch (Screen 3.12, issue #65)

## Mục tiêu
Receptionist tra cứu lịch hẹn trong ngày, xác minh 3 tiêu chí (đúng bệnh nhân / đúng lịch / đúng cơ sở), check-in và phát hành Queue Ticket; xử lý trễ trong grace 15 phút, no-show sau grace; in phiếu số thứ tự.

## Phạm vi
- Route mới `/reception/checkin`, guard `RECEPTIONIST`.
- 8 operation của issue: `listAppointments`, `getAppointment`, `listCheckIns`, `checkInPatient`, `listQueueTickets`, `getQueueTicket`, `markQueueTicketLate`, `markQueueTicketNoShow`.
- Dùng thêm `patientsApi.listPatients` (mock-only, gap #157) để tra theo mã bệnh nhân/số điện thoại; ghi nhận deviation.
- Không làm walk-in (ngoài 8 op) — sau grace chỉ đề xuất chuyển walk-in.

## Luồng
1. Mặc định ngày hôm nay; query `listAppointments({branchId, from, to, pageSize:50})`.
2. Ô tìm kiếm lọc client-side theo `appointmentCode`/`patientName`; nếu không khớp, gọi `listPatients({q, branchId})` lấy `patientId` rồi lọc tiếp.
3. Chọn dòng → panel phải hiện bệnh nhân + 3 tiêu chí xác thực (auto) + trạng thái.
4. `Xác nhận check-in` → `POST /check-ins {appointmentId, checkInMethod:'RECEPTION'}` kèm `Idempotency-Key`; double-submit chỉ 1 request.
5. Thành công → card `SAU CHECK-IN`: `ticketCode`, `status`, `position`, phòng; nút in phiếu (`window.print`) + link `/reception/queue`.
6. Check-in lại: nếu appointment đã `CHECKED_IN`/có `queueTicketId` → tải ticket và báo "đã check-in"; nếu POST trả 409 `INVALID_STATE_TRANSITION` → `listCheckIns` tìm check-in cũ, hiện ticket, không tạo mới.
7. Grace: `now > start + 15'` → disable check-in, cảnh báo + đề xuất walk-in. Trong grace nhưng đã qua giờ → cảnh báo trễ, vẫn check-in được (server set `LATE_WITHIN_GRACE`).
8. Sau check-in: `Đánh dấu đến trễ` (trong grace, reason) và `Đánh dấu không đến` (sau grace, reason) qua modal.

## Hợp đồng / dữ liệu
- `CheckIn {checkInId, appointmentId, patientId, checkedInAt, checkInMethod, arrivalType, queueTicket}`.
- `QueueTicket` bổ sung optional `appointmentId/doctorId/branchId/source/roomId` và status `LATE|TRANSFERRED`.
- `Appointment` bổ sung optional `queueTicketId`.
- Response list giữ legacy `{items}` (R1 cũ), không adapter `{data,meta}` — track #129.

## Lỗi (map theo `code`)
- `GRACE_PERIOD_EXCEEDED` → chặn check-in, đề xuất walk-in.
- `INVALID_STATE_TRANSITION` → tải lại check-in/ticket, báo đã check-in.
- `IDEMPOTENCY_KEY_REUSED` → xoay key + thử lại.
- `FORBIDDEN` → ngoài cơ sở.
- 5xx/network → thử lại.

## UI
- 3 vùng: search bar full width; dưới là grid `1fr 380px` (kết quả lịch hẹn | xác minh & check-in).
- Token hiện có, control 8px, card 12px, max 1200px; responsive 1200/1024/390; in phiếu.
- Trạng thái loading/empty/error/disabled đầy đủ.

## Deviation
- `patientsApi.listPatients` ngoài 8 op (mock-only) — #157.
- Không có op walk-in trong #65 → CTA chỉ điều hướng.
- Không có field phòng theo lịch hẹn; lấy `roomName` từ queue ticket sau check-in.
