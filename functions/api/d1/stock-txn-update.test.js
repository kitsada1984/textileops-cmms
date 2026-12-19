import { describe, it, expect, vi, afterEach } from 'vitest'
import { onRequestPost } from './stock-txn-update.js'
import { createAuthToken } from '../_auth.js'

const AUTH_SECRET = 'stock-txn-update-test-secret'

// A real D1 `SELECT *` row carries every table column; the harness must do the
// same so the endpoint's live-schema filter behaves exactly like production.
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
  ImageUrl: null,
  ImageFingerprint: null,
  ImageEmbedding: null,
  Category: null,
  created_at: '2026-01-01T00:00:00.000Z',
}

function makeDb({
  parts = [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10, Min_Qty: 2, Status: 'IN_STOCK', Cas_Version: null }],
  txns = [{ id: 'tx-1', TXN_ID: 'SM-1', TXN_Type: 'RECEIVE', Part_ID: 'sp-1', Qty_Before: 7, Qty_Change: 3, Qty_After: 10, created_at: '2026-12-01T00:00:00.000Z' }],
  role = 'admin',
  status = 'active',
  permissions = {},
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
    const id = args[setKeys.length]
    const expectedStock = args[setKeys.length + 1]
    const hasVersionGuard = /\b(Cas_Version|updated_at) IS \?/.test(sql)
    const versionGuard = hasVersionGuard ? args[setKeys.length + 2] : undefined
    const row = state.parts.find((r) => String(r.id) === String(id))
    if (!row || Number(row.Stock_Qty) !== Number(expectedStock)) {
      return { results: [], meta: { changes: 0 } }
    }
    if (hasVersionGuard) {
      const column = sql.includes('Cas_Version IS ?') ? 'Cas_Version' : 'updated_at'
      if ((row[column] ?? null) !== (versionGuard ?? null)) {
        return { results: [], meta: { changes: 0 } }
      }
    }
    setKeys.forEach((key, idx) => {
      row[key] = values[idx]
    })
    return { results: [{ ...row }], meta: { changes: 1 } }
  }

  function updateTxn(sql, args) {
    const fields = parseSetKeys(sql)
    const values = args.slice(0, fields.length)
    const hasSnapshotGuard = sql.includes('Qty_Before IS ?') && sql.includes('Qty_After IS ?')
    const txnId = args[fields.length]
    const partId = args[fields.length + 1]
    const guardBefore = hasSnapshotGuard ? args[fields.length + 2] : undefined
    const guardAfter = hasSnapshotGuard ? args[fields.length + 3] : undefined
    const row = state.txns.find(
      (r) => String(r.id) === String(txnId) && String(r.Part_ID) === String(partId)
    )
    if (!row) return { results: [], meta: { changes: 0 } }
    if (hasSnapshotGuard && (Number(row.Qty_Before) !== Number(guardBefore) || Number(row.Qty_After) !== Number(guardAfter))) {
      return { results: [], meta: { changes: 0 } }
    }
    fields.forEach((key, idx) => {
      row[key] = values[idx]
    })
    return { results: [{ ...row }], meta: { changes: 1 } }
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
    return !state.txns.some(
      (r) => String(r.id) === String(txnId) && String(r.Part_ID) === String(partId)
    )
  }

  function executeStatement(sql, args) {
    if (sql.startsWith('UPDATE spareparts')) return updatePart(sql, args)
    if (sql.startsWith('UPDATE stocktransactions')) return updateTxn(sql, args)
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
                return state.txns.find((r) => String(r.id) === String(args[0])) || null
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
    url: 'https://x.test/api/d1/stock-txn-update',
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
      expectedStock: 10,
      nextStock: 12,
      status: 'IN_STOCK',
      fields: { Min_Qty: 3 },
    },
    txn: {
      TXN_Type: 'RECEIVE',
      Reference: 'PO-1',
      Reference_Type: 'PO',
      Note: 'แก้ไขจำนวน',
      Qty_Before: 7,
      Qty_Change: 5,
      Qty_After: 12,
      Unit_Price: 10,
    },
    ...overrides,
  }
}

async function adminToken() {
  return createAuthToken({ AUTH_SECRET }, { uid: 'u-admin', role: 'admin' })
}

describe('stock-txn-update endpoint', () => {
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

  it('updates stock and the ledger row in one batch', async () => {
    const { db, state } = makeDb()
    const { res, body } = await post(validBody(), db, await adminToken())

    expect(res.status).toBe(200)
    expect(body.error).toBeNull()
    expect(state.parts[0].Stock_Qty).toBe(12)
    expect(state.parts[0].Min_Qty).toBe(3)
    expect(state.txns[0].Qty_After).toBe(12)
    expect(state.txns[0].Qty_Change).toBe(5)
    expect(state.txns[0].Note).toBe('แก้ไขจำนวน')
    expect(body.previousPart.Stock_Qty).toBe(10)
    expect(state.batchCalls[0].some((sql) => sql.startsWith('UPDATE stocktransactions'))).toBe(true)
  })

  it('rejects editing a PO-sourced ledger row', async () => {
    const { db, state } = makeDb({
      txns: [{
        id: 'tx-1',
        TXN_ID: 'SM-PO-1',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Qty_Before: 7,
        Qty_Change: 3,
        Qty_After: 10,
        Reference_Type: 'PO',
        created_at: '2026-12-01T00:00:00.000Z',
      }],
    })
    const { res, body } = await post(validBody(), db, await adminToken())

    expect(res.status).toBe(409)
    expect(body.error).toMatch(/ใบสั่งซื้อ/)
    expect(state.parts[0].Stock_Qty).toBe(10)
    expect(state.batchCalls).toHaveLength(0)
  })

  it('allows a stock writer (non-admin)', async () => {
    const { db, state } = makeDb({
      role: 'technician',
      permissions: { stock: ['view', 'edit'] },
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', role: 'technician' })
    const { res } = await post(validBody(), db, token)
    expect(res.status).toBe(200)
    expect(state.parts[0].Stock_Qty).toBe(12)
  })

  it('rejects an add-only stock writer for ledger edits', async () => {
    const { db, state } = makeDb({
      role: 'technician',
      permissions: { stock: ['view', 'add'] },
    })
    const token = await createAuthToken({ AUTH_SECRET }, { uid: 'u-tech', role: 'technician' })
    const { res } = await post(validBody(), db, token)
    expect(res.status).toBe(403)
    expect(state.batchCalls).toHaveLength(0)
  })

  it('rejects a stale stock CAS and rolls the ledger back', async () => {
    const { db, state } = makeDb()
    const { res, body } = await post(
      validBody({ part: { id: 'sp-1', expectedStock: 9, nextStock: 12, status: 'IN_STOCK', fields: {} } }),
      db,
      await adminToken()
    )

    expect(res.status).toBe(409)
    expect(body.error).toMatch(/ถูกแก้ไขโดยผู้ใช้อื่น/)
    expect(state.parts[0].Stock_Qty).toBe(10)
    expect(state.txns[0].Qty_After).toBe(10)
    expect(state.txns[0].Note).toBeNull()
  })

  it('does not let a same-millisecond duplicate clobber the winner ledger', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T00:00:00.000Z'))
    const { db, state } = makeDb()
    const token = await adminToken()

    const first = await post(validBody({ txn: { TXN_Type: 'RECEIVE', Note: 'first writer' } }), db, token)
    const second = await post(validBody({ txn: { TXN_Type: 'RECEIVE', Note: 'second writer' } }), db, token)

    expect(first.res.status).toBe(200)
    expect(second.res.status).toBe(409)
    expect(state.txns[0].Note).toBe('first writer')
    expect(state.parts[0].Stock_Qty).toBe(12)
  })

  it('emits realtime change events for both tables after the atomic edit', async () => {
    const { db, state } = makeDb()
    const { res } = await post(validBody(), db, await adminToken())

    expect(res.status).toBe(200)
    expect(state.changeLogs).toHaveLength(2)
    expect(state.changeLogs[0]).toEqual(
      expect.objectContaining({ table: 'spareparts', action: 'UPDATE', recordId: 'sp-1' })
    )
    expect(state.changeLogs[1]).toEqual(
      expect.objectContaining({ table: 'stocktransactions', action: 'UPDATE', recordId: 'tx-1' })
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
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10, Min_Qty: 2, Status: 'IN_STOCK' }],
    })
    const { res } = await post(validBody(), db, await adminToken())

    expect(res.status).toBe(200)
    expect(state.parts[0].updated_at).toMatch(/_/)
    expect(state.parts[0].Cas_Version).toBeUndefined()
  })

  it('rejects editing when live stock equals the row pre-transaction balance', async () => {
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
    expect(state.batchCalls).toHaveLength(0)
    expect(state.parts[0].Stock_Qty).toBe(13)
    expect(state.txns[0].Qty_After).toBe(10)
  })

  it('allows editing after a previous edit changed the row balances', async () => {
    const { db, state } = makeDb({
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 14, Min_Qty: 2, Status: 'IN_STOCK', Cas_Version: null }],
      txns: [
        { id: 'tx-1', TXN_Type: 'RECEIVE', Part_ID: 'sp-1', Qty_Before: 8, Qty_Change: 6, Qty_After: 14 },
        { id: 'tx-2', TXN_Type: 'ISSUE', Part_ID: 'sp-1', Qty_Before: 15, Qty_Change: -2, Qty_After: 13 },
      ],
    })
    const { res, body } = await post(
      validBody({
        part: { id: 'sp-1', expectedStock: 14, nextStock: 16, status: 'IN_STOCK', fields: {} },
        txn: { TXN_Type: 'RECEIVE', Qty_Before: 8, Qty_Change: 8, Qty_After: 16, Note: 'edited again' },
      }),
      db,
      await adminToken()
    )

    expect(res.status).toBe(200)
    expect(body.data.Stock_Qty).toBe(16)
    expect(state.txns[0].Qty_After).toBe(16)
  })

  it('does not treat null before/after balances as zero', async () => {
    const { db, state } = makeDb({
      parts: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10, Min_Qty: 2, Status: 'IN_STOCK', Cas_Version: null }],
      txns: [{ id: 'tx-1', TXN_Type: 'RECEIVE', Part_ID: 'sp-1', Qty_Before: null, Qty_After: null, Qty_Change: 2 }],
    })
    const { res } = await post(validBody(), db, await adminToken())

    expect(res.status).toBe(200)
    expect(state.parts[0].Stock_Qty).toBe(12)
  })

  it('returns 404 when the ledger row is gone', async () => {
    const { db, state } = makeDb({ txns: [] })
    const { res } = await post(validBody(), db, await adminToken())
    expect(res.status).toBe(404)
    expect(state.parts[0].Stock_Qty).toBe(10)
  })

  it('rejects a ledger row that belongs to another part', async () => {
    const { db, state } = makeDb({
      txns: [{ id: 'tx-1', TXN_ID: 'SM-1', TXN_Type: 'ISSUE', Part_ID: 'sp-other', Qty_After: 4 }],
    })
    const { res } = await post(validBody(), db, await adminToken())
    expect(res.status).toBe(400)
    expect(state.parts[0].Stock_Qty).toBe(10)
    expect(state.txns[0].Part_ID).toBe('sp-other')
  })

  it('rejects unknown ledger fields', async () => {
    const { db } = makeDb()
    const { res } = await post(
      validBody({ txn: { TXN_Type: 'RECEIVE', id: 'tx-hijack' } }),
      db,
      await adminToken()
    )
    expect(res.status).toBe(400)
  })

  it('updates created_at when the edit changes the ledger date', async () => {
    const { db, state } = makeDb()
    const { res } = await post(
      validBody({
        txn: {
          TXN_Type: 'RECEIVE',
          Note: 'ย้ายวันที่',
          created_at: '2026-12-05T03:00:00.000Z',
        },
      }),
      db,
      await adminToken()
    )
    expect(res.status).toBe(200)
    expect(state.txns[0].created_at).toBe('2026-12-05T03:00:00.000Z')
  })

  it('ignores Supabase-only columns missing from the live D1 schema', async () => {
    const { db, state } = makeDb()
    const { res } = await post(
      validBody({
        txn: {
          TXN_Type: 'RECEIVE',
          Note: 'วันที่จากฟอร์ม',
          created_date: '2026-12-05T00:00:00.000Z',
        },
      }),
      db,
      await adminToken()
    )
    expect(res.status).toBe(200)
    expect(state.txns[0].created_date).toBeUndefined()
    expect(state.txns[0].Note).toBe('วันที่จากฟอร์ม')
  })

  it('guards metadata-only concurrent edits via sparepart Cas_Version even when stock is unchanged', async () => {
    const { db, state } = makeDb()
    const token = await adminToken()
    const body = validBody({
      part: { id: 'sp-1', expectedStock: 10, nextStock: 10, status: 'IN_STOCK', fields: {} },
      txn: { TXN_Type: 'RECEIVE', Note: 'metadata only' },
    })
    // Simulate another writer bumping Cas_Version between this request's read
    // and its batch execution by using a stale snapshot in the test harness.
    const originalBatch = db.batch
    let first = true
    db.batch = async (statements) => {
      if (first) {
        first = false
        state.parts[0].Cas_Version = 'OTHER_WRITER'
      }
      return originalBatch(statements)
    }
    const { res } = await post(body, db, token)
    expect(res.status).toBe(409)
    expect(state.txns[0].Note).toBeNull()
  })
})
