import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  updateCalls: [],
  matchedRows: [],
  tableRows: [],
  systemConfigStore: { needle_sets: [] },
}))

vi.mock('./dbClient', () => ({
  db: {
    from: (table) => {
      if (table !== 'needle_sets') return { select: vi.fn(async () => ({ data: [], error: null })) }
      return {
        select: vi.fn(async () => ({ data: mocks.tableRows, error: null })),
        insert: vi.fn(async () => ({ data: [], error: null })),
        upsert: vi.fn(async () => ({ data: [], error: null })),
        update: (payload) => {
          const call = { payload, filters: [] }
          mocks.updateCalls.push(call)
          const builder = {
            eq: (column, value) => {
              call.filters.push({ column, value })
              return builder
            },
            select: async () => ({ data: mocks.matchedRows, error: null }),
            then: (onFulfilled, onRejected) =>
              Promise.resolve({ data: mocks.matchedRows, error: null }).then(onFulfilled, onRejected),
          }
          return builder
        },
        delete: vi.fn(() => ({ eq: vi.fn(async () => ({ data: [], error: null })) })),
      }
    },
  },
}))

vi.mock('../modules/systemConfig', () => ({
  getSystemConfig: vi.fn(async (key, opts) => (key in mocks.systemConfigStore ? mocks.systemConfigStore[key] : opts?.defaultValue)),
  saveSystemConfig: vi.fn(async (key, val) => {
    mocks.systemConfigStore[key] = val
    return true
  }),
  deleteSystemConfig: vi.fn(async (key) => {
    delete mocks.systemConfigStore[key]
    return true
  }),
}))

import { NeedleSetAPI } from './entities'

describe('NeedleSetAPI.updateStockCas', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.updateCalls = []
    mocks.matchedRows = []
    mocks.tableRows = []
    mocks.systemConfigStore = { needle_sets: [] }
  })

  it('guards the write with the live quantity and returns the updated row', async () => {
    mocks.matchedRows = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5 }]

    const updated = await NeedleSetAPI.updateStockCas({
      id: 'NS-1',
      expectedQty: 15,
      nextQty: 5,
      fields: { id: 'NS-1', setId: 'NS-1', grade: 'เกรด A' },
    })

    expect(updated.quantity).toBe(5)
    expect(mocks.updateCalls[0].filters).toEqual([
      { column: 'id', value: 'NS-1' },
      { column: 'Quantity', value: 15 },
    ])
    expect(mocks.updateCalls[0].payload.Quantity).toBe(5)
  })

  it('rejects the write when the live quantity no longer matches (lost update)', async () => {
    mocks.matchedRows = []

    await expect(
      NeedleSetAPI.updateStockCas({ id: 'NS-1', expectedQty: 15, nextQty: 5, fields: { id: 'NS-1' } })
    ).rejects.toMatchObject({ code: 'NEEDLE_STOCK_CONFLICT' })
  })

  it('does not rewrite the blob mirror when the write was rejected', async () => {
    mocks.matchedRows = []

    await expect(
      NeedleSetAPI.updateStockCas({ id: 'NS-1', expectedQty: 15, nextQty: 5, fields: { id: 'NS-1' } })
    ).rejects.toMatchObject({ code: 'NEEDLE_STOCK_CONFLICT' })
    expect(mocks.systemConfigStore.needle_sets).toEqual([])
  })
})