import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import MachinesFilterCards from './MachinesFilterCards'

const mockLogic = (overrides = {}) => ({
  t: (k) => k,
  stats: {
    total: 93,
    running: 90,
    maintenance: 3,
    uniqueLocations: 3,
    locationStats: [
      { name: 'GK1', count: 42 },
      { name: 'GK3', count: 20 },
      { name: 'GK4', count: 31 },
    ],
  },
  statusStats: [
    { key: 'RUNNING', label: 'ปกติ', count: 90 },
    { key: 'MAINTENANCE', label: 'ซ่อม/หยุด', count: 3 },
  ],
  typeStats: [
    { type: 'D', label: 'Double', shortLabel: 'Double', count: 53 },
    { type: 'S', label: 'Single', shortLabel: 'Single', count: 31 },
    { type: 'Jac.', label: 'Jacquard', shortLabel: 'Jacquard', count: 9 },
  ],
  manufacturerStats: [
    { name: 'Pai Lung', count: 50 },
    { name: 'Mayer', count: 43 },
  ],
  diameterStats: [
    { dia: '30', label: '30"', count: 40 },
    { dia: '34', label: '34"', count: 53 },
  ],
  gaugeStats: [
    { gauge: '24', label: '24G', count: 60 },
    { gauge: '28', label: '28G', count: 33 },
  ],
  sortOptions: [
    { key: 'Mc', label: 'รหัสเครื่อง' },
    { key: 'Location', label: 'โซน' },
    { key: 'Type', label: 'ประเภท' },
    { key: 'Manufacturer', label: 'ผู้ผลิต' },
    { key: 'Diameter', label: 'ขนาด' },
    { key: 'Gauge', label: 'เกจ' },
  ],
  filterSort: { sort: { key: 'Mc', dir: 'asc' }, filters: {} },
  activeLocationFilters: [],
  activeTypeFilters: [],
  activeStatusFilters: [],
  activeManufacturerFilters: [],
  activeDiameterFilters: [],
  activeGaugeFilters: [],
  toggleLocationFilter: vi.fn(),
  toggleTypeFilter: vi.fn(),
  toggleStatusFilter: vi.fn(),
  toggleManufacturerFilter: vi.fn(),
  toggleDiameterFilter: vi.fn(),
  toggleGaugeFilter: vi.fn(),
  clearCategoryFilter: vi.fn(),
  toggleSort: vi.fn(),
  setSortDir: vi.fn(),
  ...overrides,
})

describe('MachinesFilterCards', () => {
  it('renders all 7 categories and calls corresponding toggle handlers on click', () => {
    const toggleLocationFilter = vi.fn()
    const toggleTypeFilter = vi.fn()
    const toggleStatusFilter = vi.fn()
    const toggleManufacturerFilter = vi.fn()
    const toggleDiameterFilter = vi.fn()
    const toggleGaugeFilter = vi.fn()
    const toggleSort = vi.fn()
    const clearCategoryFilter = vi.fn()

    const logic = mockLogic({
      toggleLocationFilter,
      toggleTypeFilter,
      toggleStatusFilter,
      toggleManufacturerFilter,
      toggleDiameterFilter,
      toggleGaugeFilter,
      toggleSort,
      clearCategoryFilter,
    })

    render(<MachinesFilterCards logic={logic} isMobile={false} />)

    // 1. Sort row
    expect(screen.getByText('จัดเรียง:')).toBeInTheDocument()
    const mfrSortBtn = screen.getByRole('button', { name: /^ผู้ผลิต$/ })
    fireEvent.click(mfrSortBtn)
    expect(toggleSort).toHaveBeenCalledWith('Manufacturer')

    // 2. Status row
    expect(screen.getByText('สถานะ:')).toBeInTheDocument()
    const runningBtn = screen.getByRole('button', { name: /ปกติ/ })
    fireEvent.click(runningBtn)
    expect(toggleStatusFilter).toHaveBeenCalledWith('RUNNING')

    // 3. Zone row
    expect(screen.getByText('โซน:')).toBeInTheDocument()
    const allZonesBtn = screen.getByRole('button', { name: /ทุกโซน/ })
    fireEvent.click(allZonesBtn)
    expect(clearCategoryFilter).toHaveBeenCalledWith('Location')

    // 4. Type row
    expect(screen.getByText('ประเภท:')).toBeInTheDocument()
    const singleTypeBtn = screen.getByRole('button', { name: /Single/ })
    fireEvent.click(singleTypeBtn)
    expect(toggleTypeFilter).toHaveBeenCalledWith('S')

    // 5. Manufacturer row
    expect(screen.getByText('ผู้ผลิต:')).toBeInTheDocument()
    const paiLungBtn = screen.getByRole('button', { name: /Pai Lung/ })
    fireEvent.click(paiLungBtn)
    expect(toggleManufacturerFilter).toHaveBeenCalledWith('Pai Lung')

    // 6. Diameter row
    expect(screen.getByText('ขนาด:')).toBeInTheDocument()
    const diaBtn = screen.getByRole('button', { name: /30"/ })
    fireEvent.click(diaBtn)
    expect(toggleDiameterFilter).toHaveBeenCalledWith('30')

    // 7. Gauge row
    expect(screen.getByText('เกจ:')).toBeInTheDocument()
    const gaugeBtn = screen.getByRole('button', { name: /24G/ })
    fireEvent.click(gaugeBtn)
    expect(toggleGaugeFilter).toHaveBeenCalledWith('24')
  })

  it('renders active highlights when filters are selected', () => {
    const logic = mockLogic({
      activeLocationFilters: ['gk1', 'gk3'],
      activeStatusFilters: ['RUNNING'],
      activeTypeFilters: ['s'],
      activeManufacturerFilters: ['mayer'],
      filterSort: {
        sort: { key: 'Location', dir: 'desc' },
        filters: { Location: ['GK1', 'GK3'] },
      },
    })

    render(<MachinesFilterCards logic={logic} isMobile={false} />)

    // Check that sort indicator shows down arrow
    expect(screen.getByText('↓')).toBeInTheDocument()

    // GK1 and GK3 buttons have active style
    const gk1Btn = screen.getByRole('button', { name: /GK1 \(42\)/ })
    expect(gk1Btn.className).toContain('bg-indigo-600')
  })
})
