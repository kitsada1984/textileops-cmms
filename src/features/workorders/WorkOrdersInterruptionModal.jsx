import { useState, useEffect, useMemo, useRef } from 'react'
import { Check, Clock, History, Pause, Play, Trash2, Layers, FilePlus, Users, Building2 } from 'lucide-react'
import Modal from '../../components/ui/Modal'
import { format } from 'date-fns'
import { calculateDuration, calculateInterruptionTotal, formatMinutesToThai, RepairRequestAPI } from '../../api/entities'
import { extractPendingTasks, parseJobTechnicians, evaluateNoTechRemaining, parseInterruptionTargetFromTitle } from './workOrderPendingMachines'
import { resolveDailyLogJob } from './workOrderDailyLogHandlers'
import { parseAssignedTechList } from './workOrderNormalize'
import { approveRepairRequest, syncRepairWorkOrderRecord } from '../../modules/repair/repairLifecycle'
import { isPrivilegedStaff } from './workOrderPermissions'
import { InterruptionTechSelector } from './InterruptionTechSelector'
import { InterruptionPendingMachinesList } from './InterruptionPendingMachinesList'
import { InterruptionCreateNewCard } from './InterruptionCreateNewCard'

function formatSafeDate(raw, fmt, fallback = '-') {
  if (!raw) return fallback
  const d = raw instanceof Date ? raw : new Date(raw)
  return Number.isFinite(d.getTime()) ? format(d, fmt) : fallback
}

export function WorkOrdersInterruptionModal({
  interruptionModalOpen,
  interruptionJob,
  setInterruptionModalOpen,
  interruptionTaskName,
  setInterruptionTaskName,
  interruptionManualMins,
  setInterruptionManualMins,
  interruptionManualNotes,
  setInterruptionManualNotes,
  showManualAdd,
  setShowManualAdd,
  handleAddManualInterruption,
  handleDeleteInterruption,
  handleStartInterruption,
  handleStopInterruption,
  getJobInterruptions,
  QUICK_INTERRUPTION_PRESETS = [],
  allJobs = [],
  technicians = [],
  techAvailabilityMap = {},
  availabilityMap = {},
  repairRequests: parentRepairRequests = null,
  onOpenCreateWorkOrder,
  canEdit = true,
  canDelete = true,
  canAdd = true,
  user = null,
  onRepairChanged = null,
  onCloseModal = null,
  toast,
}) {
  const [activeTab, setActiveTab] = useState('presets')
  const [localRepairRequests, setLocalRepairRequests] = useState([])
  const [selectedTechs, setSelectedTechs] = useState([])
  const [selectedPendingTask, setSelectedPendingTask] = useState(null)
  const [approvingId, setApprovingId] = useState(null)
  const [presetJobType, setPresetJobType] = useState('AUTO')
  const prevOpenRef = useRef(false)

  const repairRequests = useMemo(() => {
    if (Array.isArray(parentRepairRequests) && parentRepairRequests.length > 0) {
      if (localRepairRequests.length === 0) return parentRepairRequests
      const byId = new Map()
      localRepairRequests.forEach((r) => {
        const k = String(r?.id || r?._id || r?.request_no || '')
        if (k) byId.set(k, r)
      })
      parentRepairRequests.forEach((r) => {
        const k = String(r?.id || r?._id || r?.request_no || '')
        if (k) byId.set(k, r)
      })
      return Array.from(byId.values())
    }
    return localRepairRequests
  }, [parentRepairRequests, localRepairRequests])

  const liveJob = useMemo(() => {
    if (!interruptionJob) return null
    const fromAll = resolveDailyLogJob(allJobs, interruptionJob)
    if (!fromAll || fromAll === interruptionJob) return interruptionJob
    const fromTime = new Date(fromAll.updated_at || fromAll.LastUpdated || 0).getTime()
    const propTime = new Date(interruptionJob.updated_at || interruptionJob.LastUpdated || 0).getTime()
    const fromLogs = getJobInterruptions ? getJobInterruptions(fromAll).length : 0
    const propLogs = getJobInterruptions ? getJobInterruptions(interruptionJob).length : 0
    if (fromTime > propTime || fromLogs > propLogs) return fromAll
    return interruptionJob
  }, [allJobs, interruptionJob, getJobInterruptions])

  const canApproveRepair = Boolean(canEdit && (!user?.role || isPrivilegedStaff(user)))
  const effectiveTechAvailabilityMap =
    techAvailabilityMap && Object.keys(techAvailabilityMap).length > 0
      ? techAvailabilityMap
      : (availabilityMap || {})

  const handleManualApprove = async (req, techs = []) => {
    if (!req || approvingId || !canApproveRepair) return
    const idToApprove = req.id || req.request_no
    setApprovingId(idToApprove)
    try {
      const techName = techs.filter(Boolean).join(', ') || req.technician_name || 'ช่างประจำกะ'
      const res = await approveRepairRequest(idToApprove, {
        status: 'APPROVED',
        technician_name: techName,
        approval_notes: `[งานแทรก] อนุมัติงานแทรกสำหรับช่าง ${techs.join(', ')}`,
        approved_by: user?.full_name || user?.username || 'หัวหน้างาน (งานแทรก)',
        approved_at: new Date().toISOString(),
      }, { expectedStatus: 'PENDING' })
      const updatedReq = res?.data || { ...req, status: 'APPROVED', technician_name: techName }
      let woSyncRes
      try {
        woSyncRes = await syncRepairWorkOrderRecord(updatedReq)
      } catch (syncErr) {
        console.warn('[WorkOrdersInterruptionModal] Repair target WO sync failed:', syncErr)
        woSyncRes = { action: 'failed', error: syncErr }
      }
      setLocalRepairRequests((prev) =>
        prev.map((r) =>
          r.id === req.id || r.request_no === req.request_no
            ? { ...r, ...updatedReq }
            : r
        )
      )
      onRepairChanged?.({
        type: 'update',
        record: updatedReq,
        woSyncAction: woSyncRes?.action || 'none',
        ...(woSyncRes?.error ? { error: woSyncRes.error } : {}),
      })
    } catch (err) {
      console.warn('Manual approve error:', err)
      try {
        const isConflict = err?.code === 'RECORD_CONFLICT' || /เปลี่ยนไปแล้ว/.test(String(err?.message || ''))
        toast?.warning?.(
          'อนุมัติไม่สำเร็จ',
          isConflict
            ? 'ใบแจ้งซ่อมนี้ถูกดำเนินการโดยผู้ใช้อื่นแล้ว กรุณาโหลดใหม่'
            : (err?.message || 'เกิดข้อผิดพลาด')
        )
      } catch {}
    } finally {
      setApprovingId(null)
    }
  }

  // Parse assigned technicians of the current machine
  const assignedTechs = useMemo(() => {
    return parseJobTechnicians(liveJob)
  }, [liveJob])

  // Initialize selectedTechs only on modal open / job switch. Live technician
  // updates (realtime) must not wipe the supervisor's ticks while the modal is
  // open (BUG-032), so the seed is keyed by the opened job, not the live list.
  const seededInterruptionJobRef = useRef(null)
  useEffect(() => {
    if (!interruptionModalOpen || !liveJob) {
      seededInterruptionJobRef.current = null
      return
    }
    const jobKey = String(liveJob.id || liveJob.Job_ID || liveJob['Job ID'] || liveJob.WO_ID || '')
    if (seededInterruptionJobRef.current === jobKey) return
    seededInterruptionJobRef.current = jobKey
    setSelectedTechs(parseJobTechnicians(liveJob))
  }, [interruptionModalOpen, liveJob])

  // Evaluate whether no technicians remain working at the machine
  const noTechRemaining = useMemo(() => {
    return evaluateNoTechRemaining(liveJob, selectedTechs)
  }, [liveJob, selectedTechs])

  // Fetch pending repair requests when modal opens to aggregate all backlog across factory
  useEffect(() => {
    if (!interruptionModalOpen) return
    let active = true
    if (RepairRequestAPI && typeof RepairRequestAPI.list === 'function') {
      RepairRequestAPI.list()
        .then((res) => {
          if (active && Array.isArray(res)) {
            setLocalRepairRequests(res)
          }
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [interruptionModalOpen])

  // Extract pending tasks across Work Orders and Repair Requests
  const pendingTasks = useMemo(() => {
    return extractPendingTasks({
      workOrders: allJobs,
      repairRequests,
      excludeJobId: liveJob?.Job_ID || liveJob?.id,
    })
  }, [allJobs, repairRequests, liveJob])

  // Auto-select initial tab only when modal opens (prevents async list load from kicking active tab)
  useEffect(() => {
    if (interruptionModalOpen && !prevOpenRef.current) {
      setActiveTab(pendingTasks.length > 0 ? 'pending' : 'presets')
    } else if (!interruptionModalOpen && prevOpenRef.current) {
      setSelectedPendingTask(null)
      setPresetJobType('AUTO')
    }
    prevOpenRef.current = interruptionModalOpen
  }, [interruptionModalOpen, pendingTasks.length])

  return (
    <>
      {interruptionModalOpen && liveJob && (() => {
        const interruptions = getJobInterruptions ? getJobInterruptions(liveJob) : []
        const activeInt = interruptions.find((i) => i.is_active && !i.end_time)
        const { lostDurationText } = calculateInterruptionTotal(interruptions)
        const start = liveJob.StartTimestamp || liveJob.DateStart || liveJob.created_at
        const now = new Date().toISOString()
        const durationRes = calculateDuration(start, now, interruptions)

        // Calculate live duration for active interruption
        const parsedActiveStart = activeInt?.start_time ? new Date(activeInt.start_time) : null
        const activeStart = parsedActiveStart && Number.isFinite(parsedActiveStart.getTime()) ? parsedActiveStart : new Date()
        const activeElapsedMins = Math.max(0, Math.floor((Date.now() - activeStart.getTime()) / 60000))
        const activeTechs = parseAssignedTechList(activeInt?.technicians || activeInt?.pulled_techs || [])

        const triggerStart = (name, extraOptions = {}) => {
          const title = name || interruptionTaskName
          if (handleStartInterruption) {
            const hasExplicitTask = Boolean(extraOptions && 'targetTask' in extraOptions && extraOptions.targetTask)
            const explicitType =
              extraOptions?.targetJobType ||
              (!hasExplicitTask && presetJobType !== 'AUTO' ? presetJobType : undefined)
            const resolvedTargetTask = extraOptions && 'targetTask' in extraOptions ? extraOptions.targetTask : selectedPendingTask
            return handleStartInterruption(title, {
              selectedTechs,
              noTechRemaining,
              targetTask: resolvedTargetTask,
              ...(explicitType ? { targetJobType: explicitType } : {}),
              ...extraOptions,
            })
          }
        }

        const triggerManualAdd = () => {
          if (handleAddManualInterruption) {
            handleAddManualInterruption({ selectedTechs, noTechRemaining })
          }
        }

        return (
          <Modal
            open={interruptionModalOpen}
            onClose={() => {
              setInterruptionModalOpen(false)
              onCloseModal?.()
            }}
            title="⏸️ บันทึกงานแทรก & เวลาที่สูญเสียไป (Interruption Tracking)"
          >
            <div className="space-y-4 text-xs">
              {/* Job Info Summary */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap justify-between items-center gap-2">
                <div>
                  <span className="text-[11px] text-slate-500">ใบสั่งงานหลัก:</span>
                  <div className="font-mono font-black text-sm text-blue-600 dark:text-blue-400">
                    {interruptionJob.Job_ID || interruptionJob['Job ID'] || interruptionJob.id}
                  </div>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">เครื่องจักร:</span>
                  <div className="font-bold text-slate-800 dark:text-slate-200">
                    {interruptionJob.MC} (KI: {interruptionJob.KI || '-'})
                  </div>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">ช่างประจำเครื่อง:</span>
                  <div className="font-semibold text-slate-700 dark:text-slate-300">
                    {assignedTechs.length > 0 ? assignedTechs.join(', ') : '—'}
                  </div>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">เวลาทำงานจริงสุทธิ:</span>
                  <div className="font-mono font-extrabold text-sm text-emerald-600 dark:text-emerald-400">
                    {durationRes.netDurationText}
                  </div>
                </div>
              </div>

              {/* Sunday Deduction Notice */}
              {durationRes.sundayMinutes > 0 && (
                <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <span>🏖️ ช่วงเวลานี้ตรงกับวันอาทิตย์ (วันหยุดโรงงาน):</span>
                  </span>
                  <span className="font-mono font-bold">หักออก {durationRes.sundayDurationText} อัตโนมัติ</span>
                </div>
              )}

              {/* Active Running Interruption Banner */}
              {activeInt ? (
                <div className="p-4 rounded-2xl bg-gradient-to-br from-amber-500/20 via-orange-500/15 to-amber-500/10 border-2 border-amber-500/60 space-y-3.5 shadow-sm">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-bold text-sm">
                      <Pause size={18} className="text-amber-600 animate-bounce" />
                      <span>กำลังทำงานแทรก: &ldquo;{activeInt.task_name}&rdquo;</span>
                    </div>
                    <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-amber-500 text-white animate-pulse">
                      จับเวลาหยุดอยู่
                    </span>
                  </div>

                  {/* Interruption Status Details Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-3 rounded-xl bg-white/70 dark:bg-slate-900/80 border border-amber-200/60 dark:border-amber-900/40 text-xs">
                    <div>
                      <span className="text-[11px] text-slate-500 block">หยุดแทรกงานอะไร:</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        {activeInt.task_name}
                      </span>
                    </div>

                    <div>
                      <span className="text-[11px] text-slate-500 block">ช่างที่ถูกดึงตัวไป:</span>
                      <span className="font-bold text-blue-600 dark:text-blue-400">
                        {activeTechs.length > 0 ? activeTechs.join(', ') : 'ไม่ได้ระบุช่างเฉพาะเจาะจง'}
                      </span>
                    </div>

                    <div>
                      <span className="text-[11px] text-slate-500 block">เริ่มหยุดเวลา:</span>
                      <span className="font-mono font-bold text-slate-700 dark:text-slate-300">
                        {formatSafeDate(activeStart, 'HH:mm:ss น. (dd/MM/yyyy)')}
                      </span>
                    </div>

                    <div>
                      <span className="text-[11px] text-slate-500 block">หยุดไปแล้วกี่นาที:</span>
                      <span className="font-mono font-black text-sm text-amber-600 dark:text-amber-400">
                        {formatMinutesToThai(activeElapsedMins)}
                      </span>
                    </div>

                    <div className="sm:col-span-2 pt-1 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11px] text-slate-500">ผลกระทบ:</span>
                        {activeInt.no_tech_remaining ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-black bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
                            🛑 ไม่มีช่างอยู่ (หยุดนับเวลาทำงานสุทธิ)
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300">
                            👥 ยังมีช่างอื่นช่วยงาน
                          </span>
                        )}
                        {activeInt.status === 'PENDING_ACCEPT' || !activeInt.accepted_at ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-800 animate-pulse">
                            ⏳ รอช่างกดรับงาน {activeTechs.length > 0 ? `(${activeTechs.join(', ')})` : ''}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-black bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800">
                            ✅ ช่างกดรับงานแล้ว {activeInt.accepted_at ? `(${formatSafeDate(activeInt.accepted_at, 'HH:mm น.')})` : ''}
                          </span>
                        )}
                      </div>
                      <span className="text-amber-700 dark:text-amber-300 font-bold text-[11px] animate-pulse">
                        ⏳ สถานะ: ช่างยังไม่กลับมา
                      </span>
                    </div>
                  </div>

                  {/* Return to Work / End Interruption Buttons */}
                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleStopInterruption(activeInt.id, { returnTechsToJob: true })}
                      className="flex-1 py-3 px-3 rounded-xl font-extrabold text-xs sm:text-sm text-white bg-emerald-600 hover:bg-emerald-700 active:scale-95 transition-all shadow-md shadow-emerald-500/30 flex items-center justify-center gap-2"
                      title="ช่างทำงานแทรกเสร็จสิ้นและกลับมาประจำเครื่องนี้ (เริ่มนับเวลาต่อ)"
                    >
                      <Play size={16} />
                      <span>▶️ คืนช่างเข้างานเดิม</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStopInterruption(activeInt.id, { returnTechsToJob: false })}
                      className="py-3 px-3.5 rounded-xl font-bold text-xs text-slate-700 dark:text-slate-300 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 active:scale-95 transition-all flex items-center justify-center gap-1.5"
                      title="สิ้นสุดงานแทรก แต่ส่งช่างคืนสู่ส่วนกลาง (ไม่ดึงกลับมาใบงานนี้)"
                    >
                      <Building2 size={14} className="text-slate-500" />
                      <span>🏢 ส่งช่างคืนส่วนกลาง</span>
                    </button>
                  </div>
                </div>
              ) : (
                /* Mode Options Selection Section */
                <div className="space-y-3">
                  {/* Technician Selection Panel (เลือกช่างจากเครื่องที่ถูกแทรก) */}
                  <InterruptionTechSelector
                    assignedTechs={assignedTechs}
                    availableTechs={technicians}
                    selectedTechs={selectedTechs}
                    onChangeSelectedTechs={setSelectedTechs}
                    noTechRemaining={noTechRemaining}
                    techAvailabilityMap={effectiveTechAvailabilityMap}
                  />

                  {/* Segmented Control Bar: Equal Width & Height Grid */}
                  <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => setActiveTab('pending')}
                      style={{ height: 40, minHeight: 40, maxHeight: 40 }}
                      className={`w-full px-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap ${
                        activeTab === 'pending'
                          ? 'bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400 shadow-xs border border-amber-500/20 dark:border-amber-500/30'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-transparent'
                      }`}
                      title="เครื่องมีงานค้าง"
                      aria-label="งานค้าง"
                    >
                      <Layers size={13} className="shrink-0" />
                      <span className="whitespace-nowrap">งานค้าง</span>
                      {pendingTasks.length > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-500 text-white font-extrabold leading-none shrink-0">
                          {pendingTasks.length}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('create_new')
                        setSelectedPendingTask(null)
                      }}
                      style={{ height: 40, minHeight: 40, maxHeight: 40 }}
                      className={`w-full px-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap ${
                        activeTab === 'create_new'
                          ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs border border-blue-500/20 dark:border-blue-500/30'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-transparent'
                      }`}
                      title="เปิดใบสั่งงานใหม่"
                      aria-label="งานใหม่"
                    >
                      <FilePlus size={13} className="shrink-0" />
                      <span className="whitespace-nowrap">งานใหม่</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('presets')}
                      style={{ height: 40, minHeight: 40, maxHeight: 40 }}
                      className={`w-full px-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap ${
                        activeTab === 'presets'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs border border-slate-300 dark:border-slate-600'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-transparent'
                      }`}
                      title="ระบุเอง / ด่วน"
                      aria-label="งานด่วน"
                    >
                      <Clock size={13} className="shrink-0" />
                      <span className="whitespace-nowrap">งานด่วน</span>
                    </button>
                  </div>

                  {/* Tab 1: Pending Backlog Machines */}
                  {activeTab === 'pending' && (
                    <div className="p-3.5 rounded-2xl bg-amber-50/40 dark:bg-slate-900/60 border border-amber-200/80 dark:border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <label className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                          <Layers size={14} className="text-amber-500" />
                          <span>เลือกจากเครื่องที่มีงานค้างในระบบทุกประเภท ({pendingTasks.length} รายการ)</span>
                        </label>
                      </div>

                      <InterruptionPendingMachinesList
                        pendingTasks={pendingTasks}
                        selectedTechs={selectedTechs}
                        noTechRemaining={noTechRemaining}
                        onSelectPendingTask={(title, task) => {
                          setInterruptionTaskName(title)
                          setSelectedPendingTask(task || null)
                          setActiveTab('presets')
                        }}
                        onStartImmediate={(title, extra) => {
                          triggerStart(title, extra)
                        }}
                      />
                    </div>
                  )}

                  {/* Tab 2: Create New Work Order Card */}
                  {activeTab === 'create_new' && (
                    <InterruptionCreateNewCard
                      interruptionJob={liveJob}
                      selectedTechs={selectedTechs}
                      noTechRemaining={noTechRemaining}
                      onOpenCreateWorkOrder={canAdd ? onOpenCreateWorkOrder : undefined}
                      onStartImmediate={(title, extra) => {
                        if (canEdit) return triggerStart(title, extra)
                      }}
                    />
                  )}

                  {/* Tab 3: Presets & Custom Input Form */}
                  {activeTab === 'presets' && (
                    <div className="p-4 rounded-2xl bg-blue-50/60 dark:bg-slate-900/80 border border-blue-200 dark:border-slate-800 space-y-3">
                      <div className="flex items-center justify-between">
                        <label className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                          <Clock size={14} className="text-blue-500" />
                          <span>ระบุชื่องานแทรก / ข้อความด่วน (Start Interruption)</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => setShowManualAdd(!showManualAdd)}
                          className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline font-semibold"
                        >
                          {showManualAdd ? '⚡ สลับเป็นโหมดกดเริ่มสด' : '+ กรอกเวลาย้อนหลัง'}
                        </button>
                      </div>

                      {/* Optional Job Type Target Selector */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400">ปลายทางหลังกดรับ:</span>
                        {[
                          { value: 'AUTO', label: '✨ อัตโนมัติ' },
                          { value: 'REPAIR', label: '🛠️ งานซ่อม' },
                          { value: 'DESIGN', label: '🎨 ปรับแบบ' },
                          { value: 'PM', label: '🧹 PM' },
                          { value: 'SETUP', label: '⚙️ เตรียมเครื่อง' },
                        ].map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setPresetJobType(opt.value)}
                            className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold transition-all border ${
                              presetJobType === opt.value
                                ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      {/* Preset Quick Buttons */}
                      <div className="flex flex-wrap gap-1.5">
                        {QUICK_INTERRUPTION_PRESETS.map((preset, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => {
                              setSelectedPendingTask(null)
                              setInterruptionTaskName(preset.template || preset.value || preset.label)
                            }}
                            className="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-blue-400 text-slate-700 dark:text-slate-300 transition-all shadow-xs"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>

                      {/* Task Name Input */}
                      <div>
                        <input
                          type="text"
                          placeholder="ระบุชื่องานแทรก เช่น ไปขึ้นด้าย เครื่อง 12334..."
                          value={interruptionTaskName}
                          onChange={(e) => {
                            setSelectedPendingTask(null)
                            setInterruptionTaskName(e.target.value)
                          }}
                          disabled={!canEdit}
                          className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500/30 font-semibold"
                        />
                      </div>

                      {/* Manual Add Inputs */}
                      {showManualAdd ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                          <div>
                            <label className="label text-[11px]">จำนวนนาทีที่สูญเสียไป *</label>
                            <input
                              type="number"
                              min="1"
                              placeholder="เช่น 30 (นาที)"
                              value={interruptionManualMins}
                              onChange={(e) => setInterruptionManualMins(e.target.value)}
                              className="input font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label className="label text-[11px]">หมายเหตุเพิ่มเติม (ถ้ามี)</label>
                            <input
                              type="text"
                              placeholder="รายละเอียดสั้นๆ..."
                              value={interruptionManualNotes}
                              onChange={(e) => setInterruptionManualNotes(e.target.value)}
                              className="input text-xs"
                            />
                          </div>
                          <div className="sm:col-span-2 pt-1 flex justify-end">
                            <button
                              type="button"
                              onClick={triggerManualAdd}
                              className="btn-primary text-xs px-4 py-2"
                            >
                              <Check size={14} />
                              <span>บันทึกงานแทรกย้อนหลัง</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => triggerStart()}
                          disabled={!interruptionTaskName.trim()}
                          className="w-full py-2.5 rounded-xl font-bold text-xs text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 active:scale-95 transition-all shadow-md shadow-amber-500/20 flex items-center justify-center gap-1.5"
                        >
                          <Pause size={14} />
                          <span>⏸️ เริ่มจับเวลางานแทรกทันที (Auto Timestamp)</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Recorded Interruptions Table */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <History size={14} className="text-slate-500" />
                    <span>รายการงานแทรกทั้งหมด ({interruptions.length} รายการ)</span>
                  </h4>
                  <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                    รวมเสียเวลา: {lostDurationText}
                  </span>
                </div>

                {interruptions.length === 0 ? (
                  <div className="text-center py-5 text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                    ยังไม่มีรายการงานแทรกในใบสั่งงานนี้
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden max-h-56 overflow-y-auto">
                    {interruptions.map((item, idx) => {
                      const itemTechs = parseAssignedTechList(item.technicians || item.pulled_techs || [])
                      const durationMins = item.duration_minutes || (item.start_time && item.end_time ? Math.floor((new Date(item.end_time) - new Date(item.start_time)) / 60000) : 0)

                      const parsedTarget = parseInterruptionTargetFromTitle(item.task_name)
                      const targetReqId = item.target_req_id || parsedTarget.reqNo
                      const targetMc = item.target_mc || parsedTarget.mc

                      const linkedReq = repairRequests.find((r) =>
                        (targetReqId && (String(r.id) === String(targetReqId) || String(r.request_no) === String(targetReqId))) ||
                        (!targetReqId && targetMc && String(r.machine_mc || r.MC || '').trim().toUpperCase() === String(targetMc).trim().toUpperCase() && String(r.status || '').toUpperCase() !== 'COMPLETED')
                      )
                      // BUG-007: only the log's own explicit target_req_id may be
                      // approved. A machine-matched repair request stays
                      // display-only — the routing module's rule is authoritative.
                      const explicitTargetReqId = String(item.target_req_id || '').trim()
                      const approveReq =
                        explicitTargetReqId &&
                        linkedReq &&
                        (String(linkedReq.id ?? '') === explicitTargetReqId ||
                          String(linkedReq.request_no ?? '') === explicitTargetReqId)
                          ? linkedReq
                          : null

                      return (
                        <div key={item.id || idx} className="p-3 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="font-bold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5 flex-wrap">
                              <span>{item.task_name}</span>

                              {/* Pulled Technicians Badge */}
                              {itemTechs.length > 0 && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300">
                                  <Users size={10} />
                                  <span>{itemTechs.join(', ')}</span>
                                </span>
                              )}

                              {/* Acceptance Status Badge */}
                              {item.status === 'PENDING_ACCEPT' || (itemTechs.length > 0 && !item.accepted_at && item.is_active) ? (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                  ⏳ รอช่างรับงาน
                                </span>
                              ) : item.accepted_at ? (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                  ✅ รับงานแล้ว
                                </span>
                              ) : null}

                              {/* Interruption Job Approval Status Badge & Action */}
                              {linkedReq && (linkedReq.status === 'APPROVED' || linkedReq.status === 'IN_PROGRESS') && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-teal-100 dark:bg-teal-950 text-teal-800 dark:text-teal-200 border border-teal-200 dark:border-teal-800">
                                  ✅ อนุมัติงานแทรกแล้ว ({linkedReq.technician_name || itemTechs.join(', ') || 'ช่าง'})
                                </span>
                              )}

                              {linkedReq && linkedReq.status === 'PENDING' && (
                                <div className="inline-flex items-center gap-1">
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800">
                                    ⚠️ รออนุมัติงานซ่อม
                                  </span>
                                  {approveReq && canApproveRepair && (
                                    <button
                                      type="button"
                                      onClick={() => handleManualApprove(approveReq, itemTechs)}
                                      disabled={approvingId === (approveReq.id || approveReq.request_no)}
                                      className="px-2 py-0.5 rounded text-[9.5px] font-bold text-white bg-blue-600 hover:bg-blue-700 active:scale-95 transition-all flex items-center gap-1 shadow-xs"
                                      title="กดอนุมัติงานแทรกนี้ทันที"
                                    >
                                      <Check size={10} />
                                      <span>{approvingId === (approveReq.id || approveReq.request_no) ? 'กำลังอนุมัติ...' : '⚡ กดอนุมัติงานแทรกทันที'}</span>
                                    </button>
                                  )}
                                </div>
                              )}

                              {/* No Tech Remaining Impact Badge */}
                              {item.no_tech_remaining && (
                                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-black bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900">
                                  🛑 ไม่มีช่างอยู่ (หยุดนับเวลา)
                                </span>
                              )}

                              {item.is_active && !item.end_time && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-amber-500 text-white animate-pulse">
                                  กำลังทำ (ยังไม่กลับมา)
                                </span>
                              )}
                            </div>

                            <div className="text-[10.5px] text-slate-500 font-mono flex items-center gap-2 flex-wrap">
                              <span>เริ่มหยุด: {formatSafeDate(item.start_time, 'HH:mm น. (dd/MM)')}</span>
                              <span>•</span>
                              <span>กลับมาทำงาน: {item.end_time ? formatSafeDate(item.end_time, 'HH:mm น. (dd/MM)') : (item.is_active ? '⏳ ยังไม่กลับมา' : '-')}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 flex-shrink-0">
                            <span className="font-mono font-bold text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 rounded-lg border border-amber-200 dark:border-amber-900">
                              หยุดไป {formatMinutesToThai(durationMins)}
                            </span>
                            {canDelete && (item.is_active && !item.end_time ? (
                              <span
                                className="px-2 py-0.5 rounded-lg text-[10px] font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60"
                                title="กรุณาใช้ปุ่ม 'คืนช่างเข้างานเดิม' หรือ 'ส่งช่างคืนส่วนกลาง' ด้านบนแทนการลบรายการที่กำลังใช้งานอยู่"
                              >
                                ใช้ปุ่มคืนช่างด้านบน
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleDeleteInterruption(item.id || item.timestamp || `idx:${idx}`)}
                                className="p-1 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                                title="ลบรายการนี้"
                              >
                                <Trash2 size={13} />
                              </button>
                            ))}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Footer Buttons */}
              <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setInterruptionModalOpen(false)
                    onCloseModal?.()
                  }}
                  className="btn-outline px-5"
                >
                  ปิดหน้าต่าง
                </button>
              </div>
            </div>
          </Modal>
        )
      })()}
    </>
  )
}
