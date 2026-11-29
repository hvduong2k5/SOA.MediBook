-- DB tests for scheduling_queue_db (issue #27).
-- Run against an EMPTY, disposable PostgreSQL database, from this directory:
--   psql "$SCHEDULING_DB_URL" -X -v ON_ERROR_STOP=1 \
--        -v doctor_id_1=<uuid> -v doctor_id_2=<uuid> -v branch_id=<uuid> \
--        -f scheduling_queue_test.sql
-- The script stops at the first failure; the last line printed on success is "ALL SCHEDULING DB TESTS PASSED".

\set QUIET on
-- Query results are not needed; assertions report through NOTICE (stderr) and \echo.
\o /dev/null

-- Bootstrap twice: the schema file must be safe to re-run.
SET client_min_messages = warning;
\ir ../scheduling_queue.sql
\ir ../scheduling_queue.sql
\ir ../seeds/scheduling_seed.sql
\ir ../seeds/scheduling_seed.sql
RESET client_min_messages;
\echo 'ok  schema and seed re-run cleanly'

CREATE FUNCTION pg_temp.expect_sqlstate(stmt text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE stmt;
    RAISE EXCEPTION 'expected SQLSTATE % but statement succeeded: %', expected, stmt;
EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected THEN
        RAISE NOTICE 'ok  [%] %', expected, left(regexp_replace(stmt, '\s+', ' ', 'g'), 90);
    ELSE
        RAISE;
    END IF;
END
$$;

-- Seed: exactly one DEFAULT policy of each kind, with demo values.
DO $$
BEGIN
    ASSERT (SELECT count(*) FROM booking_policies) = 1, 'booking_policies should have 1 row after seeding twice';
    ASSERT (SELECT count(*) FROM queue_policies) = 1, 'queue_policies should have 1 row after seeding twice';
    ASSERT (SELECT (on_time_priority_score, late_priority_score, walk_in_priority_score, grace_period_minutes)
              = (300, 200, 100, 15) FROM queue_policies WHERE policy_name = 'DEFAULT'),
           'queue policy must be 300/200/100 with 15 minutes grace';
    ASSERT (SELECT (no_show_threshold_minutes, default_slot_duration_minutes, default_slot_capacity)
              = (15, 15, 1) FROM booking_policies WHERE policy_name = 'DEFAULT'),
           'booking policy defaults must be no-show 15, slot 15 minutes, capacity 1';
    ASSERT (SELECT count(*) FROM doctor_operational_status WHERE state = 'AVAILABLE') = 2,
           'two seeded doctors must be AVAILABLE';
    RAISE NOTICE 'ok  seed values';
END
$$;

-- Fixtures (random UUIDs, created at run time).
SELECT gen_random_uuid() AS patient_a, gen_random_uuid() AS patient_b, gen_random_uuid() AS patient_c,
       gen_random_uuid() AS slot_id, gen_random_uuid() AS slot_big \gset

INSERT INTO slots (slot_id, branch_id, doctor_id, starts_at, ends_at, capacity)
VALUES (:'slot_id', :'branch_id', :'doctor_id_1', '2026-12-01T02:00:00Z', '2026-12-01T02:15:00Z', 1),
       (:'slot_big', :'branch_id', :'doctor_id_1', '2026-12-01T02:15:00Z', '2026-12-01T02:30:00Z', 2);

-- Slot constraints.
SELECT pg_temp.expect_sqlstate(format(
    'UPDATE slots SET booked_count = 1, reserved_count = 1 WHERE slot_id = %L', :'slot_id'), '23514');
SELECT pg_temp.expect_sqlstate(format(
    'INSERT INTO slots (branch_id, doctor_id, starts_at, ends_at, capacity) VALUES (%L, %L, %L, %L, 0)',
    :'branch_id', :'doctor_id_2', '2026-12-02T02:00:00Z', '2026-12-02T02:15:00Z'), '23514');
SELECT pg_temp.expect_sqlstate(format(
    'INSERT INTO slots (branch_id, doctor_id, starts_at, ends_at) VALUES (%L, %L, %L, %L)',
    :'branch_id', :'doctor_id_2', '2026-12-02T02:15:00Z', '2026-12-02T02:00:00Z'), '23514');
SELECT pg_temp.expect_sqlstate(format(
    'INSERT INTO slots (branch_id, doctor_id, starts_at, ends_at) VALUES (%L, %L, %L, %L)',
    :'branch_id', :'doctor_id_1', '2026-12-01T02:00:00Z', '2026-12-01T02:15:00Z'), '23505');

-- The conditional "hold the last seat" update succeeds once, then matches no row.
DO $$
DECLARE
    first_rows int;
    second_rows int;
    hold text := $q$
        UPDATE slots SET reserved_count = reserved_count + 1
        WHERE slot_id = $1 AND slot_status = 'OPEN' AND booked_count + reserved_count < capacity$q$;
    target uuid := (SELECT slot_id FROM slots WHERE capacity = 1 AND starts_at = '2026-12-01T02:00:00Z');
BEGIN
    EXECUTE hold USING target;
    GET DIAGNOSTICS first_rows = ROW_COUNT;
    EXECUTE hold USING target;
    GET DIAGNOSTICS second_rows = ROW_COUNT;
    ASSERT first_rows = 1 AND second_rows = 0, format('hold rows: first=%s second=%s', first_rows, second_rows);
    RAISE NOTICE 'ok  conditional hold cannot exceed capacity';
END
$$;

-- Appointments: one active booking per patient per slot.
INSERT INTO appointments (appointment_code, patient_id, doctor_id, branch_id, slot_id, scheduled_at)
VALUES ('APT-T-0001', :'patient_a', :'doctor_id_1', :'branch_id', :'slot_big', '2026-12-01T02:15:00Z');
SELECT pg_temp.expect_sqlstate(format(
    'INSERT INTO appointments (appointment_code, patient_id, doctor_id, branch_id, slot_id, scheduled_at) '
    'VALUES (%L, %L, %L, %L, %L, %L)',
    'APT-T-0002', :'patient_a', :'doctor_id_1', :'branch_id', :'slot_big', '2026-12-01T02:15:00Z'), '23505');
UPDATE appointments SET status = 'CANCELLED', cancelled_at = now() WHERE appointment_code = 'APT-T-0001';
INSERT INTO appointments (appointment_code, patient_id, doctor_id, branch_id, slot_id, scheduled_at)
VALUES ('APT-T-0003', :'patient_a', :'doctor_id_1', :'branch_id', :'slot_big', '2026-12-01T02:15:00Z');
\echo 'ok  re-booking after cancellation is allowed'
INSERT INTO appointments (appointment_code, patient_id, doctor_id, branch_id, slot_id, scheduled_at)
VALUES ('APT-T-0004', :'patient_b', :'doctor_id_1', :'branch_id', :'slot_big', '2026-12-01T02:15:00Z');
SELECT appointment_id AS appt_a FROM appointments WHERE appointment_code = 'APT-T-0003' \gset
SELECT appointment_id AS appt_b FROM appointments WHERE appointment_code = 'APT-T-0004' \gset

SELECT pg_temp.expect_sqlstate(format(
    'INSERT INTO appointment_status_history (appointment_id, action_code, to_status) VALUES (%L, %L, %L)',
    :'appt_a', 'TELEPORTED', 'PENDING'), '23514');

-- Queue tickets.
INSERT INTO queue_tickets (appointment_id, patient_id, doctor_id, branch_id, source, queue_date,
                           ticket_number, ticket_code, priority_score, checked_in_at)
VALUES (NULL, :'patient_c', :'doctor_id_1', :'branch_id', 'WALK_IN', '2026-12-01', 1, 'A001', 100, '2026-12-01T01:50:00Z'),
       (:'appt_b', :'patient_b', :'doctor_id_1', :'branch_id', 'APPOINTMENT', '2026-12-01', 2, 'A002', 200, '2026-12-01T02:20:00Z'),
       (:'appt_a', :'patient_a', :'doctor_id_1', :'branch_id', 'APPOINTMENT', '2026-12-01', 3, 'A003', 300, '2026-12-01T02:25:00Z');

SELECT pg_temp.expect_sqlstate(format(
    'INSERT INTO queue_tickets (appointment_id, patient_id, doctor_id, branch_id, source, queue_date, '
    'ticket_number, ticket_code, priority_score, checked_in_at) VALUES (%L, %L, %L, %L, %L, %L, 4, %L, 300, now())',
    :'appt_a', :'patient_a', :'doctor_id_1', :'branch_id', 'APPOINTMENT', '2026-12-01', 'A004'), '23505');
SELECT pg_temp.expect_sqlstate(format(
    'INSERT INTO queue_tickets (patient_id, doctor_id, branch_id, source, queue_date, '
    'ticket_number, ticket_code, priority_score, checked_in_at) VALUES (%L, %L, %L, %L, %L, 1, %L, 100, now())',
    :'patient_c', :'doctor_id_2', :'branch_id', 'WALK_IN', '2026-12-01', 'A001'), '23505');
SELECT pg_temp.expect_sqlstate(format(
    'INSERT INTO queue_tickets (patient_id, doctor_id, branch_id, source, queue_date, '
    'ticket_number, ticket_code, priority_score, checked_in_at) VALUES (%L, %L, %L, %L, %L, 9, %L, 1001, now())',
    :'patient_c', :'doctor_id_1', :'branch_id', 'WALK_IN', '2026-12-01', 'A009'), '23514');
SELECT pg_temp.expect_sqlstate(format(
    'INSERT INTO queue_tickets (appointment_id, patient_id, doctor_id, branch_id, source, queue_date, '
    'ticket_number, ticket_code, priority_score, checked_in_at) VALUES (%L, %L, %L, %L, %L, %L, 10, %L, 100, now())',
    :'appt_b', :'patient_b', :'doctor_id_1', :'branch_id', 'WALK_IN', '2026-12-01', 'A010'), '23514');
SELECT pg_temp.expect_sqlstate(format(
    'INSERT INTO queue_tickets (patient_id, doctor_id, branch_id, source, queue_date, '
    'ticket_number, ticket_code, priority_score, checked_in_at) VALUES (%L, %L, %L, %L, %L, 11, %L, 300, now())',
    :'patient_c', :'doctor_id_1', :'branch_id', 'APPOINTMENT', '2026-12-01', 'A011'), '23514');

-- Queue order: priority_score DESC, checked_in_at ASC, ticket_number ASC.
DO $$
DECLARE
    got text;
BEGIN
    SELECT string_agg(ticket_code, ',' ORDER BY priority_score DESC, checked_in_at, ticket_number)
      INTO got
      FROM queue_tickets
     WHERE queue_date = '2026-12-01' AND status = 'WAITING';
    ASSERT got = 'A003,A002,A001', format('queue order was %s', got);
    RAISE NOTICE 'ok  queue order 300 > 200 > 100';
END
$$;

-- Check-in references a real queue ticket and validates its fields.
SELECT queue_ticket_id AS ticket_a FROM queue_tickets WHERE ticket_code = 'A003' \gset
INSERT INTO check_ins (appointment_id, patient_id, checked_in_at, check_in_method, arrival_type, queue_ticket_id)
VALUES (:'appt_a', :'patient_a', '2026-12-01T02:25:00Z', 'RECEPTION', 'ON_TIME', :'ticket_a');
SELECT pg_temp.expect_sqlstate(format(
    'INSERT INTO check_ins (appointment_id, patient_id, checked_in_at, check_in_method, arrival_type, queue_ticket_id) '
    'VALUES (%L, %L, now(), %L, %L, %L)',
    :'appt_b', :'patient_b', 'TELEPATHY', 'ON_TIME', gen_random_uuid()), '23514');
SELECT pg_temp.expect_sqlstate(format(
    'INSERT INTO check_ins (appointment_id, patient_id, checked_in_at, check_in_method, arrival_type, queue_ticket_id) '
    'VALUES (%L, %L, now(), %L, %L, %L)',
    :'appt_b', :'patient_b', 'RECEPTION', 'ON_TIME', gen_random_uuid()), '23503');

-- Idempotency records.
INSERT INTO idempotency_records (principal_key, operation_scope, idempotency_key, request_hash)
VALUES ('user:t1', 'createAppointment', 'key-0001', repeat('a', 64));
SELECT pg_temp.expect_sqlstate(
    'INSERT INTO idempotency_records (principal_key, operation_scope, idempotency_key, request_hash) '
    'VALUES (''user:t1'', ''createAppointment'', ''key-0001'', repeat(''b'', 64))', '23505');
SELECT pg_temp.expect_sqlstate(
    'UPDATE idempotency_records SET state = ''COMPLETED'' WHERE idempotency_key = ''key-0001''', '23514');
DO $$
BEGIN
    ASSERT (SELECT expires_at - created_at FROM idempotency_records WHERE idempotency_key = 'key-0001')
           = interval '48 hours', 'idempotency TTL must default to 48 hours';
    RAISE NOTICE 'ok  idempotency TTL 48h';
END
$$;

-- ---------- idempotency key length and appointment code sequence (#28) ----------
DO $$
BEGIN
    INSERT INTO idempotency_records (principal_key, operation_scope, idempotency_key, request_hash)
    VALUES ('user:x', 'createSlotReservation', repeat('k', 128), repeat('b', 64));
    ASSERT nextval('appointment_code_seq') > 0, 'appointment_code_seq must exist';
    RAISE NOTICE 'ok  128-char idempotency key and appointment_code_seq';
END
$$;

-- ---------- scheduling_audit_logs ----------
SELECT pg_temp.expect_sqlstate(
    'INSERT INTO scheduling_audit_logs (resource_type) VALUES (''QUEUE_POLICY'')', '23502');
DO $$
DECLARE d jsonb;
BEGIN
    INSERT INTO scheduling_audit_logs (action, resource_type) VALUES ('QUEUE_POLICY_UPDATED', 'QUEUE_POLICY')
    RETURNING detail INTO d;
    ASSERT d = '{}'::jsonb, 'audit detail must default to an empty object';
    RAISE NOTICE 'ok  audit log insert with defaults';
END
$$;

-- ---------- schedule sync and inbox (#32) ----------
SELECT pg_temp.expect_sqlstate(
    'INSERT INTO inbox_messages (event_id, consumer_name, event_type, processing_status)
     VALUES (gen_random_uuid(), ''c'', ''t'', ''DONE'')', '23514');
SELECT pg_temp.expect_sqlstate(
    'INSERT INTO provider_schedules (schedule_id, doctor_id, branch_id, starts_at, ends_at, status, schedule_version, last_event_id)
     VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), now(), now() - interval ''1 hour'', ''PUBLISHED'', 1, gen_random_uuid())', '23514');
DO $$
DECLARE e uuid := gen_random_uuid(); a uuid; s uuid := gen_random_uuid();
BEGIN
    INSERT INTO inbox_messages (event_id, consumer_name, event_type) VALUES (e, 'c', 't');
    BEGIN
        INSERT INTO inbox_messages (event_id, consumer_name, event_type) VALUES (e, 'c', 't');
        RAISE EXCEPTION 'duplicate inbox event_id must be rejected';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    ASSERT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'slots' AND column_name = 'provider_schedule_id'),
        'slots.provider_schedule_id must exist';
    INSERT INTO slots (branch_id, doctor_id, starts_at, ends_at, booked_count, provider_schedule_id)
    VALUES (gen_random_uuid(), gen_random_uuid(), now() + interval '9 days', now() + interval '9 days 15 minutes', 1, s);
    INSERT INTO appointments (patient_id, doctor_id, branch_id, slot_id, appointment_code, source, status, scheduled_at)
    SELECT gen_random_uuid(), doctor_id, branch_id, slot_id, 'APT-SQL-32', 'ONLINE', 'CONFIRMED', starts_at
    FROM slots WHERE provider_schedule_id = s RETURNING appointment_id INTO a;
    BEGIN
        INSERT INTO schedule_affected_appointments (appointment_id, schedule_id, branch_id, doctor_id, change_type)
        SELECT appointment_id, s, branch_id, doctor_id, 'CANCELLED' FROM appointments WHERE appointment_id = a;
        BEGIN
            INSERT INTO schedule_affected_appointments (appointment_id, schedule_id, branch_id, doctor_id, change_type)
            SELECT appointment_id, s, branch_id, doctor_id, 'CANCELLED' FROM appointments WHERE appointment_id = a;
            RAISE EXCEPTION 'an appointment is listed once per schedule';
        EXCEPTION WHEN unique_violation THEN NULL;
        END;
    END;
    RAISE NOTICE 'ok  inbox dedupe, provider schedule checks, affected appointments unique';
END
$$;

\echo 'ALL SCHEDULING DB TESTS PASSED'
