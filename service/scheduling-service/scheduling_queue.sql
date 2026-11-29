-- Scheduling & Queue Service
-- Database: scheduling_queue_db
-- Owns appointments, slots, reservations, check-ins and operational queue tickets.
-- patient_id, doctor_id, room_id, branch_id, specialty_id, shift_id and user_id are external UUID references
-- (Database per Service: no physical FK to other services' databases).
-- Safe to re-run: types are guarded, tables/indexes use IF NOT EXISTS, views use CREATE OR REPLACE.
-- Seed data lives in seeds/scheduling_seed.sql; DB tests in tests/scheduling_queue_test.sql.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'appointment_status') THEN
        CREATE TYPE appointment_status AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'EXPIRED');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'booking_source') THEN
        CREATE TYPE booking_source AS ENUM ('ONLINE', 'RECEPTION');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'slot_status') THEN
        CREATE TYPE slot_status AS ENUM ('OPEN', 'CLOSED', 'CANCELLED');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'reservation_status') THEN
        CREATE TYPE reservation_status AS ENUM ('HELD', 'CONVERTED', 'EXPIRED', 'RELEASED');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'queue_ticket_source') THEN
        CREATE TYPE queue_ticket_source AS ENUM ('APPOINTMENT', 'WALK_IN');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'queue_ticket_status') THEN
        CREATE TYPE queue_ticket_status AS ENUM ('WAITING', 'CALLED', 'IN_PROGRESS', 'COMPLETED', 'LATE', 'NO_SHOW', 'TRANSFERRED', 'CANCELLED');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'doctor_operational_state') THEN
        CREATE TYPE doctor_operational_state AS ENUM ('AVAILABLE', 'BUSY', 'ON_BREAK', 'OFFLINE');
    END IF;
END
$$;

CREATE TABLE IF NOT EXISTS booking_policies (
    policy_id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    policy_name            VARCHAR(120) NOT NULL,
    policy_type          VARCHAR(80) NOT NULL,
    max_advance_booking_days INTEGER NOT NULL DEFAULT 30,
    max_advance_checkin_days INTEGER NOT NULL DEFAULT 7,
    min_advance_booking_days  INTEGER NOT NULL DEFAULT 0,
    cancellation_window_minutes INTEGER NOT NULL DEFAULT 15,
    no_show_threshold_minutes INTEGER NOT NULL DEFAULT 15,
    allow_online_cancellation BOOLEAN NOT NULL DEFAULT TRUE,
    allow_online_reschedule   BOOLEAN NOT NULL DEFAULT TRUE,
    default_slot_duration_minutes INTEGER NOT NULL CHECK (default_slot_duration_minutes > 0),
    default_slot_capacity         INTEGER NOT NULL CHECK (default_slot_capacity > 0),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (policy_name)
);

-- Queue priority and grace period (F108/F109). Single source for queue policy; values come from the seed.
CREATE TABLE IF NOT EXISTS queue_policies (
    policy_id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    policy_name                  VARCHAR(120) NOT NULL UNIQUE,
    on_time_priority_score       INTEGER NOT NULL CHECK (on_time_priority_score BETWEEN 0 AND 1000),
    late_priority_score          INTEGER NOT NULL CHECK (late_priority_score BETWEEN 0 AND 1000),
    walk_in_priority_score       INTEGER NOT NULL CHECK (walk_in_priority_score BETWEEN 0 AND 1000),
    grace_period_minutes         INTEGER NOT NULL CHECK (grace_period_minutes >= 0),
    average_consultation_minutes INTEGER NOT NULL CHECK (average_consultation_minutes > 0),
    created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS slots (
    slot_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id         UUID NOT NULL,        -- External Provider branch ID.
    room_id           UUID,               -- External Provider room ID.
    doctor_id         UUID,               -- External Provider doctor ID.
    specialty_id      UUID,               -- External Provider specialty ID.
    shift_id          UUID,               -- External Provider work shift ID.
    starts_at         TIMESTAMPTZ NOT NULL,
    ends_at           TIMESTAMPTZ NOT NULL,
    slot_status       slot_status NOT NULL DEFAULT 'OPEN',
    capacity          INTEGER NOT NULL DEFAULT 1,
    booked_count      INTEGER NOT NULL DEFAULT 0,
    reserved_count    INTEGER NOT NULL DEFAULT 0, -- Reservations currently HELD.
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_slot_times CHECK (ends_at > starts_at),
    CONSTRAINT ck_slot_capacity CHECK (capacity > 0),
    CONSTRAINT ck_slot_counts CHECK (booked_count >= 0 AND reserved_count >= 0),
    -- Last-seat guarantee: holds even under concurrent conditional updates (row lock + CHECK).
    CONSTRAINT ck_slot_not_overbooked CHECK (booked_count + reserved_count <= capacity),
    CONSTRAINT uq_slots_doctor_start UNIQUE (doctor_id, starts_at)
);

CREATE INDEX IF NOT EXISTS ix_slots_branch_time ON slots (branch_id, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS ix_slots_doctor_time ON slots (doctor_id, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS ix_slots_status ON slots (slot_status);

CREATE TABLE IF NOT EXISTS appointments (
    appointment_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    queue_ticket_id    UUID UNIQUE,          -- Set at check-in; NULL until a queue ticket exists.
    patient_id         UUID NOT NULL,        -- External Consumer ID.
    doctor_id          UUID NOT NULL,        -- External Provider ID.
    branch_id          UUID NOT NULL,        -- External Branch ID.
    room_id            UUID,               -- External Room ID.
    specialty_id       UUID,               -- External Provider ID snapshot.
    slot_id            UUID NOT NULL REFERENCES slots(slot_id) ON DELETE RESTRICT,
    appointment_code   VARCHAR(50) NOT NULL UNIQUE,
    source             booking_source NOT NULL DEFAULT 'ONLINE',
    status             appointment_status NOT NULL DEFAULT 'PENDING',
    scheduled_at       TIMESTAMPTZ NOT NULL,
    started_at         TIMESTAMPTZ,
    completed_at       TIMESTAMPTZ,
    cancelled_at       TIMESTAMPTZ,
    cancellation_reason TEXT,
    created_by_user_id UUID, -- External IAM identifier.
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_appointment_schedule CHECK (started_at IS NULL OR completed_at IS NULL OR started_at <= completed_at)
);

CREATE INDEX IF NOT EXISTS ix_appointments_patient_time ON appointments (patient_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS ix_appointments_doctor_time ON appointments (doctor_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS ix_appointments_status ON appointments (status, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS ix_appointments_slot ON appointments (slot_id);
-- A patient holds at most one active appointment per slot (slot capacity may be > 1).
CREATE UNIQUE INDEX IF NOT EXISTS ux_appointments_active_patient_slot
    ON appointments (slot_id, patient_id)
    WHERE status IN ('PENDING', 'CONFIRMED');

CREATE TABLE IF NOT EXISTS reservations (
    reservation_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slot_id           UUID NOT NULL REFERENCES slots(slot_id) ON DELETE CASCADE,
    patient_id        UUID NOT NULL,        -- External Consumer ID.
    appointment_id    UUID REFERENCES appointments(appointment_id) ON DELETE SET NULL, -- Set when CONVERTED.
    reservation_status reservation_status NOT NULL DEFAULT 'HELD',
    reserved_at       TIMESTAMPTZ NOT NULL,
    converted_at      TIMESTAMPTZ,
    expires_at        TIMESTAMPTZ NOT NULL,
    cancelled_at      TIMESTAMPTZ,
    cancellation_reason TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_reservation_lifetime CHECK (expires_at > reserved_at)
);

CREATE INDEX IF NOT EXISTS ix_reservations_slot_id ON reservations (slot_id);
CREATE INDEX IF NOT EXISTS ix_reservations_patient_time ON reservations (patient_id, reserved_at DESC);
CREATE INDEX IF NOT EXISTS ix_reservations_status ON reservations (reservation_status);

CREATE TABLE IF NOT EXISTS queue_tickets (
    queue_ticket_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    appointment_id     UUID REFERENCES appointments(appointment_id) ON DELETE RESTRICT,
    patient_id         UUID NOT NULL,        -- External Consumer ID.
    doctor_id          UUID NOT NULL,        -- External Provider ID.
    branch_id          UUID NOT NULL,        -- External Branch ID.
    room_id            UUID,               -- External Room ID.
    source             queue_ticket_source NOT NULL DEFAULT 'WALK_IN',
    status             queue_ticket_status NOT NULL DEFAULT 'WAITING',
    queue_date         DATE NOT NULL,        -- Operating day of the branch.
    ticket_number      INTEGER NOT NULL CHECK (ticket_number > 0),
    ticket_code        VARCHAR(16) NOT NULL, -- Display code, e.g. A012.
    priority_score     INTEGER NOT NULL CHECK (priority_score BETWEEN 0 AND 1000), -- 300 on time, 200 late, 100 walk-in (queue_policies).
    checked_in_at      TIMESTAMPTZ NOT NULL,
    called_at          TIMESTAMPTZ,
    started_at         TIMESTAMPTZ,
    completed_at       TIMESTAMPTZ,
    cancelled_at       TIMESTAMPTZ,
    cancellation_reason TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_queue_ticket_source CHECK ((source = 'APPOINTMENT') = (appointment_id IS NOT NULL)),
    CONSTRAINT uq_queue_tickets_branch_day_number UNIQUE (branch_id, queue_date, ticket_number)
);

CREATE INDEX IF NOT EXISTS ix_queue_tickets_patient_time ON queue_tickets (patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_queue_tickets_doctor_time ON queue_tickets (doctor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_queue_tickets_status ON queue_tickets (status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_queue_tickets_appointment ON queue_tickets (appointment_id);
-- One APPOINTMENT ticket per appointment (no double check-in); exceptions after grace use a separate WALK_IN ticket.
CREATE UNIQUE INDEX IF NOT EXISTS ux_queue_tickets_appointment
    ON queue_tickets (appointment_id)
    WHERE source = 'APPOINTMENT';
-- Queue order shared by REST snapshot, SSE and call-next: priority_score DESC, checked_in_at ASC, ticket_number ASC.
CREATE INDEX IF NOT EXISTS ix_queue_tickets_order
    ON queue_tickets (branch_id, queue_date, status, priority_score DESC, checked_in_at, ticket_number);

CREATE TABLE IF NOT EXISTS check_ins (
    check_in_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    appointment_id   UUID NOT NULL REFERENCES appointments(appointment_id) ON DELETE CASCADE,
    patient_id       UUID NOT NULL,        -- External Consumer ID.
    checked_in_at    TIMESTAMPTZ NOT NULL,
    check_in_method  VARCHAR(50) NOT NULL DEFAULT 'RECEPTION'
                     CHECK (check_in_method IN ('ONLINE', 'RECEPTION', 'SELF_SERVICE')),
    arrival_type     VARCHAR(20) NOT NULL CHECK (arrival_type IN ('ON_TIME', 'LATE_WITHIN_GRACE')),
    queue_ticket_id  UUID NOT NULL UNIQUE REFERENCES queue_tickets(queue_ticket_id) ON DELETE RESTRICT,
    status           queue_ticket_status NOT NULL DEFAULT 'WAITING',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_checkins_appointment ON check_ins (appointment_id);
CREATE INDEX IF NOT EXISTS ix_checkins_patient_unread ON check_ins (patient_id, checked_in_at DESC)
    WHERE status IN ('WAITING', 'CALLED', 'IN_PROGRESS');
CREATE INDEX IF NOT EXISTS ix_checkins_queue_ticket ON check_ins (queue_ticket_id);

-- Walk-in intake (F045): no fake appointment; the ticket has source WALK_IN.
CREATE TABLE IF NOT EXISTS walk_in_tickets (
    walk_in_ticket_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    queue_ticket_id     UUID NOT NULL UNIQUE REFERENCES queue_tickets(queue_ticket_id) ON DELETE RESTRICT,
    patient_id          UUID NOT NULL,      -- External Consumer ID.
    branch_id           UUID NOT NULL,      -- External Branch ID.
    specialty_id        UUID,               -- External Provider ID.
    requested_doctor_id UUID,               -- External Provider ID.
    reason              TEXT,
    created_by_user_id  UUID,               -- External IAM identifier.
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_walk_in_tickets_branch_time ON walk_in_tickets (branch_id, created_at DESC);

CREATE TABLE IF NOT EXISTS appointment_status_history (
    history_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    appointment_id UUID NOT NULL REFERENCES appointments(appointment_id) ON DELETE CASCADE,
    action_code    VARCHAR(30) NOT NULL CHECK (action_code IN (
                       'CREATED', 'RESCHEDULED', 'CANCELLED', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'EXPIRED', 'NO_SHOW')),
    from_status    appointment_status,
    to_status      appointment_status NOT NULL,
    reason         TEXT,
    actor_user_id  UUID,                    -- External IAM identifier.
    occurred_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_appointment_history_appointment ON appointment_status_history (appointment_id, occurred_at);

CREATE TABLE IF NOT EXISTS appointment_cancellation_logs (
    log_id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    appointment_id   UUID NOT NULL REFERENCES appointments(appointment_id) ON DELETE CASCADE,
    cancelled_by_user_id UUID, -- External IAM identifier.
    cancellation_reason TEXT,
    cancelled_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_cancellation_logs_appointment ON appointment_cancellation_logs (appointment_id);

CREATE TABLE IF NOT EXISTS queue_assignments (
    assignment_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    queue_ticket_id     UUID NOT NULL REFERENCES queue_tickets(queue_ticket_id) ON DELETE CASCADE,
    doctor_id           UUID NOT NULL,      -- External Provider ID.
    room_id             UUID,               -- External Room ID.
    assigned_by_user_id UUID,               -- External IAM identifier.
    assigned_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    unassigned_at       TIMESTAMPTZ,
    reason              TEXT,
    CONSTRAINT ck_queue_assignment_period CHECK (unassigned_at IS NULL OR unassigned_at >= assigned_at)
);

CREATE INDEX IF NOT EXISTS ix_queue_assignments_ticket ON queue_assignments (queue_ticket_id, assigned_at);
-- At most one current assignment per ticket.
CREATE UNIQUE INDEX IF NOT EXISTS ux_queue_assignments_current
    ON queue_assignments (queue_ticket_id)
    WHERE unassigned_at IS NULL;

CREATE TABLE IF NOT EXISTS queue_transfer_histories (
    transfer_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    queue_ticket_id        UUID NOT NULL REFERENCES queue_tickets(queue_ticket_id) ON DELETE CASCADE,
    branch_id              UUID NOT NULL,   -- External Branch ID.
    from_doctor_id         UUID NOT NULL,   -- External Provider ID.
    to_doctor_id           UUID NOT NULL,   -- External Provider ID.
    from_room_id           UUID,
    to_room_id             UUID,
    reason                 TEXT NOT NULL,
    transferred_by_user_id UUID,            -- External IAM identifier.
    transferred_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_queue_transfers_ticket ON queue_transfer_histories (queue_ticket_id, transferred_at);
CREATE INDEX IF NOT EXISTS ix_queue_transfers_branch_time ON queue_transfer_histories (branch_id, transferred_at DESC);

-- Status timeline of a queue ticket (GET /queue-tickets/{id}/events).
CREATE TABLE IF NOT EXISTS queue_ticket_events (
    queue_event_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    queue_ticket_id UUID NOT NULL REFERENCES queue_tickets(queue_ticket_id) ON DELETE CASCADE,
    event_type      VARCHAR(50) NOT NULL,
    from_status     queue_ticket_status,
    to_status       queue_ticket_status NOT NULL,
    actor_user_id   UUID,                   -- External IAM identifier.
    reason          TEXT,
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_queue_ticket_events_ticket ON queue_ticket_events (queue_ticket_id, occurred_at);

CREATE TABLE IF NOT EXISTS doctor_operational_status (
    doctor_id               UUID PRIMARY KEY, -- External Provider ID.
    branch_id               UUID,             -- External Branch ID.
    room_id                 UUID,             -- External Room ID.
    state                   doctor_operational_state NOT NULL,
    current_queue_ticket_id UUID REFERENCES queue_tickets(queue_ticket_id) ON DELETE SET NULL,
    note                    TEXT,
    updated_by_user_id      UUID,             -- External IAM identifier.
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Idempotency-Key store for mutations (see database.md §1.10). Retention: expires_at, default 48 hours.
CREATE TABLE IF NOT EXISTS idempotency_records (
    idempotency_record_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    principal_key           VARCHAR(200) NOT NULL, -- user:<uuid> or service:<client-id>; public routes use a stable client identity.
    operation_scope         VARCHAR(180) NOT NULL, -- Versioned operationId or HTTP method + normalized path.
    idempotency_key         VARCHAR(128) NOT NULL, -- Contract IdempotencyKey: minLength 8, maxLength 128.
    request_hash            CHAR(64) NOT NULL,     -- SHA-256 hex digest of the canonical request payload.
    state                   VARCHAR(16) NOT NULL DEFAULT 'IN_PROGRESS' CHECK (state IN ('IN_PROGRESS', 'COMPLETED')),
    response_status         SMALLINT,
    response_body_encrypted BYTEA,                 -- Encrypted at application layer.
    response_key_version    VARCHAR(80),
    resource_type           VARCHAR(80),
    resource_id             UUID,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at              TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '48 hours'),
    completed_at            TIMESTAMPTZ,
    CONSTRAINT uq_idempotency_principal_operation_key UNIQUE (principal_key, operation_scope, idempotency_key),
    CONSTRAINT ck_idempotency_completion CHECK (
        (state = 'IN_PROGRESS' AND completed_at IS NULL)
        OR (state = 'COMPLETED' AND completed_at IS NOT NULL AND response_status IS NOT NULL)),
    CONSTRAINT ck_idempotency_expiry CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS ix_idempotency_expires ON idempotency_records (expires_at);

-- Appointment codes APT-YYYYMMDD-NNNNNN (date of the visit + global sequence).
CREATE SEQUENCE IF NOT EXISTS appointment_code_seq;

-- Operational audit trail (F111, GET /admin/scheduling-audit-logs): policy changes, dispatch, transfers.
-- detail holds before/after values and reason codes only; never PHI.
CREATE TABLE IF NOT EXISTS scheduling_audit_logs (
    audit_log_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_user_id UUID,                     -- External IAM identifier; NULL for system jobs.
    action        VARCHAR(80) NOT NULL,     -- e.g. QUEUE_POLICY_UPDATED, QUEUE_TICKET_TRANSFERRED.
    resource_type VARCHAR(80) NOT NULL,     -- e.g. QUEUE_POLICY, QUEUE_TICKET.
    resource_id   UUID,
    branch_id     UUID,                     -- External Branch ID.
    detail        JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_scheduling_audit_time ON scheduling_audit_logs (occurred_at DESC);
CREATE INDEX IF NOT EXISTS ix_scheduling_audit_actor_time ON scheduling_audit_logs (actor_user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS ix_scheduling_audit_resource ON scheduling_audit_logs (resource_type, resource_id);

-- Service-level counters and views for dashboards.
CREATE OR REPLACE VIEW v_appointments_by_status AS
SELECT status, COUNT(*)::BIGINT AS appointment_count
FROM appointments
GROUP BY status;

CREATE OR REPLACE VIEW v_slots_by_status AS
SELECT slot_status, COUNT(*)::BIGINT AS slot_count
FROM slots
GROUP BY slot_status;

-- Transactional Outbox migration. Apply once to this service-owned database.
-- Insert the outbox row in the SAME business transaction as the aggregate update.
CREATE TABLE IF NOT EXISTS outbox_events (
    event_id           UUID PRIMARY KEY, -- Reuse the event envelope eventId.
    aggregate_type     VARCHAR(100) NOT NULL,
    aggregate_id       UUID NOT NULL,
    aggregate_version  BIGINT,
    event_type         VARCHAR(180) NOT NULL,
    routing_key        VARCHAR(180) NOT NULL,
    payload            JSONB NOT NULL, -- Full event envelope; do not put PHI/PII in it.
    headers            JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at        TIMESTAMPTZ NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    available_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    publish_attempts   INTEGER NOT NULL DEFAULT 0 CHECK (publish_attempts >= 0),
    locked_by          VARCHAR(120),
    locked_until       TIMESTAMPTZ,
    published_at       TIMESTAMPTZ,
    last_error         TEXT,
    CONSTRAINT ck_outbox_lease CHECK ((locked_by IS NULL AND locked_until IS NULL) OR (locked_by IS NOT NULL AND locked_until IS NOT NULL)),
    CONSTRAINT ck_outbox_published_unlock CHECK (published_at IS NULL OR (locked_by IS NULL AND locked_until IS NULL))
);
CREATE INDEX IF NOT EXISTS ix_outbox_ready
    ON outbox_events (available_at, created_at)
    WHERE published_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_outbox_aggregate_version
    ON outbox_events (aggregate_type, aggregate_id, aggregate_version);

-- ---------- Provider schedule sync and consumer inbox (#32) ----------
-- Inbox: one row per consumed eventId, written in the same transaction as the handling (dedupe before ACK).
CREATE TABLE IF NOT EXISTS inbox_messages (
    event_id          UUID PRIMARY KEY,
    consumer_name     VARCHAR(120) NOT NULL,
    event_type        VARCHAR(180) NOT NULL,
    received_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    processing_status VARCHAR(32) NOT NULL DEFAULT 'PROCESSED' CHECK (processing_status IN ('PROCESSED', 'STALE')),
    error_message     TEXT
);
CREATE INDEX IF NOT EXISTS ix_inbox_consumer_time ON inbox_messages (consumer_name, processed_at DESC);

-- Local copy of Provider schedules built from provider.doctor.schedule.changed.v1 (Provider stays the source).
CREATE TABLE IF NOT EXISTS provider_schedules (
    schedule_id      UUID PRIMARY KEY,      -- External Provider schedule ID.
    doctor_id        UUID NOT NULL,         -- External Provider doctor ID.
    branch_id        UUID NOT NULL,         -- External Provider branch ID.
    specialty_id     UUID,
    room_id          UUID,
    shift_id         UUID,
    starts_at        TIMESTAMPTZ NOT NULL,
    ends_at          TIMESTAMPTZ NOT NULL,
    status           VARCHAR(20) NOT NULL CHECK (status IN ('PUBLISHED', 'CANCELLED')),
    schedule_version BIGINT NOT NULL CHECK (schedule_version > 0),
    last_event_id    UUID NOT NULL,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_provider_schedule_times CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS ix_provider_schedules_time ON provider_schedules (starts_at, ends_at);

ALTER TABLE slots ADD COLUMN IF NOT EXISTS provider_schedule_id UUID; -- Schedule the slot was generated from.
CREATE INDEX IF NOT EXISTS ix_slots_provider_schedule ON slots (provider_schedule_id, starts_at)
    WHERE provider_schedule_id IS NOT NULL;

-- Active appointments left on slots closed by a schedule change; the branch desk resolves them (demo-scope rule 5).
CREATE TABLE IF NOT EXISTS schedule_affected_appointments (
    affected_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    appointment_id UUID NOT NULL REFERENCES appointments(appointment_id) ON DELETE CASCADE,
    schedule_id    UUID NOT NULL,
    branch_id      UUID NOT NULL,
    doctor_id      UUID NOT NULL,
    change_type    VARCHAR(30) NOT NULL,
    detected_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at    TIMESTAMPTZ,
    CONSTRAINT uq_schedule_affected_appointment UNIQUE (appointment_id, schedule_id)
);
CREATE INDEX IF NOT EXISTS ix_schedule_affected_open ON schedule_affected_appointments (branch_id, detected_at)
    WHERE resolved_at IS NULL;
