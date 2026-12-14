import { describe, it, expect } from 'vitest'
import { normalizeWorkOrderRow, getWorkOrderDetails, getJobDailyLogs, hasAssignedTechnicians, getWorkOrderStatusMeta, parseAssignedTechList, isDeletedRecord, syncCommentDailyLogs } from './workOrderNormalize'

// Characterization tests: lock the legacy-alias normalization exactly as
// the in-component version behaved (moved verbatim, params only).

describe('normalizeWorkOrderRow', () => {
  it('prefers canonical fields over legacy aliases', () => {
    const out = normalizeWorkOrderRow({
      id: 'abc123',
      Job_ID: 'JOB-9',
      'Job ID': 'JOB-OLD',
      Technicians: 'ช่างหลัก',
      Tech: 'ช่างรอง',
      Comment: 'หมายเหตุหลัก',
      Problem: 'ปัญหาสำรอง',
    })

    expect(out.Job_ID).toBe('JOB-9')
    expect(out.Technicians).toBe('ช่างหลัก')
    expect(out.Comment).toBe('หมายเหตุหลัก')
  })

  it('falls back to legacy aliases and generated ids', () => {
    const out = normalizeWorkOrderRow({
      id: 'abc123456789',
      'Job ID': 'JOB-LEGACY',
      Tech: 'ช่างรอง',
      Detail: 'รายละเอียดสำรอง',
      daily_logs: { a: 1 },
    })

    expect(out.Job_ID).toBe('JOB-LEGACY')
    expect(out.Technicians).toBe('ช่างรอง')
    expect(out.Comment).toBe('รายละเอียดสำรอง')
    expect(out.DailyLogs).toBe('{"a":1}')
    expect(out.daily_logs).toBe('{"a":1}')
  })

  it('normalizes ISO timestamps into date and time parts', () => {
    const out = normalizeWorkOrderRow({
      id: 'x1',
      StartTimestamp: '2026-10-20T08:30:00',
      EndTimestamp: '2026-10-20T17:00:00',
    })

    expect(out.StartDate).toBe('2026-10-20')
    expect(out.StartTime).toBe('08:30:00')
    expect(out.EndDate).toBe('2026-10-20')
    expect(out.EndTime).toBe('17:00:00')
  })

  it('keeps explicit date/time fields untouched', () => {
    const out = normalizeWorkOrderRow({
      id: 'x2',
      StartDate: '2026-10-21',
      StartTime: '09:00:00',
      StartTimestamp: '2026-10-20T08:30:00',
    })

    expect(out.StartDate).toBe('2026-10-21')
    expect(out.StartTime).toBe('09:00:00')
  })

  it('converts UTC ISO timestamps with Z to local Bangkok time without 7h shift', () => {
    // 03:00 UTC = 10:00 Bangkok (UTC+7)
    const out = normalizeWorkOrderRow({
      id: 'x3',
      StartTimestamp: '2026-11-10T03:00:00.000Z',
      EndTimestamp: '2026-11-10T10:00:00.000Z',
    })

    expect(out.StartDate).toBe('2026-11-10')
    expect(out.StartTime).toBe('10:00:00')
    expect(out.EndDate).toBe('2026-11-10')
    expect(out.EndTime).toBe('17:00:00')
  })

  it('correctly preserves date boundary across midnight UTC', () => {
    // 19:00 UTC Nov 09 = 02:00 AM Nov 10 Bangkok (UTC+7)
    const out = normalizeWorkOrderRow({
      id: 'x4',
      StartTimestamp: '2026-11-09T19:00:00.000Z',
    })

    expect(out.StartDate).toBe('2026-11-10')
    expect(out.StartTime).toBe('02:00:00')
  })

  it('coerces numeric Duration and numeric WorkingDurationText safely into strings', () => {
    const fromDuration = normalizeWorkOrderRow({
      id: 'x5',
      Status: 'COMPLETED',
      Duration: 2.5,
    })
    expect(typeof fromDuration.WorkingDurationText).toBe('string')
    expect(fromDuration.WorkingDurationText).toBe('2.5 ชม.')

    const fromNumericText = normalizeWorkOrderRow({
      id: 'x6',
      WorkingDurationText: 12,
    })
    expect(typeof fromNumericText.WorkingDurationText).toBe('string')
    expect(fromNumericText.WorkingDurationText).toBe('12')

    const fromZero = normalizeWorkOrderRow({
      id: 'x7',
      Duration: 0,
    })
    expect(fromZero.WorkingDurationText).toBe('')
  })

  it('preserves user-selected status regardless of technician assignment', () => {
    const noTechJob = normalizeWorkOrderRow({
      id: 'no-tech-1',
      Status: 'IN_PROGRESS',
      Technicians: '-',
    })
    expect(noTechJob.Status).toBe('IN_PROGRESS')

    const emptyTechJob = normalizeWorkOrderRow({
      id: 'no-tech-2',
      Status: 'WAITING_PARTS',
      Technicians: '',
    })
    expect(emptyTechJob.Status).toBe('WAITING_PARTS')

    const withTechJob = normalizeWorkOrderRow({
      id: 'with-tech-1',
      Status: 'IN_PROGRESS',
      Technicians: 'ต.ตั้ม.คนเพชรบูรณ์',
    })
    expect(withTechJob.Status).toBe('IN_PROGRESS')

    const completedNoTechJob = normalizeWorkOrderRow({
      id: 'comp-1',
      Status: 'COMPLETED',
      Technicians: '-',
    })
    expect(completedNoTechJob.Status).toBe('COMPLETED')

    const cancelledNoTechJob = normalizeWorkOrderRow({
      id: 'canc-1',
      Status: 'CANCELLED',
      Technicians: '',
    })
    expect(cancelledNoTechJob.Status).toBe('CANCELLED')
  })
})

describe('hasAssignedTechnicians', () => {
  it('accurately identifies whether work orders have assigned technicians', () => {
    expect(hasAssignedTechnicians({ Technicians: 'ต.ตั้ม' })).toBe(true)
    expect(hasAssignedTechnicians({ Tech: 'ช่างหนึ่ง' })).toBe(true)
    expect(hasAssignedTechnicians({ Technicians: '' })).toBe(false)
    expect(hasAssignedTechnicians({ Technicians: '-' })).toBe(false)
    expect(hasAssignedTechnicians({ Technicians: '—' })).toBe(false)
    expect(hasAssignedTechnicians({ Technicians: '[]' })).toBe(false)
    expect(hasAssignedTechnicians({ Technicians: 'ยังไม่มอบหมาย' })).toBe(false)
    expect(hasAssignedTechnicians({})).toBe(false)
    expect(hasAssignedTechnicians(null)).toBe(false)
  })
})

describe('parseAssignedTechList', () => {
  it('filters out placeholders like -, —, [], ยังไม่มอบหมาย, null, empty strings', () => {
    expect(parseAssignedTechList('-')).toEqual([])
    expect(parseAssignedTechList('—')).toEqual([])
    expect(parseAssignedTechList('[]')).toEqual([])
    expect(parseAssignedTechList('ยังไม่มอบหมาย')).toEqual([])
    expect(parseAssignedTechList('')).toEqual([])
    expect(parseAssignedTechList(null)).toEqual([])
    expect(parseAssignedTechList('-, ช่างสมชาย')).toEqual(['ช่างสมชาย'])
    expect(parseAssignedTechList('ช่างเอก, , ช่างโท')).toEqual(['ช่างเอก', 'ช่างโท'])
    expect(parseAssignedTechList(['-', 'ช่างเอก'])).toEqual(['ช่างเอก'])
  })

  it('BUG-018: trims and de-duplicates the same name (seed registry names carry trailing spaces)', () => {
    expect(parseAssignedTechList('ช.ต๋อง , ช.ต๋อง')).toEqual(['ช.ต๋อง'])
    expect(parseAssignedTechList('ช่างเอก, ช่างเอก ,ช่างโท, ช่างเอก')).toEqual(['ช่างเอก', 'ช่างโท'])
    expect(parseAssignedTechList(['ช่างเอก', ' ช่างเอก '])).toEqual(['ช่างเอก'])
  })
})

describe('isDeletedRecord & syncCommentDailyLogs', () => {
  it('detects all soft-delete marker variants across D1 and Supabase', () => {
    expect(isDeletedRecord({ IsDeleted: true })).toBe(true)
    expect(isDeletedRecord({ IsDeleted: 1 })).toBe(true)
    expect(isDeletedRecord({ IsDeleted: 'true' })).toBe(true)
    expect(isDeletedRecord({ is_deleted: '1' })).toBe(true)
    expect(isDeletedRecord({ deleted_at: '2026-11-18T10:00:00Z' })).toBe(true)
    expect(isDeletedRecord({ DeletedAt: '2026-11-18' })).toBe(true)

    expect(isDeletedRecord({ IsDeleted: false, is_deleted: 0 })).toBe(false)
    expect(isDeletedRecord({})).toBe(false)
    expect(isDeletedRecord(null)).toBe(false)
  })

  it('syncs and removes daily_logs inside JSON Comment without harming other metadata or plain text', () => {
    expect(syncCommentDailyLogs('มอเตอร์เสีย', [])).toBe('มอเตอร์เสีย')

    const withMeta = JSON.stringify({
      synced_from_repair: true,
      request_no: 'RR-001',
      daily_logs: [{ id: 'DLOG-1', details: 'old' }],
    })
    const cleared = JSON.parse(syncCommentDailyLogs(withMeta, []))
    expect(cleared.synced_from_repair).toBe(true)
    expect(cleared.request_no).toBe('RR-001')
    expect(cleared.daily_logs).toBeUndefined()

    const updated = JSON.parse(syncCommentDailyLogs(withMeta, [{ id: 'DLOG-2', details: 'new' }]))
    expect(updated.daily_logs).toEqual([{ id: 'DLOG-2', details: 'new' }])
  })

  it('strips WO_META tag in getWorkOrderDetails and hydrates CreatedBy/RollNo/WorkingDurationText in normalizeWorkOrderRow', () => {
    const rawComment = 'เปลี่ยนลูกปืน\n<!--WO_META:{"created_by":"ผู้สร้างจากเมตา","roll_no":"RL-99","working_duration_text":"1 วัน","working_hours_decimal":7.5}-->'
    expect(getWorkOrderDetails({ Comment: rawComment })).toBe('เปลี่ยนลูกปืน')

    const row = normalizeWorkOrderRow({
      id: 'd1-norm-1',
      Job_ID: 'JOB-D1-N',
      Comment: rawComment,
      Requester: 'หัวหน้าสำรอง',
    })
    expect(row.Comment).toBe('เปลี่ยนลูกปืน')
    expect(row.CreatedBy).toBe('หัวหน้าสำรอง')
    expect(row.RollNo).toBe('RL-99')
    expect(row.WorkingDurationText).toBe('1 วัน')
    expect(row.WorkingHoursDecimal).toBe(7.5)

    const fallbackRow = normalizeWorkOrderRow({
      id: 'd1-norm-2',
      Job_ID: 'JOB-D1-N2',
      Comment: rawComment,
    })
    expect(fallbackRow.CreatedBy).toBe('ผู้สร้างจากเมตา')
  })
})

describe('BUG-050: brace-leading non-JSON Comment daily-log tag', () => {
  const columnLogs = [{ id: 'DLOG-COL', date: '2026-12-01', details: 'จากคอลัมน์' }]
  const tagLogs = [{ id: 'DLOG-TAG', date: '2026-12-02', details: 'จากแท็ก' }]
  const comment = `{machine} broken\n<!--DAILY_LOGS:${JSON.stringify(tagLogs)}-->`

  it('normalizeWorkOrderRow reads the daily tag and strips it from Comment over a stale column', () => {
    const row = normalizeWorkOrderRow({
      id: 'wo-norm-050-1',
      Job_ID: 'JOB-050-1',
      Comment: comment,
      DailyLogs: JSON.stringify(columnLogs),
      daily_logs: JSON.stringify(columnLogs),
    })

    expect(JSON.parse(row.DailyLogs)).toEqual(tagLogs)
    expect(JSON.parse(row.daily_logs)).toEqual(tagLogs)
    expect(row.Comment).toBe('{machine} broken')
  })

  it('getJobDailyLogs prefers a valid daily tag over a stale column', () => {
    expect(getJobDailyLogs({
      Comment: comment,
      DailyLogs: JSON.stringify(columnLogs),
      daily_logs: JSON.stringify(columnLogs),
    })).toEqual(tagLogs)
  })
})
