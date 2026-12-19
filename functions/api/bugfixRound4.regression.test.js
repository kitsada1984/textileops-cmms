import { describe, it, expect, vi } from 'vitest'
import { resolveLiveAuthUser, createAuthToken, verifyAuthToken } from './_auth.js'
import { onRequestPost as logoutPost } from './d1/auth/logout.js'
import { onRequestPost as exchangePost } from './auth/line/exchange.js'
import { canWriteTable, sanitizeRowForRole, canCountWithFilters, wouldRemoveLastActiveAdmin, onRequestPost as queryPost } from './d1/query.js'
import { onRequestPost as stockCasPost } from './d1/stock-cas.js'
import { dispatchServerRepairNotification } from './line-dispatch.js'
import { upsertLineUserInDb } from './line-webhook.js'

const AUTH_SECRET = 'round4-test-secret'
const env = { AUTH_SECRET }

function makeReq(body, token) {
  return {
    json: async () => body,
    url: 'https://x.test/api/test',
    headers: { get: (k) => (String(k).toLowerCase() === 'authorization' && token ? `Bearer ${token}` : null) },
  }
}

async function signLegacyToken(payload) {
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + 6 * 24 * 60 * 60 }
  const data = Buffer.from(JSON.stringify(body)).toString('base64url')
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(AUTH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
  const sig = Buffer.from(sigBuf).toString('base64url')
  return `${data}.${sig}`
}

describe('Bugfix round 4 regression', () => {
  it('B1: resolveLiveAuthUser still enforces token_version when tokens_revoked_before column is missing', async () => {
    const token = await createAuthToken(env, { uid: 'u1', role: 'admin', ver: 0 })
    const payload = await verifyAuthToken(env, token)
    const db = {
      prepare: (sql) => ({
        bind: () => ({
          first: async () => {
            if (String(sql).includes('tokens_revoked_before')) {
              throw new Error('no such column: tokens_revoked_before')
            }
            if (String(sql).includes('token_version')) {
              return { role: 'admin', status: 'active', permissions: '{}', token_version: 5 }
            }
            return { role: 'admin', status: 'active', permissions: '{}' }
          },
        }),
      }),
    }
    const resolved = await resolveLiveAuthUser(db, payload)
    expect(resolved._revoked).toBe(true)
  })

  it('B2: appconfigs id-filter update cannot bypass menu permission with only pm edit', async () => {
    const token = await createAuthToken(env, { uid: 'u1', role: 'technician', permissions: { pm: ['edit'] } })
    const statements = []
    const db = {
      prepare: vi.fn((sql) => {
        const rec = { sql, args: [] }
        statements.push(rec)
        const respond = {
          bind: vi.fn((...args) => { rec.args = args; return respond }),
          first: vi.fn(async () => (sql.includes('FROM users') ? { role: 'technician', status: 'active', permissions: JSON.stringify({ pm: ['edit'] }), token_version: 0 } : null)),
          all: vi.fn(async () => (sql.startsWith('SELECT "key", "value" FROM "appconfigs"') ? { results: [{ key: 'web_builder_config', value: '[]' }] } : { results: [] })),
          run: vi.fn(async () => ({})),
        }
        return respond
      }),
      batch: vi.fn(async () => []),
    }
    const res = await queryPost({
      request: makeReq({ table: 'appconfigs', action: 'update', filters: [{ column: 'id', op: 'eq', value: 'cfg-1' }], data: { value: '[]' } }, token),
      env: { ...env, DB: db },
    })
    expect(res.status).toBe(403)
  })

  it('B2b: appconfigs key filter with uppercased EQ still blocks forbidden menu', async () => {
    expect(canWriteTable('technician', 'appconfigs', 'update', { value: 'x' }, [{ column: 'key', op: 'EQ', value: 'web_builder_config' }], { pm: ['edit'] })).toBe(false)
  })

  it('B4: kpi_settings writes allowed for workorders editor', () => {
    expect(canWriteTable('technician', 'kpi_settings', 'upsert', { Key: 'kpi_target_pm', Value: '2' }, [], { workorders: ['edit'] })).toBe(true)
  })

  it('A2: stock-cas rejects array numeric values', async () => {
    const token = await createAuthToken(env, { uid: 'u1', role: 'admin' })
    const db = { prepare: vi.fn((sql) => ({ bind: vi.fn(() => ({ first: vi.fn(async () => (sql.includes('FROM users') ? { role: 'admin', status: 'active', permissions: '{}', token_version: 0 } : null)), all: vi.fn(async () => ({ results: [] })), run: vi.fn(async () => ({})) })) })), batch: vi.fn() }
    const res = await stockCasPost({ request: makeReq({ id: 'sp-1', expectedStock: [], stockQty: [5], status: 'IN_STOCK' }, token), env: { ...env, DB: db } })
    expect(res.status).toBe(400)
  })

  it('A3: same batch demote old admin + promote new admin is allowed', async () => {
    const db = {
      prepare: () => ({
        bind: () => ({
          all: async () => ({ results: [{ id: 'admin-1', username: 'a1', role: 'admin', status: 'active' }] }),
        }),
      }),
    }
    const blocked = await wouldRemoveLastActiveAdmin(db, 'upsert', [
      { id: 'admin-1', username: 'a1', role: 'viewer', status: 'active' },
      { id: 'u2', username: 'u2', role: 'admin', status: 'active' },
    ], [], 'id')
    expect(blocked).toBe(false)
  })

  it('A4: EASY new_repair dispatch respects notify_on_new_request=false', async () => {
    const mockFetch = vi.fn()
    globalThis.fetch = mockFetch
    const db = {
      prepare: () => {
        const stmt = {
          bind: () => stmt,
          run: async () => ({ meta: { changes: 1 } }),
          first: async () => ({ value: JSON.stringify({
            is_enabled: true,
            notify_on_new_request: false,
            channel_access_token: 'valid-test-token-123',
            technicians: [{ name: 'ช่างหนึ่ง', user_id: 'U11111111111111111111111111111111' }],
          }) }),
          all: async () => ({ results: [] }),
        }
        return stmt
      },
    }
    const result = await dispatchServerRepairNotification(db, {}, 'new_repair', {
      id: 'rep-off',
      repair_type: 'EASY',
      status: 'APPROVED',
      technician_name: 'ช่างหนึ่ง',
    })
    expect(result.sent.technician).toBe(0)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('A1: sanitizeRowForRole strips LINE PII from non-admin users rows', () => {
    const row = { id: 'u1', username: 'a', role: 'viewer', line_user_id: 'U123', line_display_name: 'Secret', line_picture_url: 'https://p' }
    const safe = sanitizeRowForRole('users', { ...row }, 'viewer')
    expect(safe.line_user_id).toBeUndefined()
    expect(safe.line_display_name).toBeUndefined()
    expect(safe.line_picture_url).toBeUndefined()
  })

  it('A7: non-array technicians appconfig is not returned raw to non-admin', () => {
    const row = { key: 'technicians', value: JSON.stringify({ Name: 'A', Phone: '0800000000', Line_ID: 'U1' }) }
    const safe = sanitizeRowForRole('appconfigs', { ...row }, 'viewer')
    expect(safe.value).not.toContain('0800000000')
    expect(safe.value).not.toContain('U1')
  })

  it('C3: non-admin cannot count/filter auditlogs by OldValue/NewValue', () => {
    expect(canCountWithFilters('viewer', 'auditlogs', [{ column: 'NewValue', op: 'like', value: '%U1%' }])).toBe(false)
    expect(canCountWithFilters('technician', 'auditlogs', [{ column: 'Module', op: 'eq', value: 'USER' }])).toBe(true)
  })

  it('B11: logout cutoff for legacy token without iat derives from exp, not Date.now', async () => {
    const legacyToken = await signLegacyToken({ uid: 'u1', username: 'a', role: 'admin', ver: 0 })
    const freshToken = await createAuthToken(env, { uid: 'u1', username: 'a', role: 'admin', ver: 0 })
    const row = { id: 'u1', role: 'admin', status: 'active', permissions: '{}', token_version: 0, tokens_revoked_before: 0 }
    const updates = []
    const db = {
      prepare: (sql) => ({
        bind: (...args) => ({
          first: async () => ({ ...row }),
          run: async () => {
            updates.push({ sql, args })
            if (sql.includes('tokens_revoked_before')) {
              row.tokens_revoked_before = Math.max(Number(row.tokens_revoked_before || 0), Number(args[0] || 0))
            }
            return {}
          },
        }),
      }),
    }
    const res = await logoutPost({ request: makeReq({}, legacyToken), env: { ...env, DB: db } })
    expect(res.status).toBe(200)
    const { db: liveDb } = (() => {
      const live = {
        prepare: (sql) => ({ bind: (id) => ({ first: async () => ({ ...row }) }) }),
      }
      return { db: live }
    })()
    const freshPayload = await verifyAuthToken(env, freshToken)
    const freshAuth = await resolveLiveAuthUser(liveDb, freshPayload)
    expect(freshAuth._revoked).toBeUndefined()
  })

  it('C1: exchange rejects with 503 when atomic DELETE RETURNING fails', async () => {
    const db = {
      prepare: (sql) => ({
        bind: () => ({
          first: async () => { if (sql.includes('DELETE FROM appconfigs')) throw new Error('D1 unavailable') ; return null },
          run: async () => ({}),
        }),
      }),
    }
    const res = await exchangePost({ request: makeReq({ code: 'ABCDEFGH12345' }), env: { ...env, DB: db } })
    expect(res.status).toBe(503)
  })

  it('A6: concurrent first-time LINE provisioning returns the existing user instead of inserting a duplicate', async () => {
    let lineLookupCount = 0
    const db = {
      prepare: (sql) => ({
        bind: (...args) => ({
          first: async () => {
            if (sql.includes('FROM users WHERE line_user_id = ?')) {
              lineLookupCount += 1
              if (lineLookupCount === 1) return null
              return { id: 'usr-existing', username: 'line_existing', full_name: 'Existing', role: 'viewer', status: 'active', permissions: '{}', line_user_id: 'U999', line_display_name: 'Existing', line_picture_url: null }
            }
            return null
          },
          run: async () => (sql.includes('INSERT INTO users') ? { meta: { changes: 0 } } : {}),
          all: async () => ({ results: [] }),
        }),
      }),
    }
    const user = await upsertLineUserInDb(db, { userId: 'U999', displayName: 'Existing', pictureUrl: null }, {})
    expect(user.id).toBe('usr-existing')
  })

  it('C4: PM editor may write only cylinder inspection-sync fields', () => {
    expect(canWriteTable('technician', 'cylinders', 'update', { Last_Check_Date: '2026-12-16', Status_Now: 'STANDARD' }, [], { pm: ['edit'] })).toBe(true)
    expect(canWriteTable('technician', 'cylinders', 'update', { Last_Check_Date: '2026-12-16', Location: 'HACK' }, [], { pm: ['edit'] })).toBe(false)
  })

  it('B1b: logout falls back to token_version bump when tokens_revoked_before column is missing', async () => {
    const token = await createAuthToken(env, { uid: 'u1', role: 'admin', ver: 0 })
    const updates = []
    const db = {
      prepare: (sql) => ({
        bind: (...args) => ({
          first: async () => ({ id: 'u1', role: 'admin', status: 'active', permissions: '{}', token_version: 0 }),
          run: async () => {
            updates.push({ sql, args })
            if (sql.includes('tokens_revoked_before')) throw new Error('no such column: tokens_revoked_before')
            return {}
          },
        }),
      }),
    }
    const res = await logoutPost({ request: makeReq({}, token), env: { ...env, DB: db } })
    expect(res.status).toBe(200)
    expect(updates.some((u) => u.sql.includes('token_version') && u.sql.includes('+ 1'))).toBe(true)
  })
})
