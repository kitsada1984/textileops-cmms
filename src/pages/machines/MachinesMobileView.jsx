// src/pages/machines/MachinesMobileView.jsx
// Modern Industrial Mobile View for Machines (< 640px)
// Follows ADR-0002 & TextileOps Mobile Ergonomics Standards

import React, { useState } from 'react'
import {
  Plus,
  Pencil,
  Trash2,
  RefreshCw,
  Cpu,
  MapPin,
  FileText,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  Layers,
  X,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react'
import { useAutoAnimate } from '@formkit/auto-animate/react'
import SearchInput from '../../components/ui/SearchInput'
import MachinesFilterCards from './MachinesFilterCards'
import StatusBadge from '../../components/ui/StatusBadge'
import ImageThumbnail from '../../components/ui/ImageThumbnail'
import { formatMcType, getMachineImageUrl } from './useMachinesLogic'

// Shared fixed dimensions so PDF, Edit, and Delete buttons match in height and width
const CARD_ACTION_BTN_CLASS =
  'w-16 h-9 rounded-xl border active:scale-95 transition-all flex items-center justify-center gap-1 text-[11px] font-bold shadow-2xs shrink-0'

export default function MachinesMobileView({ logic }) {
  const [parentList] = useAutoAnimate()
  const [isFilterOpen, setIsFilterOpen] = useState(false)
  const {
    t,
    canAdd,
    canEdit,
    canDelete,
    loading,
    load,
    stats,
    summary,
    showSummary,
    setShowSummary,
    search,
    setSearch,
    filterSort,
    setFilterSort,
    FS_COLS,
    displayRows,
    openNew,
    openEdit,
    del,
    setDetailRec,
    setPdfItem,
    setPreviewImageModal,
    toggleLocationFilter,
    activeLocationFilters,
    quickStatus = 'ALL',
    setQuickStatus,
    toggleStatusFilter,
    clearCategoryFilter,
    quickType = 'ALL',
    toggleTypeFilter,
    typeStats = [],
    hasActiveFilters,
    clearAllFilters,
  } = logic

  return (
    <div className="space-y-3 pb-28 machines-mobile-view select-none">
      {/* ── 1. COLLAPSIBLE SUMMARY & KPI ACCORDION ─────────── */}
      <div className="card overflow-hidden border border-slate-200 dark:border-slate-800 shadow-2xs">
        <button
          type="button"
          onClick={() => setShowSummary?.((v) => !v)}
          className="w-full px-3.5 py-2 flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer select-none"
          aria-expanded={showSummary}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Layers size={14} className="text-blue-500 shrink-0" />
            <span className="truncate">สรุปภาพรวม & แยกตามประเภท (Type · Dia · Gauge)</span>
            <div className="flex items-center gap-1.5 shrink-0 text-[10px] font-normal text-slate-400">
              <span className="px-1.5 py-0.2 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 font-bold border border-blue-200 dark:border-blue-800/60">
                {stats?.total ?? 0} เครื่อง
              </span>
              {summary?.length > 0 && (
                <span className="hidden xs:inline">({summary.length} กลุ่ม)</span>
              )}
            </div>
          </div>
          {showSummary ? <ChevronUp size={14} className="shrink-0 text-slate-400" /> : <ChevronDown size={14} className="shrink-0 text-slate-400" />}
        </button>

        {showSummary && (
          <div className="p-2.5 space-y-2.5 border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-900/50 animate-fadeIn">
            {/* Top KPI 4 Cards */}
            <div className="grid grid-cols-2 gap-2">
              {/* Card 1: All Machines (Interactive) */}
              <button
                type="button"
                onClick={() => {
                  setQuickStatus('ALL')
                  clearCategoryFilter?.('Status')
                }}
                className={`card p-2 sm:p-2.5 flex flex-col justify-between text-left transition-all cursor-pointer hover:-translate-y-0.5 active:scale-[0.98] ${
                  quickStatus === 'ALL'
                    ? 'border-2 border-blue-500 bg-gradient-to-br from-blue-50/50 to-white dark:from-blue-950/30 dark:to-slate-900 shadow-sm ring-1.5 ring-blue-400/20'
                    : 'border border-slate-200 dark:border-slate-800 hover:border-blue-300'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <div>
                    <div className="text-[9px] sm:text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-tight flex items-center gap-1">
                      <span className={`w-1.5 h-1.5 rounded-full ${quickStatus === 'ALL' ? 'bg-blue-600' : 'bg-slate-400'}`} />
                      เครื่องจักรทั้งหมด
                    </div>
                    <div className="text-sm sm:text-base font-black mt-0.5 text-slate-900 dark:text-slate-100 font-mono leading-tight">
                      {stats?.total ?? 0} <span className="text-[9px] sm:text-[10px] font-normal text-slate-400">เครื่อง</span>
                    </div>
                  </div>
                  <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-blue-500/10 text-blue-600 flex items-center justify-center font-bold shrink-0">
                    <Cpu size={13} />
                  </div>
                </div>
                <div className="mt-1.5 pt-1 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[9px] text-slate-400 leading-tight">
                  <span>{quickStatus === 'ALL' ? '✓ แสดงทั้งหมด' : 'แตะเพื่อดูทั้งหมด'}</span>
                  <span className="text-[9px] font-mono font-bold text-blue-600 dark:text-blue-400">100%</span>
                </div>
              </button>

              {/* Card 2: Running Status (Interactive) */}
              <button
                type="button"
                onClick={() => toggleStatusFilter?.('RUNNING')}
                className={`card p-2 sm:p-2.5 flex flex-col justify-between text-left transition-all cursor-pointer hover:-translate-y-0.5 active:scale-[0.98] ${
                  quickStatus === 'RUNNING'
                    ? 'border-2 border-emerald-500 bg-gradient-to-br from-emerald-50/50 to-white dark:from-emerald-950/30 dark:to-slate-900 shadow-sm ring-1.5 ring-emerald-400/20'
                    : 'border border-slate-200 dark:border-slate-800 hover:border-emerald-300'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <div>
                    <div className="text-[9px] sm:text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-tight flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      สถานะปกติ (Running)
                    </div>
                    <div className="text-sm sm:text-base font-black mt-0.5 text-emerald-600 dark:text-emerald-400 font-mono leading-tight">
                      {stats?.running ?? 0} <span className="text-[9px] sm:text-[10px] font-normal text-slate-400">เครื่อง</span>
                    </div>
                  </div>
                  <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center font-bold shrink-0">
                    <CheckCircle2 size={13} />
                  </div>
                </div>
                <div className="mt-1.5 pt-1 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[9px] text-slate-400 leading-tight">
                  <span>{quickStatus === 'RUNNING' ? '✓ เครื่องปกติ' : 'แตะเพื่อกรอง'}</span>
                  <span className="text-[8.5px] bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 px-1 py-0.2 rounded font-mono font-bold">
                    พร้อมใช้งาน
                  </span>
                </div>
              </button>

              {/* Card 3: Maintenance Status (Interactive) */}
              <button
                type="button"
                onClick={() => toggleStatusFilter?.('MAINTENANCE')}
                className={`card p-2 sm:p-2.5 flex flex-col justify-between text-left transition-all cursor-pointer hover:-translate-y-0.5 active:scale-[0.98] ${
                  quickStatus === 'MAINTENANCE'
                    ? 'border-2 border-amber-500 bg-gradient-to-br from-amber-50/50 to-white dark:from-amber-950/30 dark:to-slate-900 shadow-sm ring-1.5 ring-amber-400/20'
                    : 'border border-slate-200 dark:border-slate-800 hover:border-amber-300'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <div>
                    <div className="text-[9px] sm:text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-tight flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                      ซ่อมบำรุง / หยุด
                    </div>
                    <div className="text-sm sm:text-base font-black mt-0.5 text-amber-600 dark:text-amber-400 font-mono leading-tight">
                      {stats?.maintenance ?? 0} <span className="text-[9px] sm:text-[10px] font-normal text-slate-400">เครื่อง</span>
                    </div>
                  </div>
                  <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center font-bold shrink-0">
                    <AlertTriangle size={13} />
                  </div>
                </div>
                <div className="mt-1.5 pt-1 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[9px] text-slate-400 leading-tight">
                  <span>{quickStatus === 'MAINTENANCE' ? '✓ เครื่องหยุดซ่อม' : 'แตะเพื่อกรอง'}</span>
                  <span className="text-[8.5px] bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300 px-1 py-0.2 rounded font-mono font-bold">
                    {stats?.maintenance > 0 ? `${stats.maintenance} เครื่อง` : '0% ขัดข้อง'}
                  </span>
                </div>
              </button>

              {/* Card 4: Location / Zones */}
              <div className="card p-2 sm:p-2.5 flex flex-col justify-between border border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[9px] sm:text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-tight">โซน / ตำแหน่ง</div>
                    <div className="text-sm sm:text-base font-black mt-0.5 text-indigo-600 dark:text-indigo-400 font-mono leading-tight">
                      {stats?.uniqueLocations ?? 0} <span className="text-[9px] sm:text-[10px] font-normal text-slate-400">โซน</span>
                    </div>
                  </div>
                  <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-indigo-500/10 text-indigo-600 flex items-center justify-center font-bold shrink-0">
                    <MapPin size={13} />
                  </div>
                </div>

                {/* Dynamic zone breakdown chips: GK1, GK3, GK4 */}
                {stats?.locationStats?.length > 0 && (
                  <div className="mt-1.5 pt-1 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center gap-1">
                    {stats.locationStats.map((loc) => {
                      const isActive = activeLocationFilters?.includes(loc.name.toLowerCase())
                      return (
                        <button
                          key={loc.name}
                          type="button"
                          onClick={() => toggleLocationFilter(loc.name)}
                          title={`กรองเครื่องจักรโซน ${loc.name} (${loc.count} เครื่อง) - คลิกเพื่อสลับ`}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[9px] font-bold transition-all active:scale-95 cursor-pointer ${
                            isActive
                              ? 'bg-indigo-600 text-white shadow-xs ring-1.5 ring-indigo-400'
                              : 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200/80 dark:border-indigo-800/60'
                          }`}
                        >
                          <span>{loc.name}</span>
                          <span
                            className={`text-[8.5px] font-mono px-1 rounded ${
                              isActive
                                ? 'bg-indigo-700 text-white'
                                : 'bg-indigo-200/60 dark:bg-indigo-900/80 text-indigo-900 dark:text-indigo-200'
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
            </div>

            {/* Spec Breakdown (Type · Diameter · Gauge) */}
            {summary?.length > 0 && (
              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
                <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 mb-1.5 flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                  แยกตามประเภท / ขนาด ({summary.length} กลุ่ม)
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {summary.map((g) => (
                    <div
                      key={`${g.Type}|${g.Diameter}|${g.Gauge}`}
                      className="flex items-center justify-between p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-2xs text-[11px]"
                    >
                      <div className="min-w-0 pr-1 truncate">
                        <span className="font-bold text-slate-800 dark:text-slate-200">{formatMcType(g.Type)}</span>
                        <span className="font-mono text-slate-500 text-[10px] ml-1">
                          {g.Diameter || '—'}" · {g.Gauge || '—'}G
                        </span>
                      </div>
                      <span className="px-1.5 py-0.2 rounded-md font-mono font-bold text-[10px] bg-blue-500 text-white shrink-0">
                        {g.count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── UNIFIED COLLAPSIBLE SEARCH & FILTER CARD (ADR 0002 / ADR 0017) ── */}
      <div className="sticky top-0 z-20 -mx-3 px-3 py-1 bg-slate-50/95 dark:bg-slate-950/95 backdrop-blur-xl border-b border-slate-200/80 dark:border-slate-800/80 transition-colors">
        <div className="rounded-2xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800/90 shadow-xs overflow-hidden transition-all">
          {/* Card Accordion Header */}
          <div className="flex items-center justify-between px-3.5 py-2 cursor-pointer select-none">
            <button
              type="button"
              onClick={() => setIsFilterOpen((prev) => !prev)}
              className="flex items-center gap-2 text-left cursor-pointer group select-none flex-1 min-w-0"
              title={isFilterOpen ? 'คลิกเพื่อพับเก็บ' : 'คลิกเพื่อขยายตัวกรองและค้นหา'}
              aria-expanded={isFilterOpen}
            >
              <SlidersHorizontal size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="font-bold text-xs text-slate-800 dark:text-slate-100 truncate">
                ค้นหา & ตัวกรอง
              </span>
              {hasActiveFilters ? (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shrink-0">
                  กำลังกรอง ({displayRows.length}/{stats.total})
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono text-slate-500 bg-slate-100 dark:bg-slate-800 shrink-0">
                  {stats.total} เครื่อง
                </span>
              )}
              <div className="text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors ml-auto pr-1">
                {isFilterOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </div>
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  clearAllFilters()
                }}
                className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 flex items-center gap-1 transition-colors px-2 py-0.5 rounded-md hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0 ml-1"
                title="ล้างตัวกรองทั้งหมด"
              >
                <X size={11} />
                <span>ล้าง</span>
              </button>
            )}
          </div>

          {/* Collapsible Content */}
          {isFilterOpen && (
            <div
              data-testid="machines-mobile-filter-content"
              className="px-3 pb-3 pt-1 border-t border-slate-200/60 dark:border-slate-800/60 space-y-2 animate-fadeIn"
            >
              {/* Row 1: Search input (full width) + Refresh button */}
              <div className="flex items-center gap-2 pt-0.5">
                <div className="flex-1 min-w-0">
                  <SearchInput
                    value={search}
                    onChange={setSearch}
                    placeholder={t('mc_search_ph') || 'ค้นหาเครื่องจักร...'}
                    className="w-full"
                  />
                </div>
                <button
                  type="button"
                  onClick={load}
                  disabled={loading}
                  className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-slate-500 active:scale-90 transition-transform flex-shrink-0 min-w-[40px] min-h-[40px] flex items-center justify-center shadow-2xs"
                  title="รีเฟรชข้อมูล"
                  aria-label="รีเฟรชข้อมูล"
                >
                  <RefreshCw size={15} className={loading ? 'animate-spin text-blue-500' : ''} />
                </button>
              </div>

              {/* Multi-Select Cards for All 7 Filter Topics & Sort */}
              <MachinesFilterCards logic={logic} isMobile={true} />

              {/* Active Filter Notice & Reset */}
              {hasActiveFilters && (
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-blue-50/60 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-900/60 text-[11px]">
                  <span className="text-blue-800 dark:text-blue-300 font-semibold truncate">
                    แสดง {displayRows.length} จาก {stats.total} เครื่อง
                  </span>
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="text-rose-600 dark:text-rose-400 font-bold hover:underline shrink-0 ml-2"
                  >
                    ล้างตัวกรอง
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── 3. CARD LIST FEED ─────────────────────────────────── */}
      <div ref={parentList} className="space-y-3">
        {loading ? (
          <div key="loading-state" className="text-center py-20 text-slate-400">
            <RefreshCw size={30} className="animate-spin mx-auto mb-2 opacity-60 text-blue-500" />
            <p className="text-xs font-semibold">{t('loading')}</p>
          </div>
        ) : displayRows.length === 0 ? (
          <div key="empty-state" className="rounded-2xl p-10 text-center text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 bg-white/40 dark:bg-slate-900/40 space-y-3">
            <Cpu size={36} className="mx-auto opacity-40 text-slate-400" />
            <p className="font-semibold text-xs text-slate-600 dark:text-slate-300">
              {quickStatus !== 'ALL' || search
                ? 'ไม่พบข้อมูลเครื่องจักรที่ตรงกับเงื่อนไข'
                : t('no_data')}
            </p>
            {(hasActiveFilters || quickStatus !== 'ALL' || search) && (
              <button
                type="button"
                onClick={() => {
                  if (clearAllFilters) clearAllFilters()
                  else {
                    setQuickStatus('ALL')
                    setSearch('')
                  }
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold active:scale-95 transition-transform"
              >
                <X size={13} />
                <span>ล้างตัวกรองทั้งหมด</span>
              </button>
            )}
          </div>
        ) : (
          displayRows.map((m) => {
            const imageUrl = getMachineImageUrl(m)
            const isRunning = m.Status === 'RUNNING'
            const isMaintenance = m.Status === 'MAINTENANCE'

            return (
              <div
                key={m.Mc || m.id || m._id}
                onClick={() => setDetailRec(m)}
                className={`rounded-2xl border transition-all active:scale-[0.98] cursor-pointer shadow-xs bg-white dark:bg-slate-900 overflow-hidden ${
                  isRunning
                    ? 'border-l-4 border-l-emerald-500 border-slate-200/90 dark:border-slate-800'
                    : isMaintenance
                      ? 'border-l-4 border-l-amber-500 border-amber-200/80 dark:border-amber-900/50 bg-amber-50/20'
                      : 'border-l-4 border-l-rose-500 border-rose-200/80 dark:border-rose-900/50 bg-rose-50/20'
                }`}
              >
                {/* Top Section: Mc Code, Location & Status */}
                <div className="p-3.5 pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-base font-black text-blue-600 dark:text-blue-400 tracking-tight bg-blue-50 dark:bg-blue-950/60 px-2.5 py-0.5 rounded-lg border border-blue-200/50 dark:border-blue-800/50">
                        {m.Mc}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold flex-shrink-0">
                        <MapPin size={11} className="text-slate-400" />
                        {m.Location || '—'}
                      </span>
                    </div>
                    <div className="flex-shrink-0">
                      <StatusBadge value={m.Status} />
                    </div>
                  </div>

                  {/* Middle Section: Thumbnail + Specs Matrix */}
                  <div className="flex items-start gap-3 my-2.5">
                    {imageUrl ? (
                      <div
                        className="flex-shrink-0 pt-0.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <ImageThumbnail
                          url={imageUrl}
                          alt={m.Mc}
                          size={52}
                          onClick={() =>
                            setPreviewImageModal({
                              url: imageUrl,
                              title: `เครื่องจักร ${m.Mc}`,
                            })
                          }
                        />
                      </div>
                    ) : (
                      <div className="w-[52px] h-[52px] rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center flex-shrink-0 text-slate-400">
                        <Cpu size={22} className="opacity-40" />
                      </div>
                    )}

                    <div className="flex-1 min-w-0 text-xs space-y-1.5">
                      <div className="flex items-center gap-1.5 text-slate-800 dark:text-slate-200 font-bold">
                        <span>{formatMcType(m.Type)}</span>
                        <span className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="text-slate-600 dark:text-slate-400 font-medium truncate">
                          {m.Manufacturer || '—'}
                        </span>
                      </div>

                      {/* Specs Tags Matrix */}
                      <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                        <span className="font-mono bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 px-2 py-0.5 rounded-md font-bold border border-blue-200/40 dark:border-blue-800/40">
                          {m.Diameter ? `${m.Diameter}"` : '—'} · {m.Gauge ? `${m.Gauge}G` : '—'}
                        </span>
                        {m.Needle && (
                          <span className="font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 px-1.5 py-0.5 rounded-md">
                            เข็ม: {m.Needle}
                          </span>
                        )}
                        {m.Feeder && (
                          <span className="font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 px-1.5 py-0.5 rounded-md">
                            Feeder: {m.Feeder}
                          </span>
                        )}
                        {m.WaterCheck && (
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            น้ำ: {m.WaterCheck}
                          </span>
                        )}
                      </div>
                    </div>

                    <ChevronRight size={18} className="text-slate-300 dark:text-slate-600 self-center flex-shrink-0" />
                  </div>
                </div>

                {/* Bottom Section: Serial & Action Buttons */}
                <div
                  className="px-3.5 py-2 bg-slate-50/60 dark:bg-slate-900/60 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="text-[11px] font-mono text-slate-400 truncate min-w-0 flex-1">
                    {m.Serial_NEW ? `SN: ${m.Serial_NEW}` : m.Serial_OLD ? `SN: ${m.Serial_OLD}` : '—'}
                  </span>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {/* Print PDF Button */}
                    <button
                      type="button"
                      onClick={() => setPdfItem(m)}
                      className={`${CARD_ACTION_BTN_CLASS} text-rose-600 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 border-rose-200/50 dark:border-rose-900/40`}
                      title="พิมพ์ PDF"
                    >
                      <FileText size={14} />
                      <span>PDF</span>
                    </button>

                    {/* Edit Button */}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEdit(m)}
                        className={`${CARD_ACTION_BTN_CLASS} text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-700 border-slate-200/60 dark:border-slate-700/60`}
                        title="แก้ไข"
                      >
                        <Pencil size={14} />
                        <span>แก้ไข</span>
                      </button>
                    )}

                    {/* Delete Button */}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => del(m._id || m.id)}
                        className={`${CARD_ACTION_BTN_CLASS} text-slate-500 dark:text-slate-300 hover:text-rose-600 bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 border-slate-200/60 dark:border-slate-700/60`}
                        title="ลบ"
                      >
                        <Trash2 size={14} />
                        <span>ลบ</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* ── 4. MODERN FLOATING ACTION BUTTON (FAB) ──────────────── */}
      {canAdd && (
        <button
          type="button"
          onClick={openNew}
          className="fixed bottom-24 right-4 z-40 w-14 h-14 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-xl shadow-blue-500/35 flex items-center justify-center active:scale-90 transition-all focus:outline-none focus:ring-4 focus:ring-blue-500/30"
          title="เพิ่มเครื่องจักรใหม่"
          aria-label="เพิ่มเครื่องจักรใหม่"
        >
          <Plus size={28} strokeWidth={2.5} />
        </button>
      )}
    </div>
  )
}
