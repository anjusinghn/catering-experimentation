-- Phase 4: enrich orders for authoritative checkout without rewriting 0001.
-- Existing local D1 data is preserved; columns are additive.

PRAGMA foreign_keys = ON;

ALTER TABLE orders ADD COLUMN lines_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE orders ADD COLUMN payload_hash TEXT;
ALTER TABLE orders ADD COLUMN customer_name TEXT;
ALTER TABLE orders ADD COLUMN customer_address TEXT;
ALTER TABLE orders ADD COLUMN customer_phone TEXT;

CREATE INDEX IF NOT EXISTS idx_orders_payload_hash
  ON orders (idempotency_key, payload_hash);

-- Soft documentation of allowed status values (SQLite cannot easily ALTER CHECK).
-- Application enforces: placed | adjusted | cancelled.
