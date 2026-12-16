import { describe, it, expect, vi } from 'vitest'
import { onRequestPost, sanitizeRowForRole } from './query.js'
import { createAuthToken } from '../_auth.js'

const AUTH_SECRET = 'round3-query-test-secret'

function makeDb({
  admins = [],
  role = 'admin',
  oldRows = [],
  updatedRows = [],
  deletedRecs = [],
  oldRowsThrows = false,
  deleteRunResult = { meta: { changes: 1 } },
  upsertFirstResult = null,
} = {}) {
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
          if (sql.includes('FROM users WHERE id = ?') && sql.includes('token_version')) {
            return { role, status: 'active', permissions: {}, token_version: 0 }
          }
          if (sql.startsWith('INSERT INTO "users"') && sql.includes('ON CONFLICT')) {
            return upsertFirstResult
          }
          return null
        }),
        all: vi.fn(async () => {
          if (sql.startsWith("SELECT id, username, role, status FROM users WHERE role = 'admin'")) {
            return { results: admins }
          }
          if (sql.startsWith('SELECT * FROM "users"')) {
            if (oldRowsThrows) throw new Error('transient D1 read failure')
            return { results: oldRows.length > 0 ? oldRows : deletedRecs }
          }
          if (sql.startsWith('UPDATE "users"')) {
            return { results: updatedRows }
          }
          if (sql.startsWith('UPDATE "workorders"')) {
            return { results: updatedRows }
          }
          if (sql.startsWith('SELECT * FROM "workorders"')) {
            return { results: oldRows }
          }
          return { results: [] }
        }),
        run: vi.fn(async () => {
          if (sql.startsWith('DELETE FROM "users"')) return deleteRunResult
          return {}
        }),
      }
      return respond
    }),
    batch: vi.fn(async () => []),
  }
  return { db, statements }
}

async function postQuery(env, body, tokenPayload = { uid: 'admin-1', role: 'admin' }) {
  const token = await createAuthToken(env, tokenPayload)
  const res = await onRequestPost({
    request: new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }),
    env,
  })
  return { res, json: await res.json() }
}

describe('round-3 query regressions (A-01 audit PII, A-04/B-04 last-admin)', () => {
  it('A-01: sanitizes technician PII in auditlogs rows whose RecordID is a UUID', () => {
    const rawComment = JSON.stringify([
      {
        id: 'T1',
        Technician_ID: 'T1',
        Name: 'Tech A',
        Phone: '0812345678',
        Line_ID: 'U8ce7b7ddbe9988bb5f83ffc0b383e57e',
        Telegram_ID: 'tg-999',
      },
    ])
    const row = {
      id: 'aud-1',
      Module: 'WORKORDER',
      RecordID: 'b1462e45-29b5-408e-9910-5a6facdcb916',
      OldValue: JSON.stringify({ Comment: rawComment }),
      NewValue: JSON.stringify({ Comment: rawComment }),
    }

    const safe = sanitizeRowForRole('auditlogs', row, 'viewer')

    expect(safe.OldValue).toContain('Tech A')
    expect(safe.OldValue).not.toContain('0812345678')
    expect(safe.OldValue).not.toContain('U8ce7b7ddbe9988bb5f83ffc0b383e57e')
    expect(safe.NewValue).not.toContain('tg-999')
    expect(sanitizeRowForRole('auditlogs', row, 'admin')).toEqual(row)
  })

  it('A-01: redacts technician PII before writing the auditlog row for a UUID-keyed SYS_TECHNICIANS workorder', async () => {
    const rawOld = JSON.stringify([{ id: 'T1', Name: 'Tech A', Phone: '0812345678', Line_ID: 'U123' }])
    const rawNew = JSON.stringify([{ id: 'T1', Name: 'Tech A2', Phone: '0899999999', Line_ID: 'U123' }])
    const sysId = 'b1462e45-29b5-408e-9910-5a6facdcb916'
    const { db, statements } = makeDb({
      oldRows: [{ id: sysId, WO_ID: 'SYS_TECHNICIANS', Comment: rawOld }],
      updatedRows: [{ id: sysId, WO_ID: 'SYS_TECHNICIANS', Comment: rawNew }],
    })
    const env = { AUTH_SECRET, DB: db }

    const { res } = await postQuery(env, {
      table: 'workorders',
      action: 'update',
      filters: [{ column: 'id', op: 'eq', value: sysId }],
      data: { Comment: rawNew },
    })

    expect(res.status).toBe(200)
    const auditInsert = statements.find((s) => s.sql.startsWith('INSERT INTO auditlogs'))
    expect(auditInsert).toBeTruthy()
    const [, , , , , oldValue, newValue] = auditInsert.args
    expect(oldValue).toContain('Tech A')
    expect(newValue).toContain('Tech A2')
    expect(oldValue).not.toContain('0812345678')
    expect(oldValue).not.toContain('U123')
    expect(newValue).not.toContain('0899999999')
    expect(newValue).not.toContain('U123')
  })

  it('B-04: returns 409 instead of 200 empty when oldRows pre-read fails and the atomic guard rejects the update', async () => {
    const { db } = makeDb({
      admins: [
        { id: 'admin-1', username: 'a1', role: 'admin', status: 'active' },
        { id: 'admin-2', username: 'a2', role: 'admin', status: 'active' },
      ],
      oldRowsThrows: true,
      updatedRows: [],
    })
    const env = { AUTH_SECRET, DB: db }

    const { res } = await postQuery(env, {
      table: 'users',
      action: 'update',
      filters: [{ column: 'id', op: 'eq', value: 'admin-1' }],
      data: { role: 'viewer' },
    })

    expect(res.status).toBe(409)
  })

  it('A-04: UPDATE last-admin guard counts targeted admins so a multi-row demotion cannot remove every admin', async () => {
    const admins = [
      { id: 'admin-1', username: 'a1', role: 'admin', status: 'active' },
      { id: 'admin-2', username: 'a2', role: 'admin', status: 'active' },
      { id: 'admin-3', username: 'a3', role: 'admin', status: 'active' },
    ]
    const { db, statements } = makeDb({
      admins,
      oldRows: admins.slice(1),
      updatedRows: [],
    })
    const env = { AUTH_SECRET, DB: db }

    await postQuery(env, {
      table: 'users',
      action: 'update',
      filters: [{ column: 'id', op: 'in', value: ['admin-2', 'admin-3'] }],
      data: { role: 'viewer' },
    })

    const update = statements.find((s) => s.sql.startsWith('UPDATE "users"'))
    expect(update).toBeTruthy()
    const countOf = (update.sql.match(/SELECT COUNT\(\*\) FROM "users"/g) || []).length
    expect(countOf).toBeGreaterThanOrEqual(2)
    expect(update.sql).toContain('AND (')
    expect(update.args).toContain('admin-2')
    expect(update.args.filter((arg) => arg === 'admin-2').length).toBeGreaterThanOrEqual(2)
    expect(update.args.filter((arg) => arg === 'admin-3').length).toBeGreaterThanOrEqual(2)
  })

  it('A-04: DELETE last-admin guard uses targeted-adm-in count and fails closed when pre-read errors', async () => {
    const admins = [
      { id: 'admin-1', username: 'a1', role: 'admin', status: 'active' },
      { id: 'admin-2', username: 'a2', role: 'admin', status: 'active' },
      { id: 'admin-3', username: 'a3', role: 'admin', status: 'active' },
    ]
    const { db, statements } = makeDb({
      admins,
      deletedRecs: admins.slice(1),
      deleteRunResult: { meta: { changes: 2 } },
    })
    const env = { AUTH_SECRET, DB: db }

    const { res } = await postQuery(env, {
      table: 'users',
      action: 'delete',
      filters: [{ column: 'id', op: 'in', value: ['admin-2', 'admin-3'] }],
    })

    expect(res.status).toBe(200)
    const del = statements.find((s) => s.sql.startsWith('DELETE FROM "users"'))
    expect(del).toBeTruthy()
    expect((del.sql.match(/SELECT COUNT\(\*\) FROM "users"/g) || []).length).toBeGreaterThanOrEqual(2)
    expect(del.args.filter((arg) => arg === 'admin-2').length).toBeGreaterThanOrEqual(2)

    const failed = makeDb({ admins, oldRowsThrows: true })
    const failedEnv = { AUTH_SECRET, DB: failed.db }
    const failedRes = await postQuery(failedEnv, {
      table: 'users',
      action: 'delete',
      filters: [{ column: 'id', op: 'eq', value: 'admin-2' }],
    })
    expect(failedRes.res.status).toBeGreaterThanOrEqual(400)
    expect(failed.statements.some((s) => s.sql.startsWith('DELETE FROM "users"'))).toBe(false)
  })

  it('A-04: upsert demotion gets an atomic DO UPDATE guard and reports 409 when the guard blocks it', async () => {
    const admins = [
      { id: 'admin-1', username: 'a1', role: 'admin', status: 'active' },
      { id: 'admin-2', username: 'a2', role: 'admin', status: 'active' },
    ]
    const { db, statements } = makeDb({
      admins,
      upsertFirstResult: null,
    })
    const env = { AUTH_SECRET, DB: db }

    const { res } = await postQuery(env, {
      table: 'users',
      action: 'upsert',
      onConflict: 'id',
      data: { id: 'admin-1', role: 'viewer' },
    })

    expect(res.status).toBe(409)
    const upsert = statements.find((s) => s.sql.startsWith('INSERT INTO "users"'))
    expect(upsert).toBeTruthy()
    expect(upsert.sql).toContain('ON CONFLICT ("id") DO UPDATE SET')
    expect(upsert.sql).toContain('WHERE (')
    expect(upsert.sql).toContain('SELECT COUNT(*) FROM "users"')
  })

  it('A-21: redacts users LINE/profile PII from auditlogs for non-admin readers', () => {
    const oldValue = JSON.stringify({
      full_name: 'Old Name',
      line_user_id: 'U11111111111111111111111111111111',
      line_display_name: 'Line Secret',
      line_picture_url: 'https://profile.line-scdn.net/secret.jpg',
    })
    const row = {
      id: 'aud-u1',
      Module: 'USER',
      RecordID: 'u-target',
      OldValue: oldValue,
      NewValue: oldValue,
    }
    const safe = sanitizeRowForRole('auditlogs', { ...row }, 'viewer')
    expect(safe.OldValue).toContain('Old Name')
    expect(safe.OldValue).not.toContain('U11111111111111111111111111111111')
    expect(safe.OldValue).not.toContain('Line Secret')
    expect(safe.OldValue).not.toContain('profile.line-scdn.net')
    expect(sanitizeRowForRole('auditlogs', { ...row }, 'admin')).toEqual(row)
  })

  it('A-21: strips users LINE/profile PII before writing USER auditlog rows', async () => {
    const oldRow = {
      id: 'u-target',
      username: 'target',
      full_name: 'Old Name',
      role: 'viewer',
      status: 'active',
      line_user_id: 'U22222222222222222222222222222222',
      line_display_name: 'Line Secret',
      line_picture_url: 'https://profile.line-scdn.net/secret2.jpg',
    }
    const newRow = { ...oldRow, full_name: 'New Name', line_display_name: 'New Line Secret' }
    const { db, statements } = makeDb({ oldRows: [oldRow], updatedRows: [newRow] })
    const env = { AUTH_SECRET, DB: db }

    const { res } = await postQuery(env, {
      table: 'users',
      action: 'update',
      filters: [{ column: 'id', op: 'eq', value: 'u-target' }],
      data: { full_name: 'New Name', line_display_name: 'New Line Secret' },
    })

    expect(res.status).toBe(200)
    const auditInsert = statements.find((s) => s.sql.startsWith('INSERT INTO auditlogs'))
    expect(auditInsert).toBeTruthy()
    const [, , , , , oldValue, newValue] = auditInsert.args
    expect(oldValue).toContain('Old Name')
    expect(newValue).toContain('New Name')
    expect(newValue).not.toContain('New Line Secret')
    expect(oldValue).not.toContain('U22222222222222222222222222222222')
    expect(oldValue).not.toContain('Line Secret')
    expect(oldValue).not.toContain('profile.line-scdn.net')
    expect(newValue).not.toContain('U22222222222222222222222222222222')
  })

  it('B-08: batch upsert last-admin guard aborts atomically instead of committing partial rows', async () => {
    const oldRow = { id: 'admin-1', username: 'a1', role: 'admin', status: 'active' }
    const { db, statements } = makeDb({ oldRows: [oldRow], updatedRows: [oldRow] })
    db.batch.mockRejectedValueOnce(new Error('malformed JSON from last_admin_guard'))
    const env = { AUTH_SECRET, DB: db }

    const { res } = await postQuery(env, {
      table: 'users',
      action: 'upsert',
      onConflict: 'id',
      data: [
        { id: 'admin-1', username: 'a1', role: 'viewer' },
        { id: 'user-2', username: 'u2', role: 'viewer' },
      ],
    })

    expect(res.status).toBe(409)
    const batchCalls = statements.filter((s) => s.sql.startsWith('INSERT INTO "users"'))
    expect(batchCalls.length).toBeGreaterThanOrEqual(2)
    expect(batchCalls[0].sql).toContain('CASE WHEN')
    expect(batchCalls[0].sql).toContain('last_admin_guard')
    const auditInserts = statements.filter((s) => s.sql.startsWith('INSERT INTO auditlogs'))
    expect(auditInserts).toHaveLength(0)
  })
})
