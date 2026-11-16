import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Dashboard from './Dashboard'

// Characterization tests (plan Task 2): lock Dashboard render behavior
// before splitting the main component.
// (Mock datasets live inside the vi.mock factory below — vitest hoists
// factories, so top-level variables are not visible there.)

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  const byApi = new Map([
    ['MachineAPI', [
      { id: 'm1', Status: 'BREAKDOWN' },
      { id: 'm2', Status: 'RUNNING' },
    ]],
    ['WorkOrderAPI', [
      { id: 'w1', Status: 'OPEN', Job_ID: 'JOB-TEST-1', MC: 'MC-01', JobType: 'PM', Technicians: 'ช่างสมชาย' },
      { id: 'w2', Status: 'WAITING_TECH', Job_ID: 'JOB-TEST-2', MC: 'MC-02', JobType: 'SETUP', Problem: 'รอช่างเซ็ตอัพ' },
    ]],
    ['RepairRequestAPI', [
      {
        id: 'r1',
        request_no: 'REQ-TEST-01',
        status: 'PENDING',
        machine_mc: 'MC-01',
        created_at: '2026-11-01T08:00:00.000Z',
      },
    ]],
  ])
  const patched = { ...orig }
  for (const key of Object.keys(patched)) {
    if (patched[key] && typeof patched[key] === 'object' && 'list' in patched[key]) {
      const rows = byApi.get(key) || []
      patched[key] = { ...patched[key], list: async () => rows }
    }
  }
  return patched
})

function renderDashboard() {
  return render(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>
  )
}

describe('Dashboard characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.print = vi.fn()
  })

  it('shows machine KPI labels with live counts', async () => {
    renderDashboard()

    expect(await screen.findAllByText('dash_total_mc')).not.toHaveLength(0)
    expect(screen.getAllByText('dash_breakdown')).not.toHaveLength(0)
  })

  it('lists the pending repair row', async () => {
    renderDashboard()

    expect(await screen.findAllByText('REQ-TEST-01')).not.toHaveLength(0)
  })

  it('opens the repair drawer when the row is clicked', async () => {
    renderDashboard()
    const rows = await screen.findAllByText('REQ-TEST-01')

    fireEvent.click(rows[0])

    expect(await screen.findAllByText(/งานแจ้งซ่อม: REQ-TEST-01/)).not.toHaveLength(0)
  })

  it('lists the pending work order row', async () => {
    renderDashboard()

    expect(await screen.findAllByText('JOB-TEST-1')).not.toHaveLength(0)
  })

  it('displays WAITING_TECH work order with รอช่าง badge-yellow and opens drawer', async () => {
    renderDashboard()

    expect(await screen.findAllByText('JOB-TEST-2')).not.toHaveLength(0)
    const waitingBadges = await screen.findAllByText('รอช่าง')
    expect(waitingBadges.length).toBeGreaterThan(0)
    expect(waitingBadges[0].className).toContain('badge-yellow')

    fireEvent.click(waitingBadges[0])
    expect(await screen.findAllByText(/ใบสั่งงาน: JOB-TEST-2/)).not.toHaveLength(0)
  })
})

describe('Dashboard workorder badge helpers', () => {
  it('maps all workorder statuses to correct badge classes and localized labels', async () => {
    const { getWorkOrderBadgeClass, getWorkOrderBadgeLabel } = await import('./dashboardHelpers.jsx')

    expect(getWorkOrderBadgeClass('WAITING_TECH')).toBe('badge-yellow')
    expect(getWorkOrderBadgeLabel('WAITING_TECH')).toBe('รอช่าง')

    expect(getWorkOrderBadgeClass('WAITING_PARTS')).toBe('badge-purple')
    expect(getWorkOrderBadgeLabel('WAITING_PARTS')).toBe('รออะไหล่')

    expect(getWorkOrderBadgeClass('WAITING_SUMMARY')).toBe('badge-blue')
    expect(getWorkOrderBadgeLabel('WAITING_SUMMARY')).toBe('รอสรุป')

    expect(getWorkOrderBadgeClass('WAITING_DYE_TEST')).toBe('badge-teal')
    expect(getWorkOrderBadgeLabel('WAITING_DYE_TEST')).toBe('รอเทส-ย้อม')

    expect(getWorkOrderBadgeClass('IN_PROGRESS')).toBe('badge-orange')
    expect(getWorkOrderBadgeLabel('IN_PROGRESS')).toBe('กำลังทำ')

    expect(getWorkOrderBadgeClass('COMPLETED')).toBe('badge-green')
    expect(getWorkOrderBadgeLabel('COMPLETED')).toBe('เสร็จสิ้น')

    expect(getWorkOrderBadgeClass('OPEN')).toBe('badge-blue')
    expect(getWorkOrderBadgeLabel('OPEN')).toBe('เปิด')

    expect(getWorkOrderBadgeClass('CANCELLED')).toBe('badge-gray')
    expect(getWorkOrderBadgeLabel('CANCELLED')).toBe('ยกเลิก')
  })
})
