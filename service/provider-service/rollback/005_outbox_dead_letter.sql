LOCK TABLE outbox_events IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM outbox_events WHERE publish_failures <> 0 OR dead_lettered_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Rollback refused: retry or dead-letter metadata exists; restore a verified backup instead';
  END IF;
END $$;
DROP INDEX ix_outbox_ready;
ALTER TABLE outbox_events DROP CONSTRAINT ck_outbox_single_delivery_destination,
  DROP COLUMN publish_failures, DROP COLUMN dead_lettered_at;
CREATE INDEX ix_outbox_ready ON outbox_events (available_at, created_at) WHERE published_at IS NULL;
