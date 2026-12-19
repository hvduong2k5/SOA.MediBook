---
name: medibook-provider-scheduling
description: Dùng khi làm ca, lịch làm việc, nghỉ phép, availability nội bộ hoặc transactional outbox của Provider Service trong SOA.MediBook và khi tích hợp thay đổi lịch với Scheduling.
---

# Lịch làm việc và sự kiện Provider

Đọc [agent.md](../../../agent.md), [kế hoạch Provider](../../../service/provider-service/implementation.md) và các operation liên quan trong [OpenAPI](../../../api-contract/api-contract.yaml). Khi thay đổi payload hoặc xử lý downstream, đối chiếu [AsyncAPI](../../../api-contract/event-api.yaml) với [Event Matrix](../../../api-contract/event-matrix.md).

- Provider là nguồn chuẩn của lịch làm việc bác sĩ, ca, ngày nghỉ và nghỉ phép. Scheduling sở hữu slot, reservation, sức chứa và lịch hẹn. Nối hai miền bằng `scheduleId`, API `getProviderAvailability` dùng service JWT hoặc event, theo luồng đã chốt trong contract.
- Khi ghi lịch, kiểm tra thời gian bắt đầu trước kết thúc, phân công có hiệu lực và room/shift thuộc đúng branch. [Schema Provider](../../../service/provider-service/provider_resource.sql) có exclusion constraint cho lịch `PUBLISHED` của cùng bác sĩ theo khoảng `[starts_at, ends_at)`; giữ ràng buộc này khi thay đổi persistence.
- Với thay đổi cần phát `provider.doctor.schedule.changed.v1`, lưu thay đổi và outbox cùng transaction. Theo schema `DoctorScheduleChangedEvent`, bảo toàn `eventId`, `correlationId`, `scheduleId`, `scheduleVersion` và `aggregateVersion`. Tăng phiên bản theo aggregate, giữ nguyên event ID qua các lần retry và chỉ đánh dấu đã phát sau publisher confirm.
- Khi hủy hoặc thu hẹp lịch, Scheduling áp dụng thay đổi cho slot `OPEN` tương lai và reservation `HELD`. Lịch hẹn đã xác nhận đi vào luồng xử lý của lễ tân theo branch. Đối chiếu Event Matrix §5 và §9 khi thay đổi hành vi này.
- Kiểm thử overlap khi publish, lịch liền kề, phạm vi quyền, rollback cùng outbox, lỗi broker, duplicate và event cũ theo phần thay đổi. [README Provider](../../../service/provider-service/readme.md) có lệnh kiểm thử schema bằng PostgreSQL.

Nếu yêu cầu thay đổi quyền publish/cancel, cách đánh phiên bản hoặc ánh xạ đơn nghỉ sang lịch, kiểm tra các quyết định còn mở trong kế hoạch trước khi chọn hành vi.
