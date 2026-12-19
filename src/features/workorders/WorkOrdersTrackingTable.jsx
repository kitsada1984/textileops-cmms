import { useState, useEffect } from 'react'
import { AlertTriangle, ArrowUpRight, CheckCircle2, ClipboardCheck, Clock, Eye, ListFilter } from 'lucide-react'
import { JOB_TYPE_META, filterTrackingRows } from './workOrderDashboardStats.js'

const TYPE_META_BY_KEY = Object.fromEntries(JOB_TYPE_META.map((t) => [t.key, t]))

const TYPE_BADGE_CLASSES = {
  REPAIR: 'bg-blue-500/12 text-blue-600 dark:text-blue-400 border-blue-500/30',
  DESIGN: 'bg-purple-500/12 text-purple-600 dark:text-purple-400 border-purple-500/30',
  PM: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  SETUP: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 border-indigo-500/30',
}

function StepSegments({ step = 1, isCompleted = false, isCancelled = false }) {
  return (
    <div className="flex items-center gap-1 w-28">
      {[1, 2, 3, 4].map((idx) => {
        let segClass = 'bg-slate-200 dark:bg-slate-800'
        if (isCancelled) {
          segClass = 'bg-slate-400 dark:bg-slate-600'
        } else if (isCompleted || idx < step) {
          segClass = 'bg-emerald-500'
        } else if (idx === step) {
          segClass = 'bg-amber-500'
        }
        return <div key={idx} className={`flex-1 h-1.5 rounded-full ${segClass}`} />
      })}
    </div>
  )
}

function SourceTag({ task }) {
  const isPureRR = task.source === 'REPAIR_REQUEST'
  return (
    <span
      className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded ml-1.5 align-middle ${
        isPureRR
          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
          : task.isFromRepair
            ? 'bg-teal-500/15 text-teal-600 dark:text-teal-400'
            : 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
      }`}
    >
      {task.sourceLabel}
    </span>
  )
}

function TaskDetailPopoverPanel({ task, isHoverPreview, onNavigateToTask }) {
  if (!task) {
    return (
      <div className="p-5 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs" style={{ color: 'var(--text-500)' }}>
        เอาเมาส์ชี้หรือคลิกที่รายการงานด้านซ้ายเพื่อดูรายละเอียดเชิงลึก
      </div>
    )
  }

  const tm = TYPE_META_BY_KEY[task.jobType] || TYPE_META_BY_KEY.REPAIR
  const statusLabel = task.statusMeta.isRejected ? 'ไม่อนุมัติ(RR)' : task.statusMeta.label

  return (
    <div
      data-testid="task-detail-popover"
      className="p-4 rounded-2xl border-2 border-blue-500/70 bg-blue-50/40 dark:bg-slate-900/95 shadow-xl space-y-3 lg:sticky lg:top-4"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-amber-400 text-slate-950">
          <Eye size={12} />
          {isHoverPreview ? `รายละเอียดเมื่อชี้ ${task.code}` : `รายละเอียด ${task.code}`}
        </span>
        {onNavigateToTask && (
          <button
            type="button"
            onClick={() => onNavigateToTask(task)}
            className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <span>ไปที่รายการ</span>
            <ArrowUpRight size={12} />
          </button>
        )}
      </div>

      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <div className="font-mono text-sm font-black text-blue-600 dark:text-blue-400 flex flex-wrap items-center gap-1">
            <span>{task.code}</span>
            <span className="text-xs font-bold" style={{ color: 'var(--text-700)' }}>· {tm.icon} {tm.title}</span>
          </div>
          <div className="text-xs font-bold mt-1" style={{ color: 'var(--text-900)' }}>
            เครื่อง {task.mc}
            {task.location ? ` (โซน ${task.location})` : ''}
            {task.ki ? ` · KI-${task.ki}` : ''}
            {task.design ? ` · ${task.design}` : ''}
          </div>
        </div>

        {!task.isCancelled && (
          <span
            className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border whitespace-nowrap ${
              task.sla.isOverdue
                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/35'
                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/35'
            }`}
          >
            {task.sla.isOverdue ? '⚠️ เกิน SLA' : '✅ ทัน SLA'}
          </span>
        )}
        {task.isCancelled && (
          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full border bg-slate-500/15 text-slate-500 border-slate-500/30 whitespace-nowrap">
            ⚪ {statusLabel}
          </span>
        )}
      </div>

      <div className="p-2.5 rounded-xl bg-white/90 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs">
        <div className="text-[10px] font-bold mb-1" style={{ color: 'var(--text-400)' }}>
          รายละเอียดอาการเสีย / งานที่ดำเนินการ
        </div>
        <div className="leading-relaxed break-words" style={{ color: 'var(--text-800)' }}>
          {task.details}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="p-2.5 rounded-xl bg-white/90 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
          <div className="text-[10px] font-bold" style={{ color: 'var(--text-400)' }}>ช่างผู้รับผิดชอบ &amp; สถานะ</div>
          <div className="font-bold mt-0.5 truncate" style={{ color: 'var(--text-900)' }}>
            👷 {task.technicians || 'ยังไม่ระบุช่าง'} · {statusLabel}
          </div>
        </div>
        <div className="p-2.5 rounded-xl bg-white/90 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
          <div className="text-[10px] font-bold" style={{ color: 'var(--text-400)' }}>สาเหตุปัญหา (Root Cause)</div>
          <div className="font-bold mt-0.5 truncate" style={{ color: 'var(--text-900)' }}>
            {task.problemCause || 'ยังไม่ระบุ'}
          </div>
        </div>
        <div className="p-2.5 rounded-xl bg-white/90 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
          <div className="text-[10px] font-bold" style={{ color: 'var(--text-400)' }}>วันที่เริ่ม - จบงาน</div>
          <div className="font-mono font-bold mt-0.5" style={{ color: 'var(--text-900)' }}>
            {task.startDate || '-'} {task.endDate ? `→ ${task.endDate}` : ''}
          </div>
        </div>
        <div className="p-2.5 rounded-xl bg-white/90 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
          <div className="text-[10px] font-bold" style={{ color: 'var(--text-400)' }}>เวลาทำสะสม / เป้า SLA</div>
          <div className={`font-mono font-bold mt-0.5 ${!task.isCancelled && task.sla.isOverdue ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
            {task.workingHours > 0 ? `${task.workingHours.toFixed(1)} ชม.` : `${task.sla.netHoursDecimal || 0} ชม.`} / เป้า {task.sla.targetHours || 12} ชม.
          </div>
        </div>
      </div>

      {task.latestLog?.details && (
        <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200">
          <b>📝 อัปเดตล่าสุด{task.latestLog.date ? ` (${task.latestLog.date})` : ''}:</b> {task.latestLog.details}
        </div>
      )}
    </div>
  )
}

/**
 * Progress tracking table unifying Work Orders & Repair Requests (including COMPLETED & CANCELLED)
 * with hover/tap detail popovers and quick status/source filter chips.
 */
export function WorkOrdersTrackingTable({
  tasks = [],
  displayYear,
  selectedMonth = null,
  selectedMonthLabel = '',
  statusFilter = '',
  onClearMonth,
  onClearStatusFilter,
  onNavigateToTask,
  displayLimit = 25,
}) {
  const [quickChip, setQuickChip] = useState('ALL')
  const [hoveredKey, setHoveredKey] = useState(null)
  const [pinnedKey, setPinnedKey] = useState(null)
  const [showAllRows, setShowAllRows] = useState(false)

  useEffect(() => {
    setShowAllRows(false)
  }, [displayLimit, selectedMonth, displayYear, statusFilter, quickChip])

  const monthScoped = filterTrackingRows(tasks, { selectedMonth, displayYear, quickChip: 'ALL', statusFilter })
  const allCount = monthScoped.length
  const pendingOverdueCount = monthScoped.filter((t) => t.isActive || t.sla.isOverdue).length
  const rrCount = monthScoped.filter((t) => t.isFromRepair || t.source === 'REPAIR_REQUEST').length
  const completedCount = monthScoped.filter((t) => t.isCompleted).length
  const cancelledCount = monthScoped.filter((t) => t.isCancelled).length

  const filteredRows = filterTrackingRows(tasks, { selectedMonth, displayYear, quickChip, statusFilter })
  const limitNumber = displayLimit === 'ALL' ? Infinity : (typeof displayLimit === 'number' ? displayLimit : 25)
  const visibleRows = (showAllRows || displayLimit === 'ALL') ? filteredRows : filteredRows.slice(0, limitNumber)

  const hoveredTask = filteredRows.find((t) => t.key === hoveredKey) || null
  const pinnedTask = filteredRows.find((t) => t.key === pinnedKey) || null
  const inspectedTask = hoveredTask || pinnedTask || filteredRows[0] || null

  const chips = [
    { key: 'ALL', label: `ทั้งหมด (${allCount})`, icon: null },
    { key: 'PENDING_OR_OVERDUE', label: `ค้าง/เกิน SLA (${pendingOverdueCount})`, icon: <AlertTriangle size={12} className="text-amber-500" /> },
    { key: 'REPAIR_REQUEST', label: `จากแจ้งซ่อม (${rrCount})`, icon: <Clock size={12} className="text-rose-500" /> },
    { key: 'COMPLETED', label: `สำเร็จ (${completedCount})`, icon: <CheckCircle2 size={12} className="text-emerald-500" /> },
    { key: 'CANCELLED', label: `ยกเลิก (${cancelledCount})`, icon: null },
  ]

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1.55fr_1fr] gap-4 items-start">
      <div className="card p-4 sm:p-5 border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-extrabold flex items-center gap-2" style={{ color: 'var(--text-900)' }}>
              <ClipboardCheck size={17} className="text-blue-500" />
              <span>รายการติดตามความคืบหน้างานทุกสถานะ</span>
              {selectedMonthLabel && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-400 font-bold">
                  {selectedMonthLabel}
                </span>
              )}
            </h2>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-500)' }}>
              เอาเมาส์ชี้แถวงาน (หรือแตะบนมือถือ) เพื่อดูรายละเอียดเชิงลึกด้านขวา ไม่ต้องกดเปลี่ยนหน้า
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {selectedMonth && onClearMonth && (
              <button
                type="button"
                onClick={onClearMonth}
                className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-400 cursor-pointer"
              >
                เดือน {selectedMonthLabel} ×
              </button>
            )}
            {(() => {
              const activeStatusLabel = Array.isArray(statusFilter)
                ? statusFilter.filter(Boolean).join(', ')
                : statusFilter
              return activeStatusLabel && onClearStatusFilter ? (
                <button
                  type="button"
                  onClick={onClearStatusFilter}
                  className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-purple-500/15 text-purple-600 dark:text-purple-400 cursor-pointer"
                >
                  สถานะ: {activeStatusLabel} ×
                </button>
              ) : null
            })()}
          </div>
        </div>

        {/* Quick Filter Chips (Single-row horizontal scroll) */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 select-none whitespace-nowrap">
          <ListFilter size={13} className="text-slate-400 mr-0.5" />
          {chips.map((ch) => (
            <button
              key={ch.key}
              type="button"
              onClick={() => setQuickChip(ch.key)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                quickChip === ch.key
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-blue-400'
              }`}
            >
              {ch.icon}
              <span>{ch.label}</span>
            </button>
          ))}
        </div>

        {visibleRows.length === 0 ? (
          <div className="py-10 text-center text-xs rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-dashed border-slate-200 dark:border-slate-800" style={{ color: 'var(--text-500)' }}>
            ไม่พบใบสั่งงานหรือใบแจ้งซ่อมตามตัวกรองที่เลือก
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px]" style={{ color: 'var(--text-500)' }}>
                    <th className="py-2 px-2.5 font-extrabold">รหัสงาน / ที่มา / เครื่อง</th>
                    <th className="py-2 px-2 font-extrabold">ประเภท</th>
                    <th className="py-2 px-2 font-extrabold">รายละเอียดย่อ</th>
                    <th className="py-2 px-2 font-extrabold">ความคืบหน้า (4 ขั้น)</th>
                    <th className="py-2 px-2 font-extrabold">วันที่เริ่ม</th>
                    <th className="py-2 px-2 font-extrabold">สถานะ</th>
                  </tr>
                </thead>
                <tbody onMouseLeave={() => setHoveredKey(null)}>
                  {visibleRows.map((task) => {
                    const tm = TYPE_META_BY_KEY[task.jobType] || TYPE_META_BY_KEY.REPAIR
                    const isFocused = inspectedTask?.key === task.key
                    return (
                      <tr
                        key={task.key}
                        data-testid={`tracking-row-${task.code}`}
                        onMouseEnter={() => setHoveredKey(task.key)}
                        onClick={() => setPinnedKey(task.key)}
                        className={`border-b border-slate-100 dark:border-slate-800/70 transition-colors cursor-pointer ${
                          isFocused ? 'bg-blue-500/10' : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                        }`}
                      >
                        <td className="py-2.5 px-2.5">
                          <div className="font-mono font-black text-blue-600 dark:text-blue-400 whitespace-nowrap">
                            {task.code}
                            <SourceTag task={task} />
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 text-[11px]">
                            <span className="font-mono font-bold px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800" style={{ color: 'var(--text-900)' }}>
                              {task.mc}
                            </span>
                            {task.ki && <span style={{ color: 'var(--text-500)' }}>KI-{task.ki}</span>}
                          </div>
                        </td>
                        <td className="py-2.5 px-2">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${TYPE_BADGE_CLASSES[task.jobType] || TYPE_BADGE_CLASSES.REPAIR}`}>
                            {tm.icon} {tm.shortLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 max-w-[180px] truncate" style={{ color: 'var(--text-700)' }} title={task.details}>
                          {task.details}
                        </td>
                        <td className="py-2.5 px-2">
                          <StepSegments step={task.stepInfo.step} isCompleted={task.isCompleted} isCancelled={task.isCancelled} />
                          <div className="text-[10px] mt-1 font-semibold truncate max-w-[150px]" style={{ color: 'var(--text-500)' }}>
                            {task.stepInfo.label}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 font-mono text-[11px] whitespace-nowrap" style={{ color: 'var(--text-600)' }}>
                          {task.startDate || task.dateKey || '-'}
                        </td>
                        <td className="py-2.5 px-2">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${task.statusMeta.badgeClass}`}>
                            <span className="w-1.5 h-1.5 rounded-full" style={{ background: task.statusMeta.dotColor }} />
                            {task.statusMeta.isRejected ? 'ไม่อนุมัติ(RR)' : task.statusMeta.label}
                          </span>
                          {!task.isCancelled && task.sla.isOverdue && (
                            <div className="text-[10px] text-rose-500 font-bold mt-0.5 whitespace-nowrap">⚠️ เกิน SLA</div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden space-y-2">
              {visibleRows.map((task) => {
                const isFocused = inspectedTask?.key === task.key
                return (
                  <button
                    key={task.key}
                    type="button"
                    onClick={() => setPinnedKey(task.key)}
                    className={`w-full text-left p-3 rounded-xl border transition-all space-y-1.5 cursor-pointer ${
                      isFocused ? 'border-blue-500 bg-blue-500/10' : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-black text-blue-600 dark:text-blue-400">
                        {task.code}
                        <SourceTag task={task} />
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${task.statusMeta.badgeClass}`}>
                          {task.statusMeta.isRejected ? 'ไม่อนุมัติ(RR)' : task.statusMeta.label}
                        </span>
                        {!task.isCancelled && task.sla.isOverdue && (
                          <span className="text-[10px] text-rose-500 font-bold whitespace-nowrap">⚠️ เกิน SLA</span>
                        )}
                      </div>
                    </div>
                    <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-800)' }}>
                      {task.mc} · {task.details}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <StepSegments step={task.stepInfo.step} isCompleted={task.isCompleted} isCancelled={task.isCancelled} />
                      <span className="font-mono text-[10px]" style={{ color: 'var(--text-500)' }}>{task.startDate || task.dateKey || '-'}</span>
                    </div>
                  </button>
                )
              })}
            </div>

            {filteredRows.length > (limitNumber || 25) && (
              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => setShowAllRows((prev) => !prev)}
                  className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  {showAllRows ? `ย่อแสดง ${limitNumber} รายการแรก` : `แสดงทั้งหมด (${filteredRows.length} รายการ)`}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Right Column: Live Hover / Tap Detail Popover Panel */}
      <TaskDetailPopoverPanel
        task={inspectedTask}
        isHoverPreview={Boolean(hoveredTask)}
        onNavigateToTask={onNavigateToTask}
      />
    </div>
  )
}
