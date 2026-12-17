import { describe, it, expect, vi, afterEach } from 'vitest'
import { createAuthToken, verifyAuthToken, resolveLiveAuthUser } from '../../_auth.js'
import { onRequestPost as logoutPost } from './logout.js'
import { onRequestGet as meGet } from './me.js'

const ENV = { AUTH_SECRET: 'collision-revocation-secret' }

function makeAuthDb(initial = {}) {
  const appconfigs = new Map()
  const user = {
    id: 'u1',
    username: 'alice',
    full_name: 'Alice',
    role: 'admin',
    status: 'active',
    permissions: '{}',
    token_version: 0,
    tokens_revoked_before: 0,
    ...initial,
  }
  const db = {
    prepare: (sql) => {
      let args = []
      const stmt = {
        bind: (...a) => {
          args = a
          return stmt
        },
        first: async () => {
          if (sql.startsWith('SELECT role, status, permissions, token_version, tokens_revoked_before FROM users')) {
            return { ...user }
          }
          if (sql.startsWith('SELECT id, username, full_name, role, status, permissions')) return { ...user }
          if (sql.startsWith('SELECT 1 AS found FROM appconfigs WHERE key = ?')) {
            return appconfigs.has(args[0]) ? { found: 1 } : null
          }
          if (sql.startsWith('SELECT 1 AS found FROM appconfigs WHERE key LIKE ?')) {
            const prefix = String(args[0]).replace(/%$/, '')
            const exclude = args[1]
            for (const key of appconfigs.keys()) {
              if (key !== exclude && key.startsWith(prefix)) return { found: 1 }
            }
            return null
          }
          if (sql.includes('FROM users')) return { ...user }
          return null
        },
        all: async () => ({ results: [] }),
        run: async () => {
          if (sql.startsWith('UPDATE users') && sql.includes('tokens_revoked_before')) {
            user.tokens_revoked_before = Math.max(
              Number(user.tokens_revoked_before || 0),
              Number(args[0] || 0)
            )
            return {}
          }
          if (sql.startsWith('INSERT OR REPLACE INTO appconfigs') && String(args[1] || '').startsWith('auth_revoked:')) {
            appconfigs.set(args[1], args[2])
            return {}
          }
          if (sql.startsWith('DELETE FROM appconfigs') && sql.includes('auth_revoked')) return {}
          return {}
        },
      }
      return stmt
    },
  }
  return { db, user, appconfigs }
}

function authRequest(token) {
  return {
    json: async () => ({}),
    url: 'https://x.test/api/d1/auth/logout',
    headers: {
      get: (k) => (String(k).toLowerCase() === 'authorization' && token ? `Bearer ${token}` : null),
    },
  }
}

async function signLegacyToken(payload) {
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + 6 * 24 * 60 * 60 }
  const data = Buffer.from(JSON.stringify(body)).toString('base64url')
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(ENV.AUTH_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
  return `${data}.${Buffer.from(sigBuf).toString('base64url')}`
}

describe('BUG-024 (C-1): collision-safe logout revocation epoch', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('does not revoke a sibling token that collides on the same-millisecond issued-at value', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-16T08:00:00.000Z'))
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.5)
    try {
      vi.resetModules()
      const authA = await import('../../_auth.js')
      const tokenA = await authA.createAuthToken(ENV, { uid: 'u1', role: 'admin', ver: 0 })

      vi.resetModules()
      const authB = await import('../../_auth.js')
      const tokenB = await authB.createAuthToken(ENV, { uid: 'u1', role: 'admin', ver: 0 })

      const payloadA = await authA.verifyAuthToken(ENV, tokenA)
      const payloadB = await authB.verifyAuthToken(ENV, tokenB)
      expect(payloadA.iat).toBe(payloadB.iat)

      const { db, appconfigs } = makeAuthDb()
      const res = await logoutPost({ request: authRequest(tokenA), env: { ...ENV, DB: db } })
      expect(res.status).toBe(200)

      const revokedA = await resolveLiveAuthUser(db, payloadA)
      expect(revokedA._revoked).toBe(true)
      expect(revokedA._inactive).toBe(true)

      const liveB = await resolveLiveAuthUser(db, payloadB)
      expect(liveB._inactive).toBeUndefined()
      expect(liveB._revoked).toBeUndefined()
      expect(liveB.role).toBe('admin')

      expect(payloadA.jti).toBeTruthy()
      expect(payloadB.jti).toBeTruthy()
      expect(payloadA.jti).not.toBe(payloadB.jti)
      expect(Array.from(appconfigs.keys()).some((key) => key.startsWith('auth_revoked:'))).toBe(true)

      const meRevoked = await meGet({ request: authRequest(tokenA), env: { ...ENV, DB: db } })
      expect(meRevoked.status).toBe(401)
      const meLive = await meGet({ request: authRequest(tokenB), env: { ...ENV, DB: db } })
      expect(meLive.status).toBe(200)
    } finally {
      randomSpy.mockRestore()
    }
  })

  it('A-08 regression: logging out a same-millisecond higher-slot token keeps the sibling slot alive', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-16T08:00:00.000Z'))
    const randomSpy = vi.spyOn(Math, 'random')
    try {
      vi.resetModules()
      const authA = await import('../../_auth.js')
      randomSpy.mockReturnValue(0.1)
      const tokenA = await authA.createAuthToken(ENV, { uid: 'u1', role: 'admin', ver: 0 })

      vi.resetModules()
      const authB = await import('../../_auth.js')
      randomSpy.mockReturnValue(0.9)
      const tokenB = await authB.createAuthToken(ENV, { uid: 'u1', role: 'admin', ver: 0 })

      const payloadA = await authA.verifyAuthToken(ENV, tokenA)
      const payloadB = await authB.verifyAuthToken(ENV, tokenB)
      expect(payloadA.iat).toBeLessThan(payloadB.iat)
      expect(Math.floor(payloadA.iat / 4096)).toBe(Math.floor(payloadB.iat / 4096))

      const { db } = makeAuthDb()
      const res = await logoutPost({ request: authRequest(tokenB), env: { ...ENV, DB: db } })
      expect(res.status).toBe(200)

      const revokedB = await resolveLiveAuthUser(db, payloadB)
      expect(revokedB._revoked).toBe(true)
      expect(revokedB._inactive).toBe(true)

      const liveA = await resolveLiveAuthUser(db, payloadA)
      expect(liveA._inactive).toBeUndefined()
      expect(liveA._revoked).toBeUndefined()
      expect(liveA.role).toBe('admin')

      const resA = await logoutPost({ request: authRequest(tokenA), env: { ...ENV, DB: db } })
      expect(resA.status).toBe(200)
      const revokedA = await resolveLiveAuthUser(db, payloadA)
      expect(revokedA._revoked).toBe(true)
      expect(revokedA._inactive).toBe(true)
      const revokedBAfterA = await resolveLiveAuthUser(db, payloadB)
      expect(revokedBAfterA._revoked).toBe(true)
      expect(revokedBAfterA._inactive).toBe(true)
    } finally {
      randomSpy.mockRestore()
    }
  })

  it('still revokes legacy tokens without jti at the exact cutoff', async () => {
    const legacyIat = 123456789
    const token = await signLegacyToken({ uid: 'u1', username: 'alice', role: 'admin', ver: 0, iat: legacyIat })
    const payload = await verifyAuthToken(ENV, token)
    const { db } = makeAuthDb({ tokens_revoked_before: legacyIat })
    const resolved = await resolveLiveAuthUser(db, payload)
    expect(resolved._revoked).toBe(true)
    expect(resolved._inactive).toBe(true)
  })

  it('revokes tokens issued before the cutoff and accepts tokens issued after it', async () => {
    const older = await createAuthToken(ENV, { uid: 'u1', role: 'admin', ver: 0, iat: 500 })
    const newer = await createAuthToken(ENV, { uid: 'u1', role: 'admin', ver: 0, iat: 700 })
    const { db } = makeAuthDb({ tokens_revoked_before: 600 })
    const olderAuth = await resolveLiveAuthUser(db, await verifyAuthToken(ENV, older))
    expect(olderAuth._revoked).toBe(true)
    const newerAuth = await resolveLiveAuthUser(db, await verifyAuthToken(ENV, newer))
    expect(newerAuth._inactive).toBeUndefined()
  })

  it('fails closed at the exact cutoff when the revocation lookup errors', async () => {
    const token = await createAuthToken(ENV, { uid: 'u1', role: 'admin', ver: 0 })
    const payload = await verifyAuthToken(ENV, token)
    const db = {
      prepare: (sql) => ({
        bind: () => ({
          first: async () => {
            if (sql.startsWith('SELECT role, status, permissions, token_version, tokens_revoked_before FROM users')) {
              return { role: 'admin', status: 'active', permissions: '{}', token_version: 0, tokens_revoked_before: payload.iat }
            }
            if (sql.includes('FROM appconfigs')) throw new Error('D1 read timeout')
            return null
          },
        }),
      }),
    }
    const resolved = await resolveLiveAuthUser(db, payload)
    expect(resolved._inactive).toBe(true)
  })
})
