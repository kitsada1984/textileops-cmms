import { CheckCircle2, LayoutGrid, Layers, Search, Table, X } from 'lucide-react'
import { GRADES, LOCATIONS, MACHINE_TYPES, GAUGES } from './needleSetModals.jsx'

export function NeedleToolbar({
  searchQuery,
  setSearchQuery,
  filterLocation,
  setFilterLocation,
  filterGrade,
  setFilterGrade,
  filterMachineType,
  setFilterMachineType,
  filterGauge,
  setFilterGauge,
  viewMode,
  setViewMode,
  filteredSets,
  onlyLowStock,
  setOnlyLowStock,
  onlyReadyGradeB,
  setOnlyReadyGradeB,
}) {
  const isGradeBReadyMode = filterGrade === 'เกรด B' && onlyReadyGradeB

  return (
            <section className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
              {/* Header Bar: รายการบันทึกเข็มสภาพเข็มเกรด B ที่พร้อมใช้งาน */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                    รายการบันทึกเข็มสภาพเข็มเกรด B ที่พร้อมใช้งาน
                  </span>
                  {isGradeBReadyMode && (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 dark:bg-blue-500/15 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30">
                      พร้อมใช้งาน (คงเหลือ &gt; 0)
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setFilterGrade('เกรด B')
                      setOnlyReadyGradeB?.(true)
                    }}
                    className={`px-2.5 py-1 rounded-xl text-xs font-semibold transition flex items-center gap-1 cursor-pointer ${
                      isGradeBReadyMode
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 border border-blue-200 dark:border-blue-500/30'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>เฉพาะเกรด B พร้อมใช้งาน</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setFilterGrade('')
                      setOnlyReadyGradeB?.(false)
                    }}
                    className={`px-2.5 py-1 rounded-xl text-xs font-semibold transition flex items-center gap-1 cursor-pointer ${
                      !filterGrade && !onlyReadyGradeB
                        ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 shadow-xs'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>ดูทุกเกรดทั้งหมด</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {/* Search */}
                <div className="relative sm:col-span-2 lg:col-span-2">
                  <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-3" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ค้นหา: รหัสเครื่อง, รุ่นเข็ม, หมายเหตุ, ที่เก็บ"
                    className="w-full pl-10 pr-4 py-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
                  />
                </div>

                {/* Location Filter */}
                <div>
                  <select
                    value={filterLocation}
                    onChange={(e) => setFilterLocation(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-700 dark:text-slate-200 focus:bg-white dark:focus:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500 transition font-medium"
                  >
                    <option value="">ทุกตำแหน่ง (All Locations)</option>
                    {LOCATIONS.map(loc => (
                      <option key={loc} value={loc}>{loc}</option>
                    ))}
                  </select>
                </div>

                {/* Grade Filter */}
                <div>
                  <select
                    value={filterGrade}
                    onChange={(e) => {
                      const nextGrade = e.target.value
                      setFilterGrade(nextGrade)
                      setOnlyReadyGradeB?.(nextGrade === 'เกรด B')
                    }}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-700 dark:text-slate-200 focus:bg-white dark:focus:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
                  >
                    <option value="">ทุกเกรด (All Grades)</option>
                    {GRADES.map(g => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                </div>

                {/* Machine Type Filter */}
                <div>
                  <select
                    value={filterMachineType}
                    onChange={(e) => setFilterMachineType(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-700 dark:text-slate-200 focus:bg-white dark:focus:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
                  >
                    <option value="">ทุกประเภทเครื่อง</option>
                    {MACHINE_TYPES.map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>

                {/* Gauge Filter */}
                <div>
                  <select
                    value={filterGauge}
                    onChange={(e) => setFilterGauge(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-700 dark:text-slate-200 focus:bg-white dark:focus:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
                  >
                    <option value="">ทุกเบอร์เกจ</option>
                    {GAUGES.map(g => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Status bar & View toggle */}
              <div className="flex flex-wrap justify-between items-center pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center space-x-2">
                  <span>พบทั้งหมด: <strong className="text-slate-800 dark:text-slate-100 font-semibold">{filteredSets.length.toLocaleString()}</strong> รายการ</span>
                  <span className="text-slate-300 dark:text-slate-700">|</span>
                  <span>จำนวนเข็มรวม: <strong className="text-sky-600 dark:text-sky-400 font-semibold">{filteredSets.reduce((sum, s) => sum + (parseInt(s.quantity, 10) || 0), 0).toLocaleString()}</strong> เล่ม</span>
                </div>

                <div className="flex items-center space-x-3 mt-1 sm:mt-0">
                  {(searchQuery || filterLocation || filterGrade || filterMachineType || filterGauge || onlyLowStock || onlyReadyGradeB) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('')
                        setFilterLocation('')
                        setFilterGrade('')
                        setFilterMachineType('')
                        setFilterGauge('')
                        setOnlyLowStock(false)
                        setOnlyReadyGradeB?.(false)
                      }}
                      className="text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition flex items-center space-x-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>ล้างตัวกรอง</span>
                    </button>
                  )}

                  {/* View Mode Switcher */}
                  <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setViewMode('grid')}
                      className={`px-2 py-1 rounded-md text-xs font-medium transition flex items-center space-x-1 ${
                        viewMode === 'grid' ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 shadow-xs' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                      <span>การ์ด</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('table')}
                      className={`px-2 py-1 rounded-md text-xs font-medium transition flex items-center space-x-1 ${
                        viewMode === 'table' ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 shadow-xs' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <Table className="w-3.5 h-3.5" />
                      <span>ตาราง</span>
                    </button>
                  </div>
                </div>
              </div>
            </section>
  )
}
