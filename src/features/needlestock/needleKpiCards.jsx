import { AlertOctagon, Box, CheckCircle2, Clock, ShieldCheck } from 'lucide-react'

export function NeedleKpiCards({ kpis, filterGrade, onlyReadyGradeB, setActiveTab, setFilterGrade, setOnlyReadyGradeB }) {
  return (
        <section className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
          {/* Total Needles */}
          <div
            onClick={() => {
              setActiveTab('inventory')
              setFilterGrade('')
              setOnlyReadyGradeB?.(false)
            }}
            className={`col-span-2 sm:col-span-1 bg-white dark:bg-slate-900 p-4 rounded-2xl border shadow-xs flex items-center justify-between cursor-pointer transition ${
              !filterGrade && !onlyReadyGradeB
                ? 'border-slate-400 dark:border-slate-500 ring-2 ring-slate-200 dark:ring-slate-700'
                : 'border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
            }`}
            title="คลิกเพื่อแสดงชุดเข็มทุกเกรดทั้งหมด"
          >
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">เข็มทั้งหมดในระบบ</p>
              <h3 className="text-2xl font-bold text-slate-800 dark:text-slate-100 mt-1">{kpis.totalNeedles.toLocaleString()}</h3>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">{kpis.totalSets} ชุดเข็ม</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center">
              <Box className="w-6 h-6" />
            </div>
          </div>

          {/* Grade A */}
          <div
            onClick={() => {
              setActiveTab('inventory')
              setOnlyReadyGradeB?.(false)
              setFilterGrade(filterGrade === 'เกรด A' ? '' : 'เกรด A')
            }}
            className={`bg-white dark:bg-slate-900 p-4 rounded-2xl border shadow-xs flex items-center justify-between cursor-pointer transition ${
              filterGrade === 'เกรด A'
                ? 'border-emerald-500 ring-2 ring-emerald-200 dark:ring-emerald-500/30'
                : 'border-emerald-200/80 dark:border-emerald-500/30 hover:border-emerald-400 dark:hover:border-emerald-400'
            }`}
          >
            <div>
              <div className="flex items-center space-x-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">เกรด A (พร้อมใช้)</p>
              </div>
              <h3 className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">{kpis.gradeAQty.toLocaleString()}</h3>
              <p className="text-[11px] text-emerald-600/80 dark:text-emerald-400/80 mt-0.5">{kpis.gradeASets} ชุด</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
          </div>

          {/* Grade B (Ready to Use) */}
          <div
            onClick={() => {
              setActiveTab('inventory')
              if (filterGrade === 'เกรด B') {
                setFilterGrade('')
                setOnlyReadyGradeB?.(false)
              } else {
                setFilterGrade('เกรด B')
                setOnlyReadyGradeB?.(true)
              }
            }}
            className={`bg-white dark:bg-slate-900 p-4 rounded-2xl border shadow-xs flex items-center justify-between cursor-pointer transition ${
              filterGrade === 'เกรด B'
                ? 'border-blue-500 ring-2 ring-blue-200 dark:ring-blue-500/30'
                : 'border-blue-200/80 dark:border-blue-500/30 hover:border-blue-400 dark:hover:border-blue-400'
            }`}
          >
            <div>
              <div className="flex items-center space-x-1.5">
                <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                <p className="text-xs font-medium text-blue-700 dark:text-blue-400">เกรด B (พร้อมใช้งาน)</p>
              </div>
              <h3 className="text-2xl font-bold text-blue-600 dark:text-blue-400 mt-1">{(kpis.gradeBReadyQty ?? kpis.gradeBQty).toLocaleString()}</h3>
              <p className="text-[11px] text-blue-600/80 dark:text-blue-400/80 mt-0.5">{kpis.gradeBReadySets ?? kpis.gradeBSets} ชุด</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" />
            </div>
          </div>

          {/* Pending Sorting */}
          <div
            onClick={() => {
              setActiveTab('inventory')
              setOnlyReadyGradeB?.(false)
              setFilterGrade(filterGrade === 'รอคัดแยก' ? '' : 'รอคัดแยก')
            }}
            className={`bg-white dark:bg-slate-900 p-4 rounded-2xl border shadow-xs flex items-center justify-between cursor-pointer transition ${
              filterGrade === 'รอคัดแยก'
                ? 'border-amber-500 ring-2 ring-amber-200 dark:ring-amber-500/30'
                : 'border-amber-200/80 dark:border-amber-500/30 hover:border-amber-400 dark:hover:border-amber-400'
            }`}
          >
            <div>
              <div className="flex items-center space-x-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                <p className="text-xs font-medium text-amber-700 dark:text-amber-400">รอคัดแยก</p>
              </div>
              <h3 className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">{kpis.waitQty.toLocaleString()}</h3>
              <p className="text-[11px] text-amber-600/80 dark:text-amber-400/80 mt-0.5">{kpis.waitSets} ชุด</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Clock className="w-6 h-6" />
            </div>
          </div>

          {/* Scrap */}
          <div
            onClick={() => {
              setActiveTab('inventory')
              setOnlyReadyGradeB?.(false)
              setFilterGrade(filterGrade === 'ปลดระวาง' ? '' : 'ปลดระวาง')
            }}
            className={`bg-white dark:bg-slate-900 p-4 rounded-2xl border shadow-xs flex items-center justify-between cursor-pointer transition ${
              filterGrade === 'ปลดระวาง'
                ? 'border-rose-500 ring-2 ring-rose-200 dark:ring-rose-500/30'
                : 'border-rose-200/80 dark:border-rose-500/30 hover:border-rose-400 dark:hover:border-rose-400'
            }`}
          >
            <div>
              <div className="flex items-center space-x-1.5">
                <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                <p className="text-xs font-medium text-rose-700 dark:text-rose-400">ปลดระวาง</p>
              </div>
              <h3 className="text-2xl font-bold text-rose-600 dark:text-rose-400 mt-1">{kpis.scrapQty.toLocaleString()}</h3>
              <p className="text-[11px] text-rose-600/80 dark:text-rose-400/80 mt-0.5">{kpis.scrapSets} ชุด</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <AlertOctagon className="w-6 h-6" />
            </div>
          </div>
        </section>
  )
}
