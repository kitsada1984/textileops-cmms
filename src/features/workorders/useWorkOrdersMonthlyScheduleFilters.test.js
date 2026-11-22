import { renderHook, act } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import { useWorkOrdersMonthlyScheduleFilters } from './useWorkOrdersMonthlyScheduleFilters.js'

const sampleTasks = [
  {
    key: 'T1',
    code: 'WO-001',
    mc: 'DA-101',
    startDate: '2026-03-01',
    endDate: '2026-03-05',
    jobType: 'REPAIR',
    isCompleted: true,
    isCancelled: false,
    problemCause: 'เครื่องจักร',
    sla: { isOverdue: false },
  },
  {
    key: 'T2',
    code: 'WO-002',
    mc: 'DB-202',
    startDate: '2026-03-10',
    endDate: '',
    jobType: 'DESIGN',
    isCompleted: false,
    isCancelled: false,
    problemCause: 'คน',
    sla: { isOverdue: true },
  },
  {
    key: 'T3',
    code: 'WO-003',
    mc: 'DC-303',
    startDate: '2026-03-15',
    endDate: '',
    jobType: 'PM',
    isCompleted: false,
    isCancelled: true,
    problemCause: 'วัตถุดิบ',
    sla: { isOverdue: false },
  },
  {
    key: 'T4',
    code: 'WO-004',
    mc: 'DD-404',
    startDate: '2026-01-10', // Different month (January)
    endDate: '2026-01-12',
    jobType: 'REPAIR',
    isCompleted: true,
    isCancelled: false,
    problemCause: 'เครื่องจักร',
    sla: { isOverdue: false },
  },
]

describe('useWorkOrdersMonthlyScheduleFilters', () => {
  it('initializes with all month tasks and default states', () => {
    const { result } = renderHook(() =>
      useWorkOrdersMonthlyScheduleFilters(sampleTasks, 2026, 3)
    )

    expect(result.current.monthTasks.length).toBe(3)
    expect(result.current.filteredTasks.length).toBe(3)
    expect(result.current.hasActiveFilters).toBe(false)
    expect(result.current.isFilterOpen).toBe(false)
    expect(result.current.filterCounts.types.REPAIR).toBe(1)
    expect(result.current.filterCounts.types.DESIGN).toBe(1)
    expect(result.current.filterCounts.types.PM).toBe(1)
    expect(result.current.filterCounts.statuses.COMPLETED).toBe(1)
    expect(result.current.filterCounts.statuses.IN_PROGRESS).toBe(1)
    expect(result.current.filterCounts.statuses.CANCELLED).toBe(1)
    expect(result.current.filterCounts.statuses.OVERDUE).toBe(1)
    expect(result.current.filterCounts.causes.เครื่องจักร).toBe(1)
    expect(result.current.filterCounts.causes.คน).toBe(1)
    expect(result.current.filterCounts.causes.วัตถุดิบ).toBe(1)
  })

  it('filters by search query', () => {
    const { result } = renderHook(() =>
      useWorkOrdersMonthlyScheduleFilters(sampleTasks, 2026, 3)
    )

    act(() => {
      result.current.setSearchQuery('DA-101')
    })

    expect(result.current.filteredTasks.length).toBe(1)
    expect(result.current.filteredTasks[0].code).toBe('WO-001')
    expect(result.current.hasActiveFilters).toBe(true)
  })

  it('toggles job type filter and resets with handleClearJobTypes', () => {
    const { result } = renderHook(() =>
      useWorkOrdersMonthlyScheduleFilters(sampleTasks, 2026, 3)
    )

    act(() => {
      result.current.handleToggleJobType('REPAIR')
    })

    expect(result.current.filteredTasks.length).toBe(1)
    expect(result.current.filteredTasks[0].code).toBe('WO-001')

    act(() => {
      result.current.handleClearJobTypes()
    })

    expect(result.current.filteredTasks.length).toBe(3)
  })

  it('toggles status filter and problem cause filter', () => {
    const { result } = renderHook(() =>
      useWorkOrdersMonthlyScheduleFilters(sampleTasks, 2026, 3)
    )

    act(() => {
      result.current.handleToggleStatusFilter('OVERDUE')
    })

    expect(result.current.filteredTasks.length).toBe(1)
    expect(result.current.filteredTasks[0].code).toBe('WO-002')

    act(() => {
      result.current.handleClearStatusFilters()
      result.current.handleToggleCauseFilter('วัตถุดิบ')
    })

    expect(result.current.filteredTasks.length).toBe(1)
    expect(result.current.filteredTasks[0].code).toBe('WO-003')
  })

  it('clears all filters at once', () => {
    const { result } = renderHook(() =>
      useWorkOrdersMonthlyScheduleFilters(sampleTasks, 2026, 3)
    )

    act(() => {
      result.current.setSearchQuery('test')
      result.current.handleToggleJobType('DESIGN')
      result.current.handleToggleStatusFilter('IN_PROGRESS')
    })
    expect(result.current.hasActiveFilters).toBe(true)

    act(() => {
      result.current.handleClearAllFilters()
    })

    expect(result.current.searchQuery).toBe('')
    expect(result.current.selectedJobTypes).toEqual(['ALL'])
    expect(result.current.selectedStatusFilters).toEqual(['ALL'])
    expect(result.current.selectedCauseFilters).toEqual(['ALL'])
    expect(result.current.hasActiveFilters).toBe(false)
  })

  it('toggles accordion', () => {
    const { result } = renderHook(() =>
      useWorkOrdersMonthlyScheduleFilters(sampleTasks, 2026, 3)
    )

    const initial = result.current.isFilterOpen
    act(() => {
      result.current.toggleAccordion()
    })
    expect(result.current.isFilterOpen).toBe(!initial)
  })
})
