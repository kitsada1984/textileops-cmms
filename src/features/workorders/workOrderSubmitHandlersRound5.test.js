import { describe, it, expect, vi } from 'vitest'
import { completeJob, quickStatusChange } from './workOrderSubmitHandlers'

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

function toast() {
  return { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }
}

const missingRow = () => Object.assign(
  new Error('JSON object requested, multiple (or no) rows returned'),
  { code: 'PGRST116' }
)

const conflictError = () => Object.assign(
  new Error('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่'),
  { code: 'RECORD_CONFLICT' }
)

const compDuration = {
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
}

describe('BUG-068: complete dialog aborts when live row is already COMPLETED', () => {
  it('warns จบงานแล้ว and does not save over the other device completion', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const job = {
      id: 'wo-68', Job_ID: 'JOB-68', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ',
      StartTimestamp: '2026-12-01T01:00:00.000Z', StartDate: '2026-12-01', JobType: 'REPAIR',
    }
    const live = {
      ...job, Status: 'COMPLETED', CompletedBy: 'other-device',
      EndTimestamp: '2026-12-02T03:00:00.000Z', updated_at: 'U2',
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }

    await completeJob({
      compSubmitting: false, compJob: job, compEndDate: '2026-12-02', compEndTime: '10:00',
      compCalcDuration: compDuration, saveJob, setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(), setCompJob: vi.fn(),
      toast: t, user: { username: 'admin', role: 'admin' }, cylinders: [],
      workOrderApi, allJobs: [job],
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('จบงานแล้ว', expect.any(String))
    expect(t.success).not.toHaveBeenCalled()
  })

  it('still completes a live IN_PROGRESS row', async () => {
    const t = toast()
    const saveJob = vi.fn().mockResolvedValue({})
    const job = {
      id: 'wo-68b', Job_ID: 'JOB-68B', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ',
      StartTimestamp: '2026-12-01T01:00:00.000Z', StartDate: '2026-12-01', JobType: 'REPAIR',
    }
    const live = { ...job, updated_at: 'U2' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }

    await completeJob({
      compSubmitting: false, compJob: job, compEndDate: '2026-12-02', compEndTime: '10:00',
      compCalcDuration: compDuration, saveJob, setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(), setCompJob: vi.fn(),
      toast: t, user: { username: 'admin', role: 'admin' }, cylinders: [],
      workOrderApi, allJobs: [job],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0].Status).toBe('COMPLETED')
    expect(t.success).toHaveBeenCalled()
  })
})

describe('BUG-075: post-live deleted row in quick status and complete', () => {
  it('quick status maps RECORD_CONFLICT + missing probe to the deleted-row warning', async () => {
    const t = toast()
    const job = {
      id: 'wo-75q', Job_ID: 'JOB-75Q', Status: 'WAITING_PARTS',
      Technicians: 'ช่างเอ', updated_at: 'U0',
    }
    const live = { ...job, updated_at: 'U1' }
    const workOrderApi = {
      get: vi.fn()
        .mockResolvedValueOnce(live)
        .mockRejectedValueOnce(missingRow()),
    }
    const saveJob = vi.fn().mockRejectedValue(conflictError())

    await quickStatusChange({
      job, nextStatusCode: 'IN_PROGRESS', canEdit: true, openCompleteModal: vi.fn(),
      saveJob, toast: t, user: { username: 'admin' }, cylinders: [],
      allJobs: [live], repairsLoaded: true, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(t.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(t.error).not.toHaveBeenCalled()
    expect(t.success).not.toHaveBeenCalled()
  })

  it('quick status maps a strict missing-row save error to the deleted-row warning', async () => {
    const t = toast()
    const job = {
      id: 'wo-75q2', Job_ID: 'JOB-75Q2', Status: 'WAITING_PARTS',
      Technicians: 'ช่างเอ', updated_at: 'U0',
    }
    const live = { ...job, updated_at: 'U1' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const saveJob = vi.fn().mockRejectedValue(missingRow())

    await quickStatusChange({
      job, nextStatusCode: 'IN_PROGRESS', canEdit: true, openCompleteModal: vi.fn(),
      saveJob, toast: t, user: { username: 'admin' }, cylinders: [],
      allJobs: [live], repairsLoaded: true, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(t.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(t.error).not.toHaveBeenCalled()
  })

  it('complete maps RECORD_CONFLICT + missing probe to the deleted-row warning and closes the modal', async () => {
    const t = toast()
    const setCompleteModalOpen = vi.fn()
    const setCompJob = vi.fn()
    const job = {
      id: 'wo-75c', Job_ID: 'JOB-75C', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ',
      StartTimestamp: '2026-12-01T01:00:00.000Z', StartDate: '2026-12-01', JobType: 'REPAIR',
      updated_at: 'U0',
    }
    const live = { ...job, updated_at: 'U1' }
    const workOrderApi = {
      get: vi.fn()
        .mockResolvedValueOnce(live)
        .mockRejectedValueOnce(missingRow()),
    }
    const saveJob = vi.fn().mockRejectedValue(conflictError())

    await completeJob({
      compSubmitting: false, compJob: job, compEndDate: '2026-12-02', compEndTime: '10:00',
      compCalcDuration: compDuration, saveJob, setCompSubmitting: vi.fn(),
      setCompleteModalOpen, setCompJob,
      toast: t, user: { username: 'admin', role: 'admin' }, cylinders: [],
      workOrderApi, allJobs: [job],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(t.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(t.error).not.toHaveBeenCalled()
    expect(setCompleteModalOpen).toHaveBeenCalledWith(false)
    expect(setCompJob).toHaveBeenCalledWith(null)
  })
})
