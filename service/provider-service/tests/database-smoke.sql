BEGIN;

DO $$
DECLARE
    demo_schedule doctor_schedules%ROWTYPE;
BEGIN
    SELECT schedule.* INTO STRICT demo_schedule
    FROM doctor_schedules AS schedule
    JOIN doctors AS doctor USING (doctor_id)
    JOIN doctor_specialties AS doctor_specialty USING (doctor_id, specialty_id)
    JOIN specialties AS specialty USING (specialty_id)
    JOIN branches AS branch USING (branch_id)
    JOIN hospitals AS hospital USING (hospital_id)
    JOIN rooms AS room ON room.room_id = schedule.room_id AND room.branch_id = schedule.branch_id
    JOIN work_shifts AS shift ON shift.shift_id = schedule.shift_id AND shift.branch_id = schedule.branch_id
    JOIN doctor_assignments AS assignment
        ON assignment.doctor_id = schedule.doctor_id
       AND assignment.specialty_id = schedule.specialty_id
       AND assignment.branch_id = schedule.branch_id
       AND assignment.room_id = schedule.room_id
    WHERE doctor.doctor_code = 'DEMO_DOCTOR'
      AND specialty.specialty_code = 'DEMO_GENERAL'
      AND branch.branch_code = 'DEMO_BRANCH'
      AND hospital.hospital_code = 'DEMO_HOSPITAL'
      AND room.room_code = 'DEMO_ROOM'
      AND shift.shift_code = 'DEMO_MORNING'
      AND assignment.valid_from <= (schedule.starts_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
      AND schedule.status = 'PUBLISHED'
    ORDER BY schedule.starts_at DESC
    LIMIT 1;

    BEGIN
        INSERT INTO doctor_schedules (doctor_id, specialty_id, branch_id, starts_at, ends_at, status)
        VALUES (demo_schedule.doctor_id, demo_schedule.specialty_id, demo_schedule.branch_id,
                demo_schedule.starts_at, demo_schedule.ends_at, 'PUBLISHED');
        RAISE EXCEPTION 'Expected an overlapping published schedule to be rejected';
    EXCEPTION WHEN exclusion_violation THEN
        NULL;
    END;

    INSERT INTO doctor_schedules (doctor_id, specialty_id, branch_id, starts_at, ends_at, status)
    VALUES (demo_schedule.doctor_id, demo_schedule.specialty_id, demo_schedule.branch_id,
            demo_schedule.starts_at, demo_schedule.ends_at, 'DRAFT'),
           (demo_schedule.doctor_id, demo_schedule.specialty_id, demo_schedule.branch_id,
            demo_schedule.ends_at, demo_schedule.ends_at + INTERVAL '1 hour', 'PUBLISHED');
END;
$$;

ROLLBACK;
