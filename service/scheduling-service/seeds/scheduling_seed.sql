-- Scheduling & Queue Service: demo seed (issue #27, F106/F107/F108/F109/F051).
-- Run after scheduling_queue.sql. Safe to re-run (ON CONFLICT DO NOTHING).
-- Doctor and branch IDs are owned by Provider / Resource Service; pass the real IDs from the Provider seed:
--   psql "$SCHEDULING_DB_URL" -X -v ON_ERROR_STOP=1 \
--        -v doctor_id_1=<uuid> -v doctor_id_2=<uuid> -v branch_id=<uuid> -f scheduling_seed.sql
-- No hard-coded UUIDs (demo-scope: "Ghi chú về tài khoản demo").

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

\if :{?doctor_id_1}
\else
\warn 'Missing psql variable doctor_id_1 (pass -v doctor_id_1=<Provider doctor UUID>).'
DO $$ BEGIN RAISE EXCEPTION 'scheduling_seed.sql: missing psql variable doctor_id_1'; END $$;
\endif
\if :{?doctor_id_2}
\else
\warn 'Missing psql variable doctor_id_2 (pass -v doctor_id_2=<Provider doctor UUID>).'
DO $$ BEGIN RAISE EXCEPTION 'scheduling_seed.sql: missing psql variable doctor_id_2'; END $$;
\endif
\if :{?branch_id}
\else
\warn 'Missing psql variable branch_id (pass -v branch_id=<Provider branch UUID>).'
DO $$ BEGIN RAISE EXCEPTION 'scheduling_seed.sql: missing psql variable branch_id'; END $$;
\endif

INSERT INTO doctor_operational_status (doctor_id, branch_id, state)
VALUES (:'doctor_id_1', :'branch_id', 'AVAILABLE'),
       (:'doctor_id_2', :'branch_id', 'AVAILABLE')
ON CONFLICT (doctor_id) DO NOTHING;
