import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { MonthlyTimelineMachineCell } from './MonthlyTimelineMachineCell'

describe('MonthlyTimelineMachineCell', () => {
  it('renders completed machine with green badge and calls onSelect when clicked', () => {
    const onSelect = vi.fn()
    const task = {
      code: 'WO-101',
      mc: 'SC-368M',
      isCompleted: true,
      status: 'COMPLETED',
      statusMeta: { label: 'เสร็จสิ้น' },
    }

    render(<MonthlyTimelineMachineCell task={task} onSelect={onSelect} />)

    expect(screen.getByText('SC-368M')).toBeInTheDocument()
    expect(screen.getByText('เสร็จสิ้น')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /SC-368M/ }))
    expect(onSelect).toHaveBeenCalledWith(task)
  })

  it('renders in-progress status with amber badge', () => {
    const task = {
      code: 'WO-102',
      mc: 'DB-345M',
      isCompleted: false,
      status: 'IN_PROGRESS',
      statusMeta: { label: 'กำลังทำ' },
    }

    render(<MonthlyTimelineMachineCell task={task} onSelect={vi.fn()} />)

    expect(screen.getByText('DB-345M')).toBeInTheDocument()
    expect(screen.getByText('กำลังทำ')).toBeInTheDocument()
  })

  it('renders waiting for parts/tech status with purple badge', () => {
    const task = {
      code: 'WO-103',
      mc: 'LA343M',
      isCompleted: false,
      status: 'WAITING_PARTS',
      statusMeta: { label: 'รออะไหล่' },
    }

    render(<MonthlyTimelineMachineCell task={task} onSelect={vi.fn()} />)

    expect(screen.getByText('LA343M')).toBeInTheDocument()
    expect(screen.getByText('รออะไหล่')).toBeInTheDocument()
  })

  it('renders cancelled status with slate badge', () => {
    const task = {
      code: 'WO-104',
      mc: 'SV-301M',
      isCancelled: true,
      status: 'CANCELLED',
      statusMeta: { label: 'ยกเลิก' },
    }

    render(<MonthlyTimelineMachineCell task={task} onSelect={vi.fn()} />)

    expect(screen.getByText('SV-301M')).toBeInTheDocument()
    expect(screen.getByText('ยกเลิก')).toBeInTheDocument()
  })
})
