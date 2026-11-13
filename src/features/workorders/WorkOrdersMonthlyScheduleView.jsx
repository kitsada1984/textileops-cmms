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
  Search,
  ArrowUpRight,
  Eye,
  X,
} from 'lucide-react'
import {
  JOB_TYPE_META,
  THAI_MONTHS_FULL,
} from './workOrderDashboardStats.js'
import {
  getTaskDayRange,
  filterMonthlyScheduleTasks,
  computeMonthlyKpiStats,
} from './workOrdersMonthlyTimeline.js'

const TYPE_META_BY_KEY = Object.fromEntries(JOB_TYPE_META.map((t) => [t.key, t]))

const STATUS_FILTER_OPTIONS = [
  { key: 'ALL', label: 'ทั้งหมด' },
  { key: 'IN_PROGRESS', label: 'กำลังทำ', dot: 'bg-amber-500' },
  { key: 'COMPLETED', label: 'เสร็จสิ้น', dot: 'bg-emerald-500' },
  { key: 'OVERDUE', label: 'เกิน SLA', dot: 'bg-rose-500' },
  { key: 'CANCELLED', label: 'ยกเลิก', dot: 'bg-slate-400' },
]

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
  if (task.status === 'WAITING_PARTS' || task.status === 'WAITING_TECH') {
    return 'bg-gradient-to-r from-purple-500 to-indigo-600 text-white shadow-xs'
  }
  return 'bg-gradient-to-r from-amber-500 to-amber-600 text-white shadow-xs animate-pulse ring-1 ring-amber-300'
}

/**
 * Monthly Machine & Design Progress Schedule View modeled after PMMonthlyScheduleView.
 * Provides a 31-day Gantt timeline showing start-to-finish progress bars across machines, designs, and KIs.
 */
export function WorkOrdersMonthlyScheduleView({
  tasks = [],
  selectedYear,
  selectedMonth,
  availableYears = [],
  onSelectYear,
  onSelectMonth,
  onBackToOverview,
  onNavigateToTask,
}) {
  const [scheduleDisplayMode, setScheduleDisplayMode] = useState('timeline') // 'timeline' | 'table'
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedJobType, setSelectedJobType] = useState('ALL')
  const [selectedStatusFilter, setSelectedStatusFilter] = useState('ALL')
  const [selectedTaskKey, setSelectedTaskKey] = useState(null)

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

  const filteredTasks = useMemo(
    () =>
      filterMonthlyScheduleTasks(tasks, {
        year: selectedYear,
        month: selectedMonth,
        searchQuery,
        jobType: selectedJobType,
        statusFilter: selectedStatusFilter,
      }),
    [tasks, selectedYear, selectedMonth, searchQuery, selectedJobType, selectedStatusFilter],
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
              {(availableYears.length > 0 ? availableYears : [selectedYear]).map((y) => (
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

      {/* ── Filter & Search Toolbar ─────────────────────────────────── */}
      <div className="card p-3.5 sm:p-4 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Search Box */}
          <div className="relative min-w-[220px] sm:w-72">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหา M/C, Design, KI, ช่าง, เลขที่งาน..."
              className="input pl-8 py-1.5 text-xs w-full min-h-[38px]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* Job Type Filter Chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-500 mr-1">ประเภท:</span>
            <button
              type="button"
              onClick={() => setSelectedJobType('ALL')}
              className={`px-2.5 py-1 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                selectedJobType === 'ALL'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-blue-400'
              }`}
            >
              ทุกประเภท
            </button>
            {JOB_TYPE_META.map((meta) => (
              <button
                key={meta.key}
                type="button"
                onClick={() => setSelectedJobType(selectedJobType === meta.key ? 'ALL' : meta.key)}
                className={`px-2.5 py-1 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                  selectedJobType === meta.key
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-blue-400'
                }`}
              >
                {meta.icon} {meta.shortLabel}
              </button>
            ))}
          </div>

          {/* Status Filter Chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-500 mr-1">สถานะ:</span>
            {STATUS_FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setSelectedStatusFilter(opt.key)}
                className={`px-2.5 py-1 rounded-full text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                  selectedStatusFilter === opt.key
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-indigo-400'
                }`}
              >
                {opt.dot && <span className={`w-2 h-2 rounded-full ${opt.dot}`} />}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="text-[11px] font-mono text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <span>แสดงผล {filteredTasks.length} / {monthlyKpi.total} รายการ</span>
          <span>*คลิกแถบงานในไทม์ไลน์เพื่อดูรายละเอียดและนำทางไปที่ใบสั่งงาน</span>
        </div>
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
                <div className="w-68 shrink-0 py-2 px-3 text-slate-700 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800">
                  เครื่องจักร (M/C) · ลายผ้า (Design) · KI
                </div>
                <div className="w-40 shrink-0 py-2 px-2 text-center text-slate-700 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800">
                  สถานะ / ช่าง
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
                    const tm = TYPE_META_BY_KEY[task.jobType] || TYPE_META_BY_KEY.REPAIR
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
                        <div className="w-10 shrink-0 py-2 px-1 text-center text-slate-400 font-mono text-xs flex items-center justify-center border-r border-slate-200 dark:border-slate-800">
                          {idx + 1}
                        </div>

                        {/* Machine & Design & KI Info */}
                        <div className="w-68 shrink-0 py-2 px-3 border-r border-slate-200 dark:border-slate-800 flex flex-col justify-center min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-extrabold text-xs text-blue-600 dark:text-blue-400 font-mono">
                              {task.mc}
                            </span>
                            {task.ki && (
                              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 font-bold text-slate-600 dark:text-slate-400">
                                KI-{task.ki}
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400">· {tm.shortLabel}</span>
                          </div>
                          <div className="text-xs font-bold truncate mt-0.5" style={{ color: 'var(--text-900)' }} title={task.design || 'ไม่ระบุลายผ้า'}>
                            🎨 {task.design || 'ไม่ระบุลายผ้า'}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate mt-0.5">
                            {task.code} · {task.details}
                          </div>
                        </div>

                        {/* Status / Tech / Action */}
                        <div className="w-40 shrink-0 py-2 px-2.5 border-r border-slate-200 dark:border-slate-800 flex flex-col justify-center gap-1 text-xs">
                          <div className="flex items-center justify-between gap-1">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border truncate ${task.statusMeta?.badgeClass || 'badge-slate'}`}>
                              {task.statusMeta?.label || task.status}
                            </span>
                            {onNavigateToTask && (
                              <button
                                type="button"
                                onClick={() => onNavigateToTask(task)}
                                className="text-slate-400 hover:text-blue-600 p-0.5 rounded cursor-pointer"
                                title="เปิดดูใบสั่งงานนี้"
                              >
                                <ArrowUpRight size={13} />
                              </button>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            👷 {task.technicians || 'ยังไม่ระบุช่าง'}
                          </div>
                        </div>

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
                              title={`${task.code} (${task.mc}) | เริ่ม: ${task.startDate || '-'} → จบ: ${task.endDate || 'กำลังทำ'} | ${task.statusMeta?.label}`}
                              className={`absolute z-5 h-[26px] rounded-lg px-2 flex items-center justify-between font-bold text-[10.5px] cursor-pointer transition-all hover:scale-[1.01] hover:shadow-md overflow-hidden ${getBarGradient(task)}`}
                            >
                              <div className="flex items-center gap-1.5 truncate">
                                <span className="font-mono text-[10px] opacity-95">{task.code}</span>
                                <span className="truncate">
                                  {task.mc} {task.design ? `· ${task.design}` : ''}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0 ml-1 font-mono text-[10px]">
                                <span>{range.startDay} → {task.isCompleted ? range.endDay : 'กำลังทำ'}</span>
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
                          {task.startDate || '-'} → {task.endDate || 'กำลังทำ'}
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

      {/* ── Task Detail Popover Panel (When a Task Bar is Clicked) ────── */}
      {inspectedTask && (
        <div
          data-testid="inspected-task-panel"
          className="p-4 rounded-2xl border-2 border-blue-500/70 bg-blue-50/50 dark:bg-slate-900/95 shadow-xl space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-blue-600 text-white">
              <Eye size={12} />
              <span>รายละเอียดงาน: {inspectedTask.code}</span>
            </span>
            <div className="flex items-center gap-2">
              {onNavigateToTask && (
                <button
                  type="button"
                  onClick={() => onNavigateToTask(inspectedTask)}
                  className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <span>ไปที่ใบสั่งงาน</span>
                  <ArrowUpRight size={13} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedTaskKey(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="p-2.5 rounded-xl bg-white dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] text-slate-400 font-bold">เครื่องจักร &amp; KI</div>
              <div className="font-extrabold text-sm text-slate-900 dark:text-slate-100 mt-0.5">
                {inspectedTask.mc} {inspectedTask.ki ? `· KI-${inspectedTask.ki}` : ''}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-white dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] text-slate-400 font-bold">ลายผ้า (Design)</div>
              <div className="font-extrabold text-sm text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                🎨 {inspectedTask.design || 'ไม่ระบุลายผ้า'}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-white dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] text-slate-400 font-bold">วันที่เริ่มงาน → จบงาน</div>
              <div className="font-mono font-bold mt-0.5 text-slate-900 dark:text-slate-100">
                {inspectedTask.startDate || '-'} → {inspectedTask.endDate || 'กำลังทำ'}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-white dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] text-slate-400 font-bold">ช่างผู้รับผิดชอบ &amp; สถานะ</div>
              <div className="font-bold mt-0.5 truncate text-slate-900 dark:text-slate-100">
                👷 {inspectedTask.technicians || 'ยังไม่ระบุช่าง'} ({inspectedTask.statusMeta?.label})
              </div>
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs">
            <div className="text-[10px] font-bold text-slate-400 mb-0.5">รายละเอียดงาน / ปัญหาที่บันทึก</div>
            <div className="text-slate-800 dark:text-slate-200 leading-relaxed">{inspectedTask.details}</div>
          </div>
        </div>
      )}
    </div>
  )
}
