import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import PMMonthlyViewControls from './PMMonthlyViewControls'

describe('PMMonthlyViewControls component', () => {
  const defaultProps = {
    scheduleDisplayMode: 'timeline',
    setScheduleDisplayMode: vi.fn(),
    timelineBarFilter: 'both',
    setTimelineBarFilter: vi.fn(),
    canAdd: true,
    onOpenAddModal: vi.fn(),
    onSyncWorkOrders: vi.fn(),
    syncingWO: false,
  }

  it('renders timeline and list switcher buttons and highlights timeline by default', () => {
    render(<PMMonthlyViewControls {...defaultProps} />)

    const timelineBtn = screen.getByRole('button', { name: /แถบเวลา \(Timeline\)/ })
    const listBtn = screen.getByRole('button', { name: /ตารางรายการ/ })

    expect(timelineBtn).toBeInTheDocument()
    expect(listBtn).toBeInTheDocument()

    fireEvent.click(listBtn)
    expect(defaultProps.setScheduleDisplayMode).toHaveBeenCalledWith('list')
  })

  it('renders timeline bar filter buttons when scheduleDisplayMode is timeline', () => {
    render(<PMMonthlyViewControls {...defaultProps} />)

    const bothBtn = screen.getByRole('button', { name: /ดูคู่กัน \(แผน\+จริง\)/ })
    const plannedBtn = screen.getByRole('button', { name: /เฉพาะแผน/ })
    const actualBtn = screen.getByRole('button', { name: /เฉพาะทำจริง/ })

    expect(bothBtn).toBeInTheDocument()
    expect(plannedBtn).toBeInTheDocument()
    expect(actualBtn).toBeInTheDocument()

    fireEvent.click(plannedBtn)
    expect(defaultProps.setTimelineBarFilter).toHaveBeenCalledWith('planned')

    fireEvent.click(actualBtn)
    expect(defaultProps.setTimelineBarFilter).toHaveBeenCalledWith('actual')
  })

  it('hides timeline bar filter buttons when scheduleDisplayMode is list', () => {
    render(<PMMonthlyViewControls {...defaultProps} scheduleDisplayMode="list" />)

    expect(screen.queryByRole('button', { name: /ดูคู่กัน/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /เฉพาะแผน/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /เฉพาะทำจริง/ })).not.toBeInTheDocument()
  })

  it('triggers onSyncWorkOrders and onOpenAddModal when action buttons are clicked', () => {
    render(<PMMonthlyViewControls {...defaultProps} />)

    const syncBtn = screen.getByRole('button', { name: /ซิงค์/ })
    const addBtn = screen.getByRole('button', { name: /เพิ่มเครื่องในแผน/ })

    fireEvent.click(syncBtn)
    expect(defaultProps.onSyncWorkOrders).toHaveBeenCalledTimes(1)

    fireEvent.click(addBtn)
    expect(defaultProps.onOpenAddModal).toHaveBeenCalledTimes(1)
  })

  it('hides Add Machine button when canAdd is false', () => {
    render(<PMMonthlyViewControls {...defaultProps} canAdd={false} />)

    expect(screen.queryByRole('button', { name: /เพิ่มเครื่องในแผน/ })).not.toBeInTheDocument()
  })
})
