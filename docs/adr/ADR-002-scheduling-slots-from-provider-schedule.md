# Scheduling sinh slot từ lịch Provider, không giữ availability_rules

Provider / Resource Service sở hữu lịch làm việc, ca làm việc, nghỉ phép và ngày lễ. Scheduling & Queue Service chỉ sinh slot cụ thể từ lịch bác sĩ đã publish, qua `POST /api/v1/slots/sync-from-provider-schedule` và event `DoctorScheduleChanged`. Vì vậy `scheduling_queue_db` **không** có bảng `availability_rules`, dù `database.md` §3.4 có liệt kê. Nếu Scheduling cũng giữ quy tắc lịch lặp, sẽ có hai nguồn sự thật cho cùng một lịch, và chúng sẽ lệch nhau khi bác sĩ đổi hoặc huỷ ca.

**Consequences:** Thời lượng và capacity mặc định của slot nằm ở `booking_policies.default_slot_duration_minutes` và `default_slot_capacity`, dùng khi lịch Provider không ghi rõ. Khi Provider huỷ ca, Scheduling chuyển các slot tương lai còn OPEN sang CANCELLED (demo-scope rule 5); không tự xoá slot.
