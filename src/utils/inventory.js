export function toNumber(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/**
 * Returns true when an error from Supabase (.single() PGRST116) or D1/REST indicates
 * the target row no longer exists in the database (deleted concurrently).
 */
export function isMissingRowError(err) {
  if (!err) return false
  const msg = String(err?.message || '')
  return (
    err?.code === 'PGRST116' ||
    err?.status === 404 ||
    /404|not found|multiple \(or no\) rows|0 rows/i.test(msg)
  )
}

/**
 * Strict row-level missing-row predicate for sync/write paths. Unlike the
 * legacy `isMissingRowError`, a plain transport 404 ("404 Not Found" from a
 * misrouted endpoint) stays transient instead of being treated as a deleted
 * row. Only row-level signals count: PostgREST PGRST116, explicit row-not-found
 * text, or the exact legacy API `Not Found` shape.
 */
export function isMissingRowErrorStrict(err) {
  if (!err) return false
  if (err.code === 'PGRST116') return true
  const msg = String(err?.message || '')
  if (/multiple \(or no\) rows|\bno rows\b|0 rows affected|row not found|record not found|ไม่พบข้อมูล|ไม่พบอะไหล่รหัส/i.test(msg)) {
    return true
  }
  return err.status === 404 && /^\s*not\s+found\s*$/i.test(msg)
}

export function getPartStockStatus(stockQty = 0, minQty = 0) {
  const stock = toNumber(stockQty)
  const min = toNumber(minQty)
  if (stock <= 0) return 'OUT_OF_STOCK'
  if (stock <= min) return 'LOW_STOCK'
  return 'IN_STOCK'
}

export function getSignedStockDelta(txnType = '', qty = 0) {
  const amount = Math.abs(toNumber(qty))
  if (txnType === 'ISSUE' || txnType === 'SCRAP') return -amount
  if (txnType === 'ADJUST') return toNumber(qty)
  // Unknown/legacy types: keep the stored sign rather than forcing it positive
  // (a legacy ISSUE can be stored as a negative under a different label).
  return toNumber(qty)
}

export function generateStockTxnId(date = new Date()) {
  const pad = (value, size = 2) => String(value).padStart(size, '0')
  const yyyy = date.getFullYear()
  const mm = pad(date.getMonth() + 1)
  const dd = pad(date.getDate())
  const hh = pad(date.getHours())
  const mi = pad(date.getMinutes())
  const ss = pad(date.getSeconds())
  const ms = pad(date.getMilliseconds(), 3)
  // A millisecond timestamp alone collides when two operators submit the same
  // part/type in the same ms. That collision is now an idempotent replay key,
  // so it would silently drop the second movement. Add entropy to the business
  // key; the DB unique index remains the final safety net.
  const entropy = Math.random().toString(36).slice(2, 6).toUpperCase()
  return `SM-${yyyy}${mm}${dd}-${hh}${mi}${ss}${ms}-${entropy}`
}

// Build the next running spare-part code, e.g. SP-001 → SP-002 → ... → SP-013.
// Reads the largest trailing number across existing parts so deleted codes
// never collide; the DB unique constraint on Part_Code is the final safety net.
export function generatePartCode(parts = [], prefix = 'SP-', padSize = 3) {
  const maxNum = (Array.isArray(parts) ? parts : []).reduce((max, part) => {
    const match = String(part?.Part_Code || '').match(/(\d+)\s*$/)
    const num = match ? parseInt(match[1], 10) : 0
    return num > max ? num : max
  }, 0)
  return `${prefix}${String(maxNum + 1).padStart(padSize, '0')}`
}

/**
 * Generate the next unique sequential part code considering both catalog parts and draft form items.
 */
export function generateNextUniquePartCode(existingParts = [], draftItems = [], excludeIndex = -1) {
  const safeParts = Array.isArray(existingParts) ? existingParts : []
  const safeDrafts = (Array.isArray(draftItems) ? draftItems : [])
    .filter((_, idx) => idx !== excludeIndex)
    .filter((item) => Boolean(item?.Part_Code))
  return generatePartCode([...safeParts, ...safeDrafts])
}

/**
 * Resolve the Part_Code for a part-name edit: matched catalog parts keep their
 * code (or the caller's fallback), unmatched non-empty names get a fresh code,
 * and cleared names clear the code.
 */
export function resolvePartCodeForNameChange({
  matchedPart = null,
  name = '',
  existingParts = [],
  draftItems = [],
  excludeIndex = -1,
  fallbackCode = '',
} = {}) {
  if (matchedPart) return matchedPart.Part_Code || fallbackCode
  const trimmed = String(name || '').trim()
  if (!trimmed) return ''
  return generateNextUniquePartCode(existingParts, draftItems, excludeIndex)
}

export function normalizeWarehouseName(location = '') {
  return String(location || '').trim()
}

/**
 * Check if a part with the same Part_Code already exists in the SAME warehouse/location.
 */
export function findDuplicatePartInWarehouse(parts = [], partCode = '', locationStore = '', currentId = null) {
  const targetCode = String(partCode || '').trim().toLowerCase()
  if (!targetCode) return null
  const targetLoc = normalizeWarehouseName(locationStore).toLowerCase()
  const cid = currentId ? String(currentId).trim() : null

  return (Array.isArray(parts) ? parts : []).find((p) => {
    const pid = String(p?.id || p?._id || '').trim()
    if (cid && pid === cid) return false
    const pCode = String(p?.Part_Code || '').trim().toLowerCase()
    const pLoc = normalizeWarehouseName(p?.Location_Store).toLowerCase()
    return pCode === targetCode && pLoc === targetLoc
  }) || null
}

/**
 * Find other warehouses that stock the same Part_Code.
 */
export function getOtherWarehousesForPart(parts = [], partCode = '', currentLocation = '', currentId = null) {
  const targetCode = String(partCode || '').trim().toLowerCase()
  if (!targetCode) return []
  const targetLoc = normalizeWarehouseName(currentLocation).toLowerCase()
  const cid = currentId ? String(currentId).trim() : null

  return (Array.isArray(parts) ? parts : [])
    .filter((p) => {
      const pid = String(p?.id || p?._id || '').trim()
      if (cid && pid === cid) return false
      const pCode = String(p?.Part_Code || '').trim().toLowerCase()
      if (pCode !== targetCode) return false
      const pLoc = normalizeWarehouseName(p?.Location_Store).toLowerCase()
      return !targetLoc || pLoc !== targetLoc
    })
    .map((p) => ({
      id: p?.id || p?._id || null,
      location: normalizeWarehouseName(p?.Location_Store) || 'ไม่ระบุคลัง',
      stock: toNumber(p?.Stock_Qty),
      min: toNumber(p?.Min_Qty),
      unit: p?.Unit || '',
      partName: p?.Part_Name_EN || p?.Part_Name_TH || '',
      status: getPartStockStatus(p?.Stock_Qty, p?.Min_Qty),
    }))
}

/**
 * Find base info from an existing part record with the same Part_Code.
 * Useful for auto-filling details when creating a part in a new warehouse.
 */
export function findBasePartInfo(parts = [], partCode = '') {
  const targetCode = String(partCode || '').trim().toLowerCase()
  if (!targetCode) return null
  return (Array.isArray(parts) ? parts : []).find(
    (p) => String(p?.Part_Code || '').trim().toLowerCase() === targetCode
  ) || null
}

/**
 * Calculate total stock and summary breakdown across all warehouses for a given Part_Code.
 */
export function getTotalStockAcrossWarehouses(parts = [], partCode = '') {
  const targetCode = String(partCode || '').trim().toLowerCase()
  if (!targetCode) {
    return { totalStock: 0, totalMin: 0, locations: [], warehouseCount: 0 }
  }

  const matches = (Array.isArray(parts) ? parts : []).filter(
    (p) => String(p?.Part_Code || '').trim().toLowerCase() === targetCode
  )

  const locations = matches.map((p) => ({
    id: p?.id || p?._id || null,
    location: normalizeWarehouseName(p?.Location_Store) || 'ไม่ระบุคลัง',
    stock: toNumber(p?.Stock_Qty),
    min: toNumber(p?.Min_Qty),
    unit: p?.Unit || '',
    status: getPartStockStatus(p?.Stock_Qty, p?.Min_Qty),
  }))

  const totalStock = locations.reduce((sum, item) => sum + item.stock, 0)
  const totalMin = locations.reduce((sum, item) => sum + item.min, 0)

  return {
    totalStock,
    totalMin,
    locations,
    warehouseCount: locations.length,
  }
}

/**
 * Compute and validate the next stock quantity without allowing silent negative drift.
 */
export function computeValidatedStockTransition({
  before = 0,
  delta = 0,
  allowNegative = false,
  label = '',
} = {}) {
  const beforeQty = toNumber(before)
  const deltaQty = toNumber(delta)
  const after = beforeQty + deltaQty

  if (!allowNegative && after < 0) {
    const prefix = label ? `${label}: ` : ''
    throw new Error(
      `${prefix}สต๊อกไม่เพียงพอ (คงเหลือ ${beforeQty}, ต้องการลด ${Math.abs(deltaQty)})`
    )
  }

  return { before: beforeQty, delta: deltaQty, after }
}

function toIsoTimestamp(date) {
  if (date instanceof Date) {
    return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString()
  }
  const parsed = new Date(date || Date.now())
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString()
}

/**
 * Build a standardized StockTxnAPI payload across Purchasing, SpareParts, StockMovement, and Quick Modals.
 */
export function buildStockTxnRecord(options = {}) {
  const {
    txnType,
    part = {},
    qtyBefore = 0,
    qtyChange = 0,
    qtyAfter = 0,
    reference = '',
    referenceType = 'MANUAL',
    performedBy = '',
    mc = '',
    note = '',
    imageUrl = '',
    date = new Date(),
  } = options
  const dateObj = date instanceof Date ? date : new Date(date || Date.now())
  const isoDate = toIsoTimestamp(dateObj)

  return {
    TXN_ID: generateStockTxnId(dateObj),
    TXN_Type: txnType,
    Part_ID: options.partId ?? part?.id ?? part?._id ?? null,
    Part_Code: String(options.partCode || part?.Part_Code || '').trim(),
    Part_Name_EN: options.partName || part?.Part_Name_EN || part?.Part_Name_TH || '',
    Qty_Before: toNumber(qtyBefore),
    Qty_Change: toNumber(qtyChange),
    Qty_After: toNumber(qtyAfter),
    Unit: part?.Unit || '',
    Unit_Price: toNumber(part?.Unit_Price),
    Location_Store: part?.Location_Store || '',
    Reference: reference,
    Reference_Type: referenceType,
    Performed_By: performedBy,
    Category: part?.Category || '',
    ...(mc ? { MC: mc } : {}),
    ...(imageUrl ? { ImageUrl: imageUrl } : {}),
    Note: note,
    created_at: isoDate,
    created_date: isoDate,
  }
}

/**
 * Fetch the latest SparePart record before mutating stock to prevent stale-prop overwrites.
 */
export async function resolveLatestPartRecord(part, sparePartApi) {
  const targetId = part?.id || part?._id
  if (!targetId || !sparePartApi) return part
  try {
    if (typeof sparePartApi.get === 'function') {
      const latest = await sparePartApi.get(targetId)
      return latest || null
    } else if (typeof sparePartApi.list === 'function') {
      const all = await sparePartApi.list()
      const match = (Array.isArray(all) ? all : []).find((p) => (p.id || p._id) === targetId)
      return match || null
    }
  } catch (err) {
    if (isMissingRowErrorStrict(err)) return null
    // Graceful fallback to passed snapshot only on transient unavailability
  }
  return part
}

async function compensateSingleOperation({ sparePartApi, stockTxnApi, entry }) {
  if (!entry || !entry.id) return { ok: true }
  if (entry.kind === 'createTxn') {
    if (typeof stockTxnApi?.delete !== 'function') return { ok: true }
    await stockTxnApi.delete(entry.id)
    return { ok: true }
  }
  if (entry.kind === 'updatePart' && entry.previousPart) {
    // Never restore a whole pre-write row: another actor may have moved stock
    // (or edited metadata) between our write and this rollback, and an absolute
    // write would erase their movement while the ledger keeps it. Apply the
    // inverse delta against the *live* row instead.
    const beforeQty = toNumber(entry.previousPart.Stock_Qty)
    const appliedQty = entry.appliedQty === undefined || entry.appliedQty === null
      ? NaN
      : toNumber(entry.appliedQty)
    if (!Number.isFinite(beforeQty) || !Number.isFinite(appliedQty)) {
      return { ok: false, reason: 'unrecorded-applied-qty' }
    }
    const delta = appliedQty - beforeQty
    if (delta === 0) return { ok: true }
    const readLive = typeof sparePartApi?.get === 'function' ? await sparePartApi.get(entry.id) : null
    if (!readLive) return { ok: false, reason: 'missing-live-row' }
    const liveQty = toNumber(readLive.Stock_Qty)
    const restored = liveQty - delta
    if (!Number.isFinite(restored) || restored < 0) return { ok: false, reason: 'invalid-restore' }
    const casFn = typeof sparePartApi?.updateStockCas === 'function' ? sparePartApi.updateStockCas : null
    if (casFn) {
      await casFn.call(sparePartApi, {
        id: entry.id,
        part: readLive,
        expectedStock: liveQty,
        nextStock: restored,
        status: getPartStockStatus(restored, readLive.Min_Qty),
        recompute: (fresh) => {
          const freshQty = toNumber(fresh?.Stock_Qty)
          const nextQty = freshQty - delta
          return {
            expectedStock: freshQty,
            nextStock: nextQty,
            status: getPartStockStatus(nextQty, fresh?.Min_Qty),
          }
        },
      })
      return { ok: true }
    }
    // No CAS helper (older/mocked clients): only write when the live row still
    // carries exactly the quantity this operation applied, and only the stock
    // fields — never the full snapshot.
    if (liveQty !== appliedQty) return { ok: false, reason: 'live-row-changed' }
    await sparePartApi.update(entry.id, {
      Stock_Qty: restored,
      Status: getPartStockStatus(restored, readLive.Min_Qty),
    })
    return { ok: true }
  }
  if (entry.kind === 'createPart') {
    if (typeof sparePartApi?.delete !== 'function') return { ok: true }
    const recordedQty = toNumber(entry.stockQty)
    const detachReceiveTxn = async () => {
      if (!entry.releaseTxnId) return { ok: true }
      if (typeof stockTxnApi?.update !== 'function') {
        return { ok: false, reason: 'cannot-detach-receive-txn' }
      }
      if (typeof stockTxnApi?.get === 'function') {
        let liveTxn = null
        try {
          liveTxn = await stockTxnApi.get(entry.releaseTxnId)
        } catch (err) {
          if (isMissingRowErrorStrict(err)) liveTxn = null
          else throw err
        }
        if (!liveTxn || !liveTxn.Part_ID) return { ok: true }
        if (String(liveTxn.Part_ID) !== String(entry.id)) {
          return { ok: false, reason: 'receive-txn-relinked' }
        }
      }
      try {
        await stockTxnApi.update(entry.releaseTxnId, { Part_ID: null, expectedPartId: entry.id })
      } catch (err) {
        if (!isMissingRowErrorStrict(err)) throw err
      }
      return { ok: true }
    }
    const relinkReceiveTxn = async () => {
      if (!entry.releaseTxnId || typeof stockTxnApi?.update !== 'function') return
      try {
        await stockTxnApi.update(entry.releaseTxnId, { Part_ID: entry.id })
      } catch (err) {
        if (!isMissingRowErrorStrict(err)) throw err
      }
    }
    if (recordedQty > 0) {
      if (typeof sparePartApi?.get !== 'function') {
        return { ok: false, reason: 'cannot-read-live-row' }
      }
      let live = null
      try {
        live = await sparePartApi.get(entry.id)
      } catch (err) {
        if (isMissingRowErrorStrict(err)) live = null
        else throw err
      }
      if (!live) {
        const detached = await detachReceiveTxn()
        return detached.ok ? { ok: true } : detached
      }
      const liveQty = toNumber(live.Stock_Qty)
      if (liveQty !== recordedQty) {
        return { ok: false, reason: 'live-row-changed' }
      }
      const rawRestoreStatus = live.Status ?? live.status
      const restoreStatus =
        String(rawRestoreStatus ?? '').trim() || getPartStockStatus(liveQty, live.Min_Qty)
      const casFn = typeof sparePartApi?.updateStockCas === 'function' ? sparePartApi.updateStockCas : null
      const writeStock = async ({ part, expectedStock, nextStock, status }) => {
        if (casFn) {
          await casFn.call(sparePartApi, {
            id: entry.id,
            part,
            expectedStock,
            nextStock,
            status,
          })
          return true
        }
        if (typeof sparePartApi?.update === 'function') {
          await sparePartApi.update(entry.id, {
            Stock_Qty: nextStock,
            Status: status,
          })
          return true
        }
        return false
      }
      const restoreStock = () =>
        writeStock({
          part: { ...live, Stock_Qty: 0 },
          expectedStock: 0,
          nextStock: liveQty,
          status: restoreStatus,
        })
      const restoreStockOrCombine = async (prefix, cause) => {
        try {
          await restoreStock()
        } catch (restoreErr) {
          const combined = new Error(
            `${prefix}: ${cause?.message || cause}; restore stock failed: ${restoreErr?.message || restoreErr}`
          )
          combined.cause = cause
          throw combined
        }
      }
      const zeroed = await writeStock({
        part: live,
        expectedStock: liveQty,
        nextStock: 0,
        status: getPartStockStatus(0, live.Min_Qty),
      })
      if (!zeroed) return { ok: false, reason: 'cannot-zero-created-part-stock' }
      let detached
      try {
        detached = await detachReceiveTxn()
      } catch (detachErr) {
        await restoreStockOrCombine('detach receive marker failed', detachErr)
        throw detachErr
      }
      if (!detached.ok) {
        const detachErr = new Error(`cannot detach receive marker: ${detached.reason}`)
        await restoreStockOrCombine('detach receive marker failed', detachErr)
        return detached
      }
      try {
        await sparePartApi.delete(entry.id)
      } catch (deleteErr) {
        try {
          await restoreStock()
        } catch (restoreErr) {
          // The delete may have committed before its response was lost; a
          // missing row during restore means the rollback goal was achieved.
          if (isMissingRowErrorStrict(restoreErr)) return { ok: true }
          const combined = new Error(
            `delete created part failed: ${deleteErr?.message || deleteErr}; restore stock failed: ${restoreErr?.message || restoreErr}`
          )
          combined.cause = deleteErr
          throw combined
        }
        try {
          await relinkReceiveTxn()
        } catch (relinkErr) {
          const combined = new Error(
            `delete created part failed: ${deleteErr?.message || deleteErr}; restore receive marker failed: ${relinkErr?.message || relinkErr}`
          )
          combined.cause = deleteErr
          throw combined
        }
        throw deleteErr
      }
      return { ok: true }
    }
    const detached = await detachReceiveTxn()
    if (!detached.ok) return detached
    try {
      await sparePartApi.delete(entry.id)
    } catch (deleteErr) {
      try {
        await relinkReceiveTxn()
      } catch (relinkErr) {
        const combined = new Error(
          `delete created part failed: ${deleteErr?.message || deleteErr}; restore receive marker failed: ${relinkErr?.message || relinkErr}`
        )
        combined.cause = deleteErr
        throw combined
      }
      throw deleteErr
    }
  }
  return { ok: true }
}

/**
 * Best-effort LIFO compensating rollback for recorded SparePart / StockTxn mutations.
 * Never throws so the caller preserves and surfaces the original failure.
 */
export async function rollbackInventoryOperations({
  sparePartApi,
  stockTxnApi,
  operations = [],
} = {}) {
  const reversed = [...(Array.isArray(operations) ? operations : [])].reverse()
  const failures = []
  let pendingTxns = []

  const compensate = async (entry) => {
    try {
      const result = await compensateSingleOperation({ sparePartApi, stockTxnApi, entry })
      if (result && result.ok === false) {
        failures.push({ entry, reason: result.reason })
        return false
      }
      return true
    } catch (error) {
      // Best-effort cleanup; the caller must not claim a restore it did not get.
      failures.push({ entry, error })
      return false
    }
  }

  // A3: delete each ledger row only after its stock step was restored. Holding
  // the txn until the next compensation also keeps multi-row receives safe:
  // txn2 must be removed while stock is still at txn2.Qty_Before, before txn1
  // restores the older balance.
  const flushPendingTxns = async () => {
    while (pendingTxns.length > 0) {
      await compensate(pendingTxns.shift())
    }
  }

  for (const entry of reversed) {
    if (entry?.kind === 'createTxn') {
      pendingTxns.push(entry)
      continue
    }
    const restored = await compensate(entry)
    if (restored) {
      await flushPendingTxns()
    } else {
      // A failed stock restore must not be followed by deleting its ledger row.
      pendingTxns = []
    }
  }
  if (failures.length === 0) await flushPendingTxns()
  return { ok: failures.length === 0, failures }
}

/**
 * Convenience wrapper for single-part quick actions (Issue / Return / Quick Purchase)
 * that may update/create one SparePart and one StockTxn before a downstream write fails.
 */
export async function rollbackSparePartMutation({
  sparePartApi,
  stockTxnApi,
  previousPart = null,
  appliedQty = null,
  createdPartId = null,
  createdTxnId = null,
} = {}) {
  const operations = []
  const previousId = previousPart?.id || previousPart?._id || null
  if (previousId) {
    operations.push({ kind: 'updatePart', id: previousId, previousPart: { ...previousPart }, appliedQty })
  } else if (createdPartId) {
    operations.push({ kind: 'createPart', id: createdPartId, stockQty: appliedQty ?? 0 })
  }
  if (createdTxnId) {
    operations.push({ kind: 'createTxn', id: createdTxnId })
  }
  return rollbackInventoryOperations({ sparePartApi, stockTxnApi, operations })
}


