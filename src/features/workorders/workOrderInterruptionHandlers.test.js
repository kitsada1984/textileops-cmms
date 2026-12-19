import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  startInterruption,
  stopInterruption,
  addManualInterruption,
  deleteInterruption,
  deductTechnicians,
  restoreTechnicians,
  shouldWarnLinkedRepairSyncFailure,
} from './workOrderInterruptionHandlers'
import * as repairModule from '../../modules/repair'
import { claimTechnicianLocks, commitTechnicianLocks } from '../../api/techLockClient'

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
    approveRepairRequest: vi.fn(mod.approveRepairRequest),
    updateRepairRequest: vi.fn(mod.updateRepairRequest),
    syncRepairWorkOrderRecord: vi.fn(mod.syncRepairWorkOrderRecord),
    syncWorkOrderToRepairRequest: vi.fn(async () => ({ action: 'none', record: null })),
  }
})

// Behavior locks: the moved handlers must act exactly as the in-component
// versions did — same guards, same payloads, same setter/toast sequences.
const job = { id: 'job-1', Job_ID: 'JOB-001', Technicians: 'ช่าง1, ช่าง2, ช่าง3', Interruption_Logs: [] }

function deps(over = {}) {
  return {
    interruptionJob: job,
    saveJob: vi.fn().mockResolvedValue({}),
    setInterruptionJob: vi.fn(),
    toast: { warning: vi.fn(), info: vi.fn(), success: vi.fn(), error: vi.fn() },
    user: { full_name: 'ช่างA' },
    ...over,
  }
}

describe('workOrderInterruptionHandlers behavior', () => {
  it('deductTechnicians removes pulled technicians', () => {
    expect(deductTechnicians(['ช่าง1', 'ช่าง2', 'ช่าง3'], ['ช่าง1'])).toEqual(['ช่าง2', 'ช่าง3'])
    expect(deductTechnicians(['ช่าง1'], ['ช่าง1'])).toEqual([])
  })

  it('restoreTechnicians merges returned technicians without duplicates', () => {
    expect(restoreTechnicians(['ช่าง2', 'ช่าง3'], ['ช่าง1'])).toEqual(['ช่าง2', 'ช่าง3', 'ช่าง1'])
    expect(restoreTechnicians(['ช่าง1'], ['ช่าง1'])).toEqual(['ช่าง1'])
  })

  it('start: no-ops without a job', async () => {
    const d = deps({ interruptionJob: null })

    await startInterruption({ ...d, taskName: 'x', interruptionTaskName: '', setInterruptionTaskName: vi.fn() })
    expect(d.saveJob).not.toHaveBeenCalled()
  })

  it('start: blocks COMPLETED and CANCELLED jobs so no active log is added after EndTimestamp', async () => {
    const statuses = ['COMPLETED', 'CANCELLED', 'เสร็จสิ้น', 'ยกเลิก']
    const results = await Promise.all(
      statuses.map(async (status, idx) => {
        const d = deps({
          interruptionJob: {
            ...job,
            id: `job-finished-${idx}`,
            Job_ID: `JOB-FINISHED-${idx}`,
            Status: status,
            EndTimestamp: '2026-12-01T10:00:00.000Z',
          },
          interruptionTaskName: 'งานแทรกหลังจบงาน',
          setInterruptionTaskName: vi.fn(),
        })

        await startInterruption({ ...d, taskName: 'งานแทรกหลังจบงาน' })
        return d
      })
    )

    results.forEach((d) => {
      expect(d.saveJob).not.toHaveBeenCalled()
      expect(d.setInterruptionJob).not.toHaveBeenCalled()
      expect(d.toast.warning).toHaveBeenCalled()
    })
  })

  it('start: warns on empty name and saves on valid name', async () => {
    const d = deps({ interruptionTaskName: '  ', setInterruptionTaskName: vi.fn() })

    await startInterruption({ ...d, taskName: '' })
    expect(d.toast.warning).toHaveBeenCalled()
    expect(d.saveJob).not.toHaveBeenCalled()

    const ok = deps({ interruptionTaskName: 'ไปขึ้นด้าย', setInterruptionTaskName: vi.fn() })
    await startInterruption({ ...ok, taskName: undefined })
    expect(ok.saveJob).toHaveBeenCalled()
    const saved = ok.saveJob.mock.calls[0][0]
    expect(saved.Interruption_Logs).toHaveLength(1)
    expect(saved.Interruption_Logs[0].task_name).toBe('ไปขึ้นด้าย')
    expect(saved.Interruption_Logs[0].is_active).toBe(true)
    expect(ok.setInterruptionJob).toHaveBeenCalledWith(saved)
    expect(ok.toast.info).toHaveBeenCalled()
  })

  it('start: removes pulled techs from Job 1 and adds to targetJob', async () => {
    const d = deps({ interruptionTaskName: 'ไปช่วยเครื่อง 102', setInterruptionTaskName: vi.fn() })
    const targetJob = { id: 'job-target', Job_ID: 'JOB-999', Technicians: 'ช่าง4' }

    await startInterruption({
      ...d,
      taskName: 'ไปช่วยเครื่อง 102',
      selectedTechs: ['ช่าง1'],
      targetJob,
    })

    expect(d.saveJob).toHaveBeenCalledTimes(2)
    const savedJob1 = d.saveJob.mock.calls[0][0]
    expect(savedJob1.Technicians).toBe('ช่าง2, ช่าง3')
    expect(savedJob1.Interruption_Logs[0].pulled_techs).toEqual(['ช่าง1'])
    expect(savedJob1.Interruption_Logs[0].status).toBe('PENDING_ACCEPT')
    expect(savedJob1.Interruption_Logs[0].accepted_at).toBeNull()

    const savedTarget = d.saveJob.mock.calls[1][0]
    expect(savedTarget.Technicians).toBe('ช่าง4, ช่าง1')
  })

  it('start: does not call saveJob on a standalone RepairRequest targetJob lacking WorkOrder fields', async () => {
    const d = deps({ interruptionTaskName: 'ไปช่วยใบแจ้งซ่อม', setInterruptionTaskName: vi.fn() })
    const rawRepair = { id: 90, request_no: 'RR202611-090', machine_mc: 'SA-305', status: 'PENDING', technician_name: '' }

    await startInterruption({
      ...d,
      taskName: '[งานแทรก] SA-305: แจ้งซ่อม RR202611-090',
      selectedTechs: ['ช่าง1'],
      targetJob: rawRepair,
    })

    // saveJob called only once (for source job-1), never with the standalone repair row
    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.saveJob.mock.calls[0][0].id).toBe('job-1')
  })

  it('start: sets no_tech_remaining when all technicians are pulled', async () => {
    const d = deps({
      interruptionJob: { ...job, Technicians: 'ช่าง1' },
      interruptionTaskName: 'ไปช่วยเครื่อง 102',
      setInterruptionTaskName: vi.fn(),
    })

    await startInterruption({
      ...d,
      taskName: 'ไปช่วยเครื่อง 102',
      selectedTechs: ['ช่าง1'],
    })

    const savedJob1 = d.saveJob.mock.calls[0][0]
    expect(savedJob1.Technicians).toBe('')
    expect(savedJob1.Status).toBe('WAITING_TECH')
    expect(savedJob1.Interruption_Logs[0].no_tech_remaining).toBe(true)
  })

  it('start + stop: IN_PROGRESS auto-flips to WAITING_TECH when emptied, and back to IN_PROGRESS on tech return (while keeping WAITING_PARTS untouched)', async () => {
    const pausedParts = { ...job, Status: 'WAITING_PARTS', Technicians: 'ช่าง1' }
    const dParts = deps({ interruptionJob: pausedParts, interruptionTaskName: 'ไปช่วย', setInterruptionTaskName: vi.fn() })
    await startInterruption({ ...dParts, taskName: 'ไปช่วย', selectedTechs: ['ช่าง1'] })
    expect(dParts.saveJob.mock.calls[0][0].Status).toBe('WAITING_PARTS')

    const active = {
      id: 'INT-WAIT',
      task_name: 'ไปช่วย',
      pulled_techs: ['ช่าง1'],
      technicians: ['ช่าง1'],
      start_time: new Date(Date.now() - 60000).toISOString(),
      is_active: true,
    }
    const dReturn = deps({ interruptionJob: { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] } })
    await stopInterruption({ ...dReturn, logId: 'INT-WAIT', returnTechsToJob: true })
    expect(dReturn.saveJob.mock.calls[0][0].Status).toBe('IN_PROGRESS')
    expect(dReturn.saveJob.mock.calls[0][0].Technicians).toBe('ช่าง1')
  })

  it('start: reports save failures without touching state', async () => {
    const d = deps({ interruptionTaskName: 'x', setInterruptionTaskName: vi.fn() })
    d.saveJob.mockRejectedValueOnce(new Error('boom'))

    await startInterruption({ ...d, taskName: undefined })
    expect(d.toast.error).toHaveBeenCalled()
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
  })

  it('stop: restores pulled technicians to Job 1 by default', async () => {
    const active = {
      id: 'INT-1',
      task_name: 't',
      pulled_techs: ['ช่าง1'],
      technicians: ['ช่าง1'],
      start_time: new Date(Date.now() - 60000).toISOString(),
      is_active: true,
    }
    const d = deps({ interruptionJob: { ...job, Technicians: 'ช่าง2, ช่าง3', Interruption_Logs: [active] } })

    await stopInterruption({ ...d, logId: 'INT-1', returnTechsToJob: true })
    const saved = d.saveJob.mock.calls[0][0]
    expect(saved.Interruption_Logs[0].is_active).toBe(false)
    expect(saved.Interruption_Logs[0].end_time).toBeTruthy()
    expect(saved.Interruption_Logs[0].resumed_at).toBeTruthy()
    expect(saved.Technicians).toBe('ช่าง2, ช่าง3, ช่าง1')
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('stop: sends technicians to central pool when returnTechsToJob is false', async () => {
    const active = {
      id: 'INT-1',
      task_name: 't',
      pulled_techs: ['ช่าง1'],
      technicians: ['ช่าง1'],
      start_time: new Date(Date.now() - 60000).toISOString(),
      is_active: true,
    }
    const d = deps({ interruptionJob: { ...job, Technicians: 'ช่าง2, ช่าง3', Interruption_Logs: [active] } })

    await stopInterruption({ ...d, logId: 'INT-1', returnTechsToJob: false })
    const saved = d.saveJob.mock.calls[0][0]
    expect(saved.Interruption_Logs[0].returned_to_pool).toBe(true)
    expect(saved.Technicians).toBe('ช่าง2, ช่าง3')
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('addManual: validates name and minutes, records technicians on success', async () => {
    const bad = deps({
      interruptionTaskName: '', interruptionManualMins: '', interruptionManualNotes: '',
      setInterruptionTaskName: vi.fn(), setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(), setShowManualAdd: vi.fn(),
    })
    await addManualInterruption(bad)
    expect(bad.toast.warning).toHaveBeenCalled()
    expect(bad.saveJob).not.toHaveBeenCalled()

    const ok = deps({
      interruptionTaskName: 'รอวัตถุดิบ', interruptionManualMins: '30', interruptionManualNotes: 'note',
      selectedTechs: ['ช่างสมชาย'], noTechRemaining: true,
      setInterruptionTaskName: vi.fn(), setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(), setShowManualAdd: vi.fn(),
    })
    await addManualInterruption(ok)
    const saved = ok.saveJob.mock.calls[0][0]
    expect(saved.Interruption_Logs[0].duration_minutes).toBe(30)
    expect(saved.Interruption_Logs[0].notes).toBe('note')
    expect(saved.Interruption_Logs[0].technicians).toEqual(['ช่างสมชาย'])
    expect(saved.Interruption_Logs[0].no_tech_remaining).toBe(true)
    expect(ok.setShowManualAdd).toHaveBeenCalledWith(false)
    expect(ok.toast.success).toHaveBeenCalled()
  })

  // Same live-read + CAS contract the daily-log handlers got (Task 2): the
  // merged logs are asserted on the array shape the handler saves (matching
  // start/stop/delete and the existing addManual behavior lock above).
  it('addManual: merges a concurrent interruption from the live job and saves with a CAS', async () => {
    const snapshot = { id: 'J1', Interruption_Logs: JSON.stringify([{ id: 'I1' }]) }
    const live = { id: 'J1', updated_at: 'U2', Interruption_Logs: JSON.stringify([{ id: 'I1' }, { id: 'I2' }]) }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const d = deps({
      interruptionJob: snapshot,
      canEdit: true,
      interruptionTaskName: 'ไปขึ้นด้าย',
      interruptionManualMins: 30,
      interruptionManualNotes: '',
      selectedTechs: [],
      noTechRemaining: false,
      saveJob,
      workOrderApi,
      setInterruptionTaskName: vi.fn(),
      setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(),
      setShowManualAdd: vi.fn(),
    })

    await addManualInterruption(d)

    expect(workOrderApi.get).toHaveBeenCalledWith('J1')
    const saved = saveJob.mock.calls[0][0].Interruption_Logs
    expect(saved.map((l) => l.id)).toEqual(['I1', 'I2', expect.any(String)])
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U2' })
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.setShowManualAdd).toHaveBeenCalledWith(false)
  })

  it('addManual: retries once with the refreshed job on a conflict', async () => {
    const live1 = { id: 'J1', updated_at: 'U1', Interruption_Logs: '[]' }
    const live2 = { id: 'J1', updated_at: 'U2', Interruption_Logs: JSON.stringify([{ id: 'I9' }]) }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
      .mockResolvedValueOnce({})
    const workOrderApi = { get: vi.fn().mockResolvedValueOnce(live1).mockResolvedValueOnce(live2) }
    const d = deps({
      interruptionJob: { id: 'J1', Interruption_Logs: JSON.stringify([{ id: 'I1' }]) },
      canEdit: true,
      interruptionTaskName: 'ไปขึ้นด้าย',
      interruptionManualMins: 30,
      interruptionManualNotes: '',
      selectedTechs: [],
      noTechRemaining: false,
      saveJob,
      workOrderApi,
      setInterruptionTaskName: vi.fn(),
      setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(),
      setShowManualAdd: vi.fn(),
    })

    await addManualInterruption(d)

    expect(workOrderApi.get).toHaveBeenCalledTimes(2)
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U2' })
    expect(saveJob.mock.calls[1][0].Interruption_Logs.map((l) => l.id)).toContain('I9')
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('addManual: warns and stops after a second conflict without throwing', async () => {
    const live = { id: 'J1', updated_at: 'U2', Interruption_Logs: JSON.stringify([{ id: 'I1' }]) }
    const saveJob = vi.fn().mockRejectedValue(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const d = deps({
      interruptionJob: { id: 'J1', Interruption_Logs: '[]' },
      canEdit: true,
      interruptionTaskName: 'ไปขึ้นด้าย',
      interruptionManualMins: 30,
      interruptionManualNotes: '',
      selectedTechs: [],
      noTechRemaining: false,
      saveJob,
      workOrderApi,
      setInterruptionTaskName: vi.fn(),
      setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(),
      setShowManualAdd: vi.fn(),
    })

    await expect(addManualInterruption(d)).resolves.toBeUndefined()

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(workOrderApi.get).toHaveBeenCalledTimes(3)
    expect(d.toast.warning).toHaveBeenCalledWith('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
    expect(d.setShowManualAdd).not.toHaveBeenCalled()
  })

  it('addManual: maps a second conflict whose probe shows the row is gone to the deleted-row warning and clears the job', async () => {
    const live1 = { id: 'J1', updated_at: 'U1', Interruption_Logs: '[]' }
    const live2 = { id: 'J1', updated_at: 'U2', Interruption_Logs: JSON.stringify([{ id: 'I1' }]) }
    const missingRow = () => Object.assign(
      new Error('JSON object requested, multiple (or no) rows returned'),
      { code: 'PGRST116' }
    )
    const saveJob = vi.fn().mockRejectedValue(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = {
      get: vi.fn()
        .mockResolvedValueOnce(live1)
        .mockResolvedValueOnce(live2)
        .mockRejectedValueOnce(missingRow()),
    }
    const d = deps({
      interruptionJob: { id: 'J1', Interruption_Logs: '[]' },
      canEdit: true,
      interruptionTaskName: 'ไปขึ้นด้าย',
      interruptionManualMins: 30,
      interruptionManualNotes: '',
      selectedTechs: [],
      noTechRemaining: false,
      saveJob,
      workOrderApi,
      setInterruptionTaskName: vi.fn(),
      setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(),
      setShowManualAdd: vi.fn(),
    })

    await expect(addManualInterruption(d)).resolves.toBeUndefined()

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(workOrderApi.get).toHaveBeenCalledTimes(3)
    expect(d.toast.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(d.toast.warning).not.toHaveBeenCalledWith('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).toHaveBeenCalledWith(null)
    expect(d.setShowManualAdd).not.toHaveBeenCalled()
  })

  it('addManual: warns and stops without a snapshot-absolute retry when the post-conflict reread fails', async () => {
    const snapshot = { id: 'J1', Interruption_Logs: '[]' }
    const live1 = { id: 'J1', updated_at: 'U1', Interruption_Logs: '[]' }
    const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = { get: vi.fn().mockResolvedValueOnce(live1).mockRejectedValueOnce(new Error('offline')) }
    const d = deps({
      interruptionJob: snapshot,
      canEdit: true,
      interruptionTaskName: 'ไปขึ้นด้าย',
      interruptionManualMins: 30,
      interruptionManualNotes: '',
      selectedTechs: [],
      noTechRemaining: false,
      saveJob,
      workOrderApi,
      setInterruptionTaskName: vi.fn(),
      setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(),
      setShowManualAdd: vi.fn(),
    })

    await addManualInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(d.toast.warning).toHaveBeenCalledWith('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
    expect(d.setShowManualAdd).not.toHaveBeenCalled()
  })

  it('addManual: keeps the snapshot single-save path when the live read fails', async () => {
    const snapshot = { id: 'J1', Interruption_Logs: JSON.stringify([{ id: 'I1' }]) }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockRejectedValue(new Error('offline')) }
    const d = deps({
      interruptionJob: snapshot,
      canEdit: true,
      interruptionTaskName: 'ไปขึ้นด้าย',
      interruptionManualMins: 30,
      interruptionManualNotes: '',
      selectedTechs: [],
      noTechRemaining: false,
      saveJob,
      workOrderApi,
      setInterruptionTaskName: vi.fn(),
      setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(),
      setShowManualAdd: vi.fn(),
    })

    await addManualInterruption(d)

    expect(workOrderApi.get).toHaveBeenCalledWith('J1')
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1].expectedUpdatedAt).toBeUndefined()
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Interruption_Logs.map((l) => l.id)).toEqual(['I1', expect.any(String)])
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('delete: removes the log and toasts return to central pool', async () => {
    const d = deps({
      interruptionJob: {
        ...job,
        Interruption_Logs: [{ id: 'INT-9', pulled_techs: ['ช่าง1'] }],
      },
    })

    await deleteInterruption({ ...d, logId: 'INT-9' })
    expect(d.saveJob.mock.calls[0][0].Interruption_Logs).toEqual([])
    expect(d.toast.success).toHaveBeenCalledWith(
      'ลบรายการงานแทรกแล้ว',
      expect.stringContaining('คืนช่าง ช่าง1 สู่ส่วนกลาง')
    )
  })

  it('stop: refuses to close multiple active logs when logId is omitted', async () => {
    const sourceJob = {
      ...job,
      Status: 'WAITING_TECH',
      Technicians: '',
      Interruption_Logs: [
        { id: 'INT-A', is_active: true, start_time: new Date().toISOString(), pulled_techs: ['ช่าง1'] },
        { id: 'INT-B', is_active: true, start_time: new Date().toISOString(), pulled_techs: ['ช่าง2'] },
      ],
    }
    const d = deps({ interruptionJob: sourceJob })

    await stopInterruption({ ...d, returnTechsToJob: true, workOrderApi: { get: vi.fn().mockResolvedValue(sourceJob) } })

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('กรุณาเลือกรายการงานแทรก', expect.any(String))
  })

  // Double-stop idempotence (2026-12-11 bug-hunt): a second device still
  // rendering an already-stopped entry as active must not rewrite its
  // end_time/duration or append a duplicate status history — no save at all.
  it('does not rewrite an interruption that was already stopped', async () => {
    const live = { id: 'J1', updated_at: 'U2', Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: false, end_time: 'T1', duration_minutes: 5 }]) }
    const saveJob = vi.fn()
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const d = deps({ interruptionJob: live, saveJob, workOrderApi })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(saveJob).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).toHaveBeenCalledWith(live)
    expect(d.toast.info).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('หยุด'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('stop: treats a legacy entry carrying only EndTime as already stopped instead of rewriting it', async () => {
    const legacyLog = { id: 'I-legacy-end', task_name: 'งานเดิม', EndTime: '2026-11-01T10:00:00.000Z' }
    const live = { id: 'J1', updated_at: 'U2', Interruption_Logs: JSON.stringify([legacyLog]) }
    const saveJob = vi.fn()
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi })

    await stopInterruption({ ...d, logId: 'I-legacy-end', returnTechsToJob: true })

    expect(saveJob).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).toHaveBeenCalledWith(live)
    expect(d.toast.info).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('หยุด'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('stop: treats a legacy numeric is_active === 0 entry as already stopped', async () => {
    const legacyLog = { id: 'I-legacy-zero', task_name: 'งานเดิม', is_active: 0, start_time: '2026-11-01T08:00:00.000Z' }
    const live = { id: 'J1', updated_at: 'U2', Interruption_Logs: JSON.stringify([legacyLog]) }
    const saveJob = vi.fn()
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi })

    await stopInterruption({ ...d, logId: 'I-legacy-zero', returnTechsToJob: true })

    expect(saveJob).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).toHaveBeenCalledWith(live)
    expect(d.toast.info).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('หยุด'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('delete: re-reads the live source job so concurrent status/tech edits survive', async () => {
    const snapshot = {
      ...job,
      Status: 'IN_PROGRESS',
      Technicians: 'ช่าง1',
      Interruption_Logs: [{ id: 'INT-9', pulled_techs: ['ช่าง1'], is_active: false }],
    }
    const live = {
      ...snapshot,
      Status: 'COMPLETED',
      Technicians: 'ช่าง1, ช่าง2',
    }
    const d = deps({
      interruptionJob: snapshot,
      allJobs: [],
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
    })

    await deleteInterruption({ ...d, logId: 'INT-9' })

    // No `updated_at` on the live row → liveVersion is undefined and the save
    // keeps the absolute path, while the payload is still built from the live row.
    expect(d.saveJob).toHaveBeenCalledWith(expect.objectContaining({
      Status: 'COMPLETED',
      Technicians: 'ช่าง1, ช่าง2',
      Interruption_Logs: [],
    }), { expectedUpdatedAt: undefined })
  })

  it('delete: no-ops when logId is missing so it cannot wipe every id-less log', async () => {
    const d = deps({
      interruptionJob: {
        ...job,
        Interruption_Logs: [
          { task_name: 'legacy log A' },
          { task_name: 'legacy log B' },
        ],
      },
    })

    await deleteInterruption({ ...d, logId: undefined })
    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
  })

  it('delete: removes exactly one id-less log via its idx key', async () => {
    const d = deps({
      interruptionJob: {
        ...job,
        Interruption_Logs: [
          { task_name: 'legacy log A' },
          { task_name: 'legacy log B' },
        ],
      },
    })

    await deleteInterruption({ ...d, logId: 'idx:1' })
    const saved = d.saveJob.mock.calls[0][0]
    expect(saved.Interruption_Logs).toHaveLength(1)
    expect(saved.Interruption_Logs[0].task_name).toBe('legacy log A')
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('stop: only closes the matching logId and restores its own pulled_techs when multiple interruptions are active', async () => {
    const d = deps({
      interruptionJob: {
        ...job,
        Technicians: '',
        Status: 'WAITING_TECH',
        Interruption_Logs: [
          { id: 'INT-1', task_name: 'งานแทรก 1', is_active: true, end_time: null, pulled_techs: ['ช่าง1'], start_time: '2026-11-01T08:00:00.000Z' },
          { id: 'INT-2', task_name: 'งานแทรก 2', is_active: true, end_time: null, pulled_techs: ['ช่าง2'], start_time: '2026-11-01T08:05:00.000Z' },
        ],
      },
    })

    await stopInterruption({ ...d, logId: 'INT-1', returnTechsToJob: true })
    const saved = d.saveJob.mock.calls[0][0]
    expect(saved.Interruption_Logs[0].is_active).toBe(false)
    expect(saved.Interruption_Logs[1].is_active).toBe(true)
    expect(saved.Technicians).toBe('ช่าง1')
  })

  it('start: rolls back source job if saving target work order fails', async () => {
    const targetJob = { id: 'wo-target', Job_ID: 'JOB-TARGET', MC: 'MC-02', Status: 'WAITING_TECH', Technicians: '' }
    const saveJob = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('target save failed'))
      .mockResolvedValueOnce({})
    const d = deps({
      saveJob,
      interruptionTaskName: 'ช่วยเครื่อง MC-02',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      targetJob,
    })

    await startInterruption(d)
    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[2][0]).toEqual(d.interruptionJob)
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', 'target save failed')
  })

  it('saves the source with the live version and aborts on a conflict without writing', async () => {
    const live = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U1', Interruption_Logs: '[]' }
    const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const d = deps({
      interruptionJob: { id: 'J1', Status: 'IN_PROGRESS', Interruption_Logs: [] },
      saveJob,
      workOrderApi,
      interruptionTaskName: 'งานแทรกใหม่',
      setInterruptionTaskName: vi.fn(),
    })

    await startInterruption({ ...d, taskName: 'งานแทรกใหม่', selectedTechs: ['ช่างA'] })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(d.toast.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
  })

  it('rolls the source back through the saved version when the target save conflicts', async () => {
    const source = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U1', Interruption_Logs: '[]' }
    const target = { id: 'T1', Status: 'IN_PROGRESS', updated_at: 'T1V', Interruption_Logs: '[]' }
    const savedSource = { ...source, updated_at: 'U2' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce(savedSource)                                            // source
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // target
      .mockResolvedValueOnce({})                                                     // rollback
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) => (id === 'J1' ? source : target)),
    }
    const d = deps({
      interruptionJob: source,
      saveJob,
      workOrderApi,
      interruptionTaskName: 'ไปช่วยงาน T1',
      setInterruptionTaskName: vi.fn(),
      targetJob: { Job_ID: 'T1', Status: 'IN_PROGRESS', Technicians: '' },
    })

    await startInterruption({ ...d, taskName: 'ไปช่วยงาน T1', selectedTechs: ['ช่างA'] })

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'T1V' })
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'U2' })
    expect(saveJob.mock.calls[2][0]).toEqual(source)
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', 'conflict')
  })

  it('rolls the target back through its saved version when a later step fails after the target save', async () => {
    vi.clearAllMocks()
    vi.mocked(repairModule.approveRepairRequest).mockRejectedValueOnce(new Error('downstream failed'))
    const targetWo = {
      id: 'wo-cas',
      WO_ID: 'WO-CAS-0001',
      Status: 'PENDING',
      MC: 'MC-40',
      Technicians: '',
      updated_at: 'T1',
    }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'U2' }) // source
      .mockResolvedValueOnce({ updated_at: 'T2' }) // target
      .mockResolvedValueOnce({})                    // target rollback
      .mockResolvedValueOnce({})                    // source rollback
    const d = deps({
      interruptionTaskName: '[งานแทรก] MC-40: ใบงาน WO-CAS-0001',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [{ id: 'rr-cas', request_no: 'RR-CAS', status: 'PENDING', mc: 'MC-40' }],
      saveJob,
      targetInfo: { reqId: 'rr-cas', mc: 'MC-40' },
      targetJob: targetWo,
    })

    await startInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(4)
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'T1' })
    // The target rollback must CAS against the version our own target save produced,
    // never an absolute write that could clobber a concurrent target edit.
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'T2' })
    expect(saveJob.mock.calls[2][0]).toEqual(targetWo)
    expect(saveJob.mock.calls[3][1]).toEqual({ expectedUpdatedAt: 'U2' })
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', 'downstream failed')
  })

  it('stops the interruption with the live source version and aborts on a conflict', async () => {
    const live = { id: 'J1', updated_at: 'U1', Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: [] }]) }
    const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(d.toast.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
  })

  it('does not fail the stop when releasing a concurrently edited target conflicts', async () => {
    const live = { id: 'J1', updated_at: 'U1', Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]) }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // target (released first)
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })                            // source
    const workOrderApi = { get: vi.fn().mockImplementation(async (id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(d.toast.success).not.toHaveBeenCalled()
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'T1V' })
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
  })

  it('does not fail the delete when releasing a concurrently edited target conflicts, and does not claim the techs were returned', async () => {
    const live = { id: 'J1', updated_at: 'U1', Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]) }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // target released first
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })                          // source
    const workOrderApi = { get: vi.fn().mockImplementation((id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await deleteInterruption({ ...d, logId: 'I1' })

    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
    // The success copy must not claim the technicians were returned.
    expect(d.toast.success.mock.calls[0][1]).not.toContain('คืนช่าง')
  })

  it('deletes an interruption with the live source version and aborts on a conflict', async () => {
    const live = { id: 'J1', updated_at: 'U1', Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: false }]) }
    const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi })

    await deleteInterruption({ ...d, logId: 'I1' })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(d.toast.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
    // Abort (no retry): nothing is applied locally and the success toast never fires.
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('delete: releases pulled technicians from active target Work Order', async () => {
    const targetWo = { id: 'wo-t1', Job_ID: 'JOB-T1', MC: 'MC-02', Status: 'IN_PROGRESS', Technicians: 'ช่าง1' }
    const d = deps({
      allJobs: [targetWo],
      interruptionJob: {
        ...job,
        Technicians: 'ช่าง2',
        Interruption_Logs: [
          { id: 'INT-ACT', is_active: true, pulled_techs: ['ช่าง1'], target_job_id: 'wo-t1' },
        ],
      },
    })

    await deleteInterruption({ ...d, logId: 'INT-ACT' })
    expect(d.saveJob).toHaveBeenCalledTimes(2)
    // Target release runs first (same order as stop), then the source delete.
    expect(d.saveJob.mock.calls[0][0]).toMatchObject({
      id: 'wo-t1',
      Technicians: '',
      Status: 'WAITING_TECH',
    })
    expect(d.saveJob.mock.calls[1][0]).toMatchObject({
      id: 'job-1',
      Technicians: 'ช่าง2, ช่าง1',
      Status: 'IN_PROGRESS',
    })
  })

  it('delete: releases a paused WAITING_DYE_TEST repair target instead of skipping it', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-dye', status: 'WAITING_DYE_TEST', technician_name: '' },
    })
    const d = deps({
      interruptionJob: {
        ...job,
        Technicians: 'ช่าง2',
        Interruption_Logs: [
          { id: 'INT-RR-DYE', is_active: true, pulled_techs: ['ช่าง1'], target_req_id: 'rr-dye' },
        ],
      },
      repairRequests: [
        { id: 'rr-dye', status: 'WAITING_DYE_TEST', technician_name: 'ช่าง1', updated_at: 'RR-DYE-V1' },
      ],
    })

    await deleteInterruption({ ...d, logId: 'INT-RR-DYE' })

    expect(repairModule.updateRepairRequest).toHaveBeenCalledWith(
      'rr-dye',
      expect.objectContaining({ status: 'WAITING_DYE_TEST', technician_name: '' }),
      expect.any(Object)
    )
  })

  it('stop: releases auto-approved RepairRequest when stopping interruption targeting req_id', async () => {
    const updateFn = vi.fn().mockResolvedValue({ ok: true, data: { id: 'rr-9', status: 'WAITING_TECH', technician_name: '' } })
    const onRepairChanged = vi.fn()
    const d = deps({
      interruptionJob: {
        ...job,
        Technicians: '',
        Status: 'WAITING_TECH',
        Interruption_Logs: [
          { id: 'INT-RR', task_name: 'ซ่อม RR-9', is_active: true, pulled_techs: ['ช่าง1'], target_req_id: 'rr-9', start_time: '2026-11-01T08:00:00.000Z' },
        ],
      },
      repairRequests: [{ id: 'rr-9', request_no: 'RR202612-0009', status: 'APPROVED', technician_name: 'ช่าง1' }],
      repairRequestApi: { list: vi.fn(), update: updateFn },
      onRepairChanged,
    })

    // stopInterruption uses updateRepairRequest from ../../modules/repair; a
    // successful repair release means the source technicians are restored.
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-9', status: 'WAITING_TECH', technician_name: '' },
    })

    await stopInterruption({ ...d, logId: 'INT-RR', returnTechsToJob: true })
    expect(d.saveJob).toHaveBeenCalled()
    expect(d.saveJob.mock.calls[0][0].Technicians).toBe('ช่าง1')
  })

  it('stop: releases a paused WAITING_PARTS repair target and keeps its paused status', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-parts', status: 'WAITING_PARTS', technician_name: 'ช่าง2' },
    })
    const d = deps({
      interruptionJob: {
        ...job,
        Technicians: '',
        Status: 'WAITING_TECH',
        Interruption_Logs: [
          { id: 'INT-RR-PARTS', is_active: true, pulled_techs: ['ช่าง1'], target_req_id: 'rr-parts', start_time: '2026-11-01T08:00:00.000Z' },
        ],
      },
      repairRequests: [
        { id: 'rr-parts', status: 'WAITING_PARTS', technician_name: 'ช่าง1, ช่าง2', updated_at: 'RR-PARTS-V1' },
      ],
    })

    await stopInterruption({ ...d, logId: 'INT-RR-PARTS', returnTechsToJob: true })

    expect(repairModule.updateRepairRequest).toHaveBeenCalledWith(
      'rr-parts',
      expect.objectContaining({ status: 'WAITING_PARTS', technician_name: 'ช่าง2' }),
      expect.objectContaining({ expectedUpdatedAt: expect.anything() })
    )
    expect(d.saveJob).toHaveBeenCalled()
  })

  it('stop: does not modify a COMPLETED target WorkOrder when releasing interruption targets', async () => {
    const completedTarget = {
      id: 'wo-done-1',
      Job_ID: 'JOB-DONE-1',
      Status: 'COMPLETED',
      Technicians: 'ช่าง1, ช่าง2',
    }
    const d = deps({
      interruptionJob: {
        ...job,
        Technicians: '',
        Status: 'WAITING_TECH',
        Interruption_Logs: [
          {
            id: 'INT-DONE-TARGET',
            task_name: 'ซ่อม JOB-DONE-1',
            is_active: true,
            pulled_techs: ['ช่าง1'],
            target_job_id: 'JOB-DONE-1',
            start_time: '2026-11-01T08:00:00.000Z',
          },
        ],
      },
      allJobs: [completedTarget],
    })

    await stopInterruption({ ...d, logId: 'INT-DONE-TARGET', returnTechsToJob: true })
    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.saveJob.mock.calls[0][0].id).toBe('job-1')
  })

  it('start: preserves existing approved_by/approved_at and merges technicians on already-APPROVED repair requests', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-approved', request_no: 'RR202612-0010', status: 'APPROVED', technician_name: 'ช่างเดิม, ช่าง1' },
    })

    const onRepairChanged = vi.fn()
    const targetReq = {
      id: 'rr-approved',
      request_no: 'RR202612-0010',
      status: 'APPROVED',
      technician_name: 'ช่างเดิม',
      approved_by: 'หัวหน้ากะเดิม',
      approved_at: '2026-11-01T07:00:00.000Z',
    }
    const d = deps({
      interruptionTaskName: 'ช่วยงานเครื่อง RR202612-0010',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [targetReq],
      onRepairChanged,
      targetTask: {
        source: 'REPAIR_REQUEST',
        refId: 'rr-approved',
        request_no: 'RR202612-0010',
        status: 'APPROVED',
        mc: 'MC-22',
        technicians: 'ช่างเดิม',
      },
    })

    await startInterruption(d)
    expect(repairModule.approveRepairRequest).not.toHaveBeenCalled()
    expect(repairModule.updateRepairRequest).toHaveBeenCalledWith(
      'rr-approved',
      expect.objectContaining({
        technician_name: 'ช่างเดิม, ช่าง1',
      }),
      { skipNotification: true }
    )
    const patchArg = vi.mocked(repairModule.updateRepairRequest).mock.calls[0][1]
    expect(patchArg.approved_by).toBeUndefined()
    expect(patchArg.approved_at).toBeUndefined()
  })

  it('start: guards the repair auto-approve with expectedStatus PENDING', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockReset().mockResolvedValue({ action: 'none' })
    vi.mocked(repairModule.approveRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-pend', request_no: 'RR202612-0011', status: 'APPROVED', technician_name: 'ช่าง1' },
    })
    const d = deps({
      interruptionTaskName: 'ช่วยงาน PENDING RR',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [{ id: 'rr-pend', request_no: 'RR202612-0011', status: 'PENDING', technician_name: '' }],
      repairRequestApi: {
        get: vi.fn().mockResolvedValue({
          id: 'rr-pend',
          request_no: 'RR202612-0011',
          status: 'PENDING',
          technician_name: '',
          updated_at: 'R1',
        }),
      },
      targetInfo: { reqId: 'rr-pend', mc: 'MC-22' },
      targetJob: {
        source: 'REPAIR_REQUEST',
        id: 'rr-pend',
        reqId: 'rr-pend',
        request_no: 'RR202612-0011',
        status: 'PENDING',
        mc: 'MC-22',
      },
    })

    await startInterruption(d)

    expect(repairModule.approveRepairRequest).toHaveBeenCalledWith(
      'rr-pend',
      expect.objectContaining({ status: 'APPROVED', technician_name: 'ช่าง1' }),
      { skipNotification: true, expectedStatus: 'PENDING' }
    )
  })

  it('AO-16 regression: logs and surfaces a linked-WO sync failure for an interruption repair target', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-approved', status: 'APPROVED', technician_name: 'ช่างเดิม, ช่าง1' },
    })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockReset()
      .mockRejectedValueOnce(new Error('linked WO down'))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const onRepairChanged = vi.fn()
    const liveRow = {
      id: 'rr-approved',
      request_no: 'RR202612-0010',
      status: 'APPROVED',
      technician_name: 'ช่างเดิม',
      approved_by: 'หัวหน้ากะเดิม',
      approved_at: '2026-11-01T07:00:00.000Z',
      updated_at: 'R1',
    }
    const d = deps({
      interruptionTaskName: 'ช่วยงานเครื่อง RR202612-0010',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [liveRow],
      repairRequestApi: { get: vi.fn().mockResolvedValue(liveRow) },
      targetInfo: { reqId: 'rr-approved', mc: 'MC-22' },
      targetJob: {
        source: 'REPAIR_REQUEST',
        id: 'rr-approved',
        reqId: 'rr-approved',
        request_no: 'RR202612-0010',
        status: 'APPROVED',
        mc: 'MC-22',
        technicians: 'ช่างเดิม',
      },
      onRepairChanged,
    })

    try {
      await startInterruption(d)

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Repair target WO sync failed'),
        expect.any(Error)
      )
      expect(onRepairChanged).toHaveBeenCalledWith(expect.objectContaining({
        type: 'update',
        woSyncAction: 'failed',
      }))
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('AO-16 residual: start interruption forwards sync error and replaces success toast with a sync warning', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-sync-fail', status: 'APPROVED', technician_name: 'ช่างเดิม, ช่าง1' },
    })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockReset()
      .mockRejectedValueOnce(new Error('linked WO down'))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const onRepairChanged = vi.fn()
    const liveRow = {
      id: 'rr-sync-fail',
      request_no: 'RR202612-0099',
      status: 'APPROVED',
      technician_name: 'ช่างเดิม',
      updated_at: 'R1',
    }
    const d = deps({
      interruptionTaskName: 'ช่วยงานเครื่อง RR202612-0099',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [liveRow],
      repairRequestApi: { get: vi.fn().mockResolvedValue(liveRow) },
      targetInfo: { reqId: 'rr-sync-fail', mc: 'MC-22' },
      targetJob: {
        source: 'REPAIR_REQUEST',
        id: 'rr-sync-fail',
        reqId: 'rr-sync-fail',
        request_no: 'RR202612-0099',
        status: 'APPROVED',
        mc: 'MC-22',
        technicians: 'ช่างเดิม',
      },
      onRepairChanged,
    })

    try {
      await startInterruption(d)

      expect(onRepairChanged).toHaveBeenCalledWith(expect.objectContaining({
        type: 'update',
        woSyncAction: 'failed',
        error: expect.any(Error),
      }))
      expect(d.toast.warning).toHaveBeenCalledWith(
        expect.stringContaining('ซิงค์ใบสั่งงาน'),
        expect.stringContaining('ช่วยงานเครื่อง RR202612-0099')
      )
      expect(d.toast.info).not.toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('C-2: failed linked-WO sync marks the event as warning-handled so WorkOrders does not duplicate the toast', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-sync-c2', status: 'APPROVED', technician_name: 'ช่างเดิม, ช่าง1' },
    })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockReset()
      .mockRejectedValueOnce(new Error('linked WO down'))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const onRepairChanged = vi.fn()
    const liveRow = {
      id: 'rr-sync-c2',
      request_no: 'RR202612-C2',
      status: 'APPROVED',
      technician_name: 'ช่างเดิม',
      updated_at: 'R1',
    }
    const d = deps({
      interruptionTaskName: 'ช่วยงานเครื่อง RR202612-C2',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [liveRow],
      repairRequestApi: { get: vi.fn().mockResolvedValue(liveRow) },
      targetInfo: { reqId: 'rr-sync-c2', mc: 'MC-22' },
      targetJob: {
        source: 'REPAIR_REQUEST',
        id: 'rr-sync-c2',
        reqId: 'rr-sync-c2',
        request_no: 'RR202612-C2',
        status: 'APPROVED',
        mc: 'MC-22',
        technicians: 'ช่างเดิม',
      },
      onRepairChanged,
    })

    try {
      await startInterruption(d)

      const event = onRepairChanged.mock.calls.at(-1)[0]
      expect(event).toMatchObject({
        type: 'update',
        woSyncAction: 'failed',
        woSyncWarningHandled: true,
      })
      expect(shouldWarnLinkedRepairSyncFailure(event)).toBe(false)
      expect(shouldWarnLinkedRepairSyncFailure({ woSyncAction: 'failed', error: new Error('x') })).toBe(true)
      expect(d.toast.warning).toHaveBeenCalledTimes(1)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('C-2: still warns about failed linked-WO sync when lock commit is unavailable and handler returns early', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-sync-c2-lock', status: 'APPROVED', technician_name: 'ช่างเดิม, ช่าง1' },
    })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockReset()
      .mockRejectedValueOnce(new Error('linked WO down'))
    vi.mocked(commitTechnicianLocks)
      .mockResolvedValueOnce({ ok: false, unavailable: true })
      .mockResolvedValueOnce({ ok: false, unavailable: true })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const onRepairChanged = vi.fn()
    const liveRow = {
      id: 'rr-sync-c2-lock',
      request_no: 'RR202612-C2L',
      status: 'APPROVED',
      technician_name: 'ช่างเดิม',
      updated_at: 'R1',
    }
    const d = deps({
      interruptionTaskName: 'ช่วยงานเครื่อง RR202612-C2L',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [liveRow],
      repairRequestApi: { get: vi.fn().mockResolvedValue(liveRow) },
      targetInfo: { reqId: 'rr-sync-c2-lock', mc: 'MC-22' },
      targetJob: {
        source: 'REPAIR_REQUEST',
        id: 'rr-sync-c2-lock',
        reqId: 'rr-sync-c2-lock',
        request_no: 'RR202612-C2L',
        status: 'APPROVED',
        mc: 'MC-22',
        technicians: 'ช่างเดิม',
      },
      onRepairChanged,
    })

    try {
      await startInterruption(d)

      expect(d.toast.warning).toHaveBeenCalledWith(
        'เริ่มจับเวลางานแทรกแล้ว แต่ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ',
        expect.stringContaining('RR202612-C2L')
      )
      expect(d.toast.info).not.toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('start: CASes the approved-repair technician merge with the live version', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-approved', status: 'APPROVED', technician_name: 'ช่างเดิม, ช่าง1' },
    })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockReset().mockResolvedValue({ action: 'none' })
    const liveRow = {
      id: 'rr-approved',
      request_no: 'RR202612-0010',
      status: 'APPROVED',
      technician_name: 'ช่างเดิม',
      approved_by: 'หัวหน้ากะเดิม',
      approved_at: '2026-11-01T07:00:00.000Z',
      updated_at: 'R1',
    }
    const d = deps({
      interruptionTaskName: 'ช่วยงานเครื่อง RR202612-0010',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [liveRow],
      repairRequestApi: { get: vi.fn().mockResolvedValue(liveRow) },
      targetInfo: { reqId: 'rr-approved', mc: 'MC-22' },
      targetJob: {
        source: 'REPAIR_REQUEST',
        id: 'rr-approved',
        reqId: 'rr-approved',
        request_no: 'RR202612-0010',
        status: 'APPROVED',
        mc: 'MC-22',
        technicians: 'ช่างเดิม',
      },
    })

    await startInterruption(d)

    expect(repairModule.updateRepairRequest).toHaveBeenCalledWith(
      'rr-approved',
      expect.objectContaining({ technician_name: 'ช่างเดิม, ช่าง1' }),
      { skipNotification: true, expectedUpdatedAt: 'R1' }
    )
  })

  it('start: aborts and rolls the source back when the repair approve conflicts', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockClear()
    vi.mocked(repairModule.approveRepairRequest).mockRejectedValueOnce(
      Object.assign(new Error('ใบแจ้งซ่อมนี้ถูกดำเนินการโดยผู้ใช้อื่นแล้ว'), { code: 'RECORD_CONFLICT' })
    )
    const saveJob = vi.fn().mockResolvedValue({})
    const d = deps({
      saveJob,
      interruptionTaskName: 'ช่วยงาน PENDING RR',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [{ id: 'rr-pend', request_no: 'RR202612-0011', status: 'PENDING', technician_name: '' }],
      repairRequestApi: {
        get: vi.fn().mockResolvedValue({
          id: 'rr-pend',
          request_no: 'RR202612-0011',
          status: 'PENDING',
          technician_name: '',
          updated_at: 'R1',
        }),
      },
      targetInfo: { reqId: 'rr-pend', mc: 'MC-22' },
      targetJob: {
        source: 'REPAIR_REQUEST',
        id: 'rr-pend',
        reqId: 'rr-pend',
        request_no: 'RR202612-0011',
        status: 'PENDING',
        mc: 'MC-22',
      },
    })

    await startInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', expect.stringContaining('ผู้ใช้อื่น'))
    expect(repairModule.updateRepairRequest).not.toHaveBeenCalled()
    expect(repairModule.syncRepairWorkOrderRecord).not.toHaveBeenCalled()
  })

  it('start: aborts and rolls the source back when the repair technician merge conflicts', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockRejectedValueOnce(
      Object.assign(new Error('ใบแจ้งซ่อมนี้ถูกแก้ไขหรือลบโดยผู้ใช้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง'), {
        code: 'RECORD_CONFLICT',
      })
    )
    const saveJob = vi.fn().mockResolvedValue({})
    const liveRow = {
      id: 'rr-approved',
      request_no: 'RR202612-0010',
      status: 'APPROVED',
      technician_name: 'ช่างเดิม',
      approved_by: 'หัวหน้ากะเดิม',
      approved_at: '2026-11-01T07:00:00.000Z',
      updated_at: 'R1',
    }
    const d = deps({
      saveJob,
      interruptionTaskName: 'ช่วยงานเครื่อง RR202612-0010',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [liveRow],
      repairRequestApi: { get: vi.fn().mockResolvedValue(liveRow) },
      targetInfo: { reqId: 'rr-approved', mc: 'MC-22' },
      targetJob: {
        source: 'REPAIR_REQUEST',
        id: 'rr-approved',
        reqId: 'rr-approved',
        request_no: 'RR202612-0010',
        status: 'APPROVED',
        mc: 'MC-22',
        technicians: 'ช่างเดิม',
      },
    })

    await startInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', expect.stringContaining('ผู้ใช้อื่น'))
    expect(repairModule.approveRepairRequest).not.toHaveBeenCalled()
    expect(repairModule.syncRepairWorkOrderRecord).not.toHaveBeenCalled()
  })

  it('start: does not reopen a repair request that was completed after the snapshot', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(claimTechnicianLocks).mockClear()

    const snapshotReq = {
      id: 'rr-live-done',
      request_no: 'RR202612-0099',
      status: 'APPROVED',
      technician_name: 'ช่างเดิม',
      approved_by: 'หัวหน้ากะเดิม',
    }
    const d = deps({
      interruptionTaskName: 'ช่วยงาน RR202612-0099',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [snapshotReq],
      repairRequestApi: {
        get: vi.fn().mockResolvedValue({ ...snapshotReq, status: 'COMPLETED' }),
      },
      targetInfo: { reqId: 'rr-live-done', mc: 'MC-22' },
      targetJob: { source: 'REPAIR_REQUEST', id: 'rr-live-done', reqId: 'rr-live-done', status: 'APPROVED' },
    })

    await startInterruption(d)

    expect(repairModule.approveRepairRequest).not.toHaveBeenCalled()
    expect(repairModule.updateRepairRequest).not.toHaveBeenCalled()
    expect(claimTechnicianLocks).not.toHaveBeenCalled()
  })

  it('#9: awaits RepairRequest approve/update, rolls back source interruption job on RR failure, and syncs status_history + WO-RR on WAITING_TECH -> IN_PROGRESS', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockClear()

    // Case A: approveRepairRequest rejects -> must roll back source interruptionJob
    vi.mocked(repairModule.approveRepairRequest).mockRejectedValueOnce(new Error('rr approve failed'))
    const saveJobFail = vi.fn().mockResolvedValue({})
    const dFail = deps({
      saveJob: saveJobFail,
      interruptionTaskName: 'ช่วยงาน PENDING RR',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [{ id: 'rr-pend', request_no: 'RR202612-0011', status: 'PENDING', technician_name: '' }],
      targetInfo: {
        reqId: 'rr-pend',
        mc: 'MC-22',
      },
      targetJob: {
        source: 'REPAIR_REQUEST',
        id: 'rr-pend',
        reqId: 'rr-pend',
        request_no: 'RR202612-0011',
        status: 'PENDING',
        mc: 'MC-22',
      },
    })

    await startInterruption(dFail)
    expect(saveJobFail).toHaveBeenCalledTimes(2)
    expect(saveJobFail.mock.calls[1][0]).toEqual(dFail.interruptionJob)
    expect(dFail.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', 'rr approve failed')

    // Case B: WAITING_TECH -> IN_PROGRESS records status_history and calls syncRepairWorkOrderRecord({ createIfMissing: false })
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-wait', request_no: 'RR202612-0012', status: 'IN_PROGRESS', technician_name: 'ช่าง1' },
    })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockResolvedValueOnce({ action: 'updated', workOrder: { id: 'wo-rr-12' } })
    const onRepairChanged = vi.fn()
    const dWait = deps({
      interruptionTaskName: 'ช่วยงาน WAITING RR',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [{
        id: 'rr-wait',
        request_no: 'RR202612-0012',
        status: 'WAITING_TECH',
        technician_name: '',
        problem_description: 'เข็มหัก',
      }],
      onRepairChanged,
      targetInfo: {
        reqId: 'rr-wait',
        mc: 'MC-23',
      },
      targetJob: {
        source: 'REPAIR_REQUEST',
        id: 'rr-wait',
        reqId: 'rr-wait',
        request_no: 'RR202612-0012',
        status: 'WAITING_TECH',
        mc: 'MC-23',
        technicians: '',
      },
    })

    await startInterruption(dWait)
    expect(repairModule.updateRepairRequest).toHaveBeenCalledWith(
      'rr-wait',
      expect.objectContaining({
        status: 'IN_PROGRESS',
        technician_name: 'ช่าง1',
        problem_description: expect.stringContaining('IN_PROGRESS'),
      }),
      { skipNotification: true }
    )
    expect(repairModule.syncRepairWorkOrderRecord).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'rr-wait' }),
      expect.objectContaining({ createIfMissing: false })
    )
  })

  it('NR-2: preserves Model A <!--PROD:...--> metadata when startInterruption/stopInterruption encode status_history on raw repairRequests', async () => {
    vi.clearAllMocks()
    const rawModelAReq = {
      id: 'rr-raw-1',
      request_no: 'RR202612-0099',
      status: 'WAITING_TECH',
      technician_name: '',
      // Note: Design, KI, roll_no, repair_type, problem_cause live ONLY inside problem_description (no top-level columns)
      problem_description: '<!--PROD:{"Design":"D-900","KI":"K-88","roll_no":"R-12","priority":"ด่วน","repair_type":"EASY","problem_cause":"เครื่องจักร"}-->\nเข็มหัก',
    }
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { ...rawModelAReq, status: 'IN_PROGRESS', technician_name: 'ช่าง1' },
    })

    const dStart = deps({
      interruptionTaskName: 'ช่วยงาน Model A',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [rawModelAReq],
      targetInfo: { reqId: 'rr-raw-1', mc: 'MC-30' },
      targetJob: { source: 'REPAIR_REQUEST', id: 'rr-raw-1', reqId: 'rr-raw-1', request_no: 'RR202612-0099', status: 'WAITING_TECH', mc: 'MC-30', technicians: '' },
    })

    await startInterruption(dStart)
    const startPatch = vi.mocked(repairModule.updateRepairRequest).mock.calls[0][1]
    expect(startPatch.problem_description).toContain('"Design":"D-900"')
    expect(startPatch.problem_description).toContain('"KI":"K-88"')
    expect(startPatch.problem_description).toContain('"roll_no":"R-12"')
    expect(startPatch.problem_description).toContain('"repair_type":"EASY"')
    expect(startPatch.problem_description).toContain('"problem_cause":"เครื่องจักร"')

    // Now test releaseInterruptionTargets inside stopInterruption (APPROVED -> WAITING_TECH)
    vi.clearAllMocks()
    const rawApprovedReq = {
      id: 'rr-raw-2',
      request_no: 'RR202612-0100',
      status: 'APPROVED',
      technician_name: 'ช่าง1',
      problem_description: '<!--PROD:{"Design":"D-777","KI":"K-55","roll_no":"R-9","priority":"ด่วน","repair_type":"EASY","problem_cause":"คน"}-->\nด้ายขาด',
    }
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { ...rawApprovedReq, status: 'WAITING_TECH', technician_name: '' },
    })
    const { stopInterruption } = await import('./workOrderInterruptionHandlers.js')
    const intJob = {
      id: 'wo-src',
      Job_ID: 'JOB-SRC',
      MC: 'MC-01',
      Status: 'WAITING_TECH',
      Technicians: '',
      Interruption_Logs: [
        {
          id: 'int-1',
          task_name: '[งานแทรก] MC-31: ด้ายขาด',
          start_time: '2026-12-07T08:00:00Z',
          end_time: null,
          pulled_techs: ['ช่าง1'],
          target_req_id: 'rr-raw-2',
        },
      ],
    }
    await stopInterruption({
      interruptionJob: intJob,
      logId: 'int-1',
      allJobs: [intJob],
      repairRequests: [rawApprovedReq],
      saveJob: vi.fn(async (j) => j),
      setInterruptionJob: vi.fn(),
      user: { full_name: 'Tech' },
      toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
    })
    const stopPatch = vi.mocked(repairModule.updateRepairRequest).mock.calls[0][1]
    expect(stopPatch.problem_description).toContain('"Design":"D-777"')
    expect(stopPatch.problem_description).toContain('"repair_type":"EASY"')
    expect(stopPatch.problem_description).toContain('"problem_cause":"คน"')
  })

  it('NR-4: rolls back updatedTargetJob when approveRepairRequest fails in startInterruption', async () => {
    vi.clearAllMocks()
    vi.mocked(repairModule.approveRepairRequest).mockRejectedValueOnce(new Error('rr deleted concurrently'))
    const targetWo = {
      id: 'wo-rr-11',
      WO_ID: 'WO-RR202612-0011',
      Status: 'PENDING',
      MC: 'MC-22',
      Technicians: '',
    }
    const saveJobSpy = vi.fn(async (j) => j)
    const dFailBoth = deps({
      interruptionTaskName: '[งานแทรก] MC-22: ใบงาน WO-RR202612-0011',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      allJobs: [
        {
          id: 'wo-1',
          Job_ID: 'JOB-1',
          MC: 'MC-01',
          Status: 'IN_PROGRESS',
          Technicians: 'ช่าง1, ช่าง2',
          Interruption_Logs: [],
        },
        targetWo,
      ],
      repairRequests: [{ id: 'rr-pend', request_no: 'RR202612-0011', status: 'PENDING', mc: 'MC-22' }],
      saveJob: saveJobSpy,
      targetInfo: { reqId: 'rr-pend', mc: 'MC-22' },
      targetJob: targetWo,
    })

    await startInterruption(dFailBoth)

    // Save 1: updatedJob, Save 2: updatedTargetJob, Rollbacks: saveJob(targetJob) & saveJob(interruptionJob)
    expect(saveJobSpy).toHaveBeenCalledTimes(4)
    const savedIdsAndTechs = saveJobSpy.mock.calls.slice(2).map(([j]) => ({ id: j.id, Technicians: j.Technicians, Status: j.Status }))
    expect(savedIdsAndTechs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'wo-rr-11', Technicians: '', Status: 'PENDING' }),
        expect.objectContaining({ id: 'job-1', Technicians: 'ช่าง1, ช่าง2, ช่าง3' }),
      ])
    )
    expect(repairModule.syncWorkOrderToRepairRequest).not.toHaveBeenCalled()
    expect(dFailBoth.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', 'rr deleted concurrently')
  })

  it('start: reads the live source job so concurrent technician assignments are preserved', async () => {
    const staleJob = {
      ...job,
      id: 'job-live-start',
      Job_ID: 'JOB-LIVE-START',
      Technicians: 'ช่าง1, ช่าง2',
      Interruption_Logs: [],
    }
    const liveJob = {
      ...staleJob,
      Technicians: 'ช่าง1, ช่าง2, ช่าง4',
      Status: 'WAITING_PARTS',
      Interruption_Logs: [{ id: 'INT-CONCURRENT', task_name: 'งานเดิม', is_active: false, duration_minutes: 5 }],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }
    const d = deps({
      interruptionJob: staleJob,
      interruptionTaskName: 'งานแทรกใหม่',
      setInterruptionTaskName: vi.fn(),
      workOrderApi,
    })

    await startInterruption({ ...d, taskName: 'งานแทรกใหม่', selectedTechs: ['ช่าง1'] })

    expect(workOrderApi.get).toHaveBeenCalledWith('job-live-start')
    expect(d.saveJob).toHaveBeenCalledTimes(1)
    const saved = d.saveJob.mock.calls[0][0]
    expect(saved.Technicians).toBe('ช่าง2, ช่าง4')
    expect(saved.Status).toBe('WAITING_PARTS')
    expect(saved.Interruption_Logs.map((log) => log.id)).toEqual(['INT-CONCURRENT', expect.any(String)])
    expect(saved.Interruption_Logs[0].duration_minutes).toBe(5)
    expect(saved.Interruption_Logs[1].pulled_techs).toEqual(['ช่าง1'])
  })

  it('start: falls back to the render snapshot when the live source read fails', async () => {
    const workOrderApi = { get: vi.fn().mockRejectedValue(new Error('offline')) }
    const d = deps({
      interruptionTaskName: 'งานแทรกใหม่',
      setInterruptionTaskName: vi.fn(),
      workOrderApi,
    })

    await startInterruption({ ...d, taskName: 'งานแทรกใหม่', selectedTechs: ['ช่าง1'] })

    const saved = d.saveJob.mock.calls[0][0]
    expect(saved.Technicians).toBe('ช่าง2, ช่าง3')
    expect(saved.Interruption_Logs).toHaveLength(1)
  })

  it('stop: reads the live source job so a concurrent assignment and another stopped log are preserved', async () => {
    const activeA = {
      id: 'INT-A',
      task_name: 'งานแทรก A',
      pulled_techs: ['ช่าง1'],
      technicians: ['ช่าง1'],
      start_time: new Date(Date.now() - 60000).toISOString(),
      end_time: null,
      is_active: true,
    }
    const activeB = {
      id: 'INT-B',
      task_name: 'งานแทรก B',
      pulled_techs: ['ช่าง9'],
      technicians: ['ช่าง9'],
      start_time: new Date(Date.now() - 120000).toISOString(),
      end_time: null,
      is_active: true,
    }
    const staleJob = {
      ...job,
      id: 'job-live-stop',
      Job_ID: 'JOB-LIVE-STOP',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่าง2',
      Interruption_Logs: [activeA, activeB],
    }
    const liveJob = {
      ...staleJob,
      Status: 'WAITING_TECH',
      Technicians: 'ช่าง4',
      Interruption_Logs: [
        activeA,
        { ...activeB, is_active: false, end_time: new Date().toISOString(), duration_minutes: 7 },
      ],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }
    const d = deps({ interruptionJob: staleJob, workOrderApi })

    await stopInterruption({ ...d, logId: 'INT-A', returnTechsToJob: true })

    expect(workOrderApi.get).toHaveBeenCalledWith('job-live-stop')
    const saved = d.saveJob.mock.calls[0][0]
    expect(saved.Technicians).toBe('ช่าง4, ช่าง1')
    expect(saved.Status).toBe('IN_PROGRESS')
    expect(saved.Interruption_Logs[0].is_active).toBe(false)
    expect(saved.Interruption_Logs[1].is_active).toBe(false)
    expect(saved.Interruption_Logs[1].duration_minutes).toBe(7)
  })

  it('start: reads the live target WorkOrder so concurrent technician/status edits are preserved', async () => {
    const staleTarget = {
      id: 'wo-target-live',
      Job_ID: 'JOB-TARGET-LIVE',
      MC: 'MC-05',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่าง4',
    }
    const liveTarget = {
      ...staleTarget,
      Status: 'WAITING_PARTS',
      Technicians: 'ช่าง4, ช่าง7',
    }
    const workOrderApi = {
      get: vi.fn((id) => {
        if (id === 'wo-target-live') return liveTarget
        if (id === 'job-1') return job
        return null
      }),
    }
    const d = deps({
      interruptionTaskName: 'ไปช่วยเครื่อง MC-05',
      setInterruptionTaskName: vi.fn(),
      workOrderApi,
    })

    await startInterruption({
      ...d,
      taskName: 'ไปช่วยเครื่อง MC-05',
      selectedTechs: ['ช่าง1'],
      targetJob: staleTarget,
    })

    expect(workOrderApi.get).toHaveBeenCalledWith('wo-target-live')
    expect(d.saveJob).toHaveBeenCalledTimes(2)
    const savedTarget = d.saveJob.mock.calls[1][0]
    expect(savedTarget.id).toBe('wo-target-live')
    expect(savedTarget.Technicians).toBe('ช่าง4, ช่าง7, ช่าง1')
    expect(savedTarget.Status).toBe('WAITING_PARTS')
  })

  it('start: does not overwrite a target WorkOrder that finished concurrently with the live read', async () => {
    const staleTarget = {
      id: 'wo-target-finished',
      Job_ID: 'JOB-TARGET-FINISHED',
      MC: 'MC-06',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่าง4',
    }
    const liveTarget = {
      ...staleTarget,
      Status: 'COMPLETED',
      EndTimestamp: '2026-12-08T09:00:00.000Z',
      Technicians: 'ช่าง4',
    }
    const workOrderApi = {
      get: vi.fn((id) => {
        if (id === 'wo-target-finished') return liveTarget
        if (id === 'job-1') return job
        return null
      }),
    }
    const d = deps({
      interruptionTaskName: 'ไปช่วยเครื่อง MC-06',
      setInterruptionTaskName: vi.fn(),
      workOrderApi,
    })

    await startInterruption({
      ...d,
      taskName: 'ไปช่วยเครื่อง MC-06',
      selectedTechs: ['ช่าง1'],
      targetJob: staleTarget,
    })

    expect(workOrderApi.get).toHaveBeenCalledWith('wo-target-finished')
    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.saveJob.mock.calls[0][0].id).toBe('job-1')
    expect(d.toast.info).toHaveBeenCalled()
  })

  it('stop: reads the live target WorkOrder so concurrent target technician/status edits are preserved', async () => {
    const active = {
      id: 'INT-TARGET-LIVE',
      task_name: 'ไปช่วยเครื่อง MC-07',
      pulled_techs: ['ช่าง1'],
      technicians: ['ช่าง1'],
      target_job_id: 'wo-target-stop',
      start_time: new Date(Date.now() - 60000).toISOString(),
      is_active: true,
    }
    const staleTarget = {
      id: 'wo-target-stop',
      Job_ID: 'JOB-TARGET-STOP',
      MC: 'MC-07',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่าง1',
    }
    const liveTarget = {
      ...staleTarget,
      Status: 'WAITING_PARTS',
      Technicians: 'ช่าง1, ช่าง5',
    }
    const sourceJob = {
      ...job,
      Status: 'IN_PROGRESS',
      Technicians: 'ช่าง2, ช่าง3',
      Interruption_Logs: [active],
    }
    const workOrderApi = {
      get: vi.fn((id) => {
        if (id === 'wo-target-stop') return liveTarget
        if (id === 'job-1') return sourceJob
        return null
      }),
    }
    const d = deps({ interruptionJob: sourceJob, allJobs: [sourceJob, staleTarget], workOrderApi })

    await stopInterruption({ ...d, logId: 'INT-TARGET-LIVE', returnTechsToJob: true })

    expect(workOrderApi.get).toHaveBeenCalledWith('wo-target-stop')
    expect(d.saveJob).toHaveBeenCalledTimes(2)
    // The target is released before the source is saved.
    const savedTarget = d.saveJob.mock.calls[0][0]
    expect(savedTarget.id).toBe('wo-target-stop')
    expect(savedTarget.Technicians).toBe('ช่าง5')
    expect(savedTarget.Status).toBe('WAITING_PARTS')
  })

  it('stop: does not overwrite a target WorkOrder that is finished in the live row', async () => {
    const active = {
      id: 'INT-TARGET-DONE',
      task_name: 'ไปช่วยเครื่อง MC-08',
      pulled_techs: ['ช่าง1'],
      technicians: ['ช่าง1'],
      target_job_id: 'wo-target-done',
      start_time: new Date(Date.now() - 60000).toISOString(),
      is_active: true,
    }
    const staleTarget = {
      id: 'wo-target-done',
      Job_ID: 'JOB-TARGET-DONE',
      MC: 'MC-08',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่าง1',
    }
    const liveTarget = {
      ...staleTarget,
      Status: 'CANCELLED',
      Technicians: 'ช่าง1',
    }
    const sourceJob = {
      ...job,
      Status: 'WAITING_TECH',
      Technicians: '',
      Interruption_Logs: [active],
    }
    const workOrderApi = {
      get: vi.fn((id) => {
        if (id === 'wo-target-done') return liveTarget
        if (id === 'job-1') return sourceJob
        return null
      }),
    }
    const d = deps({ interruptionJob: sourceJob, allJobs: [sourceJob, staleTarget], workOrderApi })

    await stopInterruption({ ...d, logId: 'INT-TARGET-DONE', returnTechsToJob: true })

    expect(workOrderApi.get).toHaveBeenCalledWith('wo-target-done')
    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.saveJob.mock.calls[0][0].id).toBe('job-1')
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('stop: falls back to the snapshot target when the live target read throws', async () => {
    const active = {
      id: 'INT-TARGET-FALLBACK',
      task_name: 'ไปช่วยเครื่อง MC-09',
      pulled_techs: ['ช่าง1'],
      technicians: ['ช่าง1'],
      target_job_id: 'wo-target-fallback',
      start_time: new Date(Date.now() - 60000).toISOString(),
      is_active: true,
    }
    const snapshotTarget = {
      id: 'wo-target-fallback',
      Job_ID: 'JOB-TARGET-FALLBACK',
      MC: 'MC-09',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่าง1',
    }
    const sourceJob = {
      ...job,
      Status: 'WAITING_TECH',
      Technicians: '',
      Interruption_Logs: [active],
    }
    const workOrderApi = {
      get: vi.fn((id) => {
        if (id === 'wo-target-fallback') return Promise.reject(new Error('offline'))
        if (id === 'job-1') return sourceJob
        return null
      }),
    }
    const d = deps({ interruptionJob: sourceJob, allJobs: [sourceJob, snapshotTarget], workOrderApi })

    await stopInterruption({ ...d, logId: 'INT-TARGET-FALLBACK', returnTechsToJob: true })

    expect(d.saveJob).toHaveBeenCalledTimes(2)
    // The target is released before the source is saved.
    const savedTarget = d.saveJob.mock.calls[0][0]
    expect(savedTarget.id).toBe('wo-target-fallback')
    expect(savedTarget.Technicians).toBe('')
    expect(savedTarget.Status).toBe('WAITING_TECH')
  })

  it('stop: skips a target that was deleted instead of resurrecting the snapshot', async () => {
    const active = {
      id: 'INT-TARGET-DELETED',
      task_name: 'ไปช่วยเครื่อง MC-10',
      pulled_techs: ['ช่าง1'],
      target_job_id: 'wo-target-deleted',
      start_time: new Date(Date.now() - 60000).toISOString(),
      is_active: true,
    }
    const snapshotTarget = { id: 'wo-target-deleted', Status: 'IN_PROGRESS', Technicians: 'ช่าง1' }
    const sourceJob = { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] }
    const missing = Object.assign(new Error('missing'), { code: 'PGRST116' })
    const workOrderApi = {
      get: vi.fn((id) => {
        if (id === 'wo-target-deleted') return Promise.reject(missing)
        if (id === 'job-1') return sourceJob
        return null
      }),
    }
    const d = deps({ interruptionJob: sourceJob, allJobs: [sourceJob, snapshotTarget], workOrderApi })

    await stopInterruption({ ...d, logId: 'INT-TARGET-DELETED', returnTechsToJob: true })

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.saveJob.mock.calls[0][0].id).toBe('job-1')
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('stop: does not throw and skips restoration when the repair release throws RECORD_CONFLICT', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockRejectedValueOnce(
      Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'RECORD_CONFLICT' })
    )
    const active = {
      id: 'INT-RR-CONF',
      task_name: 'ซ่อม RR-9',
      is_active: true,
      pulled_techs: ['ช่าง1'],
      target_req_id: 'rr-9',
      start_time: '2026-11-01T08:00:00.000Z',
    }
    const d = deps({
      interruptionJob: { ...job, Technicians: '', Status: 'WAITING_TECH', Interruption_Logs: [active] },
      repairRequests: [{ id: 'rr-9', request_no: 'RR202612-0009', status: 'APPROVED', technician_name: 'ช่าง1' }],
    })

    await stopInterruption({ ...d, logId: 'INT-RR-CONF', returnTechsToJob: true })

    const saved = d.saveJob.mock.calls[0][0]
    expect(saved.Technicians).toBe('')
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('stop: does not restore pulled technicians when the target WorkOrder release is skipped (no double assignment)', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // target (released first)
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })                            // source
    const workOrderApi = { get: vi.fn().mockImplementation(async (id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    const saved = d.saveJob.mock.calls[1][0]
    expect(saved.Technicians).toBe('')
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('stop: releases the target first then restores technicians on a successful release', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' }) // target (released first)
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })   // source
    const workOrderApi = { get: vi.fn().mockImplementation(async (id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    const targetSave = saveJob.mock.calls[0]
    expect(targetSave[1]).toEqual({ expectedUpdatedAt: 'T1V' })
    expect(targetSave[0].Technicians).toBe('')
    const sourceSave = saveJob.mock.calls[1]
    expect(sourceSave[0].Technicians).toBe('ช่างA')
    expect(sourceSave[0].Status).toBe('IN_PROGRESS')
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('stop: does not throw when the target WorkOrder save fails with a non-conflict error', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(new Error('network down'))                 // target (non-conflict, never throws)
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })            // source
    const workOrderApi = { get: vi.fn().mockImplementation(async (id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'บันทึกงานเป้าหมายไม่สำเร็จ',
      'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่'
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('delete: warns and omits the return claim when the target release fails with a non-conflict error', async () => {
    const live = {
      id: 'J1', updated_at: 'U1',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(new Error('network down'))        // target release (non-conflict, first)
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })    // delete source (skipped restore)
    const workOrderApi = { get: vi.fn().mockImplementation(async (id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await deleteInterruption({ ...d, logId: 'I1' })

    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'บันทึกงานเป้าหมายไม่สำเร็จ',
      'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่'
    )
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.success.mock.calls[0][1]).not.toContain('คืนช่าง')
  })

  it('stop: releases the target first on the pool path (returnTechsToJob false) with a CAS-guarded target save', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' })   // target released first
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })      // source saved after
    const workOrderApi = { get: vi.fn().mockImplementation(async (id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: false })

    expect(d.saveJob).toHaveBeenCalledTimes(2)
    // Target released first, CAS-guarded against the freshly-read target version.
    expect(d.saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'T1V' })
    expect(d.saveJob.mock.calls[0][0].Technicians).toBe('')
    // Source saved after, no restore on the pool path, CAS against the live version.
    expect(d.saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(d.saveJob.mock.calls[1][0].Technicians).toBe('')
    expect(d.saveJob.mock.calls[1][0].Interruption_Logs[0].returned_to_pool).toBe(true)
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('stop: warns, keeps returned_to_pool false, and omits the pool-return claim when the pool-path release is skipped', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // target release (first)
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })      // source saved after
    const workOrderApi = { get: vi.fn().mockImplementation(async (id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: false })

    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
    // The skipped release means the entry must not claim returned_to_pool.
    expect(d.saveJob.mock.calls[1][0].Interruption_Logs[0].returned_to_pool).toBe(false)
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('stop: on a source conflict after a successful release, re-reads the source and retries once without compensating', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const relive = {
      ...live,
      updated_at: 'U3',
      Interruption_Logs: JSON.stringify([
        { id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z' },
        { id: 'I9', is_active: false },
      ]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' })                     // target release (first)
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // source save #1
      .mockResolvedValueOnce({ ...relive, updated_at: 'U4' })                     // source save #2 (retry)
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = {
      get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))),
    }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    // Release (1) + failed source save (2) + retried source save (3); no compensation.
    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'U3' })
    // The retried source restores the pulled techs (the release succeeded).
    expect(saveJob.mock.calls[2][0].Technicians).toBe('ช่างA')
    expect(saveJob.mock.calls[2][0].Status).toBe('IN_PROGRESS')
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('stop: on a double source conflict after a successful release, compensates the target and shows the conflict message', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const relive = {
      ...live,
      updated_at: 'U3',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' })                     // target release (first)
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // source save #1
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // source save #2
      .mockResolvedValueOnce({})                                                   // compensation
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = {
      get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))),
    }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    // Release (1) + failed source save (2) + failed retry (3) + compensation (4).
    expect(saveJob).toHaveBeenCalledTimes(4)
    expect(saveJob.mock.calls[3][0]).toMatchObject({ id: 'T1', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[3][1]).toEqual({ expectedUpdatedAt: 'T2' })
    expect(d.toast.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('stop: maps a double source conflict whose probe shows the row is gone to the deleted-row warning and clears the job', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const relive = { ...live, updated_at: 'U3' }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const missingRow = () => Object.assign(
      new Error('JSON object requested, multiple (or no) rows returned'),
      { code: 'PGRST116' }
    )
    const conflict = () => Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' }) // target release (first)
      .mockRejectedValueOnce(conflict())                      // source save #1
      .mockRejectedValueOnce(conflict())                      // source save #2 (retry)
      .mockResolvedValueOnce({})                              // compensation
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = {
      get: vi.fn((id) => {
        if (id === 'T1') return Promise.resolve(target)
        return sourceReads.length > 0 ? sourceReads.shift() : Promise.reject(missingRow())
      }),
    }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(4)
    expect(d.toast.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).toHaveBeenCalledWith(null)
  })

  it('stop: does not retry from a stale snapshot when the post-conflict re-read returns no version', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const freshNoVersion = {
      id: 'J1', Status: 'IN_PROGRESS', Technicians: 'ช่างB',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' })                     // target release (first)
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // source save #1
      .mockResolvedValueOnce({})                                                   // compensation
    const sourceReads = [Promise.resolve(live), Promise.resolve(freshNoVersion)]
    const workOrderApi = {
      get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))),
    }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    // Release (1) + failed source save (2): the re-read carries no version, so
    // there is no absolute-version source retry — compensation (3) instead.
    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(saveJob.mock.calls[2][0]).toMatchObject({ id: 'T1', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'T2' })
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  // 2026-12-11c final fix wave (follow-up): the failed re-read compensation has
  // the same partial-release double-assign shape. A dual target with the WO
  // released but the repair release skipped must NOT be compensated here — the
  // repair leg still holds the techs. Warn with the reason and throw the conflict.
  it('stop: a skipped repair release on the failed re-read branch warns and does not compensate', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockRejectedValueOnce(new Error('network down'))

    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const freshNoVersion = {
      id: 'J1', Status: 'IN_PROGRESS', Technicians: 'ช่างB',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'W1' })                                     // WO release (first)
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))  // source save #1
    const sourceReads = [Promise.resolve(live), Promise.resolve(freshNoVersion)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({
      interruptionJob: { id: 'J1', Interruption_Logs: [] },
      saveJob,
      workOrderApi,
      allJobs: [target],
      repairRequests: [{ id: 'rr-both', request_no: 'RR-BOTH', status: 'APPROVED', technician_name: 'ช่างA' }],
    })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    // WO release (1) + failed source save (2); no compensation save follows.
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(d.toast.warning).toHaveBeenCalledWith('บันทึกงานเป้าหมายไม่สำเร็จ', 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่')
    expect(d.toast.warning).not.toHaveBeenCalledWith('คืนช่างกลับงานเป้าหมายไม่สำเร็จ', expect.any(String))
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
  })

  // Stop guard (2026-12-11b Task 5): stopping a named logId that no longer
  // exists in the live logs must NOT perform a no-op full-row save or claim
  // success — it reports the entry is gone and writes nothing, before any
  // target release or source save.
  it('stop: a stale logId absent from the live logs shows not-found and saves nothing', async () => {
    const otherActive = {
      id: 'I-other',
      is_active: true,
      end_time: null,
      pulled_techs: ['ช่างA'],
      target_job_id: 'T-other',
      start_time: '2026-11-01T08:00:00.000Z',
    }
    const d = deps({
      interruptionJob: { ...job, Technicians: 'ช่าง2, ช่าง3', Interruption_Logs: [otherActive] },
      allJobs: [{ id: 'T-other', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }],
    })

    await stopInterruption({ ...d, logId: 'I-stale', returnTechsToJob: true })

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).toHaveBeenCalledWith(expect.objectContaining({ id: job.id }))
    expect(d.toast.info).toHaveBeenCalledWith('ไม่พบรายการงานแทรก', 'รายการนี้อาจถูกลบไปแล้ว')
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).not.toHaveBeenCalled()
  })

  // Dual-target release (2026-12-11b Task 5): an interruption started against
  // BOTH a work-order target and a repair target must release both when it is
  // stopped. The old `!targetJobId` gate silently skipped the repair release.
  it('stop: releases BOTH the target WorkOrder and the repair request when an entry carries both target ids', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-both', request_no: 'RR-BOTH', status: 'WAITING_TECH', technician_name: '' },
    })
    const active = {
      id: 'INT-BOTH',
      task_name: 'ช่วยทั้งใบงานและใบแจ้งซ่อม',
      is_active: true,
      end_time: null,
      pulled_techs: ['ช่าง1'],
      technicians: ['ช่าง1'],
      target_job_id: 'wo-both',
      target_req_id: 'rr-both',
      start_time: '2026-11-01T08:00:00.000Z',
    }
    const woTarget = { id: 'wo-both', Job_ID: 'JOB-BOTH-9', Status: 'IN_PROGRESS', Technicians: 'ช่าง1' }
    const sourceJob = {
      ...job,
      Technicians: 'ช่าง2, ช่าง3',
      Status: 'IN_PROGRESS',
      Interruption_Logs: [active],
    }
    const onRepairChanged = vi.fn()
    const d = deps({
      interruptionJob: sourceJob,
      allJobs: [sourceJob, woTarget],
      repairRequests: [{ id: 'rr-both', request_no: 'RR-BOTH', status: 'APPROVED', technician_name: 'ช่าง1' }],
      onRepairChanged,
    })

    await stopInterruption({ ...d, logId: 'INT-BOTH', returnTechsToJob: true })

    // The repair release now runs even though a work-order target is also present.
    expect(repairModule.updateRepairRequest).toHaveBeenCalledWith(
      'rr-both',
      expect.objectContaining({ status: 'WAITING_TECH', technician_name: '' }),
      expect.any(Object)
    )
    expect(onRepairChanged).toHaveBeenCalledWith(expect.objectContaining({ type: 'update' }))

    // saveJob: [0] = the WO target released, [1] = the source saved once with
    // its technicians restored (single restore, not one per target kind).
    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(d.saveJob.mock.calls[0][0].id).toBe('wo-both')
    expect(d.saveJob.mock.calls[0][0].Technicians).toBe('')
    expect(d.saveJob.mock.calls[1][0].id).toBe('job-1')
    expect(d.saveJob.mock.calls[1][0].Technicians).toBe('ช่าง2, ช่าง3, ช่าง1')
    expect(d.toast.success).toHaveBeenCalled()
  })

  // Dual-target compensation version (2026-12-11b final review regression): the
  // WO branch captures `targetReleasedVersion = savedTarget.updated_at` and
  // `targetSnapshot = targetWo`; the repair branch must NOT overwrite that
  // version, or a double source conflict would CAS-guard the WO compensation
  // against the repair row's version (never matches) and strand the WO techs.
  it('stop: on a dual-target double source conflict, compensation CAS-guards the WO snapshot with the WO version', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-both', request_no: 'RR-BOTH', status: 'WAITING_TECH', technician_name: '', updated_at: 'R1' },
    })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockClear()
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockResolvedValue({ action: 'none' })
    vi.mocked(repairModule.syncWorkOrderToRepairRequest).mockClear()
    vi.mocked(repairModule.syncWorkOrderToRepairRequest).mockResolvedValue(undefined)

    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const relive = {
      ...live,
      updated_at: 'U3',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'W1' })                                      // WO release (first)
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))   // source save #1
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))   // source save #2
      .mockResolvedValueOnce({})                                                                   // compensation
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = {
      get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))),
    }
    const d = deps({
      interruptionJob: { id: 'J1', Interruption_Logs: [] },
      saveJob,
      workOrderApi,
      allJobs: [target],
      repairRequests: [{ id: 'rr-both', request_no: 'RR-BOTH', status: 'APPROVED', technician_name: 'ช่างA' }],
    })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    // WO release (1) + source #1 (2) + source #2 retry (3) + compensation (4).
    expect(saveJob).toHaveBeenCalledTimes(4)
    // Compensation must CAS against the WO version the WO branch captured, not
    // the repair row's version, and must re-add the WO technicians.
    expect(saveJob.mock.calls[3][0]).toMatchObject({ id: 'T1', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[3][1]).toEqual({ expectedUpdatedAt: 'W1' })
    expect(d.toast.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  // Keep the no-logId legacy path working (regression guard): a single active
  // entry with no logId resolves a legacy target so stoppedEntry is non-null;
  // the stale-stop guard must NOT fire and must let the normal stop run.
  it('stop: keeps the no-logId legacy path stopping its single active interruption', async () => {
    const active = {
      id: 'INT-LEGACY',
      task_name: 'งานเดิม',
      is_active: true,
      end_time: null,
      pulled_techs: ['ช่าง1'],
      technicians: ['ช่าง1'],
      start_time: '2026-11-01T08:00:00.000Z',
    }
    const sourceJob = { ...job, Technicians: 'ช่าง2, ช่าง3', Status: 'IN_PROGRESS', Interruption_Logs: [active] }
    const d = deps({ interruptionJob: sourceJob })

    await stopInterruption({ ...d, returnTechsToJob: true })

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.saveJob.mock.calls[0][0].Interruption_Logs[0].is_active).toBe(false)
    expect(d.toast.info).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalled()
  })

  // Retry entry re-validation (2026-12-11b final review, corrected by
  // 2026-12-11c A2 and Round 5 BUG-056): when the target was already released
  // and the first source save conflicted, the retry must NOT blindly rewrite the
  // fresh row. A concurrent winner that already stopped or deleted the named
  // entry settled the SOURCE-side accounting — report and abort with no source
  // save. BUG-056: the winner also settled where the pulled technicians live
  // (source, pool or transfer), so compensating the pre-release target snapshot
  // is skipped regardless of the winner's tech placement.
  it('stop: on a source conflict after a release, retry skips target compensation when the named entry was already stopped by a concurrent winner (pool outcome)', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const relive = {
      ...live,
      updated_at: 'U3',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: false, end_time: '2026-11-01T10:00:00.000Z', duration_minutes: 120, pulled_techs: ['ช่างA'], target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z', returned_to_pool: true }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' })                                     // target release (first)
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))  // source save #1
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    // Release (1) + failed source save (2); no compensation re-add because the
    // concurrent winner already stopped the entry to the pool.
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(d.toast.info).toHaveBeenCalledWith('งานแทรกนี้ถูกหยุดหรือถูกลบไปแล้ว', 'ไม่ต้องบันทึกซ้ำ')
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
  })

  it('stop: on a source conflict on the no-logId legacy path, retry aborts when the fresh row now holds a different single active entry', async () => {
    const original = {
      task_name: 'งานเดิม',
      is_active: true,
      end_time: null,
      pulled_techs: ['ช่างA'],
      target_job_id: 'T1',
      start_time: '2026-11-01T08:00:00.000Z',
    }
    const different = {
      task_name: 'งานใหม่',
      is_active: true,
      end_time: null,
      pulled_techs: ['ช่างB'],
      target_job_id: 'T2',
      start_time: '2026-11-01T09:00:00.000Z',
    }
    const live = { id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: JSON.stringify([original]) }
    const relive = { id: 'J1', updated_at: 'U3', Status: 'WAITING_TECH', Technicians: 'ช่างB', Interruption_Logs: JSON.stringify([different]) }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' })                                     // target release (first)
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))  // source save #1
      .mockResolvedValueOnce({ ...target, updated_at: 'T3' })                                     // target compensation
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({ interruptionJob: { ...job, id: 'J1', Interruption_Logs: [original] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, returnTechsToJob: true })

    // Release (1) + failed source save (2) + compensation (3): the release won,
    // so the pulled techs are re-added to the WO snapshot before the abort.
    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[2][0]).toMatchObject({ id: 'T1', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'T2' })
    expect(d.toast.info).toHaveBeenCalledWith('งานแทรกนี้ถูกหยุดหรือถูกลบไปแล้ว', 'ไม่ต้องบันทึกซ้ำ')
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
  })

  // 2026-12-11c A2 + Task 4: when the compensation itself fails on the legacy
  // different-active-entry branch, the specific warning surfaces, the info
  // toast stays the outcome, and the handler does not throw (no error toast,
  // no rollback writes). A named entry already stopped is skipped (BUG-056).
  it('stop: on the legacy different-active-entry retry branch, a failed compensation warns but keeps the info outcome without throwing', async () => {
    const original = {
      task_name: 'งานเดิม', is_active: true, end_time: null,
      pulled_techs: ['ช่างA'], target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z',
    }
    const different = {
      task_name: 'งานใหม่', is_active: true, end_time: null,
      pulled_techs: ['ช่างB'], target_job_id: 'T2', start_time: '2026-11-01T09:00:00.000Z',
    }
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([original]),
    }
    const relive = {
      id: 'J1', updated_at: 'U3', Status: 'WAITING_TECH', Technicians: 'ช่างB',
      Interruption_Logs: JSON.stringify([different]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' })                                     // target release (first)
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))  // source save #1
      .mockRejectedValueOnce(new Error('compensation CAS rejected'))                              // compensation fails
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({ interruptionJob: { ...job, id: 'J1', Interruption_Logs: [original] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, returnTechsToJob: true })

    // Release (1) + failed source save (2) + failed compensation (3); still no
    // retry source save and no rollback — this branch reports, it never throws.
    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'T2' })
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานเป้าหมายไม่สำเร็จ',
      'ช่างA อาจไม่ถูกผูกกับงานใด กรุณาตรวจสอบด้วยตนเอง'
    )
    expect(d.toast.info).toHaveBeenCalledWith('งานแทรกนี้ถูกหยุดหรือถูกลบไปแล้ว', 'ไม่ต้องบันทึกซ้ำ')
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
  })

  it('stop: a successful repair-only release arms the source-conflict retry and never compensates the work order', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-9', request_no: 'RR-RETRY', status: 'WAITING_TECH', technician_name: '', updated_at: 'R1' },
    })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockClear()
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockResolvedValueOnce({ action: 'none' })

    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_req_id: 'rr-9', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const relive = {
      ...live,
      updated_at: 'U3',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_req_id: 'rr-9', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))  // source save #1
      .mockResolvedValueOnce({ ...relive, updated_at: 'U4' })                                     // source save #2 (retry)
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn(() => sourceReads.shift() || Promise.resolve(live)) }
    const d = deps({
      interruptionJob: { id: 'J1', Interruption_Logs: [] },
      saveJob,
      workOrderApi,
      repairRequests: [{ id: 'rr-9', request_no: 'RR-RETRY', status: 'APPROVED', technician_name: 'ช่างA' }],
    })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    // No WO release (repair-only): only the two source-save attempts ran, and
    // the retried source restores the pulled techs (the repair release succeeded).
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U3' })
    expect(saveJob.mock.calls[1][0].Technicians).toBe('ช่างA')
    expect(saveJob.mock.calls[1][0].Status).toBe('IN_PROGRESS')
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalled()
  })

  // Task 4 (2026-12-11c): release outcome honesty. A dual-target stop reports
  // `woSkipped`/`repairSkipped` separately and `reason` keeps conflict
  // precedence, so a WO conflict is never masked by a later repair transient
  // failure; a skipped release suppresses the stop success toast; a failed
  // compensation (CAS re-add of pulled techs) surfaces a warning instead of
  // being silently swallowed.
  it('dual-target release: a WO RECORD_CONFLICT wins over a repair transient failure in the warning reason', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockRejectedValueOnce(new Error('network down'))

    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // WO target release
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })                                       // source save
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : Promise.resolve(live))) }
    const d = deps({
      interruptionJob: { id: 'J1', Interruption_Logs: [] },
      saveJob,
      workOrderApi,
      allJobs: [target],
      repairRequests: [{ id: 'rr-both', request_no: 'RR-BOTH', status: 'APPROVED', technician_name: 'ช่างA' }],
    })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
    expect(d.toast.warning).not.toHaveBeenCalledWith('บันทึกงานเป้าหมายไม่สำเร็จ', expect.any(String))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('stop: no success toast fires when the target release is skipped (the warning is the only outcome)', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // WO target release
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })                                       // source save
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : Promise.resolve(live))) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).not.toHaveBeenCalled()
  })

  it('stop: shows a compensation-failure warning when the CAS re-add of pulled techs fails after a double source conflict', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const relive = {
      ...live,
      updated_at: 'U3',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' })                                     // target release (first)
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))  // source save #1
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))  // source save #2
      .mockRejectedValueOnce(new Error('compensation CAS rejected'))                              // compensation
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานเป้าหมายไม่สำเร็จ',
      'ช่างA อาจไม่ถูกผูกกับงานใด กรุณาตรวจสอบด้วยตนเอง'
    )
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  // 2026-12-11c final fix wave: a partially released dual target (WO released,
  // repair release skipped) must NOT be compensated on the already-stopped retry
  // branch — re-adding the pulled techs to the WO snapshot would double-assign
  // them, because the un-released repair leg still holds them. Surface the
  // skipped-release reason instead of hiding it behind the info-only toast.
  it('stop: a skipped repair release on the already-stopped retry branch skips WO compensation and warns', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockRejectedValueOnce(new Error('network down'))

    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const relive = {
      ...live,
      updated_at: 'U3',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: false, end_time: '2026-11-01T10:00:00.000Z', duration_minutes: 120, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'W1' })                                     // WO release (first)
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))  // source save #1
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({
      interruptionJob: { id: 'J1', Interruption_Logs: [] },
      saveJob,
      workOrderApi,
      allJobs: [target],
      repairRequests: [{ id: 'rr-both', request_no: 'RR-BOTH', status: 'APPROVED', technician_name: 'ช่างA' }],
    })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    // WO release (1) + failed source save (2); no WO compensation save follows.
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(d.toast.warning).toHaveBeenCalledWith('บันทึกงานเป้าหมายไม่สำเร็จ', 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่')
    expect(d.toast.warning).not.toHaveBeenCalledWith('คืนช่างกลับงานเป้าหมายไม่สำเร็จ', expect.any(String))
    expect(d.toast.info).toHaveBeenCalledWith('งานแทรกนี้ถูกหยุดหรือถูกลบไปแล้ว', 'ไม่ต้องบันทึกซ้ำ')
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
  })

  it('stop: a skipped repair release with RECORD_CONFLICT on that branch warns with the conflict reason and skips compensation', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockRejectedValueOnce(
      Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })
    )

    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const relive = {
      ...live,
      updated_at: 'U3',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: false, end_time: '2026-11-01T10:00:00.000Z', duration_minutes: 120, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'W1' })                                     // WO release (first)
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))  // source save #1
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({
      interruptionJob: { id: 'J1', Interruption_Logs: [] },
      saveJob,
      workOrderApi,
      allJobs: [target],
      repairRequests: [{ id: 'rr-both', request_no: 'RR-BOTH', status: 'APPROVED', technician_name: 'ช่างA' }],
    })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
    expect(d.toast.info).toHaveBeenCalledWith('งานแทรกนี้ถูกหยุดหรือถูกลบไปแล้ว', 'ไม่ต้องบันทึกซ้ำ')
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).not.toHaveBeenCalled()
  })

  // A partially released dual target also skips compensation on the
  // double-conflict path: re-adding the WO techs would double-assign them while
  // the repair leg still holds them.
  it('stop: a skipped repair release also skips compensation on a double source conflict', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    vi.mocked(repairModule.updateRepairRequest).mockRejectedValueOnce(new Error('network down'))

    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const relive = {
      ...live,
      updated_at: 'U3',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'W1' })                                     // WO release (first)
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))  // source save #1
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))  // source save #2
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({
      interruptionJob: { id: 'J1', Interruption_Logs: [] },
      saveJob,
      workOrderApi,
      allJobs: [target],
      repairRequests: [{ id: 'rr-both', request_no: 'RR-BOTH', status: 'APPROVED', technician_name: 'ช่างA' }],
    })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    // WO release (1) + source #1 (2) + source #2 retry (3); no compensation (4).
    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'U3' })
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.warning).not.toHaveBeenCalledWith('คืนช่างกลับงานเป้าหมายไม่สำเร็จ', expect.any(String))
  })
})

describe('Work Orders interruptions audit fixes (BUG-003, 008, 010, 011, 017)', () => {
  it('BUG-003: compensates a released target when the source save fails with a plain error', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' }) // target release
      .mockRejectedValueOnce(new Error('network down'))       // source save (plain)
      .mockResolvedValueOnce({})                              // compensation
    const workOrderApi = { get: vi.fn(async (id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[2][0]).toMatchObject({ id: 'T1', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'T2' })
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', 'network down')
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).not.toHaveBeenCalled()
  })

  it('BUG-003: warns with the affected technicians when the compensation itself fails', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' })
      .mockRejectedValueOnce(new Error('network down'))
      .mockRejectedValueOnce(new Error('compensation rejected'))
    const workOrderApi = { get: vi.fn(async (id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานเป้าหมายไม่สำเร็จ',
      'ช่างA อาจไม่ถูกผูกกับงานใด กรุณาตรวจสอบด้วยตนเอง'
    )
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', 'network down')
  })

  it('BUG-010: re-reads and adopts the live source, then warns, when the start rollback fails', async () => {
    const source = { id: 'J1', updated_at: 'U1', Status: 'IN_PROGRESS', Technicians: 'ช่างA', Interruption_Logs: [] }
    const liveAfterStart = {
      ...source,
      updated_at: 'U2',
      Status: 'WAITING_TECH',
      Technicians: '',
      Interruption_Logs: [{ id: 'INT-LIVE', is_active: true, task_name: 'งานแทรก', pulled_techs: ['ช่างA'] }],
    }
    const target = { id: 'T1', Job_ID: 'JOB-T1', Status: 'IN_PROGRESS', Technicians: '' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...source, updated_at: 'U1b' }) // source save
      .mockRejectedValueOnce(new Error('target save failed'))  // target save
      .mockRejectedValueOnce(new Error('rollback failed'))     // source rollback
    const sourceReads = [Promise.resolve(source), Promise.resolve(liveAfterStart)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({
      interruptionJob: { id: 'J1', Status: 'IN_PROGRESS', Technicians: 'ช่างA', Interruption_Logs: [] },
      saveJob,
      workOrderApi,
      interruptionTaskName: 'งานแทรก',
      setInterruptionTaskName: vi.fn(),
    })

    await startInterruption({ ...d, taskName: 'งานแทรก', selectedTechs: ['ช่างA'], targetJob: target })

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'U1b' })
    const adopted = d.setInterruptionJob.mock.calls[d.setInterruptionJob.mock.calls.length - 1][0]
    expect(adopted).toMatchObject({ id: 'J1', Status: 'WAITING_TECH' })
    expect(adopted.Interruption_Logs).toHaveLength(1)
    expect(d.toast.warning).toHaveBeenCalledWith('ตรวจสอบสถานะงานแทรก', 'งานแทรกอาจเริ่มไปแล้ว กรุณาตรวจสอบ')
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', 'target save failed')
  })

  it('BUG-010: a successful rollback keeps the old restore behavior without the stale-run warning', async () => {
    const targetJob = { id: 'wo-target-rb', Job_ID: 'JOB-TARGET-RB', MC: 'MC-02', Status: 'WAITING_TECH', Technicians: '' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('target save failed'))
      .mockResolvedValueOnce({})
    const d = deps({
      saveJob,
      interruptionTaskName: 'ช่วยเครื่อง MC-02',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      targetJob,
    })

    await startInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(d.setInterruptionJob).toHaveBeenLastCalledWith(d.interruptionJob)
    expect(d.toast.warning).not.toHaveBeenCalledWith('ตรวจสอบสถานะงานแทรก', 'งานแทรกอาจเริ่มไปแล้ว กรุณาตรวจสอบ')
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', 'target save failed')
  })

  it('BUG-011: resolves target_req_id by id when the page list does not carry it', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockClear()
    const updated = { id: 'rr-late', status: 'WAITING_TECH', technician_name: '' }
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({ data: updated })
    const active = {
      id: 'INT-RR-BYID', task_name: 'ซ่อม RR', is_active: true, pulled_techs: ['ช่างA'],
      target_req_id: 'rr-late', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'IN_PROGRESS', Technicians: 'ช่างB', Interruption_Logs: [active] }
    const repairRequestApi = {
      getById: vi.fn().mockResolvedValue({ id: 'rr-late', status: 'APPROVED', technician_name: 'ช่างA' }),
    }
    const d = deps({ interruptionJob: source, repairRequests: [], repairRequestApi })

    await stopInterruption({ ...d, logId: 'INT-RR-BYID', returnTechsToJob: true })

    expect(repairRequestApi.getById).toHaveBeenCalledWith('rr-late')
    expect(repairModule.updateRepairRequest).toHaveBeenCalledWith(
      'rr-late',
      expect.objectContaining({ technician_name: '', status: 'WAITING_TECH' }),
      expect.any(Object)
    )
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.warning).not.toHaveBeenCalled()
  })

  // BUG-036: a provably deleted repair target no longer holds the technicians,
  // so the source techs must be restored (the old TARGET_NOT_FOUND skip left
  // them on neither record and suppressed the success toast).
  it('BUG-036: restores source techs and allows success when the repair target is provably deleted', async () => {
    const active = {
      id: 'INT-RR-GONE', task_name: 'ซ่อม RR', is_active: true, pulled_techs: ['ช่างA'],
      target_req_id: 'rr-gone', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] }
    const missingRow = Object.assign(new Error('missing'), { code: 'PGRST116' })
    const repairRequestApi = { getById: vi.fn().mockRejectedValue(missingRow) }
    const d = deps({ interruptionJob: source, repairRequests: [], repairRequestApi })

    await stopInterruption({ ...d, logId: 'INT-RR-GONE', returnTechsToJob: true })

    expect(repairRequestApi.getById).toHaveBeenCalledWith('rr-gone')
    expect(d.saveJob).toHaveBeenCalledTimes(1)
    const saved = d.saveJob.mock.calls[0][0]
    expect(saved.Technicians).toBe('ช่างA')
    expect(saved.Status).toBe('IN_PROGRESS')
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('BUG-036: a transient target read failure still keeps source techs and warns', async () => {
    const active = {
      id: 'INT-RR-TRANSIENT', task_name: 'ซ่อม RR', is_active: true, pulled_techs: ['ช่างA'],
      target_req_id: 'rr-transient', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'IN_PROGRESS', Technicians: 'ช่างB', Interruption_Logs: [active] }
    const repairRequestApi = { getById: vi.fn().mockRejectedValue(new Error('network down')) }
    const d = deps({ interruptionJob: source, repairRequests: [], repairRequestApi })

    await stopInterruption({ ...d, logId: 'INT-RR-TRANSIENT', returnTechsToJob: true })

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    const saved = d.saveJob.mock.calls[0][0]
    expect(saved.Technicians).toBe('ช่างB')
    expect(saved.Status).toBe('IN_PROGRESS')
    expect(d.toast.warning).toHaveBeenCalledWith('บันทึกงานเป้าหมายไม่สำเร็จ', 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่')
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BUG-008: rejects a manual interruption on a finished work order', async () => {
    await Promise.all(['COMPLETED', 'CANCELLED'].map(async (status) => {
      const d = deps({
        interruptionJob: { ...job, id: `job-${status}`, Job_ID: `JOB-${status}`, Status: status },
        interruptionTaskName: 'งานแทรกย้อนหลัง',
        interruptionManualMins: '30',
        setInterruptionTaskName: vi.fn(),
        setInterruptionManualMins: vi.fn(),
        setInterruptionManualNotes: vi.fn(),
        setShowManualAdd: vi.fn(),
      })

      await addManualInterruption(d)

      expect(d.toast.warning).toHaveBeenCalledWith('ไม่สามารถบันทึกงานแทรกย้อนหลังได้', 'ใบสั่งงานนี้จบงานหรือถูกยกเลิกแล้ว')
      expect(d.saveJob).not.toHaveBeenCalled()
      expect(d.setInterruptionJob).not.toHaveBeenCalled()
    }))
  })

  it('BUG-017: rejects manual minutes beyond the job elapsed time', async () => {
    const started = new Date(Date.now() - 10 * 60000).toISOString()
    const d = deps({
      interruptionJob: { ...job, StartTimestamp: started },
      interruptionTaskName: 'งานแทรกย้อนหลัง',
      interruptionManualMins: '600',
      setInterruptionTaskName: vi.fn(),
      setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(),
      setShowManualAdd: vi.fn(),
    })

    await addManualInterruption(d)

    expect(d.toast.warning).toHaveBeenCalledWith(
      'จำนวนนาทีมากกว่าเวลาทำงานของใบสั่งงาน',
      expect.stringMatching(/ระบุได้ไม่เกิน \d+ นาที/)
    )
    expect(d.saveJob).not.toHaveBeenCalled()
  })

  it('BUG-017: saves manual minutes within the elapsed time', async () => {
    const started = new Date(Date.now() - 10 * 60000).toISOString()
    const d = deps({
      interruptionJob: { ...job, StartTimestamp: started },
      interruptionTaskName: 'งานแทรกย้อนหลัง',
      interruptionManualMins: '5',
      setInterruptionTaskName: vi.fn(),
      setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(),
      setShowManualAdd: vi.fn(),
    })

    await addManualInterruption(d)

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.saveJob.mock.calls[0][0].Interruption_Logs[0].duration_minutes).toBe(5)
  })

  // Review follow-up: a definitely-missing repair target proves the repair leg
  // no longer holds the technicians, so the released WO leg must be compensated
  // on a plain source-save failure even though the release is marked skipped.
  it('BUG-003 review: compensates the WO leg when the repair target is a missing row', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const missingRow = Object.assign(new Error('missing'), { code: 'PGRST116' })
    const repairRequestApi = { getById: vi.fn().mockRejectedValue(missingRow) }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' }) // WO target release
      .mockRejectedValueOnce(new Error('network down'))       // source save (plain)
      .mockResolvedValueOnce({})                              // compensation
    const workOrderApi = { get: vi.fn(async (id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target], repairRequests: [], repairRequestApi })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(repairRequestApi.getById).toHaveBeenCalledWith('rr-both')
    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[2][0]).toMatchObject({ id: 'T1', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'T2' })
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', 'network down')
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BUG-003 review: does not compensate the WO leg when the repair-target read fails transiently', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const repairRequestApi = { getById: vi.fn().mockRejectedValue(new Error('network down')) }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' }) // WO target release
      .mockRejectedValueOnce(new Error('network down'))       // source save (plain)
    const workOrderApi = { get: vi.fn(async (id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target], repairRequests: [], repairRequestApi })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    // The repair leg may still hold the technicians: no WO compensation save.
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', 'network down')
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  // Review follow-up 2: the conflict-branch compensation sites must also treat
  // a definitely-missing repair target as released, or the WO leg stays released
  // with the technicians on neither record.
  it('BUG-003 review: compensates the WO leg on a double source conflict when the repair target is a missing row', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', target_req_id: 'rr-both', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const relive = { ...live, updated_at: 'U3' }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const missingRow = Object.assign(new Error('missing'), { code: 'PGRST116' })
    const repairRequestApi = { getById: vi.fn().mockRejectedValue(missingRow) }
    const conflict = () => Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' }) // WO target release
      .mockRejectedValueOnce(conflict())                      // source save #1
      .mockRejectedValueOnce(conflict())                      // source save #2 (retry)
      .mockResolvedValueOnce({})                              // compensation
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({
      interruptionJob: { id: 'J1', Interruption_Logs: [] },
      saveJob,
      workOrderApi,
      allJobs: [target],
      repairRequests: [],
      repairRequestApi,
    })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(repairRequestApi.getById).toHaveBeenCalledWith('rr-both')
    expect(saveJob).toHaveBeenCalledTimes(4)
    expect(saveJob.mock.calls[3][0]).toMatchObject({ id: 'T1', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[3][1]).toEqual({ expectedUpdatedAt: 'T2' })
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })
})

// BUG-023: a row deleted by another device must abort the interruption write
// instead of saving the stale snapshot back (which would recreate the row).
describe('BUG-023: interruption writes abort on a deleted work order', () => {
  const missingRow = () => Object.assign(
    new Error('JSON object requested, multiple (or no) rows returned'),
    { code: 'PGRST116' }
  )

  it('start: warns, clears the modal job, and does not save', async () => {
    const d = deps({
      interruptionTaskName: 'งานแทรก',
      setInterruptionTaskName: vi.fn(),
      workOrderApi: { get: vi.fn().mockRejectedValue(missingRow()) },
    })

    await startInterruption({ ...d, taskName: 'งานแทรก' })

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'ใบสั่งงานถูกลบไปแล้ว',
      expect.stringContaining('ถูกลบ')
    )
    expect(d.setInterruptionJob).toHaveBeenCalledWith(null)
  })
})

// Round 4 (Task 6): interruption names, targets, compensation, availability.
describe('Work Orders interruptions Round 4 fixes (BUG-033, 034, 035, 036, 038, 039, 040)', () => {
  const missingRow = () => Object.assign(new Error('missing'), { code: 'PGRST116' })

  it('BUG-033: deduct/restore trim technician names on both sides', () => {
    expect(deductTechnicians(['ช่างA '], ['ช่างA'])).toEqual([])
    expect(deductTechnicians(['ช่างA'], ['ช่างA '])).toEqual([])
    expect(restoreTechnicians([], ['ช่างA '])).toEqual(['ช่างA'])
    expect(restoreTechnicians(['ช่างA'], ['ช่างA '])).toEqual(['ช่างA'])
  })

  it('BUG-033: start stores parsed pulled_techs/technicians', async () => {
    const source = { ...job, Status: 'IN_PROGRESS', Technicians: 'ช่างA , ช่างB', Interruption_Logs: [] }
    const d = deps({
      interruptionJob: source,
      interruptionTaskName: 'งานแทรก',
      setInterruptionTaskName: vi.fn(),
    })

    await startInterruption({ ...d, taskName: 'งานแทรก', selectedTechs: ['ช่างA '] })

    const saved = d.saveJob.mock.calls[0][0]
    expect(saved.Interruption_Logs[0].pulled_techs).toEqual(['ช่างA'])
    expect(saved.Interruption_Logs[0].technicians).toEqual(['ช่างA'])
    expect(saved.Technicians).toBe('ช่างB')
  })

  it('BUG-033: stop releases the target and returns the trimmed tech to the source exactly once', async () => {
    const active = {
      id: 'INT-SPACE', is_active: true, end_time: null,
      pulled_techs: ['ช่างA '], technicians: ['ช่างA '],
      target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z',
    }
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([active]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' })
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })
    const workOrderApi = { get: vi.fn(async (id) => (id === 'J1' ? live : target)) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'INT-SPACE', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'T1', Technicians: '' })
    expect(saveJob.mock.calls[1][0].Technicians).toBe('ช่างA')
    expect(saveJob.mock.calls[1][0].Status).toBe('IN_PROGRESS')
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('BUG-034: compensates a released repair-only target when the source save plain-fails', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockReset()
    vi.mocked(repairModule.updateRepairRequest)
      .mockResolvedValueOnce({ ok: true, data: { id: 'rr-1', request_no: 'RR202612-0001', status: 'WAITING_TECH', technician_name: '', updated_at: 'R1' } })
      .mockResolvedValueOnce({ ok: true, data: { id: 'rr-1', request_no: 'RR202612-0001', status: 'APPROVED', technician_name: 'ช่างA', updated_at: 'R2' } })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockReset()
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockResolvedValueOnce({ action: 'none' })

    const preReq = { id: 'rr-1', request_no: 'RR202612-0001', status: 'APPROVED', technician_name: 'ช่างA', updated_at: 'R0' }
    const active = {
      id: 'INT-RR34', is_active: true, pulled_techs: ['ช่างA'],
      target_req_id: 'rr-1', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] }
    const saveJob = vi.fn().mockRejectedValueOnce(new Error('network down'))
    const d = deps({ interruptionJob: source, saveJob, repairRequests: [preReq] })

    await stopInterruption({ ...d, logId: 'INT-RR34', returnTechsToJob: true })

    expect(repairModule.updateRepairRequest).toHaveBeenCalledTimes(2)
    expect(repairModule.updateRepairRequest.mock.calls[1][0]).toBe('rr-1')
    expect(repairModule.updateRepairRequest.mock.calls[1][1]).toMatchObject({ status: 'APPROVED', technician_name: 'ช่างA' })
    expect(repairModule.updateRepairRequest.mock.calls[1][2]).toEqual({ expectedUpdatedAt: 'R1' })
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', 'network down')
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BUG-034: warns naming technicians when the repair compensation fails', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockReset()
    vi.mocked(repairModule.updateRepairRequest)
      .mockResolvedValueOnce({ ok: true, data: { id: 'rr-2', request_no: 'RR202612-0002', status: 'WAITING_TECH', technician_name: '', updated_at: 'R1' } })
      .mockRejectedValueOnce(new Error('compensation failed'))
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockReset()
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockResolvedValueOnce({ action: 'none' })

    const preReq = { id: 'rr-2', request_no: 'RR202612-0002', status: 'APPROVED', technician_name: 'ช่างA', updated_at: 'R0' }
    const active = {
      id: 'INT-RR34-FAIL', is_active: true, pulled_techs: ['ช่างA'],
      target_req_id: 'rr-2', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] }
    const saveJob = vi.fn().mockRejectedValueOnce(new Error('network down'))
    const d = deps({ interruptionJob: source, saveJob, repairRequests: [preReq] })

    await stopInterruption({ ...d, logId: 'INT-RR34-FAIL', returnTechsToJob: true })

    expect(repairModule.updateRepairRequest).toHaveBeenCalledTimes(2)
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานเป้าหมายไม่สำเร็จ',
      'ช่างA อาจไม่ถูกผูกกับงานใด กรุณาตรวจสอบด้วยตนเอง'
    )
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', 'network down')
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BUG-035: concurrent loser skips compensation when the winner restored the tech to the source', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: 'ช่างB',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const relive = {
      id: 'J1', updated_at: 'U3', Status: 'IN_PROGRESS', Technicians: 'ช่างB, ช่างA',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: false, end_time: '2026-11-01T10:00:00.000Z', duration_minutes: 120, pulled_techs: ['ช่างA'], target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' })
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    // Target release + failed source save only; no compensation re-add to T1.
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'T1', Technicians: '' })
    expect(d.toast.info).toHaveBeenCalledWith('งานแทรกนี้ถูกหยุดหรือถูกลบไปแล้ว', 'ไม่ต้องบันทึกซ้ำ')
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BUG-035: a genuine double source conflict with a still-active entry still compensates', async () => {
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const relive = {
      ...live,
      updated_at: 'U3',
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z' }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, updated_at: 'T2' })
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
      .mockResolvedValueOnce({})
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(4)
    expect(saveJob.mock.calls[3][0]).toMatchObject({ id: 'T1', Technicians: 'ช่างA' })
    expect(d.toast.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
  })

  it('BUG-038: resolves target_req_id when it is a request_no via list fallback', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockReset()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-42', request_no: 'RR202612-0042', status: 'WAITING_TECH', technician_name: '', updated_at: 'R1' },
    })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockReset()
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockResolvedValueOnce({ action: 'none' })

    const active = {
      id: 'INT-REQNO', is_active: true, pulled_techs: ['ช่างA'],
      target_req_id: 'RR202612-0042', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] }
    const repairRequestApi = {
      list: vi.fn().mockResolvedValue([
        { id: 'rr-42', request_no: 'RR202612-0042', status: 'APPROVED', technician_name: 'ช่างA', updated_at: 'R0' },
      ]),
    }
    // The loaded page list is non-empty and does not carry the request_no
    // target, so the resolver must still fall back to list() by request_no.
    const d = deps({
      interruptionJob: source,
      repairRequests: [
        { id: 'rr-other', request_no: 'RR202612-0000', status: 'APPROVED', technician_name: '', updated_at: 'R0' },
      ],
      repairRequestApi,
    })

    await stopInterruption({ ...d, logId: 'INT-REQNO', returnTechsToJob: true })

    expect(repairRequestApi.list).toHaveBeenCalled()
    expect(repairModule.updateRepairRequest).toHaveBeenCalledWith(
      'rr-42',
      expect.objectContaining({ status: 'WAITING_TECH', technician_name: '' }),
      expect.objectContaining({ expectedUpdatedAt: 'R0' })
    )
    expect(d.saveJob.mock.calls[0][0].Technicians).toBe('ช่างA')
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.warning).not.toHaveBeenCalled()
  })

  it('BUG-038: resolves an id target through get', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockReset()
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-77', request_no: 'RR202612-0077', status: 'WAITING_TECH', technician_name: '', updated_at: 'R1' },
    })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockReset()
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockResolvedValueOnce({ action: 'none' })

    const active = {
      id: 'INT-ID', is_active: true, pulled_techs: ['ช่างA'],
      target_req_id: 'rr-77', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] }
    const row = { id: 'rr-77', request_no: 'RR202612-0077', status: 'APPROVED', technician_name: 'ช่างA', updated_at: 'R0' }
    const repairRequestApi = { get: vi.fn().mockResolvedValue(row) }
    const d = deps({ interruptionJob: source, repairRequests: [], repairRequestApi })

    await stopInterruption({ ...d, logId: 'INT-ID', returnTechsToJob: true })

    expect(repairRequestApi.get).toHaveBeenCalledWith('rr-77')
    expect(repairModule.updateRepairRequest).toHaveBeenCalledWith(
      'rr-77',
      expect.objectContaining({ status: 'WAITING_TECH', technician_name: '' }),
      expect.objectContaining({ expectedUpdatedAt: 'R0' })
    )
    expect(d.saveJob.mock.calls[0][0].Technicians).toBe('ช่างA')
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('BUG-038: a truly missing target (list and id both miss) restores the source', async () => {
    const active = {
      id: 'INT-MISSING', is_active: true, pulled_techs: ['ช่างA'],
      target_req_id: 'RR202612-9999', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] }
    const repairRequestApi = {
      list: vi.fn().mockResolvedValue([]),
      getById: vi.fn().mockRejectedValue(missingRow()),
    }
    const d = deps({ interruptionJob: source, repairRequests: [], repairRequestApi })

    await stopInterruption({ ...d, logId: 'INT-MISSING', returnTechsToJob: true })

    expect(repairRequestApi.list).toHaveBeenCalled()
    expect(repairRequestApi.getById).toHaveBeenCalledWith('RR202612-9999')
    expect(d.saveJob.mock.calls[0][0].Technicians).toBe('ช่างA')
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('BUG-039: releases a target WO that is alive but absent from allJobs', async () => {
    const active = {
      id: 'INT-TARGET-OUTSIDE', is_active: true, pulled_techs: ['ช่างA'],
      target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z',
    }
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([active]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, Technicians: '', updated_at: 'T2' })
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })
    const workOrderApi = { get: vi.fn(async (id) => (id === 'J1' ? live : target)) }
    // The page list only carries the source job; the target is outside it.
    const d = deps({ interruptionJob: live, allJobs: [live], saveJob, workOrderApi })

    await stopInterruption({ ...d, logId: 'INT-TARGET-OUTSIDE', returnTechsToJob: true })

    expect(workOrderApi.get).toHaveBeenCalledWith('T1')
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'T1', Technicians: '' })
    expect(saveJob.mock.calls[1][0].Technicians).toBe('ช่างA')
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.warning).not.toHaveBeenCalled()
  })

  it('BUG-039: unresolved target WO warns and does not claim success', async () => {
    const active = {
      id: 'INT-TARGET-UNRESOLVED', is_active: true, pulled_techs: ['ช่างA'],
      target_job_id: 'T-MISSING', start_time: '2026-11-01T08:00:00.000Z',
    }
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([active]),
    }
    const saveJob = vi.fn().mockResolvedValueOnce({ ...live, updated_at: 'U2' })
    const workOrderApi = { get: vi.fn(async (id) => (id === 'J1' ? live : null)) }
    const d = deps({ interruptionJob: live, allJobs: [live], saveJob, workOrderApi })

    await stopInterruption({ ...d, logId: 'INT-TARGET-UNRESOLVED', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(d.saveJob.mock.calls[0][0].Technicians).toBe('')
    expect(d.toast.warning).toHaveBeenCalledWith('บันทึกงานเป้าหมายไม่สำเร็จ', 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่')
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BUG-040: blocks startInterruption for a busy selected technician with the standard warning', async () => {
    const d = deps({
      interruptionTaskName: 'งานแทรก',
      setInterruptionTaskName: vi.fn(),
      techAvailabilityMap: { 'ช่างA': { isBusy: true, machineMc: 'MC-99' } },
    })

    await startInterruption({ ...d, taskName: 'งานแทรก', selectedTechs: ['ช่างA'] })

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('MC-99'))
  })

  it('BUG-040: allows a free technician and excludes the source job lock', async () => {
    const source = { ...job, id: 'J1', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const d = deps({
      interruptionJob: source,
      interruptionTaskName: 'งานแทรก',
      setInterruptionTaskName: vi.fn(),
      techAvailabilityMap: { 'ช่างA': { isBusy: true, machineMc: 'MC-01', jobId: 'J1' } },
    })

    await startInterruption({ ...d, taskName: 'งานแทรก', selectedTechs: ['ช่างA'] })

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.toast.warning).not.toHaveBeenCalled()
  })
})

// Task 6 review fixes: linked-repair availability, Job_ID target lookup,
// conservative missing classification, null live target read, warning names.
describe('Work Orders interruptions Task 6 review fixes', () => {
  it('BUG-040 review: source WO linked to its own active RR is not false-blocked as busy', async () => {
    const source = {
      ...job,
      id: 'job-rr-source',
      Job_ID: 'WO-RR202612-0055',
      WO_ID: 'WO-RR202612-0055',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      Interruption_Logs: [],
    }
    const linkedRepair = {
      id: 'rr-55',
      request_no: 'RR202612-0055',
      status: 'APPROVED',
      technician_name: 'ช่างA',
      machine_mc: 'MC-01',
    }
    const d = deps({
      interruptionJob: source,
      repairRequests: [linkedRepair],
      // The availability map marks ช่างA busy under the linked repair id.
      techAvailabilityMap: {
        'ช่างA': { isBusy: true, machineMc: 'MC-01', jobId: 'rr-55', source: 'REPAIR' },
      },
      interruptionTaskName: 'งานแทรก',
      setInterruptionTaskName: vi.fn(),
    })

    await startInterruption({ ...d, taskName: 'งานแทรก', selectedTechs: ['ช่างA'] })

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.toast.warning).not.toHaveBeenCalled()
  })

  it('BUG-039 review: resolves a Job_ID target through list() when get() misses', async () => {
    const active = {
      id: 'INT-TARGET-LIST', is_active: true, pulled_techs: ['ช่างA'],
      target_job_id: 'JOB-T1', start_time: '2026-11-01T08:00:00.000Z',
    }
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([active]),
    }
    const target = {
      id: 'uuid-target-1', Job_ID: 'JOB-T1', updated_at: 'T1V',
      Status: 'IN_PROGRESS', Technicians: 'ช่างA',
    }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, Technicians: '', updated_at: 'T2' })
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })
    const workOrderApi = {
      get: vi.fn(async (id) => (id === 'J1' ? live : null)),
      list: vi.fn().mockResolvedValue([target]),
    }
    const d = deps({ interruptionJob: live, allJobs: [live], saveJob, workOrderApi })

    await stopInterruption({ ...d, logId: 'INT-TARGET-LIST', returnTechsToJob: true })

    expect(workOrderApi.get).toHaveBeenCalledWith('JOB-T1')
    expect(workOrderApi.list).toHaveBeenCalled()
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'uuid-target-1', Technicians: '' })
    expect(saveJob.mock.calls[1][0].Technicians).toBe('ช่างA')
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.warning).not.toHaveBeenCalled()
  })

  it('BUG-039 review: a null live target get() is treated as deleted, not resurrected from snapshot', async () => {
    const active = {
      id: 'INT-NULL-TARGET', is_active: true, pulled_techs: ['ช่างA'],
      target_job_id: 'T-NULL', start_time: '2026-11-01T08:00:00.000Z',
    }
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([active]),
    }
    const snapshotTarget = { id: 'T-NULL', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn().mockResolvedValueOnce({ ...live, updated_at: 'U2' })
    const workOrderApi = { get: vi.fn(async (id) => (id === 'J1' ? live : null)) }
    const d = deps({ interruptionJob: live, allJobs: [live, snapshotTarget], saveJob, workOrderApi })

    await stopInterruption({ ...d, logId: 'INT-NULL-TARGET', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0].id).toBe('J1')
    expect(saveJob.mock.calls[0][0].Technicians).toBe('ช่างA')
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('BUG-038 review: stays conservative TARGET_READ_FAILED when no live lookup is possible', async () => {
    const active = {
      id: 'INT-NOAPI', is_active: true, pulled_techs: ['ช่างA'],
      target_req_id: 'rr-noapi', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'IN_PROGRESS', Technicians: 'ช่างB', Interruption_Logs: [active] }
    const d = deps({ interruptionJob: source, repairRequests: [], repairRequestApi: null })

    await stopInterruption({ ...d, logId: 'INT-NOAPI', returnTechsToJob: true })

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.saveJob.mock.calls[0][0].Technicians).toBe('ช่างB')
    expect(d.toast.warning).toHaveBeenCalledWith('บันทึกงานเป้าหมายไม่สำเร็จ', 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่')
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BUG-038 review: ignores a non-missing id probe error on a request_no-shaped key after list() succeeded', async () => {
    const active = {
      id: 'INT-REQNO-PROBE', is_active: true, pulled_techs: ['ช่างA'],
      target_req_id: 'RR202612-9998', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] }
    const repairRequestApi = {
      list: vi.fn().mockResolvedValue([]),
      getById: vi.fn().mockRejectedValue(new Error('invalid input syntax for type uuid')),
    }
    const d = deps({ interruptionJob: source, repairRequests: [], repairRequestApi })

    await stopInterruption({ ...d, logId: 'INT-REQNO-PROBE', returnTechsToJob: true })

    expect(repairRequestApi.list).toHaveBeenCalled()
    expect(repairRequestApi.getById).toHaveBeenCalledWith('RR202612-9998')
    expect(d.saveJob.mock.calls[0][0].Technicians).toBe('ช่างA')
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalled()
  })
})

describe('BUG-045: manual interruption on a row completed by another device', () => {
  it('aborts with the finished warning when the live row is already COMPLETED', async () => {
    const live = { id: 'job-1', Job_ID: 'JOB-001', Status: 'COMPLETED', updated_at: 'U2', Interruption_Logs: [] }
    const d = deps({
      interruptionJob: { ...job, Status: 'IN_PROGRESS', Interruption_Logs: [] },
      canEdit: true,
      interruptionTaskName: 'งานแทรกย้อนหลัง',
      interruptionManualMins: '30',
      interruptionManualNotes: '',
      selectedTechs: [],
      noTechRemaining: false,
      saveJob: vi.fn().mockResolvedValue({}),
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
      setInterruptionTaskName: vi.fn(),
      setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(),
      setShowManualAdd: vi.fn(),
    })

    await addManualInterruption(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('ไม่สามารถบันทึกงานแทรกย้อนหลังได้', 'ใบสั่งงานนี้จบงานหรือถูกยกเลิกแล้ว')
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('aborts with the finished warning when the conflict retry re-read finds COMPLETED', async () => {
    const live1 = { id: 'job-1', Job_ID: 'JOB-001', Status: 'IN_PROGRESS', updated_at: 'U1', Interruption_Logs: '[]' }
    const live2 = { id: 'job-1', Job_ID: 'JOB-001', Status: 'COMPLETED', updated_at: 'U2', Interruption_Logs: '[]' }
    const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const d = deps({
      interruptionJob: { ...job, Status: 'IN_PROGRESS', Interruption_Logs: '[]' },
      canEdit: true,
      interruptionTaskName: 'งานแทรกย้อนหลัง',
      interruptionManualMins: '30',
      interruptionManualNotes: '',
      selectedTechs: [],
      noTechRemaining: false,
      saveJob,
      workOrderApi: { get: vi.fn().mockResolvedValueOnce(live1).mockResolvedValueOnce(live2) },
      setInterruptionTaskName: vi.fn(),
      setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(),
      setShowManualAdd: vi.fn(),
    })

    await addManualInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(d.toast.warning).toHaveBeenCalledWith('ไม่สามารถบันทึกงานแทรกย้อนหลังได้', 'ใบสั่งงานนี้จบงานหรือถูกยกเลิกแล้ว')
    expect(d.toast.success).not.toHaveBeenCalled()
  })
})

// Round 5 (Task 9): interruption lifecycle, release compensation, repair-list
// guards, pending repair wrappers and stop-time clamping.
describe('Work Orders interruptions Round 5 fixes (BUG-056..063)', () => {
  const missingRow = () => Object.assign(new Error('missing'), { code: 'PGRST116' })

  beforeEach(() => {
    vi.mocked(repairModule.approveRepairRequest).mockReset()
    vi.mocked(repairModule.updateRepairRequest).mockReset()
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockReset()
  })

  it('BUG-056: two-stop pool-return interleaving leaves the tech off the target', async () => {
    const active = {
      id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'],
      target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z',
    }
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([active]),
    }
    // The concurrent winner stopped the entry to the pool: the tech is not
    // restored to the source, but must not be re-added to the target either.
    const relive = {
      id: 'J1', updated_at: 'U3', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([{
        ...active, is_active: false, end_time: '2026-11-01T10:00:00.000Z',
        duration_minutes: 120, returned_to_pool: true,
      }]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, Technicians: '', updated_at: 'T2' })
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: false })

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'T1', Technicians: '' })
    saveJob.mock.calls.forEach(([row]) => {
      if (row.id === 'T1') expect(row.Technicians).not.toContain('ช่างA')
    })
    expect(d.toast.info).toHaveBeenCalledWith('งานแทรกนี้ถูกหยุดหรือถูกลบไปแล้ว', 'ไม่ต้องบันทึกซ้ำ')
    expect(d.toast.warning).not.toHaveBeenCalled()
  })

  it('BUG-056: a genuine failure with a still-active entry still compensates the target', async () => {
    const active = {
      id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'],
      target_job_id: 'T1', start_time: '2026-11-01T08:00:00.000Z',
    }
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([active]),
    }
    const relive = {
      ...live,
      updated_at: 'U3',
      Interruption_Logs: JSON.stringify([active]),
    }
    const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ ...target, Technicians: '', updated_at: 'T2' })
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ ...target, updated_at: 'T3' })
    const sourceReads = [Promise.resolve(live), Promise.resolve(relive)]
    const workOrderApi = { get: vi.fn((id) => (id === 'T1' ? Promise.resolve(target) : sourceReads.shift() || Promise.resolve(live))) }
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'I1', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(4)
    expect(saveJob.mock.calls[3][0]).toMatchObject({ id: 'T1', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[3][1]).toEqual({ expectedUpdatedAt: 'T2' })
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกจบงานแทรกไม่สำเร็จ', 'network down')
  })

  it('BUG-057: warns naming the pulled technicians when the target rollback fails', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockRejectedValueOnce(new Error('downstream failed'))
    const targetWo = {
      id: 'wo-r5-57', WO_ID: 'WO-R5-0057', Status: 'PENDING', MC: 'MC-57', Technicians: '', updated_at: 'T1',
    }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'U2' }) // source save
      .mockResolvedValueOnce({ updated_at: 'T2' }) // target save
      .mockRejectedValueOnce(Object.assign(new Error('target conflict'), { code: 'RECORD_CONFLICT' })) // target rollback
      .mockResolvedValueOnce({}) // source rollback
    const d = deps({
      interruptionTaskName: '[งานแทรก] MC-57: ใบงาน WO-R5-0057',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [{ id: 'rr-r5-57', request_no: 'RR-R5-57', status: 'PENDING', mc: 'MC-57' }],
      saveJob,
      targetInfo: { reqId: 'rr-r5-57', mc: 'MC-57' },
      targetJob: targetWo,
    })

    await startInterruption(d)

    expect(saveJob).toHaveBeenCalledTimes(4)
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', 'downstream failed')
    const warningText = d.toast.warning.mock.calls.flat().join(' ')
    expect(warningText).toContain('ช่าง1')
    expect(warningText).toContain('WO-R5-0057')
  })

  it('BUG-057: adopts the live target re-read and stays quiet when the techs are already gone', async () => {
    vi.mocked(repairModule.approveRepairRequest).mockRejectedValueOnce(new Error('downstream failed'))
    const snapshotTarget = {
      id: 'wo-r5-57-live', WO_ID: 'WO-R5-0057L', Status: 'PENDING', MC: 'MC-57', Technicians: '', updated_at: 'T1',
    }
    const liveTarget = { ...snapshotTarget, updated_at: 'T9', Technicians: 'ช่างคนอื่น' }
    const workOrderApi = {
      get: vi.fn(async (id) => {
        if (id === 'wo-r5-57-live') return liveTarget
        if (id === 'job-1') return job
        return null
      }),
    }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'U2' })
      .mockResolvedValueOnce({ updated_at: 'T2' })
      .mockRejectedValueOnce(new Error('target conflict'))
      .mockResolvedValueOnce({})
    const d = deps({
      interruptionTaskName: '[งานแทรก] MC-57: ใบงาน WO-R5-0057L',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [{ id: 'rr-r5-57l', request_no: 'RR-R5-57L', status: 'PENDING', mc: 'MC-57' }],
      saveJob,
      workOrderApi,
      targetInfo: { reqId: 'rr-r5-57l', mc: 'MC-57' },
      targetJob: snapshotTarget,
    })

    await startInterruption(d)

    // Initial live target read + post-rollback-failure re-read.
    expect(workOrderApi.get.mock.calls.filter(([id]) => id === 'wo-r5-57-live').length).toBeGreaterThanOrEqual(2)
    expect(saveJob).toHaveBeenCalledTimes(4)
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกงานแทรกไม่สำเร็จ', 'downstream failed')
  })

  it('BUG-058: WO target deleted between live read and CAS restores source techs', async () => {
    const active = {
      id: 'INT-58-WO', is_active: true, end_time: null, pulled_techs: ['ช่างA'],
      target_job_id: 'T58', start_time: '2026-11-01T08:00:00.000Z',
    }
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([active]),
    }
    const target = { id: 'T58', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    let targetReads = 0
    const workOrderApi = {
      get: vi.fn(async (id) => {
        if (id === 'J1') return live
        if (id === 'T58') {
          targetReads += 1
          return targetReads === 1 ? target : null
        }
        return null
      }),
    }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'INT-58-WO', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[1][0].Technicians).toBe('ช่างA')
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.warning).not.toHaveBeenCalled()
  })

  it('BUG-058: WO target concurrent edit still skips restoration and warns', async () => {
    const active = {
      id: 'INT-58-WO2', is_active: true, end_time: null, pulled_techs: ['ช่างA'],
      target_job_id: 'T58B', start_time: '2026-11-01T08:00:00.000Z',
    }
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([active]),
    }
    const target = { id: 'T58B', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const editedTarget = { ...target, updated_at: 'T2V', Technicians: 'ช่างA, ช่างB' }
    const workOrderApi = {
      get: vi.fn(async (id) => {
        if (id === 'J1') return live
        if (id === 'T58B') return editedTarget
        return null
      }),
    }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
      .mockResolvedValueOnce({ ...live, updated_at: 'U2' })
    const d = deps({ interruptionJob: { id: 'J1', Interruption_Logs: [] }, saveJob, workOrderApi, allJobs: [target] })

    await stopInterruption({ ...d, logId: 'INT-58-WO2', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[1][0].Technicians).toBe('')
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BUG-058: RR target deleted between live read and update restores source techs', async () => {
    const liveReq = {
      id: 'rr-58', request_no: 'RR202612-0058', status: 'APPROVED',
      technician_name: 'ช่างA', updated_at: 'R0',
    }
    vi.mocked(repairModule.updateRepairRequest).mockRejectedValueOnce(
      Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })
    )
    const active = {
      id: 'INT-58-RR', is_active: true, end_time: null, pulled_techs: ['ช่างA'],
      target_req_id: 'rr-58', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] }
    const repairRequestApi = {
      get: vi.fn().mockResolvedValueOnce(liveReq).mockResolvedValueOnce(null),
    }
    const saveJob = vi.fn().mockResolvedValueOnce({ ...source, updated_at: 'U2' })
    const d = deps({ interruptionJob: source, saveJob, repairRequests: [liveReq], repairRequestApi })

    await stopInterruption({ ...d, logId: 'INT-58-RR', returnTechsToJob: true })

    expect(repairModule.updateRepairRequest).toHaveBeenCalledTimes(1)
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0].Technicians).toBe('ช่างA')
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.warning).not.toHaveBeenCalled()
  })

  it('BUG-058: RR target concurrent edit still skips restoration and warns', async () => {
    const liveReq = {
      id: 'rr-58b', request_no: 'RR202612-0058B', status: 'APPROVED',
      technician_name: 'ช่างA', updated_at: 'R0',
    }
    vi.mocked(repairModule.updateRepairRequest).mockRejectedValueOnce(
      Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })
    )
    const active = {
      id: 'INT-58-RR2', is_active: true, end_time: null, pulled_techs: ['ช่างA'],
      target_req_id: 'rr-58b', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] }
    const editedReq = { ...liveReq, updated_at: 'R1', technician_name: 'ช่างA, ช่างB' }
    const repairRequestApi = {
      get: vi.fn().mockResolvedValueOnce(liveReq).mockResolvedValueOnce(editedReq),
    }
    const saveJob = vi.fn().mockResolvedValueOnce({ ...source, updated_at: 'U2' })
    const d = deps({ interruptionJob: source, saveJob, repairRequests: [liveReq], repairRequestApi })

    await stopInterruption({ ...d, logId: 'INT-58-RR2', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0].Technicians).toBe('')
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BUG-059: blocks a technician-pulling start when repairsLoaded is false', async () => {
    const d = deps({
      interruptionTaskName: 'งานแทรก',
      setInterruptionTaskName: vi.fn(),
      techAvailabilityMap: { 'ช่างA': { isBusy: false } },
      repairsLoaded: false,
    })

    await startInterruption({ ...d, taskName: 'งานแทรก', selectedTechs: ['ช่างA'] })

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('โหลดข้อมูลงานซ่อมไม่ครบ', expect.any(String))
  })

  it('BUG-059: blocks a technician-pulling start when repairsError is set', async () => {
    const d = deps({
      interruptionTaskName: 'งานแทรก',
      setInterruptionTaskName: vi.fn(),
      techAvailabilityMap: { 'ช่างA': { isBusy: false } },
      repairsLoaded: true,
      repairsError: 'load failed',
    })

    await startInterruption({ ...d, taskName: 'งานแทรก', selectedTechs: ['ช่างA'] })

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('โหลดข้อมูลงานซ่อมไม่ครบ', expect.any(String))
  })

  it('BUG-059: a known repair list allows the technician-pulling start', async () => {
    const d = deps({
      interruptionTaskName: 'งานแทรก',
      setInterruptionTaskName: vi.fn(),
      techAvailabilityMap: { 'ช่างA': { isBusy: false } },
      repairsLoaded: true,
      repairsError: null,
    })

    await startInterruption({ ...d, taskName: 'งานแทรก', selectedTechs: ['ช่างA'] })

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.toast.warning).not.toHaveBeenCalled()
  })

  it('BUG-060: deleted RR still in the page list restores source techs', async () => {
    const snapshotReq = {
      id: 'rr-60', request_no: 'RR202612-0060', status: 'APPROVED',
      technician_name: 'ช่างA', updated_at: 'R0',
    }
    vi.mocked(repairModule.updateRepairRequest).mockRejectedValueOnce(
      Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })
    )
    const active = {
      id: 'INT-60', is_active: true, end_time: null, pulled_techs: ['ช่างA'],
      target_req_id: 'rr-60', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] }
    const repairRequestApi = { get: vi.fn().mockRejectedValue(missingRow()) }
    const saveJob = vi.fn().mockResolvedValueOnce({ ...source, updated_at: 'U2' })
    const d = deps({ interruptionJob: source, saveJob, repairRequests: [snapshotReq], repairRequestApi })

    await stopInterruption({ ...d, logId: 'INT-60', returnTechsToJob: true })

    expect(repairModule.updateRepairRequest).not.toHaveBeenCalled()
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0].Technicians).toBe('ช่างA')
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.warning).not.toHaveBeenCalled()
  })

  it('BUG-060: a transient RR read failure stays conservative', async () => {
    const snapshotReq = {
      id: 'rr-60b', request_no: 'RR202612-0060B', status: 'APPROVED',
      technician_name: 'ช่างA', updated_at: 'R0',
    }
    vi.mocked(repairModule.updateRepairRequest).mockRejectedValueOnce(
      Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })
    )
    const active = {
      id: 'INT-60B', is_active: true, end_time: null, pulled_techs: ['ช่างA'],
      target_req_id: 'rr-60b', start_time: '2026-11-01T08:00:00.000Z',
    }
    const source = { ...job, Status: 'WAITING_TECH', Technicians: '', Interruption_Logs: [active] }
    const repairRequestApi = { get: vi.fn().mockRejectedValue(new Error('offline')) }
    const saveJob = vi.fn().mockResolvedValueOnce({ ...source, updated_at: 'U2' })
    const d = deps({ interruptionJob: source, saveJob, repairRequests: [snapshotReq], repairRequestApi })

    await stopInterruption({ ...d, logId: 'INT-60B', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0].Technicians).toBe('')
    expect(d.toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานเป้าหมายไม่สำเร็จ',
      'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง'
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BUG-061: target WO proved missing by list() restores source techs', async () => {
    const active = {
      id: 'INT-61', is_active: true, end_time: null, pulled_techs: ['ช่างA'],
      target_job_id: 'T61-MISSING', start_time: '2026-11-01T08:00:00.000Z',
    }
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([active]),
    }
    const workOrderApi = {
      get: vi.fn(async (id) => (id === 'J1' ? live : null)),
      list: vi.fn().mockResolvedValue([live]),
    }
    const saveJob = vi.fn().mockResolvedValueOnce({ ...live, updated_at: 'U2' })
    const d = deps({ interruptionJob: live, allJobs: [live], saveJob, workOrderApi })

    await stopInterruption({ ...d, logId: 'INT-61', returnTechsToJob: true })

    expect(workOrderApi.list).toHaveBeenCalled()
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0].Technicians).toBe('ช่างA')
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.warning).not.toHaveBeenCalled()
  })

  it('BUG-061: a failed list() check still skips and warns', async () => {
    const active = {
      id: 'INT-61B', is_active: true, end_time: null, pulled_techs: ['ช่างA'],
      target_job_id: 'T61-FAIL', start_time: '2026-11-01T08:00:00.000Z',
    }
    const live = {
      id: 'J1', updated_at: 'U1', Status: 'WAITING_TECH', Technicians: '',
      Interruption_Logs: JSON.stringify([active]),
    }
    const workOrderApi = {
      get: vi.fn(async (id) => (id === 'J1' ? live : null)),
      list: vi.fn().mockRejectedValue(new Error('offline')),
    }
    const saveJob = vi.fn().mockResolvedValueOnce({ ...live, updated_at: 'U2' })
    const d = deps({ interruptionJob: live, allJobs: [live], saveJob, workOrderApi })

    await stopInterruption({ ...d, logId: 'INT-61B', returnTechsToJob: true })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0].Technicians).toBe('')
    expect(d.toast.warning).toHaveBeenCalledWith('บันทึกงานเป้าหมายไม่สำเร็จ', 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่')
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BUG-062: a pending repair task wrapper resolves the real RR and starts successfully', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: {
        id: 'rr-real-1', request_no: 'RR202612-0101', status: 'IN_PROGRESS',
        technician_name: 'ช่างเดิม, ช่าง1', updated_at: 'R2',
      },
    })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockResolvedValueOnce({ action: 'none' })
    const rawReq = {
      id: 'rr-real-1', request_no: 'RR202612-0101', status: 'APPROVED',
      technician_name: 'ช่างเดิม', updated_at: 'R1', mc: 'MC-50', machine_mc: 'MC-50',
    }
    const targetTask = {
      id: 'req-RR202612-0101', refId: 'RR202612-0101', source: 'REPAIR_REQUEST',
      reqId: 'rr-real-1', status: 'APPROVED', mc: 'MC-50', raw: rawReq,
    }
    const repairRequestApi = {
      get: vi.fn(async (id) => (id === 'rr-real-1' ? rawReq : null)),
    }
    const d = deps({
      interruptionTaskName: 'ช่วยงาน RR202612-0101',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [],
      repairRequestApi,
      targetInfo: { reqId: 'rr-real-1', mc: 'MC-50' },
      targetJob: targetTask,
    })

    await startInterruption(d)

    expect(repairRequestApi.get).toHaveBeenCalledWith('rr-real-1')
    expect(repairModule.updateRepairRequest).toHaveBeenCalledWith(
      'rr-real-1',
      expect.objectContaining({ technician_name: 'ช่างเดิม, ช่าง1' }),
      expect.objectContaining({ expectedUpdatedAt: 'R1' })
    )
    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.toast.error).not.toHaveBeenCalled()
  })

  it('BUG-062: a raw RR target keeps its id behavior unchanged', async () => {
    vi.mocked(repairModule.updateRepairRequest).mockResolvedValueOnce({
      ok: true,
      data: {
        id: 'rr-raw-1', request_no: 'RR202612-0102', status: 'IN_PROGRESS',
        technician_name: 'ช่าง1', updated_at: 'R2',
      },
    })
    vi.mocked(repairModule.syncRepairWorkOrderRecord).mockResolvedValueOnce({ action: 'none' })
    const rawReq = {
      source: 'REPAIR_REQUEST', id: 'rr-raw-1', reqId: 'rr-raw-1',
      request_no: 'RR202612-0102', status: 'APPROVED', technician_name: '', updated_at: 'R1', mc: 'MC-51',
    }
    const repairRequestApi = {
      get: vi.fn(async (id) => (id === 'rr-raw-1' ? rawReq : null)),
    }
    const d = deps({
      interruptionTaskName: 'ช่วยงาน RR202612-0102',
      setInterruptionTaskName: vi.fn(),
      selectedTechs: ['ช่าง1'],
      repairRequests: [],
      repairRequestApi,
      targetInfo: { reqId: 'rr-raw-1', mc: 'MC-51' },
      targetJob: rawReq,
    })

    await startInterruption(d)

    expect(repairRequestApi.get).toHaveBeenCalledWith('rr-raw-1')
    expect(repairModule.updateRepairRequest).toHaveBeenCalledWith(
      'rr-raw-1',
      expect.objectContaining({ technician_name: 'ช่าง1' }),
      expect.objectContaining({ expectedUpdatedAt: 'R1' })
    )
  })

  it('BUG-063: stop clamps end_time and resumed_at to a future-skewed start_time', async () => {
    const futureStart = new Date(Date.now() + 10 * 60 * 1000).toISOString()
    const active = {
      id: 'INT-63', task_name: 'อนาคต', is_active: true, end_time: null,
      pulled_techs: [], start_time: futureStart,
    }
    const source = { ...job, Status: 'IN_PROGRESS', Interruption_Logs: [active] }
    const d = deps({ interruptionJob: source })

    await stopInterruption({ ...d, logId: 'INT-63', returnTechsToJob: true })

    const savedLog = d.saveJob.mock.calls[0][0].Interruption_Logs[0]
    expect(savedLog.end_time).toBe(futureStart)
    expect(savedLog.resumed_at).toBe(futureStart)
    expect(savedLog.duration_minutes).toBe(0)
    expect(savedLog.duration_hours).toBe(0)
  })
})


// BUG-075 remainder: post-live-read deleted rows on interruption writes map to
// the Thai deleted-row warning and clear the stale modal job.
describe('BUG-075 remainder: interruption write catches map deleted rows', () => {
  const missingRow = () => Object.assign(
    new Error('JSON object requested, multiple (or no) rows returned'),
    { code: 'PGRST116' }
  )

  it('start: maps a post-live-read missing-row source save error to the deleted-row warning and clears the job', async () => {
    const live = { ...job, id: 'job-075-start', Status: 'IN_PROGRESS', updated_at: 'U1' }
    const d = deps({
      interruptionJob: { ...live },
      interruptionTaskName: 'งานแทรก',
      setInterruptionTaskName: vi.fn(),
      saveJob: vi.fn().mockRejectedValue(missingRow()),
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
    })

    await startInterruption({ ...d, taskName: 'งานแทรก', selectedTechs: [] })

    expect(d.toast.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).toHaveBeenLastCalledWith(null)
  })

  it('addManual: maps a post-live-read missing-row save error to the deleted-row warning and clears the job', async () => {
    const live = { ...job, id: 'job-075-add', Status: 'IN_PROGRESS', updated_at: 'U1', StartTimestamp: new Date(Date.now() - 3600_000).toISOString() }
    const d = deps({
      interruptionJob: { ...live },
      interruptionTaskName: 'งานแทรกย้อนหลัง',
      interruptionManualMins: '30',
      interruptionManualNotes: '',
      setInterruptionTaskName: vi.fn(),
      setInterruptionManualMins: vi.fn(),
      setInterruptionManualNotes: vi.fn(),
      setShowManualAdd: vi.fn(),
      saveJob: vi.fn().mockRejectedValue(missingRow()),
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
    })

    await addManualInterruption(d)

    expect(d.toast.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).toHaveBeenLastCalledWith(null)
  })

  it('delete: maps a post-live-read missing-row save error to the deleted-row warning and clears the job', async () => {
    const live = {
      ...job, id: 'job-075-delint', Status: 'IN_PROGRESS', updated_at: 'U1',
      Interruption_Logs: [{ id: 'INT-075', task_name: 'งานแทรก', is_active: false }],
    }
    const d = deps({
      interruptionJob: { ...live },
      canDelete: true,
      logId: 'INT-075',
      saveJob: vi.fn().mockRejectedValue(missingRow()),
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
    })

    await deleteInterruption(d)

    expect(d.toast.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.setInterruptionJob).toHaveBeenLastCalledWith(null)
  })
})

describe('BN-5 regression: deleteInterruption reverse-sync and terminal source guard', () => {
  it('reverse-syncs the linked repair request after deleting an open interruption log', async () => {
    const syncSpy = vi.mocked(repairModule.syncWorkOrderToRepairRequest)
    syncSpy.mockClear()
    syncSpy.mockResolvedValue({ action: 'none', record: null })
    const source = {
      id: 'wo-bn5',
      Job_ID: 'JOB-BN5',
      Status: 'IN_PROGRESS',
      Technicians: '',
      request_no: 'RR-BN5-1',
      updated_at: 'U1',
      Interruption_Logs: [
        {
          id: 'INT-BN5',
          is_active: true,
          pulled_techs: ['ช่าง1'],
          start_time: '2026-12-01T08:00:00.000Z',
        },
      ],
    }
    const saveJob = vi.fn().mockResolvedValue({ ...source, updated_at: 'U2' })
    const d = deps({
      interruptionJob: source,
      saveJob,
      repairRequests: [{ id: 'rr-bn5', request_no: 'RR-BN5-1', status: 'WAITING_TECH', technician_name: '' }],
      repairsLoaded: true,
      repairRequestApi: {},
      onRepairChanged: vi.fn(),
      workOrderApi: { get: vi.fn().mockResolvedValue(source) },
    })

    await deleteInterruption({ ...d, logId: 'INT-BN5' })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(syncSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'wo-bn5',
        Status: 'IN_PROGRESS',
        Technicians: 'ช่าง1',
      }),
      expect.objectContaining({
        repairsLoaded: true,
      })
    )
  })

  it('does not restore technicians into a terminal source work order', async () => {
    const source = {
      id: 'wo-bn5-terminal',
      Job_ID: 'JOB-BN5T',
      Status: 'COMPLETED',
      Technicians: 'ช่าง2',
      EndTimestamp: '2026-12-01T09:00:00.000Z',
      updated_at: 'U1',
      Interruption_Logs: [
        {
          id: 'INT-BN5T',
          is_active: true,
          pulled_techs: ['ช่าง1'],
          start_time: '2026-12-01T08:00:00.000Z',
        },
      ],
    }
    const saveJob = vi.fn().mockResolvedValue({ ...source, updated_at: 'U2', Interruption_Logs: [] })
    const d = deps({
      interruptionJob: source,
      saveJob,
      workOrderApi: { get: vi.fn().mockResolvedValue(source) },
    })

    await deleteInterruption({ ...d, logId: 'INT-BN5T' })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('COMPLETED')
    expect(saved.Technicians).toBe('ช่าง2')
    expect(saved.Interruption_Logs).toEqual([])
  })
})
