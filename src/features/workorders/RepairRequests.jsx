import { useState, useEffect, useMemo, useRef } from 'react'
import { RepairStatusRow } from './repairStatusRow.jsx'
import { isActiveTechnician, isAdminUser, resolveRepairRequestEffectiveStatus, WORK_ORDER_STATUS_OPTIONS } from './workOrderNormalize.js'
import { canUserCompleteJob, getCompletionPermissionNotice, isPrivilegedStaff } from './workOrderPermissions.js'
import { buildKiHistoryIndex, evaluateKiIntegrity, resolveKiAutofillUpdate, findCylinderByMachine } from './kiHistoryLookup.js'
import { KiIntegrityAlert, KiSubmitConfirmBox } from './KiIntegrityAlert.jsx'
import {
  Wrench,
  RefreshCw,
  ArrowUpRight,
  Pencil,
  Trash2,
  Plus,
  QrCode,
  FileText,
  SlidersHorizontal,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react'
import { format } from 'date-fns'
import useEntity from '../../hooks/useEntity'
import { useRealtimeTables } from '../../api/realtimeSync'
import { RepairRequestAPI, CylinderAPI, WorkOrderAPI, TechnicianAPI, REPAIR_STATUS } from '../../api/entities'
import { buildTechnicianAvailabilityMap, parseTechNames } from './workOrderTechAvailability.js'
import {
  claimWorkOrderTechLocks,
  commitWorkOrderTechLocks,
  finalizePostSaveTechLocks,
  mergeLockHolderWithRecord,
  releaseWorkOrderTechLocks,
  resolveRepairRequestLockContext,
  resolveWorkOrderLockHolder,
} from './workOrderTechLock.js'
import useWebBuilderMenu from '../../hooks/useWebBuilderMenu'
import SearchInput from '../../components/ui/SearchInput'
import GoogleSheetSyncButton from '../../components/ui/GoogleSheetSyncButton'
import DetailDrawer from '../../components/ui/DetailDrawer'
import Modal from '../../components/ui/Modal'
import F from '../../components/ui/FormField'
import usePagePerms from '../../hooks/usePagePerms'
import { useToast } from '../../components/ui/Toast'
import { useAuth } from '../../contexts/AuthContext'
import { getAppBaseUrl } from '../../utils/telegram'
import {
  createRepairRequest,
  approveRepairRequest,
  updateRepairRequest,
  deleteRepairRequestCascade,
  isWorkOrderLinkedToRepair,
  syncRepairWorkOrderRecord,
  isRepairWorkOrderSyncFailure,
  normalizeRepairRecord,
  encodeRepairProblemDescription,
  buildRepairProblemDescriptionMeta,
  buildMonthlyRequestNo,
  dispatchRepairCompletedNotification,
  dispatchTechnicianAssignedNotification,
  REPAIR_PRIORITY_OPTIONS,
  REPAIR_TYPE_OPTIONS,
  sanitizeRepairRequestPayload,
  appendStatusHistoryEntry,
  parseStatusHistory,
  computeStatusDurations,
  formatStatusDurationsText,
  isCompletedStatusValue,
} from '../../modules/repair'
import CylinderQRModal from '../../components/CylinderQR'
import { useT } from '../../contexts/LanguageContext'
import PdfPreviewModal from '../../components/ui/PdfPreviewModal'
import { generateRepairRequestPdfProps } from '../../utils/pdfDocGenerators'
import { PROBLEM_CAUSE_OPTIONS, getProblemCauseMeta } from '../../constants/problemCause'
import useDeviceView from '../../hooks/useDeviceView'
import RepairRequestsFilterCards from './RepairRequestsFilterCards.jsx'
import { useRepairRequestFilters } from './useRepairRequestFilters.js'
import { sortRepairRequests } from './repairRequestFilters.js'

const EMPTY = {
  request_no: '', status: 'PENDING',
  cylinder_serial: '', cylinder_location: '', cylinder_standard: '', machine_mc: '',
  KI: '', Design: '', roll_no: '', priority: 'ปกติ', repair_type: 'COMPLEX',
  problem_description: '', problem_cause: '', reported_by: '',
  technician_name: '', approved_by: '', approved_at: '', approval_notes: '',
  repair_details: '', parts_used: '', completed_by: '', completed_at: '',
}

// Dropdown options shared with WorkOrders (same 7 statuses) plus APPROVED,
// which exists in live data (approval flow) but has no summary card.
// Dropping APPROVED would leave approved rows with a blank select.
const REPAIR_STATUS_OPTIONS = [
  { value: 'PENDING', label: 'รออนุมัติ' },
  { value: 'APPROVED', label: 'อนุมัติแล้ว' },
  ...WORK_ORDER_STATUS_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
  { value: 'REJECTED', label: 'ไม่อนุมัติ' },
]

const STATUS_CFG = {
  PENDING:     { bg:'rgba(251,191,36,0.12)',  border:'rgba(251,191,36,0.35)',  color:'#f59e0b', dot:'#f59e0b'  },
  IN_PROGRESS: { bg:'rgba(59,130,246,0.12)',  border:'rgba(59,130,246,0.35)',  color:'#3b82f6', dot:'#3b82f6'  },
  WAIT_PARTS:  { bg:'rgba(168,85,247,0.12)',  border:'rgba(168,85,247,0.35)',  color:'#a855f7', dot:'#a855f7'  },
  COMPLETED:   { bg:'rgba(16,185,129,0.12)',  border:'rgba(16,185,129,0.35)',  color:'#10b981', dot:'#10b981'  },
  APPROVED:    { bg:'rgba(99,102,241,0.12)',  border:'rgba(99,102,241,0.35)',  color:'#6366f1', dot:'#6366f1'  },
  WAITING_TECH:    { bg:'rgba(249,115,22,0.12)',  border:'rgba(249,115,22,0.35)',  color:'#f97316', dot:'#f97316'  },
  WAITING_PARTS:   { bg:'rgba(168,85,247,0.12)',  border:'rgba(168,85,247,0.35)',  color:'#a855f7', dot:'#a855f7'  },
  WAITING_SUMMARY: { bg:'rgba(59,130,246,0.12)',  border:'rgba(59,130,246,0.35)',  color:'#3b82f6', dot:'#3b82f6'  },
  WAITING_DYE_TEST:{ bg:'rgba(20,184,166,0.12)',  border:'rgba(20,184,166,0.35)',  color:'#14b8a6', dot:'#14b8a6'  },
  REJECTED:    { bg:'rgba(239,68,68,0.12)',   border:'rgba(239,68,68,0.35)',   color:'#ef4444', dot:'#ef4444'  },
  CANCELLED:   { bg:'rgba(100,116,139,0.12)', border:'rgba(100,116,139,0.35)', color:'#64748b', dot:'#64748b'  },
}

function fmt(dt) {
  if (!dt) return '-'
  try { return format(new Date(dt), 'dd/MM/yy HH:mm') } catch { return dt }
}

// A-18: reopening a previously completed repair must clear completion metadata
// even when it passed through CANCELLED/REJECTED before becoming active again.
function hasCompletionArtifacts(record) {
  if (!record) return false
  const norm = normalizeRepairRecord(record)
  return Boolean(
    record.completed_at ||
    record.completed_by ||
    norm.completed_at ||
    norm.completed_by ||
    norm.gross_duration_hours != null ||
    norm.sunday_duration_hours != null ||
    norm.lost_duration_hours != null ||
    norm.net_working_hours != null ||
    parseStatusHistory(record).some((entry) => isCompletedStatusValue(entry?.status))
  )
}

function isReopeningCompletedRecord(record, nextStatus) {
  if (!record) return false
  const prev = String(record.status || '').trim().toUpperCase()
  const next = String(nextStatus || '').trim().toUpperCase()
  if (!next || next === 'COMPLETED' || next === 'CANCELLED' || next === 'REJECTED') return false
  if (prev === 'COMPLETED') return true
  return (prev === 'CANCELLED' || prev === 'REJECTED') && hasCompletionArtifacts(record)
}

function toDateTimeLocalInput(dt) {
  if (!dt) return ''
  try {
    const parsed = new Date(dt)
    if (Number.isNaN(parsed.getTime())) return ''
    return format(parsed, "yyyy-MM-dd'T'HH:mm")
  } catch {
    return ''
  }
}

function fromDateTimeLocalInput(val) {
  if (!val) return val
  const trimmed = String(val).trim()
  if (!trimmed) return ''
  // Already has timezone info (Z or +/-HH:MM) — preserve as normalized ISO if valid
  if (/(?:Z|[+-]\d{2}:\d{2})$/i.test(trimmed)) {
    const parsed = new Date(trimmed)
    return Number.isNaN(parsed.getTime()) ? trimmed : parsed.toISOString()
  }
  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? trimmed : parsed.toISOString()
}

export function calculateRepairDaysDuration(row) {
  if (!row) return '0 วัน'
  const start = row.approved_at || row.created_at
  if (!start) return '0 วัน'
  const isTerminalClosed = row.status === 'COMPLETED' || row.status === 'REJECTED' || row.status === 'CANCELLED'
  const end = row.completed_at || (isTerminalClosed ? (row.updated_at || row.approved_at || start) : new Date().toISOString())
  const startMs = new Date(start).getTime()
  const endMs = new Date(end).getTime()
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return '0 วัน'
  const diffMs = Math.max(0, endMs - startMs)
  const days = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)))
  return `${days} วัน`
}

export default function RepairRequests({
  passedTechnicians = null,
  passedJobs = null,
  passedAvailabilityMap = null,
  passedRepairRequests = null,
  passedRepairsLoading = null,
  passedReloadRepairs = null,
  onOpenInterruptionModal = null,
  onRepairDeleted = null,
  onRepairChanged = null,
} = {}) {
  const { isMobile } = useDeviceView()
  const { t } = useT()
  const { user } = useAuth()
  const { canAdd, canEdit, canDelete } = usePagePerms('workorders')
  const toast = useToast()
  const { data: entityData, loading: entityLoading, load: entityLoad, save, remove } = useEntity(RepairRequestAPI)
  const data = passedRepairRequests !== null && passedRepairRequests !== undefined ? passedRepairRequests : entityData
  const loading = passedRepairsLoading !== null && passedRepairsLoading !== undefined ? passedRepairsLoading : entityLoading
  const load = typeof passedReloadRepairs === 'function' ? passedReloadRepairs : entityLoad
  const [detailRec, setDetailRec] = useState(null)
  const [pdfItem,   setPdfItem]   = useState(null)
  const [modal,     setModal]     = useState(false)
  const [form,      setForm]      = useState(EMPTY)
  const [saving,    setSaving]    = useState(false)
  const [cylinders, setCylinders] = useState([])
  const [qrModalCylinder, setQrModalCylinder] = useState(null)
  const [pendingKiConfirm, setPendingKiConfirm] = useState(false)
  const lastAutoRef = useRef({ mc: '', design: '', serial: '' })
  const submitLockRef = useRef(false)
  const modalSessionRef = useRef(0)
  const editSnapshotVersionRef = useRef(null)

  // Availability & Unified Tech Pool synchronization
  const [internalTechs, setInternalTechs] = useState(passedTechnicians || [])
  const [internalJobs, setInternalJobs] = useState(passedJobs || [])

  useEffect(() => {
    if (Array.isArray(passedTechnicians)) {
      setInternalTechs(passedTechnicians)
    } else {
      TechnicianAPI.list().then((res) => {
        if (Array.isArray(res)) setInternalTechs(res)
      }).catch(() => {})
    }
  }, [passedTechnicians])

  useEffect(() => {
    if (Array.isArray(passedJobs)) {
      setInternalJobs(passedJobs)
    } else {
      WorkOrderAPI.list().then((res) => {
        if (Array.isArray(res)) setInternalJobs(res)
      }).catch(() => {})
    }
  }, [passedJobs])

  const linkedModalJobId = useMemo(() => {
    if (!modal) return null
    const currentRepairId = form?._id || form?.id || form?.request_no
    if (!currentRepairId) return null
    const linked = (internalJobs || []).find((j) =>
      isWorkOrderLinkedToRepair(j, { reqNo: form?.request_no, reqId: form?.id ?? form?._id })
    )
    return linked?.id ?? linked?.WO_ID ?? linked?.Job_ID ?? null
  }, [modal, form?._id, form?.id, form?.request_no, internalJobs])

  const availabilityMap = useMemo(() => {
    const currentRepairId = form?._id || form?.id || form?.request_no
    const shouldScopeToModalRepair = Boolean(modal && currentRepairId && internalTechs.length > 0)
    if (!shouldScopeToModalRepair && passedAvailabilityMap && Object.keys(passedAvailabilityMap).length > 0) {
      return passedAvailabilityMap
    }
    return buildTechnicianAvailabilityMap({
      technicians: internalTechs,
      allJobs: internalJobs,
      repairRequests: data || [],
      currentJobId: linkedModalJobId,
      currentRepairId,
    })
  }, [passedAvailabilityMap, internalTechs, internalJobs, data, modal, form?._id, form?.id, form?.request_no, linkedModalJobId])

  const techOptions = useMemo(() => {
    if (!internalTechs || internalTechs.length === 0) return null
    const isEasy = form?.repair_type === 'EASY' || (!form?.repair_type && form?.status === 'APPROVED')
    const selectedTechs = parseTechNames(form?.technician_name)
    return internalTechs
      .filter(isActiveTechnician)
      .map((t) => {
        const info = availabilityMap[t.Name]
        const isBusy = Boolean(info?.isBusy)
        const isSelf = selectedTechs.includes(String(t.Name || '').trim())
        // งานทั่วไป: เลือกได้ทุกคนไม่ว่าจะว่างหรือไม่ว่าง
        // งานยาก: เข้มงวด 1 คน 1 เครื่อง (เลือกได้เฉพาะช่างที่ว่าง หรือช่างเดิมในใบนี้; ถ้าไม่ว่างให้กดแทรกงาน)
        const canSelect = isEasy ? true : (!isBusy || isSelf)
        const mcText = info?.machineMc ? `(ติดเครื่อง ${info.machineMc})` : '(ติดงาน)'
        return {
          value: t.Name,
          label: isBusy ? `${t.Name} ${mcText}${!isEasy ? ' [ไม่ว่าง]' : ''}` : `${t.Name} (ว่าง)`,
          disabled: !canSelect,
        }
      })
  }, [internalTechs, availabilityMap, form?.technician_name, form?.repair_type, form?.status])

  useEffect(() => {
    CylinderAPI.list().then(setCylinders).catch(() => setCylinders([]))
  }, [])

  useRealtimeTables(['cylinders'], () => {
    CylinderAPI.list().then(setCylinders).catch(() => setCylinders([]))
  })

  const cylMap = useMemo(() => {
    const m = {}
    cylinders.forEach(c => { if (c.Serial_NOW) m[c.Serial_NOW] = c })
    return m
  }, [cylinders])

  const serialOptions = useMemo(() => cylinders.map(c => c.Serial_NOW).filter(Boolean).sort(), [cylinders])

  const handleSerialChange = (val) => {
    const cyl = cylMap[val]
    lastAutoRef.current = { ...lastAutoRef.current, serial: '' }
    setPendingKiConfirm(false)
    setForm(p => ({
      ...p,
      cylinder_serial:   val,
      machine_mc:        cyl ? cyl.NewMC    : '',
      cylinder_location: cyl ? cyl.Location : '',
      cylinder_standard: cyl ? cyl.Standard : '',
    }))
  }

  const isCreateMode = !(form?._id || form?.id)
  const kiHistoryIndex = useMemo(() => buildKiHistoryIndex(internalJobs, data), [internalJobs, data])
  const kiIntegrity = useMemo(() => {
    if (!modal || !isCreateMode) return null
    return evaluateKiIntegrity({
      index: kiHistoryIndex,
      ki: form.KI,
      currentMc: form.machine_mc,
      currentDesign: form.Design,
    })
  }, [modal, isCreateMode, kiHistoryIndex, form.KI, form.machine_mc, form.Design])

  const handleKiChange = (nextVal) => {
    setPendingKiConfirm(false)
    if (!isCreateMode) {
      setForm(p => ({ ...p, KI: nextVal }))
      return
    }
    const res = resolveKiAutofillUpdate({
      index: kiHistoryIndex,
      nextKi: nextVal,
      currentMc: form.machine_mc,
      currentDesign: form.Design,
      lastAutoMc: lastAutoRef.current.mc,
      lastAutoDesign: lastAutoRef.current.design,
    })

    let nextSerial = form.cylinder_serial || ''
    let nextLocation = form.cylinder_location || ''
    let nextStandard = form.cylinder_standard || ''
    let nextLastSerial = lastAutoRef.current.serial

    const serialWasAuto = Boolean(lastAutoRef.current.serial) && nextSerial === lastAutoRef.current.serial
    const mcChanged = res.nextMc !== (form.machine_mc || '')
    if (!nextSerial || serialWasAuto) {
      const matchedCyl = res.nextMc ? findCylinderByMachine(cylinders, res.nextMc) : null
      if (matchedCyl) {
        nextSerial = matchedCyl.Serial_NOW || ''
        nextLocation = matchedCyl.Location || ''
        nextStandard = matchedCyl.Standard || ''
        nextLastSerial = nextSerial
      } else if (serialWasAuto && (!res.nextMc || mcChanged)) {
        nextSerial = ''
        nextLocation = ''
        nextStandard = ''
        nextLastSerial = ''
      }
    }

    lastAutoRef.current = {
      mc: res.nextLastAutoMc,
      design: res.nextLastAutoDesign,
      serial: nextLastSerial,
    }

    setForm((p) => ({
      ...p,
      KI: nextVal,
      machine_mc: res.nextMc,
      Design: res.nextDesign,
      cylinder_serial: nextSerial,
      cylinder_location: nextLocation,
      cylinder_standard: nextStandard,
    }))
  }

  const handleSelectKiPair = ({ mc, design }) => {
    const matchedCyl = mc ? findCylinderByMachine(cylinders, mc) : null
    lastAutoRef.current = {
      mc: mc || '',
      design: design || '',
      serial: matchedCyl?.Serial_NOW || '',
    }
    setPendingKiConfirm(false)
    setForm(p => ({
      ...p,
      ...(mc ? { machine_mc: mc } : {}),
      ...(design ? { Design: design } : {}),
      ...(matchedCyl ? {
        cylinder_serial: matchedCyl.Serial_NOW || p.cylinder_serial,
        cylinder_location: matchedCyl.Location || p.cylinder_location,
        cylinder_standard: matchedCyl.Standard || p.cylinder_standard,
      } : {}),
    }))
  }

  const openAdd = () => {
    const userName = user?.full_name || user?.username || ''
    lastAutoRef.current = { mc: '', design: '', serial: '' }
    editSnapshotVersionRef.current = null
    setPendingKiConfirm(false)
    setForm({
      ...EMPTY,
      reported_by: userName,
    })
    modalSessionRef.current += 1
    setModal(true)
    setDetailRec(null)
  }

  const openEdit = (r) => {
    lastAutoRef.current = { mc: '', design: '', serial: '' }
    editSnapshotVersionRef.current = r?.updated_at ?? null
    setPendingKiConfirm(false)
    setForm({
      ...EMPTY,
      ...r,
      status:          r.status === 'WAIT_PARTS' ? 'WAITING_PARTS' : (r.status || 'PENDING'),
      Design:          r.Design || r.design || '',
      KI:              r.KI !== undefined && r.KI !== null ? r.KI : (r.ki !== undefined && r.ki !== null ? r.ki : ''),
      roll_no:         r.roll_no ?? r.RollNo ?? r.roll_number ?? '',
      technician_name: r.technician_name || '',
      approved_by:     r.approved_by     || '',
      approved_at:     toDateTimeLocalInput(r.approved_at),
      completed_at:    toDateTimeLocalInput(r.completed_at),
    })
    modalSessionRef.current += 1
    setModal(true)
    setDetailRec(null)
  }

  // Shared side effects (LINE notify + WO/KPI/Dashboard sync), used by both
  // the full edit form and the drawer's quick status dropdown so status edits
  // and synced work orders stay consistent across dashboard & monthly plans.
  const syncCompletedRepair = async (savedRecord, wasCompleted, fallback = {}) => {
    if (savedRecord && savedRecord.status === 'COMPLETED' && !wasCompleted) {
      dispatchRepairCompletedNotification(savedRecord).catch((err) => {
        console.warn('[RepairRequests] Completion notify warning:', err)
      })
    }

    try {
      const result = await syncRepairWorkOrderRecord(savedRecord, {
        fallback,
        workOrderApi: WorkOrderAPI,
      })
      // A failed live-WO read resolves as `{action:'none', error}` instead of
      // throwing; normalize it so callers cannot mistake it for a clean no-op.
      if (isRepairWorkOrderSyncFailure(result)) {
        return { ...result, action: 'failed' }
      }
      return result
    } catch (woSyncErr) {
      console.warn('Work order auto-sync from RepairRequests warning:', woSyncErr)
      return { action: 'failed', workOrder: null, error: woSyncErr }
    }
  }

  const warnRepairWoIfFailed = (woSyncRes) => {
    if (!isRepairWorkOrderSyncFailure(woSyncRes)) return
    toast.warning(
      'ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ',
      woSyncRes.error?.message || 'บันทึกใบแจ้งซ่อมแล้ว แต่ใบสั่งงานที่เชื่อมโยงอาจยังไม่อัปเดต กรุณาตรวจสอบ'
    )
  }

  const submit = async ({ bypassKiConfirm = false } = {}) => {
    if (saving || submitLockRef.current) return
    const mySession = modalSessionRef.current
    const snapshotVersion = editSnapshotVersionRef.current
    const isEdit = !!(form._id || form.id)
    const existing = isEdit
      ? data.find((r) => (r._id || r.id) === (form._id || form.id))
      : null
    const serialForSave = form.cylinder_serial || existing?.cylinder_serial || ''
    if (!serialForSave) return toast.warning('กรุณากรอกข้อมูล', 'ไม่พบซีเรียลกระบอกสำหรับบันทึกรายการนี้')
    if (!isEdit && !bypassKiConfirm && kiIntegrity?.hasAlert && !pendingKiConfirm) {
      setPendingKiConfirm(true)
      toast.warning('พบความขัดแย้งของรหัส KI', kiIntegrity.alertTitle)
      return
    }
    setPendingKiConfirm(false)
    submitLockRef.current = true
    setSaving(true)
    let techLockHolder = null
    let techLockTechs = []
    let techLockLeaseId = null
    try {
      // New records get a running monthly number automatically (the field
      // placeholder promises this); an explicit value typed by the user wins.
      let requestNo = String(form.request_no || '').trim()
      if (!requestNo && !isEdit) {
        try {
          requestNo = buildMonthlyRequestNo(data)
        } catch (e) {
          console.warn('Repair request_no generation warning:', e)
        }
      }
      // request_no is the work-order link key: a duplicate would cross-link two
      // repairs and make the cascade delete the wrong work order.
      if (requestNo) {
        const normalizedNo = requestNo.toLowerCase()
        const duplicate = (Array.isArray(data) ? data : []).find((r) => {
          if (!r || (r._id || r.id) === (form._id || form.id)) return false
          return String(r.request_no || '').trim().toLowerCase() === normalizedNo
        })
        if (duplicate) {
          toast.error('เลขที่ใบแจ้งซ่อมซ้ำ', `เลขที่ ${requestNo} ถูกใช้โดยรายการอื่นแล้ว`)
          return
        }
      }

      const wasCompleted = existing?.status === 'COMPLETED'
      const rawStatus = form.status || 'PENDING'
      const isPendingExit = (existing ? ['PENDING', 'REJECTED', 'CANCELLED'].includes(existing.status) : true) && rawStatus !== (existing?.status || 'PENDING')
      const isEasyAutoApprove = !isEdit && form.repair_type === 'EASY' && ['APPROVED', 'IN_PROGRESS', 'WAITING_TECH', 'PENDING'].includes(rawStatus)
      const isEasyCreate = !isEdit && form.repair_type === 'EASY'
      const isApprovalStep = isPendingExit && !isEasyAutoApprove && ['APPROVED', 'IN_PROGRESS', 'REJECTED', 'CANCELLED', 'COMPLETED', 'WAIT_PARTS', 'WAITING_TECH', 'WAITING_PARTS', 'WAITING_DYE_TEST', 'WAITING_SUMMARY'].includes(rawStatus)
      const isCancelOrRejectTransition = ['CANCELLED', 'REJECTED'].includes(rawStatus) && rawStatus !== (existing?.status || 'PENDING')
      if ((isApprovalStep || isCancelOrRejectTransition) && !isPrivilegedStaff(user)) {
        toast.warning('ไม่มีสิทธิ์อนุมัติ/ปฏิเสธงาน', 'เฉพาะหัวหน้าช่าง หรือ Admin เท่านั้นที่มีสิทธิ์อนุมัติหรือยกเลิกใบแจ้งซ่อม')
        return
      }
      const statusBeforeHistory = isEasyCreate && rawStatus === 'PENDING' ? 'APPROVED' : rawStatus
      const effectiveStatus = resolveRepairRequestEffectiveStatus({
        nextStatus: statusBeforeHistory,
        previousStatus: existing?.status,
        technicians: form.technician_name || '',
      })
      if (effectiveStatus === 'COMPLETED' && !wasCompleted) {
        if (!canUserCompleteJob(existing || form, user)) {
          toast.warning('ไม่มีสิทธิ์จบงาน', getCompletionPermissionNotice(existing || form, user))
          setSaving(false)
          return
        }
      }
      if (form.repair_type !== 'EASY' && ['APPROVED', 'IN_PROGRESS'].includes(effectiveStatus)) {
        const selectedTechs = parseTechNames(form.technician_name)
        const selfIds = new Set([form?._id, form?.id, form?.request_no, linkedModalJobId].filter(Boolean).map(String))
        const busyTech = selectedTechs.find((name) => {
          const info = availabilityMap[name]
          if (!info?.isBusy) return false
          if (info.jobId && selfIds.has(String(info.jobId))) return false
          return true
        })
        if (busyTech) {
          const info = availabilityMap[busyTech]
          const mcLabel = info?.machineMc ? ` (ติดเครื่อง ${info.machineMc})` : ''
          toast.warning(
            'ช่างไม่ว่างสำหรับงานยาก',
            `${busyTech} กำลังติดงานอื่นอยู่${mcLabel} กรุณาเลือกช่างที่ว่างหรือใช้ระบบแทรกงาน`
          )
          return
        }
      }
      const isReopeningFromCompleted =
        isEdit &&
        isReopeningCompletedRecord(existing, effectiveStatus)
      let completedAt = form.completed_at ? fromDateTimeLocalInput(form.completed_at) : form.completed_at
      let completedBy = form.completed_by
      if (effectiveStatus === 'COMPLETED' && !completedAt) {
        completedAt = new Date().toISOString()
      } else if (isReopeningFromCompleted) {
        completedAt = null
        completedBy = null
      }
      if (effectiveStatus === 'COMPLETED' && !completedBy) {
        completedBy = user?.full_name || user?.username || 'ช่างซ่อมบำรุง'
      }

      const prevHistory = existing ? parseStatusHistory(existing) : []
      const nextHistory = appendStatusHistoryEntry(prevHistory, effectiveStatus, {
        nowIso: new Date().toISOString(),
        techNames: form.technician_name || '',
      })

      const isApprovingFromPending =
        isEdit &&
        existing?.status === 'PENDING' &&
        ['APPROVED', 'IN_PROGRESS', 'WAITING_TECH'].includes(effectiveStatus)
      const resolvedApprovedBy =
        form.approved_by ||
        (isEasyAutoApprove ? 'งานง่าย (ไม่ต้องรออนุมัติ)' : undefined) ||
        (isApprovingFromPending ? (user?.full_name || user?.username || 'Supervisor') : undefined)
      const formattedApprovedAt = form.approved_at ? fromDateTimeLocalInput(form.approved_at) : form.approved_at
      const resolvedApprovedAt =
        formattedApprovedAt ||
        (isEasyAutoApprove || isApprovingFromPending ? new Date().toISOString() : undefined)

      let payload = sanitizeRepairRequestPayload({
        ...form,
        status: effectiveStatus,
        ...(requestNo ? { request_no: requestNo } : {}),
        cylinder_serial: serialForSave,
        ...(resolvedApprovedBy !== undefined ? { approved_by: resolvedApprovedBy } : {}),
        ...(resolvedApprovedAt !== undefined ? { approved_at: resolvedApprovedAt } : {}),
        ...(completedAt !== undefined ? { completed_at: completedAt } : {}),
        ...(completedBy !== undefined ? { completed_by: completedBy } : {}),
        problem_description: encodeRepairProblemDescription(form.problem_description, {
          ...buildRepairProblemDescriptionMeta(form),
          // Reopening clears the completion meta (the old column nulls were
          // stripped by the sanitizer and no longer had any effect).
          ...(isReopeningFromCompleted
            ? {
                interruption_logs: [],
                gross_duration_hours: null,
                sunday_duration_hours: null,
                lost_duration_hours: null,
                net_working_hours: null,
              }
            : {}),
          Design: form.Design,
          KI: form.KI,
          roll_no: form.roll_no ?? form.RollNo,
          priority: form.priority || 'ปกติ',
          repair_type: form.repair_type || (effectiveStatus === 'APPROVED' ? 'EASY' : 'COMPLEX'),
          problem_cause: form.problem_cause,
          status_history: nextHistory,
        }),
      })
      let savedRecord = null
      const editTargetId = payload.id || form._id || form.id
      const lockSource = isEdit
        ? {
            ...(existing || {}),
            ...payload,
            id: existing?.id ?? form.id ?? editTargetId,
            _id: existing?._id ?? form._id,
            request_no: payload.request_no || existing?.request_no || form.request_no,
          }
        : {
            request_no: payload.request_no || requestNo,
            technician_name: payload.technician_name,
            repair_type: payload.repair_type,
            approved_by: payload.approved_by,
          }
      const lockContext = resolveRepairRequestLockContext(lockSource, {
        status: payload.status,
        repairType: payload.repair_type,
      })
      if (lockContext) {
        const claim = await claimWorkOrderTechLocks({
          holder: lockContext.holder,
          techs: lockContext.techs,
          toast,
        })
        if (!claim.ok) return
        techLockHolder = lockContext.holder
        techLockTechs = lockContext.techs
        techLockLeaseId = claim.leaseId
      }
      let requestNoReplaced = false
      let requestedRequestNo = ''
      if (isEdit && editTargetId) {
        const res = snapshotVersion
          ? await updateRepairRequest(editTargetId, payload, { expectedUpdatedAt: snapshotVersion })
          : await updateRepairRequest(editTargetId, payload)
        savedRecord = res.data
      } else {
        const matchingCyl = cylMap[serialForSave] || cylinders.find((c) => c.Serial_NOW === serialForSave || c.Serial_OLD === serialForSave)
        const res = await createRepairRequest(payload, { cylinder: matchingCyl })
        savedRecord = res.data
        requestNoReplaced = Boolean(res.requestNoReplaced)
        requestedRequestNo = res.requestedRequestNo || payload.request_no || form.request_no || ''
      }
      const persistedRepair = {
        ...(isEdit ? existing : {}),
        ...payload,
        ...(savedRecord || {}),
        id: savedRecord?.id ?? savedRecord?._id ?? (isEdit ? editTargetId : undefined),
        _id: savedRecord?._id ?? (isEdit ? existing?._id : undefined),
        request_no:
          savedRecord?.request_no || payload.request_no || (isEdit ? existing?.request_no : requestNo),
      }
      const persistedHolder = resolveWorkOrderLockHolder(persistedRepair, 'REPAIR')
      const rollbackCreatedRepair = async (failureTitle) => {
        const createdId = savedRecord?.id ?? savedRecord?._id
        if (!createdId || typeof remove !== 'function') {
          toast.error(
            failureTitle,
            `ไม่สามารถลบใบแจ้งซ่อม ${persistedRepair.request_no || createdId || ''} ได้ กรุณาลบด้วยตนเองแล้วลองใหม่`
          )
          return false
        }
        try {
          await remove(createdId)
          toast.error(
            failureTitle,
            `ยกเลิกใบแจ้งซ่อม ${persistedRepair.request_no || createdId} แล้ว กรุณาลองใหม่อีกครั้ง`
          )
          return true
        } catch (rollbackErr) {
          console.warn('[RepairRequests] Rollback created repair after lock failure failed:', rollbackErr)
          toast.error(
            failureTitle,
            `ไม่สามารถลบใบแจ้งซ่อม ${persistedRepair.request_no || createdId} ได้ กรุณาลบด้วยตนเองแล้วลองใหม่`
          )
          return false
        }
      }
      if (techLockLeaseId) {
        let leaseId = techLockLeaseId
        techLockLeaseId = null
        let effectiveLockHolder = techLockHolder
        if (!isEdit && requestNoReplaced) {
          // D1 renumbered request_no: the claim lives under the old duplicate
          // holder and cannot commit against the saved row. Release that exact
          // lease and re-claim the persisted row identity first.
          await releaseWorkOrderTechLocks({ holder: techLockHolder, techs: techLockTechs, leaseId })
          const rekeyedHolder = persistedHolder
          const reclaim = await claimWorkOrderTechLocks({
            holder: rekeyedHolder,
            techs: techLockTechs,
            toast,
          })
          if (!reclaim.ok) {
            await rollbackCreatedRepair('ยืนยันการล็อกช่างไม่สำเร็จ')
            return
          }
          effectiveLockHolder = rekeyedHolder
          leaseId = reclaim.leaseId
        }
        const commitHolder = mergeLockHolderWithRecord(effectiveLockHolder, persistedRepair, 'REPAIR')
        if (isEdit && editTargetId) {
          const lockResult = await finalizePostSaveTechLocks({
            holder: commitHolder,
            techs: techLockTechs,
            leaseId,
            saveJob: (row, opts = {}) => updateRepairRequest(editTargetId, row, opts),
            previousRow: existing || lockSource,
            savedRow: savedRecord,
            toast,
            rowLabel: persistedRepair.request_no || savedRecord?.request_no || editTargetId,
          })
          if (!lockResult.ok) return
        } else {
          const commit = await commitWorkOrderTechLocks({
            holder: commitHolder,
            techs: techLockTechs,
            leaseId,
          })
          if (!commit.ok) {
            if (commit.leaseLost) {
              await releaseWorkOrderTechLocks({ holder: commitHolder, techs: techLockTechs, leaseId })
              await rollbackCreatedRepair('ยืนยันการล็อกช่างไม่สำเร็จ')
            } else {
              const rolledBack = await rollbackCreatedRepair('ยืนยันการล็อกช่างไม่สำเร็จ')
              // The created row is gone: release its pending lease immediately
              // instead of blocking the technicians for the full 2-minute TTL.
              // If deletion failed, keep the pending lease until TTL so the
              // surviving row stays protected.
              if (rolledBack) {
                await releaseWorkOrderTechLocks({ holder: commitHolder, techs: techLockTechs, leaseId })
              }
            }
            return
          }
        }
      } else if (persistedHolder?.holderId) {
        // Paused/terminal/EASY/no-tech saves must not leave committed locks.
        await releaseWorkOrderTechLocks({ holder: persistedHolder })
      }
      if (requestNoReplaced) {
        toast.info(
          'ระบบเปลี่ยนเลขที่ใบแจ้งซ่อม',
          `เลขที่ ${requestedRequestNo} ถูกใช้แล้ว จึงออกเลขใหม่ ${savedRecord?.request_no || ''} ให้อัตโนมัติ`
        )
      }
      await load()
      if (isEdit && isApprovingFromPending && savedRecord?.technician_name) {
        dispatchTechnicianAssignedNotification(savedRecord).catch((err) => {
          console.warn('[RepairRequests] Technician notify warning:', err)
        })
      }

      const woSyncRes = await syncCompletedRepair(savedRecord, wasCompleted, form)
      warnRepairWoIfFailed(woSyncRes)
      onRepairChanged?.({
        type: isEdit ? 'update' : 'create',
        record: savedRecord,
        woSyncAction: woSyncRes?.action,
        ...(isRepairWorkOrderSyncFailure(woSyncRes) ? { woSyncWarningHandled: true } : {}),
        ...(woSyncRes?.error ? { error: woSyncRes.error } : {}),
      })

      toast.success(isEdit ? 'แก้ไขข้อมูลสำเร็จ' : 'เพิ่มข้อมูลสำเร็จ', `${savedRecord?.request_no || form.request_no || serialForSave}`)
      if (mySession === modalSessionRef.current) {
        setModal(false)
      }
    } catch (e) {
      if (techLockLeaseId) {
        await releaseWorkOrderTechLocks({
          holder: techLockHolder,
          techs: techLockTechs,
          leaseId: techLockLeaseId,
        })
        techLockLeaseId = null
      }
      if (e?.code === 'RECORD_CONFLICT') {
        toast.error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาโหลดข้อมูลล่าสุดแล้วลองอีกครั้ง')
        try {
          await load()
        } catch (reloadErr) {
          console.warn('[RepairRequests] Reload after repair conflict failed:', reloadErr)
        }
        if (mySession === modalSessionRef.current) {
          setModal(false)
        }
        return
      }
      toast.error('เกิดข้อผิดพลาด', e.message)
    }
    finally {
      submitLockRef.current = false
      setSaving(false)
    }
  }

  const del = async (id) => {
    if (!confirm('ยืนยันการลบรายการนี้?')) return false
    try {
      const target = (Array.isArray(data) ? data : []).find((r) => (r._id || r.id) === id) || null
      const result = await deleteRepairRequestCascade(id, {
        targetRecord: target,
        workOrderApi: WorkOrderAPI,
        repairRequestApi: { ...RepairRequestAPI, delete: remove },
      })
      const deleteHolder = resolveWorkOrderLockHolder(target || { id }, 'REPAIR')
      if (deleteHolder?.holderId) {
        await releaseWorkOrderTechLocks({ holder: deleteHolder })
      }
      if (typeof onRepairChanged === 'function') {
        onRepairChanged({ type: 'delete', ...result })
      } else {
        onRepairDeleted?.(result)
      }
      if (result.workOrderCascadeFailed) {
        toast.warning(
          'ลบใบแจ้งซ่อมแล้ว แต่ลบใบสั่งงานที่เชื่อมโยงไม่สำเร็จ',
          'กรุณาตรวจสอบและลบใบสั่งงานที่ค้างอยู่ในเมนูใบสั่งงาน'
        )
      } else {
        toast.success('ลบข้อมูลสำเร็จ')
      }
      return true
    } catch (e) {
      toast.error('เกิดข้อผิดพลาด', e.message)
      return false
    }
  }

  const [statusSaving, setStatusSaving] = useState(false)
  const statusLockRef = useRef(false)

  // Drawer's quick status dropdown: same save path and COMPLETED side
  // effects as the full form, without opening the edit modal.
  const quickRepairStatus = async (rec, nextStatus) => {
    const id = rec?._id || rec?.id
    if (!id || !nextStatus || rec.status === nextStatus || statusSaving || statusLockRef.current) return
    const effectiveStatus = resolveRepairRequestEffectiveStatus({
      nextStatus,
      previousStatus: rec.status,
      technicians: rec.technician_name || '',
    })
    if (rec.status === effectiveStatus) return
    if (!canEdit) {
      toast.warning('ไม่มีสิทธิ์', 'บัญชีนี้แก้ไขสถานะไม่ได้')
      return
    }
    statusLockRef.current = true
    setStatusSaving(true)
    let techLockHolder = null
    let techLockTechs = []
    let techLockLeaseId = null
    try {
      const wasCompleted = rec.status === 'COMPLETED'
      const isPendingDecision = ['PENDING', 'REJECTED', 'CANCELLED'].includes(rec.status) && effectiveStatus !== rec.status
      const isCancelOrRejectTransition = ['CANCELLED', 'REJECTED'].includes(effectiveStatus) && effectiveStatus !== rec.status
      if ((isPendingDecision || isCancelOrRejectTransition) && !isPrivilegedStaff(user)) {
        toast.warning('ไม่มีสิทธิ์อนุมัติ/ปฏิเสธงาน', 'เฉพาะหัวหน้าช่าง หรือ Admin เท่านั้นที่มีสิทธิ์อนุมัติหรือยกเลิกใบแจ้งซ่อม')
        return
      }
      if (effectiveStatus === 'COMPLETED' && !wasCompleted) {
        if (!canUserCompleteJob(rec, user)) {
          toast.warning('ไม่มีสิทธิ์จบงาน', getCompletionPermissionNotice(rec, user))
          return
        }
      }
      if (rec.repair_type !== 'EASY' && ['APPROVED', 'IN_PROGRESS'].includes(effectiveStatus)) {
        const assignedTechs = parseTechNames(rec.technician_name)
        if (assignedTechs.length > 0) {
          const linkedJob = (internalJobs || []).find((j) =>
            isWorkOrderLinkedToRepair(j, { reqNo: rec?.request_no, reqId: rec?.id ?? rec?._id })
          )
          const linkedJobId = linkedJob?.id ?? linkedJob?.WO_ID ?? linkedJob?.Job_ID ?? null
          const scopedAvail = internalTechs.length > 0
            ? buildTechnicianAvailabilityMap({
                technicians: internalTechs,
                allJobs: internalJobs,
                repairRequests: data || [],
                currentJobId: linkedJobId,
                currentRepairId: id,
              })
            : (passedAvailabilityMap || {})
          const selfIds = new Set([rec?._id, rec?.id, rec?.request_no, linkedJobId].filter(Boolean).map(String))
          const busyTech = assignedTechs.find((name) => {
            const info = scopedAvail[name]
            if (!info?.isBusy) return false
            if (info.jobId && selfIds.has(String(info.jobId))) return false
            return true
          })
          if (busyTech) {
            const info = scopedAvail[busyTech]
            const mcLabel = info?.machineMc ? ` (ติดเครื่อง ${info.machineMc})` : ''
            toast.warning(
              'ช่างไม่ว่างสำหรับงานยาก',
              `${busyTech} กำลังติดงานอื่นอยู่${mcLabel} กรุณาเลือกช่างที่ว่างหรือใช้ระบบแทรกงาน`
            )
            return
          }
        }
      }
      const updateData = { status: effectiveStatus }
      const isReopeningFromCompleted = isReopeningCompletedRecord(rec, effectiveStatus)
      if (rec.status === 'PENDING' && ['APPROVED', 'IN_PROGRESS', 'WAITING_TECH'].includes(effectiveStatus)) {
        if (!rec.approved_by) {
          updateData.approved_by = user?.full_name || user?.username || 'หัวหน้าช่าง'
        }
        if (!rec.approved_at) {
          updateData.approved_at = new Date().toISOString()
        }
      }
      if (effectiveStatus === 'COMPLETED' && !rec.completed_at) {
        updateData.completed_at = new Date().toISOString()
        if (!rec.completed_by) {
          updateData.completed_by = user?.full_name || user?.username || 'ช่างซ่อมบำรุง'
        }
      } else if (isReopeningFromCompleted) {
        updateData.completed_at = null
        updateData.completed_by = null
      }
      const nextHist = appendStatusHistoryEntry(parseStatusHistory(rec), effectiveStatus, {
        nowIso: new Date().toISOString(),
        techNames: rec.technician_name || '',
      })
      updateData.problem_description = encodeRepairProblemDescription(rec.problem_description || '', {
        ...buildRepairProblemDescriptionMeta(rec),
        // Reopening clears the completion meta; the old column nulls were
        // stripped by the sanitizer and no longer had any effect.
        ...(isReopeningFromCompleted
          ? {
              interruption_logs: [],
              gross_duration_hours: null,
              sunday_duration_hours: null,
              lost_duration_hours: null,
              net_working_hours: null,
            }
          : {}),
        Design: rec.Design,
        KI: rec.KI,
        roll_no: rec.roll_no || rec.RollNo,
        priority: rec.priority || 'ปกติ',
        repair_type: rec.repair_type || 'COMPLEX',
        problem_cause: rec.problem_cause,
        status_history: nextHist,
      })
      const lockContext = resolveRepairRequestLockContext(rec, {
        status: effectiveStatus,
        repairType: rec.repair_type,
      })
      if (lockContext) {
        const claim = await claimWorkOrderTechLocks({
          holder: lockContext.holder,
          techs: lockContext.techs,
          toast,
        })
        if (!claim.ok) return
        techLockHolder = lockContext.holder
        techLockTechs = lockContext.techs
        techLockLeaseId = claim.leaseId
      }
      const { data: saved } = await updateRepairRequest(id, updateData, {
        expectedStatus: rec.status,
        ...(rec.updated_at ? { expectedUpdatedAt: rec.updated_at } : {}),
      })
      const savedRecord = normalizeRepairRecord({ ...rec, ...updateData, ...(saved || {}) })
      const persistedHolder = resolveWorkOrderLockHolder(savedRecord, 'REPAIR')
      if (techLockLeaseId) {
        const leaseId = techLockLeaseId
        techLockLeaseId = null
        const commitHolder = mergeLockHolderWithRecord(techLockHolder, savedRecord, 'REPAIR')
        const lockResult = await finalizePostSaveTechLocks({
          holder: commitHolder,
          techs: techLockTechs,
          leaseId,
          saveJob: (row, opts = {}) => updateRepairRequest(id, row, opts),
          previousRow: rec,
          savedRow: saved,
          toast,
          rowLabel: rec.request_no || id,
        })
        if (!lockResult.ok) return
      } else if (persistedHolder?.holderId) {
        await releaseWorkOrderTechLocks({ holder: persistedHolder })
      }
      if (
        rec.status === 'PENDING' &&
        ['APPROVED', 'IN_PROGRESS', 'WAITING_TECH'].includes(effectiveStatus) &&
        savedRecord?.technician_name
      ) {
        dispatchTechnicianAssignedNotification(savedRecord).catch((err) => {
          console.warn('[RepairRequests] Quick status technician notify warning:', err)
        })
      }
      const woSyncRes = await syncCompletedRepair(savedRecord, wasCompleted, rec)
      warnRepairWoIfFailed(woSyncRes)
      setDetailRec((prev) => (prev && (prev._id || prev.id) === id ? savedRecord : prev))
      await load()
      onRepairChanged?.({
        type: 'update',
        record: savedRecord,
        woSyncAction: woSyncRes?.action,
        ...(isRepairWorkOrderSyncFailure(woSyncRes) ? { woSyncWarningHandled: true } : {}),
        ...(woSyncRes?.error ? { error: woSyncRes.error } : {}),
      })
      toast.success('อัปเดตสถานะสำเร็จ', STATUS_TH[effectiveStatus] || effectiveStatus)
    } catch (e) {
      if (techLockLeaseId) {
        await releaseWorkOrderTechLocks({
          holder: techLockHolder,
          techs: techLockTechs,
          leaseId: techLockLeaseId,
        })
        techLockLeaseId = null
      }
      if (e?.code === 'RECORD_CONFLICT') {
        toast.error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาโหลดข้อมูลล่าสุดแล้วลองอีกครั้ง')
        try {
          await load()
        } catch (reloadErr) {
          console.warn('[RepairRequests] Reload after status conflict failed:', reloadErr)
        }
        return
      }
      toast.error('เกิดข้อผิดพลาด', e.message)
    }
    finally {
      statusLockRef.current = false
      setStatusSaving(false)
    }
  }

  // Legacy repair codes keep their Thai labels; WO labels win on shared
  // codes (COMPLETED) so both menus speak one language.
  const STATUS_TH = Object.fromEntries([
    ...REPAIR_STATUS.map((s) => [s.value, s.label]),
    ...REPAIR_STATUS_OPTIONS.map((s) => [s.value, s.label]),
  ])


  const getRRFallbackCols = () => [
    { field:'request_no',          label: t('rr_field_no'),          type:'text'     },
    { field:'repair_type',         label: 'ประเภทงาน',                type:'select'   },
    { field:'cylinder_serial',     label: 'ซีเรียล',                  type:'text'     },
    { field:'machine_mc',          label: 'เครื่องปัจจุบัน',          type:'text'     },
    { field:'Design',              label: 'Design',                   type:'text'     },
    { field:'KI',                  label: 'KI',                       type:'number'   },
    { field:'roll_no',             label: 'เลขม้วน',                  type:'number'   },
    { field:'cylinder_location',   label: t('cyl_th_loc'),            type:'text'     },
    { field:'problem_description', label: t('rr_field_problem'),      type:'textarea' },
    { field:'problem_cause',       label: 'สาเหตุปัญหา',              type:'select'   },
    { field:'status',              label: t('status'),                 type:'select'   },
    { field:'reported_by',         label: t('rr_field_reported_by'),  type:'text'     },
    { field:'technician_name',     label: t('wo_th_tech'),            type:'text'     },
    { field:'working_duration',    label: 'ระยะเวลา',                 type:'text'     },
    { field:'created_at',          label: t('rr_field_created_at'),   type:'datetime' },
    { field:'completed_at',        label: t('rr_field_completed_at'), type:'datetime' },
  ]

  const normalizedData = useMemo(() => (Array.isArray(data) ? data.map(normalizeRepairRecord) : []), [data])
  const activeDetailRec = useMemo(() => {
    if (!detailRec) return null
    const targetId = detailRec._id || detailRec.id
    if (!targetId) return detailRec
    return normalizedData.find((r) => (r._id || r.id) === targetId) || detailRec
  }, [detailRec, normalizedData])
  const byStatus = REPAIR_STATUS.reduce((acc, s) => {
    acc[s.value] = normalizedData.filter(
      r => r.status === s.value || (s.value === 'WAIT_PARTS' && r.status === 'WAITING_PARTS')
    ).length
    return acc
  }, {})

  const wbCols = useWebBuilderMenu('/repair-requests')
  const sourceCols = (wbCols && wbCols.length > 0) ? wbCols : getRRFallbackCols()
  const cols = (() => {
    const list = [...sourceCols]
    const hasRepairType = list.some(c => c.field === 'repair_type')
    const hasDesign = list.some(c => c.field === 'Design' || c.field === 'design')
    const hasKI = list.some(c => c.field === 'KI' || c.field === 'ki')
    const hasRollNo = list.some(c => c.field === 'roll_no' || c.field === 'RollNo')
    if (!hasRepairType) list.splice(1, 0, { field: 'repair_type', label: 'ประเภทงาน', type: 'select' })
    const machineIdx = list.findIndex(c => c.field === 'machine_mc')
    const insertAt = machineIdx >= 0 ? machineIdx + 1 : 0
    if (!hasDesign) list.splice(insertAt, 0, { field: 'Design', label: 'Design', type: 'text' })
    const kiInsertAt = list.findIndex(c => c.field === 'Design' || c.field === 'design') + 1
    if (!hasKI) list.splice(kiInsertAt, 0, { field: 'KI', label: 'KI', type: 'number' })
    const rollInsertAt = list.findIndex(c => c.field === 'KI' || c.field === 'ki') + 1
    if (!hasRollNo) list.splice(rollInsertAt, 0, { field: 'roll_no', label: 'เลขม้วน', type: 'number' })
    const hasProblemCause = list.some(c => c.field === 'problem_cause')
    if (!hasProblemCause) {
      const probIdx = list.findIndex(c => c.field === 'problem_description')
      list.splice(probIdx >= 0 ? probIdx + 1 : list.length, 0, { field: 'problem_cause', label: 'สาเหตุปัญหา', type: 'select' })
    }
    return list
  })()

  const {
    search,
    setSearch,
    selectedYears,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    sort,
    typeFilters,
    statusFilters,
    causeFilters,
    showFinished,
    isFilterOpen,
    availableYears,
    filterCounts,
    displayRows,
    hasActiveFilters,
    toggleYearFilter,
    clearYearFilter,
    toggleTypeFilter,
    clearTypeFilters,
    toggleStatusFilter,
    clearStatusFilters,
    toggleCauseFilter,
    clearCauseFilters,
    toggleSort,
    setSortDir,
    handleShowFinishedChange,
    handleClearAllFilters,
    toggleAccordion,
  } = useRepairRequestFilters(normalizedData)

  const renderRRCell = (row, col) => {
    const val = row[col.field]
    if (col.field === 'repair_type') {
      const isEasy = val === 'EASY' || (!val && (row.approved_by?.includes('งานง่าย') || (row.status === 'APPROVED' && row.technician_name)))
      return isEasy ? (
        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: 4,
          padding: '2px 8px', borderRadius: 12, fontSize: 11, fontWeight: 800,
          background: '#ecfdf5', color: '#059669', border: '1px solid #a7f3d0'
        }}>
          ⚡ งานง่าย
        </span>
      ) : (
        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: 4,
          padding: '2px 8px', borderRadius: 12, fontSize: 11, fontWeight: 800,
          background: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe'
        }}>
          🛡️ งานยาก
        </span>
      )
    }
    if (col.field === 'problem_cause') {
      const meta = getProblemCauseMeta(val)
      if (!meta) return <span style={{ color: 'var(--text-400)' }}>-</span>
      return (
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${meta.badgeClass}`}
          title={`สาเหตุปัญหา: ${meta.label}`}
        >
          <span>{meta.icon}</span>
          <span>{meta.label}</span>
        </span>
      )
    }
    if (col.field === 'status') {
      const cfg = STATUS_CFG[val] || {}
      return (
        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          padding: '3px 9px', borderRadius: 20, fontSize: 11, fontWeight: 700,
          background: cfg.bg || 'var(--bg-card)', border: `1px solid ${cfg.border || 'var(--border)'}`, color: cfg.color || 'var(--text-500)',
        }}>
          <span style={{ width: 5, height: 5, borderRadius: '50%', background: cfg.dot || 'currentColor', flexShrink: 0 }} />
          {STATUS_TH[val] || val}
        </span>
      )
    }
    if (col.field === 'Design' || col.field === 'design') {
      const d = val || row.Design || row.design
      return d ? <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-900)' }}>{d}</span> : <span style={{ color: 'var(--text-400)' }}>-</span>
    }
    if (col.field === 'KI' || col.field === 'ki') {
      const k = (val !== undefined && val !== null && val !== '') ? val : (row.KI !== undefined && row.KI !== null && row.KI !== '' ? row.KI : (row.ki ?? ''))
      return (k !== '' && k !== undefined && k !== null) ? <span style={{ fontSize: 12, fontWeight: 800, fontFamily: 'monospace', color: '#2563eb' }}>{String(k)}</span> : <span style={{ color: 'var(--text-400)' }}>-</span>
    }
    if (col.field === 'roll_no' || col.field === 'RollNo' || col.field === 'roll_number') {
      const r = (val !== undefined && val !== null && val !== '') ? val : (row.roll_no ?? row.RollNo ?? row.roll_number ?? '')
      return (r !== '' && r !== undefined && r !== null) ? <span style={{ fontSize: 12, fontWeight: 800, fontFamily: 'monospace', color: '#059669' }}>{String(r)}</span> : <span style={{ color: 'var(--text-400)' }}>-</span>
    }
    if (col.field === 'working_duration' || col.field === 'duration') {
      const daysText = calculateRepairDaysDuration(row)
      const durText = formatStatusDurationsText(
        computeStatusDurations(row, {
          currentStatus: row.status,
          fallbackStartIso: row.created_at || row.approved_at,
        })
      )
      return (
        <div>
          <span className="font-mono font-bold text-xs" style={{ color: row.status === 'COMPLETED' ? 'var(--text-900)' : 'var(--text-500)' }}>
            {daysText}
          </span>
          {durText && (
            <div className="text-[10px] text-slate-400 dark:text-slate-500 truncate max-w-[200px]" title={durText}>
              {durText}
            </div>
          )}
        </div>
      )
    }
    if (col.field === 'created_at' || col.field === 'completed_at' || col.type === 'datetime')
      return <span style={{ fontSize:11, color: col.field === 'completed_at' && val ? '#10b981' : 'var(--text-500)' }}>{fmt(val)}</span>
    if (col.type === 'textarea' || col.field === 'problem_description')
      return <span style={{ fontSize:12, display:'block', maxWidth:200, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{val || '-'}</span>
    if (val === null || val === undefined || val === '')
      return <span style={{ color:'var(--text-400)' }}>-</span>
    return <span style={{ fontSize:12 }}>{String(val)}</span>
  }

  const openDetail = (r) => setDetailRec(r)

  const hasFieldVal = (v) => v !== undefined && v !== null && String(v).trim() !== ''
  const drawerGroups = activeDetailRec ? [
    {
      label: t('dr_request_info'),
      fields: [
        { label: t('rr_field_no'),         value: activeDetailRec.request_no },
        {
          label: 'ประเภทงาน',
          value: (activeDetailRec.repair_type === 'EASY' || (!activeDetailRec.repair_type && (activeDetailRec.approved_by?.includes('งานง่าย') || (activeDetailRec.status === 'APPROVED' && activeDetailRec.technician_name))))
            ? '⚡ งานทั่วไป / งานง่าย (เลือกช่างตรง / อนุมัติอัตโนมัติ)'
            : '🛡️ งานยาก / งานซ่อมใหญ่ (รอหัวหน้าอนุมัติ)'
        },
        { label: t('status'),              value: STATUS_TH[activeDetailRec.status] || activeDetailRec.status },
        { label: t('rr_field_created_at'), value: fmt(activeDetailRec.created_at) },
      ],
    },
    {
      label: t('dr_cylinder_info'),
      fields: [
        { label: 'ซีเรียล',           value: activeDetailRec.cylinder_serial },
        { label: 'เครื่องปัจจุบัน',   value: activeDetailRec.machine_mc },
        { label: 'Design',            value: activeDetailRec.Design },
        { label: 'KI',                value: activeDetailRec.KI },
        { label: 'เลขม้วน',           value: activeDetailRec.roll_no ?? activeDetailRec.RollNo },
        { label: t('cyl_th_loc'),     value: activeDetailRec.cylinder_location },
        { label: t('cyl_th_standard'),value: activeDetailRec.cylinder_standard },
      ].filter(f => hasFieldVal(f.value)),
    },
    {
      label: t('dr_problem'),
      fields: [
        { label: 'สาเหตุปัญหา', value: activeDetailRec.problem_cause },
        { label: t('rr_field_problem'),     value: activeDetailRec.problem_description },
        { label: t('rr_field_reported_by'), value: activeDetailRec.reported_by },
      ],
    },
    {
      label: t('dr_assignment'),
      fields: [
        { label: t('wo_th_tech'),               value: activeDetailRec.technician_name },
        { label: t('rr_field_approved_by'),     value: activeDetailRec.approved_by },
        { label: t('rr_field_approved_at'),     value: fmt(activeDetailRec.approved_at) },
        { label: t('rr_field_approval_notes'),  value: activeDetailRec.approval_notes },
      ].filter(f => hasFieldVal(f.value)),
    },
    {
      label: t('dr_repair_result'),
      fields: [
        { label: t('rr_field_repair_details'), value: activeDetailRec.repair_details },
        { label: t('rr_field_parts_used'),     value: activeDetailRec.parts_used },
        { label: t('rr_field_completed_by'),   value: activeDetailRec.completed_by },
        { label: t('rr_field_completed_at'),   value: fmt(activeDetailRec.completed_at) },
        { label: 'ระยะเวลาทำงาน (Duration)',   value: calculateRepairDaysDuration(activeDetailRec) },
        {
          label: 'เวลาแยกตามสถานะ',
          value: formatStatusDurationsText(
            computeStatusDurations(activeDetailRec, {
              currentStatus: activeDetailRec.status,
              fallbackStartIso: activeDetailRec.created_at || activeDetailRec.approved_at,
            })
          ),
        },
      ].filter(f => hasFieldVal(f.value)),
    },
  ].filter(g => g.fields.length > 0) : []

  const baseUrl = getAppBaseUrl()

  return (
    <div className="space-y-4">
      {/* ── Utility Action Buttons (แจ้งซ่อมใหม่, อัปเดต Sheet) ── */}
      {/* Placed directly below the sub-tabs navigation, single row, compact size matching Cylinders & WorkOrders (h-7, text-[11px]) */}
      <div
        data-testid="repair-requests-action-buttons-row"
        className="flex items-center gap-1.5 flex-nowrap overflow-x-auto no-scrollbar py-0.5 select-none"
      >
        {/* 1. แจ้งซ่อมใหม่ */}
        {canAdd && (
          <button
            type="button"
            onClick={openAdd}
            className="btn-primary text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs shadow-blue-500/20 active:scale-95 transition-all cursor-pointer"
            title="เปิดหน้าต่างแจ้งซ่อมใหม่"
          >
            <Plus size={12} />
            <span>แจ้งซ่อมใหม่</span>
          </button>
        )}

        {/* 2. อัปเดต Sheet */}
        <GoogleSheetSyncButton
          sheetName="แจ้งซ่อม"
          columns={cols}
          rows={hasActiveFilters ? displayRows : sortRepairRequests(normalizedData, sort)}
          totalCount={normalizedData.length}
          valueGetters={{
            working_duration: (r) => calculateRepairDaysDuration(r),
            duration: (r) => calculateRepairDaysDuration(r),
            repair_type: (r) =>
              (r.repair_type === 'EASY' || (!r.repair_type && (r.approved_by?.includes('งานง่าย') || (r.status === 'APPROVED' && r.technician_name))))
                ? 'งานง่าย'
                : 'งานยาก',
            status: (r) => STATUS_TH[r.status] || r.status || '',
            created_at: (r) => (r.created_at ? fmt(r.created_at) : ''),
            completed_at: (r) => (r.completed_at ? fmt(r.completed_at) : ''),
          }}
          className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-95 transition-all cursor-pointer"
        />
      </div>

      {/* Stats row (Horizontally scrollable on mobile) */}
      <RepairStatusRow byStatus={byStatus} STATUS_CFG={STATUS_CFG} />


      {/* ── Unified Collapsible Filter Box (Matching Machines, Cylinders & WorkOrders) ── */}
      <div className="rounded-2xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800/90 shadow-2xs overflow-hidden transition-all">
        {/* Accordion Header */}
        <div className="flex items-center justify-between px-3.5 py-2 cursor-pointer select-none">
          <button
            type="button"
            onClick={toggleAccordion}
            className="flex items-center gap-2 text-left cursor-pointer group select-none flex-1 min-w-0"
            title={isFilterOpen ? 'คลิกเพื่อพับเก็บ' : 'คลิกเพื่อขยายตัวกรองและค้นหา'}
            aria-expanded={isFilterOpen}
          >
            <SlidersHorizontal size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="font-bold text-xs text-slate-800 dark:text-slate-100 truncate">
              ค้นหา & ตัวกรอง
            </span>
            {displayRows.length < normalizedData.length ? (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shrink-0">
                กำลังกรอง ({displayRows.length}/{normalizedData.length})
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono text-slate-500 bg-slate-100 dark:bg-slate-800 shrink-0">
                {normalizedData.length} รายการ
              </span>
            )}
          </button>
          <div className="flex items-center gap-1.5 ml-2 shrink-0 pr-0.5">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearAllFilters}
                className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 flex items-center gap-1 transition-colors px-2 py-0.5 rounded-md hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                title="ล้างตัวกรองทั้งหมด"
              >
                <X size={11} />
                <span>ล้าง</span>
              </button>
            )}
            <button
              type="button"
              onClick={toggleAccordion}
              className="text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors p-1 cursor-pointer"
              aria-label={isFilterOpen ? 'พับเก็บตัวกรอง' : 'ขยายตัวกรอง'}
            >
              {isFilterOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
          </div>
        </div>

        {/* Collapsible Content */}
        {isFilterOpen && (
          <div
            data-testid="repair-requests-filter-box-content"
            className="px-3.5 pb-3.5 pt-1 border-t border-slate-200/60 dark:border-slate-800/60 space-y-3 animate-fadeIn"
          >
            {/* Row 1: Search input (full width) + Refresh button */}
            <div className="flex items-center gap-2 pt-0.5">
              <div className="flex-1 min-w-0">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder={t('rr_search')}
                  className="w-full"
                />
              </div>
              <button
                type="button"
                onClick={load}
                disabled={loading}
                className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-slate-500 active:scale-90 transition-transform flex-shrink-0 min-w-[40px] min-h-[40px] flex items-center justify-center shadow-2xs cursor-pointer"
                title={t('refresh')}
                aria-label={t('refresh')}
              >
                <RefreshCw size={15} className={loading ? 'animate-spin text-blue-500' : ''} />
              </button>
            </div>

            {/* Row 2: Multi-Select Filter Cards (All 5 Categories) */}
            <RepairRequestsFilterCards
              isMobile={isMobile}
              totalCount={normalizedData.length}
              // 1. Date Range & Years
              availableYears={availableYears}
              selectedYears={selectedYears}
              yearCounts={filterCounts.years}
              onToggleYear={toggleYearFilter}
              onClearYears={clearYearFilter}
              dateFrom={dateFrom}
              setDateFrom={setDateFrom}
              dateTo={dateTo}
              setDateTo={setDateTo}
              // 2. Sort
              activeSortKey={sort?.key || 'created_at'}
              activeSortDir={sort?.dir || 'desc'}
              onToggleSort={toggleSort}
              onSetSortDir={setSortDir}
              // 3. Repair Type
              typeFilters={typeFilters}
              typeCounts={filterCounts.types}
              onToggleType={toggleTypeFilter}
              onClearTypes={clearTypeFilters}
              // 4. Status
              statusFilters={statusFilters}
              statusCounts={filterCounts.statuses}
              onToggleStatus={toggleStatusFilter}
              onClearStatuses={clearStatusFilters}
              // 5. Problem Cause
              causeFilters={causeFilters}
              causeCounts={filterCounts.causes}
              onToggleCause={toggleCauseFilter}
              onClearCauses={clearCauseFilters}
            />

            {/* Row 3: Bottom utility row (Show Finished checkbox + Reset All) */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80 flex-wrap gap-2 text-xs">
              <label
                className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer select-none px-2 py-1 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors font-medium shrink-0"
                title="ค่าเริ่มต้นซ่อนงานที่แก้ไขสำเร็จ เห็นเฉพาะงานค้าง"
              >
                <input
                  type="checkbox"
                  checked={showFinished}
                  onChange={(e) => handleShowFinishedChange(e.target.checked)}
                  className="rounded text-blue-600 focus:ring-0"
                />
                <span>งานที่เสร็จแล้ว</span>
              </label>

              <div className="flex items-center gap-2 ml-auto">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleClearAllFilters}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors font-bold text-xs cursor-pointer"
                    title="ล้างตัวกรองทั้งหมดกลับเป็นค่าเริ่มต้น"
                  >
                    <RotateCcw size={12} />
                    <span>ล้างตัวกรองทั้งหมด</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Mobile Card List View (Visible on small screens < md) */}
      <div className="block md:hidden space-y-3">
        {loading && (
          <div className="text-center py-8 text-slate-400 text-sm">
            <RefreshCw size={20} className="animate-spin mx-auto mb-2 text-indigo-500" />
            {t('loading')}
          </div>
        )}
        {!loading && displayRows.length === 0 && (
          <div className="text-center py-10 bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-slate-200/60 dark:border-slate-700/60 p-6">
            <Wrench size={32} className="mx-auto mb-2 text-slate-400" />
            <div className="font-bold text-slate-600 dark:text-slate-300">{t('no_data')}</div>
          </div>
        )}
        {!loading && displayRows.map(r => {
          const cfg = STATUS_CFG[r.status] || {}
          return (
            <div
              key={r._id || r.id}
              onClick={() => openDetail(r)}
              className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-4 shadow-sm active:scale-[0.99] transition-all cursor-pointer relative"
            >
              {/* Header: Request No & Status */}
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-xs text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30 px-2 py-0.5 rounded-md">
                    {r.request_no || (r._id || r.id ? `REQ-${String(r._id || r.id).slice(0, 6)}` : 'REQ')}
                  </span>
                  {((r.repair_type === 'EASY') || (!r.repair_type && (r.approved_by?.includes('งานง่าย') || (r.status === 'APPROVED' && r.technician_name)))) ? (
                    <span className="font-bold text-[10px] text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
                      ⚡ งานง่าย
                    </span>
                  ) : (
                    <span className="font-bold text-[10px] text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 px-1.5 py-0.5 rounded border border-blue-200 dark:border-blue-800">
                      🛡️ งานยาก
                    </span>
                  )}
                  {r.created_at && (
                    <span className="text-[11px] text-slate-400">
                      {fmt(r.created_at)}
                    </span>
                  )}
                </div>
                <span
                  style={{
                    background: cfg.bg || 'var(--bg-card)',
                    borderColor: cfg.border || 'var(--border)',
                    color: cfg.color || 'var(--text-500)',
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border"
                >
                  <span style={{ background: cfg.dot || 'currentColor' }} className="w-1.5 h-1.5 rounded-full" />
                  {STATUS_TH[r.status] || r.status}
                </span>
              </div>

              {/* Machine & Serial & Design/KI/Roll Info */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-700 dark:text-slate-300 font-semibold mb-2">
                <span>🏭 M/C: <strong className="text-slate-900 dark:text-white">{r.machine_mc || '-'}</strong></span>
                <span>•</span>
                <span>ซีเรียล: <strong className="text-blue-600 dark:text-blue-400">{r.cylinder_serial || '-'}</strong></span>
                {r.Design && (
                  <>
                    <span>•</span>
                    <span>🎨 Design: <strong className="text-indigo-600 dark:text-indigo-400">{r.Design}</strong></span>
                  </>
                )}
                {(r.KI !== undefined && r.KI !== null && r.KI !== '') && (
                  <>
                    <span>•</span>
                    <span>🧾 KI: <strong className="text-slate-900 dark:text-white font-mono">{r.KI}</strong></span>
                  </>
                )}
                {((r.roll_no !== undefined && r.roll_no !== null && String(r.roll_no).trim() !== '') || (r.RollNo !== undefined && r.RollNo !== null && String(r.RollNo).trim() !== '')) && (
                  <>
                    <span>•</span>
                    <span>📦 เลขม้วน: <strong className="text-amber-600 dark:text-amber-400 font-mono">{r.roll_no ?? r.RollNo}</strong></span>
                  </>
                )}
                {r.cylinder_location && (
                  <>
                    <span>•</span>
                    <span className="text-slate-500">📍 {r.cylinder_location}</span>
                  </>
                )}
              </div>

              {/* Problem snippet */}
              <div className="bg-slate-50 dark:bg-slate-900/50 rounded-xl p-2.5 border border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 mb-3">
                <div className="text-[11px] font-bold text-rose-500 mb-0.5">⚠️ ปัญหา:</div>
                <div className="line-clamp-2">{r.problem_description || 'ไม่มีรายละเอียด'}</div>
              </div>

              {/* Footer: Tech & Quick Actions */}
              <div className="pt-2.5 mt-2 border-t border-slate-100 dark:border-slate-700/60 space-y-2" onClick={e => e.stopPropagation()}>
                {/* ── Top Row: Tech & Duration ── */}
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {r.technician_name ? (
                      <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 font-bold">
                        👨‍🔧 {r.technician_name}
                      </span>
                    ) : (
                      <span className="text-amber-500 font-medium">รอระบุช่าง</span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                    ⏱️ {calculateRepairDaysDuration(r)}
                  </span>
                </div>

                {/* ── Bottom Row: Dedicated Uniform Action Bar (Height 40px) ── */}
                <div className="flex items-center gap-1.5 w-full">
                  {/* Primary Action Button: Open Repair Flow */}
                  <a
                    href={`${baseUrl}/repair/${encodeURIComponent(r.cylinder_serial || r.machine_mc || 'unknown')}?req=${encodeURIComponent(r._id || r.id || r.request_no || '')}&step=view`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="เปิดหน้าระบบแจ้งซ่อม / ตรวจรับงาน"
                    className="h-10 px-3 flex-1 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs active:scale-95 transition-all truncate"
                  >
                    <Wrench size={15} className="shrink-0" />
                    <span className="truncate">ตรวจรับ/ดูงานซ่อม</span>
                    <ArrowUpRight size={13} className="shrink-0 opacity-70" />
                  </a>

                  {/* Uniform 40x40 px Tool Buttons */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      className="w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center shrink-0 transition-colors"
                      onClick={() => {
                        const matchCyl = cylMap[r.cylinder_serial] || cylinders.find((c) => c.Serial_NOW === r.cylinder_serial || c.Serial_OLD === r.cylinder_serial) || { Serial_NOW: r.cylinder_serial, NewMC: r.machine_mc, Location: r.cylinder_location }
                        setQrModalCylinder(matchCyl)
                      }}
                      title="QR Code"
                    >
                      <QrCode size={16} />
                    </button>
                    <button
                      type="button"
                      className="w-10 h-10 rounded-xl border border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-900/60 flex items-center justify-center shrink-0 transition-colors"
                      onClick={() => setPdfItem(r)}
                      title="PDF"
                    >
                      <FileText size={16} />
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        className="w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center shrink-0 transition-colors"
                        onClick={() => openEdit(r)}
                        title="แก้ไข"
                      >
                        <Pencil size={16} />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        className="w-10 h-10 rounded-xl border border-red-200 dark:border-red-900/40 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/60 flex items-center justify-center shrink-0 transition-colors"
                        onClick={() => del(r._id || r.id)}
                        title="ลบ"
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {/* Desktop Table (Hidden on small screens < md) */}
      <div className="table-wrap hidden md:block">
        <table>
          <thead>
            <tr>
              {cols.map(c => <th key={c.field||c.id}>{c.label}</th>)}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr><td colSpan={cols.length+1} style={{ textAlign:'center', padding:'32px 0', color:'var(--text-400)' }}>{t('loading')}</td></tr>
            )}
            {!loading && displayRows.length === 0 && (
              <tr><td colSpan={cols.length+1} style={{ textAlign:'center', padding:'32px 0', color:'var(--text-400)' }}>{t('no_data')}</td></tr>
            )}
            {displayRows.map(r => (
              <tr key={r._id || r.id} className="cursor-pointer" onClick={() => openDetail(r)}>
                {cols.map(c => <td key={c.field||c.id}>{renderRRCell(r, c)}</td>)}
                <td onClick={e => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <button
                      type="button"
                      className="btn-outline py-1 px-2 text-xs"
                      onClick={() => {
                        const matchCyl = cylMap[r.cylinder_serial] || cylinders.find((c) => c.Serial_NOW === r.cylinder_serial || c.Serial_OLD === r.cylinder_serial) || { Serial_NOW: r.cylinder_serial, NewMC: r.machine_mc, Location: r.cylinder_location }
                        setQrModalCylinder(matchCyl)
                      }}
                      title="ดู QR Code สำหรับสแกนแจ้งซ่อม"
                    >
                      <QrCode size={12} />
                    </button>
                    <button
                      className="btn-outline py-1 px-2 text-xs text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 border-rose-200"
                      onClick={() => setPdfItem(r)}
                      title="ดูเอกสาร PDF และพิมพ์"
                    >
                      <FileText size={12} />
                    </button>
                    {canEdit && r.status === 'PENDING' && isPrivilegedStaff(user) && (
                      <>
                        <a
                          href={`${baseUrl}/repair/${encodeURIComponent(r.cylinder_serial || r.machine_mc || 'unknown')}?req=${encodeURIComponent(r._id || r.id || r.request_no || '')}&step=approve`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-outline py-1 px-2 text-xs text-emerald-600 hover:text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border-emerald-200 font-bold"
                          title="อนุมัติและมอบหมายช่าง"
                        >
                          อนุมัติ
                        </a>
                        <button
                          type="button"
                          className="btn-outline py-1 px-2 text-xs text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 border-rose-200 font-bold"
                          onClick={() => {
                            if (confirm(`ยืนยันยกเลิก/ไม่อนุมัติใบแจ้งซ่อม ${r.request_no || r.cylinder_serial} หรือไม่?`)) {
                              quickRepairStatus(r, 'CANCELLED')
                            }
                          }}
                          title="ยกเลิกใบแจ้งซ่อม"
                        >
                          ยกเลิก
                        </button>
                      </>
                    )}
                    {canEdit && (
                      <button className="btn-outline py-1 px-2 text-xs" onClick={() => openEdit(r)} title="แก้ไข">
                        <Pencil size={12} />
                      </button>
                    )}
                    {canDelete && (
                      <button className="btn-danger py-1 px-2 text-xs" onClick={() => del(r._id || r.id)} title="ลบ">
                        <Trash2 size={12} />
                      </button>
                    )}
                    <a
                      href={`${baseUrl}/repair/${encodeURIComponent(r.cylinder_serial || r.machine_mc || 'unknown')}?req=${encodeURIComponent(r._id || r.id || r.request_no || '')}&step=view`}
                      target="_blank" rel="noopener noreferrer"
                      title="เปิดหน้าแจ้งซ่อม"
                      style={{
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        width: 28, height: 28, borderRadius: 8,
                        border: '1px solid var(--border)', background: 'var(--bg-page)',
                        color: 'var(--text-400)', cursor: 'pointer', transition: 'all 150ms',
                      }}
                      onMouseEnter={e => { e.currentTarget.style.color = '#6366f1'; e.currentTarget.style.borderColor = 'rgba(99,102,241,0.4)' }}
                      onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-400)'; e.currentTarget.style.borderColor = 'var(--border)' }}
                    >
                      <ArrowUpRight size={12} />
                    </a>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Detail Drawer */}
      <DetailDrawer
        open={!!activeDetailRec}
        onClose={() => setDetailRec(null)}
        title={activeDetailRec?.request_no || t('dr_repair_result')}
        subtitle={activeDetailRec?.cylinder_serial}
        icon={Wrench}
        iconBg="rgba(99,102,241,0.12)"
        iconColor="#6366f1"
        badge={activeDetailRec ? (() => { const cfg = STATUS_CFG[activeDetailRec.status] || {}; return (
          <span style={{ display:'inline-flex', alignItems:'center', gap:5, padding:'3px 9px', borderRadius:20, fontSize:11, fontWeight:700, background:cfg.bg||'var(--bg-card)', border:`1px solid ${cfg.border||'var(--border)'}`, color:cfg.color||'var(--text-500)' }}>
            <span style={{ width:5, height:5, borderRadius:'50%', background:cfg.dot||'currentColor', flexShrink:0 }} />
            {STATUS_TH[activeDetailRec.status] || activeDetailRec.status}
          </span>
        )})() : null}
        accentColor="#6366f1"
        canEdit={canEdit} canDelete={canDelete}
        onPdf={() => setPdfItem(activeDetailRec)}
        onEdit={() => openEdit(activeDetailRec)}
        onDelete={async () => {
          const deleted = await del(activeDetailRec._id || activeDetailRec.id)
          if (deleted) setDetailRec(null)
        }}
        groups={drawerGroups}
        extraActions={activeDetailRec ? (
          <>
          {canEdit && activeDetailRec.status === 'PENDING' && isPrivilegedStaff(user) && (
            <>
              <button
                type="button"
                onClick={() => window.open(`${baseUrl}/repair/${encodeURIComponent(activeDetailRec.cylinder_serial || activeDetailRec.machine_mc || 'unknown')}?req=${encodeURIComponent(activeDetailRec._id || activeDetailRec.id || activeDetailRec.request_no || '')}&step=approve`, '_blank')}
                className="px-3 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs cursor-pointer transition-colors"
                title="เปิดหน้าอนุมัติและเลือกช่าง"
              >
                ✓ อนุมัติ/มอบหมายช่าง
              </button>
              <button
                type="button"
                disabled={statusSaving}
                onClick={() => {
                  if (confirm(`ยืนยันยกเลิก/ไม่อนุมัติใบแจ้งซ่อม ${activeDetailRec.request_no || activeDetailRec.cylinder_serial} หรือไม่?`)) {
                    quickRepairStatus(activeDetailRec, 'CANCELLED')
                  }
                }}
                className="px-3 py-2 rounded-xl text-xs font-bold bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 cursor-pointer transition-colors"
                title="ยกเลิกใบแจ้งซ่อม"
              >
                ✕ ยกเลิกงาน
              </button>
            </>
          )}
          <select
            value={activeDetailRec.status === 'WAIT_PARTS' ? 'WAITING_PARTS' : (activeDetailRec.status || 'PENDING')}
            disabled={statusSaving || !canEdit}
            onChange={(e) => quickRepairStatus(activeDetailRec, e.target.value)}
            title="เปลี่ยนสถานะใบแจ้งซ่อมด่วน"
            aria-label="เปลี่ยนสถานะใบแจ้งซ่อม"
            style={{
              padding: '9px 12px', borderRadius: 11, fontSize: 12, fontWeight: 700,
              cursor: statusSaving ? 'wait' : 'pointer', background: 'var(--bg-page)',
              color: 'var(--text-700)', border: '1px solid var(--border)',
            }}
          >
            {REPAIR_STATUS_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>{STATUS_TH[s.value] || s.label}</option>
            ))}
          </select>
          <button
            onClick={() => window.open(`${baseUrl}/repair/${encodeURIComponent(activeDetailRec.cylinder_serial || activeDetailRec.machine_mc || 'unknown')}?req=${encodeURIComponent(activeDetailRec._id || activeDetailRec.id || activeDetailRec.request_no || '')}&step=view`, '_blank')}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '9px 14px', borderRadius: 11, fontSize: 12, fontWeight: 700,
              cursor: 'pointer', background: 'var(--bg-page)',
              color: 'var(--text-700)', border: '1px solid var(--border)', transition: 'all 150ms',
            }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = '#6366f1'; e.currentTarget.style.color = '#6366f1' }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.color = 'var(--text-700)' }}
          >
            <ArrowUpRight size={12} /> {t('rr_open_page')}
          </button>
          </>
        ) : null}
      />

      {/* Edit / Create Modal */}
      <Modal open={modal} onClose={() => { if (saving) return; setPendingKiConfirm(false); setModal(false) }}
        title={form._id || form.id ? 'แก้ไขใบแจ้งซ่อม' : 'สร้างใบแจ้งซ่อมใหม่'} size="lg"
        footer={<>
          <button className="btn-outline" disabled={saving} onClick={() => { setPendingKiConfirm(false); setModal(false) }}>{t('cancel')}</button>
          <button className="btn-primary" onClick={() => submit()} disabled={saving}>{saving ? t('saving') : t('save')}</button>
        </>}
      >
        {user && (
          <div style={{ display:'flex', alignItems:'center', gap:8, padding:'8px 12px', borderRadius:10, background:'rgba(99,102,241,0.08)', border:'1px solid rgba(99,102,241,0.2)', marginBottom:16, fontSize:12 }}>
            <span style={{ color:'var(--text-400)' }}>ผู้ใช้งาน:</span>
            <span style={{ fontWeight:700, color:'#6366f1' }}>{user.full_name || user.username}</span>
            <span style={{ color:'var(--text-400)', marginLeft:4 }}>({user.username})</span>
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Left Column: Asset, Production & People */}
          <div className="space-y-3">
            <div className="text-xs font-black text-blue-600 dark:text-blue-400 uppercase tracking-wider mb-1">
              📋 ข้อมูลเครื่องจักร & งานผลิต
            </div>
            <div>
              <label className="label">ซีเรียลกระบอก *</label>
              <input
                type="text"
                list="cylinder-serial-options"
                className="input font-mono font-bold"
                placeholder="เลือกหรือพิมพ์ซีเรียล..."
                value={form.cylinder_serial || ''}
                onChange={(e) => handleSerialChange(e.target.value)}
                required
              />
              <datalist id="cylinder-serial-options">
                {serialOptions.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <F form={form} setForm={setForm} label="สถานะ" id="status" opts={REPAIR_STATUS_OPTIONS} useBuilder={false} />
              <F form={form} setForm={setForm} label="เลขที่ใบแจ้งซ่อม" id="request_no" placeholder="สร้างอัตโนมัติ" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <F form={form} setForm={setForm} label="เครื่องปัจจุบัน" id="machine_mc" onChange={(v) => { setPendingKiConfirm(false); setForm(p => ({ ...p, machine_mc: v })) }} />
              <F form={form} setForm={setForm} label={t('cyl_th_loc')} id="cylinder_location" />
            </div>
            <F form={form} setForm={setForm} label="🎨 Design (ลายผ้า)" id="Design" placeholder="ระบุลายผ้า / Design..." onChange={(v) => { setPendingKiConfirm(false); setForm(p => ({ ...p, Design: v })) }} />
            <div className="grid grid-cols-2 gap-2">
              <F form={form} setForm={setForm} label="ประเภทงาน" id="repair_type" opts={REPAIR_TYPE_OPTIONS} useBuilder={false} />
              <F form={form} setForm={setForm} label="ความสำคัญ" id="priority" opts={REPAIR_PRIORITY_OPTIONS} useBuilder={false} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <F form={form} setForm={setForm} label="🧾 KI" id="KI" type="number" placeholder="ตัวเลข KI..." onChange={handleKiChange} />
              <F form={form} setForm={setForm} label="📦 เลขม้วน" id="roll_no" type="number" placeholder="เลขม้วน..." />
            </div>
            {isCreateMode && <KiIntegrityAlert integrity={kiIntegrity} onSelectPair={handleSelectKiPair} />}
            <div className="grid grid-cols-2 gap-2">
              <F form={form} setForm={setForm} label={t('rr_field_reported_by')} id="reported_by" />
              <F form={form} setForm={setForm} label={t('wo_th_tech')} id="technician_name" opts={techOptions || undefined} useBuilder={false} />
            </div>
            {form?.repair_type === 'COMPLEX' && (
              <div className="text-[11px] text-slate-600 dark:text-slate-400 bg-blue-50/70 dark:bg-blue-950/30 p-2 rounded-xl border border-blue-200/70 dark:border-blue-900/40 flex items-center justify-between flex-wrap gap-1">
                <span>🛡️ งานยาก: เลือกได้เฉพาะช่างที่ว่าง</span>
                {onOpenInterruptionModal && (
                  <button
                    type="button"
                    onClick={() => {
                      const busyTech = internalTechs.find(
                        (t) =>
                          availabilityMap[t.Name]?.isBusy &&
                          (!availabilityMap[t.Name]?.source || availabilityMap[t.Name]?.source === 'WORK_ORDER') &&
                          availabilityMap[t.Name]?.jobRecord
                      )
                      const busyJob = busyTech ? availabilityMap[busyTech.Name]?.jobRecord : null
                      if (busyJob) {
                        onOpenInterruptionModal(busyJob)
                      } else {
                        const anyActive = Array.isArray(internalJobs)
                          ? internalJobs.find((j) => String(j.Status || j.status).toUpperCase() === 'IN_PROGRESS')
                          : null
                        if (anyActive) {
                          onOpenInterruptionModal(anyActive)
                        } else {
                          toast.info('ยังไม่มีงานกำลังซ่อม', 'ไม่พบใบสั่งงาน (Work Order) สถานะกำลังซ่อมสำหรับดึงช่างแทรกงาน')
                        }
                      }
                    }}
                    className="text-[11px] font-bold text-amber-600 hover:text-amber-700 dark:text-amber-400 underline cursor-pointer"
                  >
                    ⚡ เปิดบันทึกแทรกงาน (ดึงช่าง)
                  </button>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <F form={form} setForm={setForm} label={t('rr_field_approved_by')} id="approved_by" />
              <F form={form} setForm={setForm} label={t('rr_field_approved_at')} id="approved_at" type="datetime-local" disabled={!isAdminUser(user)} />
            </div>
            <div className={isAdminUser(user) ? "grid grid-cols-2 gap-2" : "grid grid-cols-1 gap-2"}>
              <F form={form} setForm={setForm} label={t('rr_field_completed_by')} id="completed_by" />
              {isAdminUser(user) && (
                <F form={form} setForm={setForm} label={t('rr_field_completed_at')} id="completed_at" type="datetime-local" />
              )}
            </div>
          </div>

          {/* Right Column: Problem, Notes & Repair Details */}
          <div className="space-y-3 bg-slate-50/70 dark:bg-slate-800/40 p-4 rounded-2xl border border-slate-200 dark:border-slate-700/60">
            <div className="text-xs font-black text-amber-600 dark:text-amber-400 uppercase tracking-wider mb-1">
              ⚠️ รายละเอียดปัญหา & การแก้ไข
            </div>
            <F form={form} setForm={setForm} label="🔍 สาเหตุปัญหา" id="problem_cause" opts={PROBLEM_CAUSE_OPTIONS} useBuilder={false} />
            <F form={form} setForm={setForm} label={t('rr_field_problem')} id="problem_description" type="textarea" placeholder="ระบุอาการเสีย หรือปัญหาที่พบ..." rows={4} />
            <F form={form} setForm={setForm} label={t('rr_field_approval_notes')} id="approval_notes" type="textarea" placeholder="คำสั่งการเพิ่มเติมจากหัวหน้าช่าง..." rows={2} />
            <F form={form} setForm={setForm} label={t('rr_field_repair_details')} id="repair_details" type="textarea" placeholder="รายละเอียดการซ่อม / วิธีแก้ไข..." rows={3} />
            <F form={form} setForm={setForm} label={t('rr_field_parts_used')} id="parts_used" placeholder="เช่น เข็ม 2 เล่ม, ซีลยาง..." />
          </div>
        </div>
        {isCreateMode && pendingKiConfirm && kiIntegrity?.hasAlert && (
          <div className="mt-4">
            <KiSubmitConfirmBox
              kiKey={kiIntegrity.matched?.displayKi || form.KI}
              submitting={saving}
              onCancel={() => setPendingKiConfirm(false)}
              onConfirm={() => submit({ bypassKiConfirm: true })}
            />
          </div>
        )}
      </Modal>

      {/* QR Code Modal for Scanning/Printing */}
      <CylinderQRModal
        open={!!qrModalCylinder}
        onClose={() => setQrModalCylinder(null)}
        cylinder={qrModalCylinder}
      />

      {/* ── PDF PREVIEW & PRINT MODAL ───────────────────────── */}
      {pdfItem && (
        <PdfPreviewModal
          open={!!pdfItem}
          onClose={() => setPdfItem(null)}
          {...generateRepairRequestPdfProps(pdfItem, { cylinders })}
        />
      )}
    </div>
  )
}
