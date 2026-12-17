-- migrations/0014_technician_locks.sql
-- Server-side technician lease/lock table for cross-device 1-tech-1-machine
-- (BUG-081 v2). Additive only; safe to re-run. The claim/commit/release lease
-- protocol is implemented by functions/api/d1/tech-lock.js.

CREATE TABLE IF NOT EXISTS technician_locks (
  tech_key TEXT PRIMARY KEY,
  tech_name TEXT NOT NULL,
  holder_type TEXT NOT NULL,        -- 'WORK_ORDER' | 'REPAIR' | 'INTERRUPTION'
  holder_id TEXT NOT NULL,          -- canonical row id (or trimmed holderId for creates)
  holder_label TEXT,
  lease_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'committed')),
  acquired_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_technician_locks_holder
  ON technician_locks(holder_type, holder_id);

CREATE INDEX IF NOT EXISTS idx_technician_locks_lease
  ON technician_locks(lease_id);
