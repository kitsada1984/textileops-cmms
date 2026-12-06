import { describe, it, expect, vi } from 'vitest'
import {
  isWorkOrderLinkedToRepair,
  deleteRepairRequestCascade,
  syncRepairWorkOrderRecord,
} from '../../modules/repair/repairLifecycle.js'
import { buildRepairWorkOrderPayload } from '../../modules/repair/repairWorkOrderSync.js'
import { encodeWorkOrderForDb, decodeWorkOrderFromDb } from '../../api/entities.js'
import {
  normalizeWorkOrderRow,
  getJobDailyLogs,
  getWorkOrderDetails,
  syncCommentDailyLogs,
} from './workOrderNormalize.js'
import { buildEditJobPayload } from './workOrderEdit.js'
import { resolveInterruptionStartContext } from './workOrderInterruptionHandlers.js'

describe('Batch A — Critical Work Order Data Integrity & Persistence Regression Guards', () => {
  it('A1: isWorkOrderLinkedToRepair does not prefix-match numeric req_id 1 against req_id 10 or miss lowercase UUIDs', () => {
    const wo10 = {
      id: 'wo-10',
      WO_ID: 'WO-RR202609-0010',
      Comment: JSON.stringify({
        synced_from_repair: true,
        request_no: 'RR202609-0010',
        req_id: 10,
      }),
    }

    expect(isWorkOrderLinkedToRepair(wo10, { reqNo: 'RR202609-0001', reqId: 1 })).toBe(false)
    expect(isWorkOrderLinkedToRepair(wo10, { reqNo: 'RR202609-0010', reqId: 10 })).toBe(true)

    const malformedWo10 = {
      id: 'wo-10-bad',
      WO_ID: 'JOB-999',
      Comment: '{"synced_from_repair":true,"req_id":10,"broken":',
    }
    expect(isWorkOrderLinkedToRepair(malformedWo10, { reqNo: '', reqId: 1 })).toBe(false)
    expect(isWorkOrderLinkedToRepair(malformedWo10, { reqNo: '', reqId: 10 })).toBe(true)

    const uuidWo = { id: 'w-u', WO_ID: 'WO-abc-123-def' }
    expect(isWorkOrderLinkedToRepair(uuidWo, { reqNo: '', reqId: 'abc-123-def' })).toBe(true)
  })

  it('A2: DailyLogs and CancellationReason survive DB column stripping via Comment encoding and hydrate cleanly', () => {
    const logs = [
      { id: 'DLOG-1', date: '2026-12-06', details: 'เปลี่ยนเข็มชุดใหม่', hours: 2, status: 'IN_PROGRESS' },
    ]
    const encodedPlain = encodeWorkOrderForDb({
      id: 'wo-plain-1',
      Job_ID: 'JOB-20261206-0001',
      Status: 'CANCELLED',
      Comment: 'มอเตอร์ร้อนผิดปกติ',
      DailyLogs: JSON.stringify(logs),
      daily_logs: JSON.stringify(logs),
      CancellationReason: 'ลูกค้ายกเลิกออเดอร์',
    })

    // Simulate D1/Supabase stripping non-DB columns (DailyLogs, daily_logs, CancellationReason)
    const dbRow = {
      id: encodedPlain.id,
      WO_ID: 'JOB-20261206-0001',
      Status: encodedPlain.Status,
      Comment: encodedPlain.Comment,
    }
    const decoded = decodeWorkOrderFromDb(dbRow)
    const normalized = normalizeWorkOrderRow(decoded)

    expect(getJobDailyLogs(normalized)).toEqual(logs)
    expect(normalized.CancellationReason).toBe('ลูกค้ายกเลิกออเดอร์')
    expect(normalized.Comment).toBe('มอเตอร์ร้อนผิดปกติ')
    expect(getWorkOrderDetails(dbRow)).toBe('มอเตอร์ร้อนผิดปกติ')

    // First-time daily log on repair-linked JSON Comment without prior daily_logs key
    const jsonWithoutLogs = JSON.stringify({ synced_from_repair: true, request_no: 'RR-1' })
    const syncedJson = syncCommentDailyLogs(jsonWithoutLogs, logs)
    expect(JSON.parse(syncedJson).daily_logs).toEqual(logs)
  })

  it('A4: Editing StartTime/DateStart preserves DateStart ISO timestamp and does not wipe StartTime on reload', () => {
    const startIso = '2026-04-01T08:00:00.000Z' // 15:00 local in UTC+7
    const payload = buildEditJobPayload(
      {
        id: 'wo-start-1',
        Job_ID: 'JOB-START-1',
        Status: 'IN_PROGRESS',
        DateStart: '2026-04-01',
        StartDate: '2026-04-01',
        StartTime: startIso,
        StartTimestamp: startIso,
      },
      ['ช่างหนึ่ง'],
      { username: 'admin' }
    )

    expect(payload.StartTime).toBe(startIso)

    // Simulate DB reload where only DateStart (bare date) and StartTime (ISO) persist
    const reloaded = normalizeWorkOrderRow({
      id: 'wo-start-1',
      WO_ID: 'JOB-START-1',
      DateStart: payload.DateStart,
      StartTime: payload.StartTime,
    })
    expect(reloaded.StartTime).toBeTruthy()
    expect(reloaded.StartTimestamp).toBe(startIso)
  })

  it('A5: buildRepairWorkOrderPayload lets fresh fields override stale extraComment and strips stale completion metrics on reopen', async () => {
    const payload = buildRepairWorkOrderPayload({
      woId: 'WO-RR-1',
      record: {
        id: 'rr-1',
        request_no: 'RR-1',
        machine_mc: 'MC-01',
        Design: 'NEW-DESIGN',
        roll_no: '25',
        parts_used: 'เข็ม 5 เล่ม',
      },
      techName: 'ช่างเอ',
      startIso: '2026-12-06T01:00:00.000Z',
      endIso: '2026-12-06T05:00:00.000Z',
      durationHours: 4,
      detail: 'ซ่อมเสร็จแล้ว',
      woStatus: 'COMPLETED',
      extraComment: {
        roll_no: '10',
        parts_used: '',
        working_duration_hours: 0,
        title: 'OLD TITLE',
        daily_logs: [{ id: 'DLOG-KEEP' }],
      },
    })

    const meta = JSON.parse(payload.Comment)
    expect(meta.roll_no).toBe('25')
    expect(meta.parts_used).toBe('เข็ม 5 เล่ม')
    expect(meta.working_duration_hours).toBe(4)
    expect(meta.title).toContain('NEW-DESIGN')
    expect(meta.daily_logs).toEqual([{ id: 'DLOG-KEEP' }])

    // Reopen COMPLETED -> IN_PROGRESS must strip stale completion metrics from Comment
    const updateMock = vi.fn().mockResolvedValue({})
    const existingWo = {
      id: 'wo-rr-1',
      WO_ID: 'WO-RR-1',
      Status: 'COMPLETED',
      Comment: JSON.stringify({
        synced_from_repair: true,
        request_no: 'RR-1',
        req_id: 'rr-1',
        working_duration_hours: 3.5,
        net_working_hours: 3.5,
        _wo_meta: { completed_by: 'ช่างเก่า', working_duration_text: '3.5 ชม.', working_hours_decimal: 3.5, roll_no: '25' },
      }),
    }
    await syncRepairWorkOrderRecord(
      { id: 'rr-1', request_no: 'RR-1', machine_mc: 'MC-01', status: 'IN_PROGRESS', technician_name: 'ช่างเอ' },
      { workOrderApi: { list: vi.fn().mockResolvedValue([existingWo]), update: updateMock, create: vi.fn() } }
    )
    const reopenedMeta = JSON.parse(updateMock.mock.calls[0][1].Comment)
    expect(reopenedMeta.working_duration_hours).toBe(0)
    expect(reopenedMeta.net_working_hours).toBeUndefined()
    expect(reopenedMeta._wo_meta?.completed_by).toBeUndefined()
    expect(reopenedMeta._wo_meta?.working_duration_text).toBeUndefined()
    expect(reopenedMeta._wo_meta?.roll_no).toBe('25')
  })

  it('A6: deleteRepairRequestCascade deletes primary repair first and does not abort on workOrderApi.list failure', async () => {
    const woDelete = vi.fn().mockResolvedValue({})
    const rrDelete = vi.fn().mockRejectedValueOnce(new Error('403 Forbidden'))

    await expect(
      deleteRepairRequestCascade('rr-1', {
        targetRecord: { id: 'rr-1', request_no: 'RR-1' },
        workOrderApi: {
          list: vi.fn().mockResolvedValue([{ id: 'wo-1', WO_ID: 'WO-RR-1' }]),
          delete: woDelete,
        },
        repairRequestApi: { delete: rrDelete },
      })
    ).rejects.toThrow('403 Forbidden')

    // Primary delete failed -> linked work order MUST NOT have been deleted!
    expect(woDelete).not.toHaveBeenCalled()

    // Transient workOrderApi.list error must not block primary repair deletion
    const rrDeleteOk = vi.fn().mockResolvedValue({})
    const res = await deleteRepairRequestCascade('rr-2', {
      targetRecord: { id: 'rr-2', request_no: 'RR-2' },
      workOrderApi: {
        list: vi.fn().mockRejectedValue(new Error('D1 timeout')),
        delete: vi.fn(),
      },
      repairRequestApi: { delete: rrDeleteOk },
    })
    expect(rrDeleteOk).toHaveBeenCalledWith('rr-2')
    expect(res.ok).toBe(true)
  })

  it('A3: resolveInterruptionStartContext does not leak wo.id into reqId, respects explicit targetTask over deep link, and keeps fresh RR targetJob', () => {
    // 1. Standalone pending WORK_ORDER must NOT put wo.id into reqId
    const standalone = resolveInterruptionStartContext({
      targetTask: {
        source: 'WORK_ORDER',
        refId: 'JOB-20261206-0001',
        woId: 'JOB-20261206-0001',
        mc: 'MC-10',
        jobType: 'REPAIR',
        raw: { id: 'wo-uuid-99', Job_ID: 'JOB-20261206-0001', MC: 'MC-10' },
      },
      name: 'ไปช่วยซ่อมเครื่อง MC-10 (JOB-20261206-0001)',
      allJobs: [{ id: 'wo-uuid-99', Job_ID: 'JOB-20261206-0001', MC: 'MC-10' }],
    })
    expect(standalone.derivedTargetInfo.reqId).toBeNull()
    expect(standalone.derivedTargetInfo.targetJobId).toBe('JOB-20261206-0001')

    // 2. Synced WO-RR extracts RR code from title rather than wo.id
    const syncedWo = resolveInterruptionStartContext({
      targetTask: {
        source: 'WORK_ORDER',
        refId: 'WO-RR202612-0001',
        mc: 'MC-10',
        jobType: 'REPAIR',
        raw: { id: 'wo-uuid-99', WO_ID: 'WO-RR202612-0001' },
      },
      name: 'งานซ่อมเครื่อง MC-10 (RR202612-0001)',
      allJobs: [],
    })
    expect(syncedWo.derivedTargetInfo.reqId).toBe('RR202612-0001')

    // 3. Explicit targetTask overrides stale deep-link interruptionTargetInfo and preserves fresh REPAIR_REQUEST targetJob
    const explicitRr = resolveInterruptionStartContext({
      targetTask: {
        source: 'REPAIR_REQUEST',
        refId: 'rr-2',
        reqId: 'RR-2',
        mc: 'MC-2',
        status: 'PENDING',
        jobType: 'REPAIR',
      },
      name: 'งานซ่อม MC-2 (RR-2)',
      interruptionTargetInfo: { reqId: 'RR-1', mc: 'MC-1', serial: 'SN-1' },
      allJobs: [],
    })
    expect(explicitRr.derivedTargetInfo.reqId).toBe('RR-2')
    expect(explicitRr.derivedTargetInfo.mc).toBe('MC-2')
    expect(explicitRr.targetJob?.source).toBe('REPAIR_REQUEST')
  })
})
