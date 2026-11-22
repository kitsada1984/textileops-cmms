import { render, screen, fireEvent, within } from '@testing-library/react'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { WorkOrdersMonthlyScheduleView } from './WorkOrdersMonthlyScheduleView'

const mockTasks = [
  {
    key: 'WO:1',
    id: 1,
    code: 'WO-202611-001',
    mc: 'SC-368M',
    design: 'SINGLE JERSEY',
    ki: '10459',
    jobType: 'REPAIR',
    status: 'COMPLETED',
    statusMeta: { label: 'เสร็จสิ้น', badgeClass: 'badge-green' },
    isCompleted: true,
    isCancelled: false,
    startDate: '2026-11-05',
    endDate: '2026-11-12',
    workingHours: 4,
    technicians: 'ช่างเอ',
    details: 'เปลี่ยนกระบอกเข็ม',
    sla: { isOverdue: false },
  },
  {
    key: 'WO:2',
    id: 2,
    code: 'WO-202611-002',
    mc: 'LA341M',
    design: 'RIB 1x1',
    ki: '10512',
    jobType: 'DESIGN',
    status: 'IN_PROGRESS',
    statusMeta: { label: 'กำลังทำ', badgeClass: 'badge-yellow' },
    isCompleted: false,
    isCancelled: false,
    startDate: '2026-11-15',
    endDate: '',
    workingHours: 2,
    technicians: 'ช่างบี',
    details: 'ตั้งลูกเบี้ยวลายใหม่',
    sla: { isOverdue: true },
  },
]

describe('WorkOrdersMonthlyScheduleView', () => {
  beforeEach(() => {
    localStorage.setItem('gemma_monthly_schedule_filter_open', 'true')
  })
  it('renders monthly header, 6 KPI cards, and Gantt timeline with 30 days for November', () => {
    const onBackToOverview = vi.fn()
    render(
      <WorkOrdersMonthlyScheduleView
        tasks={mockTasks}
        selectedYear={2026}
        selectedMonth={11}
        onSelectYear={vi.fn()}
        onSelectMonth={vi.fn()}
        onBackToOverview={onBackToOverview}
        onNavigateToTask={vi.fn()}
      />
    )

    // Header title & month
    expect(screen.getByText(/ความคืบหน้ารายเดือน: พฤศจิกายน 2569/)).toBeInTheDocument()

    // 6 KPI cards
    expect(screen.getByText('งานทั้งหมดในเดือน')).toBeInTheDocument()
    expect(screen.getByText('เสร็จสมบูรณ์')).toBeInTheDocument()
    expect(screen.getByText('กำลังปฏิบัติงาน')).toBeInTheDocument()
    expect(screen.getByText('เกินกำหนด SLA')).toBeInTheDocument()
    expect(screen.getByText('อัตราความสำเร็จ')).toBeInTheDocument()
    expect(screen.getByText('ตรงเวลา (On-Time)')).toBeInTheDocument()

    // November has 30 days
    expect(screen.getByText('30')).toBeInTheDocument()

    // Rows and Bars for both machines
    const row1 = screen.getByTestId('gantt-row-WO-202611-001')
    expect(row1).toBeInTheDocument()
    expect(within(row1).getByText('SC-368M')).toBeInTheDocument()
    expect(within(row1).getByText('เสร็จสิ้น')).toBeInTheDocument()
    expect(screen.getByTestId('gantt-bar-WO-202611-001')).toBeInTheDocument()

    // Clicking machine name opens task detail modal with complete info (KI, Design, details)
    fireEvent.click(screen.getByTestId('machine-btn-WO-202611-001'))
    const modal1 = screen.getByTestId('inspected-task-panel')
    expect(modal1).toBeInTheDocument()
    expect(within(modal1).getByText('KI-10459')).toBeInTheDocument()
    expect(within(modal1).getByText(/SINGLE JERSEY/)).toBeInTheDocument()
    expect(within(modal1).getByText(/เปลี่ยนกระบอกเข็ม/)).toBeInTheDocument()
    fireEvent.click(within(modal1).getByLabelText('ปิดหน้าต่างรายละเอียด'))

    const row2 = screen.getByTestId('gantt-row-WO-202611-002')
    expect(row2).toBeInTheDocument()
    expect(within(row2).getByText('LA341M')).toBeInTheDocument()
    expect(within(row2).getByText('กำลังทำ')).toBeInTheDocument()
    expect(screen.getByTestId('gantt-bar-WO-202611-002')).toBeInTheDocument()

    // Back button
    fireEvent.click(screen.getByRole('button', { name: /กลับภาพรวมทั้งปี/ }))
    expect(onBackToOverview).toHaveBeenCalledTimes(1)
  })

  it('switches between Gantt Timeline and Table view modes', () => {
    render(
      <WorkOrdersMonthlyScheduleView
        tasks={mockTasks}
        selectedYear={2026}
        selectedMonth={11}
        onSelectYear={vi.fn()}
        onSelectMonth={vi.fn()}
        onBackToOverview={vi.fn()}
        onNavigateToTask={vi.fn()}
      />
    )

    // Switch to Table view
    fireEvent.click(screen.getByRole('button', { name: /ตารางรายการ/ }))
    expect(screen.getByText('เลขที่งาน')).toBeInTheDocument()
    expect(screen.getByText('ลายผ้า (Design)')).toBeInTheDocument()
    expect(screen.getByText('วันที่เริ่ม → จบงาน')).toBeInTheDocument()

    // Switch back to Timeline
    fireEvent.click(screen.getByRole('button', { name: /ไทม์ไลน์ปฏิทิน/ }))
    expect(screen.getByText('สัญลักษณ์แถบสี:')).toBeInTheDocument()
  })

  it('filters tasks by search query (e.g. searching design name)', () => {
    render(
      <WorkOrdersMonthlyScheduleView
        tasks={mockTasks}
        selectedYear={2026}
        selectedMonth={11}
        onSelectYear={vi.fn()}
        onSelectMonth={vi.fn()}
        onBackToOverview={vi.fn()}
        onNavigateToTask={vi.fn()}
      />
    )

    const searchInput = screen.getByPlaceholderText(/ค้นหา M\/C, Design, KI/)
    fireEvent.change(searchInput, { target: { value: 'RIB' } })

    expect(screen.getByTestId('gantt-row-WO-202611-002')).toBeInTheDocument()
    expect(screen.queryByTestId('gantt-row-WO-202611-001')).not.toBeInTheDocument()
  })

  it('navigates months with Chevron buttons and month selector', () => {
    const onSelectMonth = vi.fn()
    const onSelectYear = vi.fn()
    render(
      <WorkOrdersMonthlyScheduleView
        tasks={mockTasks}
        selectedYear={2026}
        selectedMonth={11}
        onSelectYear={onSelectYear}
        onSelectMonth={onSelectMonth}
        onBackToOverview={vi.fn()}
        onNavigateToTask={vi.fn()}
      />
    )

    // Next month: 11 -> 12
    fireEvent.click(screen.getByTitle('เดือนถัดไป'))
    expect(onSelectMonth).toHaveBeenCalledWith(12)

    // Prev month: 11 -> 10
    fireEvent.click(screen.getByTitle('เดือนก่อนหน้า'))
    expect(onSelectMonth).toHaveBeenCalledWith(10)
  })

  it('shows inspected task detail panel when clicking a Gantt bar and navigates to work order', () => {
    const onNavigateToTask = vi.fn()
    render(
      <WorkOrdersMonthlyScheduleView
        tasks={mockTasks}
        selectedYear={2026}
        selectedMonth={11}
        onSelectYear={vi.fn()}
        onSelectMonth={vi.fn()}
        onBackToOverview={vi.fn()}
        onNavigateToTask={onNavigateToTask}
      />
    )

    fireEvent.click(screen.getByTestId('gantt-bar-WO-202611-001'))
    const detailPanel = screen.getByTestId('inspected-task-panel')
    expect(detailPanel).toBeInTheDocument()
    expect(detailPanel).toHaveTextContent('WO-202611-001')
    expect(detailPanel).toHaveTextContent('SC-368M')
    expect(detailPanel).toHaveTextContent('SINGLE JERSEY')

    fireEvent.click(within(detailPanel).getByRole('button', { name: /ไปที่ใบสั่งงาน/ }))
    expect(onNavigateToTask).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'WO-202611-001' })
    )
  })

  it('supports multi-selecting job types and resetting with ทุกประเภท', () => {
    render(
      <WorkOrdersMonthlyScheduleView
        tasks={mockTasks}
        selectedYear={2026}
        selectedMonth={11}
        onSelectYear={vi.fn()}
        onSelectMonth={vi.fn()}
        onBackToOverview={vi.fn()}
        onNavigateToTask={vi.fn()}
      />
    )

    // Select "แจ้งซ่อม" only
    fireEvent.click(screen.getByRole('button', { name: /แจ้งซ่อม/ }))
    expect(screen.getByTestId('gantt-row-WO-202611-001')).toBeInTheDocument()
    expect(screen.queryByTestId('gantt-row-WO-202611-002')).not.toBeInTheDocument()

    // Multi-select "ปรับแบบ" in addition
    fireEvent.click(screen.getByRole('button', { name: /ปรับแบบ/ }))
    expect(screen.getByTestId('gantt-row-WO-202611-001')).toBeInTheDocument()
    expect(screen.getByTestId('gantt-row-WO-202611-002')).toBeInTheDocument()

    // Reset with "ทุกประเภท"
    fireEvent.click(screen.getByRole('button', { name: /ทุกประเภท/ }))
    expect(screen.getByTestId('gantt-row-WO-202611-001')).toBeInTheDocument()
    expect(screen.getByTestId('gantt-row-WO-202611-002')).toBeInTheDocument()
  })

  it('supports multi-selecting statuses and toggling individual status chips', () => {
    render(
      <WorkOrdersMonthlyScheduleView
        tasks={mockTasks}
        selectedYear={2026}
        selectedMonth={11}
        onSelectYear={vi.fn()}
        onSelectMonth={vi.fn()}
        onBackToOverview={vi.fn()}
        onNavigateToTask={vi.fn()}
      />
    )

    // Select "เสร็จสิ้น" only
    fireEvent.click(screen.getByRole('button', { name: /เสร็จสิ้น/ }))
    expect(screen.getByTestId('gantt-row-WO-202611-001')).toBeInTheDocument()
    expect(screen.queryByTestId('gantt-row-WO-202611-002')).not.toBeInTheDocument()

    // Multi-select "กำลังทำ" in addition
    fireEvent.click(screen.getByRole('button', { name: /กำลังทำ/ }))
    expect(screen.getByTestId('gantt-row-WO-202611-001')).toBeInTheDocument()
    expect(screen.getByTestId('gantt-row-WO-202611-002')).toBeInTheDocument()

    // Uncheck "เสร็จสิ้น"
    fireEvent.click(screen.getByRole('button', { name: /เสร็จสิ้น/ }))
    expect(screen.queryByTestId('gantt-row-WO-202611-001')).not.toBeInTheDocument()
    expect(screen.getByTestId('gantt-row-WO-202611-002')).toBeInTheDocument()

    // Reset with "ทั้งหมด"
    fireEvent.click(screen.getByRole('button', { name: /ทั้งหมด/ }))
    expect(screen.getByTestId('gantt-row-WO-202611-001')).toBeInTheDocument()
    expect(screen.getByTestId('gantt-row-WO-202611-002')).toBeInTheDocument()
  })

  it('collapses and expands the Unified Collapsible Filter Box', () => {
    localStorage.clear()
    render(
      <WorkOrdersMonthlyScheduleView
        tasks={mockTasks}
        selectedYear={2026}
        selectedMonth={11}
        onSelectYear={vi.fn()}
        onSelectMonth={vi.fn()}
        onBackToOverview={vi.fn()}
        onNavigateToTask={vi.fn()}
      />
    )

    // Accordion header is present, content is collapsed by default
    expect(screen.getByText('ค้นหา & ตัวกรอง')).toBeInTheDocument()
    expect(screen.queryByTestId('monthly-schedule-filter-box-content')).not.toBeInTheDocument()

    // Click header to expand
    fireEvent.click(screen.getByText('ค้นหา & ตัวกรอง'))
    expect(screen.getByTestId('monthly-schedule-filter-box-content')).toBeInTheDocument()

    // Click header to collapse again
    fireEvent.click(screen.getByText('ค้นหา & ตัวกรอง'))
    expect(screen.queryByTestId('monthly-schedule-filter-box-content')).not.toBeInTheDocument()
  })

  it('triggers onRefresh when clicking the refresh button next to search', () => {
    const onRefresh = vi.fn()
    render(
      <WorkOrdersMonthlyScheduleView
        tasks={mockTasks}
        selectedYear={2026}
        selectedMonth={11}
        onSelectYear={vi.fn()}
        onSelectMonth={vi.fn()}
        onBackToOverview={vi.fn()}
        onNavigateToTask={vi.fn()}
        onRefresh={onRefresh}
      />
    )

    const refreshBtn = screen.getByRole('button', { name: 'รีเฟรชข้อมูล' })
    fireEvent.click(refreshBtn)
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('clears all active filters when Clear All button is clicked', () => {
    render(
      <WorkOrdersMonthlyScheduleView
        tasks={mockTasks}
        selectedYear={2026}
        selectedMonth={11}
        onSelectYear={vi.fn()}
        onSelectMonth={vi.fn()}
        onBackToOverview={vi.fn()}
        onNavigateToTask={vi.fn()}
      />
    )

    const searchInput = screen.getByPlaceholderText(/ค้นหา M\/C, Design, KI/)
    fireEvent.change(searchInput, { target: { value: 'RIB' } })
    expect(screen.getByText(/กำลังกรอง \(1\/2\)/)).toBeInTheDocument()

    const clearAllBtn = screen.getByRole('button', { name: /ล้างตัวกรอง/ })
    fireEvent.click(clearAllBtn)

    expect(searchInput.value).toBe('')
    expect(screen.getByText('2 รายการ')).toBeInTheDocument()
    expect(screen.getByTestId('gantt-row-WO-202611-001')).toBeInTheDocument()
    expect(screen.getByTestId('gantt-row-WO-202611-002')).toBeInTheDocument()
  })
})
