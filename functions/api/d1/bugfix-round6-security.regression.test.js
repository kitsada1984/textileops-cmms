import { describe, it, expect, vi } from 'vitest'
import {
  onRequestPost,
  isSecretAppConfigKey,
  redactAppConfigValue,
  sanitizeRowForRole,
} from './query.js'
import { createAuthToken, resolveLiveAuthUser } from '../_auth.js'

const ENV = { AUTH_SECRET: 'round6-security-secret' }

function makeRequest(body, token) {
  return new Request('https://test/api/d1/query', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
}

function makeQueryDb({ userRole = 'technician', permissions = {}, storedKey = 'line_settings', storedValue = '{}', handler = null } = {}) {
  const statements = []
  const liveUser = {
    role: userRole,
    status: 'active',
    permissions: JSON.stringify(permissions),
    token_version: 0,
    tokens_revoked_before: 0,
  }
  const storedRow = {
    id: 'cfg-1',
    key: storedKey,
    value: storedValue,
    updated_at: 'V1',
  }
  const db = {
    prepare: vi.fn((sql) => {
      const rec = { sql, args: [] }
      statements.push(rec)
      const bound = {
        bind: vi.fn((...args) => {
          rec.args = args
          return bound
        }),
        first: vi.fn(async () => {
          if (handler) {
            const out = await handler(sql, rec, 'first')
            if (out !== undefined) return out
          }
          if (sql.startsWith('SELECT role, status, permissions, token_version, tokens_revoked_before FROM users WHERE id = ?')) {
            return liveUser
          }
          if (sql.startsWith('SELECT "key", "value" FROM "appconfigs" WHERE "id" = ? LIMIT 1')) {
            return { key: storedKey, value: storedValue }
          }
          if (sql.startsWith('SELECT "key", "value" FROM "appconfigs"')) {
            return null
          }
          return null
        }),
        all: vi.fn(async () => {
          if (handler) {
            const out = await handler(sql, rec, 'all')
            if (out !== undefined) return out
          }
          if (sql.startsWith('SELECT id, username, role, status FROM users WHERE role = \'admin\'')) {
            return { results: [] }
          }
          if (sql.startsWith('SELECT "key", "value" FROM "appconfigs"')) {
            return { results: [{ key: storedKey, value: storedValue, id: storedRow.id, updated_at: storedRow.updated_at }] }
          }
          if (sql.startsWith('SELECT * FROM "appconfigs"')) {
            return { results: [storedRow] }
          }
          if (sql.startsWith('SELECT * FROM "users"')) {
            return { results: [storedRow] }
          }
          if (sql.startsWith('UPDATE "appconfigs"')) {
            return { results: [{ ...storedRow, ...(rec.args[0] ? { value: rec.args[0] } : {}) }] }
          }
          if (sql.startsWith('UPDATE "users"')) {
            return { results: [{ id: 'u1', role: 'admin', status: 'active' }] }
          }
          if (sql.startsWith('INSERT INTO "users"')) {
            return { results: [{ id: 'u2', role: 'admin', status: 'active' }] }
          }
          return { results: [] }
        }),
        run: vi.fn(async () => {
          if (handler) {
            const out = await handler(sql, rec, 'run')
            if (out !== undefined) return out
          }
          return {}
        }),
      }
      return bound
    }),
  }
  return { db, statements }
}

async function postQuery(db, body, token) {
  const res = await onRequestPost({ request: makeRequest(body, token), env: { ...ENV, DB: db } })
  let json = null
  try { json = await res.json() } catch {}
  return { res, json }
}

describe('round 6 query security regressions', () => {
  it('B-01: non-admin settings editor cannot rewrite LINE auth/security fields but can update ordinary fields', async () => {
    const storedValue = JSON.stringify({
      channel_access_token: 'stored-token',
      channel_secret: 'stored-secret',
      notify_token: 'stored-notify',
      needle_keeper_notify_token: 'stored-keeper-token',
      login_channel_id: 'stored-login-channel',
      login_channel_secret: 'stored-login-secret',
      login_callback_url: 'https://app.example/callback',
      login_default_role: 'viewer',
      login_enabled: true,
      supervisors: [{ name: 'Boss', user_id: 'U_BOSS' }],
      app_base_url: 'https://app.example',
      technicians: [{ name: 'A', user_id: 'U1' }],
      notify_on_new_request: false,
    })
    const { db, statements } = makeQueryDb({
      permissions: { settings: ['view', 'edit'] },
      storedValue,
    })
    const token = await createAuthToken(ENV, { uid: 'u-settings', role: 'technician', permissions: { settings: ['view', 'edit'] } })
    const incoming = {
      channel_access_token: 'attacker-token',
      channel_secret: 'attacker-secret',
      notify_token: 'attacker-notify',
      needle_keeper_notify_token: 'attacker-keeper-token',
      login_channel_id: 'attacker-login-channel',
      login_channel_secret: 'attacker-login-secret',
      login_callback_url: 'https://evil.example/callback',
      login_default_role: 'admin',
      login_enabled: false,
      supervisors: [{ name: 'Attacker', user_id: 'U_EVIL' }],
      app_base_url: 'https://evil.example',
      technicians: [{ name: 'A', user_id: 'U1' }, { name: 'B', user_id: 'U2' }],
      notify_on_new_request: true,
    }
    const { res } = await postQuery(db, {
      table: 'appconfigs',
      action: 'update',
      filters: [{ column: 'key', op: 'eq', value: 'line_settings' }],
      data: { value: JSON.stringify(incoming) },
    }, token)

    expect(res.status).toBe(200)
    const update = statements.find((s) => s.sql.startsWith('UPDATE "appconfigs"'))
    expect(update).toBeTruthy()
    const written = JSON.parse(update.args[0])
    expect(written.channel_access_token).toBe('stored-token')
    expect(written.channel_secret).toBe('stored-secret')
    expect(written.notify_token).toBe('stored-notify')
    expect(written.needle_keeper_notify_token).toBe('stored-keeper-token')
    expect(written.login_channel_id).toBe('stored-login-channel')
    expect(written.login_channel_secret).toBe('stored-login-secret')
    expect(written.login_callback_url).toBe('https://app.example/callback')
    expect(written.login_default_role).toBe('viewer')
    expect(written.login_enabled).toBe(true)
    expect(written.supervisors).toEqual([{ name: 'Boss', user_id: 'U_BOSS' }])
    expect(written.app_base_url).toBe('https://app.example')
    // A2: routing array technicians is now protected from non-admin rewriting.
    expect(written.technicians).toEqual([{ name: 'A', user_id: 'U1' }])
    // Normal operational fields remain editable by a settings editor.
    expect(written.notify_on_new_request).toBe(true)
  })

  it('B-02: secret keys are normalized for case/whitespace and redaction', () => {
    expect(isSecretAppConfigKey('LINE_SETTINGS')).toBe(true)
    expect(isSecretAppConfigKey('  line_settings  ')).toBe(true)
    const redacted = redactAppConfigValue(
      'LINE_SETTINGS',
      JSON.stringify({ channel_access_token: 'secret', admins: ['A'] })
    )
    expect(JSON.parse(redacted).channel_access_token).toBeUndefined()
    const safe = sanitizeRowForRole(
      'appconfigs',
      { key: ' LINE_SETTINGS ', value: JSON.stringify({ channel_access_token: 'secret', admins: ['A'] }) },
      'viewer'
    )
    expect(safe.value).not.toContain('secret')
  })

  it('B-02: non-admin cannot rename an appconfig row (update or upsert)', async () => {
    const token = await createAuthToken(ENV, { uid: 'u-settings', role: 'technician', permissions: { settings: ['view', 'edit'] } })
    const stored = JSON.stringify({ channel_access_token: 'secret-token' })

    const updateDb = makeQueryDb({ permissions: { settings: ['view', 'edit'] }, storedValue: stored })
    const update = await postQuery(updateDb.db, {
      table: 'appconfigs',
      action: 'update',
      filters: [{ column: 'key', op: 'eq', value: 'line_settings' }],
      data: { key: 'LINE_SETTINGS', value: '{}' },
    }, token)
    expect(update.res.status).toBe(403)
    expect(updateDb.statements.some((s) => s.sql.startsWith('UPDATE "appconfigs"'))).toBe(false)

    const upsertDb = makeQueryDb({ permissions: { settings: ['view', 'edit'] }, storedValue: stored })
    const upsert = await postQuery(upsertDb.db, {
      table: 'appconfigs',
      action: 'upsert',
      onConflict: 'id',
      data: { id: 'cfg-1', key: 'foo', value: '{}' },
    }, token)
    expect(upsert.res.status).toBe(403)
  })

  it('B-07: rejects non-object/array protected config payloads instead of wiping stored data', async () => {
    const token = await createAuthToken(ENV, { uid: 'u-settings', role: 'technician', permissions: { settings: ['view', 'edit'], workorders: ['edit'] } })
    for (const bad of [null, 'null', '"text"', '[]', 'not-json']) {
      const { db, statements } = makeQueryDb({ permissions: { settings: ['view', 'edit'] }, storedValue: JSON.stringify({ channel_access_token: 't' }) })
      const { res } = await postQuery(db, {
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'key', op: 'eq', value: 'line_settings' }],
        data: { value: bad },
      }, token)
      expect(res.status).toBe(400)
      expect(statements.some((s) => s.sql.startsWith('UPDATE "appconfigs"'))).toBe(false)
    }

    for (const bad of [null, 'null', '{}', 'not-json']) {
      const { db, statements } = makeQueryDb({ permissions: { workorders: ['edit'] }, storedKey: 'technicians', storedValue: '[{"id":"T1"}]' })
      const { res } = await postQuery(db, {
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'key', op: 'eq', value: 'technicians' }],
        data: { value: bad },
      }, token)
      expect(res.status).toBe(400)
      expect(statements.some((s) => s.sql.startsWith('UPDATE "appconfigs"'))).toBe(false)
    }
  })

  it('A-03: mixed-case Password_Hash and upsert password changes bump token_version and strip revocation fields', async () => {
    const adminToken = await createAuthToken(ENV, { uid: 'admin-1', role: 'admin' })
    const updateDb = makeQueryDb({ userRole: 'admin', permissions: {}, storedKey: 'u1' })
    const update = await postQuery(updateDb.db, {
      table: 'users',
      action: 'update',
      filters: [{ column: 'id', op: 'eq', value: 'u1' }],
      data: { Password_Hash: 'NEWHASH', password_salt: 'SALT', token_version: 0, tokens_revoked_before: 123 },
    }, adminToken)
    expect(update.res.status).toBe(200)
    const updateStmt = updateDb.statements.find((s) => s.sql.startsWith('UPDATE "users"'))
    expect(updateStmt.sql).toMatch(/"?token_version"?\s*=\s*COALESCE\("?token_version"?,\s*0\)\s*\+\s*1/i)
    expect(updateStmt.sql.toLowerCase()).not.toContain('tokens_revoked_before')
    expect(updateStmt.args.map((v) => String(v))).not.toContain('123')

    const upsertDb = makeQueryDb({ userRole: 'admin', permissions: {}, storedKey: 'u2' })
    const upsert = await postQuery(upsertDb.db, {
      table: 'users',
      action: 'upsert',
      onConflict: 'id',
      data: { id: 'u2', username: 'u2', password_hash: 'NEWHASH', token_version: 0, tokens_revoked_before: 123 },
    }, adminToken)
    expect(upsert.res.status).toBe(200)
    const upsertStmt = upsertDb.statements.find((s) => s.sql.startsWith('INSERT INTO "users"'))
    expect(upsertStmt.sql.toLowerCase()).toContain('token_version')
    expect(upsertStmt.sql.toLowerCase()).not.toContain('tokens_revoked_before')
    expect(upsertStmt.sql).toMatch(/token_version.*\+\s*1/i)
    expect(upsertStmt.args.map((v) => String(v))).not.toContain('123')
  })

  it('B-06: workorders editors receive users LINE fields; view-only users do not', async () => {
    const userRow = {
      id: 'u1',
      username: 'line_u1',
      full_name: 'Line User',
      role: 'technician',
      status: 'active',
      line_user_id: 'U_LINE_1',
      line_display_name: 'LINE Display',
      line_picture_url: 'https://img.example/a.jpg',
    }

    const editorDb = makeQueryDb({
      permissions: { workorders: ['view', 'edit'] },
      handler: (sql, rec, method) => {
        if ((sql.startsWith('SELECT * FROM "users"') || sql.startsWith('SELECT * FROM users')) && method === 'all') {
          return { results: [userRow] }
        }
        return undefined
      },
    })
    const editorToken = await createAuthToken(ENV, { uid: 'u-edit', role: 'technician', permissions: { workorders: ['view', 'edit'] } })
    const editor = await postQuery(editorDb.db, { table: 'users', action: 'select' }, editorToken)
    expect(editor.res.status).toBe(200)
    expect(editor.json.data[0].line_user_id).toBe('U_LINE_1')

    const viewerDb = makeQueryDb({
      permissions: { workorders: ['view'] },
      handler: (sql, rec, method) => {
        if ((sql.startsWith('SELECT * FROM "users"') || sql.startsWith('SELECT * FROM users')) && method === 'all') {
          return { results: [userRow] }
        }
        return undefined
      },
    })
    const viewerToken = await createAuthToken(ENV, { uid: 'u-view', role: 'technician', permissions: { workorders: ['view'] } })
    const viewer = await postQuery(viewerDb.db, { table: 'users', action: 'select' }, viewerToken)
    expect(viewer.res.status).toBe(200)
    expect(viewer.json.data[0].line_user_id).toBeUndefined()
    expect(viewer.json.data[0].line_display_name).toBeUndefined()
  })

  it('A-19: invalid filter column identifier returns 400, not 500', async () => {
    const adminDb = makeQueryDb({ userRole: 'admin', permissions: {} })
    const adminToken = await createAuthToken(ENV, { uid: 'admin-1', role: 'admin' })
    const { res, json } = await postQuery(adminDb.db, {
      table: 'machines',
      action: 'select',
      filters: [{ column: 'bad-col', op: 'eq', value: 1 }],
    }, adminToken)
    expect(res.status).toBe(400)
    expect(json.error).toBe('Invalid request')
  })

  it('B-03: resolveLiveAuthUser fails closed when the first query fails for a non-schema reason', async () => {
    let selects = 0
    const db = {
      prepare: (sql) => ({
        bind: () => ({
          first: async () => {
            selects += 1
            if (String(sql).includes('tokens_revoked_before')) throw new Error('D1 transient timeout')
            return { role: 'admin', status: 'active', permissions: '{}', token_version: 0 }
          },
        }),
      }),
    }
    const auth = { uid: 'u1', role: 'admin', ver: 0, iat: 1 }
    const resolved = await resolveLiveAuthUser(db, auth)
    expect(resolved._inactive).toBe(true)
    expect(selects).toBe(1)
  })
})
