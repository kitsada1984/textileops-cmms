import { render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// BUG-082: a failed accept_interrupt deep link must not auto-approve the
// pending repair request or redirect away; approval failures on the legitimate
// path are surfaced with a toast instead of a console warning only.

const missingRow = () => Object.assign(
  new Error('JSON object requested, multiple (or no) rows returned'),
  { code: 'PGRST116' }
)

const mocks = vi.hoisted(() => ({
  save: vi.fn(async (j) => j),
  get: vi.fn(),
  approveRepairRequest: vi.fn(async (id, payload) => ({ ok: true, data: { id, ...payload } })),
  repairList: vi.fn(async () => []),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  perms: { canAdd: true, canEdit: true, canDelete: true },
  user: { id: 'u-tech', username: 'tech1', full_name: 'ช่างเทคนิค', role: 'admin' },
  jobs: [],
  liveJob: null,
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
    WorkOrderAPI: { ...orig.WorkOrderAPI, get: (...args) => mocks.get(...args) },
    TechnicianAPI: { ...orig.TechnicianAPI, list: vi.fn().mockResolvedValue([]) },
    RepairRequestAPI: { ...orig.RepairRequestAPI, list: (...args) => mocks.repairList(...args) },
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

const baseSnapshot = {
  id: 'J1',
  Job_ID: 'JOB-LIVE-1',
  MC: 'MC-01',
  Status: 'IN_PROGRESS',
  updated_at: 'U1',
  Interruption_Logs: [
    {
      id: 'I1',
      task_name: 'งานแทรก: ซ่อมเครื่อง MC-02',
      start_time: '2026-12-11T08:00:00Z',
      end_time: null,
      status: 'PENDING',
      target_job_type: 'REPAIR',
      target_req_id: 'rr-pend',
      accepted_techs: [],
    },
  ],
}

const pendingRepair = {
  id: 'rr-pend',
  request_no: 'RR202612-0001',
  status: 'PENDING',
  machine_mc: 'MC-02',
  cylinder_serial: 'CY-01',
}

function setUrl(query) {
  window.history.replaceState({}, '', `/workorders?${query}`)
}

describe('BUG-082: accept_interrupt failure does not auto-approve or redirect', () => {
  let timeoutSpy

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.perms = { canAdd: true, canEdit: true, canDelete: true }
    mocks.user = { id: 'u-tech', username: 'tech1', full_name: 'ช่างเทคนิค', role: 'admin' }
    mocks.jobs = [{ ...baseSnapshot }]
    mocks.liveJob = { ...baseSnapshot, updated_at: 'U2' }
    mocks.save.mockImplementation(async (j) => j)
    mocks.get.mockImplementation(async () => ({ ...mocks.liveJob }))
    mocks.repairList = vi.fn(async () => [pendingRepair])
    mocks.approveRepairRequest = vi.fn(async (id, payload) => ({ ok: true, data: { id, ...payload } }))
    timeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    setUrl('action=accept_interrupt&jobId=J1&logId=I1&tech=%E0%B8%8A%E0%B9%88%E0%B8%B2%E0%B8%87A')
  })

  afterEach(() => {
    timeoutSpy?.mockRestore()
  })

  it('keeps the error toast and does not approve or redirect when the accept save fails', async () => {
    mocks.save.mockRejectedValue(new Error('network down'))
    render(<WorkOrders />)

    await waitFor(() => {
      expect(mocks.toast.error).toHaveBeenCalledWith('บันทึกการรับงานแทรกไม่สำเร็จ', 'network down')
    })
    await new Promise((r) => setTimeout(r, 30))

    expect(mocks.approveRepairRequest).not.toHaveBeenCalled()
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(mocks.toast.error).toHaveBeenCalledWith('บันทึกการรับงานแทรกไม่สำเร็จ', 'network down')
    expect(timeoutSpy.mock.calls.some(([, delay]) => delay === 400)).toBe(false)
  })

  it('shows a warning and does not approve or redirect when the interruption log is missing', async () => {
    mocks.liveJob = {
      ...baseSnapshot,
      updated_at: 'U2',
      Interruption_Logs: [{ ...baseSnapshot.Interruption_Logs[0], id: 'I-OTHER' }],
    }
    render(<WorkOrders />)

    await waitFor(() => {
      expect(mocks.toast.warning).toHaveBeenCalled()
    })
    await new Promise((r) => setTimeout(r, 30))

    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.approveRepairRequest).not.toHaveBeenCalled()
    expect(timeoutSpy.mock.calls.some(([, delay]) => delay === 400)).toBe(false)
  })

  it('shows the deleted-row warning and does not approve or redirect when the work order is missing', async () => {
    setUrl('action=accept_interrupt&jobId=J1&logId=I1&reqId=rr-pend&tech=%E0%B8%8A%E0%B9%88%E0%B8%B2%E0%B8%87A')
    mocks.get.mockRejectedValue(missingRow())
    render(<WorkOrders />)

    await waitFor(() => {
      expect(mocks.toast.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    })
    await new Promise((r) => setTimeout(r, 30))

    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.approveRepairRequest).not.toHaveBeenCalled()
    expect(timeoutSpy.mock.calls.some(([, delay]) => delay === 400)).toBe(false)
  })

  it('surfaces an auto-approval failure instead of silently redirecting away', async () => {
    mocks.approveRepairRequest.mockRejectedValue(new Error('approval forbidden'))
    render(<WorkOrders />)

    await waitFor(() => {
      expect(mocks.toast.success).toHaveBeenCalled()
      expect(mocks.toast.error).toHaveBeenCalledWith(
        'อนุมัติใบแจ้งซ่อมอัตโนมัติไม่สำเร็จ',
        expect.stringContaining('approval forbidden')
      )
    })
    await new Promise((r) => setTimeout(r, 30))
    expect(timeoutSpy.mock.calls.some(([, delay]) => delay === 400)).toBe(false)
  })

  it('keeps the success redirect path unchanged for an accepted assigned work order', async () => {
    setUrl('action=accept_interrupt&jobId=J1&logId=I1&jobType=PM&targetJobId=JOB-PM-05&tech=%E0%B8%8A%E0%B9%88%E0%B8%B2%E0%B8%87A')
    mocks.liveJob = {
      ...baseSnapshot,
      updated_at: 'U2',
      Interruption_Logs: [
        { ...baseSnapshot.Interruption_Logs[0], target_job_type: 'PM', target_req_id: null },
      ],
    }
    render(<WorkOrders />)

    await waitFor(() => {
      expect(mocks.save).toHaveBeenCalled()
      expect(mocks.toast.success).toHaveBeenCalled()
    })
    await waitFor(() => {
      expect(window.location.search).toContain('job=')
    })
    expect(mocks.approveRepairRequest).not.toHaveBeenCalled()
  })
})
