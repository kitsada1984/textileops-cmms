// src/features/pm/centerCheckToolbar.jsx
// Unified Collapsible Filter Box for Center Checks (Accordion pattern matching Machines & WorkOrders)
// Top Row: Full-Width SearchInput + Refresh button
// Inner Cards: Sort, Machine M/C, Type, Inspection Status Multi-Select Filter Cards

import {
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react'
import useDeviceView from '../../hooks/useDeviceView'
import SearchInput from '../../components/ui/SearchInput'
import CenterCheckFilterCards from './CenterCheckFilterCards'

export function CenterCheckToolbar({
  search = '',
  setSearch,
  loading = false,
  loadRecords,
  totalCount = 0,
  displayedCount = 0,
  // Sort
  activeSortKey = '',
  activeSortDir = 'asc',
  onToggleSort,
  onSetSortDir,
  // Machine M/C
  mcStats = [],
  selectedMcs = ['ALL'],
  onToggleMc,
  onClearMcs,
  // Type
  typeStats = [],
  selectedTypes = ['ALL'],
  onToggleType,
  onClearTypes,
  // Inspection Status
  statusStats = [],
  selectedStatuses = ['ALL'],
  onToggleStatus,
  onClearStatuses,
  // Status & Accordion
  hasActiveFilters = false,
  clearAllFilters,
  isFilterOpen = false,
  toggleAccordion,
}) {
  const { isMobile } = useDeviceView()

  return (
    <div
      data-testid="center-check-unified-filter-box"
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
              {totalCount} รายการ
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
          data-testid="center-check-filter-box-content"
          className="px-3.5 pb-3.5 pt-1 border-t border-slate-200/60 dark:border-slate-800/60 space-y-3 animate-fadeIn"
        >
          {/* Row 1: Search input (full width) + Refresh button */}
          <div className="flex items-center gap-2 pt-0.5">
            <div className="flex-1 min-w-0">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="ค้นหาเลขที่เอกสาร, เครื่อง M/C, ช่าง หรือ Serial..."
                className="w-full"
              />
            </div>
            <button
              type="button"
              onClick={loadRecords || (() => {})}
              disabled={loading}
              className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-slate-500 active:scale-90 transition-transform flex-shrink-0 min-w-[40px] min-h-[40px] flex items-center justify-center shadow-2xs cursor-pointer"
              title="รีเฟรชข้อมูล"
              aria-label="รีเฟรชข้อมูล"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin text-blue-500' : ''} />
            </button>
          </div>

          {/* Row 2: Multi-Select Filter Cards (Sort, Machine M/C, Type, Status) */}
          <CenterCheckFilterCards
            isMobile={isMobile}
            totalCount={totalCount}
            // Sort
            activeSortKey={activeSortKey}
            activeSortDir={activeSortDir}
            onToggleSort={onToggleSort}
            onSetSortDir={onSetSortDir}
            // Machine M/C
            mcStats={mcStats}
            selectedMcs={selectedMcs}
            onToggleMc={onToggleMc}
            onClearMcs={onClearMcs}
            // Type
            typeStats={typeStats}
            selectedTypes={selectedTypes}
            onToggleType={onToggleType}
            onClearTypes={onClearTypes}
            // Status
            statusStats={statusStats}
            selectedStatuses={selectedStatuses}
            onToggleStatus={onToggleStatus}
            onClearStatuses={onClearStatuses}
          />

          {/* Row 3: Bottom utility bar (Item count string + Clear All button) */}
          <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80 flex-wrap gap-2 text-xs">
            <div className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400">
              แสดงผล {displayedCount} / {totalCount} รายการ
            </div>

            <div className="flex items-center gap-2 ml-auto">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors font-bold text-xs cursor-pointer"
                  title="ล้างตัวกรองกลับเป็นค่าเริ่มต้น"
                >
                  <RotateCcw size={12} />
                  <span>ล้างตัวกรอง</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
