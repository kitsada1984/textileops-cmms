// src/features/workorders/RepairRequestsFilterCards.jsx
// Multi-Select Filter Cards for Repair Requests (Matching WorkOrders Filter Cards styling & sizes)
// Mobile: Horizontal Scroll (no-scrollbar), Desktop: Flex Wrap.

import {
  Calendar,
  ArrowUpDown,
  Tag,
  Activity,
  AlertTriangle,
  Check,
  X,
} from 'lucide-react'

export const RR_SORT_OPTIONS = [
  { key: 'machine_mc', label: 'รหัสเครื่อง' },
  { key: 'Design', label: 'แบบงาน' },
  { key: 'created_at', label: 'วันที่' },
  { key: 'request_no', label: 'เลขที่ใบแจ้งซ่อม' },
]

export const RR_TYPE_OPTIONS = [
  { value: 'EASY', label: 'งานง่าย', icon: '⚡', activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs' },
  { value: 'COMPLEX', label: 'งานยาก', icon: '🛡️', activeClass: 'bg-blue-600 text-white border-blue-600 shadow-xs' },
]

export const RR_STATUS_OPTIONS = [
  { value: 'PENDING', label: 'รอแก้ไข', icon: '🟡', activeClass: 'bg-amber-500 text-white border-amber-500 shadow-xs' },
  { value: 'IN_PROGRESS', label: 'กำลังแก้ไข', icon: '🔵', activeClass: 'bg-blue-600 text-white border-blue-600 shadow-xs' },
  { value: 'WAIT_PARTS', label: 'รออะไหล่', icon: '🟣', activeClass: 'bg-purple-600 text-white border-purple-600 shadow-xs' },
  { value: 'APPROVED', label: 'อนุมัติแล้ว', icon: '🟣', activeClass: 'bg-indigo-600 text-white border-indigo-600 shadow-xs' },
  { value: 'WAITING_TECH', label: 'รอช่าง', icon: '🟠', activeClass: 'bg-orange-500 text-white border-orange-500 shadow-xs' },
  { value: 'WAITING_SUMMARY', label: 'รอสรุป', icon: '🔷', activeClass: 'bg-sky-600 text-white border-sky-600 shadow-xs' },
  { value: 'WAITING_DYE_TEST', label: 'รอเทส-ย้อม', icon: '🧪', activeClass: 'bg-teal-600 text-white border-teal-600 shadow-xs' },
  { value: 'COMPLETED', label: 'แก้ไขสำเร็จ', icon: '🟢', activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs' },
  { value: 'REJECTED', label: 'ไม่อนุมัติ', icon: '🔴', activeClass: 'bg-rose-600 text-white border-rose-600 shadow-xs' },
  { value: 'CANCELLED', label: 'ยกเลิก', icon: '⚪', activeClass: 'bg-slate-600 text-white border-slate-600 shadow-xs' },
]

export const RR_PROBLEM_CAUSES = [
  { value: 'คน', label: 'คน', icon: '👤', activeClass: 'bg-amber-500 text-white border-amber-500 shadow-xs' },
  { value: 'เครื่องจักร', label: 'เครื่องจักร', icon: '⚙️', activeClass: 'bg-blue-600 text-white border-blue-600 shadow-xs' },
  { value: 'วัตถุดิบ', label: 'วัตถุดิบ', icon: '🧵', activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs' },
  { value: 'UNSPECIFIED', label: 'ยังไม่ระบุ', icon: '❓', activeClass: 'bg-slate-700 text-white border-slate-700 shadow-xs' },
]

export default function RepairRequestsFilterCards({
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
  // 2. Sort
  activeSortKey = 'created_at',
  activeSortDir = 'desc',
  onToggleSort,
  onSetSortDir,
  // 3. Repair Type
  typeFilters = [],
  typeCounts = {},
  onToggleType,
  onClearTypes,
  // 4. Status
  statusFilters = [],
  statusCounts = {},
  onToggleStatus,
  onClearStatuses,
  // 5. Problem Cause
  causeFilters = [],
  causeCounts = {},
  onToggleCause,
  onClearCauses,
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
        data-testid="repair-requests-date-container"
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
          const isSelected = selectedYears.includes(yr)
          const count = yearCounts[yr] ?? 0
          return (
            <button
              key={yr}
              type="button"
              onClick={() => onToggleYear?.(yr)}
              className={`px-2 py-1 rounded-xl font-semibold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
                isSelected
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : inactivePillClass
              }`}
            >
              {isSelected && <Check size={11} strokeWidth={3} className="shrink-0" />}
              <span>{yr}</span>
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
            value={dateFrom}
            onChange={(e) => setDateFrom?.(e.target.value)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-0.5 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
            title="กรองวันที่เริ่มต้น"
          />
          <span className="text-[10px] text-slate-500 font-medium">ถึง:</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo?.(e.target.value)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-0.5 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
            title="กรองวันที่สิ้นสุด"
          />
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom?.('')
                setDateTo?.('')
              }}
              className="text-slate-400 hover:text-red-500 transition-colors p-0.5"
              title="ล้างช่วงวันที่"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* ── 2. SORT ROW ── */}
      <div
        data-testid="repair-requests-sort-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <ArrowUpDown size={12} className="text-amber-500" /> จัดเรียง:
        </span>
        <div className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60 shrink-0">
          {RR_SORT_OPTIONS.map((opt) => {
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
      </div>

      {/* ── 3. REPAIR TYPE ROW (MULTI-SELECT) ── */}
      <div
        data-testid="repair-requests-type-filter-container"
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
        {RR_TYPE_OPTIONS.map((opt) => {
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

      {/* ── 4. REPAIR STATUS ROW (MULTI-SELECT) ── */}
      <div
        data-testid="repair-requests-status-filter-container"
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
        {RR_STATUS_OPTIONS.map((opt) => {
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
        data-testid="repair-requests-cause-filter-container"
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
        {RR_PROBLEM_CAUSES.map((c) => {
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
    </div>
  )
}
