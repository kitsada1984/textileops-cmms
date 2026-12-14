import { describe, it, expect } from 'vitest'
import { getJobInterruptions, computeCompleteDuration, closeActiveInterruptionsAt } from './workOrderInterruptions'

// Characterization: lock the moved interruption helpers exactly as the
// WorkOrders versions behaved (moved verbatim, params only).
describe('workOrderInterruptions characterization', () => {
  it('returns [] for missing logs', () => {
    expect(getJobInterruptions(null)).toEqual([])
    expect(getJobInterruptions({})).toEqual([])
  })

  it('parses JSON-stringified logs', () => {
    const logs = [{ id: 'INT-1', task_name: 'รอวัตถุดิบ' }]

    expect(getJobInterruptions({ Interruption_Logs: JSON.stringify(logs) })).toEqual(logs)
  })

  it('falls back to [] for invalid JSON', () => {
    expect(getJobInterruptions({ interruption_logs: 'not-json' })).toEqual([])
  })

  it('returns the empty duration shape when inputs are missing', () => {
    const d = computeCompleteDuration(null, '2026-11-06', '16:00')

    expect(d.hoursDecimal).toBe(0)
    expect(d.durationText).toBe('—')
    expect(d.lostDurationText).toBe('0 นาที')
  })

  it('computes a duration for a complete job', () => {
    const job = { StartDate: '2026-11-06', StartTime: '08:00:00', Interruption_Logs: [] }
    const d = computeCompleteDuration(job, '2026-11-06', '16:00')

    expect(d.netHoursDecimal).toBeGreaterThan(0)
  })

  it('closeActiveInterruptionsAt preserves legacy closed logs with duration_minutes and no end_time', () => {
    const legacyClosed = { id: 'INT-LEG', is_active: false, duration_minutes: 45 }
    const activeEntry = { id: 'INT-ACT', is_active: true, start_time: '2026-11-06T08:00:00.000Z' }
    const out = closeActiveInterruptionsAt([legacyClosed, activeEntry], '2026-11-06T08:30:00.000Z')
    expect(out[0]).toBe(legacyClosed)
    expect(out[0].duration_minutes).toBe(45)
    expect(out[1].is_active).toBe(false)
    expect(out[1].duration_minutes).toBe(30)
  })

  it('closeActiveInterruptionsAt treats a numeric is_active: 0 legacy entry as already stopped (no re-close)', () => {
    const legacyZero = { id: 'INT-LEG-ZERO', is_active: 0, duration_minutes: 45 }
    const activeEntry = { id: 'INT-ACT', is_active: true, start_time: '2026-11-06T08:00:00.000Z' }
    const out = closeActiveInterruptionsAt([legacyZero, activeEntry], '2026-11-06T08:30:00.000Z')
    // The numeric-zero legacy row keeps its own duration and is not stamped with a new end_time.
    expect(out[0]).toBe(legacyZero)
    expect(out[0].duration_minutes).toBe(45)
    expect(out[0].end_time).toBeUndefined()
    expect(out[1].is_active).toBe(false)
    expect(out[1].duration_minutes).toBe(30)
  })

  it('closeActiveInterruptionsAt returns the same array reference when nothing changed', () => {
    const logs = [
      { id: 'A', is_active: false, end_time: '2026-11-06T08:30:00.000Z', duration_minutes: 30 },
      { id: 'B', is_active: false, EndTime: '2026-11-06T09:00:00.000Z' },
    ]
    const out = closeActiveInterruptionsAt(logs, '2026-11-06T09:30:00.000Z')
    expect(out).toBe(logs)
  })
})

// BUG-042: a back-dated completion/cancel must never store an inverted
// interruption interval (end_time before start_time).
describe('closeActiveInterruptionsAt Round 4 fix (BUG-042)', () => {
  it('clamps end_time to the log start when the close time is earlier', () => {
    const active = { id: 'INT-BACKDATED', is_active: true, start_time: '2026-11-06T10:00:00.000Z' }
    const out = closeActiveInterruptionsAt([active], '2026-11-06T08:00:00.000Z')

    expect(out[0].end_time).toBe(active.start_time)
    expect(out[0].resumed_at).toBe(active.start_time)
    expect(out[0].duration_minutes).toBe(0)
    expect(out[0].duration_hours).toBe(0)
    expect(new Date(out[0].end_time).getTime()).toBeGreaterThanOrEqual(new Date(out[0].start_time).getTime())
  })
})
