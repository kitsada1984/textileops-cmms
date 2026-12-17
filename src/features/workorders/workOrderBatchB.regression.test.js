import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { saveEditJob } from './workOrderEdit.js'
import { startInterruption, stopInterruption, deleteInterruption } from './workOrderInterruptionHandlers.js'
import { buildKiHistoryIndex } from './kiHistoryLookup.js'
import { buildTechnicianAvailabilityMap } from './workOrderTechAvailability.js'
import { isUserAssignedTechnician } from './workOrderPermissions.js'
import { quickStatusChange } from './workOrderSubmitHandlers.js'
import { buildEditModalState } from './workOrderModalOpeners.js'
import { useDeepLinkSearch } from './workOrderLifecycle.js'
import { encodeRepairProblemDescription } from '../../modules/repair/repairNormalizer.js'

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

describe('Batch B — Concurrency, Rollback, Permissions & KI Integrity Regression Guards', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('B1: saveEditJob rolls back already-committed WO transfer on partial failure and preserves raw_problem_description on repair rollback', async () => {
    const sourceWoA = { id: 'wo-a', Job_ID: 'JOB-A', Status: 'IN_PROGRESS', Technicians: 'ช่างA', Tech: 'ช่างA' }
    const rawProb = encodeRepairProblemDescription('ลูกปืนแตก', { Design: 'D-9', KI: 1234, repair_type: 'COMPLEX' })
    const sourceRepair = {
      id: 'rr-1',
      request_no: 'RR-1',
      status: 'IN_PROGRESS',
      technician_name: 'ช่างB',
      problem_description: 'ลูกปืนแตก',
      raw_problem_description: rawProb,
    }
    const targetEditJob = {
      id: 'wo-target',
      Job_ID: 'JOB-TARGET',
      Status: 'IN_PROGRESS',
      _prevStatus: 'IN_PROGRESS',
      Technicians: '',
    }

    const savedJobs = []
    const saveJob = vi.fn().mockImplementation(async (j) => {
      savedJobs.push(j)
      return j
    })
    const updateRepairFn = vi.fn().mockRejectedValueOnce(new Error('RR update failed'))
    const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }

    await saveEditJob({
      editJob: targetEditJob,
      editTechs: ['ช่างA', 'ช่างB'],
      user: { username: 'admin', role: 'admin' },
      saveJob,
      setEditSubmitting: vi.fn(),
      setEditModalOpen: vi.fn(),
      setEditJob: vi.fn(),
      technicians: [],
      systemUsers: [],
      notifyFn: vi.fn().mockResolvedValue({ ok: true }),
      cylinders: [],
      toast,
      editSubmitting: false,
      repairRequests: [sourceRepair],
      techAvailabilityMap: {
        ช่างA: { isBusy: true, source: 'WORK_ORDER', jobId: 'wo-a', jobRecord: sourceWoA },
        ช่างB: { isBusy: true, source: 'REPAIR', jobId: 'rr-1', jobRecord: sourceRepair },
      },
      allJobs: [sourceWoA, targetEditJob],
      updateRepairFn,
    })

    // Partial failure happened during releaseTransferredSources after wo-a succeeded -> wo-a MUST be rolled back!
    const rollbackCall = savedJobs.find((j, idx) => idx > 0 && j.id === 'wo-a' && j.Technicians === 'ช่างA')
    expect(rollbackCall).toBeDefined()

    // Case 2: repair transfer succeeds, target saveJob fails -> repair rollback must restore raw_problem_description
    const repairRollbackPatches = []
    const updateRepairOk = vi.fn().mockImplementation(async (_id, patch) => {
      repairRollbackPatches.push(patch)
      return { data: { ...sourceRepair, ...patch } }
    })
    const failTargetSave = vi.fn().mockRejectedValueOnce(new Error('Target save failed'))

    await saveEditJob({
      editJob: targetEditJob,
      editTechs: ['ช่างB'],
      user: { username: 'admin', role: 'admin' },
      saveJob: failTargetSave,
      setEditSubmitting: vi.fn(),
      setEditModalOpen: vi.fn(),
      setEditJob: vi.fn(),
      technicians: [],
      systemUsers: [],
      notifyFn: vi.fn().mockResolvedValue({ ok: true }),
      cylinders: [],
      toast,
      editSubmitting: false,
      repairRequests: [sourceRepair],
      techAvailabilityMap: {
        ช่างB: { isBusy: true, source: 'REPAIR', jobId: 'rr-1', jobRecord: sourceRepair },
      },
      allJobs: [targetEditJob],
      updateRepairFn: updateRepairOk,
      syncRepairWoFn: vi.fn().mockResolvedValue({}),
    })

    const lastPatch = repairRollbackPatches[repairRollbackPatches.length - 1]
    expect(lastPatch.problem_description).toContain('<!--PROD:')
  })

  it('B2: interruption ops serialize per job and stopInterruption skips (does not roll back) when target release fails', async () => {
    let resolveStart
    const baseJob = {
      id: 'wo-lock-1',
      Job_ID: 'JOB-LOCK-1',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างหนึ่ง',
      Tech: 'ช่างหนึ่ง',
      Interruption_Logs: [{ id: 'INT-OLD', task_name: 'old', is_active: false, duration_minutes: 10 }],
    }

    const saveJob = vi.fn().mockImplementationOnce(() => new Promise((r) => { resolveStart = r })).mockResolvedValue({})
    const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }

    const startPromise = startInterruption({
      interruptionJob: baseJob,
      canEdit: true,
      taskName: 'งานแทรกใหม่',
      selectedTechs: ['ช่างหนึ่ง'],
      saveJob,
      setInterruptionJob: vi.fn(),
      setInterruptionTaskName: vi.fn(),
      toast,
      user: { username: 'admin' },
    })

    // Concurrent deleteInterruption on the SAME job while startInterruption is in flight MUST be blocked!
    const delSave = vi.fn().mockResolvedValue({})
    await deleteInterruption({
      interruptionJob: baseJob,
      logId: 'INT-OLD',
      canEdit: true,
      saveJob: delSave,
      setInterruptionJob: vi.fn(),
      toast,
    })
    expect(delSave).not.toHaveBeenCalled()

    resolveStart({})
    await startPromise

    // stopInterruption target release is best-effort: a failing target save is
    // skipped (never rethrown), the source is still saved once with the log
    // stopped, and the technicians are left on the target (no double assignment).
    const activeJob = {
      id: 'wo-stop-1',
      Job_ID: 'JOB-STOP-1',
      Status: 'WAITING_TECH',
      Technicians: '',
      Tech: '',
      Interruption_Logs: [
        {
          id: 'INT-ACT',
          task_name: 'ไปช่วย MC-2',
          is_active: true,
          start_time: new Date(Date.now() - 600000).toISOString(),
          pulled_techs: ['ช่างหนึ่ง'],
          target_job_id: 'JOB-TARGET-2',
        },
      ],
    }
    const targetJob = {
      id: 'wo-target-2',
      Job_ID: 'JOB-TARGET-2',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างหนึ่ง',
      Tech: 'ช่างหนึ่ง',
    }
    const stopSaveCalls = []
    const stopSaveJob = vi.fn().mockImplementation(async (j) => {
      stopSaveCalls.push(j)
      if (j.id === 'wo-target-2') throw new Error('Target release failed')
      return j
    })
    const setIntJob = vi.fn()
    await stopInterruption({
      interruptionJob: activeJob,
      canEdit: true,
      returnTechsToJob: true,
      saveJob: stopSaveJob,
      setInterruptionJob: setIntJob,
      toast,
      allJobs: [activeJob, targetJob],
    })

    // The target is released first (throws → skipped), then the source is saved
    // once with the log stopped. No source rollback happens and the source
    // technician list stays empty (the tech stays on the target).
    expect(stopSaveCalls.map((c) => c.id)).toEqual(['wo-target-2', 'wo-stop-1'])
    const sourceSave = stopSaveCalls[1]
    expect(sourceSave.Technicians).toBe('')
    expect(sourceSave.Interruption_Logs[0].is_active).toBe(false)
    expect(toast.warning).toHaveBeenCalledWith(
      'บันทึกงานเป้าหมายไม่สำเร็จ',
      'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่'
    )
    expect(toast.error).not.toHaveBeenCalled()
    expect(setIntJob).toHaveBeenLastCalledWith(sourceSave)
  })

  it('B3: buildKiHistoryIndex excludes CANCELLED work orders so typos do not poison KI history', () => {
    const idx = buildKiHistoryIndex(
      [
        { id: '1', Job_ID: 'JOB-1', KI: '1819', MC: 'MC-99', Design: 'BAD', Status: 'CANCELLED' },
        { id: '2', Job_ID: 'JOB-2', KI: '1819', MC: 'MC-01', Design: 'GOOD', Status: 'COMPLETED', IsDeleted: 'false' },
      ],
      []
    )
    const entry = idx.byKey.get('1819')
    expect(entry.hasHistoricalConflict).toBe(false)
    expect(entry.unambiguousMc).toBe('MC-01')
    expect(entry.unambiguousDesign).toBe('GOOD')
  })

  it('B4: buildTechnicianAvailabilityMap treats PROD-encoded EASY repairs as non-locking and respects deleted_at', () => {
    const easyEncoded = encodeRepairProblemDescription('ด้ายขาด', { repair_type: 'EASY', Design: 'D1' })
    const avail = buildTechnicianAvailabilityMap({
      technicians: [{ Name: 'ช.ต๋อง' }, { Name: 'ช.เอก' }],
      allJobs: [
        { id: 'w1', Job_ID: 'JOB-1', Status: 'IN_PROGRESS', Technicians: 'ช.เอก', deleted_at: '2026-12-06T00:00:00Z' },
      ],
      repairRequests: [
        {
          id: 'rr-easy',
          request_no: 'RR-EASY',
          status: 'APPROVED',
          approved_by: 'กฤษดา',
          technician_name: 'ช.ต๋อง',
          problem_description: easyEncoded,
        },
      ],
    })

    expect(avail['ช.ต๋อง']?.isBusy).toBe(false)
    expect(avail['ช.เอก']?.isBusy).toBe(false)
  })

  it('B6: isUserAssignedTechnician matches symmetrically and saveEditJob permits metadata edits on already-COMPLETED jobs', async () => {
    expect(
      isUserAssignedTechnician(
        { Technicians: 'หนึ่ง' },
        { role: 'technician', username: 'nueng', full_name: 'ช่างหนึ่ง' }
      )
    ).toBe(true)

    const saveJob = vi.fn().mockResolvedValue({})
    const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
    await saveEditJob({
      editJob: {
        id: 'wo-done',
        Job_ID: 'JOB-DONE',
        Status: 'COMPLETED',
        _prevStatus: 'COMPLETED',
        Technicians: 'ช่างอื่น',
        ProblemCause: 'เครื่องจักร',
      },
      editTechs: ['ช่างอื่น'],
      user: { role: 'technician', username: 'helper', full_name: 'ช่างช่วย' },
      saveJob,
      setEditSubmitting: vi.fn(),
      setEditModalOpen: vi.fn(),
      setEditJob: vi.fn(),
      technicians: [],
      systemUsers: [],
      notifyFn: vi.fn(),
      cylinders: [],
      toast,
      editSubmitting: false,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('B7: quickStatusChange blocks 0-tech transition from WAITING_PARTS to IN_PROGRESS and buildEditModalState hides raw JSON Comment', async () => {
    const saveJob = vi.fn().mockResolvedValue({})
    const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
    await quickStatusChange({
      job: { id: 'wo-0tech', Job_ID: 'JOB-0T', Status: 'WAITING_PARTS', Technicians: '' },
      nextStatusCode: 'IN_PROGRESS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast,
      user: { username: 'admin', role: 'admin' },
      cylinders: [],
    })
    expect(saveJob).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalled()

    const { editJob } = buildEditModalState({
      id: 'wo-rr-blank',
      WO_ID: 'WO-RR-1',
      Status: 'IN_PROGRESS',
      Problem: '',
      Detail: '',
      Details: '',
      Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR-1', req_id: 'r1' }),
    })
    expect(editJob.Comment).toBe('')

    // useDeepLinkSearch clears statusFilters when ?job= is present
    const prevUrl = window.location.href
    window.history.replaceState({}, '', '/workorders?job=JOB-DONE-1')
    const setSearch = vi.fn()
    const setStatusFilters = vi.fn()
    renderHook(() => useDeepLinkSearch(setSearch, setStatusFilters))
    expect(setSearch).toHaveBeenCalledWith('JOB-DONE-1')
    expect(setStatusFilters).toHaveBeenCalledWith([])
    window.history.replaceState({}, '', prevUrl)
  })
})
