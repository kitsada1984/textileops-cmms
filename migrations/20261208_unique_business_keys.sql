-- Business keys generated in the browser must not be allowed to collide.
-- Apply after checking existing duplicate values; if any duplicate exists the
-- index creation will fail and must be resolved by data cleanup first.

CREATE UNIQUE INDEX IF NOT EXISTS idx_repair_requests_request_no_unique
  ON repair_requests(request_no)
  WHERE request_no IS NOT NULL AND request_no <> '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_workorders_wo_id_unique
  ON workorders(WO_ID)
  WHERE WO_ID IS NOT NULL AND WO_ID <> '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_stocktransactions_txn_id_unique
  ON stocktransactions(TXN_ID)
  WHERE TXN_ID IS NOT NULL AND TXN_ID <> '';
