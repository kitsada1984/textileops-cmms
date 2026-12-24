import { useState, useEffect, useCallback, useRef } from 'react'
import { useRealtimeTables } from '../../api/realtimeSync'
import {
  claimWorkOrderTechLocks,
  commitWorkOrderTechLocks,
  releaseWorkOrderTechLocks,
  resolveWorkOrderLockHolder,
} from '../workorders/workOrderTechLock.js'
import { useParams, useSearchParams, useNavigate } from 'react-router-dom'
import { db } from '../../api/dbClient'
import { fetchPublicAction, submitPublicAction } from '../../utils/publicActionClient'
import { loadTelegramSettingsDB } from '../../utils/telegram'
import {
  createRepairRequest,
  approveRepairRequest,
  completeRepairRequest,
  updateRepairRequest,
  syncWorkOrderToRepairRequest,
  syncRepairWorkOrderRecord,
  isRepairWorkOrderSyncFailure,
  normalizeRepairRecord,
  encodeRepairProblemDescription,
  buildRepairProblemDescriptionMeta,
  buildMonthlyRequestNo,
  buildRepairWorkOrderPayload,
  appendStatusHistoryEntry,
  createClientEntryId,
  parseStatusHistory,
  isFinishedStatusValue,
  computeStatusDurations,
  formatStatusDurationsText,
} from '../../modules/repair'
import {
  TechnicianAPI,
  SparePartAPI,
  StockTxnAPI,
  WorkOrderAPI,
  SpareNeedleRequestAPI,
  RepairRequestAPI,
  calculateDuration,
  formatMinutesToThai,
  calculateInterruptionTotal,
} from '../../api/entities'
import { QUICK_INTERRUPTION_PRESETS } from '../../pages/WorkOrders'
import PdfPreviewModal from '../../components/ui/PdfPreviewModal'
import { generateRepairRequestPdfProps } from '../../utils/pdfDocGenerators'
import { PROBLEM_CAUSE_OPTIONS, getProblemCauseMeta } from '../../constants/problemCause'
import { buildTechnicianAvailabilityMap, parseTechNames } from '../workorders/workOrderTechAvailability.js'
import { isActiveTechnician, resolveAutoWaitingStatus, isDeletedRecord } from '../workorders/workOrderNormalize.js'
import { isPrivilegedStaff } from '../workorders/workOrderPermissions.js'
import { useAuth } from '../../contexts/AuthContext'
import { getJobInterruptions } from '../workorders/workOrderInterruptions.js'
import { deductTechnicians } from '../workorders/workOrderInterruptionHandlers.js'
import { parseJobTechnicians } from '../workorders/workOrderPendingMachines.js'
import { notifyLineInterruptionAssigned } from '../../utils/line.js'
import { isItemInText, toggleItemInText } from '../../utils/textToggle'
import {
  ActionChoiceModal,
  StepSpareNeedleRequest,
  StepPrepareSpareNeedle,
  StepAcknowledgeSpareNeedle,
  canEditSpareNeedleRequest,
} from '../../components/repair/SpareNeedleFlow'
import {
  CheckCircle,
  Clock,
  Wrench,
  AlertTriangle,
  ChevronRight,
  Loader,
  ExternalLink,
  CheckCircle2,
  MapPin,
  Cpu,
  Send,
  Pause,
  Play,
  History,
  Share2,
  Printer,
  Copy,
  FileText,
  Sparkles,
  ShieldCheck,
  Layers,
  Tag,
  User,
  Calendar,
  Zap,
  RotateCcw,
  XCircle,
  UserCheck,
  ArrowLeft,
} from 'lucide-react'
import gemmaLogo from '../../assets/logo-gemma.png'
import { COMMON_ISSUES, COMMON_SOLUTIONS, Btn, PriorityBadge, FieldRow, StepHeader, StepReport, StepComplete } from './repairSteps.jsx'
import { getRepairViewKey, REPAIR_STEP_ANIM_CSS } from './repairStepTransition.js'

const STATUS_LABEL = {
  PENDING:    { label: 'รอการอนุมัติ',  color: '#f59e0b', bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.3)', dot: '#f59e0b' },
  APPROVED:   { label: 'อนุมัติแล้ว (รอดำเนินการ)', color: '#6366f1', bg: 'rgba(99,102,241,0.12)', border: 'rgba(99,102,241,0.3)', dot: '#6366f1' },
  WAITING_TECH: { label: 'รอช่าง', color: '#f97316', bg: 'rgba(249,115,22,0.12)', border: 'rgba(249,115,22,0.3)', dot: '#f97316' },
  REJECTED:   { label: 'ไม่อนุมัติ',    color: '#ef4444', bg: 'rgba(239,68,68,0.12)',  border: 'rgba(239,68,68,0.3)', dot: '#ef4444' },
  CANCELLED:  { label: 'ยกเลิก',        color: '#64748b', bg: 'rgba(100,116,139,0.12)', border: 'rgba(100,116,139,0.3)', dot: '#64748b' },
  IN_PROGRESS:{ label: 'กำลังดำเนินการซ่อม', color: '#3b82f6', bg: 'rgba(59,130,246,0.12)', border: 'rgba(59,130,246,0.3)', dot: '#3b82f6' },
  WAIT_PARTS: { label: 'รออะไหล่',      color: '#a855f7', bg: 'rgba(168,85,247,0.12)', border: 'rgba(168,85,247,0.3)', dot: '#a855f7' },
  WAITING_SUMMARY: { label: 'รอสรุป', color: '#3b82f6', bg: 'rgba(59,130,246,0.12)', border: 'rgba(59,130,246,0.3)', dot: '#3b82f6' },
  WAITING_DYE_TEST: { label: 'รอเทส-ย้อม', color: '#14b8a6', bg: 'rgba(20,184,166,0.12)', border: 'rgba(20,184,166,0.3)', dot: '#14b8a6' },
  COMPLETED:  { label: 'ซ่อมเสร็จสมบูรณ์', color: '#10b981', bg: 'rgba(16,185,129,0.12)', border: 'rgba(16,185,129,0.3)', dot: '#10b981' },
}


function Card({ children, style, className = '' }) {
  return (
    <div
      className={className}
      style={{
        background: '#ffffff',
        borderRadius: 22,
        border: '1px solid #e2e8f0',
        boxShadow: '0 12px 36px -6px rgba(0,0,0,0.18), 0 4px 12px -2px rgba(0,0,0,0.08)',
        overflow: 'hidden',
        width: '100%',
        ...style,
      }}
    >
      {children}
    </div>
  )
}







/* ── Step 2: Approve & Assign (อนุมัติและมอบหมายช่าง) ─────────────────────── */
export function StepApprove({ request, cylinder, machine, onUpdated, currentUser = null, publicLinkMode = false, publicTechnicians = null }) {
  const auth = typeof useAuth === 'function' ? useAuth() : null
  const activeUser = currentUser || auth?.user || null
  const isPublicLink = Boolean(publicLinkMode && !activeUser)
  const canApprove = currentUser
    ? isPrivilegedStaff(currentUser)
    : auth
      ? (auth.user ? isPrivilegedStaff(auth.user) : isPublicLink)
      : true
  const fallbackMc = request.machine_mc || cylinder?.NewMC || machine?.Mc || null
  const fallbackSerial = request.cylinder_serial || cylinder?.Serial_NOW || machine?.Serial_NEW || null
  const fallbackLocation = request.cylinder_location || cylinder?.Location || machine?.Location || null
  const fallbackStandard = request.cylinder_standard || cylinder?.Standard || null
  const [techList, setTechList] = useState([])
  const [allJobsList, setAllJobsList] = useState([])
  const [allRepairsList, setAllRepairsList] = useState([])
  const [tech, setTech] = useState(request.technician_name || '')
  const [notes, setNotes] = useState(request.approval_notes || '')
  const [saving, setSaving] = useState('')
  const [error, setError] = useState('')
  const [isCustomMode, setIsCustomMode] = useState(false)
  const approveLockRef = useRef(false)

  const isEasy =
    request.repair_type === 'EASY' ||
    (!request.repair_type &&
      (request.approved_by?.includes('งานง่าย') ||
        (request.status === 'APPROVED' && request.technician_name)))
  const freeTechList = techList.filter((t) => !t.isBusy)
  const busyTechList = techList.filter((t) => Boolean(t.isBusy))
  const isAllBusy = techList.length > 0 && freeTechList.length === 0
  const selectedTechInfo = techList.find((t) => t.name === tech)
  const isSelectedBusy = Boolean(selectedTechInfo?.isBusy)

  useEffect(() => {
    if (publicLinkMode && Array.isArray(publicTechnicians)) {
      setTechList(publicTechnicians)
      return
    }
    Promise.allSettled([
      loadTelegramSettingsDB({ throwOnCloudError: true }),
      TechnicianAPI.list(),
      WorkOrderAPI.list(),
      RepairRequestAPI.list(),
    ]).then(([tgRes, techRes, woRes, rrRes]) => {
      const tgTechs = tgRes.status === 'fulfilled' ? tgRes.value?.technicians || [] : []
      const regTechs =
        techRes.status === 'fulfilled' && Array.isArray(techRes.value)
          ? techRes.value
              .filter(isActiveTechnician)
              .map((t) => ({ name: t.Name || t.name, chat_id: '' }))
          : []
      const allJobs = woRes.status === 'fulfilled' && Array.isArray(woRes.value) ? woRes.value : []
      const allRepairs = rrRes.status === 'fulfilled' && Array.isArray(rrRes.value) ? rrRes.value : []

      setAllJobsList(allJobs)
      setAllRepairsList(allRepairs)

      const availMap = buildTechnicianAvailabilityMap({
        technicians: [...tgTechs, ...regTechs],
        allJobs,
        repairRequests: allRepairs,
        currentRepairId: request.id || request.request_no,
      })

      const names = new Set()
      const merged = []

      // 1. Registered and Telegram technicians
      for (const t of [...tgTechs, ...regTechs]) {
        if (t.name && !names.has(t.name)) {
          names.add(t.name)
          const info = availMap[t.name]
          merged.push({
            ...t,
            isBusy: Boolean(info?.isBusy),
            machineMc: info?.machineMc || null,
            jobId: info?.jobId || null,
            refId: info?.refId || null,
            source: info?.source || null,
          })
        }
      }

      // 2. Discover busy technicians from active availability map
      for (const [name, info] of Object.entries(availMap)) {
        if (name && !names.has(name)) {
          names.add(name)
          merged.push({
            name,
            chat_id: '',
            isBusy: Boolean(info?.isBusy),
            machineMc: info?.machineMc || null,
            jobId: info?.jobId || null,
            refId: info?.refId || null,
            source: info?.source || null,
          })
        }
      }

      // 3. Discover any technicians assigned on work orders
      for (const j of allJobs) {
        const parsed = parseTechNames(j.Technicians || j.Technician || j.AssignedTech || j.Tech || j.technicians)
        for (const tName of parsed) {
          if (tName && !names.has(tName)) {
            names.add(tName)
            const info = availMap[tName]
            merged.push({
              name: tName,
              chat_id: '',
              isBusy: Boolean(info?.isBusy),
              machineMc: info?.machineMc || null,
              jobId: info?.jobId || null,
              refId: info?.refId || null,
              source: info?.source || null,
            })
          }
        }
      }

      // 4. Discover any technicians on recent repair requests
      for (const r of allRepairs) {
        const tName = r.technician_name || r.technician
        if (tName && !names.has(tName)) {
          names.add(tName)
          const info = availMap[tName]
          merged.push({
            name: tName,
            chat_id: '',
            isBusy: Boolean(info?.isBusy),
            machineMc: info?.machineMc || null,
            jobId: info?.jobId || null,
            refId: info?.refId || null,
            source: info?.source || null,
          })
        }
      }

      // Sort: Busy technicians at the top so supervisor can pull them easily
      merged.sort((a, b) => {
        if (a.isBusy && !b.isBusy) return -1
        if (!a.isBusy && b.isBusy) return 1
        return a.name.localeCompare(b.name, 'th')
      })

      setTechList(merged)
    })
  }, [request.id, request.request_no, publicLinkMode, publicTechnicians])

  if (request.status === 'REJECTED' || request.status === 'CANCELLED') {
    const isRejected = request.status === 'REJECTED'
    return (
      <div style={{ padding: '36px 20px', textAlign: 'center' }}>
        <XCircle size={52} style={{ color: '#ef4444', margin: '0 auto 12px' }} />
        <div style={{ fontSize: 18, fontWeight: 900, color: '#0f172a' }}>
          {isRejected ? 'ไม่อนุมัติ - งานถูกปฏิเสธแล้ว' : 'งานถูกยกเลิกแล้ว'}
        </div>
        <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>
          หากต้องการแจ้งซ่อมใหม่ กรุณาสแกน QR Code อีกครั้ง
        </div>
      </div>
    )
  }

  if (request.status && request.status !== 'PENDING') {
    return (
      <div style={{ padding: '36px 20px', textAlign: 'center' }}>
        <CheckCircle size={52} style={{ color: '#10b981', margin: '0 auto 12px' }} />
        <div style={{ fontSize: 18, fontWeight: 900, color: '#0f172a' }}>อนุมัติและมอบหมายเรียบร้อยแล้ว</div>
        <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>
          ช่างผู้รับผิดชอบ: <strong style={{ color: '#2563eb' }}>{request.technician_name || 'รอระบุช่าง'}</strong>
        </div>
        {request.status !== 'COMPLETED' && (
          <div style={{ marginTop: 20, display: 'flex', justifyContent: 'center' }}>
            <Btn
              onClick={() => {
                const serialParam = encodeURIComponent(
                  request.cylinder_serial ||
                    cylinder?.Serial_NOW ||
                    cylinder?.Serial_OLD ||
                    request.machine_mc ||
                    machine?.Mc ||
                    'unknown'
                )
                const reqParam = encodeURIComponent(request.id || request.request_no || '')
                window.location.href = `/repair/${serialParam}?req=${reqParam}&step=complete`
              }}
              variant="primary"
              style={{ padding: '12px 22px', fontSize: 14, fontWeight: 800 }}
            >
              <Wrench size={16} /> ไปที่ขั้นตอนบันทึกผลการซ่อม (Step 3)
            </Btn>
          </div>
        )}
      </div>
    )
  }

  if (!canApprove) {
    return (
      <div style={{ padding: '36px 20px', textAlign: 'center' }}>
        <AlertTriangle size={52} style={{ color: '#f59e0b', margin: '0 auto 12px' }} />
        <div style={{ fontSize: 18, fontWeight: 900, color: '#0f172a' }}>ไม่มีสิทธิ์อนุมัติใบแจ้งซ่อม</div>
        <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>
          เฉพาะหัวหน้าช่าง (Supervisor) หรือ Admin เท่านั้นที่มีสิทธิ์อนุมัติหรือยกเลิกใบแจ้งซ่อม
        </div>
      </div>
    )
  }

  const handle = async (action) => {
    if (saving || approveLockRef.current || !canApprove) return
    if (action === 'approve' && !tech.trim()) return setError('กรุณาเลือกหรือระบุชื่อช่างผู้รับผิดชอบ')
    if (isPublicLink) {
      approveLockRef.current = true
      setSaving(action)
      setError('')
      try {
        const res = await submitPublicAction({
          action: action === 'reject' ? 'repair_reject' : 'repair_approve',
          id: request.id || request.request_no,
          technicianName: tech.trim(),
          approvalNotes: notes.trim(),
          ...(action === 'approve' && isSelectedBusy && selectedTechInfo
            ? {
                interrupt: {
                  source: selectedTechInfo.source || 'WORK_ORDER',
                  jobId: selectedTechInfo.jobId || null,
                  refId: selectedTechInfo.refId || null,
                },
              }
            : {}),
        })
        if (!res.ok) {
          setError(res.error || (action === 'reject' ? 'ปฏิเสธไม่สำเร็จ' : 'อนุมัติไม่สำเร็จ'))
          return
        }
        onUpdated(res.data)
      } finally {
        setSaving('')
        approveLockRef.current = false
      }
      return
    }
    approveLockRef.current = true
    setSaving(action)
    setError('')
    let interruptedWoRollback = null
    let detachedRepairRollback = null
    const rollbackFailures = []
    try {
      if (action === 'reject') {
        const { data } = await approveRepairRequest(request.id, {
          status: 'REJECTED',
          technician_name: tech.trim(),
          approval_notes: notes.trim(),
          approved_at: new Date().toISOString(),
          approved_by: activeUser?.full_name || activeUser?.username || 'Supervisor',
        }, { expectedStatus: 'PENDING' })
        let syncWarning = ''
        if (data) {
          try {
            const sync = await syncRepairWorkOrderRecord(data, { createIfMissing: false })
            if (isRepairWorkOrderSyncFailure(sync)) {
              const syncMsg = sync?.error?.message || 'ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ'
              console.warn('Rejected repair WO sync failed:', syncMsg)
              syncWarning = `ปฏิเสธใบแจ้งซ่อมแล้ว แต่ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ: ${syncMsg}`
              setError(syncWarning)
            }
          } catch (syncErr) {
            const syncMsg = syncErr?.message || String(syncErr || 'unknown error')
            console.warn('Rejected repair WO sync failed:', syncMsg)
            syncWarning = `ปฏิเสธใบแจ้งซ่อมแล้ว แต่ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ: ${syncMsg}`
            setError(syncWarning)
          }
        }
        if (syncWarning) {
          onUpdated(data, syncWarning)
        } else {
          onUpdated(data)
        }
        setSaving('')
        approveLockRef.current = false
        return
      }

      // One-Stop Interruption Flow when selecting a busy technician (from either WorkOrder OR active RepairRequest)
      if (isSelectedBusy) {
        const isActiveWo = (j) => {
          if (!j || isDeletedRecord(j)) return false
          const st = String(j.Status || j.status || '').toUpperCase()
          return st !== 'COMPLETED' && st !== 'CANCELLED' && st !== 'เสร็จสิ้น' && st !== 'ยกเลิก'
        }
        const matchWoById = (j) =>
          selectedTechInfo?.jobId &&
          (String(j.id) === String(selectedTechInfo.jobId) ||
            String(j.Job_ID) === String(selectedTechInfo.jobId) ||
            String(j.WO_ID) === String(selectedTechInfo.jobId) ||
            String(j.wo_id) === String(selectedTechInfo.jobId))
        const busyJob = (selectedTechInfo?.source === 'WORK_ORDER' || !selectedTechInfo?.source)
          ? (allJobsList.find((j) => isActiveWo(j) && matchWoById(j)) ||
              allJobsList.find((j) => isActiveWo(j) && String(j.Status || j.status || '').toUpperCase() === 'IN_PROGRESS' && parseJobTechnicians(j).includes(tech.trim())))
          : null

        const normRepairs = !busyJob ? allRepairsList.map((r) => normalizeRepairRecord(r) || r) : []
        const isInterruptibleRepair = (r) => {
          if (!r || String(r.id) === String(request.id)) return false
          const isEasy = r.repair_type === 'EASY' || (!r.repair_type && String(r.approved_by || '').includes('งานง่าย'))
          return !isEasy
        }
        const busyRepair = !busyJob
          ? (normRepairs.find(
              (r) =>
                isInterruptibleRepair(r) &&
                selectedTechInfo?.jobId &&
                (String(r.id) === String(selectedTechInfo.jobId) || String(r.request_no) === String(selectedTechInfo.jobId))
            ) ||
              normRepairs.find(
                (r) =>
                  isInterruptibleRepair(r) &&
                  String(r.technician_name || '').trim() === tech.trim() &&
                  ['APPROVED', 'IN_PROGRESS'].includes(String(r.status || '').toUpperCase())
              ))
          : null

        let autoNotes = notes.trim()
        const oldMc = busyJob?.MC || busyJob?.mc || busyRepair?.machine_mc || selectedTechInfo?.machineMc || '-'
        const tag = `[งานแทรก] ดึงช่าง ${tech.trim()} จากเครื่อง ${oldMc}`
        autoNotes = autoNotes ? `${autoNotes} (${tag})` : tag

        const cannotVerifyMsg = 'ไม่สามารถตรวจสอบสถานะล่าสุดของใบสั่งงานต้นทางได้ กรุณาลองใหม่'
        const repairCannotVerifyMsg = 'ไม่สามารถตรวจสอบสถานะล่าสุดของใบแจ้งซ่อมต้นทางได้ กรุณาลองใหม่'
        const repairFinishedMsg = 'ใบแจ้งซ่อมต้นทางถูกปิดงานไปแล้ว กรุณาตรวจสอบข้อมูลล่าสุด'
        const repairTechRemovedMsg = 'ช่างคนนี้ถูกย้ายออกจากใบแจ้งซ่อมต้นทางแล้ว กรุณาตรวจสอบข้อมูลล่าสุด'
        let interruptionLineSent = false
        if (busyJob) {
          const targetBusyId = busyJob.id || busyJob._id || busyJob.Job_ID

          // Re-read the source immediately before building the interruption: the
          // list snapshot may be stale, and another device may have closed the
          // job, removed this technician, or rewritten its logs meanwhile.
          const readLiveBusyJob = async (id) => {
            if (!id || typeof WorkOrderAPI.get !== 'function') return null
            try {
              return (await WorkOrderAPI.get(id)) || null
            } catch {
              return null
            }
          }
          const liveBusyJob = await readLiveBusyJob(targetBusyId)
          if (!liveBusyJob) {
            setError(cannotVerifyMsg)
            return
          }
          if (isFinishedStatusValue(liveBusyJob.Status || liveBusyJob.status) || isDeletedRecord(liveBusyJob)) {
            setError('งานต้นทางถูกปิดงานไปแล้ว กรุณาตรวจสอบข้อมูลล่าสุด')
            return
          }
          if (!parseJobTechnicians(liveBusyJob).includes(tech.trim())) {
            setError('ช่างคนนี้ถูกย้ายออกจากงานต้นทางแล้ว กรุณาตรวจสอบข้อมูลล่าสุด')
            return
          }
          const hasCas = typeof WorkOrderAPI.updateCas === 'function'
          if (hasCas && !liveBusyJob.updated_at) {
            // Fail closed: a CAS write needs the version, otherwise it degrades
            // into the absolute overwrite this flow must never perform again.
            setError(cannotVerifyMsg)
            return
          }

          const currentLogs = getJobInterruptions(liveBusyJob)
          const originalTechs = parseJobTechnicians(liveBusyJob)
          const pulledTechList = [tech.trim()]
          const remainingTechs = deductTechnicians(originalTechs, pulledTechList)
          const effectiveNoTech = remainingTechs.length === 0

          const cleanDesc = (request.problem_description || '')
            .replace(/<!--[\s\S]*?-->/g, '')
            .trim()
          const taskTitle = `[งานแทรก] ${fallbackMc ? `${fallbackMc}: ` : ''}แจ้งซ่อม ${request.request_no || request.id || ''}${cleanDesc ? ` (${cleanDesc.slice(0, 30)})` : ''}`

          const newEntry = {
            id: createClientEntryId('INT'),
            task_name: taskTitle,
            technicians: pulledTechList,
            pulled_techs: pulledTechList,
            original_technicians: originalTechs,
            remaining_technicians: remainingTechs,
            no_tech_remaining: effectiveNoTech,
            start_time: new Date().toISOString(),
            end_time: null,
            is_active: true,
            status: 'PENDING_ACCEPT',
            accepted_at: null,
            accepted_by: null,
            accepted_techs: [],
            created_by: 'หัวหน้างาน (งานแทรก)',
            target_req_id: request.id || request.request_no || null,
            target_serial: fallbackSerial || null,
            target_mc: fallbackMc || null,
            target_job_type: 'REPAIR',
          }

          const nextBusyStatus = resolveAutoWaitingStatus({
            currentStatus: liveBusyJob.Status || liveBusyJob.status || 'IN_PROGRESS',
            technicians: remainingTechs,
          })
          const nextBusyHistory = appendStatusHistoryEntry(parseStatusHistory(liveBusyJob), nextBusyStatus, {
            nowIso: newEntry.start_time,
            techNames: remainingTechs,
          })

          const updatedBusyJob = {
            ...liveBusyJob,
            Status: nextBusyStatus,
            StatusHistory: nextBusyHistory,
            Technicians: remainingTechs.join(', '),
            ...(liveBusyJob.Tech !== undefined ? { Tech: remainingTechs.join(', ') } : {}),
            Interruption_Logs: [...currentLogs, newEntry],
          }

          let savedBusyJob = null
          if (hasCas) {
            try {
              savedBusyJob = await WorkOrderAPI.updateCas(targetBusyId, updatedBusyJob, {
                expectedUpdatedAt: liveBusyJob.updated_at,
              })
            } catch (casErr) {
              if (casErr?.code === 'RECORD_CONFLICT') {
                setError('งานต้นทางถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
                return
              }
              throw casErr
            }
          } else if (typeof WorkOrderAPI.update === 'function') {
            savedBusyJob = await WorkOrderAPI.update(targetBusyId, updatedBusyJob)
          } else if (typeof WorkOrderAPI.save === 'function') {
            savedBusyJob = await WorkOrderAPI.save(updatedBusyJob)
          }
          // Registered only after the release landed, so a failed write is never
          // "rolled back" over a row this flow never touched.
          interruptedWoRollback = {
            targetBusyId,
            prevBusyJob: liveBusyJob,
            releasedVersion: savedBusyJob?.updated_at,
          }
          const busyRepairSync = await syncWorkOrderToRepairRequest(updatedBusyJob, {
            repairRequests: allRepairsList,
            repairsLoaded: false,
            repairRequestApi: RepairRequestAPI,
          })
          if (isRepairWorkOrderSyncFailure(busyRepairSync)) {
            throw new Error(
              'ซิงค์ใบแจ้งซ่อมที่เชื่อมโยงกับงานต้นทางไม่สำเร็จ: ' +
              (busyRepairSync.error?.message || 'กรุณาตรวจสอบข้อมูลต้นทาง')
            )
          }

          try {
            const lineRes = await notifyLineInterruptionAssigned({
              job: liveBusyJob,
              logEntry: newEntry,
              pulledTechs: pulledTechList,
              extra: { technicians: techList },
            })
            interruptionLineSent = Boolean(lineRes?.ok && !lineRes?.skipped)
          } catch (lineErr) {
            console.warn('[StepApprove] notifyLineInterruptionAssigned error:', lineErr)
          }
        } else if (busyRepair) {
          // Source job is an active RepairRequest without a WorkOrder yet.
          // Re-read it immediately before building the release: the list snapshot
          // may be stale, and another device may have closed the repair, removed
          // this technician, or rewritten its history meanwhile.
          const readLiveBusyRepair = async (id) => {
            if (!id || typeof RepairRequestAPI.get !== 'function') return null
            try {
              return (await RepairRequestAPI.get(id)) || null
            } catch {
              return null
            }
          }
          const liveRow = await readLiveBusyRepair(busyRepair.id || busyRepair.request_no)
          if (!liveRow) {
            setError(repairCannotVerifyMsg)
            return
          }
          const liveBusyRepair = normalizeRepairRecord(liveRow)
          if (isFinishedStatusValue(liveBusyRepair.status)) {
            setError(repairFinishedMsg)
            return
          }
          if (!parseJobTechnicians({ Technicians: liveBusyRepair.technician_name }).includes(tech.trim())) {
            setError(repairTechRemovedMsg)
            return
          }
          if (!liveBusyRepair.updated_at) {
            // Without the source repair's version the patch would degrade into an
            // unguarded overwrite of a row another device may have changed.
            setError(repairCannotVerifyMsg)
            return
          }
          // Deduct only the pulled technician so any co-assigned technicians remain on the live repair.
          const pullIso = new Date().toISOString()
          const busyOrigTechs = parseJobTechnicians({ Technicians: liveBusyRepair.technician_name })
          const busyRemainingTechs = deductTechnicians(busyOrigTechs, [tech.trim()])
          const nextBusyRepairStatus = busyRemainingTechs.length === 0
            ? 'WAITING_TECH'
            : resolveAutoWaitingStatus({
                currentStatus: liveBusyRepair.status || 'APPROVED',
                technicians: busyRemainingTechs,
              })
          const sourceNextHist = appendStatusHistoryEntry(parseStatusHistory(liveBusyRepair), nextBusyRepairStatus, {
            nowIso: pullIso,
            techNames: busyRemainingTechs,
          })
          const sourceProblem = encodeRepairProblemDescription(liveBusyRepair.problem_description || '', {
            ...buildRepairProblemDescriptionMeta(liveBusyRepair),
            Design: liveBusyRepair.Design,
            KI: liveBusyRepair.KI,
            roll_no: liveBusyRepair.roll_no || liveBusyRepair.RollNo,
            priority: liveBusyRepair.priority || 'ปกติ',
            repair_type: liveBusyRepair.repair_type || 'COMPLEX',
            problem_cause: liveBusyRepair.problem_cause,
            status_history: sourceNextHist,
          })
          const liveRepairId = liveBusyRepair.id || liveBusyRepair.request_no
          let releaseRes = null
          try {
            releaseRes = await updateRepairRequest(
              liveRepairId,
              {
                status: nextBusyRepairStatus,
                technician_name: busyRemainingTechs.join(', '),
                problem_description: sourceProblem,
              },
              { expectedUpdatedAt: liveBusyRepair.updated_at }
            )
          } catch (srcErr) {
            if (srcErr?.code === 'RECORD_CONFLICT') {
              setError('งานต้นทางถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
              return
            }
            throw srcErr
          }
          // Registered only after the release landed: the rollback must undo the
          // version this release produced, never a snapshot the page still holds.
          detachedRepairRollback = {
            repairId: liveRepairId,
            liveRepair: liveBusyRepair,
            releasedVersion: releaseRes?.data?.updated_at ?? null,
          }
          const releasedBusyRepair = releaseRes?.data || {
            ...liveBusyRepair,
            status: nextBusyRepairStatus,
            technician_name: busyRemainingTechs.join(', '),
          }
          const busyRepairWo = await syncRepairWorkOrderRecord(releasedBusyRepair, {
            workOrderApi: WorkOrderAPI,
            createIfMissing: false,
          })
          if (isRepairWorkOrderSyncFailure(busyRepairWo)) {
            throw new Error(
              'ซิงค์ใบสั่งงานที่เชื่อมโยงกับใบแจ้งซ่อมต้นทางไม่สำเร็จ: ' +
              (busyRepairWo.error?.message || 'กรุณาตรวจสอบข้อมูลต้นทาง')
            )
          }
        }

        const { data } = await approveRepairRequest(
          request.id,
          {
            status: 'APPROVED',
            technician_name: tech.trim(),
            approval_notes: autoNotes,
            approved_at: new Date().toISOString(),
            approved_by: activeUser?.full_name || activeUser?.username || 'หัวหน้างาน (งานแทรก)',
          },
          { skipNotification: Boolean(busyJob && interruptionLineSent), expectedStatus: 'PENDING' }
        )
        interruptedWoRollback = null
        detachedRepairRollback = null
        onUpdated(data)
      } else {
        // Standard Flow for Free Technician: claim the server tech lock before
        // persisting APPROVED so two supervisors cannot assign the same free tech.
        const isEasy =
          String(request?.repair_type || '').trim().toUpperCase() === 'EASY' ||
          String(request?.approved_by || '').includes('งานง่าย')
        const lockTechs = tech.split(',').map((s) => s.trim()).filter(Boolean)
        const lockHolder = !isEasy && lockTechs.length > 0
          ? resolveWorkOrderLockHolder(request, 'REPAIR')
          : null
        let lockLeaseId = null
        if (lockHolder?.holderId) {
          const claim = await claimWorkOrderTechLocks({ holder: lockHolder, techs: lockTechs })
          if (!claim?.ok) {
            setError(claim?.result?.busy || claim?.busy
              ? `ช่าง ${lockTechs.join(', ')} กำลังติดงานอื่นอยู่ กรุณาตรวจสอบและเลือกช่างใหม่`
              : 'ไม่สามารถตรวจสอบสถานะช่างได้ กรุณาลองใหม่อีกครั้ง')
            setSaving('')
            approveLockRef.current = false
            return
          }
          lockLeaseId = claim.leaseId || null
        }
        let approvedData
        try {
          const res = await approveRepairRequest(
            request.id,
            {
              status: 'APPROVED',
              technician_name: tech.trim(),
              approval_notes: notes.trim(),
              approved_at: new Date().toISOString(),
              approved_by: activeUser?.full_name || activeUser?.username || tech.trim() || 'Supervisor',
            },
            { skipNotification: false, expectedStatus: 'PENDING' }
          )
          approvedData = res?.data
        } catch (approveErr) {
          if (lockLeaseId) {
            await releaseWorkOrderTechLocks({ holder: lockHolder, techs: lockTechs, leaseId: lockLeaseId })
          }
          throw approveErr
        }
        let lockCommitWarning = ''
        if (lockLeaseId) {
          const commit = await commitWorkOrderTechLocks({ holder: lockHolder, techs: lockTechs, leaseId: lockLeaseId })
          if (!commit?.ok) {
            if (commit?.leaseLost) {
              await releaseWorkOrderTechLocks({ holder: lockHolder, techs: lockTechs, leaseId: lockLeaseId })
            }
            lockCommitWarning = 'อนุมัติแล้วแต่ยืนยันการล็อกช่างไม่สำเร็จ กรุณาตรวจสอบสถานะงานและช่างล่าสุดอีกครั้ง'
            setError(lockCommitWarning)
          }
        }
        onUpdated(approvedData, lockCommitWarning)
      }
    } catch (e) {
      if (interruptedWoRollback?.prevBusyJob) {
        try {
          const { targetBusyId, prevBusyJob, releasedVersion } = interruptedWoRollback
          if (typeof WorkOrderAPI.updateCas === 'function' && releasedVersion) {
            // Roll back against the version the release produced, so a concurrent
            // edit on another device is never overwritten by the undo either.
            await WorkOrderAPI.updateCas(targetBusyId, prevBusyJob, { expectedUpdatedAt: releasedVersion })
          } else if (typeof WorkOrderAPI.update === 'function') {
            await WorkOrderAPI.update(targetBusyId, prevBusyJob)
          } else if (typeof WorkOrderAPI.save === 'function') {
            await WorkOrderAPI.save(prevBusyJob)
          }
          try {
            const rollbackSync = await syncWorkOrderToRepairRequest(prevBusyJob, {
              repairRequests: allRepairsList,
              repairsLoaded: false,
              repairRequestApi: RepairRequestAPI,
            })
            if (isRepairWorkOrderSyncFailure(rollbackSync)) {
              throw rollbackSync.error || new Error('ซิงค์คืนสถานะใบแจ้งซ่อมที่เชื่อมโยงไม่สำเร็จ')
            }
          } catch (syncErr) {
            console.warn('[StepApprove] Rollback linked repair sync warning:', syncErr)
            rollbackFailures.push('คืนสถานะใบแจ้งซ่อมที่เชื่อมโยงกับงานต้นทางไม่สำเร็จ')
          }
        } catch (rbErr) {
          console.warn('[StepApprove] Rollback interrupted work order failed:', rbErr)
          rollbackFailures.push('คืนสถานะใบสั่งงานต้นทางไม่สำเร็จ กรุณาตรวจสอบข้อมูลต้นทาง')
        }
      }
      if (detachedRepairRollback) {
        try {
          const { repairId, liveRepair, releasedVersion } = detachedRepairRollback
          // Restore the live pre-release row and CAS on the version the release
          // produced. A concurrent edit since then loses the CAS and only warns.
          await updateRepairRequest(
            repairId,
            {
              status: liveRepair.status,
              technician_name: liveRepair.technician_name || '',
              problem_description: liveRepair.raw_problem_description || liveRepair.problem_description,
            },
            releasedVersion ? { expectedUpdatedAt: releasedVersion } : {}
          )
          // The release was mirrored to the linked WO before approval; undo
          // that mirror as part of the same rollback when approval later fails.
          const restoredWo = await syncRepairWorkOrderRecord(liveRepair, {
            workOrderApi: WorkOrderAPI,
            createIfMissing: false,
          })
          if (isRepairWorkOrderSyncFailure(restoredWo)) {
            throw restoredWo.error || new Error('คืนสถานะใบสั่งงานที่เชื่อมโยงไม่สำเร็จ')
          }
        } catch (rbErr) {
          console.warn('[StepApprove] Rollback detached repair failed:', rbErr)
          rollbackFailures.push('คืนสถานะใบแจ้งซ่อมต้นทางไม่สำเร็จ กรุณาตรวจสอบข้อมูลต้นทาง')
        }
      }
      const baseError = e?.message || String(e || '')
      setError(rollbackFailures.length > 0
        ? `${baseError} — ${rollbackFailures.join(' / ')}`
        : baseError)
    } finally {
      setSaving('')
      approveLockRef.current = false
    }
  }

  const inputStyle = {
    width: '100%',
    minHeight: 46,
    padding: '10px 14px',
    borderRadius: 12,
    border: '1.5px solid #cbd5e1',
    fontSize: 15,
    outline: 'none',
    boxSizing: 'border-box',
    background: '#ffffff',
  }

  return (
    <div>
      <StepHeader
        activeStep={2}
        title="👨‍💼 อนุมัติและมอบหมายช่าง"
        subtitle="เลือกช่างเพื่อยิงใบสั่งงานตรงเข้า LINE & Telegram ของช่างทันที"
      />

      <div style={{ padding: '20px 18px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        
        {/* 2-Column Responsive Grid Layout: ซ้าย = เครื่อง/งานผลิต/มอบหมายช่าง, ขวา = รายละเอียดปัญหา & อาการเสีย */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, alignItems: 'start' }}>
          
          {/* 👈 ฝั่งซ้าย: ข้อมูลเครื่องจักร & งานผลิต & มอบหมายช่าง */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* 🏭 ส่วนที่ 1: ข้อมูลเครื่องจักรเป้าหมาย */}
            <div
              style={{
                background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
                borderRadius: 18,
                padding: '14px 16px',
                color: '#ffffff',
                boxShadow: '0 4px 12px rgba(15,23,42,0.15)',
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>
                🎯 ข้อมูลเครื่องจักรเป้าหมาย (Target Asset)
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 900, color: '#ffffff' }}>
                  <Cpu size={16} style={{ color: '#60a5fa' }} />
                  <span>M/C: <span style={{ color: '#93c5fd' }}>{fallbackMc || '-'}</span></span>
                </div>
                <span style={{ color: '#475569' }}>|</span>
                <div style={{ fontSize: 14, fontWeight: 900, color: '#ffffff' }}>
                  ซีเรียล: <span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>{fallbackSerial || '-'}</span>
                </div>
                {(request.cylinder_location || fallbackLocation) && (
                  <>
                    <span style={{ color: '#475569' }}>|</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#cbd5e1', fontWeight: 700 }}>
                      <MapPin size={13} style={{ color: '#f87171' }} /> {request.cylinder_location || fallbackLocation}
                    </div>
                  </>
                )}
                {(request.cylinder_standard || fallbackStandard) && (
                  <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 6, background: 'rgba(255,255,255,0.12)', color: '#e2e8f0', fontWeight: 700 }}>
                    {request.cylinder_standard || fallbackStandard}
                  </span>
                )}
              </div>
            </div>

            {/* 🌟 ส่วนที่ 2: ข้อมูลงานผลิต (จากใบแจ้งซ่อม) */}
            <div
              style={{
                background: 'linear-gradient(135deg, #eff6ff 0%, #f8fafc 100%)',
                borderRadius: 18,
                padding: '14px 16px',
                border: '1.5px solid #3b82f6',
                boxShadow: '0 2px 10px rgba(59,130,246,0.08)',
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 900, color: '#1d4ed8', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>📋 ข้อมูลงานผลิต (Production Info)</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                <div style={{ background: '#ffffff', padding: '10px 12px', borderRadius: 12, border: '1px solid #dbeafe' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', display: 'block', marginBottom: 2 }}>🎨 Design</span>
                  <span style={{ fontSize: 14, fontWeight: 800, color: '#1e293b', wordBreak: 'break-word' }}>{request.Design || '-'}</span>
                </div>
                <div style={{ background: '#ffffff', padding: '10px 12px', borderRadius: 12, border: '1px solid #dbeafe' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', display: 'block', marginBottom: 2 }}>🧾 KI</span>
                  <span style={{ fontSize: 14, fontWeight: 800, color: '#2563eb', fontFamily: 'monospace' }}>{request.KI !== undefined && request.KI !== null && request.KI !== '' ? request.KI : '-'}</span>
                </div>
                <div style={{ background: '#ffffff', padding: '10px 12px', borderRadius: 12, border: '1px solid #dbeafe' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', display: 'block', marginBottom: 2 }}>📦 เลขม้วน</span>
                  <span style={{ fontSize: 14, fontWeight: 800, color: '#059669', fontFamily: 'monospace' }}>{request.roll_no || request.RollNo || request.roll_number || '-'}</span>
                </div>
              </div>
            </div>

            {/* 👨‍💼 มอบหมายช่าง */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <label style={{ fontSize: 13, fontWeight: 800, color: '#1e293b' }}>
                  👨‍🔧 มอบหมายช่างว่าง (เฉพาะช่างว่าง) *
                </label>
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 800,
                    padding: '2px 8px',
                    borderRadius: 20,
                    background: freeTechList.length > 0 ? '#dcfce7' : '#fee2e2',
                    color: freeTechList.length > 0 ? '#15803d' : '#991b1b',
                  }}
                >
                  {freeTechList.length > 0 ? `ช่างว่าง ${freeTechList.length} ท่าน` : 'ไม่มีช่างว่าง'}
                </span>
              </div>

              {isAllBusy && (
                <div
                  style={{
                    background: '#fef2f2',
                    border: '1.5px solid #fecaca',
                    padding: '10px 12px',
                    borderRadius: 10,
                    color: '#991b1b',
                    fontSize: 12,
                    fontWeight: 700,
                    marginBottom: 8,
                  }}
                >
                  ⚠️ ขณะนี้ไม่มีช่างว่างในระบบ (ช่างทุกคนกำลังปฏิบัติงานอยู่) กรุณาเลือกช่างที่ต้องการจากการ์ด <strong>"ดึงช่างติดงานเพื่อแทรกงาน"</strong> ด้านล่าง ระบบจะหยุดเวลาเครื่องเดิมให้อัตโนมัติ
                </div>
              )}

              <select
                value={freeTechList.some((t) => t.name === tech) ? tech : isCustomMode ? '__custom__' : ''}
                onChange={(e) => {
                  const val = e.target.value
                  if (val === '__custom__') {
                    setIsCustomMode(true)
                    setTech('')
                  } else {
                    setIsCustomMode(false)
                    setTech(val)
                  }
                }}
                style={inputStyle}
              >
                <option value="">
                  {freeTechList.length > 0 ? '- กรุณาเลือกช่างว่าง -' : '- ขณะนี้ไม่มีช่างว่างในระบบ -'}
                </option>
                {freeTechList.map((t, i) => (
                  <option key={i} value={t.name}>
                    👨‍🔧 {t.name} (ว่าง)
                  </option>
                ))}
                <option value="__custom__">➕ พิมพ์ระบุชื่อเอง</option>
              </select>

              {isCustomMode && (
                <input
                  value={tech}
                  onChange={(e) => setTech(e.target.value)}
                  placeholder="พิมพ์ชื่อช่างผู้รับผิดชอบ..."
                  style={{ ...inputStyle, marginTop: 8 }}
                />
              )}

              {/* ⚡ หรือเลือกดึงช่างติดงานเพื่อแทรกงาน (Interruption Cards) */}
              {busyTechList.length > 0 && (
                <div style={{ marginTop: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <label style={{ fontSize: 13, fontWeight: 800, color: '#c2410c', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Zap size={16} />
                      <span>⚡ หรือเลือกดึงช่างติดงานเพื่อแทรกงาน (Interruption)</span>
                    </label>
                    <span style={{ fontSize: 11, fontWeight: 700, color: '#9a3412', background: '#ffedd5', padding: '2px 8px', borderRadius: 12 }}>
                      กำลังติดงาน {busyTechList.length} ท่าน
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {busyTechList.map((t) => {
                      const isSelected = tech === t.name
                      return (
                        <div
                          key={t.name}
                          onClick={() => {
                            setIsCustomMode(false)
                            if (isSelected) {
                              setTech('')
                            } else {
                              setTech(t.name)
                            }
                          }}
                          style={{
                            padding: '12px 14px',
                            borderRadius: 14,
                            border: isSelected ? '2px solid #ea580c' : '1.5px solid #fed7aa',
                            background: isSelected ? '#fff7ed' : '#ffffff',
                            boxShadow: isSelected ? '0 4px 12px rgba(234,88,12,0.18)' : '0 1px 4px rgba(0,0,0,0.04)',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                          }}
                        >
                          <div style={{ flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                              <span style={{ fontSize: 14, fontWeight: 900, color: isSelected ? '#c2410c' : '#1e293b' }}>
                                👨‍🔧 {t.name}
                              </span>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 800,
                                  padding: '2px 6px',
                                  borderRadius: 6,
                                  background: '#fee2e2',
                                  color: '#991b1b',
                                }}
                              >
                                กำลังติดงาน
                              </span>
                            </div>
                            <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b', display: 'flex', alignItems: 'center', gap: 4 }}>
                              <span>⚙️ กำลังปฏิบัติงานที่เครื่อง:</span>
                              <strong style={{ color: '#0369a1', fontFamily: 'monospace', fontSize: 13 }}>
                                {t.machineMc || 'เครื่องอื่น'}
                              </strong>
                            </div>
                          </div>

                          <div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setIsCustomMode(false)
                                if (isSelected) {
                                  setTech('')
                                } else {
                                  setTech(t.name)
                                }
                              }}
                              style={{
                                padding: '8px 14px',
                                borderRadius: 10,
                                fontSize: 12,
                                fontWeight: 800,
                                border: 'none',
                                cursor: 'pointer',
                                background: isSelected ? '#ea580c' : '#ffedd5',
                                color: isSelected ? '#ffffff' : '#c2410c',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 4,
                                boxShadow: isSelected ? '0 2px 6px rgba(234,88,12,0.3)' : 'none',
                              }}
                            >
                              {isSelected ? (
                                <>
                                  <CheckCircle2 size={14} />
                                  <span>เลือกดึงคนนี้</span>
                                </>
                              ) : (
                                <>
                                  <Zap size={14} />
                                  <span>เลือกแทรกงาน</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Dynamic Orange Banner for One-Stop Interruption */}
              {isSelectedBusy && (
                <div
                  style={{
                    marginTop: 12,
                    background: 'linear-gradient(135deg, #fff7ed 0%, #ffedd5 100%)',
                    border: '1.5px solid #f97316',
                    borderRadius: 14,
                    padding: '12px 14px',
                    color: '#9a3412',
                    boxShadow: '0 2px 8px rgba(249,115,22,0.12)',
                  }}
                >
                  <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6, color: '#c2410c' }}>
                    <Zap size={16} />
                    <span>ดึงตัวแทรกงานด่วน (One-Stop Interruption)</span>
                  </div>
                  <div style={{ fontSize: 12, lineHeight: 1.5, color: '#9a3412' }}>
                    ช่าง <strong>{tech}</strong> กำลังติดงานอยู่ที่เครื่อง <strong>{selectedTechInfo?.machineMc || 'อื่น'}</strong>
                    <br />
                    เมื่อกดปุ่ม <strong>"⚡ อนุมัติและแทรกงานทันที"</strong> ด้านล่าง ระบบจะ:
                    <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
                      <li>สั่งหยุดเวลางานเดิม (Pause Timer) อัตโนมัติหลังบ้าน</li>
                      <li>อนุมัติใบแจ้งซ่อมนี้ให้ช่าง {tech} ทันที</li>
                      <li>ส่งการ์ดแจ้งเตือน LINE สีส้มให้ช่างแตะรับงานแล้วเปิดฟอร์มปิดงานได้ทันที</li>
                    </ul>
                  </div>
                </div>
              )}
            </div>

            {/* คำสั่งการเพิ่มเติม */}
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 800, color: '#1e293b', marginBottom: 6 }}>
                📝 หมายเหตุ / คำสั่งการเพิ่มเติม (ถึงช่าง)
              </label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                placeholder="เช่น ให้เปลี่ยนซีลยางและตรวจเช็คศูนย์ด้วย..."
                style={{ ...inputStyle, resize: 'vertical' }}
              />
            </div>
          </div>

          {/* 👉 ฝั่งขวา: รายละเอียดปัญหาและข้อมูลใบแจ้งซ่อม (Problem & Issue Details) */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              background: '#f8fafc',
              padding: '16px',
              borderRadius: 18,
              border: '1.5px solid #e2e8f0',
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 900, color: '#0f172a', marginBottom: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>⚠️ ข้อมูลปัญหาและอาการเสียที่แจ้ง</span>
            </div>
            <FieldRow label="เลขที่ใบแจ้ง" value={request.request_no} mono highlight />
            <FieldRow label="ระดับความเร่งด่วน" value={<PriorityBadge priority={request.priority} />} />
            <FieldRow label="ผู้แจ้งซ่อม" value={request.reported_by} />
            <FieldRow label="วันที่แจ้ง" value={request.created_at ? new Date(request.created_at).toLocaleString('th-TH') : null} />

            <div style={{ marginTop: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 800, color: '#dc2626', display: 'block', marginBottom: 4 }}>
                รายละเอียดปัญหา / อาการเสียที่พบ:
              </span>
              <div
                style={{
                  background: '#ffffff',
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: '1.5px solid #fed7aa',
                  fontSize: 13,
                  fontWeight: 700,
                  color: '#1e293b',
                  minHeight: 110,
                  lineHeight: 1.5,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {request.problem_description || 'ไม่มีรายละเอียด'}
              </div>
            </div>
          </div>

        </div>

        {error && (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 12,
              background: '#fef2f2',
              border: '1px solid #fee2e2',
              color: '#dc2626',
              fontSize: 13,
              fontWeight: 800,
            }}
          >
            ⚠️ {error}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
          {isSelectedBusy ? (
            <Btn
              onClick={() => handle('approve')}
              loading={saving === 'approve'}
              variant="warning"
              style={{
                flex: 2,
                padding: '14px 20px',
                fontSize: 15,
                fontWeight: 900,
                background: 'linear-gradient(135deg, #ea580c 0%, #f97316 100%)',
                color: '#ffffff',
                border: 'none',
                boxShadow: '0 4px 14px rgba(234,88,12,0.3)',
              }}
            >
              <Zap size={18} /> ⚡ อนุมัติและแทรกงานทันที (หยุดเวลาเครื่องเดิม)
            </Btn>
          ) : (
            <Btn
              onClick={() => handle('approve')}
              loading={saving === 'approve'}
              variant="success"
              style={{ flex: 2, padding: '14px 20px', fontSize: 16 }}
            >
              <CheckCircle size={18} /> ยืนยันอนุมัติและมอบหมาย
            </Btn>
          )}
          <Btn onClick={() => handle('reject')} loading={saving === 'reject'} variant="danger" style={{ flex: 1, padding: '14px 16px', fontSize: 16 }}>
            ไม่อนุมัติ
          </Btn>
        </div>
      </div>
    </div>
  )
}


/* ── Status & Digital Work Order View (ใบสรุปประวัติงาน) ─────────────────── */
function StatusView({ request, cylinder, machine, onOpenPdf }) {
  const navigate = useNavigate()
  const [copied, setCopied] = useState(false)
  const s = STATUS_LABEL[request.status] || STATUS_LABEL.PENDING
  const fallbackMc = request.machine_mc || cylinder?.NewMC || machine?.Mc || null
  const fallbackSerial = request.cylinder_serial || cylinder?.Serial_NOW || machine?.Serial_NEW || null
  const fallbackLocation = request.cylinder_location || cylinder?.Location || machine?.Location || null
  const fallbackStandard = request.cylinder_standard || cylinder?.Standard || null

  const copyUrl = async () => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(window.location.href)
      } else {
        const input = document.createElement('input')
        input.value = window.location.href
        document.body.appendChild(input)
        input.select()
        document.execCommand('copy')
        document.body.removeChild(input)
      }
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch (e) {
      console.warn('Clipboard copy error:', e)
    }
  }

  const shareLine = () => {
    const text = `📋 ใบแจ้งซ่อมเลขที่: ${request.request_no || request.id}\nเครื่องจักร: ${fallbackMc || '-'}\nซีเรียล: ${fallbackSerial || '-'}\nDesign: ${request.Design || '-'}\nสถานะ: ${s.label}\nลิงก์: ${window.location.href}`
    window.open(`https://line.me/R/msg/text/?${encodeURIComponent(text)}`, '_blank')
  }

  const isEasy = request.repair_type === 'EASY' || (!request.repair_type && (request.approved_by?.includes('งานง่าย') || (request.status === 'APPROVED' && request.technician_name)))

  return (
    <div style={{ padding: '20px 18px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Status Hero Card */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '16px',
          borderRadius: 18,
          background: s.bg,
          border: `1.5px solid ${s.border}`,
        }}
      >
        <div style={{ width: 12, height: 12, borderRadius: '50%', background: s.color, flexShrink: 0, boxShadow: `0 0 8px ${s.color}` }} />
        <div>
          <div style={{ fontSize: 16, fontWeight: 900, color: s.color }}>{s.label}</div>
          <div style={{ fontSize: 11, color: '#64748b', marginTop: 1, fontWeight: 700 }}>
            {request.created_at ? new Date(request.created_at).toLocaleString('th-TH') : ''}
          </div>
        </div>
        <span style={{ fontSize: 13, fontWeight: 900, color: '#1e293b', marginLeft: 'auto', fontFamily: 'monospace' }}>
          {request.request_no || `REQ-${request.id?.slice(0, 8)}`}
        </span>
      </div>

      {/* 🏭 ส่วนที่ 1: ข้อมูลเครื่องจักรและกระบอกสูบเป้าหมาย 🏭 */}
      <div
        style={{
          background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
          borderRadius: 18,
          padding: '14px 16px',
          color: '#ffffff',
          boxShadow: '0 4px 12px rgba(15,23,42,0.15)',
        }}
      >
        <div style={{ fontSize: 11, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>
          🎯 ข้อมูลเครื่องจักรเป้าหมาย (Target Asset)
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 900, color: '#ffffff' }}>
            <Cpu size={16} style={{ color: '#60a5fa' }} />
            <span>M/C: <span style={{ color: '#93c5fd' }}>{fallbackMc || '-'}</span></span>
          </div>
          <span style={{ color: '#475569' }}>|</span>
          <div style={{ fontSize: 14, fontWeight: 900, color: '#ffffff' }}>
            ซีเรียล: <span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>{fallbackSerial || '-'}</span>
          </div>
          {(request.cylinder_location || fallbackLocation) && (
            <>
              <span style={{ color: '#475569' }}>|</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#cbd5e1', fontWeight: 700 }}>
                <MapPin size={13} style={{ color: '#f87171' }} /> {request.cylinder_location || fallbackLocation}
              </div>
            </>
          )}
          {(request.cylinder_standard || fallbackStandard) && (
            <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 6, background: 'rgba(255,255,255,0.12)', color: '#e2e8f0', fontWeight: 700 }}>
              {request.cylinder_standard || fallbackStandard}
            </span>
          )}
        </div>
      </div>

      {/* 🌟 ส่วนที่ 2: ข้อมูลงานผลิต 🌟 */}
      <div
        style={{
          background: 'linear-gradient(135deg, #eff6ff 0%, #f8fafc 100%)',
          borderRadius: 18,
          padding: '14px 16px',
          border: '1.5px solid #3b82f6',
        }}
      >
        <div style={{ fontSize: 13, fontWeight: 900, color: '#1d4ed8', marginBottom: 10 }}>
          📋 ข้อมูลงานผลิต (Production Details)
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          <div style={{ background: '#ffffff', padding: '8px 10px', borderRadius: 10, border: '1px solid #dbeafe' }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: '#64748b', display: 'block' }}>🎨 Design</span>
            <span style={{ fontSize: 13, fontWeight: 800, color: '#1e293b', wordBreak: 'break-word' }}>{request.Design || '-'}</span>
          </div>
          <div style={{ background: '#ffffff', padding: '8px 10px', borderRadius: 10, border: '1px solid #dbeafe' }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: '#64748b', display: 'block' }}>🧾 KI</span>
            <span style={{ fontSize: 13, fontWeight: 800, color: '#2563eb', fontFamily: 'monospace' }}>{(request.KI !== '' && request.KI !== undefined && request.KI !== null) ? request.KI : '-'}</span>
          </div>
          <div style={{ background: '#ffffff', padding: '8px 10px', borderRadius: 10, border: '1px solid #dbeafe' }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: '#64748b', display: 'block' }}>📦 เลขม้วน</span>
            <span style={{ fontSize: 13, fontWeight: 800, color: '#059669', fontFamily: 'monospace' }}>{request.roll_no || request.RollNo || '-'}</span>
          </div>
        </div>
      </div>

      {/* Complete Data Breakdown */}
      <div style={{ background: '#f8fafc', borderRadius: 18, padding: '14px 16px', border: '1px solid #e2e8f0' }}>
        <FieldRow
          label="ประเภทงาน"
          value={
            isEasy ? (
              <span style={{ color: '#059669', fontWeight: 800 }}>⚡ งานทั่วไป (เลือกช่างตรง / อนุมัติอัตโนมัติ)</span>
            ) : (
              <span style={{ color: '#2563eb', fontWeight: 800 }}>🛡️ งานยาก / ซ่อมใหญ่ (รออนุมัติ)</span>
            )
          }
        />
        <FieldRow label="ระดับความเร่งด่วน" value={<PriorityBadge priority={request.priority} />} />
        <FieldRow
          label="สาเหตุปัญหา"
          value={
            request.problem_cause ? (
              (() => {
                const meta = getProblemCauseMeta(request.problem_cause)
                return (
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold ${meta.badgeClass}`}>
                    {meta.icon} {meta.label}
                  </span>
                )
              })()
            ) : null
          }
        />
        <FieldRow label="อาการเสียที่แจ้ง" value={request.problem_description} full />
        <FieldRow label="ผู้แจ้งซ่อม" value={request.reported_by} />
        <FieldRow label="วันที่แจ้ง" value={request.created_at ? new Date(request.created_at).toLocaleString('th-TH') : null} />
        <FieldRow label="ช่างผู้รับผิดชอบ" value={request.technician_name} highlight />
        <FieldRow label="ผู้อนุมัติ" value={request.approved_by} />
        <FieldRow label="คำสั่งหัวหน้า" value={request.approval_notes} full />
        <FieldRow label="รายละเอียดการซ่อม" value={request.repair_details} full />
        <FieldRow label="อะไหล่ที่ใช้" value={request.parts_used} />
        <FieldRow label="เสร็จสิ้นเมื่อ" value={request.completed_at ? new Date(request.completed_at).toLocaleString('th-TH') : null} />
        <FieldRow
          label="ระยะเวลาทำงาน"
          value={(() => {
            const start = request.approved_at || request.created_at
            if (!start) return '-'
            const isTerminalClosed = request.status === 'COMPLETED' || request.status === 'REJECTED' || request.status === 'CANCELLED'
            const end = request.completed_at || (isTerminalClosed ? (request.updated_at || request.approved_at || start) : new Date().toISOString())
            const diffMs = Math.max(0, new Date(end) - new Date(start))
            const days = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)))
            return `${days} วัน`
          })()}
          highlight
        />
        {(() => {
          const perStatusText = formatStatusDurationsText(
            computeStatusDurations(request, {
              currentStatus: request.status,
              fallbackStartIso: request.created_at || request.approved_at,
            })
          )
          return perStatusText ? <FieldRow label="เวลาแยกตามสถานะ" value={perStatusText} /> : null
        })()}
      </div>

      {/* Action Toolbar */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Btn onClick={onOpenPdf} variant="amber">
          <Printer size={16} /> พิมพ์ใบแจ้งซ่อม A4
        </Btn>
        <Btn onClick={shareLine} variant="outline" style={{ borderColor: '#06c755', color: '#06c755' }}>
          <Share2 size={16} /> แชร์เข้า LINE
        </Btn>
      </div>

      <button
        type="button"
        onClick={copyUrl}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          padding: '10px',
          borderRadius: 12,
          background: '#f1f5f9',
          color: '#475569',
          fontSize: 12,
          fontWeight: 700,
          border: '1px solid #cbd5e1',
          cursor: 'pointer',
        }}
      >
        <Copy size={14} /> {copied ? 'คัดลอกลิงก์เรียบร้อย!' : 'คัดลอกลิงก์หน้านี้'}
      </button>
    </div>
  )
}

/* ── Session required screen (deep link opened without a valid login) ─────── */
function SessionRequiredScreen({ navigate }) {
  const rememberAndGoLogin = () => {
    try { sessionStorage.setItem('textileops_return_to', window.location.href) } catch {}
    navigate('/')
  }
  return (
    <div style={{ padding: '40px 20px', textAlign: 'center' }}>
      <div style={{ fontSize: 44, marginBottom: 10 }}>🔐</div>
      <div style={{ fontSize: 18, fontWeight: 900, color: '#0f172a' }}>ต้องเข้าสู่ระบบก่อน</div>
      <div style={{ fontSize: 13, color: '#64748b', marginTop: 6, fontWeight: 600 }}>
        ลิงก์นี้ยังใช้งานได้ - กรุณาเข้าสู่ระบบด้วยบัญชีของคุณ
        <br />ระบบจะพากลับมาที่หน้านี้อัตโนมัติ
      </div>
      <div style={{ marginTop: 16 }}>
        <Btn onClick={rememberAndGoLogin} variant="primary" style={{ padding: '14px 28px', fontSize: 15 }}>
          🔐 เข้าสู่ระบบ
        </Btn>
      </div>
    </div>
  )
}

/* ── Main RepairPage Component ───────────────────────────────────────────── */
export default function RepairPage() {
  const { serial } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const auth = typeof useAuth === 'function' ? useAuth() : null
  const canAcknowledgeSpareNeedle = auth?.user ? canEditSpareNeedleRequest(auth.user) : true
  const canPrepareSpareNeedle = auth?.user ? canEditSpareNeedleRequest(auth.user) : true
  const activeUserId = auth?.user?.id || null
  const reqId = searchParams.get('req')
  const step = searchParams.get('step') // approve | complete | view | prepare | ack
  const needleReqId = searchParams.get('needle_req')

  const [cylinder, setCylinder] = useState(null)
  const [machine, setMachine] = useState(null)
  const [request, setRequest] = useState(null)
  const [isPublicRepair, setIsPublicRepair] = useState(false)
  const [publicTechnicians, setPublicTechnicians] = useState([])
  const [needleRequest, setNeedleRequest] = useState(null)
  const [isPublicSpare, setIsPublicSpare] = useState(false)
  const [publicTrackNeedleConfig, setPublicTrackNeedleConfig] = useState(null)
  const [needleDone, setNeedleDone] = useState(false)
  const [authMissing, setAuthMissing] = useState(false)
  const [activeAction, setActiveAction] = useState(null) // null | 'repair' | 'spare_needle'
  const [loading, setLoading] = useState(true)
  const [done, setDone] = useState(false)
  const [doneWarning, setDoneWarning] = useState('')
  const [pdfItem, setPdfItem] = useState(null)
  const doneRef = useRef(false)
  const needleDoneRef = useRef(false)
  const loadSeqRef = useRef(0)
  useEffect(() => { doneRef.current = done }, [done])
  useEffect(() => { needleDoneRef.current = needleDone }, [needleDone])

  // Reset post-submit view flags when route target parameters change via SPA navigation
  useEffect(() => {
    doneRef.current = false
    needleDoneRef.current = false
    setDone(false)
    setNeedleDone(false)
    setActiveAction(null)
  }, [serial, reqId, needleReqId, step])

  const load = useCallback(async ({ silent = false } = {}) => {
    const mySeq = ++loadSeqRef.current
    if (!silent) setLoading(true)
    try {
      let decodedSerial = String(serial || '').trim()
      try {
        decodedSerial = decodeURIComponent(decodedSerial).trim()
      } catch {}

      let cyl = null
      let mch = null
      let authFailed = false
      const isAuthError = (error) => Boolean(error && /unauthor|401/i.test(String(error.message || '')))
      const noteError = (error) => {
        if (isAuthError(error)) authFailed = true
      }
      const normSerial = (v) => String(v || '').trim()
      const stripSuffix = (v) => normSerial(v).replace(/\s*\(.*\)\s*$/, '')
      if (decodedSerial) {
        const { data: foundNow, error: errNow } = await db
          .from('cylinders')
          .select('*')
          .eq('Serial_NOW', decodedSerial)
          .maybeSingle()
        noteError(errNow)
        cyl = foundNow
        if (!cyl) {
          const { data: foundOld, error: errOld } = await db
            .from('cylinders')
            .select('*')
            .eq('Serial_OLD', decodedSerial)
            .maybeSingle()
          noteError(errOld)
          cyl = foundOld
        }
        // ── Machine fallback: QR อาจเป็นซีเรียลเครื่องจักร หรือกระบอกที่ NewMC ว่าง ──
        // 1) ถ้าเจอกระบอกแต่ NewMC ว่าง → หาเครื่องจาก Serial_NEW/Serial_OLD
        // 2) ถ้าไม่เจอกระบอกเลย → หาเครื่องโดยตรง (รองรับ suffix เช่น "AT23052601(DBW)")
        try {
          const needMachine = !cyl || !normSerial(cyl.NewMC)
          if (needMachine) {
            const tryMachineEq = async (col, val) => {
              if (!val) return null
              const { data, error } = await db.from('machines').select('*').eq(col, val).maybeSingle()
              noteError(error)
              return data || null
            }
            mch =
              (await tryMachineEq('Serial_NEW', decodedSerial)) ||
              (await tryMachineEq('Serial_OLD', decodedSerial)) ||
              null
            // รองรับ Serial_NEW ที่มี suffix วงเล็บ เช่น "AT23052601(DBW)"
            if (!mch) {
              const { data: likeNew } = await db.from('machines').select('*').like('Serial_NEW', `%${decodedSerial}%`)
              noteError(null)
              if (Array.isArray(likeNew)) {
                mch =
                  likeNew.find((m) => stripSuffix(m.Serial_NEW) === decodedSerial || normSerial(m.Serial_NEW) === decodedSerial) ||
                  likeNew.find((m) => normSerial(m.Serial_NEW).includes(decodedSerial) || normSerial(m.Serial_OLD) === decodedSerial) ||
                  null
              } else if (likeNew && typeof likeNew === 'object') {
                const m = likeNew
                if (stripSuffix(m.Serial_NEW) === decodedSerial) mch = m
              }
            }
            // Fallback: ถ้าลิงก์ส่งมารูปแบบรหัสเครื่อง M/C (เช่น /repair/DP-341M) ให้ค้นหาจาก machines.Mc และ cylinders.NewMC
            if (!mch && !cyl && decodedSerial && decodedSerial !== 'MCH') {
              try {
                mch = (await tryMachineEq('Mc', decodedSerial)) || null
                const { data: mcCyls } = await db.from('cylinders').select('*').eq('NewMC', decodedSerial)
                if (Array.isArray(mcCyls) && mcCyls.length > 0) {
                  cyl =
                    mcCyls.find((c) => String(c?.Machine_Ref || '').toLowerCase().startsWith('in-use')) ||
                    mcCyls[0]
                }
              } catch {}
            }
            // ถ้าเจอกระบอกแล้ว ให้ลองผูกเครื่องผ่าน Mc = NewMC ด้วย (เผื่อ NewMC มีแต่ข้อมูลเครื่องเพิ่มเติม)
            if (!mch && cyl && normSerial(cyl.NewMC)) {
              mch = (await tryMachineEq('Mc', normSerial(cyl.NewMC))) || null
            }
          } else if (cyl && normSerial(cyl.NewMC)) {
            // กระบอกมี NewMC แล้ว - ดึงเครื่องมาเสริม Location/อื่นๆ (best-effort, ไม่บล็อก)
            try {
              const { data } = await db.from('machines').select('*').eq('Mc', normSerial(cyl.NewMC)).maybeSingle()
              if (data) mch = data
            } catch {}
          }
        } catch (e) {
          console.warn('Machine fallback lookup warning:', e)
        }
      }
      if (mySeq !== loadSeqRef.current) return
      setCylinder((prev) => {
        if (!prev && !cyl) return prev
        if (prev && cyl && prev.id === cyl.id && prev.Serial_NOW === cyl.Serial_NOW && prev.NewMC === cyl.NewMC && prev.Location === cyl.Location) {
          return prev
        }
        return cyl
      })
      setMachine((prev) => {
        if (!prev && !mch) return prev
        if (prev && mch && prev.id === mch.id && prev.Mc === mch.Mc && prev.Location === mch.Location) {
          return prev
        }
        return mch
      })

      if (reqId) {
        let req = null
        const { data: byId, error: reqErr } = await db
          .from('repair_requests')
          .select('*')
          .eq('id', reqId)
          .maybeSingle()
        req = byId
        if (!req) {
          const { data: byNo } = await db
            .from('repair_requests')
            .select('*')
            .eq('request_no', reqId)
            .maybeSingle()
          req = byNo
        }
        if (!req && (!activeUserId || isAuthError(reqErr))) {
          const pubRes = await fetchPublicAction('repair', reqId)
          if (pubRes.ok && pubRes.data) {
            req = pubRes.data
            authFailed = false
            if (mySeq === loadSeqRef.current) {
              setIsPublicRepair(true)
              setPublicTechnicians(Array.isArray(pubRes.technicians) ? pubRes.technicians : [])
            }
          }
        } else if (req && mySeq === loadSeqRef.current) {
          setIsPublicRepair(false)
          setPublicTechnicians([])
        }
        if (!req) noteError(reqErr)
        if (mySeq !== loadSeqRef.current) return
        if (!doneRef.current) {
          const normalized = req ? normalizeRepairRecord(req) : null
          setRequest((prev) => {
            if (!prev && !normalized) return prev
            if (
              prev &&
              normalized &&
              prev.id === normalized.id &&
              prev.status === normalized.status &&
              prev.updated_at === normalized.updated_at &&
              prev.technician_name === normalized.technician_name &&
              prev.problem_description === normalized.problem_description &&
              prev.repair_details === normalized.repair_details &&
              prev.parts_used === normalized.parts_used &&
              prev.approval_notes === normalized.approval_notes &&
              prev.Design === normalized.Design &&
              prev.KI === normalized.KI &&
              prev.roll_no === normalized.roll_no &&
              prev.priority === normalized.priority &&
              prev.problem_cause === normalized.problem_cause &&
              prev.completed_at === normalized.completed_at &&
              JSON.stringify(prev.interruption_logs || []) === JSON.stringify(normalized.interruption_logs || [])
            ) {
              return prev
            }
            return normalized
          })
        }
      } else if (mySeq === loadSeqRef.current && !doneRef.current) {
        setRequest(null)
      }

      if (needleReqId) {
        try {
          let snr = null
          let loadedPublicSpare = false
          let loadedTrackConfig = null
          try {
            snr = await SpareNeedleRequestAPI.getById(needleReqId)
          } catch (err) {
            if (!activeUserId || isAuthError(err)) {
              const pubRes = await fetchPublicAction('spare', needleReqId)
              if (pubRes.ok && pubRes.data) {
                snr = pubRes.data
                loadedPublicSpare = true
                loadedTrackConfig = pubRes.trackNeedleConfig || null
                authFailed = false
              } else {
                noteError(err)
              }
            } else {
              noteError(err)
            }
          }
          if (!snr && !activeUserId) {
            const pubRes = await fetchPublicAction('spare', needleReqId)
            if (pubRes.ok && pubRes.data) {
              snr = pubRes.data
              loadedPublicSpare = true
              loadedTrackConfig = pubRes.trackNeedleConfig || null
              authFailed = false
            }
          }
          if (mySeq === loadSeqRef.current && !needleDoneRef.current) {
            setIsPublicSpare(loadedPublicSpare)
            setPublicTrackNeedleConfig(loadedTrackConfig)
            setNeedleRequest(snr)
          }
        } catch (err) {
          noteError(err)
        }
      } else if (mySeq === loadSeqRef.current && !needleDoneRef.current) {
        setNeedleRequest(null)
      }
      if (mySeq === loadSeqRef.current) {
        setAuthMissing(authFailed)
      }
    } catch (e) {
      console.error('Error loading repair data:', e)
    } finally {
      if (!silent && mySeq === loadSeqRef.current) setLoading(false)
    }
  }, [serial, reqId, needleReqId, activeUserId])

  useRealtimeTables(['cylinders', 'machines', 'repair_requests', 'spare_needle_requests', 'workorders'], () => {
    load({ silent: true })
  }, { enabled: Boolean(activeUserId) })

  useEffect(() => {
    load()
  }, [load])

  const handleDone = (updated, warning = '') => {
    doneRef.current = true
    setDoneWarning(String(warning || ''))
    setRequest(updated ? normalizeRepairRecord(updated) : null)
    setDone(true)
  }

  const markNeedleDone = (updated) => {
    needleDoneRef.current = true
    setNeedleRequest(updated)
    setNeedleDone(true)
  }

  const renderContent = () => {
    if (loading) {
      return (
        <div style={{ padding: 48, textAlign: 'center' }}>
          <Loader size={32} style={{ color: '#2563eb', animation: 'spin 1s linear infinite', margin: '0 auto' }} />
          <div style={{ marginTop: 14, color: '#64748b', fontSize: 14, fontWeight: 700 }}>กำลังโหลดข้อมูล...</div>
        </div>
      )
    }

    if (needleDone && needleRequest) {
      const snrReady = needleRequest.status === 'PREPARED' || needleRequest.status === 'COMPLETED'
      return (
        <div data-testid="spare-needle-done-screen" style={{ padding: '24px 18px', textAlign: 'center' }}>
          <CheckCircle2 size={54} style={{ color: '#10b981', margin: '0 auto 12px' }} />
          <div style={{ fontSize: 20, fontWeight: 900, color: '#0f172a', marginBottom: 4 }}>
            {needleRequest.status === 'PREPARED'
              ? 'จัดเตรียมเข็มและตัดสต็อกเรียบร้อยแล้ว'
              : needleRequest.status === 'COMPLETED'
              ? 'บันทึกการรับเข็ม Spare ปิดงานเรียบร้อย'
              : 'ส่งคำขอเบิกเข็ม Spare เข้าสู่ระบบเรียบร้อย'}
          </div>
          <div style={{ fontSize: 13, color: '#64748b', marginBottom: 14, fontWeight: 600 }}>
            ระบบส่งแจ้งเตือนเข้า Telegram & LINE เรียบร้อยแล้ว
          </div>
          {snrReady ? (
            <>
              <StepAcknowledgeSpareNeedle
                snr={needleRequest}
                canAcknowledge={canAcknowledgeSpareNeedle}
                cylinder={cylinder}
                machine={machine}
                onAcknowledged={(updated) => setNeedleRequest(updated)}
                onHome={() => navigate('/')}
              />
              <div style={{ marginTop: 16 }}>
                <Btn onClick={() => navigate('/')} variant="outline">
                  🏠 กลับหน้าหลัก
                </Btn>
              </div>
            </>
          ) : (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontSize: 13, color: '#64748b', marginBottom: 14, fontWeight: 600 }}>
                ⏳ รอสโตร์เข็มจัดเตรียม - ระบบจะแจ้งเตือนอีกครั้งเมื่อพร้อมรับ
              </div>
              <Btn
                onClick={() => navigate('/')}
                variant="success"
                style={{ width: '100%', padding: '16px', fontSize: 16 }}
              >
                <CheckCircle2 size={20} /> ✅ แจ้งเบิกเข็มแล้ว
              </Btn>
            </div>
          )}
        </div>
      )
    }

    {/* ── Spare Needle Deep Links (?needle_req=...) ─────────────── */}
    if (needleReqId && needleRequest) {
      if (step === 'prepare' && needleRequest.status === 'PENDING') {
        if (!canPrepareSpareNeedle) {
          return (
            <div style={{ padding: '40px 20px', textAlign: 'center' }}>
              <div style={{ fontSize: 44, marginBottom: 10 }}>🔒</div>
              <div style={{ fontSize: 18, fontWeight: 900, color: '#0f172a' }}>
                ไม่มีสิทธิ์จัดเตรียมเข็ม
              </div>
              <div style={{ fontSize: 13, color: '#64748b', marginTop: 6, fontWeight: 600 }}>
                บัญชีนี้ไม่มีสิทธิ์แก้ไขสต็อกเข็ม (needlestock edit) จึงไม่สามารถจัดเตรียมใบเบิกนี้ได้
              </div>
              <div style={{ marginTop: 16 }}>
                <Btn onClick={() => navigate('/')} variant="primary">🏠 กลับหน้าหลัก</Btn>
              </div>
            </div>
          )
        }
        return (
          <StepPrepareSpareNeedle
            snr={needleRequest}
            cylinder={cylinder}
            machine={machine}
            publicLinkMode={isPublicSpare}
            publicTrackNeedleConfig={publicTrackNeedleConfig}
            onPrepared={markNeedleDone}
            onClose={() => navigate('/')}
          />
        )
      }
      if (needleRequest.status !== 'PREPARED' && needleRequest.status !== 'COMPLETED') {
        // Not prepared by the stock keeper yet - the technician can only close.
        return (
          <div style={{ padding: '40px 20px', textAlign: 'center' }}>
            <div style={{ fontSize: 44, marginBottom: 10 }}>⏳</div>
            <div style={{ fontSize: 18, fontWeight: 900, color: '#0f172a' }}>
              รอสโตร์เข็มจัดเตรียม
            </div>
            <div style={{ fontSize: 13, color: '#64748b', marginTop: 6, fontWeight: 600 }}>
              ใบเบิก {needleRequest.request_no} (เครื่อง {needleRequest.machine_mc}) -
              ระบบจะแจ้งเตือนเมื่อจัดเตรียมเรียบร้อยแล้ว
            </div>
            <div style={{ marginTop: 16 }}>
              <Btn onClick={() => navigate('/')} variant="success" style={{ padding: '14px 28px', fontSize: 15 }}>
                ✅ แจ้งเบิกเข็มแล้ว
              </Btn>
            </div>
          </div>
        )
      }
      return (
        <StepAcknowledgeSpareNeedle
          snr={needleRequest}
          canAcknowledge={canAcknowledgeSpareNeedle}
          cylinder={cylinder}
          machine={machine}
          publicLinkMode={isPublicSpare}
          onAcknowledged={markNeedleDone}
          onHome={() => navigate('/')}
        />
      )
    }

    if (needleReqId && !needleRequest && !loading) {
      if (authMissing) return <SessionRequiredScreen navigate={navigate} />
      return (
        <div style={{ padding: '40px 20px', textAlign: 'center' }}>
          <XCircle size={52} style={{ color: '#ef4444', margin: '0 auto 12px' }} />
          <div style={{ fontSize: 18, fontWeight: 900, color: '#0f172a' }}>❌ ไม่พบข้อมูลคำขอเบิกเข็ม Spare</div>
          <div style={{ fontSize: 13, color: '#64748b', marginTop: 6, fontWeight: 600 }}>
            ใบเบิกนี้อาจถูกลบไปแล้ว หรือลิงก์ไม่ถูกต้อง
          </div>
          <div style={{ marginTop: 16 }}>
            <Btn onClick={() => navigate('/')} variant="primary">🏠 กลับหน้าหลัก</Btn>
          </div>
        </div>
      )
    }

    {/* ── Repair Request Done ─────────────────────────────── */}
    if (done && request) {
      return (
        <div style={{ padding: '24px 18px', textAlign: 'center' }}>
          <CheckCircle2 size={54} style={{ color: '#10b981', margin: '0 auto 12px' }} />
          {doneWarning && (
            <div style={{ background: '#fef3c7', border: '1px solid #f59e0b', color: '#92400e', borderRadius: 12, padding: '10px 14px', fontSize: 13, fontWeight: 700, marginBottom: 12 }}>
              ⚠️ {doneWarning}
            </div>
          )}
          <div style={{ fontSize: 20, fontWeight: 900, color: '#0f172a', marginBottom: 4 }}>
            {request.status === 'COMPLETED'
              ? 'บันทึกปิดงานซ่อมเรียบร้อย'
              : request.status === 'APPROVED'
              ? 'อนุมัติและมอบหมายช่างเรียบร้อย'
              : request.status === 'REJECTED' || request.status === 'CANCELLED'
              ? 'บันทึกไม่อนุมัติ / ยกเลิกใบแจ้งซ่อมเรียบร้อย'
              : request.status === 'PENDING'
              ? 'ส่งใบแจ้งซ่อมเข้าสู่ระบบเรียบร้อย'
              : 'บันทึกสถานะค้างติดตามต่อเรียบร้อย'}
          </div>
          <div style={{ fontSize: 13, color: '#64748b', marginBottom: 14, fontWeight: 600 }}>
            {request.status === 'REJECTED' || request.status === 'CANCELLED'
              ? 'บันทึกสถานะใบแจ้งซ่อมเข้าสู่ระบบเรียบร้อยแล้ว'
              : 'แจ้งเตือนเข้า Telegram & LINE เรียบร้อยแล้ว'}
          </div>
          <StatusView request={request} cylinder={cylinder} machine={machine} onOpenPdf={() => setPdfItem(request)} />
          <div style={{ marginTop: 16, display: 'flex', gap: 10 }}>
            <Btn onClick={() => navigate('/repair-requests')} variant="primary">
              📋 ดูรายการแจ้งซ่อมทั้งหมด
            </Btn>
            <Btn onClick={() => navigate('/')} variant="outline">
              🏠 กลับหน้าหลัก
            </Btn>
          </div>
        </div>
      )
    }

    if (step === 'approve' && request) return <StepApprove request={request} cylinder={cylinder} machine={machine} publicLinkMode={isPublicRepair} publicTechnicians={publicTechnicians} onUpdated={handleDone} />
    if ((step === 'complete' || step === 'repair') && request) {
      return (
        <StepComplete
          request={request}
          cylinder={cylinder}
          machine={machine}
          publicLinkMode={isPublicRepair}
          onUpdated={handleDone}
          onRequestChange={(upd) => setRequest(upd ? normalizeRepairRecord(upd) : null)}
        />
      )
    }
    if ((step === 'view' || reqId) && request) return <StatusView request={request} cylinder={cylinder} machine={machine} onOpenPdf={() => setPdfItem(request)} />

    {/* M6 Fix: If reqId was given but request is null, show error instead of blank form */}
    if (reqId && !request && !loading) {
      if (authMissing) return <SessionRequiredScreen navigate={navigate} />
      return (
        <div style={{ padding: '40px 20px', textAlign: 'center' }}>
          <XCircle size={52} style={{ color: '#ef4444', margin: '0 auto 12px' }} />
          <div style={{ fontSize: 18, fontWeight: 900, color: '#0f172a' }}>❌ ไม่พบข้อมูลใบแจ้งซ่อม</div>
          <div style={{ fontSize: 13, color: '#64748b', marginTop: 6, fontWeight: 600 }}>
            ใบแจ้งซ่อมนี้อาจถูกลบไปแล้ว หรือลิงก์หมดอายุ
          </div>
          <div style={{ marginTop: 16 }}>
            <Btn onClick={() => navigate('/')} variant="primary">🏠 กลับหน้าหลัก</Btn>
          </div>
        </div>
      )
    }

    {/* ── Initial Scan Entry Point ─────────────────────────────── */}
    if (!activeAction && !reqId && !step && !needleReqId) {
      return (
        <ActionChoiceModal
          cylinder={cylinder}
          machine={machine}
          serial={serial}
          onSelectAction={(act) => setActiveAction(act)}
          onCancel={() => navigate('/')}
        />
      )
    }

    if (activeAction === 'spare_needle') {
      return (
        <StepSpareNeedleRequest
          cylinder={cylinder}
          machine={machine}
          serial={serial}
          onSubmitted={markNeedleDone}
          onBack={() => setActiveAction(null)}
        />
      )
    }

    return (
      <StepReport
        serial={serial}
        cylinder={cylinder}
        machine={machine}
        onSubmitted={handleDone}
        onBack={() => setActiveAction(null)}
      />
    )
  }


  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'linear-gradient(180deg, #0f172a 0%, #1e293b 40%, #0f172a 100%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: '16px 12px 36px',
        boxSizing: 'border-box',
      }}
    >
      <style>{`
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        input, select, textarea { font-family: inherit; }
        input:focus, select:focus, textarea:focus { border-color: #2563eb !important; box-shadow: 0 0 0 3px rgba(37,99,235,0.2) !important; }
        ${REPAIR_STEP_ANIM_CSS}
      `}</style>

      {/* Top Mobile App Bar */}
      <div
        style={{
          width: '100%',
          maxWidth: 860,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 16,
          padding: '0 4px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <img src={gemmaLogo} alt="Gemma" style={{ width: 36, height: 36, borderRadius: 10, boxShadow: '0 2px 8px rgba(0,0,0,0.3)' }} />
          <div>
            <div style={{ fontSize: 14, fontWeight: 900, color: '#ffffff', letterSpacing: '-0.02em' }}>TextileOps CMMS</div>
            <div style={{ fontSize: 10, color: '#94a3b8', fontWeight: 600 }}>Gemma Knits Maintenance Platform</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('/')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: '6px 12px',
            borderRadius: 10,
            background: 'rgba(255,255,255,0.12)',
            color: '#ffffff',
            fontSize: 12,
            fontWeight: 700,
            border: '1px solid rgba(255,255,255,0.2)',
            cursor: 'pointer',
          }}
        >
          <span>หน้าหลัก</span>
          <ExternalLink size={12} />
        </button>
      </div>

      {/* Card Container */}
      <Card style={{ maxWidth: 860, width: '100%' }}>
        <div
          key={getRepairViewKey({
            needleReqId,
            step,
            reqId,
            activeAction,
            done,
          })}
          className="repair-step-enter"
        >
          {renderContent()}
        </div>
      </Card>

      {/* Footer info */}
      <div style={{ marginTop: 24, fontSize: 11, color: '#64748b', textAlign: 'center', fontWeight: 600 }}>
        TextileOps Maintenance Management System · Gemma Knits
      </div>

      {/* ── PDF PREVIEW MODAL ────────────────────────────────────── */}
      {pdfItem && (
        <PdfPreviewModal
          open={!!pdfItem}
          onClose={() => setPdfItem(null)}
          {...generateRepairRequestPdfProps(pdfItem)}
        />
      )}
    </div>
  )
}
