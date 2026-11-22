import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MonthlyHeader } from './MonthlyHeader'

describe('MonthlyHeader component', () => {
  const defaultProps = {
    daysPerMachine: 3,
    viewMode: 'monthly',
    setViewMode: vi.fn(),
    selectedYear: 2026,
    setSelectedYear: vi.fn(),
    selectedMonth: 11,
    setSelectedMonth: vi.fn(),
    currentMonth: 11,
    currentYear: 2026,
    savingSchedule: false,
    canAdd: true,
    canEdit: true,
    canDelete: true,
    currentItems: [{ id: 'item-1', mc: 'MC-01' }],
    handleAutoGenerate: vi.fn(),
    handleExplicitSaveSchedule: vi.fn(),
    setDeleteMonthModalOpen: vi.fn(),
    setPrintModalOpen: vi.fn(),
  }

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('renders title, current month badge, and is collapsed by default', () => {
    render(<MonthlyHeader {...defaultProps} />)

    expect(screen.getByText('จัดทำแผน PM รายเดือน')).toBeInTheDocument()
    expect(screen.getByText('พฤศจิกายน 2026')).toBeInTheDocument()
    expect(screen.getByText(/3 วัน\/เครื่อง \(ไม่รวมอาทิตย์\)/)).toBeInTheDocument()

    const headerBar = screen.getByRole('button', { name: 'จัดทำแผน PM รายเดือน' })
    expect(headerBar).toHaveAttribute('aria-expanded', 'false')

    // Inner controls should be collapsed by default
    expect(screen.queryByRole('button', { name: /สร้างแผนอัตโนมัติ/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /บันทึกแผน/ })).not.toBeInTheDocument()
  })

  it('toggles expand and collapse when header bar is clicked and persists to localStorage', () => {
    render(<MonthlyHeader {...defaultProps} />)

    const headerBar = screen.getByRole('button', { name: 'จัดทำแผน PM รายเดือน' })
    expect(headerBar).toHaveAttribute('aria-expanded', 'false')

    // Click to expand
    fireEvent.click(headerBar)
    expect(headerBar).toHaveAttribute('aria-expanded', 'true')
    expect(localStorage.getItem('pm_monthly_schedule_header_open')).toBe('true')
    expect(screen.getByRole('button', { name: /สร้างแผนอัตโนมัติ/ })).toBeInTheDocument()

    // Title and badge still visible
    expect(screen.getByText('จัดทำแผน PM รายเดือน')).toBeInTheDocument()
    expect(screen.getByText('พฤศจิกายน 2026')).toBeInTheDocument()

    // Click to collapse again
    fireEvent.click(headerBar)
    expect(headerBar).toHaveAttribute('aria-expanded', 'false')
    expect(localStorage.getItem('pm_monthly_schedule_header_open')).toBe('false')

    // Inner controls should be collapsed/unmounted
    expect(screen.queryByRole('button', { name: /สร้างแผนอัตโนมัติ/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /บันทึกแผน/ })).not.toBeInTheDocument()
  })

  it('supports keyboard toggling with Enter and Space keys', () => {
    render(<MonthlyHeader {...defaultProps} />)
    const headerBar = screen.getByRole('button', { name: 'จัดทำแผน PM รายเดือน' })
    expect(headerBar).toHaveAttribute('aria-expanded', 'false')

    fireEvent.keyDown(headerBar, { key: 'Enter' })
    expect(headerBar).toHaveAttribute('aria-expanded', 'true')

    fireEvent.keyDown(headerBar, { key: ' ' })
    expect(headerBar).toHaveAttribute('aria-expanded', 'false')
  })

  it('initializes as expanded when localStorage has true', () => {
    localStorage.setItem('pm_monthly_schedule_header_open', 'true')
    render(<MonthlyHeader {...defaultProps} />)

    const headerBar = screen.getByRole('button', { name: 'จัดทำแผน PM รายเดือน' })
    expect(headerBar).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: /สร้างแผนอัตโนมัติ/ })).toBeInTheDocument()
  })

  it('shows annual summary label in badge when viewMode is annual', () => {
    render(<MonthlyHeader {...defaultProps} viewMode="annual" />)
    expect(screen.getByText('ภาพรวมทั้งปี 2026')).toBeInTheDocument()
  })

  it('triggers action callbacks when action buttons are clicked', () => {
    render(<MonthlyHeader {...defaultProps} />)
    const headerBar = screen.getByRole('button', { name: 'จัดทำแผน PM รายเดือน' })
    fireEvent.click(headerBar)

    fireEvent.click(screen.getByRole('button', { name: /สร้างแผนอัตโนมัติ/ }))
    expect(defaultProps.handleAutoGenerate).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /บันทึกแผน/ }))
    expect(defaultProps.handleExplicitSaveSchedule).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /ลบแผนเดือนนี้/ }))
    expect(defaultProps.setDeleteMonthModalOpen).toHaveBeenCalledWith(true)

    fireEvent.click(screen.getByRole('button', { name: /ดูแผน/ }))
    expect(defaultProps.setPrintModalOpen).toHaveBeenCalledWith(true)
  })

  it('switches viewMode and selects months/years', () => {
    render(<MonthlyHeader {...defaultProps} />)
    const headerBar = screen.getByRole('button', { name: 'จัดทำแผน PM รายเดือน' })
    fireEvent.click(headerBar)

    fireEvent.click(screen.getByText('สรุปภาพรวมทั้งปี (12 เดือน)'))
    expect(defaultProps.setViewMode).toHaveBeenCalledWith('annual')

    fireEvent.click(screen.getByTitle('ปีก่อนหน้า'))
    expect(defaultProps.setSelectedYear).toHaveBeenCalled()

    fireEvent.click(screen.getByTitle('ปีถัดไป'))
    expect(defaultProps.setSelectedYear).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /ต.ค./ }))
    expect(defaultProps.setSelectedMonth).toHaveBeenCalledWith(10)
  })
})
