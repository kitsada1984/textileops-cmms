import { useState, useCallback } from 'react'
import {
  CalendarRange,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Sparkles,
  RefreshCw,
  Save,
  Trash2,
  Eye,
  Printer,
  Download,
} from 'lucide-react'
import { THAI_MONTHS, SHORT_THAI_MONTHS } from './monthlyPlanGenerate'

// Collapsible Monthly header card for PM Monthly Schedule View with localStorage state persistence.
export function MonthlyHeader({
  daysPerMachine,
  viewMode,
  setViewMode,
  selectedYear,
  setSelectedYear,
  selectedMonth,
  setSelectedMonth,
  currentMonth,
  currentYear,
  savingSchedule,
  canAdd,
  canEdit,
  canDelete,
  currentItems,
  handleAutoGenerate,
  handleExplicitSaveSchedule,
  setDeleteMonthModalOpen,
  setPrintModalOpen,
}) {
  const [isHeaderOpen, setIsHeaderOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('pm_monthly_schedule_header_open')
      return saved !== null ? JSON.parse(saved) : false
    } catch {
      return false
    }
  })

  const toggleHeader = useCallback(() => {
    setIsHeaderOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem('pm_monthly_schedule_header_open', JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }, [])

  const currentMonthLabel = viewMode === 'annual'
    ? `ภาพรวมทั้งปี ${selectedYear}`
    : `${THAI_MONTHS[selectedMonth - 1]} ${selectedYear}`

  return (
    <div
      data-testid="pm-monthly-header-card"
      className="card border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden transition-all"
    >
      {/* ── ACCORDION HEADER BAR (Always Visible) ── */}
      <div
        role="button"
        tabIndex={0}
        onClick={toggleHeader}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            toggleHeader()
          }
        }}
        aria-expanded={isHeaderOpen}
        aria-label="จัดทำแผน PM รายเดือน"
        className="flex items-center justify-between p-3 sm:px-5 sm:py-3.5 cursor-pointer select-none bg-slate-50/60 dark:bg-slate-800/40 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors"
      >
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="p-2 sm:p-2.5 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 shrink-0">
            <CalendarRange size={20} className="sm:w-[22px] sm:h-[22px]" />
          </div>
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <h2 className="text-sm sm:text-base lg:text-lg font-black text-slate-900 dark:text-slate-100 whitespace-nowrap">
              จัดทำแผน PM รายเดือน
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-300 font-bold text-[11px] sm:text-xs border border-blue-200 dark:border-blue-800 whitespace-nowrap">
              {currentMonthLabel}
            </span>
            <span className="text-[10px] sm:text-xs px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 font-mono font-bold whitespace-nowrap border border-blue-500/20 hidden xs:inline-block">
              {daysPerMachine} วัน/เครื่อง (ไม่รวมอาทิตย์)
            </span>
          </div>
        </div>

        {/* Right side: Helper Text & Chevron */}
        <div className="flex items-center gap-1.5 shrink-0 ml-2">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 hidden sm:inline">
            {isHeaderOpen ? 'พับเก็บ' : 'ตั้งค่าแผน & เมนู'}
          </span>
          <div
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
            title={isHeaderOpen ? 'คลิกเพื่อพับเก็บ' : 'คลิกเพื่อขยาย'}
          >
            {isHeaderOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </div>
        </div>
      </div>

      {/* ── COLLAPSIBLE BODY (When isHeaderOpen is true) ── */}
      {isHeaderOpen && (
        <div className="p-4 sm:p-5 pt-3 sm:pt-4 space-y-4 border-t border-slate-100 dark:border-slate-800">
          {/* Tier 1: Subtitle & View Mode Switcher */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              วางแผนและติดตามงาน PM รายเครื่อง ย้อนหลัง/ล่วงหน้า และสรุปผลประจำเดือน-ทั้งปี
            </p>

            {/* View Mode Toggle: Monthly vs Annual */}
            <div className="flex items-center rounded-xl p-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setViewMode('monthly')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  viewMode === 'monthly'
                    ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                แผนรายเดือน
              </button>
              <button
                type="button"
                onClick={() => setViewMode('annual')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'annual'
                    ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <BarChart3 size={13} />
                <span>สรุปภาพรวมทั้งปี (12 เดือน)</span>
              </button>
            </div>
          </div>

          {/* Tier 2: Date Selector & Quick Actions Toolbar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            {/* Left: Year & Month Pickers */}
            <div className="flex items-center gap-2 flex-wrap">
              {/* Year Selector */}
              <div className="flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setSelectedYear((y) => y - 1)}
                  className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-600 dark:text-slate-300 cursor-pointer"
                  title="ปีก่อนหน้า"
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="font-mono font-bold text-xs px-2 text-slate-800 dark:text-slate-200">
                  {selectedYear}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedYear((y) => y + 1)}
                  className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-600 dark:text-slate-300 cursor-pointer"
                  title="ปีถัดไป"
                >
                  <ChevronRight size={14} />
                </button>
              </div>

              {/* Month Dropdown */}
              {viewMode === 'monthly' && (
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                  className="select font-bold text-xs py-1.5 px-3 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
                >
                  {THAI_MONTHS.map((name, idx) => (
                    <option key={idx + 1} value={idx + 1}>
                      {name} ({idx + 1})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Right: Quick Action Buttons (Wrapped & Responsive) */}
            <div className="flex items-center gap-2 flex-wrap sm:justify-end">
              {viewMode === 'monthly' && canAdd && (
                <button
                  type="button"
                  onClick={handleAutoGenerate}
                  disabled={savingSchedule}
                  className="btn-primary text-xs px-3 py-1.5 min-h-[44px] flex items-center gap-1.5 shadow-xs cursor-pointer shrink-0"
                  title={`สร้างตารางแผน PM ${daysPerMachine} วันต่อเครื่องให้อัตโนมัติ โดยข้ามวันอาทิตย์`}
                >
                  <Sparkles size={14} />
                  <span className="hidden sm:inline">สร้างแผนอัตโนมัติ ({daysPerMachine} วัน/เครื่อง)</span>
                  <span className="sm:hidden">สร้างแผน ({daysPerMachine}ว.)</span>
                </button>
              )}
              {viewMode === 'monthly' && canEdit && (
                <button
                  type="button"
                  onClick={handleExplicitSaveSchedule}
                  disabled={savingSchedule}
                  className="px-3 py-1.5 min-h-[44px] rounded-xl font-bold text-xs bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 shadow-xs cursor-pointer transition-all disabled:opacity-50 shrink-0"
                  title="บันทึกแผนของเดือนนี้ลงฐานข้อมูล"
                >
                  {savingSchedule ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
                  <span>บันทึกแผน</span>
                </button>
              )}
              {viewMode === 'monthly' && canDelete && currentItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDeleteMonthModalOpen(true)}
                  disabled={savingSchedule}
                  className="px-2.5 py-1.5 min-h-[44px] rounded-xl font-bold text-xs border border-rose-200 dark:border-rose-900/50 bg-rose-50/70 hover:bg-rose-100 dark:bg-rose-950/20 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 flex items-center gap-1.5 shadow-xs cursor-pointer transition-all disabled:opacity-50 shrink-0"
                  title="ลบแผนงานทั้งหมดของเดือนนี้"
                >
                  <Trash2 size={14} />
                  <span className="hidden sm:inline">ลบแผนเดือนนี้</span>
                  <span className="sm:hidden">ลบแผน</span>
                </button>
              )}
              {/* PDF Actions: View, Print, Download */}
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setPrintModalOpen(true)}
                  className="btn-outline text-xs px-2.5 py-1.5 min-h-[44px] flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400"
                  title="ดูตัวอย่างเอกสารแผน PM ประจำเดือน (A4)"
                >
                  <Eye size={14} />
                  <span className="hidden sm:inline">ดูแผน</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPrintModalOpen(true)}
                  className="btn-outline text-xs px-2.5 py-1.5 min-h-[44px] flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400"
                  title="พิมพ์ตารางแผน PM ขนาด A4"
                >
                  <Printer size={14} />
                  <span className="hidden sm:inline">พิมพ์</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPrintModalOpen(true)}
                  className="px-2.5 py-1.5 min-h-[44px] rounded-xl font-bold text-xs border border-blue-200 dark:border-blue-900/50 bg-blue-50/70 hover:bg-blue-100 dark:bg-blue-950/20 dark:hover:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center gap-1.5 shadow-xs cursor-pointer transition-all"
                  title="ดาวน์โหลดแผน PM เป็นไฟล์ PDF"
                >
                  <Download size={14} />
                  <span className="hidden sm:inline">ดาวน์โหลด PDF</span>
                  <span className="sm:hidden">PDF</span>
                </button>
              </div>
            </div>
          </div>

          {/* Tier 3: Month Quick Jump Ribbon (Only in Monthly Mode) */}
          {viewMode === 'monthly' && (
            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
              <span className="text-slate-400 text-[11px] font-bold mr-1 shrink-0">เดือน:</span>
              {SHORT_THAI_MONTHS.map((mName, idx) => {
                const mNum = idx + 1
                const isSelected = selectedMonth === mNum
                const isCurrent = currentMonth === mNum && currentYear === selectedYear
                return (
                  <button
                    key={mNum}
                    type="button"
                    onClick={() => setSelectedMonth(mNum)}
                    className={`px-2.5 py-1 rounded-lg font-bold text-xs transition-all shrink-0 cursor-pointer flex items-center gap-1 ${
                      isSelected
                        ? 'bg-blue-600 text-white shadow-xs'
                        : isCurrent
                        ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 hover:bg-blue-500/20'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>{mName}</span>
                    {isCurrent && <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></span>}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
