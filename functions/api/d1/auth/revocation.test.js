import { describe, it, expect, vi } from 'vitest'
import {
  createAuthToken,
  verifyAuthToken,
  resolveLiveAuthUser,
  sha256Hex,
} from '../../_auth.js'
import { onRequestPost as changePasswordPost } from './change-password.js'
import { onRequestPost as logoutPost } from './logout.js'
import { onRequestGet as meGet } from './me.js'
import { onRequestPost as loginPost } from './login.js'

// A5: token_version revocation after password change / logout.
const ENV = { AUTH_SECRET: 'revocation-test-secret' }

function postRequest(body, token) {
  return {
    json: () => Promise.resolve(body),
    headers: { get: (k) => (k.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : null) },
    url: 'https://x.test/api/d1/auth/logout',
  }
}

function getRequest(token) {
  return {
    headers: { get: (k) => (k.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : null) },
    url: 'https://x.test/api/d1/auth/me',
  }
}

// Minimal D1 stub: every SELECT returns the same live user row, UPDATEs are captured.
function liveDb(version, overrides = {}) {
  const row = {
    id: 'u1',
    username: 'alice',
    full_name: 'Alice',
    role: 'admin',
    status: 'active',
    permissions: '{}',
    token_version: version,
    tokens_revoked_before: 0,
    ...overrides,
  }
  const updates = []
  const db = {
    prepare: vi.fn((sql) => ({
      bind: vi.fn((...args) => ({
        first: vi.fn(async () => row),
        all: vi.fn(async () => ({ results: [] })),
        run: vi.fn(async () => {
          updates.push({ sql, args })
          if (sql.includes('token_version') && sql.includes('+ 1')) {
            row.token_version = Number(row.token_version || 0) + 1
          }
          if (sql.includes('tokens_revoked_before')) {
            row.tokens_revoked_before = Math.max(
              Number(row.tokens_revoked_before || 0),
              Number(args[0] || 0)
            )
          }
          return {}
        }),
      })),
    })),
  }
  return { db, updates }
}

describe('token_version revocation (A5)', () => {
  it('rejects the old token and accepts the fresh one after a password change', async () => {
    const legacyHash = await sha256Hex('old-pass')
    const oldToken = await createAuthToken(ENV, { uid: 'u1', username: 'alice', role: 'admin', ver: 0 })
    const { db, updates } = liveDb(0, { password_hash: legacyHash, password_salt: null })

    const res = await changePasswordPost({
      request: postRequest({ currentPassword: 'old-pass', newPassword: 'new-pass-123' }, oldToken),
      env: { ...ENV, DB: db },
    })
    const body = await res.json()

    expect(body.ok).toBe(true)
    expect(body.token).toBeTruthy()

    const update = updates.find((u) => u.sql.startsWith('UPDATE users'))
    expect(update.sql).toContain('token_version')
    expect(update.sql).toContain('COALESCE(token_version, 0) + 1')

    const oldPayload = await verifyAuthToken(ENV, oldToken)
    const newPayload = await verifyAuthToken(ENV, body.token)
    expect(oldPayload.ver).toBe(0)
    expect(newPayload.ver).toBe(1)

    // Live DB now at version 1: old token is revoked, fresh token works.
    const { db: liveAfter } = liveDb(1)
    const revoked = await resolveLiveAuthUser(liveAfter, oldPayload)
    expect(revoked._inactive).toBe(true)
    expect(revoked._revoked).toBe(true)

    const accepted = await resolveLiveAuthUser(liveAfter, newPayload)
    expect(accepted._inactive).toBeUndefined()
    expect(accepted.role).toBe('admin')
  })

  it('rejects a revoked token on change-password instead of minting a fresh session', async () => {
    const legacyHash = await sha256Hex('old-pass')
    const revokedToken = await createAuthToken(ENV, { uid: 'u1', username: 'alice', role: 'admin', ver: 0 })
    const { db } = liveDb(1, { password_hash: legacyHash, password_salt: null })

    const res = await changePasswordPost({
      request: postRequest({ currentPassword: 'old-pass', newPassword: 'new-pass-123' }, revokedToken),
      env: { ...ENV, DB: db },
    })

    expect(res.status).toBe(401)
  })

  it('fails closed when the live user lookup cannot be verified', async () => {
    const token = await createAuthToken(ENV, { uid: 'u1', username: 'alice', role: 'admin', ver: 0 })
    const db = { prepare: () => { throw new Error('db down') } }

    const resolved = await resolveLiveAuthUser(db, await verifyAuthToken(ENV, token))
    expect(resolved._inactive).toBe(true)
  })

  it('keeps role/status enforcement when token_version is not migrated yet', async () => {
    const token = await createAuthToken(ENV, { uid: 'u1', username: 'alice', role: 'admin', ver: 0 })
    const db = {
      prepare: (sql) => ({
        bind: () => ({
          first: async () => {
            if (String(sql).includes('token_version')) throw new Error('no such column: token_version')
            return { role: 'technician', status: 'active', permissions: '{}' }
          },
        }),
      }),
    }

    const resolved = await resolveLiveAuthUser(db, await verifyAuthToken(ENV, token))
    expect(resolved._inactive).toBeUndefined()
    expect(resolved.role).toBe('technician')
  })

  it('revokes the current token on logout', async () => {
    const token = await createAuthToken(ENV, { uid: 'u1', username: 'alice', role: 'admin', ver: 0 })
    const { db, updates } = liveDb(0)

    const res = await logoutPost({ request: postRequest({}, token), env: { ...ENV, DB: db } })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)

    const update = updates.find((u) => u.sql.startsWith('UPDATE users'))
    expect(update.sql).toContain('tokens_revoked_before')

    const payload = await verifyAuthToken(ENV, token)
    const { db: liveAfter } = liveDb(0, { tokens_revoked_before: payload.iat })
    const revoked = await resolveLiveAuthUser(liveAfter, payload)
    expect(revoked._inactive).toBe(true)
    expect(revoked._revoked).toBe(true)
  })

  it('A-20: a late fire-and-forget logout does not revoke a newly minted session', async () => {
    const oldToken = await createAuthToken(ENV, { uid: 'u1', username: 'alice', role: 'admin', ver: 0, iat: 1000 })
    const freshToken = await createAuthToken(ENV, { uid: 'u1', username: 'alice', role: 'admin', ver: 0, iat: 2000 })
    const { db } = liveDb(0, { tokens_revoked_before: 0 })

    // The old logout request lands after the fresh login already minted its token.
    const res = await logoutPost({ request: postRequest({}, oldToken), env: { ...ENV, DB: db } })
    expect(res.status).toBe(200)

    const oldPayload = await verifyAuthToken(ENV, oldToken)
    const freshPayload = await verifyAuthToken(ENV, freshToken)
    const { db: liveAfter } = liveDb(0, { tokens_revoked_before: 1000 })
    expect((await resolveLiveAuthUser(liveAfter, oldPayload))._revoked).toBe(true)
    const freshAuth = await resolveLiveAuthUser(liveAfter, freshPayload)
    expect(freshAuth._inactive).toBeUndefined()
    expect(freshAuth.role).toBe('admin')
  })

  it('accepts tokens without ver for legacy users at token_version 0', async () => {
    const token = await createAuthToken(ENV, { uid: 'u1', username: 'alice', role: 'admin' })
    const payload = await verifyAuthToken(ENV, token)
    expect(payload.ver).toBeUndefined()

    const { db } = liveDb(0)
    const resolved = await resolveLiveAuthUser(db, payload)
    expect(resolved._inactive).toBeUndefined()
    expect(resolved.role).toBe('admin')

    // Once the epoch moves, the legacy token is revoked like any other.
    const { db: bumped } = liveDb(1)
    expect((await resolveLiveAuthUser(bumped, payload))._revoked).toBe(true)
  })

  it('mints login tokens at the current token_version', async () => {
    const legacyHash = await sha256Hex('pw1234')
    const { db } = liveDb(4, { password_hash: legacyHash, password_salt: null })

    const res = await loginPost({
      request: postRequest({ username: 'alice', password: 'pw1234' }),
      env: { ...ENV, DB: db },
    })
    const body = await res.json()

    expect(body.ok).toBe(true)
    expect((await verifyAuthToken(ENV, body.token)).ver).toBe(4)
  })

  it('rejects /me for a revoked token and refreshes role changes with ver', async () => {
    const oldToken = await createAuthToken(ENV, { uid: 'u1', username: 'alice', role: 'admin', ver: 0 })
    const { db: revokedDb } = liveDb(1)
    const revokedRes = await meGet({ request: getRequest(oldToken), env: { ...ENV, DB: revokedDb } })
    expect(revokedRes.status).toBe(401)

    const roleToken = await createAuthToken(ENV, { uid: 'u1', username: 'alice', role: 'viewer', ver: 1 })
    const { db: roleDb } = liveDb(1)
    const okRes = await meGet({ request: getRequest(roleToken), env: { ...ENV, DB: roleDb } })
    const okBody = await okRes.json()

    expect(okRes.status).toBe(200)
    expect(okBody.token).toBeTruthy()
    expect((await verifyAuthToken(ENV, okBody.token)).ver).toBe(1)
  })
})
