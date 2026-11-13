import React from 'react'
import {
  MapPin,
  Layers,
  X,
  Plus,
  RefreshCw,
  Cpu,
  Filter,
} from 'lucide-react'
import SearchInput from '../../components/ui/SearchInput'
import FilterSortPanel from '../../components/ui/FilterSortPanel'
import GoogleSheetSyncButton from '../../components/ui/GoogleSheetSyncButton'

export default function MachinesFilterBar({ logic }) {
  const {
    t,
    canAdd,
    loading,
    load,
    stats,
    typeStats = [],
    search,
    setSearch,
    filterSort,
    setFilterSort,
    FS_COLS,
    displayRows = [],
    data = [],
    openNew,
    toggleLocationFilter,
    activeLocationFilters = [],
    quickStatus = 'ALL',
    setQuickStatus,
    quickType = 'ALL',
    setQuickType,
    toggleTypeFilter,
    hasActiveFilters,
    clearAllFilters,
  } = logic

  const totalCount = data.length
  const displayedCount = displayRows.length
  const isAllZones = activeLocationFilters.length === 0
  const isAllTypes = quickType === 'ALL'

  // Sub-renderers (Clean-Code small focused functions)
  const renderZonePills = () => (
    <div className="flex items-center gap-1.5 text-xs">
      <span className="text-slate-400 dark:text-slate-500 font-bold flex items-center gap-1 shrink-0 text-[11px]">
        <MapPin size={13} className="text-indigo-500" />
        โซน:
      </span>
      <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60 flex-wrap">
        <button
          type="button"
          onClick={() => {
            if (!isAllZones) {
              setFilterSort((prev) => {
                const nextFilters = { ...prev.filters }
                delete nextFilters.Location
                return { ...prev, filters: nextFilters }
              })
            }
          }}
          className={`px-2.5 py-1 rounded-lg text-xs transition-all font-semibold ${
            isAllZones
              ? 'bg-indigo-600 text-white shadow-xs font-bold'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-slate-700/80'
          }`}
        >
          ทุกโซน <span className="text-[10px] opacity-80 font-mono">({totalCount})</span>
        </button>

        {stats.locationStats?.map((loc) => {
          const isActive = activeLocationFilters.includes(loc.name.toLowerCase())
          return (
            <button
              key={loc.name}
              type="button"
              onClick={() => toggleLocationFilter(loc.name)}
              className={`px-2.5 py-1 rounded-lg text-xs transition-all font-semibold flex items-center gap-1 ${
                isActive
                  ? 'bg-indigo-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-slate-700/80'
              }`}
            >
              <span>{`${loc.name} (${loc.count})`}</span>
            </button>
          )
        })}
      </div>
    </div>
  )

  const renderTypePills = () => (
    <div className="flex items-center gap-1.5 text-xs">
      <span className="text-slate-400 dark:text-slate-500 font-bold flex items-center gap-1 shrink-0 text-[11px]">
        <Layers size={13} className="text-blue-500" />
        ประเภท:
      </span>
      <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60 flex-wrap">
        <button
          type="button"
          onClick={() => setQuickType('ALL')}
          className={`px-2.5 py-1 rounded-lg text-xs transition-all font-semibold ${
            isAllTypes
              ? 'bg-blue-600 text-white shadow-xs font-bold'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-slate-700/80'
          }`}
        >
          ทุกประเภท
        </button>

        {typeStats.map((item) => {
          const isActive = quickType.toLowerCase() === item.type.toLowerCase()
          return (
            <button
              key={item.type}
              type="button"
              onClick={() => toggleTypeFilter(item.type)}
              className={`px-2.5 py-1 rounded-lg text-xs transition-all font-semibold flex items-center gap-1 ${
                isActive
                  ? 'bg-blue-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-slate-700/80'
              }`}
            >
              <span>{item.shortLabel}</span>
              <span
                className={`text-[10px] font-mono px-1 rounded ${
                  isActive
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-400 dark:text-slate-400'
                }`}
              >
                ({item.count})
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )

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
                onClick={() => setQuickStatus('ALL')}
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
                onClick={() => setQuickType('ALL')}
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
    <div className="p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md shadow-xs space-y-3">
      {/* Row 1: Search & Primary Action Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-1">
          <div className="flex-1 max-w-sm">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder={t('mc_search_ph') || 'ค้นหาเครื่องจักร...'}
            />
          </div>
          <FilterSortPanel
            cols={FS_COLS}
            value={filterSort}
            onChange={setFilterSort}
          />
        </div>

        <div className="flex items-center gap-2">
          <GoogleSheetSyncButton
            type="machines"
            data={displayRows}
            label={t('sync_sheets') || 'Google Sheets'}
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

      {/* Row 2: Multi-Dimensional Quick Segmented Pills */}
      <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        {renderZonePills()}
        {renderTypePills()}
      </div>

      {/* Row 3: Active Filters & Clear All Strip */}
      {renderActiveTags()}
    </div>
  )
}
