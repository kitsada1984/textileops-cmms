function getStatusTheme(task) {
  if (task.isCancelled) {
    return {
      dot: 'bg-slate-400',
      badge: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border-slate-300 dark:border-slate-700',
      label: task.statusMeta?.label || 'ยกเลิก',
    }
  }
  if (task.isCompleted) {
    return {
      dot: 'bg-emerald-500',
      badge: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
      label: task.statusMeta?.label || 'เสร็จสิ้น',
    }
  }
  if (
    task.status === 'WAITING_PARTS' ||
    task.status === 'WAITING_TECH' ||
    task.status === 'WAITING_SUMMARY' ||
    task.status === 'WAITING_DYE_TEST' ||
    task.status === 'PENDING' ||
    task.status === 'PENDING_APPROVAL'
  ) {
    return {
      dot: 'bg-purple-500',
      badge: 'bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-500/30',
      label: task.statusMeta?.label || 'รอ...',
    }
  }
  const isOverdue = Boolean(task.sla?.isOverdue)
  return {
    dot: isOverdue ? 'bg-rose-500' : 'bg-amber-500 animate-pulse',
    badge: isOverdue
      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-rose-500/50'
      : 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30',
    label: task.statusMeta?.label || 'กำลังทำ',
  }
}

/**
 * Clean, compact machine name cell for Monthly Gantt Timeline.
 * Displays machine code with color-coded status indicator and opens full details modal on click.
 */
export function MonthlyTimelineMachineCell({ task, isSelected = false, onSelect }) {
  const theme = getStatusTheme(task)

  return (
    <div className="w-44 shrink-0 py-1.5 px-2 border-r border-slate-200 dark:border-slate-800 flex items-center justify-between min-w-0 bg-slate-50/30 dark:bg-slate-900/20">
      <button
        type="button"
        data-testid={`machine-btn-${task.code}`}
        onClick={() => onSelect(task)}
        title={`คลิกเพื่อดูรายละเอียดงาน: ${task.mc} (${task.code}) - ${theme.label}`}
        className={`flex items-center gap-1.5 min-w-0 text-left px-2 py-1 rounded-lg border transition-all cursor-pointer font-bold text-xs truncate group ${
          isSelected
            ? 'ring-2 ring-blue-500 bg-blue-50 dark:bg-blue-900/30 border-blue-400'
            : 'bg-white dark:bg-slate-800 hover:border-blue-400 dark:hover:border-blue-500 shadow-2xs'
        }`}
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${theme.dot}`} />
        <span className="font-mono font-extrabold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
          {task.mc}
        </span>
        <span className="text-[10px] text-slate-400 group-hover:text-blue-500 shrink-0" aria-hidden="true">
          ℹ️
        </span>
      </button>

      <span
        className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-full border shrink-0 truncate max-w-[66px] ${theme.badge}`}
        title={theme.label}
      >
        {theme.label}
      </span>
    </div>
  )
}
