import { describe, it, expect, vi } from 'vitest'
import { onRequestPost } from './stock-cas.js'
import { createAuthToken } from '../_auth.js'

const AUTH_SECRET = 'stock-cas-test-secret'

function makeDb({ rows = [], txns = [], role = 'admin', status = 'active', permissions = {} } = {}) {
  const state = {
    rows: rows.map((r) => ({ ...r })),
    prepared: [],
    batchCalls: [],
    auditLogs: [],
    txns: txns.map((r) => ({ ...r })),
  }
  const permissionsJson = typeof permissions === 'string' ? permissions : JSON.stringify(permissions)

  function selectRow(id) {
    return state.rows.find((r) => String(r.id) === String(id)) || null
  }

  function executeUpdate(sql, args) {
    const hasExpectedVersion = sql.includes('AND updated_at = ?')
    const hasVersionPredicate = /\b(Cas_Version|updated_at) IS \?/.test(sql)
    const versionColumn = sql.includes('Cas_Version IS ?') ? 'Cas_Version' : 'updated_at'
    const stockQty = args[0]
    const nextStatus = args[1]
    const fieldKeys = [...sql.matchAll(/"([A-Za-z_]+)" = \?/g)]
      .map((m) => m[1])
      .filter((key) => key !== 'Cas_Version')
    let cursor = 2
    const fieldValues = args.slice(cursor, cursor + fieldKeys.length)
    cursor += fieldKeys.length
    const casToken = sql.includes('"Cas_Version" = ?') ? args[cursor++] : null
    const updatedAt = args[cursor++]
    const id = args[cursor++]
    const expectedStock = args[cursor++]
    const liveVersionValue = hasVersionPredicate ? args[cursor++] : null
    const expectedVersion = hasExpectedVersion ? args[args.length - 1] : null
    const row = selectRow(id)
    if (
      !row ||
      Number(row.Stock_Qty) !== Number(expectedStock) ||
      (hasExpectedVersion && String(row.updated_at ?? '') !== String(expectedVersion)) ||
      (hasVersionPredicate && String(row[versionColumn] ?? '') !== String(liveVersionValue ?? ''))
    ) {
      return { results: [], meta: { changes: 0 } }
    }
    row.Stock_Qty = stockQty
    row.Status = nextStatus
    row.updated_at = updatedAt
    if (casToken !== null) row.Cas_Version = casToken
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
        if (sql.startsWith('SELECT * FROM stocktransactions WHERE TXN_ID')) {
          const row = state.txns.find((t) => String(t.TXN_ID) === String(args[0]))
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
      if (typeof state.beforeBatch === 'function') state.beforeBatch()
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

  it('allows a purchasing writer to receive stock for an existing part', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Stock_Qty: 10 }],
      role: 'technician',
      permissions: { purchasing: ['view', 'edit'] },
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'technician' })
    const { res } = await post({ id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK' }, db, token)
    expect(res.status).toBe(200)
    expect(state.rows[0].Stock_Qty).toBe(9)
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

  it('replays a committed movement when the same client TXN_ID is retried', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bulb', Stock_Qty: 7, Status: 'LOW_STOCK' }],
      txns: [{ id: 'txn-1', TXN_ID: 'SM-IDEMPOTENT-1', TXN_Type: 'ISSUE', Part_ID: 'sp-1', Qty_Before: 10, Qty_After: 7, Qty_Change: -3 }],
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', username: 'aeh', role: 'technician' })
    const { res, body } = await post({
      id: 'sp-1',
      expectedStock: 10,
      stockQty: 7,
      status: 'LOW_STOCK',
      txn: { TXN_ID: 'SM-IDEMPOTENT-1', TXN_Type: 'ISSUE' },
    }, db, token)

    expect(res.status).toBe(200)
    expect(body.replayed).toBe(true)
    expect(body.data).toEqual(expect.objectContaining({ id: 'sp-1', Stock_Qty: 7 }))
    expect(state.txns).toHaveLength(1)
    expect(state.batchCalls).toHaveLength(0)
  })

  it('rejects a replayed TXN_ID when the retried quantity differs', async () => {
    const { db } = makeDb({
      rows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 7, Status: 'LOW_STOCK' }],
      txns: [{ id: 'txn-1', TXN_ID: 'SM-IDEMPOTENT-QTY', TXN_Type: 'ISSUE', Part_ID: 'sp-1', Qty_Before: 10, Qty_After: 7, Qty_Change: -3 }],
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', username: 'aeh', role: 'technician' })
    const { res } = await post({
      id: 'sp-1',
      expectedStock: 10,
      stockQty: 6,
      status: 'LOW_STOCK',
      txn: { TXN_ID: 'SM-IDEMPOTENT-QTY', TXN_Type: 'ISSUE' },
    }, db, token)

    expect(res.status).toBe(409)
  })

  it('rejects a replayed TXN_ID that belongs to another part or type', async () => {
    const { db } = makeDb({
      rows: [{ id: 'sp-1', Stock_Qty: 7, Status: 'LOW_STOCK' }],
      txns: [{ id: 'txn-1', TXN_ID: 'SM-IDEMPOTENT-2', TXN_Type: 'ISSUE', Part_ID: 'sp-other', Qty_Change: -3 }],
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', username: 'aeh', role: 'technician' })
    const { res } = await post({
      id: 'sp-1',
      expectedStock: 10,
      stockQty: 7,
      status: 'LOW_STOCK',
      txn: { TXN_ID: 'SM-IDEMPOTENT-2', TXN_Type: 'ISSUE' },
    }, db, token)

    expect(res.status).toBe(409)
  })

  it('treats a TXN_ID unique-index race as replay only for the same part/type', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 7, Status: 'LOW_STOCK' }],
    })
    state.beforeBatch = () => {
      state.txns.push({ id: 'txn-race', TXN_ID: 'SM-RACE-1', TXN_Type: 'ISSUE', Part_ID: 'sp-1', Qty_Change: -3 })
      throw new Error('UNIQUE constraint failed: stocktransactions.TXN_ID')
    }
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', username: 'aeh', role: 'technician' })
    const { res, body } = await post({
      id: 'sp-1',
      expectedStock: 10,
      stockQty: 7,
      status: 'LOW_STOCK',
      txn: { TXN_ID: 'SM-RACE-1', TXN_Type: 'ISSUE' },
    }, db, token)

    expect(res.status).toBe(200)
    expect(body.replayed).toBe(true)
    expect(body.data).toEqual(expect.objectContaining({ id: 'sp-1', Stock_Qty: 7 }))
    expect(state.txns).toHaveLength(1)
  })

  it('does not report a different constraint failure as a replay', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 7, Status: 'LOW_STOCK' }],
    })
    state.beforeBatch = () => {
      state.txns.push({ id: 'txn-race', TXN_ID: 'SM-RACE-2', TXN_Type: 'ISSUE', Part_ID: 'sp-1', Qty_Change: -3 })
      throw new Error('NOT NULL constraint failed: auditlogs.id')
    }
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', username: 'aeh', role: 'technician' })
    const { res } = await post({
      id: 'sp-1',
      expectedStock: 10,
      stockQty: 7,
      status: 'LOW_STOCK',
      txn: { TXN_ID: 'SM-RACE-2', TXN_Type: 'ISSUE' },
    }, db, token)

    expect(res.status).toBe(500)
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
      { id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK', fields: { ArbitraryField: 'x' } },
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

  it('A-07: guards metadata fields with expectedUpdatedAt and rejects a stale version with 409', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Stock_Qty: 10, Stock_Status: 'IN_STOCK', Status: 'IN_STOCK', Part_Name_EN: 'Old', updated_at: 'V2' }],
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    const { res, body } = await post(
      {
        id: 'sp-1',
        expectedStock: 10,
        stockQty: 10,
        status: 'IN_STOCK',
        fields: { Part_Name_EN: 'Stale overwrite' },
        expectedUpdatedAt: 'V1',
      },
      db,
      token
    )

    expect(res.status).toBe(409)
    expect(body.current?.Part_Name_EN).toBe('Old')
    expect(state.rows[0].Part_Name_EN).toBe('Old')
    expect(state.auditLogs).toHaveLength(0)
  })

  it('A-07: updates with a matching expectedUpdatedAt and puts the version in the WHERE clause', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Stock_Qty: 10, Status: 'IN_STOCK', Part_Name_EN: 'Old', updated_at: 'V1' }],
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    const { res } = await post(
      {
        id: 'sp-1',
        expectedStock: 10,
        stockQty: 9,
        status: 'IN_STOCK',
        fields: { Part_Name_EN: 'New' },
        expectedUpdatedAt: 'V1',
      },
      db,
      token
    )

    expect(res.status).toBe(200)
    expect(state.rows[0].Part_Name_EN).toBe('New')
    const updateSql = state.prepared.find((sql) => sql.startsWith('UPDATE spareparts'))
    expect(updateSql).toContain('AND updated_at = ?')
  })


  it('A-6: fails closed when the spareparts version read fails instead of updating without a Cas_Version guard', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10, Status: 'IN_STOCK', Cas_Version: 'V1' }],
    })
    const originalPrepare = db.prepare
    db.prepare = (sql) => {
      if (sql.startsWith('SELECT * FROM spareparts WHERE id')) {
        return { bind: () => ({ first: async () => { throw new Error('D1 read down') } }) }
      }
      return originalPrepare(sql)
    }
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    const { res } = await post({ id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK' }, db, token)

    expect(res.status).toBe(503)
    expect(state.rows[0].Stock_Qty).toBe(10)
    expect(state.batchCalls).toHaveLength(0)
  })

  it('A-6: bumps spareparts.Cas_Version on a successful stock CAS when the column exists', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10, Status: 'IN_STOCK', Cas_Version: 'OLD-CAS', updated_at: '2026-12-15T00:00:00.000Z' }],
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    const { res } = await post({ id: 'sp-1', expectedStock: 10, stockQty: 9, status: 'IN_STOCK' }, db, token)

    expect(res.status).toBe(200)
    expect(state.rows[0].Cas_Version).not.toBe('OLD-CAS')
    expect(state.rows[0].Cas_Version).toMatch(/_/)
    expect(state.rows[0].Cas_Version.startsWith(state.rows[0].updated_at)).toBe(true)
  })

  it('A-22: rejects null, blank, or non-numeric expectedStock/stockQty instead of coercing to 0', async () => {
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    for (const bad of [
      { id: 'sp-1', expectedStock: null, stockQty: 9, status: 'IN_STOCK' },
      { id: 'sp-1', expectedStock: '', stockQty: 9, status: 'IN_STOCK' },
      { id: 'sp-1', expectedStock: '   ', stockQty: 9, status: 'IN_STOCK' },
      { id: 'sp-1', expectedStock: 10, stockQty: null, status: 'IN_STOCK' },
      { id: 'sp-1', expectedStock: 10, stockQty: '', status: 'OUT_OF_STOCK' },
      { id: 'sp-1', expectedStock: 10, stockQty: '   ', status: 'OUT_OF_STOCK' },
      { id: 'sp-1', expectedStock: 10, stockQty: '12abc', status: 'IN_STOCK' },
    ]) {
      const { db, state } = makeDb({ rows: [{ id: 'sp-1', Stock_Qty: 10 }] })
      const { res } = await post(bad, db, token)
      expect(res.status).toBe(400)
      expect(state.batchCalls).toHaveLength(0)
    }
  })

  it('A-22 characterization: accepts numeric strings', async () => {
    const { db } = makeDb({ rows: [{ id: 'sp-1', Stock_Qty: 10 }] })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    const { res } = await post({ id: 'sp-1', expectedStock: '10', stockQty: '9', status: 'IN_STOCK' }, db, token)
    expect(res.status).toBe(200)
  })

  it('C-02: guards the stock UPDATE with the live Cas_Version so a concurrent metadata edit is not overwritten', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10, Status: 'IN_STOCK', Part_Name_EN: 'Old', Cas_Version: 'V1' }],
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u1', role: 'admin' })
    let mutated = false
    state.beforeBatch = () => {
      if (!mutated) {
        mutated = true
        state.rows[0].Part_Name_EN = 'Concurrent'
        state.rows[0].Cas_Version = 'OTHER_WRITER'
      }
    }
    const { res } = await post({
      id: 'sp-1',
      expectedStock: 10,
      stockQty: 10,
      status: 'IN_STOCK',
      fields: { Part_Name_EN: 'Stale' },
    }, db, token)

    expect(res.status).toBe(409)
    expect(state.rows[0].Part_Name_EN).toBe('Concurrent')
    const updateSql = state.prepared.find((sql) => sql.startsWith('UPDATE spareparts'))
    expect(updateSql).toMatch(/Cas_Version IS \?/)
  })

  it('A-1: honors txn.created_at for the stock transaction created_at and TXN_ID', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bulb', Stock_Qty: 10, Status: 'IN_STOCK' }],
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', username: 'aeh', role: 'technician' })
    const createdAt = '2026-01-02T12:34:56.000Z'
    const { res } = await post({
      id: 'sp-1',
      expectedStock: 10,
      stockQty: 9,
      status: 'LOW_STOCK',
      txn: { TXN_Type: 'ISSUE', created_at: createdAt },
    }, db, token)

    expect(res.status).toBe(200)
    expect(state.txns).toHaveLength(1)
    expect(state.txns[0].created_at).toBe(createdAt)
    expect(state.txns[0].TXN_ID).toMatch(/^SM-20260102-/)
  })

  it('C-02: follow-up audit/txn inserts also guard on Cas_Version when the column exists', async () => {
    const { db, state } = makeDb({
      rows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10, Status: 'IN_STOCK', Cas_Version: 'V1' }],
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-admin', role: 'admin' })
    const { res } = await post({
      id: 'sp-1',
      expectedStock: 10,
      stockQty: 9,
      status: 'LOW_STOCK',
      txn: { TXN_Type: 'ISSUE' },
    }, db, token)

    expect(res.status).toBe(200)
    const auditSql = state.prepared.find((sql) => sql.startsWith('INSERT INTO auditlogs'))
    const txnSql = state.prepared.find((sql) => sql.startsWith('INSERT INTO stocktransactions'))
    expect(auditSql).toContain('"Cas_Version" = ?')
    expect(txnSql).toContain('"Cas_Version" = ?')
  })

  it('C-02: rejects an invalid txn.created_at instead of silently storing a wrong date', async () => {
    const { db } = makeDb({ rows: [{ id: 'sp-1', Stock_Qty: 10 }] })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-admin', role: 'admin' })
    const { res } = await post({
      id: 'sp-1',
      expectedStock: 10,
      stockQty: 9,
      status: 'LOW_STOCK',
      txn: { TXN_Type: 'ISSUE', created_at: 'not-a-date' },
    }, db, token)
    expect(res.status).toBe(400)
  })
})
