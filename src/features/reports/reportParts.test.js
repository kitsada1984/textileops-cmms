import { describe, it, expect, vi, afterEach } from 'vitest'
import { buildWorkOrderSlices, getStatusMeta, matchesTimeFilter } from './reportParts.jsx'

describe('reportParts buildWorkOrderSlices & status coverage', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('includes all active WorkOrder workflow statuses including WAITING_TECH, WAIT_PARTS, WAITING_SUMMARY, and WAITING_DYE_TEST', () => {
    const slices = buildWorkOrderSlices([
      { id: '1', Status: 'COMPLETED' },
      { id: '2', Status: 'IN_PROGRESS' },
      { id: '3', Status: 'WAITING_TECH' },
      { id: '4', Status: 'WAIT_PARTS' },
      { id: '5', Status: 'WAITING_SUMMARY' },
      { id: '6', Status: 'WAITING_DYE_TEST' },
      { id: '7', Status: 'CANCELLED' },
    ])

    expect(slices.map((s) => s.key)).toEqual([
      'COMPLETED',
      'IN_PROGRESS',
      'WAITING_TECH',
      'WAIT_PARTS',
      'WAITING_SUMMARY',
      'WAITING_DYE_TEST',
      'CANCELLED',
    ])
    expect(getStatusMeta('WAITING_TECH').label).toBe('รอช่าง')
    expect(getStatusMeta('WAIT_PARTS').label).toBe('รออะไหล่')
    expect(getStatusMeta('WAITING_SUMMARY').label).toBe('รอสรุป')
    expect(getStatusMeta('WAITING_DYE_TEST').label).toBe('รอเทส-ย้อม')
  })

  it('normalizes Thai, lowercase, status-field, and OVERDUE WorkOrder statuses in buildWorkOrderSlices', () => {
    const slices = buildWorkOrderSlices([
      { id: '1', Status: 'เสร็จสิ้น' },
      { id: '2', status: 'completed' },
      { id: '3', Status: 'OVERDUE' },
      { id: '4', Status: 'ยกเลิก' },
    ])

    const byKey = Object.fromEntries(slices.map((s) => [s.key, s.value]))
    expect(byKey.COMPLETED).toBe(2)
    expect(byKey.OVERDUE).toBe(1)
    expect(byKey.CANCELLED).toBe(1)
  })

  it('uses the current Monday-Sunday calendar week, not a rolling seven days', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0)) // Wed 9 Dec 2026

    expect(matchesTimeFilter('2026-12-02', 'week')).toBe(false)
    expect(matchesTimeFilter('2026-12-07', 'week')).toBe(true)
    expect(matchesTimeFilter('2026-12-09', 'week')).toBe(true)
    expect(matchesTimeFilter('2026-12-13', 'week')).toBe(true)
    expect(matchesTimeFilter('2026-12-14', 'week')).toBe(false)
  })

  it('parses UTC ISO and SQLite timestamps in local timezone inside matchesTimeFilter', () => {
    vi.useFakeTimers()
    const localMorning = new Date(2026, 11, 6, 1, 0, 0) // Dec 6 01:00 local (in UTC+7 = 2026-12-05T18:00:00.000Z)
    vi.setSystemTime(localMorning)

    expect(matchesTimeFilter(localMorning.toISOString(), 'today')).toBe(true)
    const sqliteUtc = localMorning.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '')
    expect(matchesTimeFilter(sqliteUtc, 'today')).toBe(true)
  })
})
