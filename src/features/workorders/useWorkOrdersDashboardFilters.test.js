// src/features/workorders/useWorkOrdersDashboardFilters.test.js
import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useWorkOrdersDashboardFilters, INITIAL_DASHBOARD_SORT } from './useWorkOrdersDashboardFilters'

const mockTasks = [
  {
    key: 'WO:1',
    code: 'WO-001',
    mc: 'DA-301M',
    design: 'Single Jersey',
    jobType: 'REPAIR',
    status: 'COMPLETED',
    problemCause: 'เครื่องจักร',
    technicians: 'ช่างเอ',
    year: 2026,
    dateKey: '2026-01-12',
    source: 'WORK_ORDER',
  },
  {
    key: 'WO:2',
    code: 'WO-002',
    mc: 'DB-344M',
    design: 'Rib 1x1',
    jobType: 'PM',
    status: 'CANCELLED',
    problemCause: 'คน',
    technicians: 'ช่างบี',
    year: 2026,
    dateKey: '2026-03-08',
    source: 'WORK_ORDER',
  },
  {
    key: 'RR:701',
    code: 'RR-202511-001',
    mc: 'DC-102',
    design: 'Interlock',
    jobType: 'REPAIR',
    status: 'IN_PROGRESS',
    problemCause: '',
    technicians: 'ช่างซี',
    year: 2025,
    dateKey: '2025-11-20',
    source: 'REPAIR_REQUEST',
    isFromRepair: true,
  },
]

describe('useWorkOrdersDashboardFilters composable hook', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('provides default initial state correctly', () => {
    const { result } = renderHook(() => useWorkOrdersDashboardFilters(mockTasks, 2026))

    expect(result.current.search).toBe('')
    expect(result.current.selectedYears).toEqual([])
    expect(result.current.sort).toEqual(INITIAL_DASHBOARD_SORT)
    expect(result.current.typeFilters).toEqual([])
    expect(result.current.statusFilters).toEqual([])
    expect(result.current.causeFilters).toEqual([])
    expect(result.current.source).toBe('ALL')
    expect(result.current.displayLimit).toBe(25)
    expect(result.current.isFilterOpen).toBe(false)
    expect(result.current.hasActiveFilters).toBe(false)
    expect(result.current.filteredTasks).toHaveLength(3)
  })

  it('filters by search term', () => {
    const { result } = renderHook(() => useWorkOrdersDashboardFilters(mockTasks, 2026))

    act(() => {
      result.current.setSearch('Jersey')
    })
    expect(result.current.hasActiveFilters).toBe(true)
    expect(result.current.filteredTasks).toHaveLength(1)
    expect(result.current.filteredTasks[0].code).toBe('WO-001')
  })

  it('toggles job types and statuses', () => {
    const { result } = renderHook(() => useWorkOrdersDashboardFilters(mockTasks, 2026))

    act(() => {
      result.current.toggleTypeFilter('PM')
    })
    expect(result.current.typeFilters).toEqual(['PM'])
    expect(result.current.filteredTasks).toHaveLength(1)
    expect(result.current.filteredTasks[0].code).toBe('WO-002')

    act(() => {
      result.current.clearTypeFilters()
    })
    expect(result.current.typeFilters).toEqual([])
    expect(result.current.filteredTasks).toHaveLength(3)
  })

  it('toggles problem causes', () => {
    const { result } = renderHook(() => useWorkOrdersDashboardFilters(mockTasks, 2026))

    act(() => {
      result.current.toggleCauseFilter('คน')
    })
    expect(result.current.causeFilters).toEqual(['คน'])
    expect(result.current.filteredTasks).toHaveLength(1)
    expect(result.current.filteredTasks[0].code).toBe('WO-002')
  })

  it('toggles sort key and direction', () => {
    const { result } = renderHook(() => useWorkOrdersDashboardFilters(mockTasks, 2026))

    act(() => {
      result.current.toggleSort('mc')
    })
    expect(result.current.sort).toEqual({ key: 'mc', dir: 'asc' })

    act(() => {
      result.current.toggleSort('mc')
    })
    expect(result.current.sort).toEqual({ key: 'mc', dir: 'desc' })
  })

  it('toggles accordion and persists in localStorage', () => {
    const { result } = renderHook(() => useWorkOrdersDashboardFilters(mockTasks, 2026))

    expect(result.current.isFilterOpen).toBe(false)
    act(() => {
      result.current.toggleAccordion()
    })
    expect(result.current.isFilterOpen).toBe(true)
    expect(localStorage.getItem('gemma_dashboard_filter_open')).toBe('true')
  })

  it('resets all filters at once', () => {
    const { result } = renderHook(() => useWorkOrdersDashboardFilters(mockTasks, 2026))

    act(() => {
      result.current.setSearch('Test')
      result.current.toggleTypeFilter('REPAIR')
      result.current.toggleStatusFilter('COMPLETED')
      result.current.setDisplayLimit(50)
    })
    expect(result.current.hasActiveFilters).toBe(true)

    act(() => {
      result.current.handleClearAllFilters()
    })
    expect(result.current.search).toBe('')
    expect(result.current.typeFilters).toEqual([])
    expect(result.current.statusFilters).toEqual([])
    expect(result.current.displayLimit).toBe(25)
    expect(result.current.hasActiveFilters).toBe(false)
  })

  it('clears preset dateFrom/dateTo when toggling a prior year pill so results are not empty', () => {
    const { result } = renderHook(() => useWorkOrdersDashboardFilters(mockTasks, 2026))

    act(() => {
      result.current.selectPreset('MONTH', 2026)
    })
    expect(result.current.dateFrom).toBeTruthy()
    expect(result.current.dateTo).toBeTruthy()

    act(() => {
      result.current.toggleYearFilter(2025)
    })
    expect(result.current.dateFrom).toBe('')
    expect(result.current.dateTo).toBe('')
    expect(result.current.filteredTasks.map((t) => t.code)).toEqual(['RR-202511-001'])
  })
})
