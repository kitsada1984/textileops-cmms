// src/features/workorders/WorkOrdersDashboardFilterCards.jsx
// Multi-Select Filter Cards for WorkOrders Dashboard (Matching WorkOrders Filter Cards styling & sizes)
// Mobile: Horizontal Scroll (no-scrollbar), Desktop: Flex Wrap.

import {
  Calendar,
  ArrowUpDown,
  Tag,
  Activity,
  AlertTriangle,
  ListOrdered,
  Check,
  X,
  Layers,
} from 'lucide-react'

export const DASHBOARD_SORT_OPTIONS = [
  { key: 'mc', label: 'รหัสเครื่อง' },
  { key: 'design', label: 'แบบงาน' },
  { key: 'dateKey', label: 'วันที่' },
  { key: 'code', label: 'รหัสงาน' },
]

export const DASHBOARD_JOB_TYPE_OPTIONS = [
  { value: 'REPAIR', label: 'แจ้งซ่อม', icon: '🛠️', activeClass: 'bg-blue-600 text-white border-blue-600 shadow-xs' },
  { value: 'DESIGN', label: 'ปรับแบบ', icon: '🎨', activeClass: 'bg-purple-600 text-white border-purple-600 shadow-xs' },
  { value: 'PM', label: 'ล้าง PM', icon: '🧹', activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs' },
  { value: 'SETUP', label: 'เตรียมเครื่อง', icon: '⚙️', activeClass: 'bg-indigo-600 text-white border-indigo-600 shadow-xs' },
]

export const DASHBOARD_FILTER_STATUS_OPTIONS = [
  { value: 'PENDING', label: 'รอเริ่ม/อนุมัติ', icon: '⏳', activeClass: 'bg-rose-600 text-white border-rose-600 shadow-xs' },
  { value: 'IN_PROGRESS', label: 'กำลังทำ', icon: '🔵', activeClass: 'bg-amber-600 text-white border-amber-600 shadow-xs' },
  { value: 'WAITING_TECH', label: 'รอช่าง', icon: '🟠', activeClass: 'bg-orange-600 text-white border-orange-600 shadow-xs' },
  { value: 'WAITING_PARTS', label: 'รออะไหล่', icon: '🟣', activeClass: 'bg-purple-600 text-white border-purple-600 shadow-xs' },
  { value: 'WAITING_SUMMARY', label: 'รอสรุป', icon: '📋', activeClass: 'bg-blue-600 text-white border-blue-600 shadow-xs' },
  { value: 'WAITING_DYE_TEST', label: 'รอเทส-ย้อม', icon: '🧪', activeClass: 'bg-teal-600 text-white border-teal-600 shadow-xs' },
  { value: 'COMPLETED', label: 'เสร็จสิ้น', icon: '🟢', activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs' },
  { value: 'CANCELLED', label: 'ยกเลิก', icon: '⚪', activeClass: 'bg-slate-600 text-white border-slate-600 shadow-xs' },
]

export const DASHBOARD_CAUSE_OPTIONS = [
  { value: 'คน', label: 'คน', icon: '👤', activeClass: 'bg-amber-600 text-white border-amber-600 shadow-xs' },
  { value: 'เครื่องจักร', label: 'เครื่องจักร', icon: '⚙️', activeClass: 'bg-blue-600 text-white border-blue-600 shadow-xs' },
  { value: 'วัตถุดิบ', label: 'วัตถุดิบ', icon: '🧵', activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs' },
  { value: 'UNSPECIFIED', label: 'ยังไม่ระบุ', icon: '❓', activeClass: 'bg-slate-700 text-white border-slate-700 shadow-xs' },
]

export const DASHBOARD_DISPLAY_LIMITS = [
  { value: 25, label: '25 งาน' },
  { value: 50, label: '50 งาน' },
  { value: 100, label: '100 งาน' },
  { value: 'ALL', label: 'แสดงทั้งหมด' },
]

export const DASHBOARD_SOURCE_OPTIONS = [
  { key: 'ALL', label: 'ทั้งหมด' },
  { key: 'WORK_ORDER', label: 'ใบสั่งงาน' },
  { key: 'REPAIR_REQUEST', label: 'ใบแจ้งซ่อม' },
]

export default function WorkOrdersDashboardFilterCards({
  _isMobile = false,
  totalCount = 0,
  // 1. Date Range
  availableYears = [],
  selectedYears = [],
  yearCounts = {},
  onToggleYear,
  onClearYears,
  dateFrom = '',
  setDateFrom,
  dateTo = '',
  setDateTo,
  preset = 'ALL_TIME',
  onSelectPreset,
  // 2. Sort
  activeSortKey = 'dateKey',
  activeSortDir = 'desc',
  onToggleSort,
  onSetSortDir,
  // 3. Job Types
  typeFilters = [],
  typeCounts = {},
  onToggleType,
  onClearTypes,
  // 4. Statuses
  statusFilters = [],
  statusCounts = {},
  onToggleStatus,
  onClearStatuses,
  // 5. Causes
  causeFilters = [],
  causeCounts = {},
  onToggleCause,
  onClearCauses,
  // 6. Display Limit
  displayLimit = 25,
  onSelectDisplayLimit,
  // 7. Source
  source = 'ALL',
  onSelectSource,
}) {
  const isAllYears = (selectedYears.length === 0 || selectedYears.includes('ALL')) && !dateFrom && !dateTo
  const isAllTypes = typeFilters.length === 0 || typeFilters.includes('ALL')
  const isAllStatuses = statusFilters.length === 0 || statusFilters.includes('ALL')
  const isAllCauses = !causeFilters || causeFilters.length === 0 || causeFilters === 'ALL' || (Array.isArray(causeFilters) && causeFilters.includes('ALL'))

  const pillRowClass =
    'flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 text-xs select-none'

  const labelClass = 'text-[11px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap flex items-center gap-1 shrink-0'
  const inactivePillClass = 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/90 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-slate-700 font-medium'

  return (
    <div className="space-y-2.5 pt-1">
      {/* ── 1. DATE RANGE & YEARS ROW ── */}
      <div
        data-testid="dashboard-date-filter-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <Calendar size={12} className="text-blue-500" /> ช่วงวันที่:
        </span>

        {/* All Years Pill */}
        <button
          type="button"
          onClick={onClearYears}
          className={`px-2 py-1 rounded-xl font-bold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
            isAllYears
              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
              : inactivePillClass
          }`}
          title="แสดงทุกปี"
        >
          <span>ทั้งหมด</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
            isAllYears ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
          }`}>
            {totalCount}
          </span>
        </button>

        {/* Dynamic Years Pills */}
        {availableYears.map((yr) => {
          const isSelected = selectedYears.map(String).includes(String(yr))
          const count = yearCounts[String(yr)] ?? 0
          return (
            <button
              key={yr}
              type="button"
              onClick={() => onToggleYear?.(String(yr))}
              className={`px-2 py-1 rounded-xl font-semibold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
                isSelected
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : inactivePillClass
              }`}
            >
              {isSelected && <Check size={11} strokeWidth={3} className="shrink-0" />}
              <span>{Number(yr) + 543} ({yr})</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
                isSelected ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
              }`}>
                {count}
              </span>
            </button>
          )
        })}

        {/* Custom Date Range Pickers (ตั้งแต่ - ถึง) */}
        <div className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800/80 px-2 py-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60 shrink-0">
          <span className="text-[10px] text-slate-500 font-medium">ตั้งแต่:</span>
          <input
            type="date"
            aria-label="ตั้งแต่"
            value={dateFrom}
            onChange={(e) => setDateFrom?.(e.target.value)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-0.5 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
            title="กรองวันที่เริ่มต้น"
          />
          <span className="text-[10px] text-slate-500 font-medium">ถึง:</span>
          <input
            type="date"
            aria-label="ถึง"
            value={dateTo}
            onChange={(e) => setDateTo?.(e.target.value)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-0.5 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
            title="กรองวันที่สิ้นสุด"
          />
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                if (onClearYears) {
                  onClearYears()
                } else {
                  setDateFrom?.('')
                  setDateTo?.('')
                }
              }}
              className="text-slate-400 hover:text-red-500 transition-colors p-0.5"
              title="ล้างช่วงวันที่"
            >
              <X size={12} />
            </button>
          )}
        </div>

        {/* Quick Presets */}
        {onSelectPreset && (
          <div className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60 shrink-0">
            {['YEAR', 'MONTH', 'LAST_90'].map((pKey) => {
              const label = pKey === 'YEAR' ? 'ทั้งปี' : pKey === 'MONTH' ? 'เดือนนี้' : '90 วัน'
              const isActive = preset === pKey
              return (
                <button
                  key={pKey}
                  type="button"
                  onClick={() => onSelectPreset(pKey)}
                  className={`px-1.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* ── 2. SORT ROW ── */}
      <div
        data-testid="dashboard-sort-filter-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <ArrowUpDown size={12} className="text-amber-500" /> จัดเรียง:
        </span>
        <div className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60 shrink-0">
          {DASHBOARD_SORT_OPTIONS.map((opt) => {
            const isActive = activeSortKey === opt.key
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => onToggleSort?.(opt.key)}
                className={`px-2 py-1 rounded-lg text-xs transition-all font-semibold whitespace-nowrap flex items-center gap-1 cursor-pointer active:scale-95 ${
                  isActive
                    ? 'bg-amber-600 text-white shadow-xs font-bold'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-slate-700/80'
                }`}
              >
                <span>{opt.label}</span>
                {isActive && (
                  <span className="opacity-90 font-mono text-[11px]">
                    {activeSortDir === 'desc' ? '↓' : '↑'}
                  </span>
                )}
              </button>
            )
          })}

          {/* Asc / Desc Toggle Button */}
          {activeSortKey && (
            <button
              type="button"
              onClick={() => onSetSortDir?.(activeSortDir === 'asc' ? 'desc' : 'asc')}
              className="px-1.5 py-1 rounded-lg text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 transition-all flex items-center gap-0.5 shrink-0 ml-0.5 cursor-pointer"
              title={activeSortDir === 'asc' ? 'เรียงจากน้อยไปมาก (คลิกเพื่อสลับ)' : 'เรียงจากมากไปน้อย (คลิกเพื่อสลับ)'}
            >
              <span>{activeSortDir === 'asc' ? '↑ น้อย→มาก' : '↓ มาก→น้อย'}</span>
            </button>
          )}
        </div>

        {/* Source Filter Group (ใบสั่งงาน vs ใบแจ้งซ่อม) */}
        {onSelectSource && (
          <div className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60 shrink-0 ml-2">
            <span className="text-[10px] text-slate-500 font-bold px-1 flex items-center gap-0.5">
              <Layers size={10} /> แหล่งข้อมูล:
            </span>
            {DASHBOARD_SOURCE_OPTIONS.map((src) => {
              const isSrcActive = source === src.key
              return (
                <button
                  key={src.key}
                  type="button"
                  onClick={() => onSelectSource(src.key)}
                  className={`px-1.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                    isSrcActive
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {src.label}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* ── 3. JOB TYPE ROW (MULTI-SELECT) ── */}
      <div
        data-testid="dashboard-type-filter-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <Tag size={12} className="text-blue-500" /> ประเภทงาน:
        </span>

        {/* All Types */}
        <button
          type="button"
          onClick={onClearTypes}
          className={`px-2 py-1 rounded-xl font-bold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
            isAllTypes
              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
              : inactivePillClass
          }`}
          title="แสดงประเภทงานทั้งหมด"
        >
          <span>ทั้งหมด</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
            isAllTypes ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
          }`}>
            {typeCounts.ALL ?? totalCount}
          </span>
        </button>

        {/* Type Options */}
        {DASHBOARD_JOB_TYPE_OPTIONS.map((opt) => {
          const isSelected = typeFilters.includes(opt.value)
          const count = typeCounts[opt.value] ?? 0
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onToggleType?.(opt.value)}
              className={`px-2 py-1 rounded-xl font-semibold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
                isSelected
                  ? (opt.activeClass || 'bg-blue-600 text-white border-blue-600 shadow-xs')
                  : inactivePillClass
              }`}
              title={`คลิกเพื่อเลือก/ยกเลิกประเภท ${opt.label}`}
            >
              {isSelected && <Check size={11} strokeWidth={3} className="shrink-0" />}
              <span>{opt.icon}</span>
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

      {/* ── 4. JOB STATUS ROW (MULTI-SELECT) ── */}
      <div
        data-testid="dashboard-status-filter-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <Activity size={12} className="text-emerald-500" /> สถานะงาน:
        </span>

        {/* All Statuses */}
        <button
          type="button"
          onClick={onClearStatuses}
          className={`px-2 py-1 rounded-xl font-bold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
            isAllStatuses
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
              : inactivePillClass
          }`}
          title="แสดงสถานะงานทั้งหมด"
        >
          <span>ทั้งหมด</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
            isAllStatuses ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
          }`}>
            {statusCounts.ALL ?? totalCount}
          </span>
        </button>

        {/* Status Options */}
        {DASHBOARD_FILTER_STATUS_OPTIONS.map((opt) => {
          const isSelected = statusFilters.includes(opt.value)
          const count = statusCounts[opt.value] ?? 0
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onToggleStatus?.(opt.value)}
              className={`px-2 py-1 rounded-xl font-semibold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
                isSelected
                  ? (opt.activeClass || 'bg-emerald-600 text-white border-emerald-600 shadow-xs')
                  : inactivePillClass
              }`}
              title={`คลิกเพื่อเลือก/ยกเลิกสถานะ ${opt.label}`}
            >
              {isSelected && <Check size={11} strokeWidth={3} className="shrink-0" />}
              <span>{opt.icon}</span>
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

      {/* ── 5. PROBLEM CAUSE ROW (MULTI-SELECT) ── */}
      <div
        data-testid="dashboard-cause-filter-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <AlertTriangle size={12} className="text-amber-500" /> สาเหตุปัญหา:
        </span>

        {/* All Causes */}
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
          <span>ทั้งหมด</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
            isAllCauses ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
          }`}>
            {causeCounts.ALL ?? totalCount}
          </span>
        </button>

        {/* Cause Options */}
        {DASHBOARD_CAUSE_OPTIONS.map((c) => {
          const isSelected = Array.isArray(causeFilters) ? causeFilters.includes(c.value) : causeFilters === c.value
          const count = causeCounts[c.value] ?? 0
          return (
            <button
              key={c.value}
              type="button"
              onClick={() => onToggleCause?.(c.value)}
              className={`px-2 py-1 rounded-xl font-semibold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
                isSelected
                  ? c.activeClass
                  : inactivePillClass
              }`}
              title={`คลิกเพื่อเลือก/ยกเลิกสาเหตุ ${c.label}`}
            >
              {isSelected && <Check size={11} strokeWidth={3} className="shrink-0" />}
              <span>{c.icon}</span>
              <span>{c.label}</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
                isSelected ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
              }`}>
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {/* ── 6. DISPLAY LIMIT ROW (จำนวนงาน การแสดงผล) ── */}
      <div
        data-testid="dashboard-limit-filter-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <ListOrdered size={12} className="text-teal-500" /> จำนวนงาน การแสดงผล:
        </span>

        <div className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60 shrink-0">
          {DASHBOARD_DISPLAY_LIMITS.map((lim) => {
            const isActive = displayLimit === lim.value
            return (
              <button
                key={String(lim.value)}
                type="button"
                onClick={() => onSelectDisplayLimit?.(lim.value)}
                className={`px-2 py-1 rounded-lg text-xs transition-all font-semibold whitespace-nowrap flex items-center gap-1 cursor-pointer active:scale-95 ${
                  isActive
                    ? 'bg-teal-600 text-white shadow-xs font-bold'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-slate-700/80'
                }`}
              >
                <span>{lim.label}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
