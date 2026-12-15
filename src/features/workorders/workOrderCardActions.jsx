import { CalendarClock, CheckCircle2, Clock, Pause, Pencil, Printer, Trash2 } from 'lucide-react'
import { getWorkOrderStatusMeta, isDeletedRecord } from './workOrderNormalize.js'

export function WorkOrderCardActions({
  job,
  sla,
  isCompleted,
  dailyLogs = [],
  canEdit,
  canDelete,
  onInterruption,
  onComplete,
  onPrint,
  onEdit,
  onDelete,
  onDailyLog,
}) {
  const isCancelled = getWorkOrderStatusMeta(job?.Status).isCancelled
  const isDeleted = isDeletedRecord(job)
  return (
    <div
      className="pt-2.5 mt-2 border-t border-slate-100 dark:border-slate-800 space-y-2"
      onClick={(e) => e.stopPropagation()}
    >
      {/* ── Top Row: Information & Date ── */}
      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
        <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
          {job.StartDate ? `📅 เริ่ม: ${job.StartDate} ${job.StartTime || ''}` : ''}
        </span>
        {sla?.activeInterruption && (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-md border border-amber-300 dark:border-amber-800 animate-pulse">
            <Pause size={12} />
            <span>กำลังพักงาน</span>
          </span>
        )}
      </div>

      {/* ── Bottom Row: Dedicated Uniform Action Bar (Height 40px) ── */}
      <div className="flex items-center gap-1.5 w-full">
        {/* Primary Action Button: Complete Job (Uniform 40px height to match sibling tool buttons) */}
        {!isCompleted && !isCancelled && !isDeleted && canEdit && (
          <button
            type="button"
            onClick={() => onComplete(job)}
            className="btn-success h-10 px-2.5 sm:px-3 text-xs font-bold flex items-center justify-center gap-1 rounded-xl flex-1 shadow-xs active:scale-95 transition-transform min-w-0"
            style={{ height: 40, minHeight: 40, maxHeight: 40 }}
            title="บันทึกจบงาน"
          >
            <span className="whitespace-nowrap font-bold">✓จบงาน</span>
          </button>
        )}

        {/* When completed: Status badge on the left (Uniform 40px height) */}
        {isCompleted && (
          <div className="flex-1 min-w-0">
            <span
              className="badge badge-green text-xs font-bold px-2.5 inline-flex items-center gap-1.5"
              style={{ height: 40, minHeight: 40, maxHeight: 40 }}
            >
              <CheckCircle2 size={13} className="shrink-0" />
              <span className="truncate">บันทึกจบงานแล้ว</span>
            </span>
          </div>
        )}

        {/* Fallback spacer if not canEdit, cancelled, or deleted */}
        {(!canEdit || isCancelled || isDeleted) && !isCompleted && <div className="flex-1" />}

        {/* Uniform 40x40 px Tool Buttons */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Interruption / Lost Time */}
          {!isDeleted && !isCancelled && !isCompleted && canEdit && (
            <button
              type="button"
              onClick={() => onInterruption(job)}
              className={`w-10 h-10 rounded-xl text-xs font-bold transition-all flex items-center justify-center border shrink-0 ${
                sla?.activeInterruption
                  ? 'bg-amber-500 text-white animate-pulse shadow-md shadow-amber-500/30 border-amber-500'
                  : (sla?.lostHoursDecimal || 0) > 0
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 hover:bg-amber-500/25'
                  : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500 hover:text-amber-600'
              }`}
              title={sla?.activeInterruption ? 'คลิกเพื่อจบงานแทรก' : 'บันทึกงานแทรก'}
            >
              {sla?.activeInterruption ? <Pause size={16} /> : <Clock size={16} />}
            </button>
          )}

          {/* Daily Work Progress Update Button */}
          {!isDeleted && !isCancelled && canEdit && (
            <button
              type="button"
              onClick={() => onDailyLog?.(job)}
              className={`w-10 h-10 rounded-xl text-xs font-bold transition-all flex items-center justify-center border relative shrink-0 ${
                dailyLogs.length > 0
                  ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30 hover:bg-indigo-500/25'
                  : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-indigo-600'
              }`}
              title="อัปเดตงานแต่ละวัน / บันทึกจบวัน (ความคืบหน้า & สถานะ)"
            >
              <CalendarClock size={16} />
              {dailyLogs.length > 0 && (
                <span className="absolute -top-1 -right-1 text-[9px] font-mono w-4 h-4 rounded-full bg-indigo-600 text-white flex items-center justify-center shadow-xs">
                  {dailyLogs.length}
                </span>
              )}
            </button>
          )}

          {/* Print PDF */}
          <button
            type="button"
            onClick={() => onPrint(job)}
            className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-blue-600 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center shrink-0 transition-colors"
            title="พิมพ์ใบสั่งงาน A4"
          >
            <Printer size={16} />
          </button>

          {/* Edit */}
          {!isDeleted && canEdit && (
            <button
              type="button"
              onClick={() => onEdit(job)}
              className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-amber-600 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center shrink-0 transition-colors"
              title="แก้ไข"
            >
              <Pencil size={16} />
            </button>
          )}

          {/* Delete */}
          {!isDeleted && canDelete && (
            <button
              type="button"
              onClick={() => onDelete(job)}
              className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center justify-center shrink-0 transition-colors"
              title="ลบ"
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
