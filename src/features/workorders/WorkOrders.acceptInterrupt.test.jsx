import { render, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// LINE deep link `?action=accept_interrupt` must accept from the LIVE work
// order row (read via WorkOrderAPI.get) and save with a CAS guard, so two
// technicians accepting at once cannot clobber each other's Interruption_Logs.

const CONFLICT_TOAST_TITLE = 'บันทึกการรับงานแทรกไม่สำเร็จ'
const CONFLICT_TOAST_BODY = 'งานนี้ถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่'

const mocks = vi.hoisted(() => ({
  save: vi.fn(async (j) => j),
  get: vi.fn(),
  approveRepairRequest: vi.fn(async (id, payload) => ({ ok: true, data: { id, ...payload } })),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  perms: { canAdd: true, canEdit: true, canDelete: true },
  user: { id: 'u-tech', username: 'tech1', full_name: 'ช่างเทคนิค', role: 'admin' },
  // Stale render snapshot: only I1 exists and nobody has accepted yet.
  jobs: [
    {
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
          target_job_type: 'PM',
          accepted_techs: [],
        },
      ],
    },
  ],
  // Live row: a newer version U2 carrying an extra interruption I2 added by a
  // concurrent edit, plus I1 already accepted by another technician.
  liveJob: {
    id: 'J1',
    Job_ID: 'JOB-LIVE-1',
    MC: 'MC-01',
    Status: 'IN_PROGRESS',
    updated_at: 'U2',
    Interruption_Logs: [
      {
        id: 'I1',
        task_name: 'งานแทรก: ซ่อมเครื่อง MC-02',
        start_time: '2026-12-11T08:00:00Z',
        end_time: null,
        status: 'ACCEPTED',
        accepted_at: '2026-12-11T08:05:00Z',
        accepted_by: 'ช่างบี',
        target_job_type: 'PM',
        accepted_techs: ['ช่างบี'],
      },
      {
        id: 'I2',
        task_name: 'งานแทรก: รอเบิกอะไหล่',
        start_time: '2026-12-11T08:10:00Z',
        end_time: null,
        status: 'PENDING',
        accepted_techs: [],
      },
    ],
  },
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
    WorkOrderAPI: { ...orig.WorkOrderAPI, get: (...args) => mocks.get(...args) },
    TechnicianAPI: { ...orig.TechnicianAPI, list: vi.fn().mockResolvedValue([]) },
    RepairRequestAPI: { ...orig.RepairRequestAPI, list: vi.fn(async () => []) },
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

describe('WorkOrders accept_interrupt live-row + CAS write path', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.perms = { canAdd: true, canEdit: true, canDelete: true }
    mocks.user = { id: 'u-tech', username: 'tech1', full_name: 'ช่างเทคนิค', role: 'admin' }
    mocks.save.mockImplementation(async (j) => j)
    mocks.get.mockImplementation(async () => ({ ...mocks.liveJob }))
    window.history.replaceState(
      {},
      '',
      '/workorders?action=accept_interrupt&jobId=J1&logId=I1&tech=%E0%B8%8A%E0%B9%88%E0%B8%B2%E0%B8%87A'
    )
  })

  it('accepts from the live row and saves with the live version as CAS guard', async () => {
    render(<WorkOrders />)

    await waitFor(() => {
      expect(mocks.save).toHaveBeenCalled()
    })

    // The live row was re-read before building the payload.
    expect(mocks.get).toHaveBeenCalledWith('J1')

    const [payload, options] = mocks.save.mock.calls[0]
    const logs = payload.Interruption_Logs

    // The payload keeps the concurrently added I2 and accepts I1 from the live copy.
    expect(logs.map((l) => String(l.id))).toEqual(['I1', 'I2'])
    const acceptedI1 = logs.find((l) => String(l.id) === 'I1')
    expect(acceptedI1.status).toBe('ACCEPTED')
    expect(acceptedI1.accepted_techs).toContain('ช่างA')
    expect(acceptedI1.accepted_techs).toContain('ช่างบี')

    // CAS: the save is guarded by the live row's updated_at, not the snapshot's.
    expect(options).toEqual({ expectedUpdatedAt: 'U2' })
  })

  it('A-31: a non-privileged technician cannot accept an interruption under a spoofed URL tech name', async () => {
    mocks.user = { id: 'u-real', username: 'realtech', full_name: 'ช่างจริง', role: 'technician' }
    mocks.perms = { canAdd: true, canEdit: true, canDelete: true }
    render(<WorkOrders />)

    await waitFor(() => {
      expect(mocks.save).toHaveBeenCalled()
    })

    const [payload] = mocks.save.mock.calls[0]
    const accepted = payload.Interruption_Logs.find((l) => String(l.id) === 'I1')
    expect(accepted.accepted_techs).toContain('ช่างจริง')
    expect(accepted.accepted_techs).not.toContain('ช่างA')
  })

  it('shows the Thai conflict toast and skips the success toast when the CAS write conflicts', async () => {
    const conflictErr = Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก (J1) กรุณาลองใหม่อีกครั้ง'), {
      code: 'RECORD_CONFLICT',
    })
    mocks.save.mockRejectedValue(conflictErr)

    render(<WorkOrders />)

    await waitFor(() => {
      expect(mocks.toast.error).toHaveBeenCalled()
    })

    expect(mocks.toast.error).toHaveBeenCalledWith(CONFLICT_TOAST_TITLE, CONFLICT_TOAST_BODY)
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })
})
