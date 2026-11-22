// src/features/workorders/useRepairRequestFilters.test.js
import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useRepairRequestFilters, INITIAL_REPAIR_SORT } from './useRepairRequestFilters'

const mockData = [
  {
    id: 'r1',
    request_no: 'REQ-202601-001',
    machine_mc: 'MC-01',
    Design: 'Pattern-A',
    created_at: '2026-01-10T08:00:00Z',
    repair_type: 'EASY',
    status: 'PENDING',
    problem_cause: 'คน',
  },
  {
    id: 'r2',
    request_no: 'REQ-202602-002',
    machine_mc: 'MC-02',
    Design: 'Single Jersey',
    created_at: '2026-02-15T09:30:00Z',
    repair_type: 'COMPLEX',
    status: 'IN_PROGRESS',
    problem_cause: 'เครื่องจักร',
  },
  {
    id: 'r3',
    request_no: 'REQ-202511-003',
    machine_mc: 'MC-03',
    Design: 'Rib 1x1',
    created_at: '2025-11-20T14:00:00Z',
    repair_type: 'EASY',
    status: 'COMPLETED',
    problem_cause: 'วัตถุดิบ',
  },
]

describe('useRepairRequestFilters composable hook', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('provides initial default state correctly', () => {
    const { result } = renderHook(() => useRepairRequestFilters(mockData))

    expect(result.current.search).toBe('')
    expect(result.current.selectedYears).toEqual([])
    expect(result.current.dateFrom).toBe('')
    expect(result.current.dateTo).toBe('')
    expect(result.current.sort).toEqual(INITIAL_REPAIR_SORT)
    expect(result.current.typeFilters).toEqual([])
    expect(result.current.statusFilters).toEqual([])
    expect(result.current.causeFilters).toEqual([])
    expect(result.current.showFinished).toBe(false)
    expect(result.current.isFilterOpen).toBe(false)
    expect(result.current.availableYears).toEqual(['2026', '2025'])
    expect(result.current.hasActiveFilters).toBe(false)
    // By default without showFinished, COMPLETED is excluded -> 2 rows
    expect(result.current.displayRows).toHaveLength(2)
  })

  it('toggles and clears year filters', () => {
    const { result } = renderHook(() => useRepairRequestFilters(mockData))

    act(() => {
      result.current.toggleYearFilter('2026')
    })
    expect(result.current.selectedYears).toEqual(['2026'])
    expect(result.current.hasActiveFilters).toBe(true)

    // Clear year
    act(() => {
      result.current.clearYearFilter()
    })
    expect(result.current.selectedYears).toEqual([])
  })

  it('toggles type and status filters', () => {
    const { result } = renderHook(() => useRepairRequestFilters(mockData))

    act(() => {
      result.current.toggleTypeFilter('EASY')
    })
    expect(result.current.typeFilters).toEqual(['EASY'])
    expect(result.current.displayRows).toHaveLength(1)
    expect(result.current.displayRows[0].id).toBe('r1')

    act(() => {
      result.current.clearTypeFilters()
    })
    expect(result.current.typeFilters).toEqual([])

    act(() => {
      result.current.toggleStatusFilter('IN_PROGRESS')
    })
    expect(result.current.statusFilters).toEqual(['IN_PROGRESS'])
    expect(result.current.displayRows).toHaveLength(1)
    expect(result.current.displayRows[0].id).toBe('r2')
  })

  it('toggles sort key and direction', () => {
    const { result } = renderHook(() => useRepairRequestFilters(mockData))

    act(() => {
      result.current.toggleSort('machine_mc')
    })
    expect(result.current.sort).toEqual({ key: 'machine_mc', dir: 'asc' })

    act(() => {
      result.current.toggleSort('machine_mc')
    })
    expect(result.current.sort).toEqual({ key: 'machine_mc', dir: 'desc' })
  })

  it('toggles accordion and persists in localStorage', () => {
    const { result } = renderHook(() => useRepairRequestFilters(mockData))

    expect(result.current.isFilterOpen).toBe(false)
    act(() => {
      result.current.toggleAccordion()
    })
    expect(result.current.isFilterOpen).toBe(true)
    expect(localStorage.getItem('gemma_rr_filter_open')).toBe('true')
  })

  it('clears all filters at once', () => {
    const { result } = renderHook(() => useRepairRequestFilters(mockData))

    act(() => {
      result.current.setSearch('Pattern')
      result.current.toggleTypeFilter('EASY')
      result.current.toggleCauseFilter('คน')
      result.current.handleShowFinishedChange(true)
    })
    expect(result.current.hasActiveFilters).toBe(true)

    act(() => {
      result.current.handleClearAllFilters()
    })
    expect(result.current.search).toBe('')
    expect(result.current.typeFilters).toEqual([])
    expect(result.current.causeFilters).toEqual([])
    expect(result.current.showFinished).toBe(false)
    expect(result.current.hasActiveFilters).toBe(false)
  })
})
