import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ rows: [], updates: [], filters: [], updateError: null, warnings: [] }))

vi.mock('./dbClient', () => {
  const result = () => ({ data: null, error: h.updateError })
  const updateBuilder = {
    eq: (column, value) => {
      h.filters.push([column, value])
      return updateBuilder
    },
    then: (ok) => Promise.resolve(result()).then(ok),
  }
  const selectBuilder = {
    order: () => ({
      then: (ok) => Promise.resolve({ data: h.rows, error: null }).then(ok),
    }),
  }
  return {
    db: {
      from: () => ({
        select: () => selectBuilder,
        update: (payload) => {
          h.updates.push(payload)
          return updateBuilder
        },
      }),
    },
  }
})

vi.mock('../modules/systemConfig', () => ({
  getSystemConfig: vi.fn(async () => []),
  saveSystemConfig: vi.fn(async () => true),
  saveSystemConfigVersioned: vi.fn(),
  deleteSystemConfig: vi.fn(async () => true),
}))

import { SpareNeedleRequestAPI } from './entities'

describe('SpareNeedleRequestAPI 24h auto-complete', () => {
  beforeEach(() => {
    h.rows = []
    h.updates = []
    h.filters = []
    h.updateError = null
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('persists the auto-complete with a CAS on the row version', async () => {
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()
    h.rows = [{ id: 'SNR-1', request_no: 'SNR-1', status: 'PREPARED', prepared_at: old, updated_at: 'U1' }]

    const list = await SpareNeedleRequestAPI.list()

    expect(list[0].status).toBe('COMPLETED')
    expect(h.updates).toHaveLength(1)
    expect(h.updates[0]).toMatchObject({ status: 'COMPLETED' })
    expect(h.filters).toContainEqual(['updated_at', 'U1'])
  })

  it('warns when the resolved update reports an error', async () => {
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()
    h.rows = [{ id: 'SNR-2', request_no: 'SNR-2', status: 'PREPARED', prepared_at: old }]
    h.updateError = { message: 'quota exceeded' }

    await SpareNeedleRequestAPI.list()

    expect(console.warn).toHaveBeenCalledWith(
      '[SpareNeedleRequestAPI] 24h auto-complete warning:',
      expect.anything()
    )
  })
})
