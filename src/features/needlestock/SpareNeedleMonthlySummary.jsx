import { useState, useMemo } from 'react'
import { BarChart3, Calendar, Search, ChevronDown, ChevronUp, X } from 'lucide-react'
import { summarizeSpareNeedlesByMonthAndYear } from '../../utils/trackNeedleConfig'

const THAI_MONTHS = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
]

export function SpareNeedleMonthlySummary({ spareRequests = [] }) {
  const [selectedYear, setSelectedYear] = useState('')
  const [searchMc, setSearchMc] = useState('')
  const [isExpanded, setIsExpanded] = useState(true)

  const summary = useMemo(
    () => summarizeSpareNeedlesByMonthAndYear(spareRequests, selectedYear || undefined),
    [spareRequests, selectedYear]
  )

  const activeYearNum = Number(summary.activeYear) || new Date().getFullYear()

  const filteredRows = useMemo(() => {
    const q = searchMc.trim().toLowerCase()
    if (!q) return summary.machineRows
    return summary.machineRows.filter(
      (r) =>
        r.machineMc.toLowerCase().includes(q) ||
        (r.gauge || '').toLowerCase().includes(q)
    )
  }, [summary.machineRows, searchMc])

  return (
    <div
      className="bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200/80 dark:border-indigo-500/30 shadow-xs overflow-hidden"
      data-testid="spare-needle-monthly-summary"
    >
      {/* Header */}
      <div className="p-4 sm:p-5 bg-gradient-to-r from-indigo-50/80 via-white to-sky-50/60 dark:from-indigo-950/40 dark:via-slate-900 dark:to-sky-950/30 border-b border-slate-100 dark:border-slate-800">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 flex-wrap">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs shrink-0">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100">
                  สรุปการเบิกเข็มสแปร์แต่ละเครื่อง (รายเดือน ม.ค.–ธ.ค. & รายปี)
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30">
                  รวมทั้งปี {summary.yearlyFactoryTotal.toLocaleString()} เล่ม
                </span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-500/30">
                  {summary.yearlyRequestCount.toLocaleString()} ครั้ง ({summary.machineRows.length} เครื่อง)
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                คำนวณอัตโนมัติจากใบเบิกเข็มสแปร์ที่สแกนผ่าน QR (สถานะจัดเตรียมแล้ว / รับเข็มเรียบร้อย)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Search Machine */}
            <div className="relative flex-1 sm:flex-initial sm:w-48">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchMc}
                onChange={(e) => setSearchMc(e.target.value)}
                placeholder="ค้นหาเครื่อง เช่น DP-348M..."
                className="w-full pl-8 pr-7 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {searchMc && (
                <button
                  type="button"
                  onClick={() => setSearchMc('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Year Selector */}
            <div className="flex items-center gap-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <select
                aria-label="เลือกปีสรุปการเบิกเข็ม"
                value={summary.activeYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="text-xs font-bold text-slate-700 dark:text-slate-200 bg-transparent focus:outline-none cursor-pointer"
              >
                {summary.availableYears.map((y) => {
                  const yNum = Number(y)
                  return (
                    <option key={y} value={y}>
                      ปี {y} (พ.ศ. {Number.isFinite(yNum) ? yNum + 543 : y})
                    </option>
                  )
                })}
              </select>
            </div>

            {/* Expand/Collapse */}
            <button
              type="button"
              onClick={() => setIsExpanded((v) => !v)}
              className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition flex items-center gap-1 cursor-pointer"
            >
              {isExpanded ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>ย่อตาราง</span>
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>ดูตารางรายเดือน</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Monthly & Yearly Table */}
      {isExpanded && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-800">
                <th className="p-2.5 sm:p-3 sticky left-0 bg-slate-50 dark:bg-slate-800 z-10 border-r border-slate-200 dark:border-slate-700 whitespace-nowrap">
                  เครื่องจักร (MC)
                </th>
                <th className="p-2.5 text-center whitespace-nowrap">เกจ</th>
                {THAI_MONTHS.map((m) => (
                  <th key={m} className="p-2 text-right whitespace-nowrap min-w-[48px]">
                    {m}
                  </th>
                ))}
                <th className="p-2.5 text-right bg-indigo-50/70 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 font-black whitespace-nowrap border-l border-indigo-100 dark:border-indigo-500/20">
                  รวมทั้งปี
                </th>
                <th className="p-2.5 text-center bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 font-bold whitespace-nowrap">
                  จำนวนครั้ง
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={16} className="py-8 text-center text-slate-400 dark:text-slate-500">
                    ไม่พบข้อมูลการเบิกเข็มสแปร์ในปี {activeYearNum} (พ.ศ. {activeYearNum + 543})
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr key={row.machineMc} className="hover:bg-indigo-50/30 dark:hover:bg-indigo-500/10 transition">
                    <td className="p-2.5 sm:p-3 font-mono font-black text-slate-800 dark:text-slate-100 sticky left-0 bg-white dark:bg-slate-900 z-10 border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                      {row.machineMc}
                    </td>
                    <td className="p-2.5 text-center whitespace-nowrap">
                      {row.gauge ? (
                        <span className="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/30 text-[10px] font-bold">
                          {row.gauge}
                        </span>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600">-</span>
                      )}
                    </td>
                    {row.monthlyTotals.map((qty, idx) => (
                      <td
                        key={idx}
                        className={`p-2 text-right font-mono ${
                          qty > 0 ? 'font-bold text-slate-800 dark:text-slate-100' : 'text-slate-300 dark:text-slate-600'
                        }`}
                      >
                        {qty > 0 ? qty.toLocaleString() : '-'}
                      </td>
                    ))}
                    <td className="p-2.5 text-right font-mono font-black text-indigo-700 dark:text-indigo-300 bg-indigo-50/40 dark:bg-indigo-500/10 border-l border-indigo-100 dark:border-indigo-500/20">
                      {row.yearlyTotal.toLocaleString()}
                    </td>
                    <td className="p-2.5 text-center font-bold text-slate-600 dark:text-slate-300">
                      {row.requestCount.toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filteredRows.length > 0 && (
              <tfoot>
                <tr className="bg-slate-100/90 dark:bg-slate-800/90 font-black text-slate-800 dark:text-slate-100 border-t-2 border-slate-200 dark:border-slate-700">
                  <td className="p-2.5 sm:p-3 sticky left-0 bg-slate-100 dark:bg-slate-800 z-10 border-r border-slate-200 dark:border-slate-700 whitespace-nowrap">
                    รวมทุกเครื่อง ({summary.machineRows.length})
                  </td>
                  <td className="p-2.5 text-center">-</td>
                  {summary.monthlyFactoryTotals.map((total, idx) => (
                    <td
                      key={idx}
                      className={`p-2 text-right font-mono ${
                        total > 0 ? 'text-indigo-800 dark:text-indigo-300 font-black' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {total > 0 ? total.toLocaleString() : '-'}
                    </td>
                  ))}
                  <td className="p-2.5 text-right font-mono font-black text-indigo-800 dark:text-indigo-200 bg-indigo-100/70 dark:bg-indigo-500/20 border-l border-indigo-200 dark:border-indigo-500/30">
                    {summary.yearlyFactoryTotal.toLocaleString()}
                  </td>
                  <td className="p-2.5 text-center font-black text-slate-700 dark:text-slate-200">
                    {summary.yearlyRequestCount.toLocaleString()}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  )
}
