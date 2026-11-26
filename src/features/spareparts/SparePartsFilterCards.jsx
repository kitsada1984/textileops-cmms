// src/features/spareparts/SparePartsFilterCards.jsx
// Horizontal slide pill filter cards for Spare Parts (Sort, Status, Category, Location)
// Matches CylindersFilterCards ergonomics (single-row horizontal scroll, compact pills with badge counts).

import {
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Activity,
  Layers,
  MapPin,
} from 'lucide-react'

export default function SparePartsFilterCards({
  totalCount = 0,
  sortOptions = [],
  activeSortKey = '',
  activeSortDir = 'asc',
  onToggleSort,
  onSetSortDir,
  statusStats = [],
  categoryStats = [],
  locationStats = [],
  activeStatusFilters = [],
  activeCategoryFilters = [],
  activeLocationFilters = [],
  toggleStatusFilter,
  toggleCategoryFilter,
  toggleLocationFilter,
  clearCategoryFilter,
}) {
  const isAllStatus = activeStatusFilters.length === 0
  const isAllCategories = activeCategoryFilters.length === 0
  const isAllLocations = activeLocationFilters.length === 0

  const pillRowClass =
    'flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 text-xs select-none'

  const labelClass =
    'text-[11px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap flex items-center gap-1 shrink-0'

  const inactivePillClass =
    'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-slate-700 font-medium'

  return (
    <div className="space-y-2.5 pt-1 border-t border-slate-100 dark:border-slate-800/80">
      {/* ── 1. SORT ROW ── */}
      {sortOptions.length > 0 && (
        <div className={pillRowClass} data-testid="spare-sort-pill-row">
          <span className={labelClass}>
            <ArrowUpDown size={12} className="text-amber-500 shrink-0" /> จัดเรียง:
          </span>
          <div className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60">
            {sortOptions.map((opt) => {
              const isActive = activeSortKey === opt.key
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => onToggleSort?.(opt.key)}
                  className={`px-2 py-1 rounded-lg text-xs transition-all whitespace-nowrap flex items-center gap-1 cursor-pointer ${
                    isActive
                      ? 'bg-amber-600 text-white shadow-xs font-bold'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-slate-700/80 font-medium'
                  }`}
                >
                  <span>{opt.label}</span>
                  {isActive && (
                    <span className="opacity-90 font-mono">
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
                onClick={() => onSetSortDir?.(activeSortDir === 'asc' ? 'desc' : 'asc')}
                className="px-1.5 py-1 rounded-lg text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 transition-all flex items-center gap-0.5 shrink-0 ml-0.5 cursor-pointer"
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
      {statusStats.length > 0 && (
        <div className={pillRowClass} data-testid="spare-status-pill-row">
          <span className={labelClass}>
            <Activity size={12} className="text-emerald-500 shrink-0" /> สถานะ:
          </span>
          <button
            type="button"
            onClick={() => clearCategoryFilter?.('Status')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs cursor-pointer ${
              isAllStatus
                ? 'bg-emerald-600 text-white shadow-xs font-bold'
                : inactivePillClass
            }`}
          >
            <span>ทั้งหมด</span>
            <span className="text-[10px] font-mono opacity-80">({totalCount})</span>
          </button>

          {statusStats.map((st) => {
            const isActive = activeStatusFilters.includes(st.key.toLowerCase())
            const isInStock = st.key === 'IN_STOCK'
            const isOutOfStock = st.key === 'OUT_OF_STOCK'
            return (
              <button
                key={st.key}
                type="button"
                onClick={() => toggleStatusFilter?.(st.key)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs font-semibold cursor-pointer ${
                  isActive
                    ? isInStock
                      ? 'bg-emerald-600 text-white shadow-md shadow-emerald-500/20 ring-1.5 ring-emerald-400 font-bold'
                      : isOutOfStock
                        ? 'bg-rose-600 text-white shadow-md shadow-rose-500/20 ring-1.5 ring-rose-400 font-bold'
                        : 'bg-amber-600 text-white shadow-md shadow-amber-500/20 ring-1.5 ring-amber-400 font-bold'
                    : inactivePillClass
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    isInStock
                      ? isActive ? 'bg-white' : 'bg-emerald-500'
                      : isOutOfStock
                        ? isActive ? 'bg-white' : 'bg-rose-500'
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
      )}

      {/* ── 3. CATEGORY ROW (Multi-Select) ── */}
      {categoryStats.length > 0 && (
        <div className={pillRowClass} data-testid="spare-category-pill-row">
          <span className={labelClass}>
            <Layers size={12} className="text-blue-500 shrink-0" /> หมวดหมู่:
          </span>
          <button
            type="button"
            onClick={() => clearCategoryFilter?.('Category')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs cursor-pointer ${
              isAllCategories
                ? 'bg-blue-600 text-white shadow-xs font-bold'
                : inactivePillClass
            }`}
          >
            <span>ทุกหมวดหมู่</span>
            <span className="text-[10px] font-mono opacity-80">({totalCount})</span>
          </button>

          {categoryStats.map((cat) => {
            const isActive = activeCategoryFilters.includes(cat.category.toLowerCase())
            return (
              <button
                key={cat.category}
                type="button"
                onClick={() => toggleCategoryFilter?.(cat.category)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs font-semibold cursor-pointer ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20 ring-1.5 ring-blue-400 font-bold'
                    : inactivePillClass
                }`}
              >
                <span>{cat.category}</span>
                <span
                  className={`text-[10px] font-mono px-1 rounded ${
                    isActive
                      ? 'bg-blue-700 text-white'
                      : 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-300'
                  }`}
                >
                  {cat.count}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* ── 4. LOCATION / WAREHOUSE ROW (Multi-Select) ── */}
      {locationStats.length > 0 && (
        <div className={pillRowClass} data-testid="spare-location-pill-row">
          <span className={labelClass}>
            <MapPin size={12} className="text-indigo-500 shrink-0" /> คลังสินค้า:
          </span>
          <button
            type="button"
            onClick={() => clearCategoryFilter?.('Location_Store')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs cursor-pointer ${
              isAllLocations
                ? 'bg-indigo-600 text-white shadow-xs font-bold'
                : inactivePillClass
            }`}
          >
            <span>ทุกคลัง</span>
            <span className="text-[10px] font-mono opacity-80">({totalCount})</span>
          </button>

          {locationStats.map((loc) => {
            const isActive = activeLocationFilters.includes(loc.location.toLowerCase())
            return (
              <button
                key={loc.location}
                type="button"
                onClick={() => toggleLocationFilter?.(loc.location)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap transition-all active:scale-95 text-xs font-semibold cursor-pointer ${
                  isActive
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/20 ring-1.5 ring-indigo-400 font-bold'
                    : inactivePillClass
                }`}
              >
                <span>{loc.location}</span>
                <span
                  className={`text-[10px] font-mono px-1 rounded ${
                    isActive
                      ? 'bg-indigo-700 text-white'
                      : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300'
                  }`}
                >
                  {loc.count}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
