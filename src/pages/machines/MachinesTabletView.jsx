// src/pages/machines/MachinesTabletView.jsx
// Tablet View for Machines: 2-Column Responsive Cards Grid (640px - 1024px)
// Follows ADR-0002

import React from 'react'
import {
  Pencil, Trash2, Cpu, Layers, MapPin,
  CheckCircle2, AlertTriangle, FileText, Image as ImageIcon,
  RefreshCw, ChevronDown, ChevronUp,
} from 'lucide-react'
import { useAutoAnimate } from '@formkit/auto-animate/react'
import MachinesFilterBar from './MachinesFilterBar'
import StatusBadge from '../../components/ui/StatusBadge'
import ImageThumbnail from '../../components/ui/ImageThumbnail'
import { formatMcType, getMachineImageUrl } from './useMachinesLogic'

export default function MachinesTabletView({ logic }) {
  const [parentGrid] = useAutoAnimate()
  const {
    t,
    canEdit,
    canDelete,
    loading,
    stats,
    summary = [],
    showSummary,
    setShowSummary,
    displayRows,
    openEdit,
    del,
    setDetailRec,
    setPdfItem,
    setPreviewImageModal,
    toggleLocationFilter,
    activeLocationFilters,
    quickStatus = 'ALL',
    setQuickStatus,
    clearCategoryFilter,
    toggleStatusFilter,
  } = logic

  return (
    <div className="space-y-4 machines-tablet-view">
      {/* ── 1. COLLAPSIBLE SUMMARY & KPI ACCORDION ─────────── */}
      <div className="card overflow-hidden border border-slate-200 dark:border-slate-800 shadow-2xs">
        <button
          type="button"
          onClick={() => setShowSummary?.((v) => !v)}
          className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer select-none"
          aria-expanded={showSummary}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Layers size={14} className="text-blue-500 shrink-0" />
            <span className="truncate">สรุปภาพรวม & แยกตามประเภท / ขนาด (Type · Diameter · Gauge)</span>
            <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-normal text-slate-400">
              <span className="px-1.5 py-0.2 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 font-bold border border-blue-200 dark:border-blue-800/60">
                {stats?.total ?? 0} เครื่อง
              </span>
              {summary?.length > 0 && (
                <span className="hidden sm:inline">({summary.length} กลุ่ม)</span>
              )}
            </div>
          </div>
          {showSummary ? <ChevronUp size={14} className="shrink-0 text-slate-400" /> : <ChevronDown size={14} className="shrink-0 text-slate-400" />}
        </button>

        {showSummary && (
          <div className="p-3.5 space-y-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 animate-fadeIn">
            {/* Top KPI 4 Cards Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {/* Card 1: All Machines (Interactive) */}
              <button
                type="button"
                onClick={() => (clearCategoryFilter ? clearCategoryFilter('Status') : setQuickStatus('ALL'))}
                className={`card p-2 sm:p-2.5 flex flex-col justify-between text-left transition-all cursor-pointer hover:-translate-y-0.5 ${
                  quickStatus === 'ALL'
                    ? 'border-2 border-blue-500 bg-gradient-to-br from-blue-50/50 to-white dark:from-blue-950/30 dark:to-slate-900 shadow-sm ring-1.5 ring-blue-400/20'
                    : 'border border-slate-200 dark:border-slate-800 hover:border-blue-300'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <div>
                    <div className="text-[9px] sm:text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-tight flex items-center gap-1">
                      <span className={`w-1.5 h-1.5 rounded-full ${quickStatus === 'ALL' ? 'bg-blue-600' : 'bg-slate-400'}`} />
                      ทั้งหมด
                    </div>
                    <div className="text-sm sm:text-base font-black mt-0.5 font-mono leading-tight" style={{ color: 'var(--text-900)' }}>
                      {stats.total} <span className="text-[9px] sm:text-[10px] font-normal text-slate-400">เครื่อง</span>
                    </div>
                  </div>
                  <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-blue-500/10 text-blue-600 flex items-center justify-center font-bold shrink-0">
                    <Cpu size={13} />
                  </div>
                </div>
              </button>

              {/* Card 2: Running Status (Interactive) */}
              <button
                type="button"
                onClick={() => toggleStatusFilter('RUNNING')}
                className={`card p-2 sm:p-2.5 flex flex-col justify-between text-left transition-all cursor-pointer hover:-translate-y-0.5 ${
                  quickStatus === 'RUNNING'
                    ? 'border-2 border-emerald-500 bg-gradient-to-br from-emerald-50/50 to-white dark:from-emerald-950/30 dark:to-slate-900 shadow-sm ring-1.5 ring-emerald-400/20'
                    : 'border border-slate-200 dark:border-slate-800 hover:border-emerald-300'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <div>
                    <div className="text-[9px] sm:text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-tight flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      ปกติ (Running)
                    </div>
                    <div className="text-sm sm:text-base font-black mt-0.5 text-emerald-600 dark:text-emerald-400 font-mono leading-tight">
                      {stats.running} <span className="text-[9px] sm:text-[10px] font-normal text-slate-400">เครื่อง</span>
                    </div>
                  </div>
                  <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center font-bold shrink-0">
                    <CheckCircle2 size={13} />
                  </div>
                </div>
              </button>

              {/* Card 3: Maintenance Status (Interactive) */}
              <button
                type="button"
                onClick={() => toggleStatusFilter('MAINTENANCE')}
                className={`card p-2 sm:p-2.5 flex flex-col justify-between text-left transition-all cursor-pointer hover:-translate-y-0.5 ${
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
                      {stats.maintenance} <span className="text-[9px] sm:text-[10px] font-normal text-slate-400">เครื่อง</span>
                    </div>
                  </div>
                  <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center font-bold shrink-0">
                    <AlertTriangle size={13} />
                  </div>
                </div>
              </button>

              {/* Card 4: Location / Zones */}
              <div className="card p-2 sm:p-2.5 flex flex-col justify-between border border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[9px] sm:text-[10px] font-bold text-slate-500 uppercase tracking-tight">โซน / ตำแหน่ง</div>
                    <div className="text-sm sm:text-base font-black mt-0.5 text-indigo-600 dark:text-indigo-400 font-mono leading-tight">
                      {stats.uniqueLocations} <span className="text-[9px] sm:text-[10px] font-normal text-slate-400">โซน</span>
                    </div>
                  </div>
                  <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-indigo-500/10 text-indigo-600 flex items-center justify-center font-bold shrink-0">
                    <MapPin size={13} />
                  </div>
                </div>

                {/* Dynamic zone breakdown chips: GK1, GK3, GK4 */}
                {stats.locationStats?.length > 0 && (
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

            {/* Spec Breakdown Pills (Type · Diameter · Gauge) */}
            {summary?.length > 0 && (
              <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800/80">
                <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                  แยกตามประเภท / ขนาด (Type · Diameter · Gauge)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {summary.map((g) => (
                    <div
                      key={`${g.Type}|${g.Diameter}|${g.Gauge}`}
                      className="flex items-center justify-between p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs shadow-2xs"
                    >
                      <div className="min-w-0 pr-1 truncate">
                        <span className="font-bold text-slate-800 dark:text-slate-200">{formatMcType(g.Type)}</span>
                        <span className="font-mono text-slate-500 text-[11px] ml-1.5">
                          {g.Diameter || '—'}" · {g.Gauge || '—'}G
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded-md font-mono font-bold text-[11px] bg-blue-500 text-white flex-shrink-0">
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

      {/* ── 2. NEW DEDICATED MACHINES FILTER BAR ───────────────── */}
      <MachinesFilterBar logic={logic} />

      {/* ── 3. 2-COLUMN RESPONSIVE CARDS GRID ─────────────────── */}
      <div ref={parentGrid} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {loading ? (
          <div key="loading-state" className="col-span-full text-center py-16 text-slate-400">
            <RefreshCw size={28} className="animate-spin mx-auto mb-2 opacity-60 text-blue-500" />
            <p className="text-sm font-semibold">{t('loading')}</p>
          </div>
        ) : displayRows.length === 0 ? (
          <div key="empty-state" className="col-span-full card p-12 text-center text-slate-400 border border-dashed border-slate-200 dark:border-slate-800">
            <Cpu size={36} className="mx-auto mb-2 opacity-40" />
            <p className="font-semibold text-slate-600 dark:text-slate-400">{t('no_data')}</p>
          </div>
        ) : (
          displayRows.map((m) => {
            const imageUrl = getMachineImageUrl(m)
            const isRunning = m.Status === 'RUNNING'

            return (
              <div
                key={m.Mc || m.id || m._id}
                onClick={() => setDetailRec(m)}
                className={`card p-3.5 border transition-all duration-200 hover:shadow-md cursor-pointer relative flex flex-col justify-between ${
                  isRunning
                    ? 'border-emerald-500/30 bg-white dark:bg-slate-900/90'
                    : 'border-amber-500/40 bg-amber-50/20 dark:bg-slate-900/90'
                }`}
              >
                <div>
                  {/* Card Header: Mc & Status */}
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
                        {m.Location || '—'}
                      </span>
                      <h3 className="font-mono text-base font-black text-blue-600 dark:text-blue-400 tracking-tight">
                        {m.Mc}
                      </h3>
                    </div>
                    <StatusBadge value={m.Status} />
                  </div>

                  {/* Machine Meta & Thumbnail */}
                  <div className="flex items-start gap-3 my-2">
                    {imageUrl && (
                      <div className="flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                        <ImageThumbnail
                          url={imageUrl}
                          alt={m.Mc}
                          size={46}
                          onClick={() => setPreviewImageModal({ url: imageUrl, title: `เครื่องจักร ${m.Mc}` })}
                        />
                      </div>
                    )}
                    <div className="text-xs space-y-1 flex-1 min-w-0">
                      <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                        <span className="font-bold">{formatMcType(m.Type)}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-500 truncate">{m.Manufacturer || 'ไม่ระบุผู้ผลิต'}</span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 flex-wrap">
                        <span className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                          {m.Diameter ? `${m.Diameter}"` : '—'} · {m.Gauge ? `${m.Gauge}G` : '—'}
                        </span>
                        {m.Needle && <span>เข็ม: {m.Needle}</span>}
                        {m.Feeder && <span>Feeder: {m.Feeder}</span>}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Card Footer: Quick Actions */}
                <div
                  className="pt-2.5 mt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="text-[10px] font-mono text-slate-400">
                    {m.WaterCheck ? `เช็คน้ำ: ${m.WaterCheck}` : (m.Model ? `Model: ${m.Model}` : '')}
                  </span>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setPdfItem(m)}
                      className="p-1.5 rounded-lg text-rose-600 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 transition-colors"
                      title="พิมพ์ PDF"
                    >
                      <FileText size={13} />
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEdit(m)}
                        className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
                        title="แก้ไข"
                      >
                        <Pencil size={13} />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => del(m._id || m.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
                        title="ลบ"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
