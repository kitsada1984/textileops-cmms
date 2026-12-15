import { isSystemWorkOrder, calculateSlaPerformance } from '../../api/entities'
import {
  normalizeWorkOrderRow,
  hasAssignedTechnicians,
  extractLocalDate,
  getWorkOrderDetails,
  getLatestDailyLog,
  isDeletedRecord,
} from './workOrderNormalize.js'
import { normalizeRepairRecord } from '../../modules/repair'

export const DEFAULT_KPI_TARGETS = {
  REPAIR: 1.0,
  DESIGN: 3.0,
  PM: 2.0,
  SETUP: 1.0,
}

export const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
]

export const THAI_MONTHS_FULL = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
]

export const JOB_TYPE_META = [
  { key: 'REPAIR', icon: '🛠️', title: 'งานแจ้งซ่อม (Repair)', shortLabel: 'แจ้งซ่อม', accent: 'blue', barClass: 'bg-blue-500' },
  { key: 'DESIGN', icon: '🎨', title: 'งานปรับแบบ (Design)', shortLabel: 'ปรับแบบ', accent: 'purple', barClass: 'bg-purple-500' },
  { key: 'PM', icon: '🧹', title: 'PM / ล้างเครื่อง', shortLabel: 'PM / ล้างเครื่อง', accent: 'emerald', barClass: 'bg-emerald-500' },
  { key: 'SETUP', icon: '⚙️', title: 'เตรียมเครื่อง (Setup)', shortLabel: 'เตรียมเครื่อง', accent: 'indigo', barClass: 'bg-indigo-500' },
]

export const DASHBOARD_STATUS_OPTIONS = [
  {
    value: 'PENDING',
    label: 'รออนุมัติ(RR)',
    fullLabel: 'รออนุมัติแจ้งซ่อม (Pending)',
    dotColor: '#f43f5e',
    segClass: 'bg-rose-500',
    badgeClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
  },
  {
    value: 'IN_PROGRESS',
    label: 'กำลังทำ',
    fullLabel: 'กำลังปฏิบัติงาน (In Progress)',
    dotColor: '#f59e0b',
    segClass: 'bg-amber-500',
    badgeClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
  },
  {
    value: 'WAITING_TECH',
    label: 'รอช่าง',
    fullLabel: 'รอช่าง (Waiting Tech)',
    dotColor: '#f97316',
    segClass: 'bg-orange-500',
    badgeClass: 'bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30',
  },
  {
    value: 'WAITING_PARTS',
    label: 'รออะไหล่',
    fullLabel: 'รออะไหล่ (Waiting Parts)',
    dotColor: '#a855f7',
    segClass: 'bg-purple-500',
    badgeClass: 'bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30',
  },
  {
    value: 'WAITING_SUMMARY',
    label: 'รอสรุป',
    fullLabel: 'รอสรุป (Waiting Summary)',
    dotColor: '#3b82f6',
    segClass: 'bg-blue-500',
    badgeClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30',
  },
  {
    value: 'WAITING_DYE_TEST',
    label: 'รอเทส-ย้อม',
    fullLabel: 'รอเทส-ย้อม (Waiting Dye Test)',
    dotColor: '#14b8a6',
    segClass: 'bg-teal-500',
    badgeClass: 'bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-500/30',
  },
  {
    value: 'COMPLETED',
    label: 'เสร็จสิ้น',
    fullLabel: 'เสร็จสิ้น / สำเร็จ (Completed)',
    dotColor: '#10b981',
    segClass: 'bg-emerald-500',
    badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  },
  {
    value: 'CANCELLED',
    label: 'ยกเลิก',
    fullLabel: 'ยกเลิก / ไม่อนุมัติ (Cancelled)',
    dotColor: '#64748b',
    segClass: 'bg-slate-400 dark:bg-slate-600',
    badgeClass: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30',
  },
]

const STATUS_META_BY_KEY = Object.fromEntries(
  DASHBOARD_STATUS_OPTIONS.map((s) => [s.value, s])
)

const STATUS_ALIAS_MAP = {
  PENDING: 'PENDING',
  รออนุมัติ: 'PENDING',
  รออนุมัติแจ้งซ่อม: 'PENDING',
  รอแก้ไข: 'PENDING',
  IN_PROGRESS: 'IN_PROGRESS',
  OPEN: 'IN_PROGRESS',
  OVERDUE: 'IN_PROGRESS',
  กำลังทำ: 'IN_PROGRESS',
  กำลังแก้ไข: 'IN_PROGRESS',
  WAITING_TECH: 'WAITING_TECH',
  รอช่าง: 'WAITING_TECH',
  WAIT_PARTS: 'WAITING_PARTS',
  WAITING_PARTS: 'WAITING_PARTS',
  รออะไหล่: 'WAITING_PARTS',
  WAITING_SUMMARY: 'WAITING_SUMMARY',
  รอสรุป: 'WAITING_SUMMARY',
  WAITING_DYE_TEST: 'WAITING_DYE_TEST',
  'รอเทส-ย้อม': 'WAITING_DYE_TEST',
  รอเทสย้อม: 'WAITING_DYE_TEST',
  COMPLETED: 'COMPLETED',
  เสร็จสิ้น: 'COMPLETED',
  ซ่อมเสร็จ: 'COMPLETED',
  แก้ไขสำเร็จ: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  ยกเลิก: 'CANCELLED',
  REJECTED: 'CANCELLED',
  ไม่อนุมัติ: 'CANCELLED',
}

const STEP_BY_STATUS = {
  PENDING: { step: 1, label: 'ขั้น 1/4 · รอหัวหน้าอนุมัติ' },
  WAITING_PARTS: { step: 2, label: 'ขั้น 2/4 · รอเบิกอะไหล่' },
  IN_PROGRESS: { step: 3, label: 'ขั้น 3/4 · กำลังปฏิบัติงาน' },
  WAITING_SUMMARY: { step: 3, label: 'ขั้น 3/4 · รอสรุปปิดงาน' },
  WAITING_DYE_TEST: { step: 3, label: 'ขั้น 3/4 · รอผลเทส-ย้อม' },
  COMPLETED: { step: 4, label: 'ขั้น 4/4 · ปิดงานสำเร็จ' },
  CANCELLED: { step: 4, label: 'ปิดรายการ (ยกเลิก)' },
}

/**
 * Parses a date or timestamp into yyyy-MM-dd (CE local calendar), supporting ISO,
 * yyyy-MM-dd, Buddhist Era years (>2400), and DD/MM/YYYY strings.
 */
export function parseDateKey(val) {
  if (!val) return ''
  const s = String(val).trim()
  if (!s) return ''

  const localIso = extractLocalDate(s)
  if (localIso) {
    const yr = parseInt(localIso.slice(0, 4), 10)
    if (yr > 2400) return `${yr - 543}${localIso.slice(4)}`
    return localIso
  }

  const slashMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  if (slashMatch) {
    const day = slashMatch[1].padStart(2, '0')
    const month = slashMatch[2].padStart(2, '0')
    let yr = parseInt(slashMatch[3], 10)
    if (yr > 2400) yr -= 543
    return `${yr}-${month}-${day}`
  }

  return ''
}

/**
 * Normalizes both Work Order and Repair Request status codes/labels into one of the
 * 8 canonical dashboard status buckets.
 */
export function normalizeDashboardStatus(rawStatus, { hasTech = false } = {}) {
  const raw = String(rawStatus || '').trim()
  const upper = raw.toUpperCase()
  if (upper === 'APPROVED' || raw === 'อนุมัติแล้ว') {
    const value = hasTech ? 'IN_PROGRESS' : 'WAITING_TECH'
    return {
      ...STATUS_META_BY_KEY[value],
      isCompleted: false,
      isCancelled: false,
      isRejected: false,
      displayNote: 'อนุมัติแล้ว',
    }
  }

  const mapped = STATUS_ALIAS_MAP[upper] || STATUS_ALIAS_MAP[raw] || 'IN_PROGRESS'
  const meta = STATUS_META_BY_KEY[mapped] || STATUS_META_BY_KEY.IN_PROGRESS
  return {
    ...meta,
    isCompleted: mapped === 'COMPLETED',
    isCancelled: mapped === 'CANCELLED',
    isRejected: upper === 'REJECTED' || raw === 'ไม่อนุมัติ',
    displayNote: '',
  }
}

function getStepInfo(statusValue, hasTech) {
  if (statusValue === 'WAITING_TECH') {
    return hasTech
      ? { step: 2, label: 'ขั้น 2/4 · มอบหมายช่างแล้ว' }
      : { step: 1, label: 'ขั้น 1/4 · รอจัดช่าง' }
  }
  return STEP_BY_STATUS[statusValue] || STEP_BY_STATUS.IN_PROGRESS
}

function parseJsonCommentMeta(rawComment) {
  if (!rawComment || typeof rawComment !== 'string') return null
  const trimmed = rawComment.trim()
  if (!trimmed.startsWith('{')) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    return null
  }
}

function resolveTaskSla(slaCandidate, statusMeta, kpiTargets) {
  const rawSla = calculateSlaPerformance(slaCandidate, kpiTargets, 12)
  if (statusMeta.isCancelled) {
    // Cancelled/Rejected tickets must never count as SLA overdue warnings.
    return {
      ...rawSla,
      isOnTime: false,
      isOverdue: false,
      isEvaluated: false,
    }
  }
  return {
    ...rawSla,
    isOverdue: !rawSla.isOnTime,
    isEvaluated: true,
  }
}

function normalizeJobTypeCode(rawType) {
  const code = String(rawType || 'REPAIR').trim().toUpperCase()
  return ['REPAIR', 'DESIGN', 'PM', 'SETUP'].includes(code) ? code : 'REPAIR'
}

function pickStr(...candidates) {
  for (const c of candidates) {
    if (c !== undefined && c !== null) {
      const s = String(c).trim()
      if (s) return s
    }
  }
  return ''
}

function extractWorkOrderRepairMeta(rawJob, job, woIdUpper) {
  const commentMeta = parseJsonCommentMeta(rawJob.Comment || job.Comment)
  const linkedReqNo = pickStr(commentMeta?.request_no, woIdUpper.startsWith('WO-RR') ? woIdUpper.slice(3) : '')
  const linkedReqId = commentMeta?.req_id !== undefined && commentMeta?.req_id !== null ? String(commentMeta.req_id).trim() : ''
  const isFromRepair = Boolean(woIdUpper.startsWith('WO-RR') || commentMeta?.synced_from_repair || linkedReqNo)
  return { linkedReqNo, linkedReqId, isFromRepair }
}

function resolveDateMeta(startRaw, endRaw, createdRaw) {
  const startDate = parseDateKey(startRaw)
  const endDate = parseDateKey(endRaw)
  const createdDate = parseDateKey(createdRaw)
  const dateKey = startDate || endDate || createdDate || ''
  return {
    startDate,
    endDate,
    dateKey,
    year: dateKey ? parseInt(dateKey.slice(0, 4), 10) : null,
    month: dateKey ? parseInt(dateKey.slice(5, 7), 10) : null,
  }
}

function buildWorkOrderTask(rawJob, kpiTargets) {
  const job = normalizeWorkOrderRow(rawJob)
  const techText = pickStr(job.Technicians, job.Tech)
  const hasTech = hasAssignedTechnicians(job)
  const statusMeta = normalizeDashboardStatus(job.Status, { hasTech })
  const woIdRaw = pickStr(job.WO_ID, job.Job_ID, job['Job ID'])
  const { linkedReqNo, linkedReqId, isFromRepair } = extractWorkOrderRepairMeta(rawJob, job, woIdRaw.toUpperCase())

  const dates = resolveDateMeta(
    pickStr(job.StartDate, job.StartTimestamp, job.DateStart, job.StartTime),
    pickStr(job.EndDate, job.EndTimestamp, job.DateEnd, job.EndTime, job.completed_at),
    pickStr(job.CreatedAt, job.created_at),
  )
  const sla = resolveTaskSla(job, statusMeta, kpiTargets)
  const hours = parseFloat(job.WorkingHoursDecimal || job.Duration || sla.netHoursDecimal) || 0

  return {
    key: `WO:${pickStr(job.id, job._id, woIdRaw) || Math.random().toString(36).slice(2)}`,
    id: pickStr(job.id, job._id, woIdRaw),
    code: pickStr(job.Job_ID, woIdRaw, 'WO'),
    source: 'WORK_ORDER',
    sourceLabel: isFromRepair ? 'แจ้งซ่อม → ใบสั่งงาน' : 'ใบสั่งงาน',
    isFromRepair,
    linkedRequestNo: linkedReqNo,
    linkedRequestId: linkedReqId,
    jobType: normalizeJobTypeCode(job.JobType),
    status: statusMeta.value,
    statusMeta,
    isCompleted: statusMeta.isCompleted,
    isCancelled: statusMeta.isCancelled,
    isActive: !statusMeta.isCompleted && !statusMeta.isCancelled,
    mc: pickStr(job.MC, job.Machine_MC, '-'),
    ki: pickStr(job.KI, job.ki),
    design: pickStr(job.Design, job.design),
    rollNo: pickStr(job.RollNo, job.roll_no),
    location: pickStr(job.Location, job.location),
    details: getWorkOrderDetails(job),
    technicians: techText,
    problemCause: pickStr(job.ProblemCause, job.problem_cause),
    latestLog: getLatestDailyLog(job),
    ...dates,
    sla,
    workingHours: hours,
    stepInfo: getStepInfo(statusMeta.value, hasTech),
    ownerName: pickStr(job.CreatedBy, job.CompletedBy, 'ช่างประจำกะ'),
    raw: job,
  }
}

function buildRepairRequestTask(rawReq, kpiTargets) {
  const req = normalizeRepairRecord(rawReq)
  const techText = pickStr(req.technician_name, req.completed_by)
  const hasTech = Boolean(techText)
  const statusMeta = normalizeDashboardStatus(req.status, { hasTech })
  const isClosed = statusMeta.isCompleted || statusMeta.isCancelled
  const startIso = pickStr(req.approved_at, req.created_at, req.updated_at)
  const endIso = isClosed ? pickStr(req.completed_at) : ''
  const dates = resolveDateMeta(startIso, endIso, pickStr(req.created_at))

  const sla = resolveTaskSla(
    {
      JobType: 'REPAIR',
      Status: statusMeta.value,
      Technicians: techText,
      StartTimestamp: startIso,
      EndTimestamp: endIso,
      WorkingHoursDecimal: statusMeta.isCompleted ? req.net_working_hours : undefined,
      Interruption_Logs: req.interruption_logs || [],
    },
    statusMeta,
    kpiTargets,
  )
  const hours = parseFloat((statusMeta.isCompleted ? req.net_working_hours : 0) || sla.netHoursDecimal) || 0
  const fallbackLogText = pickStr(req.repair_details, req.approval_notes)
  const reqIdStr = pickStr(req.id, req._id, req.request_no)

  return {
    key: `RR:${reqIdStr || Math.random().toString(36).slice(2)}`,
    id: req.id || req._id || req.request_no,
    code: pickStr(req.request_no, `RR-${reqIdStr.slice(0, 6)}`),
    source: 'REPAIR_REQUEST',
    sourceLabel: 'ใบแจ้งซ่อม',
    isFromRepair: true,
    linkedRequestNo: pickStr(req.request_no),
    linkedRequestId: pickStr(req.id),
    jobType: 'REPAIR',
    status: statusMeta.value,
    statusMeta,
    isCompleted: statusMeta.isCompleted,
    isCancelled: statusMeta.isCancelled,
    isActive: !statusMeta.isCompleted && !statusMeta.isCancelled,
    mc: pickStr(req.machine_mc, req.MC, '-'),
    ki: pickStr(req.KI, req.ki),
    design: pickStr(req.Design, req.design),
    rollNo: pickStr(req.roll_no, req.RollNo),
    location: pickStr(req.cylinder_location),
    details: pickStr(req.problem_description, req.repair_details, '-'),
    technicians: techText,
    problemCause: pickStr(req.problem_cause, req.ProblemCause),
    latestLog: fallbackLogText ? { details: fallbackLogText, date: dates.endDate || dates.startDate } : null,
    ...dates,
    sla,
    workingHours: hours,
    stepInfo: getStepInfo(statusMeta.value, hasTech),
    ownerName: pickStr(req.reported_by, req.completed_by, 'ผู้แจ้งซ่อม'),
    raw: req,
  }
}

/**
 * Unifies Work Orders (`allJobs`) and Repair Requests (`repairRequests`) into one
 * deduplicated list across ALL statuses (including COMPLETED, CANCELLED, REJECTED).
 */
export function buildDashboardTasks({
  allJobs = [],
  repairRequests = [],
  repairsLoaded,
  kpiTargets = DEFAULT_KPI_TARGETS,
} = {}) {
  const activeRepairSet = new Set()
  const activeRepairNoSet = new Set()
  const cleanRepairRequests = (Array.isArray(repairRequests) ? repairRequests : []).filter((req) => {
    if (!req || isDeletedRecord(req)) return false
    return true
  })

  cleanRepairRequests.forEach((req) => {
    const reqNo = String(req.request_no || '').trim().toUpperCase()
    const reqId = req.id !== undefined && req.id !== null ? String(req.id).trim() : ''
    if (reqNo) activeRepairNoSet.add(reqNo)
    if (reqId) activeRepairSet.add(reqId)
  })

  const hasLoadedRepairs = repairsLoaded !== undefined
    ? Boolean(repairsLoaded)
    : cleanRepairRequests.length > 0

  const validJobs = (Array.isArray(allJobs) ? allJobs : []).filter((j) => {
    if (!j || isDeletedRecord(j) || isSystemWorkOrder(j)) return false

    // Defensive dashboard filter: if work order was synced from a repair request,
    // but repairRequests has loaded and no matching active repair request exists,
    // it was deleted in the repair menu -> exclude from dashboard tasks
    if (hasLoadedRepairs) {
      const woIdRaw = String(j.WO_ID || j.Job_ID || j['Job ID'] || '').toUpperCase()
      const commentMeta = parseJsonCommentMeta(j.Comment)
      const linkedReqNo = (commentMeta?.request_no || (woIdRaw.startsWith('WO-RR') ? woIdRaw.slice(3) : '')).trim().toUpperCase()
      const linkedReqId = commentMeta?.req_id !== undefined && commentMeta?.req_id !== null ? String(commentMeta.req_id).trim() : ''
      const isFromRepair = Boolean(woIdRaw.startsWith('WO-RR') || commentMeta?.synced_from_repair || linkedReqNo)

      if (isFromRepair) {
        const matchesNo = linkedReqNo && activeRepairNoSet.has(linkedReqNo)
        const matchesId = linkedReqId && activeRepairSet.has(linkedReqId)
        if (!matchesNo && !matchesId) {
          return false
        }
      }
    }

    return true
  })

  const woTasks = validJobs.map((j) => buildWorkOrderTask(j, kpiTargets))

  const syncedReqNos = new Set()
  const syncedReqIds = new Set()
  woTasks.forEach((t) => {
    if (t.linkedRequestNo) syncedReqNos.add(t.linkedRequestNo.toUpperCase())
    if (t.linkedRequestId) syncedReqIds.add(String(t.linkedRequestId))
    const codeUpper = String(t.code || '').toUpperCase()
    if (codeUpper.startsWith('WO-RR')) syncedReqNos.add(codeUpper.slice(3))
  })

  const rrTasks = []
  cleanRepairRequests.forEach((req) => {
    const reqNo = String(req.request_no || '').trim().toUpperCase()
    const reqId = req.id !== undefined && req.id !== null ? String(req.id).trim() : ''
    if ((reqNo && syncedReqNos.has(reqNo)) || (reqId && syncedReqIds.has(reqId))) {
      return
    }
    rrTasks.push(buildRepairRequestTask(req, kpiTargets))
  })

  return [...woTasks, ...rrTasks].sort((a, b) => (b.dateKey || '').localeCompare(a.dateKey || ''))
}

/**
 * Extracts distinct sorted years present in tasks (descending), always including fallbackYear.
 */
export function getAvailableYears(tasks = [], fallbackYear = new Date().getFullYear()) {
  const set = new Set([fallbackYear])
  tasks.forEach((t) => {
    if (Number.isInteger(t.year) && t.year > 1900 && t.year < 2300) {
      set.add(t.year)
    }
  })
  return Array.from(set).sort((a, b) => b - a)
}

/**
 * Filters unified dashboard tasks by Job Type, Source ('ALL'|'WORK_ORDER'|'REPAIR_REQUEST'),
 * and optional inclusive [startDate, endDate] range on resolved `dateKey`.
 */
export function filterDashboardTasks(tasks = [], { jobType = 'ALL', source = 'ALL', startDate = '', endDate = '' } = {}) {
  return tasks.filter((t) => {
    if (jobType && jobType !== 'ALL' && t.jobType !== jobType) return false
    if (source === 'WORK_ORDER' && t.source !== 'WORK_ORDER') return false
    if (source === 'REPAIR_REQUEST' && t.source !== 'REPAIR_REQUEST' && !t.isFromRepair) return false

    if (startDate || endDate) {
      if (!t.dateKey) return false
      if (startDate && t.dateKey < startDate) return false
      if (endDate && t.dateKey > endDate) return false
    }
    return true
  })
}

function emptyStatusCounts() {
  return {
    PENDING: 0,
    IN_PROGRESS: 0,
    WAITING_TECH: 0,
    WAITING_PARTS: 0,
    WAITING_SUMMARY: 0,
    WAITING_DYE_TEST: 0,
    COMPLETED: 0,
    CANCELLED: 0,
  }
}

function buildMetricSummary(list, defaultTargetDays = 1.0) {
  const total = list.length
  const completed = list.filter((t) => t.isCompleted).length
  const cancelled = list.filter((t) => t.isCancelled).length
  const active = total - completed - cancelled

  let onTime = 0
  let overdue = 0
  let slaEligible = 0
  let totalHours = 0
  let hoursCount = 0

  list.forEach((t) => {
    if (t.sla.isEvaluated) {
      slaEligible += 1
      if (t.sla.isOnTime) onTime += 1
      else overdue += 1
    }
    if (t.workingHours > 0) {
      totalHours += t.workingHours
      hoursCount += 1
    }
  })

  const rate = slaEligible > 0 ? Math.round((onTime / slaEligible) * 100) : 0
  const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0
  const avgHours = hoursCount > 0 ? (totalHours / hoursCount).toFixed(1) : '—'

  return {
    total,
    active,
    completed,
    cancelled,
    onTime,
    overdue,
    slaEligible,
    rate,
    completionRate,
    avgDurationText: avgHours !== '—' ? `${avgHours} ชม.` : '—',
    targetDays: defaultTargetDays,
  }
}

/**
 * Computes 12 monthly progress buckets for `displayYear` with status segments,
 * 4-job-type sub-breakdowns (for hover popovers), completion %, and SLA %.
 */
export function computeMonthlyProgress(tasks = [], displayYear, { startDate = '', endDate = '' } = {}) {
  return THAI_MONTHS_SHORT.map((shortLabel, idx) => {
    const monthNum = idx + 1
    const mm = String(monthNum).padStart(2, '0')
    const monthStart = `${displayYear}-${mm}-01`
    const monthEnd = `${displayYear}-${mm}-31`
    const inRange = (!endDate || monthStart <= endDate) && (!startDate || monthEnd >= startDate)

    const monthTasks = tasks.filter((t) => t.year === displayYear && t.month === monthNum)
    const statusCounts = emptyStatusCounts()
    monthTasks.forEach((t) => {
      if (statusCounts[t.status] !== undefined) statusCounts[t.status] += 1
    })

    const summary = buildMetricSummary(monthTasks)
    const typeBreakdown = JOB_TYPE_META.map((tm) => {
      const ofType = monthTasks.filter((t) => t.jobType === tm.key)
      const completedOfType = ofType.filter((t) => t.isCompleted).length
      const cancelledOfType = ofType.filter((t) => t.isCancelled).length
      return {
        ...tm,
        total: ofType.length,
        completed: completedOfType,
        active: ofType.length - completedOfType - cancelledOfType,
        cancelled: cancelledOfType,
        pct: ofType.length > 0 ? Math.round((completedOfType / ofType.length) * 100) : null,
      }
    })

    const denom = summary.total || 1
    const segments = [
      { key: 'COMPLETED', label: 'เสร็จสิ้น', count: statusCounts.COMPLETED, pct: (statusCounts.COMPLETED / denom) * 100, segClass: STATUS_META_BY_KEY.COMPLETED.segClass },
      { key: 'IN_PROGRESS', label: 'กำลังทำ', count: statusCounts.IN_PROGRESS, pct: (statusCounts.IN_PROGRESS / denom) * 100, segClass: STATUS_META_BY_KEY.IN_PROGRESS.segClass },
      { key: 'WAIT_TECH_SUM', label: 'รอช่าง/สรุป', count: statusCounts.WAITING_TECH + statusCounts.WAITING_SUMMARY, pct: ((statusCounts.WAITING_TECH + statusCounts.WAITING_SUMMARY) / denom) * 100, segClass: STATUS_META_BY_KEY.WAITING_TECH.segClass },
      { key: 'WAITING_PARTS', label: 'รออะไหล่', count: statusCounts.WAITING_PARTS, pct: (statusCounts.WAITING_PARTS / denom) * 100, segClass: STATUS_META_BY_KEY.WAITING_PARTS.segClass },
      { key: 'WAITING_DYE_TEST', label: 'รอเทส-ย้อม', count: statusCounts.WAITING_DYE_TEST, pct: (statusCounts.WAITING_DYE_TEST / denom) * 100, segClass: STATUS_META_BY_KEY.WAITING_DYE_TEST.segClass },
      { key: 'PENDING', label: 'รออนุมัติ(RR)', count: statusCounts.PENDING, pct: (statusCounts.PENDING / denom) * 100, segClass: STATUS_META_BY_KEY.PENDING.segClass },
      { key: 'CANCELLED', label: 'ยกเลิก', count: statusCounts.CANCELLED, pct: (statusCounts.CANCELLED / denom) * 100, segClass: STATUS_META_BY_KEY.CANCELLED.segClass },
    ].filter((seg) => seg.count > 0)

    return {
      month: monthNum,
      shortLabel,
      fullLabel: `${THAI_MONTHS_FULL[idx]} ${displayYear + 543}`,
      inRange,
      total: summary.total,
      active: summary.active,
      completed: summary.completed,
      cancelled: summary.cancelled,
      overdue: summary.overdue,
      completionPct: summary.total > 0 ? summary.completionRate : null,
      slaRate: summary.slaEligible > 0 ? summary.rate : null,
      statusCounts,
      typeBreakdown,
      segments,
    }
  })
}

const KNOWN_DASHBOARD_CAUSES = new Set(['คน', 'เครื่องจักร', 'วัตถุดิบ'])

function buildCauseEntry(tasks, totalAll, key) {
  const matched = tasks.filter((t) =>
    key === 'UNSPECIFIED'
      ? !KNOWN_DASHBOARD_CAUSES.has(String(t.problemCause || '').trim())
      : t.problemCause === key,
  )
  const m = buildMetricSummary(matched)
  return {
    key,
    total: m.total,
    percentage: totalAll > 0 ? Math.round((m.total / totalAll) * 100) : 0,
    exactPercentage: totalAll > 0 ? parseFloat(((m.total / totalAll) * 100).toFixed(1)) : 0,
    onTime: m.onTime,
    overdue: m.overdue,
    rate: m.rate,
    avgDurationText: m.avgDurationText,
  }
}

/**
 * Computes complete dashboard KPI, bottleneck status pipeline, 4-type breakdown,
 * cause analytics, and operational user metrics from filtered unified tasks.
 */
export function computeDashboardSummary(tasks = [], kpiTargets = DEFAULT_KPI_TARGETS) {
  const overall = buildMetricSummary(tasks)
  const statusCounts = emptyStatusCounts()
  tasks.forEach((t) => {
    if (statusCounts[t.status] !== undefined) statusCounts[t.status] += 1
  })

  const byType = {}
  JOB_TYPE_META.forEach((tm) => {
    const typeTasks = tasks.filter((t) => t.jobType === tm.key)
    const m = buildMetricSummary(typeTasks, kpiTargets[tm.key] || 1.0)
    const typeStatuses = emptyStatusCounts()
    typeTasks.forEach((t) => {
      if (typeStatuses[t.status] !== undefined) typeStatuses[t.status] += 1
    })
    byType[tm.key] = { ...m, key: tm.key, statusCounts: typeStatuses }
  })

  const causeStats = {
    personnel: buildCauseEntry(tasks, overall.total, 'คน'),
    machine: buildCauseEntry(tasks, overall.total, 'เครื่องจักร'),
    material: buildCauseEntry(tasks, overall.total, 'วัตถุดิบ'),
    unspecified: buildCauseEntry(tasks, overall.total, 'UNSPECIFIED'),
  }

  const userMap = {}
  tasks.forEach((t) => {
    userMap[t.ownerName] = (userMap[t.ownerName] || 0) + 1
  })
  const userMetrics = Object.entries(userMap)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)

  return {
    total: overall.total,
    active: overall.active,
    completed: overall.completed,
    cancelled: overall.cancelled,
    overdue: overall.overdue,
    overallRate: overall.rate,
    completionRate: overall.completionRate,
    avgDurationText: overall.avgDurationText,
    statusCounts,
    repair: byType.REPAIR,
    design: byType.DESIGN,
    pm: byType.PM,
    setup: byType.SETUP,
    causeStats,
    userMetrics,
  }
}

/**
 * Filters rows for the bottom Tracking Table by clicked month, status pill, or quick chip.
 */
export function filterTrackingRows(tasks = [], { selectedMonth = null, displayYear = null, quickChip = 'ALL', statusFilter = '' } = {}) {
  return tasks.filter((t) => {
    if (selectedMonth && (t.month !== selectedMonth || (displayYear && t.year !== displayYear))) {
      return false
    }
    if (Array.isArray(statusFilter)) {
      if (statusFilter.length > 0 && !statusFilter.includes(t.status)) return false
    } else if (statusFilter && t.status !== statusFilter) {
      return false
    }
    if (quickChip === 'PENDING_OR_OVERDUE') return t.isActive || t.sla.isOverdue
    if (quickChip === 'REPAIR_REQUEST') return t.isFromRepair || t.source === 'REPAIR_REQUEST'
    if (quickChip === 'COMPLETED') return t.isCompleted
    if (quickChip === 'CANCELLED') return t.isCancelled
    return true
  })
}
