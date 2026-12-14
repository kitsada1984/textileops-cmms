import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, Plus, Send, Wrench, X } from 'lucide-react'
import Modal from '../../components/ui/Modal'
import { WORK_ORDER_STATUS_SELECT_OPTIONS, isActiveTechnician, isAdminUser } from './workOrderNormalize.js'
import { canUserCompleteJob } from './workOrderPermissions.js'
import { PROBLEM_CAUSE_OPTIONS } from '../../constants/problemCause'
import { getTechnicianBadgeInfo, getAvailableTechniciansCount } from './workOrderTechAvailability.js'
import { evaluateKiIntegrity, resolveKiAutofillUpdate } from './kiHistoryLookup.js'
import { KiIntegrityAlert, KiSubmitConfirmBox, KiSuggestionDatalist } from './KiIntegrityAlert.jsx'

// Create-work-order modal moved verbatim from WorkOrders (props only).
export function WorkOrdersCreateModal({
  createModalOpen,
  setCreateModalOpen,
  handleStartJob,
  submittingStart,
  mc,
  setMc,
  ki,
  setKi,
  design,
  setDesign,
  jobType,
  setJobType,
  status,
  setStatus,
  problemCause,
  setProblemCause,
  rollNo,
  setRollNo,
  comment,
  setComment,
  selectedTechs = [],
  toggleTechSelection,
  technicians = [],
  inUseMachines = [],
  matchedActiveMachine = null,
  user,
  techAvailabilityMap = {},
  kiHistoryIndex = null,
  isWaitingTech = false,
  setIsWaitingTech = () => {},
  setSelectedTechs = null,
  techLoadError = null,
  onRetryTechLoad = null,
}) {
  const lastAutoRef = useRef({ mc: '', design: '' })
  const [pendingSubmitConfirm, setPendingSubmitConfirm] = useState(false)

  const handleToggleWaitingTech = (checked) => {
    setIsWaitingTech(checked)
    if (checked) {
      if (setSelectedTechs) setSelectedTechs([])
      setStatus('WAITING_TECH')
    } else if (status === 'WAITING_TECH') {
      setStatus('IN_PROGRESS')
    }
  }

  const handleSelectTech = (techName) => {
    if (isWaitingTech) {
      setIsWaitingTech(false)
      if (status === 'WAITING_TECH') {
        setStatus('IN_PROGRESS')
      }
    }
    toggleTechSelection(techName)
  }

  const handleStatusChange = (newStatus) => {
    setStatus(newStatus)
    if (newStatus === 'WAITING_TECH') {
      setIsWaitingTech(true)
      if (setSelectedTechs) setSelectedTechs([])
    } else if (isWaitingTech && selectedTechs.length === 0) {
      setIsWaitingTech(false)
    }
  }

  useEffect(() => {
    if (!createModalOpen) {
      lastAutoRef.current = { mc: '', design: '' }
      setPendingSubmitConfirm(false)
    }
  }, [createModalOpen])

  const kiIntegrity = useMemo(() => {
    return evaluateKiIntegrity({ index: kiHistoryIndex, ki, currentMc: mc, currentDesign: design })
  }, [kiHistoryIndex, ki, mc, design])

  const handleKiChange = (nextVal) => {
    setKi(nextVal)
    setPendingSubmitConfirm(false)
    if (!kiHistoryIndex) return
    const res = resolveKiAutofillUpdate({
      index: kiHistoryIndex,
      nextKi: nextVal,
      currentMc: mc,
      currentDesign: design,
      lastAutoMc: lastAutoRef.current.mc,
      lastAutoDesign: lastAutoRef.current.design,
    })
    lastAutoRef.current = { mc: res.nextLastAutoMc, design: res.nextLastAutoDesign }
    if (res.nextMc !== mc) setMc(res.nextMc)
    if (res.nextDesign !== design) setDesign(res.nextDesign)
  }

  const handleMcChange = (nextVal) => {
    setMc(nextVal)
    setPendingSubmitConfirm(false)
  }

  const handleDesignChange = (nextVal) => {
    setDesign(nextVal)
    setPendingSubmitConfirm(false)
  }

  const handleSelectPair = ({ mc: pickedMc, design: pickedDesign }) => {
    if (pickedMc !== undefined) setMc(pickedMc)
    if (pickedDesign !== undefined) setDesign(pickedDesign)
    lastAutoRef.current = { mc: pickedMc || '', design: pickedDesign || '' }
    setPendingSubmitConfirm(false)
  }

  const handleFormSubmit = (e) => {
    // BUG-020: while the KI confirm box is actually open, a second form submit
    // must not be treated as the confirmation. Only the box's own buttons decide.
    // If the live KI index resolves the alert, the box unmounts: clear the stale
    // flag and let the submit through instead of blocking forever.
    if (pendingSubmitConfirm && kiIntegrity.hasAlert) {
      e?.preventDefault?.()
      return
    }
    if (kiIntegrity.hasAlert) {
      e?.preventDefault?.()
      setPendingSubmitConfirm(true)
      return
    }
    setPendingSubmitConfirm(false)
    handleStartJob(e)
  }
  return (
    <>
      {createModalOpen && (
        <Modal
          open={createModalOpen}
          onClose={() => !submittingStart && setCreateModalOpen(false)}
          size="lg"
        >
          <div className="flex flex-col max-h-[85vh]">
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex-shrink-0">
              <div className="min-w-0 pr-2">
                <h2 className="text-sm sm:text-base font-extrabold flex items-center gap-2 truncate" style={{ color: 'var(--text-900)' }}>
                  <Plus size={18} className="text-blue-500 shrink-0" />
                  <span className="truncate">บันทึกเริ่มงานซ่อม / เปิดใบสั่งงาน (Create Work Order)</span>
                </h2>
                <div className="text-[11px] sm:text-xs mt-0.5 text-slate-500 dark:text-slate-400 truncate">
                  กรอกข้อมูลเพื่อเริ่มงาน ระบบจะสร้างรหัส Job ID และจับเวลาการทำงานให้อัตโนมัติ
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="text-[11px] px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 font-mono">
                  ผู้บันทึก: <b className="text-blue-600 dark:text-blue-400 ml-1">{user?.username || user?.full_name || 'admin'}</b>
                </div>
                <button
                  type="button"
                  onClick={() => !submittingStart && setCreateModalOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  title="ปิดหน้าต่าง"
                  aria-label="ปิดหน้าต่าง"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Modal Body Form */}
            <form onSubmit={handleFormSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden text-xs">
              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
                {/* 1. M/C, KI, Design, Roll No */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="label flex items-center justify-between">
                      <span>รหัสเครื่อง (M/C) *</span>
                      {inUseMachines.length > 0 && (
                        <span className="text-[10px] font-normal text-blue-500 dark:text-blue-400">
                          (ในระบบ: {inUseMachines.length} เครื่อง)
                        </span>
                      )}
                    </label>
                    <input
                      type="text"
                      list="wo-inuse-machines"
                      placeholder="เช่น DA-306M หรือพิมพ์ค้นหา"
                      value={mc}
                      onChange={(e) => handleMcChange(e.target.value)}
                      className="input font-mono font-bold uppercase"
                      required
                      autoFocus
                    />
                    {matchedActiveMachine && (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 bg-emerald-50/70 dark:bg-emerald-950/30 px-2 py-0.5 rounded-md border border-emerald-200/80 dark:border-emerald-800/60 animate-fadeIn">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0 inline-block animate-pulse" />
                        <span className="font-semibold text-emerald-700 dark:text-emerald-300">In-use</span>
                        {matchedActiveMachine.location && (
                          <span>· โซน: <b className="text-slate-800 dark:text-slate-200">{matchedActiveMachine.location}</b></span>
                        )}
                        {matchedActiveMachine.serial && (
                          <span>· ซีเรียล: <span className="font-mono">{matchedActiveMachine.serial}</span></span>
                        )}
                        {(matchedActiveMachine.diameter || matchedActiveMachine.gauge) && (
                          <span>· ขนาด: <span className="font-mono">{matchedActiveMachine.diameter ? `${matchedActiveMachine.diameter}"` : ''} {matchedActiveMachine.gauge ? `${matchedActiveMachine.gauge}G` : ''}</span></span>
                        )}
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="label">รหัสงาน (KI) *</label>
                    <input
                      type="text"
                      list="wo-ki-history"
                      placeholder="เช่น KI-9012"
                      value={ki}
                      onChange={(e) => handleKiChange(e.target.value)}
                      className="input font-mono font-bold uppercase"
                      required
                    />
                    <KiSuggestionDatalist id="wo-ki-history" suggestions={kiHistoryIndex?.suggestions} />
                  </div>
                  <div>
                    <label className="label">แบบงาน (DESIGN)</label>
                    <input
                      type="text"
                      placeholder="ระบุแบบงาน / ลายผ้า"
                      value={design}
                      onChange={(e) => handleDesignChange(e.target.value)}
                      className="input"
                    />
                  </div>
                  <div>
                    <label className="label">เลขม้วน (ROLL NO)</label>
                    <input
                      type="number"
                      inputMode="numeric"
                      placeholder="ระบุเลขม้วน"
                      value={rollNo}
                      onChange={(e) => setRollNo(e.target.value)}
                      className="input font-mono"
                    />
                  </div>
                </div>

                {/* KI Auto-fill & Uniqueness Integrity Alert */}
                <KiIntegrityAlert integrity={kiIntegrity} onSelectPair={handleSelectPair} />

                {/* 2. ประเภท, สาเหตุปัญหา, รายละเอียด, สถานะ */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-3">
                    <label className="label">ประเภทงาน (JOB TYPE)</label>
                    <select
                      value={jobType}
                      onChange={(e) => setJobType(e.target.value)}
                      className="select font-semibold"
                    >
                      <option value="REPAIR">🛠️ แจ้งซ่อม (Repair)</option>
                      <option value="DESIGN">🎨 ปรับแบบ (Design)</option>
                      <option value="PM">🧹 PM / ล้างเครื่อง</option>
                      <option value="SETUP">⚙️ เตรียมเครื่อง (Setup)</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="label">สาเหตุปัญหา (ROOT CAUSE)</label>
                    <select
                      value={problemCause}
                      onChange={(e) => setProblemCause(e.target.value)}
                      className="select font-semibold"
                    >
                      <option value="">-- ไม่ระบุ / ระบุภายหลัง --</option>
                      {PROBLEM_CAUSE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.icon} {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-4">
                    <label className="label">รายละเอียด / อาการเสียงานซ่อม</label>
                    <input
                      type="text"
                      placeholder="ระบุอาการเสีย หรือรายละเอียดการปรับแต่ง..."
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      className="input"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="label">สถานะ (STATUS)</label>
                    <select
                      value={status}
                      onChange={(e) => handleStatusChange(e.target.value)}
                      className="select font-semibold"
                    >
                      {WORK_ORDER_STATUS_SELECT_OPTIONS.map((opt) => {
                        const lockComplete =
                          opt.value === 'COMPLETED' &&
                          user &&
                          !canUserCompleteJob({ Technicians: selectedTechs.join(', ') }, user)
                        return (
                          <option key={opt.value} value={opt.value} disabled={lockComplete}>
                            {opt.icon} {opt.label}{lockComplete ? ' (ไม่มีสิทธิ์)' : ''}
                          </option>
                        )
                      })}
                    </select>
                  </div>
                </div>

                {/* Technicians Multi-Select Checklist */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="label flex items-center gap-1.5 mb-0">
                      <Wrench size={13} className="text-blue-500" />
                      <span>ช่างปรับผู้ปฏิบัติงาน (เลือกได้มากกว่า 1 คน){isWaitingTech ? '' : ' *'}</span>
                    </label>

                    <div className="flex items-center gap-2">
                      {/* Checkbox "รอช่าง" */}
                      <label
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold border cursor-pointer select-none transition-all ${
                          isWaitingTech
                            ? 'bg-amber-500/15 border-amber-500 text-amber-700 dark:text-amber-300 ring-2 ring-amber-500/20 shadow-xs'
                            : 'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-amber-400'
                        }`}
                        title="ติ๊กเพื่อเปิดใบสั่งงานโดยยังไม่ระบุช่าง (สถานะจะปรับเป็น 'รอช่าง' อัตโนมัติ)"
                      >
                        <input
                          type="checkbox"
                          checked={isWaitingTech}
                          onChange={(e) => handleToggleWaitingTech(e.target.checked)}
                          className="w-3.5 h-3.5 rounded-sm accent-amber-500 cursor-pointer"
                        />
                        <span>🟠 รอช่าง</span>
                      </label>

                      <span className={`badge text-[11px] font-bold ${isWaitingTech ? 'badge-amber' : 'badge-blue'}`}>
                        {isWaitingTech ? 'รอจัดช่าง' : `เลือกแล้ว: ${selectedTechs.length} คน`}
                      </span>
                    </div>
                  </div>

                  {isWaitingTech && (
                    <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-1.5 font-medium">
                      <span>💡 กำลังเลือกสถานะ <b>"รอช่าง"</b> (สามารถคลิกเลือกช่างด้านล่างได้หากต้องการมอบหมายทันที)</span>
                    </div>
                  )}

                  {techLoadError ? (
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 flex items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300 font-semibold">
                      <span className="flex items-center gap-2">
                        <AlertTriangle size={15} className="shrink-0 text-rose-500 dark:text-rose-400" />
                        <span>โหลดรายชื่อช่างไม่สำเร็จ: {typeof techLoadError === 'string' ? techLoadError : 'กรุณาลองใหม่'} — ยังไม่สามารถตรวจสอบช่างว่างได้</span>
                      </span>
                      {typeof onRetryTechLoad === 'function' && (
                        <button
                          type="button"
                          onClick={onRetryTechLoad}
                          className="btn-outline px-2 py-1 text-[11px] shrink-0 cursor-pointer"
                        >
                          ลองโหลดใหม่
                        </button>
                      )}
                    </div>
                  ) : !isWaitingTech && getAvailableTechniciansCount(technicians, techAvailabilityMap) === 0 && (
                    <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-200 font-semibold">
                      <AlertTriangle size={15} className="shrink-0 text-amber-600 dark:text-amber-400" />
                      <span>ช่างทุกคนกำลังปฏิบัติงานเข้าเครื่องจักรอยู่ ไม่มีช่างว่างในขณะนี้ (เลือกเปิดแบบ "รอช่าง" หรือย้ายช่างจากงานเดิมผ่านปุ่มแทรกงาน)</span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 max-h-48 overflow-y-auto">
                    {technicians.filter(isActiveTechnician).map((tech, idx) => {
                      // BUG-054: the assigned list is trimmed; compare/toggle the
                      // trimmed registry name so a prefilled tech renders checked.
                      const cleanName = String(tech.Name || '').trim()
                      const isChecked = selectedTechs.includes(cleanName)
                      const isAdm = isAdminUser(user)
                      const badge = getTechnicianBadgeInfo(cleanName, techAvailabilityMap, {
                        isAdmin: isAdm,
                        currentAssignedTechs: selectedTechs,
                      })
                      const disabled = !badge.canSelect

                      return (
                        <button
                          key={idx}
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            if (!disabled) handleSelectTech(cleanName)
                          }}
                          className={`flex flex-col items-start gap-1 p-2 rounded-xl text-left text-xs font-semibold transition-all border ${
                            disabled
                              ? 'opacity-60 bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-400 cursor-not-allowed'
                              : isChecked
                                ? 'bg-blue-500/15 border-blue-500 text-blue-600 dark:text-blue-400 shadow-xs cursor-pointer'
                                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-300 cursor-pointer'
                          }`}
                          title={disabled ? `ช่าง ${cleanName} ${badge.label}` : ''}
                        >
                          <div className="flex items-center gap-2 w-full">
                            <div
                              className={`w-4 h-4 rounded-md flex items-center justify-center border transition-all shrink-0 ${
                                isChecked
                                  ? 'bg-blue-600 border-blue-600 text-white'
                                  : 'border-slate-300 dark:border-slate-600'
                              }`}
                            >
                              {isChecked && <Check size={11} strokeWidth={3} />}
                            </div>
                            <span className="truncate">{cleanName}</span>
                          </div>
                          {badge.isBusy && (
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded-md font-mono ${
                                badge.color === 'amber'
                                  ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                                  : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300 dark:border-rose-800'
                              }`}
                            >
                              {badge.color === 'amber' ? '⚠️ ' : '🔴 '}{badge.label}
                            </span>
                          )}
                          {!badge.isBusy && (
                            <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-normal">
                              🟢 ว่าง
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              {/* KI Mismatch 2-Step Confirmation Box */}
              {pendingSubmitConfirm && kiIntegrity.hasAlert && (
                <div className="px-5 py-2 border-t border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 flex-shrink-0">
                  <KiSubmitConfirmBox
                    kiKey={kiIntegrity.matched?.displayKi || ki}
                    submitting={submittingStart}
                    onCancel={() => setPendingSubmitConfirm(false)}
                    onConfirm={() => {
                      setPendingSubmitConfirm(false)
                      handleStartJob()
                    }}
                  />
                </div>
              )}

              {/* Modal Footer Actions */}
              <div className="flex items-center justify-end gap-2 px-5 py-3 bg-slate-50 dark:bg-slate-900/60 border-t border-slate-200 dark:border-slate-800 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  disabled={submittingStart}
                  className="btn-outline px-4 py-2 text-xs font-semibold cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={submittingStart || (pendingSubmitConfirm && kiIntegrity.hasAlert)}
                  className="btn-primary px-4 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-md shadow-blue-500/20"
                >
                  <Send size={14} />
                  <span>{submittingStart ? 'กำลังบันทึก...' : 'ยืนยันเปิดใบสั่งงาน (เริ่มงาน)'}</span>
                </button>
              </div>
            </form>
          </div>
        </Modal>
      )}
    </>
  )
}
