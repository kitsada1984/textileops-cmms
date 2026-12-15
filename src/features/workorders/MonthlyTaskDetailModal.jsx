import { useEffect } from 'react'
import {
  X,
  ArrowUpRight,
  Calendar,
  Clock,
  Wrench,
  Cpu,
  Layers,
  MapPin,
  User,
} from 'lucide-react'
import { JOB_TYPE_META } from './workOrderDashboardStats.js'

const TYPE_META_BY_KEY = Object.fromEntries(JOB_TYPE_META.map((t) => [t.key, t]))

/**
 * Modal Popup displaying complete task details when clicking on machine name or Gantt bar.
 * Ensures zero data loss without cluttering the main timeline schedule grid.
 */
export function MonthlyTaskDetailModal({ task, onClose, onNavigateToTask }) {
  useEffect(() => {
    if (!task) return undefined
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [task, onClose])

  if (!task) return null

  const tm = TYPE_META_BY_KEY[task.jobType] || TYPE_META_BY_KEY.REPAIR

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="monthly-task-modal-title"
      data-testid="inspected-task-panel"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80">
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
              <Cpu size={18} />
            </span>
            <div>
              <h3
                id="monthly-task-modal-title"
                className="text-sm sm:text-base font-black text-slate-900 dark:text-slate-100 font-mono"
              >
                {task.mc} · {task.code}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {task.sourceLabel || 'ใบสั่งงาน'} · {tm.shortLabel}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                task.statusMeta?.badgeClass || 'badge-slate'
              }`}
            >
              {task.statusMeta?.isRejected ? 'ไม่อนุมัติ(RR)' : (task.statusMeta?.label || task.status)}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="ปิดหน้าต่างรายละเอียด"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          {/* Machine & Design Grid */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60">
              <div className="text-[10px] font-bold text-slate-400 flex items-center gap-1">
                <Cpu size={12} />
                <span>เครื่องจักร (M/C)</span>
              </div>
              <div className="font-extrabold text-sm text-slate-900 dark:text-slate-100 font-mono mt-0.5">
                {task.mc}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60">
              <div className="text-[10px] font-bold text-slate-400 flex items-center gap-1">
                <Layers size={12} />
                <span>เลขที่ KI</span>
              </div>
              <div className="font-extrabold text-sm text-slate-900 dark:text-slate-100 font-mono mt-0.5">
                {task.ki ? `KI-${task.ki}` : '—'}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 col-span-2">
              <div className="text-[10px] font-bold text-slate-400">ลายผ้า (Design)</div>
              <div className="font-extrabold text-sm text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                🎨 {task.design || 'ไม่ระบุลายผ้า'}
              </div>
            </div>
          </div>

          {/* Dates & Duration & SLA */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Calendar size={13} className="text-blue-500" />
                <span>กำหนดการทำงาน</span>
              </div>
              {!task.isCancelled && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    task.sla?.isOverdue
                      ? 'bg-rose-500/10 text-rose-600 border-rose-500/30'
                      : 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30'
                  }`}
                >
                  {task.sla?.isOverdue ? 'เกินกำหนด SLA' : 'ทันกำหนด SLA'}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-xs">
              <div>
                <span className="text-[10px] text-slate-400 block">วันเริ่มงาน:</span>
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  {task.startDate || '—'}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block">วันจบงาน:</span>
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  {task.endDate || (task.isCancelled ? 'ยกเลิก' : task.isCompleted ? '—' : 'กำลังทำ')}
                </span>
              </div>
            </div>

            {task.workingHours > 0 && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 pt-1 border-t border-slate-200/60 dark:border-slate-700/60">
                <Clock size={12} />
                <span>ชั่วโมงทำงานสะสม: {task.workingHours} ชม.</span>
              </div>
            )}
          </div>

          {/* Technician & Location */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60">
              <div className="text-[10px] font-bold text-slate-400 flex items-center gap-1">
                <User size={12} />
                <span>ช่างผู้รับผิดชอบ</span>
              </div>
              <div className="font-bold text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                👷 {task.technicians || 'ยังไม่ระบุช่าง'}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60">
              <div className="text-[10px] font-bold text-slate-400 flex items-center gap-1">
                <MapPin size={12} />
                <span>โซน / โรงงาน</span>
              </div>
              <div className="font-bold text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                {task.location || '—'}
              </div>
            </div>
          </div>

          {/* Problem Details */}
          {task.details && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 space-y-1">
              <div className="text-[10px] font-bold text-slate-400 flex items-center gap-1">
                <Wrench size={12} />
                <span>รายละเอียดงาน / ปัญหาที่บันทึก</span>
              </div>
              <p className="text-slate-800 dark:text-slate-200 leading-relaxed text-xs">
                {task.details}
              </p>
            </div>
          )}

          {/* Latest Daily Progress Log */}
          {task.latestLog?.details && (
            <div
              data-testid="monthly-modal-latest-log"
              className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200"
            >
              <b>📝 อัปเดตความคืบหน้าล่าสุด{task.latestLog.date ? ` (${task.latestLog.date})` : ''}:</b>{' '}
              {task.latestLog.details}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80">
          <button
            type="button"
            onClick={onClose}
            className="btn-outline text-xs px-4 py-2 cursor-pointer font-bold"
          >
            ปิด
          </button>

          {onNavigateToTask && (
            <button
              type="button"
              onClick={() => {
                onClose()
                onNavigateToTask(task)
              }}
              className="btn-primary text-xs px-4 py-2 flex items-center gap-1.5 cursor-pointer font-bold"
            >
              <span>ไปที่ใบสั่งงาน</span>
              <ArrowUpRight size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
