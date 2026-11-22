import React from 'react'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import PMMonthlyScheduleFilterCards from './PMMonthlyScheduleFilterCards'

describe('PMMonthlyScheduleFilterCards', () => {
  const defaultProps = {
    totalCount: 10,
    activeSortKey: '',
    activeSortDir: 'asc',
    onToggleSort: vi.fn(),
    onSetSortDir: vi.fn(),
    selectedStatuses: ['ALL'],
    statusCounts: { ALL: 10, SCHEDULED: 4, COMPLETED: 6 },
    onToggleStatus: vi.fn(),
    onClearStatuses: vi.fn(),
    selectedLocations: ['ALL'],
    locationCounts: { ALL: 10, GMK1: 5, GMK3: 5 },
    onToggleLocation: vi.fn(),
    onClearLocations: vi.fn(),
    availableTypes: ['Single Jersey', 'Double Jersey'],
    selectedTypes: ['ALL'],
    typeCounts: { ALL: 10, 'Single Jersey': 6, 'Double Jersey': 4 },
    onToggleType: vi.fn(),
    onClearTypes: vi.fn(),
  }

  it('renders all filter containers (sort, status, location, type)', () => {
    render(<PMMonthlyScheduleFilterCards {...defaultProps} />)

    expect(screen.getByTestId('pm-monthly-sort-container')).toBeInTheDocument()
    expect(screen.getByTestId('pm-monthly-status-container')).toBeInTheDocument()
    expect(screen.getByTestId('pm-monthly-location-container')).toBeInTheDocument()
    expect(screen.getByTestId('pm-monthly-type-container')).toBeInTheDocument()
  })

  it('triggers onToggleSort when clicking a sort button', () => {
    const onToggleSort = vi.fn()
    render(<PMMonthlyScheduleFilterCards {...defaultProps} onToggleSort={onToggleSort} />)

    fireEvent.click(screen.getByText('เครื่องจักร'))
    expect(onToggleSort).toHaveBeenCalledWith('mc')
  })

  it('triggers onToggleStatus and onClearStatuses', () => {
    const onToggleStatus = vi.fn()
    const onClearStatuses = vi.fn()
    render(
      <PMMonthlyScheduleFilterCards
        {...defaultProps}
        onToggleStatus={onToggleStatus}
        onClearStatuses={onClearStatuses}
      />
    )

    const statusRow = screen.getByTestId('pm-monthly-status-container')
    fireEvent.click(within(statusRow).getByText(/ตามแผน/))
    expect(onToggleStatus).toHaveBeenCalledWith('SCHEDULED')

    // Click 'ทั้งหมด' in status row
    const allBtn = statusRow.querySelector('button')
    fireEvent.click(allBtn)
    expect(onClearStatuses).toHaveBeenCalled()
  })

  it('triggers onToggleLocation and onClearLocations', () => {
    const onToggleLocation = vi.fn()
    const onClearLocations = vi.fn()
    render(
      <PMMonthlyScheduleFilterCards
        {...defaultProps}
        onToggleLocation={onToggleLocation}
        onClearLocations={onClearLocations}
      />
    )

    fireEvent.click(screen.getByText('GMK1'))
    expect(onToggleLocation).toHaveBeenCalledWith('GMK1')

    const locRow = screen.getByTestId('pm-monthly-location-container')
    const allBtn = locRow.querySelector('button')
    fireEvent.click(allBtn)
    expect(onClearLocations).toHaveBeenCalled()
  })

  it('triggers onToggleType and onClearTypes', () => {
    const onToggleType = vi.fn()
    const onClearTypes = vi.fn()
    render(
      <PMMonthlyScheduleFilterCards
        {...defaultProps}
        onToggleType={onToggleType}
        onClearTypes={onClearTypes}
      />
    )

    fireEvent.click(screen.getByText('Single Jersey'))
    expect(onToggleType).toHaveBeenCalledWith('Single Jersey')

    fireEvent.click(screen.getByText('ทุกประเภท'))
    expect(onClearTypes).toHaveBeenCalled()
  })
})
