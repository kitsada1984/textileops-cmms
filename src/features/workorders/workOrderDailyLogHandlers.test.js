import { describe, it, expect, vi, beforeEach } from 'vitest'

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

import { claimTechnicianLocks, commitTechnicianLocks, releaseTechnicianLocks } from '../../api/techLockClient'
import * as repairModule from '../../modules/repair'
import * as pmModule from '../../components/pm/PMMonthlyScheduleView'

// The reverse sync writes through `updateRepairRequest` (the canonical writer);
// record those patches so the daily-log tests can observe the forwarded status.
const dbPatches = vi.hoisted(() => [])
vi.mock('../../api/dbClient', async (importOriginal) => {
  const actual = await importOriginal()
  const builder = {
    update: (payload) => {
      dbPatches.push(payload)
      return builder
    },
    insert: () => builder,
    delete: () => builder,
    select: () => builder,
    eq: () => builder,
    order: () => builder,
    maybeSingle: async () => ({ data: { id: 'rr-55', status: 'WAITING_TECH', technician_name: '' }, error: null }),
    single: async () => ({ data: { id: 'rr-55', status: 'WAITING_TECH', technician_name: '' }, error: null }),
  }
  // Only the repair reverse-sync write is expected here; every other table
  // keeps the "no row" result so unrelated behaviour locks stay strict.
  return {
    ...actual,
    db: {
      from: (table) => ({
        ...builder,
        maybeSingle: async () => (table === 'repair_requests'
          ? { data: { id: 'rr-55', status: 'WAITING_TECH', technician_name: '' }, error: null }
          : { data: null, error: null }),
        single: async () => (table === 'repair_requests'
          ? { data: { id: 'rr-55', status: 'WAITING_TECH', technician_name: '' }, error: null }
          : { data: null, error: null }),
      }),
    },
  }
})

import { saveDailyLog, confirmCancelJob, deleteDailyLog, resolveDailyLogJob } from './workOrderDailyLogHandlers'
import { REOPEN_CLEAR_FIELDS } from './workOrderInterruptions'

// Behavior locks: the moved handlers must act exactly as the in-component
// versions did — same guards, same payloads, same setter/toast sequences.
const job = { id: 'job-1', Job_ID: 'JOB-001', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }

function deps(over = {}) {
  return {
    dailyLogJob: job,
    allJobs: [job],
    saveJob: vi.fn().mockResolvedValue({}),
    toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() },
    user: { username: 'admin' },
    ...over,
  }
}

describe('workOrderDailyLogHandlers behavior', () => {
  it('resolveDailyLogJob prefers the fresh list copy, falls back to the modal job', () => {
    const fresh = { ...job, Status: 'COMPLETED' }

    expect(resolveDailyLogJob([fresh], job)).toBe(fresh)
    expect(resolveDailyLogJob([], job)).toBe(job)
  })

  it('save: warns on empty details and saves with entry + status', async () => {
    const d = deps({
      dailyLogDetails: '  ', dailyLogDate: '', dailyLogStatus: 'IN_PROGRESS',
      dailyLogHours: '', dailyLogTechs: [], setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(), cylinders: [],
    })
    await saveDailyLog(d)
    expect(d.toast.warning).toHaveBeenCalled()
    expect(d.saveJob).not.toHaveBeenCalled()

    const ok = deps({
      dailyLogDetails: 'ตรวจเครื่อง', dailyLogDate: '2026-11-06', dailyLogStatus: 'IN_PROGRESS',
      dailyLogHours: '2', dailyLogTechs: ['ช่างA'], setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(), cylinders: [],
    })
    await saveDailyLog(ok)
    const payload = ok.saveJob.mock.calls[0][0]
    expect(JSON.parse(payload.DailyLogs)).toHaveLength(1)
    expect(JSON.parse(payload.DailyLogs)[0].hours).toBe(2)
    expect(payload.Status).toBeTruthy()
    expect(ok.setDailyLogModalOpen).toHaveBeenCalledWith(false)
    expect(ok.setDailyLogJob).toHaveBeenCalledWith(null)
    expect(ok.toast.success).toHaveBeenCalled()
  })

  it('save: refuses to complete when the start time is more than a minute in the future', async () => {
    const futureJob = {
      id: 'job-future',
      Job_ID: 'JOB-FUTURE',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      StartTimestamp: new Date(Date.now() + 2 * 3600_000).toISOString(),
    }
    const d = deps({
      dailyLogJob: futureJob,
      allJobs: [futureJob],
      dailyLogDetails: 'ปิดงานหน้างาน',
      dailyLogDate: '',
      dailyLogStatus: 'COMPLETED',
      dailyLogHours: '',
      dailyLogTechs: ['ช่างA'],
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await saveDailyLog(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith(
      'เวลาจบงานไม่ถูกต้อง',
      expect.stringContaining('ก่อนเวลาเริ่มงาน')
    )
    expect(d.setDailyLogSubmitting).toHaveBeenLastCalledWith(false)
  })

  it('save: reports failures and always resets submitting', async () => {
    const d = deps({
      dailyLogDetails: 'x', dailyLogDate: '', dailyLogStatus: 'IN_PROGRESS',
      dailyLogHours: '', dailyLogTechs: [], setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(), cylinders: [],
    })
    d.saveJob.mockRejectedValueOnce(new Error('boom'))

    await saveDailyLog(d)
    expect(d.toast.error).toHaveBeenCalled()
    expect(d.setDailyLogSubmitting).toHaveBeenLastCalledWith(false)
  })

  it('confirmCancel: warns on empty reason and cancels with payload', async () => {
    const d = deps({
      cancelJobReason: '  ', setCancellingJobSubmitting: vi.fn(),
      setCancelJobModalOpen: vi.fn(), setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(),
    })
    await confirmCancelJob(d)
    expect(d.toast.warning).toHaveBeenCalled()
    expect(d.saveJob).not.toHaveBeenCalled()

    const ok = deps({
      cancelJobReason: 'งานซ้ำ', setCancellingJobSubmitting: vi.fn(),
      setCancelJobModalOpen: vi.fn(), setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(),
    })
    await confirmCancelJob(ok)
    expect(ok.saveJob).toHaveBeenCalled()
    expect(ok.setCancelJobModalOpen).toHaveBeenCalledWith(false)
    expect(ok.setDailyLogModalOpen).toHaveBeenCalledWith(false)
    expect(ok.toast.success).toHaveBeenCalled()
  })

  it('BUG-030: a negative daily-log hours value is not stored', async () => {
    const d = deps({
      dailyLogDetails: 'ตรวจเครื่อง', dailyLogDate: '2026-11-06', dailyLogStatus: 'IN_PROGRESS',
      dailyLogHours: '-2', dailyLogTechs: ['ช่างA'], setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(), cylinders: [],
    })

    await saveDailyLog(d)

    expect(JSON.parse(d.saveJob.mock.calls[0][0].DailyLogs)[0].hours).toBeNull()
  })

  it('BUG-030: keeps a valid fractional hours value and stores empty hours as null', async () => {
    const valid = deps({
      dailyLogDetails: 'ตรวจเครื่อง', dailyLogDate: '2026-11-06', dailyLogStatus: 'IN_PROGRESS',
      dailyLogHours: '2.5', dailyLogTechs: ['ช่างA'], setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(), cylinders: [],
    })
    await saveDailyLog(valid)
    expect(JSON.parse(valid.saveJob.mock.calls[0][0].DailyLogs)[0].hours).toBe(2.5)

    const empty = deps({
      dailyLogDetails: 'ตรวจเครื่อง', dailyLogDate: '2026-11-06', dailyLogStatus: 'IN_PROGRESS',
      dailyLogHours: '', dailyLogTechs: ['ช่างA'], setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(), cylinders: [],
    })
    await saveDailyLog(empty)
    expect(JSON.parse(empty.saveJob.mock.calls[0][0].DailyLogs)[0].hours).toBeNull()
  })

  it('BUG-006/BUG-025: cancelling a completed row closes its active interruption and clears completion stamps', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
    const completedJob = {
      id: 'J-cancel',
      Job_ID: 'JOB-CANCEL',
      Status: 'COMPLETED',
      EndDate: '2026-12-10',
      EndTime: '17:00:00',
      EndTimestamp: '2026-12-10T10:00:00.000Z',
      DateEnd: '2026-12-10T10:00:00.000Z',
      WorkingHoursDecimal: 8,
      WorkingDurationText: '1 วัน',
      Duration: 8,
      CompletedBy: 'หัวหน้าช่าง',
      Interruption_Logs: [{ id: 'INT-1', start_time: '2026-12-10T01:00:00.000Z', is_active: true }],
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockResolvedValue(completedJob) }

    await confirmCancelJob({
      dailyLogJob: completedJob, cancelJobReason: 'ยกเลิกแผนผลิต', allJobs: [completedJob],
      saveJob, setCancellingJobSubmitting: vi.fn(), setCancelJobModalOpen: vi.fn(),
      setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(),
      toast, user: { username: 'admin' }, canEdit: true, workOrderApi,
    })

    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('CANCELLED')
    expect(saved.CancellationReason).toBe('ยกเลิกแผนผลิต')
    expect(saved.EndTimestamp).toBe('')
    expect(saved.EndDate).toBe('')
    expect(saved.WorkingHoursDecimal).toBeNull()
    expect(saved.Duration).toBeNull()
    expect(saved.CompletedBy).toBe('')
    expect(saved.Interruption_Logs[0].is_active).toBe(false)
    expect(saved.Interruption_Logs[0].end_time).toBeTruthy()
    expect(JSON.parse(saved.DailyLogs).map((entry) => entry.status)).toContain('CANCELLED')
    expect(toast.success).toHaveBeenCalled()
  })

  it('BUG-019: a daily-log save cannot set CANCELLED on an active row but still logs on a cancelled row', async () => {
    const active = deps({
      dailyLogDetails: 'พยายามยกเลิกผ่านบันทึก', dailyLogDate: '2026-11-06',
      dailyLogStatus: 'CANCELLED', dailyLogHours: '', dailyLogTechs: ['ช่างA'],
      setDailyLogSubmitting: vi.fn(), setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(),
      cylinders: [],
    })
    await saveDailyLog(active)
    expect(active.saveJob).not.toHaveBeenCalled()
    expect(active.toast.warning).toHaveBeenCalledWith(
      'ต้องยกเลิกผ่านปุ่มยกเลิกเพื่อระบุเหตุผล',
      expect.any(String)
    )
    expect(active.setDailyLogSubmitting).toHaveBeenLastCalledWith(false)

    // A documentary append on an already-cancelled row stays allowed.
    const cancelledJob = { ...job, Status: 'CANCELLED' }
    const cancelledRow = deps({
      dailyLogJob: cancelledJob, allJobs: [cancelledJob],
      dailyLogDetails: 'บันทึกเพิ่มเติมหลังยกเลิก', dailyLogDate: '2026-11-06',
      dailyLogStatus: 'CANCELLED', dailyLogHours: '', dailyLogTechs: ['ช่างA'],
      setDailyLogSubmitting: vi.fn(), setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(),
      cylinders: [],
    })
    await saveDailyLog(cancelledRow)
    expect(cancelledRow.saveJob).toHaveBeenCalledTimes(1)
    expect(cancelledRow.toast.warning).not.toHaveBeenCalled()
  })

  it('BUG-019: a stale CANCELLED draft does not block a documentary append on a reopened row', async () => {
    // The modal was seeded from a cancelled row and the row was reopened while
    // it stayed open: CANCELLED is the draft value, not a status edit.
    const cancelledDraft = { id: 'job-reopened', Job_ID: 'JOB-REOPENED', Status: 'CANCELLED', Technicians: 'ช่างA' }
    const liveActive = { ...cancelledDraft, Status: 'IN_PROGRESS' }
    const d = deps({
      dailyLogJob: cancelledDraft, allJobs: [liveActive],
      dailyLogDetails: 'บันทึกหลังเปิดงานใหม่', dailyLogDate: '2026-11-06',
      dailyLogStatus: 'CANCELLED', dailyLogHours: '', dailyLogTechs: ['ช่างA'],
      setDailyLogSubmitting: vi.fn(), setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await saveDailyLog(d)

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.toast.warning).not.toHaveBeenCalled()
    expect(d.saveJob.mock.calls[0][0].Status).toBe('IN_PROGRESS')
  })

  it('delete: guards permission and removes the entry', async () => {
    const denied = deps({ canDelete: false, logId: 'DLOG-1', setDailyLogJob: vi.fn() })
    await deleteDailyLog(denied)
    expect(denied.saveJob).not.toHaveBeenCalled()

    const entry = { id: 'DLOG-1', details: 'x' }
    const logged = { ...job, DailyLogs: JSON.stringify([entry]) }
    const ok = deps({
      canDelete: true, logId: 'DLOG-1', setDailyLogJob: vi.fn(),
      dailyLogJob: logged, allJobs: [logged],
    })
    await deleteDailyLog(ok)
    expect(JSON.parse(ok.saveJob.mock.calls[0][0].DailyLogs)).toEqual([])
    expect(ok.setDailyLogJob).toHaveBeenCalled()
  })

  it('save: saves user-selected status and assigned technicians cleanly', async () => {
    const waitingJob = { id: 'job-w', Job_ID: 'JOB-W', Status: 'WAITING_TECH', Technicians: '-' }
    const ok = deps({
      dailyLogJob: waitingJob,
      allJobs: [waitingJob],
      dailyLogDetails: 'ตรวจเช็คแล้ว เริ่มเข้าทำ',
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างเอก'],
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })
    await saveDailyLog(ok)
    const payload = ok.saveJob.mock.calls[0][0]
    expect(payload.Status).toBe('IN_PROGRESS')
    expect(payload.Technicians).toBe('ช่างเอก')
  })

  it('save: early returns when dailyLogSubmitting is true', async () => {
    const d = deps({
      dailyLogDetails: 'ตรวจเครื่อง',
      dailyLogSubmitting: true,
      setDailyLogSubmitting: vi.fn(),
    })
    await saveDailyLog(d)
    expect(d.saveJob).not.toHaveBeenCalled()
  })

  it('save: preserves live technicians/status when the modal values were not edited (concurrent assignment not reverted)', async () => {
    const snapshot = { id: 'job-1', Job_ID: 'JOB-001', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const live = { id: 'job-1', Job_ID: 'JOB-001', Status: 'WAITING_PARTS', Technicians: 'ช่างB' }
    const ok = deps({
      dailyLogJob: snapshot,
      allJobs: [live],
      dailyLogDetails: 'อัปเดตความคืบหน้าหลังบ้าน',
      dailyLogDate: '2026-12-08',
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างA'],
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await saveDailyLog(ok)
    const payload = ok.saveJob.mock.calls[0][0]
    expect(payload.Status).toBe('WAITING_PARTS')
    expect(payload.Technicians).toBe('ช่างB')
    expect(payload.Tech).toBe('ช่างB')
    const entry = JSON.parse(payload.DailyLogs)[0]
    expect(entry.techs).toEqual(['ช่างB'])
    expect(entry.previousStatus).toBe('WAITING_PARTS')
  })

  it('save: still applies explicitly edited status/technicians over the live job (delta merge, BUG-046)', async () => {
    const snapshot = { id: 'job-1', Job_ID: 'JOB-001', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const live = { id: 'job-1', Job_ID: 'JOB-001', Status: 'WAITING_PARTS', Technicians: 'ช่างB' }
    const ok = deps({
      dailyLogJob: snapshot,
      allJobs: [live],
      dailyLogDetails: 'ย้ายช่างและปรับสถานะ',
      dailyLogDate: '2026-12-08',
      dailyLogStatus: 'WAITING_DYE_TEST',
      dailyLogTechs: ['ช่างC'],
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await saveDailyLog(ok)
    const payload = ok.saveJob.mock.calls[0][0]
    expect(payload.Status).toBe('WAITING_DYE_TEST')
    // Approved delta merge: the user removed A and added C; live-added B survives.
    expect(payload.Technicians).toBe('ช่างB, ช่างC')
    expect(payload.Tech).toBe('ช่างB, ช่างC')
  })

  it('save: clears EndDate and EndTimestamp when reopening a COMPLETED job back to active', async () => {
    const compJob = {
      id: 'job-c',
      Job_ID: 'JOB-C',
      Status: 'COMPLETED',
      EndDate: '2026-11-10',
      EndTimestamp: '2026-11-10T10:00:00.000Z',
      DateEnd: '2026-11-10T10:00:00.000Z',
      EndTime: '17:00:00',
    }
    const ok = deps({
      dailyLogJob: compJob,
      allJobs: [compJob],
      dailyLogDetails: 'เปิดงานแก้ไขเพิ่มเติม',
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างเอก'],
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await saveDailyLog(ok)
    const payload = ok.saveJob.mock.calls[0][0]
    expect(payload.Status).toBe('IN_PROGRESS')
    expect(payload.EndDate).toBe('')
    expect(payload.EndTimestamp).toBe('')
    expect(payload.DateEnd).toBe('')
    expect(payload.EndTime).toBe('')
  })

  it('delete: cleans legacy Comment.daily_logs fallback and reconciles Status when removing latest log', async () => {
    const multiLogJob = {
      id: 'job-multi',
      Job_ID: 'JOB-MULTI',
      Status: 'COMPLETED',
      Comment: JSON.stringify({
        synced_from_repair: true,
        request_no: 'RR-10',
        daily_logs: [
          { id: 'DLOG-1', date: '2026-11-10', status: 'WAITING_PARTS', details: 'รออะไหล่' },
          { id: 'DLOG-2', date: '2026-11-11', status: 'COMPLETED', details: 'ซ่อมผิด' },
        ],
      }),
      DailyLogs: JSON.stringify([
        { id: 'DLOG-1', date: '2026-11-10', status: 'WAITING_PARTS', details: 'รออะไหล่' },
        { id: 'DLOG-2', date: '2026-11-11', status: 'COMPLETED', details: 'ซ่อมผิด' },
      ]),
    }

    const ok = deps({
      canDelete: true,
      logId: 'DLOG-2',
      dailyLogJob: multiLogJob,
      allJobs: [multiLogJob],
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })
    await deleteDailyLog(ok)

    const saved = ok.saveJob.mock.calls[0][0]
    expect(JSON.parse(saved.DailyLogs)).toHaveLength(1)
    expect(JSON.parse(saved.DailyLogs)[0].id).toBe('DLOG-1')
    expect(saved.Status).toBe('WAITING_PARTS')
    expect(JSON.parse(saved.Comment).daily_logs).toHaveLength(1)
    expect(JSON.parse(saved.Comment).synced_from_repair).toBe(true)
  })

  it('delete: reverts Status to previousStatus when deleting the sole progress log', async () => {
    const soleJob = {
      id: 'job-sole',
      Job_ID: 'JOB-SOLE',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างเอ',
    }
    const saveMock = vi.fn().mockResolvedValue({})
    await saveDailyLog(deps({
      dailyLogJob: soleJob,
      allJobs: [soleJob],
      saveJob: saveMock,
      dailyLogDetails: 'ปิดงานชั่วคราว',
      dailyLogDate: '2026-11-12',
      dailyLogStatus: 'COMPLETED',
      dailyLogTechs: ['ช่างเอ'],
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    }))

    const afterSave = saveMock.mock.calls[0][0]
    const savedLogId = JSON.parse(afterSave.DailyLogs)[0].id

    const delSaveMock = vi.fn().mockResolvedValue({})
    await deleteDailyLog(deps({
      canDelete: true,
      logId: savedLogId,
      dailyLogJob: afterSave,
      allJobs: [afterSave],
      saveJob: delSaveMock,
      setDailyLogJob: vi.fn(),
      cylinders: [],
    }))

    const afterDelete = delSaveMock.mock.calls[0][0]
    expect(JSON.parse(afterDelete.DailyLogs)).toEqual([])
    expect(afterDelete.Status).toBe('IN_PROGRESS')
    expect(afterDelete.EndDate).toBe('')
    expect(afterDelete.EndTime).toBe('')
    expect(afterDelete.EndTimestamp).toBe('')
    expect(afterDelete.DateEnd).toBe('')
    expect(afterDelete.WorkingDurationText).toBe('')
    expect(afterDelete.WorkingHoursDecimal).toBeNull()
    expect(afterDelete.Duration).toBeNull()
    expect(Array.isArray(afterDelete.StatusHistory)).toBe(true)

    // Backdated completion aligns EndTimestamp/DateEnd with dailyLogDate instead of wall-clock today
    expect(afterSave.EndDate).toBe('2026-11-12')
    expect(new Date(afterSave.EndTimestamp).toISOString().slice(0, 10)).toMatch(/^2026-11-1[12]$/)
  })

  it('save: allows a documentary append on a completed row without completion rights', async () => {
    const legacyCompleted = {
      id: 'job-legacy-complete',
      Job_ID: 'JOB-LEGACY-COMP',
      Status: 'COMPLETED',
      Technicians: 'ช่างเอ',
      StartTimestamp: '2026-12-01T08:00:00.000Z',
      CompletedBy: 'ช่างเอ',
      Duration: 0.7,
      WorkingHoursDecimal: 0.7,
    }
    const saveMock = vi.fn().mockResolvedValue({})
    const d = deps({
      dailyLogJob: legacyCompleted,
      allJobs: [legacyCompleted],
      dailyLogDetails: 'ตรวจเครื่อง',
      dailyLogDate: '2026-12-02',
      dailyLogStatus: 'COMPLETED',
      dailyLogHours: '',
      dailyLogTechs: ['ช่างเอ'],
      saveJob: saveMock,
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
      user: { username: 'tech-other', full_name: 'ช่างอื่น', role: 'technician' },
    })

    await saveDailyLog(d)

    expect(saveMock).toHaveBeenCalledTimes(1)
    const payload = saveMock.mock.calls[0][0]
    expect(payload.Status).toBe('COMPLETED')
    // No completion patch: the row's stamps/durations are left alone.
    expect(payload.EndTimestamp).toBeUndefined()
    expect(payload.CompletedBy).toBe('ช่างเอ')
    expect(payload.Duration).toBe(0.7)
    expect(payload.WorkingHoursDecimal).toBe(0.7)
  })

  it('save: keeps an existing end time on a documentary append to a completed row', async () => {
    const legacyCompleted = {
      id: 'job-legacy-endtime',
      Job_ID: 'JOB-LEGACY-END',
      Status: 'COMPLETED',
      Technicians: 'ช่างเอ',
      StartTimestamp: '2026-12-01T08:00:00.000Z',
      EndTime: '17:00:00',
    }
    const saveMock = vi.fn().mockResolvedValue({})
    const d = deps({
      dailyLogJob: legacyCompleted,
      allJobs: [legacyCompleted],
      dailyLogDetails: 'ตรวจ',
      dailyLogDate: '2026-12-02',
      dailyLogStatus: 'COMPLETED',
      dailyLogHours: '',
      dailyLogTechs: ['ช่างเอ'],
      saveJob: saveMock,
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await saveDailyLog(d)

    expect(saveMock).toHaveBeenCalledTimes(1)
    expect(saveMock.mock.calls[0][0].EndTime).toBe('17:00:00')
  })

  it('save: does not zero a completed row whose EndTime is an ISO stamp', async () => {
    const completedIso = {
      id: 'job-iso-end',
      Job_ID: 'JOB-ISO-END',
      Status: 'COMPLETED',
      Technicians: 'ช่างเอ',
      StartTimestamp: '2026-11-30T01:00:00.000Z',
      // The app stores an ISO timestamp here (repair sync / edit modal), not HH:mm:ss.
      EndTime: '2026-12-01T05:00:00.000Z',
      CompletedBy: 'ช่างเอ',
      Duration: 4,
      WorkingHoursDecimal: 4,
      GrossDurationHours: 4,
      SundayDurationHours: 0,
      LostDurationHours: 0,
    }
    const saveMock = vi.fn().mockResolvedValue({})
    const d = deps({
      dailyLogJob: completedIso,
      allJobs: [completedIso],
      dailyLogDetails: 'บันทึกเพิ่มเติม',
      dailyLogDate: '2026-12-02',
      dailyLogStatus: 'COMPLETED',
      dailyLogHours: '',
      dailyLogTechs: ['ช่างเอ'],
      saveJob: saveMock,
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await saveDailyLog(d)

    expect(saveMock).toHaveBeenCalledTimes(1)
    const payload = saveMock.mock.calls[0][0]
    // Documentary append: the real duration must survive.
    expect(payload.WorkingHoursDecimal).toBe(4)
    expect(payload.Duration).toBe(4)
    expect(payload.GrossDurationHours).toBe(4)
    expect(payload.EndTime).toBe('2026-12-01T05:00:00.000Z')
  })

  it('save: writes the full completion duration set for a daily-log completion', async () => {
    const active = {
      id: 'job-duration-set',
      Job_ID: 'JOB-DURATION-SET',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างเอ',
      StartTimestamp: '2026-11-30T01:00:00.000Z',
    }
    const saveMock = vi.fn().mockResolvedValue({})
    const d = deps({
      dailyLogJob: active,
      allJobs: [active],
      dailyLogDetails: 'เสร็จแล้ว',
      dailyLogDate: '2026-12-01',
      dailyLogStatus: 'COMPLETED',
      dailyLogHours: '',
      dailyLogTechs: ['ช่างเอ'],
      saveJob: saveMock,
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await saveDailyLog(d)

    expect(saveMock).toHaveBeenCalledTimes(1)
    const payload = saveMock.mock.calls[0][0]
    for (const key of [
      'Duration', 'WorkingHoursDecimal', 'WorkingDurationText',
      'GrossDurationHours', 'GrossDurationText',
      'OffShiftDurationHours', 'OffShiftDurationText',
      'SundayDurationHours', 'SundayDurationText',
      'LostDurationHours', 'LostDurationText',
    ]) {
      expect(payload).toHaveProperty(key)
    }
  })

  it('save: enforces canEdit and canUserCompleteJob RBAC locks cleanly', async () => {
    const saveMock = vi.fn().mockResolvedValue({})
    await saveDailyLog(deps({
      canEdit: false,
      dailyLogDetails: 'ทดลองแก้',
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างเอ'],
      saveJob: saveMock,
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    }))
    expect(saveMock).not.toHaveBeenCalled()

    await saveDailyLog(deps({
      canEdit: true,
      user: { role: 'technician', full_name: 'คนอื่น' },
      dailyLogDetails: 'ขอปิดงานแทน',
      dailyLogStatus: 'COMPLETED',
      dailyLogTechs: ['ช่างเอ'],
      saveJob: saveMock,
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    }))
    expect(saveMock).not.toHaveBeenCalled()
  })

  it('delete: reverse-syncs finalStatusPatch WAITING_TECH to linked repair request when statusPatch itself is empty', async () => {
    const updateMock = vi.fn().mockResolvedValue({ ok: true })
    const onRepairChanged = vi.fn()
    const currentJob = {
      id: 'job-sync-1',
      Job_ID: 'JOB-SYNC-1',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202612-0055' }),
      DailyLogs: [
        {
          id: 'DL-REV-1',
          details: 'มอบหมายช่างA',
          previousStatus: 'IN_PROGRESS',
          statusAfter: 'IN_PROGRESS',
          previousTechs: [],
        },
      ],
    }

    await deleteDailyLog(deps({
      dailyLogJob: currentJob,
      allJobs: [currentJob],
      canDelete: true,
      logId: 'DL-REV-1',
      setDailyLogJob: vi.fn(),
      repairRequests: [{ id: 'rr-55', request_no: 'RR202612-0055', status: 'IN_PROGRESS', technician_name: 'ช่างA' }],
      repairsLoaded: true,
      repairRequestApi: { update: updateMock },
      onRepairChanged,
    }))

    await vi.waitFor(() => {
      // The patch goes through the CAS writer; the removed absolute
      // `repairRequestApi.update` fallback must not be used.
      expect(dbPatches).toContainEqual(expect.objectContaining({
        status: 'WAITING_TECH',
        technician_name: '',
      }))
      expect(updateMock).not.toHaveBeenCalled()
    })
  })

  it('delete: keeps a newer technician assignment instead of restoring the log snapshot', async () => {
    const driftedJob = {
      id: 'job-tech-drift',
      Job_ID: 'JOB-TECH-DRIFT',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างบี',
      DailyLogs: [
        {
          id: 'DL-DRIFT',
          date: '2026-12-01',
          timestamp: '2026-12-01T08:00:00.000Z',
          status: 'IN_PROGRESS',
          previousStatus: 'WAITING_TECH',
          previousTechs: ['ช่างเอ'],
          techs: ['ช่างเอ'],
          details: 'มอบหมายช่างเอ',
        },
      ],
    }
    const saveMock = vi.fn().mockResolvedValue({})

    await deleteDailyLog(deps({
      dailyLogJob: driftedJob,
      allJobs: [driftedJob],
      canDelete: true,
      logId: 'DL-DRIFT',
      saveJob: saveMock,
      setDailyLogJob: vi.fn(),
      cylinders: [],
    }))

    const payload = saveMock.mock.calls[0][0]
    // ช่างบี was assigned after the log was written: the delete must not revert it.
    expect(payload.Technicians).toBe('ช่างบี')
    expect(payload.Status).toBe('IN_PROGRESS')
  })

  it('delete: restores completion fields captured when the log reopened a completed job', async () => {
    const completedJob = {
      id: 'job-reopen-complete',
      Job_ID: 'JOB-REOPEN-COMPLETE',
      Status: 'COMPLETED',
      Technicians: 'ช่างเอ',
      StartDate: '2026-12-01',
      StartTimestamp: '2026-12-01T08:00:00.000Z',
      EndDate: '2026-12-02',
      EndTime: '17:00:00',
      EndTimestamp: '2026-12-02T10:00:00.000Z',
      DateEnd: '2026-12-02T10:00:00.000Z',
      WorkingDurationText: '1 วัน',
      WorkingHoursDecimal: 12,
      Duration: 12,
      CompletedBy: 'ช่างเอ',
    }
    const reopen = deps({
      dailyLogJob: completedJob,
      allJobs: [completedJob],
      dailyLogDetails: 'กลับมาแก้ไขต่อ',
      dailyLogDate: '2026-12-03',
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogHours: '',
      dailyLogTechs: ['ช่างเอ'],
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })
    await saveDailyLog(reopen)

    const afterReopen = reopen.saveJob.mock.calls[0][0]
    const logs = JSON.parse(afterReopen.DailyLogs)
    expect(logs[0].previousCompletion.EndTimestamp).toBe('2026-12-02T10:00:00.000Z')
    expect(logs[0].previousCompletion.WorkingHoursDecimal).toBe(12)

    const del = deps({
      canDelete: true,
      logId: logs[0].id,
      dailyLogJob: afterReopen,
      allJobs: [afterReopen],
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })
    await deleteDailyLog(del)

    const afterDelete = del.saveJob.mock.calls[0][0]
    expect(afterDelete.Status).toBe('COMPLETED')
    expect(afterDelete.EndDate).toBe('2026-12-02')
    expect(afterDelete.EndTimestamp).toBe('2026-12-02T10:00:00.000Z')
    expect(afterDelete.WorkingHoursDecimal).toBe(12)
    expect(afterDelete.CompletedBy).toBe('ช่างเอ')
  })

  it('delete: keeps the job active for a legacy reopen log with no completion snapshot', async () => {
    const legacyJob = {
      id: 'job-legacy-reopen',
      Job_ID: 'JOB-LEGACY-REOPEN',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างเอ',
      DailyLogs: JSON.stringify([
        { id: 'DL-LEGACY', status: 'IN_PROGRESS', previousStatus: 'COMPLETED', details: 'legacy reopen' },
      ]),
    }

    const del = deps({
      canDelete: true,
      logId: 'DL-LEGACY',
      dailyLogJob: legacyJob,
      allJobs: [legacyJob],
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })
    await deleteDailyLog(del)

    const afterDelete = del.saveJob.mock.calls[0][0]
    expect(afterDelete.Status).toBe('IN_PROGRESS')
  })

  it('merges a concurrent daily log from the live job instead of overwriting it', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: JSON.stringify([{ id: 'L1', timestamp: 't1' }]) }
    const live = {
      id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U2',
      DailyLogs: JSON.stringify([{ id: 'L1', timestamp: 't1' }, { id: 'L2', timestamp: 't2' }]),
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }

    await saveDailyLog({
      dailyLogJob: snapshot, dailyLogDetails: 'งานวันนี้', dailyLogDate: '2026-12-11',
      dailyLogStatus: 'IN_PROGRESS', dailyLogHours: '', dailyLogTechs: [],
      allJobs: [snapshot], saveJob, setDailyLogSubmitting: vi.fn(), setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(), toast, user: { role: 'admin', username: 'a' }, cylinders: [],
      canEdit: true, workOrderApi,
    })

    const saved = JSON.parse(saveJob.mock.calls[0][0].DailyLogs)
    expect(saved.map((l) => l.id)).toEqual(['L1', 'L2', expect.any(String)])
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U2' })
  })

  it('retries once with the refreshed job when the save conflicts', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: '[]' }
    const live1 = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U1', DailyLogs: '[]' }
    const live2 = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U2', DailyLogs: JSON.stringify([{ id: 'L9' }]) }
    const saveJob = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
      .mockResolvedValueOnce({})
    const workOrderApi = { get: vi.fn().mockResolvedValueOnce(live1).mockResolvedValueOnce(live2) }

    await saveDailyLog({
      dailyLogJob: snapshot, dailyLogDetails: 'งานวันนี้', dailyLogDate: '2026-12-11',
      dailyLogStatus: 'IN_PROGRESS', dailyLogHours: '', dailyLogTechs: [],
      allJobs: [snapshot], saveJob, setDailyLogSubmitting: vi.fn(), setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(), toast, user: { role: 'admin', username: 'a' }, cylinders: [],
      canEdit: true, workOrderApi,
    })

    expect(workOrderApi.get).toHaveBeenCalledTimes(2)
    expect(saveJob).toHaveBeenCalledTimes(2)
    const retried = JSON.parse(saveJob.mock.calls[1][0].DailyLogs)
    expect(retried.map((l) => l.id)).toContain('L9')
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U2' })
    expect(toast.warning).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalled()
  })

  it('save: warns and stops after a second conflict without closing the modal', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: '[]' }
    const live = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U2', DailyLogs: '[]' }
    const saveJob = vi.fn().mockRejectedValue(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const setDailyLogSubmitting = vi.fn()
    const setDailyLogModalOpen = vi.fn()

    await saveDailyLog({
      dailyLogJob: snapshot, dailyLogDetails: 'งานวันนี้', dailyLogDate: '2026-12-11',
      dailyLogStatus: 'IN_PROGRESS', dailyLogHours: '', dailyLogTechs: [],
      allJobs: [snapshot], saveJob, setDailyLogSubmitting, setDailyLogModalOpen,
      setDailyLogJob: vi.fn(), toast, user: { role: 'admin', username: 'a' }, cylinders: [],
      canEdit: true, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(toast.warning).toHaveBeenCalledWith('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    expect(setDailyLogModalOpen).not.toHaveBeenCalled()
    expect(setDailyLogSubmitting).toHaveBeenLastCalledWith(false)
  })

  it('keeps a concurrently appended log when deleting a different one', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: JSON.stringify([{ id: 'L1' }]) }
    const live = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U2', DailyLogs: JSON.stringify([{ id: 'L1' }, { id: 'L2' }]) }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }

    await deleteDailyLog({
      dailyLogJob: snapshot, canDelete: true, allJobs: [snapshot], logId: 'L1',
      saveJob, workOrderApi, setDailyLogJob: vi.fn(), toast, user: { role: 'admin', username: 'a' }, cylinders: [],
    })

    expect(workOrderApi.get).toHaveBeenCalledWith('J1')
    const saved = JSON.parse(saveJob.mock.calls[0][0].DailyLogs)
    expect(saved.map((l) => l.id)).toEqual(['L2'])
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U2' })
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('delete: reports a missing entry from the live row and never saves a no-op', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: JSON.stringify([{ id: 'L1' }]) }
    const live = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U2', DailyLogs: JSON.stringify([{ id: 'L2' }]) }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const setDailyLogJob = vi.fn()

    await deleteDailyLog({
      dailyLogJob: snapshot, canDelete: true, allJobs: [snapshot], logId: 'L1',
      saveJob, workOrderApi, setDailyLogJob, toast, user: { role: 'admin', username: 'a' }, cylinders: [],
    })

    expect(workOrderApi.get).toHaveBeenCalledWith('J1')
    expect(saveJob).not.toHaveBeenCalled()
    expect(toast.info).toHaveBeenCalledWith('ไม่พบรายการบันทึกประจำวัน', 'รายการนี้อาจถูกลบไปแล้ว')
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.warning).not.toHaveBeenCalled()
    expect(setDailyLogJob).not.toHaveBeenCalled()
  })

  it('delete: a conflict retry that finds the entry already gone stops with the info toast', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: JSON.stringify([{ id: 'L1' }]) }
    const live1 = { ...snapshot, updated_at: 'U1', DailyLogs: JSON.stringify([{ id: 'L1' }]) }
    const live2 = { ...snapshot, updated_at: 'U2', DailyLogs: '[]' }
    const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = { get: vi.fn().mockResolvedValueOnce(live1).mockResolvedValueOnce(live2) }
    const setDailyLogJob = vi.fn()

    await deleteDailyLog({
      dailyLogJob: snapshot, canDelete: true, allJobs: [snapshot], logId: 'L1',
      saveJob, workOrderApi, setDailyLogJob, toast, user: { role: 'admin', username: 'a' }, cylinders: [],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(toast.info).toHaveBeenCalledWith('ไม่พบรายการบันทึกประจำวัน', 'รายการนี้อาจถูกลบไปแล้ว')
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.warning).not.toHaveBeenCalled()
    expect(setDailyLogJob).not.toHaveBeenCalled()
  })

  it('delete: warns and stops after a second conflict', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: JSON.stringify([{ id: 'L1' }]) }
    const live = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U2', DailyLogs: JSON.stringify([{ id: 'L1' }]) }
    const saveJob = vi.fn().mockRejectedValue(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const setDailyLogJob = vi.fn()

    await deleteDailyLog({
      dailyLogJob: snapshot, canDelete: true, allJobs: [snapshot], logId: 'L1',
      saveJob, workOrderApi, setDailyLogJob, toast, user: { role: 'admin', username: 'a' }, cylinders: [],
    })

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(toast.warning).toHaveBeenCalledWith('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    expect(setDailyLogJob).not.toHaveBeenCalled()
  })

  it('save: warns and stops without a snapshot-absolute retry when the post-conflict reread fails', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: '[]' }
    const live1 = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U1', DailyLogs: '[]' }
    const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = { get: vi.fn().mockResolvedValueOnce(live1).mockRejectedValueOnce(new Error('offline')) }

    await saveDailyLog({
      dailyLogJob: snapshot, dailyLogDetails: 'งานวันนี้', dailyLogDate: '2026-12-11',
      dailyLogStatus: 'IN_PROGRESS', dailyLogHours: '', dailyLogTechs: [],
      allJobs: [snapshot], saveJob, setDailyLogSubmitting: vi.fn(), setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(), toast, user: { role: 'admin', username: 'a' }, cylinders: [],
      canEdit: true, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(toast.warning).toHaveBeenCalledWith('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('delete: warns and stops without a snapshot-absolute retry when the post-conflict reread fails', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: JSON.stringify([{ id: 'L1' }]) }
    const live1 = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U1', DailyLogs: JSON.stringify([{ id: 'L1' }]) }
    const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = { get: vi.fn().mockResolvedValueOnce(live1).mockRejectedValueOnce(new Error('offline')) }
    const setDailyLogJob = vi.fn()

    await deleteDailyLog({
      dailyLogJob: snapshot, canDelete: true, allJobs: [snapshot], logId: 'L1',
      saveJob, workOrderApi, setDailyLogJob, toast, user: { role: 'admin', username: 'a' }, cylinders: [],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(toast.warning).toHaveBeenCalledWith('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    expect(setDailyLogJob).not.toHaveBeenCalled()
  })

  it('save: falls back to the absolute save when the live read fails on an updated_at snapshot', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'STALE', DailyLogs: JSON.stringify([{ id: 'L1' }]) }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockRejectedValue(new Error('offline')) }

    await saveDailyLog({
      dailyLogJob: snapshot, dailyLogDetails: 'งานวันนี้', dailyLogDate: '2026-12-11',
      dailyLogStatus: 'IN_PROGRESS', dailyLogHours: '', dailyLogTechs: [],
      allJobs: [snapshot], saveJob, setDailyLogSubmitting: vi.fn(), setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(), toast, user: { role: 'admin', username: 'a' }, cylinders: [],
      canEdit: true, workOrderApi,
    })

    // A failed live read must behave exactly as before the CAS existed: one
    // snapshot-based save on the absolute path, never the stale updated_at.
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1].expectedUpdatedAt).toBeUndefined()
    const saved = JSON.parse(saveJob.mock.calls[0][0].DailyLogs)
    expect(saved.map((l) => l.id)).toEqual(['L1', expect.any(String)])
    expect(toast.success).toHaveBeenCalled()
  })

  it('save: sends the live version when both the snapshot and the live row carry updated_at', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'STALE', DailyLogs: '[]' }
    const live = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'LIVE', DailyLogs: JSON.stringify([{ id: 'L2' }]) }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }

    await saveDailyLog({
      dailyLogJob: snapshot, dailyLogDetails: 'งานวันนี้', dailyLogDate: '2026-12-11',
      dailyLogStatus: 'IN_PROGRESS', dailyLogHours: '', dailyLogTechs: [],
      allJobs: [snapshot], saveJob, setDailyLogSubmitting: vi.fn(), setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(), toast, user: { role: 'admin', username: 'a' }, cylinders: [],
      canEdit: true, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'LIVE' })
  })

  it('delete: falls back to the absolute save when the live read fails on an updated_at snapshot', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
    const snapshot = {
      id: 'J1', Status: 'IN_PROGRESS', updated_at: 'STALE',
      DailyLogs: JSON.stringify([{ id: 'L1' }, { id: 'L2' }]),
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockRejectedValue(new Error('offline')) }

    await deleteDailyLog({
      dailyLogJob: snapshot, canDelete: true, allJobs: [snapshot], logId: 'L1',
      saveJob, workOrderApi, setDailyLogJob: vi.fn(), toast, user: { role: 'admin', username: 'a' }, cylinders: [],
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1].expectedUpdatedAt).toBeUndefined()
    const saved = JSON.parse(saveJob.mock.calls[0][0].DailyLogs)
    expect(saved.map((l) => l.id)).toEqual(['L2'])
    expect(toast.success).toHaveBeenCalled()
  })

  it('cancels from the live job with its version and aborts on a conflict', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U1' }
    const live = { ...snapshot, updated_at: 'U2', Technicians: 'ช่างA' }
    const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
    const setCancellingJobSubmitting = vi.fn()
    const setCancelJobModalOpen = vi.fn()
    const setDailyLogModalOpen = vi.fn()
    const setDailyLogJob = vi.fn()

    await confirmCancelJob({
      dailyLogJob: snapshot, cancelJobReason: 'เหตุผล', allJobs: [snapshot],
      saveJob, setCancellingJobSubmitting, setCancelJobModalOpen, setDailyLogModalOpen, setDailyLogJob,
      toast, user: { username: 'admin' }, canEdit: true, workOrderApi,
    })

    // The payload comes from the live row and the save carries its version.
    expect(saveJob.mock.calls[0][0].Technicians).toBe('ช่างA')
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U2' })
    // A conflict aborts (no blind retry): error toast, no success, modal stays open.
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
    expect(toast.success).not.toHaveBeenCalled()
    expect(setCancelJobModalOpen).not.toHaveBeenCalled()
    expect(setDailyLogModalOpen).not.toHaveBeenCalled()
    expect(setDailyLogJob).not.toHaveBeenCalled()
    expect(setCancellingJobSubmitting).toHaveBeenLastCalledWith(false)
  })

  it('cancel: falls back to the absolute save when the live read fails', async () => {
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
    const snapshot = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'STALE' }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockRejectedValue(new Error('offline')) }
    const setCancelJobModalOpen = vi.fn()

    await confirmCancelJob({
      dailyLogJob: snapshot, cancelJobReason: 'งานซ้ำ', allJobs: [snapshot],
      saveJob, setCancellingJobSubmitting: vi.fn(), setCancelJobModalOpen,
      setDailyLogModalOpen: vi.fn(), setDailyLogJob: vi.fn(),
      toast, user: { username: 'admin' }, canEdit: true, workOrderApi,
    })

    // A failed live read keeps the old absolute-cancel path: one save, no
    // stale version guard, full success sequence.
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1].expectedUpdatedAt).toBeUndefined()
    expect(saveJob.mock.calls[0][0].updated_at).not.toBe('STALE')
    expect(toast.success).toHaveBeenCalled()
    expect(setCancelJobModalOpen).toHaveBeenCalledWith(false)
  })
})

describe('BUG-005: a cancelled row reopened from the daily log drops its completion output', () => {
  it('clears the completion stamps and duration stats on CANCELLED -> IN_PROGRESS', async () => {
    const cancelled = {
      id: 'job-cancelled',
      Job_ID: 'JOB-CANCELLED',
      Status: 'CANCELLED',
      Technicians: 'ช่างเอก',
      EndDate: '2026-11-10',
      EndTime: '17:00:00',
      EndTimestamp: '2026-11-10T10:00:00.000Z',
      DateEnd: '2026-11-10T10:00:00.000Z',
      WorkingDurationText: '1 วัน',
      WorkingHoursDecimal: 8,
      Duration: 8,
      GrossDurationHours: 9,
      GrossDurationText: '1 วัน 1 ชม.',
      OffShiftDurationHours: 0,
      OffShiftDurationText: '0 ชม.',
      SundayDurationHours: 0,
      SundayDurationText: '0 ชม.',
      LostDurationHours: 1,
      LostDurationText: '1 ชม.',
      CompletedBy: 'ช่างเอก',
    }
    const ok = deps({
      dailyLogJob: cancelled,
      allJobs: [cancelled],
      dailyLogDetails: 'เปิดงานแก้ไขเพิ่มเติม',
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างเอก'],
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await saveDailyLog(ok)

    expect(ok.saveJob).toHaveBeenCalledTimes(1)
    const payload = ok.saveJob.mock.calls[0][0]
    expect(payload.Status).toBe('IN_PROGRESS')
    for (const [key, cleared] of Object.entries(REOPEN_CLEAR_FIELDS)) {
      expect(payload[key]).toEqual(cleared)
    }
    for (const key of ['GrossDurationText', 'OffShiftDurationText', 'SundayDurationText', 'LostDurationText']) {
      expect(payload[key]).toBe('')
    }
  })
})

// BUG-023: a row deleted by another device must abort the write instead of
// saving the stale snapshot back (which would recreate the deleted row).
describe('BUG-023: daily-log writes abort on a deleted work order', () => {
  const missingRow = () => Object.assign(
    new Error('JSON object requested, multiple (or no) rows returned'),
    { code: 'PGRST116' }
  )

  it('saveDailyLog warns, closes, and does not save the snapshot', async () => {
    const d = deps({
      dailyLogDetails: 'ทำงานต่อ',
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างA'],
      dailyLogDate: '2026-12-14',
      dailyLogHours: '1',
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
      workOrderApi: { get: vi.fn().mockRejectedValue(missingRow()) },
    })

    await saveDailyLog(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'ใบสั่งงานถูกลบไปแล้ว',
      expect.stringContaining('ถูกลบ')
    )
    expect(d.setDailyLogModalOpen).toHaveBeenCalledWith(false)
    expect(d.setDailyLogJob).toHaveBeenCalledWith(null)
  })
})

// BUG-046 (approved): a daily-log technician edit applies only the user's
// add/remove delta on the live list instead of replacing the whole list.
describe('BUG-046: daily-log technician edits merge as a delta', () => {
  const saveDeps = (over = {}) => deps({
    dailyLogDetails: 'อัปเดตงาน',
    dailyLogDate: '2026-12-14',
    dailyLogHours: '',
    setDailyLogSubmitting: vi.fn(),
    setDailyLogModalOpen: vi.fn(),
    setDailyLogJob: vi.fn(),
    cylinders: [],
    ...over,
  })

  it('keeps a technician another device added while the user adds another', async () => {
    const snapshot = { id: 'job-046a', Job_ID: 'JOB-046A', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const live = { ...snapshot, Technicians: 'ช่างA, ช่างC' }
    const ok = saveDeps({
      dailyLogJob: snapshot, allJobs: [live],
      dailyLogStatus: 'IN_PROGRESS', dailyLogTechs: ['ช่างA', 'ช่างB'],
    })

    await saveDailyLog(ok)

    const payload = ok.saveJob.mock.calls[0][0]
    expect(payload.Technicians).toBe('ช่างA, ช่างC, ช่างB')
    expect(payload.Tech).toBe('ช่างA, ช่างC, ช่างB')
    expect(JSON.parse(payload.DailyLogs)[0].techs).toEqual(['ช่างA', 'ช่างC', 'ช่างB'])
  })

  it('removes only the snapshot technician the user removed, keeping live names', async () => {
    const snapshot = { id: 'job-046b', Job_ID: 'JOB-046B', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const live = { ...snapshot, Technicians: 'ช่างA, ช่างC' }
    const ok = saveDeps({
      dailyLogJob: snapshot, allJobs: [live],
      dailyLogStatus: 'IN_PROGRESS', dailyLogTechs: [],
    })

    await saveDailyLog(ok)

    const payload = ok.saveJob.mock.calls[0][0]
    expect(payload.Technicians).toBe('ช่างC')
    expect(payload.Tech).toBe('ช่างC')
  })

  it('keeps the live list untouched when the user did not edit technicians', async () => {
    const snapshot = { id: 'job-046c', Job_ID: 'JOB-046C', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const live = { ...snapshot, Technicians: 'ช่างA, ช่างC' }
    const ok = saveDeps({
      dailyLogJob: snapshot, allJobs: [live],
      dailyLogStatus: 'IN_PROGRESS', dailyLogTechs: ['ช่างA'],
    })

    await saveDailyLog(ok)

    const payload = ok.saveJob.mock.calls[0][0]
    expect(payload.Technicians).toBe('ช่างA, ช่างC')
  })

  it('resolves WAITING_TECH -> IN_PROGRESS from the merged technician list', async () => {
    const snapshot = { id: 'job-046d', Job_ID: 'JOB-046D', Status: 'WAITING_TECH', Technicians: '' }
    const live = { ...snapshot }
    const ok = saveDeps({
      dailyLogJob: snapshot, allJobs: [live],
      dailyLogStatus: 'WAITING_TECH', dailyLogTechs: ['ช่างB'],
    })

    await saveDailyLog(ok)

    const payload = ok.saveJob.mock.calls[0][0]
    expect(payload.Technicians).toBe('ช่างB')
    expect(payload.Status).toBe('IN_PROGRESS')
  })
})

// BUG-048: a daily-log save must not complete a CANCELLED row.
describe('BUG-048: daily-log save cannot complete a cancelled row', () => {
  it('warns with the reopen-first message and does not save', async () => {
    const cancelled = {
      id: 'job-can-048', Job_ID: 'JOB-CAN-048', Status: 'CANCELLED',
      Technicians: 'ช่างA', CancellationReason: 'ลูกค้ายกเลิก',
    }
    const d = deps({
      dailyLogJob: cancelled,
      allJobs: [cancelled],
      dailyLogDetails: 'พยายามจบงานที่ยกเลิกแล้ว',
      dailyLogDate: '2026-12-14',
      dailyLogStatus: 'COMPLETED',
      dailyLogHours: '',
      dailyLogTechs: ['ช่างA'],
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await saveDailyLog(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('ไม่สามารถจบงานได้', 'ต้อง reopen เป็นสถานะ active ก่อนจึงจะจบงานได้.')
    expect(d.toast.success).not.toHaveBeenCalled()
  })
})

// BUG-055: a stale second cancel dialog must not duplicate the cancel log or
// overwrite the existing cancellation reason.
describe('BUG-055: cancelling an already-cancelled row is a no-op', () => {
  it('shows an info toast, closes, and does not save a second cancel log', async () => {
    const existingLogs = [
      { id: 'DLOG-CANCEL-1', date: '2026-12-13', status: 'CANCELLED', details: '[ยกเลิกใบสั่งงาน]: เหตุผลเดิม' },
    ]
    const live = {
      id: 'job-can-055', Job_ID: 'JOB-CAN-055', Status: 'CANCELLED',
      CancellationReason: 'เหตุผลเดิม',
      DailyLogs: JSON.stringify(existingLogs),
    }
    const snapshot = { id: 'job-can-055', Job_ID: 'JOB-CAN-055', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const saveJob = vi.fn().mockResolvedValue({})
    const setCancelJobModalOpen = vi.fn()
    const setDailyLogModalOpen = vi.fn()
    const setDailyLogJob = vi.fn()
    const d = deps({
      dailyLogJob: snapshot,
      allJobs: [snapshot],
      cancelJobReason: 'เหตุผลใหม่',
      saveJob,
      setCancellingJobSubmitting: vi.fn(),
      setCancelJobModalOpen,
      setDailyLogModalOpen,
      setDailyLogJob,
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
    })

    await confirmCancelJob(d)

    expect(saveJob).not.toHaveBeenCalled()
    expect(d.toast.info).toHaveBeenCalled()
    expect(setCancelJobModalOpen).toHaveBeenCalledWith(false)
    expect(setDailyLogModalOpen).toHaveBeenCalledWith(false)
    expect(setDailyLogJob).toHaveBeenCalledWith(null)
    expect(JSON.parse(live.DailyLogs)).toHaveLength(1)
    expect(live.CancellationReason).toBe('เหตุผลเดิม')
  })
})

// BUG-074: decoded D1 rows expose DateEnd/EndTime (EndTimestamp/EndDate are
// UI-only and stripped), so a reopen log captured from them must still restore
// COMPLETED with canonical completion stamps.
describe('BUG-074: reopen-log delete restores completion from decoded DateEnd/EndTime rows', () => {
  it('captures canonical completion evidence and restores COMPLETED after deleting the reopen log', async () => {
    const decodedCompleted = {
      id: 'job-dec-074',
      Job_ID: 'JOB-DEC-074',
      Status: 'COMPLETED',
      Technicians: 'ช่างเอ',
      StartDate: '2026-12-01',
      StartTime: '08:00:00',
      StartTimestamp: '2026-12-01T01:00:00.000Z',
      DateEnd: '2026-12-02T10:00:00.000Z',
      EndTime: '17:00:00',
      WorkingDurationText: '1 วัน',
      WorkingHoursDecimal: 12,
      Duration: 12,
      CompletedBy: 'ช่างเอ',
    }
    const reopen = deps({
      dailyLogJob: decodedCompleted,
      allJobs: [decodedCompleted],
      dailyLogDetails: 'กลับมาแก้ไขต่อ',
      dailyLogDate: '2026-12-03',
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogHours: '',
      dailyLogTechs: ['ช่างเอ'],
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })
    await saveDailyLog(reopen)

    const afterReopen = reopen.saveJob.mock.calls[0][0]
    const logs = JSON.parse(afterReopen.DailyLogs)
    expect(logs[0].previousCompletion).toBeTruthy()
    expect(logs[0].previousCompletion.EndTimestamp).toBe('2026-12-02T10:00:00.000Z')
    expect(logs[0].previousCompletion.DateEnd).toBe('2026-12-02T10:00:00.000Z')
    expect(logs[0].previousCompletion.EndDate).toBe('2026-12-02')

    const del = deps({
      canDelete: true,
      logId: logs[0].id,
      dailyLogJob: afterReopen,
      allJobs: [afterReopen],
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })
    await deleteDailyLog(del)

    const afterDelete = del.saveJob.mock.calls[0][0]
    expect(afterDelete.Status).toBe('COMPLETED')
    expect(afterDelete.EndTimestamp).toBe('2026-12-02T10:00:00.000Z')
    expect(afterDelete.DateEnd).toBe('2026-12-02T10:00:00.000Z')
    expect(afterDelete.EndDate).toBe('2026-12-02')
    expect(afterDelete.EndTime).toBe('17:00:00')
    expect(afterDelete.WorkingHoursDecimal).toBe(12)
    expect(afterDelete.Duration).toBe(12)
    expect(afterDelete.CompletedBy).toBe('ช่างเอ')
  })
})

// BUG-073: deleting a daily log must resync the open modal's status/techs so
// the next save does not re-apply the stale pre-delete snapshot.
describe('BUG-073: deleting a completion log resyncs modal status/techs', () => {
  it('next plain-note save stays IN_PROGRESS and uses the restored technicians', async () => {
    const completionLog = {
      id: 'DL-COMP-073',
      date: '2026-12-02',
      timestamp: '2026-12-02T09:00:00.000Z',
      status: 'COMPLETED',
      previousStatus: 'IN_PROGRESS',
      previousTechs: ['ช่างเอ'],
      techs: ['ช่างบี'],
      details: 'ปิดงาน',
    }
    const completedJob = {
      id: 'job-073',
      Job_ID: 'JOB-073',
      Status: 'COMPLETED',
      Technicians: 'ช่างบี',
      StartDate: '2026-12-01',
      StartTimestamp: '2026-12-01T01:00:00.000Z',
      EndDate: '2026-12-02',
      EndTime: '17:00:00',
      EndTimestamp: '2026-12-02T10:00:00.000Z',
      DateEnd: '2026-12-02T10:00:00.000Z',
      WorkingHoursDecimal: 12,
      Duration: 12,
      CompletedBy: 'ช่างบี',
      DailyLogs: JSON.stringify([completionLog]),
    }
    let jobState = completedJob
    let statusState = 'COMPLETED'
    let techsState = ['ช่างบี']
    const deleteSave = vi.fn().mockResolvedValue({})

    await deleteDailyLog(deps({
      canDelete: true,
      logId: 'DL-COMP-073',
      dailyLogJob: completedJob,
      allJobs: [completedJob],
      saveJob: deleteSave,
      setDailyLogJob: (v) => { jobState = v },
      setDailyLogStatus: (v) => { statusState = v },
      setDailyLogTechs: (v) => { techsState = v },
      setDailyLogModalOpen: vi.fn(),
      cylinders: [],
    }))

    const afterDelete = deleteSave.mock.calls[0][0]
    expect(afterDelete.Status).toBe('IN_PROGRESS')
    expect(afterDelete.Technicians).toBe('ช่างเอ')
    expect(statusState).toBe('IN_PROGRESS')
    expect(techsState).toEqual(['ช่างเอ'])

    const nextSave = vi.fn().mockResolvedValue({})
    await saveDailyLog(deps({
      dailyLogJob: jobState,
      allJobs: [jobState],
      dailyLogDetails: 'บันทึกความคืบหน้าปกติ',
      dailyLogDate: '2026-12-03',
      dailyLogStatus: statusState,
      dailyLogHours: '',
      dailyLogTechs: techsState,
      saveJob: nextSave,
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    }))

    expect(nextSave).toHaveBeenCalledTimes(1)
    const nextPayload = nextSave.mock.calls[0][0]
    expect(nextPayload.Status).toBe('IN_PROGRESS')
    expect(nextPayload.EndTimestamp).toBe('')
    expect(nextPayload.CompletedBy).toBe('')
    expect(nextPayload.Technicians).toBe('ช่างเอ')
    expect(nextPayload.Tech).toBe('ช่างเอ')
  })
})

// BUG-072: daily-log saves must run the same availability/unknown-repair guard
// as edits and quick status changes before saving.
describe('BUG-072: daily-log save availability and unknown-repair guard', () => {
  const techs = [
    { id: 't1', Name: 'ช่างA', Status: 'ACTIVE' },
    { id: 't2', Name: 'ช่างB', Status: 'ACTIVE' },
  ]
  const saveDeps = (over = {}) => deps({
    dailyLogDetails: 'อัปเดตความคืบหน้า',
    dailyLogDate: '2026-12-14',
    dailyLogHours: '',
    setDailyLogSubmitting: vi.fn(),
    setDailyLogModalOpen: vi.fn(),
    setDailyLogJob: vi.fn(),
    cylinders: [],
    technicians: techs,
    ...over,
  })

  it('blocks a newly added technician while the repair list is unknown', async () => {
    const active = { id: 'job-072a', Job_ID: 'JOB-072A', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const d = saveDeps({
      dailyLogJob: active,
      allJobs: [active],
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างA', 'ช่างB'],
      repairsLoaded: false,
      repairRequests: [],
    })

    await saveDailyLog(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'โหลดข้อมูลงานซ่อมไม่ครบ',
      'ยังโหลดข้อมูลงานซ่อมไม่ครบ กรุณาลองใหม่'
    )
    expect(d.setDailyLogSubmitting).toHaveBeenLastCalledWith(false)
  })

  it('blocks a newly added technician when the repair list failed to load (repairsError)', async () => {
    const active = { id: 'job-072b', Job_ID: 'JOB-072B', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const d = saveDeps({
      dailyLogJob: active,
      allJobs: [active],
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างA', 'ช่างB'],
      repairsLoaded: true,
      repairsError: 'network down',
      repairRequests: [],
    })

    await saveDailyLog(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'โหลดข้อมูลงานซ่อมไม่ครบ',
      'ยังโหลดข้อมูลงานซ่อมไม่ครบ กรุณาลองใหม่'
    )
  })

  it('blocks a WAITING_PARTS -> IN_PROGRESS transition for existing technicians while the repair list is unknown', async () => {
    const waiting = { id: 'job-072t', Job_ID: 'JOB-072T', Status: 'WAITING_PARTS', Technicians: 'ช่างA' }
    const d = saveDeps({
      dailyLogJob: waiting,
      allJobs: [waiting],
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างA'],
      repairsLoaded: false,
      repairRequests: [],
    })

    await saveDailyLog(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith(
      'โหลดข้อมูลงานซ่อมไม่ครบ',
      'ยังโหลดข้อมูลงานซ่อมไม่ครบ กรุณาลองใหม่'
    )
  })

  it('blocks a busy technician added by the daily log', async () => {
    const active = { id: 'job-072c', Job_ID: 'JOB-072C', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const busy = {
      id: 'job-072-other',
      Job_ID: 'JOB-072-OTHER',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างB',
      MC: 'MC-99',
    }
    const d = saveDeps({
      dailyLogJob: active,
      allJobs: [active, busy],
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างA', 'ช่างB'],
      repairsLoaded: true,
      repairRequests: [],
    })

    await saveDailyLog(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('ช่างB'))
  })

  it('saves when the effective technicians are free (and ignores the linked repair request lock)', async () => {
    const active = {
      id: 'job-072d',
      Job_ID: 'JOB-072D',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR-072', req_id: 'rr-072' }),
    }
    const linkedRepair = {
      id: 'rr-072',
      request_no: 'RR-072',
      status: 'APPROVED',
      repair_type: 'COMPLEX',
      technician_name: 'ช่างA',
      machine_mc: 'MC-72',
    }
    const d = saveDeps({
      dailyLogJob: active,
      allJobs: [active],
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างA', 'ช่างB'],
      repairsLoaded: true,
      repairRequests: [linkedRepair],
    })

    await saveDailyLog(d)

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    const payload = d.saveJob.mock.calls[0][0]
    expect(payload.Status).toBe('IN_PROGRESS')
    expect(payload.Technicians).toBe('ช่างA, ช่างB')
    expect(d.toast.warning).not.toHaveBeenCalled()
  })
})


// BUG-075 remainder: post-live-read deleted row on daily-log writes and cancel
// must show the Thai deleted-row warning and close the stale modal.
describe('BUG-075: deleted work order during daily-log save/delete and cancel', () => {
  const missingRow = () => Object.assign(
    new Error('JSON object requested, multiple (or no) rows returned'),
    { code: 'PGRST116' }
  )

  it('saveDailyLog maps a post-live-read missing-row save error to the deleted-row warning and closes the modal', async () => {
    const live = { id: 'job-075-save', Job_ID: 'JOB-075-SAVE', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'U1' }
    const setDailyLogModalOpen = vi.fn()
    const setDailyLogJob = vi.fn()
    const d = deps({
      dailyLogJob: { ...live },
      allJobs: [live],
      dailyLogDetails: 'ทำงานต่อ',
      dailyLogDate: '2026-12-14',
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogHours: '',
      dailyLogTechs: ['ช่างA'],
      saveJob: vi.fn().mockRejectedValue(missingRow()),
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen,
      setDailyLogJob,
      cylinders: [],
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
      repairsLoaded: true,
    })

    await saveDailyLog(d)

    expect(d.toast.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(setDailyLogModalOpen).toHaveBeenCalledWith(false)
    expect(setDailyLogJob).toHaveBeenCalledWith(null)
  })

  it('saveDailyLog maps a second conflict whose probe shows the row is gone to the deleted-row warning and closes the modal', async () => {
    const live = { id: 'job-075-conflict', Job_ID: 'JOB-075-CONFLICT', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'U1' }
    const setDailyLogModalOpen = vi.fn()
    const setDailyLogJob = vi.fn()
    const saveJob = vi.fn().mockRejectedValue(
      Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })
    )
    const d = deps({
      dailyLogJob: { ...live },
      allJobs: [live],
      dailyLogDetails: 'ทำงานต่อ',
      dailyLogDate: '2026-12-14',
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogHours: '',
      dailyLogTechs: ['ช่างA'],
      saveJob,
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen,
      setDailyLogJob,
      cylinders: [],
      workOrderApi: {
        get: vi.fn()
          .mockResolvedValueOnce(live)
          .mockResolvedValueOnce({ ...live, updated_at: 'U2' })
          .mockRejectedValueOnce(missingRow()),
      },
      repairsLoaded: true,
    })

    await saveDailyLog(d)

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(d.toast.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(setDailyLogModalOpen).toHaveBeenCalledWith(false)
    expect(setDailyLogJob).toHaveBeenCalledWith(null)
  })

  it('confirmCancelJob maps a post-live-read missing-row save error to the deleted-row warning and closes both modals', async () => {
    const live = { id: 'job-075-cancel', Job_ID: 'JOB-075-CANCEL', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'U1' }
    const setCancelJobModalOpen = vi.fn()
    const setDailyLogModalOpen = vi.fn()
    const setDailyLogJob = vi.fn()
    const d = deps({
      dailyLogJob: { ...live },
      allJobs: [live],
      cancelJobReason: 'งานซ้ำ',
      saveJob: vi.fn().mockRejectedValue(missingRow()),
      setCancellingJobSubmitting: vi.fn(),
      setCancelJobModalOpen,
      setDailyLogModalOpen,
      setDailyLogJob,
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
    })

    await confirmCancelJob(d)

    expect(d.toast.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(setCancelJobModalOpen).toHaveBeenCalledWith(false)
    expect(setDailyLogModalOpen).toHaveBeenCalledWith(false)
    expect(setDailyLogJob).toHaveBeenCalledWith(null)
  })

  it('deleteDailyLog maps a post-live-read missing-row save error to the deleted-row warning and closes the modal', async () => {
    const live = {
      id: 'job-075-delete', Job_ID: 'JOB-075-DELETE', Status: 'IN_PROGRESS', Technicians: 'ช่างA',
      updated_at: 'U1', DailyLogs: JSON.stringify([{ id: 'DL-075', details: 'x' }]),
    }
    const setDailyLogModalOpen = vi.fn()
    const setDailyLogJob = vi.fn()
    const d = deps({
      dailyLogJob: { ...live },
      allJobs: [live],
      canDelete: true,
      logId: 'DL-075',
      saveJob: vi.fn().mockRejectedValue(missingRow()),
      setDailyLogModalOpen,
      setDailyLogJob,
      workOrderApi: { get: vi.fn().mockResolvedValue(live) },
      cylinders: [],
    })

    await deleteDailyLog(d)

    expect(d.toast.warning).toHaveBeenCalledWith('ใบสั่งงานถูกลบไปแล้ว', expect.stringContaining('ถูกลบ'))
    expect(d.toast.error).not.toHaveBeenCalled()
    expect(setDailyLogModalOpen).toHaveBeenCalledWith(false)
    expect(setDailyLogJob).toHaveBeenCalledWith(null)
  })
})

// BUG-081 v2: daily-log save/delete must run the same server lease protocol as
// create/edit/quick-status.
describe('BUG-081 v2: technician lock wiring for daily-log save and delete', () => {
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

  const saveDeps = (over = {}) => deps({
    dailyLogDetails: 'อัปเดตความคืบหน้า',
    dailyLogDate: '2026-12-15',
    dailyLogHours: '',
    setDailyLogSubmitting: vi.fn(),
    setDailyLogModalOpen: vi.fn(),
    setDailyLogJob: vi.fn(),
    cylinders: [],
    repairsLoaded: true,
    repairRequests: [],
    ...over,
  })

  beforeEach(() => {
    resetLockMocks()
  })

  it('save: claims the effective IN_PROGRESS job before saving and commits after', async () => {
    const active = { id: 'job-lock-1', Job_ID: 'JOB-LOCK-1', Status: 'WAITING_PARTS', Technicians: 'ช่างA' }
    const d = saveDeps({
      dailyLogJob: active,
      allJobs: [active],
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างA'],
    })

    await saveDailyLog(d)

    expect(claimTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({
        holderType: 'WORK_ORDER',
        holderId: 'job-lock-1',
        holderAliases: expect.arrayContaining(['job-lock-1', 'JOB-LOCK-1']),
        techs: ['ช่างA'],
      })
    )
    expect(claimTechnicianLocks.mock.invocationCallOrder[0]).toBeLessThan(d.saveJob.mock.invocationCallOrder[0])
    expect(d.saveJob.mock.invocationCallOrder[0]).toBeLessThan(commitTechnicianLocks.mock.invocationCallOrder[0])
    expect(commitTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'job-lock-1', leaseId: 'lease-test', techs: ['ช่างA'] })
    )
    expect(releaseTechnicianLocks).not.toHaveBeenCalled()
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('save: a busy claim aborts before the save', async () => {
    claimTechnicianLocks.mockResolvedValueOnce({
      ok: false,
      busy: true,
      conflicts: [{ tech: 'ช่างA', holderId: 'wo-other', holderLabel: 'MC-77' }],
    })
    const active = { id: 'job-lock-2', Job_ID: 'JOB-LOCK-2', Status: 'WAITING_PARTS', Technicians: 'ช่างA' }
    const d = saveDeps({
      dailyLogJob: active,
      allJobs: [active],
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างA'],
    })

    await saveDailyLog(d)

    expect(d.saveJob).not.toHaveBeenCalled()
    expect(commitTechnicianLocks).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('ช่างA'))
    expect(d.toast.success).not.toHaveBeenCalled()
  })

  it('save: a failed save releases the claimed lease', async () => {
    const active = { id: 'job-lock-3', Job_ID: 'JOB-LOCK-3', Status: 'WAITING_PARTS', Technicians: 'ช่างA' }
    const d = saveDeps({
      dailyLogJob: active,
      allJobs: [active],
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างA'],
      saveJob: vi.fn().mockRejectedValue(new Error('db down')),
    })

    await saveDailyLog(d)

    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'job-lock-3', leaseId: 'lease-test', techs: ['ช่างA'] })
    )
    expect(commitTechnicianLocks).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith('บันทึกความคืบหน้าไม่สำเร็จ', 'db down')
  })

  it('save: leaving IN_PROGRESS releases committed locks after a successful save', async () => {
    const active = { id: 'job-lock-4', Job_ID: 'JOB-LOCK-4', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const d = saveDeps({
      dailyLogJob: active,
      allJobs: [active],
      dailyLogStatus: 'WAITING_PARTS',
      dailyLogTechs: ['ช่างA'],
    })

    await saveDailyLog(d)

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(claimTechnicianLocks).not.toHaveBeenCalled()
    expect(commitTechnicianLocks).not.toHaveBeenCalled()
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'job-lock-4', leaseId: null })
    )
    expect(d.saveJob.mock.invocationCallOrder[0]).toBeLessThan(releaseTechnicianLocks.mock.invocationCallOrder[0])
    expect(d.toast.success).toHaveBeenCalled()
  })

  it('delete: restoring IN_PROGRESS blocks a technician busy on another job', async () => {
    const reopenLog = {
      id: 'DL-REOPEN-BUSY',
      date: '2026-12-15',
      timestamp: '2026-12-15T02:00:00.000Z',
      status: 'WAITING_PARTS',
      previousStatus: 'IN_PROGRESS',
      previousTechs: ['ช่างA'],
      techs: ['ช่างA'],
      details: 'พักรออะไหล่',
    }
    const job = {
      id: 'job-lock-5',
      Job_ID: 'JOB-LOCK-5',
      Status: 'WAITING_PARTS',
      Technicians: 'ช่างA',
      DailyLogs: JSON.stringify([reopenLog]),
    }
    const busyJob = {
      id: 'job-other-5',
      Job_ID: 'JOB-OTHER-5',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      MC: 'MC-88',
    }
    const d = deps({
      canDelete: true,
      logId: reopenLog.id,
      dailyLogJob: job,
      allJobs: [job, busyJob],
      repairsLoaded: true,
      repairRequests: [],
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await deleteDailyLog(d)

    expect(claimTechnicianLocks).not.toHaveBeenCalled()
    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('MC-88'))
  })

  it('delete: restoring IN_PROGRESS with a server-claimed technician is blocked', async () => {
    claimTechnicianLocks.mockResolvedValueOnce({
      ok: false,
      busy: true,
      conflicts: [{ tech: 'ช่างA', holderId: 'wo-other', holderLabel: 'MC-99' }],
    })
    const reopenLog = {
      id: 'DL-REOPEN-CLAIMED',
      date: '2026-12-15',
      timestamp: '2026-12-15T02:00:00.000Z',
      status: 'WAITING_PARTS',
      previousStatus: 'IN_PROGRESS',
      previousTechs: ['ช่างA'],
      techs: ['ช่างA'],
      details: 'พักรออะไหล่',
    }
    const job = {
      id: 'job-lock-6',
      Job_ID: 'JOB-LOCK-6',
      Status: 'WAITING_PARTS',
      Technicians: 'ช่างA',
      DailyLogs: JSON.stringify([reopenLog]),
    }
    const d = deps({
      canDelete: true,
      logId: reopenLog.id,
      dailyLogJob: job,
      allJobs: [job],
      repairsLoaded: true,
      repairRequests: [],
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await deleteDailyLog(d)

    expect(claimTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'job-lock-6', techs: ['ช่างA'] })
    )
    expect(d.saveJob).not.toHaveBeenCalled()
    expect(d.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('ช่างA'))
  })

  it('delete: restoring IN_PROGRESS with free technicians claims and commits', async () => {
    const reopenLog = {
      id: 'DL-REOPEN-FREE',
      date: '2026-12-15',
      timestamp: '2026-12-15T02:00:00.000Z',
      status: 'WAITING_PARTS',
      previousStatus: 'IN_PROGRESS',
      previousTechs: ['ช่างA'],
      techs: ['ช่างA'],
      details: 'พักรออะไหล่',
    }
    const job = {
      id: 'job-lock-7',
      Job_ID: 'JOB-LOCK-7',
      Status: 'WAITING_PARTS',
      Technicians: 'ช่างA',
      DailyLogs: JSON.stringify([reopenLog]),
    }
    const d = deps({
      canDelete: true,
      logId: reopenLog.id,
      dailyLogJob: job,
      allJobs: [job],
      repairsLoaded: true,
      repairRequests: [],
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await deleteDailyLog(d)

    expect(d.saveJob).toHaveBeenCalledTimes(1)
    expect(d.saveJob.mock.calls[0][0].Status).toBe('IN_PROGRESS')
    expect(claimTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'job-lock-7', techs: ['ช่างA'] })
    )
    expect(claimTechnicianLocks.mock.invocationCallOrder[0]).toBeLessThan(d.saveJob.mock.invocationCallOrder[0])
    expect(d.saveJob.mock.invocationCallOrder[0]).toBeLessThan(commitTechnicianLocks.mock.invocationCallOrder[0])
    expect(commitTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'job-lock-7', leaseId: 'lease-test', techs: ['ช่างA'] })
    )
  })

  it('delete: a failed save releases the claimed lease', async () => {
    const reopenLog = {
      id: 'DL-REOPEN-FAIL',
      date: '2026-12-15',
      timestamp: '2026-12-15T02:00:00.000Z',
      status: 'WAITING_PARTS',
      previousStatus: 'IN_PROGRESS',
      previousTechs: ['ช่างA'],
      techs: ['ช่างA'],
      details: 'พักรออะไหล่',
    }
    const job = {
      id: 'job-lock-8',
      Job_ID: 'JOB-LOCK-8',
      Status: 'WAITING_PARTS',
      Technicians: 'ช่างA',
      DailyLogs: JSON.stringify([reopenLog]),
    }
    const d = deps({
      canDelete: true,
      logId: reopenLog.id,
      dailyLogJob: job,
      allJobs: [job],
      repairsLoaded: true,
      repairRequests: [],
      saveJob: vi.fn().mockRejectedValue(new Error('db down')),
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await deleteDailyLog(d)

    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'job-lock-8', leaseId: 'lease-test', techs: ['ช่างA'] })
    )
    expect(commitTechnicianLocks).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith('ลบรายการไม่สำเร็จ', 'db down')
  })

  it('delete: restoring COMPLETED releases committed locks after a successful save', async () => {
    const completedJob = {
      id: 'job-lock-9',
      Job_ID: 'JOB-LOCK-9',
      Status: 'COMPLETED',
      Technicians: 'ช่างเอ',
      StartDate: '2026-12-01',
      StartTime: '08:00:00',
      StartTimestamp: '2026-12-01T01:00:00.000Z',
      DateEnd: '2026-12-02T10:00:00.000Z',
      EndTime: '17:00:00',
      WorkingHoursDecimal: 12,
      Duration: 12,
      CompletedBy: 'ช่างเอ',
    }
    const reopen = saveDeps({
      dailyLogJob: completedJob,
      allJobs: [completedJob],
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างเอ'],
    })
    await saveDailyLog(reopen)
    const logs = JSON.parse(reopen.saveJob.mock.calls[0][0].DailyLogs)
    resetLockMocks()

    const completedNow = reopen.saveJob.mock.calls[0][0]
    const del = deps({
      canDelete: true,
      logId: logs[0].id,
      dailyLogJob: completedNow,
      allJobs: [completedNow],
      repairsLoaded: true,
      repairRequests: [],
      setDailyLogJob: vi.fn(),
      cylinders: [],
    })

    await deleteDailyLog(del)

    expect(del.saveJob).toHaveBeenCalledTimes(1)
    expect(del.saveJob.mock.calls[0][0].Status).toBe('COMPLETED')
    expect(claimTechnicianLocks).not.toHaveBeenCalled()
    expect(commitTechnicianLocks).not.toHaveBeenCalled()
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'job-lock-9', leaseId: null })
    )
    expect(del.saveJob.mock.invocationCallOrder[0]).toBeLessThan(releaseTechnicianLocks.mock.invocationCallOrder[0])
  })
})

describe('BUG-081 v2 review fixes: daily-log post-save commit failures', () => {
  beforeEach(() => {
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
  })

  const saveDeps = (over = {}) => deps({
    dailyLogDetails: 'อัปเดตความคืบหน้า',
    dailyLogDate: '2026-12-15',
    dailyLogHours: '',
    setDailyLogSubmitting: vi.fn(),
    setDailyLogModalOpen: vi.fn(),
    setDailyLogJob: vi.fn(),
    cylinders: [],
    repairsLoaded: true,
    repairRequests: [],
    ...over,
  })

  const reopenLog = (id) => ({
    id,
    date: '2026-12-15',
    timestamp: '2026-12-15T02:00:00.000Z',
    status: 'WAITING_PARTS',
    previousStatus: 'IN_PROGRESS',
    previousTechs: ['ช่างA'],
    techs: ['ช่างA'],
    details: 'พักรออะไหล่',
  })

  it('save: commit leaseLost restores the previous live row and skips success/PM/RR/close', async () => {
    commitTechnicianLocks.mockResolvedValueOnce({
      ok: false,
      leaseLost: true,
      conflicts: [{ tech: 'ช่างA', holderId: 'wo-other', holderLabel: 'MC-77' }],
      error: 'LEASE_LOST',
    })
    const rrSpy = vi.spyOn(repairModule, 'syncWorkOrderToRepairRequest').mockResolvedValue({ action: 'none' })
    const pmSpy = vi.spyOn(pmModule, 'syncPMWorkOrderToMonthlySchedule').mockResolvedValue(null)
    const active = {
      id: 'job-c1', Job_ID: 'JOB-C1', Status: 'WAITING_PARTS', Technicians: 'ช่างA', JobType: 'PM',
    }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ id: 'job-c1', updated_at: 'SAVED-V' })
      .mockResolvedValueOnce({ id: 'job-c1', updated_at: 'RESTORED-V' })
    const d = saveDeps({
      dailyLogJob: active,
      allJobs: [active],
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างA'],
      saveJob,
    })

    try {
      await saveDailyLog(d)
    } finally {
      rrSpy.mockRestore()
      pmSpy.mockRestore()
    }

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[1][0]).toMatchObject({ id: 'job-c1', Status: 'WAITING_PARTS', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'SAVED-V' })
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'job-c1', leaseId: 'lease-test', techs: ['ช่างA'] })
    )
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(d.setDailyLogModalOpen).not.toHaveBeenCalled()
    expect(d.setDailyLogJob).not.toHaveBeenCalled()
    expect(pmSpy).not.toHaveBeenCalled()
    expect(rrSpy).not.toHaveBeenCalled()
  })

  it('save: commit unavailable retries once, keeps the pending lease and skips success/close', async () => {
    commitTechnicianLocks.mockResolvedValue({ ok: false, unavailable: true, error: 'offline' })
    const rrSpy = vi.spyOn(repairModule, 'syncWorkOrderToRepairRequest').mockResolvedValue({ action: 'none' })
    const active = {
      id: 'job-c2', Job_ID: 'JOB-C2', Status: 'WAITING_PARTS', Technicians: 'ช่างA',
    }
    const saveJob = vi.fn().mockResolvedValue({ id: 'job-c2', updated_at: 'SAVED-V' })
    const d = saveDeps({
      dailyLogJob: active,
      allJobs: [active],
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogTechs: ['ช่างA'],
      saveJob,
    })

    try {
      await saveDailyLog(d)
    } finally {
      rrSpy.mockRestore()
    }

    expect(commitTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(releaseTechnicianLocks).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith(
      'ยืนยันการล็อกช่างไม่สำเร็จ',
      expect.stringContaining('ลองบันทึกอีกครั้ง')
    )
    expect(d.setDailyLogModalOpen).not.toHaveBeenCalled()
    expect(d.setDailyLogJob).not.toHaveBeenCalled()
    expect(rrSpy).not.toHaveBeenCalled()
  })

  it('delete: commit leaseLost restores the previous live row and skips success/PM/RR/modal sync', async () => {
    commitTechnicianLocks.mockResolvedValueOnce({
      ok: false,
      leaseLost: true,
      conflicts: [],
      error: 'LEASE_LOST',
    })
    const rrSpy = vi.spyOn(repairModule, 'syncWorkOrderToRepairRequest').mockResolvedValue({ action: 'none' })
    const pmSpy = vi.spyOn(pmModule, 'syncPMWorkOrderToMonthlySchedule').mockResolvedValue(null)
    const log = reopenLog('DL-REOPEN-C1')
    const job = {
      id: 'job-c3',
      Job_ID: 'JOB-C3',
      Status: 'WAITING_PARTS',
      Technicians: 'ช่างA',
      JobType: 'PM',
      DailyLogs: JSON.stringify([log]),
    }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ id: 'job-c3', updated_at: 'SAVED-V' })
      .mockResolvedValueOnce({ id: 'job-c3', updated_at: 'RESTORED-V' })
    const d = deps({
      canDelete: true,
      logId: log.id,
      dailyLogJob: job,
      allJobs: [job],
      repairsLoaded: true,
      repairRequests: [],
      saveJob,
      setDailyLogJob: vi.fn(),
      setDailyLogStatus: vi.fn(),
      setDailyLogTechs: vi.fn(),
      cylinders: [],
    })

    try {
      await deleteDailyLog(d)
    } finally {
      rrSpy.mockRestore()
      pmSpy.mockRestore()
    }

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[1][0]).toMatchObject({ id: 'job-c3', Status: 'WAITING_PARTS' })
    expect(JSON.parse(saveJob.mock.calls[1][0].DailyLogs)).toHaveLength(1)
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'SAVED-V' })
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'job-c3', leaseId: 'lease-test', techs: ['ช่างA'] })
    )
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(d.setDailyLogJob).not.toHaveBeenCalled()
    expect(d.setDailyLogStatus).not.toHaveBeenCalled()
    expect(d.setDailyLogTechs).not.toHaveBeenCalled()
    expect(pmSpy).not.toHaveBeenCalled()
    expect(rrSpy).not.toHaveBeenCalled()
  })

  it('delete: commit unavailable retries once, keeps the pending lease and skips success', async () => {
    commitTechnicianLocks.mockResolvedValue({ ok: false, unavailable: true, error: 'offline' })
    const log = reopenLog('DL-REOPEN-C2')
    const job = {
      id: 'job-c4',
      Job_ID: 'JOB-C4',
      Status: 'WAITING_PARTS',
      Technicians: 'ช่างA',
      DailyLogs: JSON.stringify([log]),
    }
    const saveJob = vi.fn().mockResolvedValue({ id: 'job-c4', updated_at: 'SAVED-V' })
    const d = deps({
      canDelete: true,
      logId: log.id,
      dailyLogJob: job,
      allJobs: [job],
      repairsLoaded: true,
      repairRequests: [],
      saveJob,
      setDailyLogJob: vi.fn(),
      setDailyLogStatus: vi.fn(),
      setDailyLogTechs: vi.fn(),
      cylinders: [],
    })

    await deleteDailyLog(d)

    expect(commitTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(releaseTechnicianLocks).not.toHaveBeenCalled()
    expect(d.toast.success).not.toHaveBeenCalled()
    expect(d.toast.error).toHaveBeenCalledWith(
      'ยืนยันการล็อกช่างไม่สำเร็จ',
      expect.stringContaining('ลองบันทึกอีกครั้ง')
    )
    expect(d.setDailyLogJob).not.toHaveBeenCalled()
  })

  it('A5 regression: reverse-syncs to repair request when deleting a log restores technicians without changing status', async () => {
    const rrSpy = vi.spyOn(repairModule, 'syncWorkOrderToRepairRequest').mockResolvedValue({ action: 'none' })
    const log = {
      id: 'DL-A5',
      date: '2026-12-10',
      timestamp: '2026-12-10T08:00:00.000Z',
      status: 'IN_PROGRESS',
      previousStatus: 'IN_PROGRESS',
      previousTechs: ['ช่างเอ'],
      techs: ['ช่างบี'],
      details: 'เปลี่ยนช่าง',
    }
    const job = {
      id: 'job-a5',
      Job_ID: 'JOB-A5',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างบี',
      DailyLogs: JSON.stringify([log]),
    }
    const saveJob = vi.fn().mockResolvedValue({ id: 'job-a5', updated_at: 'V2' })
    await deleteDailyLog(deps({
      canDelete: true,
      logId: 'DL-A5',
      dailyLogJob: job,
      allJobs: [job],
      repairsLoaded: true,
      repairRequests: [],
      saveJob,
      setDailyLogJob: vi.fn(),
      setDailyLogStatus: vi.fn(),
      setDailyLogTechs: vi.fn(),
      cylinders: [],
    }))

    expect(rrSpy).toHaveBeenCalledTimes(1)
    expect(rrSpy.mock.calls[0][0].Technicians).toBe('ช่างเอ')
    rrSpy.mockRestore()
  })
})
