import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, beforeEach } from 'vitest'
import { usePMMonthlyScheduleFilters } from './usePMMonthlyScheduleFilters'

const mockItems = [
  {
    id: 'PMSCH-1',
    mc: 'DA-306M',
    ki: '66936',
    location: 'GMK3',
    type: 'Double Jersey',
    status: 'SCHEDULED',
    plannedStartDate: '2026-10-01',
    assignedTech: 'สมชาย',
  },
  {
    id: 'PMSCH-2',
    mc: 'SC-368M',
    ki: '62407',
    location: 'GMK1',
    type: 'Single Jersey',
    status: 'COMPLETED',
    plannedStartDate: '2026-10-05',
    assignedTech: 'วิชัย',
  },
  {
    id: 'PMSCH-3',
    mc: 'SB-363P',
    ki: 'A1100551',
    location: 'GMK4',
    type: 'Single Jersey',
    status: 'IN_PROGRESS',
    plannedStartDate: '2026-10-08',
    assignedTech: 'สมคิด',
  },
]

describe('usePMMonthlyScheduleFilters', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('initializes with default values and all items shown', () => {
    const { result } = renderHook(() => usePMMonthlyScheduleFilters(mockItems))

    expect(result.current.searchQuery).toBe('')
    expect(result.current.selectedStatuses).toEqual(['ALL'])
    expect(result.current.selectedLocations).toEqual(['ALL'])
    expect(result.current.selectedTypes).toEqual(['ALL'])
    expect(result.current.filteredItems).toHaveLength(3)
    expect(result.current.hasActiveFilters).toBe(false)
    expect(result.current.isFilterOpen).toBe(false)
  })

  it('filters items correctly by search term', () => {
    const { result } = renderHook(() => usePMMonthlyScheduleFilters(mockItems))

    act(() => {
      result.current.setSearchQuery('DA-306M')
    })
    expect(result.current.filteredItems).toHaveLength(1)
    expect(result.current.filteredItems[0].mc).toBe('DA-306M')
    expect(result.current.hasActiveFilters).toBe(true)

    // Search by tech name
    act(() => {
      result.current.setSearchQuery('วิชัย')
    })
    expect(result.current.filteredItems).toHaveLength(1)
    expect(result.current.filteredItems[0].mc).toBe('SC-368M')
  })

  it('filters items correctly by multi-select status', () => {
    const { result } = renderHook(() => usePMMonthlyScheduleFilters(mockItems))

    act(() => {
      result.current.handleToggleStatus('SCHEDULED')
    })
    expect(result.current.selectedStatuses).toEqual(['SCHEDULED'])
    expect(result.current.filteredItems).toHaveLength(1)
    expect(result.current.filteredItems[0].status).toBe('SCHEDULED')

    // Add another status
    act(() => {
      result.current.handleToggleStatus('COMPLETED')
    })
    expect(result.current.selectedStatuses).toEqual(['SCHEDULED', 'COMPLETED'])
    expect(result.current.filteredItems).toHaveLength(2)

    // Clear statuses
    act(() => {
      result.current.handleClearStatuses()
    })
    expect(result.current.selectedStatuses).toEqual(['ALL'])
    expect(result.current.filteredItems).toHaveLength(3)
  })

  it('filters items correctly by multi-select location', () => {
    const { result } = renderHook(() => usePMMonthlyScheduleFilters(mockItems))

    act(() => {
      result.current.handleToggleLocation('GMK1')
    })
    expect(result.current.selectedLocations).toEqual(['GMK1'])
    expect(result.current.filteredItems).toHaveLength(1)
    expect(result.current.filteredItems[0].location).toBe('GMK1')

    // Clear locations
    act(() => {
      result.current.handleClearLocations()
    })
    expect(result.current.selectedLocations).toEqual(['ALL'])
    expect(result.current.filteredItems).toHaveLength(3)
  })

  it('sorts items according to sortKey and sortDir', () => {
    const { result } = renderHook(() => usePMMonthlyScheduleFilters(mockItems))

    act(() => {
      result.current.handleToggleSort('mc')
    })
    expect(result.current.sortKey).toBe('mc')
    expect(result.current.sortDir).toBe('asc')
    expect(result.current.filteredItems[0].mc).toBe('DA-306M')
    expect(result.current.filteredItems[2].mc).toBe('SC-368M')

    // Toggle dir
    act(() => {
      result.current.handleToggleSort('mc')
    })
    expect(result.current.sortDir).toBe('desc')
    expect(result.current.filteredItems[0].mc).toBe('SC-368M')
    expect(result.current.filteredItems[2].mc).toBe('DA-306M')
  })

  it('clears all active filters on handleClearAllFilters', () => {
    const { result } = renderHook(() => usePMMonthlyScheduleFilters(mockItems))

    act(() => {
      result.current.setSearchQuery('test')
      result.current.handleToggleStatus('SCHEDULED')
      result.current.handleToggleLocation('GMK1')
      result.current.handleToggleSort('mc')
    })
    expect(result.current.hasActiveFilters).toBe(true)

    act(() => {
      result.current.handleClearAllFilters()
    })
    expect(result.current.searchQuery).toBe('')
    expect(result.current.selectedStatuses).toEqual(['ALL'])
    expect(result.current.selectedLocations).toEqual(['ALL'])
    expect(result.current.sortKey).toBe('')
    expect(result.current.hasActiveFilters).toBe(false)
  })

  it('toggles accordion and persists state to localStorage', () => {
    const { result } = renderHook(() => usePMMonthlyScheduleFilters(mockItems))

    expect(result.current.isFilterOpen).toBe(false)

    act(() => {
      result.current.toggleAccordion()
    })
    expect(result.current.isFilterOpen).toBe(true)
    expect(localStorage.getItem('pm_monthly_schedule_filter_open')).toBe('true')

    act(() => {
      result.current.toggleAccordion()
    })
    expect(result.current.isFilterOpen).toBe(false)
    expect(localStorage.getItem('pm_monthly_schedule_filter_open')).toBe('false')
  })
})
