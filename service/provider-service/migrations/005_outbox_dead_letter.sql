ALTER TABLE outbox_events
    ADD COLUMN publish_failures INTEGER NOT NULL DEFAULT 0 CHECK (publish_failures >= 0),
    ADD COLUMN dead_lettered_at TIMESTAMPTZ,
    ADD CONSTRAINT ck_outbox_single_delivery_destination
        CHECK (published_at IS NULL OR dead_lettered_at IS NULL);

DROP INDEX IF EXISTS ix_outbox_ready;
CREATE INDEX ix_outbox_ready
    ON outbox_events (available_at, created_at)
    WHERE published_at IS NULL AND dead_lettered_at IS NULL;
