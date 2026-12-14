import { format, startOfDay } from 'date-fns'
import { countWorkingDaysExcludingSundays } from '../../api/entities'
import { parseValidDate } from '../../utils/safeDate'

export const PM_IMAGE_FOLDER = 'ประวัติเช็คศูนย์'
const IMAGE_NOTE_PREFIX = 'ImageUrl:'
const MISSING_COLUMN_RE = /Could not find the '([^']+)' column of 'pmplans'|column pmplans\.([^ ]+) does not exist/i

const PM_FIELD_KEYS = {
  Location: 'cyl_th_loc',
  Department: 'pm_th_dept',
  Next_PM_Date: 'pm_th_next',
  Last_PM_Date: 'field_last_pm',
  Assigned_Tech: 'pm_th_tech',
  Priority: 'priority',
  Status: 'status',
  Remark: 'remark',
  Countdown_Days: 'นับถอยหลัง',
  ImageUrl: 'URL',
  ImagePreview: 'รูป',
}

export const normalizeMachineCode = (value = '') => String(value || '')
  .toUpperCase()
  .replace(/\s+/g, '')
  .replace(/-/g, '')
  .trim()

export const normalizeSerial = (value = '') => String(value || '').toUpperCase().replace(/\s+/g, '').trim()

export const uniqueSorted = (values = []) => [...new Set(values.map((v) => String(v || '').trim()).filter(Boolean))]
  .sort((a, b) => a.localeCompare(b, 'th', { numeric: true, sensitivity: 'base' }))

export const matchesText = (value = '', query = '') => {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return true
  return String(value || '').trim().toLowerCase().includes(q)
}

export const isInUseCylinder = (cyl = {}) =>
  String(cyl?.Machine_Ref || '').trim().toLowerCase().startsWith('in-use')

export function pickCylinderForPM(matches = []) {
  const inUse = matches.filter(isInUseCylinder)
  const withLocation = inUse.filter((c) => String(c.Location || '').trim())
  return withLocation[0] || inUse[0] || null
}

function pickPMKeeper(matches = []) {
  return [...matches].sort((a, b) => {
    const ta = new Date(a.updated_at || a.Last_PM_Date || a.created_at || 0).getTime() || 0
    const tb = new Date(b.updated_at || b.Last_PM_Date || b.created_at || 0).getTime() || 0
    return tb - ta
  })[0] || null
}

export function buildPMBySerial(rows = []) {
  const grouped = new Map()
  rows.forEach((row) => {
    const key = normalizeSerial(row.Machine_KI)
    if (!key) return
    grouped.set(key, [...(grouped.get(key) || []), row])
  })
  return new Map([...grouped.entries()].map(([key, matches]) => {
    const keeper = pickPMKeeper(matches)
    return [key, {
      keeper,
      duplicates: matches.filter((row) => row !== keeper),
    }]
  }))
}

/**
 * Duplicate PM plans may only be merged for serials the current sync actually
 * covers. Otherwise confirming a filtered preview deletes plans for machines
 * the user never saw.
 */
export function selectPMGroupsForSync(pmBySerial = new Map(), cylinders = []) {
  const serials = new Set(
    (Array.isArray(cylinders) ? cylinders : [])
      .map((cyl) => normalizeSerial(cyl?.Serial_OLD))
      .filter(Boolean)
  )
  return Array.from(pmBySerial.entries())
    .filter(([serial]) => serials.has(serial))
    .map(([, group]) => group)
}

/**
 * True only when the provider says the table itself is absent (not a column or
 * a transient error), so a local-mirror fallback is legitimate.
 */
export function isMissingPmTableError(err) {
  if (!err) return false
  if (err.status === 404 || err.code === '42P01' || err.code === 'PGRST205') return true
  return /no such table|could not find the table|relation .* does not exist|failed to parse url/i.test(
    String(err.message || err)
  )
}

export function getPMLogSnapshot(row = {}) {
  const snapshot = { ...row, Remark: stripImageUrlMeta(row.Remark) }
  Object.keys(snapshot).forEach((key) => {
    if (key.startsWith('__')) delete snapshot[key]
  })
  return snapshot
}

/**
 * Best-effort PM audit-log write. The plan mutation has already succeeded, so a
 * log failure must never turn the save into an error the operator sees.
 */
export async function writePMAuditLog({
  auditLogApi,
  user,
  actionType,
  serialOld,
  oldRow = null,
  newRow = null,
  comment = '',
}) {
  if (!serialOld) return false
  try {
    await auditLogApi.create({
      Module: 'PM',
      ActionType: normalizeAuditAction(actionType),
      RecordID: serialOld,
      FieldName: actionType,
      OldValue: oldRow ? JSON.stringify(getPMLogSnapshot(oldRow)) : '',
      NewValue: newRow ? JSON.stringify(getPMLogSnapshot(newRow)) : '',
      User: user?.full_name || user?.username || 'system',
      Comment: comment || `${actionType}: ${serialOld}`,
    })
    return true
  } catch (err) {
    console.warn('[PM] Audit log warning:', err?.message || err)
    return false
  }
}

export function normalizeAuditAction(actionType = '') {
  if (actionType === 'CREATE_PLAN') return 'CREATE'
  if (actionType === 'MERGE_DUPLICATE') return 'DELETE'
  return 'UPDATE'
}

function extractImageUrl(note = '') {
  const line = String(note || '').split('\n').find((item) => item.trim().startsWith(IMAGE_NOTE_PREFIX))
  return line?.trim().slice(IMAGE_NOTE_PREFIX.length).trim() || ''
}

export function stripImageUrlMeta(note = '') {
  return String(note || '')
    .split('\n')
    .filter((line) => !line.trim().startsWith(IMAGE_NOTE_PREFIX))
    .join('\n')
    .trim()
}

export function getPMImageUrl(row = {}) {
  return row.ImageUrl || extractImageUrl(row.Remark) || ''
}

export function appendPMImageMeta(remark = '', imageUrl = '') {
  const cleanRemark = stripImageUrlMeta(remark)
  return [cleanRemark, imageUrl ? `${IMAGE_NOTE_PREFIX} ${imageUrl}` : ''].filter(Boolean).join('\n')
}

export function omitKeys(item, keys = []) {
  const clone = { ...item }
  keys.forEach((key) => {
    delete clone[key]
  })
  return clone
}

export function getMissingPMColumn(error) {
  const message = String(error?.message || '')
  const match = message.match(MISSING_COLUMN_RE)
  return match?.[1] || match?.[2] || null
}

export const getPMFallbackCols = (t) => [
  { field: 'Location', label: 'ตำแหน่ง', type: 'text', width: '100px' },
  { field: 'Machine_MC', label: 'เครื่องปัจจุบัน', type: 'text', width: '140px' },
  { field: 'Machine_KI', label: 'ซีเรียลเดิม', type: 'text', width: '120px' },
  { field: 'Type', label: 'ประเภท', type: 'text', width: '130px' },
  { field: 'PM_Type', label: 'รอบ PM (วัน)', type: 'select', width: '120px' },
  { field: 'Last_PM_Date', label: t('field_last_pm'), type: 'date', width: '120px' },
  { field: 'Next_PM_Date', label: t('pm_th_next'), type: 'date', width: '120px' },
  { field: 'Countdown_Days', label: 'นับถอยหลัง', type: 'number', width: '130px' },
  { field: 'Assigned_Tech', label: t('pm_th_tech'), type: 'text', width: '130px' },
  { field: 'Center_Check', label: 'เช็คศูนย์', type: 'action', width: '200px' },
  { field: 'ImageUrl', label: 'URL', type: 'text', width: '220px' },
  { field: 'ImagePreview', label: 'รูป', type: 'text', width: '110px' },
  { field: 'Remark', label: t('remark'), type: 'text', width: '220px' },
]

export function orderPMColumns(cols = []) {
  const withoutLocation = cols.filter((col) => col.field !== 'Location')
  const locationCol = cols.find((col) => col.field === 'Location') || { field: 'Location', label: 'ตำแหน่ง', type: 'text', width: '120px' }
  const machineIndex = withoutLocation.findIndex((col) => col.field === 'Machine_MC')
  if (machineIndex === -1) return [locationCol, ...withoutLocation]
  return [
    ...withoutLocation.slice(0, machineIndex),
    locationCol,
    ...withoutLocation.slice(machineIndex),
  ]
}

export const EMPTY = {
  PM_ID: '',
  PM_Type: 'RUNTIME',
  PM_Cycle_Select: '90',
  Custom_PM_Days: '',
  Machine_MC: '',
  Location: '',
  Machine_KI: '',
  Department: '',
  Frequency_Type: 'CALENDAR',
  Frequency_Value: 90,
  Last_PM_Date: '',
  Next_PM_Date: '',
  Estimated_Hours: 1,
  Assigned_Tech: '',
  Priority: 'MEDIUM',
  Status: 'SCHEDULED',
  Required_Parts: '',
  Downtime_Plan: 0,
  Remark: '',
  CreatedBy: '',
  ImageUrl: '',
}

export const pmColumnLabel = (col, t) => {
  if (col.field === 'Machine_MC') return 'เครื่องปัจจุบัน'
  if (col.field === 'Location') return 'ตำแหน่ง'
  if (col.field === 'Machine_KI') return 'ซีเรียลเดิม'
  if (col.field === 'Type') return 'ประเภท'
  if (col.field === 'Center_Check') return 'เช็คศูนย์'
  if (col.field === 'PM_Type') return 'รอบ PM (วัน)'
  if (col.field === 'Frequency_Value') return 'จำนวนวัน'
  if (col.field === 'Last_PM_Date') return t('field_last_pm')
  if (col.field === 'Next_PM_Date') return t('pm_th_next')
  if (col.field === 'Countdown_Days') return 'นับถอยหลัง'
  return PM_FIELD_KEYS[col.field] ? t(PM_FIELD_KEYS[col.field]) : col.label
}

export function getPMCountdown(date) {
  if (!date) return { days: null, label: '—', color: 'gray' }
  const target = startOfDay(new Date(date))
  const today = startOfDay(new Date())
  if (isNaN(target.getTime())) return { days: null, label: '—', color: 'gray' }

  // Exclude Sundays automatically from working days countdown
  const workingDays = countWorkingDaysExcludingSundays(today, target)

  if (workingDays > 0) return { days: workingDays, label: `เหลือ ${workingDays} วัน`, color: 'green' }
  if (workingDays === 0) return { days: 0, label: 'ครบกำหนดวันนี้', color: 'yellow' }
  return { days: workingDays, label: `เกิน ${Math.abs(workingDays)} วัน`, color: 'red' }
}

export function PMCountdownBadge({ date }) {
  const countdown = getPMCountdown(date)
  const styles = {
    green: { color: '#059669', background: 'rgba(16,185,129,.12)', border: 'rgba(16,185,129,.28)' },
    yellow: { color: '#d97706', background: 'rgba(245,158,11,.14)', border: 'rgba(245,158,11,.32)' },
    red: { color: '#dc2626', background: 'rgba(239,68,68,.12)', border: 'rgba(239,68,68,.3)' },
    gray: { color: 'var(--text-500)', background: 'var(--bg-page)', border: 'var(--border)' },
  }
  const s = styles[countdown.color] || styles.gray
  return (
    <span
      className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap"
      style={{
        color: s.color,
        background: s.background,
        border: `1px solid ${s.border}`,
      }}
    >
      {countdown.label}
    </span>
  )
}

export function resolvePMCycleDays(row = {}, defaultDays = 90) {
  if (!row) return defaultDays
  const freq = Number(row.Frequency_Value)
  if (Number.isFinite(freq) && freq > 0) return freq
  const typeUpper = String(row.PM_Type || '').trim().toUpperCase()
  if (typeUpper === 'MONTHLY') return 30
  if (typeUpper === 'QUARTERLY') return 90
  const parsedType = Number(row.PM_Type)
  if (Number.isFinite(parsedType) && parsedType > 0) return parsedType
  return defaultDays
}

export function formatPMCycle(row) {
  const days = Number(row.Frequency_Value)
  if (days > 0) return `${days} วัน`
  if (['30', '60', '90', '120'].includes(String(row.PM_Type))) return `${row.PM_Type} วัน`
  if (row.PM_Type === 'MONTHLY') return '30 วัน'
  if (row.PM_Type === 'QUARTERLY') return '90 วัน'
  if (row.PM_Type === 'CUSTOM') return 'ระบุเอง'
  return row.PM_Type || '—'
}

export function getPMCycleValue(row) {
  const days = Number(row.Frequency_Value)
  if ([30, 60, 90, 120].includes(days)) return String(days)
  if (days > 0) return 'CUSTOM'
  if (row.PM_Type === 'MONTHLY') return '30'
  if (row.PM_Type === 'QUARTERLY') return '90'
  if (['30', '60', '90', '120', 'CUSTOM'].includes(String(row.PM_Type))) return String(row.PM_Type)
  return 'CUSTOM'
}

const SYNTHETIC_PM_FIELDS = [
  '__hasPMPlan',
  '__latestCenterCheck',
  '__effectiveStatus',
  'Countdown_Days',
  'PM_Type_DB',
  'PM_Cycle_Select',
  'Custom_PM_Days',
  'Center_Check',
]

export function normalizeCcType(val, docNo) {
  const t = String(val || '').trim().toLowerCase()
  if (t.startsWith('d')) return 'Double'
  if (t.startsWith('s')) return 'Single'
  const doc = String(docNo || '')
  if (doc.startsWith('CS-D-')) return 'Double'
  if (doc.startsWith('CS-S-')) return 'Single'
  return ''
}

export function cylTypeToCcType(raw) {
  const s = String(raw || '').trim().toUpperCase()
  if (s === 'S' || s.includes('SINGLE')) return 'Single'
  if (s === 'D' || s.includes('DOUBLE')) return 'Double'
  return ''
}

function pickNewerCenterCheck(prev, candidate) {
  if (!prev) return candidate
  const prevDate = parseValidDate(prev.doc_date)
  const nextDate = parseValidDate(candidate.doc_date)
  if (!prevDate && nextDate) return candidate
  if (!nextDate) return prev
  if (nextDate > prevDate) return candidate
  if (nextDate < prevDate) return prev
  // Same calendar day: order by the inspection's own save time, otherwise the
  // first row in insertion order (usually the morning check) wins forever.
  const prevAt = parseValidDate(prev.created_at || prev.timestamp)?.getTime() ?? 0
  const nextAt = parseValidDate(candidate.created_at || candidate.timestamp)?.getTime() ?? 0
  return nextAt > prevAt ? candidate : prev
}

function setIfNewer(map, key, item) {
  if (!key) return
  map.set(key, pickNewerCenterCheck(map.get(key), item))
}

export function buildCenterCheckLookup(centerChecksList = []) {
  const bySerial = new Map()
  const byMachine = new Map()
  const bySerialTyped = new Map()
  const byMachineTyped = new Map()

  for (const cc of Array.isArray(centerChecksList) ? centerChecksList : []) {
    const docDate = cc.doc_date || cc.timestamp?.slice(0, 10)
    if (!docDate) continue

    const mcKey = normalizeMachineCode(cc.mc || cc.MC)
    const serialKey = normalizeSerial(cc.serial || cc.Serial)
    const ccType = normalizeCcType(cc.type, cc.doc_no)
    const item = {
      doc_no: cc.doc_no || 'CC-CHECK',
      doc_date: docDate,
      mechanic: cc.mechanic || cc.inspector || 'ช.หนึ่ง',
      status: cc.status || 'PASS',
      mc: cc.mc || '',
      serial: cc.serial || '',
      location: cc.location || '',
      type: ccType || 'Single',
      created_at: cc.created_at || cc.timestamp || '',
    }

    setIfNewer(byMachine, mcKey, item)
    setIfNewer(bySerial, serialKey, item)
    if (ccType) {
      setIfNewer(byMachineTyped, mcKey ? `${mcKey}__${ccType}` : '', item)
      setIfNewer(bySerialTyped, serialKey ? `${serialKey}__${ccType}` : '', item)
    }
  }

  return { bySerial, byMachine, bySerialTyped, byMachineTyped }
}

export function resolveCenterCheckForPlan({ serial = '', machine = '', type = '', lookup } = {}) {
  if (!lookup) return null
  const serialKey = normalizeSerial(serial)
  const machineKey = normalizeMachineCode(machine)
  const rowCcType = cylTypeToCcType(type)

  if (serialKey) {
    const match = rowCcType
      ? lookup.bySerialTyped?.get(`${serialKey}__${rowCcType}`)
      : lookup.bySerial?.get(serialKey)
    if (match) return match
  }
  if (machineKey) {
    const match = rowCcType
      ? lookup.byMachineTyped?.get(`${machineKey}__${rowCcType}`)
      : lookup.byMachine?.get(machineKey)
    if (match) return match
  }
  return null
}

export function shouldOverrideLastPMWithCenterCheck(existingLastDate, ccDocDate) {
  const ccDateObj = parseValidDate(ccDocDate)
  if (!ccDateObj) return false
  const existingLastObj = parseValidDate(existingLastDate)
  if (!existingLastObj) return true
  return ccDateObj > existingLastObj
}

export function stripSyntheticPMFields(row = {}) {
  return omitKeys(row, SYNTHETIC_PM_FIELDS)
}

/**
 * Resolves effective PM status dynamically so past-due SCHEDULED plans count as OVERDUE.
 */
export function resolvePmEffectiveStatus(plan, todayStr = format(new Date(), 'yyyy-MM-dd')) {
  const rawStatus = String(plan?.Status || '').trim().toUpperCase() || 'SCHEDULED'
  if (rawStatus === 'COMPLETED' || rawStatus === 'IN_PROGRESS' || rawStatus === 'CANCELLED') {
    return rawStatus
  }
  const dueStr = String(plan?.Next_PM_Date || plan?.DueDate || plan?.PlanDate || '').slice(0, 10)
  if ((rawStatus === 'SCHEDULED' || rawStatus === 'PENDING') && dueStr && dueStr < todayStr) {
    return 'OVERDUE'
  }
  return rawStatus
}

/**
 * Adds the derived display status without mutating the stored row. `Status`
 * stays exactly as persisted; `__effectiveStatus` is UI-only and stripped
 * before a save.
 */
export function withPmEffectiveStatus(rows = [], todayStr = format(new Date(), 'yyyy-MM-dd')) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    ...row,
    __effectiveStatus: resolvePmEffectiveStatus(row, todayStr),
  }))
}

/** Filter matcher for the derived PM status (OVERDUE included). */
export function matchesPmStatusFilter(row, value) {
  if (!value || (Array.isArray(value) && value.length === 0) || value === 'ALL') return true
  const effective = String(row?.__effectiveStatus || resolvePmEffectiveStatus(row)).trim().toUpperCase()
  const list = Array.isArray(value) ? value : [value]
  return list.some((v) => effective === String(v).trim().toUpperCase())
}

/** Picks the PM plan a center-check belongs to: exact Machine_KI first, Machine_MC only as fallback. */
export function pickCenterCheckPMPlan(plans = [], { mc = '', serial = '', machineType = 'Single' } = {}) {
  const normalizeCode = (val) => String(val || '').toUpperCase().replace(/\s+/g, '').replace(/-/g, '').trim()
  const normalizeS = (val) => String(val || '').toUpperCase().replace(/\s+/g, '').trim()
  const normalizePlanType = (val) => {
    const t = String(val || '').trim().toLowerCase()
    if (t.startsWith('d') || t === 'double jersey') return 'Double'
    if (t.startsWith('s') || t === 'single jersey') return 'Single'
    return '' // legacy plan without a type — still matchable
  }

  const targetMc = String(mc || '').trim()
  const targetSerial = String(serial || '').trim()
  const type = String(machineType || 'Single').trim()

  let best = null
  let bestScore = -1

  for (const plan of Array.isArray(plans) ? plans : []) {
    const serialMatch = targetSerial && normalizeS(plan.Machine_KI) === normalizeS(targetSerial)
    const mcMatch = targetMc && normalizeCode(plan.Machine_MC) === normalizeCode(targetMc)
    if (!serialMatch && !mcMatch) continue

    const planType = normalizePlanType(plan.Type)
    if (planType && planType !== type) continue

    const score =
      (serialMatch ? 8 : 0) +
      (mcMatch ? 4 : 0) +
      (planType === type ? 2 : 0) +
      (!planType ? 1 : 0)

    if (score > bestScore) {
      best = plan
      bestScore = score
    }
  }

  return best
}
