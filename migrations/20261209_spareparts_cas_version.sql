-- Per-request CAS version token for atomic stock edits/deletes.
-- `updated_at` stays a real ISO timestamp for documents and exports; the
-- request-unique value used to abort same-millisecond D1 batch losers lives
-- here instead.
ALTER TABLE spareparts ADD COLUMN Cas_Version TEXT;
