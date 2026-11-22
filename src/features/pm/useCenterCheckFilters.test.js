// src/features/pm/useCenterCheckFilters.test.js

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import {
  useCenterCheckFilters,
  toggleMultiFilter,
  matchesMultiFilter,
} from './useCenterCheckFilters'

const mockRecords = [
  { id: '1', doc_no: 'CC-01', mc: 'MC-01', type: 'Single', status: 'ผ่าน', mechanic: 'ช.หนึ่ง', serial: 'S-100' },
  { id: '2', doc_no: 'CC-02', mc: 'MC-02', type: 'Double', status: 'ผ่าน', mechanic: 'ช.สอง', serial: 'S-200' },
  { id: '3', doc_no: 'CC-03', mc: 'MC-01', type: 'Single', status: 'ไม่ผ่าน', mechanic: 'ช.สาม', serial: 'S-300' },
  { id: '4', doc_no: 'CC-04', mc: 'MC-10', type: 'Double', status: 'ผ่าน', mechanic: 'ช.หนึ่ง', serial: 'S-400' },
]

describe('toggleMultiFilter', () => {
  it('resets to ["ALL"] when key is "ALL"', () => {
    expect(toggleMultiFilter(['MC-01'], 'ALL')).toEqual(['ALL'])
  })

  it('adds key if not present and removes "ALL"', () => {
    expect(toggleMultiFilter(['ALL'], 'MC-01')).toEqual(['MC-01'])
    expect(toggleMultiFilter(['MC-01'], 'MC-02')).toEqual(['MC-01', 'MC-02'])
  })

  it('removes key if already present, and returns ["ALL"] if empty', () => {
    expect(toggleMultiFilter(['MC-01', 'MC-02'], 'MC-01')).toEqual(['MC-02'])
    expect(toggleMultiFilter(['MC-01'], 'MC-01')).toEqual(['ALL'])
  })

  it('returns ["ALL"] if allKeys are selected', () => {
    expect(toggleMultiFilter(['MC-01'], 'MC-02', ['MC-01', 'MC-02'])).toEqual(['ALL'])
  })
})

describe('matchesMultiFilter', () => {
  it('returns true when filter contains "ALL" or is empty', () => {
    expect(matchesMultiFilter('MC-01', ['ALL'])).toBe(true)
    expect(matchesMultiFilter('MC-01', [])).toBe(true)
  })

  it('returns true when value matches any item in filterList', () => {
    expect(matchesMultiFilter('MC-01', ['MC-01', 'MC-02'])).toBe(true)
    expect(matchesMultiFilter('MC-03', ['MC-01', 'MC-02'])).toBe(false)
  })
})

describe('useCenterCheckFilters', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
  })

  it('initializes with default values and derives stats correctly', () => {
    const { result } = renderHook(() => useCenterCheckFilters(mockRecords))

    expect(result.current.search).toBe('')
    expect(result.current.selectedMcs).toEqual(['ALL'])
    expect(result.current.selectedTypes).toEqual(['ALL'])
    expect(result.current.selectedStatuses).toEqual(['ALL'])
    expect(result.current.sortKey).toBe('')
    expect(result.current.sortDir).toBe('asc')
    expect(result.current.isFilterOpen).toBe(false)
    expect(result.current.filteredRecords).toHaveLength(4)
    expect(result.current.hasActiveFilters).toBe(false)

    // Check stats
    expect(result.current.mcStats).toEqual([
      { key: 'MC-01', label: 'MC-01', count: 2 },
      { key: 'MC-02', label: 'MC-02', count: 1 },
      { key: 'MC-10', label: 'MC-10', count: 1 },
    ])

    expect(result.current.typeStats).toEqual([
      { key: 'Single', label: 'Single Jersey', count: 2 },
      { key: 'Double', label: 'Double Jersey', count: 2 },
    ])

    expect(result.current.statusStats).toEqual([
      { key: 'ผ่าน', label: 'ผ่านเกณฑ์', count: 3 },
      { key: 'ไม่ผ่าน', label: 'ไม่ผ่านเกณฑ์', count: 1 },
    ])
  })

  it('filters by search query', () => {
    const { result } = renderHook(() => useCenterCheckFilters(mockRecords))

    act(() => {
      result.current.setSearch('ช.หนึ่ง')
    })

    expect(result.current.filteredRecords).toHaveLength(2)
    expect(result.current.hasActiveFilters).toBe(true)
  })

  it('filters by machine (MC) multi-select', () => {
    const { result } = renderHook(() => useCenterCheckFilters(mockRecords))

    act(() => {
      result.current.handleToggleMc('MC-01')
    })

    expect(result.current.selectedMcs).toEqual(['MC-01'])
    expect(result.current.filteredRecords).toHaveLength(2)
    expect(result.current.hasActiveFilters).toBe(true)

    // Add MC-02
    act(() => {
      result.current.handleToggleMc('MC-02')
    })
    expect(result.current.selectedMcs).toEqual(['MC-01', 'MC-02'])
    expect(result.current.filteredRecords).toHaveLength(3)

    // Clear MCs
    act(() => {
      result.current.handleClearMcs()
    })
    expect(result.current.selectedMcs).toEqual(['ALL'])
    expect(result.current.filteredRecords).toHaveLength(4)
  })

  it('filters by type and status multi-select', () => {
    const { result } = renderHook(() => useCenterCheckFilters(mockRecords))

    act(() => {
      result.current.handleToggleType('Single')
      result.current.handleToggleStatus('ผ่าน')
    })

    expect(result.current.filteredRecords).toHaveLength(1)
    expect(result.current.filteredRecords[0].doc_no).toBe('CC-01')
  })

  it('sorts by mc, type, and status with direction toggle', () => {
    const { result } = renderHook(() => useCenterCheckFilters(mockRecords))

    // Sort by MC asc
    act(() => {
      result.current.handleToggleSort('mc')
    })
    expect(result.current.sortKey).toBe('mc')
    expect(result.current.sortDir).toBe('asc')
    expect(result.current.filteredRecords.map((r) => r.mc)).toEqual([
      'MC-01',
      'MC-01',
      'MC-02',
      'MC-10',
    ])

    // Toggle same key -> desc
    act(() => {
      result.current.handleToggleSort('mc')
    })
    expect(result.current.sortDir).toBe('desc')
    expect(result.current.filteredRecords.map((r) => r.mc)).toEqual([
      'MC-10',
      'MC-02',
      'MC-01',
      'MC-01',
    ])

    // Change to status -> asc
    act(() => {
      result.current.handleToggleSort('status')
    })
    expect(result.current.sortKey).toBe('status')
    expect(result.current.sortDir).toBe('asc')
  })

  it('clears all filters correctly', () => {
    const { result } = renderHook(() => useCenterCheckFilters(mockRecords))

    act(() => {
      result.current.setSearch('test')
      result.current.handleToggleMc('MC-01')
      result.current.handleToggleSort('mc')
    })

    expect(result.current.hasActiveFilters).toBe(true)

    act(() => {
      result.current.handleClearAllFilters()
    })

    expect(result.current.search).toBe('')
    expect(result.current.selectedMcs).toEqual(['ALL'])
    expect(result.current.sortKey).toBe('')
    expect(result.current.hasActiveFilters).toBe(false)
  })

  it('toggles accordion and persists in localStorage', () => {
    const { result } = renderHook(() => useCenterCheckFilters(mockRecords))

    expect(result.current.isFilterOpen).toBe(false)

    act(() => {
      result.current.toggleAccordion()
    })

    expect(result.current.isFilterOpen).toBe(true)
    expect(localStorage.getItem('gemma_center_check_filter_open')).toBe('true')

    act(() => {
      result.current.toggleAccordion()
    })

    expect(result.current.isFilterOpen).toBe(false)
    expect(localStorage.getItem('gemma_center_check_filter_open')).toBe('false')
  })
})
