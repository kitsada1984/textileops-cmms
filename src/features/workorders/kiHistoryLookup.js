import { normalizeRepairRecord } from '../../modules/repair/repairNormalizer.js'
import { isCancelledStatusValue } from '../../modules/repair/statusHistory.js'
import { isDeletedRecord } from './workOrderNormalize.js'

/**
 * Normalizes a KI identifier so equivalent inputs such as "KI-1819",
 * "ki 1819", "KI1819", and 1819 resolve to the same canonical key ("1819").
 * Returns "" when empty or when only the bare "KI" prefix was typed.
 */
export function normalizeKiKey(raw) {
  const trimmed = String(raw ?? '').trim().toUpperCase()
  if (!trimmed) return ''
  if (/^KI[-_\s]*$/i.test(trimmed)) return ''
  return trimmed.replace(/^KI(?:[-_\s]+|(?=\d))/i, '').trim()
}

export function normalizeCompareText(val) {
  return String(val ?? '').trim().toUpperCase()
}

function extractRecordTimestampMs(rec) {
  const candidate =
    rec?.StartTimestamp ||
    rec?.DateStart ||
    rec?.StartDate ||
    rec?.created_at ||
    rec?.approved_at ||
    rec?.updated_at ||
    ''
  if (!candidate) return 0
  const parsed = Date.parse(candidate)
  return Number.isFinite(parsed) ? parsed : 0
}

function extractDateLabel(rec) {
  const raw =
    rec?.StartDate ||
    rec?.StartTimestamp ||
    rec?.DateStart ||
    rec?.created_at ||
    rec?.approved_at ||
    ''
  const str = String(raw || '').trim()
  if (!str) return ''
  return str.slice(0, 10)
}

function buildObservationFromJob(job) {
  if (!job || isDeletedRecord(job)) return null
  if (isCancelledStatusValue(job.Status || job.status)) return null
  const kiRaw = job.KI ?? job.ki ?? ''
  const kiKey = normalizeKiKey(kiRaw)
  if (!kiKey) return null

  const mc = String(job.MC ?? job.mc ?? '').trim()
  const design = String(job.Design ?? job.design ?? '').trim()
  if (!mc && !design) return null

  return {
    kiKey,
    displayKi: String(kiRaw).trim() || kiKey,
    mc,
    normMc: normalizeCompareText(mc),
    design,
    normDesign: normalizeCompareText(design),
    refId: String(job.Job_ID || job['Job ID'] || job.WO_ID || job.wo_id || '').trim(),
    source: 'WORK_ORDER',
    sourceLabel: 'ใบสั่งงาน',
    timestampMs: extractRecordTimestampMs(job),
    dateLabel: extractDateLabel(job),
  }
}

function buildObservationFromRepair(repair) {
  if (!repair || isDeletedRecord(repair)) return null
  const st = String(repair.status || '').trim().toUpperCase()
  if (st === 'REJECTED' || isCancelledStatusValue(repair.status)) return null
  const norm = normalizeRepairRecord(repair) || repair
  const kiRaw = norm.KI ?? repair.KI ?? repair.ki ?? ''
  const kiKey = normalizeKiKey(kiRaw)
  if (!kiKey) return null

  const mc = String(norm.machine_mc ?? norm.MC ?? repair.machine_mc ?? repair.MC ?? '').trim()
  const design = String(norm.Design ?? norm.design ?? repair.Design ?? '').trim()
  if (!mc && !design) return null

  return {
    kiKey,
    displayKi: String(kiRaw).trim() || kiKey,
    mc,
    normMc: normalizeCompareText(mc),
    design,
    normDesign: normalizeCompareText(design),
    refId: String(norm.request_no || repair.request_no || '').trim(),
    source: 'REPAIR_REQUEST',
    sourceLabel: 'ใบแจ้งซ่อม',
    timestampMs: extractRecordTimestampMs(repair),
    dateLabel: extractDateLabel(repair),
  }
}

function dedupeVariants(sortedObservations) {
  const byPairKey = new Map()
  for (const obs of sortedObservations) {
    const pairKey = `${obs.normMc}||${obs.normDesign}`
    if (!byPairKey.has(pairKey)) {
      byPairKey.set(pairKey, obs)
    }
  }
  const unique = Array.from(byPairKey.values())
  // Remove partial rows only if another variant agrees on the populated side AND adds the missing field
  return unique.filter((item) => {
    if (item.normMc && item.normDesign) return true
    const subsumed = unique.some((other) => {
      if (other === item) return false
      const otherMoreComplete = Boolean(other.normMc && other.normDesign)
      if (!otherMoreComplete) return false
      if (item.normMc && !item.normDesign) return other.normMc === item.normMc
      if (!item.normMc && item.normDesign) return other.normDesign === item.normDesign
      return false
    })
    return !subsumed
  })
}

function summarizeGroup(kiKey, observations) {
  const sorted = [...observations].sort((a, b) => b.timestampMs - a.timestampMs)
  const mcSet = new Set()
  const designSet = new Set()
  let latestMc = ''
  let latestDesign = ''
  let latestCompleteObs = null

  for (const obs of sorted) {
    if (obs.normMc) {
      mcSet.add(obs.normMc)
      latestMc = latestMc || obs.mc
    }
    if (obs.normDesign) {
      designSet.add(obs.normDesign)
      latestDesign = latestDesign || obs.design
    }
    if (obs.normMc && obs.normDesign && !latestCompleteObs) {
      latestCompleteObs = obs
    }
  }

  const primaryBase = latestCompleteObs || sorted[0]
  const primaryMc = (primaryBase.mc || latestMc).trim()
  const primaryDesign = (primaryBase.design || latestDesign).trim()

  return {
    kiKey,
    displayKi: sorted[0].displayKi || kiKey,
    primary: {
      mc: primaryMc,
      normMc: normalizeCompareText(primaryMc),
      design: primaryDesign,
      normDesign: normalizeCompareText(primaryDesign),
      refId: primaryBase.refId,
      sourceLabel: primaryBase.sourceLabel,
      dateLabel: primaryBase.dateLabel,
      timestampMs: primaryBase.timestampMs,
    },
    unambiguousMc: mcSet.size === 1 ? latestMc : '',
    unambiguousDesign: designSet.size === 1 ? latestDesign : '',
    distinctMcCount: mcSet.size,
    distinctDesignCount: designSet.size,
    hasHistoricalConflict: mcSet.size > 1 || designSet.size > 1,
    variants: dedupeVariants(sorted),
  }
}

/**
 * Indexes past work orders and repair requests by canonical KI key.
 */
export function buildKiHistoryIndex(jobs = [], repairs = []) {
  const grouped = new Map()
  const appendObs = (obs) => {
    if (!obs) return
    if (!grouped.has(obs.kiKey)) grouped.set(obs.kiKey, [])
    grouped.get(obs.kiKey).push(obs)
  }

  ;(Array.isArray(jobs) ? jobs : []).forEach((j) => appendObs(buildObservationFromJob(j)))
  ;(Array.isArray(repairs) ? repairs : []).forEach((r) => appendObs(buildObservationFromRepair(r)))

  const byKey = new Map()
  for (const [kiKey, obsList] of grouped.entries()) {
    byKey.set(kiKey, summarizeGroup(kiKey, obsList))
  }

  const suggestions = Array.from(byKey.values())
    .sort((a, b) => (b.primary.timestampMs || 0) - (a.primary.timestampMs || 0))
    .map((entry) => ({
      kiKey: entry.kiKey,
      displayKi: entry.displayKi,
      mc: entry.primary.mc,
      design: entry.primary.design,
      hasHistoricalConflict: entry.hasHistoricalConflict,
    }))

  return { byKey, suggestions }
}

export function lookupKiHistory(index, kiInput) {
  const key = normalizeKiKey(kiInput)
  if (!key || !index?.byKey) return null
  return index.byKey.get(key) || null
}

function buildMismatchFieldText(mcMismatch, designMismatch) {
  if (mcMismatch && designMismatch) return 'รหัสเครื่อง (M/C) และ Design'
  if (mcMismatch) return 'รหัสเครื่อง (M/C)'
  if (designMismatch) return 'Design (ลายผ้า)'
  return ''
}

function buildConflictMessages({ matched, mcMismatch, designMismatch, primaryMc, primaryDesign }) {
  const mismatchFields = buildMismatchFieldText(mcMismatch, designMismatch)

  if (matched.hasHistoricalConflict && (mcMismatch || designMismatch)) {
    return {
      alertTitle: `พบความขัดแย้งทั้งในประวัติ KI ${matched.displayKi} และข้อมูลที่กำลังกรอก`,
      alertDetails: `ประวัติเก่าของ KI ${matched.kiKey} มี ${matched.variants.length} รายการที่ไม่ตรงกัน และ ${mismatchFields} ที่กรอกยังไม่ตรงกับข้อมูลในระบบ`,
    }
  }

  if (matched.hasHistoricalConflict) {
    return {
      alertTitle: `พบประวัติ KI ${matched.displayKi} ซ้ำซ้อนผิดปกติ (${matched.variants.length} รายการ)`,
      alertDetails: 'ตามกติกา 1 KI ต้องมี 1 เครื่อง และ 1 Design เท่านั้น แต่พบข้อมูลเก่าขัดแย้งกันในระบบ โปรดตรวจสอบก่อนบันทึก',
    }
  }

  const mcPart = primaryMc ? `เครื่อง ${primaryMc}` : 'เครื่อง -'
  const designPart = primaryDesign ? `Design ${primaryDesign}` : 'Design -'
  const refPart = matched.primary.refId ? ` (${matched.primary.sourceLabel} ${matched.primary.refId})` : ''
  return {
    alertTitle: `${mismatchFields} ไม่ตรงกับประวัติของ KI ${matched.displayKi}`,
    alertDetails: `ข้อมูลหลักในระบบสำหรับ KI ${matched.kiKey} คือ ${mcPart} · ${designPart}${refPart}`,
  }
}

function checkFieldMismatch(currentVal, primaryNorm, variants, fieldKey, hasHistoricalConflict) {
  const normCurrent = normalizeCompareText(currentVal)
  if (!normCurrent) return false
  if (!hasHistoricalConflict) {
    return Boolean(primaryNorm && normCurrent !== primaryNorm)
  }
  const known = new Set(variants.map((v) => v[fieldKey]).filter(Boolean))
  return known.size > 0 && !known.has(normCurrent)
}

/**
 * Evaluates whether the current form fields match the single historical
 * (Machine, Design) rule for a KI key, and builds alert messaging if not.
 */
export function evaluateKiIntegrity({ index, ki, currentMc = '', currentDesign = '' } = {}) {
  const matched = lookupKiHistory(index, ki)
  if (!matched) {
    return {
      status: 'NEW_KI',
      matched: null,
      hasAlert: false,
      hasHistoricalConflict: false,
      mcMismatch: false,
      designMismatch: false,
      variants: [],
      primaryMc: '',
      primaryDesign: '',
      alertTitle: '',
      alertDetails: '',
      possibleCauses: '',
    }
  }

  const primaryMc = matched.primary.mc
  const primaryDesign = matched.primary.design
  const mcMismatch = checkFieldMismatch(currentMc, matched.primary.normMc, matched.variants, 'normMc', matched.hasHistoricalConflict)
  const designMismatch = checkFieldMismatch(currentDesign, matched.primary.normDesign, matched.variants, 'normDesign', matched.hasHistoricalConflict)
  const hasAlert = matched.hasHistoricalConflict || mcMismatch || designMismatch

  if (!hasAlert) {
    return {
      status: 'MATCHED',
      matched,
      hasAlert: false,
      hasHistoricalConflict: false,
      mcMismatch: false,
      designMismatch: false,
      variants: matched.variants,
      primaryMc,
      primaryDesign,
      alertTitle: '',
      alertDetails: '',
      possibleCauses: '',
    }
  }

  const { alertTitle, alertDetails } = buildConflictMessages({
    matched,
    mcMismatch,
    designMismatch,
    primaryMc,
    primaryDesign,
  })

  return {
    status: 'CONFLICT',
    matched,
    hasAlert: true,
    hasHistoricalConflict: matched.hasHistoricalConflict,
    mcMismatch,
    designMismatch,
    variants: matched.variants,
    primaryMc,
    primaryDesign,
    alertTitle,
    alertDetails,
    possibleCauses: 'อาจเกิดจากการพิมพ์เลข KI ผิด, เลือกเครื่อง/สแกน QR ผิด หรือกรอก Design ผิด (1 KI ต้องมีเครื่องและ Design เดียวเท่านั้น)',
  }
}

/**
 * Computes safe auto-fill updates when KI changes:
 * fills only blank fields or replaces values previously auto-filled by this helper,
 * preserving manual user input and QR-locked values.
 */
export function resolveKiAutofillUpdate({
  index,
  nextKi,
  currentMc = '',
  currentDesign = '',
  lastAutoMc = '',
  lastAutoDesign = '',
} = {}) {
  const matched = lookupKiHistory(index, nextKi)
  const targetMc = matched ? matched.unambiguousMc : ''
  const targetDesign = matched ? matched.unambiguousDesign : ''

  const resolveField = (currentVal, lastAutoVal, nextTargetVal) => {
    const trimmedCurrent = String(currentVal ?? '').trim()
    const wasAutoFilled = Boolean(lastAutoVal) && normalizeCompareText(trimmedCurrent) === normalizeCompareText(lastAutoVal)

    if (!trimmedCurrent || wasAutoFilled) {
      return {
        value: nextTargetVal || '',
        autoApplied: nextTargetVal || '',
      }
    }
    return {
      value: currentVal,
      autoApplied: '',
    }
  }

  const mcRes = resolveField(currentMc, lastAutoMc, targetMc)
  const designRes = resolveField(currentDesign, lastAutoDesign, targetDesign)

  return {
    matched,
    nextMc: mcRes.value,
    nextDesign: designRes.value,
    nextLastAutoMc: mcRes.autoApplied,
    nextLastAutoDesign: designRes.autoApplied,
  }
}

/**
 * Finds the best matching cylinder mounted on the given machine code,
 * preferring active "in-use" cylinders first.
 */
export function findCylinderByMachine(cylinders = [], machineMc = '') {
  const target = normalizeCompareText(machineMc)
  if (!target || !Array.isArray(cylinders)) return null

  const candidates = cylinders.filter((c) => normalizeCompareText(c?.NewMC) === target)
  if (candidates.length === 0) return null

  const active = candidates.find((c) => String(c?.Machine_Ref || '').trim().toLowerCase().startsWith('in-use'))
  return active || candidates[0]
}
