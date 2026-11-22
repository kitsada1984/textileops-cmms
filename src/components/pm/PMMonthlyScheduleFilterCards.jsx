// src/components/pm/PMMonthlyScheduleFilterCards.jsx
// Multi-Select Filter Cards for PM Monthly Schedule View (Sort, Status, Location, Type)
// Mobile: Horizontal Scroll (no-scrollbar), Desktop: Flex Wrap.

import {
  ArrowUpDown,
  Activity,
  MapPin,
  Layers,
  ArrowUp,
  ArrowDown,
  Check,
} from 'lucide-react'
import { MONTHLY_SORT_OPTIONS } from './usePMMonthlyScheduleFilters'
import { AVAILABLE_LOCATIONS, SCHEDULE_STATUS_OPTIONS } from './monthlyPlanGenerate'

const STATUS_COLOR_CONFIG = {
  SCHEDULED: {
    icon: '📅',
    activeClass: 'bg-blue-600 text-white border-blue-600 shadow-xs font-bold',
  },
  IN_PROGRESS: {
    icon: '🟡',
    activeClass: 'bg-amber-600 text-white border-amber-600 shadow-xs font-bold',
  },
  COMPLETED: {
    icon: '🟢',
    activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs font-bold',
  },
  DELAYED: {
    icon: '🔴',
    activeClass: 'bg-rose-600 text-white border-rose-600 shadow-xs font-bold',
  },
  POSTPONED: {
    icon: '🟣',
    activeClass: 'bg-purple-600 text-white border-purple-600 shadow-xs font-bold',
  },
}

const labelClass = 'text-[11px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap flex items-center gap-1 shrink-0'
const inactivePillClass = 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/90 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-slate-700 font-medium'

function SortRow({ pillRowClass, activeSortKey, activeSortDir, onToggleSort, onSetSortDir }) {
  return (
    <div data-testid="pm-monthly-sort-container" className={pillRowClass}>
      <span className={labelClass}>
        <ArrowUpDown size={12} className="text-amber-500" /> จัดเรียง:
      </span>

      <div className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60">
        {MONTHLY_SORT_OPTIONS.map((opt) => {
          const isActive = activeSortKey === opt.key
          return (
            <button
              key={opt.key}
              type="button"
              onClick={() => onToggleSort?.(opt.key)}
              className={`px-2 py-1 rounded-lg text-xs transition-all font-semibold whitespace-nowrap flex items-center gap-1 cursor-pointer min-h-[30px] active:scale-95 ${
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

        {activeSortKey && (
          <button
            type="button"
            onClick={() => onSetSortDir?.(activeSortDir === 'asc' ? 'desc' : 'asc')}
            className="px-1.5 py-1 rounded-lg text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 transition-all flex items-center gap-0.5 shrink-0 ml-0.5 cursor-pointer min-h-[30px] active:scale-95"
            title={activeSortDir === 'asc' ? 'เรียงจากน้อยไปมาก (คลิกเพื่อสลับ)' : 'เรียงจากมากไปน้อย (คลิกเพื่อสลับ)'}
          >
            {activeSortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
            <span className="text-[10px] uppercase">{activeSortDir}</span>
          </button>
        )}
      </div>
    </div>
  )
}

function StatusRow({ pillRowClass, selectedStatuses, statusCounts, totalCount, onToggleStatus, onClearStatuses }) {
  const isAllStatuses = !selectedStatuses || selectedStatuses.length === 0 || selectedStatuses.includes('ALL')

  return (
    <div data-testid="pm-monthly-status-container" className={pillRowClass}>
      <span className={labelClass}>
        <Activity size={12} className="text-indigo-500" /> สถานะ:
      </span>

      <button
        type="button"
        onClick={onClearStatuses}
        className={`px-2 py-1 rounded-xl font-bold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
          isAllStatuses
            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
            : inactivePillClass
        }`}
        title="แสดงทุกสถานะงาน"
      >
        <span>ทั้งหมด ({statusCounts.ALL ?? totalCount})</span>
      </button>

      {SCHEDULE_STATUS_OPTIONS.map((opt) => {
        const isSelected = !isAllStatuses && selectedStatuses.includes(opt.value)
        const count = statusCounts[opt.value] ?? 0
        const colorConfig = STATUS_COLOR_CONFIG[opt.value] || {
          icon: '📌',
          activeClass: 'bg-indigo-600 text-white border-indigo-600 shadow-xs font-bold',
        }

        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onToggleStatus?.(opt.value)}
            className={`px-2 py-1 rounded-xl font-semibold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
              isSelected ? colorConfig.activeClass : inactivePillClass
            }`}
          >
            {isSelected ? (
              <Check size={11} strokeWidth={3} className="shrink-0" />
            ) : (
              <span>{colorConfig.icon}</span>
            )}
            <span>{opt.label} ({count})</span>
          </button>
        )
      })}
    </div>
  )
}

function LocationRow({ pillRowClass, selectedLocations, locationCounts, totalCount, onToggleLocation, onClearLocations }) {
  const isAllLocations = !selectedLocations || selectedLocations.length === 0 || selectedLocations.includes('ALL')

  return (
    <div data-testid="pm-monthly-location-container" className={pillRowClass}>
      <span className={labelClass}>
        <MapPin size={12} className="text-emerald-500" />
        <span>โรงงาน:</span>
      </span>

      <button
        type="button"
        onClick={onClearLocations}
        aria-label="ทั้งหมด"
        className={`px-2 py-1 rounded-xl font-bold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
          isAllLocations
            ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
            : inactivePillClass
        }`}
        title="แสดงเครื่องจักรทุกโรงงาน"
      >
        <span>ทั้งหมด</span>
        <span
          className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
            isAllLocations ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
          }`}
        >
          {locationCounts.ALL ?? totalCount}
        </span>
      </button>

      {AVAILABLE_LOCATIONS.map((loc) => {
        const isSelected = !isAllLocations && selectedLocations.includes(loc.id)
        const count = locationCounts[loc.id] ?? 0

        return (
          <button
            key={loc.id}
            type="button"
            onClick={() => onToggleLocation?.(loc.id)}
            className={`px-2 py-1 rounded-xl font-semibold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
              isSelected
                ? 'bg-blue-600 text-white border-blue-600 shadow-xs font-bold ring-1 ring-blue-400'
                : inactivePillClass
            }`}
            title={`คลิกเพื่อเลือก/ยกเลิก ${loc.label}`}
          >
            {isSelected && <Check size={11} strokeWidth={3} className="shrink-0" />}
            <span>{loc.id}</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
                isSelected ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              {count}
            </span>
          </button>
        )
      })}
    </div>
  )
}

function TypeRow({ pillRowClass, availableTypes, selectedTypes, typeCounts, totalCount, onToggleType, onClearTypes }) {
  if (!availableTypes || availableTypes.length === 0) return null
  const isAllTypes = !selectedTypes || selectedTypes.length === 0 || selectedTypes.includes('ALL')

  return (
    <div data-testid="pm-monthly-type-container" className={pillRowClass}>
      <span className={labelClass}>
        <Layers size={12} className="text-purple-500" />
        <span>ประเภท:</span>
      </span>

      <button
        type="button"
        onClick={onClearTypes}
        className={`px-2 py-1 rounded-xl font-bold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
          isAllTypes
            ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
            : inactivePillClass
        }`}
        title="แสดงทุกประเภทเครื่องจักร"
      >
        <span>ทุกประเภท</span>
        <span
          className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
            isAllTypes ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
          }`}
        >
          {typeCounts.ALL ?? totalCount}
        </span>
      </button>

      {availableTypes.map((t) => {
        const isSelected = !isAllTypes && selectedTypes.includes(t)
        const count = typeCounts[t] ?? 0

        return (
          <button
            key={t}
            type="button"
            onClick={() => onToggleType?.(t)}
            className={`px-2 py-1 rounded-xl font-semibold transition-all flex items-center gap-1 border min-h-[30px] shrink-0 cursor-pointer active:scale-95 ${
              isSelected
                ? 'bg-purple-600 text-white border-purple-600 shadow-xs font-bold'
                : inactivePillClass
            }`}
          >
            {isSelected && <Check size={11} strokeWidth={3} className="shrink-0" />}
            <span>{t}</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
                isSelected ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              {count}
            </span>
          </button>
        )
      })}
    </div>
  )
}

export default function PMMonthlyScheduleFilterCards({
  _isMobile = false,
  totalCount = 0,
  // 1. Sort
  activeSortKey = '',
  activeSortDir = 'asc',
  onToggleSort,
  onSetSortDir,
  // 2. Status
  selectedStatuses = ['ALL'],
  statusCounts = {},
  onToggleStatus,
  onClearStatuses,
  // 3. Location
  selectedLocations = ['ALL'],
  locationCounts = {},
  onToggleLocation,
  onClearLocations,
  // 4. Type
  availableTypes = [],
  selectedTypes = ['ALL'],
  typeCounts = {},
  onToggleType,
  onClearTypes,
}) {
  const pillRowClass =
    'flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 text-xs select-none'

  return (
    <div className="space-y-2.5 pt-1">
      <SortRow
        pillRowClass={pillRowClass}
        activeSortKey={activeSortKey}
        activeSortDir={activeSortDir}
        onToggleSort={onToggleSort}
        onSetSortDir={onSetSortDir}
      />
      <StatusRow
        pillRowClass={pillRowClass}
        selectedStatuses={selectedStatuses}
        statusCounts={statusCounts}
        totalCount={totalCount}
        onToggleStatus={onToggleStatus}
        onClearStatuses={onClearStatuses}
      />
      <LocationRow
        pillRowClass={pillRowClass}
        selectedLocations={selectedLocations}
        locationCounts={locationCounts}
        totalCount={totalCount}
        onToggleLocation={onToggleLocation}
        onClearLocations={onClearLocations}
      />
      <TypeRow
        pillRowClass={pillRowClass}
        availableTypes={availableTypes}
        selectedTypes={selectedTypes}
        typeCounts={typeCounts}
        totalCount={totalCount}
        onToggleType={onToggleType}
        onClearTypes={onClearTypes}
      />
    </div>
  )
}
