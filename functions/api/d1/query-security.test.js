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
    expect(canWriteTable('technician', 'appconfigs', 'upsert', ['technicians'])).toBe(true)
    expect(canWriteTable('admin', 'appconfigs', 'upsert', ['line_settings'])).toBe(true)
  })

  it('keeps audit logs append-only for non-admins and permission-gates purchasing writes', () => {
    expect(canWriteTable('technician', 'auditlogs', 'insert')).toBe(true)
    expect(canWriteTable('technician', 'auditlogs', 'update')).toBe(false)
    expect(canWriteTable('technician', 'auditlogs', 'delete')).toBe(false)
    expect(canWriteTable('technician', 'auditlogs', 'upsert')).toBe(false)
    expect(canWriteTable('technician', 'purchaseorders', 'update', {}, [], { purchasing: ['view'] })).toBe(false)
    expect(canWriteTable('technician', 'purchaseorders', 'update', {}, [], null)).toBe(false)
    expect(canWriteTable('technician', 'purchaseorders', 'update', {}, [], {})).toBe(false)
    expect(canWriteTable('technician', 'purchaseorders', 'delete', {}, [], { purchasing: ['view'] })).toBe(false)
    expect(canWriteTable('technician', 'purchaseorders', 'update', {}, [], { purchasing: ['view', 'edit'] })).toBe(true)
    expect(canWriteTable('technician', 'purchaseorders', 'delete', {}, [], { purchasing: ['view', 'delete'] })).toBe(true)
  })

  it('extracts secret keys from array payloads instead of stringifying records', () => {
    expect(canWriteTable('technician', 'appconfigs', 'insert', [{ key: 'line_settings', value: '{}' }])).toBe(false)
    expect(canWriteTable('technician', 'appconfigs', 'insert', [{ key: 'technicians', value: '[]' }])).toBe(true)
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
  { id: 'T1', Technician_ID: 'T1', Name: 'A2', SkillLevel: 'Senior', Status: 'ACTIVE', Phone: '', Line_ID: '', Telegram_ID: '', User_ID: '' },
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
        first: vi.fn(async () => (sql.includes('FROM users') ? { role, status: 'active', permissions: '{}', token_version: 0 } : undefined)),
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
    expect(t1.Name).toBe('A2')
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
    expect(updateStmt.args[0]).toContain('"Name":"A2"')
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
