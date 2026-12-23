import { useState, useMemo, useEffect, useCallback, useRef } from 'react'
import {
  WORK_ORDER_STATUS_OPTIONS,
  DEFAULT_ACTIVE_STATUS_FILTERS,
  isDefaultStatusSelection,
  isAdminUser,
  getWorkOrderStatusMeta,
  getWorkOrderDetails,
  getJobDailyLogs,
  getLatestDailyLog,
  isDeletedRecord,
  syncCommentDailyLogs,
  isKnownProblemCause,
} from './workOrderNormalize.js'

export { WORK_ORDER_STATUS_OPTIONS, DEFAULT_ACTIVE_STATUS_FILTERS, isDefaultStatusSelection, isAdminUser, getWorkOrderStatusMeta, getWorkOrderDetails, getJobDailyLogs, getLatestDailyLog }
import { filterWorkOrderJobs, toggleMultiFilterValue, nextMultiFilter, nextCauseFilter, getJobYear } from './workOrderFilters.js'
import { normalizeAllJobs, computeTypeCounts, computeStatusCounts, computeCauseCounts, saveKpiSettings, areKpiTargetsEqual } from './workOrderStats.js'
import { getJobInterruptions, computeCompleteDuration, closeActiveInterruptionsAt, REOPEN_CLEAR_FIELDS } from './workOrderInterruptions.js'
import { startInterruption, stopInterruption, addManualInterruption, deleteInterruption, resolveInterruptionStartContext, shouldWarnLinkedRepairSyncFailure } from './workOrderInterruptionHandlers.js'
import { resolveInterruptionAcceptAction, ASSIGNED_WORKORDER_ROUTE_TYPES } from './workOrderInterruptionRouting.js'
import { readLiveSourceJobResult, createWorkOrderConflictError } from './workOrderLiveSource.js'
import { parseInterruptionTargetFromTitle } from './workOrderPendingMachines.js'
import { approveRepairRequest, isWorkOrderLinkedToRepair } from '../../modules/repair/repairLifecycle.js'
import { createClientEntryId } from '../../modules/repair/statusHistory.js'
import { saveDailyLog, confirmCancelJob, deleteDailyLog, resolveDailyLogJob } from './workOrderDailyLogHandlers.js'
import { useDefaultTabSync, useDeepLinkSearch, useTechLoader, useTechRealtimeSync } from './workOrderLifecycle.js'
import { buildCompleteModalState, buildEditModalState, buildDailyLogModalState, fireOpenPrintModal, fireOpenInterruptionModal, resolvePagePerms } from './workOrderModalOpeners.js'
import { buildAddTechForm, buildEditTechForm, selectUserForTech, saveTech, deleteTech, loadTechData, TECH_LOAD_ERROR_KEYS } from './workOrderTechHandlers.js'
import { startJob, completeJob, quickStatusChange, resolveLinkedRepairRequestId, resolveInterruptionBusyExemptIds } from './workOrderSubmitHandlers.js'
import { reportDataLoadError, clearDataLoadError } from '../../stores/dataLoadErrors.js'
import { canUserCompleteJob, getCompletionPermissionNotice, isPrivilegedStaff, isUserAssignedTechnician } from './workOrderPermissions.js'
import { matchActiveMachine, matchEditActiveMachine } from './workOrderMachines.js'
import { confirmAndRemoveJob, saveEditJob, syncEditStatusOnTechToggle } from './workOrderEdit.js'
import { WorkOrderTechModal } from './WorkOrderTechModal.jsx'
import { WorkOrdersDashboard } from './WorkOrdersDashboard.jsx'
import { WorkOrdersHeader } from './WorkOrdersHeader.jsx'
import { WorkOrdersPrintModal } from './WorkOrdersPrintModal.jsx'
import { WorkOrdersReportBridge } from './WorkOrdersReportBridge.jsx'
import { WorkOrdersMachineDatalist } from './WorkOrdersMachineDatalist.jsx'
import { WorkOrdersCreateFab } from './WorkOrdersCreateFab.jsx'
import { WorkOrdersCreateModal } from './WorkOrdersCreateModal.jsx'
import { WorkOrdersCancelModal } from './WorkOrdersCancelModal.jsx'
import { WorkOrdersDailyLogModal } from './WorkOrdersDailyLogModal.jsx'
import { WorkOrdersInterruptionModal } from './WorkOrdersInterruptionModal.jsx'
import { WorkOrdersKpiModal } from './WorkOrdersKpiModal.jsx'
import { WorkOrdersEditModal } from './WorkOrdersEditModal.jsx'
import { WorkOrdersCompleteModal } from './WorkOrdersCompleteModal.jsx'
import { WorkOrdersRecords } from './WorkOrdersRecords.jsx'
import { WorkOrdersTechnicians } from './WorkOrdersTechnicians.jsx'
import { WorkOrdersSettings } from './WorkOrdersSettings.jsx'
import {
  Search,
  AlertCircle,
  FileSpreadsheet,
  Hourglass,
  Sparkles,
} from 'lucide-react'
import { format } from 'date-fns'
import useEntity from '../../hooks/useEntity'
import { useRealtimeTables } from '../../api/realtimeSync'
import {
  WorkOrderAPI,
  TechnicianAPI,
  RepairRequestAPI,
  SpareNeedleRequestAPI,
  PMPlanAPI,
  AuditLogAPI,
  WO_JOB_TYPE,
  TECH_SKILL_LEVELS,
  TECH_SPECIALIZATIONS,
  calculateSlaPerformance,
} from '../../api/entities'
import { buildTechnicianAvailabilityMap, parseTechNames } from './workOrderTechAvailability.js'
import { buildKiHistoryIndex } from './kiHistoryLookup.js'
import { useT } from '../../contexts/LanguageContext'
import usePagePerms from '../../hooks/usePagePerms'
import useDeviceView from '../../hooks/useDeviceView'
import { useToast } from '../../components/ui/Toast'
import { useAuth } from '../../contexts/AuthContext'
import { SHEET_EXPORTS } from '../../utils/sheetExportConfigs'
import RepairRequests from './RepairRequests'
import { notifyLineWorkOrderAssigned } from '../../utils/line'
import { syncPMWorkOrderToMonthlySchedule, removePMWorkOrderFromMonthlySchedule } from '../../components/pm/PMMonthlyScheduleView'

// BUG-012: the repair-request list feeds the 1-tech-1-machine availability
// map, so its load failure is tracked under its own banner key.
const REPAIR_LOAD_ERROR_KEY = 'workorders_repair_requests'

const DEFAULT_KPI_TARGETS = {
  REPAIR: 1.0,
  DESIGN: 3.0,
  PM: 2.0,
  SETUP: 1.0,
}

export const QUICK_INTERRUPTION_PRESETS = [
  { label: '🧵 ไปขึ้นด้าย', template: 'ไปขึ้นด้าย เครื่อง ' },
  { label: '🔧 ไปช่วยงานด่วนเครื่องอื่น', template: 'ไปช่วยงานด่วน เครื่อง ' },
  { label: '📦 รอเบิกอะไหล่ / รอเปิดสโตร์', template: 'รอเบิกอะไหล่ / รอเปิดห้องสโตร์' },
  { label: '⚡ ไฟดับ / ลมตก / สาธารณูปโภค', template: 'ระบบสาธารณูปโภคขัดข้อง (ไฟดับ/ลมตก)' },
  { label: '🧹 ทำความสะอาด / สลับกะ', template: 'ทำความสะอาด / สลับกะงาน' },
]

export const WORK_ORDER_TYPE_OPTIONS = [
  {
    value: 'REPAIR',
    label: 'แจ้งซ่อม',
    fullLabel: '🛠️ แจ้งซ่อม (Repair)',
    icon: '🛠️',
    activeClass: 'bg-blue-600 text-white border-blue-600 shadow-xs',
  },
  {
    value: 'DESIGN',
    label: 'ปรับแบบ',
    fullLabel: '🎨 ปรับแบบ (Design)',
    icon: '🎨',
    activeClass: 'bg-purple-600 text-white border-purple-600 shadow-xs',
  },
  {
    value: 'PM',
    label: 'PM / ล้างเครื่อง',
    fullLabel: '🧹 PM / ล้างเครื่อง',
    icon: '🧹',
    activeClass: 'bg-amber-600 text-white border-amber-600 shadow-xs',
  },
  {
    value: 'SETUP',
    label: 'เตรียมเครื่อง',
    fullLabel: '⚙️ เตรียมเครื่อง (Setup)',
    icon: '⚙️',
    activeClass: 'bg-indigo-600 text-white border-indigo-600 shadow-xs',
  },
]

/**
 * Normalizes any work order status code or Thai label into a standard metadata object.
 * Guarantees 100% backward compatibility with legacy 'IN_PROGRESS', 'COMPLETED', 'กำลังทำ', 'เสร็จสิ้น'.
 */

/**
 * Checks whether a job's type matches the selected type filter (string or array/set of types).
 * Supports multi-select, 100% backward compatible.
 */
export function matchesWorkOrderTypeFilter(jobType, filterValue = 'ALL') {
  if (!filterValue || filterValue === 'ALL') return true
  const norm = (String(jobType ?? '').trim() || 'REPAIR').toUpperCase()
  if (Array.isArray(filterValue) || filterValue instanceof Set) {
    const list = Array.isArray(filterValue) ? filterValue : Array.from(filterValue)
    if (list.length === 0 || list.includes('ALL')) return true
    return list.some((f) => String(f ?? '').trim().toUpperCase() === norm)
  }
  return String(filterValue ?? '').trim().toUpperCase() === norm
}

/**
 * Checks whether a job's status matches the selected status filter (string or array/set of statuses).
 * Supports multi-select, 100% backward compatible.
 */
export function matchesWorkOrderStatusFilter(jobStatus, filterValue = 'ALL') {
  if (!filterValue || filterValue === 'ALL') return true
  const jobMeta = getWorkOrderStatusMeta(jobStatus)

  if (Array.isArray(filterValue) || filterValue instanceof Set) {
    const list = Array.isArray(filterValue) ? filterValue : Array.from(filterValue)
    if (list.length === 0 || list.includes('ALL')) return true
    return list.some((f) => getWorkOrderStatusMeta(f).value === jobMeta.value)
  }

  const filterMeta = getWorkOrderStatusMeta(filterValue)
  return jobMeta.value === filterMeta.value
}

/**
 * Checks whether a job's problem cause matches the selected cause filter.
 * Supports: 'ALL' or empty (matches all), specific causes ('คน', 'เครื่องจักร', 'วัตถุดิบ'),
 * or 'UNSPECIFIED' (matches empty or unassigned cause).
 */
const KNOWN_PROBLEM_CAUSES = new Set(['คน', 'เครื่องจักร', 'วัตถุดิบ'])

export function resetRecordsFiltersAndOpen(setters, { search = '', causeFilters = [] } = {}) {
  setters.setTypeFilters([])
  setters.setStatusFilters([])
  setters.setSelectedYears([])
  setters.setDateFrom('')
  setters.setDateTo('')
  setters.setSearch(search)
  setters.setShowDeleted(false)
  setters.setCauseFilters(causeFilters)
  setters.setCauseFilter('')
  setters.setCurrentTab('records')
}

export function navigateFromDashboardTask(task, setters) {
  if (!task) return
  if (task.source === 'REPAIR_REQUEST') {
    setters.setCurrentTab('repair_requests')
    return
  }
  resetRecordsFiltersAndOpen(setters, { search: task.code || '' })
}

export function matchesWorkOrderProblemCauseFilter(jobCause, filterVal) {
  if (!filterVal || filterVal === 'ALL') return true
  const c = String(jobCause || '').trim()
  if (Array.isArray(filterVal) || filterVal instanceof Set) {
    const list = Array.isArray(filterVal) ? filterVal : Array.from(filterVal)
    if (list.length === 0 || list.includes('ALL')) return true
    return list.some((f) => {
      if (f === 'UNSPECIFIED') return !isKnownProblemCause(c)
      return c === f
    })
  }
  if (filterVal === 'UNSPECIFIED') {
    return !isKnownProblemCause(c)
  }
  return c === filterVal
}

/**
 * Computes breakdown metrics and SLA performance by problem cause (คน, เครื่องจักร, วัตถุดิบ, ยังไม่ระบุ).
 * Non-breaking pure calculation helper suitable for dashboard and unit testing.
 */
export function calculateProblemCauseStats(jobs = [], kpiTargets = DEFAULT_KPI_TARGETS) {
  const activeJobs = (jobs || []).filter((j) => !isDeletedRecord(j))
  const total = activeJobs.length

  const calcCauseKpi = (causeVal) => {
    const jobsOfCause = activeJobs.filter((j) => {
      const c = String(j?.ProblemCause || j?.problem_cause || '').trim()
      if (causeVal === 'UNSPECIFIED') return !isKnownProblemCause(c)
      return c === causeVal
    })
    const totalCount = jobsOfCause.length

    let onTimeCount = 0
    let overdueCount = 0
    let slaEligibleCount = 0
    let totalHours = 0
    let countWithDuration = 0

    jobsOfCause.forEach((j) => {
      const sla = calculateSlaPerformance(j, kpiTargets, 12)
      if (!sla.isCancelled) {
        slaEligibleCount += 1
        if (sla.isOnTime) onTimeCount += 1
        else overdueCount += 1
      }

      const durationVal = parseFloat(j?.WorkingHoursDecimal || j?.Duration || sla.netHoursDecimal) || 0
      if (durationVal > 0) {
        totalHours += durationVal
        countWithDuration += 1
      }
    })

    const rate = slaEligibleCount > 0 ? Math.round((onTimeCount / slaEligibleCount) * 100) : 0
    const percentage = total > 0 ? Math.round((totalCount / total) * 100) : 0
    const exactPercentage = total > 0 ? parseFloat(((totalCount / total) * 100).toFixed(1)) : 0
    const avgHours = countWithDuration > 0 ? (totalHours / countWithDuration).toFixed(1) : '—'
    const avgDurationText = avgHours !== '—' ? `${avgHours} ชม.` : '—'

    return {
      key: causeVal,
      total: totalCount,
      percentage,
      exactPercentage,
      onTime: onTimeCount,
      overdue: overdueCount,
      rate,
      avgDurationText,
    }
  }

  return {
    personnel: calcCauseKpi('คน'),
    machine: calcCauseKpi('เครื่องจักร'),
    material: calcCauseKpi('วัตถุดิบ'),
    unspecified: calcCauseKpi('UNSPECIFIED'),
  }
}

/**
 * Normalizes details text for work orders, safely extracting user-readable description
 * even if stored as JSON or under legacy column aliases (Problem, Detail, Details, etc.).
 */

/**
 * Safely parses and returns daily work progress logs from a work order record.
 * Supports JSON string or array, double-stringified JSON, and fallback metadata in Comment.
 */

/**
 * Returns the most recent daily work log entry, or null if none exist.
 * Sorts chronologically so the latest date/timestamp is consistently returned.
 */

export function buildCancelJobPayload(params = {}) {
  const { job, cancelDate, reason = '', technician = 'ผู้ยกเลิก' } = params || {}
  if (!job) return null
  const dateStr = cancelDate || format(new Date(), 'yyyy-MM-dd')
  const existingLogs = getJobDailyLogs(job)
  // One instant for the log entry, the closed interruptions and updated_at so
  // the audit trail, the lost time and the CAS version agree.
  const cancelIso = new Date().toISOString()
  // Cancelling ends the job the same way completing does: close every still-open
  // interruption here, or the lost time keeps accruing after the cancel.
  const existingInterruptions = getJobInterruptions(job)
  const closedInterruptions = closeActiveInterruptionsAt(existingInterruptions, cancelIso)
  // A stale cancel dialog can be confirmed after the row was completed; the
  // cancel must not keep the finished job's completion metrics.
  const wasCompleted = getWorkOrderStatusMeta(job.Status).isCompleted
  const newEntry = {
    id: createClientEntryId('DLOG'),
    date: dateStr,
    timestamp: cancelIso,
    status: 'CANCELLED',
    details: `[ยกเลิกใบสั่งงาน]: ${reason.trim()}`,
    hours: null,
    techs: [technician],
    recorded_by: technician,
  }
  const updatedLogs = [...existingLogs, newEntry]
  const logsJson = JSON.stringify(updatedLogs)
  const syncedComment = syncCommentDailyLogs(job.Comment, updatedLogs)
  return {
    ...job,
    ...(wasCompleted ? REOPEN_CLEAR_FIELDS : {}),
    Status: 'CANCELLED',
    ...(closedInterruptions !== existingInterruptions ? { Interruption_Logs: closedInterruptions } : {}),
    ...(syncedComment !== job.Comment ? { Comment: syncedComment } : {}),
    DailyLogs: logsJson,
    daily_logs: logsJson,
    CancellationReason: reason.trim(),
    UpdatedBy: technician,
    updated_at: cancelIso,
  }
}


/**
 * Maps a system user (e.g. from LINE Login) into technician form fields.
 */
export function buildTechFromUser(user = {}, currentForm = {}, { canManageRoutingIds = true } = {}) {
  const lineId = user.line_user_id || ''
  const displayName = user.full_name || user.line_display_name || user.username || ''
  return {
    ...currentForm,
    Name: currentForm.Name?.trim() ? currentForm.Name : displayName,
    Line_ID: canManageRoutingIds ? (lineId || currentForm.Line_ID || '') : (currentForm.Line_ID || ''),
    Avatar_URL: user.line_picture_url || currentForm.Avatar_URL || '',
    User_ID: user.id || currentForm.User_ID || '',
  }
}

/**
 * Finds users from the system who have logged in via LINE but are not yet registered as technicians.
 */
export function getUnregisteredLineUsers(systemUsers = [], technicians = []) {
  if (!Array.isArray(systemUsers)) return []
  const techLineIds = new Set(
    (technicians || [])
      .map((t) => (t.Line_ID || t.line_id || '').trim().toLowerCase())
      .filter(Boolean)
  )
  const techNames = new Set(
    (technicians || [])
      .map((t) => (t.Name || t.name || '').trim().toLowerCase())
      .filter(Boolean)
  )

  return systemUsers.filter((u) => {
    if (!u || !u.line_user_id) return false
    const normLineId = String(u.line_user_id).trim().toLowerCase()
    const normName = String(u.full_name || u.line_display_name || u.username || '').trim().toLowerCase()
    return !techLineIds.has(normLineId) && !techNames.has(normName)
  })
}


const DEFAULT_TECHS = []

// Legacy key names kept for the value locks in WorkOrders.test.js. The filter
// accordion is owned by WorkOrdersRecords, which persists its own open state
// under `gemma_wo_filter_open`; no parent state writes these keys anymore.
export const WO_FILTER_STORAGE_KEYS = {
  TYPE_OPEN: 'textileops_wo_filter_type_open',
  STATUS_OPEN: 'textileops_wo_filter_status_open',
  CAUSE_OPEN: 'textileops_wo_filter_cause_open',
}

/**
 * Extracts and deduplicates in-use machines (NewMC) from cylinders data.
 * Filters strictly for active running cylinders whose Machine_Ref starts with 'in-use'.
 */
export function extractInUseMachinesFromCylinders(cylinders = []) {
  if (!Array.isArray(cylinders)) return []
  const map = new Map()
  cylinders.forEach((cyl) => {
    const machineRef = String(cyl?.Machine_Ref || '').trim()
    const isRunning = machineRef.toLowerCase().startsWith('in-use')
    const mcCode = String(cyl?.NewMC || '').trim()
    if (isRunning && mcCode && !map.has(mcCode.toUpperCase())) {
      map.set(mcCode.toUpperCase(), {
        code: mcCode,
        machineRef,
        serial: cyl?.Serial_OLD || cyl?.Serial_NOW || '',
        location: cyl?.Location || '',
        standard: cyl?.Standard || '',
        diameter: cyl?.Diameter || '',
        gauge: cyl?.Gauge || '',
        type: cyl?.Type || '',
        raw: cyl,
      })
    }
  })
  return Array.from(map.values()).sort((a, b) =>
    a.code.localeCompare(b.code, 'th', { numeric: true })
  )
}

export default function WorkOrders({ defaultTab = 'records' }) {
  const { t } = useT()
  const { isMobile, isTablet, isDesktop } = useDeviceView()
  const { user } = useAuth()
  const toast = useToast()
  const pagePerms = usePagePerms('workorders')
  const { canAdd, canEdit, canDelete } = resolvePagePerms(pagePerms)

  // Entity Hook for WorkOrders
  const {
    data: rawJobs,
    loading: jobsLoading,
    load: loadJobs,
    save: saveJob,
    remove: removeJob,
  } = useEntity(WorkOrderAPI)

  // Tabs: 'records' | 'repair_requests' | 'dashboard' | 'technicians' | 'settings'
  const [currentTab, setCurrentTab] = useState(defaultTab)

  useDefaultTabSync(defaultTab, setCurrentTab)

  // Technicians State
  const [technicians, setTechnicians] = useState(DEFAULT_TECHS)
  const [techLoadError, setTechLoadError] = useState(null)
  const [techLoading, setTechLoading] = useState(false)
  const techniciansRef = useRef(technicians)
  techniciansRef.current = technicians
  const techLoadErrorTokensRef = useRef({})
  const [systemUsers, setSystemUsers] = useState([])
  const [selectedUserId, setSelectedUserId] = useState('')

  // KPI Settings State
  const [kpiTargets, setKpiTargets] = useState(DEFAULT_KPI_TARGETS)
  const [kpiVersions, setKpiVersions] = useState(null)

  // Cylinders State (for in-use machines auto-suggest)
  const [cylinders, setCylinders] = useState(() => {
    if (typeof localStorage === 'undefined') return []
    try {
      const raw =
        localStorage.getItem('textileops_tbl_cylinders') ||
        localStorage.getItem('txops_tbl_cylinders')
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })

  // Search & Filter State
  const [search, setSearch] = useState('')
  const [typeFilters, setTypeFilters] = useState([]) // [] = ALL, or ['REPAIR', 'DESIGN', ...]
  // Default: the 5 pending-work statuses pre-ticked, finished / cancelled unticked.
  const [statusFilters, setStatusFilters] = useState(DEFAULT_ACTIVE_STATUS_FILTERS)
  const [causeFilter, setCauseFilter] = useState('') // '' = ALL, 'คน', 'เครื่องจักร', 'วัตถุดิบ', 'UNSPECIFIED'
  const [causeFilters, setCauseFilters] = useState([]) // Multi-select array of causes
  const [selectedYears, setSelectedYears] = useState([])
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [sort, setSort] = useState({ key: 'Date', dir: 'desc' })
  const [showDeleted, setShowDeleted] = useState(false)

  // Multi-select toggle helpers for Job Type and Status Cards
  const toggleTypeFilter = (val) => {
    setTypeFilters((prev) => nextMultiFilter(prev, val))
  }

  const toggleStatusFilter = (val) => {
    setStatusFilters((prev) => nextMultiFilter(prev, val))
  }

  // Toggle helper for Problem Cause Filter Cards
  const toggleCauseFilter = (val) => {
    setCauseFilters((prev) => nextMultiFilter(prev, val))
    setCauseFilter('')
  }

  const toggleYearFilter = (yr) => {
    setSelectedYears((prev) => nextMultiFilter(prev, yr))
  }

  const clearYearFilter = () => {
    setSelectedYears([])
    setDateFrom('')
    setDateTo('')
  }

  const toggleSort = (key) => {
    setSort((prev) => {
      if (prev.key === key) {
        return { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
      }
      return { key, dir: 'asc' }
    })
  }

  const setSortDir = (dir) => {
    setSort((prev) => ({ ...prev, dir }))
  }

  // Interactive Quick Drilldown from Dashboard to Records Tab
  const handleDrilldownByCause = (causeKey) =>
    resetRecordsFiltersAndOpen(
      {
        setCurrentTab,
        setTypeFilters,
        setStatusFilters,
        setCauseFilters,
        setCauseFilter,
        setSelectedYears,
        setDateFrom,
        setDateTo,
        setShowDeleted,
        setSearch,
      },
      { causeFilters: causeKey ? [causeKey] : [] },
    )

  const handleNavigateFromDashboard = (task) =>
    navigateFromDashboardTask(task, {
      setCurrentTab,
      setTypeFilters,
      setStatusFilters,
      setCauseFilters,
      setCauseFilter,
      setSelectedYears,
      setDateFrom,
      setDateTo,
      setShowDeleted,
      setSearch,
    })

  // Deep Link support (?job=JOB-XXXX or ?wo=JOB-XXXX)
  useDeepLinkSearch(setSearch, setStatusFilters)

  // New Work Order Form State
  const [mc, setMc] = useState('')
  const [ki, setKi] = useState('')
  const [design, setDesign] = useState('')
  const [rollNo, setRollNo] = useState('')
  const [jobType, setJobType] = useState('REPAIR')
  const [problemCause, setProblemCause] = useState('')
  const [selectedTechs, setSelectedTechs] = useState([])
  const [isWaitingTech, setIsWaitingTech] = useState(false)
  const [comment, setComment] = useState('')
  const [status, setStatus] = useState('IN_PROGRESS')
  const [submittingStart, setSubmittingStart] = useState(false)

  // In-use machines auto-suggest from Cylinders
  const inUseMachines = useMemo(() => {
    return extractInUseMachinesFromCylinders(cylinders)
  }, [cylinders])

  const matchedActiveMachine = useMemo(() => matchActiveMachine(inUseMachines, mc), [mc, inUseMachines])

  // Modals State
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [completeModalOpen, setCompleteModalOpen] = useState(false)
  const [compJob, setCompJob] = useState(null)
  const [compEndDate, setCompEndDate] = useState('')
  const [compEndTime, setCompEndTime] = useState('')
  const [compSubmitting, setCompSubmitting] = useState(false)

  const [editModalOpen, setEditModalOpen] = useState(false)
  const [editJob, setEditJob] = useState(null)
  const [editTechs, setEditTechs] = useState([])
  const [editSubmitting, setEditSubmitting] = useState(false)

  const matchedEditActiveMachine = useMemo(() => matchEditActiveMachine(inUseMachines, editJob?.MC), [editJob?.MC, inUseMachines])

  const [techModalOpen, setTechModalOpen] = useState(false)
  const [techForm, setTechForm] = useState({ Name: '', Phone: '', SkillLevel: 'Senior', Specialization: '', Status: 'ACTIVE', Line_ID: '', Telegram_ID: '' })
  const [editingTechId, setEditingTechId] = useState(null)

  const [kpiModalOpen, setKpiModalOpen] = useState(false)
  const [draftKpi, setDraftKpi] = useState(DEFAULT_KPI_TARGETS)
  const kpiTargetsRef = useRef(kpiTargets)
  const kpiDraftDirtyRef = useRef(false)
  const kpiPrevTabRef = useRef(currentTab)

  const [historyModalOpen, setHistoryModalOpen] = useState(false)
  const [historyJob, setHistoryJob] = useState(null)

  const [printModalOpen, setPrintModalOpen] = useState(false)
  const [printJob, setPrintJob] = useState(null)
  const [reportModalOpen, setReportModalOpen] = useState(false)

  // Daily Work Progress (End of Day Update) Modal State
  const [dailyLogModalOpen, setDailyLogModalOpen] = useState(false)
  const [dailyLogJob, setDailyLogJob] = useState(null)
  const [dailyLogDate, setDailyLogDate] = useState('')
  const [dailyLogStatus, setDailyLogStatus] = useState('IN_PROGRESS')
  const [dailyLogDetails, setDailyLogDetails] = useState('')
  const [dailyLogHours, setDailyLogHours] = useState('')
  const [dailyLogTechs, setDailyLogTechs] = useState([])
  const [dailyLogSubmitting, setDailyLogSubmitting] = useState(false)
  const [cancelJobModalOpen, setCancelJobModalOpen] = useState(false)
  const [cancelJobReason, setCancelJobReason] = useState('')
  const [cancellingJobSubmitting, setCancellingJobSubmitting] = useState(false)

  // Interruption / Lost Time Modal State
  const [interruptionModalOpen, setInterruptionModalOpen] = useState(false)
  const [interruptionJob, setInterruptionJob] = useState(null)
  const [interruptionTaskName, setInterruptionTaskName] = useState('')
  const [interruptionManualMins, setInterruptionManualMins] = useState('')
  const [interruptionManualNotes, setInterruptionManualNotes] = useState('')
  const [showManualAdd, setShowManualAdd] = useState(false)
  const [interruptionTargetInfo, setInterruptionTargetInfo] = useState(null)
  const [pendingInterruptionLink, setPendingInterruptionLink] = useState(null)

  // Open Interruption Modal
  const openInterruptionModal = (job) => {
    setInterruptionTargetInfo(null)
    fireOpenInterruptionModal({ setInterruptionJob, setInterruptionTaskName, setInterruptionManualMins, setInterruptionManualNotes, setShowManualAdd, setInterruptionModalOpen, job })
  }

  // Start live interruption timer
  const handleStartInterruption = async (taskNameOrOptions, maybeOptions) => {
    let name = ''
    let selectedTechs = []
    let noTechRemaining = false
    let targetTask = null
    let explicitJobType = null
    let interruptionLogId = null

    if (typeof taskNameOrOptions === 'string') {
      name = taskNameOrOptions
      if (maybeOptions && typeof maybeOptions === 'object') {
        selectedTechs = maybeOptions.selectedTechs || []
        noTechRemaining = Boolean(maybeOptions.noTechRemaining)
        targetTask = maybeOptions.targetTask || null
        explicitJobType = maybeOptions.targetJobType || maybeOptions.jobType || null
        interruptionLogId = maybeOptions.interruptionLogId || null
      }
    } else if (taskNameOrOptions && typeof taskNameOrOptions === 'object') {
      name = taskNameOrOptions.taskName || ''
      selectedTechs = taskNameOrOptions.selectedTechs || []
      noTechRemaining = Boolean(taskNameOrOptions.noTechRemaining)
      targetTask = taskNameOrOptions.targetTask || null
      explicitJobType = taskNameOrOptions.targetJobType || taskNameOrOptions.jobType || null
      interruptionLogId = taskNameOrOptions.interruptionLogId || null
    }

    const { targetJob, derivedTargetInfo } = resolveInterruptionStartContext({
      targetTask,
      name,
      explicitJobType,
      interruptionLogId,
      interruptionTargetInfo,
      allJobs,
    })

    const currentIntJob = interruptionJob ? resolveDailyLogJob(allJobs, interruptionJob) : null
    const startedLogId = await startInterruption({
      interruptionJob: currentIntJob,
      canEdit,
      taskName: name,
      interruptionTaskName,
      selectedTechs,
      noTechRemaining,
      targetJob,
      targetInfo: derivedTargetInfo,
      saveJob,
      setInterruptionJob,
      setInterruptionTaskName,
      toast,
      user,
      technicians,
      systemUsers,
      repairRequests,
      repairsLoaded,
      repairsError,
      techAvailabilityMap: interruptionAvailabilityMap,
      repairRequestApi: RepairRequestAPI,
      onRepairChanged: handleRepairChanged,
      workOrderApi: WorkOrderAPI,
    })
    setInterruptionTargetInfo(null)
    return startedLogId || null
  }

  // Stop live interruption timer
  const handleStopInterruption = async (logId, options = {}) => {
    const returnTechsToJob = options.returnTechsToJob !== false
    const currentIntJob = interruptionJob ? resolveDailyLogJob(allJobs, interruptionJob) : null
    await stopInterruption({
      interruptionJob: currentIntJob,
      canEdit,
      logId,
      returnTechsToJob,
      allJobs,
      saveJob,
      setInterruptionJob,
      toast,
      repairRequests,
      repairsLoaded,
      repairRequestApi: RepairRequestAPI,
      onRepairChanged: handleRepairChanged,
      workOrderApi: WorkOrderAPI,
    })
  }

  // Add manual past interruption
  const handleAddManualInterruption = async (options) => {
    const selectedTechs = options?.selectedTechs || []
    const noTechRemaining = Boolean(options?.noTechRemaining)
    const currentIntJob = interruptionJob ? resolveDailyLogJob(allJobs, interruptionJob) : null

    await addManualInterruption({
      interruptionJob: currentIntJob,
      canEdit,
      interruptionTaskName,
      interruptionManualMins,
      interruptionManualNotes,
      selectedTechs,
      noTechRemaining,
      saveJob,
      setInterruptionJob,
      setInterruptionTaskName,
      setInterruptionManualMins,
      setInterruptionManualNotes,
      setShowManualAdd,
      toast,
      user,
      workOrderApi: WorkOrderAPI,
    })
  }

  // Delete an interruption record
  const handleDeleteInterruption = async (logId) => {
    const currentIntJob = interruptionJob ? resolveDailyLogJob(allJobs, interruptionJob) : null
    await deleteInterruption({
      interruptionJob: currentIntJob,
      canDelete,
      logId,
      allJobs,
      saveJob,
      setInterruptionJob,
      toast,
      repairRequests,
      repairsLoaded,
      repairRequestApi: RepairRequestAPI,
      onRepairChanged: handleRepairChanged,
      workOrderApi: WorkOrderAPI,
    })
  }

  const resetCreateWorkOrderForm = () => {
    setMc('')
    setKi('')
    setDesign('')
    setRollNo('')
    setJobType('REPAIR')
    setProblemCause('')
    setSelectedTechs([])
    setIsWaitingTech(false)
    setComment('')
    setStatus('IN_PROGRESS')
    setPendingInterruptionLink(null)
  }

  const handleCreateModalOpenChange = (nextOpen) => {
    if (nextOpen) {
      resetCreateWorkOrderForm()
      setCreateModalOpen(true)
    } else {
      resetCreateWorkOrderForm()
      setCreateModalOpen(false)
    }
  }

  // Open Create Work Order modal from Interruption
  const handleOpenCreateWorkOrderFromInterruption = ({ mc: targetMc, comment: initialComment, selectedTechs: initialTechs, jobType: initialJobType, pulledFromJobId = null, interruptionLogId = null } = {}) => {
    if (!canAdd) return
    setIsWaitingTech(false)
    setStatus('IN_PROGRESS')
    setKi('')
    setDesign('')
    setRollNo('')
    setProblemCause('')
    setMc(targetMc || '')
    setComment(initialComment || '')
    setJobType(initialJobType || 'REPAIR')
    const exemptBusyIds = new Set(
      resolveInterruptionBusyExemptIds({ pulledFromJobId, allJobs, repairRequests })
        .map((id) => String(id).trim())
    )
    const freeInitialTechs = Array.isArray(initialTechs)
      ? initialTechs.filter((name) => {
          const busyInfo = techAvailabilityMap?.[String(name || '').trim()]
          if (!busyInfo?.isBusy) return true
          return exemptBusyIds.has(String(busyInfo.jobId || '').trim())
        })
      : []
    setSelectedTechs(freeInitialTechs)
    setPendingInterruptionLink(pulledFromJobId && interruptionLogId ? { pulledFromJobId, interruptionLogId } : null)
    setInterruptionTargetInfo(null)
    setInterruptionModalOpen(false)
    setCreateModalOpen(true)
  }

  // Load Technicians & KPI Settings from Supabase / Storage
  const loadTechsAndSettings = async () => {
    await loadTechData({
      setTechLoading, setSystemUsers, setCylinders, setTechnicians, setKpiTargets, setDraftKpi, setKpiVersions,
      defaultKpiTargets: DEFAULT_KPI_TARGETS, defaultTechs: DEFAULT_TECHS,
      currentTechnicians: techniciansRef.current,
      setTechLoadError,
      retry: () => loadTechsAndSettings(),
      errorTokens: techLoadErrorTokensRef.current,
      shouldPreserveKpiDraft: () => kpiDraftDirtyRef.current,
    })
  }

  useTechLoader(currentTab, loadTechsAndSettings)

  // Real-time & Window Focus Sync for Technicians & KPI Settings across PC and Mobile
  useTechRealtimeSync(loadTechsAndSettings)

  // Active jobs list filter with legacy and new column normalization
  const allJobs = useMemo(() => normalizeAllJobs(rawJobs), [rawJobs])

  // Dynamic available years and counts
  const availableYears = useMemo(() => {
    const yearSet = new Set()
    // Same visibility set as `yearCounts` so a year that only exists on deleted
    // rows never renders a 0-count pill with an empty result.
    allJobs
      .filter((j) => (showDeleted ? isDeletedRecord(j) : !isDeletedRecord(j)))
      .forEach((j) => {
        const yr = getJobYear(j)
        if (yr) yearSet.add(yr)
      })
    return Array.from(yearSet).sort((a, b) => b.localeCompare(a))
  }, [allJobs, showDeleted])

  // A selected year that is no longer visible must not keep the list filtered
  // to zero (e.g. after switching the deleted-row visibility). Skip the initial
  // empty load so a deep-linked selection is not wiped before data arrives.
  useEffect(() => {
    if (availableYears.length === 0) return
    setSelectedYears((prev) => {
      if (!Array.isArray(prev) || prev.length === 0) return prev
      const next = prev.filter((yr) => yr === 'ALL' || availableYears.includes(yr))
      return next.length === prev.length ? prev : next
    })
  }, [availableYears])

  const yearCounts = useMemo(() => {
    const counts = { ALL: 0 }
    const relevant = allJobs.filter((j) => (showDeleted ? isDeletedRecord(j) : !isDeletedRecord(j)))
    counts.ALL = relevant.length
    relevant.forEach((j) => {
      const yr = getJobYear(j)
      if (yr) counts[yr] = (counts[yr] || 0) + 1
    })
    return counts
  }, [allJobs, showDeleted])

  // Live counts for Job Types filter cards
  const typeCounts = useMemo(() => computeTypeCounts(allJobs, showDeleted), [allJobs, showDeleted])

  // Live counts for Status filter cards
  const statusCounts = useMemo(() => computeStatusCounts(allJobs, showDeleted), [allJobs, showDeleted])

  // Live counts for Problem Cause filter cards
  const causeCounts = useMemo(() => computeCauseCounts(allJobs, showDeleted), [allJobs, showDeleted])

  const effectiveCauseFilter = useMemo(() => {
    if (causeFilters.length > 0) return causeFilters
    return causeFilter
  }, [causeFilters, causeFilter])

  const filteredJobs = useMemo(
    () => filterWorkOrderJobs(allJobs, {
      showDeleted,
      typeFilters,
      statusFilters,
      causeFilter: effectiveCauseFilter,
      search,
      selectedYears,
      dateFrom,
      dateTo,
      sort,
    }),
    [allJobs, typeFilters, statusFilters, effectiveCauseFilter, showDeleted, search, selectedYears, dateFrom, dateTo, sort]
  );

  // Handle URL deep link action=interrupt (เด้งเข้าเว็บเปิดป๊อปอัพแทรกงานอัตโนมัติ)
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (!allJobs || allJobs.length === 0) {
      if (!jobsLoading) {
        try {
          const sp = new URLSearchParams(window.location.search)
          const act = sp.get('action')
          if (act === 'interrupt' || act === 'accept_interrupt') {
            if (act === 'accept_interrupt') {
              if (!canEdit || user?.role === 'viewer') {
                toast.warning('ไม่มีสิทธิ์', 'บัญชีนี้ไม่สามารถรับงานแทรกหรืออนุมัติใบแจ้งซ่อมได้')
              } else {
                toast.warning('ไม่พบใบสั่งงาน', 'ไม่พบใบสั่งงานนี้ อาจถูกลบหรือถูกแก้ไขโดยผู้ใช้อื่น')
              }
            }
            window.history.replaceState({}, '', window.location.pathname)
          }
        } catch {}
      }
      return
    }
    try {
      const searchParams = new URLSearchParams(window.location.search)
      if (searchParams.get('action') === 'interrupt') {
        const targetJobId = searchParams.get('jobId')
        const targetTech = searchParams.get('tech')
        const targetMc = searchParams.get('targetMc')
        const targetReqId = searchParams.get('reqId')
        const targetSerial = searchParams.get('serial')

        let targetJob = null
        if (targetJobId) {
          targetJob = allJobs.find(
            (j) =>
              String(j.id) === String(targetJobId) ||
              String(j.Job_ID) === String(targetJobId) ||
              String(j['Job ID']) === String(targetJobId) ||
              String(j.WO_ID) === String(targetJobId) ||
              String(j.wo_id) === String(targetJobId)
          )
        }
        if (!targetJob && targetTech) {
          targetJob = allJobs.find((j) => {
            const status = String(j.Status || j.status || '').toUpperCase()
            if (status !== 'IN_PROGRESS') return false
            const tNames = parseTechNames(j.Technicians || j.technicians)
            return tNames.includes(targetTech)
          })
        }
        if (!targetJob && !targetJobId && !targetTech) {
          targetJob = allJobs.find((j) => String(j.Status || j.status || '').toUpperCase() === 'IN_PROGRESS')
        }

        if (targetJob) {
          setCurrentTab('records')
          openInterruptionModal(targetJob)
          setInterruptionTargetInfo({
            reqId: targetReqId || null,
            serial: targetSerial || null,
            mc: targetMc || null,
          })
          if (targetMc) {
            setInterruptionTaskName(`งานแทรก: ซ่อมเครื่อง ${targetMc}`)
          }
          const nextUrl = window.location.pathname
          window.history.replaceState({}, '', nextUrl)
        } else if (!jobsLoading) {
          window.history.replaceState({}, '', window.location.pathname)
        }
      }

      // Handle URL deep link action=accept_interrupt (ช่างแตะรับงานแทรกทันทีจาก LINE)
      if (searchParams.get('action') === 'accept_interrupt') {
        if (!canEdit || user?.role === 'viewer') {
          window.history.replaceState({}, '', window.location.pathname)
          toast.warning('ไม่มีสิทธิ์', 'บัญชีนี้ไม่สามารถรับงานแทรกหรืออนุมัติใบแจ้งซ่อมได้')
          return
        }
        const targetJobId = searchParams.get('jobId')
        const targetLogId = searchParams.get('logId')
        const urlTechName = String(searchParams.get('tech') || '').trim()
        const selfTechName = String(
          user?.full_name || user?.line_display_name || user?.name || user?.username || ''
        ).trim()
        // Only privileged staff may accept on behalf of the tech named in the
        // URL; a technician can only accept as their own authenticated identity.
        const techName = isPrivilegedStaff(user)
          ? urlTechName
          : (urlTechName && isUserAssignedTechnician({ Technicians: urlTechName }, user)
              ? urlTechName
              : selfTechName)
        const urlJobType = searchParams.get('jobType')

        const routeAfterAccept = (logRef) => {
          const resolveAndGo = async () => {
            let rrList = []
            const hintType = String(urlJobType || logRef?.target_job_type || '').trim().toUpperCase()
            if (!ASSIGNED_WORKORDER_ROUTE_TYPES.has(hintType)) {
              try {
                if (RepairRequestAPI && typeof RepairRequestAPI.list === 'function') {
                  const fetched = await RepairRequestAPI.list()
                  if (Array.isArray(fetched)) rrList = fetched
                }
              } catch (e) {
                console.warn('Failed to resolve repair request for redirect:', e)
              }
            }

            const route = resolveInterruptionAcceptAction({
              searchParams,
              logEntry: logRef,
              allJobs,
              repairRequests: rrList,
            })

            if (route.routeType === 'WORKORDER_ASSIGNED') {
              setCurrentTab('records')
              setTypeFilters([])
              setStatusFilters([])
              setCauseFilter('')
              setCauseFilters([])
              setShowDeleted(false)
              setSearch(route.searchQuery || '')
              const cleanTargetUrl = route.searchQuery
                ? `${window.location.pathname}?job=${encodeURIComponent(route.searchQuery)}`
                : window.location.pathname
              window.history.replaceState({}, '', cleanTargetUrl)
              return
            }

            if (route.shouldAutoApprove && route.reqId) {
              try {
                await approveRepairRequest(
                  route.reqId,
                  {
                    status: 'APPROVED',
                    technician_name: techName || 'ช่างประจำกะ',
                    approval_notes: '[งานแทรก] ช่างกดรับงานแทรกผ่าน LINE อัตโนมัติ',
                    approved_by: 'หัวหน้างาน (งานแทรก)',
                    approved_at: new Date().toISOString(),
                  },
                  { skipNotification: true, expectedStatus: 'PENDING' }
                )
              } catch (apprErr) {
                // BUG-082: surface the failed auto-approval and keep the user
                // on the page instead of silently swallowing it before a redirect.
                toast.error(
                  'อนุมัติใบแจ้งซ่อมอัตโนมัติไม่สำเร็จ',
                  apprErr?.message || 'กรุณาอนุมัติใบแจ้งซ่อมด้วยตนเอง'
                )
                return
              }
            }

            if (route.url) {
              setTimeout(() => {
                window.location.href = route.url
              }, 400)
            }
          }

          resolveAndGo()
        }

        let snapshotJob = null
        if (targetJobId) {
          snapshotJob = allJobs.find(
            (j) =>
              String(j.id) === String(targetJobId) ||
              String(j.Job_ID) === String(targetJobId) ||
              String(j.WO_ID) === String(targetJobId) ||
              String(j.wo_id) === String(targetJobId)
          )
        }

        if (snapshotJob) {
          // Re-read the live row before writing so an interruption added (or
          // accepted) by a concurrent edit after the render snapshot is not
          // clobbered, and CAS the save against the live updated_at. A failed
          // live read keeps liveVersion undefined → absolute write as before.
          const acceptFromLive = async () => {
            const liveRead = await readLiveSourceJobResult({ job: snapshotJob, workOrderApi: WorkOrderAPI })
            // The row was deleted before this deep link could accept it: do not
            // write the snapshot back (it would recreate the row).
            if (liveRead.missing) {
              toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
              return
            }
            const targetJob = liveRead.job
            const logs = getJobInterruptions(targetJob)
            const logIdx = logs.findIndex((l) => String(l.id) === String(targetLogId))

            if (logIdx === -1) {
              toast.warning('ไม่พบงานแทรกนี้', 'ไม่พบรายการงานแทรกในใบสั่งงานนี้ อาจถูกลบหรือถูกแก้ไขโดยผู้ใช้อื่น')
              return
            }

            const log = logs[logIdx]
            const alreadyAccepted =
              (techName && log.accepted_techs?.includes(techName)) ||
              (log.status === 'ACCEPTED' && !techName)

            if (alreadyAccepted) {
              toast.info('คุณได้รับงานแทรกนี้ไปแล้ว', log.task_name)
              routeAfterAccept(log)
              return
            }

            const nowStr = new Date().toISOString()
            const updatedAcceptedTechs = Array.from(
              new Set([...(log.accepted_techs || []), techName].filter(Boolean))
            )
            const updatedLog = {
              ...log,
              status: 'ACCEPTED',
              accepted_at: log.accepted_at || nowStr,
              accepted_by: log.accepted_by || techName || user?.full_name || 'ช่างเทคนิค',
              accepted_techs: updatedAcceptedTechs,
            }

            const updatedLogs = [...logs]
            updatedLogs[logIdx] = updatedLog
            const updatedJob = { ...targetJob, Interruption_Logs: updatedLogs }

            try {
              await saveJob(updatedJob, { expectedUpdatedAt: liveRead.liveVersion })
              toast.success('⚡ รับงานแทรกสำเร็จ', `${log.task_name} (เครื่อง ${targetJob.MC || '-'})`)
              routeAfterAccept(updatedLog)
            } catch (err) {
              if (err?.code === 'RECORD_CONFLICT') {
                toast.error('บันทึกการรับงานแทรกไม่สำเร็จ', createWorkOrderConflictError().message)
              } else {
                toast.error('บันทึกการรับงานแทรกไม่สำเร็จ', err?.message || String(err || ''))
              }
            }
          }
          acceptFromLive()
          window.history.replaceState({}, '', window.location.pathname)
        } else if (!jobsLoading) {
          toast.warning('ไม่พบใบสั่งงาน', 'ไม่พบใบสั่งงานนี้ อาจถูกลบหรือถูกแก้ไขโดยผู้ใช้อื่น')
          window.history.replaceState({}, '', window.location.pathname)
        }
      }
    } catch (e) {
      console.warn('Interruption deep link handling error:', e)
    }
  }, [allJobs, jobsLoading, canEdit, user?.role])

  // Unified Real-Time Availability Engine across Work Orders and Repair Requests
  const [repairRequests, setRepairRequests] = useState([])
  const [repairsLoaded, setRepairsLoaded] = useState(false)
  const [repairsError, setRepairsError] = useState(null)
  const repairLoadSeqRef = useRef(0)
  const repairLoadErrorTokenRef = useRef({})

  const loadRepairRequests = async () => {
    if (RepairRequestAPI && typeof RepairRequestAPI.list === 'function') {
      const seq = ++repairLoadSeqRef.current
      try {
        const res = await RepairRequestAPI.list()
        if (seq === repairLoadSeqRef.current && Array.isArray(res)) {
          setRepairRequests(res)
          setRepairsLoaded(true)
          setRepairsError(null)
          clearDataLoadError(REPAIR_LOAD_ERROR_KEY, repairLoadErrorTokenRef.current)
        }
      } catch (err) {
        if (seq !== repairLoadSeqRef.current) return
        console.warn('Failed to load repair requests for tech availability:', err)
        // BUG-012: an empty/failed list makes every technician look free. Treat
        // availability as unknown, surface it in the shared banner, and retry
        // from there until a load actually succeeds.
        const message = err?.message || 'โหลดรายการใบแจ้งซ่อมไม่สำเร็จ'
        setRepairsLoaded(false)
        setRepairsError(message)
        reportDataLoadError(REPAIR_LOAD_ERROR_KEY, {
          token: repairLoadErrorTokenRef.current,
          label: 'รายการใบแจ้งซ่อม',
          message,
          retry: () => loadRepairRequests(),
        })
      }
    }
  }

  useEffect(() => () => {
    clearDataLoadError(REPAIR_LOAD_ERROR_KEY, repairLoadErrorTokenRef.current)
    for (const [name, token] of Object.entries(techLoadErrorTokensRef.current)) {
      if (TECH_LOAD_ERROR_KEYS[name]) clearDataLoadError(TECH_LOAD_ERROR_KEYS[name], token)
    }
  }, [])

  useEffect(() => {
    loadRepairRequests()
  }, [rawJobs, currentTab])

  useEffect(() => {
    if (['dashboard', 'records', 'repair_requests'].includes(currentTab) && typeof loadJobs === 'function') {
      loadJobs({ silent: true })
    }
  }, [currentTab, loadJobs])

  useRealtimeTables(['repair_requests'], loadRepairRequests, {
    debounceMs: 250,
    syncOnFocus: true,
  })

  // Cascades repair request deletion to dashboard and unified jobs cache immediately
  const handleRepairDeleted = useCallback((result) => {
    const { deletedRepairId, deletedRequestNo, deletedWorkOrderIds = [] } = result || {}

    setRepairsLoaded(true)
    setRepairRequests((prev) =>
      (Array.isArray(prev) ? prev : []).filter((r) => {
        const rId = String(r?.id ?? r?._id ?? '').trim()
        const rNo = String(r?.request_no || '').trim().toUpperCase()
        if (deletedRepairId && rId === String(deletedRepairId).trim()) return false
        if (deletedRequestNo && rNo === String(deletedRequestNo).trim().toUpperCase()) return false
        return true
      })
    )

    if (deletedWorkOrderIds.length > 0 || deletedRequestNo) {
      if (typeof loadJobs === 'function') {
        loadJobs({ silent: true })
      }
    }

    loadRepairRequests()
  }, [loadJobs])

  // Keeps WorkOrders, Dashboard, KPIs, and Monthly Progress synced on any repair create/edit/status/delete
  const handleRepairChanged = useCallback((event) => {
    if (!event) return
    if (event.type === 'sync_error') {
      toast?.warning?.('ซิงค์ใบแจ้งซ่อมไม่สำเร็จ', event.error?.message || 'กรุณาตรวจสอบการเชื่อมต่อและลองใหม่อีกครั้ง')
      loadRepairRequests()
      return
    }
    if (event.type === 'delete') {
      handleRepairDeleted(event)
      return
    }
    const rec = event.record
    if (rec) {
      const recId = String(rec.id ?? rec._id ?? '').trim()
      const recNo = String(rec.request_no || '').trim().toUpperCase()
      setRepairRequests((prev) => {
        const list = Array.isArray(prev) ? prev : []
        const exists = list.some((r) => {
          const rId = String(r?.id ?? r?._id ?? '').trim()
          const rNo = String(r?.request_no || '').trim().toUpperCase()
          return (recId && rId === recId) || (recNo && rNo === recNo)
        })
        if (exists) {
          return list.map((r) => {
            const rId = String(r?.id ?? r?._id ?? '').trim()
            const rNo = String(r?.request_no || '').trim().toUpperCase()
            return (recId && rId === recId) || (recNo && rNo === recNo) ? { ...r, ...rec } : r
          })
        }
        return [rec, ...list]
      })
    }
    if (shouldWarnLinkedRepairSyncFailure(event)) {
      toast?.warning?.(
        'ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ',
        event.error?.message || 'บันทึกงานแทรกแล้ว แต่ใบสั่งงานที่เชื่อมโยงอาจยังไม่อัปเดต กรุณาตรวจสอบ'
      )
    }
    if (event.woSyncAction && event.woSyncAction !== 'none' && typeof loadJobs === 'function') {
      loadJobs({ silent: true })
    }
    loadRepairRequests()
  }, [handleRepairDeleted, loadJobs, toast])

  // Real-time Availability Maps
  const techAvailabilityMap = useMemo(() => {
    return buildTechnicianAvailabilityMap({
      technicians,
      allJobs,
      repairRequests,
    })
  }, [technicians, allJobs, repairRequests])

  // BUG-040: the interruption fallback selector must respect availability, but
  // the interrupted source job's own assignments must not mark its technicians
  // as busy (they are the ones being pulled for the interruption).
  const interruptionAvailabilityMap = useMemo(() => {
    if (!interruptionJob) return techAvailabilityMap
    const sourceJobId =
      interruptionJob.id ||
      interruptionJob.WO_ID ||
      interruptionJob.wo_id ||
      interruptionJob.Job_ID ||
      interruptionJob['Job ID'] ||
      null
    return buildTechnicianAvailabilityMap({
      technicians,
      allJobs,
      repairRequests,
      currentJobId: sourceJobId,
      currentRepairId: resolveLinkedRepairRequestId(interruptionJob, repairRequests),
    })
  }, [technicians, allJobs, repairRequests, interruptionJob, techAvailabilityMap])

  const kiHistoryIndex = useMemo(() => {
    return buildKiHistoryIndex(allJobs, repairRequests)
  }, [allJobs, repairRequests])

  const editTechAvailabilityMap = useMemo(() => {
    const meta = editJob?._rawRepairCommentMeta
    const linkedRepair = editJob
      ? (repairRequests || []).find((r) =>
          r && isWorkOrderLinkedToRepair(editJob, { reqNo: r.request_no, reqId: r.id ?? r._id })
        )
      : null
    const linkedRepairId = linkedRepair?.id ?? linkedRepair?.request_no ?? meta?.req_id ?? meta?.request_no ?? null
    return buildTechnicianAvailabilityMap({
      technicians,
      allJobs,
      repairRequests,
      currentJobId: editJob?.id || editJob?.WO_ID || editJob?.wo_id,
      currentRepairId: linkedRepairId,
    })
  }, [technicians, allJobs, repairRequests, editJob])

  // Handle Technician checkbox toggle (strict 1-Tech = 1-Machine across all roles)
  const toggleTechSelection = (techName) => {
    const isAdding = !selectedTechs.includes(techName)
    if (isAdding && techAvailabilityMap[techName]?.isBusy) {
      toast.warning(
        `ช่าง ${techName} กำลังติดเครื่อง ${techAvailabilityMap[techName].machineMc}`,
        'กรุณาย้ายช่างผ่านปุ่มแทรกงาน หรือเลือกช่างที่ว่างอยู่'
      )
      return
    }
    setSelectedTechs((prev) => toggleMultiFilterValue(prev, techName))
  }

  const toggleEditTechSelection = (techName) => {
    const isAdding = !editTechs.includes(techName)
    const busyInfo = editTechAvailabilityMap[techName]
    if (isAdding && busyInfo?.isBusy) {
      toast.info(
        `เตรียมย้ายช่าง ${techName} จาก ${busyInfo.machineMc || 'งานอื่น'}`,
        'เมื่อกดบันทึก ระบบจะถอดช่างออกจากเครื่องเดิมและอัปเดตสถานะให้อัตโนมัติ (1 ช่าง = 1 เครื่อง)'
      )
    }
    const nextTechs = toggleMultiFilterValue(editTechs, techName)
    setEditTechs(nextTechs)
    setEditJob((prev) => {
      if (!prev) return prev
      const syncedStatus = syncEditStatusOnTechToggle(prev.Status, nextTechs)
      return syncedStatus !== prev.Status ? { ...prev, Status: syncedStatus } : prev
    })
  }

  const handleEditStatusChange = (nextStatusCode) => {
    setEditJob((prev) => {
      if (!prev) return prev
      const baseline = prev._prevStatus ?? prev.Status
      const statusTouched =
        getWorkOrderStatusMeta(nextStatusCode).value !== getWorkOrderStatusMeta(baseline).value
      return { ...prev, Status: nextStatusCode, statusTouched }
    })
    if (nextStatusCode === 'WAITING_TECH') {
      setEditTechs([])
    }
  }

  // Submit Start New Job
  const handleStartJob = async (e) => {
    await startJob({ e, submittingStart, mc, ki, selectedTechs, status, comment, design, rollNo, jobType, problemCause, allJobs, user, saveJob, setSubmittingStart, technicians, systemUsers, cylinders, setMc, setKi, setDesign, setRollNo, setJobType, setProblemCause, setSelectedTechs, setComment, setStatus, setCreateModalOpen, toast, isWaitingTech, setIsWaitingTech, pendingInterruptionLink, setPendingInterruptionLink, workOrderApi: WorkOrderAPI, removeJob, repairRequests, repairsLoaded, repairsError })
  }

  // Open Complete Modal
  const openCompleteModal = (job) => {
    const state = buildCompleteModalState(job)
    setCompJob(state.compJob)
    setCompEndDate(state.compEndDate)
    setCompEndTime(state.compEndTime)
    setCompleteModalOpen(true)
  }

  // Calculated duration for Complete Modal with Interruption deduction (using latest job from allJobs)
  const resolvedCompJob = useMemo(() => {
    if (!compJob) return null
    const targetId = compJob.id || compJob.Job_ID || compJob['Job ID']
    if (!targetId) return compJob
    return allJobs.find((j) => j && (j.id === targetId || j.Job_ID === targetId || j['Job ID'] === targetId)) || compJob
  }, [compJob, allJobs])

  const compCalcDuration = useMemo(() => computeCompleteDuration(resolvedCompJob, compEndDate, compEndTime), [resolvedCompJob, compEndDate, compEndTime])

  // Submit Complete Job
  const handleCompleteJob = async () => {
    await completeJob({
      compSubmitting, compJob: resolvedCompJob, compEndDate, compEndTime, compCalcDuration,
      saveJob, setCompSubmitting, setCompleteModalOpen, setCompJob,
      toast, user, cylinders, allJobs,
      repairRequests, repairsLoaded, repairRequestApi: RepairRequestAPI, onRepairChanged: handleRepairChanged,
      workOrderApi: WorkOrderAPI,
    })
  }

  // Open Edit Modal
  const openEditModal = (job) => {
    const state = buildEditModalState(job)
    setEditJob(state.editJob)
    setEditTechs(state.editTechs)
    setEditModalOpen(true)
  }

  // Cancelling from the table status select must collect a reason first, so it
  // reuses the cancel-confirm modal instead of writing CANCELLED directly.
  const openCancelModalForJob = (liveJob) => {
    setDailyLogJob(liveJob)
    setCancelJobReason('')
    setCancelJobModalOpen(true)
  }

  // Inline Quick Status Change from Table Column
  const handleQuickStatusChange = async (job, nextStatusCode) => {
    await quickStatusChange({
      job, nextStatusCode, canEdit, openCompleteModal, openCancelModal: openCancelModalForJob,
      saveJob, toast, user, cylinders, allJobs,
      repairRequests, repairsLoaded, repairsError, repairRequestApi: RepairRequestAPI, onRepairChanged: handleRepairChanged,
      workOrderApi: WorkOrderAPI,
    })
  }

  // Open Daily Work Progress (End of Day Update) Modal
  const openDailyLogModal = (job) => {
    const state = buildDailyLogModalState(allJobs, job)
    setDailyLogJob(state.freshJob)
    setDailyLogDate(state.date)
    setDailyLogStatus(state.status)
    setDailyLogDetails('')
    setDailyLogHours('')
    setDailyLogTechs(state.techs)
    setDailyLogModalOpen(true)
  }

  // Submit Daily Work Progress Update (Saves in existing record, 100% backward compatible)
  const handleSaveDailyLog = async () => {
    await saveDailyLog({
      dailyLogJob, dailyLogDetails, dailyLogDate, dailyLogStatus, dailyLogHours, dailyLogTechs,
      allJobs, saveJob, setDailyLogSubmitting, setDailyLogModalOpen, setDailyLogJob,
      toast, user, cylinders, dailyLogSubmitting, canEdit,
      repairRequests, repairsLoaded, repairsError, technicians,
      repairRequestApi: RepairRequestAPI, onRepairChanged: handleRepairChanged,
      workOrderApi: WorkOrderAPI,
    })
  }

  // Open 2-Step Confirmation Modal to Cancel Job from Daily Log
  const openCancelJobConfirm = () => {
    setCancelJobReason('')
    setCancelJobModalOpen(true)
  }

  // Confirm Cancellation of Job
  const handleConfirmCancelJob = async () => {
    await confirmCancelJob({
      dailyLogJob, cancelJobReason, allJobs, user,
      cancellingJobSubmitting, canEdit,
      saveJob, setCancellingJobSubmitting, setCancelJobModalOpen, setDailyLogModalOpen, setDailyLogJob,
      toast, cylinders,
      repairRequests, repairsLoaded, repairRequestApi: RepairRequestAPI, onRepairChanged: handleRepairChanged,
      workOrderApi: WorkOrderAPI,
    })
  }

  // Delete a Daily Log Entry (admin / correction)
  const handleDeleteDailyLog = async (logId) => {
    await deleteDailyLog({
      dailyLogJob, canDelete, allJobs, logId, saveJob, setDailyLogJob, setDailyLogModalOpen, toast, user, cylinders,
      setDailyLogStatus, setDailyLogTechs, setDailyLogSubmitting,
      repairRequests, repairsLoaded, repairsError, technicians, repairRequestApi: RepairRequestAPI, onRepairChanged: handleRepairChanged,
      workOrderApi: WorkOrderAPI,
    })
  }

  // Submit Edit Job
  const handleEditJob = async () => {
    await saveEditJob({
      editJob, editTechs, user, saveJob, setEditSubmitting, setEditModalOpen, setEditJob,
      technicians, systemUsers, notifyFn: notifyLineWorkOrderAssigned, cylinders, toast, editSubmitting,
      repairRequests, repairsLoaded, repairsError, repairRequestApi: RepairRequestAPI, onRepairChanged: handleRepairChanged,
      techAvailabilityMap: editTechAvailabilityMap, allJobs, workOrderApi: WorkOrderAPI,
    })
  }

  // Cascade cleanup when a repair-linked work order is removed
  const handleJobRemoved = ({ deletedRepairIds = [], deletedRequestNos = [] } = {}) => {
    if (deletedRepairIds.length > 0 || deletedRequestNos.length > 0) {
      const idSet = new Set(deletedRepairIds.map((v) => String(v).trim()))
      const noSet = new Set(deletedRequestNos.map((v) => String(v).trim().toUpperCase()))
      setRepairsLoaded(true)
      setRepairRequests((prev) =>
        (Array.isArray(prev) ? prev : []).filter((r) => {
          const rId = String(r?.id ?? r?._id ?? '').trim()
          const rNo = String(r?.request_no || '').trim().toUpperCase()
          return !(rId && idSet.has(rId)) && !(rNo && noSet.has(rNo))
        })
      )
      loadRepairRequests()
    }
  }

  // Delete Job
  const handleDeleteJob = async (job) => {
    await confirmAndRemoveJob({
      job,
      confirmFn: (msg) => confirm(msg),
      removeJob,
      syncRemoveFn: removePMWorkOrderFromMonthlySchedule,
      cylinders,
      toast,
      repairRequests,
      repairRequestApi: RepairRequestAPI,
      onJobRemoved: handleJobRemoved,
    })
  }

  // Add / Edit / Delete Technician
  const openAddTech = (userToPreFill = null) => {
    const built = buildAddTechForm(technicians, userToPreFill, { canManageRoutingIds: user?.role === 'admin' })
    setEditingTechId(built.editingTechId)
    setSelectedUserId(built.selectedUserId)
    setTechForm(built.form)
    setTechModalOpen(true)
  }

  const openEditTech = (tech) => {
    const built = buildEditTechForm(tech, systemUsers)
    setEditingTechId(built.techId)
    setSelectedUserId(built.selectedUserId)
    setTechForm(built.form)
    setTechModalOpen(true)
  }

  const handleSelectUserForTech = (userId) => {
    selectUserForTech({
      userId,
      systemUsers,
      setSelectedUserId,
      setTechForm,
      canManageRoutingIds: user?.role === 'admin',
    })
  }


  const handleSaveTech = async () => {
    await saveTech({
      techForm,
      editingTechId,
      technicians,
      saveTechFn: TechnicianAPI,
      setTechnicians,
      setTechModalOpen,
      reloadFn: loadTechsAndSettings,
      toast,
      canAdd,
      canEdit,
      workOrderApi: WorkOrderAPI,
      repairRequestApi: RepairRequestAPI,
      spareNeedleRequestApi: SpareNeedleRequestAPI,
      pmPlanApi: PMPlanAPI,
      user,
    })
  }

  const handleDeleteTech = async (tech) => {
    await deleteTech({ tech, confirmFn: (msg) => confirm(msg), deleteTechFn: TechnicianAPI, technicians, setTechnicians, reloadFn: loadTechsAndSettings, toast, canDelete, canEdit, user })
  }

  // Save KPI Settings
  const handleSaveKpiSettings = async (versionsOverride) => {
    return await saveKpiSettings({
      draftKpi,
      expectedVersions: versionsOverride !== undefined ? versionsOverride : kpiVersions,
      setKpiVersions, setKpiTargets, setKpiModalOpen, toast, canEdit,
    })
  }

  useEffect(() => {
    const prevTargets = kpiTargetsRef.current
    const prevTab = kpiPrevTabRef.current
    kpiTargetsRef.current = kpiTargets
    kpiPrevTabRef.current = currentTab
    const targetsChanged = prevTargets !== kpiTargets
    const enteredSettings = currentTab === 'settings' && prevTab !== 'settings'
    const draftMatchesTargets = areKpiTargetsEqual(draftKpi, kpiTargets)

    if (enteredSettings) {
      kpiDraftDirtyRef.current = false
      if (!draftMatchesTargets) setDraftKpi({ ...kpiTargets })
      return
    }
    if (targetsChanged) {
      const draftMatchedPrev = areKpiTargetsEqual(draftKpi, prevTargets)
      if (draftMatchesTargets) {
        kpiDraftDirtyRef.current = false
        if (currentTab === 'settings') setDraftKpi({ ...kpiTargets })
      } else if (!kpiDraftDirtyRef.current && draftMatchedPrev) {
        kpiDraftDirtyRef.current = false
        if (currentTab === 'settings') setDraftKpi({ ...kpiTargets })
      } else {
        kpiDraftDirtyRef.current = true
      }
      return
    }
    kpiDraftDirtyRef.current = !draftMatchesTargets
  }, [currentTab, kpiTargets, draftKpi])

  // Open Print Sheet Modal
  const openPrintModal = (job) => {
    fireOpenPrintModal(setPrintJob, setPrintModalOpen, job)
  }

  const unregisteredLineUsers = useMemo(
    () => getUnregisteredLineUsers(systemUsers, technicians),
    [systemUsers, technicians]
  )

  const exportConfig = SHEET_EXPORTS.find((c) => c.key === 'workorders')

  return (
    <div className="space-y-6">
      {/* ── Top Header & Sub-Tabs Navigation ──────────────────── */}
      <WorkOrdersHeader currentTab={currentTab} setCurrentTab={setCurrentTab} allJobs={allJobs} technicians={technicians} />

      {/* ══════════════════════════════════════════════════════════ */}
      {/* ── TAB: REPAIR REQUESTS (แจ้งซ่อม) ────────────────────── */}
      {/* ══════════════════════════════════════════════════════════ */}
      {currentTab === 'repair_requests' && (
        <RepairRequests
          passedTechnicians={technicians}
          passedJobs={allJobs}
          passedAvailabilityMap={techAvailabilityMap}
          passedRepairRequests={repairRequests}
          passedRepairsLoading={!repairsLoaded}
          passedReloadRepairs={loadRepairRequests}
          onOpenInterruptionModal={openInterruptionModal}
          onRepairDeleted={handleRepairDeleted}
          onRepairChanged={handleRepairChanged}
        />
      )}

      {/* ══════════════════════════════════════════════════════════ */}
      {/* ── TAB 1: DASHBOARD & KPI BREAKDOWN ─────────────────────── */}
      {/* ══════════════════════════════════════════════════════════ */}
      {currentTab === 'dashboard' && (
        <WorkOrdersDashboard
          allJobs={allJobs}
          repairRequests={repairRequests}
          repairsLoaded={repairsLoaded}
          kpiTargets={kpiTargets}
          setKpiModalOpen={canEdit ? (open) => {
            if (open) setDraftKpi({ ...kpiTargets })
            setKpiModalOpen(open)
          } : undefined}
          handleDrilldownByCause={handleDrilldownByCause}
          onNavigateToTask={handleNavigateFromDashboard}
          onRefresh={async () => {
            if (typeof loadJobs === 'function') await loadJobs()
            if (typeof loadRepairRequests === 'function') await loadRepairRequests()
          }}
          loading={jobsLoading}
        />
      )}

      {/* ══════════════════════════════════════════════════════════ */}
      {/* ── TAB 2: WORK ORDERS & CREATE WORK ORDER ──────────────── */}
      {/* ══════════════════════════════════════════════════════════ */}
      {currentTab === 'records' && (
        <WorkOrdersRecords
          filteredJobs={filteredJobs}
          jobsLoading={jobsLoading}
          kpiTargets={kpiTargets}
          typeCounts={typeCounts}
          statusCounts={statusCounts}
          causeCounts={causeCounts}
          WORK_ORDER_TYPE_OPTIONS={WORK_ORDER_TYPE_OPTIONS}
          search={search}
          setSearch={setSearch}
          typeFilters={typeFilters}
          setTypeFilters={setTypeFilters}
          statusFilters={statusFilters}
          setStatusFilters={setStatusFilters}
          causeFilter={causeFilter}
          setCauseFilter={setCauseFilter}
          causeFilters={causeFilters}
          setCauseFilters={setCauseFilters}
          availableYears={availableYears}
          selectedYears={selectedYears}
          yearCounts={yearCounts}
          toggleYearFilter={toggleYearFilter}
          clearYearFilter={clearYearFilter}
          dateFrom={dateFrom}
          setDateFrom={setDateFrom}
          dateTo={dateTo}
          setDateTo={setDateTo}
          sort={sort}
          toggleSort={toggleSort}
          setSortDir={setSortDir}
          allJobs={allJobs}
          showDeleted={showDeleted}
          setShowDeleted={setShowDeleted}
          toggleTypeFilter={toggleTypeFilter}
          toggleStatusFilter={toggleStatusFilter}
          toggleCauseFilter={toggleCauseFilter}
          canAdd={canAdd}
          canEdit={canEdit}
          canDelete={canDelete}
          isMobile={isMobile}
          isTablet={isTablet}
          isDesktop={isDesktop}
          openEditModal={openEditModal}
          openCompleteModal={openCompleteModal}
          openDailyLogModal={openDailyLogModal}
          openInterruptionModal={openInterruptionModal}
          openPrintModal={openPrintModal}
          handleDeleteJob={handleDeleteJob}
          handleQuickStatusChange={handleQuickStatusChange}
          setCreateModalOpen={handleCreateModalOpenChange}
          setReportModalOpen={setReportModalOpen}
          exportConfig={exportConfig}
          workOrderList={WorkOrderAPI.list}
          loadJobs={loadJobs}
          loadTechsAndSettings={loadTechsAndSettings}
        />
      )}

      {/* ══════════════════════════════════════════════════════════ */}
      {/* ── TAB 3: TECHNICIANS REGISTRY ──────────────────────────── */}
      {/* ══════════════════════════════════════════════════════════ */}
      {currentTab === 'technicians' && (
        <WorkOrdersTechnicians
          technicians={technicians}
          unregisteredLineUsers={unregisteredLineUsers}
          canAdd={canAdd}
          canEdit={canEdit}
          canDelete={canDelete}
          openAddTech={openAddTech}
          openEditTech={openEditTech}
          handleDeleteTech={handleDeleteTech}
          techAvailabilityMap={techAvailabilityMap}
          onSelectJob={(jobRecord, source) => {
            if (source === 'REPAIR') {
              setCurrentTab('repair_requests')
            } else if (canEdit && jobRecord) {
              openEditModal(jobRecord)
            }
          }}
        />
      )}

      {/* ══════════════════════════════════════════════════════════ */}
      {/* ── TAB 4: KPI & SLA SETTINGS ────────────────────────────── */}
      {/* ══════════════════════════════════════════════════════════ */}
      {currentTab === 'settings' && (
        <WorkOrdersSettings draftKpi={draftKpi} setDraftKpi={setDraftKpi} handleSaveKpiSettings={handleSaveKpiSettings} user={user} canEdit={canEdit} kpiVersions={kpiVersions} />
      )}

      {/* ══════════════════════════════════════════════════════════ */}
      {/* ── MODALS SECTION ──────────────────────────────────────── */}
      {/* ══════════════════════════════════════════════════════════ */}

      {/* 1. Complete Job Modal */}
      <WorkOrdersCompleteModal
        completeModalOpen={completeModalOpen}
        compJob={resolvedCompJob}
        compCalcDuration={compCalcDuration}
        compEndDate={compEndDate}
        compEndTime={compEndTime}
        compSubmitting={compSubmitting}
        setCompEndDate={setCompEndDate}
        setCompEndTime={setCompEndTime}
        setCompleteModalOpen={setCompleteModalOpen}
        handleCompleteJob={handleCompleteJob}
        openInterruptionModal={openInterruptionModal}
        canEditDate={isAdminUser(user)}
        canComplete={canUserCompleteJob(resolvedCompJob, user)}
        permissionNotice={getCompletionPermissionNotice(resolvedCompJob, user)}
      />

      {/* 2. Edit Job Modal */}
      <WorkOrdersEditModal
        editModalOpen={editModalOpen}
        editJob={editJob}
        editTechs={editTechs}
        editSubmitting={editSubmitting}
        setEditJob={setEditJob}
        setEditModalOpen={setEditModalOpen}
        handleEditJob={handleEditJob}
        toggleEditTechSelection={toggleEditTechSelection}
        technicians={technicians}
        inUseMachines={inUseMachines}
        matchedEditActiveMachine={matchedEditActiveMachine}
        canEditDate={isAdminUser(user)}
        user={user}
        techAvailabilityMap={editTechAvailabilityMap}
        onEditStatusChange={handleEditStatusChange}
      />

      {/* 3. Add / Edit Technician Modal */}
      <WorkOrderTechModal techModalOpen={techModalOpen} setTechModalOpen={setTechModalOpen} editingTechId={editingTechId} techForm={techForm} setTechForm={setTechForm} selectedUserId={selectedUserId} systemUsers={systemUsers} technicians={technicians} handleSaveTech={handleSaveTech} handleSelectUserForTech={handleSelectUserForTech} canManageRoutingIds={user?.role === 'admin'} />

      {/* 4. Quick KPI Settings Modal */}
      <WorkOrdersKpiModal kpiModalOpen={kpiModalOpen} draftKpi={draftKpi} setDraftKpi={setDraftKpi} setKpiModalOpen={setKpiModalOpen} handleSaveKpiSettings={handleSaveKpiSettings} kpiVersions={kpiVersions} />

      {/* 6. Interruption & Lost Time Modal */}
        <WorkOrdersInterruptionModal interruptionModalOpen={interruptionModalOpen} interruptionJob={interruptionJob} setInterruptionModalOpen={setInterruptionModalOpen} interruptionTaskName={interruptionTaskName} setInterruptionTaskName={setInterruptionTaskName} interruptionManualMins={interruptionManualMins} setInterruptionManualMins={setInterruptionManualMins} interruptionManualNotes={interruptionManualNotes} setInterruptionManualNotes={setInterruptionManualNotes} showManualAdd={showManualAdd} setShowManualAdd={setShowManualAdd} handleAddManualInterruption={handleAddManualInterruption} handleDeleteInterruption={handleDeleteInterruption} handleStartInterruption={handleStartInterruption} handleStopInterruption={handleStopInterruption} getJobInterruptions={getJobInterruptions} QUICK_INTERRUPTION_PRESETS={QUICK_INTERRUPTION_PRESETS} allJobs={allJobs} technicians={technicians} techAvailabilityMap={interruptionAvailabilityMap} repairRequests={repairRequests} onOpenCreateWorkOrder={handleOpenCreateWorkOrderFromInterruption} canEdit={canEdit} canDelete={canDelete} canAdd={canAdd} user={user} onRepairChanged={handleRepairChanged} toast={toast} onCloseModal={() => setInterruptionTargetInfo(null)} />

      {/* 5. Print A4 PDF Report Modal */}
      <WorkOrdersPrintModal printModalOpen={printModalOpen} printJob={printJob} setPrintModalOpen={setPrintModalOpen} />

      {/* 6. Filtered Work Orders Print Report Modal */}
      <WorkOrdersReportBridge reportModalOpen={reportModalOpen} setReportModalOpen={setReportModalOpen} filteredJobs={filteredJobs} typeFilters={typeFilters} statusFilters={statusFilters} search={search} showDeleted={showDeleted} kpiTargets={kpiTargets} user={user} />

      {/* 6. Daily Progress Update Modal (อัปเดตงานประจำวัน / บันทึกจบวัน) */}
        <WorkOrdersDailyLogModal dailyLogModalOpen={dailyLogModalOpen} dailyLogJob={dailyLogJob} setDailyLogModalOpen={setDailyLogModalOpen} dailyLogDate={dailyLogDate} setDailyLogDate={setDailyLogDate} dailyLogDetails={dailyLogDetails} setDailyLogDetails={setDailyLogDetails} dailyLogHours={dailyLogHours} setDailyLogHours={setDailyLogHours} dailyLogStatus={dailyLogStatus} setDailyLogStatus={setDailyLogStatus} dailyLogTechs={dailyLogTechs} setDailyLogTechs={setDailyLogTechs} dailyLogSubmitting={dailyLogSubmitting} cancellingJobSubmitting={cancellingJobSubmitting} handleSaveDailyLog={handleSaveDailyLog} handleDeleteDailyLog={handleDeleteDailyLog} openCancelJobConfirm={openCancelJobConfirm} technicians={technicians} allJobs={allJobs} repairRequests={repairRequests} repairsLoaded={repairsLoaded} repairsError={repairsError} canEdit={canEdit} canDelete={canDelete} canEditDate={isAdminUser(user)} user={user} />

      {/* 2-Step Confirmation Modal for Cancelling Job */}
        <WorkOrdersCancelModal cancelJobModalOpen={cancelJobModalOpen} dailyLogJob={dailyLogJob} cancelJobReason={cancelJobReason} setCancelJobReason={setCancelJobReason} cancellingJobSubmitting={cancellingJobSubmitting} setCancelJobModalOpen={setCancelJobModalOpen} handleConfirmCancelJob={handleConfirmCancelJob} />

      {/* ── CREATE WORK ORDER MODAL (ป๊อปอัพเปิดใบสั่งงาน) ── */}
        <WorkOrdersCreateModal
          createModalOpen={createModalOpen}
          setCreateModalOpen={handleCreateModalOpenChange}
          handleStartJob={handleStartJob}
          submittingStart={submittingStart}
          mc={mc}
          setMc={setMc}
          ki={ki}
          setKi={setKi}
          design={design}
          setDesign={setDesign}
          jobType={jobType}
          setJobType={setJobType}
          status={status}
          setStatus={setStatus}
          problemCause={problemCause}
          setProblemCause={setProblemCause}
          rollNo={rollNo}
          setRollNo={setRollNo}
          comment={comment}
          setComment={setComment}
          selectedTechs={selectedTechs}
          toggleTechSelection={toggleTechSelection}
          technicians={technicians}
          inUseMachines={inUseMachines}
          matchedActiveMachine={matchedActiveMachine}
          user={user}
          techAvailabilityMap={techAvailabilityMap}
          kiHistoryIndex={kiHistoryIndex}
          isWaitingTech={isWaitingTech}
          setIsWaitingTech={setIsWaitingTech}
          setSelectedTechs={setSelectedTechs}
          techLoadError={techLoadError}
          onRetryTechLoad={loadTechsAndSettings}
        />

      {/* Shared In-use Machines Datalist for Autocomplete in Create/Edit Work Order */}
      <WorkOrdersMachineDatalist inUseMachines={inUseMachines} />

      {/* Mobile Floating Action Button (FAB) for Opening Work Order (Portaled to document.body to lock viewport position) */}
      <WorkOrdersCreateFab currentTab={currentTab} canAdd={canAdd} setCreateModalOpen={handleCreateModalOpenChange} />
    </div>
  )
}
