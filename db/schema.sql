CREATE TABLE IF NOT EXISTS admission (
    singleton integer PRIMARY KEY CHECK (singleton = 1)
);

INSERT INTO admission(singleton) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS runs (
    id text PRIMARY KEY,
    created_ms bigint NOT NULL,
    seeded integer NOT NULL DEFAULT 0 CHECK (seeded IN (0, 1)),
    online integer NOT NULL DEFAULT 1 CHECK (online IN (0, 1)),
    recovered_ms bigint
);

CREATE TABLE IF NOT EXISTS deliveries (
    id text PRIMARY KEY,
    run_id text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    mode text NOT NULL CHECK (mode IN ('every', 'latest')),
    event_key text NOT NULL,
    product text NOT NULL,
    version bigint NOT NULL CHECK (version > 0),
    quantity integer NOT NULL CHECK (quantity >= 0),
    state text NOT NULL CHECK (state IN ('queued', 'in_flight', 'retry', 'delivered', 'exhausted', 'superseded')),
    created_ms bigint NOT NULL,
    ready_ms bigint NOT NULL,
    lease_id text,
    lease_until_ms bigint,
    cycle_attempts integer NOT NULL DEFAULT 0 CHECK (cycle_attempts >= 0),
    superseded_by text,
    delivered_ms bigint,
    UNIQUE (run_id, mode, event_key),
    UNIQUE (run_id, mode, product, version),
    CHECK ((state = 'in_flight' AND lease_id IS NOT NULL AND lease_until_ms IS NOT NULL)
        OR (state <> 'in_flight' AND lease_id IS NULL AND lease_until_ms IS NULL))
);

CREATE TABLE IF NOT EXISTS streams (
    run_id text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    product text NOT NULL,
    version bigint NOT NULL DEFAULT 0,
    delivery_id text,
    PRIMARY KEY (run_id, product)
);

CREATE TABLE IF NOT EXISTS attempts (
    id text PRIMARY KEY,
    delivery_id text NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
    started_ms bigint NOT NULL,
    finished_ms bigint,
    result text CHECK (result IN ('success', 'transient', 'permanent', 'lease_expired')),
    status_code integer
);

CREATE TABLE IF NOT EXISTS receipts (
    delivery_id text PRIMARY KEY REFERENCES deliveries(id) ON DELETE CASCADE,
    received_ms bigint NOT NULL,
    simulated integer NOT NULL CHECK (simulated IN (0, 1))
);

CREATE TABLE IF NOT EXISTS receiver_state (
    run_id text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    mode text NOT NULL,
    product text NOT NULL,
    version bigint NOT NULL,
    quantity integer NOT NULL,
    PRIMARY KEY (run_id, mode, product)
);


CREATE INDEX IF NOT EXISTS ready_deliveries ON deliveries(run_id, ready_ms, created_ms, id)
    WHERE state IN ('queued', 'retry');
CREATE INDEX IF NOT EXISTS expired_leases ON deliveries(run_id, lease_until_ms) WHERE state = 'in_flight';
CREATE INDEX IF NOT EXISTS dispatch_history ON deliveries(run_id, mode, state);
CREATE INDEX IF NOT EXISTS attempt_history ON attempts(delivery_id, started_ms);
CREATE INDEX IF NOT EXISTS run_age ON runs(created_ms);
