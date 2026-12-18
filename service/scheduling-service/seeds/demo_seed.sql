-- Scheduling & Queue Service: demo seed (local/demo only).
-- Apply AFTER scheduling_queue.sql (and after seeds/scheduling_seed.sql if you use it; the two compose safely):
--   psql "$SCHEDULING_DB_URL" -X -v ON_ERROR_STOP=1 -f scheduling_queue.sql
--   psql "$SCHEDULING_DB_URL" -X -v ON_ERROR_STOP=1 -f seeds/demo_seed.sql
-- Unlike scheduling_seed.sql this file needs no psql variables: it uses the fixed demo IDs shared with the web
-- mocks (web/src/mocks/fixtures/catalog.ts, queueBoard.ts, providerSchedule.ts).
-- Safe to re-run: policies use ON CONFLICT (policy_name) DO NOTHING and slots use
-- ON CONFLICT (doctor_id, starts_at) DO NOTHING (uq_slots_doctor_start in scheduling_queue.sql), so re-running
-- never duplicates rows and never overwrites existing ones. Each run extends the window to today + 7 days in
-- Asia/Ho_Chi_Minh (the clinic timezone in config.json); slots that do not start in the future are skipped, so a
-- same-day re-run adds nothing.
-- Only default policies, doctor operational status and OPEN slots are seeded. No appointments or queue tickets:
-- create those through the API during the demo.
--
-- Fixed demo IDs (branch 1; branch 2 is unused here):
--   branch_id    20000000-0000-4000-8000-000000000001
--   doctor_id_1  40000000-0000-4000-8000-000000000001  specialty 30000000-0000-4000-8000-000000000001, room 50000000-0000-4000-8000-000000000001
--   doctor_id_2  40000000-0000-4000-8000-000000000002  specialty 30000000-0000-4000-8000-000000000002, room 50000000-0000-4000-8000-000000000002
-- Room IDs: catalog.ts doctor assignments use the non-UUID strings 'room-101'/'room-102', which cannot go into the
-- UUID column; the UUID rooms above come from queueBoard.ts mockRooms (P.203/P.205 at branch 1, mapped to these
-- doctors in mockDoctorStatuses) and providerSchedule.ts PROVIDER_SCHEDULE_ROOM_ID. If the Provider demo seed uses
-- different room UUIDs, change them in the VALUES lists below -- slots.room_id is a plain external reference
-- (no FK) in this database, so a mismatch does not break this seed, it only breaks room consistency.
--
-- Slot grid: 15 minutes (booking_policies.default_slot_duration_minutes, the schedule-sync grid and the
-- insertSlot default in test/helpers.ts), capacity 1 (schema and booking-policy default), booked_count and
-- reserved_count 0, status OPEN, shift_id/provider_schedule_id NULL: slots are seeded directly, not synced from
-- Provider. When a Provider schedule for the same doctor and window is already stored (provider_schedules), the
-- final UPDATE below adopts the seeded slots inside it; otherwise schedule-sync adopts them on the next
-- PUBLISHED sync (generateSlots), so a leave approval still closes them.
-- Two clinic windows per day, 08:00-11:30 and 13:30-17:00 Asia/Ho_Chi_Minh (web mock schedules): 14 + 14 = 28
-- slots per doctor per full day.

-- Default policies (same values as seeds/scheduling_seed.sql; loadQueuePolicy/loadBookingPolicy throw without them).
INSERT INTO booking_policies (
    policy_name, policy_type,
    max_advance_booking_days, max_advance_checkin_days, min_advance_booking_days,
    cancellation_window_minutes, no_show_threshold_minutes,
    allow_online_cancellation, allow_online_reschedule,
    default_slot_duration_minutes, default_slot_capacity)
VALUES ('DEFAULT', 'BOOKING', 30, 7, 0, 15, 15, TRUE, TRUE, 15, 1)
ON CONFLICT (policy_name) DO NOTHING;

INSERT INTO queue_policies (
    policy_name, on_time_priority_score, late_priority_score, walk_in_priority_score,
    grace_period_minutes, average_consultation_minutes)
VALUES ('DEFAULT', 300, 200, 100, 15, 10)
ON CONFLICT (policy_name) DO NOTHING;

INSERT INTO doctor_operational_status (doctor_id, branch_id, room_id, state)
VALUES ('40000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        '50000000-0000-4000-8000-000000000001', 'AVAILABLE'),
       ('40000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
        '50000000-0000-4000-8000-000000000002', 'AVAILABLE')
ON CONFLICT (doctor_id) DO NOTHING;

INSERT INTO slots (
    branch_id, doctor_id, specialty_id, room_id,
    starts_at, ends_at, slot_status, capacity, booked_count, reserved_count)
SELECT '20000000-0000-4000-8000-000000000001'::uuid,
       d.doctor_id,
       d.specialty_id,
       d.room_id,
       grid.starts_at,
       grid.starts_at + INTERVAL '15 minutes',
       'OPEN',
       1, 0, 0
FROM (VALUES
    ('40000000-0000-4000-8000-000000000001'::uuid,
     '30000000-0000-4000-8000-000000000001'::uuid,
     '50000000-0000-4000-8000-000000000001'::uuid),
    ('40000000-0000-4000-8000-000000000002'::uuid,
     '30000000-0000-4000-8000-000000000002'::uuid,
     '50000000-0000-4000-8000-000000000002'::uuid)
) AS d(doctor_id, specialty_id, room_id)
CROSS JOIN generate_series(0, 7) AS day_offset
CROSS JOIN (VALUES (TIME '08:00'), (TIME '13:30')) AS windows(window_start)
CROSS JOIN generate_series(0, 13) AS slot_idx -- 14 starts per window; last ends 11:30 / 17:00 local.
CROSS JOIN LATERAL (
    SELECT (((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + day_offset + windows.window_start)
            + slot_idx * INTERVAL '15 minutes') AT TIME ZONE 'Asia/Ho_Chi_Minh' AS starts_at
) AS grid
WHERE grid.starts_at > now()
ON CONFLICT (doctor_id, starts_at) DO NOTHING;

-- Adopt seeded slots into an already stored Provider schedule (demo_seed re-run after schedule events were
-- consumed). Fresh database: no rows in provider_schedules yet, so this is a no-op and schedule-sync adopts the
-- orphans on the next PUBLISHED sync instead.
UPDATE slots sl SET provider_schedule_id = ps.schedule_id, updated_at = now()
FROM provider_schedules ps
WHERE sl.provider_schedule_id IS NULL
  AND sl.doctor_id = ps.doctor_id
  AND ps.status = 'PUBLISHED'
  AND sl.starts_at >= ps.starts_at AND sl.starts_at < ps.ends_at;
