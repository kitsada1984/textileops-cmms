import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  buildEditJobPayload,
  resolveNewlyAddedTechs,
  notifyAddedTechs,
  confirmAndRemoveJob,
  saveEditJob,
  syncEditStatusOnTechToggle,
  buildSourceWorkOrderReleasePayload,
  mergeLiveAppendOnlyCollections,
  mergeLiveStatusFields,
  releaseSourceRepair,
  toTimeInputValue,
} from './workOrderEdit'
import { computeCompleteDuration, REOPEN_CLEAR_FIELDS } from './workOrderInterruptions'
import { encodeWorkOrderForDb } from '../../api/entities'
import { parseWoMeta } from '../../modules/repair'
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

// Characterization: lock edit-job shaping before extracting it out of
// the submit handler (behavior-preserving restructure, grill-approved).
describe('workOrderEdit characterization', () => {
  const user = { username: 'admin', full_name: 'Admin' }

  it('syncs the detail text across all comment aliases', () => {
    const p = buildEditJobPayload(
      { Job_ID: 'J1', Status: 'IN_PROGRESS', Comment: 'ซ่อมมอเตอร์' },
      ['ช่างA'],
      user
    )

    expect(p.Comment).toBe('ซ่อมมอเตอร์')
    expect(p.Details).toBe('ซ่อมมอเตอร์')
    expect(p.details).toBe('ซ่อมมอเตอร์')
    expect(p.Problem).toBe('ซ่อมมอเตอร์')
    expect(p.Detail).toBe('ซ่อมมอเตอร์')
    expect(p.Status).toBe('IN_PROGRESS')
    expect(p.Technicians).toBe('ช่างA')
    expect(p.UpdatedBy).toBe('admin')
  })

  it('preserves JSON Comment metadata when _rawRepairCommentMeta exists', () => {
    const rawMeta = {
      synced_from_repair: true,
      request_no: 'RR202611-0001',
      req_id: 123,
      roll_no: 'R-99',
      daily_logs: [{ id: 'D1' }],
    }
    const p = buildEditJobPayload(
      {
        Job_ID: 'WO-RR202611-0001',
        Status: 'IN_PROGRESS',
        Comment: 'แก้ไขใบมีด',
        MC: 'GK-01',
        Design: 'Rib 1x1',
        _rawRepairCommentMeta: rawMeta,
      },
      ['ช่างตั้ม'],
      user
    )

    const parsed = JSON.parse(p.Comment)
    expect(parsed.synced_from_repair).toBe(true)
    expect(parsed.request_no).toBe('RR202611-0001')
    expect(parsed.req_id).toBe(123)
    expect(parsed.roll_no).toBe('R-99')
    expect(parsed.daily_logs).toEqual([{ id: 'D1' }])
    expect(parsed.solution).toBe('แก้ไขใบมีด')
    expect(parsed.title).toBe('ซ่อมเครื่อง GK-01 (ลาย Rib 1x1)')
  })

  it('stamps completion dates when a completed job lacks EndDate', () => {
    const p = buildEditJobPayload({ Job_ID: 'J2', Status: 'COMPLETED', Details: 'เสร็จ' }, [], user)

    expect(p.EndDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(p.CompletedBy).toBe('admin')
  })

  it('keeps an existing EndDate untouched', () => {
    const p = buildEditJobPayload(
      { Job_ID: 'J3', Status: 'COMPLETED', Details: 'x', EndDate: '2026-01-05' },
      [],
      user
    )

    expect(p.EndDate).toBe('2026-01-05')
    expect(p.CompletedBy).toBeUndefined()
  })

  it('syncs edited DateStart/EndDate to StartDate/StartTimestamp/DateEnd cleanly', () => {
    const p = buildEditJobPayload(
      {
        Job_ID: 'J4',
        Status: 'COMPLETED',
        Details: 'ย้ายเดือน',
        StartDate: '2026-10-05',
        StartTime: '08:30:00',
        StartTimestamp: '2026-10-05T01:30:00.000Z',
        DateStart: '2026-11-12',
        EndDate: '2026-11-13',
        EndTime: '16:00:00',
        DateEnd: '2026-10-06T09:00:00.000Z',
      },
      [],
      user
    )

    expect(p.StartDate).toBe('2026-11-12')
    expect(p.DateStart).toBe('2026-11-12')
    expect(p.StartTimestamp).toContain('2026-11-12')
    expect(p.EndDate).toBe('2026-11-13')
    expect(p.DateEnd).toContain('2026-11-13')
  })

  it('diffs newly added technicians against previous assignment', () => {
    expect(
      resolveNewlyAddedTechs({ Technicians: 'ช่างA, ช่างB' }, ['ช่างB', 'ช่างC'])
    ).toEqual(['ช่างC'])
    expect(resolveNewlyAddedTechs({}, [])).toEqual([])
  })

  it('routes LINE notify outcomes to toasts without blocking', async () => {
    const flush = () => new Promise((r) => setTimeout(r, 0))
    const toast = { success: vi.fn(), info: vi.fn(), error: vi.fn() }
    const base = { payload: {}, newlyAddedTechs: ['ช่างC'], technicians: [], systemUsers: [], toast }

    notifyAddedTechs({ ...base, notifyFn: async () => ({ ok: true, sentCount: 1, recipientsText: 'ช่างC' }) })
    await flush()
    expect(toast.success).toHaveBeenCalled()

    const toast2 = { success: vi.fn(), info: vi.fn(), error: vi.fn() }
    notifyAddedTechs({ ...base, toast: toast2, notifyFn: async () => ({ ok: false, reason: 'no_line_id', techsWithoutLine: ['ช่างC'] }) })
    await flush()
    expect(toast2.info).toHaveBeenCalled()

    // empty tech list never calls the notifier
    const notifyFn = vi.fn()
    notifyAddedTechs({ ...base, newlyAddedTechs: [], notifyFn, toast: toast2 })
    await flush()
    expect(notifyFn).not.toHaveBeenCalled()
  })

  it('confirmAndRemoveJob guards, confirms, syncs PM, and toasts', async () => {
    const toast = { success: vi.fn(), error: vi.fn() }

    // missing id → error, no confirm
    const confirmFn = vi.fn(() => true)
    const removeJob = vi.fn()
    await confirmAndRemoveJob({ job: {}, confirmFn, removeJob, syncRemoveFn: vi.fn(), cylinders: [], toast })
    expect(toast.error).toHaveBeenCalled()
    expect(confirmFn).not.toHaveBeenCalled()

    // confirm cancelled → no removal
    const confirmNo = vi.fn(() => false)
    await confirmAndRemoveJob({ job: { id: '1', Job_ID: 'J1' }, confirmFn: confirmNo, removeJob, syncRemoveFn: vi.fn(), cylinders: [], toast })
    expect(removeJob).not.toHaveBeenCalled()

    // PM job → removes, syncs monthly plan, toasts success with returned tech notice
    const syncRemoveFn = vi.fn(() => Promise.resolve())
    await confirmAndRemoveJob({
      job: { id: '1', Job_ID: 'J1', JobType: 'PM', Technicians: 'ช่าง1' },
      confirmFn, removeJob, syncRemoveFn, cylinders: [], toast,
    })
    expect(removeJob).toHaveBeenCalledWith('1')
    expect(syncRemoveFn).toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledWith(
      'ลบใบสั่งงานสำเร็จ',
      expect.stringContaining('คืนช่าง ช่าง1 สู่ส่วนกลาง')
    )

    // removal failure → error toast
    const toast2 = { success: vi.fn(), error: vi.fn() }
    await confirmAndRemoveJob({
      job: { id: '2', Job_ID: 'J2' },
      confirmFn, removeJob: vi.fn(async () => { throw new Error('db down') }),
      syncRemoveFn: vi.fn(), cylinders: [], toast: toast2,
    })
    expect(toast2.error).toHaveBeenCalled()
  })

  it('saveEditJob: authorizes completion against the live job, not the stale modal snapshot', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const staleJob = {
      id: 'j-live-auth', Job_ID: 'JOB-LIVE-AUTH', Status: 'COMPLETED', _prevStatus: 'IN_PROGRESS',
      Comment: 'ซ่อม', Technicians: 'ช่างA',
    }
    const liveJob = { ...staleJob, Technicians: 'ช่างB' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob: staleJob,
      editTechs: ['ช่างA'],
      user: { role: 'technician', full_name: 'ช่างA' },
      saveJob,
      setEditSubmitting: vi.fn(),
      setEditModalOpen: vi.fn(),
      setEditJob: vi.fn(),
      technicians: [],
      systemUsers: [],
      notifyFn: vi.fn(),
      cylinders: [],
      toast,
      workOrderApi,
    })

    expect(workOrderApi.get).toHaveBeenCalledWith('j-live-auth')
    expect(saveJob).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('ไม่มีสิทธิ์จบงาน', expect.any(String))
  })

  it('saveEditJob: rejects completing with an end before the start before any transfer or write', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = {
      id: 'j-bad-end',
      Job_ID: 'JOB-BAD-END',
      Status: 'COMPLETED',
      _prevStatus: 'IN_PROGRESS',
      Comment: 'ปิดงาน',
      Technicians: 'ช่างA',
      StartDate: '2026-12-12',
      StartTime: '2026-12-12T10:00:00',
      StartTimestamp: '2026-12-12T10:00:00',
      EndDate: '2026-12-12',
      EndTime: '09:00',
    }
    const liveJob = { ...editJob, _prevStatus: undefined, updated_at: 'U1' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }
    const setEditSubmitting = vi.fn()

    await saveEditJob({
      editJob,
      editTechs: ['ช่างA'],
      user,
      saveJob,
      setEditSubmitting,
      setEditModalOpen: vi.fn(),
      setEditJob: vi.fn(),
      technicians: [],
      systemUsers: [],
      notifyFn: vi.fn(),
      cylinders: [],
      toast,
      workOrderApi,
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(
      'เวลาจบงานไม่ถูกต้อง',
      expect.stringContaining('ก่อนเวลาเริ่มงาน')
    )
    // The early return must still release the submit lock (AGENTS.md §2.8).
    expect(setEditSubmitting).toHaveBeenLastCalledWith(false)
  })

  it('saveEditJob: allows a comment-only save of a legacy inverted completed row but rejects an end-date edit', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const legacyJob = {
      id: 'j-legacy-inverted',
      Job_ID: 'JOB-LEGACY-INVERTED',
      Status: 'COMPLETED',
      _prevStatus: 'COMPLETED',
      Comment: 'งานที่ปิดไปแล้ว',
      Technicians: 'ช่างA',
      StartDate: '2026-12-12',
      StartTime: '2026-12-12T10:00:00',
      StartTimestamp: '2026-12-12T10:00:00',
      EndDate: '2026-12-12',
      EndTime: '09:00:00',
      EndTimestamp: '2026-12-12T09:00:00',
      DateEnd: '2026-12-12T09:00:00',
    }
    const base = {
      editTechs: ['ช่างA'], user, saveJob,
      setEditSubmitting: vi.fn(), setEditModalOpen: vi.fn(), setEditJob: vi.fn(),
      technicians: [], systemUsers: [], notifyFn: vi.fn(), cylinders: [], toast,
    }

    // Comment-only save: the legacy inverted dates are unchanged, so it is allowed.
    await saveEditJob({ ...base, editJob: { ...legacyJob } })
    expect(saveJob).toHaveBeenCalledTimes(1)

    // Changing the end date makes it a date edit -> the inverted pair is rejected.
    saveJob.mockClear()
    toast.error.mockClear()
    await saveEditJob({ ...base, editJob: { ...legacyJob, EndDate: '2026-12-11' } })
    expect(saveJob).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(
      'เวลาจบงานไม่ถูกต้อง',
      expect.stringContaining('ก่อนเวลาเริ่มงาน')
    )
    // The rejected save must release the submit lock (AGENTS.md §2.8).
    expect(base.setEditSubmitting).toHaveBeenLastCalledWith(false)
  })

  it('saveEditJob: no-ops without a job, saves and closes on success', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const base = {
      editTechs: ['ช่างA'], user, saveJob,
      setEditSubmitting: vi.fn(), setEditModalOpen: vi.fn(), setEditJob: vi.fn(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}), cylinders: [], toast,
    }

    await saveEditJob({ ...base, editJob: null })
    expect(saveJob).not.toHaveBeenCalled()

    const editJob = { Job_ID: 'JOB-001', Status: 'IN_PROGRESS', Comment: 'ซ่อม', Technicians: '' }
    await saveEditJob({ ...base, editJob })
    expect(saveJob).toHaveBeenCalled()
    expect(base.setEditModalOpen).toHaveBeenCalledWith(false)
    expect(base.setEditJob).toHaveBeenCalledWith(null)
    expect(base.setEditSubmitting).toHaveBeenLastCalledWith(false)
    expect(toast.success).toHaveBeenCalled()
  })

  it('buildEditJobPayload: auto-transitions IN_PROGRESS <-> WAITING_TECH on tech clear/assign while preserving other pause states', () => {
    const waitingJob = {
      Job_ID: 'JOB-WAIT-1',
      Status: 'WAITING_TECH',
      Comment: 'ซ่อมด่วน',
      Technicians: '-',
    }
    const p1 = buildEditJobPayload(waitingJob, ['ช่างหนึ่ง'], user)
    expect(p1.Status).toBe('IN_PROGRESS')
    expect(p1.Technicians).toBe('ช่างหนึ่ง')

    const inProgressJob = {
      Job_ID: 'JOB-INP-1',
      Status: 'IN_PROGRESS',
      Comment: 'ซ่อมมอเตอร์',
      Technicians: 'ช่างหนึ่ง',
    }
    const p2 = buildEditJobPayload(inProgressJob, [], user)
    expect(p2.Status).toBe('WAITING_TECH')
    expect(p2.Technicians).toBe('')

    const waitingPartsJob = {
      Job_ID: 'JOB-PARTS-1',
      Status: 'WAITING_PARTS',
      Comment: 'รออะไหล่',
      Technicians: 'ช่างหนึ่ง',
    }
    const p3 = buildEditJobPayload(waitingPartsJob, [], user)
    expect(p3.Status).toBe('WAITING_PARTS')
    expect(p3.Technicians).toBe('')
  })

  it('syncEditedDateFields syncs StartTimestamp when StartTime is an ISO string', () => {
    const editJob = {
      Job_ID: 'JOB-DATE-1',
      Status: 'IN_PROGRESS',
      DateStart: '2026-11-15',
      StartTime: '2026-11-15T09:30:00.000Z',
    }
    const p = buildEditJobPayload(editJob, ['ช่างเอก'], user)
    expect(p.StartTimestamp).toBeDefined()
    expect(p.StartTimestamp).toContain('2026-11-15')
  })

  it('saveEditJob: early returns when editSubmitting is true (double-submit prevention)', async () => {
    const saveJob = vi.fn().mockResolvedValue({})
    const base = {
      editJob: { Job_ID: 'JOB-001' },
      editTechs: ['ช่างA'],
      user,
      saveJob,
      setEditSubmitting: vi.fn(),
      setEditModalOpen: vi.fn(),
      setEditJob: vi.fn(),
      technicians: [],
      systemUsers: [],
      notifyFn: vi.fn(),
      cylinders: [],
      toast: { success: vi.fn(), error: vi.fn() },
      editSubmitting: true,
    }
    await saveEditJob(base)
    expect(saveJob).not.toHaveBeenCalled()
  })

  it('clears EndTimestamp and DateEnd when admin clears EndDate in edit form', () => {
    const p = buildEditJobPayload(
      {
        Job_ID: 'JOB-CLEAR-END',
        Status: 'IN_PROGRESS',
        EndDate: '',
        EndTime: '17:00:00',
        EndTimestamp: '2026-11-10T10:00:00.000Z',
        DateEnd: '2026-11-10T10:00:00.000Z',
      },
      ['ช่างA'],
      user
    )

    expect(p.EndDate).toBe('')
    expect(p.EndTime).toBe('')
    expect(p.EndTimestamp).toBe('')
    expect(p.DateEnd).toBe('')
  })

  it('confirmAndRemoveJob cascades deletion to linked repair request so dashboard never resurrects it', async () => {
    const confirmFn = vi.fn(() => true)
    const removeJob = vi.fn().mockResolvedValue({})
    const repairRequestApi = {
      list: vi.fn().mockResolvedValue([]),
      delete: vi.fn().mockResolvedValue({}),
    }
    const onJobRemoved = vi.fn()
    const toast = { success: vi.fn(), error: vi.fn() }

    const job = {
      id: 'wo-rr-1',
      Job_ID: 'WO-RR-202611-009',
      WO_ID: 'WO-RR-202611-009',
      JobType: 'REPAIR',
      Comment: JSON.stringify({ synced_from_repair: true, req_id: 909, request_no: 'RR-202611-009' }),
    }
    const repairRequests = [
      { id: 909, request_no: 'RR-202611-009', status: 'COMPLETED' },
      { id: 910, request_no: 'RR-202611-010', status: 'PENDING' },
    ]

    await confirmAndRemoveJob({
      job,
      confirmFn,
      removeJob,
      syncRemoveFn: vi.fn(),
      cylinders: [],
      toast,
      repairRequests,
      repairRequestApi,
      onJobRemoved,
    })

    expect(confirmFn).toHaveBeenCalledWith(expect.stringContaining('ระบบจะลบใบแจ้งซ่อมที่เชื่อมกันออกด้วย'))
    expect(removeJob).toHaveBeenCalledWith('wo-rr-1')
    expect(repairRequestApi.delete).toHaveBeenCalledTimes(1)
    expect(repairRequestApi.delete).toHaveBeenCalledWith(909)
    expect(onJobRemoved).toHaveBeenCalledWith({
      deletedJob: job,
      deletedRepairIds: [909],
      deletedRequestNos: ['RR-202611-009'],
    })
    expect(toast.success).toHaveBeenCalled()
  })

  it('BUG-027: warns about a linked repair request that survived the cascade delete', async () => {
    const confirmFn = vi.fn(() => true)
    const removeJob = vi.fn().mockResolvedValue({})
    const repairRequestApi = {
      list: vi.fn().mockResolvedValue([]),
      delete: vi.fn()
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('403 Forbidden')),
    }
    const onJobRemoved = vi.fn()
    const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
    const job = {
      id: 'wo-rr-2',
      Job_ID: 'WO-RR-202611-010',
      WO_ID: 'WO-RR-202611-010',
      JobType: 'REPAIR',
      Comment: JSON.stringify({ synced_from_repair: true, req_id: 909, request_no: 'RR-202611-009' }),
    }
    const repairRequests = [
      { id: 909, request_no: 'RR-202611-009', status: 'COMPLETED' },
      { id: 910, request_no: 'RR-202611-010', status: 'PENDING' },
    ]

    await confirmAndRemoveJob({
      job,
      confirmFn,
      removeJob,
      syncRemoveFn: vi.fn(),
      cylinders: [],
      toast,
      repairRequests,
      repairRequestApi,
      onJobRemoved,
    })

    // The work order delete itself still succeeds and is reported.
    expect(removeJob).toHaveBeenCalledWith('wo-rr-2')
    expect(toast.success).toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('RR-202611-010')
    )
  })

  it('BUG-027: warns instead of a silent success when the linked-repair list fails', async () => {
    const confirmFn = vi.fn(() => true)
    const removeJob = vi.fn().mockResolvedValue({})
    const repairRequestApi = {
      list: vi.fn().mockRejectedValue(new Error('D1 timeout')),
      delete: vi.fn(),
    }
    const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
    const job = {
      id: 'wo-rr-3',
      Job_ID: 'WO-RR-202611-011',
      WO_ID: 'WO-RR-202611-011',
      JobType: 'REPAIR',
      Comment: JSON.stringify({ synced_from_repair: true, req_id: 911, request_no: 'RR-202611-011' }),
    }

    await confirmAndRemoveJob({
      job,
      confirmFn,
      removeJob,
      syncRemoveFn: vi.fn(),
      cylinders: [],
      toast,
      repairRequests: [],
      repairRequestApi,
    })

    expect(removeJob).toHaveBeenCalledWith('wo-rr-3')
    expect(repairRequestApi.delete).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalled()
  })

  it('saveEditJob: blocks completion when user is unauthorized and succeeds when authorized', async () => {
    const job = { Job_ID: 'JOB-AUTH-1', Status: 'IN_PROGRESS', Technicians: 'ช่างสมชาย' }
    const unauthorizedUser = { role: 'technician', full_name: 'ช่างวิชัย' }
    const authorizedAdmin = { role: 'admin', full_name: 'Admin' }
    const saveJob = vi.fn().mockResolvedValue({})
    const toast = { success: vi.fn(), error: vi.fn() }

    const base = {
      editJob: { ...job, Status: 'COMPLETED' },
      editTechs: ['ช่างสมชาย'],
      user: unauthorizedUser,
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
    }

    // Unauthorized attempt
    await saveEditJob(base)
    expect(toast.error).toHaveBeenCalledWith('ไม่มีสิทธิ์จบงาน', expect.any(String))
    expect(saveJob).not.toHaveBeenCalled()

    // Authorized attempt
    toast.error.mockClear()
    await saveEditJob({ ...base, user: authorizedAdmin })
    expect(toast.error).not.toHaveBeenCalled()
    expect(saveJob).toHaveBeenCalled()
  })

  it('syncEditStatusOnTechToggle flips IN_PROGRESS <-> WAITING_TECH live and leaves pause/terminal statuses untouched', () => {
    expect(syncEditStatusOnTechToggle('IN_PROGRESS', [])).toBe('WAITING_TECH')
    expect(syncEditStatusOnTechToggle('WAITING_TECH', ['ช่างA'])).toBe('IN_PROGRESS')
    expect(syncEditStatusOnTechToggle('WAITING_PARTS', [])).toBe('WAITING_PARTS')
    expect(syncEditStatusOnTechToggle('WAITING_DYE_TEST', [])).toBe('WAITING_DYE_TEST')
    expect(syncEditStatusOnTechToggle('WAITING_SUMMARY', ['ช่างA'])).toBe('WAITING_SUMMARY')
    expect(syncEditStatusOnTechToggle('COMPLETED', [])).toBe('COMPLETED')
    expect(syncEditStatusOnTechToggle('CANCELLED', [])).toBe('CANCELLED')
  })

  it('buildSourceWorkOrderReleasePayload flips emptied IN_PROGRESS job to WAITING_TECH and preserves remaining techs', () => {
    const soloJob = { id: 'wo-a', Job_ID: 'JOB-A', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const releasedSolo = buildSourceWorkOrderReleasePayload(soloJob, ['ช่างA'], { nowIso: '2026-11-23T10:00:00.000Z', updatedBy: 'admin' })
    expect(releasedSolo.Technicians).toBe('')
    expect(releasedSolo.Status).toBe('WAITING_TECH')
    expect(releasedSolo.StatusHistory.at(-1).status).toBe('WAITING_TECH')

    const teamJob = { id: 'wo-b', Job_ID: 'JOB-B', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: 'ช่างA, ช่างB' }
    const releasedTeam = buildSourceWorkOrderReleasePayload(teamJob, ['ช่างA'], { nowIso: '2026-11-23T10:00:00.000Z', updatedBy: 'admin' })
    expect(releasedTeam.Technicians).toBe('ช่างB')
    expect(releasedTeam.Status).toBe('IN_PROGRESS')
  })

  it('saveEditJob releases transferred busy technician from source Work Order and Repair Request safely', async () => {
    const sourceWo = { id: 'wo-src', Job_ID: 'JOB-SRC', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const targetWo = { id: 'wo-dst', Job_ID: 'JOB-DST', MC: 'SA-302', Status: 'WAITING_TECH', Technicians: '' }
    const sourceRepair = { id: 88, request_no: 'RR202611-088', machine_mc: 'SA-303', status: 'IN_PROGRESS', technician_name: 'ช่างB' }

    const saveJob = vi.fn().mockResolvedValue({})
    const updateRepairFn = vi.fn().mockResolvedValue({ data: { ...sourceRepair, status: 'WAITING_TECH', technician_name: '' } })
    const syncRepairWoFn = vi.fn().mockResolvedValue({ action: 'none' })
    const onRepairChanged = vi.fn()
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }

    const techAvailabilityMap = {
      ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src', jobRecord: sourceWo },
      ช่างB: { isBusy: true, machineMc: 'SA-303', source: 'REPAIR', jobId: 88, jobRecord: sourceRepair },
    }

    await saveEditJob({
      editJob: { ...targetWo, Status: 'IN_PROGRESS' },
      editTechs: ['ช่างA', 'ช่างB'],
      user: { role: 'admin', username: 'admin', full_name: 'Admin' },
      saveJob,
      setEditSubmitting: vi.fn(),
      setEditModalOpen: vi.fn(),
      setEditJob: vi.fn(),
      technicians: [],
      systemUsers: [],
      notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [],
      toast,
      editSubmitting: false,
      techAvailabilityMap,
      allJobs: [sourceWo, targetWo],
      repairRequests: [sourceRepair],
      updateRepairFn,
      syncRepairWoFn,
      onRepairChanged,
    })

    // Source work order saved first as WAITING_TECH with empty Technicians, then target saved as IN_PROGRESS
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-src', Status: 'WAITING_TECH', Technicians: '' })
    expect(saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-dst', Status: 'IN_PROGRESS', Technicians: 'ช่างA, ช่างB' })

    // Source repair updated to WAITING_TECH with cleared technician_name
    expect(updateRepairFn).toHaveBeenCalledWith(88, expect.objectContaining({ status: 'WAITING_TECH', technician_name: '' }))
    expect(onRepairChanged).toHaveBeenCalledWith(expect.objectContaining({
      type: 'update',
      record: expect.objectContaining({ id: 88, status: 'WAITING_TECH', technician_name: '' }),
    }))
  })

  it('saveEditJob does NOT release source technicians if completion permission check fails', async () => {
    const sourceWo = { id: 'wo-src', Job_ID: 'JOB-SRC', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const targetWo = { id: 'wo-dst', Job_ID: 'JOB-DST', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: 'ช่างC' }
    const saveJob = vi.fn()
    const toast = { success: vi.fn(), error: vi.fn() }

    await saveEditJob({
      editJob: { ...targetWo, Status: 'COMPLETED' },
      editTechs: ['ช่างA'],
      user: { role: 'technician', full_name: 'ช่างไม่เกี่ยว' },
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
      techAvailabilityMap: {
        ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
    })

    expect(toast.error).toHaveBeenCalledWith('ไม่มีสิทธิ์จบงาน', expect.any(String))
    expect(saveJob).not.toHaveBeenCalled()
  })

  it('computes Duration and WorkingHoursDecimal when completing an IN_PROGRESS job without EndDate via Edit Modal', () => {
    const startIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
    const p = buildEditJobPayload(
      {
        Job_ID: 'JOB-EDIT-COMP',
        Status: 'COMPLETED',
        StartDate: startIso.slice(0, 10),
        StartTimestamp: startIso,
        EndDate: '',
      },
      ['ช่างA'],
      { username: 'admin1', role: 'admin' }
    )
    expect(p.Status).toBe('COMPLETED')
    expect(p.EndDate).toBeTruthy()
    expect(typeof p.Duration).toBe('number')
    expect(typeof p.WorkingHoursDecimal).toBe('number')
    expect(p.WorkingDurationText).toBeTruthy()
  })

  it('clears stale duration/hours on reopen and recomputes + stamps EndTime/EndTimestamp when completing with EndDate only', () => {
    const reopened = buildEditJobPayload(
      {
        Job_ID: 'JOB-REOPEN',
        _prevStatus: 'COMPLETED',
        Status: 'IN_PROGRESS',
        EndDate: '2026-11-10',
        EndTimestamp: '2026-11-10T10:00:00.000Z',
        WorkingDurationText: '3 วัน',
        WorkingHoursDecimal: 36,
        Duration: 36,
        CompletedBy: 'ช่างเอ',
      },
      ['ช่างเอ'],
      { username: 'admin1', role: 'admin' }
    )
    expect(reopened.EndDate).toBe('')
    expect(reopened.WorkingDurationText).toBe('')
    expect(reopened.WorkingHoursDecimal).toBeNull()
    expect(reopened.Duration).toBeNull()
    expect(reopened.CompletedBy).toBe('')

    // Transition back to COMPLETED with only EndDate set (even if stale WorkingHoursDecimal happened to exist)
    const reCompleted = buildEditJobPayload(
      {
        Job_ID: 'JOB-REOPEN',
        _prevStatus: 'IN_PROGRESS',
        Status: 'COMPLETED',
        StartDate: '2026-11-01',
        StartTime: '08:00:00',
        StartTimestamp: '2026-11-01T01:00:00.000Z',
        EndDate: '2026-11-05',
        WorkingHoursDecimal: 12,
      },
      ['ช่างเอ'],
      { username: 'admin1', role: 'admin' }
    )
    expect(reCompleted.EndDate).toBe('2026-11-05')
    expect(reCompleted.EndTime).toBeTruthy()
    expect(reCompleted.EndTimestamp).toBeTruthy()
    expect(reCompleted.DateEnd).toBeTruthy()
    expect(reCompleted.CompletedBy).toBe('admin1')
    expect(reCompleted.WorkingHoursDecimal).toBeGreaterThan(12)
  })
})

// CAS: the edit path must not silently replace a concurrent CAS'd write.
// Both the modal save and every transfer-source release carry the live row's
// `updated_at` as the compare-and-set version (Task 5).
describe('workOrderEdit CAS save paths', () => {
  const user = { username: 'admin', full_name: 'Admin' }
  const conflict = () => Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก'), { code: 'RECORD_CONFLICT' })
  const baseHandlers = () => ({
    setEditSubmitting: vi.fn(),
    setEditModalOpen: vi.fn(),
    setEditJob: vi.fn(),
  })

  it('saveEditJob: saves the modal payload CAS-guarded with the live row version', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = {
      id: 'wo-edit-cas', Job_ID: 'JOB-EDIT-CAS', Status: 'IN_PROGRESS',
      Comment: 'ซ่อมมอเตอร์', Technicians: 'ช่างA', updated_at: 'STALE',
    }
    // Live row diverged while the modal was open; the edit payload still wins.
    const liveJob = { ...editJob, Comment: 'ผู้ใช้อื่นแก้ไขไว้', updated_at: 'U1' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างA'], user, saveJob, ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(workOrderApi.get).toHaveBeenCalledWith('wo-edit-cas')
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-edit-cas', Status: 'IN_PROGRESS', Comment: 'ซ่อมมอเตอร์' })
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(toast.success).toHaveBeenCalled()
  })

  it('saveEditJob: aborts with the conflict message and no success toast when the CAS save loses the race', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const handlers = baseHandlers()
    const saveJob = vi.fn().mockRejectedValue(conflict())
    const editJob = { id: 'wo-edit-conf', Job_ID: 'JOB-CONF', Status: 'IN_PROGRESS', Comment: 'x', Technicians: 'ช่างA' }
    const workOrderApi = { get: vi.fn().mockResolvedValue({ ...editJob, updated_at: 'U1' }) }

    await saveEditJob({
      editJob, editTechs: ['ช่างA'], user, saveJob, ...handlers,
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    // One-shot save: a conflict aborts without retrying.
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(toast.error).toHaveBeenCalledWith(
      'ไม่สามารถแก้ไขใบสั่งงานได้',
      'งานนี้ถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่'
    )
    expect(toast.success).not.toHaveBeenCalled()
    expect(handlers.setEditModalOpen).not.toHaveBeenCalled()
    expect(handlers.setEditSubmitting).toHaveBeenLastCalledWith(false)
  })

  it('saveEditJob: releases transferred source work orders from the live row with their version', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const sourceWo = { id: 'wo-src', Job_ID: 'JOB-SRC', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const targetWo = { id: 'wo-dst', Job_ID: 'JOB-DST', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    // Live source gained another technician while the modal was open.
    const liveSource = { ...sourceWo, Technicians: 'ช่างA, ช่างD', updated_at: 'S1' }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) => (id === 'wo-src' ? liveSource : { ...targetWo, updated_at: 'U1' })),
    }

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS' },
      editTechs: ['ช่างA'],
      user,
      saveJob,
      ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [], toast, editSubmitting: false,
      techAvailabilityMap: {
        ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(2)
    // Source release computed from the live row (ช่างD stays) and CAS'd at 'S1'.
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-src', Technicians: 'ช่างD' })
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'S1' })
    // Target edit saved with its own live version.
    expect(saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-dst', Status: 'IN_PROGRESS', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(toast.success).toHaveBeenCalled()
    // No skipped release -> no source-skip warning.
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it('saveEditJob: a source-release conflict warns and continues instead of failing the edit', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const sourceWo = { id: 'wo-src2', Job_ID: 'JOB-SRC2', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const targetWo = { id: 'wo-dst2', Job_ID: 'JOB-DST2', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    const saveJob = vi.fn().mockImplementation(async (payload) => {
      if (payload.id === 'wo-src2') throw conflict()
      return {}
    })
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) => (id === 'wo-src2' ? { ...sourceWo, updated_at: 'S1' } : { ...targetWo, updated_at: 'U1' })),
    }

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS' },
      editTechs: ['ช่างA'],
      user,
      saveJob,
      ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [], toast, editSubmitting: false,
      techAvailabilityMap: {
        ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src2', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    // Best-effort compensation: the conflicted release is skipped (warned), and
    // the edit itself still saves with its live version and succeeds.
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'S1' })
    expect(saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-dst2' })
    expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(warnSpy).toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
    // One aggregated warning after the success toast names the skipped source;
    // the skipped source is never rolled back (still exactly two writes).
    expect(toast.warning).toHaveBeenCalledTimes(1)
    expect(toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานต้นทางไม่สำเร็จ',
      expect.stringContaining('JOB-SRC2')
    )
    expect(toast.success.mock.invocationCallOrder[0]).toBeLessThan(
      toast.warning.mock.invocationCallOrder[0]
    )
    expect(saveJob).toHaveBeenCalledTimes(2)
    warnSpy.mockRestore()
  })

  it('saveEditJob: a source-repair release conflict warns with the request number and still saves the edit', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const sourceRepair = { id: 88, request_no: 'RR202611-088', status: 'IN_PROGRESS', technician_name: 'ช่างB' }
    const targetWo = { id: 'wo-dst-rr', Job_ID: 'JOB-DST-RR', Status: 'IN_PROGRESS', Technicians: '' }

    const saveJob = vi.fn().mockResolvedValue({})
    const updateRepairFn = vi.fn().mockRejectedValue(conflict())
    const repairRequestApi = {
      get: vi.fn().mockResolvedValue({ ...sourceRepair, updated_at: 'R1' }),
      update: vi.fn(),
    }

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS' },
      editTechs: ['ช่างB'],
      user,
      saveJob,
      ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [], toast, editSubmitting: false,
      techAvailabilityMap: {
        ช่างB: { isBusy: true, machineMc: 'SA-303', source: 'REPAIR', jobId: 88, jobRecord: sourceRepair },
      },
      allJobs: [targetWo],
      repairRequests: [sourceRepair],
      repairRequestApi,
      updateRepairFn,
    })

    // The edit still saves the target; the skipped repair release is never
    // retried absolutely and is not rolled back.
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-dst-rr', Technicians: 'ช่างB' })
    expect(updateRepairFn).toHaveBeenCalledWith(
      88,
      expect.objectContaining({ status: 'WAITING_TECH' }),
      { expectedUpdatedAt: 'R1' }
    )
    expect(repairRequestApi.update).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith(
      'คืนช่างจากงานต้นทางไม่สำเร็จ',
      expect.stringContaining('RR202611-088')
    )
    expect(toast.success.mock.invocationCallOrder[0]).toBeLessThan(
      toast.warning.mock.invocationCallOrder[0]
    )
    warnSpy.mockRestore()
  })

  it('saveEditJob: edit-as-COMPLETED closes the interruptions from the live row (a concurrently-added entry survives, closed)', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const snapshotA = { id: 'A', task_name: 'งานแทรก A', is_active: true, start_time: '2026-12-11T08:00:00.000Z', end_time: null }
    const liveB = { id: 'B', task_name: 'งานแทรก B', is_active: true, start_time: '2026-12-11T09:00:00.000Z', end_time: null }
    const editJob = {
      id: 'wo-edit-comp-live',
      Job_ID: 'JOB-EDIT-COMP-LIVE',
      Status: 'COMPLETED',
      _prevStatus: 'IN_PROGRESS',
      Comment: 'เสร็จสิ้น',
      Technicians: 'ช่างA',
      EndDate: '2026-12-11',
      EndTime: '17:00:00',
      Interruption_Logs: [snapshotA],
    }
    const liveJob = {
      ...editJob,
      updated_at: 'U1',
      Interruption_Logs: [snapshotA, liveB],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างA'], user, saveJob, ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    const logs = saved.Interruption_Logs
    // The concurrent B entry is kept (not erased by the stale snapshot) and both are closed.
    expect(logs.map((l) => l.id)).toEqual(['A', 'B'])
    expect(logs[0].is_active).toBe(false)
    expect(logs[0].end_time).toBeTruthy()
    expect(logs[1].is_active).toBe(false)
    expect(logs[1].end_time).toBeTruthy()
  })

  it('saveEditJob: completing recomputes Duration/LostDurationHours from the live logs (concurrent entry counted)', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const snapshotA = { id: 'A', task_name: 'งานแทรก A', is_active: true, start_time: '2026-12-11T02:00:00.000Z', end_time: null }
    const liveB = { id: 'B', task_name: 'งานแทรก B', is_active: true, start_time: '2026-12-11T03:00:00.000Z', end_time: null }
    const editJob = {
      id: 'wo-edit-comp-dur',
      Job_ID: 'JOB-EDIT-COMP-DUR',
      Status: 'COMPLETED',
      _prevStatus: 'IN_PROGRESS',
      Comment: 'เสร็จสิ้น',
      Technicians: 'ช่างA',
      StartTimestamp: '2026-12-11T01:00:00.000Z',
      EndDate: '2026-12-11',
      EndTime: '17:00:00',
      Interruption_Logs: [snapshotA],
    }
    const liveJob = {
      ...editJob,
      updated_at: 'U1',
      Interruption_Logs: [snapshotA, liveB],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างA'], user, saveJob, ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]

    // Live logs are preserved (B survives, closed alongside A).
    const logs = saved.Interruption_Logs
    expect(logs.map((l) => l.id)).toEqual(['A', 'B'])
    expect(logs.every((l) => l.is_active === false)).toBe(true)

    // Duration metrics must reflect B's downtime, matching what the live job
    // would produce when completed — not the stale snapshot-only computation.
    const expected = computeCompleteDuration(
      { ...liveJob, Interruption_Logs: logs },
      saved.EndDate,
      String(saved.EndTime).slice(0, 5)
    )
    expect(saved.LostDurationHours).toBe(expected.lostHoursDecimal)
    expect(saved.LostDurationText).toBe(expected.lostDurationText)
    expect(saved.Duration).toBe(expected.netHoursDecimal)
    expect(saved.WorkingHoursDecimal).toBe(expected.netHoursDecimal)
    expect(saved.GrossDurationHours).toBe(expected.grossHoursDecimal)
    expect(saved.OffShiftDurationHours).toBe(expected.offShiftHoursDecimal)
    expect(saved.SundayDurationHours).toBe(expected.sundayHoursDecimal)
  })

  it('saveEditJob: completing recomputes duration when EndTime is an ISO timestamp (normalized, not zeroed)', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const snapshotA = { id: 'A', task_name: 'งานแทรก A', is_active: true, start_time: '2026-12-11T02:00:00.000Z', end_time: null }
    const liveB = { id: 'B', task_name: 'งานแทรก B', is_active: true, start_time: '2026-12-11T03:00:00.000Z', end_time: null }
    // The edit modal stores EndTime as combineDateTimeInput(...).toISOString().
    const editJob = {
      id: 'wo-edit-comp-dur-iso',
      Job_ID: 'JOB-EDIT-COMP-DUR-ISO',
      Status: 'COMPLETED',
      _prevStatus: 'IN_PROGRESS',
      Comment: 'เสร็จสิ้น',
      Technicians: 'ช่างA',
      StartTimestamp: '2026-12-11T01:00:00.000Z',
      EndDate: '2026-12-11',
      EndTime: '2026-12-11T10:00:00.000Z',
      Interruption_Logs: [snapshotA],
    }
    const liveJob = {
      ...editJob,
      updated_at: 'U1',
      Interruption_Logs: [snapshotA, liveB],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างA'], user, saveJob, ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]

    // Live logs preserved.
    expect(saved.Interruption_Logs.map((l) => l.id)).toEqual(['A', 'B'])

    // Recompute must use the normalized HH:mm time, not the ISO prefix,
    // otherwise computeCompleteDuration would return zeros.
    const expected = computeCompleteDuration(
      { ...liveJob, Interruption_Logs: saved.Interruption_Logs },
      saved.EndDate,
      toTimeInputValue(saved.EndTime)
    )
    expect(toTimeInputValue(saved.EndTime)).toBe('17:00')
    expect(saved.LostDurationHours).toBe(expected.lostHoursDecimal)
    expect(saved.LostDurationHours).toBeGreaterThan(0)
    expect(saved.Duration).toBe(expected.netHoursDecimal)
    expect(saved.WorkingHoursDecimal).toBe(expected.netHoursDecimal)
    expect(saved.GrossDurationHours).toBe(expected.grossHoursDecimal)
    expect(saved.GrossDurationHours).toBeGreaterThan(0)
  })

  it('saveEditJob: merges a concurrent interruption & daily log from the live row instead of erasing them', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = {
      id: 'wo-edit-merge', Job_ID: 'JOB-EDIT-MERGE', Status: 'IN_PROGRESS',
      Comment: 'ซ่อมมอเตอร์', Technicians: 'ช่างA',
      Interruption_Logs: JSON.stringify([{ id: 'I1' }]),
      DailyLogs: JSON.stringify([{ id: 'L1' }]),
    }
    const liveJob = {
      ...editJob,
      updated_at: 'U1',
      Interruption_Logs: JSON.stringify([{ id: 'I1' }, { id: 'I2' }]),
      DailyLogs: JSON.stringify([{ id: 'L1' }, { id: 'L2' }]),
      daily_logs: JSON.stringify([{ id: 'L1' }, { id: 'L2' }]),
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างA'], user, saveJob, ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    // Modal-edited fields still win.
    expect(saved).toMatchObject({ id: 'wo-edit-merge', Status: 'IN_PROGRESS', Comment: 'ซ่อมมอเตอร์' })
    // Append-only collections come from the live row (includes I2/L2).
    expect(JSON.parse(saved.Interruption_Logs).map((l) => l.id)).toEqual(['I1', 'I2'])
    expect(JSON.parse(saved.DailyLogs).map((l) => l.id)).toEqual(['L1', 'L2'])
    // Saved against the live row's version.
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(toast.success).toHaveBeenCalled()
  })

  it('mergeLiveAppendOnlyCollections: keeps a payload-changed collection (completion closing) and merges untouched ones', () => {
    const snapshot = {
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true }]),
      DailyLogs: JSON.stringify([{ id: 'L1' }]),
    }
    // The completion path rewrites Interruption_Logs to its closed form; that
    // deliberate change must not be overridden by the live row.
    const closed = JSON.stringify([{ id: 'I1', is_active: false, end_time: 'T1' }])
    const payload = { ...snapshot, Interruption_Logs: closed }
    const live = {
      Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true }, { id: 'I2', is_active: true }]),
      DailyLogs: JSON.stringify([{ id: 'L1' }, { id: 'L2' }]),
    }

    const merged = mergeLiveAppendOnlyCollections(payload, snapshot, live)

    expect(merged.Interruption_Logs).toBe(closed)
    expect(merged.DailyLogs).toBe(live.DailyLogs)
  })

  it('saveEditJob: rolls a released source back through its own saved version on a target-save conflict', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const sourceWo = { id: 'wo-src-rb', Job_ID: 'JOB-SRC-RB', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const targetWo = { id: 'wo-dst-rb', Job_ID: 'JOB-DST-RB', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    let call = 0
    const saveJob = vi.fn().mockImplementation(async () => {
      call += 1
      if (call === 1) return { updated_at: 'S1' } // release save
      if (call === 2) throw conflict()            // target edit save
      return {}                                    // rollback
    })
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) =>
        id === 'wo-src-rb' ? { ...sourceWo, updated_at: 'S0' } : { ...targetWo, updated_at: 'U1' }
      ),
    }

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS' },
      editTechs: ['ช่างA'],
      user,
      saveJob,
      ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [], toast, editSubmitting: false,
      techAvailabilityMap: {
        ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src-rb', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    // Release save, target edit save (conflict), then rollback.
    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[2][0]).toMatchObject({ id: 'wo-src-rb' })
    // The rollback restores the snapshot through the release save's own version,
    // never an absolute write.
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'S1' })
    expect(toast.error).toHaveBeenCalledWith('ไม่สามารถแก้ไขใบสั่งงานได้', expect.any(String))
    warnSpy.mockRestore()
  })

  it('saveEditJob: rolls a released work order back from the live pre-release row, not the stale snapshot', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const sourceWo = { id: 'wo-src-rb2', Job_ID: 'JOB-SRC-RB2', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'X' }
    const liveSource = { ...sourceWo, Technicians: 'X, W', updated_at: 'S0' }
    const targetWo = { id: 'wo-dst-rb2', Job_ID: 'JOB-DST-RB2', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    let call = 0
    const saveJob = vi.fn().mockImplementation(async () => {
      call += 1
      if (call === 1) return { updated_at: 'S1' } // release save
      if (call === 2) throw Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }) // target edit
      return {} // rollback
    })
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) =>
        id === 'wo-src-rb2' ? liveSource : { ...targetWo, updated_at: 'U1' }
      ),
    }

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS' },
      editTechs: ['X'],
      user,
      saveJob,
      ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [], toast, editSubmitting: false,
      techAvailabilityMap: {
        X: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src-rb2', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    // Release save, target edit save (conflict), then rollback.
    expect(saveJob).toHaveBeenCalledTimes(3)
    // The rollback restores the live pre-release row (keeping the concurrent W)
    // instead of the stale snapshot (which only had X).
    expect(saveJob.mock.calls[2][0]).toMatchObject({ id: 'wo-src-rb2', Technicians: 'X, W' })
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'S1' })
    expect(toast.error).toHaveBeenCalledWith('ไม่สามารถแก้ไขใบสั่งงานได้', expect.any(String))
    warnSpy.mockRestore()
  })

  it('saveEditJob: rolls a released repair back from the live row and advances the CAS token', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    // Snapshot sees only X, Y; the live row gained Z while the modal was open.
    const sourceRepair = { id: 88, request_no: 'RR202611-088', status: 'IN_PROGRESS', technician_name: 'X, Y' }
    const liveRepair = { ...sourceRepair, technician_name: 'X, Y, Z', updated_at: 'R0' }
    const targetWo = { id: 'wo-dst-rb-repair', Job_ID: 'JOB-DST-RB-REPAIR', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }

    const saveJob = vi.fn().mockRejectedValue(conflict()) // main edit save loses the race
    const updateRepairFn = vi.fn().mockResolvedValue({ data: { ...liveRepair, updated_at: 'R1' } })
    const syncRepairWoFn = vi.fn().mockResolvedValue({ action: 'none' })
    const onRepairChanged = vi.fn()
    const repairRequestApi = { get: vi.fn().mockResolvedValue(liveRepair) }
    const workOrderApi = { get: vi.fn().mockResolvedValue({ ...targetWo, updated_at: 'U1' }) }

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS' },
      editTechs: ['X'],
      user,
      saveJob,
      ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [], toast, editSubmitting: false,
      techAvailabilityMap: {
        X: { isBusy: true, source: 'REPAIR', jobId: 88, jobRecord: sourceRepair },
      },
      allJobs: [targetWo],
      repairRequests: [sourceRepair],
      workOrderApi,
      repairRequestApi,
      updateRepairFn,
      syncRepairWoFn,
      onRepairChanged,
    })

    // Release (call 0) then rollback (call 1); the main save itself goes through saveJob.
    expect(updateRepairFn).toHaveBeenCalledTimes(2)
    const rollbackCall = updateRepairFn.mock.calls[1]
    expect(rollbackCall[0]).toBe(88)
    // The rollback restores the live pre-release row (keeping the concurrent Z),
    // not the stale snapshot which only knew X, Y.
    expect(rollbackCall[1]).toMatchObject({ technician_name: 'X, Y, Z', status: 'IN_PROGRESS' })
    // And it advances updated_at so the CAS token does not freeze.
    expect(rollbackCall[1].updated_at).toEqual(expect.any(String))
    // Still CAS'd against the release's own saved version.
    expect(rollbackCall[2]).toMatchObject({ skipNotification: true, expectedUpdatedAt: 'R1' })
    expect(toast.error).toHaveBeenCalledWith('ไม่สามารถแก้ไขใบสั่งงานได้', expect.any(String))
    warnSpy.mockRestore()
  })

  // B18: a sibling source release that settles after another source rejects
  // must still be rolled back — the batch has to wait for every release.
  it('saveEditJob: rolls back a slowly released sibling source after another source fails', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const src1 = { id: 'wo-src1', Job_ID: 'JOB-SRC1', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'A' }
    const src2 = { id: 'wo-src2', Job_ID: 'JOB-SRC2', MC: 'SA-303', Status: 'IN_PROGRESS', Technicians: 'B' }
    const src3 = { id: 'wo-src3', Job_ID: 'JOB-SRC3', MC: 'SA-304', Status: 'IN_PROGRESS', Technicians: 'C' }
    const target = { id: 'wo-dst-b18', Job_ID: 'JOB-DST-B18', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    const saveJob = vi.fn().mockImplementation(async (payload) => {
      if (payload.id === 'wo-src1') return { updated_at: 'S1R' }
      if (payload.id === 'wo-src2') throw new Error('source two failed')
      if (payload.id === 'wo-src3') {
        await new Promise((r) => setTimeout(r, 25))
        return { updated_at: 'S3R' }
      }
      return {}
    })
    const snapshots = { 'wo-src1': src1, 'wo-src2': src2, 'wo-src3': src3 }
    const liveVersions = { 'wo-src1': 'S1V', 'wo-src2': 'S2V', 'wo-src3': 'S3V' }
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) =>
        id === 'wo-dst-b18'
          ? { ...target, updated_at: 'U1' }
          : { ...snapshots[id], updated_at: liveVersions[id] }
      ),
    }

    await saveEditJob({
      editJob: { ...target, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS' },
      editTechs: ['A', 'B', 'C'],
      user,
      saveJob,
      ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [], toast, editSubmitting: false,
      techAvailabilityMap: {
        A: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src1', jobRecord: src1 },
        B: { isBusy: true, machineMc: 'SA-303', source: 'WORK_ORDER', jobId: 'wo-src2', jobRecord: src2 },
        C: { isBusy: true, machineMc: 'SA-304', source: 'WORK_ORDER', jobId: 'wo-src3', jobRecord: src3 },
      },
      allJobs: [src1, src2, src3, target],
      workOrderApi,
    })

    const versionsFor = (id) =>
      saveJob.mock.calls.filter(([p]) => p.id === id).map(([, o]) => o.expectedUpdatedAt)
    // Release then rollback, each through the version its own save produced.
    expect(versionsFor('wo-src1')).toEqual(['S1V', 'S1R'])
    // The slow sibling settled its release, so its rollback must be included.
    expect(versionsFor('wo-src3')).toEqual(['S3V', 'S3R'])
    // The failed source only ever attempted its release.
    expect(versionsFor('wo-src2')).toEqual(['S2V'])
    // The target save is never attempted after a release failure.
    expect(versionsFor('wo-dst-b18')).toEqual([])
    expect(toast.error).toHaveBeenCalledWith('ไม่สามารถแก้ไขใบสั่งงานได้', expect.stringContaining('source two failed'))
    warnSpy.mockRestore()
  })

  // B3: the modal payload is a full-row snapshot. When the user only touched a
  // non-status field, a concurrent completion must survive the save.
  it('saveEditJob: keeps the live completed status and completion meta when the user did not edit status', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = {
      id: 'wo-edit-status', Job_ID: 'JOB-EDIT-STATUS', Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS',
      Comment: 'ซ่อมมอเตอร์', Technicians: 'ช่างA', updated_at: 'STALE',
    }
    // Another device completed the job while this modal stayed open.
    const liveJob = {
      ...editJob,
      updated_at: 'U1',
      Status: 'COMPLETED',
      CompletedBy: 'admin',
      WorkingDurationText: '2 วัน',
      WorkingHoursDecimal: 12,
      GrossDurationHours: 13,
      LostDurationHours: 1,
      EndDate: '2026-12-11',
      EndTime: '17:00:00',
      EndTimestamp: '2026-12-11T10:00:00.000Z',
      DateEnd: '2026-12-11T10:00:00.000Z',
      StatusHistory: [
        { status: 'IN_PROGRESS', start_at: 'S1', end_at: 'S2' },
        { status: 'COMPLETED', start_at: 'S2', end_at: 'S2' },
      ],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างA'], user, saveJob, ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved).toMatchObject({
      Status: 'COMPLETED',
      CompletedBy: 'admin',
      WorkingDurationText: '2 วัน',
      WorkingHoursDecimal: 12,
      LostDurationHours: 1,
      EndTimestamp: '2026-12-11T10:00:00.000Z',
      EndDate: '2026-12-11',
      // The user's own text edit still wins over the live row.
      Comment: 'ซ่อมมอเตอร์',
    })
    expect(saved.StatusHistory[saved.StatusHistory.length - 1].status).toBe('COMPLETED')
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(toast.success).toHaveBeenCalled()
  })

  it('saveEditJob: a user status change still wins over the live status', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = {
      id: 'wo-edit-status', Job_ID: 'JOB-EDIT-STATUS', Status: 'WAITING_PARTS', _prevStatus: 'IN_PROGRESS',
      Comment: 'ซ่อมมอเตอร์', Technicians: 'ช่างA', updated_at: 'STALE',
    }
    const liveJob = {
      ...editJob,
      updated_at: 'U1',
      Status: 'COMPLETED',
      CompletedBy: 'admin',
      WorkingDurationText: '2 วัน',
      WorkingHoursDecimal: 12,
      LostDurationHours: 1,
      EndDate: '2026-12-11',
      EndTime: '17:00:00',
      EndTimestamp: '2026-12-11T10:00:00.000Z',
      DateEnd: '2026-12-11T10:00:00.000Z',
      StatusHistory: [
        { status: 'IN_PROGRESS', start_at: 'S1', end_at: 'S2' },
        { status: 'COMPLETED', start_at: 'S2', end_at: 'S2' },
      ],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างA'], user, saveJob, ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('WAITING_PARTS')
    expect(saved.StatusHistory[saved.StatusHistory.length - 1].status).toBe('WAITING_PARTS')
  })

  it('saveEditJob: a JSON-meta repair comment carries the live status history after a non-status edit', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = {
      id: 'wo-edit-status-meta', Job_ID: 'JOB-EDIT-STATUS-META', Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS',
      Comment: 'รายละเอียดเดิม', Technicians: 'ช่างA', updated_at: 'STALE',
      _rawRepairCommentMeta: {
        request_no: 'RR-1',
        _wo_meta: { roll_no: 'R-9' },
        status_history: [{ status: 'IN_PROGRESS', start_at: 'S1', end_at: null }],
      },
    }
    const liveJob = {
      ...editJob,
      updated_at: 'U1',
      Status: 'COMPLETED',
      Comment: JSON.stringify({
        request_no: 'RR-1',
        // The live row's own text must never win over the user's edit.
        solution: 'ข้อความจากเครื่องอื่น',
        status_history: [
          { status: 'IN_PROGRESS', start_at: 'S1', end_at: 'S2' },
          { status: 'COMPLETED', start_at: 'S2', end_at: 'S2' },
        ],
        _wo_meta: { completed_by: 'admin' },
      }),
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างA'], user, saveJob, ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    const parsed = JSON.parse(saved.Comment)
    expect(parsed.status_history[parsed.status_history.length - 1].status).toBe('COMPLETED')
    expect(saved.Status).toBe('COMPLETED')
    // Only `status_history` is rewritten: the repair link and the sibling meta
    // survive, and the user's text still beats the live text.
    expect(parsed.request_no).toBe('RR-1')
    expect(parsed._wo_meta).toEqual({ roll_no: 'R-9' })
    expect(parsed.solution).toBe('รายละเอียดเดิม')
    expect(parsed.detail).toBe('รายละเอียดเดิม')
  })

  it('saveEditJob: clears the completion meta when the live row was reopened after the modal opened', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = {
      id: 'wo-edit-reopened', Job_ID: 'JOB-EDIT-REOPENED', Status: 'COMPLETED', _prevStatus: 'COMPLETED',
      Comment: 'ปิดงานเดิม', Technicians: 'ช่างA', updated_at: 'STALE',
      CompletedBy: 'ช่างเก่า', WorkingDurationText: '3 วัน', WorkingHoursDecimal: 24,
      Duration: 24, GrossDurationHours: 26, GrossDurationText: '3 วัน 2 ชม.',
      OffShiftDurationHours: 1, OffShiftDurationText: '1 ชม.',
      SundayDurationHours: 2, SundayDurationText: '2 ชม.',
      LostDurationHours: 3, LostDurationText: '3 ชม.',
      EndDate: '2026-12-10', EndTime: '17:00', EndTimestamp: '2026-12-10T10:00:00.000Z',
      DateEnd: '2026-12-10T10:00:00.000Z',
      StatusHistory: [
        { status: 'IN_PROGRESS', start_at: 'S1', end_at: 'S2' },
        { status: 'COMPLETED', start_at: 'S2', end_at: 'S2' },
      ],
    }
    // Another device reopened it. `decodeWorkOrderFromDb` re-hydrates the
    // meta-only completion fields only when truthy, so after the reopen they are
    // absent (not '') — only the plain columns come back as ''.
    const liveJob = {
      id: 'wo-edit-reopened', Job_ID: 'JOB-EDIT-REOPENED', Status: 'IN_PROGRESS',
      Comment: 'ปิดงานเดิม', Technicians: 'ช่างA', updated_at: 'U2',
      EndDate: '', EndTime: '', EndTimestamp: '', DateEnd: '',
      StatusHistory: [
        { status: 'IN_PROGRESS', start_at: 'S1', end_at: 'S2' },
        { status: 'COMPLETED', start_at: 'S2', end_at: 'S2' },
        { status: 'IN_PROGRESS', start_at: 'S3', end_at: null },
      ],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างA'], user, saveJob, ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('IN_PROGRESS')
    // The stale completion meta must not survive onto the reopened (active) row.
    for (const [key, cleared] of Object.entries(REOPEN_CLEAR_FIELDS)) {
      expect(saved[key]).toEqual(cleared)
    }
    // ...and the encode step must not re-write it into `_wo_meta` either.
    const meta = parseWoMeta(encodeWorkOrderForDb(saved)) || {}
    expect(meta.completed_by).toBeUndefined()
    expect(meta.working_duration_text).toBeUndefined()
    expect(meta.working_hours_decimal).toBeUndefined()
    expect(meta.lost_hours).toBeUndefined()
    expect(saved.Comment).toBe('ปิดงานเดิม')
    expect(toast.success).toHaveBeenCalled()
  })

  it('mergeLiveStatusFields: is a no-op when the status was edited or the snapshot has no _prevStatus', () => {
    const live = {
      Status: 'COMPLETED',
      CompletedBy: 'admin',
      StatusHistory: [{ status: 'IN_PROGRESS', start_at: 'S1', end_at: 'S2' }],
    }
    const payload = {
      Status: 'IN_PROGRESS',
      CompletedBy: '',
      StatusHistory: [{ status: 'IN_PROGRESS', start_at: 'S1', end_at: null }],
    }

    // No `_prevStatus` on the snapshot: the legacy absolute path is untouched.
    const noPrev = mergeLiveStatusFields(payload, {}, live)
    expect(noPrev.Status).toBe('IN_PROGRESS')
    expect(noPrev.StatusHistory).toEqual(payload.StatusHistory)
    expect(noPrev.CompletedBy).toBe('')

    // The user changed the status: the payload wins over the live row.
    const edited = mergeLiveStatusFields(payload, { _prevStatus: 'WAITING_PARTS' }, live)
    expect(edited.Status).toBe('IN_PROGRESS')
    expect(edited.StatusHistory).toEqual(payload.StatusHistory)
    expect(edited.CompletedBy).toBe('')
  })

  it('mergeLiveStatusFields: an auto tech-driven flip is not a deliberate status edit when statusTouched is false', () => {
    const payload = {
      Status: 'WAITING_TECH',
      Technicians: '',
      StatusHistory: [{ status: 'WAITING_TECH', start_at: 'S3', end_at: null }],
    }
    const live = {
      Status: 'COMPLETED',
      CompletedBy: 'admin',
      StatusHistory: [
        { status: 'IN_PROGRESS', start_at: 'S1', end_at: 'S2' },
        { status: 'COMPLETED', start_at: 'S2', end_at: 'S2' },
      ],
    }

    // The flip came from clearing technicians, not from the status dropdown:
    // the concurrent completion survives.
    const autoFlip = mergeLiveStatusFields(
      payload,
      { Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS', statusTouched: false },
      live
    )
    expect(autoFlip.Status).toBe('COMPLETED')
    expect(autoFlip.CompletedBy).toBe('admin')
    // The live timeline survives verbatim: the synthesized open WAITING_TECH
    // segment must not be appended to a finished row.
    expect(autoFlip.StatusHistory).toEqual(live.StatusHistory)

    // Symmetric case: adding technicians on a WAITING_TECH snapshot auto-flips
    // to IN_PROGRESS. The live row did not change, so the derived flip must be
    // saved — keeping WAITING_TECH with an assigned technician makes the
    // availability map report the technician as free.
    const waitPayload = {
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      StatusHistory: [
        { status: 'WAITING_TECH', start_at: 'T1', end_at: null },
        { status: 'IN_PROGRESS', start_at: 'T2', end_at: null },
      ],
    }
    const waitLive = {
      Status: 'WAITING_TECH',
      StatusHistory: [{ status: 'WAITING_TECH', start_at: 'T1', end_at: null }],
    }
    const symmetric = mergeLiveStatusFields(
      waitPayload,
      { Status: 'WAITING_TECH', _prevStatus: 'WAITING_TECH', statusTouched: false },
      waitLive
    )
    expect(symmetric.Status).toBe('IN_PROGRESS')
    expect(symmetric.StatusHistory).toEqual(waitPayload.StatusHistory)

    // The user picked WAITING_TECH explicitly: the payload wins as today.
    const explicit = mergeLiveStatusFields(payload, { _prevStatus: 'IN_PROGRESS', statusTouched: true }, live)
    expect(explicit.Status).toBe('WAITING_TECH')

    // Legacy snapshot without the flag keeps the old _prevStatus heuristic.
    const legacy = mergeLiveStatusFields(payload, { _prevStatus: 'IN_PROGRESS' }, live)
    expect(legacy.Status).toBe('WAITING_TECH')
  })

  it('saveEditJob: a technician-only edit preserves a concurrent completion', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = {
      id: 'wo-m2', Job_ID: 'JOB-M2', Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS',
      statusTouched: false, Technicians: 'ช่างA', updated_at: 'STALE',
    }
    // Another device completed the job while the technician list was edited.
    const liveJob = {
      ...editJob,
      updated_at: 'U1',
      Status: 'COMPLETED',
      CompletedBy: 'admin',
      WorkingDurationText: '2 วัน',
      WorkingHoursDecimal: 12,
      LostDurationHours: 1,
      EndDate: '2026-12-12',
      EndTime: '17:00:00',
      EndTimestamp: '2026-12-12T10:00:00.000Z',
      DateEnd: '2026-12-12T10:00:00.000Z',
      StatusHistory: [
        { status: 'IN_PROGRESS', start_at: 'S1', end_at: 'S2' },
        { status: 'COMPLETED', start_at: 'S2', end_at: 'S2' },
      ],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      // Clearing the technicians auto-flips the payload to WAITING_TECH.
      editJob, editTechs: [], user, saveJob, ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved).toMatchObject({
      Status: 'COMPLETED',
      CompletedBy: 'admin',
      WorkingDurationText: '2 วัน',
      WorkingHoursDecimal: 12,
      LostDurationHours: 1,
      // The technician edit still wins over the live row.
      Technicians: '',
    })
    // The live timeline survives verbatim: no synthesized WAITING_TECH segment
    // is appended after the concurrent COMPLETED.
    expect(saved.StatusHistory).toEqual(liveJob.StatusHistory)
    // `statusTouched` is UI-only and must never reach the saved payload.
    expect(saved.statusTouched).toBeUndefined()
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
  })

  // A1: when the live row did not change, the technician-only edit must persist
  // the derived IN_PROGRESS <-> WAITING_TECH flip. Dropping it leaves
  // WAITING_TECH with a technician, which the availability map treats as free.
  // The modal rewrites `editJob.Status` to the derived status on every toggle
  // (`toggleEditTechSelection`), so the tests reproduce that real shape:
  // Status = derived, `_prevStatus` = the status the modal opened on.
  it('saveEditJob: persists the derived technician flip when the live row is unchanged', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const openedJob = {
      id: 'wo-flip', Job_ID: 'JOB-FLIP', Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS',
      statusTouched: false, Technicians: 'ช่างA', updated_at: 'U0',
    }
    // Same UI path as `toggleEditTechSelection`: clearing the technician flips
    // the edit state to WAITING_TECH without touching `statusTouched`.
    const editJob = { ...openedJob, Status: syncEditStatusOnTechToggle(openedJob.Status, []) }
    // The live row is still the row the modal opened on (only re-read).
    const liveJob = { ...openedJob, updated_at: 'U1' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: [], user, saveJob, ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('WAITING_TECH')
    expect(saved.Technicians).toBe('')
    expect(saved.StatusHistory.at(-1)).toMatchObject({ status: 'WAITING_TECH' })
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
    expect(toast.success).toHaveBeenCalled()
  })

  it('saveEditJob: persists the derived IN_PROGRESS flip when a technician is added', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const openedJob = {
      id: 'wo-flip2', Job_ID: 'JOB-FLIP2', Status: 'WAITING_TECH', _prevStatus: 'WAITING_TECH',
      statusTouched: false, Technicians: '', updated_at: 'U0',
    }
    const editJob = { ...openedJob, Status: syncEditStatusOnTechToggle(openedJob.Status, ['ช่างB']) }
    const liveJob = { ...openedJob, updated_at: 'U1' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างB'], user, saveJob, ...baseHandlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('IN_PROGRESS')
    expect(saved.Technicians).toBe('ช่างB')
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
  })
})

// CAS: the edit-transfer repair release must compute remaining technicians from
// the live row and CAS-guard the update, with no absolute fallback on conflict.
describe('workOrderEdit repair release (live + CAS)', () => {
  it('releaseSourceRepair: merges from the live technician list and CAS-guards the update', async () => {
    const sourceRepair = { id: 88, request_no: 'RR202611-088', status: 'IN_PROGRESS', technician_name: 'ช่างX, ช่างY' }
    const liveRepair = { ...sourceRepair, technician_name: 'ช่างX, ช่างY, ช่างZ', updated_at: 'R1' }
    const repairRequestApi = {
      get: vi.fn().mockResolvedValue(liveRepair),
      update: vi.fn(),
    }
    const updateRepairFn = vi.fn().mockResolvedValue({ data: { ...liveRepair, updated_at: 'R1' } })
    const onRepairChanged = vi.fn()

    const result = await releaseSourceRepair({
      sourceRepair,
      pulledTechs: ['ช่างX'],
      nowIso: '2026-12-11T10:00:00.000Z',
      repairRequestApi,
      workOrderApi: null,
      onRepairChanged,
      updateRepairFn,
    })

    expect(repairRequestApi.get).toHaveBeenCalledWith(88)
    // The remaining list keeps ช่างZ, which the snapshot did not know about.
    expect(updateRepairFn).toHaveBeenCalledWith(
      88,
      expect.objectContaining({ technician_name: 'ช่างY, ช่างZ' }),
      { expectedUpdatedAt: 'R1' }
    )
    expect(onRepairChanged).toHaveBeenCalled()
    expect(result.version).toBe('R1')
    expect(result.liveRepair).toBe(liveRepair)
  })

  it('releaseSourceRepair: keeps WAITING_PARTS when a technician is pulled', async () => {
    const sourceRepair = { id: 91, request_no: 'RR202611-091', status: 'WAITING_PARTS', technician_name: 'ช่างX, ช่างY' }
    const liveRepair = { ...sourceRepair, updated_at: 'R1' }
    const repairRequestApi = { get: vi.fn().mockResolvedValue(liveRepair), update: vi.fn() }
    const updateRepairFn = vi.fn().mockResolvedValue({ data: { ...liveRepair, updated_at: 'R2' } })

    await releaseSourceRepair({
      sourceRepair,
      pulledTechs: ['ช่างX'],
      nowIso: '2026-12-11T10:00:00.000Z',
      repairRequestApi,
      workOrderApi: null,
      updateRepairFn,
    })

    expect(updateRepairFn).toHaveBeenCalledWith(
      91,
      expect.objectContaining({ status: 'WAITING_PARTS', technician_name: 'ช่างY' }),
      { expectedUpdatedAt: 'R1' }
    )
  })

  it('releaseSourceRepair: a RECORD_CONFLICT is warned and skipped with no absolute fallback', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const sourceRepair = { id: 89, request_no: 'RR202611-089', status: 'IN_PROGRESS', technician_name: 'ช่างX' }
    const repairRequestApi = {
      get: vi.fn().mockResolvedValue({ ...sourceRepair, updated_at: 'R1' }),
      update: vi.fn().mockResolvedValue({ data: {} }),
    }
    const updateRepairFn = vi.fn().mockRejectedValue(
      Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'RECORD_CONFLICT' })
    )
    const onRepairChanged = vi.fn()
    const onReleaseSkipped = vi.fn()

    const result = await releaseSourceRepair({
      sourceRepair,
      pulledTechs: ['ช่างX'],
      nowIso: '2026-12-11T10:00:00.000Z',
      repairRequestApi,
      workOrderApi: null,
      onRepairChanged,
      updateRepairFn,
      onReleaseSkipped,
    })

    expect(updateRepairFn).toHaveBeenCalled()
    // No absolute write to clobber the concurrent edit.
    expect(repairRequestApi.update).not.toHaveBeenCalled()
    expect(onRepairChanged).not.toHaveBeenCalled()
    expect(result).toBeNull()
    expect(warnSpy).toHaveBeenCalled()
    // The caller learns why the release was skipped so it can warn the user.
    expect(onReleaseSkipped).toHaveBeenCalledTimes(1)
    expect(onReleaseSkipped).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'RECORD_CONFLICT', source: sourceRepair })
    )
    warnSpy.mockRestore()
  })

  it('releaseSourceRepair: skips the release when the live repair was finished by another device', async () => {
    // The snapshot still says APPROVED (a repair transfer is planned), but the
    // live row shows another device completed the repair in the meantime. The
    // release must never reopen it by writing IN_PROGRESS against the fresh version.
    const sourceRepair = { id: 90, request_no: 'RR202611-090', status: 'APPROVED', technician_name: 'ช่างX, ช่างY' }
    const liveRepair = { ...sourceRepair, status: 'COMPLETED', technician_name: 'ช่างX, ช่างY', updated_at: 'R1' }
    const repairRequestApi = {
      get: vi.fn().mockResolvedValue(liveRepair),
      update: vi.fn(),
    }
    const updateRepairFn = vi.fn()
    const onRepairChanged = vi.fn()
    const onReleaseSkipped = vi.fn()

    const result = await releaseSourceRepair({
      sourceRepair,
      pulledTechs: ['ช่างX'],
      nowIso: '2026-12-11T10:00:00.000Z',
      repairRequestApi,
      workOrderApi: null,
      onRepairChanged,
      updateRepairFn,
      onReleaseSkipped,
    })

    expect(repairRequestApi.get).toHaveBeenCalledWith(90)
    // No patch is computed or written against the finished request.
    expect(updateRepairFn).not.toHaveBeenCalled()
    expect(repairRequestApi.update).not.toHaveBeenCalled()
    expect(onRepairChanged).not.toHaveBeenCalled()
    // A finished live row is an accepted-risk skip (B6), not a conflict warning.
    expect(onReleaseSkipped).not.toHaveBeenCalled()
    // null tells the caller the release was skipped (same contract as the conflict path).
    expect(result).toBeNull()
  })
})

// BUG-004: the payload builder gated duration recomputation on "the sync patch
// wrote a key", which is always true for a completed row with a DateStart, and
// on "no WorkingHoursDecimal", which is always true for a legacy row. A
// comment-only save therefore rewrote the stored historical Duration.
describe('BUG-004: a comment-only edit of a legacy completed row keeps its duration', () => {
  const user = { username: 'admin', full_name: 'Admin' }

  // Seed-like legacy row (migrations/0002_seed_data.sql, JOB-20260826-0001):
  // the completion lives in the legacy columns only — `Duration` with no
  // `WorkingHoursDecimal`, second-precision ISO instants, Thai technician.
  const legacyCompletedJob = () => ({
    id: '8c1929a3-7f46-4506-a5f4-c1520dfcb8cc',
    WO_ID: 'JOB-20260826-0001',
    Job_ID: 'JOB-20260826-0001',
    MC: 'DA-305M',
    KI: '260874',
    Status: 'COMPLETED',
    _prevStatus: 'COMPLETED',
    statusTouched: false,
    Comment: 'Design เดิม ขึ้นด้ายตัดผ้าเทส',
    Technicians: 'ช.หนึ่ง',
    DateStart: '2026-08-26T09:04:19.869+00:00',
    StartDate: '2026-08-26',
    StartTime: '16:04:19',
    StartTimestamp: '2026-08-26T09:04:19.869+00:00',
    DateEnd: '2026-08-27T06:37:00+00:00',
    EndDate: '2026-08-27',
    EndTime: '13:37:00',
    EndTimestamp: '2026-08-27T06:37:00+00:00',
    Duration: 21.53,
    WorkingDurationText: '21.53 ชม.',
  })

  it('keeps Duration and the duration text on a comment-only edit', () => {
    const p = buildEditJobPayload(
      { ...legacyCompletedJob(), Comment: 'อัปเดตหมายเหตุ' },
      ['ช.หนึ่ง'],
      user
    )

    expect(p.Duration).toBe(21.53)
    expect(p.WorkingDurationText).toBe('21.53 ชม.')
    // No recomputed net-hours may be written over the legacy column-only value.
    expect(p.WorkingHoursDecimal).toBeUndefined()
    expect(p.Comment).toBe('อัปเดตหมายเหตุ')
  })

  it('still recomputes when the end instant actually changes', () => {
    // The modal writes only the date input on a date edit; EndTimestamp/DateEnd
    // keep the old instant and syncEditedDateFields rebuilds them for the new day.
    const p = buildEditJobPayload(
      { ...legacyCompletedJob(), EndDate: '2026-09-02' },
      ['ช.หนึ่ง'],
      user
    )

    expect(p.Duration).not.toBe(21.53)
    expect(typeof p.WorkingHoursDecimal).toBe('number')
    expect(p.WorkingHoursDecimal).toBeGreaterThan(21.53)
  })

  it('still stamps the duration fields when the row transitions to COMPLETED', () => {
    const p = buildEditJobPayload(
      { ...legacyCompletedJob(), _prevStatus: 'IN_PROGRESS', Status: 'COMPLETED' },
      ['ช.หนึ่ง'],
      user
    )

    expect(typeof p.Duration).toBe('number')
    expect(typeof p.WorkingHoursDecimal).toBe('number')
    expect(p.WorkingDurationText).toBeTruthy()
  })

  it('derives a missing EndTime from the stored end instant instead of restamping it', () => {
    const p = buildEditJobPayload({ ...legacyCompletedJob(), EndTime: '' }, ['ช.หนึ่ง'], user)

    expect(toTimeInputValue(p.EndTime)).toBe('13:37')
    // The completion instant must not move to the modal default (17:00).
    expect(Date.parse(p.EndTimestamp)).toBe(Date.parse('2026-08-27T06:37:00+00:00'))
    expect(p.Duration).toBe(21.53)
  })
})

// BUG-009: the payload carries the modal-open technician list, so a technician
// assigned by another device while the modal was open was erased by any save.
describe('BUG-009: the edit save keeps technicians assigned by another device', () => {
  const payloadWithTechs = (techs, over = {}) => ({
    Status: 'IN_PROGRESS',
    Technicians: techs.join(', '),
    Tech: techs.join(', '),
    StatusHistory: [],
    ...over,
  })

  it('keeps the live list when the modal list was not touched', () => {
    const merged = mergeLiveStatusFields(
      payloadWithTechs(['A']),
      { Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS', statusTouched: false, Technicians: 'A', Tech: 'A' },
      { Status: 'IN_PROGRESS', Technicians: 'A, B', Tech: 'A, B' }
    )

    expect(merged.Technicians).toBe('A, B')
    expect(merged.Tech).toBe('A, B')
  })

  it('applies only the technician the user added on top of the live list', () => {
    const merged = mergeLiveStatusFields(
      payloadWithTechs(['A', 'C']),
      { Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS', Technicians: 'A', Tech: 'A' },
      { Status: 'IN_PROGRESS', Technicians: 'A, B', Tech: 'A, B' }
    )

    expect(merged.Technicians).toBe('A, B, C')
    expect(merged.Tech).toBe('A, B, C')
  })

  it('removes only the technician the user unticked, keeping live names', () => {
    const merged = mergeLiveStatusFields(
      payloadWithTechs([], { Status: 'WAITING_PARTS' }),
      { Status: 'WAITING_PARTS', _prevStatus: 'WAITING_PARTS', Technicians: 'A', Tech: 'A' },
      { Status: 'WAITING_PARTS', Technicians: 'A, B', Tech: 'A, B' }
    )

    expect(merged.Technicians).toBe('B')
    expect(merged.Tech).toBe('B')
  })

  it('saveEditJob: an untouched modal list saves the live technicians', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = {
      id: 'wo-tech-live', Job_ID: 'JOB-TECH-LIVE', Status: 'IN_PROGRESS',
      _prevStatus: 'IN_PROGRESS', statusTouched: false,
      Comment: 'ซ่อมมอเตอร์', Technicians: 'A',
    }
    // Another device assigned B while the modal was open; the CAS re-read is at U1.
    const liveJob = { ...editJob, updated_at: 'U1', Technicians: 'A, B', Tech: 'A, B' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['A'], user: { username: 'admin', full_name: 'Admin' }, saveJob,
      setEditSubmitting: vi.fn(), setEditModalOpen: vi.fn(), setEditJob: vi.fn(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ Technicians: 'A, B', Tech: 'A, B' })
    expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
  })
})

// BUG-021: a legacy/Thai live status was compared raw against the canonical
// snapshot status, so an unchanged row looked like a concurrent transition and
// the technician status flip was dropped.
describe('BUG-021: legacy/Thai live status is not a concurrent change', () => {
  it('keeps the WAITING_TECH flip when the live row only differs by its legacy spelling', () => {
    const merged = mergeLiveStatusFields(
      {
        Status: 'WAITING_TECH', Technicians: '', Tech: '',
        StatusHistory: [{ status: 'WAITING_TECH', start_at: 'S2', end_at: null }],
      },
      { Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS', statusTouched: false, Technicians: 'A', Tech: 'A' },
      { Status: 'กำลังทำ', Technicians: 'A', Tech: 'A' }
    )

    expect(merged.Status).toBe('WAITING_TECH')
    expect(merged.Technicians).toBe('')
  })

  it('resolves IN_PROGRESS instead of saving WAITING_TECH with a technician', () => {
    const merged = mergeLiveStatusFields(
      {
        Status: 'IN_PROGRESS', Technicians: 'C', Tech: 'C',
        StatusHistory: [{ status: 'IN_PROGRESS', start_at: 'S2', end_at: null }],
      },
      { Status: 'WAITING_TECH', _prevStatus: 'WAITING_TECH', statusTouched: false, Technicians: '', Tech: '' },
      { Status: 'รอช่าง', Technicians: '', Tech: '' }
    )

    expect(merged.Status).toBe('IN_PROGRESS')
    expect(merged.Technicians).toBe('C')
  })

  it('still adopts a genuine live completion, in canonical form', () => {
    const merged = mergeLiveStatusFields(
      {
        Status: 'IN_PROGRESS', Technicians: 'A', Tech: 'A',
        StatusHistory: [{ status: 'IN_PROGRESS', start_at: 'S1', end_at: null }],
      },
      { Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS', statusTouched: false, Technicians: 'A', Tech: 'A' },
      {
        Status: 'เสร็จสิ้น', Technicians: 'A', Tech: 'A', CompletedBy: 'admin',
        StatusHistory: [
          { status: 'IN_PROGRESS', start_at: 'S1', end_at: 'S2' },
          { status: 'COMPLETED', start_at: 'S2', end_at: 'S2' },
        ],
      }
    )

    expect(merged.Status).toBe('COMPLETED')
    expect(merged.CompletedBy).toBe('admin')
  })
})

// BUG-014: a failed rollback of a released source was console-only, so the
// technician could end up on neither record with only a generic error toast.
describe('BUG-014: edit-with-transfer rollback failures are surfaced', () => {
  const user = { username: 'admin', full_name: 'Admin' }
  const conflict = () => Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'RECORD_CONFLICT' })
  const handlers = () => ({
    setEditSubmitting: vi.fn(), setEditModalOpen: vi.fn(), setEditJob: vi.fn(),
  })

  it('warns naming the source work order whose rollback failed', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const sourceWo = { id: 'wo-src-fail', Job_ID: 'JOB-SRC-FAIL', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'A' }
    const targetWo = { id: 'wo-dst-fail', Job_ID: 'JOB-DST-FAIL', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    let call = 0
    const saveJob = vi.fn().mockImplementation(async () => {
      call += 1
      if (call === 1) return { updated_at: 'S1' }              // source release
      if (call === 2) throw new Error('target save failed')    // target edit
      throw new Error('rollback down')                         // rollback
    })
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) => (id === 'wo-src-fail'
        ? { ...sourceWo, updated_at: 'S0' }
        : { ...targetWo, updated_at: 'U1' })),
    }
    const ui = handlers()

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS' },
      editTechs: ['A'],
      user,
      saveJob,
      ...ui,
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [], toast, editSubmitting: false,
      techAvailabilityMap: {
        A: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src-fail', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(toast.error).toHaveBeenCalledWith('ไม่สามารถแก้ไขใบสั่งงานได้', expect.stringContaining('target save failed'))
    expect(toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานต้นทางไม่สำเร็จ',
      expect.stringContaining('JOB-SRC-FAIL')
    )
    // A rollback failure must not abort or fake a success.
    expect(toast.success).not.toHaveBeenCalled()
    expect(ui.setEditModalOpen).not.toHaveBeenCalled()
    warnSpy.mockRestore()
  })

  it('does not warn when every rollback succeeded', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const sourceWo = { id: 'wo-src-ok', Job_ID: 'JOB-SRC-OK', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'A' }
    const targetWo = { id: 'wo-dst-ok', Job_ID: 'JOB-DST-OK', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    let call = 0
    const saveJob = vi.fn().mockImplementation(async () => {
      call += 1
      if (call === 1) return { updated_at: 'S1' }            // source release
      if (call === 2) throw new Error('target save failed')  // target edit
      return {}                                              // rollback
    })
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) => (id === 'wo-src-ok'
        ? { ...sourceWo, updated_at: 'S0' }
        : { ...targetWo, updated_at: 'U1' })),
    }

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS' },
      editTechs: ['A'],
      user,
      saveJob,
      ...handlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [], toast, editSubmitting: false,
      techAvailabilityMap: {
        A: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src-ok', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(toast.error).toHaveBeenCalled()
    expect(toast.warning).not.toHaveBeenCalled()
    warnSpy.mockRestore()
  })

  it('does not notify the repair list for a rollback write that failed', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    // Snapshot sees X, Y; the live repair gained Z while the modal was open.
    const sourceRepair = { id: 88, request_no: 'RR202611-088', status: 'IN_PROGRESS', technician_name: 'X, Y' }
    const liveRepair = { ...sourceRepair, technician_name: 'X, Y, Z', updated_at: 'R0' }
    const targetWo = { id: 'wo-dst-rb-fail', Job_ID: 'JOB-DST-RB-FAIL', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }

    const saveJob = vi.fn().mockRejectedValue(conflict()) // main edit save loses the race
    const updateRepairFn = vi.fn()
      .mockResolvedValueOnce({ data: { ...liveRepair, updated_at: 'R1' } }) // release
      .mockRejectedValueOnce(new Error('rollback down'))                    // rollback
    const syncRepairWoFn = vi.fn().mockResolvedValue({ action: 'none' })
    const onRepairChanged = vi.fn()
    const repairRequestApi = { get: vi.fn().mockResolvedValue(liveRepair) }
    const workOrderApi = { get: vi.fn().mockResolvedValue({ ...targetWo, updated_at: 'U1' }) }

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS' },
      editTechs: ['X'],
      user,
      saveJob,
      ...handlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [], toast, editSubmitting: false,
      techAvailabilityMap: {
        X: { isBusy: true, source: 'REPAIR', jobId: 88, jobRecord: sourceRepair },
      },
      allJobs: [targetWo],
      repairRequests: [sourceRepair],
      workOrderApi,
      repairRequestApi,
      updateRepairFn,
      syncRepairWoFn,
      onRepairChanged,
    })

    // Release (call 0) then rollback (call 1).
    expect(updateRepairFn).toHaveBeenCalledTimes(2)
    // Only the successful release notified; the failed rollback must not.
    expect(onRepairChanged).toHaveBeenCalledTimes(1)
    expect(onRepairChanged).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'update',
        record: expect.objectContaining({ id: 88, technician_name: 'Y, Z' }),
      })
    )
    expect(toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานต้นทางไม่สำเร็จ',
      expect.stringContaining('RR202611-088')
    )
    expect(toast.error).toHaveBeenCalledWith('ไม่สามารถแก้ไขใบสั่งงานได้', expect.any(String))
    warnSpy.mockRestore()
  })

  it('does not report a throwing repair-list callback as a failed rollback write', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const sourceRepair = { id: 88, request_no: 'RR202611-088', status: 'IN_PROGRESS', technician_name: 'X' }
    const liveRepair = { ...sourceRepair, updated_at: 'R0' }
    const targetWo = { id: 'wo-dst-rb-notify', Job_ID: 'JOB-DST-RB-NOTIFY', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }

    const saveJob = vi.fn().mockRejectedValue(new Error('target save failed'))
    const updateRepairFn = vi.fn()
      .mockResolvedValueOnce({ data: { ...liveRepair, updated_at: 'R1' } }) // release
      .mockResolvedValueOnce({ data: { ...liveRepair, updated_at: 'R2' } }) // rollback
    const syncRepairWoFn = vi.fn().mockResolvedValue({ action: 'none' })
    // The first notification (release) succeeds; the rollback notification throws.
    const onRepairChanged = vi.fn()
      .mockImplementationOnce(() => {})
      .mockImplementation(() => { throw new Error('ui callback boom') })
    const repairRequestApi = { get: vi.fn().mockResolvedValue(liveRepair) }
    const workOrderApi = { get: vi.fn().mockResolvedValue({ ...targetWo, updated_at: 'U1' }) }
    const ui = handlers()

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS' },
      editTechs: ['X'],
      user,
      saveJob,
      ...ui,
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [], toast, editSubmitting: false,
      techAvailabilityMap: {
        X: { isBusy: true, source: 'REPAIR', jobId: 88, jobRecord: sourceRepair },
      },
      allJobs: [targetWo],
      repairRequests: [sourceRepair],
      workOrderApi,
      repairRequestApi,
      updateRepairFn,
      syncRepairWoFn,
      onRepairChanged,
    })

    // The rollback write itself succeeded (release + rollback) and notified twice;
    // the callback's throw must not be misreported as a failed restore.
    expect(updateRepairFn).toHaveBeenCalledTimes(2)
    expect(onRepairChanged).toHaveBeenCalledTimes(2)
    expect(toast.warning).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('ไม่สามารถแก้ไขใบสั่งงานได้', 'target save failed')
    expect(ui.setEditSubmitting).toHaveBeenLastCalledWith(false)
    warnSpy.mockRestore()
  })

  it('names an unidentified source as ไม่ทราบรหัส in the rollback warning', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    // A source record without any identity column still owns the technician; the
    // rollback label must not render as an empty name.
    const sourceWo = { MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'A' }
    const targetWo = { id: 'wo-dst-nolabel', Job_ID: 'JOB-DST-NOLABEL', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    let call = 0
    const saveJob = vi.fn().mockImplementation(() => {
      call += 1
      if (call === 1) return Promise.resolve({ updated_at: 'S1' })        // source release
      if (call === 2) return Promise.reject(new Error('target save failed')) // target edit
      return Promise.reject(new Error('rollback down'))                   // rollback
    })
    const workOrderApi = { get: vi.fn().mockResolvedValue({ ...targetWo, updated_at: 'U1' }) }

    await saveEditJob({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS' },
      editTechs: ['A'],
      user,
      saveJob,
      ...handlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
      cylinders: [], toast, editSubmitting: false,
      techAvailabilityMap: {
        A: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'unresolved-src', jobRecord: sourceWo },
      },
      allJobs: [targetWo],
      workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานต้นทางไม่สำเร็จ',
      expect.stringContaining('ไม่ทราบรหัส')
    )
    warnSpy.mockRestore()
  })
})

describe('BUG-005: reopening a cancelled row clears its completion output', () => {
  const user = { username: 'admin', full_name: 'Admin' }

  it('clears every completion field when CANCELLED -> IN_PROGRESS', () => {
    const p = buildEditJobPayload(
      {
        Job_ID: 'JOB-CAN-EDIT',
        _prevStatus: 'CANCELLED',
        Status: 'IN_PROGRESS',
        EndDate: '2026-11-10',
        EndTime: '17:00:00',
        EndTimestamp: '2026-11-10T10:00:00.000Z',
        DateEnd: '2026-11-10T10:00:00.000Z',
        WorkingDurationText: '3 วัน',
        WorkingHoursDecimal: 36,
        Duration: 36,
        GrossDurationHours: 40,
        GrossDurationText: '5 วัน',
        OffShiftDurationHours: 2,
        OffShiftDurationText: '2 ชม.',
        SundayDurationHours: 0,
        SundayDurationText: '0 ชม.',
        LostDurationHours: 2,
        LostDurationText: '2 ชม.',
        CompletedBy: 'ช่างเอ',
      },
      ['ช่างเอ'],
      user
    )

    expect(p.Status).toBe('IN_PROGRESS')
    for (const [key, cleared] of Object.entries(REOPEN_CLEAR_FIELDS)) {
      expect(p[key]).toEqual(cleared)
    }
    for (const key of ['GrossDurationText', 'OffShiftDurationText', 'SundayDurationText', 'LostDurationText']) {
      expect(p[key]).toBe('')
    }
  })

  it('leaves a normal active edit untouched', () => {
    const p = buildEditJobPayload(
      { Job_ID: 'JOB-ACTIVE-EDIT', _prevStatus: 'IN_PROGRESS', Status: 'IN_PROGRESS', Comment: 'ซ่อมต่อ' },
      ['ช่างเอ'],
      user
    )

    expect(p.Status).toBe('IN_PROGRESS')
    expect(p.EndTimestamp).toBeUndefined()
    expect(p.CompletedBy).toBeUndefined()
    expect(p.Duration).toBeUndefined()
  })
})

// BUG-023: saving an edit for a row another device deleted must abort with the
// deleted-row message instead of writing the modal snapshot back (a ghost row)
// or surfacing the raw missing-row error.
describe('BUG-023: editing a deleted work order', () => {
  const user = { username: 'admin', full_name: 'Admin' }
  const missingRow = () => Object.assign(
    new Error('JSON object requested, multiple (or no) rows returned'),
    { code: 'PGRST116' }
  )
  const baseHandlers = () => ({
    setEditSubmitting: vi.fn(),
    setEditModalOpen: vi.fn(),
    setEditJob: vi.fn(),
  })

  it('aborts without saving and warns when the live read reports the row deleted', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const handlers = baseHandlers()
    const saveJob = vi.fn()
    const editJob = {
      id: 'wo-deleted-edit',
      Job_ID: 'JOB-DELETED-EDIT',
      Status: 'IN_PROGRESS',
      Comment: 'ซ่อมมอเตอร์',
      Technicians: 'ช่างเอ',
      _prevStatus: 'IN_PROGRESS',
    }
    const workOrderApi = { get: vi.fn().mockRejectedValue(missingRow()) }

    await saveEditJob({
      editJob, editTechs: ['ช่างเอ'], user, saveJob, ...handlers,
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith(
      'ใบสั่งงานถูกลบไปแล้ว',
      expect.stringContaining('ถูกลบ')
    )
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    // The stale modal is closed so the user works from the refreshed list.
    expect(handlers.setEditModalOpen).toHaveBeenCalledWith(false)
    expect(handlers.setEditJob).toHaveBeenCalledWith(null)
    expect(handlers.setEditSubmitting).toHaveBeenLastCalledWith(false)
  })

  it('treats a missing-row save failure as deleted instead of the generic error', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const handlers = baseHandlers()
    const saveJob = vi.fn().mockRejectedValue(missingRow())
    const editJob = {
      id: 'wo-deleted-race',
      Job_ID: 'JOB-DELETED-RACE',
      Status: 'IN_PROGRESS',
      Comment: 'ซ่อมมอเตอร์',
      Technicians: 'ช่างเอ',
      _prevStatus: 'IN_PROGRESS',
    }
    // The row existed at the live read and was deleted before the write landed.
    const workOrderApi = {
      get: vi.fn().mockResolvedValue({ ...editJob, updated_at: 'U1' }),
    }

    await saveEditJob({
      editJob, editTechs: ['ช่างเอ'], user, saveJob, ...handlers,
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(toast.warning).toHaveBeenCalledWith(
      'ใบสั่งงานถูกลบไปแล้ว',
      expect.stringContaining('ถูกลบ')
    )
    expect(toast.error).not.toHaveBeenCalled()
    expect(handlers.setEditModalOpen).toHaveBeenCalledWith(false)
  })
})

describe('BUG-053: transport 404 keeps the edit modal open and surfaces the error', () => {
  const user = { username: 'admin', full_name: 'Admin' }

  it('does not treat a plain "404 Not Found" transport failure as a deleted row', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const handlers = {
      setEditSubmitting: vi.fn(),
      setEditModalOpen: vi.fn(),
      setEditJob: vi.fn(),
    }
    const editJob = {
      id: 'wo-transport-404',
      Job_ID: 'JOB-TRANSPORT-404',
      Status: 'IN_PROGRESS',
      Comment: 'ซ่อมมอเตอร์',
      Technicians: 'ช่างเอ',
      _prevStatus: 'IN_PROGRESS',
    }
    const transport404 = Object.assign(new Error('404 Not Found'), { status: 404 })
    const workOrderApi = { get: vi.fn().mockRejectedValue(transport404) }
    const saveJob = vi.fn().mockRejectedValue(new Error('404 Not Found'))

    await saveEditJob({
      editJob, editTechs: ['ช่างเอ'], user, saveJob, ...handlers,
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith('ไม่สามารถแก้ไขใบสั่งงานได้', '404 Not Found')
    expect(toast.warning).not.toHaveBeenCalledWith(
      'ใบสั่งงานถูกลบไปแล้ว',
      expect.anything()
    )
    expect(handlers.setEditModalOpen).not.toHaveBeenCalledWith(false)
    expect(handlers.setEditJob).not.toHaveBeenCalledWith(null)
    expect(handlers.setEditSubmitting).toHaveBeenLastCalledWith(false)
  })
})

// BUG-043: a stale edit opened on COMPLETED must not copy completion metrics
// back onto a row another device cancelled.
describe('BUG-043: stale completed edit onto a cancelled row', () => {
  const user = { username: 'admin', full_name: 'Admin' }
  const handlers = () => ({
    setEditSubmitting: vi.fn(),
    setEditModalOpen: vi.fn(),
    setEditJob: vi.fn(),
  })

  it('saves CANCELLED with no completion/duration fields or meta on a comment-only save', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = {
      id: 'wo-edit-cancel', Job_ID: 'JOB-EDIT-CANCEL', Status: 'COMPLETED', _prevStatus: 'COMPLETED',
      statusTouched: false, Comment: 'ปิดงานเดิม', Technicians: 'ช่างเอ', updated_at: 'STALE',
      CompletedBy: 'ช่างเก่า', WorkingDurationText: '3 วัน', WorkingHoursDecimal: 24,
      Duration: 24, GrossDurationHours: 26, GrossDurationText: '3 วัน 2 ชม.',
      OffShiftDurationHours: 1, OffShiftDurationText: '1 ชม.',
      SundayDurationHours: 2, SundayDurationText: '2 ชม.',
      LostDurationHours: 3, LostDurationText: '3 ชม.',
      EndDate: '2026-12-10', EndTime: '17:00', EndTimestamp: '2026-12-10T10:00:00.000Z',
      DateEnd: '2026-12-10T10:00:00.000Z',
    }
    const liveJob = {
      id: 'wo-edit-cancel', Job_ID: 'JOB-EDIT-CANCEL', Status: 'CANCELLED',
      Comment: 'ปิดงานเดิม', Technicians: 'ช่างเอ', updated_at: 'U2',
      CancellationReason: 'ลูกค้ายกเลิกแผนผลิต',
      StatusHistory: [
        { status: 'IN_PROGRESS', start_at: 'S1', end_at: 'S2' },
        { status: 'COMPLETED', start_at: 'S2', end_at: 'S2' },
        { status: 'CANCELLED', start_at: 'S3', end_at: 'S3' },
      ],
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างเอ'], user, saveJob, ...handlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    expect(saved.Status).toBe('CANCELLED')
    expect(saved.CancellationReason).toBe('ลูกค้ายกเลิกแผนผลิต')
    for (const [key, cleared] of Object.entries(REOPEN_CLEAR_FIELDS)) {
      expect(saved[key]).toEqual(cleared)
    }
    const meta = parseWoMeta(encodeWorkOrderForDb(saved)) || {}
    expect(meta.cancellation_reason).toBe('ลูกค้ายกเลิกแผนผลิต')
    expect(meta.completed_by).toBeUndefined()
    expect(meta.working_duration_text).toBeUndefined()
    expect(meta.working_hours_decimal).toBeUndefined()
    expect(meta.gross_hours).toBeUndefined()
    expect(meta.off_shift_hours).toBeUndefined()
    expect(meta.sunday_hours).toBeUndefined()
    expect(meta.lost_hours).toBeUndefined()
    expect(toast.success).toHaveBeenCalled()
  })
})

// BUG-044: the edit save must use the shared availability warning with a fresh
// map (and honor the unknown-repair-list state).
describe('BUG-044: edit save availability guard', () => {
  const user = { username: 'admin', full_name: 'Admin' }
  const handlers = () => ({
    setEditSubmitting: vi.fn(),
    setEditModalOpen: vi.fn(),
    setEditJob: vi.fn(),
  })
  const baseEdit = () => ({
    id: 'wo-edit-044', Job_ID: 'JOB-EDIT-044', Status: 'IN_PROGRESS',
    _prevStatus: 'IN_PROGRESS', Comment: 'ซ่อมมอเตอร์', Technicians: '',
  })

  it('blocks a newly added technician when the repair list is unknown', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = baseEdit()
    const liveJob = { ...editJob, updated_at: 'U1' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างเอ'], user, saveJob, ...handlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
      allJobs: [editJob], repairRequests: [], repairsLoaded: true, repairsError: 'network down',
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith('โหลดข้อมูลงานซ่อมไม่ครบ', 'ยังโหลดข้อมูลงานซ่อมไม่ครบ กรุณาลองใหม่')
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('blocks a newly added technician busy elsewhere using the fresh availability map', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = baseEdit()
    const liveJob = { ...editJob, updated_at: 'U1' }
    const busyJob = {
      id: 'wo-busy-044', Job_ID: 'JOB-BUSY-044', Status: 'IN_PROGRESS',
      Technicians: 'ช่างเอ', MC: 'MC-99',
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างเอ'], user, saveJob, ...handlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
      allJobs: [editJob, busyJob], repairRequests: [], repairsLoaded: true,
      // Render-time map may be stale/empty; the fresh map must still find it.
      techAvailabilityMap: {},
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('MC-99'))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('saves when the repair list is known and the newly added technician is free', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const editJob = baseEdit()
    const liveJob = { ...editJob, updated_at: 'U1' }
    const otherJob = {
      id: 'wo-other-044', Job_ID: 'JOB-OTHER-044', Status: 'IN_PROGRESS',
      Technicians: 'ช่างบี', MC: 'MC-01',
    }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างเอ'], user, saveJob, ...handlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
      allJobs: [editJob, otherJob], repairRequests: [], repairsLoaded: true,
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ Status: 'IN_PROGRESS', Technicians: 'ช่างเอ' })
    expect(toast.warning).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalled()
  })
})

// BUG-047: resolveMergedTechnicianStatus flips WAITING_TECH -> IN_PROGRESS but
// used to leave the open WAITING_TECH timeline segment unclosed.
describe('BUG-047: technician status flip closes the open history segment', () => {
  it('closes WAITING_TECH and appends IN_PROGRESS with the same timestamp', () => {
    const merged = mergeLiveStatusFields(
      {
        Status: 'WAITING_TECH', Technicians: '', Tech: '',
        StatusHistory: [{ status: 'WAITING_TECH', start_at: '2026-12-14T01:00:00.000Z', end_at: null }],
      },
      { _prevStatus: 'IN_PROGRESS', Technicians: 'A', Tech: 'A' },
      {
        Status: 'IN_PROGRESS', Technicians: 'A, B', Tech: 'A, B',
        StatusHistory: [{ status: 'IN_PROGRESS', start_at: '2026-12-14T00:00:00.000Z', end_at: null }],
      }
    )

    expect(merged.Status).toBe('IN_PROGRESS')
    expect(merged.Technicians).toBe('B')
    const last = merged.StatusHistory[merged.StatusHistory.length - 1]
    expect(last.status).toBe('IN_PROGRESS')
    expect(last.end_at).toBeNull()
    const waiting = merged.StatusHistory.find((entry) => entry.status === 'WAITING_TECH')
    expect(waiting.end_at).toBeTruthy()
    expect(waiting.end_at).toBe(last.start_at)
  })
})

// BUG-048: edit save must refuse COMPLETED on a CANCELLED row.
describe('BUG-048: edit save cannot complete a cancelled row', () => {
  const user = { username: 'admin', full_name: 'Admin' }
  const handlers = () => ({
    setEditSubmitting: vi.fn(),
    setEditModalOpen: vi.fn(),
    setEditJob: vi.fn(),
  })

  it('warns with the reopen-first message and does not save', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    const saveJob = vi.fn().mockResolvedValue({})
    const liveJob = {
      id: 'wo-can-048', Job_ID: 'JOB-CAN-048', Status: 'CANCELLED',
      Comment: 'ยกเลิกแล้ว', Technicians: 'ช่างเอ', updated_at: 'U2',
    }
    const editJob = { ...liveJob, Status: 'COMPLETED', _prevStatus: 'CANCELLED', statusTouched: true }
    const workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }

    await saveEditJob({
      editJob, editTechs: ['ช่างเอ'], user, saveJob, ...handlers(),
      technicians: [], systemUsers: [], notifyFn: vi.fn().mockResolvedValue({}),
      cylinders: [], toast, editSubmitting: false, workOrderApi,
    })

    expect(saveJob).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith('ไม่สามารถจบงานได้', 'ต้อง reopen เป็นสถานะ active ก่อนจึงจะจบงานได้.')
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe('BUG-081 v2: technician lock wiring for edit save', () => {
  const user = { username: 'admin', full_name: 'Admin' }
  const handlers = () => ({
    setEditSubmitting: vi.fn(),
    setEditModalOpen: vi.fn(),
    setEditJob: vi.fn(),
  })
  const baseDeps = (over = {}) => ({
    user,
    ...handlers(),
    technicians: [],
    systemUsers: [],
    notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
    cylinders: [],
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
    editSubmitting: false,
    allJobs: [],
    repairRequests: [],
    repairsLoaded: true,
    ...over,
  })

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

  it('releases the transferred source before claiming the target, then saves and commits', async () => {
    const sourceWo = { id: 'wo-src', Job_ID: 'JOB-SRC', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const targetWo = { id: 'wo-dst', Job_ID: 'JOB-DST', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) =>
        id === 'wo-src' ? { ...sourceWo, updated_at: 'S1' } : { ...targetWo, updated_at: 'U1' }
      ),
    }

    await saveEditJob({
      ...baseDeps({
        editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS' },
        editTechs: ['ช่างA'],
        saveJob,
        techAvailabilityMap: {
          ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src', jobRecord: sourceWo },
        },
        allJobs: [sourceWo, targetWo],
        workOrderApi,
      }),
    })

    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(1)
    expect(claimTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({
        holderType: 'WORK_ORDER',
        holderId: 'wo-dst',
        holderAliases: expect.arrayContaining(['wo-dst', 'JOB-DST']),
        techs: ['ช่างA'],
      })
    )
    // Source save -> source terminal release -> target claim -> target save -> commit.
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-src', leaseId: null, techs: ['ช่างA'] })
    )
    expect(saveJob.mock.invocationCallOrder[0]).toBeLessThan(releaseTechnicianLocks.mock.invocationCallOrder[0])
    expect(releaseTechnicianLocks.mock.invocationCallOrder[0]).toBeLessThan(claimTechnicianLocks.mock.invocationCallOrder[0])
    expect(claimTechnicianLocks.mock.invocationCallOrder[0]).toBeLessThan(saveJob.mock.invocationCallOrder[1])
    expect(saveJob.mock.invocationCallOrder[1]).toBeLessThan(commitTechnicianLocks.mock.invocationCallOrder[0])
    expect(commitTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-dst', leaseId: 'lease-test', techs: ['ช่างA'] })
    )
  })

  it('aborts and rolls back the source before claiming the target when the linked source RR sync fails', async () => {
    const sourceWo = {
      id: 'wo-src-rr',
      Job_ID: 'WO-RR202612-0401',
      MC: 'SA-301',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      Comment: JSON.stringify({
        synced_from_repair: true,
        req_id: 'rr-src',
        request_no: 'RR202612-0401',
      }),
    }
    const targetWo = { id: 'wo-dst', Job_ID: 'JOB-DST', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) =>
        id === 'wo-src-rr' ? { ...sourceWo, updated_at: 'S1' } : { ...targetWo, updated_at: 'U1' }
      ),
    }
    const syncSpy = vi.spyOn(repairModule, 'syncWorkOrderToRepairRequest').mockResolvedValue({
      action: 'failed',
      error: new Error('rr sync failed'),
    })
    const deps = baseDeps({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS' },
      editTechs: ['ช่างA'],
      saveJob,
      repairRequests: [
        { id: 'rr-src', request_no: 'RR202612-0401', status: 'IN_PROGRESS', technician_name: 'ช่างA' },
      ],
      techAvailabilityMap: {
        ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src-rr', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    try {
      await saveEditJob(deps)
    } finally {
      syncSpy.mockRestore()
    }

    expect(claimTechnicianLocks).not.toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-dst' })
    )
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-src-rr', Technicians: '' })
    expect(saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-src-rr', Technicians: 'ช่างA' })
    expect(deps.toast.error).toHaveBeenCalledWith('ไม่สามารถแก้ไขใบสั่งงานได้', 'rr sync failed')
    expect(deps.toast.success).not.toHaveBeenCalled()
  })

  it('aborts and rolls back the source repair before claiming the target when its linked WO sync fails', async () => {
    const targetWo = { id: 'wo-dst-syncfail', Job_ID: 'JOB-DST-SF', MC: 'SA-302', Status: 'WAITING_TECH', Technicians: '' }
    const sourceRepair = {
      id: 188,
      request_no: 'RR202611-188',
      machine_mc: 'SA-303',
      status: 'IN_PROGRESS',
      technician_name: 'ช่างB',
      updated_at: 'R1',
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const updateRepairFn = vi.fn().mockResolvedValue({
      data: { ...sourceRepair, status: 'WAITING_TECH', technician_name: '', updated_at: 'R2' },
    })
    const syncRepairWoFn = vi.fn().mockResolvedValue({
      action: 'failed',
      error: new Error('wo sync failed'),
    })
    const deps = baseDeps({
      editJob: { ...targetWo, Status: 'IN_PROGRESS', _prevStatus: 'WAITING_TECH' },
      editTechs: ['ช่างB'],
      saveJob,
      allJobs: [targetWo],
      repairRequests: [sourceRepair],
      updateRepairFn,
      syncRepairWoFn,
      workOrderApi: {
        get: vi.fn().mockResolvedValue({ ...targetWo, Status: 'WAITING_TECH', updated_at: 'T1' }),
      },
      techAvailabilityMap: {
        ช่างB: { isBusy: true, machineMc: 'SA-303', source: 'REPAIR', jobId: 188, jobRecord: sourceRepair },
      },
    })

    await saveEditJob(deps)

    expect(claimTechnicianLocks).not.toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-dst-syncfail' })
    )
    expect(saveJob.mock.calls.some(([payload]) => payload?.id === 'wo-dst-syncfail')).toBe(false)
    expect(updateRepairFn).toHaveBeenCalledTimes(2)
    expect(updateRepairFn.mock.calls[1][1]).toMatchObject({
      status: 'IN_PROGRESS',
      technician_name: 'ช่างB',
    })
    expect(deps.toast.error).toHaveBeenCalledWith('ไม่สามารถแก้ไขใบสั่งงานได้', 'wo sync failed')
    expect(deps.toast.success).not.toHaveBeenCalled()
  })

  it('busy target claim rolls back the released source and reclaims its lock', async () => {
    const sourceWo = { id: 'wo-src', Job_ID: 'JOB-SRC', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const targetWo = { id: 'wo-dst', Job_ID: 'JOB-DST', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    claimTechnicianLocks
      .mockResolvedValueOnce({
        ok: false,
        busy: true,
        code: 'TECH_BUSY',
        conflicts: [{ tech: 'ช่างA', holderId: 'wo-other', holderLabel: 'MC-99' }],
      })
      .mockResolvedValueOnce({ ok: true, leaseId: 'lease-source' })
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) =>
        id === 'wo-src' ? { ...sourceWo, updated_at: 'S1' } : { ...targetWo, updated_at: 'U1' }
      ),
    }
    const deps = baseDeps({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS' },
      editTechs: ['ช่างA'],
      saveJob,
      techAvailabilityMap: {
        ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    await saveEditJob(deps)

    // Target row is never saved; only the source release and its rollback.
    expect(saveJob).toHaveBeenCalledTimes(2)
    expect(saveJob.mock.calls[1][0]).toMatchObject({ id: 'wo-src', Technicians: 'ช่างA' })
    expect(saveJob.mock.calls.some(([payload]) => payload.id === 'wo-dst')).toBe(false)
    // Target claim failed, then the source lock was re-claimed and committed.
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(claimTechnicianLocks.mock.calls[1][0]).toMatchObject({
      holderType: 'WORK_ORDER',
      holderId: 'wo-src',
      techs: ['ช่างA'],
    })
    expect(commitTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-src', leaseId: 'lease-source', techs: ['ช่างA'] })
    )
    expect(deps.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('ช่างA'))
    expect(deps.toast.success).not.toHaveBeenCalled()
    expect(deps.setEditModalOpen).not.toHaveBeenCalled()
  })

  it('warns naming the technicians when the source lock reclaim fails', async () => {
    const sourceWo = { id: 'wo-src', Job_ID: 'JOB-SRC', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const targetWo = { id: 'wo-dst', Job_ID: 'JOB-DST', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    claimTechnicianLocks
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA', holderLabel: 'MC-99' }] })
      .mockResolvedValueOnce({ ok: false, busy: true, conflicts: [{ tech: 'ช่างA', holderLabel: 'MC-99' }] })
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) =>
        id === 'wo-src' ? { ...sourceWo, updated_at: 'S1' } : { ...targetWo, updated_at: 'U1' }
      ),
    }
    const deps = baseDeps({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS' },
      editTechs: ['ช่างA'],
      saveJob,
      techAvailabilityMap: {
        ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    await saveEditJob(deps)

    expect(deps.toast.warning).toHaveBeenCalledWith(
      'คืนช่างกลับงานต้นทางไม่สำเร็จ',
      expect.stringContaining('ช่างA')
    )
    expect(deps.toast.success).not.toHaveBeenCalled()
  })

  it('does not plan transfers, claim or release sources when the live merged target is finished', async () => {
    const sourceWo = { id: 'wo-src', Job_ID: 'JOB-SRC', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const targetWo = { id: 'wo-dst', Job_ID: 'JOB-DST', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const liveCompleted = { ...targetWo, Status: 'COMPLETED', updated_at: 'U2' }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = {
      get: vi.fn().mockResolvedValue(liveCompleted),
    }
    const deps = baseDeps({
      editJob: { ...targetWo, Comment: 'แก้ไข', _prevStatus: 'IN_PROGRESS', statusTouched: false },
      editTechs: ['ช่างA'],
      saveJob,
      techAvailabilityMap: {
        ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    await saveEditJob(deps)

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0]).toMatchObject({ id: 'wo-dst', Status: 'COMPLETED' })
    expect(claimTechnicianLocks).not.toHaveBeenCalled()
    expect(commitTechnicianLocks).not.toHaveBeenCalled()
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-dst', leaseId: null })
    )
    expect(saveJob.mock.invocationCallOrder[0]).toBeLessThan(releaseTechnicianLocks.mock.invocationCallOrder[0])
    expect(deps.toast.success).toHaveBeenCalled()
  })

  it('leaving IN_PROGRESS releases the target committed locks after the save', async () => {
    const targetWo = {
      id: 'wo-leave', Job_ID: 'JOB-LEAVE', Status: 'IN_PROGRESS', Technicians: 'ช่างA',
      Comment: 'งาน', updated_at: 'U1',
    }
    const saveJob = vi.fn().mockResolvedValue({})
    const workOrderApi = { get: vi.fn().mockResolvedValue(targetWo) }
    const deps = baseDeps({
      editJob: {
        ...targetWo, Status: 'WAITING_PARTS', _prevStatus: 'IN_PROGRESS', statusTouched: true,
      },
      editTechs: ['ช่างA'],
      saveJob,
      workOrderApi,
      allJobs: [targetWo],
    })

    await saveEditJob(deps)

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(claimTechnicianLocks).not.toHaveBeenCalled()
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-leave', leaseId: null })
    )
    expect(saveJob.mock.invocationCallOrder[0]).toBeLessThan(releaseTechnicianLocks.mock.invocationCallOrder[0])
    expect(deps.toast.success).toHaveBeenCalled()
  })

  it('a failed target save releases the lease, rolls back the source and reclaims its lock', async () => {
    const sourceWo = { id: 'wo-src', Job_ID: 'JOB-SRC', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const targetWo = { id: 'wo-dst', Job_ID: 'JOB-DST', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    claimTechnicianLocks
      .mockResolvedValueOnce({ ok: true, leaseId: 'lease-target' })
      .mockResolvedValueOnce({ ok: true, leaseId: 'lease-source' })
    const saveJob = vi.fn()
      .mockResolvedValueOnce({}) // source release
      .mockRejectedValueOnce(new Error('boom')) // target save fails
      .mockResolvedValueOnce({}) // source rollback
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) =>
        id === 'wo-src' ? { ...sourceWo, updated_at: 'S1' } : { ...targetWo, updated_at: 'U1' }
      ),
    }
    const deps = baseDeps({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS' },
      editTechs: ['ช่างA'],
      saveJob,
      techAvailabilityMap: {
        ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    await saveEditJob(deps)

    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-dst', leaseId: 'lease-target', techs: ['ช่างA'] })
    )
    // Source row restored and its lock re-claimed + committed.
    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[2][0]).toMatchObject({ id: 'wo-src', Technicians: 'ช่างA' })
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(claimTechnicianLocks.mock.calls[1][0]).toMatchObject({ holderId: 'wo-src', techs: ['ช่างA'] })
    expect(commitTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-src', leaseId: 'lease-source' })
    )
    expect(deps.toast.error).toHaveBeenCalledWith('ไม่สามารถแก้ไขใบสั่งงานได้', 'boom')
    expect(deps.toast.success).not.toHaveBeenCalled()
  })
})

describe('BUG-081 v2 review fixes: edit commit failures and final merged WAITING status', () => {
  const user = { username: 'admin', full_name: 'Admin' }
  const baseDeps = (over = {}) => ({
    user,
    setEditSubmitting: vi.fn(),
    setEditModalOpen: vi.fn(),
    setEditJob: vi.fn(),
    technicians: [],
    systemUsers: [],
    notifyFn: vi.fn().mockResolvedValue({ ok: true, sentCount: 0, recipientsText: '' }),
    cylinders: [],
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
    editSubmitting: false,
    allJobs: [],
    repairRequests: [],
    repairsLoaded: true,
    ...over,
  })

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

  it('commit leaseLost restores the target row, rolls back the source, reclaims its lock and skips success/PM/RR/close', async () => {
    commitTechnicianLocks.mockResolvedValueOnce({
      ok: false,
      leaseLost: true,
      conflicts: [{ tech: 'ช่างA', holderType: 'WORK_ORDER', holderId: 'wo-other', holderLabel: 'MC-99' }],
      error: 'LEASE_LOST',
    })
    const rrSpy = vi.spyOn(repairModule, 'syncWorkOrderToRepairRequest').mockResolvedValue({ action: 'none' })
    const pmSpy = vi.spyOn(pmModule, 'syncPMWorkOrderToMonthlySchedule').mockResolvedValue(null)
    const sourceWo = { id: 'wo-src', Job_ID: 'JOB-SRC', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const targetWo = {
      id: 'wo-dst', Job_ID: 'JOB-DST', WO_ID: 'WO-RR202612-0001', MC: 'SA-302',
      Status: 'IN_PROGRESS', Technicians: '', JobType: 'PM',
      Comment: '{"synced_from_repair":true,"request_no":"RR202612-0001","solution":"ย้ายช่าง"}',
    }
    const liveSource = { ...sourceWo, updated_at: 'S1' }
    const liveTarget = { ...targetWo, updated_at: 'U1' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'S-RELEASED' }) // 1: source release
      .mockResolvedValueOnce({ id: 'wo-dst', updated_at: 'SAVED-V' }) // 2: target save
      .mockResolvedValueOnce({ id: 'wo-dst', updated_at: 'RESTORED-V' }) // 3: target restore
      .mockResolvedValueOnce({ id: 'wo-src', updated_at: 'S-RESTORED' }) // 4: source rollback
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) => (id === 'wo-src' ? liveSource : liveTarget)),
    }
    const deps = baseDeps({
      editJob: { ...targetWo, _prevStatus: 'IN_PROGRESS', statusTouched: false },
      editTechs: ['ช่างA'],
      saveJob,
      techAvailabilityMap: {
        ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    try {
      await saveEditJob(deps)
    } finally {
      rrSpy.mockRestore()
      pmSpy.mockRestore()
    }

    expect(saveJob).toHaveBeenCalledTimes(4)
    // Target restored to the pre-edit live row via CAS on the saved version.
    expect(saveJob.mock.calls[2][0]).toMatchObject({ id: 'wo-dst', Technicians: '', updated_at: 'U1' })
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'SAVED-V' })
    // Released source rolled back and its lock re-claimed + committed.
    expect(saveJob.mock.calls[3][0]).toMatchObject({ id: 'wo-src', Technicians: 'ช่างA' })
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(claimTechnicianLocks.mock.calls[1][0]).toMatchObject({ holderId: 'wo-src', techs: ['ช่างA'] })
    expect(commitTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(commitTechnicianLocks.mock.calls[1][0]).toMatchObject({ holderId: 'wo-src', techs: ['ช่างA'] })
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-dst', leaseId: 'lease-test', techs: ['ช่างA'] })
    )
    expect(deps.toast.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(deps.toast.success).not.toHaveBeenCalled()
    expect(deps.setEditModalOpen).not.toHaveBeenCalled()
    expect(deps.setEditJob).not.toHaveBeenCalled()
    expect(deps.notifyFn).not.toHaveBeenCalled()
    expect(pmSpy).not.toHaveBeenCalled()
    expect(rrSpy).not.toHaveBeenCalled()
  })

  it('commit unavailable retries once, keeps the pending lease and skips success/PM/RR/close', async () => {
    commitTechnicianLocks.mockResolvedValue({ ok: false, unavailable: true, error: 'offline' })
    const rrSpy = vi.spyOn(repairModule, 'syncWorkOrderToRepairRequest').mockResolvedValue({ action: 'none' })
    const pmSpy = vi.spyOn(pmModule, 'syncPMWorkOrderToMonthlySchedule').mockResolvedValue(null)
    const targetWo = {
      id: 'wo-u1', Job_ID: 'JOB-U1', Status: 'IN_PROGRESS', Technicians: '', Comment: 'งาน', JobType: 'PM',
    }
    const liveTarget = { ...targetWo, updated_at: 'U1' }
    const saveJob = vi.fn().mockResolvedValue({ id: 'wo-u1', updated_at: 'SAVED-V' })
    const deps = baseDeps({
      editJob: { ...targetWo, _prevStatus: 'IN_PROGRESS', statusTouched: false },
      editTechs: ['ช่างA'],
      saveJob,
      workOrderApi: { get: vi.fn().mockResolvedValue(liveTarget) },
      allJobs: [targetWo],
    })

    try {
      await saveEditJob(deps)
    } finally {
      rrSpy.mockRestore()
      pmSpy.mockRestore()
    }

    expect(commitTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(releaseTechnicianLocks).not.toHaveBeenCalled()
    expect(deps.toast.success).not.toHaveBeenCalled()
    expect(deps.toast.error).toHaveBeenCalledWith(
      'ยืนยันการล็อกช่างไม่สำเร็จ',
      expect.stringContaining('ลองบันทึกอีกครั้ง')
    )
    expect(deps.setEditModalOpen).not.toHaveBeenCalled()
    expect(deps.notifyFn).not.toHaveBeenCalled()
    expect(pmSpy).not.toHaveBeenCalled()
    expect(rrSpy).not.toHaveBeenCalled()
  })

  it('a commit that succeeds on retry still completes the edit', async () => {
    commitTechnicianLocks
      .mockResolvedValueOnce({ ok: false, unavailable: true, error: 'offline' })
      .mockResolvedValueOnce({ ok: true, committed: ['ช่างA'] })
    const targetWo = { id: 'wo-u2', Job_ID: 'JOB-U2', Status: 'IN_PROGRESS', Technicians: '', Comment: 'งาน' }
    const liveTarget = { ...targetWo, updated_at: 'U1' }
    const saveJob = vi.fn().mockResolvedValue({ id: 'wo-u2', updated_at: 'SAVED-V' })
    const deps = baseDeps({
      editJob: { ...targetWo, _prevStatus: 'IN_PROGRESS', statusTouched: false },
      editTechs: ['ช่างA'],
      saveJob,
      workOrderApi: { get: vi.fn().mockResolvedValue(liveTarget) },
      allJobs: [targetWo],
    })

    await saveEditJob(deps)

    expect(commitTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(deps.toast.success).toHaveBeenCalled()
    expect(deps.setEditModalOpen).toHaveBeenCalledWith(false)
  })

  it('a final merged WAITING status blocks transfers and the save', async () => {
    const sourceWo = {
      id: 'wo-src', Job_ID: 'JOB-SRC', MC: 'MC-99', Status: 'IN_PROGRESS', Technicians: 'ช่างA',
    }
    const targetWo = {
      id: 'wo-w1', Job_ID: 'JOB-W1', Status: 'IN_PROGRESS', Technicians: 'ช่างB', Comment: 'งาน',
    }
    // Live row was paused while the modal was open; the status was not edited.
    const liveTarget = { ...targetWo, Status: 'WAITING_PARTS', updated_at: 'U2' }
    const saveJob = vi.fn().mockResolvedValue({})
    const deps = baseDeps({
      editJob: { ...targetWo, _prevStatus: 'IN_PROGRESS', statusTouched: false },
      editTechs: ['ช่างB', 'ช่างA'],
      saveJob,
      techAvailabilityMap: {
        ช่างA: { isBusy: true, machineMc: 'MC-99', source: 'WORK_ORDER', jobId: 'wo-src', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi: { get: vi.fn().mockResolvedValue(liveTarget) },
    })

    await saveEditJob(deps)

    expect(saveJob).not.toHaveBeenCalled()
    expect(claimTechnicianLocks).not.toHaveBeenCalled()
    expect(releaseTechnicianLocks).not.toHaveBeenCalled()
    expect(deps.toast.warning).toHaveBeenCalledWith('ช่างไม่ว่าง', expect.stringContaining('MC-99'))
    expect(deps.toast.success).not.toHaveBeenCalled()
  })

  it('leaseLost with a failed target restore leaves sources released and warns for manual correction', async () => {
    commitTechnicianLocks.mockResolvedValueOnce({
      ok: false,
      leaseLost: true,
      conflicts: [{ tech: 'ช่างA', holderType: 'WORK_ORDER', holderId: 'wo-other', holderLabel: 'MC-99' }],
      error: 'LEASE_LOST',
    })
    const rrSpy = vi.spyOn(repairModule, 'syncWorkOrderToRepairRequest').mockResolvedValue({ action: 'none' })
    const pmSpy = vi.spyOn(pmModule, 'syncPMWorkOrderToMonthlySchedule').mockResolvedValue(null)
    const sourceWo = { id: 'wo-src', Job_ID: 'JOB-SRC', MC: 'SA-301', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    const targetWo = { id: 'wo-dst', Job_ID: 'JOB-DST', MC: 'SA-302', Status: 'IN_PROGRESS', Technicians: '' }
    const liveSource = { ...sourceWo, updated_at: 'S1' }
    const liveTarget = { ...targetWo, updated_at: 'U1' }
    const saveJob = vi.fn()
      .mockResolvedValueOnce({ updated_at: 'S-RELEASED' }) // 1: source release
      .mockResolvedValueOnce({ id: 'wo-dst', updated_at: 'SAVED-V' }) // 2: target save
      .mockRejectedValueOnce(new Error('restore failed')) // 3: target restore fails
    const workOrderApi = {
      get: vi.fn().mockImplementation(async (id) => (id === 'wo-src' ? liveSource : liveTarget)),
    }
    const deps = baseDeps({
      editJob: { ...targetWo, Comment: 'ย้ายช่าง', Status: 'IN_PROGRESS', _prevStatus: 'IN_PROGRESS' },
      editTechs: ['ช่างA'],
      saveJob,
      techAvailabilityMap: {
        ช่างA: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-src', jobRecord: sourceWo },
      },
      allJobs: [sourceWo, targetWo],
      workOrderApi,
    })

    try {
      await saveEditJob(deps)
    } finally {
      rrSpy.mockRestore()
      pmSpy.mockRestore()
    }

    // No source rollback/reclaim after the target restore failed (would double-assign).
    expect(saveJob).toHaveBeenCalledTimes(3)
    expect(saveJob.mock.calls[2][0]).toMatchObject({ id: 'wo-dst' })
    // Only the initial source release was saved; no source rollback write.
    expect(saveJob.mock.calls.filter(([payload]) => payload.id === 'wo-src')).toHaveLength(1)
    expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'SAVED-V' })
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(1)
    expect(commitTechnicianLocks).toHaveBeenCalledTimes(1)
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(
      expect.objectContaining({ holderId: 'wo-dst', leaseId: 'lease-test', techs: ['ช่างA'] })
    )
    expect(deps.toast.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(deps.toast.error).toHaveBeenCalledWith('คืนสถานะใบสั่งงานไม่สำเร็จ', expect.stringContaining('JOB-DST'))
    expect(deps.toast.warning).toHaveBeenCalledWith(
      'ไม่ได้คืนช่างกลับงานต้นทาง',
      expect.stringContaining('งานปลายทาง')
    )
    expect(deps.toast.warning).toHaveBeenCalledWith(
      'ไม่ได้คืนช่างกลับงานต้นทาง',
      expect.stringContaining('ด้วยตนเอง')
    )
    expect(deps.toast.success).not.toHaveBeenCalled()
    expect(deps.setEditModalOpen).not.toHaveBeenCalled()
    expect(deps.notifyFn).not.toHaveBeenCalled()
    expect(pmSpy).not.toHaveBeenCalled()
    expect(rrSpy).not.toHaveBeenCalled()
  })
})
