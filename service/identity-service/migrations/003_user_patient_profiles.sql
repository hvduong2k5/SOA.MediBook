-- Identity-owned mapping to the Consumer-owned patient record.
CREATE TABLE IF NOT EXISTS user_patient_profiles (
    user_id UUID PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    patient_id UUID NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
