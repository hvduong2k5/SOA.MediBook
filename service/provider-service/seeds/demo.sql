-- Synthetic Provider data for a local database. No Identity accounts are created.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('provider-write'));

INSERT INTO hospitals (hospital_code, hospital_name)
VALUES ('DEMO_HOSPITAL', 'Bệnh viện Demo MediBook')
ON CONFLICT (hospital_code) DO NOTHING;

INSERT INTO branches (hospital_id, branch_code, branch_name)
SELECT hospital_id, 'DEMO_BRANCH', 'Cơ sở Demo MediBook'
FROM hospitals
WHERE hospital_code = 'DEMO_HOSPITAL'
ON CONFLICT (branch_code) DO NOTHING;

INSERT INTO specialties (specialty_code, specialty_name)
VALUES ('DEMO_GENERAL', 'Nội tổng quát')
ON CONFLICT (specialty_code) DO NOTHING;

INSERT INTO rooms (branch_id, room_code, room_name)
SELECT branch_id, 'DEMO_ROOM', 'Phòng Demo 01'
FROM branches
WHERE branch_code = 'DEMO_BRANCH'
ON CONFLICT (branch_id, room_code) DO NOTHING;

INSERT INTO doctors (doctor_code, first_name, last_name, display_name)
VALUES ('DEMO_DOCTOR', 'Mẫu', 'Bác sĩ', 'Bác sĩ Mẫu')
ON CONFLICT (doctor_code) DO NOTHING;

INSERT INTO doctor_specialties (doctor_id, specialty_id, is_primary)
SELECT doctor_id, specialty_id, TRUE
FROM doctors
CROSS JOIN specialties
WHERE doctor_code = 'DEMO_DOCTOR' AND specialty_code = 'DEMO_GENERAL'
ON CONFLICT (doctor_id, specialty_id) DO NOTHING;

INSERT INTO work_shifts (branch_id, shift_code, shift_name, starts_at_time, ends_at_time)
SELECT branch_id, 'DEMO_MORNING', 'Ca sáng', TIME '08:00', TIME '11:00'
FROM branches
WHERE branch_code = 'DEMO_BRANCH'
ON CONFLICT (branch_id, shift_code) DO NOTHING;

INSERT INTO doctor_assignments
    (assignment_id, doctor_id, specialty_id, branch_id, room_id, valid_from, is_primary)
SELECT '87fba5ce-b2bf-4787-b4dd-85915f07e17c', doctors.doctor_id, specialty_id,
       branches.branch_id, rooms.room_id, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, TRUE
FROM branches
JOIN rooms ON rooms.branch_id = branches.branch_id AND rooms.room_code = 'DEMO_ROOM'
CROSS JOIN doctors
JOIN doctor_specialties USING (doctor_id)
JOIN specialties USING (specialty_id)
WHERE branches.branch_code = 'DEMO_BRANCH'
  AND doctors.doctor_code = 'DEMO_DOCTOR'
  AND specialties.specialty_code = 'DEMO_GENERAL'
ON CONFLICT (assignment_id) DO NOTHING;

INSERT INTO branches (hospital_id, branch_code, branch_name)
SELECT hospital_id, 'DEMO_BRANCH_2', 'Cơ sở Demo MediBook 2'
FROM hospitals WHERE hospital_code = 'DEMO_HOSPITAL'
ON CONFLICT (branch_code) DO NOTHING;

INSERT INTO specialties (specialty_code, specialty_name) VALUES
    ('DEMO_CARDIO', 'Tim mạch'), ('DEMO_DERM', 'Da liễu'), ('DEMO_ENT', 'Tai mũi họng'),
    ('DEMO_PAEDS', 'Nhi khoa'), ('DEMO_EYE', 'Mắt')
ON CONFLICT (specialty_code) DO NOTHING;

INSERT INTO rooms (branch_id, room_code, room_name)
SELECT branch_id, 'DEMO_ROOM_' || n, 'Phòng Demo ' || n
FROM branches CROSS JOIN generate_series(1, 5) AS n
WHERE (branch_code = 'DEMO_BRANCH' AND n > 1) OR branch_code = 'DEMO_BRANCH_2'
ON CONFLICT (branch_id, room_code) DO NOTHING;

INSERT INTO doctors (doctor_code, first_name, last_name, display_name)
SELECT 'DEMO_DOCTOR_' || n, 'Mẫu ' || n, 'Bác sĩ', 'Bác sĩ Mẫu ' || n
FROM generate_series(2, 8) AS n
ON CONFLICT (doctor_code) DO NOTHING;

WITH roster(doctor_code, specialty_code, branch_code, room_code) AS (VALUES
    ('DEMO_DOCTOR_2', 'DEMO_CARDIO', 'DEMO_BRANCH',   'DEMO_ROOM_2'),
    ('DEMO_DOCTOR_3', 'DEMO_DERM',   'DEMO_BRANCH_2', 'DEMO_ROOM_1'),
    ('DEMO_DOCTOR_4', 'DEMO_ENT',    'DEMO_BRANCH_2', 'DEMO_ROOM_2'),
    ('DEMO_DOCTOR_5', 'DEMO_PAEDS',  'DEMO_BRANCH',   'DEMO_ROOM_3'),
    ('DEMO_DOCTOR_6', 'DEMO_EYE',    'DEMO_BRANCH_2', 'DEMO_ROOM_3'),
    ('DEMO_DOCTOR_7', 'DEMO_GENERAL','DEMO_BRANCH',   'DEMO_ROOM_4'),
    ('DEMO_DOCTOR_8', 'DEMO_PAEDS',  'DEMO_BRANCH_2', 'DEMO_ROOM_4')
), linked AS (
    INSERT INTO doctor_specialties (doctor_id, specialty_id, is_primary)
    SELECT doctor_id, specialty_id, TRUE
    FROM roster JOIN doctors USING (doctor_code) JOIN specialties USING (specialty_code)
    ON CONFLICT DO NOTHING
    RETURNING doctor_id, specialty_id
)
INSERT INTO doctor_assignments (doctor_id, specialty_id, branch_id, room_id, valid_from, is_primary)
SELECT d.doctor_id, sp.specialty_id, b.branch_id, r.room_id,
       (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, TRUE
FROM roster JOIN doctors d USING (doctor_code) JOIN specialties sp USING (specialty_code)
JOIN branches b USING (branch_code)
JOIN rooms r ON r.branch_id = b.branch_id AND r.room_code = roster.room_code
WHERE (EXISTS (SELECT 1 FROM linked l WHERE l.doctor_id = d.doctor_id AND l.specialty_id = sp.specialty_id)
    OR EXISTS (SELECT 1 FROM doctor_specialties ds WHERE ds.doctor_id = d.doctor_id AND ds.specialty_id = sp.specialty_id))
  AND NOT EXISTS (
    SELECT 1 FROM doctor_assignments a
    WHERE a.doctor_id = d.doctor_id AND a.branch_id = b.branch_id AND a.room_id = r.room_id
  );

INSERT INTO work_shifts (branch_id, shift_code, shift_name, starts_at_time, ends_at_time)
SELECT branch_id, 'DEMO_MORNING', 'Ca sáng', TIME '08:00', TIME '11:00'
FROM branches WHERE branch_code = 'DEMO_BRANCH_2'
ON CONFLICT (branch_id, shift_code) DO NOTHING;

INSERT INTO medical_services (service_code, specialty_id, service_name, default_duration_minutes)
SELECT 'DEMO_SERVICE_' || n, specialty_id, specialty_name || ' - Khám', 30
FROM unnest(ARRAY['DEMO_GENERAL', 'DEMO_CARDIO', 'DEMO_DERM', 'DEMO_ENT', 'DEMO_PAEDS'])
     WITH ORDINALITY layout(specialty_code, n)
JOIN specialties USING (specialty_code)
ON CONFLICT (service_code) DO NOTHING;

INSERT INTO service_prices (medical_service_id, amount, effective_from)
SELECT m.medical_service_id, 150000, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
FROM medical_services m
WHERE m.service_code IN ('DEMO_SERVICE_1','DEMO_SERVICE_2','DEMO_SERVICE_3','DEMO_SERVICE_4','DEMO_SERVICE_5')
  AND NOT EXISTS (SELECT 1 FROM service_prices p WHERE p.medical_service_id = m.medical_service_id);

INSERT INTO holidays (branch_id, holiday_date, holiday_name)
SELECT branch_id, dates.day, dates.name
FROM branches CROSS JOIN (VALUES
    (DATE '2025-04-30', 'Ngày nghỉ demo 1'), (DATE '2025-05-01', 'Ngày nghỉ demo 2')
) AS dates(day, name)
WHERE branch_code = 'DEMO_BRANCH'
ON CONFLICT (branch_id, holiday_date) WHERE branch_id IS NOT NULL DO NOTHING;

WITH windows AS (
    SELECT a.doctor_id, a.specialty_id, a.branch_id, a.room_id, shift.shift_id,
           local.day, (local.day + shift.starts_at_time) AT TIME ZONE 'Asia/Ho_Chi_Minh' AS starts_at,
           (local.day + shift.ends_at_time) AT TIME ZONE 'Asia/Ho_Chi_Minh' AS ends_at
    FROM doctor_assignments a
    JOIN doctors d USING (doctor_id)
    JOIN specialties sp USING (specialty_id)
    JOIN branches b USING (branch_id)
    JOIN hospitals h USING (hospital_id)
    JOIN rooms r ON r.room_id = a.room_id AND r.branch_id = a.branch_id
    JOIN work_shifts shift ON shift.branch_id = a.branch_id AND shift.shift_code = 'DEMO_MORNING'
    CROSS JOIN generate_series(1, 14) AS offset_days(n)
    CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + n AS day) AS local
    WHERE d.doctor_code IN ('DEMO_DOCTOR', 'DEMO_DOCTOR_2', 'DEMO_DOCTOR_3', 'DEMO_DOCTOR_4')
      AND b.branch_code IN ('DEMO_BRANCH', 'DEMO_BRANCH_2')
      AND d.work_status = 'ACTIVE' AND sp.status = 'ACTIVE' AND b.status = 'ACTIVE'
      AND h.status = 'ACTIVE' AND r.status = 'ACTIVE' AND shift.status = 'ACTIVE'
      AND a.valid_from <= local.day AND (a.valid_to IS NULL OR a.valid_to >= local.day)
), eligible AS (
    SELECT w.* FROM windows w
    WHERE NOT EXISTS (SELECT 1 FROM holidays h WHERE h.holiday_date = w.day AND (h.branch_id IS NULL OR h.branch_id = w.branch_id))
      AND NOT EXISTS (SELECT 1 FROM doctor_leaves l WHERE l.doctor_id = w.doctor_id AND l.status = 'APPROVED'
          AND l.starts_at < w.ends_at AND l.ends_at > w.starts_at)
), inserted AS (
    INSERT INTO doctor_schedules
        (doctor_id, specialty_id, branch_id, room_id, shift_id, starts_at, ends_at, status, published_at)
    SELECT w.doctor_id, w.specialty_id, w.branch_id, w.room_id, w.shift_id, w.starts_at, w.ends_at, 'PUBLISHED', now()
    FROM eligible w
    WHERE NOT EXISTS (SELECT 1 FROM doctor_schedules s WHERE s.doctor_id = w.doctor_id
        AND s.starts_at = w.starts_at AND s.ends_at = w.ends_at)
    ON CONFLICT DO NOTHING
    RETURNING *
), demo_schedules AS (
    SELECT * FROM inserted
    UNION ALL
    SELECT s.* FROM doctor_schedules s
    -- Bootstrap databases seeded before migration 001 have implicit version 1.
    WHERE s.created_by_user_id IS NULL AND s.status = 'PUBLISHED'
      AND COALESCE((to_jsonb(s)->>'schedule_version')::integer, 1) = 1
      AND EXISTS (SELECT 1 FROM eligible w WHERE s.doctor_id = w.doctor_id
          AND s.specialty_id = w.specialty_id AND s.branch_id = w.branch_id
          AND s.room_id = w.room_id AND s.shift_id = w.shift_id
          AND s.starts_at = w.starts_at AND s.ends_at = w.ends_at)
), events AS (
    SELECT gen_random_uuid() AS event_id, 'provider.doctor.schedule.changed.v1' AS event_type, s.*
    FROM demo_schedules s
    WHERE NOT EXISTS (SELECT 1 FROM outbox_events e WHERE e.aggregate_type = 'DoctorSchedule'
        AND e.aggregate_id = s.schedule_id AND e.aggregate_version = 1)
)
INSERT INTO outbox_events
    (event_id, aggregate_type, aggregate_id, aggregate_version, event_type, routing_key, payload, occurred_at)
SELECT e.event_id, 'DoctorSchedule', e.schedule_id, 1, e.event_type, e.event_type,
    jsonb_build_object(
        'eventId', e.event_id, 'eventType', e.event_type, 'eventVersion', 1,
        'occurredAt', now(), 'producer', 'PROVIDER_RESOURCE_SERVICE', 'correlationId', 'provider-demo-seed',
        'aggregateId', e.schedule_id, 'aggregateVersion', 1,
        'data', jsonb_strip_nulls(jsonb_build_object(
            'scheduleId', e.schedule_id, 'doctorId', e.doctor_id, 'specialtyId', e.specialty_id,
            'branchId', e.branch_id, 'roomId', e.room_id, 'shiftId', e.shift_id,
            'startsAt', e.starts_at, 'endsAt', e.ends_at, 'changeType', 'PUBLISHED',
            'scheduleVersion', 1
        ))
    ), now()
FROM events e;

COMMIT;
