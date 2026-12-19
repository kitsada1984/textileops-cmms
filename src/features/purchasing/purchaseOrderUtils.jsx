import { generateNextUniquePartCode, toNumber } from '../../utils/inventory'
import { appendSparePartImageMeta } from '../../utils/sparePartImage'
import { DEFAULT_SPARE_PART_CATEGORIES } from '../../modules/sparePart'
import { PO_STATUS } from '../../api/entities'

const STATUS_CFG = {
  ORDERED: { bg: 'rgba(59,130,246,0.12)', border: 'rgba(59,130,246,0.35)', color: '#2563eb', dot: '#2563eb' },
  RECEIVED: { bg: 'rgba(16,185,129,0.12)', border: 'rgba(16,185,129,0.35)', color: '#059669', dot: '#059669' },
  CANCELLED: { bg: 'rgba(239,68,68,0.12)', border: 'rgba(239,68,68,0.35)', color: '#dc2626', dot: '#dc2626' },
}
const STATUS_TH = Object.fromEntries(PO_STATUS.map((s) => [s.value, s.label]))

export const PURCHASING_STATUS_OPTIONS = [
  {
    value: 'ORDERED',
    label: 'รอของ',
    icon: '🟡',
    activeClass: 'bg-blue-600 text-white border-blue-600 shadow-xs',
  },
  {
    value: 'RECEIVED',
    label: 'รับของแล้ว',
    icon: '🟢',
    activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs',
  },
  {
    value: 'CANCELLED',
    label: 'ยกเลิก',
    icon: '🔴',
    activeClass: 'bg-rose-600 text-white border-rose-600 shadow-xs',
  },
]

export function matchesPOStatusFilter(poStatus, statusFilters = []) {
  if (!statusFilters || statusFilters.length === 0 || statusFilters.includes('ALL')) return true
  const norm = String(poStatus || 'ORDERED').toUpperCase().trim()
  return statusFilters.some((f) => {
    const fUpper = String(f).toUpperCase().trim()
    if (fUpper === norm) return true
    if (fUpper === 'ORDERED' && (norm === 'ORDERED' || norm === 'รอของ')) return true
    if (fUpper === 'RECEIVED' && (norm === 'RECEIVED' || norm === 'ได้รับของแล้ว' || norm === 'รับของแล้ว')) return true
    if (fUpper === 'CANCELLED' && (norm === 'CANCELLED' || norm === 'ยกเลิก')) return true
    return false
  })
}
const CATEGORY_OPTIONS = DEFAULT_SPARE_PART_CATEGORIES
const MISSING_COLUMN_RE = /Could not find the '([^']+)' column of 'purchaseorders'/i
const IMAGE_NOTE_PREFIX = 'ImageUrl:'
const CATEGORY_NOTE_PREFIX = 'Category:'
const PART_CODE_NOTE_PREFIX = 'PartCode:'
const PART_NAME_NOTE_PREFIX = 'PartName:'
const APPLIED_QTY_NOTE_PREFIX = 'InventoryAppliedQty:'
const APPLIED_PART_NOTE_PREFIX = 'InventoryAppliedPartCode:'
export const APPLIED_ITEMS_NOTE_PREFIX = 'InventoryAppliedItems:'
export const PO_RECEIVE_KEY_PREFIX = 'PO_RECEIVE:'
// New writes store the hidden metadata as one JSON line. The legacy `Key: value`
// lines stay readable, but a user's note line that merely starts with one of
// those labels is no longer treated as metadata and silently deleted.
export const PO_META_NOTE_PREFIX = 'PO_META:'
const PO_NUMERIC_FIELDS = ['Qty', 'UnitPrice', 'Total_Amount']
const HIDDEN_NOTE_PREFIXES = [
  IMAGE_NOTE_PREFIX,
  CATEGORY_NOTE_PREFIX,
  PART_CODE_NOTE_PREFIX,
  PART_NAME_NOTE_PREFIX,
  APPLIED_QTY_NOTE_PREFIX,
  APPLIED_PART_NOTE_PREFIX,
  APPLIED_ITEMS_NOTE_PREFIX,
]
const LEGACY_PREFIX_TO_META_KEY = {
  [IMAGE_NOTE_PREFIX]: 'imageUrl',
  [CATEGORY_NOTE_PREFIX]: 'category',
  [PART_CODE_NOTE_PREFIX]: 'partCode',
  [PART_NAME_NOTE_PREFIX]: 'partName',
  [APPLIED_QTY_NOTE_PREFIX]: 'appliedQty',
  [APPLIED_PART_NOTE_PREFIX]: 'appliedPartCode',
  [APPLIED_ITEMS_NOTE_PREFIX]: 'appliedItems',
}
export const PURCHASE_IMAGE_FOLDER = 'จัดซื้อ'

export function createEmptyPOItem(overrides = {}) {
  return {
    id: `item-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    Part_Code: '',
    Part_Name_EN: '',
    Category: '',
    Unit: '',
    Location_Store: '',
    Qty: 1,
    UnitPrice: '',
    Total_Amount: '',
    Detail: '',
    ...overrides,
  }
}

/**
 * Keeps a finite stored quantity intact — including an explicit 0 on a zeroed
 * or cancelled line — and defaults to 1 only when the quantity is genuinely
 * missing (undefined/null/blank) or not a number.
 */
function resolvePOQty(value) {
  if (value === undefined || value === null) return 1
  if (typeof value === 'string' && value.trim() === '') return 1
  const qty = Number(value)
  return Number.isFinite(qty) ? qty : 1
}

function normalizeParsedItem(item = {}, fallbackId = 'item-0') {
  return {
    id: item.id || fallbackId,
    Part_Code: item.Part_Code || '',
    Part_Name_EN: item.Part_Name_EN || item.ItemName || '',
    Category: item.Category || '',
    Unit: item.Unit || '',
    Location_Store: item.Location_Store || '',
    Qty: resolvePOQty(item.Qty),
    UnitPrice: item.UnitPrice !== undefined && item.UnitPrice !== null ? item.UnitPrice : '',
    Total_Amount: item.Total_Amount !== undefined && item.Total_Amount !== null ? item.Total_Amount : '',
    Detail: item.Detail || '',
  }
}

export function parsePOItems(row = {}) {
  if (!row) return []

  if (Array.isArray(row)) {
    return row.map((item, idx) => normalizeParsedItem(item, `item-${idx}`))
  }

  if (Array.isArray(row.Items)) {
    return row.Items.map((item, idx) => normalizeParsedItem(item, `item-${idx}`))
  }

  if (typeof row.Items === 'string' && row.Items.trim()) {
    try {
      const parsed = JSON.parse(row.Items)
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((item, idx) => normalizeParsedItem(item, `item-${idx}`))
      }
    } catch {
      // fallback to legacy single item
    }
  }

  const partCode = getPOPartCode(row)
  const partName = getPOPartName(row)
  const category = getPOCategory(row)
  const qty = resolvePOQty(row.Qty)
  const unitPrice = row.UnitPrice !== undefined && row.UnitPrice !== null ? row.UnitPrice : ''
  const totalAmount = row.Total_Amount !== undefined && row.Total_Amount !== null ? row.Total_Amount : ''
  const detail = row.Detail || ''

  if (partCode || partName || row.PO_Number) {
    return [
      normalizeParsedItem(
        {
          id: 'legacy-item-0',
          Part_Code: partCode,
          Part_Name_EN: partName,
          Category: category,
          Unit: row.Unit || '',
          Location_Store: row.Location_Store || '',
          Qty: qty,
          UnitPrice: unitPrice,
          Total_Amount: totalAmount,
          Detail: detail,
        },
        'legacy-item-0'
      ),
    ]
  }

  return []
}

function parsePOAmount(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback
  const raw = typeof value === 'string' ? value.trim() : value
  if (raw === '') return fallback
  let normalized = raw
  if (typeof raw === 'string' && /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw)) {
    normalized = raw.replace(/,/g, '')
  }
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function calculatePOTotals(items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    return { totalQty: 0, totalAmount: 0 }
  }
  let totalQty = 0
  let totalAmount = 0
  items.forEach((item) => {
    const q = parsePOAmount(item?.Qty, 0)
    const p = parsePOAmount(item?.UnitPrice, 0)
    const fallbackRowTotal = q * p
    const rowTotal = item?.Total_Amount !== undefined && item?.Total_Amount !== null && item?.Total_Amount !== ''
      ? parsePOAmount(item.Total_Amount, fallbackRowTotal)
      : fallbackRowTotal
    totalQty += q
    totalAmount += Number.isFinite(rowTotal) ? rowTotal : 0
  })
  return { totalQty, totalAmount: Number.isFinite(totalAmount) ? totalAmount : 0 }
}

export function getPOItemApplyKey(item = {}, po = {}) {
  const code = String(item?.Part_Code || '').trim()
  if (!code) return ''
  const loc = String(item?.Location_Store || item?.Warehouse || po?.Location_Store || po?.Warehouse || '').trim()
  return loc ? `${code}::${loc}` : code
}

export function parsePOAppliedKey(key = '') {
  const raw = String(key || '').trim()
  const sep = raw.indexOf('::')
  if (sep >= 0) {
    return {
      partCode: raw.slice(0, sep).trim(),
      locationStore: raw.slice(sep + 2).trim(),
    }
  }
  return { partCode: raw, locationStore: '' }
}

export function getItemAppliedInfo(appliedItems = {}, item = {}, po = {}) {
  const compositeKey = getPOItemApplyKey(item, po)
  const legacyKey = String(item?.Part_Code || '').trim()
  if (compositeKey && appliedItems[compositeKey] !== undefined) {
    return { key: compositeKey, qty: toNumber(appliedItems[compositeKey]) }
  }
  if (legacyKey && appliedItems[legacyKey] !== undefined) {
    if (compositeKey === legacyKey) {
      return { key: legacyKey, qty: toNumber(appliedItems[legacyKey]) }
    }
    const poItems = parsePOItems(po)
    const hasBareItem = poItems.some((it) => getPOItemApplyKey(it, po) === legacyKey)
    const sameCodeCount = poItems.filter((it) => String(it?.Part_Code || '').trim() === legacyKey).length
    if (!hasBareItem && sameCodeCount <= 1) {
      return { key: legacyKey, qty: toNumber(appliedItems[legacyKey]) }
    }
  }
  return { key: compositeKey || legacyKey, qty: 0 }
}

/**
 * Returns true only when an item's applied stock quantity has met or exceeded its ordered Qty (> 0).
 *
 * @param {Record<string, number>} [appliedItems]
 * @param {Object} [item]
 * @param {Object} [po]
 * @returns {boolean}
 */
export function isPOItemFullyApplied(appliedItems = {}, item = {}, po = {}) {
  const appliedQty = getItemAppliedInfo(appliedItems, item, po).qty
  const targetQty = toNumber(item?.Qty, 0)
  return targetQty > 0 && appliedQty >= targetQty
}

/**
 * True when two PO lines refer to the same spare part regardless of spacing or
 * letter case. A line's warehouse is a separate dimension (see
 * `getPOItemApplyKey`), so only the part code is compared here.
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function isSamePOPartIdentity(a, b) {
  return String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()
}

/**
 * Splits one applied-quantity pool across the PO lines that share an apply key,
 * consuming it greedily in line order. Used to know which line actually owns
 * the applied stock before a warehouse/identity edit is allowed.
 *
 * @param {Array<Object>} [items] lines sharing one apply key, in row order
 * @param {number} [appliedQty] stock quantity already applied for that key
 * @returns {Array<{ item: Object, allocated: number, remaining: number }>}
 */
export function allocatePOAppliedQtyByKey(items = [], appliedQty = 0) {
  const list = Array.isArray(items) ? items : []
  let pool = Math.max(0, toNumber(appliedQty))
  return list.map((item) => {
    const qty = Math.max(0, toNumber(item?.Qty))
    const allocated = Math.max(0, Math.min(qty, pool))
    pool -= allocated
    return {
      item,
      allocated,
      remaining: Math.max(0, qty - allocated),
    }
  })
}

/**
 * Aggregates PO lines that share one applied key (`Part_Code::Location_Store`).
 * Kept as a shared helper so quick receive, the receive plan, and the edit-modal
 * inventory sync all use exactly one grouping rule.
 *
 * @param {Array<Object>} [items]
 * @param {Object} [po]
 * @returns {Map<string, { code: string, item: Object, totalQty: number }>}
 */
export function aggregatePOItemsByKey(items = [], po = {}) {
  const grouped = new Map()
  for (const item of Array.isArray(items) ? items : []) {
    const code = String(item?.Part_Code || '').trim()
    const applyKey = getPOItemApplyKey(item, po)
    if (!code || !applyKey) continue
    const existingGroup = grouped.get(applyKey)
    const itemQty = toNumber(item.Qty)
    if (existingGroup) {
      existingGroup.totalQty += itemQty
    } else {
      grouped.set(applyKey, { code, item, totalQty: itemQty })
    }
  }
  return grouped
}

/**
 * Builds one quick-receive row per PO line, in item order.
 *
 * The selection key is the transient line id — never the apply key — so two
 * lines sharing `Part_Code::Location_Store` remain independently selectable.
 * The applied qty itself is still stored once per apply key and is allocated
 * across the duplicate lines greedily in row order.
 *
 * @param {Object} [po]
 * @returns {Array<{ item: Object, index: number, selectionKey: string, applyKey: string, code: string, qty: number, appliedKey: string, appliedQty: number, allocatedQty: number, remainingQty: number, fullyApplied: boolean }>}
 */
export function buildPOReceiveLineEntries(po = {}) {
  const items = parsePOItems(po)
  const applied = getPOAppliedItems(po)

  const usedSelectionKeys = new Set()
  const entries = items.map((item, index) => {
    const baseKey = String(item?.id || '').trim() || `item-${index}`
    let selectionKey = baseKey
    let suffix = 0
    while (usedSelectionKeys.has(selectionKey)) {
      suffix += 1
      selectionKey = `${baseKey}#${index}${suffix > 1 ? `-${suffix}` : ''}`
    }
    usedSelectionKeys.add(selectionKey)

    const qty = toNumber(item?.Qty)
    return {
      item,
      index,
      selectionKey,
      applyKey: getPOItemApplyKey(item, po),
      code: String(item?.Part_Code || '').trim(),
      qty,
      appliedKey: '',
      appliedQty: 0,
      allocatedQty: 0,
      remainingQty: qty,
      fullyApplied: false,
    }
  })

  const groups = new Map()
  entries.forEach((entry) => {
    if (!entry.applyKey) return
    if (!groups.has(entry.applyKey)) groups.set(entry.applyKey, [])
    groups.get(entry.applyKey).push(entry)
  })

  for (const group of groups.values()) {
    const appliedInfo = getItemAppliedInfo(applied, group[0].item, po)
    const allocations = allocatePOAppliedQtyByKey(group.map((entry) => entry.item), appliedInfo.qty)
    group.forEach((entry, index) => {
      entry.appliedKey = appliedInfo.key
      entry.appliedQty = appliedInfo.qty
      entry.allocatedQty = allocations[index].allocated
      entry.remainingQty = allocations[index].remaining
      entry.fullyApplied = entry.qty > 0 && entry.remainingQty === 0
    })
  }

  return entries
}

/**
 * Resolves which PO lines quick receive will apply and the aggregate qty each
 * apply key must hold afterwards. `selectedLineIds` keys the plan by
 * `selectionKey` (line id); `null`/`undefined` selects every selectable line.
 *
 * @param {{ po?: Object, selectedLineIds?: string[]|null }} [params]
 * @returns {{ entries: Array<Object>, selectableEntries: Array<Object>, selectedEntries: Array<Object>, targets: Array<{ applyKey: string, item: Object, code: string, prevKey: string, prevQty: number, targetQty: number }>, isAllReceived: boolean, selectedCount: number, selectableCount: number }}
 */
export function buildPOReceiveSelectionPlan({ po = {}, selectedLineIds = null } = {}) {
  const entries = buildPOReceiveLineEntries(po)
  const selectableEntries = entries.filter((entry) => entry.applyKey && entry.remainingQty > 0)
  const selectedSet = Array.isArray(selectedLineIds)
    ? new Set(selectedLineIds.map((id) => String(id).trim()).filter(Boolean))
    : null
  const selectedEntries = selectedSet
    ? selectableEntries.filter((entry) => selectedSet.has(entry.selectionKey))
    : selectableEntries

  const groups = new Map()
  selectedEntries.forEach((entry) => {
    if (!groups.has(entry.applyKey)) groups.set(entry.applyKey, [])
    groups.get(entry.applyKey).push(entry)
  })

  const targets = []
  for (const group of groups.values()) {
    const first = group[0]
    const prevQty = first.appliedQty
    const targetQty = prevQty + group.reduce((sum, entry) => sum + entry.remainingQty, 0)
    targets.push({
      applyKey: first.applyKey,
      item: first.item,
      code: first.code,
      prevKey: first.appliedKey,
      prevQty,
      targetQty,
    })
  }

  const effectiveSelectedKeys = new Set(selectedEntries.map((entry) => entry.selectionKey))
  const isAllReceived = entries.every(
    (entry) => !entry.applyKey || entry.remainingQty === 0 || effectiveSelectedKeys.has(entry.selectionKey)
  )

  return {
    entries,
    selectableEntries,
    selectedEntries,
    targets,
    isAllReceived,
    selectedCount: selectedEntries.length,
    selectableCount: selectableEntries.length,
  }
}

const PO_APPLIED_PART_CHANGED_MESSAGE = 'ไม่สามารถเปลี่ยนรหัสอะไหล่ของรายการที่รับของแล้วได้ กรุณารับของให้ครบหรือยกเลิกใบสั่งซื้อก่อน'
const PO_APPLIED_KEY_AMBIGUOUS_MESSAGE = 'ไม่สามารถย้ายคลังของรายการที่รับบางส่วนแล้วได้ เพราะมีหลายรายการแชร์คลังเดิม กรุณาแยกแก้ทีละรายการหลังรับของครบ'
const PO_APPLIED_QTY_REDUCED_MESSAGE = 'ไม่สามารถย้ายคลังพร้อมลดจำนวนต่ำกว่าที่รับแล้วได้ กรุณาปรับจำนวนที่คลังเดิมก่อน'

/**
 * Decides whether the applied-stock metadata (`InventoryAppliedItems`) must be
 * re-keyed, refused, or left alone when a PO is edited without being received.
 *
 * The applied qty is stored under `Part_Code::Location_Store`, so a warehouse
 * change makes the old key look like a deleted line to the receive/reverse
 * loop. A warehouse-only change re-keys the same applied qty (metadata only);
 * changing the part identity while stock is applied, or moving one of several
 * lines that share the old key, is refused before any stock write.
 *
 * @param {{ appliedItems?: Object, prevItems?: Array<Object>, prevPo?: Object, nextItems?: Array<Object>, nextPo?: Object }} [params]
 * @returns {{ blocked: null | { code: string, prevKey: string, partCode: string, appliedQty: number, message: string }, rekeys: Array<{ prevKey: string, targetKey: string, appliedQty: number, partCode: string }> }}
 */
export function resolvePOAppliedKeyReconciliation({
  appliedItems = {},
  prevItems = [],
  prevPo = {},
  nextItems = [],
  nextPo = {},
} = {}) {
  const prevList = Array.isArray(prevItems) ? prevItems : []
  const nextList = Array.isArray(nextItems) ? nextItems : []
  const findNextItem = (item) => nextList.find((next) => next?.id === item?.id) || null

  // Step 1: group the previous lines by item key and resolve how much of the
  // stored applied pool each line actually owns.
  const groups = new Map()
  prevList.forEach((item) => {
    const itemKey = getPOItemApplyKey(item, prevPo)
    if (!itemKey) return
    if (!groups.has(itemKey)) groups.set(itemKey, [])
    groups.get(itemKey).push(item)
  })

  const allocations = []
  for (const group of groups.values()) {
    // The applied key is whatever actually lives in InventoryAppliedItems — a
    // legacy bare `SP-001` must be re-keyed as `SP-001`, not silently
    // normalized to the item-level composite key.
    const appliedInfo = getItemAppliedInfo(appliedItems, group[0], prevPo)
    allocations.push({
      prevKey: appliedInfo.key,
      appliedQty: toNumber(appliedInfo.qty),
      allocated: allocatePOAppliedQtyByKey(group, appliedInfo.qty),
    })
  }

  // Step 2: refuse a real part-identity change while stock is applied. A
  // deleted line is not an identity change; the existing reverse path owns it.
  for (const entry of allocations) {
    for (const { item, allocated } of entry.allocated) {
      if (allocated <= 0) continue
      const next = findNextItem(item)
      if (!next) continue
      if (!isSamePOPartIdentity(item?.Part_Code, next?.Part_Code)) {
        return {
          blocked: {
            code: 'PO_APPLIED_PART_CHANGED',
            prevKey: entry.prevKey,
            partCode: String(item?.Part_Code || '').trim(),
            appliedQty: entry.appliedQty,
            message: PO_APPLIED_PART_CHANGED_MESSAGE,
          },
          rekeys: [],
        }
      }
    }
  }

  // Step 3: re-key groups whose location component changed.
  const rekeys = []
  for (const entry of allocations) {
    if (entry.appliedQty <= 0) continue

    const owners = entry.allocated.map(({ item }) => ({ item, next: findNextItem(item) }))
    // A removed line (or a mixed delete+move) is left to the existing reverse
    // logic: deleting a line must still reverse the applied stock.
    if (owners.some((owner) => !owner.next)) continue

    const prevItemKeys = owners.map(({ item }) => getPOItemApplyKey(item, prevPo))
    const nextKeys = owners.map(({ next }) => getPOItemApplyKey(next, nextPo))
    // Nothing moved at the item-key level: leave legacy bare keys untouched so
    // an unrelated edit does not rewrite the metadata.
    if (prevItemKeys.every((key, index) => key === nextKeys[index])) continue

    const targetKey = nextKeys[0]
    // One old key can only follow a move when every owner lands on the same
    // new key; otherwise the applied qty cannot be attributed safely.
    if (!nextKeys.every((key) => key === targetKey)) {
      return {
        blocked: {
          code: 'PO_APPLIED_KEY_AMBIGUOUS',
          prevKey: entry.prevKey,
          partCode: parsePOAppliedKey(entry.prevKey).partCode,
          appliedQty: entry.appliedQty,
          message: PO_APPLIED_KEY_AMBIGUOUS_MESSAGE,
        },
        rekeys: [],
      }
    }
    if (prevItemKeys.every((key) => key === targetKey)) continue

    const groupTotal = nextList
      .filter((next) => getPOItemApplyKey(next, nextPo) === targetKey)
      .reduce((sum, next) => sum + toNumber(next?.Qty), 0)
    if (groupTotal < entry.appliedQty) {
      return {
        blocked: {
          code: 'PO_APPLIED_QTY_REDUCED',
          prevKey: entry.prevKey,
          partCode: parsePOAppliedKey(entry.prevKey).partCode,
          appliedQty: entry.appliedQty,
          message: PO_APPLIED_QTY_REDUCED_MESSAGE,
        },
        rekeys: [],
      }
    }

    rekeys.push({
      prevKey: entry.prevKey,
      targetKey,
      appliedQty: entry.appliedQty,
      partCode: parsePOAppliedKey(entry.prevKey).partCode,
    })
  }

  return { blocked: null, rekeys }
}

/**
 * Stable idempotency key for one PO line receive pass.
 *
 * The previous/target applied quantities are part of the key so that:
 * - a retry after a crash (PO applied metadata was never saved) rebuilds the
 *   exact same key and can recover the pending StockTxn;
 * - a later legitimate receive (e.g. PO Qty increased after a completed
 *   receive) gets a different key and is not mistaken for a retry.
 */
export function buildPOReceiveKey({
  poId = '',
  applyKey = '',
  prevAppliedQty = 0,
  targetQty = 0,
} = {}) {
  const id = String(poId || '').trim()
  const key = String(applyKey || '').trim()
  if (!id || !key) return ''
  return `${PO_RECEIVE_KEY_PREFIX}${id}:${key}:${toNumber(prevAppliedQty)}:${toNumber(targetQty)}`
}

/**
 * Stable key for a PO rollback / cancel pass. It shares the PO_RECEIVE prefix
 * so the same replay resolver can distinguish "stock already reversed" from
 * "reverse stock still pending", but uses a REVERSE: apply-key marker.
 */
export function buildPOReverseKey({ poId = '', applyKey = '', prevAppliedQty = 0, targetQty = 0, cycleId = '' } = {}) {
  const key = String(applyKey || '').trim()
  if (!key) return ''
  const revSuffix = String(cycleId || '').trim() ? `#${String(cycleId).trim()}` : ''
  return buildPOReceiveKey({
    poId,
    applyKey: `REVERSE:${key}${revSuffix}`,
    prevAppliedQty,
    targetQty,
  })
}

/**
 * Stable reverse-cycle discriminator derived from the persisted PO row.
 * Retrying the same failed edit reads the same row version/fingerprint, so it
 * rebuilds the original reverse key and replays the pending marker; a later
 * completed edit gets a new version (or changed state fingerprint).
 */
export function resolvePOReverseCycleId(po = {}) {
  const source = po && typeof po === 'object' ? po : {}
  const version = String(
    source.updated_at ?? source.Updated_At ?? source.updatedAt ?? source.LastUpdated ?? ''
  ).trim()
  if (version) return version.replace(/#/g, '_')
  const sourceText = JSON.stringify({
    id: source.id ?? source._id ?? '',
    status: source.Status ?? source.status ?? '',
    receivedDate: source.Received_Date ?? source.received_date ?? '',
    items: source.Items ?? null,
    note: source.Note ?? source.note ?? '',
  })
  let hash = 5381
  for (let i = 0; i < sourceText.length; i += 1) {
    hash = ((hash * 33) ^ sourceText.charCodeAt(i)) >>> 0
  }
  return `rev-${hash.toString(36)}`
}

/**
 * Appends a receive key to a StockTxn Note without duplicating it.
 * The key lives on its own line so locations containing spaces are safe.
 */
export function appendPOReceiveKeyToNote(note = '', receiveKey = '') {
  const key = String(receiveKey || '').trim()
  if (!key) return String(note || '')
  const source = String(note || '')
  const hasKey = source
    .split('\n')
    .some((line) => line.trim() === key)
  return hasKey ? source : (source ? `${source}\n${key}` : key)
}

/**
 * Extracts the first PO receive key line from a StockTxn Note, if any.
 */
export function extractPOReceiveKey(note = '') {
  return String(note || '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.startsWith(PO_RECEIVE_KEY_PREFIX)) || ''
}

function txnSortTime(txn = {}) {
  const raw = txn.created_at || txn.created_date || txn.updated_at || 0
  const time = new Date(raw).getTime()
  return Number.isFinite(time) ? time : 0
}

/**
 * Parses a PO receive/reverse key into its identity + quantity snapshots.
 * Quantities are the final two colon-separated segments; applyKey may itself
 * contain colons (warehouse composite keys), so parse from the end.
 */
export function parsePOReceiveKey(key = '') {
  const raw = String(key || '').trim()
  if (!raw.startsWith(PO_RECEIVE_KEY_PREFIX)) return null
  const rest = raw.slice(PO_RECEIVE_KEY_PREFIX.length)
  const lastSep = rest.lastIndexOf(':')
  if (lastSep <= 0) return null
  const prevSep = rest.lastIndexOf(':', lastSep - 1)
  if (prevSep <= 0) return null
  const head = rest.slice(0, prevSep)
  const firstSep = head.indexOf(':')
  if (firstSep <= 0) return null
  const poId = head.slice(0, firstSep)
  let applyKey = head.slice(firstSep + 1)
  const isReverse = applyKey.startsWith('REVERSE:')
  if (isReverse) {
    applyKey = applyKey.slice('REVERSE:'.length)
    const hashIdx = applyKey.lastIndexOf('#')
    if (hashIdx > 0) applyKey = applyKey.slice(0, hashIdx)
  }
  return {
    poId,
    applyKey,
    prevAppliedQty: toNumber(rest.slice(prevSep + 1, lastSep)),
    targetQty: toNumber(rest.slice(lastSep + 1)),
    isReverse,
  }
}

/**
 * Finds the StockTxn belonging to a receive key. When more than one exists
 * (e.g. a concurrent attempt raced before the claim lock was deployed) the
 * newest one is authoritative.
 *
 * A positive receive that has already been reversed (cancel / qty decrease) is
 * considered consumed: re-receiving the same PO must create a fresh ledger row
 * instead of replaying the old receive.
 */
export function findStockTxnByReceiveKey(txns = [], receiveKey = '') {
  const key = String(receiveKey || '').trim()
  if (!key) return null
  const list = Array.isArray(txns) ? txns : []
  const matches = list.filter((txn) => extractPOReceiveKey(txn?.Note) === key)
  if (matches.length === 0) return null
  const candidate = matches.length === 1
    ? matches[0]
    : [...matches].sort((a, b) => txnSortTime(b) - txnSortTime(a))[0]
  const parsed = parsePOReceiveKey(key)
  if (!parsed || parsed.isReverse) return candidate

  const candidateTime = txnSortTime(candidate)
  const consumedByReverse = list.some((txn) => {
    const reverseKey = extractPOReceiveKey(txn?.Note)
    const reverse = parsePOReceiveKey(reverseKey)
    if (!reverse?.isReverse) return false
    if (reverse.poId !== parsed.poId || reverse.applyKey !== parsed.applyKey) return false
    // The reverse key stores the applied quantity (not the stock after the
    // receipt). Using Qty_After here missed every rollback on a part that had
    // stock before the receive, so the reversed row looked reusable.
    if (toNumber(reverse.prevAppliedQty) !== toNumber(parsed.targetQty)) return false
    return txnSortTime(txn) > candidateTime
  })
  return consumedByReverse ? null : candidate
}

/**
 * Decides how a retry must treat an already-existing receive StockTxn.
 *
 * - `create`   : no txn yet, create it BEFORE touching stock
 * - `apply`    : txn exists but stock was never written (crash in between)
 * - `skip`     : stock already matches Qty_After (crash before PO save)
 * - `conflict` : stock matches neither snapshot, never guess/overwrite
 */
export function resolvePOReceiveReplay({ txn = null, liveStock = 0 } = {}) {
  if (!txn) return { action: 'create' }

  const live = toNumber(liveStock)
  const qtyBefore = toNumber(txn.Qty_Before)
  const qtyAfter = toNumber(txn.Qty_After)

  if (live === qtyAfter) {
    return { action: 'skip', liveStock: live, qtyBefore, qtyAfter }
  }
  if (live === qtyBefore) {
    return { action: 'apply', liveStock: live, qtyBefore, qtyAfter }
  }
  return { action: 'conflict', liveStock: live, qtyBefore, qtyAfter }
}

export function buildPOReceiveConflictMessage({
  partCode = '',
  liveStock = 0,
  qtyBefore = 0,
  qtyAfter = 0,
} = {}) {
  const code = String(partCode || '').trim() || '-'
  return `สต็อกอะไหล่ ${code} ไม่ตรงกับรายการรับของที่ค้างอยู่ (คงเหลือ ${toNumber(liveStock)}, ก่อนรับ ${toNumber(qtyBefore)}, หลังรับ ${toNumber(qtyAfter)}) กรุณาตรวจสอบสต็อกแล้วลองใหม่อีกครั้ง`
}

export function StatusPill({ value, row }) {
  const cfg = STATUS_CFG[value] || {}
  const appliedItems = row ? getPOAppliedItems(row) : {}
  const items = row ? parsePOItems(row) : []
  const fullyAppliedCount = items.length > 0
    ? items.filter((it) => isPOItemFullyApplied(appliedItems, it, row)).length
    : Object.keys(appliedItems).filter((k) => toNumber(appliedItems[k]) > 0).length
  const anyAppliedCount = items.length > 0
    ? items.filter((it) => getItemAppliedInfo(appliedItems, it, row).qty > 0).length
    : Object.keys(appliedItems).filter((k) => toNumber(appliedItems[k]) > 0).length
  const totalCount = items.length

  const appliedCount = fullyAppliedCount
  const isPartial = value === 'ORDERED' && totalCount > 0 && anyAppliedCount > 0 && appliedCount < totalCount

  return (
    <span
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold"
      style={{
        background: isPartial ? 'rgba(245, 158, 11, 0.12)' : (cfg.bg || 'var(--bg-card)'),
        border: `1px solid ${isPartial ? 'rgba(245, 158, 11, 0.35)' : (cfg.border || 'var(--border)')}`,
        color: isPartial ? '#d97706' : (cfg.color || 'var(--text-500)'),
      }}
    >
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: isPartial ? '#d97706' : (cfg.dot || 'currentColor'), flexShrink: 0 }} />
      {isPartial ? `รอของ (รับแล้ว ${appliedCount}/${totalCount})` : (STATUS_TH[value] || value)}
    </span>
  )
}

export const getPOFallbackCols = (categoryOpts = DEFAULT_SPARE_PART_CATEGORIES) => [
  { field: 'Part_Code', label: 'รหัสอะไหล่', type: 'text', width: '130px' },
  { field: 'ImagePreview', label: 'รูป', type: 'text', width: '110px' },
  { field: 'Part_Name_EN', label: 'ชื่ออะไหล่', type: 'text', width: '180px' },
  { field: 'Category', label: 'หมวดหมู่', type: 'select', width: '140px', options: categoryOpts },
  { field: 'PO_Number', label: 'เลข PO', type: 'text' },
  { field: 'Status', label: 'สถานะ', type: 'select' },
  { field: 'Qty', label: 'จำนวน', type: 'number' },
  { field: 'UnitPrice', label: 'ราคาต่อหน่วย', type: 'number' },
  { field: 'Total_Amount', label: 'ราคารวม', type: 'number' },
  { field: 'Order_Date', label: 'วันที่สั่ง', type: 'date' },
  { field: 'Received_Date', label: 'วันที่รับ', type: 'date' },
  { field: 'Supplier', label: 'แหล่งที่มา', type: 'text' },
  { field: 'Detail', label: 'รายละเอียด', type: 'text' },
  { field: 'Phone', label: 'โทรศัพท์', type: 'text' },
  { field: 'Email', label: 'อีเมล', type: 'text' },
  { field: 'Line', label: 'ไลน์', type: 'text' },
  { field: 'ImageUrl', label: 'URL', type: 'text', width: '220px' },
  { field: 'Note', label: 'หมายเหตุ', type: 'text', width: '220px' },
  { field: 'LastUpdated', label: 'อัปเดตล่าสุด', type: 'date' },
]

export const REQUIRED_PO_COLUMNS = [
  { field: 'Part_Code', label: 'รหัสอะไหล่', width: '130px' },
  { field: 'ImagePreview', label: 'รูป', width: '110px' },
  { field: 'Part_Name_EN', label: 'ชื่ออะไหล่', width: '180px' },
  { field: 'Category', label: 'หมวดหมู่', width: '140px' },
  { field: 'PO_Number', label: 'เลข PO' },
  { field: 'Status', label: 'สถานะ' },
  { field: 'Qty', label: 'จำนวน' },
  { field: 'UnitPrice', label: 'ราคาต่อหน่วย' },
  { field: 'Total_Amount', label: 'ราคารวม' },
  { field: 'Order_Date', label: 'วันที่สั่ง' },
  { field: 'Received_Date', label: 'วันที่รับ' },
  { field: 'Supplier', label: 'แหล่งที่มา' },
  { field: 'Detail', label: 'รายละเอียด' },
  { field: 'Phone', label: 'โทรศัพท์' },
  { field: 'Email', label: 'อีเมล' },
  { field: 'Line', label: 'ไลน์' },
  { field: 'ImageUrl', label: 'URL', width: '220px' },
  { field: 'Note', label: 'หมายเหตุ', width: '220px' },
  { field: 'LastUpdated', label: 'อัปเดตล่าสุด' },
]

export function resolvePOColumns(wbCols, categoryOpts = DEFAULT_SPARE_PART_CATEGORIES) {
  const fallbackCols = getPOFallbackCols(categoryOpts)
  const sourceCols = (wbCols && wbCols.length > 0) ? wbCols : fallbackCols
  const resolvedCols = REQUIRED_PO_COLUMNS.map((requiredCol) => {
    const match = sourceCols.find((c) =>
      c?.field === requiredCol.field || c?.label === requiredCol.label
    )
    if (match) return { ...match, field: requiredCol.field, label: requiredCol.label }
    const fallback = fallbackCols.find((c) => c.field === requiredCol.field)
    return fallback || { ...requiredCol, type: 'text' }
  })
  const urlWidth = resolvedCols.find((c) => c.field === 'ImageUrl')?.width || '220px'
  return resolvedCols.map((col) => {
    if (col.field === 'Category') return { ...col, type: 'select', options: categoryOpts }
    if (col.field === 'Note') return { ...col, width: urlWidth }
    return col
  })
}

export function getColumnWidthStyle(col) {
  if (!col?.width) return undefined
  return { width: col.width, minWidth: col.width }
}

/** Parses the JSON metadata line this app writes; null for a legacy/user note. */
export function parsePOMetaFromNote(note = '') {
  const lines = String(note || '').split('\n')
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const trimmed = lines[i].trim()
    if (!trimmed.startsWith(PO_META_NOTE_PREFIX)) continue
    try {
      const parsed = JSON.parse(trimmed.slice(PO_META_NOTE_PREFIX.length).trim())
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {
      // Not our marker; keep looking for an earlier valid one.
    }
  }
  return null
}

/** Index of the last line with `prefix`, or -1. */
function lastLineIndexOf(lines, prefix) {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].trim().startsWith(prefix)) return i
  }
  return -1
}

export function extractHiddenNoteValue(note = '', prefix = '') {
  const lines = String(note || '').split('\n')
  const legacyIndex = lastLineIndexOf(lines, prefix)
  const legacyValue = legacyIndex >= 0 ? lines[legacyIndex].trim().slice(prefix.length).trim() : ''
  const metaKey = LEGACY_PREFIX_TO_META_KEY[prefix]
  if (!metaKey) return legacyValue
  const metaIndex = lastLineIndexOf(lines, PO_META_NOTE_PREFIX)
  const meta = metaIndex >= 0 ? parsePOMetaFromNote(lines.slice(metaIndex).join('\n')) : null
  // Only a marker that appears after the legacy line represents the newer
  // state. A legacy line appended after the marker (a mixed-version client) is
  // newer and wins. An explicit null in a newer marker means "cleared" and must
  // not fall back to an older note line.
  if (meta && metaIndex > legacyIndex && Object.hasOwn(meta, metaKey)) {
    const value = meta[metaKey]
    return value === undefined || value === null ? '' : String(value)
  }
  return legacyValue
}

export function stripHiddenNoteMeta(note = '') {
  const text = String(note || '')
  const lines = text.split('\n')
  const hasMarker = lines.some((line) => line.trim().startsWith(PO_META_NOTE_PREFIX))
  const meta = hasMarker ? parsePOMetaFromNote(text) : null
  return lines
    .filter((line) => {
      const trimmed = line.trim()
      if (trimmed.startsWith(PO_META_NOTE_PREFIX)) return false
      const prefix = HIDDEN_NOTE_PREFIXES.find((candidate) => trimmed.startsWith(candidate))
      if (!prefix) return true
      if (!hasMarker) return false
      // With the JSON marker present, keep genuine user text but still hide a
      // machine line an older client appended after the marker (it is current
      // metadata, not a note). Machine lines either repeat the marker value or
      // have a machine-written shape (URL / number / JSON / code).
      const metaKey = LEGACY_PREFIX_TO_META_KEY[prefix]
      const value = trimmed.slice(prefix.length).trim()
      if (meta && metaKey && Object.hasOwn(meta, metaKey)) {
        const metaValue = meta[metaKey]
        if (metaValue !== null && metaValue !== undefined && String(metaValue).trim() === value) return false
      }
      const shape = LEGACY_META_VALUE_SHAPES[metaKey]
      return !(shape && value && shape(value))
    })
    .join('\n')
    .trim()
}

// How a legacy `Key: value` line looks when this app (not the user) wrote it.
// Used only when the caller cleared a field, to migrate the old line away
// without deleting a note line the user typed with the same label.
const LEGACY_META_VALUE_SHAPES = {
  imageUrl: (value) => /^(https?:\/\/|data:image\/|\/)/i.test(value),
  appliedQty: (value) => /^-?\d+(\.\d+)?$/.test(value),
  appliedItems: (value) => {
    try {
      const parsed = JSON.parse(value)
      return Boolean(parsed) && typeof parsed === 'object' && !Array.isArray(parsed)
    } catch {
      return false
    }
  },
  partCode: (value) => /^[A-Za-z0-9._\-/]{1,80}$/.test(value),
  appliedPartCode: (value) => /^[A-Za-z0-9._\-/]{1,80}$/.test(value),
  category: () => false,
  partName: () => false,
}

/**
 * Removes the metadata lines this append owns: the JSON marker always, and a
 * legacy `Key: value` line only when its value matches what the caller provided
 * (migration), or looks machine-written when the field was cleared. A note line
 * the user typed with a reserved-looking label is preserved.
 */
function stripOwnedPOMetaLines(note = '', ownedValues = new Map()) {
  return String(note || '')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim()
      if (trimmed.startsWith(PO_META_NOTE_PREFIX)) return false
      const prefix = HIDDEN_NOTE_PREFIXES.find((candidate) => trimmed.startsWith(candidate))
      if (!prefix) return true
      const metaKey = LEGACY_PREFIX_TO_META_KEY[prefix]
      if (!metaKey || !ownedValues.has(metaKey)) return true
      const value = trimmed.slice(prefix.length).trim()
      const expected = ownedValues.get(metaKey)
      if (expected !== null && expected !== undefined && String(expected) !== '') {
        return value !== String(expected).trim()
      }
      const shape = LEGACY_META_VALUE_SHAPES[metaKey]
      return !(shape && shape(value))
    })
    .join('\n')
    .trim()
}

export function appendPOMetaToNote(note = '', options = {}) {
  const {
    imageUrl = '',
    category = '',
    partCode = '',
    partName = '',
    appliedQty,
    appliedPartCode = '',
    appliedItems = '',
  } = options || {}
  const providedKeys = Object.keys(options || {})
  const meta = {}
  const ownedValues = new Map()
  const setMeta = (key, value) => {
    ownedValues.set(key, value)
    if (value === undefined || value === null || String(value).trim() === '') {
      // Explicit null: a cleared field must not fall back to an old note line.
      meta[key] = null
    } else {
      meta[key] = String(value)
    }
  }
  if (providedKeys.includes('imageUrl')) setMeta('imageUrl', imageUrl)
  if (providedKeys.includes('category')) setMeta('category', category)
  if (providedKeys.includes('partCode')) setMeta('partCode', partCode)
  if (providedKeys.includes('partName')) setMeta('partName', partName)
  if (providedKeys.includes('appliedQty')) {
    setMeta('appliedQty', appliedQty !== undefined && appliedQty !== null ? String(toNumber(appliedQty)) : '')
  }
  if (providedKeys.includes('appliedPartCode')) setMeta('appliedPartCode', appliedPartCode)
  if (providedKeys.includes('appliedItems')) setMeta('appliedItems', appliedItems)
  const cleanNote = stripOwnedPOMetaLines(note, ownedValues)
  const hasValue = Object.values(meta).some((value) => value !== null)
  if (!hasValue) return cleanNote
  return [cleanNote, `${PO_META_NOTE_PREFIX}${JSON.stringify(meta)}`].filter(Boolean).join('\n')
}

export function getPOImageUrl(row) {
  if (!row) return ''
  return row.ImageUrl || extractHiddenNoteValue(row.Note, IMAGE_NOTE_PREFIX) || ''
}

export function getPOCategory(row) {
  if (!row) return ''
  return row.Category || extractHiddenNoteValue(row.Note, CATEGORY_NOTE_PREFIX) || ''
}

export function getPOPartCode(row) {
  if (!row) return ''
  return row.Part_Code || extractHiddenNoteValue(row.Note, PART_CODE_NOTE_PREFIX) || ''
}

export function getPOPartName(row) {
  if (!row) return ''
  return row.Part_Name_EN || extractHiddenNoteValue(row.Note, PART_NAME_NOTE_PREFIX) || row.Detail || ''
}

export function getPOAppliedQty(row) {
  if (!row) return 0
  return toNumber(extractHiddenNoteValue(row.Note, APPLIED_QTY_NOTE_PREFIX))
}

export function getPOAppliedPartCode(row) {
  if (!row) return ''
  return extractHiddenNoteValue(row.Note, APPLIED_PART_NOTE_PREFIX) || getPOPartCode(row)
}

export function getPOAppliedItems(row) {
  if (!row) return {}
  const raw = extractHiddenNoteValue(row.Note, APPLIED_ITEMS_NOTE_PREFIX)
  if (raw) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') return parsed
    } catch {
      // ignore
    }
  }
  const legacyCode = getPOAppliedPartCode(row)
  const legacyQty = getPOAppliedQty(row)
  if (legacyCode && legacyQty > 0) {
    return { [legacyCode]: legacyQty }
  }
  return {}
}

function normalizePONumericFields(payload = {}) {
  return PO_NUMERIC_FIELDS.reduce((nextPayload, field) => ({
    ...nextPayload,
    [field]: toNumber(nextPayload[field]),
  }), { ...payload })
}

export function buildPurchasePayload(form = {}) {
  const items = Array.isArray(form.Items) && form.Items.length > 0
    ? form.Items
    : parsePOItems(form)
  const { totalQty, totalAmount } = calculatePOTotals(items)

  const firstItem = items[0] || {}
  const primaryPartCode = firstItem.Part_Code || form.Part_Code || ''
  const primaryPartName = firstItem.Part_Name_EN || form.Part_Name_EN || ''
  const primaryCategory = firstItem.Category || form.Category || ''

  let detailSummary = form.Detail || ''
  if (items.length > 1) {
    const names = items.map((it) => it.Part_Code || it.Part_Name_EN).filter(Boolean)
    const itemsPreview = names.slice(0, 2).join(', ')
    detailSummary = `${itemsPreview} (+${items.length} รายการ)`
  } else if (!detailSummary && (primaryPartName || primaryPartCode)) {
    detailSummary = primaryPartName || primaryPartCode
  }

  const itemsJson = items.length > 0 ? JSON.stringify(items) : null

  return normalizePONumericFields({
    ...omitKeys(form, ['ImageUrl', 'Part_Code', 'Part_Name_EN', '_appliedItemsMeta']),
    Qty: totalQty || toNumber(form.Qty),
    Total_Amount: totalAmount || toNumber(form.Total_Amount),
    UnitPrice: firstItem.UnitPrice !== undefined && firstItem.UnitPrice !== null ? toNumber(firstItem.UnitPrice) : toNumber(form.UnitPrice),
    Detail: detailSummary,
    Items: itemsJson,
    Note: appendPOMetaToNote(form.Note, {
      imageUrl: getPOImageUrl(form),
      category: primaryCategory || getPOCategory(form),
      partCode: primaryPartCode || getPOPartCode(form),
      partName: primaryPartName || getPOPartName(form),
      appliedQty: getPOAppliedQty(form),
      appliedPartCode: getPOAppliedPartCode(form),
      appliedItems: Object.hasOwn(form, '_appliedItemsMeta')
        ? form._appliedItemsMeta
        : extractHiddenNoteValue(form.Note, APPLIED_ITEMS_NOTE_PREFIX),
    }),
  })
}

export function doesPOItemMatchSelectedCode(entry = {}, itemKeys = [], selectedSet = new Set()) {
  if (!entry?.applyKey || !entry?.code) return false
  if (selectedSet.has(entry.applyKey)) return true
  if (!selectedSet.has(entry.code)) return false
  // Allow legacy bare Part_Code selections only if no distinct unlocated item owns applyKey === code
  return !itemKeys.some((other) => other !== entry && other.applyKey === entry.code)
}

/**
 * Builds the next PO payload after receiving selected items in Quick Receive.
 *
 * When `selectedLineIds` is an array, selection is keyed per PO line id (the
 * quick-receive UI path) so duplicate lines sharing one apply key can be
 * received independently. Otherwise the legacy `selectedItemCodes` path is
 * preserved unchanged for unit/contract callers.
 *
 * @param {{ po: Object, receivedDate: string, note?: string, selectedItemCodes?: string[]|null, selectedLineIds?: string[]|null }} params
 * @returns {Object|null}
 */
export function buildQuickReceivePayload({ po, receivedDate, note = '', selectedItemCodes = null, selectedLineIds = null } = {}) {
  if (!po) return null
  const items = parsePOItems(po)
  const cleanNote = stripHiddenNoteMeta(po.Note || '')

  if (Array.isArray(selectedLineIds)) {
    const plan = buildPOReceiveSelectionPlan({ po, selectedLineIds })
    const allCodesCount = plan.entries.filter((entry) => entry.applyKey).length
    const isAllReceived = plan.isAllReceived
    const isPartial = !isAllReceived && plan.selectedCount > 0

    let summaryText = ''
    if (isPartial) {
      const noteText = note && note.trim() ? `: ${note.trim()}` : ''
      summaryText = `[รับของบางส่วนเมื่อ ${receivedDate} (${plan.selectedCount}/${allCodesCount} รายการ)]${noteText}`
    } else if (note && note.trim()) {
      summaryText = `[รับของเมื่อ ${receivedDate}]: ${note.trim()}`
    }

    const nextNote = summaryText
      ? (cleanNote ? `${cleanNote}\n${summaryText}` : summaryText)
      : cleanNote

    return {
      ...po,
      Status: isAllReceived ? 'RECEIVED' : (po.Status || 'ORDERED'),
      Received_Date: receivedDate,
      Items: items,
      Note: appendPOMetaToNote(nextNote, {
        imageUrl: getPOImageUrl(po),
        category: getPOCategory(po),
        partCode: getPOPartCode(po),
        partName: getPOPartName(po),
        appliedQty: getPOAppliedQty(po),
        appliedPartCode: getPOAppliedPartCode(po),
        appliedItems: extractHiddenNoteValue(po.Note, APPLIED_ITEMS_NOTE_PREFIX),
      }),
    }
  }

  const previouslyApplied = getPOAppliedItems(po)

  const itemKeys = items
    .map((it) => ({
      applyKey: getPOItemApplyKey(it, po),
      code: String(it.Part_Code || '').trim(),
      appliedQty: getItemAppliedInfo(previouslyApplied, it, po).qty,
      isFullyApplied: isPOItemFullyApplied(previouslyApplied, it, po),
    }))
    .filter((entry) => Boolean(entry.applyKey))

  const allCodes = itemKeys.map((entry) => entry.applyKey)

  let effectiveSelectedCodes
  if (Array.isArray(selectedItemCodes)) {
    const selectedSet = new Set(selectedItemCodes.map((c) => String(c).trim()).filter(Boolean))
    effectiveSelectedCodes = itemKeys
      .filter((entry) => doesPOItemMatchSelectedCode(entry, itemKeys, selectedSet))
      .map((entry) => entry.applyKey)
  } else {
    effectiveSelectedCodes = itemKeys
      .filter((entry) => !entry.isFullyApplied)
      .map((entry) => entry.applyKey)
  }

  const effectiveSet = new Set(effectiveSelectedCodes)
  const isAllReceived =
    itemKeys.length > 0 &&
    itemKeys.every((entry) => entry.isFullyApplied || effectiveSet.has(entry.applyKey))
  const isPartial = !isAllReceived && effectiveSelectedCodes.length > 0

  let summaryText = ''
  if (isPartial) {
    const noteText = note && note.trim() ? `: ${note.trim()}` : ''
    summaryText = `[รับของบางส่วนเมื่อ ${receivedDate} (${effectiveSelectedCodes.length}/${allCodes.length} รายการ)]${noteText}`
  } else if (note && note.trim()) {
    summaryText = `[รับของเมื่อ ${receivedDate}]: ${note.trim()}`
  }

  const nextNote = summaryText
    ? (cleanNote ? `${cleanNote}\n${summaryText}` : summaryText)
    : cleanNote

  return {
    ...po,
    Status: isAllReceived ? 'RECEIVED' : (po.Status || 'ORDERED'),
    Received_Date: receivedDate,
    Items: items,
    Note: appendPOMetaToNote(nextNote, {
      imageUrl: getPOImageUrl(po),
      category: getPOCategory(po),
      partCode: getPOPartCode(po),
      partName: getPOPartName(po),
      appliedQty: getPOAppliedQty(po),
      appliedPartCode: getPOAppliedPartCode(po),
      appliedItems: extractHiddenNoteValue(po.Note, APPLIED_ITEMS_NOTE_PREFIX),
    }),
  }
}

export function computeReceiveDelta(targetQty, prevQty) {
  const t = typeof targetQty === 'number' ? targetQty : (parseFloat(targetQty) || 0)
  const p = typeof prevQty === 'number' ? prevQty : (parseFloat(prevQty) || 0)
  return t - p
}

export function shouldRollbackPOInventory({ nextStatus, previousStatus, previousAppliedItems } = {}) {
  const hasAppliedItems = Object.values(previousAppliedItems || {}).some((qty) => (parseFloat(qty) || 0) > 0)
  if (!hasAppliedItems) return false
  if (nextStatus === 'CANCELLED') return true
  return previousStatus === 'RECEIVED' && nextStatus !== 'RECEIVED'
}

export function isNewCatalogPOItem(item = {}, existingParts = []) {
  const code = String(item?.Part_Code || '').trim().toLowerCase()
  const name = String(item?.Part_Name_EN || '').trim().toLowerCase()
  if (!code && !name) return false

  const list = Array.isArray(existingParts) ? existingParts : []
  const loc = String(item?.Location_Store || '').trim().toLowerCase()

  const matchesByCode = Boolean(code) && list.some((p) => {
    const pCode = String(p?.Part_Code || '').trim().toLowerCase()
    if (pCode !== code) return false
    if (!loc) return true
    return String(p?.Location_Store || '').trim().toLowerCase() === loc
  })
  if (matchesByCode) return false

  if (code) return true

  return !list.some((p) => String(p?.Part_Name_EN || p?.Part_Name_TH || '').trim().toLowerCase() === name)
}

export function buildAutoSparePartFromPOItem(item = {}, po = {}, { imageUrl = '' } = {}) {
  const code = String(item.Part_Code || '').trim()
  const rawName = String(item.Part_Name_EN || item.Detail || '').trim()
  const resolvedImage = imageUrl || getPOImageUrl(po)
  const poNumber = po.PO_Number || ''

  return {
    Part_Code: code,
    Part_Name_TH: '',
    Part_Name_EN: rawName || code,
    Category: item.Category || getPOCategory(po) || 'อะไหล่',
    Unit: item.Unit || '',
    Stock_Qty: 0,
    Min_Qty: toNumber(item.Min_Qty, 0),
    Location_Store: String(item.Location_Store || po.Location_Store || '').trim(),
    Supplier: po.Supplier || '',
    Unit_Price: toNumber(item.UnitPrice),
    Compatible_Machines: [],
    Status: 'OUT_OF_STOCK',
    Remark: appendSparePartImageMeta(`สร้างอัตโนมัติจากใบสั่งซื้อ ${poNumber}`.trim(), { imageUrl: resolvedImage }),
  }
}

export async function ensureMissingSparePartsForPO({
  items = [],
  form = {},
  sparePartApi,
  existingParts = [],
  poImageUrl = '',
  operations = null,
  createMissing = true,
} = {}) {
  const catalogList = [...(Array.isArray(existingParts) ? existingParts : [])]
  const resolvedItems = []
  let createdCount = 0

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    let code = String(item?.Part_Code || '').trim()
    const name = String(item?.Part_Name_EN || item?.Detail || '').trim()

    if (!code && name) {
      code = generateNextUniquePartCode(catalogList, resolvedItems)
    }

    const normalizedItem = { ...item, Part_Code: code, Part_Name_EN: name }
    if (code && sparePartApi && isNewCatalogPOItem(normalizedItem, catalogList)) {
      const payload = buildAutoSparePartFromPOItem(normalizedItem, form, { imageUrl: poImageUrl })
      if (!createMissing) {
        // A receive save creates the part together with its opening stock in
        // the receive path. Pre-creating it at zero here would leave a
        // zero-stock row behind when the receive is interrupted.
        catalogList.push(payload)
      } else {
        const created = await sparePartApi.create(payload)
        const createdId = created?.id || created?._id
        if (Array.isArray(operations) && createdId) {
          operations.push({ kind: 'createPart', id: createdId })
        }
        catalogList.push(created || payload)
        createdCount += 1
      }
    }

    resolvedItems.push(normalizedItem)
  }

  return { updatedItems: resolvedItems, createdCount, catalogList }
}

export function buildCancelPOPayload({ po, cancelDate, reason = '' } = {}) {
  if (!po) return null
  const cleanNote = stripHiddenNoteMeta(po.Note || '')
  const reasonText = reason && reason.trim() ? `: ${reason.trim()}` : ''
  const cancelLog = `[ยกเลิกใบสั่งซื้อเมื่อ ${cancelDate}]${reasonText}`
  const nextNote = cleanNote ? `${cleanNote}\n${cancelLog}` : cancelLog

  return {
    ...po,
    Status: 'CANCELLED',
    LastUpdated: cancelDate,
    Note: appendPOMetaToNote(nextNote, {
      imageUrl: getPOImageUrl(po),
      category: getPOCategory(po),
      partCode: getPOPartCode(po),
      partName: getPOPartName(po),
      appliedQty: getPOAppliedQty(po),
      appliedPartCode: getPOAppliedPartCode(po),
      appliedItems: extractHiddenNoteValue(po.Note, APPLIED_ITEMS_NOTE_PREFIX),
    }),
  }
}

export function omitKeys(item, keys) {
  const clone = { ...item }
  keys.forEach((key) => {
    delete clone[key]
  })
  return clone
}

export function getMissingPurchaseOrderColumn(error) {
  const message = String(error?.message || '')
  const match = message.match(MISSING_COLUMN_RE)
  return match?.[1] || null
}

export const EMPTY = {
  PO_Number: '',
  Supplier: '',
  Status: 'ORDERED',
  Order_Date: '',
  Received_Date: '',
  Detail: '',
  Qty: '',
  UnitPrice: '',
  Total_Amount: '',
  Phone: '',
  Email: '',
  Line: '',
  Note: '',
  LastUpdated: '',
  Part_Code: '',
  Part_Name_EN: '',
  Category: '',
  ImageUrl: '',
  Items: [createEmptyPOItem()],
}
