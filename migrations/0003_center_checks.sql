-- 0003: Center Check table.
-- 0004 backfills `center_checks.type` and the client writes here, but no earlier
-- migration created the table: D1 only had it from the 2026-09-28 ad-hoc import.
CREATE TABLE IF NOT EXISTS center_checks (
  doc_no TEXT PRIMARY KEY,
  doc_date TEXT,
  mechanic TEXT,
  mc TEXT,
  serial TEXT,
  location TEXT,
  needle_cond TEXT,
  needle_arr TEXT,
  needle_images TEXT,
  comment TEXT,
  counter_latest TEXT,
  counter_prev TEXT,
  counter_total TEXT,
  prev_doc_date TEXT,
  days_since_last TEXT,
  items TEXT,
  greasing TEXT,
  oil_change TEXT,
  belt_tape1 TEXT,
  belt_tape2 TEXT,
  belt_tape3 TEXT,
  belt_tape4 TEXT,
  belt_tape5 TEXT,
  remark TEXT,
  sign_name TEXT,
  sign_date TEXT,
  sup_name TEXT,
  sup_date TEXT,
  status TEXT,
  type TEXT,
  timestamp TEXT,
  id TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_center_checks_doc_date ON center_checks(doc_date);
