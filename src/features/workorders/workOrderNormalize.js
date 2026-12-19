import {
  isFinishedStatusValue,
  isCompletedStatusValue,
  isCancelledStatusValue,
  canonicalizeTimelineStatus,
  stripStatusHistTag,
  stripInterruptionLogsTag,
  stripDailyLogsTag,
  stripWoMetaTag,
  extractDailyLogsFromTag,
  encodeDailyLogsIntoWorkOrderComment,
  parseStatusHistory,
  parseInterruptionLogs,
  parseWoMeta,
} from '../../modules/repair/statusHistory'

export const WORK_ORDER_STATUS_OPTIONS = [
  {
    value: 'IN_PROGRESS',
    label: 'กำลังทำ',
    fullLabel: '🟡 กำลังทำ (In Progress)',
    icon: '🟡',
    badgeClass: 'badge-orange',
    activeClass: 'bg-amber-500 text-white border-amber-500 shadow-xs',
  },
  {
    value: 'WAITING_TECH',
    label: 'รอช่าง',
    fullLabel: '🟠 รอช่าง (Waiting Tech)',
    icon: '🟠',
    badgeClass: 'badge-yellow',
    activeClass: 'bg-orange-500 text-white border-orange-500 shadow-xs',
  },
  {
    value: 'WAITING_PARTS',
    label: 'รออะไหล่',
    fullLabel: '🟣 รออะไหล่ (Waiting Parts)',
    icon: '🟣',
    badgeClass: 'badge-purple',
    activeClass: 'bg-purple-600 text-white border-purple-600 shadow-xs',
  },
  {
    value: 'WAITING_SUMMARY',
    label: 'รอสรุป',
    fullLabel: '🔵 รอสรุป (Waiting Summary)',
    icon: '🔵',
    badgeClass: 'badge-blue',
    activeClass: 'bg-blue-600 text-white border-blue-600 shadow-xs',
  },
  {
    value: 'WAITING_DYE_TEST',
    label: 'รอเทส-ย้อม',
    fullLabel: '🧪 รอเทส-ย้อม (Waiting Dye Test)',
    icon: '🧪',
    badgeClass: 'badge-teal',
    activeClass: 'bg-teal-600 text-white border-teal-600 shadow-xs',
  },
  {
    value: 'COMPLETED',
    label: 'เสร็จสิ้น',
    fullLabel: '🟢 เสร็จสิ้น (Completed)',
    icon: '🟢',
    badgeClass: 'badge-green',
    activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs',
  },
  {
    value: 'CANCELLED',
    label: 'ยกเลิก',
    fullLabel: '⚪ ยกเลิก (Cancelled)',
    icon: '⚪',
    badgeClass: 'badge-gray',
    activeClass: 'bg-slate-500 text-white border-slate-500 shadow-xs',
    isCancelled: true,
  },
]

const FINISHED_STATUSES = ['COMPLETED', 'CANCELLED']

// Default status filter: the 5 pending-work options pre-ticked on open,
// finished / cancelled left unticked. Derived (not hardcoded) so a future
// active status joins the default automatically.
export const DEFAULT_ACTIVE_STATUS_FILTERS = WORK_ORDER_STATUS_OPTIONS.filter(
  (opt) => !FINISHED_STATUSES.includes(opt.value)
).map((opt) => opt.value)

// Create/edit status selects never offer CANCELLED: a cancellation needs a
// reason + confirm dialog, so it only comes from the quick-status / daily-log
// cancel flow. Filter cards and quick-status keep the full option list.
export const WORK_ORDER_STATUS_SELECT_OPTIONS = WORK_ORDER_STATUS_OPTIONS.filter(
  (opt) => opt.value !== 'CANCELLED'
)

// True only for the admin role — date fields across work orders,
// repairs, and interruptions are editable by admin alone.
export function isAdminUser(user) {
  return String(user?.role || '').toLowerCase() === 'admin'
}

// True when the selection equals the default (order-insensitive).
export function isDefaultStatusSelection(statusFilters) {
  if (!Array.isArray(statusFilters)) return true
  if (statusFilters.length !== DEFAULT_ACTIVE_STATUS_FILTERS.length) return false
  return DEFAULT_ACTIVE_STATUS_FILTERS.every((v) => statusFilters.includes(v))
}

export const UNASSIGNED_TECH_SENTINELS = new Set([
  '',
  '-',
  '—',
  '--',
  '[]',
  'ยังไม่มอบหมาย',
  'null',
  'undefined',
])

export function parseAssignedTechList(raw) {
  if (!raw) return []
  const list = Array.isArray(raw)
    ? raw.map((t) => (typeof t === 'string' ? t : t?.Name || t?.name || ''))
    : String(raw).split(',')
  const names = list
    .map((s) => (typeof s === 'string' ? s.trim() : String(s || '').trim()))
    .filter((s) => s && !UNASSIGNED_TECH_SENTINELS.has(s))
  // Seed registry names carry a trailing space, so the same technician can be
  // assigned twice (`'ช.ต๋อง'` + `'ช.ต๋อง '`). Trim at the boundary above and
  // keep one entry per exact name (first-seen order, case-sensitive).
  return Array.from(new Set(names))
}

// Shared technician-list comparison rule (order-insensitive, exact names).
// Used by the edit merge and the daily-log merge so both paths agree on what
// "the user did not touch the list" means.
export function haveSameTechnicians(left = [], right = []) {
  if (left.length !== right.length) return false
  const a = [...left].sort()
  const b = [...right].sort()
  return a.every((name, idx) => name === b[idx])
}

export function hasAssignedTechnicians(job = {}) {
  if (!job) return false
  const raw = job.Technicians !== undefined ? job.Technicians : job.Tech
  return parseAssignedTechList(raw).length > 0
}

export const isFinishedWorkStatus = isFinishedStatusValue

/**
 * Resolves automatic transitions between IN_PROGRESS and WAITING_TECH:
 * - Only jobs currently in IN_PROGRESS flip to WAITING_TECH when remaining techs === 0.
 * - Jobs in WAITING_TECH flip back to IN_PROGRESS when >= 1 tech is assigned (unless user explicitly holds WAITING_TECH).
 * - Other pending states (WAITING_PARTS, WAITING_DYE_TEST, WAITING_SUMMARY) and terminal states remain unchanged.
 */
export function isActiveTechnician(tech) {
  return Boolean(
    tech &&
    tech.Status !== 'INACTIVE' &&
    tech.status !== 'INACTIVE' &&
    tech.Active !== false &&
    tech.Active !== 'false'
  )
}

export function resolveAutoWaitingStatus({ currentStatus, technicians, wasExplicitWaiting = false } = {}) {
  const canonical = canonicalizeTimelineStatus(currentStatus)
  const techList = parseAssignedTechList(technicians)
  if (canonical === 'IN_PROGRESS' && techList.length === 0) {
    return 'WAITING_TECH'
  }
  if (canonical === 'WAITING_TECH' && techList.length > 0 && !wasExplicitWaiting) {
    return 'IN_PROGRESS'
  }
  return canonical === 'REJECTED' ? 'CANCELLED' : (currentStatus || 'IN_PROGRESS')
}

/**
 * Resolves the effective RepairRequest status uniformly for both modal submit
 * and drawer quick-status transitions: preserves top-level workflow/terminal
 * states verbatim and delegates active/waiting transitions to resolveAutoWaitingStatus.
 */
export function resolveRepairRequestEffectiveStatus({
  nextStatus,
  previousStatus,
  technicians = '',
  previousTechnicians,
} = {}) {
  if (
    nextStatus === 'PENDING' ||
    nextStatus === 'APPROVED' ||
    nextStatus === 'REJECTED' ||
    nextStatus === 'CANCELLED' ||
    nextStatus === 'COMPLETED'
  ) {
    return nextStatus
  }
  const techChanged =
    previousTechnicians !== undefined &&
    String(technicians || '').trim() !== String(previousTechnicians || '').trim()
  return resolveAutoWaitingStatus({
    currentStatus: nextStatus,
    technicians,
    wasExplicitWaiting:
      nextStatus === 'WAITING_TECH' &&
      (!String(technicians || '').trim() || previousStatus !== 'WAITING_TECH' || !techChanged),
  })
}

export function requiresRepairApprovalPermission({
  previousStatus = 'PENDING',
  nextStatus = 'PENDING',
  isEasyAutoApprove = false,
} = {}) {
  const prev = String(previousStatus || 'PENDING').trim().toUpperCase()
  const next = String(nextStatus || 'PENDING').trim().toUpperCase()
  if (next === prev) return false
  if (next === 'PENDING' || next === 'CANCELLED' || next === 'REJECTED') return true
  const isPendingExit = ['PENDING', 'REJECTED', 'CANCELLED'].includes(prev)
  const approvalTargets = [
    'APPROVED', 'IN_PROGRESS', 'REJECTED', 'CANCELLED', 'COMPLETED',
    'WAIT_PARTS', 'WAITING_TECH', 'WAITING_PARTS', 'WAITING_DYE_TEST', 'WAITING_SUMMARY',
  ]
  return isPendingExit && !isEasyAutoApprove && approvalTargets.includes(next)
}

export function getWorkOrderStatusMeta(status) {
  const raw = String(status || '').trim()
  const upper = raw.toUpperCase()

  if (isCancelledStatusValue(raw)) {
    return { ...WORK_ORDER_STATUS_OPTIONS[6], isCompleted: false, isCancelled: true }
  }
  if (isCompletedStatusValue(raw)) {
    return { ...WORK_ORDER_STATUS_OPTIONS[5], isCompleted: true, isCancelled: false }
  }
  if (upper === 'WAITING_TECH' || raw === 'รอช่าง') {
    return { ...WORK_ORDER_STATUS_OPTIONS[1], isCompleted: false, isCancelled: false }
  }
  if (upper === 'WAITING_PARTS' || upper === 'WAIT_PARTS' || raw === 'รออะไหล่') {
    return { ...WORK_ORDER_STATUS_OPTIONS[2], isCompleted: false, isCancelled: false }
  }
  if (upper === 'WAITING_SUMMARY' || raw === 'รอสรุป') {
    return { ...WORK_ORDER_STATUS_OPTIONS[3], isCompleted: false, isCancelled: false }
  }
  if (upper === 'WAITING_DYE_TEST' || raw === 'รอเทส-ย้อม' || raw === 'รอเทสย้อม') {
    return { ...WORK_ORDER_STATUS_OPTIONS[4], isCompleted: false, isCancelled: false }
  }
  return { ...WORK_ORDER_STATUS_OPTIONS[0], isCompleted: false, isCancelled: false }
}

export function getWorkOrderDetails(job = {}) {
  if (!job) return '—'
  const rawComment = job.Comment || job.comment || ''
  const comment = typeof rawComment === 'string'
    ? stripDailyLogsTag(stripWoMetaTag(stripInterruptionLogsTag(stripStatusHistTag(rawComment))))
    : rawComment
  if (comment && typeof comment === 'string') {
    if (comment.trim().startsWith('{') && comment.includes('synced_from_repair')) {
      return job.Problem || job.problem || job.Details || job.details || job.Detail || job.Solution || '—'
    }
    return comment || job.Details || job.details || job.Problem || job.problem || job.Detail || job.Description || '—'
  }
  return job.Details || job.details || job.Problem || job.problem || job.Detail || job.Description || '—'
}

function isTruthFlag(val) {
  if (val === true || val === 1) return true
  const s = String(val || '').trim().toLowerCase()
  return s === 'true' || s === '1'
}

/**
 * Returns true if a record carries any soft-delete marker across D1/Supabase casing variants.
 */
export function isDeletedRecord(record) {
  if (!record || typeof record !== 'object') return false
  if (isTruthFlag(record.IsDeleted) || isTruthFlag(record.is_deleted)) return true
  return Boolean(record.deleted_at || record.DeletedAt)
}

/**
 * Keeps legacy `daily_logs` inside a JSON `Comment` synchronized when logs are
 * added or deleted, while preserving plain-text comments and other JSON keys.
 */
export function syncCommentDailyLogs(rawComment, updatedLogs) {
  if (!Array.isArray(updatedLogs)) return rawComment
  if (rawComment == null && updatedLogs.length === 0) return rawComment
  return encodeDailyLogsIntoWorkOrderComment(rawComment || '', updatedLogs)
}

export function getJobDailyLogs(job = {}) {
  if (!job) return []
  const comment = job.Comment || job.comment || ''
  if (typeof comment === 'string') {
    // A valid daily-log tag is the live store and wins over a stale column
    // (including on a brace-leading non-JSON comment — BUG-050).
    const tagged = extractDailyLogsFromTag(comment)
    if (Array.isArray(tagged)) return tagged
  }
  const raw = job.DailyLogs || job.daily_logs || job.dailyLogs
  if (!raw) {
    if (typeof comment === 'string') {
      if (comment.trim().startsWith('{') && comment.includes('daily_logs')) {
        try {
          const parsed = JSON.parse(comment)
          if (Array.isArray(parsed.daily_logs)) return parsed.daily_logs
        } catch {}
      }
    }
    return []
  }
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try {
      let parsed = JSON.parse(raw)
      if (typeof parsed === 'string') {
        try { parsed = JSON.parse(parsed) } catch {}
      }
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  return []
}

export function getLatestDailyLog(job = {}) {
  const logs = getJobDailyLogs(job)
  if (!Array.isArray(logs) || logs.length === 0) return null
  const sorted = [...logs].sort((a, b) => {
    const tA = new Date(a.timestamp || a.date).getTime() || 0
    const tB = new Date(b.timestamp || b.date).getTime() || 0
    return tA - tB
  })
  return sorted[sorted.length - 1]
}

export function extractLocalDate(v) {
  if (!v) return ''
  const s = String(v).trim()
  if (s.includes('T')) {
    const d = new Date(s)
    if (!Number.isNaN(d.getTime())) {
      const year = d.getFullYear()
      const month = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      return `${year}-${month}-${day}`
    }
  }
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : ''
}

export function extractLocalTime(v) {
  if (!v) return ''
  const s = String(v).trim()
  if (s.includes('T')) {
    const d = new Date(s)
    if (!Number.isNaN(d.getTime())) {
      const hours = String(d.getHours()).padStart(2, '0')
      const mins = String(d.getMinutes()).padStart(2, '0')
      const secs = String(d.getSeconds()).padStart(2, '0')
      return `${hours}:${mins}:${secs}`
    }
  }
  const m = s.match(/(\d{2}):(\d{2})(?::(\d{2}))?/)
  if (m) {
    return m[3] !== undefined ? `${m[1]}:${m[2]}:${m[3]}` : `${m[1]}:${m[2]}:00`
  }
  return ''
}

// Pure row normalizer for work orders (moved verbatim out of the
// WorkOrders component to meet the complexity gate; params only,
// no component state, no side effects).
export function normalizeWorkOrderRow(r) {
  const jobId = r.Job_ID || r['Job ID'] || r.WO_ID || (r.id ? `JOB-${String(r.id).slice(0, 8)}` : 'JOB-00000000-0000')
  const technicians = r.Technicians || r['Technicians'] || r.Tech || ''
  const rawComment = r.Comment || r['Comment'] || r.Problem || r.Detail || ''
  const parsedStatusHistory = parseStatusHistory(r)
  const parsedInterruptions = parseInterruptionLogs(r)
  const woMeta = parseWoMeta(r)
  // Always try the tag first: a brace-leading comment that is not valid JSON
  // is plain text and its tag is the live daily-log store (BUG-050).
  const taggedDailyLogs = typeof rawComment === 'string'
    ? extractDailyLogsFromTag(rawComment)
    : null
  let jsonDailyLogs = null
  let isJsonComment = false
  if (typeof rawComment === 'string' && rawComment.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawComment)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        isJsonComment = true
        if (Array.isArray(parsed.daily_logs)) jsonDailyLogs = parsed.daily_logs
      }
    } catch {}
  }
  const comment = typeof rawComment === 'string' && !isJsonComment
    ? stripDailyLogsTag(stripWoMetaTag(stripInterruptionLogsTag(stripStatusHistTag(rawComment))))
    : rawComment
  const rawDailyLogs = (Array.isArray(taggedDailyLogs)
    ? taggedDailyLogs
    : (Array.isArray(jsonDailyLogs)
        ? jsonDailyLogs
        : (r.DailyLogs || r.daily_logs || r['Daily Logs'] || r.dailyLogs || null))) || null
  const normalizedDailyLogs = typeof rawDailyLogs === 'object' && rawDailyLogs !== null ? JSON.stringify(rawDailyLogs) : (rawDailyLogs || '')
  const isoStartTime = typeof r.StartTime === 'string' && r.StartTime.includes('T') ? r.StartTime : ''
  const isoEndTime = typeof r.EndTime === 'string' && r.EndTime.includes('T') ? r.EndTime : ''
  const dateStartHasTime = typeof r.DateStart === 'string' && r.DateStart.includes('T')
  const dateEndHasTime = typeof r.DateEnd === 'string' && r.DateEnd.includes('T')
  const startTimestamp = r.StartTimestamp || r['Start Timestamp'] || (dateStartHasTime ? r.DateStart : '') || isoStartTime || r.DateStart || ''
  const endTimestamp = r.EndTimestamp || r['End Timestamp'] || (dateEndHasTime ? r.DateEnd : '') || isoEndTime || r.DateEnd || ''

  const rawStartDate = r.StartDate || r['Start Date'] || ''
  const startDate = (rawStartDate && !rawStartDate.includes('T')) ? rawStartDate : (extractLocalDate(startTimestamp || rawStartDate) || '')

  const rawStartTime = r.StartTime || r['Start Time'] || ''
  const startTime = (rawStartTime && !rawStartTime.includes('T')) ? rawStartTime : (extractLocalTime(startTimestamp) || extractLocalTime(rawStartTime) || '')

  const rawEndDate = r.EndDate || r['End Date'] || ''
  const endDate = (rawEndDate && !rawEndDate.includes('T')) ? rawEndDate : (extractLocalDate(endTimestamp || rawEndDate) || '')

  const rawEndTime = r.EndTime || r['End Time'] || ''
  const endTime = (rawEndTime && !rawEndTime.includes('T')) ? rawEndTime : (extractLocalTime(endTimestamp) || extractLocalTime(rawEndTime) || '')

  const rawWorkingDuration = r.WorkingDurationText ?? r['Working Duration Text'] ?? woMeta?.working_duration_text
  let workingDurationText = ''
  if (rawWorkingDuration !== undefined && rawWorkingDuration !== null && rawWorkingDuration !== '') {
    workingDurationText = String(rawWorkingDuration)
  } else if (typeof r.Duration === 'number' && Number.isFinite(r.Duration) && r.Duration !== 0) {
    workingDurationText = `${r.Duration} ชม.`
  } else if (r.Duration) {
    workingDurationText = String(r.Duration)
  }

  const normalizedStatus = r.Status || r.status || 'IN_PROGRESS'
  const resolvedRollNo = r.RollNo ?? r.roll_no ?? woMeta?.roll_no
  const resolvedCreatedBy = r.CreatedBy || r.created_by || r.Requester || woMeta?.created_by
  const resolvedCompletedBy = r.CompletedBy || woMeta?.completed_by
  const resolvedCancellationReason = r.CancellationReason || woMeta?.cancellation_reason

  return {
    ...r,
    Status: normalizedStatus,
    Job_ID: jobId,
    Technicians: technicians,
    Comment: comment,
    DailyLogs: normalizedDailyLogs,
    daily_logs: normalizedDailyLogs,
    StartDate: startDate,
    StartTime: startTime,
    StartTimestamp: startTimestamp,
    EndDate: endDate,
    EndTime: endTime,
    EndTimestamp: endTimestamp,
    WorkingDurationText: workingDurationText,
    ...(resolvedRollNo !== undefined && resolvedRollNo !== '' ? { RollNo: resolvedRollNo, roll_no: resolvedRollNo } : {}),
    ...(resolvedCreatedBy ? { CreatedBy: resolvedCreatedBy } : {}),
    ...(resolvedCompletedBy ? { CompletedBy: resolvedCompletedBy } : {}),
    ...(resolvedCancellationReason ? { CancellationReason: resolvedCancellationReason } : {}),
    ...(typeof (r.WorkingHoursDecimal ?? woMeta?.working_hours_decimal) === 'number' ? { WorkingHoursDecimal: r.WorkingHoursDecimal ?? woMeta?.working_hours_decimal } : {}),
    ...(parsedStatusHistory.length > 0 ? { StatusHistory: parsedStatusHistory } : {}),
    ...(parsedInterruptions.length > 0 ? { Interruption_Logs: parsedInterruptions } : {}),
  }
}

export const KNOWN_PROBLEM_CAUSES = new Set(['คน', 'เครื่องจักร', 'วัตถุดิบ'])

export function isKnownProblemCause(value) {
  return KNOWN_PROBLEM_CAUSES.has(String(value || '').trim())
}
