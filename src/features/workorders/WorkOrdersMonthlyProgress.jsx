import { useState } from 'react'
import { BarChart3, Layers, CalendarDays, ArrowRight } from 'lucide-react'
import { JOB_TYPE_META } from './workOrderDashboardStats.js'

const TYPE_ACCENT_STYLES = {
  REPAIR: { pctText: 'text-blue-600 dark:text-blue-400', activeRing: 'border-blue-500 ring-2 ring-blue-500/20' },
  DESIGN: { pctText: 'text-purple-600 dark:text-purple-400', activeRing: 'border-purple-500 ring-2 ring-purple-500/20' },
  PM: { pctText: 'text-emerald-600 dark:text-emerald-400', activeRing: 'border-emerald-500 ring-2 ring-emerald-500/20' },
  SETUP: { pctText: 'text-indigo-600 dark:text-indigo-400', activeRing: 'border-indigo-500 ring-2 ring-indigo-500/20' },
}

const TYPE_PROGRESS_LABELS = {
  REPAIR: 'แก้ไข / แจ้งซ่อม (Repair)',
  DESIGN: 'ปรับแบบ (Design)',
  PM: 'บำรุงรักษา (PM)',
  SETUP: 'เตรียมเครื่อง (Setup)',
}

const MONTH_LEGEND = [
  { label: 'เสร็จสิ้น', dot: 'bg-emerald-500' },
  { label: 'กำลังทำ', dot: 'bg-amber-500' },
  { label: 'รอช่าง/สรุป', dot: 'bg-orange-500' },
  { label: 'รออะไหล่', dot: 'bg-purple-500' },
  { label: 'รอเทส-ย้อม', dot: 'bg-teal-500' },
  { label: 'รออนุมัติ(RR)', dot: 'bg-rose-500' },
  { label: 'ยกเลิก', dot: 'bg-slate-400 dark:bg-slate-600' },
]

function orderMonthsTwoColumns(monthlyProgress) {
  // Left column: Jan..Jun (indices 0..5), Right column: Jul..Dec (indices 6..11)
  const ordered = []
  for (let i = 0; i < 6; i += 1) {
    if (monthlyProgress[i]) ordered.push(monthlyProgress[i])
    if (monthlyProgress[i + 6]) ordered.push(monthlyProgress[i + 6])
  }
  return ordered
}

function MonthHoverPopover({ monthData, onOpenMonthlySchedule }) {
  if (!monthData) return null
  const c = monthData.statusCounts
  const waitingTechSummary = (c.WAITING_TECH || 0) + (c.WAITING_SUMMARY || 0)
  const waitingPartsDye = (c.WAITING_PARTS || 0) + (c.WAITING_DYE_TEST || 0)

  return (
    <div
      role="tooltip"
      data-testid="month-hover-popover"
      className="mt-3 p-3.5 rounded-2xl border-2 border-blue-500/70 bg-blue-50/70 dark:bg-slate-900/95 shadow-lg transition-all"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-start">
        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs sm:text-sm font-black flex items-center gap-1.5" style={{ color: 'var(--text-900)' }}>
              <CalendarDays size={14} className="text-blue-500" />
              {monthData.fullLabel}
            </span>
            <span className="text-[11px] font-bold font-mono px-2.5 py-0.5 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-400">
              {monthData.total} งาน · SLA {monthData.slaRate !== null ? `${monthData.slaRate}%` : '-'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-white/90 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">เสร็จสิ้น</span>
              <b className="font-mono" style={{ color: 'var(--text-900)' }}>
                {monthData.completed} ({monthData.completionPct !== null ? `${monthData.completionPct}%` : '-'})
              </b>
            </div>
            <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-white/90 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
              <span className="text-amber-600 dark:text-amber-400 font-semibold">กำลังทำ</span>
              <b className="font-mono" style={{ color: 'var(--text-900)' }}>{c.IN_PROGRESS || 0} งาน</b>
            </div>
            <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-white/90 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
              <span className="text-orange-600 dark:text-orange-400 font-semibold">รอช่าง/สรุป</span>
              <b className="font-mono" style={{ color: 'var(--text-900)' }}>{waitingTechSummary} งาน</b>
            </div>
            <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-white/90 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
              <span className="text-purple-600 dark:text-purple-400 font-semibold">รออะไหล่/เทส</span>
              <b className="font-mono" style={{ color: 'var(--text-900)' }}>{waitingPartsDye} งาน</b>
            </div>
            <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-white/90 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
              <span className="text-rose-600 dark:text-rose-400 font-semibold">รออนุมัติ(RR)</span>
              <b className="font-mono" style={{ color: 'var(--text-900)' }}>{c.PENDING || 0} งาน</b>
            </div>
            <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-white/90 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
              <span className="text-slate-500 font-semibold">ยกเลิก/ไม่อนุมัติ</span>
              <b className="font-mono" style={{ color: 'var(--text-900)' }}>{monthData.cancelled || 0} งาน</b>
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-[11px] font-bold mb-1.5" style={{ color: 'var(--text-500)' }}>
            ความคืบหน้าแยก 4 ประเภทในเดือน {monthData.shortLabel}:
          </div>
          {monthData.typeBreakdown.map((tb) => (
            <div
              key={tb.key}
              className="flex items-center justify-between text-xs py-1 border-b border-dashed border-slate-200 dark:border-slate-800 last:border-b-0"
            >
              <span style={{ color: 'var(--text-700)' }}>{tb.icon} {tb.title}</span>
              <b className="font-mono text-[11px]" style={{ color: 'var(--text-900)' }}>
                {tb.completed}/{tb.total} ({tb.pct !== null ? `${tb.pct}%` : '-'})
              </b>
            </div>
          ))}
        </div>
      </div>

      {onOpenMonthlySchedule && (
        <div className="pt-2.5 mt-2.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 font-medium hidden sm:inline">
            เปิดดูปฏิทิน Gantt Timeline 31 วัน แสดงแถบเริ่มงานจนจบงานแยกรายเครื่องจักรและ Design
          </span>
          <button
            type="button"
            onClick={() => onOpenMonthlySchedule(monthData.month)}
            className="w-full sm:w-auto px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-colors"
          >
            <span>📊 เปิดดูแผนความคืบหน้าเครื่อง &amp; Design ({monthData.shortLabel})</span>
            <ArrowRight size={14} />
          </button>
        </div>
      )}
    </div>
  )
}

function buildTypeFooterHints(typeStats) {
  const sc = typeStats?.statusCounts || {}
  const hints = []
  if ((sc.PENDING || 0) > 0) hints.push(`รออนุมัติ ${sc.PENDING}`)
  if ((sc.IN_PROGRESS || 0) > 0) hints.push(`กำลังทำ ${sc.IN_PROGRESS}`)
  if ((sc.WAITING_TECH || 0) > 0) hints.push(`รอช่าง ${sc.WAITING_TECH}`)
  if ((sc.WAITING_PARTS || 0) > 0) hints.push(`รออะไหล่ ${sc.WAITING_PARTS}`)
  if ((sc.WAITING_SUMMARY || 0) > 0) hints.push(`รอสรุป ${sc.WAITING_SUMMARY}`)
  if ((sc.WAITING_DYE_TEST || 0) > 0) hints.push(`เทส-ย้อม ${sc.WAITING_DYE_TEST}`)
  if ((sc.CANCELLED || 0) > 0) hints.push(`ยกเลิก ${sc.CANCELLED}`)
  return hints.length > 0 ? hints.join(' · ') : 'ไม่มีงานค้าง'
}

function TypeProgressBox({ meta, typeStats, isSelected, onClick }) {
  const total = typeStats?.total || 0
  const completed = typeStats?.completed || 0
  const cancelled = typeStats?.cancelled || 0
  const active = typeStats?.active || 0
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0
  const doneWidth = total > 0 ? (completed / total) * 100 : 0
  const activeWidth = total > 0 ? (active / total) * 100 : 0
  const cancelWidth = total > 0 ? (cancelled / total) * 100 : 0
  const style = TYPE_ACCENT_STYLES[meta.key] || TYPE_ACCENT_STYLES.REPAIR

  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full text-left p-3.5 rounded-2xl border transition-all bg-slate-50/70 dark:bg-slate-900/50 hover:border-blue-400 cursor-pointer ${
        isSelected ? style.activeRing : 'border-slate-200 dark:border-slate-800'
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs sm:text-sm font-bold flex items-center gap-1.5" style={{ color: 'var(--text-900)' }}>
          <span>{meta.icon}</span>
          <span>{TYPE_PROGRESS_LABELS[meta.key] || meta.title}</span>
        </span>
        <span className="flex items-center gap-2 font-mono text-xs">
          <span style={{ color: 'var(--text-500)' }}>{completed}/{total}</span>
          <b className={style.pctText}>{total > 0 ? `${pct}%` : '-'}</b>
        </span>
      </div>

      <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex gap-0.5 p-0.5 mb-2">
        {doneWidth > 0 && <div className="h-full bg-emerald-500 rounded-full transition-all" style={{ width: `${doneWidth}%` }} />}
        {activeWidth > 0 && <div className="h-full bg-amber-500 rounded-full transition-all" style={{ width: `${activeWidth}%` }} />}
        {cancelWidth > 0 && <div className="h-full bg-slate-400 dark:bg-slate-600 rounded-full transition-all" style={{ width: `${cancelWidth}%` }} />}
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="truncate" style={{ color: 'var(--text-500)' }}>{buildTypeFooterHints(typeStats)}</span>
        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 flex-shrink-0">
          ทัน SLA {typeStats?.rate ?? 0}%
        </span>
      </div>
    </button>
  )
}

/**
 * Displays 12-month stacked progress bars with hover/tap detail popovers
 * alongside a 4-job-type overall progress breakdown.
 */
export function WorkOrdersMonthlyProgress({
  monthlyProgress = [],
  displayYear,
  selectedMonth = null,
  onSelectMonth,
  summary,
  selectedType = 'ALL',
  onSelectType,
  onOpenMonthlySchedule,
}) {
  const [hoveredMonthNum, setHoveredMonthNum] = useState(null)
  const now = new Date()
  const nowYear = now.getFullYear()
  const nowMonth = now.getMonth() + 1

  const orderedMonths = orderMonthsTwoColumns(monthlyProgress)
  const activePopoverMonth =
    monthlyProgress.find((m) => m.month === hoveredMonthNum) ||
    monthlyProgress.find((m) => m.month === selectedMonth) ||
    null

  const typeStatsByKey = {
    REPAIR: summary?.repair,
    DESIGN: summary?.design,
    PM: summary?.pm,
    SETUP: summary?.setup,
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1.55fr_1fr] gap-4 items-stretch">
      {/* Left: 12-Month Stacked Progress Bars */}
      <div
        className="card p-4 sm:p-5 border border-slate-200 dark:border-slate-800 flex flex-col justify-between"
        onMouseLeave={() => setHoveredMonthNum(null)}
      >
        <div>
          <div className="flex flex-wrap items-start justify-between gap-2 mb-2.5">
            <div>
              <h2 className="text-sm sm:text-base font-extrabold flex items-center gap-2" style={{ color: 'var(--text-900)' }}>
                <BarChart3 size={17} className="text-blue-500" />
                <span>แถบความคืบหน้ารายเดือน (ครบทั้ง 12 เดือน · ปี {(displayYear || nowYear) + 543})</span>
              </h2>
              <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-500)' }}>
                ชี้แถบเดือนเพื่อดูสรุปแยกสถานะ + ประเภทงาน หรือคลิกเดือนเพื่อเจาะดูรายการด้านล่าง
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {selectedMonth && onOpenMonthlySchedule && (
                <button
                  type="button"
                  onClick={() => onOpenMonthlySchedule(selectedMonth)}
                  className="text-[11px] font-bold px-3 py-1 rounded-full bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1 cursor-pointer transition-colors shadow-xs"
                >
                  <span>📊 เปิดดูแผนเดือนนี้ →</span>
                </button>
              )}
              {selectedMonth && (
                <button
                  type="button"
                  onClick={() => onSelectMonth(null)}
                  className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-400 hover:bg-blue-500/25 cursor-pointer"
                >
                  ล้างเดือนที่เลือก ×
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] mb-3" style={{ color: 'var(--text-500)' }}>
            {MONTH_LEGEND.map((item) => (
              <span key={item.label} className="inline-flex items-center gap-1.5 font-semibold">
                <span className={`w-2 h-2 rounded-full ${item.dot}`} />
                {item.label}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {orderedMonths.map((m) => {
              const isNow = m.month === nowMonth && displayYear === nowYear
              const isSelected = selectedMonth === m.month
              const isHovered = hoveredMonthNum === m.month
              const hasJobs = m.total > 0
              const pctClass = m.completionPct === null
                ? 'bg-slate-200/70 dark:bg-slate-800 text-slate-500'
                : m.completionPct >= 85
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'

              return (
                <button
                  key={m.month}
                  type="button"
                  data-testid={`month-bar-${m.month}`}
                  aria-label={`ความคืบหน้าเดือน ${m.fullLabel}`}
                  onMouseEnter={() => setHoveredMonthNum(m.month)}
                  onFocus={() => setHoveredMonthNum(m.month)}
                  onBlur={() => setHoveredMonthNum(null)}
                  onClick={() => onSelectMonth(isSelected ? null : m.month)}
                  className={`w-full grid grid-cols-[60px_1fr_92px] items-center gap-2 px-2.5 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                    isSelected || isHovered
                      ? 'bg-blue-500/10 border-blue-500 ring-2 ring-blue-500/20'
                      : 'bg-slate-50/70 dark:bg-slate-900/50 border-slate-200/80 dark:border-slate-800'
                  } ${!m.inRange || !hasJobs ? 'opacity-55' : ''}`}
                >
                  <span className="text-xs font-extrabold whitespace-nowrap flex items-center gap-1" style={{ color: 'var(--text-900)' }}>
                    {m.shortLabel}
                    {isNow && (
                      <span className="text-[9px] px-1 py-0.5 rounded bg-blue-600 text-white font-bold leading-none">
                        ล่าสุด
                      </span>
                    )}
                  </span>

                  <div className="h-4 rounded-md bg-slate-200/80 dark:bg-slate-800 overflow-hidden flex gap-0.5 p-0.5">
                    {m.segments.map((seg) => (
                      <div
                        key={seg.key}
                        className={`h-full ${seg.segClass} rounded-xs transition-all`}
                        style={{ width: `${seg.pct}%` }}
                        title={`${seg.label}: ${seg.count} งาน`}
                      />
                    ))}
                  </div>

                  <span className="flex items-center justify-end gap-1.5 font-mono text-[11px]">
                    <span className="font-bold" style={{ color: 'var(--text-500)' }}>
                      {m.completed}/{m.total}
                    </span>
                    <span className={`font-black px-1.5 py-0.5 rounded text-center min-w-[38px] ${pctClass}`}>
                      {m.completionPct !== null ? `${m.completionPct}%` : '-'}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        <MonthHoverPopover monthData={activePopoverMonth} onOpenMonthlySchedule={onOpenMonthlySchedule} />
      </div>

      {/* Right: Overall Progress by 4 Job Types */}
      <div className="card p-4 sm:p-5 border border-slate-200 dark:border-slate-800 flex flex-col">
        <div className="mb-3">
          <h2 className="text-sm sm:text-base font-extrabold flex items-center gap-2" style={{ color: 'var(--text-900)' }}>
            <Layers size={17} className="text-indigo-500" />
            <span>ความคืบหน้ารวมแยก 4 ประเภทงาน</span>
          </h2>
          <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-500)' }}>
            คลิกประเภทงานเพื่อกรองดูกราฟและตารางติดตามงานเฉพาะกลุ่ม
          </p>
        </div>

        <div className="space-y-2.5 flex-1 flex flex-col justify-between">
          {JOB_TYPE_META.map((meta) => {
            const isSelected = Array.isArray(selectedType)
              ? selectedType.includes(meta.key)
              : selectedType === meta.key
            return (
              <TypeProgressBox
                key={meta.key}
                meta={meta}
                typeStats={typeStatsByKey[meta.key]}
                isSelected={isSelected}
                onClick={() => onSelectType(Array.isArray(selectedType) ? meta.key : (isSelected ? 'ALL' : meta.key))}
              />
            )
          })}
        </div>
      </div>
    </div>
  )
}
