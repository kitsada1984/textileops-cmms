import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import SparePartsFilterCards from './SparePartsFilterCards'

describe('SparePartsFilterCards', () => {
  const defaultProps = {
    totalCount: 15,
    sortOptions: [
      { key: 'Part_Code', label: 'รหัสอะไหล่' },
      { key: 'Stock_Qty', label: 'สต็อกคงเหลือ' },
    ],
    activeSortKey: 'Part_Code',
    activeSortDir: 'asc',
    onToggleSort: vi.fn(),
    onSetSortDir: vi.fn(),
    statusStats: [
      { key: 'IN_STOCK', label: 'มีของ', count: 10 },
      { key: 'LOW_STOCK', label: 'สต็อกต่ำ', count: 3 },
      { key: 'OUT_OF_STOCK', label: 'หมดสต็อก', count: 2 },
    ],
    categoryStats: [
      { category: 'ลูกปืน', count: 8 },
      { category: 'สายพาน', count: 5 },
      { category: 'ออยล์ซีล', count: 2 },
    ],
    locationStats: [
      { location: 'คลังหลัก', count: 12 },
      { location: 'คลังย่อย', count: 3 },
    ],
    activeStatusFilters: [],
    activeCategoryFilters: [],
    activeLocationFilters: [],
    toggleStatusFilter: vi.fn(),
    toggleCategoryFilter: vi.fn(),
    toggleLocationFilter: vi.fn(),
    clearCategoryFilter: vi.fn(),
  }

  it('renders all 4 horizontal slide pill rows with proper testids and content', () => {
    render(<SparePartsFilterCards {...defaultProps} />)

    expect(screen.getByTestId('spare-sort-pill-row')).toBeInTheDocument()
    expect(screen.getByTestId('spare-status-pill-row')).toBeInTheDocument()
    expect(screen.getByTestId('spare-category-pill-row')).toBeInTheDocument()
    expect(screen.getByTestId('spare-location-pill-row')).toBeInTheDocument()

    // Sort buttons
    expect(screen.getByRole('button', { name: /รหัสอะไหล่/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /สต็อกคงเหลือ/ })).toBeInTheDocument()

    // Status buttons
    expect(screen.getByRole('button', { name: /มีของ/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /สต็อกต่ำ/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /หมดสต็อก/ })).toBeInTheDocument()

    // Category buttons
    expect(screen.getByRole('button', { name: /ลูกปืน/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /สายพาน/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /ออยล์ซีล/ })).toBeInTheDocument()

    // Location buttons
    expect(screen.getByRole('button', { name: /คลังหลัก/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /คลังย่อย/ })).toBeInTheDocument()
  })

  it('triggers onToggleSort and onSetSortDir when sort pills and dir button are clicked', () => {
    const onToggleSort = vi.fn()
    const onSetSortDir = vi.fn()
    render(
      <SparePartsFilterCards
        {...defaultProps}
        onToggleSort={onToggleSort}
        onSetSortDir={onSetSortDir}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /สต็อกคงเหลือ/ }))
    expect(onToggleSort).toHaveBeenCalledWith('Stock_Qty')

    fireEvent.click(screen.getByRole('button', { name: /น้อย→มาก/ }))
    expect(onSetSortDir).toHaveBeenCalledWith('desc')
  })

  it('triggers toggleStatusFilter when a status pill is clicked', () => {
    const toggleStatusFilter = vi.fn()
    render(
      <SparePartsFilterCards
        {...defaultProps}
        toggleStatusFilter={toggleStatusFilter}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /มีของ/ }))
    expect(toggleStatusFilter).toHaveBeenCalledWith('IN_STOCK')
  })

  it('triggers toggleCategoryFilter when a category pill is clicked', () => {
    const toggleCategoryFilter = vi.fn()
    render(
      <SparePartsFilterCards
        {...defaultProps}
        toggleCategoryFilter={toggleCategoryFilter}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /ลูกปืน/ }))
    expect(toggleCategoryFilter).toHaveBeenCalledWith('ลูกปืน')
  })

  it('triggers toggleLocationFilter when a location pill is clicked', () => {
    const toggleLocationFilter = vi.fn()
    render(
      <SparePartsFilterCards
        {...defaultProps}
        toggleLocationFilter={toggleLocationFilter}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /คลังย่อย/ }))
    expect(toggleLocationFilter).toHaveBeenCalledWith('คลังย่อย')
  })

  it('calls clearCategoryFilter when "ทั้งหมด" is clicked', () => {
    const clearCategoryFilter = vi.fn()
    render(
      <SparePartsFilterCards
        {...defaultProps}
        activeStatusFilters={['in_stock']}
        activeCategoryFilters={['ลูกปืน']}
        activeLocationFilters={['คลังหลัก']}
        clearCategoryFilter={clearCategoryFilter}
      />
    )

    const allButtons = screen.getAllByRole('button', { name: /ทั้งหมด|ทุกหมวดหมู่|ทุกคลัง/ })
    // Status clear button
    fireEvent.click(allButtons[0])
    expect(clearCategoryFilter).toHaveBeenCalledWith('Status')
  })
})
