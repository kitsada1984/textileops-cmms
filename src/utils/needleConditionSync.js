/**
 * src/utils/needleConditionSync.js
 * Decides what an inspection (needle condition / center check) writes back on
 * the matching cylinder. Kept in one place so both inspection screens agree on
 * the status values the cylinder module actually knows about.
 */

/** Needle conditions that mean "should be replaced" → cylinder needs service. */
export const WORN_NEEDLE_STATUSES = ['สึกมาก', 'สึกมาก(ควรเปลี่ยน)', 'BROKEN']

/** Standard selectable needle-condition statuses (the form also allows a custom value). */
export const STANDARD_NEEDLE_STATUSES = ['สึกเล็กน้อย', 'สึกปานกลาง', 'สึกมาก', 'สึกมาก(ควรเปลี่ยน)']

/** Legacy English statuses mapped to their Thai equivalents. */
export const NEEDLE_STATUS_ALIASES = {
  NORMAL: 'สึกเล็กน้อย',
  WATCH: 'สึกปานกลาง',
  WORN: 'สึกมาก',
  BROKEN: 'สึกมาก(ควรเปลี่ยน)',
}

/**
 * Normalizes a stored condition for filtering. Custom values (and any value
 * outside the standard list) are represented by the "ระบุเอง" filter option.
 */
export function normalizeNeedleStatusForFilter(status) {
  const raw = String(status || '').trim()
  if (!raw) return ''
  const mapped = NEEDLE_STATUS_ALIASES[raw.toUpperCase()] || raw
  if (mapped === 'ระบุเอง') return mapped
  return STANDARD_NEEDLE_STATUSES.includes(mapped) ? mapped : 'ระบุเอง'
}

/** Standard cylinder types commonly used in knitting */
export const STANDARD_CYLINDER_TYPES = [
  'Single Jersey',
  'Double Jersey',
  'Jacquard',
  'Interlock',
  'Rib',
]

/**
 * Normalizes cylinder type code or abbreviation from the Cylinders menu / database.
 * - 'S', 's', 'single', 'single jersey' -> 'Single Jersey'
 * - 'D', 'd', 'double', 'double jersey' -> 'Double Jersey'
 * - 'Jac.', 'jac.', 'jac', 'jacquard'   -> 'Jacquard'
 * - other non-empty strings (e.g. 'Interlock', 'Rib', 'Terry') -> preserved as-is
 * - empty/falsy -> 'Single Jersey'
 */
export function normalizeCylinderType(typeStr) {
  const raw = String(typeStr || '').trim()
  if (!raw) return 'Single Jersey'
  const lower = raw.toLowerCase()

  if (lower.startsWith('jac') || lower.includes('jacquard')) return 'Jacquard'
  if (lower === 's' || lower.includes('single')) return 'Single Jersey'
  if (lower === 'd' || lower.includes('double')) return 'Double Jersey'
  if (lower === 'interlock') return 'Interlock'
  if (lower === 'rib') return 'Rib'

  return raw
}

/**
 * Extracts all unique cylinder types available in the cylinders database,
 * merged with standard options, ensuring no duplicates.
 */
export function getCylinderTypeOptions(cylinders = []) {
  const typesSet = new Set(STANDARD_CYLINDER_TYPES)
  if (Array.isArray(cylinders)) {
    for (const cyl of cylinders) {
      if (cyl?.Type) {
        const normalized = normalizeCylinderType(cyl.Type)
        if (normalized) typesSet.add(normalized)
      }
    }
  }
  return Array.from(typesSet)
}

/** Cylinder status used while waiting for a needle/service job (see CYL_STATUS). */
export const CYLINDER_NEEDS_SERVICE = 'WAIT_SERVICE'

/** Cylinder status when everything is normal again. */
export const CYLINDER_STANDARD = 'STANDARD'

/**
 * @param {object} args
 * @param {string} [args.docDate]          Inspection date (yyyy-MM-dd)
 * @param {string} [args.checkAt]          Inspection's own timestamp (created_at/updated_at ISO)
 * @param {string} [args.inspectionStatus] Needle condition / inspection result
 * @param {boolean} [args.forceWorn]       Caller already decided it is worn (e.g. checklist FAILED)
 * @param {string} [args.currentStatus]    The cylinder's Status_Now before this write
 * @returns {object} fields to merge into the cylinder record
 */
export function buildCylinderInspectionSync({
  docDate,
  checkAt,
  inspectionStatus,
  forceWorn = false,
  currentStatus,
} = {}) {
  const fields = {}
  if (docDate) {
    fields.Last_Check_Date = docDate
    const checkAtIso = toIsoTimestamp(checkAt)
    if (checkAtIso) fields.Last_Check_At = checkAtIso
  }

  const rawStatus = String(inspectionStatus || '').trim()
  const status = NEEDLE_STATUS_ALIASES[rawStatus.toUpperCase()] || rawStatus
  const isWorn = forceWorn || WORN_NEEDLE_STATUSES.includes(status)

  if (isWorn) {
    fields.Status_Now = CYLINDER_NEEDS_SERVICE
  } else if (String(currentStatus || '').trim() === CYLINDER_NEEDS_SERVICE) {
    // Needle replaced and the new inspection is healthy — release the cylinder.
    fields.Status_Now = CYLINDER_STANDARD
  }

  return fields
}

const toTime = (value) => {
  const t = new Date(value || 0).getTime()
  return Number.isFinite(t) ? t : 0
}

/**
 * Parses a check timestamp. D1's `datetime('now')` produces
 * "YYYY-MM-DD HH:MM:SS" (UTC, no zone marker); treat that form as UTC so it
 * compares correctly against ISO timestamps from newer rows.
 */
const toTimestamp = (value) => {
  const raw = String(value || '').trim()
  if (!raw) return 0
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(raw)
    ? `${raw.replace(' ', 'T')}Z`
    : raw
  const t = new Date(normalized).getTime()
  return Number.isFinite(t) ? t : 0
}

const toIsoTimestamp = (value) => {
  const t = toTimestamp(value)
  return t ? new Date(t).toISOString() : ''
}

/**
 * Resolves the immutable ordering timestamp for an inspection.
 *
 * D1-created CenterCheck rows have `created_at = NULL` (the table has no
 * default), so edits must fall back to the row's original `timestamp` before
 * using "now". Otherwise an older same-day inspection edited later would look
 * newer than the inspection that actually came after it.
 */
export function resolveInspectionOrderTimestamp({
  existingCheck = null,
  savedCheck = null,
  fallback = '',
} = {}) {
  return (
    existingCheck?.created_at ||
    savedCheck?.created_at ||
    existingCheck?.timestamp ||
    savedCheck?.timestamp ||
    existingCheck?.updated_at ||
    savedCheck?.updated_at ||
    fallback ||
    ''
  )
}

/**
 * Guards the inspection → cylinder write-back. An older inspection must never
 * overwrite a newer Last_Check_Date (or release/flag a cylinder from stale
 * data), so callers pass the LIVE cylinder date, not a list snapshot.
 *
 * Same-day inspections are ordered by their own timestamp: a timestamped
 * cylinder only accepts the same or a newer inspection timestamp. Legacy
 * cylinders without `Last_Check_At` keep the old date-only behaviour.
 */
export function shouldApplyCylinderInspectionSync(
  currentLastCheckDate,
  incomingDocDate,
  currentLastCheckAt,
  incomingCheckAt,
) {
  const incoming = String(incomingDocDate || '').slice(0, 10)
  if (!incoming) return false
  const incomingTime = toTime(incoming)
  if (!incomingTime) return false
  const current = String(currentLastCheckDate || '').slice(0, 10)
  const currentTime = toTime(current)
  if (!currentTime) return true
  if (incomingTime !== currentTime) return incomingTime > currentTime

  // Same calendar day: fall back to date-only for legacy rows that were never
  // stamped. Once a cylinder has Last_Check_At, an older same-day inspection
  // must not move it (or its status) backwards.
  const currentCheckAt = toTimestamp(currentLastCheckAt)
  if (!currentCheckAt) return true
  const nextCheckAt = toTimestamp(incomingCheckAt)
  if (!nextCheckAt) return false
  return nextCheckAt >= currentCheckAt
}

/**
 * Newest inspection first: by inspection date, then by save time. Without the
 * save-time tiebreak two inspections on the same day kept their insertion
 * order, so the older (worse) result stayed on screen as "the latest".
 */
export function sortInspectionsNewestFirst(records = []) {
  return [...(Array.isArray(records) ? records : [])].sort((a, b) => {
    const dateDiff = toTime(b?.doc_date) - toTime(a?.doc_date)
    if (dateDiff !== 0) return dateDiff
    return toTimestamp(b?.created_at || b?.updated_at) - toTimestamp(a?.created_at || a?.updated_at)
  })
}

export function normalizeCylinderSerial(value = '') {
  return String(value || '').toUpperCase().replace(/\s+/g, '').trim()
}

const isCylinderInUse = (c) => String(c?.Machine_Ref || '').trim().toLowerCase().startsWith('in-use')
const isCylinderNotSwapped = (c) => String(c?.Status_Now ?? c?.Status ?? '').trim().toUpperCase() !== 'SWAPPED'

/** Orders active in-use, non-SWAPPED cylinders ahead of historical/spare rows. */
export function sortCylindersActiveFirst(cylinders = []) {
  const list = Array.isArray(cylinders) ? cylinders : []
  return [
    ...list.filter((c) => isCylinderInUse(c) && isCylinderNotSwapped(c)),
    ...list.filter((c) => isCylinderInUse(c) && !isCylinderNotSwapped(c)),
    ...list.filter((c) => !isCylinderInUse(c) && isCylinderNotSwapped(c)),
    ...list.filter((c) => !isCylinderInUse(c) && !isCylinderNotSwapped(c)),
  ]
}

/** Finds the active-first matching cylinder by normalized Serial_NOW / Serial_OLD / Serial. */
export function findMatchingCylinderBySerial(cylinders = [], targetSerial = '') {
  const target = normalizeCylinderSerial(targetSerial)
  if (!target || !Array.isArray(cylinders)) return null
  return sortCylindersActiveFirst(cylinders).find((c) => (
    normalizeCylinderSerial(c?.Serial_NOW) === target ||
    normalizeCylinderSerial(c?.Serial_OLD) === target ||
    normalizeCylinderSerial(c?.Serial) === target
  )) || null
}
