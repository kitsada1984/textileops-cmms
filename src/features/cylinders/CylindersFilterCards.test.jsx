import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import CylindersFilterCards from './CylindersFilterCards'

const createMockProps = (overrides = {}) => ({
  isMobile: false,
  totalCount: 122,
  sortOptions: [
    { key: 'Standard', label: 'มาตรฐาน Mc' },
    { key: 'NewMC', label: 'เครื่องปัจจุบัน' },
    { key: 'Status_Now', label: 'สถานะ' },
    { key: 'Location', label: 'ตำแหน่ง' },
    { key: 'Type', label: 'ประเภท' },
    { key: 'Manufacturer', label: 'ผู้ผลิต' },
    { key: 'Diameter', label: 'เส้นผ่าศูนย์' },
    { key: 'Gauge', label: 'เกจ' },
    { key: 'Machine_Ref', label: 'อ้างอิงกระบอก' },
  ],
  activeSortKey: 'Standard',
  activeSortDir: 'asc',
  onToggleSort: vi.fn(),
  onSetSortDir: vi.fn(),
  statusStats: [
    { key: 'STANDARD', label: 'มาตรฐาน', count: 97 },
    { key: 'RESERVE', label: 'สำรอง', count: 15 },
    { key: 'SCRAP', label: 'ตัดทิ้ง', count: 10 },
  ],
  locationStats: [
    { name: 'KNITTING-A', count: 60 },
    { name: 'KNITTING-B', count: 62 },
  ],
  typeStats: [
    { type: 'D', shortLabel: 'Double', count: 70 },
    { type: 'S', shortLabel: 'Single', count: 52 },
  ],
  manufacturerStats: [
    { name: 'Mayer', count: 80 },
    { name: 'Wellknit', count: 42 },
  ],
  diameterStats: [
    { dia: '30', label: '30"', count: 50 },
    { dia: '34', label: '34"', count: 72 },
  ],
  gaugeStats: [
    { gauge: '24', label: '24G', count: 82 },
    { gauge: '28', label: '28G', count: 40 },
  ],
  machineRefStats: [
    { ref: 'In-use-GMK1', count: 45 },
    { ref: 'Spare-GMK1', count: 12 },
  ],
  activeStatusFilters: [],
  activeLocationFilters: [],
  activeTypeFilters: [],
  activeManufacturerFilters: [],
  activeDiameterFilters: [],
  activeGaugeFilters: [],
  activeMachineRefFilters: [],
  toggleStatusFilter: vi.fn(),
  toggleLocationFilter: vi.fn(),
  toggleTypeFilter: vi.fn(),
  toggleManufacturerFilter: vi.fn(),
  toggleDiameterFilter: vi.fn(),
  toggleGaugeFilter: vi.fn(),
  toggleMachineRefFilter: vi.fn(),
  clearCategoryFilter: vi.fn(),
  ...overrides,
})

describe('CylindersFilterCards', () => {
  it('renders all 8 categories (Sort + 7 Filters) and calls toggle handlers', () => {
    const onToggleSort = vi.fn()
    const onSetSortDir = vi.fn()
    const toggleStatusFilter = vi.fn()
    const toggleLocationFilter = vi.fn()
    const toggleTypeFilter = vi.fn()
    const toggleManufacturerFilter = vi.fn()
    const toggleDiameterFilter = vi.fn()
    const toggleGaugeFilter = vi.fn()
    const toggleMachineRefFilter = vi.fn()
    const clearCategoryFilter = vi.fn()

    const props = createMockProps({
      onToggleSort,
      onSetSortDir,
      toggleStatusFilter,
      toggleLocationFilter,
      toggleTypeFilter,
      toggleManufacturerFilter,
      toggleDiameterFilter,
      toggleGaugeFilter,
      toggleMachineRefFilter,
      clearCategoryFilter,
    })

    render(<CylindersFilterCards {...props} />)

    // 1. Sort row
    expect(screen.getByText('จัดเรียง:')).toBeInTheDocument()
    const newMcSortBtn = screen.getByRole('button', { name: /^เครื่องปัจจุบัน$/ })
    fireEvent.click(newMcSortBtn)
    expect(onToggleSort).toHaveBeenCalledWith('NewMC')

    // Asc / Desc toggle
    const sortDirBtn = screen.getByTitle(/เรียงจากน้อยไปมาก/i)
    fireEvent.click(sortDirBtn)
    expect(onSetSortDir).toHaveBeenCalledWith('desc')

    // 2. Status row
    expect(screen.getByText('สถานะ:')).toBeInTheDocument()
    const stdStatusBtn = screen.getByRole('button', { name: /^มาตรฐาน 97$/ })
    fireEvent.click(stdStatusBtn)
    expect(toggleStatusFilter).toHaveBeenCalledWith('STANDARD')

    // Clear status
    const allStatusBtn = screen.getByRole('button', { name: /ทั้งหมด \(122\)/ })
    fireEvent.click(allStatusBtn)
    expect(clearCategoryFilter).toHaveBeenCalledWith('Status_Now')

    // 3. Location row
    expect(screen.getByText('ตำแหน่ง:')).toBeInTheDocument()
    const locBtn = screen.getByRole('button', { name: /KNITTING-A/ })
    fireEvent.click(locBtn)
    expect(toggleLocationFilter).toHaveBeenCalledWith('KNITTING-A')

    // 4. Type row
    expect(screen.getByText('ประเภท:')).toBeInTheDocument()
    const typeBtn = screen.getByRole('button', { name: /Double/ })
    fireEvent.click(typeBtn)
    expect(toggleTypeFilter).toHaveBeenCalledWith('D')

    // 5. Manufacturer row
    expect(screen.getByText('ผู้ผลิต:')).toBeInTheDocument()
    const mfrBtn = screen.getByRole('button', { name: /Mayer/ })
    fireEvent.click(mfrBtn)
    expect(toggleManufacturerFilter).toHaveBeenCalledWith('Mayer')

    // 6. Diameter row
    expect(screen.getByText('เส้นผ่าศูนย์:')).toBeInTheDocument()
    const diaBtn = screen.getByRole('button', { name: /30"/ })
    fireEvent.click(diaBtn)
    expect(toggleDiameterFilter).toHaveBeenCalledWith('30')

    // 7. Gauge row
    expect(screen.getByText('เกจ:')).toBeInTheDocument()
    const gaugeBtn = screen.getByRole('button', { name: /24G/ })
    fireEvent.click(gaugeBtn)
    expect(toggleGaugeFilter).toHaveBeenCalledWith('24')

    // 8. Machine_Ref row
    expect(screen.getByText('อ้างอิงกระบอก:')).toBeInTheDocument()
    const refBtn = screen.getByRole('button', { name: /In-use-GMK1/ })
    fireEvent.click(refBtn)
    expect(toggleMachineRefFilter).toHaveBeenCalledWith('In-use-GMK1')
  })

  it('renders active pill styles when multi-select items are active', () => {
    const props = createMockProps({
      activeSortKey: 'Gauge',
      activeSortDir: 'desc',
      activeStatusFilters: ['standard'],
      activeLocationFilters: ['knitting-a'],
      activeTypeFilters: ['d'],
      activeManufacturerFilters: ['mayer'],
      activeDiameterFilters: ['30'],
      activeGaugeFilters: ['24'],
      activeMachineRefFilters: ['in-use-gmk1'],
    })

    render(<CylindersFilterCards {...props} />)

    // Verify sort shows descending arrow
    expect(screen.getByText('↓')).toBeInTheDocument()

    // Verify active status card
    const stdBtn = screen.getByRole('button', { name: /^มาตรฐาน 97$/ })
    expect(stdBtn.className).toContain('bg-emerald-600')

    // Verify active location card
    const locBtn = screen.getByRole('button', { name: /KNITTING-A/ })
    expect(locBtn.className).toContain('bg-indigo-600')

    // Verify active type card
    const typeBtn = screen.getByRole('button', { name: /Double/ })
    expect(typeBtn.className).toContain('bg-blue-600')

    // Verify active manufacturer card
    const mfrBtn = screen.getByRole('button', { name: /Mayer/ })
    expect(mfrBtn.className).toContain('bg-purple-600')

    // Verify active diameter card
    const diaBtn = screen.getByRole('button', { name: /30"/ })
    expect(diaBtn.className).toContain('bg-teal-600')

    // Verify active gauge card
    const gaugeBtn = screen.getByRole('button', { name: /24G/ })
    expect(gaugeBtn.className).toContain('bg-pink-600')

    // Verify active machine ref card
    const refBtn = screen.getByRole('button', { name: /In-use-GMK1/ })
    expect(refBtn.className).toContain('bg-cyan-600')
  })

  it('supports isMobile=true with horizontal scroll layout', () => {
    const props = createMockProps({
      isMobile: true,
    })

    const { container } = render(<CylindersFilterCards {...props} />)
    const scrollContainers = container.querySelectorAll('.overflow-x-auto')
    expect(scrollContainers.length).toBeGreaterThan(0)
  })
})
