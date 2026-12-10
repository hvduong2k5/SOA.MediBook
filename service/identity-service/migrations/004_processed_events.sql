BEGIN;

CREATE TYPE processed_event_status AS ENUM ('PROCESSING', 'PROCESSED', 'FAILED');

CREATE TABLE processed_events (
    consumer_name VARCHAR(120) NOT NULL,
    event_id      VARCHAR(160) NOT NULL,
    event_type    VARCHAR(160) NOT NULL,
    processed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    status        processed_event_status NOT NULL DEFAULT 'PROCESSING',
    error_message TEXT,
    CONSTRAINT pk_processed_events PRIMARY KEY (consumer_name, event_id)
);

CREATE INDEX ix_processed_events_processed_at
    ON processed_events (processed_at DESC);

COMMIT;
