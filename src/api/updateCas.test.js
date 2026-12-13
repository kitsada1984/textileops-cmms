import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  filters: [],
  payloads: [],
  rows: [],
  errors: [],
}))

vi.mock('./dbClient', () => ({
  db: {
    from: () => {
      const builder = {
        update: (payload) => {
          mocks.payloads.push(payload)
          return builder
        },
        eq: (column, value) => {
          mocks.filters.push({ column, value })
          return builder
        },
        select: async () => {
          const error = mocks.errors.length > 0 ? mocks.errors.shift() : null
          return { data: error ? null : mocks.rows, error }
        },
      }
      return builder
    },
  },
}))

import { createEntityClient } from './supabaseClient'

const ConfigAPI = createEntityClient('appconfigs')

describe('createEntityClient().updateCas', () => {
  beforeEach(() => {
    mocks.filters = []
    mocks.payloads = []
    mocks.rows = []
    mocks.errors = []
  })

  it('refuses to run an unguarded compare-and-set when the caller has no row version', async () => {
    mocks.rows = [{ id: 'cfg-1', value: 'x' }]

    await expect(
      ConfigAPI.updateCas('cfg-1', { value: 'x' }, { conflictCode: 'PM_SCHEDULE_CONFLICT' })
    ).rejects.toMatchObject({ code: 'RECORD_VERSION_MISSING' })
    expect(mocks.filters).toEqual([])
  })

  it('runs unguarded only when the caller explicitly opts in', async () => {
    mocks.rows = [{ id: 'cfg-1', value: 'x' }]

    await ConfigAPI.updateCas('cfg-1', { value: 'x' }, { allowUnguarded: true })

    expect(mocks.filters).toEqual([{ column: 'id', value: 'cfg-1' }])
  })

  it('guards on updated_at and surfaces a conflict when nothing matched', async () => {
    mocks.rows = []

    await expect(
      ConfigAPI.updateCas('cfg-1', { value: 'x' }, { expectedUpdatedAt: '2026-11-01T00:00:00.000Z' })
    ).rejects.toMatchObject({ code: 'RECORD_CONFLICT' })
    expect(mocks.filters).toEqual([
      { column: 'id', value: 'cfg-1' },
      { column: 'updated_at', value: '2026-11-01T00:00:00.000Z' },
    ])
  })

  it('strips a missing column and retries with the updated_at guard intact', async () => {
    mocks.errors = [
      { message: "Could not find the 'stray_col' column of 'appconfigs' in the schema cache" },
    ]
    mocks.rows = [{ id: 'cfg-1', value: 'x', updated_at: 'NEW' }]

    const result = await ConfigAPI.updateCas(
      'cfg-1',
      { value: 'x', stray_col: 'legacy' },
      { expectedUpdatedAt: '2026-11-01T00:00:00.000Z' }
    )

    expect(result).toMatchObject({ id: 'cfg-1', updated_at: 'NEW' })
    expect(mocks.payloads).toHaveLength(2)
    expect(mocks.payloads[0]).toHaveProperty('stray_col', 'legacy')
    expect(mocks.payloads[1]).not.toHaveProperty('stray_col')
    // The guard must survive the retry: dropping the column may not turn the
    // write into an unversioned overwrite.
    expect(mocks.filters).toEqual([
      { column: 'id', value: 'cfg-1' },
      { column: 'updated_at', value: '2026-11-01T00:00:00.000Z' },
      { column: 'id', value: 'cfg-1' },
      { column: 'updated_at', value: '2026-11-01T00:00:00.000Z' },
    ])
  })

  it('does not retry an invalid field value as if it were a missing column', async () => {
    mocks.errors = [{ message: 'invalid input syntax for type timestamp: ""' }]

    await expect(
      ConfigAPI.updateCas('cfg-1', { value: 'x' }, { expectedUpdatedAt: '2026-11-01T00:00:00.000Z' })
    ).rejects.toThrow('invalid input syntax for type timestamp')
    expect(mocks.payloads).toHaveLength(1)
  })

  it('fails loudly when the reported missing column is not in the payload', async () => {
    mocks.errors = [{ message: "Could not find the 'other_col' column of 'appconfigs' in the schema cache" }]

    await expect(
      ConfigAPI.updateCas('cfg-1', { value: 'x' }, { expectedUpdatedAt: '2026-11-01T00:00:00.000Z' })
    ).rejects.toThrow("Could not find the 'other_col' column")
    expect(mocks.payloads).toHaveLength(1)
  })

  it('still reports a conflict when the strip-retry matches no row', async () => {
    mocks.errors = [
      { message: "Could not find the 'stray_col' column of 'appconfigs' in the schema cache" },
    ]
    mocks.rows = []

    await expect(
      ConfigAPI.updateCas(
        'cfg-1',
        { value: 'x', stray_col: 'legacy' },
        { expectedUpdatedAt: '2026-11-01T00:00:00.000Z' }
      )
    ).rejects.toMatchObject({ code: 'RECORD_CONFLICT' })
    // The retry may not turn a lost compare-and-set into a successful write.
    expect(mocks.payloads).toHaveLength(2)
  })
})
