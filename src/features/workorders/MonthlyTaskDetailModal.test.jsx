import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { MonthlyTaskDetailModal } from './MonthlyTaskDetailModal'

const mockTask = {
  id: 1,
  code: 'WO-202611-0048',
  mc: 'DP-345W',
  design: 'Gedgffhur',
  ki: '555255',
  jobType: 'REPAIR',
  sourceLabel: 'ใบแจ้งซ่อม',
  status: 'COMPLETED',
  statusMeta: { label: 'เสร็จสิ้น', badgeClass: 'badge-green' },
  isCompleted: true,
  isCancelled: false,
  startDate: '2026-11-01',
  endDate: '2026-11-12',
  workingHours: 4,
  technicians: 'kitsada(ช่าง)',
  location: 'โรงทอ 1',
  details: 'เกียร์หัก, น้ำมันหยด',
  sla: { isOverdue: false },
}

describe('MonthlyTaskDetailModal', () => {
  it('renders all complete task details in the popup', () => {
    const onClose = vi.fn()
    const onNavigateToTask = vi.fn()

    render(
      <MonthlyTaskDetailModal
        task={mockTask}
        onClose={onClose}
        onNavigateToTask={onNavigateToTask}
      />
    )

    // Header & identity
    expect(screen.getByText(/DP-345W · WO-202611-0048/)).toBeInTheDocument()
    expect(screen.getByText('เสร็จสิ้น')).toBeInTheDocument()

    // Machine, KI, Design
    expect(screen.getByText('DP-345W')).toBeInTheDocument()
    expect(screen.getByText('KI-555255')).toBeInTheDocument()
    expect(screen.getByText(/Gedgffhur/)).toBeInTheDocument()

    // Dates & working hours
    expect(screen.getByText('2026-11-01')).toBeInTheDocument()
    expect(screen.getByText('2026-11-12')).toBeInTheDocument()
    expect(screen.getByText(/ชั่วโมงทำงานสะสม: 4 ชม./)).toBeInTheDocument()
    expect(screen.getByText('ทันกำหนด SLA')).toBeInTheDocument()

    // Technician & Location
    expect(screen.getByText(/kitsada\(ช่าง\)/)).toBeInTheDocument()
    expect(screen.getByText('โรงทอ 1')).toBeInTheDocument()

    // Problem details
    expect(screen.getByText('เกียร์หัก, น้ำมันหยด')).toBeInTheDocument()

    // Navigate button
    fireEvent.click(screen.getByRole('button', { name: /ไปที่ใบสั่งงาน/ }))
    expect(onNavigateToTask).toHaveBeenCalledWith(mockTask)
    expect(onClose).toHaveBeenCalled()
  })

  it('shows latestLog only while present and hides it once deleted', () => {
    const { rerender } = render(
      <MonthlyTaskDetailModal
        task={{ ...mockTask, latestLog: { date: '2026-11-10', details: 'เปลี่ยนซีลเรียบร้อย' } }}
        onClose={vi.fn()}
      />
    )
    expect(screen.getByTestId('monthly-modal-latest-log')).toHaveTextContent('เปลี่ยนซีลเรียบร้อย')

    rerender(<MonthlyTaskDetailModal task={{ ...mockTask, latestLog: null }} onClose={vi.fn()} />)
    expect(screen.queryByTestId('monthly-modal-latest-log')).not.toBeInTheDocument()
  })

  it('closes on Escape key press or close button click', () => {
    const onClose = vi.fn()

    render(<MonthlyTaskDetailModal task={mockTask} onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: 'ปิดหน้าต่างรายละเอียด' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('returns null when task is null', () => {
    const { container } = render(<MonthlyTaskDetailModal task={null} onClose={vi.fn()} />)
    expect(container.firstChild).toBeNull()
  })
})
