-- migrations/0010_rate_limits.sql
-- D1-backed fixed-window rate limiting for anonymous repair inserts.

CREATE TABLE IF NOT EXISTS rate_limits (
  rate_key TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_scope_window
  ON rate_limits(scope, window_start);
