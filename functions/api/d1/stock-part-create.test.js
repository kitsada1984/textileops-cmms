import { describe, it, expect } from 'vitest'
import { onRequestPost } from './stock-part-create.js'
import { createAuthToken } from '../_auth.js'

const AUTH_SECRET = 'stock-part-create-test-secret'

function makeDb({ failUnique = false } = {}) {
  const captures = []
  const db = {
    prepare(sql) {
      const record = { sql, args: [] }
      captures.push(record)
      return {
        sql,
        bind(...args) { record.args = args; this.args = args; return this },
        async first() {
          if (sql.includes('FROM users WHERE id')) {
            return { role: 'admin', status: 'active', permissions: {}, token_version: 0, tokens_revoked_before: null }
          }
          return null
        },
        async run() { return { meta: { changes: 1 } } },
        async all() { return { results: [] } },
      }
    },
    async batch(statements) {
      if (failUnique) throw new Error('UNIQUE constraint failed: spareparts.Part_Code')
      return statements.map((stmt) => {
        if (stmt.sql.startsWith('INSERT INTO spareparts')) {
          return { results: [{ id: stmt.args[0], Part_Code: stmt.args[1], Stock_Qty: 5, Status: 'IN_STOCK' }], meta: { changes: 1 } }
        }
        return { results: [{ id: stmt.args[0], TXN_ID: stmt.args[1] }], meta: { changes: 1 } }
      })
    },
  }
  return { db, captures }
}

function body() {
  return {
    part: { Part_Code: 'SP-NEW', Part_Name_EN: 'New part', Category: 'อะไหล่', Unit: 'pcs', Unit_Price: 10, Location_Store: 'Store', Min_Qty: 0 },
    nextStock: 5,
    status: 'IN_STOCK',
    txn: { TXN_ID: 'SM-NEW-1', TXN_Type: 'RECEIVE', Reference_Type: 'MANUAL' },
  }
}

async function adminToken() {
  return createAuthToken({ AUTH_SECRET }, { uid: 'u-admin', role: 'admin' })
}

describe('stock-part-create endpoint', () => {
  it('creates the part and opening ledger in one batch', async () => {
    const { db } = makeDb()
    const res = await onRequestPost({
      request: new Request('https://x.test/api/d1/stock-part-create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await adminToken()}` },
        body: JSON.stringify(body()),
      }),
      env: { DB: db, AUTH_SECRET },
    })
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.data.Stock_Qty).toBe(5)
    expect(json.txnId).toBeTruthy()
  })

  it('maps a unique part-key failure to 409', async () => {
    const { db } = makeDb({ failUnique: true })
    const res = await onRequestPost({
      request: new Request('https://x.test/api/d1/stock-part-create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await adminToken()}` },
        body: JSON.stringify(body()),
      }),
      env: { DB: db, AUTH_SECRET },
    })
    expect(res.status).toBe(409)
  })
})
