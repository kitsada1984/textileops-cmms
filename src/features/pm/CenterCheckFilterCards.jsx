// src/features/pm/CenterCheckFilterCards.jsx
// Multi-Select Filter Cards for Center Checks (Sort, Machine M/C, Type, Inspection Status)
// Mobile: Horizontal Scroll (no-scrollbar), Desktop: Flex Wrap.

import {
  ArrowUpDown,
  Cpu,
  Layers,
  CheckCircle2,
  Disc,
  Target,
  ArrowUp,
  ArrowDown,
} from 'lucide-react'
import { CENTER_CHECK_SORT_OPTIONS } from './useCenterCheckFilters'

export default function CenterCheckFilterCards({
  _isMobile = false,
  totalCount = 0,
  // 1. Sort
  activeSortKey = '',
  activeSortDir = 'asc',
  onToggleSort,
  onSetSortDir,
  // 2. Machine M/C
  mcStats = [],
  selectedMcs = ['ALL'],
  onToggleMc,
  onClearMcs,
  // 3. Type
  typeStats = [],
  selectedTypes = ['ALL'],
  onToggleType,
  onClearTypes,
  // 4. Inspection Status
  statusStats = [],
  selectedStatuses = ['ALL'],
  onToggleStatus,
  onClearStatuses,
}) {
  const isAllMcs = !selectedMcs || selectedMcs.length === 0 || selectedMcs.includes('ALL')
  const isAllTypes = !selectedTypes || selectedTypes.length === 0 || selectedTypes.includes('ALL')
  const isAllStatuses = !selectedStatuses || selectedStatuses.length === 0 || selectedStatuses.includes('ALL')

  const pillRowClass =
    'flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 text-xs select-none'

  const labelClass =
    'text-[11px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap flex items-center gap-1 shrink-0'
  const inactivePillClass =
    'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/90 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-slate-700 font-medium'

  return (
    <div className="space-y-2.5 pt-1">
      {/* ── 1. SORT ROW ── */}
      <div data-testid="center-check-sort-container" className={pillRowClass}>
        <span className={labelClass}>
          <ArrowUpDown size={12} className="text-amber-500" /> จัดเรียง:
        </span>

        <div className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60">
          {CENTER_CHECK_SORT_OPTIONS.map((opt) => {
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
                  <span className="text-[10px] opacity-90">
                    {activeSortDir === 'asc' ? '↑' : '↓'}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Sort Direction Toggle Button */}
        {activeSortKey && (
          <button
            type="button"
            onClick={() => onSetSortDir?.(activeSortDir === 'asc' ? 'desc' : 'asc')}
            className="p-1 px-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs flex items-center gap-1 font-mono cursor-pointer shrink-0"
            title={activeSortDir === 'asc' ? 'เรียงจากน้อยไปมาก (คลิกเพื่อสลับ)' : 'เรียงจากมากไปน้อย (คลิกเพื่อสลับ)'}
          >
            {activeSortDir === 'asc' ? (
              <>
                <ArrowUp size={12} className="text-amber-500" />
                <span className="text-[10px]">น้อย→มาก</span>
              </>
            ) : (
              <>
                <ArrowDown size={12} className="text-amber-500" />
                <span className="text-[10px]">มาก→น้อย</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* ── 2. MACHINE M/C ROW ── */}
      {mcStats.length > 0 && (
        <div data-testid="center-check-mc-filter-row" className={pillRowClass}>
          <span className={labelClass}>
            <Cpu size={12} className="text-blue-500" /> เครื่อง M/C:
          </span>

          {/* "ทั้งหมด" Pill */}
          <button
            type="button"
            onClick={() => onClearMcs?.()}
            className={`px-2.5 py-1 rounded-full text-xs transition-all whitespace-nowrap flex items-center gap-1 cursor-pointer active:scale-95 ${
              isAllMcs
                ? 'bg-blue-600 text-white border border-blue-600 shadow-xs font-bold'
                : inactivePillClass
            }`}
          >
            <span>ทั้งหมด</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                isAllMcs
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
              }`}
            >
              {totalCount}
            </span>
          </button>

          {/* Each M/C Machine Pill */}
          {mcStats.map((item) => {
            const isSelected = !isAllMcs && selectedMcs.includes(item.key)
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onToggleMc?.(item.key)}
                className={`px-2.5 py-1 rounded-full text-xs transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer active:scale-95 border ${
                  isSelected
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs font-bold'
                    : inactivePillClass
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                    isSelected
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {item.count}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* ── 3. TYPE ROW ── */}
      <div data-testid="center-check-type-filter-row" className={pillRowClass}>
        <span className={labelClass}>
          <Layers size={12} className="text-purple-500" /> ประเภท:
        </span>

        {/* "ทั้งหมด" Pill */}
        <button
          type="button"
          onClick={() => onClearTypes?.()}
          className={`px-2.5 py-1 rounded-full text-xs transition-all whitespace-nowrap flex items-center gap-1 cursor-pointer active:scale-95 ${
            isAllTypes
              ? 'bg-purple-600 text-white border border-purple-600 shadow-xs font-bold'
              : inactivePillClass
          }`}
        >
          <span>ทั้งหมด</span>
          <span
            className={`text-[10px] px-1.5 py-0.2 rounded-full ${
              isAllTypes
                ? 'bg-white/20 text-white'
                : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
            }`}
          >
            {totalCount}
          </span>
        </button>

        {/* Each Type Pill */}
        {typeStats.map((item) => {
          const isSelected = !isAllTypes && selectedTypes.includes(item.key)
          const isSingle = item.key === 'Single'
          const activeClass = isSingle
            ? 'bg-blue-600 text-white border-blue-600 shadow-xs font-bold'
            : 'bg-emerald-600 text-white border-emerald-600 shadow-xs font-bold'
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onToggleType?.(item.key)}
              className={`px-2.5 py-1 rounded-full text-xs transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer active:scale-95 border ${
                isSelected ? activeClass : inactivePillClass
              }`}
            >
              {isSingle ? <Disc size={11} /> : <Target size={11} />}
              <span>{item.label}</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  isSelected
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.count}
              </span>
            </button>
          )
        })}
      </div>

      {/* ── 4. INSPECTION STATUS (ผลการตรวจ) ROW ── */}
      <div data-testid="center-check-status-filter-row" className={pillRowClass}>
        <span className={labelClass}>
          <CheckCircle2 size={12} className="text-emerald-500" /> ผลการตรวจ:
        </span>

        {/* "ทั้งหมด" Pill */}
        <button
          type="button"
          onClick={() => onClearStatuses?.()}
          className={`px-2.5 py-1 rounded-full text-xs transition-all whitespace-nowrap flex items-center gap-1 cursor-pointer active:scale-95 ${
            isAllStatuses
              ? 'bg-teal-600 text-white border border-teal-600 shadow-xs font-bold'
              : inactivePillClass
          }`}
        >
          <span>ทั้งหมด</span>
          <span
            className={`text-[10px] px-1.5 py-0.2 rounded-full ${
              isAllStatuses
                ? 'bg-white/20 text-white'
                : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
            }`}
          >
            {totalCount}
          </span>
        </button>

        {/* Each Status Pill */}
        {statusStats.map((item) => {
          const isSelected = !isAllStatuses && selectedStatuses.includes(item.key)
          const isPass = item.key === 'ผ่าน'
          const activeClass = isPass
            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs font-bold'
            : 'bg-rose-600 text-white border-rose-600 shadow-xs font-bold'
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onToggleStatus?.(item.key)}
              className={`px-2.5 py-1 rounded-full text-xs transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer active:scale-95 border ${
                isSelected ? activeClass : inactivePillClass
              }`}
            >
              <span>{isPass ? '✅ ผ่านเกณฑ์' : '❌ ไม่ผ่านเกณฑ์'}</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  isSelected
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.count}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
