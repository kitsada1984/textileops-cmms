import { render, screen, fireEvent, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { WorkOrdersDashboard, resolveDashboardDisplayYear } from './WorkOrdersDashboard'

// Characterization: lock the dashboard tab exactly as WorkOrders rendered it.
const typeStats = (over = {}) => ({
  targetDays: 1, rate: 80, total: 10, onTime: 8, overdue: 2, avgDurationText: '5 ชม.', ...over,
})

const causeStats = {
  machine: { total: 4, onTime: 3, overdue: 1, rate: 75, percentage: 40, avgDurationText: '4 ชม.' },
  material: { total: 3, onTime: 2, overdue: 1, rate: 67, percentage: 30, avgDurationText: '3 ชม.' },
  personnel: { total: 2, onTime: 2, overdue: 0, rate: 100, percentage: 20, avgDurationText: '2 ชม.' },
  unspecified: { total: 1, onTime: 0, overdue: 1, rate: 0, percentage: 10, avgDurationText: '1 ชม.' },
}

const kpiStats = {
  total: 10, active: 3, completed: 7, overallRate: 80,
  repair: typeStats(), design: typeStats({ targetDays: 3 }), pm: typeStats({ targetDays: 2 }), setup: typeStats(),
  userMetrics: [],
  causeStats,
}

function renderDashboard(over = {}) {
  const handlers = { setKpiModalOpen: vi.fn(), handleDrilldownByCause: vi.fn(), ...over }
  render(<WorkOrdersDashboard kpiStats={kpiStats} {...handlers} />)
  return handlers
}

describe('WorkOrdersDashboard characterization', () => {
  it('shows the top KPI metrics', () => {
    renderDashboard()

    expect(screen.getByText('งานทั้งหมด')).toBeInTheDocument()
    expect(screen.getByText('กำลังปฏิบัติงาน')).toBeInTheDocument()
    expect(screen.getByText('งานเสร็จสิ้นแล้ว')).toBeInTheDocument()
  })

  it('shows all four job-type cards', () => {
    renderDashboard()

    expect(screen.getByText('งานแจ้งซ่อม (Repair)')).toBeInTheDocument()
    expect(screen.getByText('สรุปประสิทธิภาพตามประเภทงาน (KPI Breakdown by Job Type)')).toBeInTheDocument()
  })

  it('routes cause drilldown clicks', () => {
    const h = renderDashboard()

    fireEvent.click(screen.getByTitle(/เครื่องจักร:/))
    expect(h.handleDrilldownByCause).toHaveBeenCalledWith('เครื่องจักร')
  })
})

const liveAllJobs = [
  {
    id: 1,
    Job_ID: 'WO-001',
    WO_ID: 'WO-001',
    MC: 'DA-301M',
    JobType: 'REPAIR',
    Status: 'COMPLETED',
    StartDate: '2026-01-12',
    EndDate: '2026-01-12',
    StartTimestamp: '2026-01-12T08:00:00',
    EndTimestamp: '2026-01-12T10:00:00',
    WorkingHoursDecimal: 2,
    Technicians: 'ช่างเอ',
    ProblemCause: 'เครื่องจักร',
    Details: 'ซ่อมชุดป้อนด้ายเสร็จแล้ว',
  },
  {
    id: 2,
    Job_ID: 'WO-002',
    WO_ID: 'WO-002',
    MC: 'DB-344M',
    JobType: 'PM',
    Status: 'CANCELLED',
    StartDate: '2026-03-08',
    EndDate: '',
    StartTimestamp: '2026-03-08T09:00:00',
    Technicians: 'ช่างบี',
    ProblemCause: 'คน',
    Details: 'ยกเลิกแผนล้างเครื่องรอบด่วน',
  },
  {
    id: 3,
    Job_ID: 'WO-RR-202603-001',
    WO_ID: 'WO-RR-202603-001',
    MC: 'DC-102',
    JobType: 'REPAIR',
    Status: 'COMPLETED',
    StartDate: '2026-03-18',
    EndDate: '2026-03-18',
    StartTimestamp: '2026-03-18T08:00:00',
    EndTimestamp: '2026-03-18T11:00:00',
    WorkingHoursDecimal: 3,
    Technicians: 'ช่างซี',
    Details: 'เปลี่ยนเข็มที่ซิงค์จากใบแจ้งซ่อม',
    Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR-202603-001', req_id: 701 }),
  },
]

const liveRepairRequests = [
  // Already synced as WO-RR-202603-001 -> deduplicated
  {
    id: 701,
    request_no: 'RR-202603-001',
    machine_mc: 'DC-102',
    status: 'COMPLETED',
    problem_description: 'เข็มหัก (ซิงค์แล้ว)',
    created_at: '2026-03-17T08:00:00',
  },
  // Un-synced active repair request -> must show in PENDING
  {
    id: 702,
    request_no: 'RR-202603-002',
    machine_mc: 'DD-205',
    status: 'PENDING',
    problem_description: 'น้ำมันรั่วซึมใต้ถาด',
    created_at: '2026-03-22T09:30:00',
  },
]

describe('WorkOrdersDashboard live 2-source & interactive controls', () => {
  beforeEach(() => {
    localStorage.setItem('gemma_dashboard_filter_open', 'true')
  })
  it('merges deduplicated Work Orders and Repair Requests including COMPLETED and CANCELLED', () => {
    render(
      <WorkOrdersDashboard
        kpiStats={kpiStats}
        allJobs={liveAllJobs}
        repairRequests={liveRepairRequests}
        setKpiModalOpen={vi.fn()}
        handleDrilldownByCause={vi.fn()}
      />
    )

    expect(screen.getByText('แสดงผล 4 / 4 งาน (ใบสั่งงาน + แจ้งซ่อมทุกสถานะ)')).toBeInTheDocument()
    expect(screen.getByTestId('tracking-row-WO-001')).toBeInTheDocument()
    expect(screen.getByTestId('tracking-row-WO-002')).toBeInTheDocument()
    expect(screen.getByTestId('tracking-row-WO-RR-202603-001')).toBeInTheDocument()
    expect(screen.getByTestId('tracking-row-RR-202603-002')).toBeInTheDocument()
  })

  it('recalculates monthly progress bars and KPI totals when date range changes', () => {
    render(
      <WorkOrdersDashboard
        kpiStats={kpiStats}
        allJobs={liveAllJobs}
        repairRequests={liveRepairRequests}
        setKpiModalOpen={vi.fn()}
        handleDrilldownByCause={vi.fn()}
      />
    )

    const marBarBefore = screen.getByTestId('month-bar-3')
    expect(within(marBarBefore).getByText('1/3')).toBeInTheDocument()
    expect(within(marBarBefore).getByText('33%')).toBeInTheDocument()

    // Restrict range to March only -> drops WO-001 from Jan
    fireEvent.change(screen.getByLabelText('ตั้งแต่'), { target: { value: '2026-03-01' } })
    fireEvent.change(screen.getByLabelText('ถึง'), { target: { value: '2026-03-31' } })

    expect(screen.getByText('แสดงผล 3 / 4 งาน (ใบสั่งงาน + แจ้งซ่อมทุกสถานะ)')).toBeInTheDocument()
    expect(within(screen.getByTestId('month-bar-1')).getByText('0/0')).toBeInTheDocument()
    expect(within(screen.getByTestId('month-bar-3')).getByText('1/3')).toBeInTheDocument()
  })

  it('shows hover popovers for both monthly progress bars and tracking rows, and routes navigation', () => {
    const onNavigateToTask = vi.fn()
    render(
      <WorkOrdersDashboard
        kpiStats={kpiStats}
        allJobs={liveAllJobs}
        repairRequests={liveRepairRequests}
        setKpiModalOpen={vi.fn()}
        handleDrilldownByCause={vi.fn()}
        onNavigateToTask={onNavigateToTask}
      />
    )

    // Hover March bar -> shows month hover popover
    fireEvent.mouseEnter(screen.getByTestId('month-bar-3'))
    const monthPopover = screen.getByTestId('month-hover-popover')
    expect(monthPopover).toHaveTextContent('มีนาคม 2569')
    expect(monthPopover).toHaveTextContent('3 งาน')

    // Hover specific task row -> updates detail popover & allows navigation
    fireEvent.mouseEnter(screen.getByTestId('tracking-row-WO-002'))
    const taskPopover = screen.getByTestId('task-detail-popover')
    expect(taskPopover).toHaveTextContent('WO-002')
    expect(taskPopover).toHaveTextContent('ยกเลิกแผนล้างเครื่องรอบด่วน')
    expect(taskPopover).toHaveTextContent('ช่างบี')

    fireEvent.click(within(taskPopover).getByRole('button', { name: /ไปที่รายการ/ }))
    expect(onNavigateToTask).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'WO-002', source: 'WORK_ORDER' })
    )
  })

  it('filters tracking table via quick chip & status pipeline pill', () => {
    render(
      <WorkOrdersDashboard
        kpiStats={kpiStats}
        allJobs={liveAllJobs}
        repairRequests={liveRepairRequests}
        setKpiModalOpen={vi.fn()}
        handleDrilldownByCause={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /ยกเลิก \(1\)/ }))
    expect(screen.getByTestId('tracking-row-WO-002')).toBeInTheDocument()
    expect(screen.queryByTestId('tracking-row-WO-001')).not.toBeInTheDocument()
  })

  it('transitions to monthly schedule view when opening monthly progress and returns to overview', () => {
    render(
      <WorkOrdersDashboard
        kpiStats={kpiStats}
        allJobs={liveAllJobs}
        repairRequests={liveRepairRequests}
        setKpiModalOpen={vi.fn()}
        handleDrilldownByCause={vi.fn()}
      />
    )

    // Click March month bar to select March
    fireEvent.click(screen.getByTestId('month-bar-3'))

    // In MonthHoverPopover, click button to open monthly schedule
    const openBtn = screen.getByRole('button', { name: /เปิดดูแผนความคืบหน้าเครื่อง & Design/ })
    fireEvent.click(openBtn)

    // Now in WorkOrdersMonthlyScheduleView
    expect(screen.getByText(/ความคืบหน้ารายเดือน: มีนาคม 2569/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /กลับภาพรวมทั้งปี/ })).toBeInTheDocument()

    // Click back to overview
    fireEvent.click(screen.getByRole('button', { name: /กลับภาพรวมทั้งปี/ }))
    expect(screen.getByText('จุดคอขวดรายสถานะ (รวมรออนุมัติ เสร็จสิ้น และยกเลิก)')).toBeInTheDocument()
  })

  it('keeps Top KPIs, 12-month progress bars, and Monthly Schedule View synchronized when jobs/repairs update', () => {
    const initialJobs = [
      {
        id: 1,
        Job_ID: 'WO-001',
        WO_ID: 'WO-001',
        MC: 'DA-101M',
        JobType: 'REPAIR',
        Status: 'IN_PROGRESS',
        StartDate: '2026-03-05',
        StartTimestamp: '2026-03-05T08:00:00',
        Technicians: 'ช่างเอ',
      },
    ]
    const initialRepairs = [
      {
        id: 702,
        request_no: 'RR-202603-002',
        machine_mc: 'DD-205',
        status: 'PENDING',
        problem_description: 'น้ำมันรั่วซึม',
        created_at: '2026-03-10T09:30:00',
      },
    ]

    const { rerender } = render(
      <WorkOrdersDashboard
        kpiStats={kpiStats}
        allJobs={initialJobs}
        repairRequests={initialRepairs}
        setKpiModalOpen={vi.fn()}
        handleDrilldownByCause={vi.fn()}
      />
    )

    // Before update: 0/2 completed in March (0%)
    const marBarBefore = screen.getByTestId('month-bar-3')
    expect(within(marBarBefore).getByText('0/2')).toBeInTheDocument()
    expect(within(marBarBefore).getByText('0%')).toBeInTheDocument()

    // Simulate update: WO-001 completed & RR-202603-002 completed + technician updated
    const updatedJobs = [
      {
        ...initialJobs[0],
        Status: 'COMPLETED',
        EndDate: '2026-03-05',
        EndTimestamp: '2026-03-05T12:00:00',
        WorkingHoursDecimal: 4,
      },
    ]
    const updatedRepairs = [
      {
        ...initialRepairs[0],
        status: 'COMPLETED',
        technician_name: 'ช่างบี',
        completed_at: '2026-03-10T11:30:00',
        net_working_hours: 2,
      },
    ]

    rerender(
      <WorkOrdersDashboard
        kpiStats={kpiStats}
        allJobs={updatedJobs}
        repairRequests={updatedRepairs}
        setKpiModalOpen={vi.fn()}
        handleDrilldownByCause={vi.fn()}
      />
    )

    // Top KPI & 12-month bar reflect 2/2 completed (100%) immediately
    const marBarAfter = screen.getByTestId('month-bar-3')
    expect(within(marBarAfter).getByText('2/2')).toBeInTheDocument()
    expect(within(marBarAfter).getByText('100%')).toBeInTheDocument()

    // Open Monthly Schedule View & verify live updates also reflect in timeline, monthly KPIs, and table
    fireEvent.click(marBarAfter)
    fireEvent.click(screen.getByRole('button', { name: /เปิดดูแผนความคืบหน้าเครื่อง & Design/ }))
    expect(screen.getByText(/ความคืบหน้ารายเดือน: มีนาคม 2569/)).toBeInTheDocument()
    expect(screen.getByText(/ความสำเร็จ 100%/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /ตารางรายการ/ }))
    expect(screen.getByText('ช่างบี')).toBeInTheDocument()
  })

  it('immediately removes deleted progress, work orders, and last deleted repair across Dashboard, 12-month progress bars, and Monthly Schedule', () => {
    const jobs = [
      {
        id: 1,
        Job_ID: 'WO-KEEP',
        WO_ID: 'WO-KEEP',
        MC: 'DA-101M',
        JobType: 'REPAIR',
        Status: 'COMPLETED',
        StartDate: '2026-03-05',
        EndDate: '2026-03-05',
        WorkingHoursDecimal: 2,
        DailyLogs: JSON.stringify([{ id: 'L1', date: '2026-03-05', status: 'COMPLETED', details: 'ความคืบหน้าเดิมที่ถูกลบ' }]),
      },
      {
        id: 2,
        Job_ID: 'WO-RR-DEL',
        WO_ID: 'WO-RR-DEL',
        MC: 'DA-202M',
        JobType: 'REPAIR',
        Status: 'COMPLETED',
        StartDate: '2026-03-06',
        EndDate: '2026-03-06',
        Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR-DEL', req_id: 801 }),
      },
    ]
    const repairs = [{ id: 801, request_no: 'RR-DEL', machine_mc: 'DA-202M', status: 'COMPLETED', created_at: '2026-03-06T08:00:00' }]

    const { rerender } = render(
      <WorkOrdersDashboard
        kpiStats={kpiStats}
        allJobs={jobs}
        repairRequests={repairs}
        repairsLoaded={true}
        setKpiModalOpen={vi.fn()}
        handleDrilldownByCause={vi.fn()}
      />
    )

    expect(within(screen.getByTestId('month-bar-3')).getByText('2/2')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('tracking-row-WO-KEEP'))
    expect(screen.getByText(/ความคืบหน้าเดิมที่ถูกลบ/)).toBeInTheDocument()

    // Simulate deleting L1 daily log (reconciling WO-KEEP back to IN_PROGRESS) & deleting last repair RR-DEL
    rerender(
      <WorkOrdersDashboard
        kpiStats={kpiStats}
        allJobs={[{ ...jobs[0], Status: 'IN_PROGRESS', EndDate: '', DailyLogs: '[]', daily_logs: '[]' }, jobs[1]]}
        repairRequests={[]}
        repairsLoaded={true}
        setKpiModalOpen={vi.fn()}
        handleDrilldownByCause={vi.fn()}
      />
    )

    // 1. Deleted daily log text gone from Dashboard & 12-month bar reflects 0/1 (0%)
    expect(screen.queryByText(/ความคืบหน้าเดิมที่ถูกลบ/)).not.toBeInTheDocument()
    const marBar = screen.getByTestId('month-bar-3')
    expect(within(marBar).getByText('0/1')).toBeInTheDocument()
    expect(within(marBar).getByText('0%')).toBeInTheDocument()

    // 2. Open Monthly Schedule View -> orphaned RR-DEL gone & deleted progress gone
    fireEvent.click(marBar)
    fireEvent.click(screen.getByRole('button', { name: /เปิดดูแผนความคืบหน้าเครื่อง & Design/ }))
    expect(screen.getByText(/ความสำเร็จ 0%/)).toBeInTheDocument()
    expect(screen.queryByTestId('gantt-row-WO-RR-DEL')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('machine-btn-WO-KEEP'))
    expect(screen.queryByTestId('monthly-modal-latest-log')).not.toBeInTheDocument()
  })

  it('A18: resolveDashboardDisplayYear picks the latest selected year deterministically', () => {
    expect(resolveDashboardDisplayYear(['2025', '2026'], '', '', 2024)).toBe(2026)
    expect(resolveDashboardDisplayYear(['2026', '2025'], '', '', 2024)).toBe(2026)
    expect(resolveDashboardDisplayYear(['2024'], '', '', 2026)).toBe(2024)
  })
})
