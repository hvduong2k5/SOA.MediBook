LOCK TABLE credentials, credential_documents, credential_verifications IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM credential_documents) OR EXISTS (SELECT 1 FROM credential_verifications)
     OR EXISTS (SELECT 1 FROM credentials WHERE credential_version <> 1) THEN
    RAISE EXCEPTION 'Rollback refused: credential workflow data exists; restore a verified backup instead';
  END IF;
END $$;
ALTER TABLE credentials DROP CONSTRAINT fk_credential_active_document;
DROP TABLE credential_verifications;
DROP TABLE credential_documents;
DROP FUNCTION prevent_credential_verification_mutation();
DROP FUNCTION prevent_completed_credential_document_mutation();
DROP INDEX ix_credentials_doctor;
ALTER TABLE credentials DROP COLUMN active_document_id, DROP COLUMN credential_version,
  DROP COLUMN created_at, DROP COLUMN updated_at;
