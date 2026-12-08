-- Synthetic Provider data for a local database. No Identity accounts are created.
BEGIN;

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

INSERT INTO doctor_schedules
    (schedule_id, doctor_id, specialty_id, branch_id, room_id, shift_id,
     starts_at, ends_at, status, published_at)
SELECT '51cda269-fddd-4230-af95-716b76320e1b', assignment.doctor_id, assignment.specialty_id,
       assignment.branch_id, assignment.room_id, shift.shift_id,
       ((assignment.valid_from + 1) + shift.starts_at_time) AT TIME ZONE 'Asia/Ho_Chi_Minh',
       ((assignment.valid_from + 1) + shift.ends_at_time) AT TIME ZONE 'Asia/Ho_Chi_Minh',
       'PUBLISHED', now()
FROM doctor_assignments AS assignment
JOIN work_shifts AS shift USING (branch_id)
WHERE assignment.assignment_id = '87fba5ce-b2bf-4787-b4dd-85915f07e17c'
  AND shift.shift_code = 'DEMO_MORNING'
  AND NOT EXISTS (
      SELECT 1 FROM doctor_schedules WHERE schedule_id = '51cda269-fddd-4230-af95-716b76320e1b'
  )
ON CONFLICT (schedule_id) DO NOTHING;

COMMIT;
