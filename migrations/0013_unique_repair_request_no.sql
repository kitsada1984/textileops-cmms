-- Repair request numbers are the link key for synced work orders. A duplicate
-- cross-links two repairs and makes the cascade delete the wrong work order.
-- Before applying, list existing duplicates and renumber them:
--   SELECT request_no, COUNT(*) FROM repair_requests
--   WHERE request_no IS NOT NULL AND request_no <> ''
--   GROUP BY request_no HAVING COUNT(*) > 1;
CREATE UNIQUE INDEX IF NOT EXISTS idx_repair_requests_no_unique
  ON repair_requests(request_no)
  WHERE request_no IS NOT NULL AND request_no <> '';
