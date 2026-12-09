import {
  computeValidatedStockTransition,
  findBasePartInfo,
  getSignedStockDelta,
  normalizeWarehouseName,
  toNumber,
} from '../../utils/inventory'

// Matching + payload shaping moved verbatim from applyMovementToSparePart
// (pure logic only — API calls stay in the component).

export function findExistingSparePart(allParts, partCode, targetLoc, { strictLocation = false } = {}) {
  const normalizedCode = String(partCode || '').trim().toLowerCase()
  if (!normalizedCode) return undefined
  const normalizedLoc = normalizeWarehouseName(targetLoc).toLowerCase()
  const list = Array.isArray(allParts) ? allParts : []

  const exactMatch = list.find((part) => {
    const codeMatch = String(part.Part_Code || '').trim().toLowerCase() === normalizedCode
    if (!codeMatch) return false
    if (!normalizedLoc) return true
    return normalizeWarehouseName(part.Location_Store).toLowerCase() === normalizedLoc
  })
  if (exactMatch) return exactMatch

  if (strictLocation && normalizedLoc) {
    return undefined
  }

  return list.find((part) => String(part.Part_Code || '').trim().toLowerCase() === normalizedCode)
}

function buildUpdatedPartFromMovement(existing, payload, after, getStatus) {
  return {
    ...existing,
    Part_Name_EN: existing.Part_Name_EN || payload.Part_Name_EN || '',
    Category: existing.Category || payload.Category || '',
    Unit: existing.Unit || payload.Unit || '',
    Unit_Price: existing.Unit_Price || toNumber(payload.Unit_Price),
    Location_Store: existing.Location_Store || payload.Location_Store || '',
    Stock_Qty: after,
    Status: getStatus(after, existing.Min_Qty),
  }
}

function buildCreatedPartFromMovement(payload, after, getStatus, allParts) {
  const trimmedCode = String(payload.Part_Code || '').trim()
  const base = findBasePartInfo(allParts, trimmedCode) || {}
  const minQty = toNumber(base.Min_Qty, 0)

  return {
    Part_Code: trimmedCode,
    Part_Name_TH: base.Part_Name_TH || '',
    Part_Name_EN: payload.Part_Name_EN || base.Part_Name_EN || trimmedCode,
    Category: payload.Category || base.Category || 'อะไหล่',
    Unit: payload.Unit || base.Unit || '',
    Stock_Qty: after,
    Min_Qty: minQty,
    Location_Store: payload.Location_Store || '',
    Supplier: base.Supplier || '',
    Unit_Price: toNumber(payload.Unit_Price) || toNumber(base.Unit_Price),
    Compatible_Machines: Array.isArray(base.Compatible_Machines) ? base.Compatible_Machines : [],
    Status: getStatus(after, minQty),
    Remark: 'สร้างอัตโนมัติจากเมนูเคลื่อนไหวสต๊อก',
  }
}

export function buildSparePartPayloadFromMovement(
  existing,
  payload,
  after,
  getStatus,
  { allParts = [] } = {}
) {
  return existing
    ? buildUpdatedPartFromMovement(existing, payload, after, getStatus)
    : buildCreatedPartFromMovement(payload, after, getStatus, allParts)
}

export function resolveStockTxnTargetPart(allParts, txnRow = {}, { strictLocation = false } = {}) {
  const list = Array.isArray(allParts) ? allParts : []
  const targetLoc = normalizeWarehouseName(txnRow?.Location_Store).toLowerCase()

  // The ledger row's Part_ID is the strongest identity link. A part may have
  // been moved to another warehouse after the transaction was recorded, so the
  // stored Location_Store must not disqualify a live Part_ID match.
  if (txnRow?.Part_ID) {
    const byId = list.find((p) => String(p.id || p._id) === String(txnRow.Part_ID))
    if (byId) return byId
  }

  return findExistingSparePart(list, txnRow?.Part_Code, targetLoc, { strictLocation })
}

function planSamePartEdit({ targetPart, nextForm, originalTxn, prevDelta, nextDelta, getStatus }) {
  const netDelta = nextDelta - prevDelta
  if (netDelta === 0) {
    const partId = targetPart.id || targetPart._id
    const preservedBefore = originalTxn?.Qty_Before !== undefined && originalTxn?.Qty_Before !== null
      ? toNumber(originalTxn.Qty_Before)
      : toNumber(targetPart.Stock_Qty) - prevDelta
    const preservedAfter = originalTxn?.Qty_After !== undefined && originalTxn?.Qty_After !== null
      ? toNumber(originalTxn.Qty_After)
      : preservedBefore + nextDelta
    return { partUpdates: [], partCreate: null, before: preservedBefore, after: preservedAfter, partId }
  }
  const { after } = computeValidatedStockTransition({
    before: targetPart.Stock_Qty,
    delta: netDelta,
    label: targetPart.Part_Code,
  })
  const partId = targetPart.id || targetPart._id
  const logicalBefore = toNumber(targetPart.Stock_Qty) - prevDelta
  const partUpdates = [{
    id: partId,
    expectedStock: toNumber(targetPart.Stock_Qty),
    payload: buildSparePartPayloadFromMovement(targetPart, nextForm, after, getStatus),
  }]

  return { partUpdates, partCreate: null, before: logicalBefore, after, partId }
}

function planDistinctPartEdit({ prevPart, nextPart, nextForm, prevDelta, nextDelta, allParts, getStatus }) {
  const nextLoc = normalizeWarehouseName(nextForm?.Location_Store)
  const partUpdates = []

  if (prevPart && prevDelta !== 0) {
    const { after: prevAfter } = computeValidatedStockTransition({
      before: prevPart.Stock_Qty,
      delta: -prevDelta,
      label: prevPart.Part_Code,
    })
    partUpdates.push({
      id: prevPart.id || prevPart._id,
      expectedStock: toNumber(prevPart.Stock_Qty),
      payload: { ...prevPart, Stock_Qty: prevAfter, Status: getStatus(prevAfter, prevPart.Min_Qty) },
    })
  }

  if (!nextPart && nextDelta < 0) {
    throw new Error(`ไม่พบอะไหล่ ${nextForm?.Part_Code || ''}${nextLoc ? ` ในคลัง "${nextLoc}"` : ''} ในระบบ`)
  }

  const { before, after } = computeValidatedStockTransition({
    before: nextPart?.Stock_Qty || 0,
    delta: nextDelta,
    label: nextForm?.Part_Code || '',
  })

  if (nextPart && nextDelta !== 0) {
    partUpdates.push({
      id: nextPart.id || nextPart._id,
      expectedStock: toNumber(nextPart.Stock_Qty),
      payload: buildSparePartPayloadFromMovement(nextPart, nextForm, after, getStatus),
    })
  }

  return {
    partUpdates,
    partCreate: nextPart ? null : buildSparePartPayloadFromMovement(undefined, nextForm, after, getStatus, { allParts }),
    before,
    after,
    partId: nextPart ? (nextPart.id || nextPart._id || null) : null,
  }
}

function resolveNextStockTxnPart(list, originalTxn, nextForm, nextLoc) {
  // When the user did not change Part_Code/Location_Store, the transaction
  // still points at the same part even if that part has since moved warehouse.
  // Resolve the live part by Part_ID first in that case; only a genuine
  // part/warehouse change should fall back to code+location matching.
  const identityUnchanged =
    String(nextForm?.Part_Code || '').trim().toLowerCase() ===
      String(originalTxn?.Part_Code || '').trim().toLowerCase() &&
    nextLoc.toLowerCase() === normalizeWarehouseName(originalTxn?.Location_Store).toLowerCase()

  if (identityUnchanged) {
    return resolveStockTxnTargetPart(
      list,
      { ...nextForm, Part_ID: nextForm?.Part_ID || originalTxn?.Part_ID },
      { strictLocation: Boolean(nextLoc) }
    )
  }

  return findExistingSparePart(list, nextForm?.Part_Code, nextLoc.toLowerCase(), {
    strictLocation: Boolean(nextLoc),
  })
}

export function planStockTxnEditReconciliation({ originalTxn, nextForm, allParts, getStatus }) {
  const list = Array.isArray(allParts) ? allParts : []
  const prevLoc = normalizeWarehouseName(originalTxn?.Location_Store)
  const nextLoc = normalizeWarehouseName(nextForm?.Location_Store)
  const prevDelta = getSignedStockDelta(originalTxn?.TXN_Type, originalTxn?.Qty_Change)
  const nextDelta = getSignedStockDelta(nextForm?.TXN_Type, nextForm?.Qty_Change)

  const prevPart = resolveStockTxnTargetPart(list, originalTxn, { strictLocation: Boolean(prevLoc) })
  const nextPart = resolveNextStockTxnPart(list, originalTxn, nextForm, nextLoc)

  const prevId = String(prevPart?.id || prevPart?._id || '')
  const nextId = String(nextPart?.id || nextPart?._id || '')
  if (prevPart && nextPart && prevId && prevId === nextId) {
    return planSamePartEdit({ targetPart: nextPart, nextForm, originalTxn, prevDelta, nextDelta, getStatus })
  }

  return planDistinctPartEdit({ prevPart, nextPart, nextForm, prevDelta, nextDelta, allParts: list, getStatus })
}

/**
 * Plans the stock reversal for deleting a stock ledger row.
 * Returns null for zero-delta rows (nothing to reverse) and throws when the
 * target spare part no longer exists, so callers MUST abort the delete instead
 * of removing the ledger row without reversing stock.
 */
export function planStockTxnDeleteReversal({ txn, allParts, getStatus }) {
  const delta = getSignedStockDelta(txn?.TXN_Type, txn?.Qty_Change)
  if (delta === 0) return null

  const list = Array.isArray(allParts) ? allParts : []
  const hasLoc = Boolean(String(txn?.Location_Store || '').trim())
  const targetPart = resolveStockTxnTargetPart(list, txn, { strictLocation: hasLoc })
  if (!targetPart) {
    const loc = normalizeWarehouseName(txn?.Location_Store)
    throw new Error(
      `ไม่พบอะไหล่ ${txn?.Part_Code || ''}${loc ? ` ในคลัง "${loc}"` : ''} ในระบบ จึงไม่สามารถย้อนสต๊อกได้`
    )
  }

  const { after } = computeValidatedStockTransition({
    before: targetPart.Stock_Qty,
    delta: -delta,
    label: targetPart.Part_Code || txn?.Part_Code,
  })

  return {
    partId: targetPart.id || targetPart._id,
    previousPart: { ...targetPart },
    payload: {
      ...targetPart,
      Stock_Qty: after,
      Status: getStatus(after, targetPart.Min_Qty),
    },
    after,
  }
}

/**
 * Detect the narrow crash signature where a ledger row's stock effect was
 * already reversed but the row itself was never deleted: live stock equals the
 * row's `Qty_Before` AND no later movement continues the ledger chain from the
 * row's `Qty_After`.
 *
 * The continuation check matters. A legitimate RECEIVE followed by an ISSUE of
 * the same quantity also returns stock to `Qty_Before`, but the ISSUE row
 * starts exactly at the RECEIVE's `Qty_After`, proving the RECEIVE was applied
 * normally and must be reversed when deleted/edited.
 */
export function isTxnAlreadyReversed({ txn, liveStock, allTxns } = {}) {
  const recordedAfter = Number(txn?.Qty_After)
  const recordedBefore = Number(txn?.Qty_Before)
  if (!Number.isFinite(recordedAfter) || !Number.isFinite(recordedBefore)) return false
  if (toNumber(liveStock) !== recordedBefore) return false

  const txnId = String(txn?.id || txn?._id || '')
  const partId = String(txn?.Part_ID || '')
  const txnStamp = String(txn?.created_at || txn?.created_date || '')
  const hasContinuation = (Array.isArray(allTxns) ? allTxns : []).some((other) => {
    if (!other) return false
    if (txnId && String(other.id || other._id || '') === txnId) return false
    if (partId && other.Part_ID && String(other.Part_ID) !== partId) return false
    // Only a movement created after this row can continue its chain. An older
    // row that happened to visit the same balance is not a continuation.
    const otherStamp = String(other.created_at || other.created_date || '')
    if (txnStamp && otherStamp && otherStamp < txnStamp) return false
    return Number(other.Qty_Before) === recordedAfter
  })
  return !hasContinuation
}
