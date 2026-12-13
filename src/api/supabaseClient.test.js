import { describe, expect, it, vi } from 'vitest'

const dbMocks = vi.hoisted(() => ({ payloads: [] }))
vi.mock('./dbClient', () => ({
  getActiveDbProvider: () => 'supabase',
  db: {
    from: () => ({
      insert: (payload) => {
        dbMocks.payloads.push(payload)
        return {
          select: () => ({
            single: async () => ({
              data: null,
              error: { message: 'invalid input syntax for type timestamp: "2026-13-45"' },
            }),
          }),
        }
      },
    }),
  },
}))

import { sanitizeForSupabase, getBadFieldFromError, createEntityClient } from './supabaseClient'

describe('sanitizeForSupabase', () => {
  it('converts empty temporal fields to null', () => {
    expect(sanitizeForSupabase({
      DateStart: '',
      DateEnd: '   ',
      LastUpdated: '',
      Order_Date: '',
      completed_at: '',
    })).toEqual({
      DateStart: null,
      DateEnd: null,
      LastUpdated: null,
      Order_Date: null,
      completed_at: null,
    })
  })

  it('keeps normal empty text fields as empty strings', () => {
    expect(sanitizeForSupabase({
      Design: '',
      Status: '',
      Remark: '',
      Serial_NOW: '',
    })).toEqual({
      Design: '',
      Status: '',
      Remark: '',
      Serial_NOW: '',
    })
  })

  it('keeps filled temporal fields unchanged', () => {
    expect(sanitizeForSupabase({
      DateStart: '2026-05-17',
      updated_at: '2026-05-17T10:00:00.000Z',
    })).toEqual({
      DateStart: '2026-05-17',
      updated_at: '2026-05-17T10:00:00.000Z',
    })
  })

  it('uses the local day (not the UTC day) as the fallback date for time-only fields', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-30T18:30:00Z')) // 01:30 Asia/Bangkok on 12-01
    try {
      const result = sanitizeForSupabase({ StartTime: '09:00' })

      expect(result.StartTime).toBe(new Date('2026-12-01T09:00:00').toISOString())
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('getBadFieldFromError', () => {
  it('matches timestamp value back to its payload field', () => {
    const err = { message: 'invalid input syntax for type timestamp: "2026-13-45"' }
    expect(getBadFieldFromError(err, { StartTime: '2026-13-45', MC: 'DA-1' })).toBe('StartTime')
  })

  it('falls back to time-like strings then known time fields', () => {
    const err = { message: 'invalid input syntax for type date: "xx"' }
    expect(getBadFieldFromError(err, { Notes: '12:30', MC: 'DA-1' })).toBe('Notes')
    expect(getBadFieldFromError(err, { MC: 'DA-1', StartTime: 'ok' })).toBe('StartTime')
  })

  it('matches numeric violations to empty or non-numeric known fields', () => {
    const err = { message: 'invalid input syntax for type numeric: "abc"' }
    expect(getBadFieldFromError(err, { Quantity: 'abc', MC: 'DA-1' })).toBe('Quantity')
    expect(getBadFieldFromError({ message: 'invalid input syntax for type integer: "z"' }, { Quantity: '' })).toBe('Quantity')
  })

  it('returns null when nothing matches', () => {
    expect(getBadFieldFromError({ message: 'connection reset' }, { MC: 'DA-1' })).toBeNull()
  })
})

describe('runWithMissingColumnRetry', () => {
  it('does not silently drop a field whose value the provider rejected', async () => {
    dbMocks.payloads = []
    const api = createEntityClient('workorders')

    await expect(api.create({ StartTime: '2026-13-45', MC: 'DA-1' }))
      .rejects.toThrow('invalid input syntax for type timestamp')

    // A value error must surface after the first attempt, not be retried with
    // the offending column stripped.
    expect(dbMocks.payloads).toHaveLength(1)
    expect(dbMocks.payloads[0]).toHaveProperty('StartTime', '2026-13-45')
  })
})
