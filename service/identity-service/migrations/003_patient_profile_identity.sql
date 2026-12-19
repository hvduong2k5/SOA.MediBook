BEGIN;

-- Consumer remains the source of truth for patient profiles. Identity keeps the
-- linked Consumer ID so patient SELF claims use the same ID as Scheduling.
CREATE TABLE IF NOT EXISTS user_patient_profiles (
    user_id UUID PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    patient_id UUID NOT NULL UNIQUE,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;
