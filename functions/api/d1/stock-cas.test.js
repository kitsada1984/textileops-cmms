import { describe, it, expect, vi } from 'vitest'
import { onRequestPost } from './stock-cas.js'
import { createAuthToken } from '../_auth.js'

const AUTH_SECRET = 'stock-cas-test-secret'

function makeDb({ rows = [], role = 'admin', status = 'active', permissions = {} } = {}) {
  const state = {
    rows: rows.map((r) => ({ ...r })),
    prepared: [],
    batchCalls: [],
    auditLogs: [],
    txns: [],
  }
  const permissionsJson = typeof permissions === 'string' ? permissions : JSON.stringify(permissions)

  function selectRow(id) {
    return state.rows.find((r) => String(r.id) === String(id)) || null
  }

  function executeUpdate(sql, args) {
    const id = args[args.length - 2]
    const expectedStock = args[args.length - 1]
    const updatedAt = args[args.length - 3]
    const stockQty = args[0]
    const nextStatus = args[1]
    const fieldKeys = [...sql.matchAll(/"([A-Za-z_]+)" = \?/g)].map((m) => m[1])
    const fieldValues = args.slice(2, args.length - 3)
    const row = selectRow(id)
    if (!row || Number(row.Stock_Qty) !== Number(expectedStock)) {
      return { results: [], meta: { changes: 0 } }
    }
    row.Stock_Qty = stockQty
    row.Status = nextStatus
    row.updated_at = updatedAt
    fieldKeys.forEach((key, idx) => {
      row[key] = fieldValues[idx]
    })
    return { results: [{ ...row }], meta: { changes: 1 } }
  }

  // Conditional inserts use the post-UPDATE row state as their guard, mirroring
  // the SQL `FROM spareparts WHERE id = ? AND Stock_Qty = ? AND updated_at = ?`.
  function guardMatches(args, offsetFromEnd) {
    const id = args[args.length - offsetFromEnd]
    const stockQty = args[args.length - offsetFromEnd + 1]
    const updatedAt = args[args.length - offsetFromEnd + 2]
    const row = selectRow(id)
    return Boolean(
      row &&
      Number(row.Stock_Qty) === Number(stockQty) &&
      String(row.updated_at) === String(updatedAt)
    )
  }

  function executeInsertTxn(sql, args) {
    if (!guardMatches(args, 3)) return { results: [], meta: { changes: 0 } }
    const row = selectRow(args[args.length - 3])
    const txn = {
      id: args[0],
      TXN_ID: args[1],
      TXN_Type: args[2],
      Part_ID: row.id,
      Part_Code: row.Part_Code,
      Part_Name_EN: row.Part_Name_EN ?? row.Part_Name_TH,
      Qty_Before: args[3],
      Qty_Change: args[4],
      Qty_After: args[5],
      Reference: args[6],
      Reference_Type: args[7],
      Performed_By: args[8],
      Note: args[9],
      created_at: args[10],
    }
    state.txns.push(txn)
    return { results: [{ ...txn }], meta: { changes: 1 } }
  }

  function executeInsertAudit(sql, args) {
    if (!guardMatches(args, 3)) return { results: [], meta: { changes: 0 } }
    const audit = {
      id: args[0],
      Module: 'STOCK',
      ActionType: 'ADJUST',
      RecordID: args[1],
      FieldName: 'Stock_Qty',
      OldValue: args[2],
      NewValue: args[3],
      User: args[4],
      Comment: args[5],
      created_at: args[6],
    }
    state.auditLogs.push(audit)
    return { results: [{ ...audit }], meta: { changes: 1 } }
  }

  function executeStatement(sql, args) {
    if (sql.startsWith('UPDATE spareparts')) return executeUpdate(sql, args)
    if (sql.startsWith('INSERT INTO stocktransactions')) return executeInsertTxn(sql, args)
    if (sql.startsWith('INSERT INTO auditlogs')) return executeInsertAudit(sql, args)
    if (sql.startsWith('DELETE FROM auditlogs')) {
      state.auditLogs = state.auditLogs.filter((row) => String(row.id) !== String(args[0]))
      return { results: [], meta: { changes: 1 } }
    }
    if (sql.startsWith('DELETE FROM stocktransactions')) {
      state.txns = state.txns.filter((row) => String(row.id) !== String(args[0]))
      return { results: [], meta: { changes: 1 } }
    }
    return { results: [], meta: { changes: 0 } }
  }

  function makeBound(sql, args) {
    return {
      sql,
      args,
      async first() {
        if (sql.startsWith('SELECT role, status, permissions')) {
          return { role, status, permissions: permissionsJson }
        }
        if (sql.startsWith('SELECT * FROM spareparts WHERE id')) {
          const row = selectRow(args[0])
          return row ? { ...row } : null
        }
        return null
      },
      async run() {
        if (sql.startsWith('DELETE FROM auditlogs') || sql.startsWith('DELETE FROM stocktransactions')) {
          return executeStatement(sql, args)
        }
        return { success: true, meta: { changes: 0 } }
      },
      async all() {
        return executeStatement(sql, args)
      },
    }
  }

  const db = {
    prepare(sql) {
      state.prepared.push(sql)
      return {
        bind(...args) {
          return makeBound(sql, args)
        },
      }
    },
    async batch(statements) {
      state.batchCalls.push(statements.map((stmt) => stmt.sql))
      return statements.map((stmt) => executeStatement(stmt.sql, stmt.args))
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

  it('denies a technician with no stock/purchasing write permission', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Stock_Qty: 10 }],
      role: 'technician',
      permissions: { workorders: ['view', 'add', 'edit'], machines: ['view'] },
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', role: 'technician' })
    const { res } = await post({ id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK' }, db, token)

    expect(res.status).toBe(403)
    expect(state.batchCalls).toHaveLength(0)
    expect(state.rows[0].Stock_Qty).toBe(10)
  })

  it('denies a purchasing-only user from the generic stock CAS endpoint', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Stock_Qty: 10 }],
      role: 'technician',
      permissions: { purchasing: ['view', 'edit'] },
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'technician' })
    const { res } = await post({ id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK' }, db, token)
    expect(res.status).toBe(403)
    expect(state.rows[0].Stock_Qty).toBe(10)
  })

  it('allows a technician whose live permissions include spareparts edit', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Stock_Qty: 10 }],
      role: 'technician',
      permissions: { spareparts: ['view', 'edit'] },
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', role: 'technician' })
    const { res } = await post({ id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK' }, db, token)

    expect(res.status).toBe(200)
    expect(state.rows[0].Stock_Qty).toBe(9)
  })

  it('allows a non-admin whose live permissions include stock add', async () => {
    const { db } = makeDb({
      rows: [{ id: 'sp-1', Stock_Qty: 10 }],
      role: 'supervisor',
      permissions: { stock: ['view', 'add'] },
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-sup', role: 'supervisor' })
    const { res } = await post({ id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK' }, db, token)

    expect(res.status).toBe(200)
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

  it('writes a STOCK/ADJUST audit log row for every successful CAS', async () => {
    const { db, state } = makeDb({ rows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10 }] })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-admin', username: 'aeh', role: 'admin' })
    const { res } = await post({ id: 'sp-1', expectedStock: 10, stockQty: 7, status: 'LOW_STOCK' }, db, token)

    expect(res.status).toBe(200)
    expect(state.auditLogs).toHaveLength(1)
    expect(state.auditLogs[0]).toEqual(
      expect.objectContaining({
        Module: 'STOCK',
        ActionType: 'ADJUST',
        RecordID: 'sp-1',
        FieldName: 'Stock_Qty',
        User: 'aeh',
      })
    )
    expect(JSON.parse(state.auditLogs[0].OldValue)).toEqual({ Qty_Before: 10 })
    expect(JSON.parse(state.auditLogs[0].NewValue)).toEqual({ Qty_After: 7 })

    // Audit + stock update must commit in the same D1 batch.
    expect(state.batchCalls).toHaveLength(1)
    expect(state.batchCalls[0].some((sql) => sql.startsWith('INSERT INTO auditlogs'))).toBe(true)
  })

  it('inserts the optional StockTxn in the same D1 batch as the stock update', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bulb', Unit: 'pcs', Unit_Price: 30, Stock_Qty: 10 }],
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', username: 'aeh', role: 'technician' })
    const { res, body } = await post(
      {
        id: 'sp-1',
        expectedStock: 10,
        stockQty: 7,
        status: 'LOW_STOCK',
        txn: {
          TXN_Type: 'ISSUE',
          Reference: 'DP-341M',
          Reference_Type: 'MANUAL',
          Note: 'เบิกใช้งาน',
          Performed_By: 'aeh',
        },
      },
      db,
      token
    )

    expect(res.status).toBe(200)
    expect(body.data).toEqual(expect.objectContaining({ id: 'sp-1', Stock_Qty: 7 }))

    expect(state.batchCalls).toHaveLength(1)
    expect(state.batchCalls[0].some((sql) => sql.startsWith('UPDATE spareparts'))).toBe(true)
    expect(state.batchCalls[0].some((sql) => sql.startsWith('INSERT INTO stocktransactions'))).toBe(true)

    expect(state.txns).toHaveLength(1)
    expect(state.txns[0]).toEqual(
      expect.objectContaining({
        TXN_Type: 'ISSUE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Qty_Before: 10,
        Qty_Change: -3,
        Qty_After: 7,
        Reference: 'DP-341M',
        Reference_Type: 'MANUAL',
        Performed_By: 'aeh',
        Note: 'เบิกใช้งาน',
      })
    )
    expect(state.txns[0].TXN_ID).toMatch(/^SM-\d{8}-/)
  })

  it('ignores a client-supplied Performed_By and uses the authenticated user', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Stock_Qty: 10, Part_Code: 'SP-001' }],
      permissions: { spareparts: ['view', 'edit'] },
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', username: 'aeh', role: 'technician' })
    const { res } = await post({
      id: 'sp-1',
      expectedStock: 10,
      stockQty: 9,
      status: 'LOW_STOCK',
      txn: { TXN_Type: 'ISSUE', Performed_By: 'someone-else' },
    }, db, token)

    expect(res.status).toBe(200)
    expect(state.txns[0].Performed_By).toBe('aeh')
  })

  it('does not insert a StockTxn when the CAS loses the race', async () => {
    const { db, state } = makeDb({ rows: [{ id: 'sp-1', Stock_Qty: 8 }] })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    const { res } = await post(
      {
        id: 'sp-1',
        expectedStock: 10,
        stockQty: 7,
        status: 'IN_STOCK',
        txn: { TXN_Type: 'ISSUE', Reference: 'DP-341M' },
      },
      db,
      token
    )

    expect(res.status).toBe(409)
    expect(state.txns).toHaveLength(0)
    expect(state.auditLogs).toHaveLength(0)
  })

  it('rejects arbitrary txn fields and invalid txn shapes', async () => {
    const { db, state } = makeDb({ rows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10 }] })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })

    const unknownField = await post(
      {
        id: 'sp-1',
        expectedStock: 10,
        stockQty: 9,
        status: 'IN_STOCK',
        txn: { TXN_Type: 'ISSUE', Part_Code: 'SP-999' },
      },
      db,
      token
    )
    expect(unknownField.res.status).toBe(400)
    expect(unknownField.body.error).toMatch(/txn/i)

    const badShape = await post(
      { id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK', txn: ['ISSUE'] },
      db,
      token
    )
    expect(badShape.res.status).toBe(400)

    const missingType = await post(
      { id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK', txn: { Reference: 'DP-341M' } },
      db,
      token
    )
    expect(missingType.res.status).toBe(400)

    expect(state.batchCalls).toHaveLength(0)
    expect(state.rows[0].Stock_Qty).toBe(10)
  })

  it('still rejects arbitrary sparepart metadata fields', async () => {
    const { db, state } = makeDb({ rows: [{ id: 'sp-1', Stock_Qty: 10 }] })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    const { res } = await post(
      { id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK', fields: { ImageUrl: 'x' } },
      db,
      token
    )

    expect(res.status).toBe(400)
    expect(state.batchCalls).toHaveLength(0)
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

  it('does not leave duplicate audit/txn rows when two writers land in the same millisecond', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-08T12:00:00.000Z'))
    try {
      const { db, state } = makeDb({ rows: [{ id: 'sp-1', Stock_Qty: 10 }] })
      const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
      const body = { id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK', txn: { TXN_Type: 'ADJUST' } }

      const [first, second] = await Promise.all([post(body, db, token), post(body, db, token)])
      const statuses = [first.res.status, second.res.status].sort()
      expect(statuses).toEqual([200, 409])
      expect(state.auditLogs).toHaveLength(1)
      expect(state.txns).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('returns 404 when the part id no longer exists', async () => {
    const { db } = makeDb({ rows: [] })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    const { res } = await post({ id: 'gone', expectedStock: 1, stockQty: 0, status: 'OUT_OF_STOCK' }, db, token)
    expect(res.status).toBe(404)
  })
})
