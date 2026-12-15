import { useEffect, useState } from 'react'
import { format } from 'date-fns'
import { Check } from 'lucide-react'
import Modal from '../../components/ui/Modal'
import { WORK_ORDER_STATUS_OPTIONS, WORK_ORDER_STATUS_SELECT_OPTIONS, getWorkOrderStatusMeta, isActiveTechnician, isAdminUser } from './workOrderNormalize.js'
import { canUserCompleteJob } from './workOrderPermissions.js'
import { PROBLEM_CAUSE_OPTIONS } from '../../constants/problemCause'
import { toDateInputValue, toTimeInputValue, combineDateTimeInput, recomputeDurationForEdit } from './workOrderEdit.js'
import { getTechnicianBadgeInfo } from './workOrderTechAvailability.js'

// Date-time section extracted to keep the modal under the complexity gate.
// Same admin gate + input convention as WorkOrdersCompleteModal.
function EditDateFields({ editJob, setEditJob, canEditDate }) {
  const hint = !canEditDate && <span className="font-normal">(เฉพาะ admin แก้ไขได้)</span>
  return (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <label className="label">วันเริ่มงาน {hint}</label>
        <input
          type="date"
          aria-label="วันเริ่มงาน"
          value={toDateInputValue(editJob.DateStart)}
          onChange={(e) => {
            const nextDate = e.target.value
            const nextTime = toTimeInputValue(editJob.StartTime) || '08:00'
            const iso = combineDateTimeInput(nextDate, nextTime)
            setEditJob({
              ...editJob,
              DateStart: nextDate,
              StartDate: nextDate,
              ...(iso ? { StartTimestamp: iso } : {}),
            })
          }}
          className="input font-mono"
          disabled={!canEditDate}
        />
      </div>
      <div>
        <label className="label">เวลาเริ่มงาน</label>
        <input
          type="time"
          aria-label="เวลาเริ่มงาน"
          value={toTimeInputValue(editJob.StartTime)}
          onChange={(e) => {
            const dateVal = toDateInputValue(editJob.DateStart) || format(new Date(), 'yyyy-MM-dd')
            const iso = combineDateTimeInput(dateVal, e.target.value)
            setEditJob({
              ...editJob,
              DateStart: dateVal,
              StartDate: dateVal,
              StartTime: iso,
              ...(iso ? { StartTimestamp: iso } : {}),
            })
          }}
          className="input font-mono"
          disabled={!canEditDate}
        />
      </div>
      <div>
        <label className="label">วันจบงาน {hint}</label>
        <input
          type="date"
          aria-label="วันจบงาน"
          value={toDateInputValue(editJob.EndDate)}
          onChange={(e) => setEditJob({ ...editJob, EndDate: e.target.value })}
          className="input font-mono"
          disabled={!canEditDate}
        />
      </div>
      <div>
        <label className="label">เวลาจบงาน</label>
        <input
          type="time"
          aria-label="เวลาจบงาน"
          value={toTimeInputValue(editJob.EndTime)}
          onChange={(e) => {
            const dateVal = toDateInputValue(editJob.EndDate) || format(new Date(), 'yyyy-MM-dd')
            const iso = combineDateTimeInput(dateVal, e.target.value)
            setEditJob({ ...editJob, EndDate: dateVal, EndTime: iso, EndTimestamp: iso, DateEnd: iso })
          }}
          className="input font-mono"
          disabled={!canEditDate}
        />
      </div>
    </div>
  )
}

// Registry rows can carry a trailing space (seed data); the assigned list is
// trimmed, so compare/toggle the trimmed registry name.
function registryTechName(tech) {
  return String(tech?.Name || '').trim()
}

// Edit-job modal moved verbatim from WorkOrders (props only).
export function WorkOrdersEditModal({ editModalOpen, editJob, editTechs, editSubmitting, setEditJob, setEditModalOpen, handleEditJob, toggleEditTechSelection, technicians, inUseMachines, matchedEditActiveMachine, canEditDate = true, user = null, techAvailabilityMap = {}, onEditStatusChange = null }) {
  const [durationPreview, setDurationPreview] = useState(null)
  // CANCELLED is not a selectable status (it needs the reason modal); a row that
  // is already cancelled still renders its current value, disabled.
  // BUG-048: a cancelled row must be reopened before it can be completed.
  const statusIsCancelled = getWorkOrderStatusMeta(editJob?.Status).isCancelled
  const statusOptions = statusIsCancelled
    ? WORK_ORDER_STATUS_OPTIONS.filter((opt) => opt.value !== 'COMPLETED')
    : WORK_ORDER_STATUS_SELECT_OPTIONS

  useEffect(() => {
    setDurationPreview(null)
  }, [editModalOpen, editJob?.id, editJob?.Job_ID])
  const handleRecalc = () => {
    const d = recomputeDurationForEdit(editJob)
    if (!d) return
    setDurationPreview(d)
    setEditJob({
      ...editJob,
      Duration: d.netHoursDecimal,
      WorkingHoursDecimal: d.netHoursDecimal,
      WorkingDurationText: d.daysText || (typeof d.daysCount === 'number' ? `${d.daysCount} วัน` : d.netDurationText),
      GrossDurationHours: d.grossHoursDecimal,
      GrossDurationText: d.grossDurationText,
      OffShiftDurationHours: d.offShiftHoursDecimal,
      OffShiftDurationText: d.offShiftDurationText,
      SundayDurationHours: d.sundayHoursDecimal,
      SundayDurationText: d.sundayDurationText,
      LostDurationHours: d.lostHoursDecimal,
      LostDurationText: d.lostDurationText,
    })
  }
  return (
    <>
      {editModalOpen && editJob && (
        <Modal
          open={editModalOpen}
          onClose={() => !editSubmitting && setEditModalOpen(false)}
          title={`แก้ไขใบสั่งงาน ${editJob.Job_ID || editJob['Job ID']}`}
        >
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label flex items-center justify-between">
                  <span>รหัสเครื่อง (M/C)</span>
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
                  value={editJob.MC || ''}
                  onChange={(e) => setEditJob({ ...editJob, MC: e.target.value })}
                  className="input font-mono font-bold uppercase"
                />
                {matchedEditActiveMachine && (
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 bg-emerald-50/70 dark:bg-emerald-950/30 px-2 py-0.5 rounded-md border border-emerald-200/80 dark:border-emerald-800/60 animate-fadeIn">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0 inline-block animate-pulse" />
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">In-use</span>
                    {matchedEditActiveMachine.location && (
                      <span>· โซน: <b className="text-slate-800 dark:text-slate-200">{matchedEditActiveMachine.location}</b></span>
                    )}
                    {matchedEditActiveMachine.serial && (
                      <span>· ซีเรียล: <span className="font-mono">{matchedEditActiveMachine.serial}</span></span>
                    )}
                    {(matchedEditActiveMachine.diameter || matchedEditActiveMachine.gauge) && (
                      <span>· ขนาด: <span className="font-mono">{matchedEditActiveMachine.diameter ? `${matchedEditActiveMachine.diameter}"` : ''} {matchedEditActiveMachine.gauge ? `${matchedEditActiveMachine.gauge}G` : ''}</span></span>
                    )}
                  </div>
                )}
              </div>
              <div>
                <label className="label">รหัสงาน (KI)</label>
                <input
                  type="text"
                  value={editJob.KI || ''}
                  onChange={(e) => setEditJob({ ...editJob, KI: e.target.value })}
                  className="input font-mono font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="label">แบบงาน (Design)</label>
                <input
                  type="text"
                  value={editJob.Design || ''}
                  onChange={(e) => setEditJob({ ...editJob, Design: e.target.value })}
                  className="input"
                />
              </div>
              <div>
                <label className="label">เลขม้วน (Roll No)</label>
                <input
                  type="number"
                  inputMode="numeric"
                  value={editJob.RollNo ?? editJob.roll_no ?? ''}
                  onChange={(e) => setEditJob({ ...editJob, RollNo: e.target.value, roll_no: e.target.value })}
                  className="input font-mono"
                />
              </div>
              <div>
                <label className="label">สาเหตุปัญหา (Root Cause)</label>
                <select
                  value={editJob.ProblemCause ?? editJob.problem_cause ?? ''}
                  onChange={(e) => setEditJob({ ...editJob, ProblemCause: e.target.value, problem_cause: e.target.value })}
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
              <div>
                <label className="label">ประเภทงาน (Job Type)</label>
                <select
                  value={editJob.JobType || 'REPAIR'}
                  onChange={(e) => setEditJob({ ...editJob, JobType: e.target.value })}
                  className="select font-semibold"
                >
                  <option value="REPAIR">🛠️ แจ้งซ่อม (Repair)</option>
                  <option value="DESIGN">🎨 ปรับแบบ (Design)</option>
                  <option value="PM">🧹 PM / ล้างเครื่อง</option>
                  <option value="SETUP">⚙️ เตรียมเครื่อง (Setup)</option>
                </select>
              </div>
              <div>
                <label className="label">สถานะ (Status)</label>
                <select
                  value={getWorkOrderStatusMeta(editJob.Status).value}
                  onChange={(e) => {
                    const nextStatusVal = e.target.value
                    if (typeof onEditStatusChange === 'function') {
                      onEditStatusChange(nextStatusVal)
                    } else {
                      const baseline = editJob._prevStatus ?? editJob.Status
                      const statusTouched =
                        getWorkOrderStatusMeta(nextStatusVal).value !== getWorkOrderStatusMeta(baseline).value
                      setEditJob({ ...editJob, Status: nextStatusVal, statusTouched })
                    }
                  }}
                  className="select font-semibold"
                >
                  {statusOptions.map((opt) => {
                    const wasAlreadyCompleted = getWorkOrderStatusMeta(editJob._prevStatus).isCompleted
                    const isLocked = opt.value === 'COMPLETED' && !wasAlreadyCompleted && user && !canUserCompleteJob(editJob, user)
                    return (
                      <option key={opt.value} value={opt.value} disabled={isLocked || opt.value === 'CANCELLED'}>
                        {opt.fullLabel} {isLocked ? '(🔒 ล็อกสิทธิ์จบงาน)' : ''}
                      </option>
                    )
                  })}
                </select>
              </div>
            </div>

            <EditDateFields editJob={editJob} setEditJob={setEditJob} canEditDate={canEditDate} />

            {canEditDate && (
              <div className="flex flex-col gap-2 p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold" style={{ color: 'var(--text-700)' }}>
                    คำนวณ Duration ใหม่ (สูตรเดียวกับตอนจบงาน)
                  </span>
                  <button
                    type="button"
                    onClick={handleRecalc}
                    className="btn-outline"
                    style={{ fontSize: 11, padding: '4px 12px' }}
                  >
                    คำนวณ Duration ใหม่
                  </button>
                </div>
                {durationPreview && (
                  <div data-testid="duration-preview" className="font-mono text-[11px]" style={{ color: 'var(--text-700)' }}>
                    รวม: {durationPreview.grossDurationText} · สุทธิ: {durationPreview.netDurationText}
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="label">รายละเอียด / อาการเสียงานซ่อม</label>
              <input
                type="text"
                placeholder="ระบุอาการเสีย หรือรายละเอียดการปรับแต่ง..."
                value={editJob.Comment || editJob.Details || editJob.details || editJob.Problem || ''}
                onChange={(e) => {
                  const val = e.target.value
                  setEditJob({
                    ...editJob,
                    Comment: val,
                    Details: val,
                    details: val,
                    Problem: val,
                    Detail: val,
                  })
                }}
                className="input"
              />
            </div>

            {/* Technicians Checklist */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="label mb-0">ช่างปรับผู้ปฏิบัติงาน</label>
                {editTechs.length === 0 && (
                  <span className="text-[10.5px] font-semibold text-amber-600 dark:text-amber-400">
                    🟠 ยังไม่ระบุช่าง (สถานะจะปรับเป็นรอช่างอัตโนมัติ)
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 max-h-40 overflow-y-auto">
                {technicians
                  .filter((t) => editTechs.includes(registryTechName(t)) || isActiveTechnician(t))
                  .map((t, idx) => {
                  const cleanName = registryTechName(t)
                  const isChecked = editTechs.includes(cleanName)
                  const isAdm = canEditDate || isAdminUser(user)
                  const badge = getTechnicianBadgeInfo(cleanName, techAvailabilityMap, {
                    isAdmin: isAdm,
                    currentAssignedTechs: editTechs,
                    allowBusyTransfer: true,
                  })
                  const disabled = !badge.canSelect

                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        if (!disabled) toggleEditTechSelection(cleanName)
                      }}
                      className={`flex flex-col items-start gap-1 p-2 rounded-xl text-left text-xs font-semibold transition-all border ${
                        disabled
                          ? 'opacity-60 bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-400 cursor-not-allowed'
                          : isChecked && badge.isTransferable
                            ? 'bg-amber-500/15 border-amber-500 text-amber-700 dark:text-amber-300 shadow-xs cursor-pointer'
                            : isChecked
                              ? 'bg-blue-500/15 border-blue-500 text-blue-600 dark:text-blue-400 shadow-xs cursor-pointer'
                              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-slate-300 cursor-pointer'
                      }`}
                      title={
                        disabled
                          ? `ช่าง ${cleanName} ${badge.label}`
                          : badge.isTransferable
                            ? `คลิกเพื่อโยกย้ายช่าง ${cleanName} จาก ${badge.machineMc || 'เครื่องอื่น'} มาปฏิบัติงานนี้`
                            : ''
                      }
                    >
                      <div className="flex items-center gap-2 w-full">
                        <div
                          className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                            isChecked && badge.isTransferable
                              ? 'bg-amber-600 border-amber-600 text-white'
                              : isChecked
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'border-slate-300'
                          }`}
                        >
                          {isChecked && <Check size={10} strokeWidth={3} />}
                        </div>
                        <span className="truncate">{cleanName}</span>
                      </div>
                      {badge.isBusy && (
                        <span
                          className={`text-[9px] px-1.5 py-0.5 rounded font-mono ${
                            badge.color === 'blue'
                              ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                              : isChecked && badge.isTransferable
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
                                : badge.color === 'amber'
                                  ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                                  : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                          }`}
                        >
                          {isChecked && badge.isTransferable
                            ? `🔄 ย้ายจาก ${badge.machineMc || 'งานอื่น'}`
                            : `${badge.color === 'blue' ? '🛠️ ' : badge.color === 'amber' ? '⚠️ ' : '🔴 '}${badge.label}${badge.isTransferable ? ' (ย้ายได้)' : ''}`}
                        </span>
                      )}
                      {!badge.isBusy && (
                        <span className="text-[9px] text-emerald-600 dark:text-emerald-400 font-normal">
                          🟢 ว่าง
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
              {(() => {
                const editStatusMeta = getWorkOrderStatusMeta(editJob?.Status)
                if (editStatusMeta.isCompleted || editStatusMeta.isCancelled || editStatusMeta.value === 'WAITING_TECH') {
                  return null
                }
                const selectedTransfers = editTechs
                  .map((name) => {
                    const info = techAvailabilityMap[name]
                    return info?.isBusy ? `${name} (${info.machineMc || 'งานอื่น'})` : null
                  })
                  .filter(Boolean)
                if (selectedTransfers.length === 0) return null
                return (
                  <div
                    data-testid="edit-transfer-notice"
                    className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-[11px] font-semibold text-amber-800 dark:text-amber-200"
                  >
                    🔄 เมื่อบันทึก จะโยกย้ายช่าง {selectedTransfers.join(', ')} ออกจากเครื่องเดิมอัตโนมัติ (หากเครื่องเดิมไม่มีช่างเหลือและกำลังทำงานอยู่ สถานะจะเปลี่ยนเป็น "รอช่าง" อัตโนมัติ)
                  </div>
                )
              })()}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => !editSubmitting && setEditModalOpen(false)}
                disabled={editSubmitting}
                className="btn-outline"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleEditJob}
                disabled={editSubmitting}
                className="btn-primary"
              >
                <Check size={14} />
                <span>{editSubmitting ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}</span>
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
