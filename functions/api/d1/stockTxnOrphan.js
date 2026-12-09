// Shared D1 helper: detect the narrow crash signature where a ledger row's
// stock effect was already reversed by a failed delete but the row survived.
//
// Live stock equals the row's `Qty_Before`, and no row created *after* it (by
// real insert order, `rowid`) continues the chain from its `Qty_After`. Dates
// and `TXN_ID` are user-editable and must not be used for ordering.
export async function detectOrphanReversal(db, partId, txnRow, liveStock) {
  const recordedBefore = Number(txnRow?.Qty_Before)
  const recordedAfter = Number(txnRow?.Qty_After)
  if (!Number.isFinite(recordedBefore) || !Number.isFinite(recordedAfter)) return false
  const live = Number(liveStock)
  if (live !== recordedBefore || live === recordedAfter) return false

  const seqRow = await db
    .prepare('SELECT rowid AS seq FROM stocktransactions WHERE id = ?')
    .bind(String(txnRow.id))
    .first()
  if (!seqRow) return false
  const successor = await db
    .prepare(
      'SELECT 1 AS found FROM stocktransactions WHERE Part_ID = ? AND rowid > ? AND Qty_Before = ? LIMIT 1'
    )
    .bind(String(partId), seqRow.seq, recordedAfter)
    .first()
  return !successor
}
