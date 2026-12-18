import { describe, expect, it } from 'vitest'
import { onRequestPost } from './query.js'
import { createAuthToken } from '../_auth.js'

const ENV = { AUTH_SECRET: 'spare-delete-guard-test-secret' }

function makeDb({ spareRows = [], txnRows = [], spareReadThrows = false, txnReadThrows = false, deleteChanges = 1 } = {}) {
  const statements = []
  const db = {
    prepare: (sql) => {
      const record = { sql, args: [] }
      statements.push(record)
      const respond = {
        bind: (...args) => {
          record.args = args
          return respond
        },
        first: async () => {
          if (sql.includes('FROM users WHERE id = ?')) {
            return { role: 'admin', status: 'active', permissions: {}, token_version: 0, tokens_revoked_before: 0 }
          }
          return null
        },
        all: async () => {
          if (sql.startsWith('SELECT * FROM "spareparts"')) {
            if (spareReadThrows) throw new Error('D1 spare read down')
            return { results: spareRows }
          }
          if (sql.includes('FROM stocktransactions')) {
            if (txnReadThrows) throw new Error('D1 stock txn read down')
            return { results: txnRows }
          }
          return { results: [] }
        },
        run: async () => ({ meta: { changes: deleteChanges } }),
      }
      return respond
    },
    batch: async () => [],
  }
  return { db, statements }
}

async function postSpareDelete(db) {
  const token = await createAuthToken(ENV, { uid: 'admin-1', username: 'admin1', role: 'admin', ver: 0 })
  return onRequestPost({
    request: new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        table: 'spareparts',
        action: 'delete',
        filters: [{ column: 'id', op: 'eq', value: 'sp-1' }],
      }),
    }),
    env: { ...ENV, DB: db },
  })
}

describe('A4 server guard: spare part delete', () => {
  it('rejects deleting a spare part with remaining stock and does not delete it', async () => {
    const { db, statements } = makeDb({
      spareRows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 5 }],
    })
    const res = await postSpareDelete(db)

    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toContain('สต็อก')
    expect(statements.some((s) => s.sql.startsWith('DELETE FROM "spareparts"'))).toBe(false)
  })

  it('rejects deleting a zero-stock spare part referenced by stock transactions', async () => {
    const { db, statements } = makeDb({
      spareRows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 0 }],
      txnRows: [{ id: 'txn-1' }],
    })
    const res = await postSpareDelete(db)

    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toContain('ประวัติการเคลื่อนไหว')
    expect(statements.some((s) => s.sql.startsWith('DELETE FROM "spareparts"'))).toBe(false)
  })

  it('allows deleting a zero-stock spare part without stock transactions', async () => {
    const { db, statements } = makeDb({
      spareRows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 0 }],
    })
    const res = await postSpareDelete(db)

    expect(res.status).toBe(200)
    expect(statements.some((s) => s.sql.startsWith('DELETE FROM "spareparts"'))).toBe(true)
  })

  it('rejects when stock/ledger changes between the pre-read and the DELETE', async () => {
    const { db, statements } = makeDb({
      spareRows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 0 }],
      deleteChanges: 0,
    })
    const res = await postSpareDelete(db)

    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toContain('ระหว่างตรวจสอบ')
    const deleteStatement = statements.find((s) => s.sql.startsWith('DELETE FROM "spareparts"'))
    expect(deleteStatement.sql).toContain('"Stock_Qty" = 0')
    expect(deleteStatement.sql).toContain('NOT EXISTS')
    expect(deleteStatement.sql).toContain('stocktransactions.Part_ID = spareparts.id')
  })

  it('fails closed when the sparepart or ledger pre-read fails', async () => {
    const spareFail = makeDb({ spareReadThrows: true })
    const res1 = await postSpareDelete(spareFail.db)
    expect(res1.status).toBe(503)
    expect(spareFail.statements.some((s) => s.sql.startsWith('DELETE FROM "spareparts"'))).toBe(false)

    const txnFail = makeDb({
      spareRows: [{ id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 0 }],
      txnReadThrows: true,
    })
    const res2 = await postSpareDelete(txnFail.db)
    expect(res2.status).toBe(503)
    expect(txnFail.statements.some((s) => s.sql.startsWith('DELETE FROM "spareparts"'))).toBe(false)
  })
})
