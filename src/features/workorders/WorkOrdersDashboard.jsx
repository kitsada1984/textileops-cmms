import { useMemo, useState } from 'react'
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  PieChart,
  Sliders,
  Target,
  UserCheck,
  RefreshCw,
  SlidersHorizontal,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react'
import useDeviceView from '../../hooks/useDeviceView'
import SearchInput from '../../components/ui/SearchInput'
import { WorkOrderTypeCard } from './WorkOrderTypeCard.jsx'
import { WorkOrdersMonthlyProgress } from './WorkOrdersMonthlyProgress.jsx'
import { WorkOrdersTrackingTable } from './WorkOrdersTrackingTable.jsx'
import { WorkOrdersMonthlyScheduleView } from './WorkOrdersMonthlyScheduleView.jsx'
import WorkOrdersDashboardFilterCards from './WorkOrdersDashboardFilterCards.jsx'
import { useWorkOrdersDashboardFilters } from './useWorkOrdersDashboardFilters.js'
import {
  DASHBOARD_STATUS_OPTIONS,
  DEFAULT_KPI_TARGETS,
  THAI_MONTHS_SHORT,
  buildDashboardTasks,
  computeDashboardSummary,
  computeMonthlyProgress,
  filterDashboardTasks,
} from './workOrderDashboardStats.js'

const CAUSE_CARD_CONFIGS = [
  {
    field: 'personnel',
    drillKey: 'คน',
    icon: '👤',
    title: 'คน (Personnel)',
    subtitle: 'การปฏิบัติงาน / พนักงาน',
    borderClass: 'border-amber-500/25 hover:border-amber-500',
    iconBgClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
    subtitleClass: 'text-amber-600 dark:text-amber-400',
    badgeClass: 'badge-amber',
    legendClass: 'text-amber-600 dark:text-amber-400',
    dotClass: 'bg-amber-500',
    shortLabel: '👤 คน:',
    barLabel: 'คน',
  },
  {
    field: 'machine',
    drillKey: 'เครื่องจักร',
    icon: '⚙️',
    title: 'เครื่องจักร (Machine)',
    subtitle: 'อุปกรณ์ / ความสึกหรอ',
    borderClass: 'border-blue-500/25 hover:border-blue-500',
    iconBgClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-400',
    subtitleClass: 'text-blue-600 dark:text-blue-400',
    badgeClass: 'badge-blue',
    legendClass: 'text-blue-600 dark:text-blue-400',
    dotClass: 'bg-blue-500',
    shortLabel: '⚙️ เครื่องจักร:',
    barLabel: 'เครื่องจักร',
  },
  {
    field: 'material',
    drillKey: 'วัตถุดิบ',
    icon: '🧵',
    title: 'วัตถุดิบ (Material)',
    subtitle: 'เส้นด้าย / สารเคมี / ผ้า',
    borderClass: 'border-emerald-500/25 hover:border-emerald-500',
    iconBgClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
    subtitleClass: 'text-emerald-600 dark:text-emerald-400',
    badgeClass: 'badge-green',
    legendClass: 'text-emerald-600 dark:text-emerald-400',
    dotClass: 'bg-emerald-500',
    shortLabel: '🧵 วัตถุดิบ:',
    barLabel: 'วัตถุดิบ',
  },
]



function DashboardTopKpiStrip({ summary, hasLiveData }) {
  const pendingCount = summary?.statusCounts?.PENDING || 0
  const overdueCount = summary?.overdue || 0
  const cancelledCount = summary?.cancelled || 0
  const completionRate = summary?.completionRate ?? (summary?.total > 0 ? Math.round((summary.completed / summary.total) * 100) : 0)

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      <div className="card p-4 sm:p-5 flex items-center gap-3.5 border-l-4 border-l-blue-500">
        <div className="w-11 h-11 rounded-2xl bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center flex-shrink-0">
          <ClipboardList size={22} />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-medium" style={{ color: 'var(--text-500)' }}>
            งานทั้งหมด
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold mt-0.5" style={{ color: 'var(--text-900)' }}>
            {summary.total}
          </div>
          <div className="text-[10px] truncate mt-0.5" style={{ color: 'var(--text-400)' }}>
            {hasLiveData ? `สำเร็จ ${summary.completed} · ยกเลิก ${cancelledCount}` : 'ในระบบทั้งหมด'}
          </div>
        </div>
      </div>

      <div className="card p-4 sm:p-5 flex items-center gap-3.5 border-l-4 border-l-amber-500">
        <div className="w-11 h-11 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center flex-shrink-0">
          <Clock size={22} />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-medium" style={{ color: 'var(--text-500)' }}>
            กำลังปฏิบัติงาน
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-amber-600 dark:text-amber-400 mt-0.5">
            {summary.active}
          </div>
          <div className="text-[10px] truncate mt-0.5" style={{ color: 'var(--text-400)' }}>
            {hasLiveData ? `รออนุมัติ ${pendingCount} · เกิน SLA ${overdueCount}` : 'ที่ยังเปิดและรอดำเนินการ'}
          </div>
        </div>
      </div>

      <div className="card p-4 sm:p-5 flex items-center gap-3.5 border-l-4 border-l-emerald-500">
        <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
          <CheckCircle2 size={22} />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-medium" style={{ color: 'var(--text-500)' }}>
            งานเสร็จสิ้นแล้ว
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-0.5">
            {summary.completed}
          </div>
          <div className="text-[10px] truncate mt-0.5" style={{ color: 'var(--text-400)' }}>
            {hasLiveData ? `ปิดงาน ${completionRate}% · ยกเลิก ${cancelledCount}` : 'บันทึกปิดงานสมบูรณ์'}
          </div>
        </div>
      </div>

      <div className="card p-4 sm:p-5 flex items-center gap-3.5 border-l-4 border-l-indigo-500">
        <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center flex-shrink-0">
          <Target size={22} />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-medium" style={{ color: 'var(--text-500)' }}>
            อัตราผ่าน KPI รวม
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-indigo-600 dark:text-indigo-400 mt-0.5">
            {summary.overallRate}%
          </div>
          <div className="text-[10px] truncate mt-0.5" style={{ color: 'var(--text-400)' }}>
            {hasLiveData && summary.avgDurationText ? `เฉลี่ย ${summary.avgDurationText}` : 'ประสิทธิภาพการทำงานรวม'}
          </div>
        </div>
      </div>
    </div>
  )
}

function DashboardStatusPipeline({ statusCounts, statusFilter, onToggleStatus }) {
  return (
    <div className="card p-3 sm:p-3.5 border border-slate-200 dark:border-slate-800 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-bold flex items-center gap-1.5" style={{ color: 'var(--text-800)' }}>
          <Activity size={14} className="text-blue-500" />
          <span>จุดคอขวดรายสถานะ (รวมรออนุมัติ เสร็จสิ้น และยกเลิก)</span>
        </span>
        <span className="text-[11px]" style={{ color: 'var(--text-500)' }}>
          คลิกป้ายสถานะเพื่อกรองตารางติดตามงานด้านล่าง
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        {DASHBOARD_STATUS_OPTIONS.map((opt) => {
          const count = statusCounts?.[opt.value] || 0
          const isSelected = Array.isArray(statusFilter)
            ? statusFilter.includes(opt.value)
            : statusFilter === opt.value
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onToggleStatus(opt.value)}
              className={`px-2.5 py-2 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-1.5 ${
                isSelected
                  ? 'border-blue-500 ring-2 ring-blue-500/20 bg-blue-500/10'
                  : 'bg-slate-50/70 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 hover:border-blue-400'
              }`}
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: opt.dotColor }} />
                <span className="text-[11px] font-bold truncate" style={{ color: 'var(--text-800)' }}>
                  {opt.label}
                </span>
              </span>
              <span className="font-mono text-xs font-extrabold" style={{ color: 'var(--text-900)' }}>
                {count}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function DashboardProblemCauseSection({ summary, handleDrilldownByCause }) {
  const causeStats = summary.causeStats
  const totalDenominator = summary.total || 1
  const unspecified = causeStats.unspecified

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold">
            <PieChart size={16} />
          </div>
          <div>
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-900)' }}>
              <span>สรุปการวิเคราะห์สาเหตุปัญหา (Problem Cause & Root Cause Analytics)</span>
            </h2>
            <p className="text-[11px]" style={{ color: 'var(--text-500)' }}>
              สถิติแยกตาม คน (Man), เครื่องจักร (Machine), วัตถุดิบ (Material) และงานที่รอระบุสาเหตุ
            </p>
          </div>
        </div>
        <div className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
          รวม {summary.total} รายการ
        </div>
      </div>

      <div className="card p-4 space-y-3 border border-slate-200 dark:border-slate-800 shadow-2xs">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold flex items-center gap-1.5" style={{ color: 'var(--text-700)' }}>
            <span>สัดส่วนสาเหตุปัญหาภาพรวม (Overall Distribution)</span>
          </span>
          <span className="text-[11px] font-mono text-slate-500">100% Total Jobs</span>
        </div>

        <div className="w-full h-3.5 rounded-full bg-slate-100 dark:bg-slate-800 flex overflow-hidden p-0.5 gap-0.5 shadow-inner">
          {CAUSE_CARD_CONFIGS.map((cfg) => {
            const entry = causeStats[cfg.field]
            if (!entry || entry.total <= 0) return null
            return (
              <div
                key={cfg.field}
                className={`h-full ${cfg.dotClass} rounded-sm transition-all duration-500 hover:opacity-90 cursor-pointer`}
                style={{ width: `${(entry.total / totalDenominator) * 100}%` }}
                title={`${cfg.barLabel}: ${entry.total} งาน (${entry.percentage}%)`}
                onClick={() => handleDrilldownByCause?.(cfg.drillKey)}
              />
            )
          })}
          {unspecified.total > 0 && (
            <div
              className="h-full bg-slate-400 dark:bg-slate-600 rounded-sm transition-all duration-500 hover:opacity-90 cursor-pointer"
              style={{ width: `${(unspecified.total / totalDenominator) * 100}%` }}
              title={`ยังไม่ระบุ: ${unspecified.total} งาน (${unspecified.percentage}%)`}
              onClick={() => handleDrilldownByCause?.('UNSPECIFIED')}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            {CAUSE_CARD_CONFIGS.map((cfg) => {
              const entry = causeStats[cfg.field]
              return (
                <button
                  key={cfg.field}
                  type="button"
                  onClick={() => handleDrilldownByCause?.(cfg.drillKey)}
                  className="flex items-center gap-1.5 hover:opacity-80 transition-opacity text-left cursor-pointer"
                >
                  <span className={`w-2.5 h-2.5 rounded-full ${cfg.dotClass} inline-block flex-shrink-0`} />
                  <span className="font-semibold" style={{ color: 'var(--text-800)' }}>{cfg.shortLabel}</span>
                  <b className={`font-mono ${cfg.legendClass}`}>{entry.total} งาน</b>
                  <span className="text-[11px] text-slate-400 font-mono">({entry.percentage}%)</span>
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => handleDrilldownByCause?.('UNSPECIFIED')}
              className="flex items-center gap-1.5 hover:opacity-80 transition-opacity text-left cursor-pointer"
            >
              <span className="w-2.5 h-2.5 rounded-full bg-slate-400 dark:bg-slate-600 inline-block flex-shrink-0" />
              <span className="font-semibold" style={{ color: 'var(--text-800)' }}>❓ ยังไม่ระบุ:</span>
              <b className="font-mono text-slate-600 dark:text-slate-400">{unspecified.total} งาน</b>
              <span className="text-[11px] text-slate-400 font-mono">({unspecified.percentage}%)</span>
            </button>
          </div>
          <div className="text-[11px] text-slate-500 italic">
            *คลิกที่สาเหตุเพื่อเจาะจงดูรายการใบสั่งงาน (Quick Drilldown)
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
        {CAUSE_CARD_CONFIGS.map((cfg) => {
          const entry = causeStats[cfg.field]
          return (
            <div
              key={cfg.field}
              onClick={() => handleDrilldownByCause?.(cfg.drillKey)}
              className={`card p-4 space-y-3 border ${cfg.borderClass} hover:shadow-md transition-all cursor-pointer group flex flex-col justify-between`}
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <div className={`w-9 h-9 rounded-xl ${cfg.iconBgClass} flex items-center justify-center font-bold text-base group-hover:scale-105 transition-transform`}>
                      {cfg.icon}
                    </div>
                    <div>
                      <h3 className="font-bold text-sm" style={{ color: 'var(--text-900)' }}>{cfg.title}</h3>
                      <p className={`text-[11px] ${cfg.subtitleClass} font-medium`}>{cfg.subtitle}</p>
                    </div>
                  </div>
                  <span className={`badge ${cfg.badgeClass} text-xs font-bold font-mono`}>
                    {entry.percentage}%
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-center text-xs">
                  <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-900/60">
                    <div className="text-[10px]" style={{ color: 'var(--text-400)' }}>ทั้งหมด</div>
                    <div className="font-bold text-sm" style={{ color: 'var(--text-900)' }}>{entry.total}</div>
                  </div>
                  <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                    <div className="text-[10px]">ทัน SLA</div>
                    <div className="font-bold text-sm">{entry.onTime}</div>
                  </div>
                  <div className="p-2 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
                    <div className="text-[10px]">เกิน SLA</div>
                    <div className="font-bold text-sm">{entry.overdue}</div>
                  </div>
                </div>

                <div className="space-y-1 text-xs pt-1" style={{ color: 'var(--text-500)' }}>
                  <div className="flex justify-between">
                    <span>อัตราทันเป้า SLA:</span>
                    <b className="font-mono text-emerald-600 dark:text-emerald-400">{entry.rate}%</b>
                  </div>
                  <div className="flex justify-between">
                    <span>ระยะเวลาเฉลี่ย:</span>
                    <b className="font-mono" style={{ color: 'var(--text-900)' }}>{entry.avgDurationText}</b>
                  </div>
                </div>
              </div>

              <div className={`pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[11px] ${cfg.legendClass} font-bold group-hover:translate-x-0.5 transition-transform`}>
                <span>ดูรายการงาน ({entry.total})</span>
                <ArrowRight size={13} />
              </div>
            </div>
          )
        })}

        <div
          onClick={() => handleDrilldownByCause?.('UNSPECIFIED')}
          className="card p-4 space-y-3 border border-slate-300 dark:border-slate-700 hover:border-slate-400 hover:shadow-md transition-all cursor-pointer group flex flex-col justify-between bg-slate-50/50 dark:bg-slate-900/30"
        >
          <div className="space-y-2.5">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-slate-500/15 text-slate-600 dark:text-slate-400 flex items-center justify-center font-bold text-base group-hover:scale-105 transition-transform">
                  ❓
                </div>
                <div>
                  <h3 className="font-bold text-sm" style={{ color: 'var(--text-900)' }}>ยังไม่ระบุ (Pending)</h3>
                  <p className="text-[11px] text-slate-500 font-medium">รอการระบุสาเหตุ</p>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold font-mono bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                {unspecified.percentage}%
              </span>
            </div>

            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center">
              <div className="text-[10px] text-slate-400 font-medium">งานที่ยังไม่ได้ระบุสาเหตุ</div>
              <div className="font-black text-xl text-slate-700 dark:text-slate-300 mt-0.5">
                {unspecified.total} <span className="text-xs font-normal">รายการ</span>
              </div>
              <div className="text-[10px] text-amber-600 dark:text-amber-400 font-medium mt-1">
                {unspecified.total > 0 ? '⚠️ ต้องติดตามช่างเพื่อสรุปสาเหตุ' : '✅ บันทึกสาเหตุครบทุกงาน'}
              </div>
            </div>

            <div className="text-[11px] text-slate-500 line-clamp-2">
              ช่วยหัวหน้างานติดตามใบสั่งงานที่เสร็จสิ้นหรือกำลังทำอยู่แต่ยังไม่ระบุสาเหตุ
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 font-bold group-hover:translate-x-0.5 transition-transform">
            <span>ดูงานค้างระบุ ({unspecified.total})</span>
            <ArrowRight size={13} />
          </div>
        </div>
      </div>
    </div>
  )
}

function DashboardUserMetricsSection({ userMetrics = [] }) {
  return (
    <div className="card p-5 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-900)' }}>
          <UserCheck size={16} className="text-emerald-500" />
          <span>สถิติการทำรายการแยกตามผู้ปฏิบัติงาน (Operational Metrics)</span>
        </h2>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-1">
        {userMetrics.map((u) => (
          <div key={u.name} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="min-w-0 pr-2">
              <div className="text-xs font-bold truncate" style={{ color: 'var(--text-900)' }}>
                {u.name}
              </div>
              <div className="text-[10px]" style={{ color: 'var(--text-500)' }}>
                รายการที่ดูแล
              </div>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-blue-500/15 text-blue-600 dark:text-blue-400 font-mono font-bold text-sm">
              {u.count}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function resolveDashboardDisplayYear(selectedYears, dateFrom, dateTo, fallbackYear) {
  if (selectedYears && selectedYears.length > 0) {
    const valid = selectedYears
      .map((y) => parseInt(y, 10))
      .filter((num) => Number.isInteger(num))
    if (valid.length > 0) return Math.max(...valid)
  }
  if (dateTo && dateTo.length >= 4) {
    const y = parseInt(dateTo.slice(0, 4), 10)
    if (Number.isInteger(y) && y > 1900) return y
  }
  if (dateFrom && dateFrom.length >= 4) {
    const y = parseInt(dateFrom.slice(0, 4), 10)
    if (Number.isInteger(y) && y > 1900) return y
  }
  return fallbackYear
}

export function WorkOrdersDashboard({
  kpiStats,
  allJobs,
  repairRequests = [],
  repairsLoaded,
  kpiTargets = DEFAULT_KPI_TARGETS,
  setKpiModalOpen,
  handleDrilldownByCause,
  onNavigateToTask,
  onRefresh,
  loading = false,
}) {
  const { isMobile } = useDeviceView()
  const nowYear = new Date().getFullYear()
  const hasLiveData = Array.isArray(allJobs)

  const allTasks = useMemo(
    () => (hasLiveData ? buildDashboardTasks({ allJobs, repairRequests, repairsLoaded, kpiTargets }) : []),
    [hasLiveData, allJobs, repairRequests, repairsLoaded, kpiTargets],
  )

  const {
    search,
    setSearch,
    selectedYears,
    setSelectedYears,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    preset,
    sort,
    typeFilters,
    statusFilters,
    causeFilters,
    source,
    setSource,
    displayLimit,
    setDisplayLimit,
    isFilterOpen,
    availableYears,
    filterCounts,
    filteredTasks,
    hasActiveFilters,
    toggleYearFilter,
    clearYearFilter,
    selectPreset,
    toggleTypeFilter,
    clearTypeFilters,
    toggleStatusFilter,
    clearStatusFilters,
    toggleCauseFilter,
    clearCauseFilters,
    toggleSort,
    setSortDir,
    handleClearAllFilters,
    toggleAccordion,
  } = useWorkOrdersDashboardFilters(allTasks, nowYear)

  const [selectedMonth, setSelectedMonth] = useState(null)
  const [viewMode, setViewMode] = useState('overview') // 'overview' | 'monthly'

  const handleClearAllAndMonth = () => {
    handleClearAllFilters()
    setSelectedMonth(null)
  }

  const displayYear = useMemo(
    () => resolveDashboardDisplayYear(selectedYears, dateFrom, dateTo, availableYears[0] || nowYear),
    [selectedYears, dateFrom, dateTo, availableYears, nowYear],
  )

  const liveSummary = useMemo(
    () => (hasLiveData ? computeDashboardSummary(filteredTasks, kpiTargets) : null),
    [hasLiveData, filteredTasks, kpiTargets],
  )

  const activeSummary = (hasLiveData ? liveSummary : kpiStats) || computeDashboardSummary([], kpiTargets)

  const monthlyProgress = useMemo(
    () =>
      computeMonthlyProgress(filteredTasks, displayYear, {
        startDate: dateFrom,
        endDate: dateTo,
      }),
    [filteredTasks, displayYear, dateFrom, dateTo],
  )

  const selectedMonthLabel = selectedMonth
    ? `${THAI_MONTHS_SHORT[selectedMonth - 1]} ${displayYear + 543}`
    : ''

  const monthlyScheduleTasks = useMemo(
    () => filterDashboardTasks(allTasks.length > 0 ? allTasks : filteredTasks, { source }),
    [allTasks, filteredTasks, source],
  )

  const visibleCount = hasLiveData ? filteredTasks.length : activeSummary.total
  const totalCount = hasLiveData ? allTasks.length : activeSummary.total

  if (viewMode === 'monthly') {
    return (
      <WorkOrdersMonthlyScheduleView
        tasks={monthlyScheduleTasks}
        selectedYear={displayYear}
        selectedMonth={selectedMonth || (new Date().getMonth() + 1)}
        availableYears={availableYears}
        onSelectYear={(newYear) => {
          setDateFrom('')
          setDateTo('')
          setSelectedYears([String(newYear)])
        }}
        onSelectMonth={setSelectedMonth}
        onBackToOverview={() => {
          const validYears = new Set(availableYears.map(String))
          if (selectedYears.length > 0 && selectedYears.every((y) => !validYears.has(String(y)))) {
            setSelectedYears([])
            setSelectedMonth(null)
          }
          setViewMode('overview')
        }}
        onNavigateToTask={onNavigateToTask}
        onRefresh={onRefresh}
        loading={loading}
      />
    )
  }

  return (
    <div className="space-y-6">
      {/* ── UNIFIED COLLAPSIBLE FILTER BOX ── */}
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
            {visibleCount < totalCount ? (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shrink-0">
                กำลังกรอง ({visibleCount}/{totalCount})
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono text-slate-500 bg-slate-100 dark:bg-slate-800 shrink-0">
                {totalCount} งาน
              </span>
            )}
            <div className="flex items-center gap-1.5 ml-auto shrink-0 pr-0.5">
              {hasActiveFilters && (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation()
                    handleClearAllAndMonth()
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.stopPropagation()
                      handleClearAllAndMonth()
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
            data-testid="dashboard-filter-box-content"
            className="px-3.5 pb-3.5 pt-1 border-t border-slate-200/60 dark:border-slate-800/60 space-y-3 animate-fadeIn"
          >
            {/* Row 1: Search input (full width) + Refresh button */}
            <div className="flex items-center gap-2 pt-0.5">
              <div className="flex-1 min-w-0">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="ค้นหาตามรหัสงาน, รหัสเครื่อง (MC), แบบงาน, ช่าง, อาการ/รายละเอียด..."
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

            {/* Row 2: Multi-Select Filter Cards (All 6 Categories + Source) */}
            <WorkOrdersDashboardFilterCards
              isMobile={isMobile}
              totalCount={totalCount}
              // 1. Date Range & Years
              availableYears={availableYears}
              selectedYears={selectedYears}
              yearCounts={filterCounts.years}
              onToggleYear={(yr) => { setSelectedMonth(null); toggleYearFilter(yr) }}
              onClearYears={() => { setSelectedMonth(null); clearYearFilter() }}
              dateFrom={dateFrom}
              setDateFrom={(v) => { setSelectedMonth(null); setDateFrom(v) }}
              dateTo={dateTo}
              setDateTo={(v) => { setSelectedMonth(null); setDateTo(v) }}
              preset={preset}
              onSelectPreset={(p) => { setSelectedMonth(null); selectPreset(p, displayYear) }}
              // 2. Sort
              activeSortKey={sort?.key || 'dateKey'}
              activeSortDir={sort?.dir || 'desc'}
              onToggleSort={toggleSort}
              onSetSortDir={setSortDir}
              // 3. Job Types
              typeFilters={typeFilters}
              typeCounts={filterCounts.types}
              onToggleType={toggleTypeFilter}
              onClearTypes={clearTypeFilters}
              // 4. Status
              statusFilters={statusFilters}
              statusCounts={filterCounts.statuses}
              onToggleStatus={toggleStatusFilter}
              onClearStatuses={clearStatusFilters}
              // 5. Causes
              causeFilters={causeFilters}
              causeCounts={filterCounts.causes}
              onToggleCause={toggleCauseFilter}
              onClearCauses={clearCauseFilters}
              // 6. Display Limit
              displayLimit={displayLimit}
              onSelectDisplayLimit={setDisplayLimit}
              // 7. Source
              source={source}
              onSelectSource={setSource}
            />

            {/* Row 3: Bottom utility bar (Item count string + Clear All button) */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80 flex-wrap gap-2 text-xs">
              <div className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400">
                แสดงผล {visibleCount} / {totalCount} งาน (ใบสั่งงาน + แจ้งซ่อมทุกสถานะ)
              </div>

              <div className="flex items-center gap-2 ml-auto">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleClearAllAndMonth}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors font-bold text-xs cursor-pointer"
                    title="ล้างตัวกรองทั้งหมดกลับเป็นค่าเริ่มต้น"
                  >
                    <RotateCcw size={12} />
                    <span>ล้างตัวกรองทั้งหมด</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <DashboardTopKpiStrip summary={activeSummary} hasLiveData={hasLiveData} />

      <DashboardStatusPipeline
        statusCounts={activeSummary.statusCounts}
        statusFilter={statusFilters}
        onToggleStatus={toggleStatusFilter}
      />

      {selectedYears.length > 1 && (
        <div
          data-testid="multi-year-chart-notice"
          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-900/20 dark:text-amber-300"
        >
          เลือกหลายปี ({selectedYears.map((y) => Number(y) + 543).sort((a, b) => a - b).join(', ')}) — กราฟรายเดือนแสดงเฉพาะปี {displayYear + 543} (KPI ด้านบนรวมทุกปีที่เลือก)
        </div>
      )}

      <WorkOrdersMonthlyProgress
        monthlyProgress={monthlyProgress}
        displayYear={displayYear}
        selectedMonth={selectedMonth}
        onSelectMonth={setSelectedMonth}
        summary={activeSummary}
        selectedType={typeFilters.length > 0 ? typeFilters : 'ALL'}
        onSelectType={(t) => {
          if (t === 'ALL') clearTypeFilters()
          else toggleTypeFilter(t)
        }}
        onOpenMonthlySchedule={(monthNum) => {
          setSelectedMonth(monthNum)
          setViewMode('monthly')
        }}
      />

      <WorkOrdersTrackingTable
        tasks={filteredTasks}
        displayYear={selectedMonth ? displayYear : (preset === 'ALL_TIME' ? null : displayYear)}
        selectedMonth={selectedMonth}
        selectedMonthLabel={selectedMonthLabel}
        statusFilter={statusFilters}
        onClearMonth={() => setSelectedMonth(null)}
        onClearStatusFilter={clearStatusFilters}
        onNavigateToTask={onNavigateToTask}
        displayLimit={displayLimit}
      />

      <div className="card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-900)' }}>
            <Target size={16} className="text-blue-500" />
            <span>สรุปประสิทธิภาพตามประเภทงาน (KPI Breakdown by Job Type)</span>
          </h2>
          {setKpiModalOpen && (
            <button
              type="button"
              onClick={() => setKpiModalOpen(true)}
              className="btn-outline text-xs py-1.5 px-3"
            >
              <Sliders size={13} /> ตั้งค่าเป้าหมาย SLA
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <WorkOrderTypeCard icon="🛠️" title="งานแจ้งซ่อม (Repair)" stats={activeSummary.repair} accent="blue" badgeClass="badge-green" />
          <WorkOrderTypeCard icon="🎨" title="งานปรับแบบ (Design)" stats={activeSummary.design} accent="amber" badgeClass="badge-yellow" />
          <WorkOrderTypeCard icon="🧹" title="PM / ล้างเครื่อง" stats={activeSummary.pm} accent="emerald" badgeClass="badge-green" />
          <WorkOrderTypeCard icon="⚙️" title="งานเตรียมเครื่อง (Setup)" stats={activeSummary.setup} accent="indigo" badgeClass="badge-indigo" optional />
        </div>
      </div>

      <DashboardProblemCauseSection
        summary={activeSummary}
        handleDrilldownByCause={(causeKey) => {
          toggleCauseFilter(causeKey)
          if (handleDrilldownByCause) {
            handleDrilldownByCause(causeKey)
          }
        }}
      />

      <DashboardUserMetricsSection userMetrics={activeSummary.userMetrics} />
    </div>
  )
}
