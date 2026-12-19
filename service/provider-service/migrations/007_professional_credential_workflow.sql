ALTER TABLE credentials
    ADD COLUMN credential_version INTEGER NOT NULL DEFAULT 1 CHECK (credential_version > 0),
    ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ADD COLUMN active_document_id UUID;

CREATE INDEX ix_credentials_doctor ON credentials (doctor_id, credential_id);

CREATE TABLE credential_documents (
    document_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    credential_id UUID NOT NULL REFERENCES credentials(credential_id) ON DELETE RESTRICT,
    credential_version INTEGER NOT NULL CHECK (credential_version > 0),
    object_key TEXT NOT NULL UNIQUE,
    file_name VARCHAR(200) NOT NULL,
    content_type VARCHAR(100) NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png')),
    file_size INTEGER NOT NULL CHECK (file_size BETWEEN 1 AND 10485760),
    sha256 VARCHAR(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    storage_version_id TEXT,
    uploaded_by_user_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    upload_expires_at TIMESTAMPTZ NOT NULL,
    completed_at TIMESTAMPTZ,
    CHECK ((completed_at IS NULL) = (storage_version_id IS NULL)),
    UNIQUE (document_id, credential_id)
);

ALTER TABLE credentials ADD CONSTRAINT fk_credential_active_document
    FOREIGN KEY (active_document_id, credential_id)
    REFERENCES credential_documents(document_id, credential_id) ON DELETE RESTRICT;

CREATE INDEX ix_credential_documents_owner ON credential_documents (credential_id, created_at);

CREATE FUNCTION prevent_completed_credential_document_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.completed_at IS NOT NULL THEN
        RAISE EXCEPTION 'Completed credential document metadata is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER credential_documents_immutable BEFORE UPDATE OR DELETE ON credential_documents
    FOR EACH ROW EXECUTE FUNCTION prevent_completed_credential_document_mutation();

CREATE TABLE credential_verifications (
    verification_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    credential_id UUID NOT NULL REFERENCES credentials(credential_id) ON DELETE RESTRICT,
    credential_version INTEGER NOT NULL CHECK (credential_version > 0),
    decision VARCHAR(16) NOT NULL CHECK (decision IN ('VERIFIED', 'REJECTED')),
    reviewed_by_user_id UUID NOT NULL,
    reviewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reason TEXT NOT NULL CHECK (length(btrim(reason)) >= 3),
    document_id UUID REFERENCES credential_documents(document_id) ON DELETE RESTRICT,
    snapshot JSONB NOT NULL,
    UNIQUE (credential_id, credential_version)
);

INSERT INTO credential_verifications
    (credential_id, credential_version, decision, reviewed_by_user_id, reviewed_at, reason, snapshot)
SELECT credential_id, credential_version, verification_status, verified_by_user_id, verified_at,
       'Imported legacy verification',
       jsonb_build_object('credentialType', credential_type, 'credentialNumber', credential_number,
          'issuer', issuer, 'issuedAt', issued_at, 'expiresAt', expires_at)
FROM credentials WHERE verification_status IN ('VERIFIED', 'REJECTED');

CREATE FUNCTION prevent_credential_verification_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Credential verification history is immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER credential_verifications_immutable BEFORE UPDATE OR DELETE ON credential_verifications
    FOR EACH ROW EXECUTE FUNCTION prevent_credential_verification_mutation();
