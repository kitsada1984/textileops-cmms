import { describe, it, expect, vi, afterEach } from 'vitest'

const ENV = { AUTH_SECRET: 'cross-isolate-secret' }

describe('logout revocation epoch cross-isolate iat (C-03)', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('mints distinct iat values for tokens created in the same millisecond across isolates', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-16T08:00:00.000Z'))
    const randomSpy = vi.spyOn(Math, 'random')
    try {
      vi.resetModules()
      const modA = await import('../../_auth.js')
      randomSpy.mockReturnValue(0.1)
      const tokenA = await modA.createAuthToken(ENV, { uid: 'u1', role: 'admin' })

      vi.resetModules()
      const modB = await import('../../_auth.js')
      randomSpy.mockReturnValue(0.9)
      const tokenB = await modB.createAuthToken(ENV, { uid: 'u1', role: 'admin' })

      const payloadA = await modA.verifyAuthToken(ENV, tokenA)
      const payloadB = await modB.verifyAuthToken(ENV, tokenB)
      expect(payloadA.iat).not.toBe(payloadB.iat)
      expect(payloadB.iat).toBeGreaterThan(payloadA.iat)
    } finally {
      randomSpy.mockRestore()
    }
  })

  it('honors a minimum issued-at so a token minted after logout is not born revoked', async () => {
    const { createAuthToken, verifyAuthToken } = await import('../../_auth.js')
    const cutoff = Date.now() * 4096 + 100000
    const token = await createAuthToken(ENV, { uid: 'u1', role: 'admin' }, { minIssuedAt: cutoff })
    const payload = await verifyAuthToken(ENV, token)
    expect(payload.iat).toBeGreaterThan(cutoff)
  })

  it('login mints a token above the live logout cutoff even in the same wall-clock millisecond', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-16T08:00:00.000Z'))
    vi.resetModules()
    const auth = await import('../../_auth.js')
    const { onRequestPost: loginPost } = await import('./login.js')

    const cutoff = Date.now() * 4096 + 100000
    const passwordSalt = 'salt-1'
    const passwordHash = await auth.sha256Hex(passwordSalt + 'pw1234')
    const row = {
      id: 'u1',
      username: 'alice',
      full_name: 'Alice',
      role: 'admin',
      status: 'active',
      permissions: '{}',
      password_hash: passwordHash,
      password_salt: passwordSalt,
      token_version: 0,
      tokens_revoked_before: cutoff,
    }
    const db = {
      prepare: vi.fn((sql) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => (String(sql).includes('FROM users') ? row : null)),
          run: vi.fn(async () => ({})),
        })),
      })),
    }

    const res = await loginPost({
      request: {
        json: async () => ({ username: 'alice', password: 'pw1234' }),
        headers: { get: () => null },
        url: 'https://x.test/api/d1/auth/login',
      },
      env: { ...ENV, DB: db },
    })
    const body = await res.json()
    expect(res.status).toBe(200)
    const payload = await auth.verifyAuthToken(ENV, body.token)
    expect(payload.iat).toBeGreaterThan(cutoff)
  })
})
