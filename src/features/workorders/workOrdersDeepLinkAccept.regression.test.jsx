import { render, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  save: vi.fn(async (j) => j),
  approveRepairRequest: vi.fn(async (id, payload) => ({ ok: true, data: { id, ...payload } })),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  perms: { canAdd: false, canEdit: false, canDelete: false },
  user: { id: 'u-viewer', username: 'viewer1', full_name: 'Viewer User', role: 'viewer' },
  jobs: [
    {
      id: 'wo-int',
      Job_ID: 'JOB-INT-1',
      MC: 'MC-01',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างหนึ่ง',
      Interruption_Logs: [
        {
          id: 'log-1',
          task_name: '[งานแทรก] MC-02: ซ่อมด่วน',
          start_time: '2026-12-07T08:00:00Z',
          end_time: null,
          target_req_id: 'rr-pend',
        },
      ],
    },
  ],
  repairRequests: [
    {
      id: 'rr-pend',
      request_no: 'RR202612-0001',
      status: 'PENDING',
      machine_mc: 'MC-02',
    },
  ],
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
  default: () => ({ isMobile: false }),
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
    TechnicianAPI: { ...orig.TechnicianAPI, list: vi.fn().mockResolvedValue([]) },
    RepairRequestAPI: { ...orig.RepairRequestAPI, list: vi.fn(async () => mocks.repairRequests) },
    MachineAPI: { ...orig.MachineAPI, list: vi.fn().mockResolvedValue([]) },
    CylinderAPI: { ...orig.CylinderAPI, list: vi.fn().mockResolvedValue([]) },
    AuditLogAPI: { ...orig.AuditLogAPI, list: vi.fn().mockResolvedValue([]) },
  }
})

vi.mock('../../modules/repair/repairLifecycle.js', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    approveRepairRequest: (...args) => mocks.approveRepairRequest(...args),
  }
})

vi.mock('../../components/pm/PMMonthlyScheduleView', () => ({
  syncPMWorkOrderToMonthlySchedule: vi.fn(),
  removePMWorkOrderFromMonthlySchedule: vi.fn(),
}))

import WorkOrders from './WorkOrders'

describe('WorkOrders action=accept_interrupt RBAC guard (OLD-3)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.perms = { canAdd: false, canEdit: false, canDelete: false }
    mocks.user = { id: 'u-viewer', username: 'viewer1', full_name: 'Viewer User', role: 'viewer' }
    window.history.replaceState(
      {},
      '',
      '/workorders?action=accept_interrupt&jobId=wo-int&logId=log-1&reqId=rr-pend&tech=%E0%B8%8A%E0%B9%88%E0%B8%B2%E0%B8%87%E0%B8%AB%E0%B8%99%E0%B8%B6%E0%B9%88%E0%B8%87'
    )
  })

  it('blocks viewer / !canEdit from mutating Interruption_Logs or approving PENDING RepairRequest via accept_interrupt deep link', async () => {
    render(<WorkOrders />)

    await waitFor(() => {
      expect(window.location.search).toBe('')
    })

    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.approveRepairRequest).not.toHaveBeenCalled()
    expect(mocks.toast.warning).toHaveBeenCalled()
  })
})
