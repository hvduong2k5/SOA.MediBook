BEGIN;

-- Consumer remains the source of truth for patient profiles. Identity stores the
-- linked Consumer ID for /auth/me and patient SELF token claims.
CREATE TABLE IF NOT EXISTS user_patient_profiles (
    user_id UUID PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    patient_id UUID NOT NULL UNIQUE,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;
