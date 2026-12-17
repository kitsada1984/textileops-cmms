import { describe, expect, it } from 'vitest'
import { onRequestPost as appendAuditLog } from './audit-log.js'
import { createAuthToken } from '../_auth.js'

const ENV = { AUTH_SECRET: 'audit-append-test-secret' }

function makeDb(role) {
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
            return { role, status: 'active', permissions: {}, token_version: 0, tokens_revoked_before: 0 }
          }
          return null
        },
        run: async () => ({ meta: { changes: 1 } }),
        all: async () => ({ results: [] }),
      }
      return respond
    },
    batch: async () => [],
  }
  return { db, statements }
}

async function postAppend(db, role, payload, { username = 'tech1', uid = 'u-1' } = {}) {
  const token = await createAuthToken(ENV, { uid, username, role, ver: 0 })
  return appendAuditLog({
    request: new Request('https://test/api/d1/audit-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    }),
    env: { ...ENV, DB: db },
  })
}

describe('audit log append endpoint for non-admin detailed entries', () => {
  it('allows a non-admin to append an audit entry and derives the actor from the token', async () => {
    const { db, statements } = makeDb('technician')
    const res = await postAppend(db, 'technician', {
      Module: 'PM',
      ActionType: 'CHECK_PLAN',
      RecordID: 'MC-01',
      FieldName: 'CenterCheck',
      OldValue: '{"Last_PM_Date":"old"}',
      NewValue: '{"Last_PM_Date":"new"}',
      Comment: 'detailed check plan entry',
      User: 'Administrator',
      id: 'forged-id',
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.error).toBeNull()
    expect(json.data.User).toBe('tech1')
    expect(json.data.id).not.toBe('forged-id')
    const insert = statements.find((s) => s.sql.startsWith('INSERT INTO auditlogs'))
    expect(insert).toBeTruthy()
    expect(insert.args[1]).toBe('PM')
    expect(insert.args[2]).toBe('CHECK_PLAN')
    expect(insert.args[3]).toBe('MC-01')
    expect(insert.args[7]).toBe('tech1')
    expect(insert.args[8]).toBe('detailed check plan entry')
  })

  it('rejects viewer accounts', async () => {
    const { db, statements } = makeDb('viewer')
    const res = await postAppend(db, 'viewer', { Module: 'PM', ActionType: 'CHECK_PLAN' })

    expect(res.status).toBe(403)
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO auditlogs'))).toBe(false)
  })

  it('rejects payloads without Module or ActionType', async () => {
    const { db, statements } = makeDb('technician')
    const res = await postAppend(db, 'technician', { Module: '', ActionType: 'CHECK_PLAN' })

    expect(res.status).toBe(400)
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO auditlogs'))).toBe(false)
  })

  it('rejects non-string field values instead of storing forged objects', async () => {
    const { db, statements } = makeDb('technician')
    const res = await postAppend(db, 'technician', {
      Module: 'PM',
      ActionType: 'CHECK_PLAN',
      OldValue: { forged: true },
    })

    expect(res.status).toBe(400)
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO auditlogs'))).toBe(false)
  })
})
