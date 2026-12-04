import { describe, expect, it } from 'vitest'
import { parseValidDate, formatSafeDate, addDaysFormattedSafe } from './safeDate'

describe('safeDate helpers', () => {
  it('returns null from parseValidDate for placeholders and invalid dates without throwing', () => {
    expect(parseValidDate(null)).toBeNull()
    expect(parseValidDate(undefined)).toBeNull()
    expect(parseValidDate('')).toBeNull()
    expect(parseValidDate('-')).toBeNull()
    expect(parseValidDate('—')).toBeNull()
    expect(parseValidDate('N/A')).toBeNull()
    expect(parseValidDate('not-a-date')).toBeNull()
  })

  it('parses valid ISO/date strings and formats safely', () => {
    expect(parseValidDate('2026-12-01')).toBeInstanceOf(Date)
    expect(formatSafeDate('2026-12-01', 'dd/MM/yyyy')).toBe('01/12/2026')
    expect(formatSafeDate('—', 'dd/MM/yyyy', 'ไม่มีข้อมูล')).toBe('ไม่มีข้อมูล')
    expect(formatSafeDate('invalid', 'dd/MM/yyyy')).toBe('—')
  })

  it('adds days safely and falls back gracefully on invalid inputs', () => {
    expect(addDaysFormattedSafe('2026-12-01', 7, 'yyyy-MM-dd')).toBe('2026-12-08')
    expect(addDaysFormattedSafe('—', 7, 'yyyy-MM-dd', '')).toBe('')
    expect(addDaysFormattedSafe(null, 7, 'yyyy-MM-dd', 'fallback')).toBe('fallback')
  })

  it('parses SQLite CURRENT_TIMESTAMP UTC strings as UTC instead of local time', () => {
    const parsed = parseValidDate('2026-12-01 01:30:00')
    expect(parsed).toBeInstanceOf(Date)
    expect(parsed.toISOString()).toBe('2026-12-01T01:30:00.000Z')
  })
})
