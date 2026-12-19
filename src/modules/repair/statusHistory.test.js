import { describe, it, expect } from 'vitest'
import {
  isFinishedStatusValue,
  isCompletedStatusValue,
  isCancelledStatusValue,
  isOpenRepairStatus,
  createClientEntryId,
  appendStatusHistoryEntry,
  computeStatusDurations,
  formatStatusDurationsText,
  encodeStatusHistoryIntoWorkOrderComment,
  stripStatusHistTag,
  parseStatusHistory,
  encodeInterruptionLogsIntoWorkOrderComment,
  stripInterruptionLogsTag,
  parseInterruptionLogs,
} from './statusHistory'

describe('statusHistory domain module', () => {
  it('enforces unified finished/cancelled vs pending status rules', () => {
    expect(isFinishedStatusValue('COMPLETED')).toBe(true)
    expect(isFinishedStatusValue('เสร็จสิ้น')).toBe(true)
    expect(isFinishedStatusValue('ซ่อมเสร็จ')).toBe(true)
    expect(isFinishedStatusValue('แก้ไขสำเร็จ')).toBe(true)
    expect(isFinishedStatusValue('CANCELLED')).toBe(true)
    expect(isFinishedStatusValue('ยกเลิก')).toBe(true)
    expect(isFinishedStatusValue('REJECTED')).toBe(true)
    expect(isFinishedStatusValue('ไม่อนุมัติ')).toBe(true)

    expect(isCompletedStatusValue('ซ่อมเสร็จ')).toBe(true)
    expect(isCancelledStatusValue('REJECTED')).toBe(true)

    for (const active of ['PENDING', 'APPROVED', 'WAITING_TECH', 'IN_PROGRESS', 'WAIT_PARTS', 'WAITING_PARTS', 'WAITING_SUMMARY', 'WAITING_DYE_TEST', 'รอเทส-ย้อม']) {
      expect(isFinishedStatusValue(active)).toBe(false)
    }
  })

  it('isOpenRepairStatus covers paused and active repair statuses', () => {
    for (const status of [
      'PENDING',
      'WAITING_TECH',
      'APPROVED',
      'WAIT_PARTS',
      'WAITING_PARTS',
      'IN_PROGRESS',
      'WAITING_SUMMARY',
      'WAITING_DYE_TEST',
    ]) {
      expect(isOpenRepairStatus(status)).toBe(true)
    }
    expect(isOpenRepairStatus('waiting_parts')).toBe(true)
    expect(isOpenRepairStatus('กำลังทำ')).toBe(true)
    expect(isOpenRepairStatus('รออะไหล่')).toBe(true)
    expect(isOpenRepairStatus('เสร็จสิ้น')).toBe(false)
    expect(isOpenRepairStatus('ยกเลิก')).toBe(false)
    expect(isOpenRepairStatus('ไม่อนุมัติ')).toBe(false)

    for (const status of ['COMPLETED', 'CANCELLED', 'REJECTED', '', null, 'UNKNOWN_TYPO']) {
      expect(isOpenRepairStatus(status)).toBe(false)
    }
  })

  it('C1: createClientEntryId produces unique prefixed IDs even within the same millisecond', () => {
    const a = createClientEntryId('DLOG')
    const b = createClientEntryId('DLOG')
    expect(a).toMatch(/^DLOG-\d+-[a-z0-9]{8}$/)
    expect(b).toMatch(/^DLOG-\d+-[a-z0-9]{8}$/)
    expect(a).not.toBe(b)
    expect(createClientEntryId('INT')).toMatch(/^INT-\d+-[a-z0-9]{8}$/)
  })

  it('tracks multi-status transitions and computes durations separately per status', () => {
    let hist = appendStatusHistoryEntry([], 'WAITING_TECH', {
      nowIso: '2026-11-23T08:00:00.000Z',
    })
    hist = appendStatusHistoryEntry(hist, 'IN_PROGRESS', {
      nowIso: '2026-11-23T08:30:00.000Z',
      techNames: 'ช่างหนึ่ง',
    })
    hist = appendStatusHistoryEntry(hist, 'WAITING_PARTS', {
      nowIso: '2026-11-23T10:00:00.000Z',
      techNames: 'ช่างหนึ่ง',
    })
    hist = appendStatusHistoryEntry(hist, 'COMPLETED', {
      nowIso: '2026-11-23T11:15:00.000Z',
      techNames: 'ช่างหนึ่ง',
    })

    expect(hist).toHaveLength(4)
    expect(hist[0].end_at).toBe('2026-11-23T08:30:00.000Z')
    expect(hist[1].end_at).toBe('2026-11-23T10:00:00.000Z')
    expect(hist[2].end_at).toBe('2026-11-23T11:15:00.000Z')

    const durations = computeStatusDurations(hist, { nowIso: '2026-11-23T12:00:00.000Z' })
    const summary = formatStatusDurationsText(durations)
    expect(summary).toContain('รอช่าง 30 น.')
    expect(summary).toContain('กำลังทำ 1 ชม. 30 น.')
    expect(summary).toContain('รออะไหล่ 1 ชม. 15 น.')
  })

  it('encodes & decodes status_history cleanly inside plain and JSON comments', () => {
    const sampleHist = [{ status: 'WAITING_TECH', start_at: '2026-11-23T08:00:00.000Z', end_at: null }]

    const plainEncoded = encodeStatusHistoryIntoWorkOrderComment('สายพานขาด', sampleHist)
    expect(stripStatusHistTag(plainEncoded)).toBe('สายพานขาด')
    expect(parseStatusHistory({ Comment: plainEncoded })).toEqual(sampleHist)

    const jsonEncoded = encodeStatusHistoryIntoWorkOrderComment(
      JSON.stringify({ synced_from_repair: true, request_no: 'RR-1' }),
      sampleHist
    )
    const parsedJson = JSON.parse(jsonEncoded)
    expect(parsedJson.synced_from_repair).toBe(true)
    expect(parsedJson.status_history).toEqual(sampleHist)
    expect(parseStatusHistory({ Comment: jsonEncoded })).toEqual(sampleHist)
  })

  it('encodes/decodes interruption_logs inside plain and JSON comments and avoids duplicating finished segments', () => {
    const logs = [{ id: 'INT-1', task_name: 'ขึ้นด้าย', duration_minutes: 15, is_active: false }]
    const plain = encodeInterruptionLogsIntoWorkOrderComment('เครื่องดับ', logs)
    expect(stripInterruptionLogsTag(plain)).toBe('เครื่องดับ')
    expect(parseInterruptionLogs({ Comment: plain })).toEqual(logs)

    const cleared = encodeInterruptionLogsIntoWorkOrderComment(plain, [])
    expect(cleared).toBe('เครื่องดับ')
    expect(parseInterruptionLogs({ Comment: cleared })).toEqual([])

    const completedHist = [{ status: 'COMPLETED', start_at: '2026-11-23T08:00:00.000Z', end_at: '2026-11-23T08:00:00.000Z' }]
    const nextHist = appendStatusHistoryEntry(completedHist, 'COMPLETED', { nowIso: '2026-11-23T09:00:00.000Z' })
    expect(nextHist).toHaveLength(1)
  })
})
