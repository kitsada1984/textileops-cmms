// src/features/pm/pmToolbar.jsx
// Unified Collapsible Filter Box for PM Plan (Accordion pattern matching Machines & WorkOrders)
// Top Row: Full-Width SearchInput + Refresh button
// Inner Cards: Sort, Location, Type Multi-Select Filter Cards

import { useState } from 'react'
import {
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  X,
} from 'lucide-react'
import SearchInput from '../../components/ui/SearchInput'
import PMPlanFilterCards, { PM_SORT_OPTIONS } from './PMPlanFilterCards'

export function PMToolbar({
  search,
  setSearch,
  loading = false,
  load,
  totalCount = 0,
  displayedCount = 0,
  // Sort
  activeSortKey = '',
  activeSortDir = 'asc',
  onToggleSort,
  onSetSortDir,
  // Location
  locationStats = [],
  activeLocationFilters = [],
  onToggleLocation,
  onClearLocations,
  // Type
  typeStats = [],
  activeTypeFilters = [],
  onToggleType,
  onClearTypes,
  // Status & Clear
  hasActiveFilters = false,
  clearAllFilters,
  isMobile = false,
}) {
  const [isFilterOpen, setIsFilterOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('gemma_pm_plan_filter_open')
      return saved !== null ? JSON.parse(saved) : false
    } catch {
      return false
    }
  })

  const toggleAccordion = () => {
    setIsFilterOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem('gemma_pm_plan_filter_open', JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }

  const activeSortLabel = PM_SORT_OPTIONS.find((s) => s.key === activeSortKey)?.label

  return (
    <div
      data-testid="pm-plan-unified-filter-box"
      className="rounded-2xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800/90 shadow-2xs overflow-hidden transition-all"
    >
      {/* ── ACCORDION HEADER ── */}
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

          {/* Active / Total Count Badge */}
          {displayedCount < totalCount ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shrink-0">
              กำลังกรอง ({displayedCount}/{totalCount})
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono text-slate-500 bg-slate-100 dark:bg-slate-800 shrink-0">
              {totalCount} เครื่อง
            </span>
          )}

          {/* Header Action Badges & Chevron */}
          <div className="flex items-center gap-1.5 ml-auto shrink-0 pr-0.5">
            {hasActiveFilters && (
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  e.stopPropagation()
                  clearAllFilters?.()
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.stopPropagation()
                    clearAllFilters?.()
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

      {/* ── COLLAPSIBLE CONTENT ── */}
      {isFilterOpen && (
        <div
          data-testid="pm-plan-filter-box-content"
          className="px-3.5 pb-3.5 pt-1 border-t border-slate-200/60 dark:border-slate-800/60 space-y-3 animate-fadeIn"
        >
          {/* Row 1: Search input (full width) + Refresh button */}
          <div className="flex items-center gap-2 pt-0.5">
            <div className="flex-1 min-w-0">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="ค้นหา Machine, ช่าง..."
                className="w-full"
              />
            </div>
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-slate-500 active:scale-90 transition-transform flex-shrink-0 min-w-[40px] min-h-[40px] flex items-center justify-center shadow-2xs cursor-pointer hover:text-blue-600 dark:hover:text-blue-400"
              title="รีเฟรชข้อมูล"
              aria-label="รีเฟรชข้อมูล"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin text-blue-500' : ''} />
            </button>
          </div>

          {/* Row 2: Multi-Select Filter Cards (Sort, Location, Type) */}
          <PMPlanFilterCards
            isMobile={isMobile}
            totalCount={totalCount}
            activeSortKey={activeSortKey}
            activeSortDir={activeSortDir}
            onToggleSort={onToggleSort}
            onSetSortDir={onSetSortDir}
            locationStats={locationStats}
            activeLocationFilters={activeLocationFilters}
            onToggleLocation={onToggleLocation}
            onClearLocations={onClearLocations}
            typeStats={typeStats}
            activeTypeFilters={activeTypeFilters}
            onToggleType={onToggleType}
            onClearTypes={onClearTypes}
          />

          {/* Row 3: Active Filter Tags & Quick Reset */}
          {hasActiveFilters && (
            <div className="pt-2 border-t border-slate-200/60 dark:border-slate-800/60 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap text-xs">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                  กำลังกรอง:
                </span>

                {/* Search Term Tag */}
                {search?.trim() && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                    ค้นหา: "{search.trim()}"
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      className="hover:text-rose-600 cursor-pointer ml-0.5"
                    >
                      <X size={10} />
                    </button>
                  </span>
                )}

                {/* Sort Tag */}
                {activeSortKey && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    เรียง: {activeSortLabel || activeSortKey} ({activeSortDir === 'desc' ? 'มาก→น้อย' : 'น้อย→มาก'})
                    <button
                      type="button"
                      onClick={() => onToggleSort?.(activeSortKey)}
                      className="hover:text-rose-600 cursor-pointer ml-0.5"
                    >
                      <X size={10} />
                    </button>
                  </span>
                )}

                {/* Location Tags */}
                {activeLocationFilters.map((loc) => (
                  <span
                    key={loc}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                  >
                    ตำแหน่ง: {loc}
                    <button
                      type="button"
                      onClick={() => onToggleLocation?.(loc)}
                      className="hover:text-rose-600 cursor-pointer ml-0.5"
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}

                {/* Type Tags */}
                {activeTypeFilters.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800"
                  >
                    ประเภท: {t}
                    <button
                      type="button"
                      onClick={() => onToggleType?.(t)}
                      className="hover:text-rose-600 cursor-pointer ml-0.5"
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>

              {/* 1-Click Clear All Filters Button */}
              <button
                type="button"
                onClick={clearAllFilters}
                className="px-2.5 py-1 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:text-rose-700 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/40 border border-rose-200 dark:border-rose-800 flex items-center gap-1 transition-all active:scale-95 shrink-0 ml-auto cursor-pointer"
              >
                <X size={12} strokeWidth={2.5} />
                <span>ล้างตัวกรองทั้งหมด</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
