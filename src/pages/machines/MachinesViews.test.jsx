import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import MachinesMobileView from './MachinesMobileView'
import MachinesTabletView from './MachinesTabletView'
import MachinesDesktopView from './MachinesDesktopView'

const mockLogic = (overrides = {}) => ({
  t: (k) => k,
  canAdd: true,
  canEdit: true,
  canDelete: true,
  loading: false,
  load: vi.fn(),
  stats: {
    total: 2,
    running: 2,
    maintenance: 0,
    uniqueLocations: 2,
    locationStats: [
      { name: 'GK1', count: 1 },
      { name: 'GK3', count: 1 },
    ],
  },
  typeStats: [
    { type: 'S', label: 'Single (S)', shortLabel: 'Single · S', count: 1 },
    { type: 'D', label: 'Double (D)', shortLabel: 'Double · D', count: 1 },
  ],
  search: '',
  setSearch: vi.fn(),
  filterSort: { sort: { key: '', dir: 'asc' }, filters: {} },
  setFilterSort: vi.fn(),
  FS_COLS: [],
  displayRows: [
    {
      _id: '1',
      id: 1,
      Mc: 'SC-368M',
      mc_no: 'SC-368M',
      Location: 'GK1',
      location: 'GK1',
      brand: 'SAN DA',
      Manufacturer: 'SAN DA',
      model: 'SD-368',
      type: 'S',
      Type: 'S',
      status: 'RUNNING',
      Status: 'RUNNING',
    },
    {
      _id: '2',
      id: 2,
      Mc: 'LA341M',
      mc_no: 'LA341M',
      Location: 'GK3',
      location: 'GK3',
      brand: 'ORIZIO',
      Manufacturer: 'ORIZIO',
      model: 'CMO',
      type: 'D',
      Type: 'D',
      status: 'RUNNING',
      Status: 'RUNNING',
    },
  ],
  data: [],
  cols: [
    { key: 'mc_no', label: 'M/C No.', render: (m) => m.mc_no },
    { key: 'location', label: 'Location', render: (m) => m.location },
    { key: 'type', label: 'Type', render: (m) => m.type },
  ],
  summary: { total: 2 },
  showSummary: true,
  setShowSummary: vi.fn(),
  openNew: vi.fn(),
  openEdit: vi.fn(),
  del: vi.fn(),
  setDetailRec: vi.fn(),
  setPdfItem: vi.fn(),
  setPreviewImageModal: vi.fn(),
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

describe('Machines Views Render Characterization', () => {
  describe('MachinesMobileView', () => {
    it('renders without ReferenceError and displays Layers icon label in mobile view', () => {
      const logic = mockLogic()
      render(<MachinesMobileView logic={logic} />)

      // Expand collapsible filter
      fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/i }))

      // Verify machine type label with Layers icon exists and renders
      expect(screen.getByText(/ประเภท:/)).toBeInTheDocument()
      expect(screen.getByText('SC-368M')).toBeInTheDocument()
      expect(screen.getByText('LA341M')).toBeInTheDocument()
    })

    it('renders loading state cleanly in mobile view', () => {
      const logic = mockLogic({ loading: true, displayRows: [] })
      render(<MachinesMobileView logic={logic} />)

      expect(screen.getByText('loading')).toBeInTheDocument()
    })

    it('renders unified collapsible filter box and toggles collapse/expand on header click', () => {
      const clearAllFilters = vi.fn()
      const logic = mockLogic({ hasActiveFilters: true, clearAllFilters })
      render(<MachinesMobileView logic={logic} />)

      // Header is rendered with title and active badge
      expect(screen.getByText('ค้นหา & ตัวกรอง')).toBeInTheDocument()
      expect(screen.getByText(/กำลังกรอง/)).toBeInTheDocument()

      // Initially collapsed
      expect(screen.queryByTestId('machines-mobile-filter-content')).not.toBeInTheDocument()

      // Click header toggle to expand
      const toggleBtn = screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/i })
      fireEvent.click(toggleBtn)
      expect(screen.getByTestId('machines-mobile-filter-content')).toBeInTheDocument()

      // Click again to collapse
      fireEvent.click(toggleBtn)
      expect(screen.queryByTestId('machines-mobile-filter-content')).not.toBeInTheDocument()

      // Expand again to test header clear button inside or on header
      fireEvent.click(toggleBtn)
      const clearBtn = screen.getByTitle('ล้างตัวกรองทั้งหมด')
      fireEvent.click(clearBtn)
      expect(clearAllFilters).toHaveBeenCalledTimes(1)
    })
  })

  describe('MachinesTabletView', () => {
    it('renders cards cleanly in tablet view', () => {
      const logic = mockLogic()
      render(<MachinesTabletView logic={logic} />)

      expect(screen.getByText('SC-368M')).toBeInTheDocument()
      expect(screen.getByText('LA341M')).toBeInTheDocument()
    })

    it('renders loading state with RefreshCw without ReferenceError in tablet view', () => {
      const logic = mockLogic({ loading: true, displayRows: [] })
      render(<MachinesTabletView logic={logic} />)

      expect(screen.getByText('loading')).toBeInTheDocument()
    })
  })

  describe('MachinesDesktopView', () => {
    it('renders desktop table cleanly', () => {
      const logic = mockLogic()
      render(<MachinesDesktopView logic={logic} />)

      expect(screen.getByText('SC-368M')).toBeInTheDocument()
      expect(screen.getByText('LA341M')).toBeInTheDocument()
    })

    it('renders loading state with RefreshCw without ReferenceError in desktop view', () => {
      const logic = mockLogic({ loading: true, displayRows: [] })
      render(<MachinesDesktopView logic={logic} />)

      expect(screen.getByText('loading')).toBeInTheDocument()
    })
  })
})
