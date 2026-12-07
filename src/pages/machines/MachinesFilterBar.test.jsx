import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MachinesFilterBar from './MachinesFilterBar'

const mockLogic = (overrides = {}) => ({
  t: (k) => k,
  canAdd: true,
  loading: false,
  load: vi.fn(),
  stats: {
    total: 93,
    running: 93,
    maintenance: 0,
    uniqueLocations: 3,
    locationStats: [
      { name: 'GK1', count: 12 },
      { name: 'GK3', count: 25 },
      { name: 'GK4', count: 56 },
    ],
  },
  typeStats: [
    { type: 'S', label: 'Single (S)', shortLabel: 'Single · S', count: 54 },
    { type: 'D', label: 'Double (D)', shortLabel: 'Double · D', count: 32 },
    { type: 'Jac.', label: 'Jacquard (Jac.)', shortLabel: 'Jacquard · Jac.', count: 7 },
  ],
  search: '',
  setSearch: vi.fn(),
  filterSort: { sort: { key: '', dir: 'asc' }, filters: {} },
  setFilterSort: vi.fn(),
  FS_COLS: [],
  displayRows: Array(93).fill({}),
  data: Array(93).fill({}),
  openNew: vi.fn(),
  toggleLocationFilter: vi.fn(),
  activeLocationFilters: [],
  quickStatus: 'ALL',
  setQuickStatus: vi.fn(),
  quickType: 'ALL',
  setQuickType: vi.fn(),
  toggleTypeFilter: vi.fn(),
  hasActiveFilters: false,
  clearAllFilters: vi.fn(),
  ...overrides,
})

describe('MachinesFilterBar', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
  })
  it('renders search input and multi-pill filters for zones and machine types', () => {
    const logic = mockLogic()
    render(<MachinesFilterBar logic={logic} />)
    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))

    // Search input
    expect(screen.getByPlaceholderText('mc_search_ph')).toBeInTheDocument()

    // Zone Pills
    expect(screen.getByRole('button', { name: /ทุกโซน/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /GK1 \(12\)/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /GK3 \(25\)/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /GK4 \(56\)/ })).toBeInTheDocument()

    // Type Pills
    expect(screen.getByRole('button', { name: /ทุกประเภท/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Single · S \(54\)/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Double · D \(32\)/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Jacquard · Jac\. \(7\)/ })).toBeInTheDocument()
  })

  it('triggers toggleLocationFilter when zone pill is clicked', () => {
    const toggleLocationFilter = vi.fn()
    const logic = mockLogic({ toggleLocationFilter })
    render(<MachinesFilterBar logic={logic} />)
    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))

    const gk3Btn = screen.getByRole('button', { name: /GK3 \(25\)/ })
    fireEvent.click(gk3Btn)

    expect(toggleLocationFilter).toHaveBeenCalledWith('GK3')
  })

  it('triggers toggleTypeFilter when machine type pill is clicked', () => {
    const toggleTypeFilter = vi.fn()
    const logic = mockLogic({ toggleTypeFilter })
    render(<MachinesFilterBar logic={logic} />)
    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))

    const singleBtn = screen.getByRole('button', { name: /Single · S \(54\)/ })
    fireEvent.click(singleBtn)

    expect(toggleTypeFilter).toHaveBeenCalledWith('S')
  })

  it('renders active tags and handles clear all filters', () => {
    const clearAllFilters = vi.fn()
    const setQuickStatus = vi.fn()
    const setSearch = vi.fn()
    const logic = mockLogic({
      hasActiveFilters: true,
      search: 'LA341',
      quickStatus: 'RUNNING',
      quickType: 'S',
      activeLocationFilters: ['gk3'],
      clearAllFilters,
      setQuickStatus,
      setSearch,
      displayRows: Array(16).fill({}),
    })

    render(<MachinesFilterBar logic={logic} />)
    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))

    // Displays active badges
    expect(screen.getByText(/ค้นหา: "LA341"/)).toBeInTheDocument()
    expect(screen.getByText(/สถานะ: ปกติ \(Running\)/)).toBeInTheDocument()
    expect(screen.getByText(/📍 โซน: GK3/)).toBeInTheDocument()
    expect(screen.getByText(/🧶 ประเภท: S/)).toBeInTheDocument()
    expect(
      screen.getByText((_, el) => el?.tagName === 'SPAN' && /แสดง\s*16\s*จาก 93 เครื่อง/.test(el.textContent || ''))
    ).toBeInTheDocument()

    // Clear all button
    const clearBtn = screen.getByRole('button', { name: /ล้างตัวกรองทั้งหมด/ })
    fireEvent.click(clearBtn)
    expect(clearAllFilters).toHaveBeenCalled()

    // Individual tag clears
    const clearSearchBtn = screen.getByTitle('ยกเลิกตัวกรองคำค้นหา')
    fireEvent.click(clearSearchBtn)
    expect(setSearch).toHaveBeenCalledWith('')

    const clearStatusBtn = screen.getByTitle('ล้างตัวกรองสถานะ')
    fireEvent.click(clearStatusBtn)
    expect(setQuickStatus).toHaveBeenCalledWith('ALL')
  })

  it('toggles collapsible accordion and persists state to localStorage', () => {
    localStorage.clear()
    const logic = mockLogic()
    render(<MachinesFilterBar logic={logic} />)

    // Initially collapsed
    expect(screen.queryByTestId('machines-filter-bar-content')).not.toBeInTheDocument()

    // Click accordion header to expand
    const accordionBtn = screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ })
    fireEvent.click(accordionBtn)

    // Content is expanded
    expect(screen.getByTestId('machines-filter-bar-content')).toBeInTheDocument()
    expect(screen.getByText('93 เครื่อง')).toBeInTheDocument()
    expect(localStorage.getItem('machines_filter_open')).toBe('true')

    // Click again to collapse
    fireEvent.click(accordionBtn)
    expect(screen.queryByTestId('machines-filter-bar-content')).not.toBeInTheDocument()
    expect(localStorage.getItem('machines_filter_open')).toBe('false')
  })

  it('OLD-4: renders desktop Add Machine button using existing mc_add translation key instead of missing mc_btn_add', () => {
    const t = vi.fn((k) => (k === 'mc_add' ? 'เพิ่มเครื่องจักร' : k))
    const logic = mockLogic({ t, canAdd: true })
    render(<MachinesFilterBar logic={logic} />)
    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))

    expect(screen.getByRole('button', { name: 'เพิ่มเครื่องจักร' })).toBeInTheDocument()
    expect(t).not.toHaveBeenCalledWith('mc_btn_add')
  })
})
