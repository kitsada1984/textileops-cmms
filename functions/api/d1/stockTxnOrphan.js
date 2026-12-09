// Shared D1 helper: detect the narrow crash signature where a ledger row's
// stock effect was already reversed by a failed delete but the row survived.
//
// The ledger is a chain: a row's effect was applied if the next row created
// after it (by real insert order, `rowid`) starts at its `Qty_After`. When the
// chain breaks right after the row, the row's effect was not reflected when the
// next row was recorded, so it was already reversed (or never applied).
// Dates and `TXN_ID` are user-editable and must not be used for ordering.
export async function detectOrphanReversal(db, partId, txnRow, liveStock) {
  const recordedBefore = Number(txnRow?.Qty_Before)
  const recordedAfter = Number(txnRow?.Qty_After)
  if (!Number.isFinite(recordedBefore) || !Number.isFinite(recordedAfter)) return false

  const seqRow = await db
    .prepare('SELECT rowid AS seq FROM stocktransactions WHERE id = ?')
    .bind(String(txnRow.id))
    .first()
  if (!seqRow) return false

  const nextRow = await db
    .prepare(
      'SELECT Qty_Before FROM stocktransactions WHERE Part_ID = ? AND rowid > ? ORDER BY rowid LIMIT 1'
    )
    .bind(String(partId), seqRow.seq)
    .first()

  if (nextRow) {
    return Number(nextRow.Qty_Before) !== recordedAfter
  }

  // Latest row: only the exact pre/post balances identify the crash signature.
  // Any other balance means an out-of-band change; treat the row as applied.
  const live = Number(liveStock)
  if (live === recordedAfter) return false
  return live === recordedBefore
}
