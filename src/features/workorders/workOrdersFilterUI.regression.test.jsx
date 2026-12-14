import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// The records tab owns one accordion (BUG-028) and year pills that must follow
// the same delete visibility as their counts (BUG-031). Both live in the big
// parent component, so this renders the real WorkOrders with thin API mocks.

const mocks = vi.hoisted(() => ({
  save: vi.fn(async (j) => j),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  perms: { canAdd: true, canEdit: true, canDelete: true },
  user: { id: 'u-admin', username: 'admin', full_name: 'Admin User', role: 'admin' },
  jobs: [],
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: mocks.user, refreshUser: vi.fn() }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mocks.toast,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => mocks.perms,
}))

vi.mock('../../hooks/useDeviceView', () => ({
  default: () => ({ isMobile: false, isTablet: false, isDesktop: true }),
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (_r, _f, fallback) => fallback,
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useEntity', () => ({
  default: () => ({
    data: mocks.jobs,
    loading: false,
    load: vi.fn(),
    save: mocks.save,
    remove: vi.fn(),
  }),
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    WorkOrderAPI: { ...orig.WorkOrderAPI, get: vi.fn() },
    TechnicianAPI: { ...orig.TechnicianAPI, list: vi.fn().mockResolvedValue([]) },
    RepairRequestAPI: { ...orig.RepairRequestAPI, list: vi.fn(async () => []) },
    MachineAPI: { ...orig.MachineAPI, list: vi.fn().mockResolvedValue([]) },
    CylinderAPI: { ...orig.CylinderAPI, list: vi.fn().mockResolvedValue([]) },
    AuditLogAPI: { ...orig.AuditLogAPI, list: vi.fn().mockResolvedValue([]) },
  }
})

vi.mock('../../components/pm/PMMonthlyScheduleView', () => ({
  syncPMWorkOrderToMonthlySchedule: vi.fn(),
  removePMWorkOrderFromMonthlySchedule: vi.fn(),
}))

import WorkOrders from './WorkOrders'

function renderWorkOrders() {
  return render(<WorkOrders />)
}

describe('Work Orders filter accordion / year pills (BUG-028, BUG-031)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    window.history.replaceState({}, '', '/workorders')
    mocks.jobs = []
  })

  it('BUG-028: the filter accordion is owned by the records tab and persists its own state', () => {
    const { unmount } = renderWorkOrders()

    const toggle = screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ })
    // Pre-fix visible behavior: closed on first load (local key unset).
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(window.localStorage.getItem('gemma_wo_filter_open')).toBe('true')
    // The dead parent panel keys are never written.
    expect(window.localStorage.getItem('textileops_wo_filter_type_open')).toBeNull()
    expect(window.localStorage.getItem('textileops_wo_filter_status_open')).toBeNull()
    expect(window.localStorage.getItem('textileops_wo_filter_cause_open')).toBeNull()

    unmount()
    renderWorkOrders()

    // The records tab restores its own persisted open state on the next mount.
    expect(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ })).toHaveAttribute('aria-expanded', 'true')
  })

  it('BUG-031: year pills exclude years that only exist on deleted rows', () => {
    mocks.jobs = [
      {
        id: 'wo-active-2026',
        Job_ID: 'JOB-20260301-0001',
        MC: 'MC-01',
        Status: 'IN_PROGRESS',
        JobType: 'REPAIR',
        StartDate: '2026-03-01',
        IsDeleted: false,
      },
      {
        id: 'wo-deleted-2025',
        Job_ID: 'JOB-20250301-0001',
        MC: 'MC-02',
        Status: 'IN_PROGRESS',
        JobType: 'REPAIR',
        StartDate: '2025-03-01',
        IsDeleted: true,
      },
    ]

    // Open the accordion through the child's own fallback so this test isolates
    // the year-pill visibility from the accordion wire-up (BUG-028).
    window.localStorage.setItem('gemma_wo_filter_open', 'true')
    renderWorkOrders()

    expect(screen.getByRole('button', { name: /^2026/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^2025/ })).not.toBeInTheDocument()
  })

  it('prunes a selected year that is no longer visible instead of showing zero rows', () => {
    mocks.jobs = [
      {
        id: 'wo-active-2026',
        Job_ID: 'JOB-20260301-0001',
        MC: 'MC-01',
        Status: 'IN_PROGRESS',
        JobType: 'REPAIR',
        StartDate: '2026-03-01',
        IsDeleted: false,
      },
      {
        id: 'wo-deleted-2025',
        Job_ID: 'JOB-20250301-0001',
        MC: 'MC-02',
        Status: 'IN_PROGRESS',
        JobType: 'REPAIR',
        StartDate: '2025-03-01',
        IsDeleted: true,
      },
    ]
    window.localStorage.setItem('gemma_wo_filter_open', 'true')
    renderWorkOrders()

    fireEvent.click(screen.getByRole('button', { name: /^2026/ }))
    expect(screen.getByText('JOB-20260301-0001')).toBeInTheDocument()
    expect(screen.queryByText('JOB-20250301-0001')).not.toBeInTheDocument()

    // Switching to the deleted rows removes the 2026 pill; the stale selection
    // must be pruned rather than leaving the list filtered to zero.
    fireEvent.click(screen.getByRole('checkbox', { name: /รายการที่ลบ/ }))

    expect(screen.queryByText('ไม่พบรายการใบสั่งงาน')).not.toBeInTheDocument()
    expect(screen.getByText('JOB-20250301-0001')).toBeInTheDocument()
  })
})
