import { render, screen, waitFor, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// BUG-012: a failed repair-request list used to be a console.warn only, leaving
// the 1-tech-1-machine availability map blind. The Work Orders page now reports
// it to the shared banner store with a retry and clears it on success.

const mocks = vi.hoisted(() => ({
  save: vi.fn(async (j) => j),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  perms: { canAdd: true, canEdit: true, canDelete: true },
  user: { id: 'u-admin', username: 'admin', full_name: 'Admin User', role: 'admin' },
  jobs: [],
  repairList: vi.fn(async () => []),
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
    KpiSettingsAPI: { ...orig.KpiSettingsAPI, list: vi.fn().mockResolvedValue([]) },
    UserAPI: { ...orig.UserAPI, list: vi.fn().mockResolvedValue([]) },
    RepairRequestAPI: { ...orig.RepairRequestAPI, list: (...args) => mocks.repairList(...args) },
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
import { DataLoadErrorBanner } from '../../components/common/DataLoadErrorBanner'
import { getDataLoadErrors, resetDataLoadErrors } from '../../stores/dataLoadErrors'

describe('BUG-012: a failed repair-request list is surfaced, not silently empty', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetDataLoadErrors()
    window.localStorage.clear()
    window.history.replaceState({}, '', '/workorders')
    mocks.jobs = []
    mocks.repairList = vi.fn(async () => [])
  })

  it('reports the failure in the shared banner and clears it after a successful retry', async () => {
    mocks.repairList = vi.fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue([])

    render(
      <>
        <WorkOrders />
        <DataLoadErrorBanner />
      </>
    )

    await waitFor(() => expect(getDataLoadErrors()).toHaveLength(1))
    await screen.findByText(/network down/)
    expect(getDataLoadErrors()[0]).toMatchObject({
      key: 'workorders_repair_requests',
      label: 'รายการใบแจ้งซ่อม',
    })

    const retry = getDataLoadErrors()[0].retry
    expect(typeof retry).toBe('function')
    await act(async () => {
      await retry()
    })

    await waitFor(() => expect(getDataLoadErrors()).toHaveLength(0))
    expect(screen.queryByText(/network down/)).not.toBeInTheDocument()
  })

  it('leaves the banner empty when the repair-request list loads', async () => {
    render(<WorkOrders />)

    await waitFor(() => expect(mocks.repairList).toHaveBeenCalled())
    expect(getDataLoadErrors()).toHaveLength(0)
  })
})
