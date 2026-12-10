import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  filters: [],
  rows: [],
}))

vi.mock('./dbClient', () => ({
  db: {
    from: () => {
      const builder = {
        update: () => builder,
        eq: (column, value) => {
          mocks.filters.push({ column, value })
          return builder
        },
        select: async () => ({ data: mocks.rows, error: null }),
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
    mocks.rows = []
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
})