-- Additive ingest counters for rejected and duplicate attempts.
-- Existing assignment, event, order, and demo rows are unchanged.

CREATE TABLE IF NOT EXISTS ingest_counters (
  experiment_version_id INTEGER NOT NULL DEFAULT 0,
  counter_name TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (experiment_version_id, counter_name)
);
