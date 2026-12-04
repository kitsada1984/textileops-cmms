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
  const wantedCode = String(txnRow?.Part_Code || '').trim().toLowerCase()
  const targetLoc = normalizeWarehouseName(txnRow?.Location_Store).toLowerCase()

  if (txnRow?.Part_ID) {
    const byId = list.find((p) => String(p.id || p._id) === String(txnRow.Part_ID))
    if (byId) {
      const sameCode = !wantedCode || String(byId.Part_Code || '').trim().toLowerCase() === wantedCode
      const sameLoc = !strictLocation || !targetLoc || normalizeWarehouseName(byId.Location_Store).toLowerCase() === targetLoc
      if (sameCode && sameLoc) return byId
    }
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
  const partUpdates = [{ id: partId, payload: buildSparePartPayloadFromMovement(targetPart, nextForm, after, getStatus) }]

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

export function planStockTxnEditReconciliation({ originalTxn, nextForm, allParts, getStatus }) {
  const list = Array.isArray(allParts) ? allParts : []
  const prevLoc = normalizeWarehouseName(originalTxn?.Location_Store)
  const nextLoc = normalizeWarehouseName(nextForm?.Location_Store)
  const prevDelta = getSignedStockDelta(originalTxn?.TXN_Type, originalTxn?.Qty_Change)
  const nextDelta = getSignedStockDelta(nextForm?.TXN_Type, nextForm?.Qty_Change)

  const prevPart = resolveStockTxnTargetPart(list, originalTxn, { strictLocation: Boolean(prevLoc) })
  const nextPart = findExistingSparePart(list, nextForm?.Part_Code, nextLoc.toLowerCase(), {
    strictLocation: Boolean(nextLoc),
  })

  const prevId = String(prevPart?.id || prevPart?._id || '')
  const nextId = String(nextPart?.id || nextPart?._id || '')
  if (prevPart && nextPart && prevId && prevId === nextId) {
    return planSamePartEdit({ targetPart: nextPart, nextForm, originalTxn, prevDelta, nextDelta, getStatus })
  }

  return planDistinctPartEdit({ prevPart, nextPart, nextForm, prevDelta, nextDelta, allParts: list, getStatus })
}
