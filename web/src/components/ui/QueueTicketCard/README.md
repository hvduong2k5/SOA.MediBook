# QueueTicketCard

Thẻ hiển thị số thứ tự hàng đợi; khi `position` hoặc `estimatedWaitMinutes` là `null/undefined` sẽ hiển thị `"Đang cập nhật"` (không tự tính ở client).

## Props
- `ticketNumber: string` — Số thứ tự (ví dụ: `A012`)
- `statusLabel: string`, `statusTone?` — Nhãn và tone trạng thái
- `position?`, `estimatedWaitMinutes?` — Vị trí chờ và thời gian dự kiến (null → "Đang cập nhật")
- `roomName?`, `doctorName?`, `priorityLabel?` — Phòng khám, bác sĩ, nhãn ưu tiên
- `patientName?`, `patientCode?`, `checkedInAtLabel?` — Bệnh nhân, mã bệnh nhân và giờ check-in (đã định dạng bởi caller)
