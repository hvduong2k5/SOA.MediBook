-- Initial schema for the reminder_notification_db TypeORM baseline migration.
-- Run through the versioned TypeORM migration runner; do not apply as a second bootstrap.
-- recipient_user_id, target_entity_id and appointment_id are external identifiers; no cross-service FKs.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE reminder_job_status AS ENUM ('PENDING', 'PROCESSING', 'RETRYING', 'SENT', 'CANCELLED', 'FAILED');
CREATE TYPE notification_status AS ENUM ('PENDING', 'SENT', 'FAILED', 'READ');
CREATE TYPE delivery_status AS ENUM ('PENDING', 'SENT', 'FAILED');
CREATE TYPE processed_event_status AS ENUM ('PROCESSING', 'SUCCESS', 'IGNORED', 'FAILED');

CREATE TABLE notification_channels (
    channel_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_code     VARCHAR(50) NOT NULL UNIQUE,
    display_name     VARCHAR(100) NOT NULL,
    provider_name    VARCHAR(100),
    is_active        BOOLEAN NOT NULL DEFAULT FALSE,
    secret_reference VARCHAR(255), -- Opaque Vault/secret-manager reference, never a secret value.
    configuration    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_notification_channel_code CHECK (channel_code ~ '^[A-Z][A-Z0-9_]{1,49}$')
);

CREATE TABLE notification_templates (
    template_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id       UUID NOT NULL REFERENCES notification_channels(channel_id) ON DELETE RESTRICT,
    template_code    VARCHAR(120) NOT NULL,
    locale           VARCHAR(12) NOT NULL DEFAULT 'vi-VN',
    version          INTEGER NOT NULL CHECK (version > 0),
    subject_template TEXT,
    body_template    TEXT NOT NULL,
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_notification_template_version UNIQUE (channel_id, template_code, locale, version)
);
CREATE INDEX ix_notification_templates_lookup
    ON notification_templates (template_code, locale, is_active);

CREATE TABLE notification_preferences (
    preference_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL, -- External IAM identifier.
    channel_id    UUID NOT NULL REFERENCES notification_channels(channel_id) ON DELETE RESTRICT,
    is_enabled    BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_notification_preference_user_channel UNIQUE (user_id, channel_id)
);

CREATE TABLE opt_outs (
    opt_out_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL, -- External IAM identifier.
    channel_id UUID NOT NULL REFERENCES notification_channels(channel_id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_opt_out_user_channel UNIQUE (user_id, channel_id)
);

CREATE TABLE notifications (
    notification_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_user_id UUID NOT NULL, -- External IAM identifier.
    notification_type VARCHAR(100) NOT NULL,
    title             VARCHAR(255) NOT NULL,
    body              TEXT NOT NULL,
    payload           JSONB NOT NULL DEFAULT '{}'::jsonb,
    source_event_id   VARCHAR(160),
    status            notification_status NOT NULL DEFAULT 'PENDING',
    read_at           TIMESTAMPTZ,
    sent_at           TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_notification_event_recipient_type
    ON notifications (source_event_id, recipient_user_id, notification_type)
    WHERE source_event_id IS NOT NULL;
CREATE INDEX ix_notifications_recipient_read_created
    ON notifications (recipient_user_id, read_at, created_at DESC);

CREATE TABLE notification_delivery_logs (
    delivery_log_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    notification_id     UUID NOT NULL REFERENCES notifications(notification_id) ON DELETE CASCADE,
    channel_id          UUID NOT NULL REFERENCES notification_channels(channel_id) ON DELETE RESTRICT,
    attempt_number      INTEGER NOT NULL CHECK (attempt_number > 0),
    status              delivery_status NOT NULL DEFAULT 'PENDING',
    provider_message_id VARCHAR(255),
    failure_code        VARCHAR(100),
    response_summary    TEXT,
    attempted_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at        TIMESTAMPTZ,
    CONSTRAINT uq_notification_delivery_attempt UNIQUE (notification_id, channel_id, attempt_number)
);
CREATE INDEX ix_delivery_logs_status_time ON notification_delivery_logs (status, attempted_at DESC);

CREATE TABLE reminder_jobs (
    reminder_job_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reminder_type    VARCHAR(100) NOT NULL,
    target_type      VARCHAR(80) NOT NULL,
    target_entity_id UUID NOT NULL, -- External identifier owned by Scheduling or Clinical.
    appointment_id  UUID GENERATED ALWAYS AS (
        CASE WHEN target_type = 'APPOINTMENT' THEN target_entity_id ELSE NULL END
    ) STORED,
    recipient_user_id UUID NOT NULL, -- External IAM identifier.
    scheduled_at     TIMESTAMPTZ NOT NULL,
    status           reminder_job_status NOT NULL DEFAULT 'PENDING',
    idempotency_key  VARCHAR(180) NOT NULL UNIQUE,
    source_event_id  VARCHAR(160),
    payload          JSONB NOT NULL DEFAULT '{}'::jsonb,
    attempt_count    INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    max_attempts     INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
    next_attempt_at  TIMESTAMPTZ,
    locked_at        TIMESTAMPTZ,
    locked_by        VARCHAR(120),
    last_error       TEXT,
    sent_at          TIMESTAMPTZ,
    cancelled_at     TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_reminder_job_lock CHECK ((locked_at IS NULL) = (locked_by IS NULL)),
    CONSTRAINT uq_reminder_job_target_time UNIQUE (target_type, target_entity_id, reminder_type, scheduled_at)
);
CREATE UNIQUE INDEX uq_appointment_reminder_time
    ON reminder_jobs (appointment_id, reminder_type, scheduled_at)
    WHERE appointment_id IS NOT NULL;
CREATE INDEX ix_reminder_jobs_due
    ON reminder_jobs (COALESCE(next_attempt_at, scheduled_at), reminder_job_id)
    WHERE status IN ('PENDING', 'RETRYING');
CREATE INDEX ix_reminder_jobs_scheduled_status
    ON reminder_jobs (scheduled_at, status);
CREATE INDEX ix_reminder_jobs_target ON reminder_jobs (target_type, target_entity_id);

CREATE TABLE reminder_attempts (
    reminder_attempt_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reminder_job_id    UUID NOT NULL REFERENCES reminder_jobs(reminder_job_id) ON DELETE CASCADE,
    attempt_number     INTEGER NOT NULL CHECK (attempt_number > 0),
    outcome            VARCHAR(20) NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILURE')),
    error_message      TEXT,
    attempted_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_reminder_attempt_number UNIQUE (reminder_job_id, attempt_number)
);
CREATE INDEX ix_reminder_attempts_job_time ON reminder_attempts (reminder_job_id, attempted_at DESC);

CREATE TABLE processed_events (
    consumer_name VARCHAR(120) NOT NULL,
    event_id      VARCHAR(160) NOT NULL,
    event_type    VARCHAR(160) NOT NULL,
    processed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    status        processed_event_status NOT NULL DEFAULT 'PROCESSING',
    error_message TEXT,
    CONSTRAINT pk_processed_events PRIMARY KEY (consumer_name, event_id)
);
CREATE INDEX ix_processed_events_processed_at ON processed_events (processed_at DESC);

-- Read projections of external account links, maintained from
-- consumer.patient.profile.created.v1 and provider.doctor.account-linked.v1.
CREATE TABLE patient_account_links (
    patient_id UUID PRIMARY KEY,
    user_id    UUID NOT NULL,
    linked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE doctor_account_links (
    doctor_id  UUID PRIMARY KEY,
    user_id    UUID NOT NULL,
    linked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE reminder_event_aggregate_versions (
    aggregate_id UUID PRIMARY KEY,
    event_type VARCHAR(160) NOT NULL,
    aggregate_version BIGINT NOT NULL CHECK (aggregate_version >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE idempotency_records (
    idempotency_record_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    principal_id          UUID NOT NULL,
    operation_id          VARCHAR(160) NOT NULL,
    idempotency_key       VARCHAR(128) NOT NULL,
    payload_hash          CHAR(64) NOT NULL,
    response_status       SMALLINT,
    response_body         JSONB,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at            TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '48 hours'),
    CONSTRAINT uq_idempotency_principal_operation_key UNIQUE (principal_id, operation_id, idempotency_key),
    CONSTRAINT ck_idempotency_expiry CHECK (expires_at > created_at),
    CONSTRAINT ck_idempotency_response_pair CHECK ((response_status IS NULL) = (response_body IS NULL))
);
CREATE INDEX ix_idempotency_records_expiry ON idempotency_records (expires_at);

CREATE TABLE notification_audit_logs (
    audit_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_user_id UUID, -- External IAM identifier; null for system worker.
    entity_type   VARCHAR(80) NOT NULL,
    entity_id     UUID,
    action_code   VARCHAR(100) NOT NULL,
    metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_notification_audit_entity_time ON notification_audit_logs (entity_type, entity_id, occurred_at DESC);

-- The eight Vietnamese in-app templates cover the Epic's core and adjacent notification types.
-- The demo principal UUID matches mockCurrentUser.id in web/src/mocks/fixtures/auth.ts.
INSERT INTO notification_channels (channel_code, display_name, provider_name, is_active) VALUES
    ('IN_APP', 'Thông báo trong ứng dụng', 'INTERNAL', TRUE),
    ('EMAIL', 'Email', NULL, FALSE),
    ('SMS', 'SMS', NULL, FALSE),
    ('PUSH', 'Push notification', NULL, FALSE)
ON CONFLICT (channel_code) DO NOTHING;

INSERT INTO notification_preferences (user_id, channel_id, is_enabled)
SELECT preference.user_id, channel.channel_id, preference.is_enabled
FROM (VALUES
    ('00000000-0000-4000-8000-000000000101'::uuid, 'IN_APP', TRUE),
    ('00000000-0000-4000-8000-000000000101'::uuid, 'EMAIL', FALSE)
) AS preference(user_id, channel_code, is_enabled)
JOIN notification_channels AS channel USING (channel_code)
ON CONFLICT (user_id, channel_id) DO NOTHING;

INSERT INTO notification_templates
    (channel_id, template_code, locale, version, subject_template, body_template, is_active)
SELECT channel.channel_id, template.template_code, 'vi-VN', 1, NULL, template.body_template, TRUE
FROM notification_channels AS channel
CROSS JOIN (VALUES
    ('APPOINTMENT_CONFIRMED', 'Lịch khám của bạn đã được xác nhận.'),
    ('APPOINTMENT_UPDATED', 'Lịch khám của bạn đã thay đổi. Vui lòng kiểm tra chi tiết.'),
    ('APPOINTMENT_REMINDER', 'Bạn có lịch khám sắp tới. Vui lòng kiểm tra thời gian trên MediBook.'),
    ('PATIENT_CHECKED_IN', 'Bệnh nhân đã check-in và đang chờ khám.'),
    ('QUEUE_TICKET_CALLED', 'Đã đến lượt khám của bạn. Vui lòng đến phòng khám.'),
    ('QUEUE_TICKET_UPDATED', 'Trạng thái lượt khám đã thay đổi. Vui lòng kiểm tra bảng hàng đợi.'),
    ('MEDICAL_RECORD_PUBLISHED', 'Kết quả khám đã được công bố. Đăng nhập để xem thông tin được phép truy cập.'),
    ('PATIENT_WELCOME', 'Hồ sơ MediBook của bạn đã sẵn sàng.')
) AS template(template_code, body_template)
WHERE channel.channel_code = 'IN_APP'
ON CONFLICT (channel_id, template_code, locale, version) DO NOTHING;

COMMENT ON TABLE processed_events IS 'Transactional consumer inbox. Commit local effects and status before ACKing the broker message.';
COMMENT ON TABLE idempotency_records IS 'Mutation replay records scoped by principal and operation; expired rows should be cleaned asynchronously.';
COMMENT ON TABLE opt_outs IS 'Explicit channel opt-outs; an opt-out takes precedence over an enabled preference.';
