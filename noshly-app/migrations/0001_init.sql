-- Phase 3 (M3) minimum relational model for the catering experiment lab.
-- Timestamps are integer Unix milliseconds UTC.
-- Money is integer USD cents (orders / adjustments).
-- Foreign keys: enable PRAGMA foreign_keys=ON in application sessions.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- experiment_versions: immutable published configuration snapshots
-- ---------------------------------------------------------------------------
CREATE TABLE experiment_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  experiment_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  content_digest TEXT NOT NULL,
  config_json TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  schema_version INTEGER NOT NULL,
  UNIQUE (experiment_id, version),
  UNIQUE (content_digest)
);

-- ---------------------------------------------------------------------------
-- assignments: one durable A/B/OUT decision per visitor per version
-- ---------------------------------------------------------------------------
CREATE TABLE assignments (
  id TEXT PRIMARY KEY,
  experiment_version_id INTEGER NOT NULL REFERENCES experiment_versions(id),
  experiment_id TEXT NOT NULL,
  experiment_version INTEGER NOT NULL,
  visitor_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('A', 'B', 'OUT')),
  u_rollout REAL NOT NULL,
  u_arm REAL,
  traffic_fraction REAL NOT NULL,
  p_a REAL NOT NULL,
  p_b REAL NOT NULL,
  config_digest TEXT NOT NULL,
  algorithm_version TEXT NOT NULL,
  seed TEXT NOT NULL,
  bucketed_at INTEGER NOT NULL,
  enrollment_source TEXT NOT NULL DEFAULT 'committed_navigation',
  UNIQUE (experiment_version_id, visitor_id)
);

CREATE INDEX idx_assignments_version_decision
  ON assignments (experiment_version_id, decision);

CREATE INDEX idx_assignments_visitor_version
  ON assignments (visitor_id, experiment_version_id);

-- ---------------------------------------------------------------------------
-- inclusions: first eligibility; starts observation window (A/B only)
-- ---------------------------------------------------------------------------
CREATE TABLE inclusions (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL UNIQUE REFERENCES assignments(id),
  visitor_id TEXT NOT NULL,
  experiment_version_id INTEGER NOT NULL REFERENCES experiment_versions(id),
  variant TEXT NOT NULL CHECK (variant IN ('A', 'B')),
  inclusion_rule TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  included_at INTEGER NOT NULL,
  observation_deadline INTEGER NOT NULL,
  outcome_window_days INTEGER NOT NULL
);

-- Database-level OUT protection: variant cannot be OUT (CHECK above).
-- Application also refuses inserts when assignment.decision = 'OUT'.

CREATE INDEX idx_inclusions_version_deadline
  ON inclusions (experiment_version_id, observation_deadline);

CREATE INDEX idx_inclusions_version_variant
  ON inclusions (experiment_version_id, variant);

CREATE INDEX idx_inclusions_visitor_version
  ON inclusions (visitor_id, experiment_version_id);

-- ---------------------------------------------------------------------------
-- events: server lifecycle + (later) browser telemetry
-- ---------------------------------------------------------------------------
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  lifecycle_key TEXT UNIQUE,
  source TEXT NOT NULL CHECK (source IN ('server', 'browser')),
  name TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  assignment_id TEXT REFERENCES assignments(id),
  inclusion_id TEXT REFERENCES inclusions(id),
  experiment_version_id INTEGER REFERENCES experiment_versions(id),
  restaurant_id TEXT,
  properties_json TEXT NOT NULL,
  client_timestamp INTEGER,
  received_at INTEGER NOT NULL,
  payload_bytes INTEGER
);

CREATE INDEX idx_events_version_name_received
  ON events (experiment_version_id, name, received_at);

CREATE INDEX idx_events_visitor_version_name
  ON events (visitor_id, experiment_version_id, name);

CREATE INDEX idx_events_inclusion_name
  ON events (inclusion_id, name);

-- ---------------------------------------------------------------------------
-- orders: canonical bookings (schema ready; full order path is M4)
-- ---------------------------------------------------------------------------
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  visitor_id TEXT NOT NULL,
  experiment_version_id INTEGER REFERENCES experiment_versions(id),
  assignment_id TEXT REFERENCES assignments(id),
  inclusion_id TEXT REFERENCES inclusions(id),
  restaurant_id TEXT NOT NULL,
  menu_type TEXT NOT NULL CHECK (menu_type IN ('regular', 'catering')),
  currency TEXT NOT NULL DEFAULT 'USD',
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  quantity_total INTEGER,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'placed'
);

CREATE INDEX idx_orders_visitor_created
  ON orders (visitor_id, created_at);

CREATE INDEX idx_orders_inclusion_created
  ON orders (inclusion_id, created_at);

CREATE INDEX idx_orders_version_created
  ON orders (experiment_version_id, created_at);

-- ---------------------------------------------------------------------------
-- booking_adjustments: append-only signed corrections (M4+)
-- ---------------------------------------------------------------------------
CREATE TABLE booking_adjustments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  visitor_id TEXT NOT NULL,
  delta_cents INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE
);

CREATE INDEX idx_adjustments_order
  ON booking_adjustments (order_id);

CREATE INDEX idx_adjustments_visitor_created
  ON booking_adjustments (visitor_id, created_at);
