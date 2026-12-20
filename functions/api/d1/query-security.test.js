import { describe, it, expect } from 'vitest'
import {
  isSecretAppConfigKey,
  redactAppConfigValue,
  sanitizeRowForRole,
  canWriteTable,
  canCountWithFilters,
  wouldRemoveLastActiveAdmin,
  mergeTechnicianPiiValue,
  onRequestPost,
} from './query.js'
import { createAuthToken } from '../_auth.js'

function adminGuardDb(admins = []) {
  return {
    prepare: vi.fn((sql) => ({
      bind: vi.fn(() => ({
        all: vi.fn(async () => ({ results: sql.includes('FROM users') ? admins : [] })),
        first: vi.fn(async () => null),
        run: vi.fn(async () => ({})),
      })),
    })),
  }
}

describe('query.js server-side data guards (TDD)', () => {
  it('detects secret-bearing appconfig keys', () => {
    expect(isSecretAppConfigKey('line_settings')).toBe(true)
    expect(isSecretAppConfigKey('telegram_settings')).toBe(true)
    expect(isSecretAppConfigKey('gemini_settings')).toBe(true)
    expect(isSecretAppConfigKey('cfg_cloudflare_api_token')).toBe(true)
    expect(isSecretAppConfigKey('LINE_CHANNEL_SECRET')).toBe(true)
    expect(isSecretAppConfigKey('google_api_key')).toBe(true)
    expect(isSecretAppConfigKey('line_login_session_abc')).toBe(true)
    expect(isSecretAppConfigKey('line_magic_xyz')).toBe(true)
    expect(isSecretAppConfigKey('line_exchange_abc')).toBe(true)
    expect(isSecretAppConfigKey('cfg_line_login_session_123')).toBe(true)
    expect(isSecretAppConfigKey('technicians')).toBe(false)
    expect(isSecretAppConfigKey('center_checks')).toBe(false)
    expect(isSecretAppConfigKey('kpi_settings')).toBe(false)
  })

  it('strips password hashes from users rows for non-admin', () => {
    const row = { id: 'u1', username: 'a', password_hash: 'H', password_salt: 'S', role: 'viewer' }
    expect(sanitizeRowForRole('users', { ...row }, 'viewer')).toEqual({ id: 'u1', username: 'a', role: 'viewer' })
    expect(sanitizeRowForRole('users', { ...row }, 'technician')).not.toHaveProperty('password_hash')
    expect(sanitizeRowForRole('users', { ...row }, 'admin')).toEqual(row)
  })

  it('redacts secret subfields but keeps operational data for non-admin', () => {
    const line = { key: 'line_settings', value: JSON.stringify({ channel_secret: 's', channel_access_token: 't', technicians: [{ name: 'A' }] }) }
    const out = sanitizeRowForRole('appconfigs', { ...line }, 'viewer')
    const parsed = JSON.parse(out.value)
    expect(parsed.channel_secret).toBeUndefined()
    expect(parsed.channel_access_token).toBeUndefined()
    expect(parsed.technicians).toEqual([{ name: 'A' }])
    expect(sanitizeRowForRole('appconfigs', { ...line }, 'admin')).toEqual(line)
  })

  it('drops whole-row secrets for non-admin', () => {
    const tok = { key: 'cfg_cloudflare_api_token', value: 'tok123' }
    expect(sanitizeRowForRole('appconfigs', { ...tok }, 'viewer')).toBeNull()
    expect(sanitizeRowForRole('appconfigs', { ...tok }, 'admin')).toEqual(tok)
  })

  it('denies non-admin writes touching secret keys, allows operational keys', () => {
    expect(canWriteTable('viewer', 'users', 'update')).toBe(false)
    expect(canWriteTable('technician', 'users', 'update')).toBe(false)
    expect(canWriteTable('admin', 'users', 'update')).toBe(true)
    expect(canWriteTable('technician', 'spareparts', 'update')).toBe(false)
    expect(canWriteTable('technician', 'spareparts', 'update', {}, [], { spareparts: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'spareparts', 'update', {}, [], { stock: ['edit'] })).toBe(true)
    expect(canWriteTable('technician', 'spareparts', 'delete', {}, [], { spareparts: ['view', 'edit'] })).toBe(false)
    expect(canWriteTable('technician', 'stocktransactions', 'delete', {}, [], { stock: ['view'] })).toBe(false)
    expect(canWriteTable('technician', 'stocktransactions', 'delete', {}, [], { stock: ['view', 'delete'] })).toBe(true)
    expect(canWriteTable('technician', 'stocktransactions', 'insert', {}, [], { stock: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'spareparts', 'insert', {}, [], { spareparts: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'stocktransactions', 'insert', {}, [], { stock: ['view'] })).toBe(false)
    expect(canWriteTable('viewer', 'spareparts', 'update')).toBe(false)
    expect(canWriteTable('technician', 'appconfigs', 'upsert', ['line_settings'])).toBe(false)
    expect(canWriteTable('technician', 'appconfigs', 'upsert', ['technicians'])).toBe(false)
    expect(canWriteTable('technician', 'appconfigs', 'upsert', ['technicians'], [], { workorders: ['edit'] })).toBe(true)
    expect(canWriteTable('admin', 'appconfigs', 'upsert', ['line_settings'])).toBe(true)
  })

  it('A-3: needlestock/workorders editors can update line_settings/telegram_settings but not other secret keys', () => {
    expect(canWriteTable('technician', 'appconfigs', 'update', { key: 'line_settings' }, [], { needlestock: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'appconfigs', 'update', { key: 'telegram_settings' }, [], { workorders: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'appconfigs', 'upsert', { key: 'line_settings' }, [], { workorders: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'appconfigs', 'insert', { key: 'line_settings' }, [], { needlestock: ['view', 'edit'] })).toBe(true)
    // add-only / delete-only grants cannot write settings rows
    expect(canWriteTable('technician', 'appconfigs', 'update', { key: 'line_settings' }, [], { needlestock: ['view', 'add'] })).toBe(false)
    expect(canWriteTable('technician', 'appconfigs', 'insert', { key: 'line_settings' }, [], { workorders: ['view', 'add'] })).toBe(false)
    expect(canWriteTable('technician', 'appconfigs', 'delete', { key: 'line_settings' }, [], { workorders: ['view', 'delete'] })).toBe(false)
    // unrelated secret config keys are still settings-edit only
    expect(canWriteTable('technician', 'appconfigs', 'update', { key: 'gemini_settings' }, [], { needlestock: ['view', 'edit'] })).toBe(false)
    expect(canWriteTable('technician', 'appconfigs', 'update', { key: 'track_needle_config' }, [], { needlestock: ['view', 'edit'] })).toBe(true)
  })

  it('keeps audit logs server-written for non-admins and permission-gates purchasing writes (AO-14)', () => {
    expect(canWriteTable('technician', 'auditlogs', 'insert')).toBe(false)
    expect(canWriteTable('technician', 'auditlogs', 'update')).toBe(false)
    expect(canWriteTable('technician', 'auditlogs', 'delete')).toBe(false)
    expect(canWriteTable('technician', 'auditlogs', 'upsert')).toBe(false)
    expect(canWriteTable('admin', 'auditlogs', 'insert')).toBe(true)
    expect(canWriteTable('technician', 'purchaseorders', 'update', {}, [], { purchasing: ['view'] })).toBe(false)
    expect(canWriteTable('technician', 'purchaseorders', 'update', {}, [], null)).toBe(false)
    expect(canWriteTable('technician', 'purchaseorders', 'update', {}, [], {})).toBe(false)
    expect(canWriteTable('technician', 'purchaseorders', 'delete', {}, [], { purchasing: ['view'] })).toBe(false)
    expect(canWriteTable('technician', 'purchaseorders', 'update', {}, [], { purchasing: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'purchaseorders', 'delete', {}, [], { purchasing: ['view', 'delete'] })).toBe(true)
  })

  it('extracts secret keys from array payloads instead of stringifying records', () => {
    expect(canWriteTable('technician', 'appconfigs', 'insert', [{ key: 'line_settings', value: '{}' }])).toBe(false)
    expect(canWriteTable('technician', 'appconfigs', 'insert', [{ key: 'technicians', value: '[]' }], [], { workorders: ['add'] })).toBe(true)
  })

  it('redacts technician and line-contact PII for non-admin readers', () => {
    const technicians = {
      key: 'technicians',
      value: JSON.stringify([
        { id: 't1', Name: 'A', SkillLevel: 'Senior', Phone: '0800000000', Line_ID: 'U123', Telegram_ID: 'tg1' },
      ]),
    }
    const safeTech = JSON.parse(sanitizeRowForRole('appconfigs', { ...technicians }, 'viewer').value)[0]
    expect(safeTech.Name).toBe('A')
    expect(safeTech.Phone).toBeUndefined()
    expect(safeTech.Line_ID).toBeUndefined()
    expect(safeTech.Telegram_ID).toBeUndefined()

    const contacts = {
      key: 'line_contacts',
      value: JSON.stringify([{ user_id: 'U999', name: 'Contact', picture_url: 'p' }]),
    }
    const safeContact = JSON.parse(sanitizeRowForRole('appconfigs', { ...contacts }, 'viewer').value)[0]
    expect(safeContact.name).toBe('Contact')
    expect(safeContact.user_id).toBeUndefined()
  })

  it('redactAppConfigValue is a pure redactor', () => {
    expect(redactAppConfigValue('technicians', '[]')).toBe('[]')
    expect(redactAppConfigValue('cfg_cloudflare_api_token', 'tok')).toBeNull()
  })

  it('enforces table and column guards case-insensitively (USERS / AppConfigs / Key)', () => {
    const userRow = { id: 'u1', username: 'a', password_hash: 'H', password_salt: 'S', role: 'viewer' }
    expect(sanitizeRowForRole('USERS', { ...userRow }, 'viewer')).toEqual({ id: 'u1', username: 'a', role: 'viewer' })
    const secretCfg = { Key: 'line_settings', value: JSON.stringify({ channel_secret: 's', technicians: [] }) }
    const redacted = JSON.parse(sanitizeRowForRole('AppConfigs', secretCfg, 'viewer').value)
    expect(redacted.channel_secret).toBeUndefined()
    expect(canWriteTable('technician', 'Users', 'update')).toBe(false)
    expect(canWriteTable('technician', 'AppConfigs', 'upsert', { Key: 'line_settings', value: '{}' })).toBe(false)
    expect(canWriteTable('technician', 'AppConfigs', 'update', {}, [{ column: 'KEY', op: 'eq', value: 'telegram_settings' }])).toBe(false)
  })

  it('strips uppercase hash projections and redacts uppercase VALUE aliases', () => {
    const upperUser = { ID: 'u1', PASSWORD_HASH: 'H', PASSWORD_SALT: 'S', ROLE: 'viewer' }
    expect(sanitizeRowForRole('users', upperUser, 'viewer')).toEqual({ ID: 'u1', ROLE: 'viewer' })
    const upperCfg = { KEY: 'line_settings', VALUE: JSON.stringify({ channel_secret: 'sec', technicians: [] }) }
    const out = sanitizeRowForRole('appconfigs', upperCfg, 'viewer')
    expect(JSON.parse(out.VALUE).channel_secret).toBeUndefined()
    expect(sanitizeRowForRole('appconfigs', { KEY: 'cfg_cloudflare_api_token', VALUE: 'tok' }, 'viewer')).toBeNull()
  })

  it('returns 400 instead of 500 for invalid client filter operators', async () => {
    const db = {
      prepare: vi.fn(() => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => ({ role: 'admin', status: 'active', permissions: {} })),
          all: vi.fn(async () => ({ results: [] })),
          run: vi.fn(async () => ({})),
        })),
      })),
    }
    const env = { AUTH_SECRET: 'test-sec', DB: db }
    const token = await createAuthToken(env, { uid: 'admin-1', role: 'admin' })
    const res = await onRequestPost({
      request: new Request('https://test/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          table: 'machines',
          action: 'select',
          filters: [{ column: 'id', op: 'nope', value: 1 }],
        }),
      }),
      env,
    })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('Invalid request')
  })

  it('blocks deleting the last active admin through the query API', async () => {
    const db = {
      prepare: vi.fn((sql) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => ({ role: 'admin', status: 'active', permissions: {} })),
          all: vi.fn(async () => ({
            results: sql.includes('FROM users') ? [{ id: 'admin-1', role: 'admin', status: 'active' }] : [],
          })),
          run: vi.fn(async () => ({})),
        })),
      })),
    }
    const env = { AUTH_SECRET: 'test-sec', DB: db }
    const adminToken = await createAuthToken(env, { uid: 'admin-1', role: 'admin' })
    const res = await onRequestPost({
      request: new Request('https://test/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          table: 'users',
          action: 'delete',
          filters: [{ column: 'id', op: 'eq', value: 'admin-1' }],
        }),
      }),
      env,
    })
    expect(res.status).toBe(409)
  })

  it('blocks upsert demotion of the last active admin (id and username targets)', async () => {
    const db = adminGuardDb([{ id: 'admin-1', username: 'Admin', role: 'admin', status: 'active' }])

    await expect(
      wouldRemoveLastActiveAdmin(db, 'upsert', { id: 'admin-1', role: 'viewer' }, [], 'id')
    ).resolves.toBe(true)
    await expect(
      wouldRemoveLastActiveAdmin(db, 'upsert', { username: ' ADMIN ', role: 'viewer' }, [], 'username')
    ).resolves.toBe(true)
    await expect(
      wouldRemoveLastActiveAdmin(db, 'upsert', { id: 'admin-1', status: 'inactive' }, [], 'id')
    ).resolves.toBe(true)
  })

  it('blocks update/delete by id or case-insensitive username when it removes the last admin', async () => {
    const db = adminGuardDb([{ id: 'admin-1', username: 'Admin', role: 'admin', status: 'active' }])

    await expect(
      wouldRemoveLastActiveAdmin(db, 'update', { role: 'viewer' }, [{ column: 'id', op: 'eq', value: 'admin-1' }])
    ).resolves.toBe(true)
    await expect(
      wouldRemoveLastActiveAdmin(db, 'update', { status: 'inactive' }, [{ column: 'username', op: 'eq', value: 'ADMIN' }])
    ).resolves.toBe(true)
    await expect(
      wouldRemoveLastActiveAdmin(db, 'delete', null, [{ column: 'username', op: 'eq', value: 'admin' }])
    ).resolves.toBe(true)
    await expect(
      wouldRemoveLastActiveAdmin(db, 'delete', null, [{ column: 'id', op: 'in', value: ['user-2', 'admin-1'] }])
    ).resolves.toBe(true)
  })

  it('leaves other users and non-privilege edits unaffected', async () => {
    const db = adminGuardDb([{ id: 'admin-1', username: 'Admin', role: 'admin', status: 'active' }])

    await expect(
      wouldRemoveLastActiveAdmin(db, 'update', { role: 'viewer' }, [{ column: 'id', op: 'eq', value: 'user-2' }])
    ).resolves.toBe(false)
    await expect(
      wouldRemoveLastActiveAdmin(db, 'delete', null, [{ column: 'id', op: 'eq', value: 'user-2' }])
    ).resolves.toBe(false)
    await expect(
      wouldRemoveLastActiveAdmin(db, 'update', { full_name: 'Renamed' }, [{ column: 'id', op: 'eq', value: 'admin-1' }])
    ).resolves.toBe(false)
    await expect(
      wouldRemoveLastActiveAdmin(db, 'upsert', { id: 'user-2', role: 'viewer' }, [], 'id')
    ).resolves.toBe(false)
  })

  it('fails closed when a demotion cannot identify its target safely', async () => {
    const db = adminGuardDb([{ id: 'admin-1', username: 'Admin', role: 'admin', status: 'active' }])

    await expect(
      wouldRemoveLastActiveAdmin(db, 'update', { role: 'viewer' }, [{ column: 'role', op: 'eq', value: 'admin' }])
    ).resolves.toBe(true)
    await expect(
      wouldRemoveLastActiveAdmin(db, 'delete', null, [{ column: 'username', op: 'like', value: 'adm%' }])
    ).resolves.toBe(true)
  })

  it('blocks PascalCase role/status keys and bulk demotion of all admins', async () => {
    const one = adminGuardDb([{ id: 'admin-1', username: 'Admin', role: 'admin', status: 'active' }])
    await expect(
      wouldRemoveLastActiveAdmin(one, 'update', { Role: 'viewer' }, [{ column: 'id', op: 'eq', value: 'admin-1' }])
    ).resolves.toBe(true)
    await expect(
      wouldRemoveLastActiveAdmin(one, 'update', { Status: 'inactive' }, [{ column: 'id', op: 'eq', value: 'admin-1' }])
    ).resolves.toBe(true)

    const two = adminGuardDb([
      { id: 'admin-1', username: 'Admin1', role: 'admin', status: 'active' },
      { id: 'admin-2', username: 'Admin2', role: 'admin', status: 'active' },
    ])
    await expect(
      wouldRemoveLastActiveAdmin(two, 'update', { role: 'viewer' }, [{ column: 'id', op: 'in', value: ['admin-1', 'admin-2'] }])
    ).resolves.toBe(true)
    await expect(
      wouldRemoveLastActiveAdmin(two, 'delete', null, [{ column: 'id', op: 'in', value: ['admin-1', 'admin-2'] }])
    ).resolves.toBe(true)
    await expect(
      wouldRemoveLastActiveAdmin(two, 'update', { role: 'viewer' }, [{ column: 'id', op: 'eq', value: 'admin-1' }])
    ).resolves.toBe(false)
    await expect(
      wouldRemoveLastActiveAdmin(two, 'delete', null, [{ column: 'id', op: 'eq', value: 'admin-1' }])
    ).resolves.toBe(false)
    await expect(
      wouldRemoveLastActiveAdmin(one, 'upsert', { email: 'admin@x', role: 'viewer' }, [], 'email')
    ).resolves.toBe(true)
  })

  it('returns 409 when the query API upsert demotes the last active admin', async () => {
    const db = {
      prepare: vi.fn((sql) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => ({ role: 'admin', status: 'active', permissions: {}, token_version: 0 })),
          all: vi.fn(async () => ({
            results: sql.includes('FROM users')
              ? [{ id: 'admin-1', username: 'admin', role: 'admin', status: 'active' }]
              : [],
          })),
          run: vi.fn(async () => ({})),
        })),
      })),
    }
    const env = { AUTH_SECRET: 'test-sec', DB: db }
    const adminToken = await createAuthToken(env, { uid: 'admin-1', role: 'admin' })
    const res = await onRequestPost({
      request: new Request('https://test/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          table: 'users',
          action: 'upsert',
          onConflict: 'id',
          data: { id: 'admin-1', role: 'viewer' },
        }),
      }),
      env,
    })
    expect(res.status).toBe(409)
  })

  it('preserves missing-column details so the client schema retry can strip them', async () => {
    const db = {
      prepare: vi.fn((sql) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => (sql.includes('FROM users') ? { role: 'admin', status: 'active', permissions: {}, token_version: 0 } : null)),
          all: vi.fn(async () => {
            if (sql.includes('UPDATE "workorders"')) throw new Error('no such column: CompletedBy')
            return { results: [] }
          }),
          run: vi.fn(async () => ({})),
        })),
      })),
    }
    const env = { AUTH_SECRET: 'test-sec', DB: db }
    const token = await createAuthToken(env, { uid: 'admin-1', role: 'admin' })
    const res = await onRequestPost({
      request: new Request('https://test/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          table: 'workorders',
          action: 'update',
          filters: [{ column: 'id', op: 'eq', value: 'wo-1' }],
          data: { CompletedBy: 'x' },
        }),
      }),
      env,
    })

    expect(res.status).toBe(500)
    expect((await res.json()).error).toContain('CompletedBy')
  })

  it('blocks non-admin COUNT(*) oracle filters on users password hashes and appconfigs value/secrets', async () => {
    expect(canCountWithFilters('viewer', 'users', [{ column: 'password_hash', op: 'like', value: 'a%' }])).toBe(false)
    expect(canCountWithFilters('technician', 'users', [{ column: 'PASSWORD_SALT', op: 'eq', value: 'x' }])).toBe(false)
    expect(canCountWithFilters('viewer', 'users', [{ column: 'role', op: 'eq', value: 'admin' }])).toBe(true)
    expect(canCountWithFilters('viewer', 'appconfigs', [{ column: 'key', op: 'eq', value: 'telegram_settings' }, { column: 'value', op: 'like', value: '%8%' }])).toBe(false)
    expect(canCountWithFilters('viewer', 'appconfigs', [{ column: 'key', op: 'like', value: '%settings%' }])).toBe(false)
    expect(canCountWithFilters('viewer', 'appconfigs', [{ column: 'key', op: 'eq', value: 'technicians' }])).toBe(true)
    expect(canCountWithFilters('admin', 'users', [{ column: 'password_hash', op: 'like', value: 'a%' }])).toBe(true)

    const env = {
      AUTH_SECRET: 'test-sec',
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => ({ role: 'viewer', status: 'active', count: 1 }),
            all: async () => ({ results: [] }),
          }),
        }),
      },
    }
    const viewerToken = await createAuthToken(env, { uid: 'u-v', role: 'viewer' })
    const res = await onRequestPost({
      request: new Request('https://test/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewerToken}` },
        body: JSON.stringify({
          table: 'users',
          action: 'count',
          filters: [{ column: 'password_hash', op: 'like', value: 'a%' }],
        }),
      }),
      env,
    })
    expect(res.status).toBe(403)
  })
})

// ── Technician PII preservation (B1 server half) + legacy row redaction (B14) ──
const TECH_LIVE_ONE = JSON.stringify([
  {
    id: 'T1',
    Technician_ID: 'T1',
    Name: 'A',
    SkillLevel: 'Senior',
    Status: 'ACTIVE',
    Phone: '081',
    Line_ID: 'U1',
    line_id: 'U1',
    Telegram_ID: 'tg1',
    User_ID: 'u1',
  },
])

const TECH_LIVE_TWO = JSON.stringify([
  { id: 'T1', Technician_ID: 'T1', Name: 'A', Phone: '081', Line_ID: 'U1' },
  { id: 'T2', Technician_ID: 'T2', Name: 'B', Phone: '082', Line_ID: 'U2' },
])

const TECH_INCOMING_ONE = JSON.stringify([
  { id: 'T1', Technician_ID: 'T1', Name: 'A', SkillLevel: 'Senior', Status: 'ACTIVE', Phone: '', Line_ID: '', Telegram_ID: '', User_ID: '' },
  { id: 'T2', Technician_ID: 'T2', Name: 'B' },
])

// Records every prepared statement + bound args so a test can assert on the SQL
// that actually ran (e.g. "no UPDATE happened").
function techniciansDb({ liveRows, liveValue, role = 'technician' }) {
  const statements = []
  const db = {
    prepare: vi.fn((sql) => {
      const record = { sql, args: [] }
      statements.push(record)
      const rows = () => {
        if (sql.startsWith('SELECT "key"')) return { results: liveRows }
        if (sql.startsWith('SELECT *')) return { results: [{ id: 'cfg-tech', key: 'technicians', value: liveValue }] }
        if (sql.startsWith('UPDATE')) return { results: [{ id: 'cfg-tech', key: 'technicians', value: record.args[0] }] }
        return { results: [] }
      }
      const respond = () => ({
        all: vi.fn(async () => rows()),
        first: vi.fn(async () => (sql.includes('FROM users') ? { role, status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit', 'delete'], machines: ['view', 'add', 'edit', 'delete'], cylinders: ['view', 'add', 'edit', 'delete'], pm: ['view', 'add', 'edit', 'delete'], designbom: ['view', 'add', 'edit', 'delete'], needlestock: ['view', 'add', 'edit', 'delete'], spareparts: ['view', 'add', 'edit', 'delete'], purchasing: ['view', 'add', 'edit', 'delete'], stock: ['view', 'add', 'edit', 'delete'], settings: ['view', 'add', 'edit', 'delete'], webbuilder: ['view', 'add', 'edit', 'delete'], reports: ['view', 'add', 'edit', 'delete'], logs: ['view', 'add', 'edit', 'delete'] }), token_version: 0 } : undefined)),
        run: vi.fn(async () => ({})),
      })
      return {
        bind: vi.fn((...args) => {
          record.args = args
          return respond()
        }),
        ...respond(),
      }
    }),
  }
  return { db, statements }
}

async function updateTechniciansViaApi({ liveRows, liveValue, value }) {
  const { db, statements } = techniciansDb({ liveRows, liveValue })
  const env = { AUTH_SECRET: 'test-sec', DB: db }
  const token = await createAuthToken(env, {
    uid: 'u1',
    role: 'technician',
    permissions: { workorders: ['add', 'edit', 'delete'] },
  })
  const res = await onRequestPost({
    request: new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'cfg-tech' }],
        data: { value },
      }),
    }),
    env,
  })
  return { res, json: await res.json(), statements }
}

describe('technician PII merge on non-admin writes (B1 server half)', () => {
  it('merges stored technician PII back into a non-admin technicians write', () => {
    const merged = JSON.parse(mergeTechnicianPiiValue(TECH_INCOMING_ONE, TECH_LIVE_ONE))
    const t1 = merged.find((t) => t.id === 'T1')
    expect(t1.Name).toBe('A')
    expect(t1.SkillLevel).toBe('Senior')
    expect(t1.Phone).toBe('081')
    expect(t1.Line_ID).toBe('U1')
    expect(t1.line_id).toBe('U1')
    expect(t1.Telegram_ID).toBe('tg1')
    expect(t1.User_ID).toBe('u1')
    expect(merged.find((t) => t.id === 'T2')).toEqual({ id: 'T2', Technician_ID: 'T2', Name: 'B' })
  })

  it('does not resurrect a technician deleted by a non-admin', () => {
    const merged = JSON.parse(
      mergeTechnicianPiiValue(JSON.stringify([{ id: 'T1', Name: 'A' }]), TECH_LIVE_TWO)
    )
    expect(merged).toHaveLength(1)
    expect(merged.some((t) => t.id === 'T2')).toBe(false)
  })

  it('keeps an explicitly cleared PII value for an admin-shaped payload', () => {
    const merged = JSON.parse(
      mergeTechnicianPiiValue(JSON.stringify([{ id: 'T1', Phone: '081-2' }]), TECH_LIVE_ONE)
    )
    expect(merged[0].Phone).toBe('081-2')
    expect(mergeTechnicianPiiValue('{"a":1}', TECH_LIVE_ONE)).toBe('{"a":1}')
    expect(mergeTechnicianPiiValue('not-json', TECH_LIVE_ONE)).toBe('not-json')
  })

  it('redacts the SYS_TECHNICIANS legacy workorders row for non-admin readers', () => {
    const sysRow = {
      id: 'row-1',
      WO_ID: 'SYS_TECHNICIANS',
      Comment: JSON.stringify([
        { id: 'T1', Technician_ID: 'T1', Name: 'A', Phone: '081', Line_ID: 'U1', Telegram_ID: 'tg1', User_ID: 'u1' },
      ]),
    }
    const [safeEntry] = JSON.parse(sanitizeRowForRole('workorders', sysRow, 'viewer').Comment)
    expect(safeEntry.Name).toBe('A')
    expect(safeEntry.Phone).toBeUndefined()
    expect(safeEntry.Line_ID).toBeUndefined()
    expect(safeEntry.Telegram_ID).toBeUndefined()
    expect(safeEntry.User_ID).toBeUndefined()
    expect(sanitizeRowForRole('workorders', sysRow, 'admin')).toBe(sysRow)

    const normalRow = { WO_ID: 'WO-1', Comment: 'note <!--INTERRUPT_LOGS:abc--> more' }
    expect(sanitizeRowForRole('workorders', normalRow, 'viewer')).toBe(normalRow)
  })

  it('applies the PII merge on a non-admin appconfigs update through the query API', async () => {
    const { res, statements } = await updateTechniciansViaApi({
      liveRows: [{ key: 'technicians', value: TECH_LIVE_ONE }],
      liveValue: TECH_LIVE_ONE,
      value: TECH_INCOMING_ONE,
    })
    expect(res.status).toBe(200)
    const updateStmt = statements.find((s) => s.sql.startsWith('UPDATE "appconfigs"'))
    expect(updateStmt).toBeTruthy()
    expect(updateStmt.args[0]).toContain('"Line_ID":"U1"')
    expect(updateStmt.args[0]).toContain('"Name":"A"')
    expect(updateStmt.args[0]).toContain('"SkillLevel":"Senior"')
  })

  it('rejects a non-admin empty technicians write so a failed read cannot wipe the registry', async () => {
    const { res, json, statements } = await updateTechniciansViaApi({
      liveRows: [{ key: 'technicians', value: TECH_LIVE_TWO }],
      liveValue: TECH_LIVE_TWO,
      value: '[]',
    })
    expect(res.status).toBe(409)
    expect(json.error).toContain('ทะเบียนช่างว่างเปล่า')
    expect(statements.some((s) => s.sql.startsWith('UPDATE "appconfigs"'))).toBe(false)
    expect(mergeTechnicianPiiValue('[]', TECH_LIVE_TWO)).toEqual({ ok: false, reason: 'EMPTY_REGISTRY_WRITE' })
    expect(mergeTechnicianPiiValue('[]', '[]')).toBe('[]')
  })
})

// ── Review round 1: projected-select leak, upsert merge, fail-closed reads ──
const SYS_COMMENT_RAW = JSON.stringify([
  {
    id: 'T1',
    Technician_ID: 'T1',
    Name: 'A',
    SkillLevel: 'Senior',
    Status: 'ACTIVE',
    Phone: '081',
    Line_ID: 'U1',
    Telegram_ID: 'tg1',
    User_ID: 'u1',
  },
])

const SYS_COMMENT_INCOMING = JSON.stringify([
  { id: 'T1', Technician_ID: 'T1', Name: 'A', SkillLevel: 'Senior', Status: 'ACTIVE' },
])

// Records every statement and delegates the actual answer to `handler`, so a
// test can assert both the executed SQL and the response body.
function apiDb(role, handler) {
  const statements = []
  const db = {
    prepare: vi.fn((sql) => {
      const record = { sql, args: [] }
      statements.push(record)
      const call = (method) => async () => {
        if (method === 'first' && sql.includes('FROM users')) {
          return { role, status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit', 'delete'], machines: ['view', 'add', 'edit', 'delete'], cylinders: ['view', 'add', 'edit', 'delete'], pm: ['view', 'add', 'edit', 'delete'], designbom: ['view', 'add', 'edit', 'delete'], needlestock: ['view', 'add', 'edit', 'delete'], spareparts: ['view', 'add', 'edit', 'delete'], purchasing: ['view', 'add', 'edit', 'delete'], stock: ['view', 'add', 'edit', 'delete'], settings: ['view', 'add', 'edit', 'delete'], webbuilder: ['view', 'add', 'edit', 'delete'], reports: ['view', 'add', 'edit', 'delete'], logs: ['view', 'add', 'edit', 'delete'] }), token_version: 0 }
        }
        const answer = handler?.({ sql, args: record.args, method })
        if (answer !== undefined) return answer
        return method === 'first' ? undefined : { results: [] }
      }
      const respond = () => ({
        all: vi.fn(call('all')),
        first: vi.fn(call('first')),
        run: vi.fn(call('run')),
      })
      return {
        bind: vi.fn((...args) => {
          record.args = args
          return respond()
        }),
        ...respond(),
      }
    }),
  }
  return { db, statements }
}

async function postQuery({ db, role = 'technician', body, permissions }) {
  const env = { AUTH_SECRET: 'test-sec', DB: db }
  const token = await createAuthToken(env, {
    uid: 'u1',
    role,
    permissions: permissions ?? { workorders: ['add', 'edit', 'delete'] },
  })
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

// D1/PostgREST error naming matters: a plain Error is what a real read failure
// surfaces here, and the guard must not swallow it for a technicians write.
function failingRead(matcher) {
  return ({ sql }) => {
    if (matcher(sql)) throw new Error('D1_ERROR: network unavailable')
    return undefined
  }
}

describe('technician PII guards — projected selects, upsert and fail-closed reads (review round 1)', () => {
  it('redacts a column-projected select of the SYS_TECHNICIANS workorders row', async () => {
    const workordersProjection = ({ sql }) => {
      if (!sql.includes('FROM "workorders"')) return undefined
      const row = {}
      if (sql.includes('"WO_ID"')) row.WO_ID = 'SYS_TECHNICIANS'
      if (sql.includes('"Comment"')) row.Comment = SYS_COMMENT_RAW
      return { results: [row] }
    }

    const viewer = apiDb('technician', workordersProjection)
    const { res, json } = await postQuery({
      db: viewer.db,
      body: {
        table: 'workorders',
        action: 'select',
        select: 'Comment',
        filters: [{ column: 'WO_ID', op: 'eq', value: 'SYS_TECHNICIANS' }],
      },
    })
    expect(res.status).toBe(200)
    // The server must inject WO_ID so the row is identifiable, then strip it.
    expect(viewer.statements.some((s) => s.sql === 'SELECT "WO_ID", "Comment" FROM "workorders" WHERE "WO_ID" = ?')).toBe(true)
    const [row] = json.data
    expect(Object.keys(row)).toEqual(['Comment'])
    const [entry] = JSON.parse(row.Comment)
    expect(entry.Name).toBe('A')
    expect(entry.Phone).toBeUndefined()
    expect(entry.Line_ID).toBeUndefined()
    expect(entry.Telegram_ID).toBeUndefined()
    expect(entry.User_ID).toBeUndefined()

    const admin = apiDb('admin', workordersProjection)
    const adminRes = await postQuery({
      db: admin.db,
      role: 'admin',
      body: {
        table: 'workorders',
        action: 'select',
        select: 'Comment',
        filters: [{ column: 'WO_ID', op: 'eq', value: 'SYS_TECHNICIANS' }],
      },
    })
    expect(adminRes.res.status).toBe(200)
    expect(admin.statements.some((s) => s.sql === 'SELECT "Comment" FROM "workorders" WHERE "WO_ID" = ?')).toBe(true)
    expect(adminRes.json.data[0].Comment).toBe(SYS_COMMENT_RAW)
  })

  it('merges stored Comment PII on a non-admin workorders update of the SYS row', async () => {
    const { db, statements } = apiDb('technician', ({ sql, args, method }) => {
      if (sql.startsWith('SELECT * FROM "workorders"')) {
        return { results: [{ id: 'row-1', WO_ID: 'SYS_TECHNICIANS', Comment: SYS_COMMENT_RAW }] }
      }
      if (sql.startsWith('UPDATE "workorders"')) {
        return { results: [{ id: 'row-1', WO_ID: 'SYS_TECHNICIANS', Comment: args[0] }] }
      }
      return method === 'first' ? undefined : { results: [] }
    })

    const { res, json } = await postQuery({
      db,
      body: {
        table: 'workorders',
        action: 'update',
        filters: [{ column: 'WO_ID', op: 'eq', value: 'SYS_TECHNICIANS' }],
        data: { Comment: SYS_COMMENT_INCOMING },
      },
    })

    expect(res.status).toBe(200)
    const updateStmt = statements.find((s) => s.sql.startsWith('UPDATE "workorders"'))
    expect(updateStmt).toBeTruthy()
    expect(updateStmt.args[0]).toContain('"Name":"A"')
    expect(updateStmt.args[0]).toContain('"SkillLevel":"Senior"')
    expect(updateStmt.args[0]).toContain('"Phone":"081"')
    expect(updateStmt.args[0]).toContain('"Line_ID":"U1"')
    const [returned] = JSON.parse(json.data.Comment)
    expect(returned.Name).toBe('A')
    expect(returned.SkillLevel).toBe('Senior')
    expect(returned.Phone).toBeUndefined()
  })

  it('merges case-variant Value/Comment payload keys for non-admin writes', async () => {
    const appconfigs = apiDb('technician', ({ sql, method }) => {
      if (sql.startsWith('SELECT "key"')) return { results: [{ key: 'technicians', value: TECH_LIVE_ONE }] }
      if (sql.startsWith('UPDATE "appconfigs"')) return { results: [] }
      return method === 'first' ? undefined : { results: [] }
    })
    const updateRes = await postQuery({
      db: appconfigs.db,
      body: {
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'cfg-tech' }],
        data: { Value: TECH_INCOMING_ONE },
      },
    })
    expect(updateRes.res.status).toBe(200)
    const appconfigUpdate = appconfigs.statements.find((s) => s.sql.startsWith('UPDATE "appconfigs"'))
    expect(appconfigUpdate).toBeTruthy()
    expect(appconfigUpdate.args[0]).toContain('"Line_ID":"U1"')

    const workorders = apiDb('technician', ({ sql, args, method }) => {
      if (sql.startsWith('SELECT * FROM "workorders"')) {
        return { results: [{ id: 'row-1', WO_ID: 'SYS_TECHNICIANS', Comment: SYS_COMMENT_RAW }] }
      }
      if (sql.startsWith('UPDATE "workorders"')) {
        return { results: [{ id: 'row-1', WO_ID: 'SYS_TECHNICIANS', Comment: args[0] }] }
      }
      return method === 'first' ? undefined : { results: [] }
    })
    const workorderRes = await postQuery({
      db: workorders.db,
      body: {
        table: 'workorders',
        action: 'update',
        filters: [{ column: 'WO_ID', op: 'eq', value: 'SYS_TECHNICIANS' }],
        data: { comment: SYS_COMMENT_INCOMING },
      },
    })
    expect(workorderRes.res.status).toBe(200)
    const workorderUpdate = workorders.statements.find((s) => s.sql.startsWith('UPDATE "workorders"'))
    expect(workorderUpdate.args[0]).toContain('"Phone":"081"')
  })

  it('matches technicians keys case-insensitively for reads and upsert merges', async () => {
    const safeRow = sanitizeRowForRole(
      'appconfigs',
      { Key: 'TECHNICIANS', Value: JSON.stringify([{ id: 'T1', Name: 'A', Phone: '081', Line_ID: 'U1' }]) },
      'viewer'
    )
    const [safeEntry] = JSON.parse(safeRow.Value)
    expect(safeEntry.Name).toBe('A')
    expect(safeEntry.Phone).toBeUndefined()
    expect(safeEntry.Line_ID).toBeUndefined()

    const { db, statements } = apiDb('technician', ({ sql, args }) => {
      if (sql.startsWith('SELECT "key"')) return { key: 'Technicians', value: TECH_LIVE_ONE }
      if (sql.startsWith('INSERT INTO "appconfigs"')) return { id: 'cfg-tech', key: args[0], value: args[1] }
      return undefined
    })
    const { res } = await postQuery({
      db,
      body: {
        table: 'appconfigs',
        action: 'upsert',
        onConflict: 'key',
        data: { Key: 'Technicians', Value: TECH_INCOMING_ONE },
      },
    })
    expect(res.status).toBe(200)
    const upsertStmt = statements.find((s) => s.sql.startsWith('INSERT INTO "appconfigs"'))
    expect(upsertStmt.args[1]).toContain('"Line_ID":"U1"')
  })

  it('merges stored PII on a non-admin appconfigs upsert of technicians', async () => {
    const { db, statements } = apiDb('technician', ({ sql, args, method }) => {
      if (sql.startsWith('SELECT "key"')) return { key: 'technicians', value: TECH_LIVE_ONE }
      if (sql.startsWith('INSERT INTO "appconfigs"')) {
        return { id: 'cfg-tech', key: args[0], value: args[1] }
      }
      return method === 'first' ? undefined : { results: [] }
    })

    const { res } = await postQuery({
      db,
      body: {
        table: 'appconfigs',
        action: 'upsert',
        onConflict: 'key',
        data: { key: 'technicians', value: TECH_INCOMING_ONE, updated_at: '2026-12-12T00:00:00.000Z' },
      },
    })

    expect(res.status).toBe(200)
    const upsertStmt = statements.find((s) => s.sql.startsWith('INSERT INTO "appconfigs"'))
    expect(upsertStmt).toBeTruthy()
    expect(upsertStmt.args[1]).toContain('"Name":"A"')
    expect(upsertStmt.args[1]).toContain('"SkillLevel":"Senior"')
    expect(upsertStmt.args[1]).toContain('"Phone":"081"')
    expect(upsertStmt.args[1]).toContain('"Line_ID":"U1"')
  })

  it('rejects an empty-array technicians upsert against a non-empty stored registry', async () => {
    const { db, statements } = apiDb('technician', ({ sql, method }) => {
      if (sql.startsWith('SELECT "key"')) return { key: 'technicians', value: TECH_LIVE_TWO }
      return method === 'first' ? undefined : { results: [] }
    })

    const { res, json } = await postQuery({
      db,
      body: {
        table: 'appconfigs',
        action: 'upsert',
        onConflict: 'key',
        data: { key: 'technicians', value: '[]' },
      },
    })

    expect(res.status).toBe(409)
    expect(json.error).toContain('ทะเบียนช่างว่างเปล่า')
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO "appconfigs"'))).toBe(false)
  })

  it('lets a technicians upsert insert when no appconfigs row exists yet', async () => {
    const { db, statements } = apiDb('technician', ({ sql, args, method }) => {
      if (sql.startsWith('SELECT "key"')) return undefined
      if (sql.startsWith('INSERT INTO "appconfigs"')) return { id: 'cfg-new', key: args[0], value: args[1] }
      return method === 'first' ? undefined : { results: [] }
    })

    const { res } = await postQuery({
      db,
      body: {
        table: 'appconfigs',
        action: 'upsert',
        onConflict: 'key',
        data: { key: 'technicians', value: TECH_INCOMING_ONE },
      },
    })

    expect(res.status).toBe(200)
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO "appconfigs"'))).toBe(true)
  })

  it('fails closed with 503 when the technicians read fails during a non-admin appconfigs write', async () => {
    const updateCase = apiDb('technician', failingRead((sql) => sql.startsWith('SELECT "key"')))
    const update = await postQuery({
      db: updateCase.db,
      body: {
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'cfg-tech' }],
        data: { value: TECH_INCOMING_ONE },
      },
    })
    expect(update.res.status).toBe(503)
    expect(update.json.error).toContain('ไม่อนุญาต')
    expect(updateCase.statements.some((s) => s.sql.startsWith('UPDATE "appconfigs"'))).toBe(false)

    const upsertCase = apiDb('technician', failingRead((sql) => sql.startsWith('SELECT "key"')))
    const upsert = await postQuery({
      db: upsertCase.db,
      body: {
        table: 'appconfigs',
        action: 'upsert',
        onConflict: 'key',
        data: { key: 'technicians', value: TECH_INCOMING_ONE },
      },
    })
    expect(upsert.res.status).toBe(503)
    expect(upsert.json.error).toContain('ไม่อนุญาต')
    expect(upsertCase.statements.some((s) => s.sql.startsWith('INSERT INTO "appconfigs"'))).toBe(false)
  })

  it('fails closed with 503 when any non-admin appconfigs target guard read fails', async () => {
    const { db, statements } = apiDb('technician', ({ sql, method }) => {
      if (sql.startsWith('SELECT "key"')) throw new Error('D1_ERROR: network unavailable')
      if (sql.startsWith('UPDATE "appconfigs"')) return { results: [{ id: 'cfg-checks', key: 'center_checks', value: '[]' }] }
      return method === 'first' ? undefined : { results: [] }
    })

    const { res, json } = await postQuery({
      db,
      body: {
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'cfg-checks' }],
        data: { value: '[]' },
      },
    })

    expect(res.status).toBe(503)
    expect(json.error).toContain('ไม่อนุญาต')
    expect(statements.some((s) => s.sql.startsWith('UPDATE "appconfigs"'))).toBe(false)
  })

  it('fails closed with 503 when the workorders pre-read fails on a non-admin Comment update', async () => {
    const { db, statements } = apiDb('technician', failingRead((sql) => sql.startsWith('SELECT * FROM "workorders"')))

    const { res, json } = await postQuery({
      db,
      body: {
        table: 'workorders',
        action: 'update',
        filters: [{ column: 'WO_ID', op: 'eq', value: 'SYS_TECHNICIANS' }],
        data: { Comment: SYS_COMMENT_INCOMING },
      },
    })

    expect(res.status).toBe(503)
    expect(json.error).toContain('ไม่สามารถตรวจสอบข้อมูลใบสั่งงาน')
    expect(statements.some((s) => s.sql.startsWith('UPDATE "workorders"'))).toBe(false)
  })

  it('keeps the first duplicate technician id and matches an id via Technician_ID', () => {
    const merged = mergeTechnicianPiiValue(
      JSON.stringify([
        { id: 'T1', Name: 'first' },
        { id: 'T1', Name: 'second' },
        { id: '', Technician_ID: 'T2', Name: 'B' },
      ]),
      JSON.stringify([
        { id: 'T1', Phone: '081', Line_ID: 'U1' },
        { Technician_ID: 'T2', Phone: '082' },
      ])
    )
    const list = JSON.parse(merged)
    expect(list).toHaveLength(2)
    expect(list[0].Name).toBe('first')
    expect(list[0].Phone).toBe('081')
    expect(list[0].Line_ID).toBe('U1')
    expect(list[1].Name).toBe('B')
    expect(list[1].Phone).toBe('082')
  })
})

// ── Final review: legacy self-heal insert (C1) + narrowed fail-closed guards (M1) ──
const LEGACY_COMMENT_READ = 'SELECT "Comment" FROM "workorders"'

describe('technician PII guards — legacy self-heal insert and narrowed markers (final review)', () => {
  it('merges the legacy SYS_TECHNICIANS roster into a non-admin upsert when no appconfigs row exists', async () => {
    const { db, statements } = apiDb('technician', ({ sql, args, method }) => {
      // No appconfigs row: this upsert is the documented migration insert.
      if (sql.startsWith('SELECT "key"')) return undefined
      if (sql.startsWith(LEGACY_COMMENT_READ)) return { Comment: SYS_COMMENT_RAW }
      if (sql.startsWith('INSERT INTO "appconfigs"')) return { id: 'cfg-new', key: args[0], value: args[1] }
      return method === 'first' ? undefined : { results: [] }
    })

    const { res } = await postQuery({
      db,
      body: {
        table: 'appconfigs',
        action: 'upsert',
        onConflict: 'key',
        data: { key: 'technicians', value: SYS_COMMENT_INCOMING },
      },
    })

    expect(res.status).toBe(200)
    const upsertStmt = statements.find((s) => s.sql.startsWith('INSERT INTO "appconfigs"'))
    expect(upsertStmt).toBeTruthy()
    expect(upsertStmt.args[1]).toContain('"Line_ID":"U1"')
    expect(upsertStmt.args[1]).toContain('"Phone":"081"')
    expect(upsertStmt.args[1]).toContain('"Name":"A"')
    expect(upsertStmt.args[1]).toContain('"SkillLevel":"Senior"')
  })

  it('merges the legacy SYS_TECHNICIANS roster into a non-admin first insert', async () => {
    const { db, statements } = apiDb('technician', ({ sql, args, method }) => {
      if (sql.startsWith(LEGACY_COMMENT_READ)) return { Comment: SYS_COMMENT_RAW }
      if (sql.startsWith('INSERT INTO "appconfigs"')) return { id: 'cfg-new', key: args[0], value: args[1] }
      return method === 'first' ? undefined : { results: [] }
    })

    const { res, json } = await postQuery({
      db,
      body: {
        table: 'appconfigs',
        action: 'insert',
        data: { key: 'technicians', value: SYS_COMMENT_INCOMING },
      },
    })

    expect(res.status).toBe(200)
    const insertStmt = statements.find((s) => s.sql.startsWith('INSERT INTO "appconfigs"'))
    expect(insertStmt).toBeTruthy()
    // The stored row keeps the merged PII...
    expect(insertStmt.args[1]).toContain('"Line_ID":"U1"')
    expect(insertStmt.args[1]).toContain('"Phone":"081"')
    // ...but the response must only echo the non-admin projection (like upsert).
    const returned = JSON.parse(json.data.value)
    expect(returned[0].Name).toBe('A')
    expect(returned[0].SkillLevel).toBe('Senior')
    expect(returned[0].Line_ID).toBeUndefined()
    expect(returned[0].Phone).toBeUndefined()
    expect(json.data.value).not.toContain('Line_ID')
    expect(json.data.value).not.toContain('Phone')
  })

  it('redacts the multi-record batch insert response for non-admin technicians', async () => {
    const statements = []
    const db = {
      prepare: vi.fn((sql) => {
        const record = { sql, args: [] }
        statements.push(record)
        const respond = () => ({
          all: vi.fn(async () => ({ results: [] })),
          first: vi.fn(async () => {
            if (sql.includes('FROM users')) return { role: 'technician', status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit', 'delete'], machines: ['view', 'add', 'edit', 'delete'], cylinders: ['view', 'add', 'edit', 'delete'], pm: ['view', 'add', 'edit', 'delete'], designbom: ['view', 'add', 'edit', 'delete'], needlestock: ['view', 'add', 'edit', 'delete'], spareparts: ['view', 'add', 'edit', 'delete'], purchasing: ['view', 'add', 'edit', 'delete'], stock: ['view', 'add', 'edit', 'delete'], settings: ['view', 'add', 'edit', 'delete'], webbuilder: ['view', 'add', 'edit', 'delete'], reports: ['view', 'add', 'edit', 'delete'], logs: ['view', 'add', 'edit', 'delete'] }), token_version: 0 }
            if (sql.startsWith(LEGACY_COMMENT_READ)) return { Comment: SYS_COMMENT_RAW }
            return undefined
          }),
          run: vi.fn(async () => ({})),
        })
        const stmt = { __record: record, ...respond() }
        stmt.bind = vi.fn((...args) => {
          record.args = args
          return { __record: record, ...respond() }
        })
        return stmt
      }),
      batch: vi.fn(async (stmts) => stmts.map((s) => {
        const args = s.__record.args
        return { results: [{ id: 'cfg-batch', key: args[0], value: args[1] }] }
      })),
    }

    const { res, json } = await postQuery({
      db,
      body: {
        table: 'appconfigs',
        action: 'insert',
        data: [
          { key: 'technicians', value: SYS_COMMENT_INCOMING, updated_at: '2026-12-12T00:00:00.000Z' },
          { key: 'technicians', value: SYS_COMMENT_INCOMING, updated_at: '2026-12-12T00:00:01.000Z' },
        ],
      },
    })

    expect(res.status).toBe(200)
    const insertStmts = statements.filter((s) => s.sql.startsWith('INSERT INTO "appconfigs"'))
    expect(insertStmts).toHaveLength(2)
    for (const stmt of insertStmts) {
      expect(stmt.args[1]).toContain('"Line_ID":"U1"')
    }
    expect(json.data).toHaveLength(2)
    for (const row of json.data) {
      expect(row.value).not.toContain('Line_ID')
      expect(row.value).not.toContain('Phone')
    }
  })

  it('rejects an empty first insert/upsert while the legacy roster is populated', async () => {
    const upsertCase = apiDb('technician', ({ sql, method }) => {
      if (sql.startsWith('SELECT "key"')) return undefined
      if (sql.startsWith(LEGACY_COMMENT_READ)) return { Comment: SYS_COMMENT_RAW }
      return method === 'first' ? undefined : { results: [] }
    })
    const upsert = await postQuery({
      db: upsertCase.db,
      body: { table: 'appconfigs', action: 'upsert', onConflict: 'key', data: { key: 'technicians', value: '[]' } },
    })
    expect(upsert.res.status).toBe(409)
    expect(upsert.json.error).toContain('ทะเบียนช่างว่างเปล่า')
    expect(upsertCase.statements.some((s) => s.sql.startsWith('INSERT INTO "appconfigs"'))).toBe(false)

    const insertCase = apiDb('technician', ({ sql, method }) => {
      if (sql.startsWith(LEGACY_COMMENT_READ)) return { Comment: SYS_COMMENT_RAW }
      return method === 'first' ? undefined : { results: [] }
    })
    const insert = await postQuery({
      db: insertCase.db,
      body: { table: 'appconfigs', action: 'insert', data: { key: 'technicians', value: '[]' } },
    })
    expect(insert.res.status).toBe(409)
    expect(insert.json.error).toContain('ทะเบียนช่างว่างเปล่า')
    expect(insertCase.statements.some((s) => s.sql.startsWith('INSERT INTO "appconfigs"'))).toBe(false)
  })

  it('fails closed with 503 when the legacy roster read fails for a first insert/upsert', async () => {
    const upsertCase = apiDb('technician', ({ sql, method }) => {
      if (sql.startsWith('SELECT "key"')) return undefined
      if (sql.startsWith(LEGACY_COMMENT_READ)) throw new Error('D1_ERROR: network unavailable')
      return method === 'first' ? undefined : { results: [] }
    })
    const upsert = await postQuery({
      db: upsertCase.db,
      body: {
        table: 'appconfigs',
        action: 'upsert',
        onConflict: 'key',
        data: { key: 'technicians', value: SYS_COMMENT_INCOMING },
      },
    })
    expect(upsert.res.status).toBe(503)
    expect(upsert.json.error).toContain('ไม่สามารถอ่านทะเบียนช่าง')
    expect(upsertCase.statements.some((s) => s.sql.startsWith('INSERT INTO "appconfigs"'))).toBe(false)

    const insertCase = apiDb('technician', ({ sql, method }) => {
      if (sql.startsWith(LEGACY_COMMENT_READ)) throw new Error('D1_ERROR: network unavailable')
      return method === 'first' ? undefined : { results: [] }
    })
    const insert = await postQuery({
      db: insertCase.db,
      body: { table: 'appconfigs', action: 'insert', data: { key: 'technicians', value: SYS_COMMENT_INCOMING } },
    })
    expect(insert.res.status).toBe(503)
    expect(insert.json.error).toContain('ไม่สามารถอ่านทะเบียนช่าง')
    expect(insertCase.statements.some((s) => s.sql.startsWith('INSERT INTO "appconfigs"'))).toBe(false)
  })

  it('fails closed with 503 for a PM-schedule-shaped appconfigs write when the guard read fails', async () => {
    const pmValue = JSON.stringify([
      { id: 'PMSCH-202612-01', mc: 'DA-306M', status: 'SCHEDULED', plannedStartDate: '2026-12-01' },
    ])
    const { db, statements } = apiDb('technician', ({ sql }) => {
      if (sql.startsWith('SELECT "key"')) throw new Error('D1_ERROR: network unavailable')
      if (sql.startsWith('UPDATE "appconfigs"')) {
        return { results: [{ id: 'cfg-pm', key: 'pm_monthly_schedule_2026-12', value: pmValue }] }
      }
      return undefined
    })

    const { res, json } = await postQuery({
      db,
      body: {
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'cfg-pm' }],
        data: { value: pmValue },
      },
    })

    expect(res.status).toBe(503)
    expect(json.error).toContain('ไม่อนุญาต')
    expect(statements.some((s) => s.sql.startsWith('UPDATE "appconfigs"'))).toBe(false)
  })

  it('detects and merges a legacy {id, Name} roster', async () => {
    const legacyShaped = JSON.stringify([{ id: 'T1', Name: 'A' }])
    const detected = apiDb('technician', failingRead((sql) => sql.startsWith('SELECT * FROM "workorders"')))
    const failed = await postQuery({
      db: detected.db,
      body: {
        table: 'workorders',
        action: 'update',
        filters: [{ column: 'WO_ID', op: 'eq', value: 'SYS_TECHNICIANS' }],
        data: { Comment: legacyShaped },
      },
    })
    expect(failed.res.status).toBe(503)

    const { db, statements } = apiDb('technician', ({ sql, args, method }) => {
      if (sql.startsWith('SELECT * FROM "workorders"')) {
        return { results: [{ id: 'row-1', WO_ID: 'SYS_TECHNICIANS', Comment: JSON.stringify([{ id: 'T1', Name: 'A', Phone: '081', Line_ID: 'U1' }]) }] }
      }
      if (sql.startsWith('UPDATE "workorders"')) {
        return { results: [{ id: 'row-1', WO_ID: 'SYS_TECHNICIANS', Comment: args[0] }] }
      }
      return method === 'first' ? undefined : { results: [] }
    })
    const merged = await postQuery({
      db,
      body: {
        table: 'workorders',
        action: 'update',
        filters: [{ column: 'WO_ID', op: 'eq', value: 'SYS_TECHNICIANS' }],
        data: { Comment: JSON.stringify([{ id: 'T1', Name: 'A', SkillLevel: 'Senior' }]) },
      },
    })
    expect(merged.res.status).toBe(200)
    const updateStmt = statements.find((s) => s.sql.startsWith('UPDATE "workorders"'))
    expect(updateStmt.args[0]).toContain('"Phone":"081"')
    expect(updateStmt.args[0]).toContain('"Line_ID":"U1"')
    expect(updateStmt.args[0]).toContain('"Name":"A"')
    expect(updateStmt.args[0]).toContain('"SkillLevel":"Senior"')
  })

  it('fails closed on an empty-array Comment when the target row could not be read', async () => {
    const { db, statements } = apiDb('technician', failingRead((sql) => sql.startsWith('SELECT * FROM "workorders"')))

    const { res } = await postQuery({
      db,
      body: {
        table: 'workorders',
        action: 'update',
        filters: [{ column: 'WO_ID', op: 'eq', value: 'SYS_TECHNICIANS' }],
        data: { Comment: '[]' },
      },
    })

    expect(res.status).toBe(503)
    expect(statements.some((s) => s.sql.startsWith('UPDATE "workorders"'))).toBe(false)
  })

  it('does not block a normal workorders Comment edit when the pre-read fails', async () => {
    const { db, statements } = apiDb('technician', ({ sql, args, method }) => {
      if (sql.startsWith('SELECT * FROM "workorders"')) throw new Error('D1_ERROR: network unavailable')
      if (sql.startsWith('UPDATE "workorders"')) {
        return { results: [{ id: 'wo-1', WO_ID: 'WO-1', Comment: args[0] }] }
      }
      return method === 'first' ? undefined : { results: [] }
    })

    const { res, json } = await postQuery({
      db,
      body: {
        table: 'workorders',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'wo-1' }],
        data: { Comment: 'note <!--INTERRUPT_LOGS:abc--> more' },
      },
    })

    expect(res.status).toBe(200)
    expect(json.error).toBeNull()
    expect(statements.some((s) => s.sql.startsWith('UPDATE "workorders"'))).toBe(true)
  })

  it('still fails closed with the work-order message for a technician-shaped Comment when the pre-read fails', async () => {
    const { db, statements } = apiDb('technician', failingRead((sql) => sql.startsWith('SELECT * FROM "workorders"')))

    const { res, json } = await postQuery({
      db,
      body: {
        table: 'workorders',
        action: 'update',
        filters: [{ column: 'WO_ID', op: 'eq', value: 'SYS_TECHNICIANS' }],
        data: { Comment: SYS_COMMENT_INCOMING },
      },
    })

    expect(res.status).toBe(503)
    expect(json.error).toContain('ไม่สามารถตรวจสอบข้อมูลใบสั่งงาน')
    expect(json.error).not.toContain('ทะเบียนช่าง')
    expect(statements.some((s) => s.sql.startsWith('UPDATE "workorders"'))).toBe(false)
  })
})


describe('fail-closed menu permissions for all operational tables (A-02)', () => {
  it('requires the matching menu write action for machines, workorders, pm, needlestock and designbom', () => {
    expect(canWriteTable('technician', 'machines', 'update')).toBe(false)
    expect(canWriteTable('technician', 'machines', 'update', {}, [], { machines: ['view'] })).toBe(false)
    expect(canWriteTable('technician', 'machines', 'update', {}, [], { machines: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'machines', 'insert', {}, [], { machines: ['view', 'add'] })).toBe(true)
    expect(canWriteTable('technician', 'machines', 'delete', {}, [], { machines: ['view', 'edit'] })).toBe(false)
    expect(canWriteTable('technician', 'workorders', 'update')).toBe(false)
    expect(canWriteTable('technician', 'workorders', 'update', {}, [], { workorders: ['edit'] })).toBe(true)
    expect(canWriteTable('technician', 'repair_requests', 'update', {}, [], { workorders: ['edit'] })).toBe(true)
    expect(canWriteTable('technician', 'repair_requests', 'update', {}, [], { machines: ['edit'] })).toBe(false)
    expect(canWriteTable('technician', 'pmplans', 'update', {}, [], { pm: ['edit'] })).toBe(true)
    expect(canWriteTable('technician', 'center_checks', 'insert', {}, [], { pm: ['add'] })).toBe(true)
    expect(canWriteTable('technician', 'needle_conditions', 'delete', {}, [], { pm: ['delete'] })).toBe(true)
    expect(canWriteTable('technician', 'needle_sets', 'update', {}, [], { needlestock: ['edit'] })).toBe(true)
    expect(canWriteTable('technician', 'needle_history_logs', 'insert', {}, [], { needlestock: ['add'] })).toBe(true)
    expect(canWriteTable('technician', 'spare_needle_requests', 'update', {}, [], { needlestock: ['edit'] })).toBe(true)
    expect(canWriteTable('technician', 'design_bom', 'update', {}, [], { designbom: ['edit'] })).toBe(true)
    expect(canWriteTable('technician', 'design_bom', 'update', {}, [], { workorders: ['edit'] })).toBe(false)
  })

  it('does not allow an arbitrary non-viewer to write unpermitted tables or secret config keys', () => {
    expect(canWriteTable('technician', 'cylinders', 'update', {}, [], {})).toBe(false)
    expect(canWriteTable('technician', 'cylinders', 'update', {}, [], null)).toBe(false)
    expect(canWriteTable('technician', 'center_checks', 'update', {}, [], { workorders: ['edit'] })).toBe(false)
  })

  it('B-09: an editor-only menu grant may create a missing appconfigs row (settings/needlestock/workorders)', () => {
    expect(canWriteTable('technician', 'appconfigs', 'insert', { key: 'track_needle_config', value: '{}' }, [], { needlestock: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'appconfigs', 'insert', { key: 'pm_monthly_schedule_2026-11', value: '[]' }, [], { pm: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'appconfigs', 'insert', { key: 'line_settings', value: '{}' }, [], { settings: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'appconfigs', 'insert', { key: 'technicians', value: '[]' }, [], { workorders: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'appconfigs', 'insert', { key: 'track_needle_config', value: '{}' }, [], { needlestock: ['view'] })).toBe(false)
  })
})
