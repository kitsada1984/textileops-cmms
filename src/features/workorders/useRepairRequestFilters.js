// src/features/workorders/useRepairRequestFilters.js
// Clean Composable Hook for RepairRequests Filtering, Sorting, and State Management.

import { useState, useMemo, useCallback } from 'react'
import {
  filterRepairRequests,
  computeRepairFilterCounts,
  nextMultiFilter,
} from './repairRequestFilters.js'

export const INITIAL_REPAIR_SORT = { key: 'created_at', dir: 'desc' }
const STORAGE_KEY_FILTER_OPEN = 'gemma_rr_filter_open'
const STORAGE_KEY_SHOW_FINISHED = 'textileops_rr_show_finished'

export function useRepairRequestFilters(data = []) {
  const [search, setSearch] = useState('')
  const [selectedYears, setSelectedYears] = useState([])
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [sort, setSort] = useState(INITIAL_REPAIR_SORT)
  const [typeFilters, setRepairTypeFilters] = useState([])
  const [statusFilters, setStatusFilters] = useState([])
  const [causeFilters, setCauseFilters] = useState([])
  const [showFinished, setShowFinished] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_SHOW_FINISHED) === 'true'
    } catch {
      return false
    }
  })
  const [isFilterOpen, setIsFilterOpen] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_FILTER_OPEN) === 'true'
    } catch {
      return false
    }
  })

  // Dynamic available years based on data
  const availableYears = useMemo(() => {
    const s = new Set()
    data.forEach((r) => {
      const d = r.created_at || r.approved_at || r.completed_at || r.date
      const m = String(d || '').match(/\b(20\d{2}|19\d{2})\b/)
      if (m) s.add(m[1])
    })
    return Array.from(s).sort().reverse()
  }, [data])

  // Count aggregates
  const filterCounts = useMemo(() => computeRepairFilterCounts(data), [data])

  // Filtered and sorted data rows
  const displayRows = useMemo(() => filterRepairRequests(data, {
    search,
    selectedYears,
    dateFrom,
    dateTo,
    typeFilters,
    statusFilters,
    causeFilters,
    showFinished,
    sort,
  }), [data, search, selectedYears, dateFrom, dateTo, typeFilters, statusFilters, causeFilters, showFinished, sort])

  // Check if any filter is active
  const hasActiveFilters = Boolean(
    search.trim() ||
    selectedYears.length > 0 ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    typeFilters.length > 0 ||
    statusFilters.length > 0 ||
    causeFilters.length > 0 ||
    showFinished ||
    sort?.key !== INITIAL_REPAIR_SORT.key ||
    sort?.dir !== INITIAL_REPAIR_SORT.dir
  )

  // Handlers
  const toggleYearFilter = useCallback((yr) => {
    setSelectedYears((prev) => nextMultiFilter(prev, yr))
  }, [])

  const clearYearFilter = useCallback(() => {
    setSelectedYears([])
    setDateFrom('')
    setDateTo('')
  }, [])

  const toggleTypeFilter = useCallback((t) => {
    setRepairTypeFilters((prev) => nextMultiFilter(prev, t))
  }, [])

  const clearTypeFilters = useCallback(() => {
    setRepairTypeFilters([])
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

  const handleShowFinishedChange = useCallback((next) => {
    setShowFinished(next)
    try {
      localStorage.setItem(STORAGE_KEY_SHOW_FINISHED, String(next))
    } catch {
      // ignore
    }
  }, [])

  const handleClearAllFilters = useCallback(() => {
    setSearch('')
    setSelectedYears([])
    setDateFrom('')
    setDateTo('')
    setRepairTypeFilters([])
    setStatusFilters([])
    setCauseFilters([])
    setSort(INITIAL_REPAIR_SORT)
    handleShowFinishedChange(false)
  }, [handleShowFinishedChange])

  const toggleAccordion = useCallback(() => {
    setIsFilterOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem(STORAGE_KEY_FILTER_OPEN, String(next))
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  return {
    // States
    search,
    setSearch,
    selectedYears,
    setSelectedYears,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    sort,
    setSort,
    typeFilters,
    setRepairTypeFilters,
    statusFilters,
    setStatusFilters,
    causeFilters,
    setCauseFilters,
    showFinished,
    setShowFinished,
    isFilterOpen,
    setIsFilterOpen,

    // Computed
    availableYears,
    filterCounts,
    displayRows,
    hasActiveFilters,

    // Handlers
    toggleYearFilter,
    clearYearFilter,
    toggleTypeFilter,
    clearTypeFilters,
    toggleStatusFilter,
    clearStatusFilters,
    toggleCauseFilter,
    clearCauseFilters,
    toggleSort,
    setSortDir,
    handleShowFinishedChange,
    handleClearAllFilters,
    toggleAccordion,
  }
}
