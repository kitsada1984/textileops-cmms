-- migrations/20261208_po_receive_claims.sql
-- Server-side claim lock so two tabs/devices cannot quick-receive the same PO
-- concurrently (both read InventoryAppliedItems, both apply stock, last write wins).

CREATE TABLE IF NOT EXISTS po_receive_claims (
  po_id TEXT PRIMARY KEY,
  claimed_at TEXT NOT NULL,
  claimed_by TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_po_receive_claims_claimed_at
  ON po_receive_claims(claimed_at);
