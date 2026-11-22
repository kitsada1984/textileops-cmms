// src/features/workorders/WorkOrdersMonthlyScheduleFilterCards.jsx
// Multi-Select Filter Cards for Work Orders Monthly Schedule View (Timeline & Table).
// Matches Work Orders button styles (min-h-[30px] px-2 py-1 rounded-xl active:scale-95).
// Mobile: Horizontal Scroll (no-scrollbar), Desktop: Flex Wrap.

import {
  Tag,
  Activity,
  AlertTriangle,
  Check,
} from 'lucide-react'

export const MONTHLY_SCHEDULE_JOB_TYPE_OPTIONS = [
  { value: 'REPAIR', label: 'แจ้งซ่อม', icon: '🛠️', activeClass: 'bg-blue-600 text-white border-blue-600 shadow-xs' },
  { value: 'DESIGN', label: 'ปรับแบบ', icon: '🎨', activeClass: 'bg-purple-600 text-white border-purple-600 shadow-xs' },
  { value: 'PM', label: 'PM / ล้างเครื่อง', icon: '🧹', activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs' },
  { value: 'SETUP', label: 'เตรียมเครื่อง', icon: '⚙️', activeClass: 'bg-indigo-600 text-white border-indigo-600 shadow-xs' },
]

export const MONTHLY_SCHEDULE_STATUS_OPTIONS = [
  { value: 'IN_PROGRESS', label: 'กำลังทำ', icon: '🟡', activeClass: 'bg-amber-600 text-white border-amber-600 shadow-xs' },
  { value: 'COMPLETED', label: 'เสร็จสิ้น', icon: '🟢', activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs' },
  { value: 'OVERDUE', label: 'เกิน SLA', icon: '🔴', activeClass: 'bg-rose-600 text-white border-rose-600 shadow-xs' },
  { value: 'CANCELLED', label: 'ยกเลิก', icon: '⚪', activeClass: 'bg-slate-600 text-white border-slate-600 shadow-xs' },
]

export const MONTHLY_SCHEDULE_CAUSE_OPTIONS = [
  { value: 'คน', label: 'คน', icon: '👤', activeClass: 'bg-amber-600 text-white border-amber-600 shadow-xs' },
  { value: 'เครื่องจักร', label: 'เครื่องจักร', icon: '⚙️', activeClass: 'bg-blue-600 text-white border-blue-600 shadow-xs' },
  { value: 'วัตถุดิบ', label: 'วัตถุดิบ', icon: '🧵', activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs' },
  { value: 'UNSPECIFIED', label: 'ยังไม่ระบุ', icon: '❓', activeClass: 'bg-slate-700 text-white border-slate-700 shadow-xs' },
]

export default function WorkOrdersMonthlyScheduleFilterCards({
  _isMobile = false,
  totalCount = 0,
  // 1. Job Types
  selectedJobTypes = ['ALL'],
  typeCounts = {},
  onToggleType,
  onClearTypes,
  // 2. Statuses
  selectedStatusFilters = ['ALL'],
  statusCounts = {},
  onToggleStatus,
  onClearStatuses,
  // 3. Causes
  selectedCauseFilters = ['ALL'],
  causeCounts = {},
  onToggleCause,
  onClearCauses,
}) {
  const isAllTypes = !selectedJobTypes || selectedJobTypes.length === 0 || selectedJobTypes.includes('ALL')
  const isAllStatuses = !selectedStatusFilters || selectedStatusFilters.length === 0 || selectedStatusFilters.includes('ALL')
  const isAllCauses = !selectedCauseFilters || selectedCauseFilters.length === 0 || selectedCauseFilters.includes('ALL')

  const pillRowClass =
    'flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 text-xs select-none'

  const labelClass = 'text-[11px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap flex items-center gap-1 shrink-0'
  const inactivePillClass = 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/90 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-slate-700 font-medium'

  return (
    <div className="space-y-2.5 pt-1">
      {/* ── 1. JOB TYPE ROW ── */}
      <div
        data-testid="monthly-type-filter-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <Tag size={12} className="text-blue-500" /> ประเภท:
        </span>

        {/* All Types Pill ("ทุกประเภท") */}
        <button
          type="button"
          onClick={onClearTypes}
          className={`px-2 py-1 rounded-xl font-bold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
            isAllTypes
              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
              : inactivePillClass
          }`}
          title="แสดงทุกประเภทงาน"
        >
          <span>ทุกประเภท</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
            isAllTypes ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
          }`}>
            {typeCounts.ALL ?? totalCount}
          </span>
        </button>

        {/* Dynamic Job Types Pills */}
        {MONTHLY_SCHEDULE_JOB_TYPE_OPTIONS.map((opt) => {
          const isSelected = !isAllTypes && selectedJobTypes.includes(opt.value)
          const count = typeCounts[opt.value] ?? 0
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onToggleType?.(opt.value)}
              className={`px-2 py-1 rounded-xl font-semibold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
                isSelected
                  ? opt.activeClass
                  : inactivePillClass
              }`}
            >
              {isSelected ? (
                <Check size={11} strokeWidth={3} className="shrink-0" />
              ) : (
                <span>{opt.icon}</span>
              )}
              <span>{opt.label}</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
                isSelected ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
              }`}>
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {/* ── 2. STATUS ROW ── */}
      <div
        data-testid="monthly-status-filter-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <Activity size={12} className="text-indigo-500" /> สถานะ:
        </span>

        {/* All Statuses Pill ("ทั้งหมด") */}
        <button
          type="button"
          onClick={onClearStatuses}
          className={`px-2 py-1 rounded-xl font-bold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
            isAllStatuses
              ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
              : inactivePillClass
          }`}
          title="แสดงทุกสถานะงาน"
        >
          <span>ทั้งหมด</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
            isAllStatuses ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
          }`}>
            {statusCounts.ALL ?? totalCount}
          </span>
        </button>

        {/* Status Pills */}
        {MONTHLY_SCHEDULE_STATUS_OPTIONS.map((opt) => {
          const isSelected = !isAllStatuses && selectedStatusFilters.includes(opt.value)
          const count = statusCounts[opt.value] ?? 0
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onToggleStatus?.(opt.value)}
              className={`px-2 py-1 rounded-xl font-semibold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
                isSelected
                  ? opt.activeClass
                  : inactivePillClass
              }`}
            >
              {isSelected ? (
                <Check size={11} strokeWidth={3} className="shrink-0" />
              ) : (
                <span>{opt.icon}</span>
              )}
              <span>{opt.label}</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
                isSelected ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
              }`}>
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {/* ── 3. PROBLEM CAUSE ROW ── */}
      <div
        data-testid="monthly-cause-filter-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <AlertTriangle size={12} className="text-amber-500" /> สาเหตุปัญหา:
        </span>

        {/* All Causes Pill ("ทุกสาเหตุ") */}
        <button
          type="button"
          onClick={onClearCauses}
          className={`px-2 py-1 rounded-xl font-bold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
            isAllCauses
              ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
              : inactivePillClass
          }`}
          title="แสดงทุกสาเหตุปัญหา"
        >
          <span>ทุกสาเหตุ</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
            isAllCauses ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
          }`}>
            {causeCounts.ALL ?? totalCount}
          </span>
        </button>

        {/* Cause Pills */}
        {MONTHLY_SCHEDULE_CAUSE_OPTIONS.map((opt) => {
          const isSelected = !isAllCauses && selectedCauseFilters.includes(opt.value)
          const count = causeCounts[opt.value] ?? 0
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onToggleCause?.(opt.value)}
              className={`px-2 py-1 rounded-xl font-semibold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
                isSelected
                  ? opt.activeClass
                  : inactivePillClass
              }`}
            >
              {isSelected ? (
                <Check size={11} strokeWidth={3} className="shrink-0" />
              ) : (
                <span>{opt.icon}</span>
              )}
              <span>{opt.label}</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
                isSelected ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
              }`}>
                {count}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
