// src/pages/machines/MachinesDesktopView.jsx
// Desktop View for Machines: Full High-Density Data Table (> 1024px)
// Follows ADR-0002

import React from 'react'
import {
  Pencil, Trash2, Cpu, Layers, MapPin,
  CheckCircle2, AlertTriangle, ChevronDown, ChevronUp, FileText, Printer,
  RefreshCw,
} from 'lucide-react'
import MachinesFilterBar from './MachinesFilterBar'
import { formatMcType } from './useMachinesLogic'

export default function MachinesDesktopView({ logic }) {
  const {
    t,
    canEdit,
    canDelete,
    loading,
    stats,
    summary,
    showSummary,
    setShowSummary,
    displayRows,
    cols,
    openEdit,
    del,
    setDetailRec,
    setPdfItem,
    toggleLocationFilter,
    activeLocationFilters,
    quickStatus = 'ALL',
    setQuickStatus,
    clearCategoryFilter,
    toggleStatusFilter,
  } = logic

  return (
    <div className="space-y-5 machines-desktop-view">
      {/* ── 1. COLLAPSIBLE SUMMARY & KPI ACCORDION ─────────── */}
      <div className="card overflow-hidden border border-slate-200 dark:border-slate-800 shadow-2xs">
        <button
          type="button"
          onClick={() => setShowSummary((v) => !v)}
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
                      เครื่องจักรทั้งหมด
                    </div>
                    <div className="text-sm sm:text-base font-black mt-0.5 font-mono leading-tight" style={{ color: 'var(--text-900)' }}>
                      {stats.total} <span className="text-[9px] sm:text-[10px] font-normal text-slate-400">เครื่อง</span>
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
                      สถานะปกติ (Running)
                    </div>
                    <div className="text-sm sm:text-base font-black mt-0.5 text-emerald-600 dark:text-emerald-400 font-mono leading-tight">
                      {stats.running} <span className="text-[9px] sm:text-[10px] font-normal text-slate-400">เครื่อง</span>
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
                <div className="mt-1.5 pt-1 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[9px] text-slate-400 leading-tight">
                  <span>{quickStatus === 'MAINTENANCE' ? '✓ เครื่องหยุดซ่อม' : 'แตะเพื่อกรอง'}</span>
                  <span className="text-[8.5px] bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300 px-1 py-0.2 rounded font-mono font-bold">
                    {stats.maintenance > 0 ? `${stats.maintenance} เครื่อง` : '0% ขัดข้อง'}
                  </span>
                </div>
              </button>

              {/* Card 4: Location / Zones */}
              <div className="card p-2 sm:p-2.5 flex flex-col justify-between border border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[9px] sm:text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-tight">โซน / ตำแหน่ง</div>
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
                              ? 'bg-indigo-600 text-white shadow-xs ring-1.5 ring-indigo-400 dark:ring-indigo-500'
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
            {summary.length > 0 && (
              <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800/80">
                <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                  แยกตามประเภท / ขนาด (Type · Diameter · Gauge)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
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

      {/* ── 4. FULL DATA TABLE ───────────────────────────────── */}
      <div className="card overflow-hidden border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="overflow-x-auto">
          <table className="table w-full text-xs">
            <thead>
              <tr className="bg-slate-50/90 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-bold uppercase tracking-wider text-[11px]">
                {cols.map((c) => (
                  <th key={c.key} className="py-3 px-3 text-left whitespace-nowrap">
                    {c.label}
                  </th>
                ))}
                <th className="py-3 px-3 text-center w-24">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {loading && (
                <tr>
                  <td colSpan={cols.length + 1} className="text-center py-12 text-slate-400">
                    <RefreshCw size={24} className="animate-spin mx-auto mb-2 opacity-50" />
                    <span>{t('loading')}</span>
                  </td>
                </tr>
              )}
              {!loading && displayRows.map((m, i) => (
                <tr
                  key={m._id || m.id || i}
                  onClick={() => setDetailRec(m)}
                  className="hover:bg-blue-50/40 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                >
                  {cols.map((c) => (
                    <td key={c.key} className="py-2.5 px-3 whitespace-nowrap">
                      {c.render(m, i)}
                    </td>
                  ))}
                  <td onClick={(e) => e.stopPropagation()} className="py-2.5 px-3 text-center whitespace-nowrap">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPdfItem(m)}
                        className="p-1.5 rounded-lg text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 dark:text-rose-400 transition-all border border-rose-200 dark:border-rose-800/60"
                        title="ดูเอกสาร PDF และพิมพ์"
                        aria-label="ดูเอกสาร PDF และพิมพ์"
                      >
                        <FileText size={13} />
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEdit(m)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
                          title="แก้ไขข้อมูลเครื่องจักร"
                          aria-label="แก้ไขข้อมูลเครื่องจักร"
                        >
                          <Pencil size={13} />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => del(m._id || m.id)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
                          title="ลบข้อมูล"
                          aria-label="ลบข้อมูล"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && !displayRows.length && (
                <tr>
                  <td colSpan={cols.length + 1} className="text-center py-12 text-slate-400">
                    <Cpu size={32} className="mx-auto mb-2 opacity-40 text-slate-400" />
                    <p className="font-semibold text-slate-600 dark:text-slate-400">{t('no_data')}</p>
                    <p className="text-[11px] mt-0.5 text-slate-400">กดปุ่ม "+ เพิ่มเครื่องจักร" เพื่อเริ่มต้นบันทึก</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
