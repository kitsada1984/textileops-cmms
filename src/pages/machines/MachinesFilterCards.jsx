import React from 'react'
import {
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Activity,
  MapPin,
  Layers,
  Factory,
  Disc,
  Sliders,
  Check,
} from 'lucide-react'

export default function MachinesFilterCards({ logic, isMobile = false }) {
  const {
    t,
    stats = {},
    statusStats = [],
    typeStats = [],
    manufacturerStats = [],
    diameterStats = [],
    gaugeStats = [],
    sortOptions = [],
    filterSort = { sort: { key: '', dir: 'asc' }, filters: {} },
    activeLocationFilters = [],
    activeTypeFilters = [],
    activeStatusFilters = [],
    activeManufacturerFilters = [],
    activeDiameterFilters = [],
    activeGaugeFilters = [],
    toggleLocationFilter,
    toggleTypeFilter,
    toggleStatusFilter,
    toggleManufacturerFilter,
    toggleDiameterFilter,
    toggleGaugeFilter,
    clearCategoryFilter,
    toggleSort,
    setSortDir,
  } = logic

  const activeSortKey = filterSort.sort?.key || ''
  const activeSortDir = filterSort.sort?.dir || 'asc'

  const totalCount = stats.total ?? 0
  const isAllStatus = activeStatusFilters.length === 0 || (activeStatusFilters.includes('RUNNING') && activeStatusFilters.includes('MAINTENANCE'))
  const isAllZones = activeLocationFilters.length === 0
  const isAllTypes = activeTypeFilters.length === 0
  const isAllMfr = activeManufacturerFilters.length === 0
  const isAllDia = activeDiameterFilters.length === 0
  const isAllGauge = activeGaugeFilters.length === 0

  // Common card style classes
  const pillRowClass = isMobile
    ? 'flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 text-xs'
    : 'flex items-center gap-1.5 flex-wrap text-xs'

  const labelClass = 'text-[11px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap flex items-center gap-1 shrink-0'

  const activePillClass =
    'bg-blue-600 text-white font-bold shadow-xs shadow-blue-500/20 ring-1.5 ring-blue-400 hover:bg-blue-700'
  const inactivePillClass =
    'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-slate-700 font-medium'

  return (
    <div className="space-y-2.5">
      {/* ── 1. SORT ROW ── */}
      {sortOptions.length > 0 && (
        <div className={pillRowClass}>
          <span className={labelClass}>
            <ArrowUpDown size={12} className="text-amber-500" /> จัดเรียง:
          </span>
          <div className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60">
            {sortOptions.map((opt) => {
              const isActive = activeSortKey === opt.key
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => toggleSort(opt.key)}
                  className={`px-2 py-1 rounded-lg text-xs transition-all font-semibold whitespace-nowrap flex items-center gap-1 ${
                    isActive
                      ? 'bg-amber-600 text-white shadow-xs font-bold'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-slate-700/80'
                  }`}
                >
                  <span>{opt.label}</span>
                  {isActive && (
                    <span className="opacity-90">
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
                onClick={() => setSortDir(activeSortDir === 'asc' ? 'desc' : 'asc')}
                className="px-1.5 py-1 rounded-lg text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 transition-all flex items-center gap-0.5 shrink-0 ml-0.5"
                title={activeSortDir === 'asc' ? 'เรียงจากน้อยไปมาก (A-Z)' : 'เรียงจากมากไปน้อย (Z-A)'}
              >
                {activeSortDir === 'desc' ? (
                  <>
                    <ArrowDown size={11} strokeWidth={2.5} />
                    <span className="text-[10px]">มาก→น้อย</span>
                  </>
                ) : (
                  <>
                    <ArrowUp size={11} strokeWidth={2.5} />
                    <span className="text-[10px]">น้อย→มาก</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── 2. STATUS ROW (Multi-Select) ── */}
      <div className={pillRowClass}>
        <span className={labelClass}>
          <Activity size={12} className="text-emerald-500" /> สถานะ:
        </span>
        <button
          type="button"
          onClick={() => clearCategoryFilter('Status')}
          className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs ${
            isAllStatus
              ? 'bg-emerald-600 text-white shadow-xs font-bold'
              : inactivePillClass
          }`}
        >
          <span>ทั้งหมด</span>
          <span className="text-[10px] font-mono opacity-80">({totalCount})</span>
        </button>

        {statusStats.map((st) => {
          const isActive = activeStatusFilters.includes(st.key)
          const isRunning = st.key === 'RUNNING'
          return (
            <button
              key={st.key}
              type="button"
              onClick={() => toggleStatusFilter(st.key)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs font-semibold ${
                isActive
                  ? isRunning
                    ? 'bg-emerald-600 text-white shadow-md shadow-emerald-500/20 ring-1.5 ring-emerald-400 font-bold'
                    : 'bg-amber-600 text-white shadow-md shadow-amber-500/20 ring-1.5 ring-amber-400 font-bold'
                  : inactivePillClass
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isRunning
                    ? isActive ? 'bg-white' : 'bg-emerald-500'
                    : isActive ? 'bg-white' : 'bg-amber-500'
                }`}
              />
              <span>{st.label}</span>
              <span
                className={`text-[10px] font-mono px-1 rounded ${
                  isActive
                    ? 'bg-black/20 text-white'
                    : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {st.count}
              </span>
            </button>
          )
        })}
      </div>

      {/* ── 3. ZONE / LOCATION ROW (Multi-Select) ── */}
      {stats.locationStats?.length > 0 && (
        <div className={pillRowClass}>
          <span className={labelClass}>
            <MapPin size={12} className="text-indigo-500" /> โซน:
          </span>
          <button
            type="button"
            onClick={() => clearCategoryFilter('Location')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs ${
              isAllZones
                ? 'bg-indigo-600 text-white shadow-xs font-bold'
                : inactivePillClass
            }`}
          >
            <span>ทุกโซน</span>
            <span className="text-[10px] font-mono opacity-80">({totalCount})</span>
          </button>

          {stats.locationStats.map((loc) => {
            const isActive = activeLocationFilters.includes(loc.name.toLowerCase())
            return (
              <button
                key={loc.name}
                type="button"
                onClick={() => toggleLocationFilter(loc.name)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs font-semibold ${
                  isActive
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/20 ring-1.5 ring-indigo-400 font-bold'
                    : inactivePillClass
                }`}
              >
                {isMobile ? (
                  <>
                    <span>{loc.name}</span>
                    <span
                      className={`text-[10px] font-mono px-1 rounded ${
                        isActive
                          ? 'bg-indigo-700 text-white'
                          : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300'
                      }`}
                    >
                      {loc.count}
                    </span>
                  </>
                ) : (
                  <span>{`${loc.name} (${loc.count})`}</span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {/* ── 4. MACHINE TYPE ROW (Multi-Select) ── */}
      {typeStats?.length > 0 && (
        <div className={pillRowClass}>
          <span className={labelClass}>
            <Layers size={12} className="text-blue-500" /> ประเภท:
          </span>
          <button
            type="button"
            onClick={() => clearCategoryFilter('Type')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs ${
              isAllTypes
                ? 'bg-blue-600 text-white shadow-xs font-bold'
                : inactivePillClass
            }`}
          >
            <span>ทุกประเภท</span>
          </button>

          {typeStats.map((item) => {
            const isActive = activeTypeFilters.includes(item.type.toLowerCase())
            return (
              <button
                key={item.type}
                type="button"
                onClick={() => toggleTypeFilter(item.type)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs font-semibold ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20 ring-1.5 ring-blue-400 font-bold'
                    : inactivePillClass
                }`}
              >
                <span>{item.shortLabel}</span>
                <span
                  className={`text-[10px] font-mono px-1 rounded ${
                    isActive
                      ? 'bg-blue-700 text-white'
                      : 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-300'
                  }`}
                >
                  ({item.count})
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* ── 5. MANUFACTURER ROW (Multi-Select) ── */}
      {manufacturerStats?.length > 0 && (
        <div className={pillRowClass}>
          <span className={labelClass}>
            <Factory size={12} className="text-purple-500" /> ผู้ผลิต:
          </span>
          <button
            type="button"
            onClick={() => clearCategoryFilter('Manufacturer')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs ${
              isAllMfr
                ? 'bg-purple-600 text-white shadow-xs font-bold'
                : inactivePillClass
            }`}
          >
            <span>ทุกผู้ผลิต</span>
          </button>

          {manufacturerStats.map((mfr) => {
            const isActive = activeManufacturerFilters.includes(mfr.name.toLowerCase())
            return (
              <button
                key={mfr.name}
                type="button"
                onClick={() => toggleManufacturerFilter(mfr.name)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs font-semibold ${
                  isActive
                    ? 'bg-purple-600 text-white shadow-md shadow-purple-500/20 ring-1.5 ring-purple-400 font-bold'
                    : inactivePillClass
                }`}
              >
                <span>{mfr.name}</span>
                <span
                  className={`text-[10px] font-mono px-1 rounded ${
                    isActive
                      ? 'bg-purple-700 text-white'
                      : 'bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-300'
                  }`}
                >
                  ({mfr.count})
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* ── 6. DIAMETER ROW (Multi-Select) ── */}
      {diameterStats?.length > 0 && (
        <div className={pillRowClass}>
          <span className={labelClass}>
            <Disc size={12} className="text-teal-500" /> ขนาด:
          </span>
          <button
            type="button"
            onClick={() => clearCategoryFilter('Diameter')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs ${
              isAllDia
                ? 'bg-teal-600 text-white shadow-xs font-bold'
                : inactivePillClass
            }`}
          >
            <span>ทุกขนาด</span>
          </button>

          {diameterStats.map((dia) => {
            const isActive = activeDiameterFilters.includes(dia.dia.toLowerCase())
            return (
              <button
                key={dia.dia}
                type="button"
                onClick={() => toggleDiameterFilter(dia.dia)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs font-semibold ${
                  isActive
                    ? 'bg-teal-600 text-white shadow-md shadow-teal-500/20 ring-1.5 ring-teal-400 font-bold'
                    : inactivePillClass
                }`}
              >
                <span>{dia.label}</span>
                <span
                  className={`text-[10px] font-mono px-1 rounded ${
                    isActive
                      ? 'bg-teal-700 text-white'
                      : 'bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-300'
                  }`}
                >
                  ({dia.count})
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* ── 7. GAUGE ROW (Multi-Select) ── */}
      {gaugeStats?.length > 0 && (
        <div className={pillRowClass}>
          <span className={labelClass}>
            <Sliders size={12} className="text-pink-500" /> เกจ:
          </span>
          <button
            type="button"
            onClick={() => clearCategoryFilter('Gauge')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs ${
              isAllGauge
                ? 'bg-pink-600 text-white shadow-xs font-bold'
                : inactivePillClass
            }`}
          >
            <span>ทุกเกจ</span>
          </button>

          {gaugeStats.map((g) => {
            const isActive = activeGaugeFilters.includes(g.gauge.toLowerCase())
            return (
              <button
                key={g.gauge}
                type="button"
                onClick={() => toggleGaugeFilter(g.gauge)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs font-semibold ${
                  isActive
                    ? 'bg-pink-600 text-white shadow-md shadow-pink-500/20 ring-1.5 ring-pink-400 font-bold'
                    : inactivePillClass
                }`}
              >
                <span>{g.label}</span>
                <span
                  className={`text-[10px] font-mono px-1 rounded ${
                    isActive
                      ? 'bg-pink-700 text-white'
                      : 'bg-pink-50 dark:bg-pink-950/60 text-pink-600 dark:text-pink-300'
                  }`}
                >
                  ({g.count})
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
