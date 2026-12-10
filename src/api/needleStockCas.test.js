import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  updateCalls: [],
  matchedRows: [],
  tableRows: [],
  probeRow: null,
  systemConfigStore: { needle_sets: [] },
}))

vi.mock('./dbClient', () => ({
  db: {
    from: (table) => {
      if (table !== 'needle_sets') return { select: vi.fn(async () => ({ data: [], error: null })) }
      return {
        // list() reads with '*'; updateStockCas probes existence with 'id'.
        select: vi.fn((columns) => {
          if (columns === 'id') {
            return { eq: () => ({ maybeSingle: async () => ({ data: mocks.probeRow, error: null }) }) }
          }
          return Promise.resolve({ data: [...mocks.tableRows], error: null })
        }),
        insert: vi.fn(async () => ({ data: [], error: null })),
        // A real upsert lands the row in the table so a later read sees it.
        upsert: vi.fn(async (rows) => {
          const list = Array.isArray(rows) ? rows : [rows]
          for (const row of list) {
            const idx = mocks.tableRows.findIndex((r) => String(r.id) === String(row.id))
            if (idx >= 0) mocks.tableRows[idx] = { ...mocks.tableRows[idx], ...row }
            else mocks.tableRows.push(row)
          }
          return { data: list, error: null }
        }),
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
    mocks.probeRow = null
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
    mocks.probeRow = { id: 'NS-1' }

    await expect(
      NeedleSetAPI.updateStockCas({ id: 'NS-1', expectedQty: 15, nextQty: 5, fields: { id: 'NS-1' } })
    ).rejects.toMatchObject({ code: 'NEEDLE_STOCK_CONFLICT' })
  })

  it('does not rewrite the blob mirror when the write was rejected', async () => {
    mocks.matchedRows = []
    mocks.probeRow = { id: 'NS-1' }

    await expect(
      NeedleSetAPI.updateStockCas({ id: 'NS-1', expectedQty: 15, nextQty: 5, fields: { id: 'NS-1' } })
    ).rejects.toMatchObject({ code: 'NEEDLE_STOCK_CONFLICT' })
    expect(mocks.systemConfigStore.needle_sets).toEqual([])
  })

  it('leaves the live quantity untouched for a grade-only save', async () => {
    mocks.matchedRows = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5 }]

    const updated = await NeedleSetAPI.updateStockCas({
      id: 'NS-1',
      nextQty: null,
      fields: { id: 'NS-1', grade: 'เกรด A' },
    })

    expect(updated.quantity).toBe(5)
    expect(mocks.updateCalls[0].filters).toEqual([{ column: 'id', value: 'NS-1' }])
    expect(mocks.updateCalls[0].payload).not.toHaveProperty('Quantity')
  })

  it('falls back to the legacy absolute update when the row lives only in the blob', async () => {
    mocks.matchedRows = []
    mocks.probeRow = null
    const updateSpy = vi.spyOn(NeedleSetAPI, 'update').mockResolvedValue({ id: 'NS-1', quantity: 5 })

    try {
      await expect(
        NeedleSetAPI.updateStockCas({ id: 'NS-1', expectedQty: 5, nextQty: 5, fields: { id: 'NS-1' } })
      ).resolves.toBeTruthy()
      expect(updateSpy).toHaveBeenCalledWith('NS-1', expect.objectContaining({ id: 'NS-1', quantity: 5 }))
    } finally {
      updateSpy.mockRestore()
    }
  })

  it('updates a row that exists only in the blob instead of reporting it deleted', async () => {
    mocks.matchedRows = []                 // both CAS branches miss
    mocks.probeRow = null                  // the table has no such row
    mocks.tableRows = []                   // the table read is empty
    mocks.systemConfigStore.needle_sets = [{ id: 'NS-BLOB', Set_ID: 'NS-BLOB', quantity: 7 }]

    const updated = await NeedleSetAPI.updateStockCas({
      id: 'NS-BLOB', expectedQty: 7, nextQty: 4, fields: { id: 'NS-BLOB', grade: 'เกรด A' },
    })

    expect(updated.quantity).toBe(4)
    expect(mocks.systemConfigStore.needle_sets[0].quantity).toBe(4)
  })

  it('rejects a write with no set id or a negative next quantity', async () => {
    await expect(
      NeedleSetAPI.updateStockCas({ id: '  ', expectedQty: 5, nextQty: 4, fields: {} })
    ).rejects.toThrow('ไม่พบรหัสชุดเข็ม')
    await expect(
      NeedleSetAPI.updateStockCas({ id: 'NS-1', expectedQty: 5, nextQty: -1, fields: {} })
    ).rejects.toThrow('ข้อมูลจำนวนสต็อกไม่ถูกต้อง')
  })
})
