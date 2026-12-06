// src/features/workorders/useWorkOrdersMonthlyScheduleFilters.js
// Composable Hook for WorkOrders Monthly Schedule View (Timeline & Table) Filtering.

import { useState, useMemo, useCallback } from 'react'
import {
  JOB_TYPE_META,
} from './workOrderDashboardStats.js'
import {
  getTaskDayRange,
  filterMonthlyScheduleTasks,
  toggleMultiFilter,
} from './workOrdersMonthlyTimeline.js'

export const MONTHLY_JOB_TYPE_KEYS = JOB_TYPE_META.map((t) => t.key)
export const MONTHLY_STATUS_KEYS = ['IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'CANCELLED']
export const MONTHLY_CAUSE_KEYS = ['คน', 'เครื่องจักร', 'วัตถุดิบ', 'UNSPECIFIED']

const STORAGE_KEY_MONTHLY_FILTER_OPEN = 'gemma_monthly_schedule_filter_open'

export function computeScheduleCounts(monthTasks = []) {
  const types = { ALL: monthTasks.length }
  MONTHLY_JOB_TYPE_KEYS.forEach((k) => { types[k] = 0 })

  const statuses = {
    ALL: monthTasks.length,
    IN_PROGRESS: 0,
    COMPLETED: 0,
    OVERDUE: 0,
    CANCELLED: 0,
  }

  const causes = {
    ALL: monthTasks.length,
    คน: 0,
    เครื่องจักร: 0,
    วัตถุดิบ: 0,
    UNSPECIFIED: 0,
  }

  for (const t of monthTasks) {
    // Types
    if (t.jobType && types[t.jobType] !== undefined) {
      types[t.jobType] += 1
    }

    // Statuses
    if (t.isCancelled) {
      statuses.CANCELLED += 1
    } else if (t.isCompleted) {
      statuses.COMPLETED += 1
    } else {
      statuses.IN_PROGRESS += 1
    }
    if (!t.isCompleted && !t.isCancelled && t.sla?.isOverdue) {
      statuses.OVERDUE += 1
    }

    // Causes
    const c = t.problemCause
    if (c === 'คน') causes.คน += 1
    else if (c === 'เครื่องจักร') causes.เครื่องจักร += 1
    else if (c === 'วัตถุดิบ') causes.วัตถุดิบ += 1
    else causes.UNSPECIFIED += 1
  }

  return { types, statuses, causes, total: monthTasks.length }
}

export function useWorkOrdersMonthlyScheduleFilters(tasks = [], year, month) {
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedJobTypes, setSelectedJobTypes] = useState(['ALL'])
  const [selectedStatusFilters, setSelectedStatusFilters] = useState(['ALL'])
  const [selectedCauseFilters, setSelectedCauseFilters] = useState(['ALL'])
  const [isFilterOpen, setIsFilterOpen] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_MONTHLY_FILTER_OPEN) === 'true'
    } catch {
      return false
    }
  })

  const daysInMonth = useMemo(() => new Date(year, month, 0).getDate(), [year, month])

  const monthTasks = useMemo(() => {
    return tasks.filter((t) => Boolean(getTaskDayRange(t, year, month, daysInMonth)))
  }, [tasks, year, month, daysInMonth])

  const filterCounts = useMemo(() => computeScheduleCounts(monthTasks), [monthTasks])

  const filteredTasks = useMemo(() => {
    return filterMonthlyScheduleTasks(tasks, {
      year,
      month,
      searchQuery,
      jobType: selectedJobTypes,
      statusFilter: selectedStatusFilters,
      causeFilter: selectedCauseFilters,
    })
  }, [tasks, year, month, searchQuery, selectedJobTypes, selectedStatusFilters, selectedCauseFilters])

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
    (!selectedJobTypes.includes('ALL') && selectedJobTypes.length > 0) ||
    (!selectedStatusFilters.includes('ALL') && selectedStatusFilters.length > 0) ||
    (!selectedCauseFilters.includes('ALL') && selectedCauseFilters.length > 0)
  )

  const handleToggleJobType = useCallback((key) => {
    setSelectedJobTypes((prev) => toggleMultiFilter(prev, key, MONTHLY_JOB_TYPE_KEYS))
  }, [])

  const handleClearJobTypes = useCallback(() => {
    setSelectedJobTypes(['ALL'])
  }, [])

  const handleToggleStatusFilter = useCallback((key) => {
    setSelectedStatusFilters((prev) => toggleMultiFilter(prev, key, MONTHLY_STATUS_KEYS))
  }, [])

  const handleClearStatusFilters = useCallback(() => {
    setSelectedStatusFilters(['ALL'])
  }, [])

  const handleToggleCauseFilter = useCallback((key) => {
    setSelectedCauseFilters((prev) => toggleMultiFilter(prev, key, MONTHLY_CAUSE_KEYS))
  }, [])

  const handleClearCauseFilters = useCallback(() => {
    setSelectedCauseFilters(['ALL'])
  }, [])

  const handleClearAllFilters = useCallback(() => {
    setSearchQuery('')
    setSelectedJobTypes(['ALL'])
    setSelectedStatusFilters(['ALL'])
    setSelectedCauseFilters(['ALL'])
  }, [])

  const toggleAccordion = useCallback(() => {
    setIsFilterOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem(STORAGE_KEY_MONTHLY_FILTER_OPEN, String(next))
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  return {
    searchQuery,
    setSearchQuery,
    selectedJobTypes,
    setSelectedJobTypes,
    selectedStatusFilters,
    setSelectedStatusFilters,
    selectedCauseFilters,
    setSelectedCauseFilters,
    isFilterOpen,
    setIsFilterOpen,
    monthTasks,
    filterCounts,
    filteredTasks,
    hasActiveFilters,
    handleToggleJobType,
    handleClearJobTypes,
    handleToggleStatusFilter,
    handleClearStatusFilters,
    handleToggleCauseFilter,
    handleClearCauseFilters,
    handleClearAllFilters,
    toggleAccordion,
  }
}
