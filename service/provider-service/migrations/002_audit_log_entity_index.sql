CREATE INDEX IF NOT EXISTS ix_provider_audit_logs_entity
    ON provider_audit_logs(entity_type, entity_id);
