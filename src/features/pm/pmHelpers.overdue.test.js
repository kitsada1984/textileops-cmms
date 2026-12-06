import { describe, it, expect, vi, afterEach } from 'vitest'
import { resolvePmEffectiveStatus } from './pmHelpers.jsx'

describe('resolvePmEffectiveStatus local date default', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('uses local calendar date rather than UTC date when checking OVERDUE status before 07:00 ICT', () => {
    vi.useFakeTimers()
    // 2026-12-06 01:00:00 local time (in ICT UTC+7, UTC clock is still 2026-12-05T18:00:00Z)
    const earlyMorningLocal = new Date(2026, 11, 6, 1, 0, 0)
    vi.setSystemTime(earlyMorningLocal)

    // Due date is 2026-12-05 (yesterday in local time)
    const status = resolvePmEffectiveStatus({
      Status: 'SCHEDULED',
      Next_PM_Date: '2026-12-05',
    })

    expect(status).toBe('OVERDUE')
  })
})
