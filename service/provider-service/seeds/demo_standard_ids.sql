-- Demo seed cho Provider Service — bộ ID chuẩn khớp web mocks.
-- Nguồn ID/tên/mô tả: web/src/mocks/fixtures/catalog.ts (hospital/branches/
-- specialties/doctors/medical_services/service_prices/assignments), fixture
-- queueBoard.ts (rooms) và providerSchedule.ts (work_shifts, khung giờ ca).
--
-- CHỈ dùng local/demo. Không dùng cho production/staging và không chứa dữ
-- liệu bệnh nhân thật, credential thật hay secret.
--
-- Thứ tự áp dụng bắt buộc:
--   1) provider_resource.sql
--   2) migrations/001_provider_runtime.sql ... 007_professional_credential_workflow.sql
--      (file này dựa vào cột của migrations, ví dụ medical_service_branches
--       và service_prices.branch_id ở 006, doctor_schedules.schedule_version ở 001)
--   3) file này
-- File này dùng cho demo chạy với web mocks dùng bộ ID chuẩn; khác với
-- seeds/demo.sql (bộ mã DEMO_* cho test tích hợp của provider-service),
-- file đó không bị sửa. Không áp cả hai file vào cùng một DB demo nếu muốn
-- danh mục chỉ chứa một bộ dữ liệu.
-- Toàn bộ file idempotent: chạy lại không tạo thêm bản ghi trùng và không lỗi
-- unique/exclusion (các bảng có exclusion constraint dùng WHERE NOT EXISTS).
--
-- Ví dụ áp dụng:
--   docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U provider -d provider_db -f /opt/provider/seeds/demo_standard_ids.sql
--   psql -h 127.0.0.1 -U provider -d provider_db -v ON_ERROR_STOP=1 -f service/provider-service/seeds/demo_standard_ids.sql
--
-- Lưu ý doctors.user_id: cột UUID UNIQUE nullable, chỉ là external reference
-- tới Identity Service, KHÔNG có FK chéo DB trong provider_db. Vì vậy bác sĩ
-- 40000000-0000-4000-8000-000000000001 được liên kết với tài khoản demo
-- 00000000-0000-4000-8000-000000000102 (doctor.demo@medibook.local trong web
-- mock auth); ba bác sĩ còn lại để NULL. experienceYears và
-- operationalStatus trong web mock không có cột tương ứng trong bảng doctors
-- của provider_db nên không seed hai giá trị đó.
--
-- Lưu ý rooms/medical_services: web mock fixtures dùng cùng dải UUID
-- 50000000-... cho cả rooms (queueBoard/providerSchedule) lẫn
-- medical_services (catalog). PostgreSQL PK là theo từng bảng nên việc này
-- không xung đột FK, nhưng UUID vì thế không duy nhất xuyên loại thực thể.

BEGIN;
SELECT pg_advisory_xact_lock(hashtext('provider-write'));

-- 1) hospitals: 1 dòng
INSERT INTO hospitals (hospital_id, hospital_code, hospital_name, status)
VALUES (
    '10000000-0000-4000-8000-000000000001',
    'MEDIBOOK-MAIN',
    'Hệ thống Phòng khám Đa khoa MediBook',
    'ACTIVE'
)
ON CONFLICT (hospital_id) DO NOTHING;

-- 2) branches: 2 dòng thuộc hospital trên
INSERT INTO branches (
    branch_id, hospital_id, branch_code, branch_name,
    address_line, district, province, country, phone, status
)
VALUES (
    '20000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',
    'CS1-HCM',
    'Cơ sở 1 — Quận 1, TP. Hồ Chí Minh',
    '120 Nguyễn Đình Chiểu',
    'Quận 1',
    'TP. Hồ Chí Minh',
    'Vietnam',
    '1900 6868',
    'ACTIVE'
), (
    '20000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000001',
    'CS2-HN',
    'Cơ sở 2 — Cầu Giấy, Hà Nội',
    '88 Trần Thái Tông',
    'Cầu Giấy',
    'Hà Nội',
    'Vietnam',
    '1900 6868',
    'ACTIVE'
)
ON CONFLICT (branch_id) DO NOTHING;

-- 3) specialties: 4 dòng
INSERT INTO specialties (specialty_id, specialty_code, specialty_name, description, status)
VALUES (
    '30000000-0000-4000-8000-000000000001', 'NOI_TQ', 'Nội tổng quát',
    'Khám sàng lọc, tư vấn sức khỏe tổng quát và bệnh lý nội khoa.', 'ACTIVE'
), (
    '30000000-0000-4000-8000-000000000002', 'TIM_MACH', 'Tim mạch',
    'Chẩn đoán và theo dõi tăng huyết áp, rối loạn nhịp tim.', 'ACTIVE'
), (
    '30000000-0000-4000-8000-000000000003', 'NHI_KHOA', 'Nhi khoa',
    'Khám và chăm sóc sức khỏe trẻ em.', 'ACTIVE'
), (
    '30000000-0000-4000-8000-000000000004', 'DA_LIEU', 'Da liễu',
    'Tầm soát và điều trị các bệnh lý da liễu.', 'ACTIVE'
)
ON CONFLICT (specialty_id) DO NOTHING;

-- 4) rooms: 3 dòng theo mockRooms (queueBoard.ts) — 2 phòng branch1, 1 phòng branch2
INSERT INTO rooms (room_id, branch_id, room_code, room_name, floor_label, room_type, status)
VALUES (
    '50000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    'P.203', 'Phòng 203 - Nội tổng quát', 'Tầng 2', 'CONSULTATION', 'ACTIVE'
), (
    '50000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000001',
    'P.205', 'Phòng 205 - Tim mạch', 'Tầng 2', 'CONSULTATION', 'ACTIVE'
), (
    '50000000-0000-4000-8000-000000000003',
    '20000000-0000-4000-8000-000000000002',
    'P.301', 'Phòng 301 - Cơ sở 2', 'Tầng 3', 'CONSULTATION', 'ACTIVE'
)
ON CONFLICT (room_id) DO NOTHING;

-- 5) doctors: 4 dòng. first_name = phần tên gọi, last_name = họ (Nguyễn/Trần/...);
-- display_name giữ nguyên tên đầy đủ trong catalog.ts. work_status = status ACTIVE
-- của mock. license_number không có trong mock nên để NULL (cột UNIQUE nullable).
INSERT INTO doctors (
    doctor_id, user_id, doctor_code, first_name, last_name, display_name,
    academic_title, biography, work_status
)
VALUES (
    '40000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000102',
    'DOC001', 'Minh An', 'Nguyễn', 'BS. CKII Nguyễn Minh An',
    'Bác sĩ Chuyên khoa II',
    'Hơn 15 năm kinh nghiệm khám và điều trị bệnh lý nội khoa mạn tính.',
    'ACTIVE'
), (
    '40000000-0000-4000-8000-000000000002',
    NULL,
    'DOC002', 'Thu Hà', 'Trần', 'ThS. BS Trần Thu Hà',
    'Thạc sĩ Bác sĩ',
    'Chuyên sâu về tăng huyết áp, suy tim và phục hồi chức năng tim mạch.',
    'ACTIVE'
), (
    '40000000-0000-4000-8000-000000000003',
    NULL,
    'DOC003', 'Quốc Bảo', 'Lê', 'BS. Lê Quốc Bảo',
    'Bác sĩ Chuyên khoa I',
    'Tư vấn dinh dưỡng, tiêm chủng và khám hô hấp nhi.',
    'ACTIVE'
), (
    '40000000-0000-4000-8000-000000000004',
    NULL,
    'DOC004', 'Gia Huy', 'Phạm', 'BS. Phạm Gia Huy',
    'Bác sĩ Chuyên khoa I',
    'Điều trị viêm da cơ địa, dị ứng và thẩm mỹ da liễu.',
    'ACTIVE'
)
ON CONFLICT (doctor_id) DO NOTHING;

-- 6) doctor_specialties: 5 dòng theo mockDoctorSpecialties
--    (bác sĩ 0001 có thêm Tim mạch làm chuyên khoa phụ, is_primary = FALSE)
INSERT INTO doctor_specialties (doctor_id, specialty_id, is_primary)
VALUES
    ('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', TRUE),
    ('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', FALSE),
    ('40000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000002', TRUE),
    ('40000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000003', TRUE),
    ('40000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000004', TRUE)
ON CONFLICT (doctor_id, specialty_id) DO NOTHING;

-- 7) medical_services: 4 dòng theo mockMedicalServices trong catalog.ts
INSERT INTO medical_services (
    medical_service_id, service_code, specialty_id, service_name,
    service_type, description, default_duration_minutes, status
)
VALUES (
    '50000000-0000-4000-8000-000000000001', 'KHAM_NOI',
    '30000000-0000-4000-8000-000000000001', 'Khám Nội tổng quát',
    'CONSULTATION', 'Khám lâm sàng, đo sinh hiệu và tư vấn phác đồ.', 20, 'ACTIVE'
), (
    '50000000-0000-4000-8000-000000000002', 'KHAM_TIM',
    '30000000-0000-4000-8000-000000000002', 'Khám chuyên khoa Tim mạch',
    'CONSULTATION', 'Khám tim mạch kèm đọc điện tâm đồ cơ bản.', 30, 'ACTIVE'
), (
    '50000000-0000-4000-8000-000000000003', 'KHAM_NHI',
    '30000000-0000-4000-8000-000000000003', 'Khám Nhi tổng quát',
    'CONSULTATION', 'Đánh giá tăng trưởng và sàng lọc bệnh lý nhi khoa.', 25, 'ACTIVE'
), (
    '50000000-0000-4000-8000-000000000004', 'KHAM_DA',
    '30000000-0000-4000-8000-000000000004', 'Khám Da liễu',
    'CONSULTATION', 'Khám và tư vấn điều trị bệnh lý da liễu.', 20, 'ACTIVE'
)
ON CONFLICT (medical_service_id) DO NOTHING;

-- 8) medical_service_branches (migration 006): nối dịch vụ với cơ sở phục vụ
--    Nội/Tim ở branch1, Nhi/Da liễu ở branch2 — đúng cơ sở của bác sĩ tương ứng.
INSERT INTO medical_service_branches (medical_service_id, branch_id)
VALUES
    ('50000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001'),
    ('50000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001'),
    ('50000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002'),
    ('50000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000002')
ON CONFLICT (medical_service_id, branch_id) DO NOTHING;

-- 9) service_prices: 4 dòng giá mặc định toàn hệ thống (branch_id NULL),
--    amount theo priceVnd trong catalog.ts. effective_from = ngày hôm nay theo
--    giờ ICT (ngày tương đối, không dùng ngày cố định trong quá khứ),
--    effective_to NULL. Guard NOT EXISTS theo khoảng chồng lấp
--    để tránh vi phạm exclusion constraint của migration 006 khi chạy lại.
INSERT INTO service_prices (
    service_price_id, medical_service_id, currency, amount,
    effective_from, effective_to, branch_id
)
SELECT v.service_price_id, v.medical_service_id, 'VND', v.amount, seed.day, NULL, NULL
FROM (
    VALUES
        ('80000000-0000-4000-8000-000000000001'::uuid, '50000000-0000-4000-8000-000000000001'::uuid, 250000::numeric),
        ('80000000-0000-4000-8000-000000000002'::uuid, '50000000-0000-4000-8000-000000000002'::uuid, 350000::numeric),
        ('80000000-0000-4000-8000-000000000003'::uuid, '50000000-0000-4000-8000-000000000003'::uuid, 280000::numeric),
        ('80000000-0000-4000-8000-000000000004'::uuid, '50000000-0000-4000-8000-000000000004'::uuid, 300000::numeric)
) AS v(service_price_id, medical_service_id, amount)
CROSS JOIN (SELECT (date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh'))::date AS day) AS seed
WHERE NOT EXISTS (
    SELECT 1 FROM service_prices p
    WHERE p.medical_service_id = v.medical_service_id
      AND p.branch_id IS NULL
      AND p.effective_from <= seed.day
      AND (p.effective_to IS NULL OR p.effective_to >= seed.day)
);

-- 10) work_shifts: 6 dòng theo providerSchedule.ts (mỗi branch: AM/PM/EVENING).
--     Ca sáng 08:00-12:00, ca chiều 13:30-17:30, ca tối 17:30-20:30 (giờ phòng khám).
INSERT INTO work_shifts (
    shift_id, branch_id, shift_code, shift_name, starts_at_time, ends_at_time, status
)
VALUES (
    'b1000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    'SHIFT_AM', 'Ca sáng', TIME '08:00', TIME '12:00', 'ACTIVE'
), (
    'b1000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000001',
    'SHIFT_PM', 'Ca chiều', TIME '13:30', TIME '17:30', 'ACTIVE'
), (
    'b1000000-0000-4000-8000-000000000003',
    '20000000-0000-4000-8000-000000000001',
    'SHIFT_EVENING', 'Ca tối', TIME '17:30', TIME '20:30', 'ACTIVE'
), (
    'b1000000-0000-4000-8000-000000000004',
    '20000000-0000-4000-8000-000000000002',
    'SHIFT_AM', 'Ca sáng', TIME '08:00', TIME '12:00', 'ACTIVE'
), (
    'b1000000-0000-4000-8000-000000000005',
    '20000000-0000-4000-8000-000000000002',
    'SHIFT_PM', 'Ca chiều', TIME '13:30', TIME '17:30', 'ACTIVE'
), (
    'b1000000-0000-4000-8000-000000000006',
    '20000000-0000-4000-8000-000000000002',
    'SHIFT_EVENING', 'Ca tối', TIME '17:30', TIME '20:30', 'ACTIVE'
)
ON CONFLICT (shift_id) DO NOTHING;

-- 11) doctor_assignments: 4 dòng (2 dòng đầu giữ ID của mockDoctorAssignments
--     trong catalog.ts). valid_from = hôm nay theo giờ ICT, valid_to NULL.
--     Guard NOT EXISTS theo khóa của exclusion constraint migration 003
--     (doctor_id, branch_id, room) để chạy lại không vi phạm ràng buộc này.
INSERT INTO doctor_assignments (
    assignment_id, doctor_id, specialty_id, branch_id, room_id,
    valid_from, valid_to, is_primary
)
SELECT v.assignment_id, v.doctor_id, v.specialty_id, v.branch_id, v.room_id,
       seed.day, NULL, TRUE
FROM (
    VALUES
        ('70000000-0000-4000-8000-000000000001'::uuid, '40000000-0000-4000-8000-000000000001'::uuid,
         '30000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000001'::uuid,
         '50000000-0000-4000-8000-000000000001'::uuid),
        ('70000000-0000-4000-8000-000000000002'::uuid, '40000000-0000-4000-8000-000000000002'::uuid,
         '30000000-0000-4000-8000-000000000002'::uuid, '20000000-0000-4000-8000-000000000001'::uuid,
         '50000000-0000-4000-8000-000000000002'::uuid),
        ('70000000-0000-4000-8000-000000000003'::uuid, '40000000-0000-4000-8000-000000000003'::uuid,
         '30000000-0000-4000-8000-000000000003'::uuid, '20000000-0000-4000-8000-000000000002'::uuid,
         '50000000-0000-4000-8000-000000000003'::uuid),
        ('70000000-0000-4000-8000-000000000004'::uuid, '40000000-0000-4000-8000-000000000004'::uuid,
         '30000000-0000-4000-8000-000000000004'::uuid, '20000000-0000-4000-8000-000000000002'::uuid,
         '50000000-0000-4000-8000-000000000003'::uuid)
) AS v(assignment_id, doctor_id, specialty_id, branch_id, room_id)
CROSS JOIN (SELECT (date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh'))::date AS day) AS seed
WHERE NOT EXISTS (
    SELECT 1 FROM doctor_assignments a
    WHERE a.doctor_id = v.doctor_id
      AND a.branch_id = v.branch_id
      AND COALESCE(a.room_id::text, '') = COALESCE(v.room_id::text, '')
      AND a.valid_from <= seed.day
      AND (a.valid_to IS NULL OR a.valid_to >= seed.day)
);

-- 12) doctor_schedules PUBLISHED: 7 ngày lịch liên tiếp tính từ hôm nay theo
--     giờ ICT (offset 0..6 trên date_trunc('day', now() theo 'Asia/Ho_Chi_Minh')),
--     2 ca/ngày theo khung work_shifts ở bước 10 (AM 08:00-12:00, PM 13:30-17:30
--     giờ ICT): 4 bác sĩ x 7 ngày x 2 ca = 56 dòng, gồm tối thiểu bắt buộc
--     bác sĩ 0001/0002 ở branch1. starts_at/ends_at đổi sang TIMESTAMPTZ bằng
--     AT TIME ZONE 'Asia/Ho_Chi_Minh' như seeds/demo.sql. published_at = now().
--     Guard NOT EXISTS theo khoảng chồng lấp PUBLISHED của cùng bác sĩ (khớp
--     exclusion constraint ex_doctor_schedules_no_overlap) nên chạy lại cùng
--     cửa sổ ngày không tạo trùng; chạy vào ngày sau sẽ bổ sung các ngày mới.
WITH roster(doctor_id, specialty_id, branch_id, room_id, shift_code, starts_at_time, ends_at_time, created_by_user_id) AS (
    VALUES
        ('40000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid,
         '20000000-0000-4000-8000-000000000001'::uuid, '50000000-0000-4000-8000-000000000001'::uuid,
         'SHIFT_AM', TIME '08:00', TIME '12:00', '00000000-0000-4000-8000-000000000102'::uuid),
        ('40000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid,
         '20000000-0000-4000-8000-000000000001'::uuid, '50000000-0000-4000-8000-000000000001'::uuid,
         'SHIFT_PM', TIME '13:30', TIME '17:30', '00000000-0000-4000-8000-000000000102'::uuid),
        ('40000000-0000-4000-8000-000000000002'::uuid, '30000000-0000-4000-8000-000000000002'::uuid,
         '20000000-0000-4000-8000-000000000001'::uuid, '50000000-0000-4000-8000-000000000002'::uuid,
         'SHIFT_AM', TIME '08:00', TIME '12:00', NULL::uuid),
        ('40000000-0000-4000-8000-000000000002'::uuid, '30000000-0000-4000-8000-000000000002'::uuid,
         '20000000-0000-4000-8000-000000000001'::uuid, '50000000-0000-4000-8000-000000000002'::uuid,
         'SHIFT_PM', TIME '13:30', TIME '17:30', NULL::uuid),
        ('40000000-0000-4000-8000-000000000003'::uuid, '30000000-0000-4000-8000-000000000003'::uuid,
         '20000000-0000-4000-8000-000000000002'::uuid, '50000000-0000-4000-8000-000000000003'::uuid,
         'SHIFT_AM', TIME '08:00', TIME '12:00', NULL::uuid),
        ('40000000-0000-4000-8000-000000000003'::uuid, '30000000-0000-4000-8000-000000000003'::uuid,
         '20000000-0000-4000-8000-000000000002'::uuid, '50000000-0000-4000-8000-000000000003'::uuid,
         'SHIFT_PM', TIME '13:30', TIME '17:30', NULL::uuid),
        ('40000000-0000-4000-8000-000000000004'::uuid, '30000000-0000-4000-8000-000000000004'::uuid,
         '20000000-0000-4000-8000-000000000002'::uuid, '50000000-0000-4000-8000-000000000003'::uuid,
         'SHIFT_AM', TIME '08:00', TIME '12:00', NULL::uuid),
        ('40000000-0000-4000-8000-000000000004'::uuid, '30000000-0000-4000-8000-000000000004'::uuid,
         '20000000-0000-4000-8000-000000000002'::uuid, '50000000-0000-4000-8000-000000000003'::uuid,
         'SHIFT_PM', TIME '13:30', TIME '17:30', NULL::uuid)
), windows AS (
    SELECT r.doctor_id, r.specialty_id, r.branch_id, r.room_id, ws.shift_id,
           r.created_by_user_id,
           (seed.day + r.starts_at_time) AT TIME ZONE 'Asia/Ho_Chi_Minh' AS starts_at,
           (seed.day + r.ends_at_time) AT TIME ZONE 'Asia/Ho_Chi_Minh' AS ends_at
    FROM roster r
    JOIN work_shifts ws
      ON ws.branch_id = r.branch_id AND ws.shift_code = r.shift_code
    CROSS JOIN generate_series(0, 6) AS offset_days(n)
    CROSS JOIN LATERAL (
        SELECT (date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + n) AS day
    ) AS seed
)
INSERT INTO doctor_schedules (
    doctor_id, specialty_id, branch_id, room_id, shift_id,
    starts_at, ends_at, status, published_at, created_by_user_id
)
SELECT w.doctor_id, w.specialty_id, w.branch_id, w.room_id, w.shift_id,
       w.starts_at, w.ends_at, 'PUBLISHED', now(), w.created_by_user_id
FROM windows w
WHERE NOT EXISTS (
    SELECT 1 FROM doctor_schedules s
    WHERE s.doctor_id = w.doctor_id
      AND s.status = 'PUBLISHED'
      AND tstzrange(s.starts_at, s.ends_at, '[)') && tstzrange(w.starts_at, w.ends_at, '[)')
);

-- 13) outbox_events cho các lịch PUBLISHED trong cửa sổ 7 ngày trên, theo đúng
--     mẫu của seeds/demo.sql để worker Provider phát provider.doctor.schedule.changed.v1
--     và Scheduling sinh slot. Guard theo (aggregate_type, aggregate_id, version)
--     nên chạy lại không tạo event trùng cho lịch đã có.
INSERT INTO outbox_events (
    event_id, aggregate_type, aggregate_id, aggregate_version,
    event_type, routing_key, payload, occurred_at
)
SELECT e.event_id, 'DoctorSchedule', e.schedule_id, 1,
       'provider.doctor.schedule.changed.v1', 'provider.doctor.schedule.changed.v1',
       jsonb_build_object(
           'eventId', e.event_id, 'eventType', 'provider.doctor.schedule.changed.v1',
           'eventVersion', 1, 'occurredAt', now(), 'producer', 'PROVIDER_RESOURCE_SERVICE',
           'correlationId', 'provider-demo-seed',
           'aggregateId', e.schedule_id, 'aggregateVersion', 1,
           'data', jsonb_strip_nulls(jsonb_build_object(
               'scheduleId', e.schedule_id, 'doctorId', e.doctor_id,
               'specialtyId', e.specialty_id, 'branchId', e.branch_id,
               'roomId', e.room_id, 'shiftId', e.shift_id,
               'startsAt', e.starts_at, 'endsAt', e.ends_at,
               'changeType', 'PUBLISHED', 'scheduleVersion', 1
           ))
       ), now()
FROM (
    SELECT gen_random_uuid() AS event_id, s.*
    FROM doctor_schedules s
    CROSS JOIN (
        SELECT
            (date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) AS day
    ) AS seed
    WHERE s.status = 'PUBLISHED'
  AND s.doctor_id IN (
      '40000000-0000-4000-8000-000000000001'::uuid,
      '40000000-0000-4000-8000-000000000002'::uuid,
      '40000000-0000-4000-8000-000000000003'::uuid,
      '40000000-0000-4000-8000-000000000004'::uuid
  )
  AND s.starts_at >= (seed.day::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
  AND s.starts_at < ((seed.day + 7)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
  AND COALESCE((to_jsonb(s)->>'schedule_version')::integer, 1) = 1
  AND NOT EXISTS (
      SELECT 1 FROM outbox_events oe
      WHERE oe.aggregate_type = 'DoctorSchedule'
        AND oe.aggregate_id = s.schedule_id
        AND oe.aggregate_version = 1
  )
) e;

COMMIT;
