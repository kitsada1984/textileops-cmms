import { describe, it, expect } from 'vitest'
import { onRequestPost } from './stock-cas.js'
import { createAuthToken } from '../_auth.js'

const AUTH_SECRET = 'stock-cas-test-secret'

function makeDb({ rows = [], role = 'admin', status = 'active' } = {}) {
  const state = { rows: rows.map((r) => ({ ...r })), prepared: [] }

  const db = {
    prepare(sql) {
      state.prepared.push(sql)
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.startsWith('SELECT role, status, permissions FROM users')) {
                return { role, status, permissions: '{}' }
              }
              if (sql.startsWith('UPDATE spareparts SET Stock_Qty')) {
                const [stockQty, nextStatus, updatedAt, id, expectedStock] = args
                const row = state.rows.find((r) => String(r.id) === String(id))
                if (!row || Number(row.Stock_Qty) !== Number(expectedStock)) return null
                row.Stock_Qty = stockQty
                row.Status = nextStatus
                row.updated_at = updatedAt
                return { ...row }
              }
              if (sql.startsWith('SELECT * FROM spareparts WHERE id')) {
                const row = state.rows.find((r) => String(r.id) === String(args[0]))
                return row ? { ...row } : null
              }
              return null
            },
            async run() {
              return { success: true }
            },
            async all() {
              if (sql.startsWith('UPDATE spareparts SET Stock_Qty')) {
                const expectedStock = args[args.length - 1]
                const id = args[args.length - 2]
                const stockQty = args[0]
                const nextStatus = args[1]
                const fieldKeys = [...sql.matchAll(/"([A-Za-z_]+)" = \?/g)].map((m) => m[1])
                const fieldValues = args.slice(2, args.length - 3)
                const row = state.rows.find((r) => String(r.id) === String(id))
                if (!row || Number(row.Stock_Qty) !== Number(expectedStock)) return { results: [] }
                row.Stock_Qty = stockQty
                row.Status = nextStatus
                fieldKeys.forEach((key, idx) => {
                  row[key] = fieldValues[idx]
                })
                return { results: [{ ...row }] }
              }
              return { results: [] }
            },
          }
        },
      }
    },
  }

  return { db, state }
}

function makeRequest(body, token) {
  return {
    json: async () => body,
    headers: {
      get: (key) => (key.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : null),
    },
    url: 'https://x.test/api/d1/stock-cas',
  }
}

async function post(body, db, token) {
  const res = await onRequestPost({
    request: makeRequest(body, token),
    env: { AUTH_SECRET, DB: db },
  })
  return { res, body: await res.json() }
}

describe('stock-cas endpoint', () => {
  it('requires a valid token', async () => {
    const { db, state } = makeDb({ rows: [{ id: 'sp-1', Stock_Qty: 10 }] })
    const { res } = await post({ id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK' }, db, '')
    expect(res.status).toBe(401)
    expect(state.prepared.some((sql) => sql.startsWith('UPDATE spareparts'))).toBe(false)
  })

  it('denies viewer writes', async () => {
    const { db } = makeDb({ rows: [{ id: 'sp-1', Stock_Qty: 10 }], role: 'viewer' })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'viewer' })
    const { res } = await post({ id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK' }, db, token)
    expect(res.status).toBe(403)
  })

  it('updates atomically when expected stock still matches', async () => {
    const { db, state } = makeDb({ rows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10 }] })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    const { res, body } = await post(
      { id: 'sp-1', expectedStock: 10, stockQty: 7, status: 'LOW_STOCK' },
      db,
      token
    )

    expect(res.status).toBe(200)
    expect(body.data).toEqual(expect.objectContaining({ id: 'sp-1', Stock_Qty: 7, Status: 'LOW_STOCK' }))
    expect(state.rows[0].Stock_Qty).toBe(7)

    const updateSql = state.prepared.find((sql) => sql.startsWith('UPDATE spareparts'))
    expect(updateSql).toContain('WHERE id = ? AND Stock_Qty = ?')
    expect(updateSql).toContain('RETURNING *')
  })

  it('returns 409 with the current row when expected stock is stale', async () => {
    const { db, state } = makeDb({ rows: [{ id: 'sp-1', Stock_Qty: 8 }] })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    const { res, body } = await post(
      { id: 'sp-1', expectedStock: 10, stockQty: 7, status: 'IN_STOCK' },
      db,
      token
    )

    expect(res.status).toBe(409)
    expect(body.current).toEqual(expect.objectContaining({ id: 'sp-1', Stock_Qty: 8 }))
    expect(state.rows[0].Stock_Qty).toBe(8)
  })

  it('lets only one of two concurrent writers with the same expected stock win', async () => {
    const { db, state } = makeDb({ rows: [{ id: 'sp-1', Stock_Qty: 10 }] })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })

    const [first, second] = await Promise.all([
      post({ id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK' }, db, token),
      post({ id: 'sp-1', expectedStock: 10, stockQty: 8, status: 'IN_STOCK' }, db, token),
    ])

    const statuses = [first.res.status, second.res.status].sort()
    expect(statuses).toEqual([200, 409])

    const winnerResult = first.res.status === 200 ? first : second
    const loserResult = first.res.status === 200 ? second : first
    const winningStock = winnerResult.body.data.Stock_Qty
    expect([9, 8]).toContain(winningStock)
    expect(state.rows[0].Stock_Qty).toBe(winningStock)
    expect(loserResult.res.status).toBe(409)
    expect(loserResult.body.current.Stock_Qty).toBe(winningStock)
  })

  it('returns 404 when the part id no longer exists', async () => {
    const { db } = makeDb({ rows: [] })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    const { res } = await post({ id: 'gone', expectedStock: 1, stockQty: 0, status: 'OUT_OF_STOCK' }, db, token)
    expect(res.status).toBe(404)
  })
})
