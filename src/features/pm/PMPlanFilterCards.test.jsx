import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import PMPlanFilterCards, { PM_SORT_OPTIONS } from './PMPlanFilterCards'

describe('PMPlanFilterCards component', () => {
  const defaultProps = {
    isMobile: false,
    totalCount: 15,
    activeSortKey: '',
    activeSortDir: 'asc',
    onToggleSort: vi.fn(),
    onSetSortDir: vi.fn(),
    locationStats: [
      { name: 'GMK1', count: 5 },
      { name: 'GMK2', count: 10 },
    ],
    activeLocationFilters: [],
    onToggleLocation: vi.fn(),
    onClearLocations: vi.fn(),
    typeStats: [
      { key: 'S', label: 'Single Jersey', count: 8 },
      { key: 'D', label: 'Double Jersey', count: 7 },
    ],
    activeTypeFilters: [],
    onToggleType: vi.fn(),
    onClearTypes: vi.fn(),
  }

  it('renders all 3 category rows: จัดเรียง, ตำแหน่ง, ประเภท', () => {
    render(<PMPlanFilterCards {...defaultProps} />)

    expect(screen.getByTestId('pm-plan-sort-container')).toBeInTheDocument()
    expect(screen.getByTestId('pm-plan-location-container')).toBeInTheDocument()
    expect(screen.getByTestId('pm-plan-type-container')).toBeInTheDocument()

    // Sort options
    PM_SORT_OPTIONS.forEach((opt) => {
      expect(screen.getByText(opt.label)).toBeInTheDocument()
    })

    // Location pills
    expect(screen.getByText('GMK1')).toBeInTheDocument()
    expect(screen.getByText('GMK2')).toBeInTheDocument()

    // Type pills
    expect(screen.getByText('Single Jersey')).toBeInTheDocument()
    expect(screen.getByText('Double Jersey')).toBeInTheDocument()
  })

  it('triggers onToggleSort when clicking a sort button', () => {
    const onToggleSort = vi.fn()
    render(<PMPlanFilterCards {...defaultProps} onToggleSort={onToggleSort} />)

    fireEvent.click(screen.getByText('เครื่องปัจจุบัน'))
    expect(onToggleSort).toHaveBeenCalledWith('Machine_MC')
  })

  it('triggers onToggleLocation and onClearLocations', () => {
    const onToggleLocation = vi.fn()
    const onClearLocations = vi.fn()
    render(
      <PMPlanFilterCards
        {...defaultProps}
        onToggleLocation={onToggleLocation}
        onClearLocations={onClearLocations}
      />
    )

    fireEvent.click(screen.getByText('GMK1'))
    expect(onToggleLocation).toHaveBeenCalledWith('GMK1')

    const locationContainer = screen.getByTestId('pm-plan-location-container')
    const allBtn = locationContainer.querySelector('button')
    fireEvent.click(allBtn)
    expect(onClearLocations).toHaveBeenCalled()
  })

  it('supports multi-select highlighting for locations', () => {
    render(<PMPlanFilterCards {...defaultProps} activeLocationFilters={['GMK1', 'GMK2']} />)

    const gmk1Btn = screen.getByText('GMK1').closest('button')
    const gmk2Btn = screen.getByText('GMK2').closest('button')

    expect(gmk1Btn.className).toContain('bg-emerald-600')
    expect(gmk2Btn.className).toContain('bg-emerald-600')
  })

  it('triggers onToggleType and onClearTypes', () => {
    const onToggleType = vi.fn()
    const onClearTypes = vi.fn()
    render(
      <PMPlanFilterCards
        {...defaultProps}
        onToggleType={onToggleType}
        onClearTypes={onClearTypes}
      />
    )

    fireEvent.click(screen.getByText('Single Jersey'))
    expect(onToggleType).toHaveBeenCalledWith('S')

    const typeContainer = screen.getByTestId('pm-plan-type-container')
    const allBtn = typeContainer.querySelector('button')
    fireEvent.click(allBtn)
    expect(onClearTypes).toHaveBeenCalled()
  })
})
