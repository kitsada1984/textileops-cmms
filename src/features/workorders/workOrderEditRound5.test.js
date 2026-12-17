import { describe, it, expect, vi, beforeEach } from 'vitest'
import { saveEditJob, releaseSourceRepair } from './workOrderEdit'
import * as repairModule from '../../modules/repair'
import * as pmModule from '../../components/pm/PMMonthlyScheduleView'

// Default tech-lock client: no-op/ok for tests that do not exercise locks.
vi.mock('../../api/techLockClient', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    claimTechnicianLocks: vi.fn(async () => ({
      ok: true,
      claimed: [],
      newlyClaimed: [],
      alreadyOwned: [],
      leaseId: 'lease-test',
      expiresAt: null,
    })),
    commitTechnicianLocks: vi.fn(async () => ({ ok: true, committed: [] })),
    releaseTechnicianLocks: vi.fn(async () => ({ ok: true, released: 0 })),
  }
})

vi.mock('../../modules/repair', async (importOriginal) => {
  const mod = await importOriginal()
  return {
    ...mod,
    syncWorkOrderToRepairRequest: vi.fn(),
    syncRepairWorkOrderRecord: vi.fn(),
  }
})

vi.mock('../../components/pm/PMMonthlyScheduleView', async (importOriginal) => {
  const mod = await importOriginal()
  return {
    ...mod,
    syncPMWorkOrderToMonthlySchedule: vi.fn(),
  }
})

const user = { username: 'admin', full_name: 'Admin', role: 'admin' }

function toast() {
  return { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}

function uiHandlers() {
  return { setEditSubmitting: vi.fn(), setEditModalOpen: vi.fn(), setEditJob: vi.fn() }
}

function baseDeps(over = {}) {
  return {
    editTechs: ['A'],
    user,
    saveJob: vi.fn().mockResolvedValue({}),
    ...uiHandlers(),
    technicians: [],
    systemUsers: [],
    notifyFn: vi.fn().mockResolvedValue({}),
    cylinders: [],
    toast: toast(),
    editSubmitting: false,
    allJobs: [],
    repairRequests: [],
    ...over,
  }
}

beforeEach(() => {
  vi.mocked(repairModule.syncWorkOrderToRepairRequest).mockReset().mockResolvedValue(undefined)
  vi.mocked(repairModule.syncRepairWorkOrderRecord).mockReset().mockResolvedValue({ action: 'none' })
  vi.mocked(pmModule.syncPMWorkOrderToMonthlySchedule).mockReset().mockResolvedValue(null)
})

describe('BUG-066: edit transfers only the effective added technicians', () => {
  it('does not release a busy technician on a comment-only WAITING_PARTS edit', async () => {
    const target = {
      id: 'wo-66', Job_ID: 'JOB-66', MC: 'MC-66', Status: 'WAITING_PARTS',
      _prevStatus: 'WAITING_PARTS', statusTouched: false, Comment: 'old',
      Technicians: 'A', updated_at: 'STALE',
    }
    const liveTarget = { ...target, updated_at: 'U1' }
    const source = {
      id: 'wo-66-src', Job_ID: 'JOB-66-SRC', MC: 'MC-99',
      Status: 'IN_PROGRESS', Technicians: 'A', updated_at: 'S0',
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const t = toast()
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveTarget) }

    await saveEditJob({
      ...baseDeps({ editTechs: ['A'], saveJob, toast: t, workOrderApi }),
      editJob: { ...target, Comment: 'new' },
      technicians: [],
      techAvailabilityMap: {
        A: { isBusy: true, machineMc: 'MC-99', source: 'WORK_ORDER', jobId: 'wo-66-src', jobRecord: source },
      },
      allJobs: [target, source],
      repairsLoaded: true,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0]).toMatchObject({
      id: 'wo-66', Comment: 'new', Status: 'WAITING_PARTS', Technicians: 'A',
    })
    expect(t.success).toHaveBeenCalled()
    expect(t.warning).not.toHaveBeenCalled()
  })

  it('does not release an untouched technician on a stale removal', async () => {
    const target = {
      id: 'wo-66-stale', Job_ID: 'JOB-66-STALE', MC: 'MC-66', Status: 'WAITING_PARTS',
      _prevStatus: 'WAITING_PARTS', statusTouched: false, Comment: 'old',
      Technicians: 'A, B', updated_at: 'STALE',
    }
    // Another device already removed B; the user's modal still removes B.
    const liveTarget = { ...target, Technicians: 'A', updated_at: 'U1' }
    const source = {
      id: 'wo-66-src-stale', Job_ID: 'JOB-66-SRC-STALE', MC: 'MC-99',
      Status: 'IN_PROGRESS', Technicians: 'A', updated_at: 'S0',
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const t = toast()
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveTarget) }

    await saveEditJob({
      ...baseDeps({ editTechs: ['A'], saveJob, toast: t, workOrderApi }),
      editJob: { ...target, Comment: 'remove stale B' },
      technicians: [],
      techAvailabilityMap: {
        A: { isBusy: true, machineMc: 'MC-99', source: 'WORK_ORDER', jobId: 'wo-66-src-stale', jobRecord: source },
      },
      allJobs: [target, source],
      repairsLoaded: true,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-66-stale', Technicians: 'A' })
    expect(t.success).toHaveBeenCalled()
  })

  it('still transfers an intentionally added busy technician', async () => {
    const target = {
      id: 'wo-66-add', Job_ID: 'JOB-66-ADD', MC: 'MC-66', Status: 'IN_PROGRESS',
      _prevStatus: 'IN_PROGRESS', statusTouched: false, Comment: 'old',
      Technicians: 'A', updated_at: 'STALE',
    }
    const liveTarget = { ...target, updated_at: 'U1' }
    const source = {
      id: 'wo-66-src-add', Job_ID: 'JOB-66-SRC-ADD', MC: 'MC-98',
      Status: 'IN_PROGRESS', Technicians: 'C', updated_at: 'S0',
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const t = toast()
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) => (id === 'wo-66-src-add'
        ? { ...source, updated_at: 'S1' }
        : liveTarget)),
    }

    await saveEditJob({
      ...baseDeps({ editTechs: ['A', 'C'], saveJob, toast: t, workOrderApi }),
      editJob: { ...target, Comment: 'add C' },
      technicians: [],
      techAvailabilityMap: {
        C: { isBusy: true, machineMc: 'MC-98', source: 'WORK_ORDER', jobId: 'wo-66-src-add', jobRecord: source },
      },
      allJobs: [target, source],
      repairsLoaded: true,
    })

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-66-src-add', Status: 'WAITING_TECH', Technicians: '' })
    expect(saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-66-add', Technicians: 'A, C' })
  })
})

describe('BUG-067: stale COMPLETED edit preserves a reopened active interruption', () => {
  it('keeps the live active interruption open when the live row was reopened', async () => {
    const oldLog = {
      id: 'OLD', task_name: 'old', is_active: false,
      start_time: '2026-12-10T01:00:00.000Z', end_time: '2026-12-10T02:00:00.000Z',
    }
    const activeLog = {
      id: 'ACTIVE-NEW', task_name: 'new', is_active: true,
      start_time: '2026-12-14T01:00:00.000Z', end_time: null,
    }
    const editJob = {
      id: 'wo-67', Job_ID: 'JOB-67', MC: 'MC-67', Status: 'COMPLETED',
      _prevStatus: 'COMPLETED', statusTouched: false, Comment: 'old',
      Technicians: 'A', updated_at: 'STALE', Interruption_Logs: [oldLog],
    }
    const liveJob = {
      ...editJob, Status: 'IN_PROGRESS', updated_at: 'U1',
      Interruption_Logs: [oldLog, activeLog],
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const t = toast()
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      ...baseDeps({ editTechs: ['A'], saveJob, toast: t, workOrderApi }),
      editJob: { ...editJob, Comment: 'new comment' },
      allJobs: [editJob],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('IN_PROGRESS')
    const liveEntry = saved.Interruption_Logs.find((l) => l.id === 'ACTIVE-NEW')
    expect(liveEntry).toBeTruthy()
    expect(liveEntry.is_active).toBe(true)
    expect(liveEntry.end_time).toBeNull()
    expect(saved.Interruption_Logs.find((l) => l.id === 'OLD')).toBeTruthy()
    expect(t.success).toHaveBeenCalled()
  })

  it('still closes active interruptions when the final merged status is COMPLETED', async () => {
    const oldLog = {
      id: 'OLD', task_name: 'old', is_active: false,
      start_time: '2026-12-10T01:00:00.000Z', end_time: '2026-12-10T02:00:00.000Z',
    }
    const activeLog = {
      id: 'LIVE-ACTIVE', task_name: 'new', is_active: true,
      start_time: '2026-12-14T01:00:00.000Z', end_time: null,
    }
    const editJob = {
      id: 'wo-67b', Job_ID: 'JOB-67B', MC: 'MC-67', Status: 'COMPLETED',
      _prevStatus: 'COMPLETED', statusTouched: false, Comment: 'old',
      Technicians: 'A', updated_at: 'STALE', Interruption_Logs: [oldLog],
    }
    const liveJob = {
      ...editJob, updated_at: 'U1', Interruption_Logs: [oldLog, activeLog],
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      ...baseDeps({ editTechs: ['A'], saveJob, workOrderApi }),
      editJob: { ...editJob, Comment: 'new comment' },
      allJobs: [editJob],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('COMPLETED')
    const closedEntry = saved.Interruption_Logs.find((l) => l.id === 'LIVE-ACTIVE')
    expect(closedEntry.is_active).toBe(false)
    expect(closedEntry.end_time).toBeTruthy()
  })
})

describe('BUG-069: rollback re-runs the release-triggered syncs', () => {
  it('re-runs repair-to-WO sync after a successful repair rollback', async () => {
    const toastObj = toast()
    const sourceRepair = { id: 88, request_no: 'RR202611-088', status: 'IN_PROGRESS', technician_name: 'X, Y' }
    const liveRepair = { ...sourceRepair, technician_name: 'X, Y, Z', updated_at: 'R0' }
    const targetWo = { id: 'wo-dst-069', Job_ID: 'JOB-DST-069', MC: 'MC-2', Status: 'IN_PROGRESS', Technicians: '' }
    const saveJob = vi.fn().mockRejectedValue(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const updateRepairFn = vi.fn()
      .mockResolvedValueOnce({ data: { ...liveRepair, technician_name: 'Y, Z', updated_at: 'R1' } })
      .mockResolvedValueOnce({ data: { ...liveRepair, updated_at: 'R2' } })
    const syncRepairWoFn = vi.fn().mockResolvedValue({ action: 'none' })
    const repairRequestApi = { get: vi.fn().mockResolvedValue(liveRepair) }
    const workOrderApi = { get: vi.fn().mockResolvedValue({ ...targetWo, updated_at: 'U1' }) }

    await saveEditJob({
      ...baseDeps({ editTechs: ['X'], saveJob, toast: toastObj, workOrderApi }),
      editJob: { ...targetWo, Comment: 'move' },
      technicians: [],
      techAvailabilityMap: {
        X: { isBusy: true, source: 'REPAIR', jobId: 88, jobRecord: sourceRepair },
      },
      allJobs: [targetWo],
      repairRequests: [sourceRepair],
      repairRequestApi,
      updateRepairFn,
      syncRepairWoFn,
    })

    expect(syncRepairWoFn).toHaveBeenCalledTimes(2)
    expect(syncRepairWoFn.mock.calls[1][0]).toMatchObject({
      id: 88, status: 'IN_PROGRESS', technician_name: 'X, Y, Z',
    })
    expect(syncRepairWoFn.mock.calls[1][1]).toEqual({ workOrderApi, createIfMissing: false })
    expect(toastObj.error).toHaveBeenCalled()
  })

  it('does not run an extra rollback sync when the edit save succeeds', async () => {
    const toastObj = toast()
    const sourceRepair = { id: 89, request_no: 'RR202611-089', status: 'IN_PROGRESS', technician_name: 'X, Y' }
    const liveRepair = { ...sourceRepair, technician_name: 'X, Y, Z', updated_at: 'R0' }
    const targetWo = { id: 'wo-dst-069b', Job_ID: 'JOB-DST-069B', MC: 'MC-2', Status: 'IN_PROGRESS', Technicians: '' }
    const saveJob = vi.fn().mockResolvedValue({})
    const updateRepairFn = vi.fn().mockResolvedValueOnce({
      data: { ...liveRepair, technician_name: 'Y, Z', updated_at: 'R1' },
    })
    const syncRepairWoFn = vi.fn().mockResolvedValue({ action: 'none' })
    const repairRequestApi = { get: vi.fn().mockResolvedValue(liveRepair) }
    const workOrderApi = { get: vi.fn().mockResolvedValue({ ...targetWo, updated_at: 'U1' }) }

    await saveEditJob({
      ...baseDeps({ editTechs: ['X'], saveJob, toast: toastObj, workOrderApi }),
      editJob: { ...targetWo, Comment: 'move' },
      technicians: [],
      techAvailabilityMap: {
        X: { isBusy: true, source: 'REPAIR', jobId: 89, jobRecord: sourceRepair },
      },
      allJobs: [targetWo],
      repairRequests: [sourceRepair],
      repairRequestApi,
      updateRepairFn,
      syncRepairWoFn,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(syncRepairWoFn).toHaveBeenCalledTimes(1)
    expect(syncRepairWoFn.mock.calls[0][0]).toMatchObject({ id: 89, technician_name: 'Y, Z' })
    expect(toastObj.success).toHaveBeenCalled()
  })

  it('re-runs WO PM and repair syncs from the restored source row after rollback', async () => {
    const toastObj = toast()
    const sourceWo = {
      id: 'wo-pm-src-069', Job_ID: 'JOB-PM-SRC-069', MC: 'MC-1', JobType: 'PM',
      Status: 'IN_PROGRESS', Technicians: 'A', updated_at: 'S0',
      Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR-PM-069', req_id: 'rr-pm-069' }),
    }
    const targetWo = {
      id: 'wo-pm-dst-069', Job_ID: 'JOB-PM-DST-069', MC: 'MC-2',
      Status: 'IN_PROGRESS', Technicians: '', updated_at: 'U0',
    }
    let call = 0
    const saveJob = vi.fn().mockImplementation(async () => {
      call += 1
      if (call === 1) return { updated_at: 'S1' }
      if (call === 2) throw Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })
      return {}
    })
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) => (id === 'wo-pm-src-069'
        ? sourceWo
        : { ...targetWo, updated_at: 'U1' })),
    }

    await saveEditJob({
      ...baseDeps({ editTechs: ['A'], saveJob, toast: toastObj, workOrderApi }),
      editJob: { ...targetWo, Comment: 'move' },
      technicians: [],
      techAvailabilityMap: {
        A: { isBusy: true, machineMc: 'MC-1', source: 'WORK_ORDER', jobId: 'wo-pm-src-069', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
    })

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(pmModule.syncPMWorkOrderToMonthlySchedule).toHaveBeenCalledTimes(2)
    expect(pmModule.syncPMWorkOrderToMonthlySchedule.mock.calls[1][0]).toMatchObject({
      id: 'wo-pm-src-069', Job_ID: 'JOB-PM-SRC-069', JobType: 'PM', Status: 'IN_PROGRESS', Technicians: 'A',
    })
    expect(repairModule.syncWorkOrderToRepairRequest).toHaveBeenCalledTimes(2)
    expect(repairModule.syncWorkOrderToRepairRequest.mock.calls[1][0]).toMatchObject({
      id: 'wo-pm-src-069', Job_ID: 'JOB-PM-SRC-069', Status: 'IN_PROGRESS', Technicians: 'A',
    })
  })
})

describe('BUG-070: edit availability guard runs for active effective assignments', () => {
  const transitionJob = (over = {}) => ({
    id: 'wo-70', Job_ID: 'JOB-70', MC: 'MC-70', Status: 'IN_PROGRESS',
    _prevStatus: 'WAITING_PARTS', statusTouched: true,
    Comment: 'resume', Technicians: 'A', updated_at: 'STALE', ...over,
  })
  const liveWaiting = () => ({
    id: 'wo-70', Job_ID: 'JOB-70', MC: 'MC-70', Status: 'WAITING_PARTS',
    Technicians: 'A', updated_at: 'U1',
  })

  it('blocks WAITING_PARTS -> IN_PROGRESS with existing techs when the repair list is unknown', async () => {
    const editJob = transitionJob()
    const liveJob = liveWaiting()
    const saveJob = vi.fn().mockResolvedValue({})
    const t = toast()
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      ...baseDeps({ editTechs: ['A'], saveJob, toast: t, workOrderApi }),
      editJob,
      allJobs: [liveJob],
      repairsLoaded: true,
      repairsError: 'network down',
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('โหลดข้อมูลงานซ่อมไม่ครบ', 'ยังโหลดข้อมูลงานซ่อมไม่ครบ กรุณาลองใหม่')
  })

  it('blocks WAITING_PARTS -> IN_PROGRESS when an existing technician is busy elsewhere', async () => {
    const editJob = transitionJob()
    const liveJob = liveWaiting()
    const busyJob = {
      id: 'wo-busy-70', Job_ID: 'JOB-BUSY-70', MC: 'MC-99',
      Status: 'IN_PROGRESS', Technicians: 'A',
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const t = toast()
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      ...baseDeps({ editTechs: ['A'], saveJob, toast: t, workOrderApi }),
      editJob,
      allJobs: [liveJob, busyJob],
      repairsLoaded: true,
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('MC-99'))
  })

  it('saves WAITING_PARTS -> IN_PROGRESS when the repair list is known and the tech is free', async () => {
    const editJob = transitionJob()
    const liveJob = liveWaiting()
    const otherJob = {
      id: 'wo-other-70', Job_ID: 'JOB-OTHER-70', MC: 'MC-01',
      Status: 'IN_PROGRESS', Technicians: 'B',
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const t = toast()
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      ...baseDeps({ editTechs: ['A'], saveJob, toast: t, workOrderApi }),
      editJob,
      allJobs: [liveJob, otherJob],
      repairsLoaded: true,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ Status: 'IN_PROGRESS', Technicians: 'A' })
    expect(t.warning).not.toHaveBeenCalled()
    expect(t.success).toHaveBeenCalled()
  })
})

describe('BUG-071: status changed away and back is not a deliberate status edit', () => {
  it('adopts a concurrent completion when the final status matches the modal-open baseline', async () => {
    const liveJob = {
      id: 'wo-71', Job_ID: 'JOB-71', Status: 'COMPLETED', Technicians: 'A', updated_at: 'U1',
      CompletedBy: 'other', WorkingDurationText: '2 วัน', WorkingHoursDecimal: 12,
      EndDate: '2026-12-12', EndTime: '17:00:00', EndTimestamp: '2026-12-12T10:00:00.000Z',
      DateEnd: '2026-12-12T10:00:00.000Z',
      StatusHistory: [
        { status: 'IN_PROGRESS', start_at: 'S1', end_at: 'S2' },
        { status: 'COMPLETED', start_at: 'S2', end_at: 'S2' },
      ],
    }
    const editJob = {
      id: 'wo-71', Job_ID: 'JOB-71', Status: 'IN_PROGRESS',
      _prevStatus: 'IN_PROGRESS', statusTouched: true,
      Comment: 'new comment', Technicians: 'A', updated_at: 'STALE',
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const t = toast()
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      ...baseDeps({ editTechs: ['A'], saveJob, toast: t, workOrderApi }),
      editJob,
      allJobs: [editJob],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('COMPLETED')
    expect(saved.CompletedBy).toBe('other')
    expect(saved.WorkingDurationText).toBe('2 วัน')
    expect(saved.EndTimestamp).toBe('2026-12-12T10:00:00.000Z')
    expect(saved.Comment).toBe('new comment')
    expect(saved.StatusHistory[saved.StatusHistory.length - 1].status).toBe('COMPLETED')
    expect(saved.statusTouched).toBeUndefined()
    expect(t.success).toHaveBeenCalled()
  })

  it('treats a genuine status change as deliberate and keeps the payload status', async () => {
    const liveJob = {
      id: 'wo-71b', Job_ID: 'JOB-71B', Status: 'COMPLETED', Technicians: 'A', updated_at: 'U1',
      CompletedBy: 'other', StatusHistory: [
        { status: 'IN_PROGRESS', start_at: 'S1', end_at: 'S2' },
        { status: 'COMPLETED', start_at: 'S2', end_at: 'S2' },
      ],
    }
    const editJob = {
      id: 'wo-71b', Job_ID: 'JOB-71B', Status: 'WAITING_PARTS',
      _prevStatus: 'IN_PROGRESS', statusTouched: true,
      Comment: 'pause', Technicians: 'A', updated_at: 'STALE',
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      ...baseDeps({ editTechs: ['A'], saveJob, workOrderApi }),
      editJob,
      allJobs: [editJob],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('WAITING_PARTS')
    expect(saved.StatusHistory[saved.StatusHistory.length - 1].status).toBe('WAITING_PARTS')
  })
})

describe('BUG-078: deleted repair source and scoped deleted-WO mapping', () => {
  const missingRow = () => Object.assign(
    new Error('JSON object requested, multiple (or no) rows returned'),
    { code: 'PGRST116' }
  )

  it('skips a deleted source repair and still saves the WO edit without the deleted-WO toast', async () => {
    const t = toast()
    const handlers = uiHandlers()
    const sourceRepair = { id: 88, request_no: 'RR202611-078', status: 'IN_PROGRESS', technician_name: 'X' }
    const targetWo = {
      id: 'wo-78', Job_ID: 'JOB-78', MC: 'MC-78',
      Status: 'IN_PROGRESS', Technicians: '', updated_at: 'S0',
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const repairRequestApi = {
      get: vi.fn().mockRejectedValue(missingRow()),
      update: vi.fn().mockRejectedValue(missingRow()),
    }
    const updateRepairFn = vi.fn().mockRejectedValue(new Error('ไม่พบข้อมูลใบแจ้งซ่อมในระบบ (อาจถูกลบแล้ว)'))
    const workOrderApi = { get: vi.fn().mockResolvedValue({ ...targetWo, updated_at: 'U1' }) }

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'edit' },
      editTechs: ['X'],
      user,
      saveJob,
      ...handlers,
      technicians: [],
      systemUsers: [],
      notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [],
      toast: t,
      editSubmitting: false,
      techAvailabilityMap: {
        X: { isBusy: true, source: 'REPAIR', jobId: 88, jobRecord: sourceRepair },
      },
      allJobs: [targetWo],
      repairRequests: [sourceRepair],
      workOrderApi,
      repairRequestApi,
      updateRepairFn,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-78', Technicians: 'X' })
    expect(updateRepairFn).not.toHaveBeenCalled()
    expect(repairRequestApi.update).not.toHaveBeenCalled()
    expect(t.success).toHaveBeenCalled()
    expect(t.error).not.toHaveBeenCalled()
    expect(t.warning).not.toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.anything())
    expect(t.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานต้นทางไม่สำเร็จ',
      expect.stringContaining('RR202611-078')
    )
  })

  it('treats a null live repair read as an already-missing source and skips it', async () => {
    const sourceRepair = { id: 90, request_no: 'RR202611-090', status: 'IN_PROGRESS', technician_name: 'X' }
    const repairRequestApi = { get: vi.fn().mockResolvedValue(null), update: vi.fn() }
    const updateRepairFn = vi.fn()
    const onReleaseSkipped = vi.fn()

    const result = await releaseSourceRepair({
      sourceRepair,
      pulledTechs: ['X'],
      nowIso: '2026-12-15T00:00:00.000Z',
      repairRequestApi,
      workOrderApi: null,
      updateRepairFn,
      onReleaseSkipped,
    })

    expect(result).toBeNull()
    expect(updateRepairFn).not.toHaveBeenCalled()
    expect(repairRequestApi.update).not.toHaveBeenCalled()
    expect(onReleaseSkipped).toHaveBeenCalledWith(
      expect.objectContaining({ source: sourceRepair })
    )
  })

  it('does not bypass CAS with an absolute update after a transient updateRepairFn failure', async () => {
    const sourceRepair = { id: 89, request_no: 'RR202611-089', status: 'IN_PROGRESS', technician_name: 'X, Y' }
    const liveRepair = { ...sourceRepair, updated_at: 'R1' }
    const repairRequestApi = {
      get: vi.fn().mockResolvedValue(liveRepair),
      update: vi.fn().mockResolvedValue({ data: {} }),
    }
    const updateRepairFn = vi.fn().mockRejectedValue(new Error('temporary failure'))
    const onRepairChanged = vi.fn()

    await expect(releaseSourceRepair({
      sourceRepair,
      pulledTechs: ['X'],
      nowIso: '2026-12-15T00:00:00.000Z',
      repairRequestApi,
      workOrderApi: null,
      onRepairChanged,
      updateRepairFn,
    })).rejects.toThrow('temporary failure')

    expect(repairRequestApi.update).not.toHaveBeenCalled()
    expect(onRepairChanged).not.toHaveBeenCalled()
  })

  it('still uses the absolute update only when no updateRepairFn was supplied', async () => {
    const sourceRepair = { id: 91, request_no: 'RR202611-091', status: 'IN_PROGRESS', technician_name: 'X' }
    const liveRepair = { ...sourceRepair, updated_at: 'R1' }
    const repairRequestApi = {
      get: vi.fn().mockResolvedValue(liveRepair),
      update: vi.fn().mockResolvedValue({ data: { ...liveRepair, updated_at: 'R2' } }),
    }
    const onRepairChanged = vi.fn()

    const result = await releaseSourceRepair({
      sourceRepair,
      pulledTechs: ['X'],
      nowIso: '2026-12-15T00:00:00.000Z',
      repairRequestApi,
      workOrderApi: null,
      onRepairChanged,
      updateRepairFn: undefined,
    })

    expect(repairRequestApi.update).toHaveBeenCalledTimes(1)
    expect(onRepairChanged).toHaveBeenCalled()
    expect(result).not.toBeNull()
  })

  it('does not map a repair not-found error to the deleted-WO toast or close the form', async () => {
    const t = toast()
    const handlers = uiHandlers()
    const sourceRepair = { id: 92, request_no: 'RR202611-092', status: 'IN_PROGRESS', technician_name: 'X' }
    const liveRepair = { ...sourceRepair, updated_at: 'R1' }
    const targetWo = {
      id: 'wo-78b', Job_ID: 'JOB-78B', MC: 'MC-78',
      Status: 'IN_PROGRESS', Technicians: '', updated_at: 'S0',
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const repairError = new Error('ไม่พบข้อมูลใบแจ้งซ่อมในระบบ (อาจถูกลบแล้ว)')
    const repairRequestApi = {
      get: vi.fn().mockResolvedValue(liveRepair),
      update: vi.fn().mockRejectedValue(repairError),
    }
    const updateRepairFn = vi.fn().mockRejectedValue(repairError)
    const workOrderApi = { get: vi.fn().mockResolvedValue({ ...targetWo, updated_at: 'U1' }) }

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'edit' },
      editTechs: ['X'],
      user,
      saveJob,
      ...handlers,
      technicians: [],
      systemUsers: [],
      notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [],
      toast: t,
      editSubmitting: false,
      techAvailabilityMap: {
        X: { isBusy: true, source: 'REPAIR', jobId: 92, jobRecord: sourceRepair },
      },
      allJobs: [targetWo],
      repairRequests: [sourceRepair],
      workOrderApi,
      repairRequestApi,
      updateRepairFn,
    })

    expect(repairRequestApi.update).not.toHaveBeenCalled()
    expect(t.warning).not.toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.anything())
    expect(handlers.setEditModalOpen).not.toHaveBeenCalled()
    expect(t.error).toHaveBeenCalledWith('ไม่สามารถแก้ไขใบสั่งงานได้', expect.stringContaining('ไม่พบข้อมูล'))
    expect(t.success).not.toHaveBeenCalled()
  })
})
