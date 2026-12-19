import { describe, it, expect, vi, beforeEach } from 'vitest'
import { startJob, completeJob, quickStatusChange, resolveLinkedRepairRequestId, resolveInterruptionBusyExemptIds } from './workOrderSubmitHandlers'
import { encodeWorkOrderForDb, generateJobId } from '../../api/entities'
import { REOPEN_CLEAR_FIELDS } from './workOrderInterruptions'
import { claimTechnicianLocks, commitTechnicianLocks, releaseTechnicianLocks } from '../../api/techLockClient'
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

// Behavior locks: the moved handlers must act exactly as the in-component
// versions did — same guards, same payloads, same setter/toast sequences.
function toast() {
  return { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }
}

function startDeps(over = {}) {
  const setters = {
    setSubmittingStart: vi.fn(), setMc: vi.fn(), setKi: vi.fn(), setDesign: vi.fn(),
    setRollNo: vi.fn(), setJobType: vi.fn(), setProblemCause: vi.fn(), setSelectedTechs: vi.fn(),
    setComment: vi.fn(), setStatus: vi.fn(), setCreateModalOpen: vi.fn(),
    setIsWaitingTech: vi.fn(),
  }
  return {
    e: { preventDefault: vi.fn() }, submittingStart: false,
    mc: 'GK1-01', ki: 'KI-1', selectedTechs: ['ช่างA'], status: 'IN_PROGRESS',
    comment: '', design: '', rollNo: '', jobType: 'REPAIR', problemCause: '',
    allJobs: [], user: { username: 'admin' }, saveJob: vi.fn().mockResolvedValue({}),
    technicians: [], systemUsers: [], cylinders: [], toast: toast(), isWaitingTech: false, ...setters, ...over,
  }
}

describe('workOrderSubmitHandlers behavior', () => {
  it('start: validates MC/KI/techs before saving', async () => {
    const d = startDeps({ mc: '  ' })
    await startJob(d)
    expect(d.toast.error).toHaveBeenCalled()
    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.e.preventDefault).toHaveBeenCalled()

    const busy = startDeps({ submittingStart: true })
    await startJob(busy)
    expect(busy.saveJob).not.toHaveBeenCalled()

    const noTechs = startDeps({ selectedTechs: [], isWaitingTech: false, status: 'IN_PROGRESS' })
    await startJob(noTechs)
    expect(noTechs.toast.error).toHaveBeenCalledWith('กรุณาเลือกช่างผู้ปฏิบัติงานอย่างน้อย 1 คน หรือติ๊ก "รอช่าง"')
    expect(noTechs.saveJob).not.toHaveBeenCalled()
  })

  it('start: allows saving with 0 techs when isWaitingTech is true', async () => {
    const d = startDeps({
      selectedTechs: [],
      isWaitingTech: true,
      status: 'WAITING_TECH',
    })
    await startJob(d)

    expect(d.saveJob).toHaveBeenCalled()
    const payload = d.saveJob.mock.calls[0][0]
    expect(payload.MC).toBe('GK1-01')
    expect(payload.Technicians).toBe('')
    expect(payload.Status).toBe('WAITING_TECH')
    expect(d.setIsWaitingTech).toHaveBeenCalledWith(false)
    expect(d.setCreateModalOpen).toHaveBeenCalledWith(false)
  })

  it('start: saves the payload and resets the form', async () => {
    const d = startDeps()
    await startJob(d)

    const payload = d.saveJob.mock.calls[0][0]
    expect(payload.MC).toBe('GK1-01')
    expect(payload.Technicians).toBe('ช่างA')
    expect(payload.Status).toBe('IN_PROGRESS')
    expect(payload.Comment).toBe('เปิดใบสั่งงาน')
    expect(d.setJobType).toHaveBeenCalledWith('REPAIR')
    expect(d.setCreateModalOpen).toHaveBeenCalledWith(false)
    expect(d.setSubmittingStart).toHaveBeenLastCalledWith(false)
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('start: retries once with a fresh Job ID when the create collides on WO_ID', async () => {
    const d = startDeps()
    d.workOrderApi = { list: vi.fn().mockResolvedValue([{ Job_ID: generateJobId([]) }]) }
    d.saveJob
      .mockRejectedValueOnce(new Error('D1_ERROR: UNIQUE constraint failed: workorders.WO_ID'))
      .mockResolvedValueOnce({})

    await startJob(d)

    expect(d.workOrderApi.list).toHaveBeenCalledTimes(1)
    expect(d.saveJob).toHaveBeenCalledTimes(2)
    const first = d.saveJob.mock.calls[0][0]
    const second = d.saveJob.mock.calls[1][0]
    expect(second.Job_ID).not.toBe(first.Job_ID)
    expect(second.WO_ID).toBe(second.Job_ID)
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalledWith('เปิดใบสั่งงานสำเร็จ', expect.stringContaining(second.Job_ID))
  })

  it('start: retries on a Postgres duplicate-key error as well', async () => {
    const d = startDeps()
    d.workOrderApi = { list: vi.fn().mockResolvedValue([{ Job_ID: generateJobId([]) }]) }
    d.saveJob
      .mockRejectedValueOnce(new Error('duplicate key value violates unique constraint "workorders_WO_ID_key"'))
      .mockResolvedValueOnce({})

    await startJob(d)

    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(d.saveJob.mock.calls[1][0].Job_ID).not.toBe(d.saveJob.mock.calls[0][0].Job_ID)
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('start: does not retry on an unrelated duplicate-key error', async () => {
    const d = startDeps()
    d.workOrderApi = { list: vi.fn().mockResolvedValue([]) }
    d.saveJob.mockRejectedValue(
      new Error('duplicate key value violates unique constraint "repair_requests_request_no_key"')
    )

    await startJob(d)

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.workOrderApi.list).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith('ไม่สามารถเปิดใบสั่งงานได้', expect.stringContaining('duplicate key'))
  })

  it('start: maps a second WO_ID collision to a friendly Thai message', async () => {
    const d = startDeps()
    d.workOrderApi = { list: vi.fn().mockResolvedValue([{ Job_ID: generateJobId([]) }]) }
    d.saveJob.mockRejectedValue(new Error('UNIQUE constraint failed: workorders.WO_ID'))

    await startJob(d)

    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith('เปิดใบสั่งงานไม่สำเร็จ', expect.stringContaining('ซ้ำ'))
    expect(d.setSubmittingStart).toHaveBeenLastCalledWith(false)
  })

  it('complete: guards, saves with duration fields, closes the modal', async () => {
    const t = toast()
    const base = {
      compSubmitting: false, compEndDate: '2026-11-06', compEndTime: '16:00',
      compCalcDuration: { netHoursDecimal: 8, netDurationText: '8 ชม.' },
      saveJob: vi.fn().mockResolvedValue({}), setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(), setCompJob: vi.fn(), toast: t,
      user: { username: 'admin' }, cylinders: [],
    }
    await completeJob({ ...base, compSubmitting: true, compJob: { Job_ID: 'J' } })
    expect(base.saveJob).not.toHaveBeenCalled()

    await completeJob({ ...base, compJob: { Job_ID: 'JOB-001', JobType: 'REPAIR' } })
    const payload = base.saveJob.mock.calls[0][0]
    expect(payload.Status).toBe('COMPLETED')
    expect(payload.WorkingHoursDecimal).toBe(8)
    expect(base.setCompleteModalOpen).toHaveBeenCalledWith(false)
    expect(base.setCompJob).toHaveBeenCalledWith(null)
    expect(t.success).toHaveBeenCalled()
  })

  it('quickStatusChange: no-ops on same status, routes completion to the modal', async () => {
    const t = toast()
    const openCompleteModal = vi.fn()
    const saveJob = vi.fn().mockResolvedValue({})
    const job = { id: '1', Job_ID: 'JOB-001', Status: 'IN_PROGRESS', JobType: 'REPAIR' }

    await quickStatusChange({ job: null, nextStatusCode: 'COMPLETED', canEdit: true, openCompleteModal, saveJob, toast: t, user: { role: 'admin' }, cylinders: [] })
    expect(saveJob).not.toHaveBeenCalled()

    await quickStatusChange({ job, nextStatusCode: 'IN_PROGRESS', canEdit: true, openCompleteModal, saveJob, toast: t, user: { role: 'admin' }, cylinders: [] })
    expect(saveJob).not.toHaveBeenCalled()
    expect(openCompleteModal).not.toHaveBeenCalled()

    await quickStatusChange({ job, nextStatusCode: 'COMPLETED', canEdit: true, openCompleteModal, saveJob, toast: t, user: { role: 'admin' }, cylinders: [] })
    expect(openCompleteModal).toHaveBeenCalledWith(job)
    expect(saveJob).not.toHaveBeenCalled()
  })

  it('quickStatusChange: routes CANCELLED to the reason modal with the live job instead of saving', async () => {
    const t = toast()
    const openCancelModal = vi.fn()
    const saveJob = vi.fn().mockResolvedValue({})
    const snapshot = { id: 'J-c', Job_ID: 'JOB-C', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const live = { ...snapshot, Technicians: 'ช่างB', updated_at: 'U2' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }

    await quickStatusChange({
      job: snapshot,
      nextStatusCode: 'CANCELLED',
      canEdit: true,
      openCompleteModal: vi.fn(),
      openCancelModal,
      saveJob,
      toast: t,
      user: { role: 'admin' },
      cylinders: [],
      workOrderApi,
    })

    expect(openCancelModal).toHaveBeenCalledTimes(1)
    expect(openCancelModal).toHaveBeenCalledWith(live)
    expect(saveJob).not.toHaveBeenCalled()
  })

  it('quickStatusChange: clears end timestamps when reopening a COMPLETED job back to active', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const completedJob = {
      id: '2',
      Job_ID: 'JOB-002',
      Status: 'COMPLETED',
      JobType: 'REPAIR',
      Technicians: 'ช่างเอ',
      EndDate: '2026-11-10',
      EndTime: '17:00:00',
      EndTimestamp: '2026-11-10T10:00:00.000Z',
      DateEnd: '2026-11-10T10:00:00.000Z',
    }

    await quickStatusChange({
      job: completedJob,
      nextStatusCode: 'IN_PROGRESS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast: t,
      user: { username: 'admin' },
      cylinders: [],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('IN_PROGRESS')
    expect(saved.EndDate).toBe('')
    expect(saved.EndTime).toBe('')
    expect(saved.EndTimestamp).toBe('')
    expect(saved.DateEnd).toBe('')
  })

  it('complete: strips UI-only workorder fields before the D1 update', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const job = {
      id: 'wo-complete-1',
      WO_ID: 'JOB-COMPLETE-1',
      Job_ID: 'JOB-COMPLETE-1',
      MC: 'DA-343M',
      Status: 'IN_PROGRESS',
      Tech: 'kitsada(ช่าง)',
      Technicians: 'kitsada(ช่าง)',
      StartTime: '2026-12-07T03:10:25.000Z',
      DateStart: '2026-12-07T03:10:25.760Z',
      StartTimestamp: '2026-12-07T03:10:25.760Z',
      StartDate: '2026-12-07',
      JobType: 'REPAIR',
      Comment: 'เปิดใบสั่งงาน',
      DailyLogs: '[]',
    }

    await completeJob({
      compSubmitting: false,
      compJob: job,
      compEndDate: '2026-12-09',
      compEndTime: '09:19',
      compCalcDuration: {
        netHoursDecimal: 1,
        daysText: '1 วัน',
        grossHoursDecimal: 47.13,
        grossDurationText: '47 ชม. 8 นาที',
        offShiftHoursDecimal: 24,
        offShiftDurationText: '24 ชม.',
        sundayHoursDecimal: 0,
        sundayDurationText: '0 ชม.',
        lostHoursDecimal: 0,
        lostDurationText: '0 นาที',
      },
      saveJob,
      setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: t,
      user: { role: 'admin', username: 'admin' },
      cylinders: [],
      allJobs: [job],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const encoded = encodeWorkOrderForDb(saveJob.mock.calls[0][0])
    expect(encoded).not.toHaveProperty('Job_ID')
    expect(encoded).not.toHaveProperty('Technicians')
    expect(encoded).not.toHaveProperty('CompletedBy')
    expect(encoded).not.toHaveProperty('WorkingHoursDecimal')
    expect(encoded).not.toHaveProperty('StartTimestamp')
    expect(encoded).toHaveProperty('WO_ID', 'JOB-COMPLETE-1')
    expect(encoded).toHaveProperty('Status', 'COMPLETED')
    expect(encoded.Comment).toContain('<!--WO_META:')
  })

  it('complete: preserves concurrent technician edits from a live work order', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const snapshot = {
      id: 'wo-complete-live',
      WO_ID: 'JOB-COMPLETE-LIVE',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างเอ',
      Tech: 'ช่างเอ',
      StartTime: '2026-12-07T03:10:25.000Z',
    }
    const live = { ...snapshot, Technicians: 'ช่างเอ, ช่างบี', Tech: 'ช่างเอ, ช่างบี' }

    await completeJob({
      compSubmitting: false,
      compJob: snapshot,
      compEndDate: '2026-12-09',
      compEndTime: '09:19',
      compCalcDuration: {
        netHoursDecimal: 1, daysText: '1 วัน', grossHoursDecimal: 47.13, grossDurationText: '47 ชม. 8 นาที',
        offShiftHoursDecimal: 24, offShiftDurationText: '24 ชม.', sundayHoursDecimal: 0,
        sundayDurationText: '0 ชม.', lostHoursDecimal: 0, lostDurationText: '0 นาที',
      },
      saveJob,
      setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: t,
      user: { role: 'admin', username: 'admin' },
      cylinders: [],
      allJobs: [snapshot],
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
    })

    // The legacy live row carries no version, so the save stays absolute.
    expect(saveJob).toHaveBeenCalledWith(expect.objectContaining({
      Technicians: 'ช่างเอ, ช่างบี',
    }), { expectedUpdatedAt: undefined })
  })

  it('complete: recomputes the duration from a live interruption missing from the snapshot', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const snapshot = {
      id: 'wo-complete-live-log',
      Job_ID: 'JOB-COMPLETE-LIVE-LOG',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างเอ',
      Tech: 'ช่างเอ',
      StartTimestamp: '2026-12-07T01:00:00.000Z',
      Interruption_Logs: [],
      updated_at: 'U0',
    }
    const liveLog = {
      id: 'INT-LIVE',
      task_name: 'งานแทรก',
      is_active: true,
      start_time: '2026-12-07T02:00:00.000Z',
    }
    const live = { ...snapshot, Interruption_Logs: [liveLog], updated_at: 'U1' }

    await completeJob({
      compSubmitting: false,
      compJob: snapshot,
      compEndDate: '2026-12-07',
      compEndTime: '17:00',
      // Deliberately stale: the modal never saw the interruption the live row added.
      compCalcDuration: {
        netHoursDecimal: 9, daysText: '0 วัน', grossHoursDecimal: 9, grossDurationText: '9 ชม.',
        offShiftHoursDecimal: 0, offShiftDurationText: '0 นาที', sundayHoursDecimal: 0,
        sundayDurationText: '0 นาที', lostHoursDecimal: 0, lostDurationText: '0 นาที',
      },
      saveJob,
      setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: t,
      user: { role: 'admin', username: 'admin' },
      cylinders: [],
      allJobs: [snapshot],
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    const saved = saveJob.mock.calls[0][0]
    // The closure still runs: the live entry is stopped at the completion time.
    expect(saved.Interruption_Logs[0]).toMatchObject({ id: 'INT-LIVE', is_active: false })
    expect(saved.Interruption_Logs[0].end_time).toBeTruthy()
    // 08:00–17:00 Thai shift with 09:00–17:00 interrupted = 8 lost hours, 1 net hour.
    // The stale memo's `0`/`9` must not win.
    expect(saved.LostDurationHours).toBe(8)
    expect(saved.LostDurationText).toContain('ชม.')
    expect(saved.WorkingHoursDecimal).toBe(1)
    expect(t.success).toHaveBeenCalled()
    expect(t.error).not.toHaveBeenCalled()
  })

  it('complete: keeps the modal-calculated duration when the live logs match the snapshot', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const snapshot = {
      id: 'wo-complete-same-log',
      Job_ID: 'JOB-COMPLETE-SAME-LOG',
      Status: 'IN_PROGRESS',
      StartTimestamp: '2026-12-07T01:00:00.000Z',
      Interruption_Logs: [{
        id: 'INT-SAME',
        is_active: false,
        start_time: '2026-12-07T02:00:00.000Z',
        end_time: '2026-12-07T03:00:00.000Z',
      }],
      updated_at: 'U0',
    }
    const live = { ...snapshot, updated_at: 'U1' }

    await completeJob({
      compSubmitting: false,
      compJob: snapshot,
      compEndDate: '2026-12-07',
      compEndTime: '17:00',
      compCalcDuration: {
        netHoursDecimal: 3, daysText: '0 วัน', grossHoursDecimal: 9, grossDurationText: '9 ชม.',
        offShiftHoursDecimal: 0, offShiftDurationText: '0 นาที', sundayHoursDecimal: 0,
        sundayDurationText: '0 นาที', lostHoursDecimal: 0.5, lostDurationText: '30 นาที',
      },
      saveJob,
      setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: t,
      user: { role: 'admin', username: 'admin' },
      cylinders: [],
      allJobs: [snapshot],
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    const saved = saveJob.mock.calls[0][0]
    // Equal logs keep the memo values byte-for-byte, even though the live row
    // differs elsewhere (updated_at).
    expect(saved.WorkingHoursDecimal).toBe(3)
    expect(saved.LostDurationHours).toBe(0.5)
    expect(t.error).not.toHaveBeenCalled()
  })

  it('complete: blocks unauthorized user from completing the job', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const base = {
      compSubmitting: false,
      compJob: { Job_ID: 'JOB-001', Technicians: 'ช่างกริช' },
      compEndDate: '2026-11-20',
      compEndTime: '17:00',
      compCalcDuration: { netHoursDecimal: 8, netDurationText: '8 ชม.' },
      saveJob,
      setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: t,
      user: { role: 'technician', full_name: 'ช่างสมชาย' }, // Not assigned
      cylinders: [],
    }

    await completeJob(base)
    expect(t.error).toHaveBeenCalledWith('ไม่มีสิทธิ์กดจบงาน', expect.any(String))
    expect(saveJob).not.toHaveBeenCalled()
  })

  it('quickStatusChange: blocks unauthorized user from changing status to COMPLETED', async () => {
    const t = toast()
    const openCompleteModal = vi.fn()
    const saveJob = vi.fn().mockResolvedValue({})
    const job = { id: '1', Job_ID: 'JOB-001', Status: 'IN_PROGRESS', Technicians: 'ช่างกริช' }

    await quickStatusChange({
      job,
      nextStatusCode: 'COMPLETED',
      canEdit: true,
      openCompleteModal,
      saveJob,
      toast: t,
      user: { role: 'technician', full_name: 'ช่างสมชาย' }, // Not assigned
      cylinders: [],
    })

    expect(t.warning).toHaveBeenCalledWith('ไม่มีสิทธิ์จบงาน', expect.any(String))
    expect(openCompleteModal).not.toHaveBeenCalled()
    expect(saveJob).not.toHaveBeenCalled()
  })

  it('quickStatusChange: clears duration stats on reopen, clears techs on WAITING_TECH, and blocks WAITING_TECH -> IN_PROGRESS with 0 techs', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})

    // 1. Reopen clears cached duration/hours/CompletedBy
    await quickStatusChange({
      job: {
        id: 'r1', Job_ID: 'JOB-R1', Status: 'COMPLETED', Technicians: 'ช่างเอ',
        EndDate: '2026-11-10', WorkingDurationText: '2 วัน', WorkingHoursDecimal: 24, Duration: 24, CompletedBy: 'ช่างเอ',
      },
      nextStatusCode: 'IN_PROGRESS', canEdit: true, openCompleteModal: vi.fn(),
      saveJob, toast: t, user: { username: 'admin' }, cylinders: [],
    })
    expect(saveJob.mock.calls[0][0]).toMatchObject({
      Status: 'IN_PROGRESS', WorkingDurationText: '', WorkingHoursDecimal: null, Duration: null, CompletedBy: '',
    })

    // 2. Switching to WAITING_TECH clears assigned techs
    await quickStatusChange({
      job: { id: 'r2', Job_ID: 'JOB-R2', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ', Tech: 'ช่างเอ' },
      nextStatusCode: 'WAITING_TECH', canEdit: true, openCompleteModal: vi.fn(),
      saveJob, toast: t, user: { username: 'admin' }, cylinders: [],
    })
    expect(saveJob.mock.calls[1][0]).toMatchObject({ Status: 'WAITING_TECH', Technicians: '', Tech: '' })

    // 3. Blocking WAITING_TECH -> IN_PROGRESS when 0 techs assigned
    saveJob.mockClear()
    await quickStatusChange({
      job: { id: 'r3', Job_ID: 'JOB-R3', Status: 'WAITING_TECH', Technicians: '' },
      nextStatusCode: 'IN_PROGRESS', canEdit: true, openCompleteModal: vi.fn(),
      saveJob, toast: t, user: { username: 'admin' }, cylinders: [],
    })
    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalled()
  })

  it('quickStatusChange: blocks resuming when an assigned tech is busy on another machine', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const job = { id: 'r4', Job_ID: 'JOB-R4', Status: 'WAITING_PARTS', Technicians: 'ช่างเอ' }
    const busyElsewhere = { id: 'r5', Job_ID: 'JOB-R5', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ', MC: 'MC-02' }

    await quickStatusChange({
      job,
      nextStatusCode: 'IN_PROGRESS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast: t,
      user: { username: 'admin' },
      cylinders: [],
      allJobs: [job, busyElsewhere],
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.any(String))
  })

  it('quickStatusChange: a WO linked to its own repair request is not blocked by that request', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const repairRequestApi = { update: vi.fn().mockResolvedValue({}) }
    const job = {
      id: 'wo-linked',
      Job_ID: 'JOB-RR-1',
      WO_ID: 'WO-RR202612-0001',
      Status: 'WAITING_PARTS',
      JobType: 'REPAIR',
      Technicians: 'ช่างเอ',
      Comment: JSON.stringify({
        synced_from_repair: true,
        request_no: 'RR202612-0001',
        req_id: 'rr-1',
      }),
    }
    const linkedRepair = {
      id: 'rr-1',
      request_no: 'RR202612-0001',
      status: 'APPROVED',
      repair_type: 'COMPLEX',
      technician_name: 'ช่างเอ',
      machine_mc: 'MC-01',
    }

    await quickStatusChange({
      job,
      nextStatusCode: 'IN_PROGRESS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast: t,
      user: { username: 'admin' },
      cylinders: [],
      allJobs: [job],
      repairRequests: [linkedRepair],
      repairsLoaded: true,
      repairRequestApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0].Status).toBe('IN_PROGRESS')
    expect(t.warning).not.toHaveBeenCalledWith('ช่างไม่ว่าง', expect.anything())
  })

  it('quickStatusChange: WO-RR code links the repair even when Comment metadata is absent', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const repairRequestApi = { update: vi.fn().mockResolvedValue({}) }
    const job = {
      id: 'wo-code-linked',
      WO_ID: 'WO-RR202612-0007',
      Job_ID: 'JOB-RR-7',
      Status: 'WAITING_PARTS',
      JobType: 'REPAIR',
      Technicians: 'ช่างเอ',
    }
    const linkedRepair = {
      id: 'rr-7',
      request_no: 'RR202612-0007',
      status: 'APPROVED',
      repair_type: 'COMPLEX',
      technician_name: 'ช่างเอ',
      machine_mc: 'MC-07',
    }

    await quickStatusChange({
      job,
      nextStatusCode: 'IN_PROGRESS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast: t,
      user: { username: 'admin' },
      cylinders: [],
      allJobs: [job],
      repairRequests: [linkedRepair],
      repairsLoaded: true,
      repairRequestApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(t.warning).not.toHaveBeenCalledWith('ช่างไม่ว่าง', expect.anything())
  })

  it('resolveLinkedRepairRequestId matches the availability map for _id-only repair rows', () => {
    const linked = { _id: 'rr-mongo', request_no: 'RR-1', technician_name: 'ช่างเอ' }
    const job = {
      id: 'wo-1',
      Status: 'WAITING_PARTS',
      Technicians: 'ช่างเอ',
      Comment: JSON.stringify({ synced_from_repair: true, req_id: 'rr-mongo' }),
    }

    expect(resolveLinkedRepairRequestId(job, [linked])).toBe('RR-1')
  })

  it('quickStatusChange: preserves concurrent technician edits from a live work order', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const snapshot = { id: 'wo-live-1', Job_ID: 'JOB-LIVE-1', Status: 'WAITING_PARTS', Technicians: 'ช่างเอ' }
    const live = { ...snapshot, Technicians: 'ช่างเอ, ช่างบี' }

    await quickStatusChange({
      job: snapshot,
      nextStatusCode: 'IN_PROGRESS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast: t,
      user: { username: 'admin' },
      cylinders: [],
      allJobs: [live],
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
    })

    // The legacy live row carries no version, so the save stays absolute.
    expect(saveJob).toHaveBeenCalledWith(expect.objectContaining({
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างเอ, ช่างบี',
    }), { expectedUpdatedAt: undefined })
  })

  it('quickStatusChange: an unrelated busy repair request still blocks the technician', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const job = {
      id: 'wo-linked-2',
      Job_ID: 'JOB-RR-2',
      WO_ID: 'WO-RR202612-0002',
      Status: 'WAITING_PARTS',
      JobType: 'REPAIR',
      Technicians: 'ช่างเอ',
      Comment: JSON.stringify({
        synced_from_repair: true,
        request_no: 'RR202612-0002',
        req_id: 'rr-2',
      }),
    }
    const linkedRepair = {
      id: 'rr-2',
      request_no: 'RR202612-0002',
      status: 'APPROVED',
      repair_type: 'COMPLEX',
      technician_name: 'ช่างบี',
    }
    const unrelatedBusyRepair = {
      id: 'rr-other',
      request_no: 'RR202612-0099',
      status: 'IN_PROGRESS',
      repair_type: 'COMPLEX',
      technician_name: 'ช่างเอ',
      machine_mc: 'MC-99',
    }

    await quickStatusChange({
      job,
      nextStatusCode: 'IN_PROGRESS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast: t,
      user: { username: 'admin' },
      cylinders: [],
      allJobs: [job],
      repairRequests: [linkedRepair, unrelatedBusyRepair],
      repairsLoaded: true,
      repairRequestApi: { update: vi.fn() },
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.any(String))
  })

  it('start: blocks non-assigned regular user from direct-creating COMPLETED job', async () => {
    const d = startDeps({
      status: 'COMPLETED',
      selectedTechs: ['ช่างกริช'],
      user: { role: 'technician', full_name: 'ช่างสมชาย' },
    })
    await startJob(d)
    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith('ไม่มีสิทธิ์จบงาน', expect.any(String))
  })

  it('complete: warns instead of silently returning when date/time is missing', async () => {
    const t = toast()
    const saveJob = vi.fn()
    await completeJob({
      compJob: { id: 'j-empty', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ' },
      compEndDate: '',
      compEndTime: '',
      compSubmitting: false,
      cylinders: [],
      saveJob,
      setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: t,
      user: { role: 'admin' },
    })
    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('กรุณาระบุวันและเวลาจบงาน', expect.any(String))
  })

  it('complete: clamps same-minute completion so EndTimestamp is never before StartTimestamp', async () => {
    const saveJob = vi.fn().mockResolvedValue({})
    const t = toast()
    const pad = (n) => String(n).padStart(2, '0')
    const startUtc = '2026-06-01T10:00:45.000Z'
    const startLocal = new Date(startUtc)
    const endDate = `${startLocal.getFullYear()}-${pad(startLocal.getMonth() + 1)}-${pad(startLocal.getDate())}`
    const endTime = `${pad(startLocal.getHours())}:${pad(startLocal.getMinutes())}`

    await completeJob({
      compJob: {
        id: 'j-same-min',
        Job_ID: 'JOB-SM',
        Status: 'IN_PROGRESS',
        Technicians: 'ช่างเอ',
        StartTimestamp: startUtc,
        created_at: startUtc,
        ProblemCause: 'เครื่องจักร',
      },
      compEndDate: endDate,
      compEndTime: endTime,
      compSubmitting: false,
      cylinders: [],
      saveJob,
      setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: t,
      user: { role: 'admin', full_name: 'Admin' },
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(new Date(saved.EndTimestamp).getTime()).toBeGreaterThanOrEqual(new Date(saved.StartTimestamp).getTime())
    expect(saved.WorkingHoursDecimal).toBeGreaterThanOrEqual(0)
  })

  it('complete: rejects an end time more than a minute before the start', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const setCompSubmitting = vi.fn()

    await completeJob({
      compJob: {
        id: 'j-bad-end',
        Job_ID: 'JOB-BAD-END',
        Status: 'IN_PROGRESS',
        Technicians: 'ช่างเอ',
        StartDate: '2026-12-12',
        StartTime: '2026-12-12T10:00:00',
        StartTimestamp: '2026-12-12T10:00:00',
      },
      compEndDate: '2026-12-12',
      compEndTime: '09:00',
      compSubmitting: false,
      cylinders: [],
      saveJob,
      setCompSubmitting,
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: t,
      user: { role: 'admin', username: 'admin' },
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(t.error).toHaveBeenCalledWith(
      'เวลาจบงานไม่ถูกต้อง',
      expect.stringContaining('ก่อนเวลาเริ่มงาน')
    )
    expect(setCompSubmitting).toHaveBeenLastCalledWith(false)
  })

  it('start: links the interruption log on the live source job without overwriting concurrent status/technicians', async () => {
    const staleSource = {
      id: 'src-live-1',
      Job_ID: 'JOB-SRC-1',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA, ช่างB',
      Interruption_Logs: [
        { id: 'INT-LINK', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    const liveSource = {
      ...staleSource,
      Status: 'WAITING_TECH',
      Technicians: 'ช่างB',
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveSource) }
    const d = startDeps({
      allJobs: [staleSource],
      workOrderApi,
      pendingInterruptionLink: { pulledFromJobId: 'src-live-1', interruptionLogId: 'INT-LINK' },
      setPendingInterruptionLink: vi.fn(),
    })

    await startJob(d)

    expect(d.saveJob).toHaveBeenCalledTimes(2)
    const created = d.saveJob.mock.calls[0][0]
    expect(workOrderApi.get).toHaveBeenCalledWith('src-live-1')
    const linked = d.saveJob.mock.calls[1][0]
    expect(linked.Status).toBe('WAITING_TECH')
    expect(linked.Technicians).toBe('ช่างB')
    expect(linked.Interruption_Logs).toHaveLength(1)
    expect(linked.Interruption_Logs[0].target_job_id).toBe(created.Job_ID)
    expect(d.setPendingInterruptionLink).toHaveBeenCalledWith(null)
  })

  it('quickStatusChange: saves with the live row updated_at as the CAS version', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const snapshot = { id: 'wo-cas-1', Job_ID: 'JOB-CAS-1', Status: 'WAITING_PARTS', Technicians: 'ช่างเอ', updated_at: 'U0' }
    const live = { ...snapshot, Technicians: 'ช่างเอ, ช่างบี', updated_at: 'U1' }

    await quickStatusChange({
      job: snapshot,
      nextStatusCode: 'IN_PROGRESS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast: t,
      user: { username: 'admin' },
      cylinders: [],
      allJobs: [live],
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
  })

  it('quickStatusChange: a RECORD_CONFLICT rejection surfaces through the existing error toast', async () => {
    const t = toast()
    const conflict = Object.assign(
      new Error('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่'),
      { code: 'RECORD_CONFLICT' },
    )
    const saveJob = vi.fn().mockRejectedValue(conflict)
    const job = { id: 'wo-cas-2', Job_ID: 'JOB-CAS-2', Status: 'WAITING_PARTS', Technicians: 'ช่างเอ', updated_at: 'U2' }

    await quickStatusChange({
      job,
      nextStatusCode: 'IN_PROGRESS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast: t,
      user: { username: 'admin' },
      cylinders: [],
      allJobs: [job],
    })

    expect(t.error).toHaveBeenCalledWith('ไม่สามารถอัปเดตสถานะใบสั่งงานได้', conflict.message)
    expect(t.success).not.toHaveBeenCalled()
  })

  it('complete: saves with the live row updated_at as the CAS version', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const snapshot = {
      id: 'wo-complete-cas',
      Job_ID: 'JOB-COMPLETE-CAS',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างเอ',
      Tech: 'ช่างเอ',
      StartTimestamp: '2026-12-07T03:10:25.760Z',
      updated_at: 'U0',
    }
    const live = { ...snapshot, Technicians: 'ช่างเอ, ช่างบี', Tech: 'ช่างเอ, ช่างบี', updated_at: 'U1' }

    await completeJob({
      compSubmitting: false,
      compJob: snapshot,
      compEndDate: '2026-12-09',
      compEndTime: '09:19',
      compCalcDuration: {
        netHoursDecimal: 1, daysText: '1 วัน', grossHoursDecimal: 47.13, grossDurationText: '47 ชม. 8 นาที',
        offShiftHoursDecimal: 24, offShiftDurationText: '24 ชม.', sundayHoursDecimal: 0,
        sundayDurationText: '0 ชม.', lostHoursDecimal: 0, lostDurationText: '0 นาที',
      },
      saveJob,
      setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: t,
      user: { role: 'admin', username: 'admin' },
      cylinders: [],
      allJobs: [snapshot],
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
  })

  it('start: saves the interruption link with the live source updated_at as the CAS version', async () => {
    const staleSource = {
      id: 'src-cas-1',
      Job_ID: 'JOB-SRC-CAS',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      updated_at: 'U0',
      Interruption_Logs: [
        { id: 'INT-CAS', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    const liveSource = { ...staleSource, Status: 'WAITING_TECH', updated_at: 'U1' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveSource) }
    const d = startDeps({
      allJobs: [staleSource],
      workOrderApi,
      pendingInterruptionLink: { pulledFromJobId: 'src-cas-1', interruptionLogId: 'INT-CAS' },
      setPendingInterruptionLink: vi.fn(),
    })

    await startJob(d)

    expect(d.saveJob).toHaveBeenCalledTimes(2)
    // Creating the new work order stays an absolute write (no prior version).
    expect(d.saveJob.mock.calls[0][1]).toBeUndefined()
    // The link patches the live source row with its live version.
    expect(d.saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U1' })
    const linked = d.saveJob.mock.calls[1][0]
    expect(linked.Status).toBe('WAITING_TECH')
    expect(linked.Interruption_Logs[0].target_job_id).toBe(d.saveJob.mock.calls[0][0].Job_ID)
  })

  it('start: rolls back the just-created work order and keeps the pending link when the interruption link fails (G4)', async () => {
    const liveSource = {
      id: 'src-live-2',
      Job_ID: 'JOB-SRC-2',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างB',
      Interruption_Logs: [
        { id: 'INT-LINK-2', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveSource) }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ id: 'wo-new-2', Job_ID: 'JOB-NEW-2' })
      .mockRejectedValueOnce(new Error('link failed'))
    const removeJob = vi.fn().mockResolvedValue({})
    const d = startDeps({
      allJobs: [liveSource],
      workOrderApi,
      saveJob,
      removeJob,
      pendingInterruptionLink: { pulledFromJobId: 'src-live-2', interruptionLogId: 'INT-LINK-2' },
      setPendingInterruptionLink: vi.fn(),
    })

    await startJob(d)

    expect(removeJob).toHaveBeenCalledWith('wo-new-2')
    expect(d.toast.error).toHaveBeenCalledWith(
      'เชื่อมโยงงานแทรกไม่สำเร็จ',
      expect.stringContaining('เริ่มงานแทรกอีกครั้ง')
    )
    // No success, no form reset/close: the flow aborts so the user can retry.
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setCreateModalOpen).not.toHaveBeenCalled()
    // The source log is still active and the pending link is kept for the retry.
    expect(liveSource.Interruption_Logs[0].target_job_id).toBeUndefined()
    expect(d.setPendingInterruptionLink).not.toHaveBeenCalled()
    expect(d.setSubmittingStart).toHaveBeenLastCalledWith(false)
  })

  it('start: warns strongly and keeps the pending link when the work-order rollback delete fails (G4)', async () => {
    const liveSource = {
      id: 'src-live-3',
      Job_ID: 'JOB-SRC-3',
      Status: 'IN_PROGRESS',
      Interruption_Logs: [
        { id: 'INT-LINK-3', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveSource) }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ id: 'wo-new-3', Job_ID: 'JOB-NEW-3' })
      .mockRejectedValueOnce(new Error('link failed'))
    const removeJob = vi.fn().mockRejectedValue(new Error('delete failed'))
    const d = startDeps({
      allJobs: [liveSource],
      workOrderApi,
      saveJob,
      removeJob,
      pendingInterruptionLink: { pulledFromJobId: 'src-live-3', interruptionLogId: 'INT-LINK-3' },
      setPendingInterruptionLink: vi.fn(),
    })

    await startJob(d)

    expect(removeJob).toHaveBeenCalledWith('wo-new-3')
    expect(d.toast.error).toHaveBeenCalledWith(
      'เชื่อมโยงงานแทรกไม่สำเร็จ',
      expect.stringContaining('ไม่สามารถลบใบสั่งงาน')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setCreateModalOpen).not.toHaveBeenCalled()
    expect(d.setPendingInterruptionLink).not.toHaveBeenCalled()
  })

  it('start: skips the link without deleting the created work order when the source row or log is gone', async () => {
    const cases = [
      {
        label: 'missing source',
        allJobs: [],
        liveSource: null,
      },
      {
        label: 'missing log',
        allJobs: [{ id: 'src-gone', Job_ID: 'JOB-SRC-GONE', Interruption_Logs: [] }],
        liveSource: { id: 'src-gone', Job_ID: 'JOB-SRC-GONE', Interruption_Logs: [] },
      },
    ]

    await Promise.all(cases.map(async (testCase) => {
      const saveJob = vi.fn().mockResolvedValue({ id: `wo-new-${testCase.label}`, Job_ID: 'JOB-NEW-SKIP' })
      const removeJob = vi.fn()
      const d = startDeps({
        allJobs: testCase.allJobs,
        workOrderApi: { get: vi.fn().mockResolvedValue(testCase.liveSource) },
        saveJob,
        removeJob,
        pendingInterruptionLink: { pulledFromJobId: 'src-gone', interruptionLogId: 'INT-GONE' },
        setPendingInterruptionLink: vi.fn(),
      })

      await startJob(d)

      // No delete, no retry loop: the create stays successful and the stale
      // pending link is cleared.
      expect(removeJob).not.toHaveBeenCalled()
      expect(saveJob).toHaveBeenCalledTimes(1)
      expect(d.toast.success).toHaveBeenCalled()
      expect(d.toast.error).not.toHaveBeenCalled()
      expect(d.setPendingInterruptionLink).toHaveBeenCalledWith(null)
      expect(d.setCreateModalOpen).toHaveBeenCalledWith(false)
    }))
  })
})

describe('Work Orders availability & reopen guards (BUG-005, 012, 015, 016, 024)', () => {
  it('BUG-005: reopening a CANCELLED row that was completed clears every completion field', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const cancelled = {
      id: 'wo-cancelled', Job_ID: 'JOB-CAN', Status: 'CANCELLED', Technicians: 'ช่างเอ',
      EndDate: '2026-11-10', EndTime: '17:00:00', EndTimestamp: '2026-11-10T10:00:00.000Z',
      DateEnd: '2026-11-10T10:00:00.000Z', WorkingDurationText: '2 วัน',
      WorkingHoursDecimal: 16, Duration: 16, GrossDurationHours: 20,
      GrossDurationText: '2 วัน 4 ชม.', OffShiftDurationHours: 1, OffShiftDurationText: '1 ชม.',
      SundayDurationHours: 0, SundayDurationText: '0 ชม.', LostDurationHours: 3, LostDurationText: '3 ชม.',
      CompletedBy: 'ช่างเอ',
    }

    await quickStatusChange({
      job: cancelled, nextStatusCode: 'IN_PROGRESS', canEdit: true, openCompleteModal: vi.fn(),
      saveJob, toast: t, user: { username: 'admin' }, cylinders: [],
      allJobs: [cancelled], repairsLoaded: true,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('IN_PROGRESS')
    for (const [key, cleared] of Object.entries(REOPEN_CLEAR_FIELDS)) {
      expect(saved[key]).toEqual(cleared)
    }
    for (const key of ['GrossDurationText', 'OffShiftDurationText', 'SundayDurationText', 'LostDurationText']) {
      expect(saved[key]).toBe('')
    }
  })

  it('BUG-015: reopening a COMPLETED row with no technicians warns and does not save', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const completed = {
      id: 'wo-reopen-none', Job_ID: 'JOB-REOPEN-NONE', Status: 'COMPLETED', Technicians: '',
      EndTimestamp: '2026-11-10T10:00:00.000Z', EndDate: '2026-11-10',
    }

    await quickStatusChange({
      job: completed, nextStatusCode: 'IN_PROGRESS', canEdit: true, openCompleteModal: vi.fn(),
      saveJob, toast: t, user: { username: 'admin' }, cylinders: [],
      allJobs: [completed], repairsLoaded: true,
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('กรุณาระบุช่างในหน้าแก้ไขใบสั่งงาน', expect.any(String))
  })

  it('BUG-015: reopening a COMPLETED row whose technician is busy elsewhere warns and does not save', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const completed = {
      id: 'wo-reopen-busy', Job_ID: 'JOB-REOPEN-BUSY', Status: 'COMPLETED', Technicians: 'ช่างเอ',
      EndTimestamp: '2026-11-10T10:00:00.000Z', EndDate: '2026-11-10',
    }
    const busyElsewhere = {
      id: 'wo-busy-2', Job_ID: 'JOB-BUSY-2', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ', MC: 'MC-07',
    }

    await quickStatusChange({
      job: completed, nextStatusCode: 'IN_PROGRESS', canEdit: true, openCompleteModal: vi.fn(),
      saveJob, toast: t, user: { username: 'admin' }, cylinders: [],
      allJobs: [completed, busyElsewhere], repairsLoaded: true,
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('MC-07'))
  })

  it('BUG-012: an unknown repair list blocks a technician transition but not a non-technician one', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const waiting = { id: 'wo-rr-unknown', Job_ID: 'JOB-RR-UNKNOWN', Status: 'WAITING_PARTS', Technicians: 'ช่างเอ' }

    await quickStatusChange({
      job: waiting, nextStatusCode: 'IN_PROGRESS', canEdit: true, openCompleteModal: vi.fn(),
      saveJob, toast: t, user: { username: 'admin' }, cylinders: [],
      allJobs: [waiting], repairsLoaded: false,
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('โหลดข้อมูลงานซ่อมไม่ครบ', 'ยังโหลดข้อมูลงานซ่อมไม่ครบ กรุณาลองใหม่')

    // The same row may still move to a paused status: no technician is assigned.
    await quickStatusChange({
      job: { ...waiting, Status: 'IN_PROGRESS' }, nextStatusCode: 'WAITING_PARTS',
      canEdit: true, openCompleteModal: vi.fn(), saveJob, toast: t,
      user: { username: 'admin' }, cylinders: [], allJobs: [waiting], repairsLoaded: false,
    })
    expect(saveJob).toHaveBeenCalledTimes(1)
  })

  it('BUG-012: a technician transition proceeds once the repair list has loaded', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const waiting = { id: 'wo-rr-loaded', Job_ID: 'JOB-RR-LOADED', Status: 'WAITING_PARTS', Technicians: 'ช่างเอ' }

    await quickStatusChange({
      job: waiting, nextStatusCode: 'IN_PROGRESS', canEdit: true, openCompleteModal: vi.fn(),
      saveJob, toast: t, user: { username: 'admin' }, cylinders: [],
      allJobs: [waiting], repairsLoaded: true,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0].Status).toBe('IN_PROGRESS')
  })

  it('BUG-016: a double-clicked completion performs one save and one success toast', async () => {
    const t = toast()
    const job = {
      id: 'wo-double', Job_ID: 'JOB-DOUBLE', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ',
      StartTimestamp: '2026-12-01T01:00:00.000Z', DateStart: '2026-12-01T01:00:00.000Z',
      StartDate: '2026-12-01', JobType: 'REPAIR',
    }
    const pendingGets = []
    const workOrderApi = { get: vi.fn(() => new Promise((resolve) => { pendingGets.push(resolve) })) }
    const saveJob = vi.fn().mockResolvedValue({})
    const base = {
      compSubmitting: false, compJob: job, compEndDate: '2026-12-02', compEndTime: '10:00',
      compCalcDuration: null, saveJob, setCompSubmitting: vi.fn(), setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(), toast: t, user: { username: 'admin', role: 'admin' }, cylinders: [],
      workOrderApi,
    }

    const first = completeJob(base)
    const second = completeJob({
      ...base, setCompSubmitting: vi.fn(), setCompleteModalOpen: vi.fn(), setCompJob: vi.fn(),
    })
    // BUG-016: release both deferred live reads (pre-fix both completions await
    // and write; post-fix the second call never reaches the read).
    pendingGets.forEach((resolve) => resolve(job))
    await Promise.all([first, second])
    expect(workOrderApi.get).toHaveBeenCalledTimes(1)
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(t.success).toHaveBeenCalledTimes(1)
    expect(t.error).not.toHaveBeenCalled()
  })

  it('BUG-016: the completion lock is released so a later attempt can run', async () => {
    const job = {
      id: 'wo-double-release', Job_ID: 'JOB-DOUBLE-RELEASE', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ',
      StartTimestamp: '2026-12-01T01:00:00.000Z', DateStart: '2026-12-01T01:00:00.000Z',
      StartDate: '2026-12-01', JobType: 'REPAIR',
    }
    const buildDeps = () => {
      const t = toast()
      const saveJob = vi.fn().mockResolvedValue({})
      return {
        t, saveJob,
        deps: {
          compSubmitting: false, compJob: job, compEndDate: '2026-12-02', compEndTime: '10:00',
          compCalcDuration: null, saveJob, setCompSubmitting: vi.fn(), setCompleteModalOpen: vi.fn(),
          setCompJob: vi.fn(), toast: t, user: { username: 'admin', role: 'admin' }, cylinders: [],
          workOrderApi: { get: vi.fn().mockResolvedValue(job) },
        },
      }
    }

    const first = buildDeps()
    await completeJob(first.deps)
    expect(first.saveJob).toHaveBeenCalledTimes(1)

    const second = buildDeps()
    await completeJob(second.deps)
    expect(second.saveJob).toHaveBeenCalledTimes(1)
    expect(second.t.success).toHaveBeenCalledTimes(1)
  })

  it('BUG-024: create re-checks availability and blocks a technician who became busy', async () => {
    const d = startDeps({
      selectedTechs: ['ช่างA'],
      allJobs: [{ id: 'wo-became-busy', Job_ID: 'JOB-BECAME-BUSY', Status: 'IN_PROGRESS', Technicians: 'ช่างA', MC: 'MC-99' }],
      repairsLoaded: true,
    })

    await startJob(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('MC-99'))
  })

  it('BUG-024: create proceeds when the selected technician is still free', async () => {
    const d = startDeps({
      selectedTechs: ['ช่างA'],
      allJobs: [{ id: 'wo-other', Job_ID: 'JOB-OTHER', Status: 'IN_PROGRESS', Technicians: 'ช่างB', MC: 'MC-01' }],
      repairsLoaded: true,
    })

    await startJob(d)

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.toast.warning).not.toHaveBeenCalled()
  })

  it('BUG-012/BUG-024: create blocks with the unknown-list warning instead of assuming the technician is free', async () => {
    const d = startDeps({ selectedTechs: ['ช่างA'], repairsError: 'network down' })

    await startJob(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('โหลดข้อมูลงานซ่อมไม่ครบ', 'ยังโหลดข้อมูลงานซ่อมไม่ครบ กรุณาลองใหม่')
  })

  it('BUG-024: the interruption pull create may take over the source job it is linked to', async () => {
    const source = {
      id: 'wo-pull-source', Job_ID: 'JOB-PULL-SOURCE', Status: 'IN_PROGRESS', Technicians: 'ช่างA',
      Interruption_Logs: [{ id: 'INT-PULL', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] }],
    }
    const d = startDeps({
      selectedTechs: ['ช่างA'],
      allJobs: [source],
      repairsLoaded: true,
      workOrderApi: { get: vi.fn().mockResolvedValue(source) },
      pendingInterruptionLink: { pulledFromJobId: 'wo-pull-source', interruptionLogId: 'INT-PULL' },
      setPendingInterruptionLink: vi.fn(),
    })

    await startJob(d)

    expect(d.saveJob).toHaveBeenCalledTimes(2)
    expect(d.toast.warning).not.toHaveBeenCalled()
  })
})

// Round 4 (Task 6): interruption link handles deleted sources and stopped logs.
describe('Work Orders interruption link Round 4 fixes (BUG-037, BUG-041)', () => {
  it('BUG-037: keeps the created WO when the snapshot-present source was deleted', async () => {
    const staleSource = {
      id: 'src-deleted',
      Job_ID: 'JOB-SRC-D',
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U0',
      Interruption_Logs: [
        { id: 'INT-DEL', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    const missing = Object.assign(
      new Error('JSON object requested, multiple (or no) rows returned'),
      { code: 'PGRST116' }
    )
    const workOrderApi = { get: vi.fn().mockRejectedValue(missing) }
    const saveJob = vi.fn().mockResolvedValueOnce({ id: 'wo-new-del', Job_ID: 'JOB-NEW-DEL' })
    const removeJob = vi.fn()
    const d = startDeps({
      allJobs: [staleSource],
      workOrderApi,
      saveJob,
      removeJob,
      pendingInterruptionLink: { pulledFromJobId: 'src-deleted', interruptionLogId: 'INT-DEL' },
      setPendingInterruptionLink: vi.fn(),
    })

    await startJob(d)

    expect(workOrderApi.get).toHaveBeenCalledWith('src-deleted')
    expect(removeJob).not.toHaveBeenCalled()
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(d.toast.info).toHaveBeenCalled()
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.setPendingInterruptionLink).toHaveBeenCalledWith(null)
    expect(d.setCreateModalOpen).toHaveBeenCalledWith(false)
  })

  it('BUG-041: rolls back the created WO when the source log was stopped while the modal was open', async () => {
    const staleSource = {
      id: 'src-stopped',
      Job_ID: 'JOB-SRC-S',
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U0',
      Interruption_Logs: [
        { id: 'INT-STOPPED', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    const liveSource = {
      ...staleSource,
      updated_at: 'U1',
      Interruption_Logs: [
        {
          id: 'INT-STOPPED',
          task_name: 'งานแทรก',
          is_active: false,
          end_time: '2026-11-01T09:00:00.000Z',
          pulled_techs: ['ช่างA'],
        },
      ],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveSource) }
    const saveJob = vi.fn().mockResolvedValueOnce({ id: 'wo-new-stop', Job_ID: 'JOB-NEW-STOP' })
    const removeJob = vi.fn().mockResolvedValue({})
    const d = startDeps({
      allJobs: [staleSource],
      workOrderApi,
      saveJob,
      removeJob,
      pendingInterruptionLink: { pulledFromJobId: 'src-stopped', interruptionLogId: 'INT-STOPPED' },
      setPendingInterruptionLink: vi.fn(),
    })

    await startJob(d)

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(removeJob).toHaveBeenCalledWith('wo-new-stop')
    expect(d.toast.error).toHaveBeenCalledWith(
      'เชื่อมโยงงานแทรกไม่สำเร็จ',
      expect.stringContaining('ถูกหยุด')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setPendingInterruptionLink).not.toHaveBeenCalled()
    expect(d.setCreateModalOpen).not.toHaveBeenCalled()
  })

  it('BUG-041: rolls back the created WO when the log was deleted and the source already restored the tech', async () => {
    const staleSource = {
      id: 'src-log-gone',
      Job_ID: 'JOB-SRC-LG',
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U0',
      Interruption_Logs: [
        { id: 'INT-LOG-GONE', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    const liveSource = {
      ...staleSource,
      updated_at: 'U1',
      Technicians: 'ช่างA',
      Interruption_Logs: [],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveSource) }
    const saveJob = vi.fn().mockResolvedValueOnce({ id: 'wo-new-log-gone', Job_ID: 'JOB-NEW-LOG-GONE' })
    const removeJob = vi.fn().mockResolvedValue({})
    const d = startDeps({
      allJobs: [staleSource],
      workOrderApi,
      saveJob,
      removeJob,
      pendingInterruptionLink: { pulledFromJobId: 'src-log-gone', interruptionLogId: 'INT-LOG-GONE' },
      setPendingInterruptionLink: vi.fn(),
    })

    await startJob(d)

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(removeJob).toHaveBeenCalledWith('wo-new-log-gone')
    expect(d.toast.error).toHaveBeenCalledWith(
      'เชื่อมโยงงานแทรกไม่สำเร็จ',
      expect.stringContaining('ถูกลบ')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setPendingInterruptionLink).not.toHaveBeenCalled()
  })

  it('BUG-041: still links an active, unlinked log', async () => {
    const staleSource = {
      id: 'src-active',
      Job_ID: 'JOB-SRC-A',
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'U0',
      Interruption_Logs: [
        { id: 'INT-ACTIVE', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    const liveSource = { ...staleSource, updated_at: 'U1' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveSource) }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ id: 'wo-new-active', Job_ID: 'JOB-NEW-ACTIVE' })
      .mockResolvedValueOnce({ ...liveSource, updated_at: 'U2' })
    const removeJob = vi.fn()
    const d = startDeps({
      allJobs: [staleSource],
      workOrderApi,
      saveJob,
      removeJob,
      pendingInterruptionLink: { pulledFromJobId: 'src-active', interruptionLogId: 'INT-ACTIVE' },
      setPendingInterruptionLink: vi.fn(),
    })

    await startJob(d)

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[1][0].Interruption_Logs[0].target_job_id).toBe(saveJob.mock.calls[0][0].Job_ID)
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(removeJob).not.toHaveBeenCalled()
    expect(d.setPendingInterruptionLink).toHaveBeenCalledWith(null)
    expect(d.toast.success).toHaveBeenCalled()
    expect(d.toast.error).not.toHaveBeenCalled()
  })
})

// BUG-048 (approved): block CANCELLED -> COMPLETED; require reopen first.
describe('BUG-048: CANCELLED -> COMPLETED is blocked', () => {
  it('quick status warns and does not open the complete modal', async () => {
    const t = toast()
    const openCompleteModal = vi.fn()
    const saveJob = vi.fn().mockResolvedValue({})
    const job = { id: 'wo-can-q', Job_ID: 'JOB-CAN-Q', Status: 'CANCELLED', Technicians: 'ช่างเอ' }

    await quickStatusChange({
      job, nextStatusCode: 'COMPLETED', canEdit: true, openCompleteModal,
      saveJob, toast: t, user: { username: 'admin' }, cylinders: [],
      allJobs: [job], repairsLoaded: true,
    })

    expect(openCompleteModal).not.toHaveBeenCalled()
    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('ไม่สามารถจบงานได้', 'ต้อง reopen เป็นสถานะ active ก่อนจึงจะจบงานได้.')
    expect(t.success).not.toHaveBeenCalled()
  })

  it('completeJob aborts when the live row is CANCELLED', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const setCompleteModalOpen = vi.fn()
    const setCompJob = vi.fn()
    const job = {
      id: 'wo-can-comp', Job_ID: 'JOB-CAN-COMP', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ',
      StartTimestamp: '2026-12-01T01:00:00.000Z', StartDate: '2026-12-01', JobType: 'REPAIR',
    }
    const live = { ...job, Status: 'CANCELLED', updated_at: 'U2' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }

    await completeJob({
      compSubmitting: false, compJob: job, compEndDate: '2026-12-02', compEndTime: '10:00',
      compCalcDuration: null, saveJob, setCompSubmitting: vi.fn(), setCompleteModalOpen, setCompJob,
      toast: t, user: { username: 'admin', role: 'admin' }, cylinders: [], workOrderApi, allJobs: [job],
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('ไม่สามารถจบงานได้', 'ต้อง reopen เป็นสถานะ active ก่อนจึงจะจบงานได้.')
    expect(t.success).not.toHaveBeenCalled()
  })
})

// BUG-049: quick status and complete must surface the deleted-row message and
// never save the stale snapshot.
describe('BUG-049: deleted row handling on quick status and complete', () => {
  const missing = () => Object.assign(
    new Error('JSON object requested, multiple (or no) rows returned'),
    { code: 'PGRST116' }
  )

  it('quick status warns the row was deleted and does not save', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const job = { id: 'wo-del-q', Job_ID: 'JOB-DEL-Q', Status: 'WAITING_PARTS', Technicians: 'ช่างเอ' }
    const workOrderApi = { get: vi.fn().mockRejectedValue(missing()) }

    await quickStatusChange({
      job, nextStatusCode: 'IN_PROGRESS', canEdit: true, openCompleteModal: vi.fn(),
      saveJob, toast: t, user: { username: 'admin' }, cylinders: [],
      allJobs: [job], repairsLoaded: true, workOrderApi,
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(t.success).not.toHaveBeenCalled()
  })

  it('complete warns the row was deleted, closes the modal, and does not save', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const setCompleteModalOpen = vi.fn()
    const setCompJob = vi.fn()
    const job = {
      id: 'wo-del-comp', Job_ID: 'JOB-DEL-COMP', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ',
      StartTimestamp: '2026-12-01T01:00:00.000Z', StartDate: '2026-12-01', JobType: 'REPAIR',
    }
    const workOrderApi = { get: vi.fn().mockRejectedValue(missing()) }

    await completeJob({
      compSubmitting: false, compJob: job, compEndDate: '2026-12-02', compEndTime: '10:00',
      compCalcDuration: null, saveJob, setCompSubmitting: vi.fn(), setCompleteModalOpen, setCompJob,
      toast: t, user: { username: 'admin', role: 'admin' }, cylinders: [], workOrderApi,
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(setCompleteModalOpen).toHaveBeenCalledWith(false)
    expect(setCompJob).toHaveBeenCalledWith(null)
    expect(t.success).not.toHaveBeenCalled()
  })
})

// BUG-054: create normalizes selected technicians before writing payload/history.
describe('BUG-054: create payload normalizes trimmed technician names', () => {
  it('writes one trimmed name to Technicians, Tech, and status history', async () => {
    const d = startDeps({ selectedTechs: ['ช.ต๋อง ', 'ช.ต๋อง'] })

    await startJob(d)

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    const payload = d.saveJob.mock.calls[0][0]
    expect(payload.Technicians).toBe('ช.ต๋อง')
    expect(payload.Tech).toBe('ช.ต๋อง')
    expect(payload.StatusHistory[0].techs).toBe('ช.ต๋อง')
  })
})

// BUG-064: create-from-interruption must also exempt the source WO's linked
// repair request, whose lagging technician lock still names the pulled tech.
describe('BUG-064: create-from-interruption exempts the source linked repair', () => {
  it('allows startJob when the source WO linked repair still holds the pulled tech', async () => {
    const sourceJob = {
      id: 'wo-src-64',
      Job_ID: 'JOB-SRC-64',
      WO_ID: 'WO-RR202612-0064',
      Status: 'WAITING_PARTS',
      Technicians: '',
      Comment: JSON.stringify({
        synced_from_repair: true,
        request_no: 'RR202612-0064',
        req_id: 'rr-64',
      }),
      Interruption_Logs: [
        { id: 'INT-64', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    const linkedRepair = {
      id: 'rr-64',
      request_no: 'RR202612-0064',
      status: 'APPROVED',
      repair_type: 'COMPLEX',
      technician_name: 'ช่างA',
      machine_mc: 'MC-64',
    }
    const d = startDeps({
      selectedTechs: ['ช่างA'],
      allJobs: [sourceJob],
      repairRequests: [linkedRepair],
      repairsLoaded: true,
      repairsError: null,
      pendingInterruptionLink: { pulledFromJobId: 'wo-src-64', interruptionLogId: 'INT-64' },
      setPendingInterruptionLink: vi.fn(),
    })

    await startJob(d)

    expect(d.saveJob).toHaveBeenCalled()
    expect(d.toast.warning).not.toHaveBeenCalledWith('ช่างไม่ว่าง', expect.anything())
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('resolves both the source WO and its linked repair id for the prefill exemption', () => {
    const sourceJob = {
      id: 'wo-prefill-64',
      Job_ID: 'JOB-PREFILL-64',
      WO_ID: 'WO-RR202612-0064P',
      Status: 'WAITING_PARTS',
      Technicians: '',
    }
    const linkedRepair = {
      id: 'rr-prefill-64',
      request_no: 'RR202612-0064P',
      status: 'APPROVED',
      technician_name: 'ช่างA',
      machine_mc: 'MC-64',
    }

    expect(resolveInterruptionBusyExemptIds({
      pulledFromJobId: 'wo-prefill-64',
      allJobs: [sourceJob],
      repairRequests: [linkedRepair],
    })).toEqual(['wo-prefill-64', 'rr-prefill-64'])
  })

  it('still blocks an unrelated busy repair request', async () => {
    const sourceJob = {
      id: 'wo-src-64b',
      Job_ID: 'JOB-SRC-64B',
      WO_ID: 'WO-RR202612-0064B',
      Status: 'WAITING_PARTS',
      Technicians: '',
      Comment: JSON.stringify({
        synced_from_repair: true,
        request_no: 'RR202612-0064B',
        req_id: 'rr-64b',
      }),
      Interruption_Logs: [
        { id: 'INT-64B', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    const unrelatedRepair = {
      id: 'rr-other-64',
      request_no: 'RR202612-9999',
      status: 'APPROVED',
      repair_type: 'COMPLEX',
      technician_name: 'ช่างA',
      machine_mc: 'MC-99',
    }
    const d = startDeps({
      selectedTechs: ['ช่างA'],
      allJobs: [sourceJob],
      repairRequests: [unrelatedRepair],
      repairsLoaded: true,
      repairsError: null,
      pendingInterruptionLink: { pulledFromJobId: 'wo-src-64b', interruptionLogId: 'INT-64B' },
      setPendingInterruptionLink: vi.fn(),
    })

    await startJob(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.any(String))
  })
})

describe('BUG-076: duplicate-ID retry reads WO_ID from decoded rows', () => {
  it('generateJobId advances past a decoded {id, WO_ID} row', () => {
    const current = generateJobId([])
    const next = generateJobId([{ id: 'uuid-row-1', WO_ID: current }])

    expect(next).not.toBe(current)
    const prefix = current.slice(0, -4)
    const nextSeq = String(Number(current.slice(-4)) + 1).padStart(4, '0')
    expect(next).toBe(`${prefix}${nextSeq}`)
  })

  it('start retry against a decoded fresh list generates a new Job ID', async () => {
    const d = startDeps()
    const firstId = generateJobId([])
    d.workOrderApi = { list: vi.fn().mockResolvedValue([{ id: 'uuid-row-1', WO_ID: firstId }]) }
    d.saveJob
      .mockRejectedValueOnce(new Error('UNIQUE constraint failed: workorders.WO_ID'))
      .mockResolvedValueOnce({})

    await startJob(d)

    expect(d.saveJob).toHaveBeenCalledTimes(2)
    const first = d.saveJob.mock.calls[0][0]
    const second = d.saveJob.mock.calls[1][0]
    expect(first.Job_ID).toBe(firstId)
    expect(second.Job_ID).not.toBe(firstId)
    expect(d.toast.success).toHaveBeenCalled()
  })
})

describe('BUG-081 v2: technician lock wiring for create and quick status', () => {
  const resetLockMocks = () => {
    claimTechnicianLocks.mockReset().mockImplementation(async () => ({
      ok: true,
      claimed: [],
      newlyClaimed: [],
      alreadyOwned: [],
      leaseId: 'lease-test',
      expiresAt: null,
    }))
    commitTechnicianLocks.mockReset().mockImplementation(async () => ({ ok: true, committed: [] }))
    releaseTechnicianLocks.mockReset().mockImplementation(async () => ({ ok: true, released: 0 }))
  }

  beforeEach(() => {
    resetLockMocks()
  })

  it('start: busy claim aborts before any save with a warning', async () => {
    claimTechnicianLocks.mockResolvedValueOnce({
      ok: false,
      busy: true,
      code: 'TECH_BUSY',
      conflicts: [{ tech: 'ช่างA', holderType: 'WORK_ORDER', holderId: 'wo-9', holderLabel: 'MC-09' }],
    })
    const d = startDeps()

    await startJob(d)

    expect(claimTechnicianLocks).toHaveBeenCalledTimes(1)
    const claimBody = claimTechnicianLocks.mock.calls[0][0]
    expect(claimBody).toMatchObject({
      holderType: 'WORK_ORDER',
      holderAliases: [claimBody.holderId],
      holderLabel: 'GK1-01 KI-1',
      techs: ['ช่างA'],
    })
    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('ช่างA'))
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setCreateModalOpen).not.toHaveBeenCalled()
    expect(commitTechnicianLocks).not.toHaveBeenCalled()
  })

  it('start: unavailable claim aborts before any save with a warning', async () => {
    claimTechnicianLocks.mockResolvedValueOnce({ ok: false, unavailable: true, error: 'TECH_LOCK_TABLE_MISSING' })
    const d = startDeps()

    await startJob(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'ตรวจสอบการจองช่างไม่สำเร็จ',
      expect.stringContaining('TECH_LOCK_TABLE_MISSING')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('start: does not claim when the effective status is WAITING_TECH', async () => {
    const d = startDeps({ selectedTechs: [], isWaitingTech: true, status: 'WAITING_TECH' })

    await startJob(d)

    expect(claimTechnicianLocks).not.toHaveBeenCalled()
    expect(d.saveJob).toHaveBeenCalled()
  })

  it('start: commits after the save with the rekeyed created id and aliases', async () => {
    const d = startDeps()
    d.saveJob = vi.fn().mockResolvedValue({ id: 'wo-created-1', WO_ID: 'JOB-FROM-PAYLOAD' })

    await startJob(d)

    const jobId = d.saveJob.mock.calls[0][0].Job_ID
    expect(claimTechnicianLocks.mock.calls[0][0].holderId).toBe(jobId)
    expect(commitTechnicianLocks).toHaveBeenCalledTimes(1)
    expect(commitTechnicianLocks.mock.calls[0][0]).toMatchObject({
      holderType: 'WORK_ORDER',
      holderId: 'wo-created-1',
      leaseId: 'lease-test',
      techs: ['ช่างA'],
    })
    expect(commitTechnicianLocks.mock.calls[0][0].holderAliases).toEqual(
      expect.arrayContaining(['wo-created-1', 'JOB-FROM-PAYLOAD', jobId])
    )
    expect(claimTechnicianLocks.mock.invocationCallOrder[0]).toBeLessThan(d.saveJob.mock.invocationCallOrder[0])
    expect(d.saveJob.mock.invocationCallOrder[0]).toBeLessThan(commitTechnicianLocks.mock.invocationCallOrder[0])
    expect(releaseTechnicianLocks).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('start: commit leaseLost rolls back the created row and never reports success', async () => {
    commitTechnicianLocks.mockResolvedValueOnce({
      ok: false,
      leaseLost: true,
      error: 'LEASE_LOST',
      conflicts: [{ tech: 'ช่างA', holderId: 'wo-9' }],
    })
    const removeJob = vi.fn().mockResolvedValue({})
    const d = startDeps({ removeJob })
    d.saveJob = vi.fn().mockResolvedValue({ id: 'wo-created-2' })

    await startJob(d)

    expect(removeJob).toHaveBeenCalledWith('wo-created-2')
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({ leaseId: 'lease-test' }))
    expect(d.toast.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.stringContaining('ยกเลิกใบสั่งงาน'))
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setCreateModalOpen).not.toHaveBeenCalled()
  })

  it('start: commit failure without removeJob warns strongly and aborts', async () => {
    // Unavailable twice: the one-shot retry also fails.
    commitTechnicianLocks.mockResolvedValue({ ok: false, unavailable: true, error: 'offline' })
    const d = startDeps()
    d.saveJob = vi.fn().mockResolvedValue({ id: 'wo-created-3' })

    await startJob(d)

    expect(commitTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(d.toast.error).toHaveBeenCalledWith(
      'ยืนยันการล็อกช่างไม่สำเร็จ',
      expect.stringContaining('ไม่สามารถยกเลิกใบสั่งงาน')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.setCreateModalOpen).not.toHaveBeenCalled()
  })

  it('start: save failure releases the claimed lease and keeps the error handling', async () => {
    const d = startDeps()
    d.saveJob = vi.fn().mockRejectedValue(new Error('db down'))

    await startJob(d)

    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: claimTechnicianLocks.mock.calls[0][0].holderId, leaseId: 'lease-test', techs: ['ช่างA'] })
    )
    expect(commitTechnicianLocks).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith('ไม่สามารถเปิดใบสั่งงานได้', 'db down')
  })

  it('quickStatusChange: entering IN_PROGRESS claims before save and commits after', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const job = {
      id: 'wo-q1', Job_ID: 'JOB-Q1', Status: 'WAITING_PARTS', Technicians: 'ช่างA', updated_at: 'U1',
    }

    await quickStatusChange({
      job,
      nextStatusCode: 'IN_PROGRESS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast: t,
      user: { username: 'admin' },
      cylinders: [],
    })

    expect(claimTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({
        holderType: 'WORK_ORDER',
        holderId: 'wo-q1',
        holderAliases: expect.arrayContaining(['wo-q1', 'JOB-Q1']),
        techs: ['ช่างA'],
      })
    )
    expect(claimTechnicianLocks.mock.invocationCallOrder[0]).toBeLessThan(saveJob.mock.invocationCallOrder[0])
    expect(saveJob.mock.invocationCallOrder[0]).toBeLessThan(commitTechnicianLocks.mock.invocationCallOrder[0])
    expect(commitTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-q1', leaseId: 'lease-test', techs: ['ช่างA'] })
    )
    expect(releaseTechnicianLocks).not.toHaveBeenCalled()
    expect(t.success).toHaveBeenCalled()
  })

  it('quickStatusChange: leaving IN_PROGRESS releases committed locks after the save', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const job = {
      id: 'wo-q2', Job_ID: 'JOB-Q2', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'U1',
    }

    await quickStatusChange({
      job,
      nextStatusCode: 'WAITING_PARTS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast: t,
      user: { username: 'admin' },
      cylinders: [],
    })

    expect(claimTechnicianLocks).not.toHaveBeenCalled()
    expect(commitTechnicianLocks).not.toHaveBeenCalled()
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-q2', leaseId: null })
    )
    expect(saveJob.mock.invocationCallOrder[0]).toBeLessThan(releaseTechnicianLocks.mock.invocationCallOrder[0])
    expect(t.success).toHaveBeenCalled()
  })

  it('quickStatusChange: a failed save releases the claimed lease', async () => {
    const t = toast()
    const saveJob = vi.fn().mockRejectedValue(new Error('conflict'))
    const job = {
      id: 'wo-q3', Job_ID: 'JOB-Q3', Status: 'WAITING_PARTS', Technicians: 'ช่างA', updated_at: 'U1',
    }

    await quickStatusChange({
      job,
      nextStatusCode: 'IN_PROGRESS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast: t,
      user: { username: 'admin' },
      cylinders: [],
    })

    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-q3', leaseId: 'lease-test', techs: ['ช่างA'] })
    )
    expect(commitTechnicianLocks).not.toHaveBeenCalled()
    expect(t.error).toHaveBeenCalledWith('ไม่สามารถอัปเดตสถานะใบสั่งงานได้', 'conflict')
  })

  it('quickStatusChange: no release when the leave-IN_PROGRESS save fails', async () => {
    const t = toast()
    const saveJob = vi.fn().mockRejectedValue(new Error('conflict'))
    const job = {
      id: 'wo-q4', Job_ID: 'JOB-Q4', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'U1',
    }

    await quickStatusChange({
      job,
      nextStatusCode: 'WAITING_PARTS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      saveJob,
      toast: t,
      user: { username: 'admin' },
      cylinders: [],
    })

    expect(releaseTechnicianLocks).not.toHaveBeenCalled()
    expect(t.error).toHaveBeenCalledWith('ไม่สามารถอัปเดตสถานะใบสั่งงานได้', 'conflict')
  })
})

describe('BUG-081 v2 review fixes: create canonical status, retry re-key, post-save commit failures', () => {
  const resetLockMocks = () => {
    claimTechnicianLocks.mockReset().mockImplementation(async () => ({
      ok: true,
      claimed: [],
      newlyClaimed: [],
      alreadyOwned: [],
      leaseId: 'lease-test',
      expiresAt: null,
    }))
    commitTechnicianLocks.mockReset().mockImplementation(async () => ({ ok: true, committed: [] }))
    releaseTechnicianLocks.mockReset().mockImplementation(async () => ({ ok: true, released: 0 }))
  }

  const quickDeps = (job, over = {}) => ({
    job,
    nextStatusCode: 'IN_PROGRESS',
    canEdit: true,
    openCompleteModal: vi.fn(),
    saveJob: vi.fn().mockResolvedValue({}),
    toast: toast(),
    user: { username: 'admin' },
    cylinders: [],
    ...over,
  })

  beforeEach(() => {
    resetLockMocks()
  })

  it('start: legacy/Thai active status still claims the technician lock', async () => {
    const d = startDeps({ status: 'กำลังทำ' })

    await startJob(d)

    expect(claimTechnicianLocks).toHaveBeenCalledTimes(1)
    expect(claimTechnicianLocks.mock.calls[0][0]).toMatchObject({
      holderType: 'WORK_ORDER',
      holderLabel: 'GK1-01 KI-1',
      techs: ['ช่างA'],
    })
    expect(d.saveJob).toHaveBeenCalled()
    // Payload status is preserved verbatim; only the lock gate is canonicalized.
    expect(d.saveJob.mock.calls[0][0].Status).toBe('กำลังทำ')
    expect(commitTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ leaseId: 'lease-test', techs: ['ช่างA'] })
    )
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('start: duplicate-ID retry releases the old lease and re-claims with the regenerated Job ID', async () => {
    claimTechnicianLocks
      .mockResolvedValueOnce({ ok: true, leaseId: 'lease-first' })
      .mockResolvedValueOnce({ ok: true, leaseId: 'lease-second' })
    const d = startDeps()
    d.workOrderApi = { list: vi.fn().mockResolvedValue([{ Job_ID: generateJobId([]) }]) }
    d.saveJob
      .mockRejectedValueOnce(new Error('UNIQUE constraint failed: workorders.WO_ID'))
      .mockResolvedValueOnce({ id: 'wo-created', WO_ID: 'JOB-FROM-PAYLOAD' })

    await startJob(d)

    const firstJobId = d.saveJob.mock.calls[0][0].Job_ID
    const secondJobId = d.saveJob.mock.calls[1][0].Job_ID
    expect(secondJobId).not.toBe(firstJobId)
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(claimTechnicianLocks.mock.calls[0][0].holderId).toBe(firstJobId)
    expect(claimTechnicianLocks.mock.calls[1][0]).toMatchObject({
      holderType: 'WORK_ORDER',
      holderId: secondJobId,
      holderAliases: [secondJobId],
      techs: ['ช่างA'],
    })
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: firstJobId, leaseId: 'lease-first', techs: ['ช่างA'] })
    )
    expect(commitTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-created', leaseId: 'lease-second', techs: ['ช่างA'] })
    )
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('start: duplicate-ID retry re-claims even when the first claim returned no lease', async () => {
    claimTechnicianLocks
      .mockResolvedValueOnce({
        ok: true,
        claimed: ['ช่างA'],
        newlyClaimed: [],
        alreadyOwned: ['ช่างA'],
        leaseId: null,
        expiresAt: null,
      })
      .mockResolvedValueOnce({
        ok: true,
        claimed: ['ช่างA'],
        newlyClaimed: ['ช่างA'],
        alreadyOwned: [],
        leaseId: 'lease-retry',
        expiresAt: null,
      })
    const d = startDeps()
    d.workOrderApi = { list: vi.fn().mockResolvedValue([{ Job_ID: generateJobId([]) }]) }
    d.saveJob
      .mockRejectedValueOnce(new Error('UNIQUE constraint failed: workorders.WO_ID'))
      .mockResolvedValueOnce({ id: 'wo-created-null', WO_ID: 'JOB-NULL' })

    await startJob(d)

    const firstJobId = d.saveJob.mock.calls[0][0].Job_ID
    const secondJobId = d.saveJob.mock.calls[1][0].Job_ID
    expect(secondJobId).not.toBe(firstJobId)
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(claimTechnicianLocks.mock.calls[1][0]).toMatchObject({
      holderType: 'WORK_ORDER',
      holderId: secondJobId,
      holderAliases: [secondJobId],
      techs: ['ช่างA'],
    })
    expect(releaseTechnicianLocks).not.toHaveBeenCalled()
    expect(commitTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderId: 'wo-created-null',
      leaseId: 'lease-retry',
      techs: ['ช่างA'],
    }))
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('start: duplicate-ID retry aborts when re-claiming the regenerated id is busy', async () => {
    claimTechnicianLocks
      .mockResolvedValueOnce({ ok: true, leaseId: null, newlyClaimed: [], alreadyOwned: ['ช่างA'], claimed: ['ช่างA'] })
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA', holderId: 'wo-other' }] })
    const d = startDeps()
    d.workOrderApi = { list: vi.fn().mockResolvedValue([{ Job_ID: generateJobId([]) }]) }
    d.saveJob.mockRejectedValueOnce(new Error('UNIQUE constraint failed: workorders.WO_ID'))

    await startJob(d)

    expect(claimTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(commitTechnicianLocks).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('ช่างA'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('quickStatusChange: commit leaseLost restores the previous live row and skips success/PM/RR', async () => {
    commitTechnicianLocks.mockResolvedValueOnce({
      ok: false,
      leaseLost: true,
      conflicts: [{ tech: 'ช่างA', holderType: 'WORK_ORDER', holderId: 'wo-other', holderLabel: 'MC-02' }],
      error: 'LEASE_LOST',
    })
    const rrSpy = vi.spyOn(repairModule, 'syncWorkOrderToRepairRequest').mockResolvedValue({ action: 'none' })
    const pmSpy = vi.spyOn(pmModule, 'syncPMWorkOrderToMonthlySchedule').mockResolvedValue(null)
    const t = toast()
    const job = {
      id: 'wo-c1', Job_ID: 'JOB-C1', Status: 'WAITING_PARTS', Technicians: 'ช่างA',
      JobType: 'PM', updated_at: 'U1',
    }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ id: 'wo-c1', updated_at: 'SAVED-V' })
      .mockResolvedValueOnce({ id: 'wo-c1', updated_at: 'RESTORED-V' })

    try {
      await quickStatusChange(quickDeps(job, { nextStatusCode: 'IN_PROGRESS', saveJob, toast: t }))
    } finally {
      rrSpy.mockRestore()
      pmSpy.mockRestore()
    }

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-c1', Status: 'WAITING_PARTS', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'SAVED-V' })
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-c1', leaseId: 'lease-test', techs: ['ช่างA'] })
    )
    expect(t.success).not.toHaveBeenCalled()
    expect(t.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(pmSpy).not.toHaveBeenCalled()
    expect(rrSpy).not.toHaveBeenCalled()
  })

  it('quickStatusChange: commit leaseLost restore failure warns strongly', async () => {
    commitTechnicianLocks.mockResolvedValueOnce({ ok: false, leaseLost: true, conflicts: [], error: 'LEASE_LOST' })
    const t = toast()
    const job = {
      id: 'wo-c2', Job_ID: 'JOB-C2', Status: 'WAITING_PARTS', Technicians: 'ช่างA', updated_at: 'U1',
    }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ id: 'wo-c2', updated_at: 'SAVED-V' })
      .mockRejectedValueOnce(new Error('restore failed'))

    await quickStatusChange(quickDeps(job, { nextStatusCode: 'IN_PROGRESS', saveJob, toast: t }))

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(t.success).not.toHaveBeenCalled()
    expect(t.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(t.error).toHaveBeenCalledWith('คืนสถานะใบสั่งงานไม่สำเร็จ', expect.stringContaining('JOB-C2'))
  })

  it('quickStatusChange: commit unavailable retries once, keeps the pending lease and skips success', async () => {
    commitTechnicianLocks.mockResolvedValue({ ok: false, unavailable: true, error: 'offline' })
    const rrSpy = vi.spyOn(repairModule, 'syncWorkOrderToRepairRequest').mockResolvedValue({ action: 'none' })
    const t = toast()
    const job = {
      id: 'wo-c3', Job_ID: 'JOB-C3', Status: 'WAITING_PARTS', Technicians: 'ช่างA', updated_at: 'U1',
    }
    const saveJob = vi.fn().mockResolvedValue({ id: 'wo-c3', updated_at: 'SAVED-V' })

    try {
      await quickStatusChange(quickDeps(job, { nextStatusCode: 'IN_PROGRESS', saveJob, toast: t }))
    } finally {
      rrSpy.mockRestore()
    }

    expect(commitTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(releaseTechnicianLocks).not.toHaveBeenCalled()
    expect(t.success).not.toHaveBeenCalled()
    expect(t.error).toHaveBeenCalledWith(
      'ยืนยันการล็อกช่างไม่สำเร็จ',
      expect.stringContaining('ลองบันทึกอีกครั้ง')
    )
    expect(rrSpy).not.toHaveBeenCalled()
  })

  it('quickStatusChange: a commit that succeeds on retry still reports success', async () => {
    commitTechnicianLocks
      .mockResolvedValueOnce({ ok: false, unavailable: true, error: 'offline' })
      .mockResolvedValueOnce({ ok: true, committed: ['ช่างA'] })
    const t = toast()
    const job = {
      id: 'wo-c4', Job_ID: 'JOB-C4', Status: 'WAITING_PARTS', Technicians: 'ช่างA', updated_at: 'U1',
    }
    const saveJob = vi.fn().mockResolvedValue({ id: 'wo-c4', updated_at: 'SAVED-V' })

    await quickStatusChange(quickDeps(job, { nextStatusCode: 'IN_PROGRESS', saveJob, toast: t }))

    expect(commitTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(releaseTechnicianLocks).not.toHaveBeenCalled()
    expect(t.success).toHaveBeenCalled()
    expect(t.error).not.toHaveBeenCalled()
  })

  it('start: hands off a targetless interruption lock before claiming the new work order', async () => {
    const sourceJob = {
      id: 'src-handoff',
      Job_ID: 'JOB-SRC-H',
      Status: 'WAITING_TECH',
      Technicians: '',
      Interruption_Logs: [
        { id: 'INT-HANDOFF', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    const d = startDeps({
      selectedTechs: ['ช่างA'],
      allJobs: [sourceJob],
      pendingInterruptionLink: { pulledFromJobId: 'src-handoff', interruptionLogId: 'INT-HANDOFF' },
      setPendingInterruptionLink: vi.fn(),
      workOrderApi: { get: vi.fn().mockResolvedValue(sourceJob) },
    })
    d.saveJob = vi.fn().mockResolvedValue({ id: 'wo-handoff-1', Job_ID: 'JOB-NEW-H' })

    await startJob(d)

    expect(releaseTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-HANDOFF',
      techs: ['ช่างA'],
      leaseId: null,
    }))
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(1)
    expect(claimTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      techs: ['ช่างA'],
    }))
    expect(releaseTechnicianLocks.mock.invocationCallOrder[0]).toBeLessThan(
      claimTechnicianLocks.mock.invocationCallOrder[0]
    )
    expect(commitTechnicianLocks).toHaveBeenCalledTimes(1)
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('start: reclaims the interruption lock when claiming the new work order is busy', async () => {
    const sourceJob = {
      id: 'src-handoff-busy',
      Job_ID: 'JOB-SRC-HB',
      Status: 'WAITING_TECH',
      Technicians: '',
      Interruption_Logs: [
        { id: 'INT-HANDOFF-B', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    claimTechnicianLocks
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA' }] })
      .mockResolvedValueOnce({ ok: true, leaseId: 'lease-int-reclaim' })
    const d = startDeps({
      selectedTechs: ['ช่างA'],
      allJobs: [sourceJob],
      pendingInterruptionLink: { pulledFromJobId: 'src-handoff-busy', interruptionLogId: 'INT-HANDOFF-B' },
      setPendingInterruptionLink: vi.fn(),
      workOrderApi: { get: vi.fn().mockResolvedValue(sourceJob) },
    })

    await startJob(d)

    expect(releaseTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-HANDOFF-B',
    }))
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(claimTechnicianLocks.mock.calls[1][0]).toMatchObject({
      holderType: 'INTERRUPTION',
      holderId: 'INT-HANDOFF-B',
      techs: ['ช่างA'],
    })
    expect(commitTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-HANDOFF-B',
      leaseId: 'lease-int-reclaim',
    }))
    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('start: link rollback releases the new WO lock and reclaims the interruption lock', async () => {
    const sourceJob = {
      id: 'src-handoff-linkfail',
      Job_ID: 'JOB-SRC-HL',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      Interruption_Logs: [
        { id: 'INT-HANDOFF-L', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    const d = startDeps({
      selectedTechs: ['ช่างA'],
      allJobs: [sourceJob],
      pendingInterruptionLink: { pulledFromJobId: 'src-handoff-linkfail', interruptionLogId: 'INT-HANDOFF-L' },
      setPendingInterruptionLink: vi.fn(),
      workOrderApi: { get: vi.fn().mockResolvedValue(sourceJob) },
      removeJob: vi.fn().mockResolvedValue({}),
    })
    d.saveJob = vi.fn()
      .mockResolvedValueOnce({ id: 'wo-new-hl', Job_ID: 'JOB-NEW-HL' })
      .mockRejectedValueOnce(new Error('link failed'))

    await startJob(d)

    expect(d.removeJob).toHaveBeenCalledWith('wo-new-hl')
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-HANDOFF-L',
    }))
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-new-hl',
      leaseId: null,
    }))
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(claimTechnicianLocks.mock.calls[1][0]).toMatchObject({
      holderType: 'INTERRUPTION',
      holderId: 'INT-HANDOFF-L',
    })
    expect(commitTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-HANDOFF-L',
      leaseId: 'lease-test',
    }))
    expect(d.toast.error).toHaveBeenCalledWith(
      'เชื่อมโยงงานแทรกไม่สำเร็จ',
      expect.stringContaining('เริ่มงานแทรกอีกครั้ง')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('start: link rollback does not reclaim the interruption lock when the source log was stopped concurrently', async () => {
    const activeLog = {
      id: 'INT-HANDOFF-STOPPED',
      task_name: 'งานแทรก',
      is_active: true,
      pulled_techs: ['ช่างA'],
    }
    const sourceJob = {
      id: 'src-handoff-stopped',
      Job_ID: 'JOB-SRC-HS',
      Status: 'WAITING_TECH',
      Technicians: '',
      Interruption_Logs: [activeLog],
    }
    const stoppedSource = {
      ...sourceJob,
      Interruption_Logs: [
        { ...activeLog, is_active: false, end_time: '2026-12-15T02:00:00.000Z', returned_to_pool: true },
      ],
    }
    const d = startDeps({
      selectedTechs: ['ช่างA'],
      allJobs: [sourceJob],
      pendingInterruptionLink: { pulledFromJobId: 'src-handoff-stopped', interruptionLogId: 'INT-HANDOFF-STOPPED' },
      setPendingInterruptionLink: vi.fn(),
      workOrderApi: { get: vi.fn().mockResolvedValue(stoppedSource) },
      removeJob: vi.fn().mockResolvedValue({}),
    })
    d.saveJob = vi.fn().mockResolvedValue({ id: 'wo-new-hs', Job_ID: 'JOB-NEW-HS' })

    await startJob(d)

    expect(d.removeJob).toHaveBeenCalledWith('wo-new-hs')
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-HANDOFF-STOPPED',
    }))
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      holderId: 'wo-new-hs',
      leaseId: null,
    }))
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(1)
    expect(claimTechnicianLocks).not.toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
    }))
    expect(commitTechnicianLocks).toHaveBeenCalledTimes(1)
    expect(d.toast.error).toHaveBeenCalledWith(
      'เชื่อมโยงงานแทรกไม่สำเร็จ',
      expect.stringContaining('เริ่มงานแทรกอีกครั้ง')
    )
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BN-2 regression: reclaims interruption lock from source snapshot when live read fails', async () => {
    const sourceJob = {
      id: 'src-handoff-snapshot',
      Job_ID: 'JOB-SRC-SNAP',
      Status: 'WAITING_TECH',
      Technicians: '',
      Interruption_Logs: [
        { id: 'INT-HANDOFF-SNAP', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    claimTechnicianLocks
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA' }] })
      .mockResolvedValueOnce({ ok: true, leaseId: 'lease-int-snapshot' })
    const d = startDeps({
      selectedTechs: ['ช่างA'],
      allJobs: [sourceJob],
      pendingInterruptionLink: { pulledFromJobId: 'src-handoff-snapshot', interruptionLogId: 'INT-HANDOFF-SNAP' },
      setPendingInterruptionLink: vi.fn(),
      workOrderApi: { get: vi.fn().mockRejectedValue(new Error('network down')) },
    })

    await startJob(d)

    expect(releaseTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-HANDOFF-SNAP',
    }))
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(claimTechnicianLocks.mock.calls[1][0]).toMatchObject({
      holderType: 'INTERRUPTION',
      holderId: 'INT-HANDOFF-SNAP',
      techs: ['ช่างA'],
    })
    expect(commitTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'INTERRUPTION',
      holderId: 'INT-HANDOFF-SNAP',
      leaseId: 'lease-int-snapshot',
    }))
    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('BN-2 regression: a failed interruption release does not trigger a bogus reclaim claim', async () => {
    const sourceJob = {
      id: 'src-handoff-release-fail',
      Job_ID: 'JOB-SRC-RF',
      Status: 'WAITING_TECH',
      Technicians: '',
      Interruption_Logs: [
        { id: 'INT-HANDOFF-RF', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    releaseTechnicianLocks.mockResolvedValueOnce({ ok: false, released: 0, error: 'network down' })
    claimTechnicianLocks.mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA' }] })
    const d = startDeps({
      selectedTechs: ['ช่างA'],
      allJobs: [sourceJob],
      pendingInterruptionLink: { pulledFromJobId: 'src-handoff-release-fail', interruptionLogId: 'INT-HANDOFF-RF' },
      setPendingInterruptionLink: vi.fn(),
      workOrderApi: { get: vi.fn().mockResolvedValue(sourceJob) },
    })

    await startJob(d)

    expect(releaseTechnicianLocks).toHaveBeenCalledTimes(1)
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(1)
    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('A3 regression: links the targetless interruption log before lease-less release so D1 accepts the handoff', async () => {
    const sourceJob = {
      id: 'src-a3',
      Job_ID: 'JOB-SRC-A3',
      Status: 'WAITING_TECH',
      Technicians: '',
      updated_at: 'v1',
      Interruption_Logs: [
        { id: 'INT-A3', task_name: 'งานแทรก', is_active: true, pulled_techs: ['ช่างA'] },
      ],
    }
    let liveSource = sourceJob
    releaseTechnicianLocks.mockImplementation(async () => {
      const log = liveSource.Interruption_Logs[0]
      if (!log.target_job_id) {
        return { ok: false, released: 0, error: 'LEASE_REQUIRED' }
      }
      return { ok: true, released: 1 }
    })
    claimTechnicianLocks.mockImplementationOnce(async () => {
      const log = liveSource.Interruption_Logs[0]
      if (!log.target_job_id) {
        return { ok: false, busy: true, conflicts: [{ tech: 'ช่างA' }] }
      }
      return { ok: true, leaseId: 'lease-a3' }
    })
    const d = startDeps({
      selectedTechs: ['ช่างA'],
      allJobs: [sourceJob],
      pendingInterruptionLink: { pulledFromJobId: 'src-a3', interruptionLogId: 'INT-A3' },
      setPendingInterruptionLink: vi.fn(),
      workOrderApi: { get: vi.fn().mockImplementation(async () => liveSource) },
    })
    d.saveJob = vi.fn().mockImplementation(async (payload) => {
      if (payload.id === 'src-a3') {
        liveSource = { ...payload, updated_at: 'v2' }
        return liveSource
      }
      return { id: 'wo-a3-new', Job_ID: payload.Job_ID }
    })

    await startJob(d)

    expect(liveSource.Interruption_Logs[0].target_job_id).toBeTruthy()
    expect(releaseTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(claimTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'WORK_ORDER',
      techs: ['ช่างA'],
    }))
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('start: claims only for canonical IN_PROGRESS statuses (PENDING/APPROVED do not claim)', async () => {
    for (const status of ['IN_PROGRESS', 'กำลังทำ']) {
      resetLockMocks()
      const d = startDeps({ status })

      await startJob(d)

      expect(claimTechnicianLocks, `claim for ${status}`).toHaveBeenCalledTimes(1)
      expect(d.saveJob, `save for ${status}`).toHaveBeenCalledTimes(1)
      expect(d.saveJob.mock.calls[0][0].Status).toBe(status)
      expect(d.toast.success).toHaveBeenCalled()
    }

    for (const status of ['PENDING', 'APPROVED']) {
      resetLockMocks()
      const d = startDeps({ status })

      await startJob(d)

      expect(claimTechnicianLocks, `no claim for ${status}`).not.toHaveBeenCalled()
      expect(commitTechnicianLocks, `no commit for ${status}`).not.toHaveBeenCalled()
      expect(releaseTechnicianLocks, `no release for ${status}`).not.toHaveBeenCalled()
      expect(d.saveJob, `save for ${status}`).toHaveBeenCalledTimes(1)
      expect(d.saveJob.mock.calls[0][0].Status).toBe(status)
      expect(d.toast.success).toHaveBeenCalled()
    }
  })
})
