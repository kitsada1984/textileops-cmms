import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  provider: 'd1',
  inserts: [],
  insertResult: { data: { id: 'txn-1' }, error: null },
}))

vi.mock('./dbClient', () => ({
  getActiveDbProvider: () => h.provider,
  db: {
    from: (table) => {
      const chain = {
        insert: (payload) => {
          h.inserts.push({ table, payload })
          return chain
        },
        select: () => chain,
        single: () => Promise.resolve(h.insertResult),
      }
      return chain
    },
  },
}))

import { StockTxnAPI } from './entities'

const basePayload = () => ({
  TXN_ID: 'SM-T1',
  Part_Code: 'SP-001',
  Qty_Change: 1,
  created_at: 'ISO',
  Note: 'n',
  created_date: 'ISO',
  Date: '2026-12-13',
  MC: 'M1',
  Machine_MC: 'M1',
})

const D1_UNSUPPORTED_KEYS = ['created_date', 'Date', 'MC', 'Machine_MC']

describe('StockTxnAPI.create — D1-unsupported fields', () => {
  beforeEach(() => {
    h.provider = 'd1'
    h.inserts = []
    h.insertResult = { data: { id: 'txn-1' }, error: null }
  })

  it('strips D1-unsupported stock transaction fields before the insert', async () => {
    await StockTxnAPI.create(basePayload())

    expect(h.inserts).toHaveLength(1)
    const { table, payload } = h.inserts[0]
    expect(table).toBe('stocktransactions')
    for (const key of D1_UNSUPPORTED_KEYS) {
      expect(payload).not.toHaveProperty(key)
    }
    expect(payload).toMatchObject({ TXN_ID: 'SM-T1', created_at: 'ISO', Note: 'n' })
  })

  it('keeps the full payload for the supabase provider', async () => {
    h.provider = 'supabase'
    const payload = basePayload()
    await StockTxnAPI.create(payload)

    expect(h.inserts).toHaveLength(1)
    const inserted = h.inserts[0].payload
    expect(inserted).toMatchObject({
      TXN_ID: 'SM-T1',
      created_at: 'ISO',
      Note: 'n',
      created_date: 'ISO',
      Date: '2026-12-13',
      MC: 'M1',
      Machine_MC: 'M1',
    })
  })
})
