CREATE TABLE idempotency_records (
    principal_key TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    idempotency_key VARCHAR(120) NOT NULL,
    payload_hash TEXT NOT NULL,
    response_status INTEGER NOT NULL,
    response_body JSONB,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + INTERVAL '24 hours',
    PRIMARY KEY (principal_key, operation_id, idempotency_key)
);
CREATE INDEX ix_provider_idempotency_expiry ON idempotency_records(expires_at);
ALTER TABLE doctor_schedules
    ADD COLUMN schedule_version INTEGER NOT NULL DEFAULT 1 CHECK (schedule_version > 0),
    ADD COLUMN replaces_schedule_id UUID REFERENCES doctor_schedules(schedule_id);
ALTER TABLE rooms ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE doctor_assignments ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE work_shifts ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE doctor_leaves ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE holidays ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE provider_audit_logs ADD COLUMN correlation_id TEXT;
