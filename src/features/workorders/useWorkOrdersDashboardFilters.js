// src/features/workorders/useWorkOrdersDashboardFilters.js
// Clean Composable Hook for WorkOrders Dashboard Filter & State Management.

import { useState, useMemo, useCallback, useRef } from 'react'
import {
  filterDashboardTasksAdvanced,
  computeDashboardFilterCounts,
  nextMultiFilter,
} from './workOrderDashboardFilters.js'

export const INITIAL_DASHBOARD_SORT = { key: 'dateKey', dir: 'desc' }
const STORAGE_KEY_DASHBOARD_FILTER_OPEN = 'gemma_dashboard_filter_open'

function formatLocalYmd(date) {
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export function computeDashboardPresetDates(presetKey, year = new Date().getFullYear(), now = new Date()) {
  if (presetKey === 'MONTH') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1)
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0)
    return { preset: 'MONTH', displayYear: now.getFullYear(), startDate: formatLocalYmd(start), endDate: formatLocalYmd(end) }
  }
  if (presetKey === 'LAST_90') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89)
    return { preset: 'LAST_90', displayYear: now.getFullYear(), startDate: formatLocalYmd(start), endDate: formatLocalYmd(now) }
  }
  if (presetKey === 'ALL_TIME') {
    return { preset: 'ALL_TIME', displayYear: year, startDate: '', endDate: '' }
  }
  return { preset: 'YEAR', displayYear: year, startDate: `${year}-01-01`, endDate: `${year}-12-31` }
}

export function useWorkOrdersDashboardFilters(tasks = [], defaultYear = new Date().getFullYear()) {
  const [search, setSearch] = useState('')
  const [selectedYears, setSelectedYears] = useState([])
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [preset, setPreset] = useState('ALL_TIME')
  const [sort, setSort] = useState(INITIAL_DASHBOARD_SORT)
  const [typeFilters, setTypeFilters] = useState([])
  const [statusFilters, setStatusFilters] = useState([])
  const [causeFilters, setCauseFilters] = useState([])
  const [source, setSource] = useState('ALL')
  const [displayLimit, setDisplayLimit] = useState(25) // 25 | 50 | 100 | 'ALL'
  const [isFilterOpen, setIsFilterOpen] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_DASHBOARD_FILTER_OPEN) === 'true'
    } catch {
      return false
    }
  })

  // Dynamic available years from tasks
  const availableYears = useMemo(() => {
    const set = new Set([defaultYear])
    tasks.forEach((t) => {
      const yr = t.year || (t.dateKey ? parseInt(String(t.dateKey).slice(0, 4), 10) : null)
      if (Number.isInteger(yr) && yr > 1900 && yr < 2300) {
        set.add(yr)
      }
    })
    return Array.from(set).sort((a, b) => b - a)
  }, [tasks, defaultYear])

  // Count aggregates across all categories
  const filterCounts = useMemo(() => computeDashboardFilterCounts(tasks), [tasks])

  // Filtered and sorted tasks
  const filteredTasks = useMemo(() => {
    return filterDashboardTasksAdvanced(tasks, {
      search,
      selectedYears,
      startDate: dateFrom,
      endDate: dateTo,
      typeFilters,
      statusFilters,
      causeFilters,
      source,
      sort,
    })
  }, [tasks, search, selectedYears, dateFrom, dateTo, typeFilters, statusFilters, causeFilters, source, sort])

  // Check if any filter is actively applied
  const hasActiveFilters = Boolean(
    search.trim() ||
    selectedYears.length > 0 ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    typeFilters.length > 0 ||
    statusFilters.length > 0 ||
    causeFilters.length > 0 ||
    source !== 'ALL' ||
    displayLimit !== 25 ||
    sort?.key !== INITIAL_DASHBOARD_SORT.key ||
    sort?.dir !== INITIAL_DASHBOARD_SORT.dir
  )

  // Handlers
  const toggleYearFilter = useCallback((yr) => {
    const next = nextMultiFilter(selectedYears, yr)
    setSelectedYears(next)
    setDateFrom('')
    setDateTo('')
    setPreset(next.length === 0 ? 'ALL_TIME' : 'CUSTOM')
  }, [selectedYears])

  const clearYearFilter = useCallback(() => {
    setSelectedYears([])
    setDateFrom('')
    setDateTo('')
    setPreset('ALL_TIME')
  }, [])

  const selectPreset = useCallback((presetKey, year = defaultYear) => {
    const res = computeDashboardPresetDates(presetKey, year)
    setPreset(res.preset)
    setDateFrom(res.startDate)
    setDateTo(res.endDate)
    if (res.preset === 'YEAR') {
      setSelectedYears([String(res.displayYear)])
    } else {
      setSelectedYears([])
    }
  }, [defaultYear])

  const toggleTypeFilter = useCallback((t) => {
    setTypeFilters((prev) => nextMultiFilter(prev, t))
  }, [])

  const clearTypeFilters = useCallback(() => {
    setTypeFilters([])
  }, [])

  const toggleStatusFilter = useCallback((s) => {
    setStatusFilters((prev) => nextMultiFilter(prev, s))
  }, [])

  const clearStatusFilters = useCallback(() => {
    setStatusFilters([])
  }, [])

  const toggleCauseFilter = useCallback((c) => {
    setCauseFilters((prev) => nextMultiFilter(prev, c))
  }, [])

  const clearCauseFilters = useCallback(() => {
    setCauseFilters([])
  }, [])

  const toggleSort = useCallback((key) => {
    setSort((prev) => ({
      key,
      dir: prev?.key === key && prev?.dir === 'asc' ? 'desc' : 'asc',
    }))
  }, [])

  const setSortDir = useCallback((dir) => {
    setSort((prev) => ({ ...prev, dir }))
  }, [])

  const handleClearAllFilters = useCallback(() => {
    setSearch('')
    setSelectedYears([])
    setDateFrom('')
    setDateTo('')
    setPreset('ALL_TIME')
    setTypeFilters([])
    setStatusFilters([])
    setCauseFilters([])
    setSource('ALL')
    setDisplayLimit(25)
    setSort(INITIAL_DASHBOARD_SORT)
  }, [])

  const toggleAccordion = useCallback(() => {
    setIsFilterOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem(STORAGE_KEY_DASHBOARD_FILTER_OPEN, String(next))
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  const dateFromRef = useRef(dateFrom)
  const dateToRef = useRef(dateTo)
  dateFromRef.current = dateFrom
  dateToRef.current = dateTo

  const handleSetDateFrom = useCallback((val) => {
    dateFromRef.current = val
    setDateFrom(val)
    setSelectedYears([])
    setPreset(val || dateToRef.current ? 'CUSTOM' : 'ALL_TIME')
  }, [])

  const handleSetDateTo = useCallback((val) => {
    dateToRef.current = val
    setDateTo(val)
    setSelectedYears([])
    setPreset(dateFromRef.current || val ? 'CUSTOM' : 'ALL_TIME')
  }, [])

  return {
    // States
    search,
    setSearch,
    selectedYears,
    setSelectedYears,
    dateFrom,
    setDateFrom: handleSetDateFrom,
    dateTo,
    setDateTo: handleSetDateTo,
    preset,
    setPreset,
    sort,
    setSort,
    typeFilters,
    setTypeFilters,
    statusFilters,
    setStatusFilters,
    causeFilters,
    setCauseFilters,
    source,
    setSource,
    displayLimit,
    setDisplayLimit,
    isFilterOpen,
    setIsFilterOpen,

    // Computeds
    availableYears,
    filterCounts,
    filteredTasks,
    hasActiveFilters,

    // Handlers
    toggleYearFilter,
    clearYearFilter,
    selectPreset,
    toggleTypeFilter,
    clearTypeFilters,
    toggleStatusFilter,
    clearStatusFilters,
    toggleCauseFilter,
    clearCauseFilters,
    toggleSort,
    setSortDir,
    handleClearAllFilters,
    toggleAccordion,
  }
}
