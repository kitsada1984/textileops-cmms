/**
 * src/utils/needleLedger.js
 * Classification helpers for the needle-stock ledger (needle_history_logs).
 *
 * The ledger mixes Thai action labels written by the stock screen
 * ("รับเข้า (Stock In)", "เบิกออก (Stock Out)", "ตัดยอด (Adjustment)",
 * "ตัดทิ้ง (Scrap)", "คัดแยก/เปลี่ยนเกรดเข็ม") with machine codes written by
 * the spare-needle flow ("ISSUE_SPARE", "ISSUE_SPARE_OFF_SYSTEM",
 * "RETURN_SPARE"). English codes used to be ignored by the KPI cards and the
 * type filters, so spare issues never showed up as "เบิกออก".
 */

export const NEEDLE_LEDGER_TYPES = ['all', 'qr_spare', 'in', 'out', 'adjust', 'scrap', 'other']

/**
 * Builds one canonical ledger id used for both `id` and `logId`. callers must
 * reuse the same value for both fields so void/refund markers always match the
 * stored canonical id after a reload.
 */
export function createNeedleLedgerId(prefix = 'LOG') {
  const suffix = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  return `${prefix}-${suffix}`
}

/**
 * Checks whether a ledger log or actionType came from the QR-scanned spare needle requisition flow.
 */
export function isQrSpareLedgerAction(logOrAction) {
  if (!logOrAction) return false
  const isObj = typeof logOrAction === 'object'
  const act = String(isObj ? (logOrAction.actionType || logOrAction.Action_Type || '') : logOrAction).trim()
  if (act === 'ISSUE_SPARE' || act === 'ISSUE_SPARE_OFF_SYSTEM' || act === 'RETURN_SPARE') {
    return true
  }
  if (isObj) {
    const detail = String(logOrAction.stockDetail || logOrAction.Stock_Detail || '').trim().toUpperCase()
    if (detail === 'SPARE' || detail === 'OFF_SYSTEM') return true
    if (logOrAction.requestNo || logOrAction.Request_No || logOrAction.request_no) return true
    if (logOrAction.requestId || logOrAction.Request_ID || logOrAction.request_id) return true
    if (extractSpareRequestNoFromRemarks(logOrAction.remarks || logOrAction.Remarks)) return true
  }
  return false
}

/**
 * Extracts a Spare Needle Request number (e.g. SNR-20261129-001) from a ledger remark string.
 */
export function extractSpareRequestNoFromRemarks(remarks = '') {
  const text = String(remarks || '')
  const match = text.match(/\b(SNR-[A-Za-z0-9-]+)\b/i)
  return match ? match[1].toUpperCase() : ''
}

/**
 * Matches a ledger entry to its originating QR Spare Needle Request record.
 */
export function matchSpareRequestForLedgerLog(log, spareRequests = []) {
  if (!log || !Array.isArray(spareRequests) || spareRequests.length === 0) return null

  const reqId = String(log.requestId || log.Request_ID || log.request_id || '').trim()
  if (reqId) {
    const byId = spareRequests.find((r) => r && String(r.id) === reqId)
    if (byId) return byId
  }

  const reqNo = String(
    log.requestNo ||
    log.Request_No ||
    log.request_no ||
    extractSpareRequestNoFromRemarks(log.remarks || log.Remarks) ||
    ''
  ).trim().toLowerCase()
  if (reqNo) {
    const byNo = spareRequests.find(
      (r) =>
        r &&
        (String(r.request_no || '').trim().toLowerCase() === reqNo ||
          String(r.id || '').trim().toLowerCase() === reqNo)
    )
    if (byNo) return byNo
  }

  if (!isQrSpareLedgerAction(log)) return null

  const targetMc = String(log.targetMachine || log.Target_Machine || '').trim().toLowerCase()
  const tech = String(log.technician || log.Technician || '').trim().toLowerCase()
  const logDate = String(log.dateAction || log.Date_Action || log.createdAt || log.Created_At || log.created_at || '').slice(0, 10)

  if (targetMc) {
    const candidates = spareRequests.filter(
      (r) => r && String(r.machine_mc || '').trim().toLowerCase() === targetMc
    )
    if (candidates.length === 1) return candidates[0]
    const byTechAndDate = candidates.find((r) => {
      const rTech = String(r.technician_name || '').trim().toLowerCase()
      const rDate = String(r.prepared_at || r.created_at || '').slice(0, 10)
      return (!tech || rTech === tech) && (!logDate || !rDate || rDate === logDate)
    })
    if (byTechAndDate) return byTechAndDate
  }

  return null
}

/**
 * Returns true only when an issued spare needle item actually deducted balance
 * from an in-system `needle_sets` inventory record (excluding OFF_SYSTEM and TRACK_AUTO).
 */
export function isInSystemIssuedItem(item) {
  if (!item || !item.setId) return false
  if (
    item.setId === 'OFF_SYSTEM' ||
    item.isOffSystem ||
    item.sourceType === 'OFF_SYSTEM' ||
    item.setId === 'TRACK_AUTO' ||
    item.isTrackAuto ||
    item.sourceType === 'TRACK_AUTO'
  ) {
    return false
  }
  return true
}

/**
 * Filters a spare needle request's `issued_items` down to only in-system stock items.
 */
export function getInSystemIssuedItems(issuedItems = []) {
  return (Array.isArray(issuedItems) ? issuedItems : []).filter(isInSystemIssuedItem)
}

/**
 * Checks whether a needle_history_logs entry belongs to a specific Spare Needle Request.
 */
export function doesLedgerLogBelongToSpareRequest(log = {}, req = {}) {
  if (!log || !req) return false
  const reqId = String(req.id || '').trim().toLowerCase()
  const reqNo = String(req.request_no || '').trim().toLowerCase()

  const logReqId = String(log.requestId || log.Request_ID || log.request_id || '').trim().toLowerCase()
  const logReqNo = String(log.requestNo || log.Request_No || log.request_no || '').trim().toLowerCase()
  if (logReqId && reqId && logReqId === reqId) return true
  if (logReqNo && reqNo && logReqNo === reqNo) return true

  const extracted = extractSpareRequestNoFromRemarks(log.remarks || log.Remarks || '').toLowerCase()
  if (extracted && (extracted === reqNo || extracted === reqId)) return true
  return false
}

/**
 * Deterministic ledger id for the stock refund written when a spare-needle
 * request is deleted. One request can refund several sets, so the set id is
 * part of the key; a retry after a crash can find the log and skip the refund.
 */
export function buildSpareReturnLogId(req = {}, setId = '') {
  const reqKey = String(req?.id || req?.request_no || '').trim()
  const setKey = String(setId || '').trim()
  if (!reqKey || !setKey) return ''
  return `LOG-RETURN-SPARE-${reqKey}-${setKey}`
}

/**
 * Finds the RETURN_SPARE log a previous delete attempt already wrote for this
 * request+set, by its deterministic id first, then by requestId/setId.
 */
export function findSpareReturnLog(logs = [], req = {}, setId = '') {
  const list = Array.isArray(logs) ? logs : []
  const targetId = buildSpareReturnLogId(req, setId)
  if (targetId) {
    const byId = list.find((log) => String(log?.id || log?.logId || '') === targetId)
    if (byId) return byId
  }

  const reqKey = String(req?.id || req?.request_no || '').trim()
  const setKey = String(setId || '').trim()
  if (!reqKey || !setKey) return null
  return list.find((log) => {
    const act = String(log?.actionType || log?.Action_Type || '')
    if (act !== 'RETURN_SPARE') return false
    const logReqId = String(log?.requestId || log?.Request_ID || log?.request_id || '').trim()
    const logSetId = String(log?.setId || log?.Set_ID || log?.set_id || '').trim()
    return logReqId === reqKey && logSetId === setKey
  }) || null
}

/**
 * Parses tracksRequested from either an object or a serialized JSON string.
 */
export function parseTracksRequestedValue(raw) {
  if (!raw) return null
  if (typeof raw === 'object') return Array.isArray(raw) ? null : raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return null
    try {
      const parsed = JSON.parse(trimmed)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
    } catch {
      return null
    }
  }
  return null
}

/**
 * Resolves spare needle requisition display/filter fields from both camelCase and PascalCase ledger keys.
 */
export function resolveSpareLedgerDisplayMeta(log = {}, matchedReq = null) {
  const reqNo =
    log.requestNo ||
    log.Request_No ||
    log.request_no ||
    matchedReq?.request_no ||
    extractSpareRequestNoFromRemarks(log.remarks || log.Remarks) ||
    ''
  const tracksCandidates = [
    log.tracksRequested,
    log.Tracks_Requested,
    log.tracks_requested,
    matchedReq?.tracks_requested,
  ]
  const tracksSource = tracksCandidates.map(parseTracksRequestedValue).find(Boolean) || null
  const shift = log.shift || log.Shift || matchedReq?.shift || ''
  const issuer = log.issuerName || log.Issuer_Name || log.issuer_name || matchedReq?.issuer_name || ''
  const targetMc = log.targetMachine || log.Target_Machine || matchedReq?.machine_mc || ''
  return { reqNo, tracksSource, shift, issuer, targetMc }
}

/**
 * Formats tracks_requested ({ dial, cylinder }) into a normalized list of requested track items.
 */
export function formatSpareTracksList(tracksRequested) {
  const parsed = parseTracksRequestedValue(tracksRequested)
  if (!parsed || typeof parsed !== 'object') return []
  const dial = parsed.dial || {}
  const cyl = parsed.cylinder || {}
  const items = []

  const pushIfPositive = (key, label, rawQty, group) => {
    const quantity = parseInt(rawQty, 10) || 0
    if (quantity > 0) {
      items.push({
        key,
        label,
        quantity,
        group,
        text: `${label}: ${quantity}`,
      })
    }
  }

  pushIfPositive('dial_single', 'Dial Single', dial.single, 'dial')
  pushIfPositive('dial_t1', 'Dial T1', dial.t1, 'dial')
  pushIfPositive('dial_t2', 'Dial T2', dial.t2, 'dial')
  pushIfPositive('dial_singker', 'Dial Singker', dial.singker || dial.sinker, 'dial')
  pushIfPositive('cyl_t1', 'Cyl T1', cyl.t1, 'cylinder')
  pushIfPositive('cyl_t2', 'Cyl T2', cyl.t2, 'cylinder')
  pushIfPositive('cyl_t3', 'Cyl T3', cyl.t3, 'cylinder')
  pushIfPositive('cyl_t4', 'Cyl T4', cyl.t4, 'cylinder')

  return items
}

export function formatLocalDateYMD(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now)
  if (Number.isNaN(d.getTime())) return ''
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** @returns {'in'|'out'|'adjust'|'scrap'|'other'} */
export function classifyNeedleAction(actionType) {
  const act = String(actionType || '')
  if (!act) return 'other'

  if (act.includes('รับเข้า') || act.includes('Stock In') || act.includes('RETURN_SPARE')) return 'in'
  if (act.includes('เบิกออก') || act.includes('เบิกเข็ม') || act.includes('Stock Out') || act.startsWith('ISSUE_SPARE')) return 'out'
  if (act.includes('ตัดยอด') || act.includes('Adjustment') || act.includes('เปลี่ยนเกรด') || act.includes('คัดแยก') || act.includes('ยกเลิกรายการ')) return 'adjust'
  if (act.includes('ตัดทิ้ง') || act.includes('Scrap') || act.includes('ปลดระวาง')) return 'scrap'
  return 'other'
}

/** True when the entry actually moved stock inside the store (off-system loans did not). */
export function isInSystemMovement(actionType) {
  return String(actionType || '').indexOf('OFF_SYSTEM') === -1
}

const TYPE_LABELS = {
  in: 'รับเข้า',
  out: 'เบิกออก',
  adjust: 'ปรับปรุง/คัดแยก',
  scrap: 'ตัดทิ้ง',
  other: 'อื่น ๆ',
}

/** Thai display label for the ledger badge. */
export function needleActionLabel(actionType) {
  const act = String(actionType || '')
  if (act === 'ISSUE_SPARE') return 'เบิกจ่าย Spare (ตัดสต็อก)'
  if (act === 'ISSUE_SPARE_OFF_SYSTEM') return 'เบิกจ่าย Spare (นอกระบบ)'
  if (act === 'RETURN_SPARE') return 'รับคืนจากใบเบิก (คืนคลัง)'
  return act || TYPE_LABELS.other
}

/** Tailwind classes for the ledger badge, matching the movement type. */
export function needleActionBadgeClass(actionType) {
  switch (classifyNeedleAction(actionType)) {
    case 'in':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200 font-bold'
    case 'out':
      return 'bg-blue-100 text-blue-800 border-blue-200 font-bold'
    case 'adjust':
      return 'bg-amber-100 text-amber-800 border-amber-200 font-bold'
    case 'scrap':
      return 'bg-rose-100 text-rose-800 border-rose-200 font-bold'
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200'
  }
}

/**
 * Ledger KPI totals. Only real stock movements are counted:
 * - received: stock-in entries + spare returns (คืนคลัง)
 * - issued:   manual stock-out + in-system spare issues (off-system needles
 *             never left this store, so they are excluded)
 * - scrapped: scrap entries
 */
export function sumNeedleLedger(logs = []) {
  let received = 0
  let issued = 0
  let scrapped = 0
  let returned = 0

  for (const log of Array.isArray(logs) ? logs : []) {
    const act = log?.actionType || log?.Action_Type
    const change = Math.abs(parseInt(log?.qtyChange ?? log?.Qty_Change, 10) || 0)
    if (!change) continue

    if (act === 'RETURN_SPARE') {
      returned += change
      received += change
      continue
    }
    if (act === 'ISSUE_SPARE_OFF_SYSTEM') continue

    switch (classifyNeedleAction(act)) {
      case 'in':
        received += change
        break
      case 'out':
        issued += change
        break
      case 'scrap':
        scrapped += change
        break
      default:
        break
    }
  }

  return { received, issued, scrapped, returned }
}

/* ── Reversal (ยกเลิกรายการ + คืนยอด) ────────────────────────────────────── */

export const VOID_ACTION_LABEL = 'ยกเลิกรายการ (Void)'

// Only the four manual movements written by the stock screen can be reversed
// from the ledger; spare-needle entries are reversed by deleting the request
// (which restores stock through its own verified path).
/** The four manual movements written by the stock screen (exact labels). */
export const MANUAL_MOVEMENT_ACTIONS = [
  'รับเข้า (Stock In)',
  'เบิกออก (Stock Out)',
  'ตัดยอด (Adjustment)',
  'ตัดทิ้ง (Scrap)',
]

export function isReversibleLedgerAction(actionType) {
  return MANUAL_MOVEMENT_ACTIONS.includes(String(actionType || '').trim())
}

export function formatSignedQty(n) {
  const v = parseInt(n, 10) || 0
  return v > 0 ? `+${v.toLocaleString()}` : v.toLocaleString()
}

/** Has this ledger entry already been reversed? */
export function findVoidEntry(logs = [], logId) {
  if (!logId) return null
  const escaped = String(logId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const exactRefRe = new RegExp(`(?:\\[อ้างอิง\\s+${escaped}\\]|(?:^|[^A-Za-z0-9_-])${escaped}(?:$|[^A-Za-z0-9_-]))`)
  return (Array.isArray(logs) ? logs : []).find(
    (l) => (l?.actionType || l?.Action_Type) === VOID_ACTION_LABEL && exactRefRe.test(String(l?.remarks || l?.Remarks || ''))
  ) || null
}

/**
 * Builds the reversal entry for a manual movement: it applies the opposite
 * quantity to the set and documents the original entry (audit trail is kept —
 * the original row is never deleted).
 */
export function buildVoidLedgerEntry({ log = {}, set = {}, technician = '', reason = '', now = new Date() } = {}) {
  const original = parseInt(log.qtyChange ?? log.Qty_Change, 10) || 0
  const currentBal = parseInt(set.quantity ?? set.Quantity, 10) || 0
  const rawReverseQty = -original
  const balanceAfter = Math.max(0, currentBal + rawReverseQty)
  const effectiveQtyChange = balanceAfter - currentBal
  const originalId = log.logId || log.Log_ID || log.id || ''
  const origAction = log.actionType || log.Action_Type || ''
  const setGrade = set.grade || set.Grade || ''
  const setCond = set.conditionDetail || set.Condition_Detail || ''
  const stamp = now.getTime()
  // The marker id is deterministic so a second tab's insert hits the PK and
  // aborts before it can reverse stock a second time. Legacy rows with no id
  // keep a random id (the pre-check remains their only guard).
  const markerId = originalId
    ? `LOG-VOID-${originalId}`
    : `LOG-VOID-${stamp}-${Math.floor(Math.random() * 1000)}`

  return {
    id: markerId,
    logId: markerId,
    setId: log.setId || log.Set_ID,
    actionType: VOID_ACTION_LABEL,
    movementType: 'VOID',
    oldGrade: setGrade || log.oldGrade || log.Old_Grade || '',
    newGrade: setGrade || log.newGrade || log.New_Grade || '',
    conditionDetail: setCond || log.conditionDetail || log.Condition_Detail || '',
    quantity: Math.abs(effectiveQtyChange),
    qtyChange: effectiveQtyChange,
    balanceAfter,
    dateAction: formatLocalDateYMD(now),
    technician,
    remarks: `ยกเลิกรายการ "${origAction}" (${formatSignedQty(original)}) เหตุผล: ${reason || '-'} [อ้างอิง ${originalId}]`,
    images: [],
    stockDetail: log.stockDetail || log.Stock_Detail || 'PM',
    targetMachine: log.targetMachine || log.Target_Machine || '',
    sourceFrom: '',
    scrapReason: '',
    createdAt: now.toISOString(),
    _void: { originalId, originalAction: origAction, originalQty: original, balanceAfter },
  }
}

/** Stock-status label for a balance (same thresholds as the rest of the module). */
export function needleStatusForQuantity(qty) {
  const n = parseInt(qty, 10) || 0
  if (n <= 0) return 'หมดสต็อก'
  if (n <= 100) return 'สต็อกเหลือน้อย'
  return 'พร้อมใช้งาน'
}
