import { useState, useCallback } from 'react'
import {
  X,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import SearchInput from '../../components/ui/SearchInput'
import MachinesFilterCards from './MachinesFilterCards'
import GoogleSheetSyncButton from '../../components/ui/GoogleSheetSyncButton'

export default function MachinesFilterBar({ logic }) {
  const {
    t,
    canAdd,
    loading,
    load,
    search,
    setSearch,
    filterSort,
    setFilterSort,
    FS_COLS,
    cols = [],
    displayRows = [],
    data = [],
    openNew,
    toggleLocationFilter,
    activeLocationFilters = [],
    quickStatus = 'ALL',
    setQuickStatus,
    quickType = 'ALL',
    setQuickType,
    clearCategoryFilter,
    getMachineImageUrl,
    stripMachineMeta,
    hasActiveFilters,
    clearAllFilters,
  } = logic

  const [isFilterOpen, setIsFilterOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('machines_filter_open')
      return saved !== null ? JSON.parse(saved) : false
    } catch {
      return false
    }
  })

  const toggleFilter = useCallback(() => {
    setIsFilterOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem('machines_filter_open', JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }, [])

  const totalCount = data.length
  const displayedCount = displayRows.length

  const renderActiveTags = () => {
    if (!hasActiveFilters) return null

    return (
      <div className="pt-2.5 border-t border-slate-200/60 dark:border-slate-800 flex items-center justify-between gap-3 text-xs flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-slate-500 dark:text-slate-400 font-semibold text-[11px]">
            ตัวกรองที่เลือก:
          </span>

          {/* Search Term */}
          {search?.trim() && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-200/70 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700">
              ค้นหา: "{search.trim()}"
              <button
                type="button"
                onClick={() => setSearch('')}
                className="hover:text-rose-600 font-black ml-0.5"
                title="ยกเลิกตัวกรองคำค้นหา"
              >
                <X size={12} />
              </button>
            </span>
          )}

          {/* Quick Status Tag */}
          {quickStatus !== 'ALL' && (
            <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
              quickStatus === 'RUNNING'
                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
            }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${quickStatus === 'RUNNING' ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              สถานะ: {quickStatus === 'RUNNING' ? 'ปกติ (Running)' : 'ซ่อมบำรุง/หยุด'}
              <button
                type="button"
                onClick={() => {
                  setQuickStatus('ALL')
                  clearCategoryFilter?.('Status')
                }}
                className="hover:text-rose-600 font-black ml-0.5"
                title="ล้างตัวกรองสถานะ"
              >
                <X size={12} />
              </button>
            </span>
          )}

          {/* Zone Tags */}
          {activeLocationFilters.map((loc) => (
            <span
              key={loc}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800"
            >
              📍 โซน: {loc.toUpperCase()}
              <button
                type="button"
                onClick={() => toggleLocationFilter(loc)}
                className="hover:text-rose-600 font-black ml-0.5"
                title={`ยกเลิกกรองโซน ${loc}`}
              >
                <X size={12} />
              </button>
            </span>
          ))}

          {/* Type Tag */}
          {quickType !== 'ALL' && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
              🧶 ประเภท: {quickType}
              <button
                type="button"
                onClick={() => {
                  setQuickType('ALL')
                  clearCategoryFilter?.('Type')
                }}
                className="hover:text-rose-600 font-black ml-0.5"
                title="ยกเลิกกรองประเภทเครื่อง"
              >
                <X size={12} />
              </button>
            </span>
          )}

          {/* Advanced Column Filters */}
          {Object.entries(filterSort.filters || {}).map(([key, val]) => {
            if (key === 'Location' || !val || (Array.isArray(val) && val.length === 0)) return null
            const col = FS_COLS.find((c) => c.key === key)
            const label = col?.label || key
            const valDisplay = Array.isArray(val) ? val.join(', ') : String(val)
            return (
              <span
                key={key}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
              >
                {label}: {valDisplay}
                <button
                  type="button"
                  onClick={() => {
                    setFilterSort((prev) => {
                      const next = { ...prev.filters }
                      delete next[key]
                      return { ...prev, filters: next }
                    })
                  }}
                  className="hover:text-rose-600 font-black ml-0.5"
                >
                  <X size={12} />
                </button>
              </span>
            )
          })}

          {/* Result Indicator */}
          <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 rounded-md">
            แสดง <strong className="text-blue-600 dark:text-blue-400 font-mono text-xs">{displayedCount}</strong> จาก {totalCount} เครื่อง
            {totalCount > 0 && (
              <span className="text-slate-400 font-normal ml-1">
                ({Math.round((displayedCount / totalCount) * 100)}%)
              </span>
            )}
          </span>
        </div>

        {/* 1-Click Clear All Filters Button */}
        <button
          type="button"
          onClick={clearAllFilters}
          className="px-2.5 py-1 rounded-lg text-xs font-bold text-rose-600 dark:text-rose-400 hover:text-rose-700 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/40 border border-rose-200 dark:border-rose-800 flex items-center gap-1 transition-all active:scale-95 shrink-0"
        >
          <X size={13} strokeWidth={2.5} />
          <span>ล้างตัวกรองทั้งหมด</span>
        </button>
      </div>
    )
  }

  return (
    <div
      data-testid="machines-filter-bar-card"
      className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md shadow-xs overflow-hidden transition-all"
    >
      {/* Accordion Header Bar (Collapsible in PC & Tablet) */}
      <div className="flex items-center justify-between px-3.5 py-2.5 cursor-pointer select-none bg-slate-50/50 dark:bg-slate-800/40">
        <button
          type="button"
          onClick={toggleFilter}
          className="flex items-center gap-2 text-left cursor-pointer group select-none flex-1 min-w-0"
          title={isFilterOpen ? 'คลิกเพื่อพับเก็บ' : 'คลิกเพื่อขยายตัวกรองและค้นหา'}
          aria-expanded={isFilterOpen}
        >
          <SlidersHorizontal size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="font-bold text-xs text-slate-800 dark:text-slate-100 truncate">
            ค้นหา & ตัวกรอง
          </span>

          {/* Active / Total Count Badge */}
          {hasActiveFilters ? (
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

      {/* Collapsible Content (Visible when isFilterOpen is true) */}
      {isFilterOpen && (
        <div
          data-testid="machines-filter-bar-content"
          className="p-3.5 pt-3 border-t border-slate-200/60 dark:border-slate-800/60 space-y-3"
        >
          {/* Row 1: Search & Primary Action Controls */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-1">
              <div className="flex-1 max-w-md">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder={t('mc_search_ph') || 'ค้นหาเครื่องจักร...'}
                  className="w-full"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <GoogleSheetSyncButton
                sheetName="เครื่องจักร"
                columns={cols}
                rows={displayRows}
                totalCount={data.length}
                valueGetters={
                  getMachineImageUrl
                    ? {
                        ImageUrl: getMachineImageUrl,
                        Remark: (row) => (stripMachineMeta ? stripMachineMeta(row.Remark) : row.Remark),
                      }
                    : undefined
                }
              />
              <button
                type="button"
                onClick={load}
                disabled={loading}
                className="btn-outline p-2"
                title="รีเฟรชข้อมูล"
                aria-label="รีเฟรชข้อมูล"
              >
                <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              </button>
              {canAdd && (
                <button
                  type="button"
                  onClick={openNew}
                  className="btn-primary flex items-center gap-1.5 text-xs font-semibold px-3 py-2"
                >
                  <Plus size={15} />
                  <span>{t('mc_btn_add')}</span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Multi-Dimensional Multi-Select Filter Cards */}
          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800">
            <MachinesFilterCards logic={logic} isMobile={false} />
          </div>

          {/* Row 3: Active Filters & Clear All Strip */}
          {renderActiveTags()}
        </div>
      )}
    </div>
  )
}
