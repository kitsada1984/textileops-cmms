import { beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequestPost } from './query.js'
import { createAuthToken } from '../_auth.js'

const ENV = { AUTH_SECRET: 'audit-write-test-secret' }

function makeDb(role) {
  const statements = []
  const db = {
    prepare: vi.fn((sql) => {
      const record = { sql, args: [] }
      statements.push(record)
      const respond = {
        bind: vi.fn((...args) => {
          record.args = args
          return respond
        }),
        first: vi.fn(async () => {
          if (sql.includes('FROM users WHERE id = ?')) {
            return { role, status: 'active', permissions: {}, token_version: 0, tokens_revoked_before: null }
          }
          if (sql.startsWith('INSERT INTO "auditlogs"')) {
            return { id: 'audit-1', ...(record.args ? {} : {}) }
          }
          return null
        }),
        all: vi.fn(async () => ({ results: [] })),
        run: vi.fn(async () => ({ meta: { changes: 1 } })),
      }
      return respond
    }),
    batch: vi.fn(async () => []),
  }
  return { db, statements }
}

async function postAuditInsert(db, role, payload, { uid = 'u-1' } = {}) {
  const token = await createAuthToken(ENV, { uid, role, username: uid })
  const res = await onRequestPost({
    request: new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ table: 'auditlogs', action: 'insert', data: payload }),
    }),
    env: { ...ENV, DB: db },
  })
  return res
}

describe('AO-14: audit log inserts are server/admin only', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects a non-admin direct auditlog insert and writes no row', async () => {
    const { db, statements } = makeDb('technician')
    const res = await postAuditInsert(db, 'technician', {
      Module: 'PM',
      ActionType: 'DELETE',
      RecordID: 'FORGED',
      User: 'Administrator',
      Comment: 'forged',
    })

    expect(res.status).toBe(403)
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO "auditlogs"'))).toBe(false)
  })

  it('rejects a permissionless user direct auditlog insert', async () => {
    const { db, statements } = makeDb('user')
    const res = await postAuditInsert(db, 'user', { Module: 'AUTH', ActionType: 'LOGIN' })

    expect(res.status).toBe(403)
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO "auditlogs"'))).toBe(false)
  })

  it('rejects admin direct auditlog writes through the generic API', async () => {
    const { db, statements } = makeDb('admin')
    const res = await postAuditInsert(db, 'admin', { Module: 'PM', ActionType: 'CHECK_PLAN', RecordID: 'r1' })

    expect(res.status).toBe(403)
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO "auditlogs"'))).toBe(false)
  })
})
