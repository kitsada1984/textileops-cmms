import { describe, expect, it } from 'vitest'
import { createAuthToken, verifyAuthToken, resolveLiveAuthUser, buildRevokedTokenKey } from '../../_auth.js'

const ENV = { AUTH_SECRET: 'legacy-marker-test-secret' }
const hex = (value) => Buffer.from(String(value), 'utf8').toString('hex')

function makeDb({ tokensRevokedBefore, markers = new Map() }) {
  const user = {
    id: 'u1',
    username: 'alice',
    full_name: 'Alice',
    role: 'admin',
    status: 'active',
    permissions: '{}',
    token_version: 0,
    tokens_revoked_before: tokensRevokedBefore,
  }
  const db = {
    prepare: (sql) => {
      let args = []
      const stmt = {
        bind: (...values) => { args = values; return stmt },
        async first() {
          if (sql.startsWith('SELECT role, status, permissions, token_version, tokens_revoked_before FROM users')) {
            return { ...user }
          }
          if (sql.startsWith('SELECT 1 AS found FROM appconfigs WHERE key = ?')) {
            return markers.has(args[0]) ? { found: 1 } : null
          }
          if (sql.startsWith('SELECT 1 AS found FROM appconfigs WHERE key LIKE ?')) {
            const prefix = String(args[0] || '').replace(/%$/, '')
            const exclude = args[1]
            for (const key of markers.keys()) {
              if (key !== exclude && key.startsWith(prefix)) return { found: 1 }
            }
            return null
          }
          return null
        },
        async all() {
          if (sql.startsWith('SELECT key FROM appconfigs WHERE key LIKE ?')) {
            const prefix = String(args[0] || '').replace(/%$/, '')
            return { results: Array.from(markers.keys()).filter((key) => key.startsWith(prefix)).map((key) => ({ key })) }
          }
          return { results: [] }
        },
      }
      return stmt
    },
  }
  return { db }
}

describe('RK-1 regression: legacy logout marker with raw slot-scaled iat', () => {
  it('keeps a same-millisecond sibling token alive while still revoking the logged-out token', async () => {
    const ms = 1797500000000
    const rawIatA = ms * 4096 + 100
    const rawIatB = ms * 4096 + 200
    const tokenA = await createAuthToken(ENV, { uid: 'u1', role: 'admin', ver: 0, iat: rawIatA, jti: 'jti-A' })
    const tokenB = await createAuthToken(ENV, { uid: 'u1', role: 'admin', ver: 0, iat: rawIatB, jti: 'jti-B' })
    const payloadA = await verifyAuthToken(ENV, tokenA)
    const payloadB = await verifyAuthToken(ENV, tokenB)
    const legacyKey = `auth_revoked:${hex('u1')}:${rawIatA}:${hex('jti-A')}`
    expect(legacyKey).not.toBe(buildRevokedTokenKey('u1', rawIatA, 'jti-A'))
    const markers = new Map([[legacyKey, { found: 1 }]])
    const { db } = makeDb({ tokensRevokedBefore: rawIatA, markers })

    const resolvedA = await resolveLiveAuthUser(db, payloadA)
    expect(resolvedA._revoked).toBe(true)
    expect(resolvedA._inactive).toBe(true)

    const resolvedB = await resolveLiveAuthUser(db, payloadB)
    expect(resolvedB._revoked).toBeUndefined()
    expect(resolvedB._inactive).toBeUndefined()
    expect(resolvedB.role).toBe('admin')
  })

  it('keeps the legacy inclusive fail-closed behavior when no marker exists at the cutoff', async () => {
    const ms = 1797500010000
    const rawIat = ms * 4096 + 100
    const token = await createAuthToken(ENV, { uid: 'u1', role: 'admin', ver: 0, iat: rawIat, jti: 'jti-none' })
    const payload = await verifyAuthToken(ENV, token)
    const { db } = makeDb({ tokensRevokedBefore: rawIat, markers: new Map() })

    const resolved = await resolveLiveAuthUser(db, payload)
    expect(resolved._revoked).toBe(true)
  })
})
