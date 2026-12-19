import { describe, it, expect } from 'vitest'
import { onRequestPost } from './stock-txn-update-multi.js'
import { createAuthToken } from '../_auth.js'

const AUTH_SECRET = 'stock-txn-update-multi-test-secret'

function makeDb({ txns, parts, failPartId = null } = {}) {
  const state = {
    txns: txns.map((row) => ({ ...row })),
    parts: parts.map((row) => ({ ...row })),
    batchCalls: 0,
  }

  function updatePart(sql, args) {
    const setClause = sql.match(/SET ([\s\S]*?) WHERE/)[1]
    const keys = setClause.split(', ').map((part) => part.split(' = ?')[0].replace(/"/g, ''))
    const values = args.slice(0, keys.length)
    const id = args[keys.length]
    const expected = Number(args[keys.length + 1])
    const version = args[keys.length + 2]
    const row = state.parts.find((part) => String(part.id) === String(id))
    if (!row || Number(row.Stock_Qty) !== expected) return { results: [], meta: { changes: 0 } }
    const versionColumn = sql.includes('Cas_Version IS ?') ? 'Cas_Version' : 'updated_at'
    if ((row[versionColumn] ?? null) !== (version ?? null)) return { results: [], meta: { changes: 0 } }
    keys.forEach((key, index) => { row[key] = values[index] })
    return { results: [{ ...row }], meta: { changes: 1 } }
  }

  function updateTxn(sql, args) {
    const setClause = sql.match(/SET ([\s\S]*?) WHERE/)[1]
    const keys = setClause.split(', ').map((part) => part.split(' = ?')[0].replace(/"/g, ''))
    const values = args.slice(0, keys.length)
    const index = keys.length
    const txnId = args[index]
    const partId = args[index + 1]
    const row = state.txns.find((txn) => String(txn.id) === String(txnId) && String(txn.Part_ID) === String(partId))
    if (!row) return { results: [], meta: { changes: 0 } }
    keys.forEach((key, keyIndex) => { row[key] = values[keyIndex] })
    return { results: [{ ...row }], meta: { changes: 1 } }
  }

  const db = {
    prepare(sql) {
      const bound = {
        sql,
        args: [],
        bind(...args) { bound.args = args; return bound },
        async first() {
          if (sql.includes('FROM users WHERE id')) {
            return { role: 'admin', status: 'active', permissions: {}, token_version: 0, tokens_revoked_before: null }
          }
          if (sql.startsWith('SELECT * FROM stocktransactions')) {
            return state.txns.find((txn) => String(txn.id) === String(bound.args[0])) || null
          }
          if (sql.startsWith('SELECT * FROM spareparts WHERE id')) {
            return state.parts.find((part) => String(part.id) === String(bound.args[0])) || null
          }
          return null
        },
        async all() { return { results: [] } },
        async run() { return { meta: { changes: 1 } } },
      }
      return bound
    },
    async batch(statements) {
      state.batchCalls += 1
      const snapshot = { parts: state.parts.map((row) => ({ ...row })), txns: state.txns.map((row) => ({ ...row })) }
      const results = []
      try {
        for (const stmt of statements) {
          if (stmt.sql.startsWith('UPDATE spareparts')) {
            const result = updatePart(stmt.sql, stmt.args)
            if (failPartId && String(stmt.args[stmt.args.length - 3]) === failPartId) {
              throw new Error('NOT NULL constraint failed: _d1_change_log.table_name')
            }
            results.push(result)
        } else if (stmt.sql.startsWith('INSERT INTO spareparts')) {
          results.push({ results: [{ id: stmt.args[0], Part_Code: stmt.args[1], Stock_Qty: stmt.args[stmt.args.length - 3] || 3 }], meta: { changes: 1 } })
        } else if (stmt.sql.startsWith('UPDATE stocktransactions')) {
          results.push(updateTxn(stmt.sql, stmt.args))
          } else {
            results.push({ results: [], meta: { changes: 0 } })
          }
        }
      } catch (err) {
        state.parts = snapshot.parts
        state.txns = snapshot.txns
        throw err
      }
      return results
    },
  }
  return { db, state }
}

function body() {
  return {
    txnId: 'tx-1',
    parts: [
      { id: 'sp-1', expectedStock: 10, nextStock: 7, status: 'LOW_STOCK', fields: {} },
      { id: 'sp-2', expectedStock: 5, nextStock: 8, status: 'IN_STOCK', fields: {} },
    ],
    txn: { TXN_Type: 'RECEIVE', Note: 'moved part', Part_Code: 'SP-002' },
  }
}

async function adminToken() {
  return createAuthToken({ AUTH_SECRET }, { uid: 'u-admin', role: 'admin' })
}

describe('stock-txn-update-multi endpoint', () => {
  it('updates multiple parts and the ledger in one D1 batch', async () => {
    const { db, state } = makeDb({
      txns: [{ id: 'tx-1', TXN_Type: 'RECEIVE', Part_ID: 'sp-1', Qty_Before: 7, Qty_After: 10, Qty_Change: 3, Note: null, Cas_Version: null }],
      parts: [
        { id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10, Status: 'IN_STOCK', Cas_Version: 'A' },
        { id: 'sp-2', Part_Code: 'SP-002', Stock_Qty: 5, Status: 'IN_STOCK', Cas_Version: 'B' },
      ],
    })
    const res = await onRequestPost({
      request: new Request('https://x.test/api/d1/stock-txn-update-multi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await adminToken()}` },
        body: JSON.stringify(body()),
      }),
      env: { DB: db, AUTH_SECRET },
    })

    expect(res.status).toBe(200)
    expect(state.parts[0].Stock_Qty).toBe(7)
    expect(state.parts[1].Stock_Qty).toBe(8)
    expect(state.txns[0].Note).toBe('moved part')
    expect(state.batchCalls).toBe(1)
  })

  it('rolls the batch back when a part CAS loses', async () => {
    const { db, state } = makeDb({
      txns: [{ id: 'tx-1', TXN_Type: 'RECEIVE', Part_ID: 'sp-1', Qty_Before: 7, Qty_After: 10, Qty_Change: 3, Note: null }],
      parts: [
        { id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10, Status: 'IN_STOCK', Cas_Version: 'A' },
        { id: 'sp-2', Part_Code: 'SP-002', Stock_Qty: 5, Status: 'IN_STOCK', Cas_Version: 'B' },
      ],
      failPartId: 'sp-2',
    })
    const res = await onRequestPost({
      request: new Request('https://x.test/api/d1/stock-txn-update-multi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await adminToken()}` },
        body: JSON.stringify(body()),
      }),
      env: { DB: db, AUTH_SECRET },
    })

    expect(res.status).toBe(409)
    expect(state.parts[0].Stock_Qty).toBe(10)
    expect(state.txns[0].Note).toBeNull()
  })

  it('creates a destination part inside the same batch', async () => {
    const { db, state } = makeDb({
      txns: [{ id: 'tx-1', TXN_Type: 'RECEIVE', Part_ID: 'sp-1', Qty_Before: 7, Qty_After: 10, Qty_Change: 3, Note: null }],
      parts: [
        { id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10, Status: 'IN_STOCK', Cas_Version: 'A' },
      ],
    })
    const requestBody = {
      txnId: 'tx-1',
      parts: [{ id: 'sp-1', expectedStock: 10, nextStock: 7, status: 'LOW_STOCK', fields: {} }],
      createPart: {
        part: { Part_Code: 'SP-NEW', Part_Name_EN: 'New Part', Category: 'อะไหล่', Location_Store: 'Store', Min_Qty: 0 },
        nextStock: 3,
        status: 'IN_STOCK',
      },
      txn: { TXN_Type: 'RECEIVE', Note: 'moved to new part', Part_Code: 'SP-NEW', Qty_Before: 0, Qty_After: 3, Qty_Change: 3 },
    }
    const res = await onRequestPost({
      request: new Request('https://x.test/api/d1/stock-txn-update-multi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await adminToken()}` },
        body: JSON.stringify(requestBody),
      }),
      env: { DB: db, AUTH_SECRET },
    })
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.createdPart).toEqual(expect.objectContaining({ Part_Code: 'SP-NEW' }))
    expect(state.parts[0].Stock_Qty).toBe(7)
    expect(state.txns[0].Note).toBe('moved to new part')
  })

  it('C5: rejects txn.Part_ID that is not in the updated parts list when createPart is absent', async () => {
    const { db, state } = makeDb({
      txns: [{ id: 'tx-1', TXN_Type: 'RECEIVE', Part_ID: 'sp-1', Qty_Before: 7, Qty_After: 10, Qty_Change: 3, Note: null }],
      parts: [
        { id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10, Status: 'IN_STOCK', Cas_Version: 'A' },
        { id: 'sp-2', Part_Code: 'SP-002', Stock_Qty: 5, Status: 'IN_STOCK', Cas_Version: 'B' },
      ],
    })
    const res = await onRequestPost({
      request: new Request('https://x.test/api/d1/stock-txn-update-multi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await adminToken()}` },
        body: JSON.stringify({
          txnId: 'tx-1',
          parts: [
            { id: 'sp-1', expectedStock: 10, nextStock: 7, status: 'LOW_STOCK', fields: {} },
            { id: 'sp-2', expectedStock: 5, nextStock: 8, status: 'IN_STOCK', fields: {} },
          ],
          txn: { TXN_Type: 'RECEIVE', Part_ID: 'sp-unrelated', Qty_Before: 5, Qty_After: 8, Qty_Change: 3 },
        }),
      }),
      env: { DB: db, AUTH_SECRET },
    })
    expect(res.status).toBe(400)
    expect(state.batchCalls).toBe(0)
  })
})
