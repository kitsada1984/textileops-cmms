import { Pause } from 'lucide-react'
import { formatWorkOrderDurationDays } from './workOrderRowCells.jsx'

// Clean SLA badge text to remove any hours notation (e.g. " (97.18/36ชม.)" -> "")
function cleanSlaLabel(label) {
  if (!label) return ''
  return String(label).replace(/\s*\([^)]*ชม\.?\)/g, '').trim()
}

export function WorkOrderCardMeta({ job, sla, isCompleted }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-2 text-xs py-1.5 text-slate-600 dark:text-slate-400">
        <div className="min-w-0">
          <div className="text-[10px] text-slate-400 font-medium">ช่างผู้ปฏิบัติงาน:</div>
          <div className="font-semibold truncate text-slate-700 dark:text-slate-300">
            {job.Technicians || '-'}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-slate-400 font-medium">ระยะเวลา & SLA:</div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
              {formatWorkOrderDurationDays(job, sla, isCompleted)}
            </span>
            {sla?.label && (
              <span className={`badge text-[9px] px-1.5 py-0 ${sla.badgeClass}`}>
                {cleanSlaLabel(sla.label)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Interruption banner if active */}
      {sla?.activeInterruption && (
        <div className="mt-1 p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-between text-xs text-amber-700 dark:text-amber-300">
          <div className="flex items-center gap-1.5 font-bold">
            <Pause size={12} className="animate-pulse" />
            <span>พักงาน: {sla.activeInterruption.task_name}</span>
          </div>
          <span className="text-[10px] font-mono">กำลังจับเวลาแทรก</span>
        </div>
      )}

    </>
  )
}
