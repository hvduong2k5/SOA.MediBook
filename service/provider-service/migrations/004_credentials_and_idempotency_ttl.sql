CREATE TABLE credentials (
    credential_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    doctor_id UUID NOT NULL REFERENCES doctors(doctor_id) ON DELETE RESTRICT,
    credential_type VARCHAR(80) NOT NULL,
    credential_number VARCHAR(100) NOT NULL,
    issuer VARCHAR(200) NOT NULL,
    issued_at DATE NOT NULL,
    expires_at DATE,
    verification_status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    verified_by_user_id UUID,
    verified_at TIMESTAMPTZ,
    UNIQUE (doctor_id, credential_type, credential_number),
    CHECK (expires_at IS NULL OR expires_at >= issued_at),
    CHECK (
        (verification_status = 'PENDING' AND verified_by_user_id IS NULL AND verified_at IS NULL)
        OR (verification_status IN ('VERIFIED', 'REJECTED') AND verified_by_user_id IS NOT NULL AND verified_at IS NOT NULL)
    )
);

ALTER TABLE idempotency_records
    ALTER COLUMN expires_at SET DEFAULT now() + INTERVAL '48 hours';

UPDATE idempotency_records SET expires_at = expires_at + INTERVAL '24 hours'
WHERE expires_at > now();
