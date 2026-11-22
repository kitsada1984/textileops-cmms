// src/features/pm/PMPlanFilterCards.jsx
// Multi-Select Filter Cards for PM Plan (Sort, Location, Type)
// Mobile: Horizontal Scroll (no-scrollbar), Desktop: Flex Wrap.

import {
  ArrowUpDown,
  MapPin,
  Layers,
  Disc,
  Target,
  Sparkles,
  ArrowUp,
  ArrowDown,
} from 'lucide-react'

export const PM_SORT_OPTIONS = [
  { key: 'Machine_MC', label: 'เครื่องปัจจุบัน' },
  { key: 'Location', label: 'ตำแหน่ง' },
  { key: 'Type', label: 'ประเภท' },
  { key: 'Countdown_Days', label: 'นับถอยหลัง' },
]

export default function PMPlanFilterCards({
  _isMobile = false,
  totalCount = 0,
  // 1. Sort
  activeSortKey = '',
  activeSortDir = 'asc',
  onToggleSort,
  onSetSortDir,
  // 2. Location
  locationStats = [],
  activeLocationFilters = [],
  onToggleLocation,
  onClearLocations,
  // 3. Type
  typeStats = [],
  activeTypeFilters = [],
  onToggleType,
  onClearTypes,
}) {
  const isAllLocations = activeLocationFilters.length === 0 || activeLocationFilters.includes('ALL')
  const isAllTypes = activeTypeFilters.length === 0 || activeTypeFilters.includes('ALL')

  const pillRowClass =
    'flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 text-xs select-none'

  const labelClass = 'text-[11px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap flex items-center gap-1 shrink-0'
  const inactivePillClass = 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/90 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-slate-700 font-medium'

  const getTypeIcon = (key) => {
    const k = String(key || '').toLowerCase()
    if (k === 's' || k.includes('single')) return <Disc size={12} className="shrink-0" />
    if (k === 'd' || k.includes('double')) return <Target size={12} className="shrink-0" />
    if (k.includes('jac')) return <Sparkles size={12} className="shrink-0" />
    return <Layers size={12} className="shrink-0" />
  }

  const getTypeColorClasses = (key, isActive) => {
    if (!isActive) return inactivePillClass
    const k = String(key || '').toLowerCase()
    if (k === 's' || k.includes('single')) {
      return 'bg-blue-600 text-white border-blue-600 shadow-xs font-bold'
    }
    if (k === 'd' || k.includes('double')) {
      return 'bg-purple-600 text-white border-purple-600 shadow-xs font-bold'
    }
    if (k.includes('jac')) {
      return 'bg-emerald-600 text-white border-emerald-600 shadow-xs font-bold'
    }
    return 'bg-indigo-600 text-white border-indigo-600 shadow-xs font-bold'
  }

  return (
    <div className="space-y-2.5 pt-1">
      {/* ── 1. SORT ROW ── */}
      <div
        data-testid="pm-plan-sort-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <ArrowUpDown size={12} className="text-amber-500" /> จัดเรียง:
        </span>

        <div className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60">
          {PM_SORT_OPTIONS.map((opt) => {
            const isActive = activeSortKey === opt.key
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => onToggleSort?.(opt.key)}
                className={`px-2.5 py-1 rounded-lg text-xs transition-all font-semibold whitespace-nowrap flex items-center gap-1 cursor-pointer active:scale-95 ${
                  isActive
                    ? 'bg-amber-600 text-white shadow-xs font-bold'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-slate-700/80'
                }`}
              >
                <span>{opt.label}</span>
                {isActive && (
                  <span className="opacity-90 font-bold">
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
              className="px-1.5 py-1 rounded-lg text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 transition-all flex items-center gap-0.5 shrink-0 ml-0.5 cursor-pointer active:scale-95"
              title={activeSortDir === 'asc' ? 'เรียงจากน้อยไปมาก (คลิกเพื่อสลับ)' : 'เรียงจากมากไปน้อย (คลิกเพื่อสลับ)'}
            >
              {activeSortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
              <span className="text-[10px] uppercase">{activeSortDir}</span>
            </button>
          )}
        </div>
      </div>

      {/* ── 2. LOCATION MULTI-SELECT ROW ── */}
      <div
        data-testid="pm-plan-location-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <MapPin size={12} className="text-emerald-500" /> ตำแหน่ง:
        </span>

        {/* All Locations Pill */}
        <button
          type="button"
          onClick={onClearLocations}
          className={`px-2.5 py-1 rounded-xl text-xs flex items-center gap-1.5 transition-all shrink-0 cursor-pointer active:scale-95 border ${
            isAllLocations
              ? 'bg-blue-600 text-white border-blue-600 shadow-xs font-bold'
              : inactivePillClass
          }`}
        >
          <span>ทั้งหมด</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
              isAllLocations
                ? 'bg-white/25 text-white'
                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            {totalCount}
          </span>
        </button>

        {/* Dynamic Location Pills */}
        {locationStats.map((loc) => {
          const isActive = activeLocationFilters.some(
            (v) => String(v).trim().toLowerCase() === String(loc.name).trim().toLowerCase()
          )
          return (
            <button
              key={loc.name}
              type="button"
              onClick={() => onToggleLocation?.(loc.name)}
              className={`px-2.5 py-1 rounded-xl text-xs flex items-center gap-1.5 transition-all shrink-0 cursor-pointer active:scale-95 border ${
                isActive
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs font-bold'
                  : inactivePillClass
              }`}
            >
              <span>{loc.name}</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                  isActive
                    ? 'bg-white/25 text-white'
                    : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {loc.count}
              </span>
            </button>
          )
        })}
      </div>

      {/* ── 3. TYPE MULTI-SELECT ROW ── */}
      <div
        data-testid="pm-plan-type-container"
        className={pillRowClass}
      >
        <span className={labelClass}>
          <Layers size={12} className="text-blue-500" /> ประเภท:
        </span>

        {/* All Types Pill */}
        <button
          type="button"
          onClick={onClearTypes}
          className={`px-2.5 py-1 rounded-xl text-xs flex items-center gap-1.5 transition-all shrink-0 cursor-pointer active:scale-95 border ${
            isAllTypes
              ? 'bg-blue-600 text-white border-blue-600 shadow-xs font-bold'
              : inactivePillClass
          }`}
        >
          <span>ทั้งหมด</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
              isAllTypes
                ? 'bg-white/25 text-white'
                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            {totalCount}
          </span>
        </button>

        {/* Dynamic Type Pills */}
        {typeStats.map((t) => {
          const isActive = activeTypeFilters.some(
            (v) => String(v).trim().toLowerCase() === String(t.key).trim().toLowerCase()
          )
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => onToggleType?.(t.key)}
              className={`px-2.5 py-1 rounded-xl text-xs flex items-center gap-1.5 transition-all shrink-0 cursor-pointer active:scale-95 border ${getTypeColorClasses(
                t.key,
                isActive
              )}`}
            >
              {getTypeIcon(t.key)}
              <span>{t.label}</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                  isActive
                    ? 'bg-white/25 text-white'
                    : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {t.count}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
