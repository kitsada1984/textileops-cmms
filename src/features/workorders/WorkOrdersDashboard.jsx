import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Filter,
  PieChart,
  Sliders,
  Target,
  UserCheck,
} from 'lucide-react'
import { WorkOrderTypeCard } from './WorkOrderTypeCard.jsx'
import { WorkOrdersMonthlyProgress } from './WorkOrdersMonthlyProgress.jsx'
import { WorkOrdersTrackingTable } from './WorkOrdersTrackingTable.jsx'
import { WorkOrdersMonthlyScheduleView } from './WorkOrdersMonthlyScheduleView.jsx'
import {
  DASHBOARD_STATUS_OPTIONS,
  DEFAULT_KPI_TARGETS,
  JOB_TYPE_META,
  THAI_MONTHS_SHORT,
  buildDashboardTasks,
  computeDashboardSummary,
  computeMonthlyProgress,
  filterDashboardTasks,
  getAvailableYears,
} from './workOrderDashboardStats.js'

const SOURCE_OPTIONS = [
  { key: 'ALL', label: 'ทั้งหมด' },
  { key: 'WORK_ORDER', label: 'ใบสั่งงาน' },
  { key: 'REPAIR_REQUEST', label: 'ใบแจ้งซ่อม' },
]

const PRESET_OPTIONS = [
  { key: 'YEAR', label: 'ทั้งปี' },
  { key: 'MONTH', label: 'เดือนนี้' },
  { key: 'LAST_90', label: '90 วัน' },
  { key: 'ALL_TIME', label: 'ทั้งหมด' },
]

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

function formatLocalYmd(date) {
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

function resolveInitialYear(tasks, fallbackYear) {
  if (tasks.some((t) => t.year === fallbackYear)) return fallbackYear
  const years = tasks.map((t) => t.year).filter((y) => Number.isInteger(y))
  return years.length > 0 ? Math.max(...years) : fallbackYear
}

function computePresetDates(presetKey, year, now = new Date()) {
  if (presetKey === 'MONTH') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1)
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0)
    return { preset: 'MONTH', displayYear: now.getFullYear(), startDate: formatLocalYmd(start), endDate: formatLocalYmd(end) }
  }
  if (presetKey === 'LAST_90') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89)
    return { preset: 'LAST_90', displayYear: now.getFullYear(), startDate: formatLocalYmd(start), endDate: formatLocalYmd(now) }
  }
  if (presetKey === 'ALL_TIME') {
    return { preset: 'ALL_TIME', displayYear: year, startDate: '', endDate: '' }
  }
  return { preset: 'YEAR', displayYear: year, startDate: `${year}-01-01`, endDate: `${year}-12-31` }
}

function DashboardFilterBar({
  selectedType,
  onSelectType,
  selectedSource,
  onSelectSource,
  availableYears,
  dateFilter,
  onYearChange,
  onStartDateChange,
  onEndDateChange,
  onSelectPreset,
  visibleCount,
  totalCount,
}) {
  return (
    <div className="card p-3.5 sm:p-4 border border-slate-200 dark:border-slate-800 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold inline-flex items-center gap-1 mr-1" style={{ color: 'var(--text-500)' }}>
            <Filter size={13} />
            ประเภทงาน:
          </span>
          <button
            type="button"
            onClick={() => onSelectType('ALL')}
            className={`px-2.5 py-1 rounded-full text-xs font-bold border transition-all cursor-pointer ${
              selectedType === 'ALL'
                ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-blue-400'
            }`}
          >
            ทุกประเภทงาน
          </button>
          {JOB_TYPE_META.map((tm) => (
            <button
              key={tm.key}
              type="button"
              onClick={() => onSelectType(selectedType === tm.key ? 'ALL' : tm.key)}
              className={`px-2.5 py-1 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                selectedType === tm.key
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-blue-400'
              }`}
            >
              {tm.icon} {tm.shortLabel}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold mr-1" style={{ color: 'var(--text-500)' }}>แหล่งข้อมูล:</span>
          {SOURCE_OPTIONS.map((src) => (
            <button
              key={src.key}
              type="button"
              onClick={() => onSelectSource(src.key)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                selectedSource === src.key
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-indigo-400'
              }`}
            >
              {src.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-bold" style={{ color: 'var(--text-700)' }}>
            <Calendar size={14} className="text-blue-500" />
            ช่วงวันที่:
          </span>

          <div className="flex items-center gap-1.5">
            <label htmlFor="dashboard-year-select" className="text-[11px] font-semibold" style={{ color: 'var(--text-500)' }}>
              ปี
            </label>
            <select
              id="dashboard-year-select"
              aria-label="ปีที่แสดงผล"
              value={dateFilter.displayYear}
              onChange={(e) => onYearChange(parseInt(e.target.value, 10))}
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold font-mono"
              style={{ color: 'var(--text-900)' }}
            >
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y + 543} ({y})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="dashboard-start-date" className="text-[11px] font-semibold" style={{ color: 'var(--text-500)' }}>
              ตั้งแต่
            </label>
            <input
              id="dashboard-start-date"
              type="date"
              aria-label="ตั้งแต่"
              value={dateFilter.startDate}
              onChange={(e) => onStartDateChange(e.target.value)}
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
              style={{ color: 'var(--text-900)' }}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="dashboard-end-date" className="text-[11px] font-semibold" style={{ color: 'var(--text-500)' }}>
              ถึง
            </label>
            <input
              id="dashboard-end-date"
              type="date"
              aria-label="ถึง"
              value={dateFilter.endDate}
              onChange={(e) => onEndDateChange(e.target.value)}
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
              style={{ color: 'var(--text-900)' }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {PRESET_OPTIONS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => onSelectPreset(p.key)}
                className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                  dateFilter.preset === p.key
                    ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/40'
                    : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-blue-400'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400">
          แสดงผล {visibleCount} / {totalCount} งาน (ใบสั่งงาน + แจ้งซ่อมทุกสถานะ)
        </div>
      </div>
    </div>
  )
}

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
          const isSelected = statusFilter === opt.value
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onToggleStatus(isSelected ? '' : opt.value)}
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

export function WorkOrdersDashboard({
  kpiStats,
  allJobs,
  repairRequests = [],
  repairsLoaded,
  kpiTargets = DEFAULT_KPI_TARGETS,
  setKpiModalOpen,
  handleDrilldownByCause,
  onNavigateToTask,
}) {
  const nowYear = new Date().getFullYear()
  const hasLiveData = Array.isArray(allJobs)

  const allTasks = useMemo(
    () => (hasLiveData ? buildDashboardTasks({ allJobs, repairRequests, repairsLoaded, kpiTargets }) : []),
    [hasLiveData, allJobs, repairRequests, repairsLoaded, kpiTargets],
  )

  const availableYears = useMemo(
    () => getAvailableYears(allTasks, nowYear),
    [allTasks, nowYear],
  )

  const [selectedType, setSelectedType] = useState('ALL')
  const [selectedSource, setSelectedSource] = useState('ALL')
  const [selectedMonth, setSelectedMonth] = useState(null)
  const [statusFilter, setStatusFilter] = useState('')
  const [viewMode, setViewMode] = useState('overview') // 'overview' | 'monthly'
  const [dateFilter, setDateFilter] = useState(() => {
    const initialYear = resolveInitialYear(allTasks, nowYear)
    return {
      preset: 'YEAR',
      displayYear: initialYear,
      startDate: `${initialYear}-01-01`,
      endDate: `${initialYear}-12-31`,
      userCustomized: false,
    }
  })

  // Auto-sync to actual data year before manual edits if initial mount started empty
  useEffect(() => {
    if (dateFilter.userCustomized || allTasks.length === 0) return
    if (allTasks.some((t) => t.year === dateFilter.displayYear)) return
    const targetYear = resolveInitialYear(allTasks, nowYear)
    setDateFilter({
      preset: 'YEAR',
      displayYear: targetYear,
      startDate: `${targetYear}-01-01`,
      endDate: `${targetYear}-12-31`,
      userCustomized: false,
    })
  }, [allTasks, dateFilter.displayYear, dateFilter.userCustomized, nowYear])

  const filteredTasks = useMemo(
    () =>
      filterDashboardTasks(allTasks, {
        jobType: selectedType,
        source: selectedSource,
        startDate: dateFilter.startDate,
        endDate: dateFilter.endDate,
      }),
    [allTasks, selectedType, selectedSource, dateFilter.startDate, dateFilter.endDate],
  )

  const liveSummary = useMemo(
    () => (hasLiveData ? computeDashboardSummary(filteredTasks, kpiTargets) : null),
    [hasLiveData, filteredTasks, kpiTargets],
  )

  const activeSummary = hasLiveData ? liveSummary : kpiStats

  const monthlyProgress = useMemo(
    () =>
      computeMonthlyProgress(filteredTasks, dateFilter.displayYear, {
        startDate: dateFilter.startDate,
        endDate: dateFilter.endDate,
      }),
    [filteredTasks, dateFilter.displayYear, dateFilter.startDate, dateFilter.endDate],
  )

  const handleYearChange = (newYear) => {
    if (!Number.isInteger(newYear)) return
    setSelectedMonth(null)
    setDateFilter({
      preset: 'YEAR',
      displayYear: newYear,
      startDate: `${newYear}-01-01`,
      endDate: `${newYear}-12-31`,
      userCustomized: true,
    })
  }

  const handleStartDateChange = (val) => {
    const parsedYear = val && val.length >= 4 ? parseInt(val.slice(0, 4), 10) : NaN
    setSelectedMonth(null)
    setDateFilter((prev) => ({
      ...prev,
      preset: 'CUSTOM',
      startDate: val,
      displayYear: Number.isInteger(parsedYear) && parsedYear > 1900 ? parsedYear : prev.displayYear,
      userCustomized: true,
    }))
  }

  const handleEndDateChange = (val) => {
    setSelectedMonth(null)
    setDateFilter((prev) => ({
      ...prev,
      preset: 'CUSTOM',
      endDate: val,
      userCustomized: true,
    }))
  }

  const handleSelectPreset = (presetKey) => {
    setSelectedMonth(null)
    const next = computePresetDates(presetKey, dateFilter.displayYear, new Date())
    setDateFilter({ ...next, userCustomized: true })
  }

  const selectedMonthLabel = selectedMonth
    ? `${THAI_MONTHS_SHORT[selectedMonth - 1]} ${dateFilter.displayYear + 543}`
    : ''

  const monthlyScheduleTasks = useMemo(
    () => filterDashboardTasks(allTasks.length > 0 ? allTasks : filteredTasks, { source: selectedSource }),
    [allTasks, filteredTasks, selectedSource],
  )

  if (viewMode === 'monthly') {
    return (
      <WorkOrdersMonthlyScheduleView
        tasks={monthlyScheduleTasks}
        selectedYear={dateFilter.displayYear}
        selectedMonth={selectedMonth || (new Date().getMonth() + 1)}
        availableYears={availableYears}
        onSelectYear={handleYearChange}
        onSelectMonth={setSelectedMonth}
        onBackToOverview={() => setViewMode('overview')}
        onNavigateToTask={onNavigateToTask}
      />
    )
  }

  return (
    <div className="space-y-6">
      <DashboardFilterBar
        selectedType={selectedType}
        onSelectType={setSelectedType}
        selectedSource={selectedSource}
        onSelectSource={setSelectedSource}
        availableYears={availableYears}
        dateFilter={dateFilter}
        onYearChange={handleYearChange}
        onStartDateChange={handleStartDateChange}
        onEndDateChange={handleEndDateChange}
        onSelectPreset={handleSelectPreset}
        visibleCount={hasLiveData ? filteredTasks.length : activeSummary.total}
        totalCount={hasLiveData ? allTasks.length : activeSummary.total}
      />

      <DashboardTopKpiStrip summary={activeSummary} hasLiveData={hasLiveData} />

      <DashboardStatusPipeline
        statusCounts={activeSummary.statusCounts}
        statusFilter={statusFilter}
        onToggleStatus={setStatusFilter}
      />

      <WorkOrdersMonthlyProgress
        monthlyProgress={monthlyProgress}
        displayYear={dateFilter.displayYear}
        selectedMonth={selectedMonth}
        onSelectMonth={setSelectedMonth}
        summary={activeSummary}
        selectedType={selectedType}
        onSelectType={setSelectedType}
        onOpenMonthlySchedule={(monthNum) => {
          setSelectedMonth(monthNum)
          setViewMode('monthly')
        }}
      />

      <WorkOrdersTrackingTable
        tasks={filteredTasks}
        displayYear={dateFilter.preset === 'ALL_TIME' ? null : dateFilter.displayYear}
        selectedMonth={selectedMonth}
        selectedMonthLabel={selectedMonthLabel}
        statusFilter={statusFilter}
        onClearMonth={() => setSelectedMonth(null)}
        onClearStatusFilter={() => setStatusFilter('')}
        onNavigateToTask={onNavigateToTask}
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
        handleDrilldownByCause={handleDrilldownByCause}
      />

      <DashboardUserMetricsSection userMetrics={activeSummary.userMetrics} />
    </div>
  )
}
