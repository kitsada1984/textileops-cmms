import { render, screen, fireEvent, within } from '@testing-library/react'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { WorkOrdersDashboard } from './WorkOrdersDashboard'

const testJobs = [
  {
    id: 1,
    Job_ID: 'WO-101',
    WO_ID: 'WO-101',
    MC: 'DA-301M',
    JobType: 'REPAIR',
    Status: 'COMPLETED',
    StartDate: '2026-01-10',
    EndDate: '2026-01-10',
    WorkingHoursDecimal: 2,
    Technicians: 'ช่างเอ',
    ProblemCause: 'เครื่องจักร',
    Details: 'ซ่อมกระบอกลูกสูบ',
  },
  {
    id: 2,
    Job_ID: 'WO-102',
    WO_ID: 'WO-102',
    MC: 'DB-344M',
    JobType: 'PM',
    Status: 'IN_PROGRESS',
    StartDate: '2026-02-15',
    EndDate: '',
    WorkingHoursDecimal: 0,
    Technicians: 'ช่างบี',
    ProblemCause: 'คน',
    Details: 'ล้างทำความสะอาดประจำรอบ',
  },
  {
    id: 3,
    Job_ID: 'WO-103',
    WO_ID: 'WO-103',
    MC: 'DC-102',
    JobType: 'DESIGN',
    Status: 'WAITING_TECH',
    StartDate: '2025-11-20',
    EndDate: '',
    WorkingHoursDecimal: 0,
    Technicians: 'ช่างซี',
    ProblemCause: 'วัตถุดิบ',
    Details: 'ปรับแบบลายผ้ารอบพิเศษ',
  },
]

const testRepairs = [
  {
    id: 901,
    request_no: 'RR-202603-005',
    machine_mc: 'DD-205',
    status: 'PENDING',
    problem_description: 'น้ำมันหยดใต้แคร้ง',
    created_at: '2026-03-01T10:00:00',
  },
]

describe('WorkOrdersDashboard Unified Collapsible Filter Box', () => {
  beforeEach(() => {
    localStorage.setItem('gemma_dashboard_filter_open', 'true')
  })

  it('renders Accordion Header with initial count and can collapse / expand', () => {
    localStorage.clear()
    render(
      <WorkOrdersDashboard
        allJobs={testJobs}
        repairRequests={testRepairs}
      />
    )

    // Header label
    expect(screen.getByText('ค้นหา & ตัวกรอง')).toBeInTheDocument()
    expect(screen.getByText('4 งาน')).toBeInTheDocument()

    // Filter box content is collapsed initially
    expect(screen.queryByTestId('dashboard-filter-box-content')).not.toBeInTheDocument()

    // Click accordion header to expand
    fireEvent.click(screen.getByText('ค้นหา & ตัวกรอง'))
    expect(screen.getByTestId('dashboard-filter-box-content')).toBeInTheDocument()

    // Click again to collapse
    fireEvent.click(screen.getByText('ค้นหา & ตัวกรอง'))
    expect(screen.queryByTestId('dashboard-filter-box-content')).not.toBeInTheDocument()
  })

  it('filters rows dynamically with search input', () => {
    render(
      <WorkOrdersDashboard
        allJobs={testJobs}
        repairRequests={testRepairs}
      />
    )

    const searchInput = screen.getByPlaceholderText(/ค้นหาตามรหัสงาน, รหัสเครื่อง/)
    fireEvent.change(searchInput, { target: { value: 'ลูกสูบ' } })

    // Only WO-101 matches
    expect(screen.getByTestId('tracking-row-WO-101')).toBeInTheDocument()
    expect(screen.queryByTestId('tracking-row-WO-102')).not.toBeInTheDocument()
    expect(screen.queryByTestId('tracking-row-WO-103')).not.toBeInTheDocument()
    expect(screen.queryByTestId('tracking-row-RR-202603-005')).not.toBeInTheDocument()
    expect(screen.getByText(/กำลังกรอง \(1\/4\)/)).toBeInTheDocument()
  })

  it('calls onRefresh when refresh button next to search is clicked', () => {
    const onRefresh = vi.fn()
    render(
      <WorkOrdersDashboard
        allJobs={testJobs}
        repairRequests={testRepairs}
        onRefresh={onRefresh}
      />
    )

    const refreshBtn = screen.getByRole('button', { name: 'รีเฟรชข้อมูล' })
    fireEvent.click(refreshBtn)
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('filters by multiple Job Types', () => {
    render(
      <WorkOrdersDashboard
        allJobs={testJobs}
        repairRequests={testRepairs}
      />
    )

    const typeBox = screen.getByTestId('dashboard-type-filter-container')
    // Click PM pill inside type container
    fireEvent.click(within(typeBox).getByRole('button', { name: /ล้าง PM/ }))

    expect(screen.getByTestId('tracking-row-WO-102')).toBeInTheDocument()
    expect(screen.queryByTestId('tracking-row-WO-101')).not.toBeInTheDocument()

    // Also select แจ้งซ่อม -> should show both PM and REPAIR
    fireEvent.click(within(typeBox).getByRole('button', { name: /แจ้งซ่อม/ }))
    expect(screen.getByTestId('tracking-row-WO-101')).toBeInTheDocument()
    expect(screen.getByTestId('tracking-row-WO-102')).toBeInTheDocument()
    expect(screen.queryByTestId('tracking-row-WO-103')).not.toBeInTheDocument()

    // Click ALL in type container
    fireEvent.click(within(typeBox).getByRole('button', { name: /ทั้งหมด/ }))
    expect(screen.getByTestId('tracking-row-WO-103')).toBeInTheDocument()
  })

  it('filters by Problem Cause cards', () => {
    render(
      <WorkOrdersDashboard
        allJobs={testJobs}
        repairRequests={testRepairs}
      />
    )

    const causeBox = screen.getByTestId('dashboard-cause-filter-container')
    fireEvent.click(within(causeBox).getByRole('button', { name: /⚙️ เครื่องจักร/ }))

    expect(screen.getByTestId('tracking-row-WO-101')).toBeInTheDocument()
    expect(screen.queryByTestId('tracking-row-WO-102')).not.toBeInTheDocument()
  })

  it('supports sorting by MC with asc/desc toggle', () => {
    render(
      <WorkOrdersDashboard
        allJobs={testJobs}
        repairRequests={testRepairs}
      />
    )

    const sortBox = screen.getByTestId('dashboard-sort-filter-container')
    // Click รหัสเครื่อง
    fireEvent.click(within(sortBox).getByRole('button', { name: /รหัสเครื่อง/ }))

    // Direction button is present
    const dirBtn = within(sortBox).getByRole('button', { name: /↑ น้อย→มาก|↓ มาก→น้อย/ })
    expect(dirBtn).toBeInTheDocument()

    // Toggle direction
    fireEvent.click(dirBtn)
    expect(within(sortBox).getByRole('button', { name: /↑ น้อย→มาก|↓ มาก→น้อย/ })).toBeInTheDocument()
  })

  it('clears all active filters when Clear All button is clicked', () => {
    render(
      <WorkOrdersDashboard
        allJobs={testJobs}
        repairRequests={testRepairs}
      />
    )

    // Set search
    const searchInput = screen.getByPlaceholderText(/ค้นหาตามรหัสงาน, รหัสเครื่อง/)
    fireEvent.change(searchInput, { target: { value: 'ลูกสูบ' } })
    expect(screen.getByText(/กำลังกรอง \(1\/4\)/)).toBeInTheDocument()

    // Click clear button
    fireEvent.click(screen.getByRole('button', { name: /ล้างตัวกรองทั้งหมด/ }))

    expect(searchInput.value).toBe('')
    expect(screen.getByText('4 งาน')).toBeInTheDocument()
  })
})
