import { useState, useMemo } from 'react'
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  AlertTriangle,
  Play,
  TrendingUp,
  ArrowUpRight,
  RefreshCw,
  SlidersHorizontal,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react'
import useDeviceView from '../../hooks/useDeviceView'
import SearchInput from '../../components/ui/SearchInput'
import {
  JOB_TYPE_META,
  THAI_MONTHS_FULL,
} from './workOrderDashboardStats.js'
import {
  getTaskDayRange,
  computeMonthlyKpiStats,
} from './workOrdersMonthlyTimeline.js'
import { MonthlyTimelineMachineCell } from './MonthlyTimelineMachineCell.jsx'
import { MonthlyTaskDetailModal } from './MonthlyTaskDetailModal.jsx'
import WorkOrdersMonthlyScheduleFilterCards from './WorkOrdersMonthlyScheduleFilterCards.jsx'
import { useWorkOrdersMonthlyScheduleFilters } from './useWorkOrdersMonthlyScheduleFilters.js'

const TYPE_META_BY_KEY = Object.fromEntries(JOB_TYPE_META.map((t) => [t.key, t]))

function getBarGradient(task) {
  if (task.isCancelled) {
    return 'bg-gradient-to-r from-slate-500 to-slate-600 text-white'
  }
  if (task.isCompleted) {
    return 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-xs'
  }
  if (task.sla?.isOverdue) {
    return 'bg-gradient-to-r from-rose-500 to-rose-600 text-white shadow-xs ring-1 ring-rose-400'
  }
  if (task.status === 'PENDING') {
    return 'bg-gradient-to-r from-rose-500 to-rose-600 text-white shadow-xs'
  }
  if (task.status === 'WAITING_PARTS' || task.status === 'WAITING_TECH') {
    return 'bg-gradient-to-r from-purple-500 to-indigo-600 text-white shadow-xs'
  }
  if (task.status === 'WAITING_SUMMARY') {
    return 'bg-gradient-to-r from-blue-500 to-indigo-600 text-white shadow-xs'
  }
  if (task.status === 'WAITING_DYE_TEST') {
    return 'bg-gradient-to-r from-teal-500 to-cyan-600 text-white shadow-xs'
  }
  return 'bg-gradient-to-r from-amber-500 to-amber-600 text-white shadow-xs animate-pulse ring-1 ring-amber-300'
}

/**
 * Monthly Machine & Design Progress Schedule View modeled after PMMonthlyScheduleView.
 * Provides a 31-day Gantt timeline showing start-to-finish progress bars across machines, designs, and KIs.
 */
export function WorkOrdersMonthlyScheduleView({
  tasks = [],
  selectedYear = new Date().getFullYear(),
  selectedMonth = new Date().getMonth() + 1,
  availableYears = [],
  onSelectYear,
  onSelectMonth,
  onBackToOverview,
  onNavigateToTask,
  onRefresh,
  loading = false,
}) {
  const { isMobile } = useDeviceView()
  const [scheduleDisplayMode, setScheduleDisplayMode] = useState('timeline') // 'timeline' | 'table'
  const [selectedTaskKey, setSelectedTaskKey] = useState(null)

  const {
    searchQuery,
    setSearchQuery,
    selectedJobTypes,
    selectedStatusFilters,
    selectedCauseFilters,
    isFilterOpen,
    filterCounts,
    filteredTasks,
    hasActiveFilters,
    handleToggleJobType,
    handleClearJobTypes,
    handleToggleStatusFilter,
    handleClearStatusFilters,
    handleToggleCauseFilter,
    handleClearCauseFilters,
    handleClearAllFilters,
    toggleAccordion,
  } = useWorkOrdersMonthlyScheduleFilters(tasks, selectedYear, selectedMonth)

  const daysInMonth = useMemo(
    () => new Date(selectedYear, selectedMonth, 0).getDate(),
    [selectedYear, selectedMonth],
  )

  const calendarDays = useMemo(() => {
    const today = new Date()
    const todayYear = today.getFullYear()
    const todayMonth = today.getMonth() + 1
    const todayDate = today.getDate()

    return Array.from({ length: daysInMonth }, (_, i) => {
      const dayNumber = i + 1
      const d = new Date(selectedYear, selectedMonth - 1, dayNumber)
      const dayOfWeek = d.getDay()
      return {
        dayNumber,
        isSunday: dayOfWeek === 0,
        isToday: selectedYear === todayYear && selectedMonth === todayMonth && dayNumber === todayDate,
        shortName: ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'][dayOfWeek],
      }
    })
  }, [selectedYear, selectedMonth, daysInMonth])

  const monthlyKpi = useMemo(
    () => computeMonthlyKpiStats(tasks, selectedYear, selectedMonth),
    [tasks, selectedYear, selectedMonth],
  )



  const inspectedTask = useMemo(() => {
    if (!selectedTaskKey) return null
    return filteredTasks.find((t) => t.key === selectedTaskKey) || null
  }, [filteredTasks, selectedTaskKey])

  const handlePrevMonth = () => {
    if (selectedMonth > 1) {
      onSelectMonth(selectedMonth - 1)
    } else {
      onSelectMonth(12)
      onSelectYear(selectedYear - 1)
    }
  }

  const handleNextMonth = () => {
    if (selectedMonth < 12) {
      onSelectMonth(selectedMonth + 1)
    } else {
      onSelectMonth(1)
      onSelectYear(selectedYear + 1)
    }
  }

  const monthLabel = `${THAI_MONTHS_FULL[selectedMonth - 1]} ${selectedYear + 543}`

  return (
    <div className="space-y-5">
      {/* ── Top Header Navigation Bar ───────────────────────────────── */}
      <div className="card p-4 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onBackToOverview}
            className="btn-outline text-xs px-3 py-2 flex items-center gap-1.5 cursor-pointer font-bold"
            title="กลับไปหน้าภาพรวมแดชบอร์ด 12 เดือน"
          >
            <ArrowLeft size={14} />
            <span>กลับภาพรวมทั้งปี</span>
          </button>

          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm sm:text-base font-black text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Calendar size={18} className="text-blue-500" />
                <span>ความคืบหน้ารายเดือน: {monthLabel}</span>
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              ติดตามความคืบหน้าของเครื่องจักร, ลายผ้า Design และแถบเริ่มงานจนจบงาน
            </p>
          </div>
        </div>

        {/* Month Selector Controls & View Mode Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Month Step Controls */}
          <div className="flex items-center bg-slate-100 dark:bg-slate-900 p-0.5 rounded-xl border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="เดือนก่อนหน้า"
              aria-label="เดือนก่อนหน้า"
            >
              <ChevronLeft size={15} />
            </button>

            <select
              aria-label="เลือกเดือน"
              value={selectedMonth}
              onChange={(e) => onSelectMonth(parseInt(e.target.value, 10))}
              className="bg-transparent text-xs font-bold px-2 py-1 cursor-pointer focus:outline-hidden"
              style={{ color: 'var(--text-900)' }}
            >
              {THAI_MONTHS_FULL.map((name, idx) => (
                <option key={idx + 1} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>

            <select
              aria-label="เลือกปี"
              value={selectedYear}
              onChange={(e) => onSelectYear(parseInt(e.target.value, 10))}
              className="bg-transparent text-xs font-bold px-2 py-1 font-mono cursor-pointer focus:outline-hidden border-l border-slate-200 dark:border-slate-800"
              style={{ color: 'var(--text-900)' }}
            >
              {Array.from(new Set([...availableYears, selectedYear])).sort((a, b) => a - b).map((y) => (
                <option key={y} value={y}>
                  {y + 543}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleNextMonth}
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="เดือนถัดไป"
              aria-label="เดือนถัดไป"
            >
              <ChevronRight size={15} />
            </button>
          </div>

          {/* View Mode Toggle: Timeline vs Table */}
          <div className="flex items-center bg-slate-100 dark:bg-slate-900 p-0.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-bold">
            <button
              type="button"
              onClick={() => setScheduleDisplayMode('timeline')}
              className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                scheduleDisplayMode === 'timeline'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              📊 ไทม์ไลน์ปฏิทิน
            </button>
            <button
              type="button"
              onClick={() => setScheduleDisplayMode('table')}
              className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                scheduleDisplayMode === 'table'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              📋 ตารางรายการ
            </button>
          </div>
        </div>
      </div>

      {/* ── Monthly KPI Stats Cards (6 Cards) ───────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="card p-3.5 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">งานทั้งหมดในเดือน</div>
          <div className="text-xl font-black mt-0.5 font-mono text-slate-900 dark:text-slate-100">
            {monthlyKpi.total} <span className="text-xs font-normal text-slate-400">งาน</span>
          </div>
          <div className="text-[10px] text-blue-600 dark:text-blue-400 mt-1 font-medium">
            {monthLabel}
          </div>
        </div>

        <div className="card p-3.5 border border-emerald-500/20 bg-emerald-500/5 shadow-xs">
          <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
            <CheckCircle2 size={12} />
            <span>เสร็จสมบูรณ์</span>
          </div>
          <div className="text-xl font-black mt-0.5 font-mono text-emerald-600 dark:text-emerald-400">
            {monthlyKpi.completed} <span className="text-xs font-normal opacity-75">งาน</span>
          </div>
          <div className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-1">
            ความสำเร็จ {monthlyKpi.completionRate}%
          </div>
        </div>

        <div className="card p-3.5 border border-amber-500/20 bg-amber-500/5 shadow-xs">
          <div className="text-[11px] font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1">
            <Play size={12} />
            <span>กำลังปฏิบัติงาน</span>
          </div>
          <div className="text-xl font-black mt-0.5 font-mono text-amber-600 dark:text-amber-400">
            {monthlyKpi.inProgress} <span className="text-xs font-normal opacity-75">งาน</span>
          </div>
          <div className="text-[10px] text-amber-600 dark:text-amber-400 mt-1">
            อยู่ระหว่างดำเนินการ
          </div>
        </div>

        <div className="card p-3.5 border border-rose-500/20 bg-rose-500/5 shadow-xs">
          <div className="text-[11px] font-bold text-rose-700 dark:text-rose-400 flex items-center gap-1">
            <AlertTriangle size={12} />
            <span>เกินกำหนด SLA</span>
          </div>
          <div className="text-xl font-black mt-0.5 font-mono text-rose-600 dark:text-rose-400">
            {monthlyKpi.overdue} <span className="text-xs font-normal opacity-75">งาน</span>
          </div>
          <div className="text-[10px] text-rose-600 dark:text-rose-400 mt-1">
            ต้องเร่งติดตาม
          </div>
        </div>

        <div className="card p-3.5 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1">
            <TrendingUp size={12} />
            <span>อัตราความสำเร็จ</span>
          </div>
          <div className="text-xl font-black mt-0.5 font-mono text-blue-600 dark:text-blue-400">
            {monthlyKpi.completionRate}%
          </div>
          <div className="w-full bg-slate-200 dark:bg-slate-700 h-1.5 rounded-full mt-2 overflow-hidden">
            <div
              className="bg-blue-600 h-1.5 rounded-full transition-all duration-300"
              style={{ width: `${monthlyKpi.completionRate}%` }}
            />
          </div>
        </div>

        <div className="card p-3.5 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1">
            <Clock size={12} />
            <span>ตรงเวลา (On-Time)</span>
          </div>
          <div className="text-xl font-black mt-0.5 font-mono text-emerald-600 dark:text-emerald-400">
            {monthlyKpi.completed > 0 ? `${monthlyKpi.onTimeRate}%` : '—'}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
            ทันกำหนด {monthlyKpi.onTimeCompleted}/{monthlyKpi.completed} งาน
          </div>
        </div>
      </div>

      {/* ── UNIFIED COLLAPSIBLE FILTER BOX ───────────────────────── */}
      <div className="rounded-2xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800/90 shadow-2xs overflow-hidden transition-all">
        {/* Accordion Header */}
        <div className="flex items-center justify-between px-3.5 py-2 cursor-pointer select-none">
          <button
            type="button"
            onClick={toggleAccordion}
            className="flex items-center gap-2 text-left cursor-pointer group select-none flex-1 min-w-0"
            title={isFilterOpen ? 'คลิกเพื่อพับเก็บ' : 'คลิกเพื่อขยายตัวกรองและค้นหา'}
            aria-expanded={isFilterOpen}
          >
            <SlidersHorizontal size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="font-bold text-xs text-slate-800 dark:text-slate-100 truncate">
              ค้นหา & ตัวกรอง
            </span>
            {filteredTasks.length < monthlyKpi.total ? (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shrink-0">
                กำลังกรอง ({filteredTasks.length}/{monthlyKpi.total})
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono text-slate-500 bg-slate-100 dark:bg-slate-800 shrink-0">
                {monthlyKpi.total} รายการ
              </span>
            )}
            <div className="flex items-center gap-1.5 ml-auto shrink-0 pr-0.5">
              {hasActiveFilters && (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation()
                    handleClearAllFilters()
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.stopPropagation()
                      handleClearAllFilters()
                    }
                  }}
                  className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 flex items-center gap-1 transition-colors px-2 py-0.5 rounded-md hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                  title="ล้างตัวกรองทั้งหมด"
                >
                  <X size={11} />
                  <span>ล้าง</span>
                </span>
              )}
              <div className="text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors p-1">
                {isFilterOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </div>
            </div>
          </button>
        </div>

        {/* Collapsible Content */}
        {isFilterOpen && (
          <div
            data-testid="monthly-schedule-filter-box-content"
            className="px-3.5 pb-3.5 pt-1 border-t border-slate-200/60 dark:border-slate-800/60 space-y-3 animate-fadeIn"
          >
            {/* Row 1: Search input (full width) + Refresh button */}
            <div className="flex items-center gap-2 pt-0.5">
              <div className="flex-1 min-w-0">
                <SearchInput
                  value={searchQuery}
                  onChange={setSearchQuery}
                  placeholder="ค้นหา M/C, Design, KI, ช่าง, เลขที่งาน..."
                  className="w-full"
                />
              </div>
              <button
                type="button"
                onClick={onRefresh || (() => {})}
                disabled={loading}
                className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-slate-500 active:scale-90 transition-transform flex-shrink-0 min-w-[40px] min-h-[40px] flex items-center justify-center shadow-2xs cursor-pointer"
                title="รีเฟรชข้อมูล"
                aria-label="รีเฟรชข้อมูล"
              >
                <RefreshCw size={15} className={loading ? 'animate-spin text-blue-500' : ''} />
              </button>
            </div>

            {/* Row 2: Multi-Select Filter Cards (Types, Statuses, Causes) */}
            <WorkOrdersMonthlyScheduleFilterCards
              isMobile={isMobile}
              totalCount={monthlyKpi.total}
              // 1. Job Types
              selectedJobTypes={selectedJobTypes}
              typeCounts={filterCounts.types}
              onToggleType={handleToggleJobType}
              onClearTypes={handleClearJobTypes}
              // 2. Statuses
              selectedStatusFilters={selectedStatusFilters}
              statusCounts={filterCounts.statuses}
              onToggleStatus={handleToggleStatusFilter}
              onClearStatuses={handleClearStatusFilters}
              // 3. Causes
              selectedCauseFilters={selectedCauseFilters}
              causeCounts={filterCounts.causes}
              onToggleCause={handleToggleCauseFilter}
              onClearCauses={handleClearCauseFilters}
            />

            {/* Row 3: Bottom utility bar (Item count string + Hint + Clear All button) */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80 flex-wrap gap-2 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400">
                  แสดงผล {filteredTasks.length} / {monthlyKpi.total} รายการ
                </div>
                <span className="text-[11px] text-slate-400 italic hidden sm:inline">
                  *คลิกแถบงานในไทม์ไลน์เพื่อดูรายละเอียดและนำทางไปที่ใบสั่งงาน
                </span>
              </div>

              <div className="flex items-center gap-2 ml-auto">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleClearAllFilters}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors font-bold text-xs cursor-pointer"
                    title="ล้างตัวกรองกลับเป็นค่าเริ่มต้น"
                  >
                    <RotateCcw size={12} />
                    <span>ล้างตัวกรอง</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── MODE 1: GANTT TIMELINE CALENDAR VIEW ────────────────────── */}
      {scheduleDisplayMode === 'timeline' && (
        <div className="space-y-3">
          {/* Legend Ribbon */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200/80 dark:border-slate-800 text-[11px]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-bold text-slate-500 dark:text-slate-400">สัญลักษณ์แถบสี:</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                <span className="w-3 h-3 rounded-md bg-emerald-500 inline-block" />
                <span>เสร็จสิ้น (Completed)</span>
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                <span className="w-3 h-3 rounded-md bg-amber-500 inline-block" />
                <span>กำลังทำ (In Progress)</span>
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                <span className="w-3 h-3 rounded-md bg-rose-500 inline-block" />
                <span>เกิน SLA (Overdue)</span>
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                <span className="w-3 h-3 rounded-md bg-purple-500 inline-block" />
                <span>รออะไหล่ / รอช่าง</span>
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                <span className="w-3 h-3 rounded-md bg-slate-400 inline-block" />
                <span>ยกเลิก</span>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium text-rose-600 dark:text-rose-400">
                <span className="w-3 h-3 rounded-md bg-rose-100 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 inline-block" />
                <span>วันอาทิตย์</span>
              </span>
            </div>
          </div>

          {/* Gantt Scroll Container */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
            <div className="min-w-[1280px]">
              {/* Timeline Header Row */}
              <div className="flex items-stretch border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 text-xs font-bold sticky top-0 z-10">
                <div className="w-10 shrink-0 py-2 px-1 text-center text-slate-400 border-r border-slate-200 dark:border-slate-800">
                  #
                </div>
                <div className="w-44 shrink-0 py-2 px-3 text-slate-700 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span>เครื่องจักร (M/C)</span>
                  <span className="text-[10px] text-slate-400 font-normal">สถานะ</span>
                </div>

                {/* Day Columns Header */}
                <div
                  className="flex-1 grid text-center"
                  style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(32px, 1fr))` }}
                >
                  {calendarDays.map((day) => (
                    <div
                      key={day.dayNumber}
                      className={`py-1.5 px-0.5 border-r border-slate-200/60 dark:border-slate-800/80 flex flex-col items-center justify-center ${
                        day.isSunday
                          ? 'bg-rose-50/80 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400'
                          : day.isToday
                          ? 'bg-blue-50/80 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 font-black ring-1 ring-inset ring-blue-500'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <span className="text-[10px] uppercase font-mono">{day.shortName}</span>
                      <span className="text-xs font-black">{String(day.dayNumber).padStart(2, '0')}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Timeline Body Rows */}
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredTasks.length === 0 ? (
                  <div className="py-16 text-center text-slate-400">
                    <p className="text-sm font-bold">ไม่พบรายการงานในเดือน {monthLabel} ตามเงื่อนไขที่เลือก</p>
                    <p className="text-xs mt-1">ลองเปลี่ยนคำค้นหา หรือกดดูเดือนอื่นผ่านเมนูด้านบน</p>
                  </div>
                ) : (
                  filteredTasks.map((task, idx) => {
                    const range = getTaskDayRange(task, selectedYear, selectedMonth, daysInMonth)
                    const isSelected = selectedTaskKey === task.key

                    return (
                      <div
                        key={task.key || idx}
                        data-testid={`gantt-row-${task.code}`}
                        className={`flex items-stretch hover:bg-slate-50/70 dark:hover:bg-slate-900/50 transition-colors ${
                          isSelected ? 'bg-blue-500/10' : ''
                        }`}
                      >
                        {/* Index */}
                        <div className="w-10 shrink-0 py-1.5 px-1 text-center text-slate-400 font-mono text-xs flex items-center justify-center border-r border-slate-200 dark:border-slate-800">
                          {idx + 1}
                        </div>

                        {/* Machine Name & Status (Clean, Orderly 1-Column) */}
                        <MonthlyTimelineMachineCell
                          task={task}
                          isSelected={isSelected}
                          onSelect={(t) => setSelectedTaskKey(selectedTaskKey === t.key ? null : t.key)}
                        />

                        {/* 31 Calendar Days Gantt Grid */}
                        <div
                          className="flex-1 grid relative items-center py-2 px-0.5"
                          style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(32px, 1fr))` }}
                        >
                          {/* Background Column Guidelines */}
                          {calendarDays.map((day) => (
                            <div
                              key={day.dayNumber}
                              className={`h-full border-r border-slate-100 dark:border-slate-800/40 pointer-events-none ${
                                day.isSunday ? 'bg-rose-50/30 dark:bg-rose-950/10' : ''
                              }`}
                            />
                          ))}

                          {/* Horizontal Start-to-Finish Gantt Bar */}
                          {range && (
                            <div
                              data-testid={`gantt-bar-${task.code}`}
                              style={{
                                gridColumnStart: range.startDay,
                                gridColumnEnd: range.endDay + 1,
                                left: '2px',
                                right: '2px',
                                width: 'calc(100% - 4px)',
                              }}
                              onClick={() => setSelectedTaskKey(selectedTaskKey === task.key ? null : task.key)}
                              title={`${task.code} (${task.mc}) | เริ่ม: ${task.startDate || '-'} → จบ: ${task.endDate || (task.isCancelled ? 'ยกเลิก' : task.isCompleted ? '—' : 'กำลังทำ')} | ${task.statusMeta?.label}`}
                              className={`absolute z-5 h-[26px] rounded-lg px-2 flex items-center justify-between font-bold text-[10.5px] cursor-pointer transition-all hover:scale-[1.01] hover:shadow-md overflow-hidden ${getBarGradient(task)}`}
                            >
                              <div className="flex items-center gap-1.5 truncate">
                                <span className="font-mono text-[10px] opacity-95">{task.code}</span>
                                <span className="truncate">
                                  {task.mc} {task.design ? `· ${task.design}` : ''}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0 ml-1 font-mono text-[10px]">
                                <span>{range.startDay} → {task.isCompleted ? range.endDay : (task.isCancelled ? 'ยกเลิก' : 'กำลังทำ')}</span>
                                {task.isCompleted && <CheckCircle2 size={12} className="text-white" />}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── MODE 2: TABLE VIEW ──────────────────────────────────────── */}
      {scheduleDisplayMode === 'table' && (
        <div className="card border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-900/80 text-slate-600 dark:text-slate-400 font-bold border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3 text-center w-12">#</th>
                  <th className="py-2.5 px-3">เลขที่งาน</th>
                  <th className="py-2.5 px-3">เครื่องจักร (M/C)</th>
                  <th className="py-2.5 px-3">ลายผ้า (Design)</th>
                  <th className="py-2.5 px-3">เลข KI</th>
                  <th className="py-2.5 px-3">ประเภทงาน</th>
                  <th className="py-2.5 px-3">วันที่เริ่ม → จบงาน</th>
                  <th className="py-2.5 px-3">ช่างผู้รับผิดชอบ</th>
                  <th className="py-2.5 px-3">สถานะ</th>
                  <th className="py-2.5 px-3">SLA</th>
                  <th className="py-2.5 px-3 text-right">ดำเนินการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredTasks.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-12 text-center text-slate-400">
                      ไม่พบรายการงานในเดือนนี้ตามเงื่อนไขที่เลือก
                    </td>
                  </tr>
                ) : (
                  filteredTasks.map((task, idx) => {
                    const tm = TYPE_META_BY_KEY[task.jobType] || TYPE_META_BY_KEY.REPAIR
                    return (
                      <tr
                        key={task.key || idx}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-900/50 transition-colors"
                      >
                        <td className="py-2.5 px-3 text-center font-mono text-slate-400 font-bold">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-blue-600 dark:text-blue-400">
                          {task.code}
                        </td>
                        <td className="py-2.5 px-3 font-extrabold text-slate-900 dark:text-slate-100">
                          {task.mc}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-700 dark:text-slate-300">
                          🎨 {task.design || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-600 dark:text-slate-400">
                          {task.ki ? `KI-${task.ki}` : '—'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="inline-flex items-center gap-1 font-semibold">
                            <span>{tm.icon}</span>
                            <span>{tm.shortLabel}</span>
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono">
                          {task.startDate || '-'} → {task.endDate || (task.isCancelled ? 'ยกเลิก' : task.isCompleted ? '—' : 'กำลังทำ')}
                        </td>
                        <td className="py-2.5 px-3">
                          {task.technicians || 'ยังไม่ระบุ'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${task.statusMeta?.badgeClass || 'badge-slate'}`}>
                            {task.statusMeta?.label || task.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          {!task.isCancelled && (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                task.sla?.isOverdue
                                  ? 'bg-rose-500/15 text-rose-600 border-rose-500/30'
                                  : 'bg-emerald-500/15 text-emerald-600 border-emerald-500/30'
                              }`}
                            >
                              {task.sla?.isOverdue ? 'เกิน SLA' : 'ทัน SLA'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {onNavigateToTask && (
                            <button
                              type="button"
                              onClick={() => onNavigateToTask(task)}
                              className="btn-outline text-[11px] px-2.5 py-1 cursor-pointer inline-flex items-center gap-1"
                            >
                              <span>ดูงาน</span>
                              <ArrowUpRight size={12} />
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Task Detail Modal Popup (When Machine Name or Gantt Bar is Clicked) ────── */}
      {inspectedTask && (
        <MonthlyTaskDetailModal
          task={inspectedTask}
          onClose={() => setSelectedTaskKey(null)}
          onNavigateToTask={onNavigateToTask}
        />
      )}
    </div>
  )
}
