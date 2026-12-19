import { describe, it, expect, vi, afterEach } from 'vitest'
import { onRequestPost } from './stock-txn-delete.js'
import { createAuthToken } from '../_auth.js'

const AUTH_SECRET = 'stock-txn-delete-test-secret'

const TXN_DEFAULTS = {
  TXN_ID: null,
  TXN_Type: null,
  Part_Code: null,
  Part_Name_EN: null,
  Qty_Before: 0,
  Qty_Change: 0,
  Qty_After: 0,
  Unit: null,
  Unit_Price: 0,
  Reference: null,
  Reference_Type: null,
  Location_Store: null,
  Performed_By: null,
  Note: null,
  created_at: '2026-01-01T00:00:00.000Z',
}

function makeDb({
  parts = [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 5, Min_Qty: 2, Status: 'IN_STOCK', Cas_Version: null }],
  txns = [{ id: 'tx-1', TXN_ID: 'SM-1', TXN_Type: 'ISSUE', Part_ID: 'sp-1', Qty_Before: 10, Qty_Change: -5, Qty_After: 5 }],
  role = 'admin',
  status = 'active',
  permissions = {},
  staleTxn = null,
} = {}) {
  const state = {
    parts: parts.map((r) => ({ ...r })),
    txns: txns.map((r) => ({ ...TXN_DEFAULTS, ...r })),
    batchCalls: [],
    changeLogs: [],
  }
  const permissionsJson = typeof permissions === 'string' ? permissions : JSON.stringify(permissions)

  const snapshot = () => ({
    parts: state.parts.map((r) => ({ ...r })),
    txns: state.txns.map((r) => ({ ...r })),
  })
  const restore = (snap) => {
    state.parts = snap.parts
    state.txns = snap.txns
  }

  function parseSetKeys(sql) {
    const setClause = sql.match(/SET ([\s\S]*?) WHERE/)[1]
    return setClause.split(', ').map((part) => part.split(' = ?')[0].replace(/"/g, ''))
  }

  function updatePart(sql, args) {
    const setKeys = parseSetKeys(sql)
    const values = args.slice(0, setKeys.length)
    const hasVersionPredicate = /\b(Cas_Version|updated_at) IS \?/.test(sql)
    const versionColumn = sql.includes('Cas_Version IS ?') ? 'Cas_Version' : 'updated_at'
    const offset = setKeys.length
    const id = args[offset]
    const expectedStock = args[offset + 1]
    const liveVersionValue = hasVersionPredicate ? args[offset + 2] : null
    const row = state.parts.find((r) => String(r.id) === String(id))
    if (
      !row ||
      Number(row.Stock_Qty) !== Number(expectedStock) ||
      (hasVersionPredicate && String(row[versionColumn] ?? '') !== String(liveVersionValue ?? ''))
    ) {
      return { results: [], meta: { changes: 0 } }
    }
    setKeys.forEach((key, idx) => {
      row[key] = values[idx]
    })
    return { results: [{ ...row }], meta: { changes: 1 } }
  }

  function deleteTxn(sql, args) {
    const [txnId, partId] = args
    const idx = state.txns.findIndex(
      (r) => String(r.id) === String(txnId) && String(r.Part_ID) === String(partId)
    )
    if (idx === -1) return { results: [], meta: { changes: 0 } }
    const removed = state.txns.splice(idx, 1)[0]
    return { results: [{ ...removed }], meta: { changes: 1 } }
  }

  function guardFails(sql, args) {
    if (sql.includes('FROM spareparts')) {
      const [id, nextStock, guard] = args
      const row = state.parts.find((r) => String(r.id) === String(id))
      const column = sql.includes('Cas_Version') ? 'Cas_Version' : 'updated_at'
      return !(
        row &&
        Number(row.Stock_Qty) === Number(nextStock) &&
        String(row[column]) === String(guard)
      )
    }
    const [txnId, partId] = args
    const exists = partId === undefined
      ? state.txns.some((r) => String(r.id) === String(txnId))
      : state.txns.some(
        (r) => String(r.id) === String(txnId) && String(r.Part_ID) === String(partId)
      )
    // Pre-delete guard aborts when the row is missing; post-delete guard aborts
    // when it survived.
    return sql.includes('WHERE NOT EXISTS') ? !exists : exists
  }

  function executeStatement(sql, args) {
    if (sql.startsWith('UPDATE spareparts')) return updatePart(sql, args)
    if (sql.startsWith('DELETE FROM stocktransactions')) return deleteTxn(sql, args)
    if (sql.startsWith('INSERT INTO _d1_change_log')) {
      if (guardFails(sql, args)) {
        const err = new Error('NOT NULL constraint failed: _d1_change_log.table_name')
        err.code = 'SQLITE_CONSTRAINT_NOTNULL'
        throw err
      }
      return { results: [], meta: { changes: 0 } }
    }
    return { results: [], meta: { changes: 0 } }
  }

  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            sql,
            args,
            async first() {
              if (sql.startsWith('SELECT role, status, permissions')) {
                return { role, status, permissions: permissionsJson, token_version: null }
              }
              if (sql.startsWith('SELECT * FROM stocktransactions')) {
                if (staleTxn && String(staleTxn.id) === String(args[0])) return { ...staleTxn }
                const row = state.txns.find((r) => String(r.id) === String(args[0]))
                return row ? { ...row } : null
              }
              if (sql.startsWith('SELECT * FROM spareparts WHERE id')) {
                const row = state.parts.find((r) => String(r.id) === String(args[0]))
                return row ? { ...row } : null
              }
              return null
            },
            async run() {
              if (sql.startsWith('INSERT INTO _d1_change_log')) {
                state.changeLogs.push({ table: args[0], action: args[1], recordId: args[2], data: args[3] })
              }
              return { success: true, meta: { changes: 1 } }
            },
          }
        },
      }
    },
    async batch(statements) {
      state.batchCalls.push(statements.map((stmt) => stmt.sql))
      if (typeof state.beforeBatch === 'function') state.beforeBatch()
      const snap = snapshot()
      const results = []
      try {
        for (const stmt of statements) {
          results.push(executeStatement(stmt.sql, stmt.args))
        }
      } catch (err) {
        restore(snap)
        throw err
      }
      return results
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
    url: 'https://x.test/api/d1/stock-txn-delete',
  }
}

async function post(body, db, token) {
  const res = await onRequestPost({
    request: makeRequest(body, token),
    env: { AUTH_SECRET, DB: db },
  })
  return { res, body: await res.json() }
}

function validBody(overrides = {}) {
  return {
    txnId: 'tx-1',
    part: {
      id: 'sp-1',
      expectedStock: 5,
      nextStock: 10,
      status: 'IN_STOCK',
      fields: { Min_Qty: 3 },
    },
    ...overrides,
  }
}

async function adminToken() {
  return createAuthToken({ AUTH_SECRET }, { uid: 'u-admin', role: 'admin' })
}

describe('stock-txn-delete endpoint', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('requires a valid token', async () => {
    const { db, state } = makeDb()
    const { res } = await post(validBody(), db, '')
    expect(res.status).toBe(401)
    expect(state.batchCalls).toHaveLength(0)
  })

  it('denies a viewer', async () => {
    const { db } = makeDb({ role: 'viewer' })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-view', role: 'viewer' })
    const { res } = await post(validBody(), db, token)
    expect(res.status).toBe(403)
  })

  it('denies a technician without stock write permission', async () => {
    const { db, state } = makeDb({
      role: 'technician',
      permissions: { workorders: ['view', 'edit'] },
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', role: 'technician' })
    const { res } = await post(validBody(), db, token)
    expect(res.status).toBe(403)
    expect(state.batchCalls).toHaveLength(0)
  })

  it('reverses stock and deletes the ledger row in one batch', async () => {
    const { db, state } = makeDb()
    const { res, body } = await post(validBody(), db, await adminToken())

    expect(res.status).toBe(200)
    expect(body.error).toBeNull()
    expect(state.parts[0].Stock_Qty).toBe(10)
    expect(state.parts[0].Min_Qty).toBe(3)
    expect(state.txns).toHaveLength(0)
    expect(body.previousPart.Stock_Qty).toBe(5)
    expect(body.txn.id).toBe('tx-1')
    expect(body.stockApplied).toBe(true)
  })

  it('denies a stock editor who lacks delete permission', async () => {
    const { db, state } = makeDb({
      role: 'technician',
      permissions: { stock: ['view', 'edit'] },
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', role: 'technician' })
    const { res } = await post(validBody(), db, token)
    expect(res.status).toBe(403)
    expect(state.batchCalls).toHaveLength(0)
    expect(state.txns).toHaveLength(1)
  })

  it('allows a stock deleter (non-admin)', async () => {
    const { db, state } = makeDb({
      role: 'technician',
      permissions: { stock: ['view', 'delete'] },
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', role: 'technician' })
    const { res } = await post(validBody(), db, token)
    expect(res.status).toBe(200)
    expect(state.parts[0].Stock_Qty).toBe(10)
  })

  it('rejects a stale stock CAS and keeps the ledger row', async () => {
    const { db, state } = makeDb()
    const { res, body } = await post(
      validBody({ part: { id: 'sp-1', expectedStock: 4, nextStock: 9, status: 'IN_STOCK', fields: {} } }),
      db,
      await adminToken()
    )

    expect(res.status).toBe(409)
    expect(body.error).toMatch(/ถูกแก้ไขโดยผู้ใช้อื่น/)
    expect(state.parts[0].Stock_Qty).toBe(5)
    expect(state.txns).toHaveLength(1)
  })

  it('emits realtime change events after the atomic delete', async () => {
    const { db, state } = makeDb()
    const { res } = await post(validBody(), db, await adminToken())

    expect(res.status).toBe(200)
    expect(state.changeLogs).toHaveLength(2)
    expect(state.changeLogs[0]).toEqual(
      expect.objectContaining({ table: 'spareparts', action: 'UPDATE', recordId: 'sp-1' })
    )
    expect(state.changeLogs[1]).toEqual(
      expect.objectContaining({ table: 'stocktransactions', action: 'DELETE', recordId: 'tx-1' })
    )
  })

  it('keeps updated_at as an ISO timestamp and stores the CAS token separately', async () => {
    const { db, state } = makeDb()
    const { res } = await post(validBody(), db, await adminToken())

    expect(res.status).toBe(200)
    expect(state.parts[0].updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(state.parts[0].Cas_Version).toMatch(/_/)
    expect(state.parts[0].Cas_Version.startsWith(state.parts[0].updated_at)).toBe(true)
  })

  it('falls back to the guard token in updated_at when Cas_Version is absent', async () => {
    const { db, state } = makeDb({
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 5, Min_Qty: 2, Status: 'IN_STOCK' }],
    })
    const { res } = await post(validBody(), db, await adminToken())

    expect(res.status).toBe(200)
    expect(state.parts[0].updated_at).toMatch(/_/)
    expect(state.parts[0].Cas_Version).toBeUndefined()
  })

  it('aborts without reversing stock when the row disappears before the batch', async () => {
    const { db, state } = makeDb({
      txns: [],
      staleTxn: {
        id: 'tx-1',
        TNX_ID: 'SM-1',
        TXN_Type: 'ISSUE',
        Part_ID: 'sp-1',
        Qty_Before: 10,
        Qty_Change: -5,
        Qty_After: 5,
      },
    })
    const { res } = await post(validBody(), db, await adminToken())

    expect(res.status).toBe(409)
    expect(state.parts[0].Stock_Qty).toBe(5)
    expect(state.txns).toHaveLength(0)
  })

  it('refuses an ambiguous balance unless the client chooses a mode', async () => {
    const { db, state } = makeDb({
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 13, Min_Qty: 2, Status: 'IN_STOCK', Cas_Version: null }],
      txns: [{ id: 'tx-1', TXN_Type: 'ISSUE', Part_ID: 'sp-1', Qty_Before: 13, Qty_Change: 3, Qty_After: 10 }],
    })
    const { res, body } = await post(
      validBody({ part: { id: 'sp-1', expectedStock: 13, nextStock: 16, status: 'IN_STOCK', fields: {} } }),
      db,
      await adminToken()
    )

    expect(res.status).toBe(409)
    expect(body.code).toBe('AMBIGUOUS_REVERSAL')
    expect(state.parts[0].Stock_Qty).toBe(13)
    expect(state.txns).toHaveLength(1)
  })

  it('deletes only the row when the user chooses skip on an ambiguous balance', async () => {
    const { db, state } = makeDb({
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 13, Min_Qty: 2, Status: 'IN_STOCK', Cas_Version: null }],
      txns: [{ id: 'tx-1', TXN_Type: 'ISSUE', Part_ID: 'sp-1', Qty_Before: 13, Qty_Change: 3, Qty_After: 10 }],
    })
    const { res, body } = await post(
      validBody({
        mode: 'skip',
        part: { id: 'sp-1', expectedStock: 13, nextStock: 16, status: 'IN_STOCK', fields: {} },
      }),
      db,
      await adminToken()
    )

    expect(res.status).toBe(200)
    expect(body.stockApplied).toBe(false)
    expect(state.parts[0].Stock_Qty).toBe(13)
    expect(state.txns).toHaveLength(0)
  })

  it('deletes a zero-stock orphan when skipping the stock update', async () => {
    const { db, state } = makeDb({
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 0, Min_Qty: 2, Status: 'OUT_OF_STOCK', Cas_Version: null }],
      txns: [{ id: 'tx-1', TXN_Type: 'RECEIVE', Part_ID: 'sp-1', Qty_Before: 0, Qty_Change: 5, Qty_After: 5 }],
    })
    const { res, body } = await post(
      validBody({
        mode: 'skip',
        part: { id: 'sp-1', expectedStock: 0, nextStock: -5, status: 'OUT_OF_STOCK', fields: {} },
      }),
      db,
      await adminToken()
    )

    expect(res.status).toBe(200)
    expect(body.stockApplied).toBe(false)
    expect(state.parts[0].Stock_Qty).toBe(0)
    expect(state.txns).toHaveLength(0)
  })

  it('reverses a net-back ambiguous row when the user chooses reverse', async () => {
    const { db, state } = makeDb({
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 13, Min_Qty: 2, Status: 'IN_STOCK', Cas_Version: null }],
      txns: [
        { id: 'tx-1', TXN_Type: 'RECEIVE', Part_ID: 'sp-1', Qty_Before: 13, Qty_Change: 5, Qty_After: 18 },
        { id: 'tx-2', TXN_Type: 'ISSUE', Part_ID: 'sp-1', Qty_Before: 18, Qty_Change: -5, Qty_After: 13 },
      ],
    })
    const { res, body } = await post(
      validBody({
        mode: 'reverse',
        part: { id: 'sp-1', expectedStock: 13, nextStock: 8, status: 'IN_STOCK', fields: {} },
      }),
      db,
      await adminToken()
    )

    expect(res.status).toBe(200)
    expect(body.stockApplied).toBe(true)
    expect(state.parts[0].Stock_Qty).toBe(8)
    expect(state.txns.map((r) => r.id)).toEqual(['tx-2'])
  })

  it('skips stock when a later movement already changed the balance', async () => {
    const { db, state } = makeDb({
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 11, Min_Qty: 2, Status: 'IN_STOCK', Cas_Version: null }],
      txns: [
        { id: 'tx-1', TXN_Type: 'RECEIVE', Part_ID: 'sp-1', Qty_Before: 13, Qty_Change: 5, Qty_After: 18 },
        { id: 'tx-2', TXN_Type: 'ISSUE', Part_ID: 'sp-1', Qty_Before: 13, Qty_Change: -2, Qty_After: 11 },
      ],
    })
    const { res, body } = await post(
      validBody({
        mode: 'skip',
        part: { id: 'sp-1', expectedStock: 11, nextStock: 6, status: 'IN_STOCK', fields: {} },
      }),
      db,
      await adminToken()
    )

    expect(res.status).toBe(200)
    expect(body.stockApplied).toBe(false)
    expect(state.parts[0].Stock_Qty).toBe(11)
    expect(state.txns.map((r) => r.id)).toEqual(['tx-2'])
  })

  it('rejects skip mode for a non-ambiguous balance', async () => {
    const { db, state } = makeDb()
    const { res } = await post(
      validBody({ mode: 'skip' }),
      db,
      await adminToken()
    )

    expect(res.status).toBe(400)
    expect(state.parts[0].Stock_Qty).toBe(5)
    expect(state.txns).toHaveLength(1)
  })

  it('rejects a negative reversal for a row that is still applied', async () => {
    const { db, state } = makeDb({
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 2, Min_Qty: 2, Status: 'LOW_STOCK', Cas_Version: null }],
      txns: [{ id: 'tx-1', TXN_Type: 'RECEIVE', Part_ID: 'sp-1', Qty_Before: 10, Qty_Change: 5, Qty_After: 15 }],
    })
    const { res, body } = await post(
      validBody({
        mode: 'reverse',
        part: { id: 'sp-1', expectedStock: 2, nextStock: -3, status: 'LOW_STOCK', fields: {} },
      }),
      db,
      await adminToken()
    )

    expect(res.status).toBe(400)
    expect(body.error).toMatch(/สต็อกไม่เพียงพอ/)
    expect(state.parts[0].Stock_Qty).toBe(2)
    expect(state.txns).toHaveLength(1)
  })

  it('does not treat a null Qty_After as a zero balance', async () => {
    const { db, state } = makeDb({
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 3, Min_Qty: 2, Status: 'IN_STOCK', Cas_Version: null }],
      txns: [{ id: 'tx-1', TXN_Type: 'ISSUE', Part_ID: 'sp-1', Qty_Before: 10, Qty_After: null, Qty_Change: -1 }],
    })
    const { res } = await post(
      validBody({ part: { id: 'sp-1', expectedStock: 3, nextStock: 4, status: 'IN_STOCK', fields: {} } }),
      db,
      await adminToken()
    )

    expect(res.status).toBe(200)
    expect(state.parts[0].Stock_Qty).toBe(4)
    expect(state.txns).toHaveLength(0)
  })

  it('returns 404 when the ledger row is gone', async () => {
    const { db, state } = makeDb({ txns: [] })
    const { res } = await post(validBody(), db, await adminToken())
    expect(res.status).toBe(404)
    expect(state.parts[0].Stock_Qty).toBe(5)
  })

  it('rejects deleting a PO-sourced ledger row', async () => {
    const { db, state } = makeDb({
      txns: [{ id: 'tx-1', TXN_ID: 'SM-PO', TXN_Type: 'RECEIVE', Part_ID: 'sp-1', Qty_Before: 0, Qty_Change: 5, Qty_After: 5, Reference_Type: 'PO' }],
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 5, Min_Qty: 2, Status: 'IN_STOCK', Cas_Version: null }],
    })
    const { res, body } = await post(validBody(), db, await adminToken())
    expect(res.status).toBe(409)
    expect(body.error).toMatch(/ใบสั่งซื้อ/)
    expect(state.parts[0].Stock_Qty).toBe(5)
    expect(state.txns).toHaveLength(1)
  })

  it('rejects a ledger row that belongs to another part', async () => {
    const { db, state } = makeDb({
      txns: [{ id: 'tx-1', TXN_ID: 'SM-1', TXN_Type: 'ISSUE', Part_ID: 'sp-other' }],
    })
    const { res } = await post(validBody(), db, await adminToken())
    expect(res.status).toBe(400)
    expect(state.parts[0].Stock_Qty).toBe(5)
    expect(state.txns).toHaveLength(1)
  })

  it('C-02: guards the reversal UPDATE with the live Cas_Version so a concurrent metadata edit is not overwritten', async () => {
    const { db, state } = makeDb({
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 5, Min_Qty: 2, Status: 'IN_STOCK', Cas_Version: 'V1' }],
    })
    let mutated = false
    state.beforeBatch = () => {
      if (!mutated) {
        mutated = true
        state.parts[0].Cas_Version = 'OTHER_WRITER'
      }
    }
    const { res } = await post(
      validBody({ part: { id: 'sp-1', expectedStock: 5, nextStock: 10, status: 'IN_STOCK', fields: { Min_Qty: 3 } } }),
      db,
      await adminToken()
    )

    expect(res.status).toBe(409)
    expect(state.parts[0].Cas_Version).toBe('OTHER_WRITER')
    expect(state.parts[0].Stock_Qty).toBe(5)
    expect(state.parts[0].Min_Qty).toBe(2)
    expect(state.txns).toHaveLength(1)
    const updateSql = state.batchCalls[0].find((sql) => sql.startsWith('UPDATE spareparts'))
    expect(updateSql).toMatch(/Cas_Version IS \?/)
  })
})
