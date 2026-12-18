import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../api/techLockClient', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    claimTechnicianLocks: vi.fn(),
    commitTechnicianLocks: vi.fn(),
    releaseTechnicianLocks: vi.fn(),
  }
})

vi.mock('../../modules/repair', async (importOriginal) => {
  const mod = await importOriginal()
  return {
    ...mod,
    approveRepairRequest: vi.fn(),
    updateRepairRequest: vi.fn(),
    syncRepairWorkOrderRecord: vi.fn(),
    syncWorkOrderToRepairRequest: vi.fn(),
  }
})

vi.mock('../../components/pm/PMMonthlyScheduleView', async (importOriginal) => {
  const mod = await importOriginal()
  return {
    ...mod,
    syncPMWorkOrderToMonthlySchedule: vi.fn(),
  }
})

import * as techLock from '../../api/techLockClient'
import * as repairModule from '../../modules/repair'
import * as pmModule from '../../components/pm/PMMonthlyScheduleView'
import { completeJob } from './workOrderSubmitHandlers'
import { confirmCancelJob } from './workOrderDailyLogHandlers'
import { confirmAndRemoveJob } from './workOrderEdit'
import {
  startInterruption,
  stopInterruption,
  deleteInterruption,
} from './workOrderInterruptionHandlers'

const claim = vi.mocked(techLock.claimTechnicianLocks)
const commit = vi.mocked(techLock.commitTechnicianLocks)
const release = vi.mocked(techLock.releaseTechnicianLocks)
const updateRepair = vi.mocked(repairModule.updateRepairRequest)
const approveRepair = vi.mocked(repairModule.approveRepairRequest)
const syncRepairWo = vi.mocked(repairModule.syncRepairWorkOrderRecord)
const syncWoToRepair = vi.mocked(repairModule.syncWorkOrderToRepairRequest)
const syncPm = vi.mocked(pmModule.syncPMWorkOrderToMonthlySchedule)

function toast() {
  return { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }
}

const claimOk = (leaseId = 'lease-1') => ({
  ok: true,
  claimed: ['ช่างA'],
  newlyClaimed: ['ช่างA'],
  alreadyOwned: [],
  leaseId,
  expiresAt: null,
})

const compDuration = {
  netHoursDecimal: 1,
  daysText: '1 วัน',
  grossHoursDecimal: 1,
  grossDurationText: '1 ชม.',
  offShiftHoursDecimal: 0,
  offShiftDurationText: '0 ชม.',
  sundayHoursDecimal: 0,
  sundayDurationText: '0 ชม.',
  lostHoursDecimal: 0,
  lostDurationText: '0 นาที',
}

beforeEach(() => {
  claim.mockReset().mockResolvedValue(claimOk())
  commit.mockReset().mockResolvedValue({ ok: true, committed: [] })
  release.mockReset().mockResolvedValue({ ok: true, released: 0 })
  updateRepair.mockReset().mockResolvedValue({ ok: true, data: {} })
  approveRepair.mockReset().mockResolvedValue({ ok: true, data: {} })
  syncRepairWo.mockReset().mockResolvedValue({ action: 'none', workOrder: null })
  syncWoToRepair.mockReset().mockResolvedValue({ action: 'none', record: null })
  syncPm.mockReset().mockResolvedValue(null)
})

function makeSource(over = {}) {
  return {
    id: 'wo-s1',
    Job_ID: 'JOB-S1',
    WO_ID: 'WO-S1',
    MC: 'MC-S1',
    KI: 'KI-S1',
    Status: 'IN_PROGRESS',
    Technicians: 'ช่างA',
    Interruption_Logs: [],
    updated_at: 'U1',
    ...over,
  }
}

function makeTarget(over = {}) {
  return {
    id: 'wo-t1',
    Job_ID: 'JOB-T1',
    WO_ID: 'JOB-T1',
    MC: 'MC-T1',
    KI: 'KI-T1',
    Status: 'WAITING_TECH',
    Technicians: '',
    updated_at: 'T0',
    ...over,
  }
}

function makeWorkOrderApi({ source, target, sourceReads = null }) {
  let reads = sourceReads ? [...sourceReads] : null
  return {
    get: vi.fn(async (id) => {
      if (id === source?.id || id === source?.Job_ID || id === source?.WO_ID) {
        return reads ? (reads.shift() || source) : source
      }
      if (target && (id === target.id || id === target.Job_ID || id === target.WO_ID)) {
        return target
      }
      return null
    }),
  }
}

function startDeps(over = {}) {
  const source = over.interruptionJob || makeSource()
  const target = over.targetJob === undefined ? makeTarget() : over.targetJob
  const workOrderApi = over.workOrderApi || makeWorkOrderApi({ source, target })
  return {
    interruptionJob: source,
    canEdit: true,
    taskName: 'งานแทรก',
    selectedTechs: ['ช่างA'],
    targetJob: target,
    targetInfo: target ? { targetJobId: target.JOB_ID || target.id, mc: target.MC } : null,
    saveJob: vi.fn(async (job) => (
      job?.id === target?.id ? { updated_at: 'T1' } : { updated_at: 'S1' }
    )),
    setInterruptionJob: vi.fn(),
    setInterruptionTaskName: vi.fn(),
    toast: toast(),
    user: { full_name: 'หัวหน้า', role: 'admin' },
    allJobs: target ? [source, target] : [source],
    repairRequests: [],
    workOrderApi,
    ...over,
  }
}

function stopDeps({ log = {}, targetOver = {}, over = {} } = {}) {
  const source = makeSource({
    Status: 'WAITING_TECH',
    Technicians: '',
    updated_at: 'U1',
    Interruption_Logs: [{
      id: 'INT-1',
      task_name: 'งานแทรก',
      pulled_techs: ['ช่างA'],
      is_active: true,
      target_job_id: 'wo-tgt',
      start_time: '2026-12-10T01:00:00.000Z',
      ...log,
    }],
  })
  const target = makeTarget({
    id: 'wo-tgt',
    Job_ID: 'JOB-TGT',
    WO_ID: 'JOB-TGT',
    Status: 'IN_PROGRESS',
    Technicians: 'ช่างA',
    updated_at: 'T0',
    ...targetOver,
  })
  const workOrderApi = makeWorkOrderApi({ source, target })
  const saveJob = vi.fn(async (job) => {
    if (job?.id === 'wo-tgt') return { updated_at: 'T1' }
    return { updated_at: 'S1' }
  })
  return {
    interruptionJob: source,
    logId: 'INT-1',
    returnTechsToJob: true,
    allJobs: [source, target],
    saveJob,
    setInterruptionJob: vi.fn(),
    toast: toast(),
    repairRequests: [],
    workOrderApi,
    ...over,
  }
}

describe('Task 12c — terminal controls', () => {
  it('completeJob releases WO holder aliases after a successful COMPLETED save', async () => {
    const job = {
      id: 'wo-c1',
      Job_ID: 'JOB-C1',
      WO_ID: 'WO-C1',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      StartTimestamp: '2026-12-01T01:00:00.000Z',
      StartDate: '2026-12-01',
      JobType: 'REPAIR',
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const t = toast()

    await completeJob({
      compSubmitting: false,
      compJob: job,
      compEndDate: '2026-12-02',
      compEndTime: '10:00',
      compCalcDuration: compDuration,
      saveJob,
      setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: t,
      user: { username: 'admin', role: 'admin' },
      cylinders: [],
      workOrderApi: { get: vi.fn().mockResolvedValue({ ...job, updated_at: 'U1' }) },
      allJobs: [job],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-c1',
      holderAliases: expect.arrayContaining(['wo-c1', 'WO-C1', 'JOB-C1']),
      techs: null,
      leaseId: null,
    }))
    expect(release.mock.invocationCallOrder[0]).toBeGreaterThan(saveJob.mock.invocationCallOrder[0])
  })

  it('completeJob does not release locks when the save fails or is aborted', async () => {
    const job = {
      id: 'wo-c2',
      Job_ID: 'JOB-C2',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      StartTimestamp: '2026-12-01T01:00:00.000Z',
      StartDate: '2026-12-01',
      JobType: 'REPAIR',
    }
    const t = toast()
    await completeJob({
      compSubmitting: false,
      compJob: job,
      compEndDate: '2026-12-02',
      compEndTime: '10:00',
      compCalcDuration: compDuration,
      saveJob: vi.fn().mockRejectedValue(new Error('db down')),
      setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: t,
      user: { username: 'admin', role: 'admin' },
      cylinders: [],
      workOrderApi: { get: vi.fn().mockResolvedValue({ ...job, updated_at: 'U1' }) },
      allJobs: [job],
    })
    expect(release).not.toHaveBeenCalled()

    await completeJob({
      compSubmitting: false,
      compJob: job,
      compEndDate: '',
      compEndTime: '10:00',
      compCalcDuration: compDuration,
      saveJob: vi.fn().mockResolvedValue({}),
      setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: t,
      user: { username: 'admin', role: 'admin' },
      cylinders: [],
      allJobs: [job],
    })
    expect(release).not.toHaveBeenCalled()
  })

  it('confirmCancelJob releases WO holder and linked REPAIR holder aliases after a successful save', async () => {
    const job = {
      id: 'wo-x1',
      Job_ID: 'JOB-X1',
      WO_ID: 'WO-X1',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      Comment: JSON.stringify({ synced_from_repair: true, req_id: 'rr-9', request_no: 'RR202612-0009' }),
    }
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    await confirmCancelJob({
      dailyLogJob: job,
      cancelJobReason: 'งานซ้ำ',
      allJobs: [job],
      repairRequests: [{ id: 'rr-9', request_no: 'RR202612-0009', status: 'APPROVED' }],
      user: { username: 'admin' },
      saveJob,
      setCancellingJobSubmitting: vi.fn(),
      setCancelJobModalOpen: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      toast: t,
      cylinders: [],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-x1',
      holderAliases: expect.arrayContaining(['wo-x1', 'WO-X1', 'JOB-X1']),
      techs: null,
      leaseId: null,
    }))
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'REPAIR',
      holderId: 'rr-9',
      holderAliases: expect.arrayContaining(['rr-9', 'RR202612-0009']),
      techs: null,
      leaseId: null,
    }))
    expect(release.mock.invocationCallOrder[0]).toBeGreaterThan(saveJob.mock.invocationCallOrder[0])
  })

  it('confirmCancelJob does not release locks when the cancel save fails', async () => {
    const job = { id: 'wo-x2', Job_ID: 'JOB-X2', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const t = toast()
    await confirmCancelJob({
      dailyLogJob: job,
      cancelJobReason: 'งานซ้ำ',
      allJobs: [job],
      user: { username: 'admin' },
      saveJob: vi.fn().mockRejectedValue(new Error('cancel failed')),
      setCancellingJobSubmitting: vi.fn(),
      setCancelJobModalOpen: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      toast: t,
      cylinders: [],
    })
    expect(release).not.toHaveBeenCalled()
    expect(t.error).toHaveBeenCalled()
  })

  it('confirmAndRemoveJob releases WO and cascade-deleted REPAIR holder aliases after removeJob succeeds', async () => {
    const job = {
      id: 'wo-rr-1',
      Job_ID: 'WO-RR-202611-009',
      WO_ID: 'WO-RR-202611-009',
      JobType: 'REPAIR',
      Comment: JSON.stringify({ synced_from_repair: true, req_id: 909, request_no: 'RR-202611-009' }),
    }
    const repairRequestApi = {
      list: vi.fn().mockResolvedValue([]),
      delete: vi.fn().mockResolvedValue({}),
    }
    const removeJob = vi.fn().mockResolvedValue({})
    const t = toast()

    await confirmAndRemoveJob({
      job,
      confirmFn: vi.fn(() => true),
      removeJob,
      syncRemoveFn: vi.fn(),
      cylinders: [],
      toast: t,
      repairRequests: [{ id: 909, request_no: 'RR-202611-009', status: 'COMPLETED' }],
      repairRequestApi,
      onJobRemoved: vi.fn(),
    })

    expect(removeJob).toHaveBeenCalledWith('wo-rr-1')
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-rr-1',
      holderAliases: expect.arrayContaining(['wo-rr-1', 'WO-RR-202611-009']),
      techs: null,
      leaseId: null,
    }))
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'REPAIR',
      holderId: '909',
      holderAliases: expect.arrayContaining(['909', 'RR-202611-009']),
      techs: null,
      leaseId: null,
    }))
    expect(release.mock.invocationCallOrder[0]).toBeGreaterThan(removeJob.mock.invocationCallOrder[0])
  })

  it('confirmAndRemoveJob does not release locks when removeJob fails', async () => {
    const t = toast()
    await confirmAndRemoveJob({
      job: { id: 'wo-d2', Job_ID: 'JOB-D2', JobType: 'REPAIR' },
      confirmFn: vi.fn(() => true),
      removeJob: vi.fn().mockRejectedValue(new Error('delete failed')),
      syncRemoveFn: vi.fn(),
      cylinders: [],
      toast: t,
    })
    expect(release).not.toHaveBeenCalled()
    expect(t.error).toHaveBeenCalled()
  })
})

describe('Task 12c — interruption start locks', () => {
  it('claims a WORK_ORDER target with canonical row id, releases source locks first, and commits the lease', async () => {
    const source = makeSource()
    const targetLive = makeTarget({ id: 'wo-t1', Job_ID: 'JOB-T1', WO_ID: 'JOB-T1' })
    const targetSnapshot = { Job_ID: 'JOB-T1', MC: 'MC-T1', KI: 'KI-T1', Status: 'WAITING_TECH', Technicians: '', updated_at: 'T0' }
    const workOrderApi = {
      get: vi.fn(async (id) => {
        if (id === 'wo-s1' || id === 'JOB-S1') return source
        if (id === 'JOB-T1') return targetLive
        return null
      }),
    }
    claim.mockResolvedValue(claimOk('target-lease'))
    const d = startDeps({
      interruptionJob: source,
      targetJob: targetSnapshot,
      targetInfo: { targetJobId: 'JOB-T1', mc: 'MC-T1' },
      allJobs: [source],
      workOrderApi,
      saveJob: vi.fn()
        .mockResolvedValueOnce({ updated_at: 'S1' })
        .mockResolvedValueOnce({ updated_at: 'T1' }),
    })

    await startInterruption(d)

    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(d.saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-s1', Technicians: '' })
    expect(d.saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-t1', Technicians: 'ช่างA' })
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      holderAliases: expect.arrayContaining(['wo-s1', 'JOB-S1', 'WO-S1']),
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-t1',
      holderAliases: expect.arrayContaining(['wo-t1', 'JOB-T1']),
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-t1',
      holderAliases: expect.arrayContaining(['wo-t1', 'JOB-T1']),
      techs: ['ช่างA'],
      leaseId: 'target-lease',
    }))
    expect(d.saveJob.mock.invocationCallOrder[0]).toBeLessThan(release.mock.invocationCallOrder[0])
    expect(release.mock.invocationCallOrder[0]).toBeLessThan(claim.mock.invocationCallOrder[0])
    expect(claim.mock.invocationCallOrder[0]).toBeLessThan(d.saveJob.mock.invocationCallOrder[1])
    expect(commit.mock.invocationCallOrder[0]).toBeGreaterThan(d.saveJob.mock.invocationCallOrder[1])
    expect(d.toast.info).toHaveBeenCalled()
  })

  it('claims the unwrapped REPAIR row id for a pending repair-task target and commits after approval', async () => {
    const rawReq = {
      id: 'rr-real-1',
      request_no: 'RR202612-0101',
      status: 'APPROVED',
      technician_name: '',
      updated_at: 'R1',
      mc: 'MC-50',
    }
    const targetTask = {
      id: 'req-RR202612-0101',
      refId: 'RR202612-0101',
      source: 'REPAIR_REQUEST',
      reqId: 'rr-real-1',
      status: 'APPROVED',
      mc: 'MC-50',
      raw: rawReq,
    }
    updateRepair.mockResolvedValueOnce({
      ok: true,
      data: { ...rawReq, status: 'IN_PROGRESS', technician_name: 'ช่างA' },
    })
    claim.mockResolvedValue(claimOk('repair-lease'))
    const d = startDeps({
      targetJob: targetTask,
      targetInfo: { reqId: 'rr-real-1', mc: 'MC-50' },
      taskName: 'ช่วยงาน RR202612-0101',
      allJobs: [makeSource()],
      repairRequestApi: { get: vi.fn().mockResolvedValue(rawReq) },
      saveJob: vi.fn().mockResolvedValue({ updated_at: 'S1' }),
    })

    await startInterruption(d)

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'REPAIR',
      holderId: 'rr-real-1',
      holderAliases: expect.arrayContaining(['rr-real-1', 'RR202612-0101']),
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'REPAIR',
      holderId: 'rr-real-1',
      techs: ['ช่างA'],
      leaseId: 'repair-lease',
    }))
    expect(release.mock.invocationCallOrder[0]).toBeLessThan(claim.mock.invocationCallOrder[0])
    expect(claim.mock.invocationCallOrder[0]).toBeLessThan(updateRepair.mock.invocationCallOrder[0])
    expect(commit.mock.invocationCallOrder[0]).toBeGreaterThan(updateRepair.mock.invocationCallOrder[0])
    expect(d.toast.error).not.toHaveBeenCalled()
  })

  it('claims INTERRUPTION by log id for a no-target interruption and keeps it until stop/delete', async () => {
    claim.mockResolvedValue(claimOk('interruption-lease'))
    const d = startDeps({
      targetJob: null,
      targetInfo: null,
      taskName: 'งานแทรก',
      allJobs: [makeSource()],
      saveJob: vi.fn().mockResolvedValue({ updated_at: 'S1' }),
    })

    await startInterruption(d)

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    const logId = d.saveJob.mock.calls[0][0].Interruption_Logs[0].id
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).toHaveBeenCalledTimes(1)
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: logId,
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: logId,
      techs: ['ช่างA'],
      leaseId: 'interruption-lease',
    }))
    expect(release.mock.invocationCallOrder[0]).toBeLessThan(claim.mock.invocationCallOrder[0])
    expect(d.toast.info).toHaveBeenCalled()
  })

  it('awaits the linked source RR reverse sync before claiming the target', async () => {
    const source = makeSource({
      WO_ID: 'WO-RR202612-0300',
      Job_ID: 'WO-RR202612-0300',
      Comment: JSON.stringify({ synced_from_repair: true, req_id: 'rr-src', request_no: 'RR202612-0300' }),
    })
    const linkedReq = {
      id: 'rr-src',
      request_no: 'RR202612-0300',
      status: 'IN_PROGRESS',
      technician_name: 'ช่างA',
      updated_at: 'R1',
    }
    syncWoToRepair.mockImplementation(async (wo) => {
      if (wo.id === 'wo-s1') return { action: 'updated', record: { ...linkedReq, technician_name: '' } }
      return { action: 'none', record: null }
    })
    const d = startDeps({
      interruptionJob: source,
      repairRequests: [linkedReq],
      workOrderApi: makeWorkOrderApi({ source, target: makeTarget() }),
    })

    await startInterruption(d)

    const sourceSyncIdx = syncWoToRepair.mock.calls.findIndex(([wo]) => wo.id === 'wo-s1')
    expect(sourceSyncIdx).toBeGreaterThanOrEqual(0)
    expect(release.mock.invocationCallOrder[0]).toBeLessThan(
      syncWoToRepair.mock.invocationCallOrder[sourceSyncIdx]
    )
    expect(syncWoToRepair.mock.invocationCallOrder[sourceSyncIdx]).toBeLessThan(
      claim.mock.invocationCallOrder[0]
    )
    expect(d.toast.error).not.toHaveBeenCalled()
  })

  it('aborts and rolls back the source (and re-syncs its RR) when the linked source RR sync fails', async () => {
    const source = makeSource({
      WO_ID: 'WO-RR202612-0301',
      Job_ID: 'WO-RR202612-0301',
      Comment: JSON.stringify({ synced_from_repair: true, req_id: 'rr-sync-fail', request_no: 'RR202612-0301' }),
    })
    syncWoToRepair
      .mockResolvedValueOnce({ action: 'failed', error: new Error('rr sync failed') })
      .mockResolvedValue({ action: 'none', record: null })
    const d = startDeps({
      interruptionJob: source,
      repairRequests: [{ id: 'rr-sync-fail', request_no: 'RR202612-0301', status: 'IN_PROGRESS', technician_name: 'ช่างA' }],
      workOrderApi: makeWorkOrderApi({ source, target: makeTarget() }),
      saveJob: vi.fn().mockResolvedValue({ updated_at: 'S1' }),
    })

    await startInterruption(d)

    expect(claim).not.toHaveBeenCalledWith(expect.objectContaining({ holderType: 'WORK_ORDER', holderId: 'wo-t1' }))
    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(d.saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-s1', Technicians: '' })
    expect(d.saveJob.mock.calls[1][0]).toEqual(source)
    expect(syncWoToRepair).toHaveBeenCalledTimes(2)
    expect(syncWoToRepair.mock.calls[1][0]).toEqual(source)
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'lease-1',
    }))
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', 'rr sync failed')
    expect(d.toast.info).not.toHaveBeenCalled()
  })

  it('busy target claim rolls back the source row and source RR, and reclaim failure warns', async () => {
    const source = makeSource({
      WO_ID: 'WO-RR202612-0302',
      Job_ID: 'WO-RR202612-0302',
      Comment: JSON.stringify({ synced_from_repair: true, req_id: 'rr-busy', request_no: 'RR202612-0302' }),
    })
    const linkedReq = { id: 'rr-busy', request_no: 'RR202612-0302', status: 'IN_PROGRESS', technician_name: 'ช่างA' }
    syncWoToRepair
      .mockResolvedValueOnce({ action: 'updated', record: { ...linkedReq, technician_name: '' } })
      .mockResolvedValue({ action: 'none', record: null })
    claim
      .mockResolvedValueOnce({
        ok: false,
        busy: true,
        conflicts: [{ tech: 'ช่างA', holderType: 'WORK_ORDER', holderId: 'wo-other', holderLabel: 'MC-99' }],
      })
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA' }] })
    const d = startDeps({
      interruptionJob: source,
      repairRequests: [linkedReq],
      workOrderApi: makeWorkOrderApi({ source, target: makeTarget() }),
      saveJob: vi.fn().mockResolvedValue({ updated_at: 'S1' }),
    })

    await startInterruption(d)

    // Target claim busy first, then the source-lock reclaim also fails.
    expect(claim).toHaveBeenCalledTimes(2)
    expect(claim.mock.calls[0][0]).toMatchObject({ holderType: 'WORK_ORDER', holderId: 'wo-t1' })
    expect(claim.mock.calls[1][0]).toMatchObject({ holderType: 'WORK_ORDER', holderId: 'wo-s1' })
    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(d.saveJob.mock.calls[1][0]).toEqual(source)
    expect(syncWoToRepair).toHaveBeenCalledTimes(2)
    expect(syncWoToRepair.mock.calls[1][0]).toEqual(source)
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('ช่างA'))
    expect(d.toast.warning).toHaveBeenCalledWith('คืนช่างกลับงานต้นทางไม่สำเร็จ', expect.stringContaining('ช่างA'))
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.info).not.toHaveBeenCalled()
    expect(d.setInterruptionTaskName).not.toHaveBeenCalled()
  })

  it('target save failure releases the target lease, rolls back source/RR, and reclaims source locks', async () => {
    const source = makeSource({
      WO_ID: 'WO-RR202612-0303',
      Job_ID: 'WO-RR202612-0303',
      Comment: JSON.stringify({ synced_from_repair: true, req_id: 'rr-fail', request_no: 'RR202612-0303' }),
    })
    const linkedReq = { id: 'rr-fail', request_no: 'RR202612-0303', status: 'IN_PROGRESS', technician_name: 'ช่างA' }
    syncWoToRepair
      .mockResolvedValueOnce({ action: 'updated', record: { ...linkedReq, technician_name: '' } })
      .mockResolvedValue({ action: 'none', record: null })
    claim
      .mockResolvedValueOnce(claimOk('target-lease'))
      .mockResolvedValueOnce(claimOk('reclaim-lease'))
    const d = startDeps({
      interruptionJob: source,
      repairRequests: [linkedReq],
      workOrderApi: makeWorkOrderApi({ source, target: makeTarget() }),
      saveJob: vi.fn()
        .mockResolvedValueOnce({ updated_at: 'S1' })
        .mockRejectedValueOnce(new Error('target save failed'))
        .mockResolvedValueOnce({ updated_at: 'S2' }),
    })

    await startInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-t1',
      techs: ['ช่างA'],
      leaseId: 'target-lease',
    }))
    expect(d.saveJob).toHaveBeenCalledTimes(3)
    expect(d.saveJob.mock.calls[2][0]).toEqual(source)
    expect(claim).toHaveBeenCalledTimes(2)
    expect(claim.mock.calls[1][0]).toMatchObject({ holderId: 'wo-s1', techs: ['ช่างA'] })
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'reclaim-lease',
    }))
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', 'target save failed')
    expect(d.toast.info).not.toHaveBeenCalled()
  })

  it('target approval failure after the WO target save rolls back target/source rows and releases the target lease', async () => {
    const source = makeSource()
    const target = makeTarget({ id: 'wo-t1', Job_ID: 'JOB-T1', Status: 'WAITING_TECH' })
    claim.mockResolvedValueOnce(claimOk('target-lease'))
    approveRepair.mockRejectedValueOnce(new Error('rr deleted concurrently'))
    const d = startDeps({
      interruptionJob: source,
      targetJob: target,
      targetInfo: { targetJobId: 'JOB-T1', mc: 'MC-T1', reqId: 'rr-pend' },
      repairRequests: [{ id: 'rr-pend', request_no: 'RR202612-0011', status: 'PENDING', mc: 'MC-22' }],
      workOrderApi: makeWorkOrderApi({ source, target }),
      saveJob: vi.fn()
        .mockResolvedValueOnce({ updated_at: 'S1' })
        .mockResolvedValueOnce({ updated_at: 'T1' })
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce({}),
    })

    await startInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-t1',
      techs: ['ช่างA'],
      leaseId: 'target-lease',
    }))
    expect(d.saveJob).toHaveBeenCalledTimes(4)
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', 'rr deleted concurrently')
    expect(d.toast.info).not.toHaveBeenCalled()
  })
})

describe('Task 12c — interruption stop locks', () => {
  it('stops a WO target: row save + terminal target lock release, then source claim before source save and commit', async () => {
    claim.mockResolvedValue(claimOk('source-lease'))
    const d = stopDeps()

    await stopInterruption(d)

    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(d.saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-tgt', Technicians: '' })
    expect(d.saveJob.mock.calls[1][0]).toMatchObject({
      id: 'wo-s1', Status: 'IN_PROGRESS', Technicians: 'ช่างA',
    })
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-tgt',
      holderAliases: expect.arrayContaining(['wo-tgt', 'JOB-TGT']),
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      holderAliases: expect.arrayContaining(['wo-s1', 'JOB-S1']),
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
      leaseId: 'source-lease',
    }))
    expect(release.mock.invocationCallOrder[0]).toBeGreaterThan(d.saveJob.mock.invocationCallOrder[0])
    expect(release.mock.invocationCallOrder[0]).toBeLessThan(claim.mock.invocationCallOrder[0])
    expect(claim.mock.invocationCallOrder[0]).toBeLessThan(d.saveJob.mock.invocationCallOrder[1])
    expect(commit.mock.invocationCallOrder[0]).toBeGreaterThan(d.saveJob.mock.invocationCallOrder[1])
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('stop waits for the target WO linked repair reverse sync before claiming the source lock', async () => {
    let markSyncStarted
    const syncStarted = new Promise((resolve) => {
      markSyncStarted = resolve
    })
    let releaseSync
    const syncGate = new Promise((resolve) => {
      releaseSync = resolve
    })
    syncWoToRepair.mockImplementationOnce(() => {
      markSyncStarted()
      return syncGate
    })
    claim.mockResolvedValue(claimOk('source-lease'))
    const d = stopDeps({
      targetOver: {
        WO_ID: 'WO-RR202612-0501',
        Job_ID: 'WO-RR202612-0501',
        Comment: JSON.stringify({
          synced_from_repair: true,
          req_id: 'rr-t',
          request_no: 'RR202612-0501',
        }),
      },
    })

    const stopping = stopInterruption(d)
    await syncStarted
    expect(syncWoToRepair).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'wo-tgt', Technicians: '' }),
      expect.objectContaining({ repairRequests: [] })
    )
    expect(claim).not.toHaveBeenCalled()
    releaseSync({ action: 'updated', record: { id: 'rr-t', request_no: 'RR202612-0501', technician_name: '' } })
    await stopping

    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'source-lease',
    }))
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('stop restores the target WO and skips success when the linked repair reverse sync fails', async () => {
    syncWoToRepair.mockResolvedValueOnce({ action: 'failed', error: new Error('sync failed') })
    const d = stopDeps({
      targetOver: {
        WO_ID: 'WO-RR202612-0502',
        Job_ID: 'WO-RR202612-0502',
        Comment: JSON.stringify({
          synced_from_repair: true,
          req_id: 'rr-t2',
          request_no: 'RR202612-0502',
        }),
      },
    })

    await stopInterruption(d)

    // Target release, target restore, then the source log-stop save.
    expect(d.saveJob).toHaveBeenCalledTimes(3)
    expect(d.saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-tgt', Technicians: '' })
    expect(d.saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-tgt', Technicians: 'ช่างA' })
    expect(d.saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'T1' })
    expect(d.saveJob.mock.calls[2][0]).toMatchObject({ id: 'wo-s1', Technicians: '' })
    expect(claim).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('บันทึกงานเป้าหมายไม่สำเร็จ', expect.any(String))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('stop releases a leftover INTERRUPTION lock for a log that was later linked to a target WO', async () => {
    claim.mockResolvedValue(claimOk('source-lease'))
    const d = stopDeps({
      log: { id: 'INT-LINKED', target_job_id: 'wo-tgt', pulled_techs: ['ช่างA'] },
      over: { logId: 'INT-LINKED' },
    })

    await stopInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-LINKED',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'source-lease',
    }))
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('stops a REPAIR target: repair release + terminal REPAIR lock release and source claim/commit', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-RR',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_req_id: 'rr-1',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const repairReq = {
      id: 'rr-1',
      request_no: 'RR202612-0001',
      status: 'APPROVED',
      technician_name: 'ช่างA',
      updated_at: 'R0',
    }
    updateRepair.mockResolvedValueOnce({
      ok: true,
      data: { ...repairReq, status: 'WAITING_TECH', technician_name: '', updated_at: 'R1' },
    })
    claim.mockResolvedValue(claimOk('source-lease'))
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-RR',
        allJobs: [source],
        repairRequests: [repairReq],
        repairRequestApi: { get: vi.fn().mockResolvedValue(repairReq) },
        workOrderApi: { get: vi.fn(async (id) => (id === 'wo-s1' ? source : null)) },
        saveJob: vi.fn().mockResolvedValue({ updated_at: 'S1' }),
      },
    })

    await stopInterruption(d)

    expect(updateRepair).toHaveBeenCalledWith(
      'rr-1',
      expect.objectContaining({ status: 'WAITING_TECH', technician_name: '' }),
      expect.any(Object)
    )
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'REPAIR',
      holderId: 'rr-1',
      holderAliases: expect.arrayContaining(['rr-1', 'RR202612-0001']),
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'source-lease',
    }))
    expect(release.mock.invocationCallOrder[0]).toBeGreaterThan(updateRepair.mock.invocationCallOrder[0])
    expect(claim.mock.invocationCallOrder[0]).toBeLessThan(d.saveJob.mock.invocationCallOrder[0])
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('pool return releases target locks but never claims source locks', async () => {
    const d = stopDeps({ over: { returnTechsToJob: false } })

    await stopInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-tgt',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).not.toHaveBeenCalled()
    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(d.saveJob.mock.calls[1][0].Interruption_Logs[0].returned_to_pool).toBe(true)
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('no-target pool return releases the INTERRUPTION lock keyed by log id', async () => {
    const d = stopDeps({
      log: { target_job_id: null, target_req_id: null },
      over: { returnTechsToJob: false, allJobs: [makeSource()], workOrderApi: null },
    })
    d.saveJob = vi.fn().mockResolvedValue({ updated_at: 'S1' })

    await stopInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-1',
      holderAliases: expect.arrayContaining(['INT-1']),
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).not.toHaveBeenCalled()
    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.saveJob.mock.calls[0][0].Interruption_Logs[0].returned_to_pool).toBe(true)
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('no-target return-to-source releases INTERRUPTION, then claims source before saving and commits', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-NT',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    claim.mockResolvedValue(claimOk('source-lease'))
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-NT',
        allJobs: [source],
        workOrderApi: { get: vi.fn().mockResolvedValue(source) },
        saveJob: vi.fn().mockResolvedValue({ updated_at: 'S1' }),
      },
    })

    await stopInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-NT',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'source-lease',
    }))
    expect(release.mock.invocationCallOrder[0]).toBeLessThan(claim.mock.invocationCallOrder[0])
    expect(claim.mock.invocationCallOrder[0]).toBeLessThan(d.saveJob.mock.invocationCallOrder[0])
    expect(commit.mock.invocationCallOrder[0]).toBeGreaterThan(d.saveJob.mock.invocationCallOrder[0])
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('return-to-source busy source claim compensates the released target and does not save the source restore', async () => {
    claim.mockResolvedValueOnce({
      ok: false,
      busy: true,
      conflicts: [{ tech: 'ช่างA', holderLabel: 'MC-OTHER' }],
    })
    const d = stopDeps()

    await stopInterruption(d)

    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
    }))
    // Target row was released, then compensated after the busy source claim;
    // the source restore was never saved.
    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(d.saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-tgt', Technicians: '' })
    expect(d.saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-tgt', Technicians: 'ช่างA' })
    expect(d.saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'T1' })
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-tgt',
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-tgt',
      leaseId: 'lease-1',
    }))
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('ช่างA'))
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).not.toHaveBeenCalled()
  })

  it('source save failure releases the source lease, compensates target row and lock, and shows no success', async () => {
    claim
      .mockResolvedValueOnce(claimOk('source-lease'))
      .mockResolvedValueOnce(claimOk('target-reclaim'))
    const d = stopDeps({
      over: {
        saveJob: vi.fn()
          .mockResolvedValueOnce({ updated_at: 'T1' })
          .mockRejectedValueOnce(new Error('source save failed'))
          .mockResolvedValueOnce({ updated_at: 'T2' }),
      },
    })

    await stopInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
      leaseId: 'source-lease',
    }))
    // Target row compensated after the source failure.
    expect(d.saveJob).toHaveBeenCalledTimes(3)
    expect(d.saveJob.mock.calls[2][0]).toMatchObject({ id: 'wo-tgt', Technicians: 'ช่างA' })
    expect(d.saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'T1' })
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-tgt',
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-tgt',
      leaseId: 'target-reclaim',
    }))
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', 'source save failed')
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('warns when target lock reclaim fails after a successful target row compensation', async () => {
    claim
      .mockResolvedValueOnce(claimOk('source-lease'))
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA' }] })
    const d = stopDeps({
      over: {
        saveJob: vi.fn()
          .mockResolvedValueOnce({ updated_at: 'T1' })
          .mockRejectedValueOnce(new Error('source save failed'))
          .mockResolvedValueOnce({ updated_at: 'T2' }),
      },
    })

    await stopInterruption(d)

    expect(d.saveJob).toHaveBeenCalledTimes(3)
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานเป้าหมายไม่สำเร็จ',
      expect.stringContaining('ช่างA')
    )
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', 'source save failed')
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('conflict/retry re-checks the source claim before the retried source save', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-1',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    claim
      .mockResolvedValueOnce(claimOk('source-lease-1'))
      .mockResolvedValueOnce(claimOk('source-lease-2'))
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'T1' })
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
      .mockResolvedValueOnce({ updated_at: 'S2' })
    const workOrderApi = {
      get: vi.fn(async (id) => (id === 'wo-tgt' || id === 'JOB-TGT' ? target : source)),
    }
    const d = stopDeps({
      over: { interruptionJob: source, saveJob, workOrderApi, allJobs: [source, target] },
    })

    await stopInterruption(d)

    expect(claim).toHaveBeenCalledTimes(2)
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'source-lease-1',
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'source-lease-2',
    }))
    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('conflict retry with a busy source re-claim warns and shows no false success', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-1',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    claim
      .mockResolvedValueOnce(claimOk('source-lease-1'))
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA' }] })
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'T1' })
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = {
      get: vi.fn(async (id) => (id === 'wo-tgt' || id === 'JOB-TGT' ? target : source)),
    }
    const d = stopDeps({
      over: { interruptionJob: source, saveJob, workOrderApi, allJobs: [source, target] },
    })

    await stopInterruption(d)

    // Target release, conflicted source save, then target compensation after the
    // retry source claim was busy.
    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[2][0]).toMatchObject({ id: 'wo-tgt', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'T1' })
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-tgt',
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-tgt',
      leaseId: 'lease-1',
    }))
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('ช่างA'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('dual-target source failure reclaims target locks only for compensated legs', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-BOTH',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        target_req_id: 'rr-1',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    const repairReq = {
      id: 'rr-1', request_no: 'RR202612-0001', status: 'APPROVED',
      technician_name: 'ช่างA', updated_at: 'R0',
    }
    updateRepair
      .mockResolvedValueOnce({ ok: true, data: { ...repairReq, status: 'WAITING_TECH', technician_name: '', updated_at: 'R1' } })
      .mockRejectedValueOnce(new Error('repair compensation failed'))
    claim
      .mockResolvedValueOnce(claimOk('source-lease'))
      .mockResolvedValueOnce(claimOk('wo-reclaim'))
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'T1' }) // target WO release
      .mockRejectedValueOnce(new Error('source save failed'))
      .mockResolvedValueOnce({ updated_at: 'T2' }) // WO compensation
    const workOrderApi = makeWorkOrderApi({ source, target })
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-BOTH',
        saveJob,
        workOrderApi,
        allJobs: [source, target],
        repairRequests: [repairReq],
        repairRequestApi: { get: vi.fn().mockResolvedValue(repairReq) },
      },
    })

    await stopInterruption(d)

    expect(claim).toHaveBeenCalledTimes(2)
    expect(claim.mock.calls[1][0]).toMatchObject({ holderType: 'WORK_ORDER', holderId: 'wo-tgt' })
    expect(claim.mock.calls.some(([args]) => args.holderType === 'REPAIR')).toBe(false)
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานเป้าหมายไม่สำเร็จ',
      expect.stringContaining('ช่างA')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })
})

describe('Task 12c — delete interruption locks', () => {
  it('active log target already released still gets terminal target lock release and source restore claim', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-ACT',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: '', updated_at: 'T0',
    })
    claim.mockResolvedValue(claimOk('source-lease'))
    const saveJob = vi.fn().mockResolvedValue({ updated_at: 'S1' })
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-ACT',
        saveJob,
        workOrderApi: makeWorkOrderApi({ source, target }),
        allJobs: [source, target],
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-tgt',
      holderAliases: expect.arrayContaining(['wo-tgt', 'JOB-TGT']),
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'source-lease',
    }))
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0]).toMatchObject({
      id: 'wo-s1', Status: 'IN_PROGRESS', Technicians: 'ช่างA',
    })
    expect(claim.mock.invocationCallOrder[0]).toBeLessThan(saveJob.mock.invocationCallOrder[0])
    expect(commit.mock.invocationCallOrder[0]).toBeGreaterThan(saveJob.mock.invocationCallOrder[0])
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('active log with a proven-missing target row still releases target locks and restores source', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-GONE',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-gone',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const snapshotTarget = { id: 'wo-gone', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0' }
    const saveJob = vi.fn().mockResolvedValue({ updated_at: 'S1' })
    const workOrderApi = {
      get: vi.fn(async (id) => (id === 'wo-s1' || id === 'JOB-S1' ? source : null)),
    }
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-GONE',
        saveJob,
        workOrderApi,
        allJobs: [source, snapshotTarget],
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-gone',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0]).toMatchObject({
      id: 'wo-s1', Status: 'IN_PROGRESS', Technicians: 'ช่างA',
    })
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.success.mock.calls[0][1]).toContain('คืนช่าง')
  })

  it('legacy open log without is_active releases INTERRUPTION lock and restores/claims source', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-LEGACY',
        task_name: 'งานเดิม',
        pulled_techs: ['ช่างA'],
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    claim.mockResolvedValue(claimOk('source-lease'))
    const saveJob = vi.fn().mockResolvedValue({ updated_at: 'S1' })
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-LEGACY',
        saveJob,
        workOrderApi: { get: vi.fn(async (id) => (id === 'wo-s1' ? source : null)) },
        allJobs: [source],
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-LEGACY',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
    }))
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'source-lease',
    }))
    expect(release.mock.invocationCallOrder[0]).toBeLessThan(claim.mock.invocationCallOrder[0])
    expect(claim.mock.invocationCallOrder[0]).toBeLessThan(saveJob.mock.invocationCallOrder[0])
    expect(saveJob.mock.calls[0][0]).toMatchObject({
      Status: 'IN_PROGRESS', Technicians: 'ช่างA',
    })
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('legacy open log with returned_to_pool skips source restore/claim and releases INTERRUPTION lock', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-POOL',
        task_name: 'งานเดิม',
        pulled_techs: ['ช่างA'],
        returned_to_pool: true,
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const saveJob = vi.fn().mockResolvedValue({ updated_at: 'S1' })
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-POOL',
        saveJob,
        workOrderApi: { get: vi.fn(async (id) => (id === 'wo-s1' ? source : null)) },
        allJobs: [source],
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-POOL',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).not.toHaveBeenCalled()
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ Status: 'WAITING_TECH', Technicians: '' })
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('delete active target: target releases first, then source claim conflict compensates the target before source save', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-BUSY',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', WO_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    claim.mockResolvedValueOnce({
      ok: false,
      busy: true,
      conflicts: [{ tech: 'ช่างA' }],
    })
    const saveJob = vi.fn().mockResolvedValue({ updated_at: 'T1' })
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-BUSY',
        saveJob,
        allJobs: [source, target],
        workOrderApi: makeWorkOrderApi({ source, target }),
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-tgt', Technicians: '' })
    expect(saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-tgt', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'T1' })
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-tgt',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
    }))
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-tgt',
      techs: ['ช่างA'],
    }))
    expect(saveJob.mock.invocationCallOrder[0]).toBeLessThan(claim.mock.invocationCallOrder[0])
    expect(release.mock.invocationCallOrder[0]).toBeLessThan(claim.mock.invocationCallOrder[0])
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-tgt',
      leaseId: 'lease-1',
    }))
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('ช่างA'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })
})

describe('Task 12c review fixes — commit failures, target lock retention, lock reclaim', () => {
  it('start repair target: leaseLost commit reverts the persisted RR via CAS and rolls back source/locks', async () => {
    const rawReq = {
      id: 'rr-real-1',
      request_no: 'RR202612-0101',
      status: 'WAITING_TECH',
      technician_name: 'ช่างเดิม',
      updated_at: 'R1',
      mc: 'MC-50',
    }
    const targetTask = {
      id: 'req-RR202612-0101',
      refId: 'RR202612-0101',
      source: 'REPAIR_REQUEST',
      reqId: 'rr-real-1',
      status: 'WAITING_TECH',
      mc: 'MC-50',
      raw: rawReq,
    }
    updateRepair
      .mockResolvedValueOnce({
        ok: true,
        data: { ...rawReq, status: 'IN_PROGRESS', technician_name: 'ช่างเดิม, ช่างA', updated_at: 'R2' },
      })
      .mockResolvedValueOnce({ ok: true, data: { ...rawReq, updated_at: 'R3' } })
    claim
      .mockResolvedValueOnce(claimOk('target-lease'))
      .mockResolvedValueOnce(claimOk('reclaim-lease'))
    commit
      .mockResolvedValueOnce({ ok: false, leaseLost: true, conflicts: [{ tech: 'ช่างA' }], error: 'LEASE_LOST' })
      .mockResolvedValueOnce({ ok: true, committed: [] })
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'S1' })
      .mockResolvedValueOnce({ updated_at: 'S2' })
    const onRepairChanged = vi.fn()
    const d = startDeps({
      targetJob: targetTask,
      targetInfo: { reqId: 'rr-real-1', mc: 'MC-50' },
      taskName: 'ช่วยงาน RR202612-0101',
      allJobs: [makeSource()],
      repairRequestApi: { get: vi.fn().mockResolvedValue(rawReq) },
      onRepairChanged,
      saveJob,
    })

    await startInterruption(d)

    expect(updateRepair).toHaveBeenCalledTimes(2)
    expect(updateRepair.mock.calls[0][1]).toMatchObject({
      status: 'IN_PROGRESS',
      technician_name: 'ช่างเดิม, ช่างA',
    })
    expect(updateRepair.mock.calls[1][0]).toBe('rr-real-1')
    expect(updateRepair.mock.calls[1][1]).toMatchObject({
      status: 'WAITING_TECH',
      technician_name: 'ช่างเดิม',
    })
    expect(updateRepair.mock.calls[1][2]).toEqual({ expectedUpdatedAt: 'R2' })
    expect(onRepairChanged).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'update',
      record: expect.objectContaining({
        id: 'rr-real-1',
        status: 'WAITING_TECH',
        technician_name: 'ช่างเดิม',
      }),
    }))
    expect(syncRepairWo).toHaveBeenCalledTimes(2)
    expect(syncRepairWo.mock.calls[1][0]).toMatchObject({
      id: 'rr-real-1',
      status: 'WAITING_TECH',
      technician_name: 'ช่างเดิม',
    })
    expect(syncRepairWo.mock.calls[1][1]).toEqual({ createIfMissing: false })
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'REPAIR',
      holderId: 'rr-real-1',
      techs: ['ช่างA'],
      leaseId: 'target-lease',
    }))
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-s1', Technicians: '' })
    expect(saveJob.mock.calls[1][0]).toEqual(d.interruptionJob)
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'reclaim-lease',
    }))
    expect(d.toast.info).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(d.setInterruptionTaskName).not.toHaveBeenCalled()
  })

  it('start commit unavailable keeps pending lease and saved rows, warns, and skips success/release', async () => {
    claim.mockResolvedValue(claimOk('target-lease'))
    commit.mockResolvedValue({ ok: false, unavailable: true, error: 'down' })
    const d = startDeps()

    await startInterruption(d)

    expect(commit).toHaveBeenCalledTimes(2)
    expect(commit.mock.calls.every(([args]) => args.leaseId === 'target-lease')).toBe(true)
    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(release.mock.calls.some(([args]) => args.leaseId === 'target-lease')).toBe(false)
    expect(d.toast.info).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(d.setInterruptionTaskName).not.toHaveBeenCalled()
  })

  it('targetless INTERRUPTION commit unavailable releases the pending lease after the log is saved', async () => {
    claim.mockResolvedValue(claimOk('interruption-lease'))
    commit.mockResolvedValue({ ok: false, unavailable: true, error: 'down' })
    const d = startDeps({
      targetJob: null,
      targetInfo: null,
      allJobs: [makeSource()],
      saveJob: vi.fn().mockResolvedValue({ updated_at: 'S1' }),
    })

    await startInterruption(d)

    const logId = d.saveJob.mock.calls[0][0].Interruption_Logs[0].id
    expect(commit).toHaveBeenCalledTimes(2)
    const interruptionReleaseIndex = release.mock.calls.findIndex(
      ([args]) => args?.holderType === 'INTERRUPTION'
    )
    expect(interruptionReleaseIndex).toBeGreaterThanOrEqual(0)
    expect(release.mock.calls.filter(([args]) => args?.holderType === 'INTERRUPTION')).toHaveLength(1)
    expect(release.mock.invocationCallOrder[interruptionReleaseIndex])
      .toBeGreaterThan(d.saveJob.mock.invocationCallOrder[0])
    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.saveJob.mock.calls[0][0].Interruption_Logs[0]).toMatchObject({
      id: logId,
      is_active: true,
    })
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: logId,
      techs: ['ช่างA'],
      leaseId: 'interruption-lease',
    }))
    expect(d.toast.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.info).not.toHaveBeenCalled()
  })

  it('stop source commit leaseLost rolls back source and compensates target row + locks', async () => {
    claim
      .mockResolvedValueOnce(claimOk('source-lease'))
      .mockResolvedValueOnce(claimOk('target-reclaim'))
    commit
      .mockResolvedValueOnce({ ok: false, leaseLost: true, conflicts: [{ tech: 'ช่างA' }], error: 'LEASE_LOST' })
      .mockResolvedValueOnce({ ok: true, committed: [] })
    const d = stopDeps()

    await stopInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
      leaseId: 'source-lease',
    }))
    expect(d.saveJob).toHaveBeenCalledTimes(4)
    expect(d.saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-tgt', Technicians: '' })
    expect(d.saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-s1', Status: 'IN_PROGRESS', Technicians: 'ช่างA' })
    expect(d.saveJob.mock.calls[2][0]).toEqual(d.interruptionJob)
    expect(d.saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'S1' })
    expect(d.saveJob.mock.calls[3][0]).toMatchObject({ id: 'wo-tgt', Technicians: 'ช่างA' })
    expect(d.saveJob.mock.calls[3][1]).toEqual({ expectedUpdatedAt: 'T1' })
    expect(claim).toHaveBeenCalledTimes(2)
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-tgt',
      leaseId: 'target-reclaim',
    }))
    expect(d.toast.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('stop commit leaseLost warns when target compensation lock reclaim fails', async () => {
    claim
      .mockResolvedValueOnce(claimOk('source-lease'))
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA' }] })
    commit.mockResolvedValueOnce({ ok: false, leaseLost: true, conflicts: [{ tech: 'ช่างA' }], error: 'LEASE_LOST' })
    const d = stopDeps()

    await stopInterruption(d)

    expect(d.saveJob).toHaveBeenCalledTimes(4)
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานเป้าหมายไม่สำเร็จ',
      expect.stringContaining('ช่างA')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('stop source commit unavailable keeps the saved state and pending lease without rollback/release', async () => {
    claim.mockResolvedValueOnce(claimOk('source-lease'))
    commit.mockResolvedValue({ ok: false, unavailable: true, error: 'down' })
    const d = stopDeps()

    await stopInterruption(d)

    expect(commit).toHaveBeenCalledTimes(2)
    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(d.saveJob.mock.calls[1][0]).toMatchObject({
      id: 'wo-s1', Status: 'IN_PROGRESS', Technicians: 'ช่างA',
    })
    expect(release.mock.calls.some(([args]) => args.leaseId === 'source-lease')).toBe(false)
    expect(d.setInterruptionJob).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 'wo-s1', Technicians: 'ช่างA',
    }))
    expect(d.toast.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('stop skipped target conflict keeps target locks (no terminal release)', async () => {
    const d = stopDeps({ over: { saveJob: vi.fn() } })
    d.saveJob
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
      .mockResolvedValueOnce({ updated_at: 'S1' })

    await stopInterruption(d)

    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(release).not.toHaveBeenCalled()
    expect(claim).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('delete skipped target conflict keeps target locks (no terminal release)', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-SKIP',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    const saveJob = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
      .mockResolvedValueOnce({ updated_at: 'S1' })
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-SKIP',
        saveJob,
        allJobs: [source, target],
        workOrderApi: makeWorkOrderApi({ source, target }),
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(release).not.toHaveBeenCalled()
    expect(claim).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.success.mock.calls[0][1]).not.toContain('คืนช่าง')
  })

  it('stop no-target source claim failure reclaims the INTERRUPTION lock', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-NT-BUSY',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    claim
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA' }] })
      .mockResolvedValueOnce(claimOk('interruption-reclaim'))
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-NT-BUSY',
        allJobs: [source],
        workOrderApi: { get: vi.fn().mockResolvedValue(source) },
        saveJob: vi.fn().mockResolvedValue({ updated_at: 'S1' }),
      },
    })

    await stopInterruption(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-NT-BUSY',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).toHaveBeenCalledTimes(2)
    expect(claim.mock.calls[0][0]).toMatchObject({ holderType: 'WORK_ORDER', holderId: 'wo-s1' })
    expect(claim.mock.calls[1][0]).toMatchObject({ holderType: 'INTERRUPTION', holderId: 'INT-NT-BUSY' })
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-NT-BUSY',
      leaseId: 'interruption-reclaim',
    }))
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('ช่างA'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('stop no-target source claim failure warns when the INTERRUPTION lock reclaim fails', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-NT-FAIL',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    claim
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA' }] })
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA' }] })
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-NT-FAIL',
        allJobs: [source],
        workOrderApi: { get: vi.fn().mockResolvedValue(source) },
        saveJob: vi.fn().mockResolvedValue({ updated_at: 'S1' }),
      },
    })

    await stopInterruption(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานต้นทางไม่สำเร็จ',
      expect.stringContaining('ช่างA')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('delete no-target source claim failure reclaims the INTERRUPTION lock', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-DEL-NT',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    claim
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA' }] })
      .mockResolvedValueOnce(claimOk('interruption-reclaim'))
    const saveJob = vi.fn()
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-DEL-NT',
        allJobs: [source],
        workOrderApi: { get: vi.fn().mockResolvedValue(source) },
        saveJob,
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(saveJob).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-DEL-NT',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claim).toHaveBeenCalledTimes(2)
    expect(claim.mock.calls[1][0]).toMatchObject({ holderType: 'INTERRUPTION', holderId: 'INT-DEL-NT' })
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-DEL-NT',
      leaseId: 'interruption-reclaim',
    }))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('delete source commit leaseLost rolls back source and compensates target row + locks', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-DEL-LOST',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    claim
      .mockResolvedValueOnce(claimOk('source-lease'))
      .mockResolvedValueOnce(claimOk('target-reclaim'))
    commit
      .mockResolvedValueOnce({ ok: false, leaseLost: true, conflicts: [{ tech: 'ช่างA' }], error: 'LEASE_LOST' })
      .mockResolvedValueOnce({ ok: true, committed: [] })
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'T1' }) // target release
      .mockResolvedValueOnce({ updated_at: 'S1' }) // source restore/delete
      .mockResolvedValueOnce({ updated_at: 'S2' }) // source rollback
      .mockResolvedValueOnce({ updated_at: 'T2' }) // target compensation
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-DEL-LOST',
        saveJob,
        allJobs: [source, target],
        workOrderApi: makeWorkOrderApi({ source, target }),
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-tgt',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-s1',
      techs: ['ช่างA'],
      leaseId: 'source-lease',
    }))
    expect(saveJob).toHaveBeenCalledTimes(4)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-tgt', Technicians: '' })
    expect(saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-s1', Status: 'IN_PROGRESS', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[2][0]).toEqual(source)
    expect(saveJob.mock.calls[3][0]).toMatchObject({ id: 'wo-tgt', Technicians: 'ช่างA' })
    expect(claim).toHaveBeenCalledTimes(2)
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-tgt',
      leaseId: 'target-reclaim',
    }))
    expect(d.toast.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('delete source commit unavailable keeps the saved state and pending lease without rollback/release', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-DEL-UNAVAIL',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    claim.mockResolvedValueOnce(claimOk('source-lease'))
    commit.mockResolvedValue({ ok: false, unavailable: true, error: 'down' })
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'T1' })
      .mockResolvedValueOnce({ updated_at: 'S1' })
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-DEL-UNAVAIL',
        saveJob,
        allJobs: [source, target],
        workOrderApi: makeWorkOrderApi({ source, target }),
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(commit).toHaveBeenCalledTimes(2)
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[1][0]).toMatchObject({
      id: 'wo-s1', Status: 'IN_PROGRESS', Technicians: 'ช่างA',
    })
    expect(release.mock.calls.some(([args]) => args.leaseId === 'source-lease')).toBe(false)
    expect(d.setInterruptionJob).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 'wo-s1', Technicians: 'ช่างA',
    }))
    expect(d.toast.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(d.toast.success).not.toHaveBeenCalled()
  })
})

describe('Task 12c scoped re-review fixes — rollback failure guards + RR rollback side effects', () => {
  it('stop leaseLost source rollback failure skips target compensation and warns strongly', async () => {
    claim.mockResolvedValueOnce(claimOk('source-lease'))
    commit.mockResolvedValueOnce({ ok: false, leaseLost: true, conflicts: [{ tech: 'ช่างA' }], error: 'LEASE_LOST' })
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'T1' }) // target release
      .mockResolvedValueOnce({ updated_at: 'S1' }) // source restore
      .mockRejectedValueOnce(new Error('rollback failed')) // source rollback
    const d = stopDeps({ over: { saveJob } })

    await stopInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(claim).toHaveBeenCalledTimes(1)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'source-lease',
    }))
    expect(saveJob.mock.calls.some(
      ([job]) => job?.id === 'wo-tgt' && String(job?.Technicians || '').includes('ช่างA')
    )).toBe(false)
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนสถานะใบสั่งงานไม่สำเร็จ',
      expect.stringContaining('ช่างA')
    )
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนสถานะใบสั่งงานไม่สำเร็จ',
      expect.stringContaining('ไม่คืนช่างซ้ำ')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('delete leaseLost source rollback failure skips target compensation and warns strongly', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-DEL-RB-FAIL',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    claim.mockResolvedValueOnce(claimOk('source-lease'))
    commit.mockResolvedValueOnce({ ok: false, leaseLost: true, conflicts: [{ tech: 'ช่างA' }], error: 'LEASE_LOST' })
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'T1' }) // target release
      .mockResolvedValueOnce({ updated_at: 'S1' }) // source restore/delete
      .mockRejectedValueOnce(new Error('rollback failed')) // source rollback
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-DEL-RB-FAIL',
        saveJob,
        allJobs: [source, target],
        workOrderApi: makeWorkOrderApi({ source, target }),
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(claim).toHaveBeenCalledTimes(1)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'source-lease',
    }))
    expect(saveJob.mock.calls.some(
      ([job]) => job?.id === 'wo-tgt' && String(job?.Technicians || '').includes('ช่างA')
    )).toBe(false)
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนสถานะใบสั่งงานไม่สำเร็จ',
      expect.stringContaining('ช่างA')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('delete source conflict skips target compensation when the concurrent winner stopped the log and restored source techs', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-CONCURRENT-STOP',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    const freshSource = {
      ...source,
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      updated_at: 'U3',
      Interruption_Logs: [{
        ...source.Interruption_Logs[0],
        is_active: false,
        end_time: '2026-12-10T02:00:00.000Z',
      }],
    }
    let sourceReads = [source, freshSource]
    const workOrderApi = {
      get: vi.fn(async (id) => {
        if (id === 'wo-s1' || id === 'JOB-S1' || id === 'WO-S1') {
          return sourceReads.shift() || freshSource
        }
        if (id === 'wo-tgt' || id === 'JOB-TGT') return target
        return null
      }),
    }
    claim.mockResolvedValueOnce(claimOk('source-lease'))
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'T1' }) // target release
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // source save
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-CONCURRENT-STOP',
        saveJob,
        allJobs: [source, target],
        workOrderApi,
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-tgt', Technicians: '' })
    expect(claim).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-s1',
      leaseId: 'source-lease',
    }))
    expect(saveJob.mock.calls.some(
      ([job]) => job?.id === 'wo-tgt' && String(job?.Technicians || '').includes('ช่างA')
    )).toBe(false)
    expect(d.toast.info).toHaveBeenCalledWith('งานแทรกนี้ถูกหยุดหรือถูกลบไปแล้ว', 'ไม่ต้องบันทึกซ้ำ')
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('delete source conflict skips target compensation when the fresh source already holds the pulled techs', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-CONCURRENT-TECHS',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    const freshSource = {
      ...source,
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      updated_at: 'U3',
    }
    let sourceReads = [source, freshSource]
    const workOrderApi = {
      get: vi.fn(async (id) => {
        if (id === 'wo-s1' || id === 'JOB-S1' || id === 'WO-S1') {
          return sourceReads.shift() || freshSource
        }
        if (id === 'wo-tgt' || id === 'JOB-TGT') return target
        return null
      }),
    }
    claim.mockResolvedValueOnce(claimOk('source-lease'))
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'T1' })
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-CONCURRENT-TECHS',
        saveJob,
        allJobs: [source, target],
        workOrderApi,
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(claim).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls.some(
      ([job]) => job?.id === 'wo-tgt' && String(job?.Technicians || '').includes('ช่างA')
    )).toBe(false)
    expect(d.toast.warning).toHaveBeenCalledWith(
      'ไม่คืนช่างกลับงานเป้าหมาย',
      expect.stringContaining('ไม่คืนช่างซ้ำ')
    )
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('delete source conflict still compensates the target when the same log is active and source has no pulled techs', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-STILL-ACTIVE',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    let sourceReads = [source, { ...source, updated_at: 'U3' }]
    const workOrderApi = {
      get: vi.fn(async (id) => {
        if (id === 'wo-s1' || id === 'JOB-S1' || id === 'WO-S1') {
          return sourceReads.shift() || source
        }
        if (id === 'wo-tgt' || id === 'JOB-TGT') return target
        return null
      }),
    }
    claim
      .mockResolvedValueOnce(claimOk('source-lease'))
      .mockResolvedValueOnce(claimOk('target-reclaim'))
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'T1' }) // target release
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // source save
      .mockResolvedValueOnce({ updated_at: 'T2' }) // target compensation
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-STILL-ACTIVE',
        saveJob,
        allJobs: [source, target],
        workOrderApi,
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[2][0]).toMatchObject({ id: 'wo-tgt', Technicians: 'ช่างA' })
    expect(claim).toHaveBeenCalledTimes(2)
    expect(claim.mock.calls[1][0]).toMatchObject({ holderType: 'WORK_ORDER', holderId: 'wo-tgt' })
    expect(d.toast.error).toHaveBeenCalledWith(
      'ลบไม่สำเร็จ',
      expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })
})

describe('Task 12c scoped re-review fix — delete deleted source compensates target', () => {
  it('delete compensates the released target row and lock when the live source is concurrently deleted', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-DEL-SRC-GONE',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    let sourceReads = [source]
    const workOrderApi = {
      get: vi.fn(async (id) => {
        if (id === 'wo-s1' || id === 'JOB-S1' || id === 'WO-S1') {
          return sourceReads.shift() ?? null
        }
        if (id === 'wo-tgt' || id === 'JOB-TGT') return target
        return null
      }),
    }
    claim
      .mockResolvedValueOnce(claimOk('source-lease'))
      .mockResolvedValueOnce(claimOk('target-reclaim'))
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'T1' }) // target release
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // source save
      .mockResolvedValueOnce({ updated_at: 'T2' }) // target compensation
    const setInterruptionJob = vi.fn()
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-DEL-SRC-GONE',
        saveJob,
        allJobs: [source, target],
        workOrderApi,
        setInterruptionJob,
      },
    })

    await deleteInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-tgt', Technicians: '' })
    expect(saveJob.mock.calls[2][0]).toMatchObject({ id: 'wo-tgt', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'T1' })
    expect(claim).toHaveBeenCalledTimes(2)
    expect(claim.mock.calls[1][0]).toMatchObject({ holderType: 'WORK_ORDER', holderId: 'wo-tgt' })
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-tgt',
      leaseId: 'target-reclaim',
    }))
    expect(d.toast.warning).toHaveBeenCalledWith(
      'ใบสั่งงานถูกลบไปแล้ว',
      expect.stringContaining('ถูกลบ')
    )
    expect(setInterruptionJob).toHaveBeenCalledWith(null)
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('delete warns for manual correction when deleted-source target compensation fails', async () => {
    const source = makeSource({
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U1',
      Interruption_Logs: [{
        id: 'INT-DEL-SRC-GONE-FAIL',
        task_name: 'งานแทรก',
        pulled_techs: ['ช่างA'],
        is_active: true,
        target_job_id: 'wo-tgt',
        start_time: '2026-12-10T01:00:00.000Z',
      }],
    })
    const target = makeTarget({
      id: 'wo-tgt', Job_ID: 'JOB-TGT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'T0',
    })
    let sourceReads = [source]
    const workOrderApi = {
      get: vi.fn(async (id) => {
        if (id === 'wo-s1' || id === 'JOB-S1' || id === 'WO-S1') {
          return sourceReads.shift() ?? null
        }
        if (id === 'wo-tgt' || id === 'JOB-TGT') return target
        return null
      }),
    }
    claim.mockResolvedValueOnce(claimOk('source-lease'))
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'T1' })
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
      .mockRejectedValueOnce(new Error('compensation failed'))
    const d = stopDeps({
      over: {
        interruptionJob: source,
        logId: 'INT-DEL-SRC-GONE-FAIL',
        saveJob,
        allJobs: [source, target],
        workOrderApi,
        setInterruptionJob: vi.fn(),
      },
    })

    await deleteInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(claim).toHaveBeenCalledTimes(1)
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานเป้าหมายไม่สำเร็จ',
      expect.stringContaining('ช่างA')
    )
    expect(d.toast.warning).toHaveBeenCalledWith(
      'ใบสั่งงานถูกลบไปแล้ว',
      expect.stringContaining('ถูกลบ')
    )
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
  })
})
