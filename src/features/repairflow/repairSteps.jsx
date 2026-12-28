import { useState, useEffect, useMemo, useRef } from 'react'
import { StepReportProblem } from './stepReportProblem.jsx'
import { validateStepReportInput, buildStepReportPayload } from './stepReportPayload.js'
import { StepReportTypeSelector } from './stepReportTypeSelector.jsx'
import { DEFAULT_REPAIR_ISSUE_OPTIONS, loadRepairIssueOptions } from './repairIssueOptions.js'
import { isActiveTechnician } from '../workorders/workOrderNormalize.js'
import { getStepCompleteGate } from './stepCompleteStatus.jsx'
import { submitPublicAction } from '../../utils/publicActionClient'
import { StepCompleteParts } from './stepCompleteParts.jsx'
import { StepCompleteDuration } from './stepCompleteDuration.jsx'
import { loadTelegramSettingsDB } from '../../utils/telegram'
import {
  createRepairRequest,
  completeRepairRequest,
  approveRepairRequest,
  updateRepairRequest,
  isWorkOrderLinkedToRepair,
  syncRepairWorkOrderRecord,
  isRepairWorkOrderSyncFailure,
  writeSyncedWorkOrder,
  encodeRepairProblemDescription,
  buildRepairProblemDescriptionMeta,
  buildMonthlyRequestNo,
  buildRepairWorkOrderPayload,
  appendStatusHistoryEntry,
  createClientEntryId,
  parseLogsArray,
  parseStatusHistory,
} from '../../modules/repair'
import {
  TechnicianAPI,
  SparePartAPI,
  WorkOrderAPI,
  RepairRequestAPI,
  calculateDuration,
} from '../../api/entities'
import { isItemInText, toggleItemInText } from '../../utils/textToggle'
import { WORK_ORDER_STATUS_OPTIONS } from '../workorders/workOrderNormalize.js'
import { canUserCompleteJob, getCompletionPermissionNotice, isPrivilegedStaff } from '../workorders/workOrderPermissions.js'
import { closeActiveInterruptionsAt, getJobInterruptions } from '../workorders/workOrderInterruptions.js'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../components/ui/Toast'
import { buildTechnicianAvailabilityMap } from '../workorders/workOrderTechAvailability.js'
import { buildKiHistoryIndex, evaluateKiIntegrity, resolveKiAutofillUpdate } from '../workorders/kiHistoryLookup.js'
import {
  CheckCircle,
  ChevronRight,
  ExternalLink,
  CheckCircle2,
  MapPin,
  Cpu,
  Send,
  ArrowLeft,
  Loader,
} from 'lucide-react'

export const COMMON_ISSUES = [
  'เข็มหัก',
  'เส้นเข็ม',
  'ผ้าแตก / มีรู',
  'น้ำมันหยด',
  'เครื่องมีเสียงดัง',
  'ผ้าลาย',
  'ยางพลิก',
  'ยางขาดบ่อย',
  'ด้ายขาดบ่อย',
  'ปมฝุ่น',
  'ปมตัวหนอน',
]

export const COMMON_SOLUTIONS = [
  'เปลี่ยนเข็มใหม่ตามเบอร์ที่กำหนด',
  'ขัดแต่งร่องเข็มและทำความสะอาด',
  'ตั้งศูนย์กระบอกสูบและปรับระยะ',
  'เปลี่ยนสายพานและตั้งตึง',
  'หยอดน้ำมันหล่อลื่นและตรวจเช็คระบบ',
  'ทำความสะอาดชุดส่งด้าย',
]

// A-17: preserve local closed logs and append interruption logs added on another device.
function mergeInterruptionLogs(localClosed = [], liveInterruptions = []) {
  const merged = []
  const byKey = new Map()
  const keyOf = (log) => {
    const key = log?.id ?? log?.log_id ?? log?.logId
    return key !== undefined && key !== null && String(key).trim() !== '' ? String(key) : null
  }
  const endTimeOf = (log) => {
    const raw = log?.end_time || log?.EndTime
    const ms = raw ? Date.parse(raw) : NaN
    return Number.isFinite(ms) ? ms : null
  }
  for (const source of [localClosed, liveInterruptions]) {
    for (const log of Array.isArray(source) ? source : []) {
      const key = keyOf(log)
      if (!key) {
        merged.push(log)
        continue
      }
      const existing = byKey.get(key)
      if (!existing) {
        byKey.set(key, log)
        merged.push(log)
        continue
      }
      // Same id on two devices: keep the real stopped interval instead of the
      // later submit-time copy, otherwise a concurrent stop inflates duration.
      const existingEnd = endTimeOf(existing)
      const nextEnd = endTimeOf(log)
      if (nextEnd !== null && (existingEnd === null || nextEnd < existingEnd)) {
        byKey.set(key, log)
        const index = merged.indexOf(existing)
        if (index >= 0) merged[index] = log
      }
    }
  }
  return merged
}

export function Btn({ onClick, disabled, loading, children, variant = 'primary', style, className = '' }) {
  const styles = {
    primary: {
      background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
      color: '#ffffff',
      border: 'none',
      boxShadow: '0 4px 14px rgba(37,99,235,0.35)',
    },
    success: {
      background: 'linear-gradient(135deg, #10b981, #059669)',
      color: '#ffffff',
      border: 'none',
      boxShadow: '0 4px 14px rgba(16,185,129,0.35)',
    },
    danger: {
      background: 'linear-gradient(135deg, #ef4444, #dc2626)',
      color: '#ffffff',
      border: 'none',
      boxShadow: '0 4px 14px rgba(239,68,68,0.3)',
    },
    outline: {
      background: '#ffffff',
      color: '#334155',
      border: '1.5px solid #cbd5e1',
      boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
    },
    amber: {
      background: 'linear-gradient(135deg, #f59e0b, #d97706)',
      color: '#ffffff',
      border: 'none',
      boxShadow: '0 4px 14px rgba(245,158,11,0.35)',
    },
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || loading}
      className={`btn-tile ${className}`.trim()}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        width: '100%',
        height: 56,
        minHeight: 56,
        maxHeight: 56,
        padding: '0 16px',
        borderRadius: 12,
        fontSize: 15,
        fontWeight: 800,
        lineHeight: 1.2,
        cursor: disabled || loading ? 'not-allowed' : 'pointer',
        opacity: disabled || loading ? 0.65 : 1,
        transition: 'all 180ms ease',
        touchAction: 'manipulation',
        boxSizing: 'border-box',
        ...styles[variant],
        ...style,
      }}
    >
      {loading && <Loader size={18} style={{ animation: 'spin 1s linear infinite' }} />}
      {typeof children === 'string' ? <span className="btn-tile-text">{children}</span> : children}
    </button>
  )
}

export function PriorityBadge({ priority }) {
  if (!priority) return null
  const pMap = {
    'ด่วนที่สุด': { label: '🔴 ด่วนที่สุด (หยุดผลิต)', bg: '#fef2f2', color: '#ef4444', border: '#fca5a5' },
    'ด่วน':       { label: '🟡 ด่วน', bg: '#fffbeb', color: '#d97706', border: '#fde68a' },
    'ปกติ':       { label: '🟢 ปกติ', bg: '#ecfdf5', color: '#059669', border: '#a7f3d0' },
  }
  const cfg = pMap[priority] || { label: priority, bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' }
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '3px 8px',
        borderRadius: 8,
        fontSize: 12,
        fontWeight: 800,
        background: cfg.bg,
        color: cfg.color,
        border: `1px solid ${cfg.border}`,
      }}
    >
      {cfg.label}
    </span>
  )
}

export function FieldRow({ label, value, highlight, mono, full }) {
  if (value === null || value === undefined || value === '') return null
  return (
    <div
      style={{
        display: full ? 'block' : 'flex',
        justifyContent: 'space-between',
        alignItems: full ? 'flex-start' : 'center',
        gap: 8,
        padding: '9px 0',
        borderBottom: '1px solid #f1f5f9',
      }}
    >
      <span style={{ fontSize: 12, fontWeight: 700, color: '#64748b', flexShrink: 0, display: 'block', marginBottom: full ? 4 : 0 }}>
        {label}
      </span>
      <span
        style={{
          fontSize: 13,
          fontWeight: highlight ? 900 : 700,
          color: highlight ? '#2563eb' : '#0f172a',
          textAlign: full ? 'left' : 'right',
          wordBreak: 'break-word',
          fontFamily: mono ? 'monospace' : 'inherit',
          display: 'block',
        }}
      >
        {value}
      </span>
    </div>
  )
}

/* ── Mobile Steps Progress Header ────────────────────────────────────────── */
export function StepHeader({ activeStep, title, subtitle }) {
  const steps = [
    { num: 1, label: 'แจ้งซ่อม' },
    { num: 2, label: 'อนุมัติ & มอบหมาย' },
    { num: 3, label: 'บันทึกผล & ปิดงาน' },
  ]

  return (
    <div style={{ padding: '18px 20px', borderBottom: '1px solid #f1f5f9', background: '#f8fafc' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        {steps.map((s, i) => {
          const isActive = s.num === activeStep
          const isDone = s.num < activeStep
          return (
            <div key={s.num} style={{ display: 'flex', alignItems: 'center', flex: i < steps.length - 1 ? 1 : 'none' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: '50%',
                    fontSize: 12,
                    fontWeight: 900,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: isDone ? '#10b981' : isActive ? '#2563eb' : '#e2e8f0',
                    color: isDone || isActive ? '#ffffff' : '#64748b',
                    boxShadow: isActive ? '0 2px 8px rgba(37,99,235,0.35)' : 'none',
                    transition: 'all 200ms ease',
                  }}
                >
                  {isDone ? '✓' : s.num}
                </div>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: isActive ? 900 : 700,
                    color: isActive ? '#1d4ed8' : isDone ? '#059669' : '#94a3b8',
                  }}
                >
                  {s.label}
                </span>
              </div>
              {i < steps.length - 1 && (
                <div
                  style={{
                    flex: 1,
                    height: 3,
                    borderRadius: 2,
                    background: isDone ? '#10b981' : '#e2e8f0',
                    margin: '0 8px',
                  }}
                />
              )}
            </div>
          )
        })}
      </div>
      <div>
        <h2 style={{ fontSize: 18, fontWeight: 900, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
          {title}
        </h2>
        {subtitle && <p style={{ fontSize: 12, color: '#64748b', margin: '3px 0 0', fontWeight: 600 }}>{subtitle}</p>}
      </div>
    </div>
  )
}

/* ── Step 1: Report (แจ้งซ่อม) ────────────────────────────────────────────── */
export function StepReport({ serial, cylinder, machine, onSubmitted, onBack }) {
  const toast = useToast()
  const [design, setDesign] = useState(cylinder?.Design || '')
  const [ki, setKi] = useState(cylinder?.KI !== undefined && cylinder?.KI !== null ? String(cylinder.KI) : '')
  const [rollNo, setRollNo] = useState('')
  const [problem, setProblem] = useState('')
  const [urgency, setUrgency] = useState('ปกติ')
  const [problemCause, setProblemCause] = useState('')
  const [reporter, setReporter] = useState('')
  const [repairType, setRepairType] = useState('EASY') // 'EASY' | 'COMPLEX'
  const [techList, setTechList] = useState([])
  const [assignedTech, setAssignedTech] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [configuredIssues, setConfiguredIssues] = useState(DEFAULT_REPAIR_ISSUE_OPTIONS)
  const [historyJobs, setHistoryJobs] = useState([])
  const [historyRepairs, setHistoryRepairs] = useState([])
  const [overrideMc, setOverrideMc] = useState('')
  const [pendingKiConfirm, setPendingKiConfirm] = useState(false)
  const submitReportLockRef = useRef(false)
  const lastAutoRef = useRef({ mc: '', design: '' })

  const baseQrMc = String(cylinder?.NewMC || machine?.Mc || '').trim()
  const effectiveMc = overrideMc || baseQrMc

  const kiHistoryIndex = useMemo(
    () => buildKiHistoryIndex(historyJobs, historyRepairs),
    [historyJobs, historyRepairs]
  )
  const kiIntegrity = useMemo(
    () => evaluateKiIntegrity({ index: kiHistoryIndex, ki, currentMc: effectiveMc, currentDesign: design }),
    [kiHistoryIndex, ki, effectiveMc, design]
  )

  const handleKiChange = (nextVal) => {
    setKi(nextVal)
    setPendingKiConfirm(false)
    const res = resolveKiAutofillUpdate({
      index: kiHistoryIndex,
      nextKi: nextVal,
      currentMc: effectiveMc,
      currentDesign: design,
      lastAutoMc: lastAutoRef.current.mc,
      lastAutoDesign: lastAutoRef.current.design,
    })
    lastAutoRef.current = { mc: res.nextLastAutoMc, design: res.nextLastAutoDesign }
    if (!baseQrMc || overrideMc) {
      const nextOverride = res.nextMc === baseQrMc ? '' : res.nextMc
      if (nextOverride !== overrideMc) setOverrideMc(nextOverride)
    }
    if (res.nextDesign !== design) setDesign(res.nextDesign)
  }

  const handleSelectKiPair = ({ mc, design: pickedDesign }) => {
    if (mc !== undefined) {
      setOverrideMc(mc === baseQrMc ? '' : mc)
    }
    if (pickedDesign !== undefined) {
      setDesign(pickedDesign)
    }
    lastAutoRef.current = { mc: mc || '', design: pickedDesign || '' }
    setPendingKiConfirm(false)
  }

  useEffect(() => {
    let active = true
    loadRepairIssueOptions()
      .then((opts) => {
        if (active && opts) setConfiguredIssues(opts)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (cylinder?.Design && !design) setDesign(cylinder.Design)
    if (cylinder?.KI && !ki) setKi(String(cylinder.KI))
  }, [cylinder?.Design, cylinder?.KI])

  useEffect(() => {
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
      setHistoryJobs(allJobs)
      setHistoryRepairs(allRepairs)

      const availMap = buildTechnicianAvailabilityMap({
        technicians: [...tgTechs, ...regTechs],
        allJobs,
        repairRequests: allRepairs,
      })

      const names = new Set()
      const merged = []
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
      setTechList(merged)
    })
  }, [])

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setTimeout(() => setCooldown((seconds) => Math.max(0, seconds - 1)), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  const submit = async ({ bypassKiConfirm = false } = {}) => {
    if (saving || submitReportLockRef.current || cooldown > 0) return
    const validationError = validateStepReportInput({ problem, reporter, repairType, assignedTech, ki, rollNo })
    if (validationError) return setError(validationError)
    if (!bypassKiConfirm && kiIntegrity.hasAlert && !pendingKiConfirm) {
      setPendingKiConfirm(true)
      return
    }
    submitReportLockRef.current = true
    setPendingKiConfirm(false)
    setSaving(true)
    setError('')
    try {
      const initialStatus = repairType === 'EASY' ? 'APPROVED' : 'PENDING'
      const initialHistory = appendStatusHistoryEntry([], initialStatus, {
        nowIso: new Date().toISOString(),
        techNames: repairType === 'EASY' ? assignedTech.trim() : '',
      })
      const encodedProblem = encodeRepairProblemDescription(problem.trim(), {
        Design: design.trim(),
        KI: ki.trim(),
        roll_no: rollNo.trim(),
        priority: urgency,
        repair_type: repairType,
        status_history: initialHistory,
      })

      // Monthly running number, same pattern as existing records (RR202609-0056)
      let requestNo = null
      try {
        const existing = await RepairRequestAPI.list()
        requestNo = buildMonthlyRequestNo(existing)
      } catch (e) {
        console.warn('Repair request_no generation warning:', e)
      }

      const insertPayload = buildStepReportPayload({
        requestNo,
        serial,
        cylinder,
        machine,
        machineMc: effectiveMc,
        design,
        ki,
        rollNo,
        encodedProblem,
        urgency,
        reporter,
        repairType,
        assignedTech,
      })
      const effectiveCylinder =
        cylinder || machine || overrideMc
          ? {
              ...(cylinder || {}),
              NewMC: effectiveMc || cylinder?.NewMC || machine?.Mc,
              Location: cylinder?.Location || machine?.Location,
            }
          : cylinder
      const { data, requestNoReplaced, requestedRequestNo } = await createRepairRequest(insertPayload, { cylinder: effectiveCylinder })
      if (requestNoReplaced) {
        toast.info(
          'ระบบเปลี่ยนเลขที่ใบแจ้งซ่อม',
          `เลขที่ ${requestedRequestNo} ถูกใช้แล้ว จึงออกเลขใหม่ ${data?.request_no || ''} ให้อัตโนมัติ`
        )
      }

      onSubmitted(data)
    } catch (e) {
      setError(e.message)
      if (e.status === 429 && Number(e.retryAfter) > 0) {
        setCooldown(Number(e.retryAfter))
      }
    } finally {
      submitReportLockRef.current = false
      setSaving(false)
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
    transition: 'all 150ms ease',
  }

  return (
    <div>
      {onBack && (
        <div style={{ padding: '14px 18px 0' }}>
          <button
            type="button"
            onClick={onBack}
            style={{
              background: 'none',
              border: 'none',
              color: '#64748b',
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <ArrowLeft size={16} /> เปลี่ยนเมนู (แจ้งซ่อม / เบิกเข็ม Spare)
          </button>
        </div>
      )}
      <StepHeader
        activeStep={1}
        title="📝 ใบแจ้งซ่อมเครื่องจักร / กระบอกเข็ม"
        subtitle={
          repairType === 'EASY'
            ? '⚡ งานทั่วไป (เลือกช่างตรง): ระบบอนุมัติอัตโนมัติ แจ้งเตือนเข้าช่างทันที ไม่ต้องรอหัวหน้าอนุมัติ'
            : '🛡️ งานยาก/งานซ่อมใหญ่: ส่งแจ้งเตือนหาหัวหน้าช่างเพื่อพิจารณาอนุมัติและมอบหมายช่าง'
        }
      />

      <div style={{ padding: '20px 18px', display: 'flex', flexDirection: 'column', gap: 16 }}>

        <StepReportTypeSelector
          repairType={repairType}
          setRepairType={setRepairType}
          techList={techList}
          assignedTech={assignedTech}
          setAssignedTech={setAssignedTech}
          inputStyle={inputStyle}
          machineMc={effectiveMc}
        />

        
        {/* 2-Column Responsive Grid Layout: ซ้าย = ข้อมูลเครื่อง & งานผลิต & ผู้แจ้ง, ขวา = รายละเอียดปัญหา & อาการเสีย */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, alignItems: 'start' }}>
          
          {/* 👈 ฝั่งซ้าย: ข้อมูลเครื่องจักร, ข้อมูลงานผลิต, ผู้แจ้งซ่อม */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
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
                🎯 เครื่องจักรและกระบอกเข็มเป้าหมาย (Target Asset)
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 900, color: '#ffffff' }}>
                  <Cpu size={16} style={{ color: '#60a5fa' }} />
                  <span>M/C: <span style={{ color: '#93c5fd' }}>{effectiveMc || '-'}</span></span>
                  {overrideMc && (
                    <span style={{ fontSize: 10, padding: '2px 7px', borderRadius: 6, background: 'rgba(245,158,11,0.22)', color: '#fde68a', fontWeight: 800 }}>
                      ปรับจาก KI
                    </span>
                  )}
                  {overrideMc && baseQrMc && (
                    <button
                      type="button"
                      onClick={() => { setOverrideMc(''); setPendingKiConfirm(false) }}
                      style={{
                        fontSize: 10,
                        padding: '2px 8px',
                        borderRadius: 6,
                        border: '1px solid rgba(148,163,184,0.45)',
                        background: 'rgba(255,255,255,0.1)',
                        color: '#e2e8f0',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      คืนค่า QR ({baseQrMc})
                    </button>
                  )}
                </div>
                <span style={{ color: '#475569' }}>|</span>
                <div style={{ fontSize: 14, fontWeight: 900, color: '#ffffff' }}>
                  ซีเรียล: <span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>{serial || cylinder?.Serial_NOW || machine?.Serial_NEW || '-'}</span>
                </div>
                {(cylinder?.Location || machine?.Location) && (
                  <>
                    <span style={{ color: '#475569' }}>|</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#cbd5e1', fontWeight: 700 }}>
                      <MapPin size={13} style={{ color: '#f87171' }} /> {cylinder?.Location || machine?.Location}
                    </div>
                  </>
                )}
                {(cylinder?.Standard || machine?.Type) && (
                  <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 6, background: 'rgba(255,255,255,0.12)', color: '#e2e8f0', fontWeight: 700 }}>
                    {cylinder?.Standard || machine?.Type}
                  </span>
                )}
                {!cylinder && !machine && serial && (
                  <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 6, background: 'rgba(245,158,11,0.2)', color: '#fcd34d', fontWeight: 700 }}>
                    ⚠️ ไม่พบข้อมูลเครื่องในระบบ - กรุณาแจ้งชื่อเครื่องกับช่างเพิ่มเติม
                  </span>
                )}
              </div>
            </div>

            {/* 🌟 ส่วนที่ 2: ข้อมูลงานผลิต (Design / KI / เลขม้วน) 🌟 */}
            <div
              style={{
                background: 'linear-gradient(135deg, #eff6ff 0%, #f0fdf4 100%)',
                borderRadius: 18,
                padding: '16px',
                border: '2px solid #3b82f6',
                boxShadow: '0 4px 16px rgba(59,130,246,0.12)',
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 13, fontWeight: 900, color: '#1d4ed8', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span>📋 ข้อมูลงานผลิต (Production Info)</span>
                </span>
                <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 20, background: '#dbeafe', color: '#1e40af' }}>
                  สำคัญ
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {/* Design Field (Input Only) */}
                <div>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 800, color: '#1e293b', marginBottom: 5 }}>
                    🎨 Design (ลายผ้า)
                  </label>
                  <input
                    type="text"
                    value={design}
                    onChange={(e) => { setDesign(e.target.value); setPendingKiConfirm(false) }}
                    placeholder="กรอกชื่อลายผ้า / Design..."
                    style={inputStyle}
                  />
                </div>

                {/* KI & Roll No in 2 Columns */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 13, fontWeight: 800, color: '#1e293b', marginBottom: 5 }}>
                      🧾 KI (ตัวเลข)
                    </label>
                    <input
                      type="number"
                      min="0"
                      inputMode="numeric"
                      value={ki}
                      onChange={(e) => handleKiChange(e.target.value)}
                      placeholder="เช่น 12345"
                      style={{ ...inputStyle, fontFamily: 'monospace', fontWeight: 800 }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: 13, fontWeight: 800, color: '#1e293b', marginBottom: 5 }}>
                      📦 เลขม้วน (ตัวเลข)
                    </label>
                    <input
                      type="number"
                      min="0"
                      inputMode="numeric"
                      value={rollNo}
                      onChange={(e) => setRollNo(e.target.value)}
                      placeholder="เช่น 12"
                      style={{ ...inputStyle, fontFamily: 'monospace', fontWeight: 800 }}
                    />
                  </div>
                </div>

                {kiIntegrity.status === 'MATCHED' && !kiIntegrity.hasAlert && (
                  <div
                    role="status"
                    style={{
                      padding: '8px 10px',
                      borderRadius: 10,
                      background: '#ecfdf5',
                      border: '1px solid #a7f3d0',
                      color: '#065f46',
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    ✓ พบข้อมูลหลักของ KI {kiIntegrity.matched?.kiKey}: {[kiIntegrity.primaryMc ? `เครื่อง ${kiIntegrity.primaryMc}` : '', kiIntegrity.primaryDesign ? `Design ${kiIntegrity.primaryDesign}` : ''].filter(Boolean).join(' · ')}
                  </div>
                )}

                {kiIntegrity.hasAlert && (
                  <div
                    role="alert"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 12,
                      background: '#fef2f2',
                      border: '1.5px solid #fca5a5',
                      color: '#991b1b',
                      fontSize: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ fontWeight: 900 }}>⚠️ {kiIntegrity.alertTitle}</div>
                    <div style={{ fontSize: 11.5, lineHeight: 1.4 }}>{kiIntegrity.alertDetails}</div>
                    <div style={{ fontSize: 11, color: '#b91c1c' }}>{kiIntegrity.possibleCauses}</div>

                    {kiIntegrity.hasHistoricalConflict && Array.isArray(kiIntegrity.variants) && kiIntegrity.variants.length > 0 ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                        {kiIntegrity.variants.map((v, idx) => (
                          <button
                            key={`${v.normMc}-${v.normDesign}-${idx}`}
                            type="button"
                            onClick={() => handleSelectKiPair({ mc: v.mc, design: v.design })}
                            style={{
                              padding: '5px 10px',
                              borderRadius: 8,
                              border: '1px solid #f87171',
                              background: '#ffffff',
                              color: '#991b1b',
                              fontSize: 11,
                              fontWeight: 800,
                              cursor: 'pointer',
                            }}
                          >
                            ใช้ {v.mc || '-'} · {v.design || '-'}
                          </button>
                        ))}
                      </div>
                    ) : (
                      (kiIntegrity.primaryMc || kiIntegrity.primaryDesign) && (
                        <div>
                          <button
                            type="button"
                            onClick={() => handleSelectKiPair({ mc: kiIntegrity.primaryMc, design: kiIntegrity.primaryDesign })}
                            style={{
                              padding: '6px 10px',
                              borderRadius: 8,
                              border: '1px solid #f87171',
                              background: '#ffffff',
                              color: '#991b1b',
                              fontSize: 11.5,
                              fontWeight: 800,
                              cursor: 'pointer',
                            }}
                          >
                            ใช้เครื่อง &amp; Design ตาม KI ({kiIntegrity.primaryMc || '-'} · {kiIntegrity.primaryDesign || '-'})
                          </button>
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Reporter Name */}
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 800, color: '#1e293b', marginBottom: 5 }}>
                👤 ชื่อผู้แจ้งซ่อม (Reporter) *
              </label>
              <input
                type="text"
                value={reporter}
                onChange={(e) => setReporter(e.target.value)}
                placeholder="พิมพ์ชื่อ-นามสกุล หรือชื่อเล่นผู้แจ้ง..."
                style={inputStyle}
              />
            </div>
          </div>

          {/* 👉 ฝั่งขวา: ปัญหาและรายละเอียดอาการเสีย (Problem & Issue Details) */}
          <StepReportProblem
            problem={problem}
            setProblem={setProblem}
            urgency={urgency}
            setUrgency={setUrgency}
            error={error}
            saving={saving}
            submit={submit}
            repairType={repairType}
            configuredIssues={configuredIssues}
            COMMON_ISSUES={COMMON_ISSUES}
            inputStyle={inputStyle}
            cooldown={cooldown}
            kiConfirmPanel={
              pendingKiConfirm && kiIntegrity.hasAlert ? (
                <div
                  role="alertdialog"
                  aria-label="ยืนยันการส่งใบแจ้งซ่อมที่มีข้อมูลขัดแย้ง"
                  style={{
                    padding: '12px 14px',
                    borderRadius: 12,
                    background: '#fffbeb',
                    border: '2px solid #f59e0b',
                    color: '#78350f',
                    fontSize: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ fontWeight: 900 }}>
                    ⚠️ ข้อมูลเครื่องหรือ Design ไม่ตรงกับประวัติ KI {kiIntegrity.matched?.displayKi || ki}
                  </div>
                  <div style={{ fontSize: 11.5 }}>
                    กรุณาตรวจสอบว่าไม่ได้สแกน QR ผิดเครื่อง หรือพิมพ์ KI / Design ผิดก่อนยืนยันส่ง
                  </div>
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      onClick={() => setPendingKiConfirm(false)}
                      disabled={saving}
                      style={{
                        padding: '7px 12px',
                        borderRadius: 8,
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        color: '#334155',
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      กลับไปแก้ไข
                    </button>
                    <button
                      type="button"
                      onClick={() => submit({ bypassKiConfirm: true })}
                      disabled={saving}
                      style={{
                        padding: '7px 12px',
                        borderRadius: 8,
                        border: 'none',
                        background: '#d97706',
                        color: '#ffffff',
                        fontSize: 12,
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      {saving ? 'กำลังส่ง...' : 'ยืนยันส่งต่อ'}
                    </button>
                  </div>
                </div>
              ) : null
            }
          />


        </div>


      </div>
    </div>
  )
}

/* ── Step 3: Complete (บันทึกผลงานช่าง & ปิดงาน) ──────────────────────────── */
export function StepComplete({ request, cylinder, machine, onUpdated, onRequestChange, currentUser = null, publicLinkMode = false }) {
  const toast = useToast()
  const auth = typeof useAuth === 'function' ? useAuth() : null
  const activeUser = currentUser || auth?.user || null
  const isPublicLink = Boolean(publicLinkMode && !activeUser)
  const canComplete = currentUser
    ? canUserCompleteJob(request, currentUser)
    : auth
      ? (auth.user ? canUserCompleteJob(request, auth.user) : isPublicLink)
      : true
  const permissionNotice = activeUser ? getCompletionPermissionNotice(request, activeUser) : ''
  const fallbackMc = request.machine_mc || cylinder?.NewMC || machine?.Mc || null
  const fallbackSerial = request.cylinder_serial || cylinder?.Serial_NOW || machine?.Serial_NEW || null
  const fallbackLocation = request.cylinder_location || cylinder?.Location || machine?.Location || null
  const fallbackStandard = request.cylinder_standard || cylinder?.Standard || null
  const [details, setDetails] = useState(request.repair_details || '')
  const [tech, setTech] = useState(request.technician_name || '')
  const [saving, setSaving] = useState(false)
  const submitLockRef = useRef(false)
  const [error, setError] = useState('')
  const [approveError, setApproveError] = useState('')
  // Closing outcome chosen by the tech before confirming: a machine that
  // still needs a test run stays pending as WAITING_DYE_TEST instead of
  // vanishing into COMPLETED.
  const [closingStatus, setClosingStatus] = useState('COMPLETED')

  const reportLinkedWoSyncFailure = (errLike) => {
    const detail = errLike?.message || 'กรุณาตรวจสอบใบสั่งงานที่เชื่อมโยง'
    setError(`ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ: ${detail}`)
    // The completion step may be replaced by the done screen immediately after
    // onUpdated; a toast keeps the warning visible after that transition.
    toast.warning('ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ', detail)
  }

  // 📦 Hybrid Spare Part Selector State
  const [catalogParts, setCatalogParts] = useState([])
  const [selectedPartId, setSelectedPartId] = useState('')
  const [partQty, setPartQty] = useState(1)
  const [selectedPartsList, setSelectedPartsList] = useState([])
  const [customPartsText, setCustomPartsText] = useState(request.parts_used || '')
  const [loadingParts, setLoadingParts] = useState(false)

  // ⏸️ Interruption / Lost Time State for Repair Completion
  const [interruptionLogs, setInterruptionLogs] = useState(() => {
    let raw = request.interruption_logs || request.Interruption_Logs || []
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw) } catch { raw = [] }
    }
    return Array.isArray(raw) ? raw : []
  })
  const [intTaskName, setIntTaskName] = useState('')
  const [intMins, setIntMins] = useState('')
  const [showIntSection, setShowIntSection] = useState(false)

  const startTimeStr = request.approved_at || request.created_at || new Date().toISOString()
  const durationRes = calculateDuration(startTimeStr, new Date().toISOString(), interruptionLogs)

  useEffect(() => {
    let active = true
    const loadParts = async () => {
      setLoadingParts(true)
      try {
        const list = await SparePartAPI.list()
        if (active && Array.isArray(list)) {
          setCatalogParts(list)
        }
      } catch (e) {
        console.warn('Failed to load spare parts for repair closure:', e)
      }
      if (active) setLoadingParts(false)
    }
    loadParts()
    return () => {
      active = false
    }
  }, [])

  const [approving, setApproving] = useState(false)
  const autoAcceptedRef = useRef(null)
  const canApproveRepair = activeUser ? isPrivilegedStaff(activeUser) : false

  useEffect(() => {
    const reqId = request?.id
    const reqNo = request?.request_no
    if (!reqId && !reqNo) return
    let active = true
    const loadWoInterruptions = async () => {
      try {
        if (typeof WorkOrderAPI.list !== 'function') return
        const wos = await WorkOrderAPI.list()
        const linked = (Array.isArray(wos) ? wos : []).find(
          (w) => isWorkOrderLinkedToRepair(w, { reqNo, reqId })
        )
        if (!active || !linked) return
        const woLogs = getJobInterruptions(linked)
        if (woLogs.length > 0) {
          setInterruptionLogs((prev) => {
            if (!Array.isArray(prev) || prev.length === 0) return woLogs
            const seen = new Set(prev.map((i) => i?.id).filter(Boolean))
            return [...prev, ...woLogs.filter((i) => i && (!i.id || !seen.has(i.id)))]
          })
        }
      } catch {}
    }
    loadWoInterruptions()
    return () => { active = false }
  }, [request?.id, request?.request_no])

  // Auto-accept job on viewing notification link (?step=complete / ?step=repair)
  // so technicians never need an extra manual "รับงาน" click.
  useEffect(() => {
    const targetId = request?.id || request?.request_no
    if (!targetId) return
    const statusUpper = String(request?.status || '').toUpperCase()
    if (statusUpper !== 'APPROVED') return
    if (!canComplete) return
    if (autoAcceptedRef.current === targetId) return
    autoAcceptedRef.current = targetId

    let cancelled = false
    const autoAccept = async () => {
      try {
        const nowIso = new Date().toISOString()
        const techName =
          String(request.technician_name || '').trim() ||
          activeUser?.full_name ||
          activeUser?.username ||
          'ช่างประจำกะ'
        const nextHist = appendStatusHistoryEntry(parseStatusHistory(request), 'IN_PROGRESS', {
          nowIso,
          techNames: techName,
        })
        const encodedProblem = (request.raw_problem_description || request.problem_description)
          ? encodeRepairProblemDescription(request.problem_description || '', {
              ...buildRepairProblemDescriptionMeta(request),
              Design: request.Design,
              KI: request.KI,
              roll_no: request.roll_no || request.RollNo,
              priority: request.priority || 'ปกติ',
              repair_type: request.repair_type || 'COMPLEX',
              problem_cause: request.problem_cause,
              status_history: nextHist,
            })
          : undefined
        if (cancelled || submitLockRef.current) return
        const autoPayload = {
          status: 'IN_PROGRESS',
          technician_name: techName,
          ...(encodedProblem ? { problem_description: encodedProblem } : {}),
          updated_at: nowIso,
        }
        Object.defineProperty(autoPayload, '__expectedStatus', { value: 'APPROVED', enumerable: false })
        const { data } = await updateRepairRequest(targetId, autoPayload)
        if (cancelled || submitLockRef.current) return
        if (techName) {
          setTech((prev) => (String(prev || '').trim() ? prev : techName))
        }
        const nextRecord = {
          ...request,
          ...(data || {}),
          status: 'IN_PROGRESS',
          technician_name: techName,
          status_history: nextHist,
        }
        let woSyncRes
        try {
          woSyncRes = await syncRepairWorkOrderRecord(nextRecord, { workOrderApi: WorkOrderAPI, createIfMissing: false })
        } catch (syncErr) {
          console.warn('[StepComplete] Auto-accept sync warning:', syncErr)
          woSyncRes = { action: 'failed', error: syncErr }
        }
        if (!cancelled && isRepairWorkOrderSyncFailure(woSyncRes)) {
          reportLinkedWoSyncFailure(woSyncRes.error)
        }
        if (!cancelled && typeof onRequestChange === 'function') {
          onRequestChange(nextRecord)
        }
      } catch (err) {
        if (!cancelled) {
          autoAcceptedRef.current = null
        }
        console.warn('[StepComplete] Auto-accept warning:', err)
      }
    }
    autoAccept()
    return () => {
      cancelled = true
      if (autoAcceptedRef.current === targetId) {
        autoAcceptedRef.current = null
      }
    }
  }, [request?.id, request?.request_no, request?.status, canComplete])

  const handleQuickApprove = async () => {
    if (approving || !canApproveRepair) return
    setApproving(true)
    setApproveError('')
    try {
      const techName = request.technician_name || 'ช่างประจำกะ'
      const { data } = await approveRepairRequest(
        request.id || request.request_no,
        {
          status: 'APPROVED',
          technician_name: techName,
          approval_notes: '[ปลดล็อคด่วน] อนุมัติงานเพื่อเริ่มบันทึกผลการซ่อม',
          approved_by: activeUser?.full_name || activeUser?.username || 'หัวหน้างาน (ปลดล็อคด่วน)',
          approved_at: new Date().toISOString(),
        },
        { skipNotification: true, expectedStatus: 'PENDING' }
      )
      if (!String(tech || '').trim() && data?.technician_name) {
        setTech(data.technician_name)
      }
      if (typeof onRequestChange === 'function') {
        onRequestChange(data)
      } else if (onUpdated) {
        onUpdated(data)
      }
    } catch (e) {
      setApproveError(e?.message || 'อนุมัติงานไม่สำเร็จ กรุณาลองใหม่')
      console.warn('Quick approve error:', e)
    } finally {
      setApproving(false)
    }
  }

  const statusGate = getStepCompleteGate(request, handleQuickApprove, approving, canApproveRepair, approveError)
  if (statusGate) return statusGate

  const handleAddCatalogPart = () => {
    if (!selectedPartId) return
    const p = catalogParts.find((item) => String(item.id ?? item._id ?? '') === String(selectedPartId))
    if (!p) return
    const pKey = String(p.id ?? p._id ?? '')
    const qty = Math.max(1, Number(partQty) || 1)

    setSelectedPartsList((prev) => {
      const existsIdx = prev.findIndex((item) => String(item.id ?? item._id ?? '') === pKey)
      if (existsIdx >= 0) {
        const next = [...prev]
        next[existsIdx] = { ...next[existsIdx], qty: next[existsIdx].qty + qty }
        return next
      }
      return [
        ...prev,
        {
          id: p.id || p._id,
          PartNumber: p.Part_Code || p.PartNumber || p.Code || '',
          PartName: p.Part_Name_EN || p.Part_Name_TH || p.PartName || p.Name || 'อะไหล่',
          Unit: p.Unit || 'ชิ้น',
          UnitPrice: Number(p.Unit_Price ?? p.UnitPrice ?? 0),
          QuantityOnHand: Number(p.Stock_Qty ?? p.QuantityOnHand ?? p.Stock ?? 0),
          Location_Store: p.Location_Store || '',
          qty,
        },
      ]
    })
    setSelectedPartId('')
    setPartQty(1)
  }

  const handleRemovePart = (idx) => {
    setSelectedPartsList((prev) => prev.filter((_, i) => i !== idx))
  }

  const handleAddInterruption = () => {
    const name = intTaskName.trim()
    const mins = parseInt(intMins, 10)
    if (!name) return alert('กรุณาระบุชื่องานแทรก เช่น ไปขึ้นด้าย เครื่อง 12334')
    if (!mins || mins <= 0) return alert('กรุณาระบุจำนวนนาทีที่สูญเสียไป')

    const nowMs = Date.now()
    const endIso = new Date(nowMs).toISOString()
    const startIso = new Date(nowMs - mins * 60_000).toISOString()
    const newLog = {
      id: createClientEntryId('INT'),
      task_name: name,
      duration_minutes: mins,
      duration_hours: Math.round((mins / 60) * 100) / 100,
      start_time: startIso,
      end_time: endIso,
      is_active: false,
      created_at: endIso,
    }
    setInterruptionLogs((prev) => [...prev, newLog])
    setIntTaskName('')
    setIntMins('')
  }

  const handleRemoveInterruption = (id) => {
    setInterruptionLogs((prev) => prev.filter((item) => item.id !== id))
  }

  const submit = async () => {
    if (saving || submitLockRef.current) return
    if (!canComplete) return setError(permissionNotice || 'เฉพาะช่างที่ได้รับมอบหมาย, หัวหน้าช่าง หรือ Admin เท่านั้นที่มีสิทธิ์กดปิดงานซ่อมนี้')
    if (!details.trim()) return setError('กรุณาระบุรายละเอียดการซ่อม / วิธีแก้ไข')
    if (!tech.trim()) return setError('กรุณาระบุชื่อช่างผู้ปฏิบัติงาน')
    submitLockRef.current = true
    setSaving(true)
    setError('')

    // 1. Build summary of parts used
    const catalogSummary = selectedPartsList
      .map((p) => `${p.PartName}${p.PartNumber ? ` [${p.PartNumber}]` : ''} (${p.qty} ${p.Unit})`)
      .join(', ')
    const partsSummary = [catalogSummary, customPartsText.trim()].filter(Boolean).join(', ')

    // 2. Duration at submit-time with active interruption auto-closure
    const now = new Date()
    const nowIso = now.toISOString()
    const closedInterruptions = closeActiveInterruptionsAt(interruptionLogs, nowIso)
    const submitDuration = calculateDuration(startTimeStr, nowIso, closedInterruptions)
    const netHours = submitDuration.netHoursDecimal
    const grossHours = submitDuration.grossHoursDecimal
    const lostHours = submitDuration.lostHoursDecimal

    try {
      // 3. Update repair_requests in Supabase/D1 (honoring closingStatus: non-completed keeps job pending!)
      const nextHist = appendStatusHistoryEntry(parseStatusHistory(request), closingStatus, {
        nowIso,
        techNames: tech.trim(),
      })
      const encodedProblem = (request.raw_problem_description || request.problem_description)
        ? encodeRepairProblemDescription(request.problem_description || '', {
            ...buildRepairProblemDescriptionMeta(request),
            Design: request.Design,
            KI: request.KI,
            roll_no: request.roll_no || request.RollNo,
            priority: request.priority || 'ปกติ',
            repair_type: request.repair_type || 'COMPLEX',
            problem_cause: request.problem_cause,
            status_history: nextHist,
          })
        : undefined
      const isClosedStatus = closingStatus === 'COMPLETED' || closingStatus === 'CANCELLED'
      const isPrivilegedRole = isPrivilegedStaff(activeUser) || Boolean(activeUser?.is_supervisor)
      if (closingStatus === 'CANCELLED' && !isPrivilegedRole) {
        setError('เฉพาะหัวหน้าช่าง หรือ Admin เท่านั้นที่มีสิทธิ์ยกเลิกใบแจ้งซ่อม')
        setSaving(false)
        return
      }
      const targetReqId = request.id || request._id || request.request_no
      if (isPublicLink) {
        if (closingStatus !== 'COMPLETED') {
          setError('การเปลี่ยนสถานะอื่นนอกจากปิดงาน (ซ่อมเสร็จ) ต้องเข้าสู่ระบบก่อน')
          setSaving(false)
          return
        }
        const pubRes = await submitPublicAction({
          action: 'repair_complete',
          id: targetReqId,
          actorName: tech.trim(),
          repairDetails: details.trim(),
          partsUsed: partsSummary,
        })
        if (!pubRes.ok) {
          setError(pubRes.error || 'บันทึกปิดงานไม่สำเร็จ')
          setSaving(false)
          return
        }
        onUpdated(pubRes.data)
        return
      }
      const { data } = await completeRepairRequest(targetReqId, {
        status: closingStatus,
        repair_details: details.trim(),
        parts_used: partsSummary,
        completed_at: nowIso,
        completed_by: tech.trim(),
        ...(tech.trim() ? { technician_name: tech.trim() } : {}),
        interruption_logs: closedInterruptions,
        gross_duration_hours: grossHours,
        sunday_duration_hours: submitDuration.sundayHoursDecimal,
        lost_duration_hours: lostHours,
        net_working_hours: netHours,
        machine_mc: fallbackMc || request.machine_mc,
        cylinder_serial: fallbackSerial || request.cylinder_serial,
        ...(encodedProblem ? { problem_description: encodedProblem } : {}),
      }, { expectedStatus: request.status || null })

      // 4. Bidirectional WorkOrder Sync (re-read the live WO in the shared
      //    writer so daily/interruption logs added by another device survive;
      //    CAS on the live version. Create only when no synced WO is matched.)
      try {
        const fallbackCode = request.request_no || (request.id ? `REQ-${String(request.id).slice(0, 6)}` : Date.now())
        const woId = `WO-${fallbackCode}`
        const existingWOs = typeof WorkOrderAPI.list === 'function' ? await WorkOrderAPI.list() : []
        const matchedWo = (Array.isArray(existingWOs) ? existingWOs : []).find(
          (w) => isWorkOrderLinkedToRepair(w, { reqNo: request.request_no, reqId: request.id }) || String(w.WO_ID || '') === woId
        )
        const buildWoPayload = (liveWo) => {
          let existingCommentMeta = {}
          if (liveWo && typeof liveWo.Comment === 'string' && liveWo.Comment.trim().startsWith('{')) {
            try { existingCommentMeta = JSON.parse(liveWo.Comment) || {} } catch {}
          }
          // `get()` decodes tag-encoded daily logs into a JSON string; accept
          // both shapes so a legacy repair-linked WO keeps its live logs.
          const liveDailyLogs = Array.isArray(existingCommentMeta.daily_logs)
            ? existingCommentMeta.daily_logs
            : parseLogsArray(liveWo?.DailyLogs ?? liveWo?.daily_logs)
          const liveInterruptions = Array.isArray(existingCommentMeta.interruption_logs)
            ? existingCommentMeta.interruption_logs
            : parseLogsArray(liveWo?.Interruption_Logs ?? liveWo?.interruption_logs)
          const mergedInterruptions = mergeInterruptionLogs(closedInterruptions, liveInterruptions)
          // A4: a terminal sync must close a live active log, not just the logs
          // loaded into this form; otherwise the terminal WO keeps protecting the
          // pulled technicians for the 7-day interruption lease TTL.
          const syncedInterruptions = isClosedStatus
            ? closeActiveInterruptionsAt(mergedInterruptions, nowIso)
            : mergedInterruptions
          const woDuration = calculateDuration(startTimeStr, nowIso, syncedInterruptions)
          return buildRepairWorkOrderPayload({
            woId: liveWo?.WO_ID || matchedWo?.WO_ID || woId,
            record: {
              ...request,
              ...(data || {}),
              parts_used: partsSummary,
              status: closingStatus,
              machine_mc: fallbackMc || request.machine_mc,
            },
            techName: tech.trim(),
            startIso: startTimeStr,
            endIso: isClosedStatus ? nowIso : '',
            durationHours: closingStatus === 'COMPLETED' ? woDuration.netHoursDecimal : 0,
            detail: details.trim(),
            woStatus: closingStatus,
            extraComment: {
              ...(Array.isArray(liveDailyLogs) ? { daily_logs: liveDailyLogs } : {}),
              ...(Array.isArray(liveInterruptions) ? { interruption_logs: liveInterruptions } : {}),
              ...existingCommentMeta,
              // Pause states must not publish a completion duration: the later
              // completion would reuse it as the final WO duration.
              ...(isClosedStatus ? {
                gross_duration_hours: woDuration.grossHoursDecimal,
                sunday_duration_hours: woDuration.sundayHoursDecimal,
                lost_duration_hours: woDuration.lostHoursDecimal,
                net_working_hours: woDuration.netHoursDecimal,
              } : {}),
              interruption_logs: syncedInterruptions,
              status_history: nextHist,
            },
          })
        }
        if (matchedWo && (matchedWo.id || matchedWo._id || matchedWo.WO_ID)) {
          await writeSyncedWorkOrder({
            workOrderApi: WorkOrderAPI,
            matchedWo,
            buildPayload: buildWoPayload,
          })
        } else if (!matchedWo && typeof WorkOrderAPI.create === 'function') {
          await WorkOrderAPI.create(buildWoPayload(null))
        }
      } catch (woErr) {
        console.warn('Work order auto-sync warning (will continue):', woErr)
        reportLinkedWoSyncFailure(woErr)
      }

      // 5. Parts used are recorded as a note only (parts_used). Stock is
      //    deducted by the store requisition flow - deducting here as well
      //    would double-count the same withdrawal.

      const mergedResult = {
        ...(request || {}),
        ...(data || {}),
        status: closingStatus === 'WAITING_PARTS' ? 'WAIT_PARTS' : closingStatus,
        ...(isClosedStatus ? {} : { completed_at: null }),
      }
      onUpdated(mergedResult)
    } catch (e) {
      setError(e?.message || String(e || 'บันทึกปิดงานไม่สำเร็จ'))
    } finally {
      setSaving(false)
      submitLockRef.current = false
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
        activeStep={3}
        title="🔧 บันทึกผลการซ่อมบำรุง & ปิดงาน"
        subtitle="บันทึกรายละเอียดงานที่ทำ และอะไหล่ที่เปลี่ยนเพื่อปิดงาน"
      />

      <div style={{ padding: '20px 18px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* 2-Column Responsive Grid Layout: ซ้าย = เครื่อง/งานผลิต/บันทึกผลงาน, ขวา = รายละเอียดปัญหา & คำสั่งหัวหน้า */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, alignItems: 'start' }}>
          
          {/* 👈 ฝั่งซ้าย: ข้อมูลเครื่องจักร & งานผลิต & ผลการซ่อมของช่าง */}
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

            {/* 🌟 ส่วนที่ 2: ข้อมูลงานผลิต */}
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

            {/* 👨‍🔧 ชื่อช่าง */}
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 800, color: '#1e293b', marginBottom: 6 }}>
                👨‍🔧 ชื่อช่างผู้ดำเนินการซ่อม *
              </label>
              <input
                value={tech}
                onChange={(e) => setTech(e.target.value)}
                placeholder="ชื่อช่างผู้ปฏิบัติงาน"
                style={inputStyle}
              />
            </div>

            {/* 🛠️ รายละเอียดการซ่อม / วิธีแก้ไข & quick chips */}
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 800, color: '#1e293b', marginBottom: 6 }}>
                🛠️ รายละเอียดการซ่อม / วิธีแก้ไข *
              </label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                {COMMON_SOLUTIONS.map((sol) => {
                  const isSelected = isItemInText(details, sol)
                  return (
                    <button
                      key={sol}
                      type="button"
                      onClick={() => setDetails((prev) => toggleItemInText(prev, sol))}
                      style={{
                        fontSize: 11,
                        fontWeight: isSelected ? 800 : 700,
                        padding: '5px 10px',
                        borderRadius: 20,
                        background: isSelected ? '#10b981' : '#f1f5f9',
                        color: isSelected ? '#ffffff' : '#334155',
                        border: isSelected ? '1.5px solid #059669' : '1px solid #e2e8f0',
                        boxShadow: isSelected ? '0 2px 6px rgba(16, 185, 129, 0.3)' : 'none',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease-in-out',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        userSelect: 'none',
                      }}
                    >
                      <span style={{ fontWeight: 900 }}>{isSelected ? '✓' : '+'}</span>
                      <span>{sol}</span>
                    </button>
                  )
                })}
              </div>
              <textarea
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                rows={3}
                placeholder="อธิบายวิธีแก้ไข เช่น เปลี่ยนเข็มใหม่, ตั้งศูนย์กระบอก, หยอดน้ำมัน..."
                style={{ ...inputStyle, resize: 'vertical', minHeight: 74 }}
              />
            </div>

            {/* 📦 ส่วนที่ 3: ระบบเบิกใช้อะไหล่ (Hybrid Spare Part Selector) */}
            <StepCompleteParts catalogParts={catalogParts} selectedPartId={selectedPartId} setSelectedPartId={setSelectedPartId} partQty={partQty} setPartQty={setPartQty} selectedPartsList={selectedPartsList} handleAddCatalogPart={handleAddCatalogPart} handleRemovePart={handleRemovePart} customPartsText={customPartsText} setCustomPartsText={setCustomPartsText} inputStyle={inputStyle} />
          </div>

          {/* 👉 ฝั่งขวา: ปัญหาที่แจ้งและคำสั่งการหัวหน้า (Problem & Supervisor Notes) */}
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
              <span>⚠️ ปัญหาที่แจ้ง & คำสั่งหัวหน้าช่าง</span>
            </div>
            <FieldRow label="เลขที่ใบแจ้ง" value={request.request_no} mono highlight />
            <FieldRow label="ระดับความเร่งด่วน" value={<PriorityBadge priority={request.priority} />} />
            <FieldRow label="ผู้แจ้งซ่อม" value={request.reported_by} />
            <FieldRow label="วันที่แจ้ง" value={request.created_at ? new Date(request.created_at).toLocaleString('th-TH') : null} />

            <div style={{ marginTop: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 800, color: '#dc2626', display: 'block', marginBottom: 4 }}>
                รายละเอียดปัญหาที่ได้รับแจ้ง:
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
                  minHeight: 80,
                  lineHeight: 1.5,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {request.problem_description || 'ไม่มีรายละเอียด'}
              </div>
            </div>

            {request.approval_notes && (
              <div style={{ marginTop: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 800, color: '#2563eb', display: 'block', marginBottom: 4 }}>
                  📝 คำสั่งการจากหัวหน้าช่าง (Supervisor Notes):
                </span>
                <div
                  style={{
                    background: '#eff6ff',
                    padding: '12px 14px',
                    borderRadius: 12,
                    border: '1.5px solid #bfdbfe',
                    fontSize: 13,
                    fontWeight: 700,
                    color: '#1e40af',
                    minHeight: 60,
                    lineHeight: 1.5,
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {request.approval_notes}
                </div>
              </div>
            )}
          </div>

        </div>

        {/* ⏱️ ส่วนสรุประยะเวลา & บันทึกงานแทรก/เวลาที่สูญเสียไป */}
        <StepCompleteDuration durationRes={durationRes} showIntSection={showIntSection} setShowIntSection={setShowIntSection} intTaskName={intTaskName} setIntTaskName={setIntTaskName} intMins={intMins} setIntMins={setIntMins} interruptionLogs={interruptionLogs} handleAddInterruption={handleAddInterruption} handleRemoveInterruption={handleRemoveInterruption} inputStyle={inputStyle} />

        {/* 🏁 สถานะหลังบันทึกปิดงาน */}
        <div style={{ background: '#f8fafc', border: '1.5px solid #e2e8f0', borderRadius: 14, padding: '12px 14px' }}>
          <label style={{ display: 'block', fontSize: 13, fontWeight: 800, color: '#1e293b', marginBottom: 6 }}>
            🏁 สถานะหลังบันทึกปิดงาน *
          </label>
          <select
            value={closingStatus}
            onChange={(e) => setClosingStatus(e.target.value)}
            title="สถานะหลังบันทึกปิดงาน"
            style={{ ...inputStyle, fontWeight: 700 }}
          >
            {WORK_ORDER_STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.icon} {o.label}
              </option>
            ))}
          </select>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>
            เลือกสถานะใบสั่งงานหลังปิดงาน ถ้าเครื่องยังเดินทดสอบไม่ได้ให้เลือกรอเทส-ย้อม งานจะค้างให้ติดตามต่อ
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

        {!canComplete && (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 12,
              background: '#fffbeb',
              border: '1.5px solid #fde68a',
              color: '#b45309',
              fontSize: 13,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginTop: 4,
            }}
          >
            <span>🔒</span>
            <span>{permissionNotice || 'เฉพาะช่างที่ได้รับมอบหมาย, หัวหน้าช่าง หรือ Admin เท่านั้นที่มีสิทธิ์กดปิดงานซ่อมนี้'}</span>
          </div>
        )}

        <Btn
          onClick={submit}
          loading={saving}
          disabled={!canComplete}
          variant={canComplete ? 'success' : 'secondary'}
          style={{
            marginTop: 4,
            padding: '14px 20px',
            fontSize: 16,
            opacity: canComplete ? 1 : 0.6,
            cursor: canComplete ? 'pointer' : 'not-allowed',
          }}
        >
          <CheckCircle size={18} /> ยืนยันบันทึกปิดงานซ่อม
        </Btn>
      </div>
    </div>
  )
}
