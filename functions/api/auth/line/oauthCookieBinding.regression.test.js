import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequestGet as loginGet } from './login.js'
import { onRequestGet as callbackGet } from './callback.js'
import { createAuthToken, verifyAuthToken } from '../../_auth.js'

const ENV = { AUTH_SECRET: 'line-oauth-cookie-test-secret' }

function loginDb() {
  return {
    prepare: vi.fn((sql) => ({
      bind: (...args) => ({
        first: async () => {
          if (sql.includes('FROM appconfigs') && args[0] === 'line_settings') {
            return {
              value: JSON.stringify({
                login_mode: 'oauth_only',
                login_channel_id: '2001234567',
                login_channel_secret: 'secret',
                login_enabled: true,
                supervisors: [],
                technicians: [],
                needle_keepers: [],
              }),
            }
          }
          return null
        },
        run: async () => ({}),
        all: async () => ({ results: [] }),
      }),
    })),
  }
}

function callbackDb(userRow) {
  const statements = []
  const db = {
    prepare: vi.fn((sql) => {
      const record = { sql, args: [] }
      statements.push(record)
      const respond = {
        bind: (...args) => {
          record.args = args
          return respond
        },
        first: async () => {
          if (sql.includes('FROM appconfigs') && sql.includes('SELECT value')) {
            return {
              value: JSON.stringify({
                login_enabled: true,
                login_channel_id: '2001234567',
                login_channel_secret: 'secret',
              }),
            }
          }
          if (sql.includes('FROM users WHERE line_user_id = ?')) return userRow
          if (sql.includes('token_version')) return { token_version: 0 }
          if (sql.includes('tokens_revoked_before')) return { tokens_revoked_before: 0 }
          return null
        },
        all: async () => ({ results: [] }),
        run: async () => ({ meta: { changes: 1 } }),
      }
      return respond
    }),
    batch: vi.fn(async () => []),
  }
  return { db, statements }
}

function makeState(nonce, returnTo = '/') {
  return createAuthToken(ENV, { purpose: 'line_login_state', nonce, returnTo })
}

describe('AO-15: LINE OAuth state is bound to the initiating browser', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sets an HttpOnly state cookie whose nonce matches the signed OAuth state', async () => {
    const res = await loginGet({
      request: new Request('https://x.test/api/auth/line/login?format=json'),
      env: { ...ENV, DB: loginDb() },
    })
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.mode).toBe('oauth')

    const stateData = await verifyAuthToken(ENV, body.state)
    expect(stateData.purpose).toBe('line_login_state')
    expect(typeof stateData.nonce).toBe('string')
    const cookie = res.headers.get('set-cookie') || ''
    expect(cookie).toContain(`line_oauth_state=${encodeURIComponent(stateData.nonce)}`)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Lax/i)
  })

  it('rejects a callback without the matching browser cookie before calling LINE', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { db, statements } = callbackDb(null)
    const state = await makeState('nonce-1')

    const res = await callbackGet({
      request: new Request(`https://x.test/api/auth/line/callback?code=CODE1&state=${encodeURIComponent(state)}`),
      env: { ...ENV, DB: db },
    })

    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toContain('line_error=')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(statements.some((s) => s.sql.includes('INSERT INTO users'))).toBe(false)
  })

  it('rejects a callback whose browser cookie has a different nonce', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { db } = callbackDb(null)
    const state = await makeState('nonce-1')

    const res = await callbackGet({
      request: new Request(`https://x.test/api/auth/line/callback?code=CODE1&state=${encodeURIComponent(state)}`, {
        headers: { Cookie: 'line_oauth_state=nonce-other' },
      }),
      env: { ...ENV, DB: db },
    })

    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toContain('line_error=')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('accepts the matching cookie and clears it after a successful callback', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'line-access' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ userId: 'U1', displayName: 'Test User' }) }))
    const { db } = callbackDb({
      id: 'u1',
      username: 'line_u1',
      full_name: 'Test User',
      role: 'technician',
      status: 'active',
      permissions: '{}',
      line_user_id: 'U1',
      line_display_name: 'Test User',
      line_picture_url: null,
    })
    const state = await makeState('nonce-ok', '/workorders')

    const res = await callbackGet({
      request: new Request(`https://x.test/api/auth/line/callback?code=CODE1&state=${encodeURIComponent(state)}`, {
        headers: { Cookie: 'line_oauth_state=nonce-ok' },
      }),
      env: { ...ENV, DB: db },
    })

    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toContain('line_auth=success')
    expect(res.headers.get('Location')).toContain('line_code=')
    const cookie = res.headers.get('set-cookie') || ''
    expect(cookie).toContain('line_oauth_state=;')
    expect(cookie).toMatch(/Max-Age=0/i)
  })

  it('returns a same-origin handoff URL for QR OAuth login so another device can bind its cookie', async () => {
    const res = await loginGet({
      request: new Request('https://x.test/api/auth/line/login?format=json'),
      env: { ...ENV, DB: loginDb() },
    })
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.mode).toBe('oauth')
    const handoff = new URL(body.url)
    expect(handoff.origin).toBe('https://x.test')
    expect(handoff.pathname).toBe('/api/auth/line/login')
    expect(handoff.searchParams.get('resume_state')).toBe(body.state)
  })

  it('resume_state handoff sets the state cookie on the scanning browser before LINE authorize', async () => {
    const state = await makeState('nonce-scan')
    const res = await loginGet({
      request: new Request(`https://x.test/api/auth/line/login?resume_state=${encodeURIComponent(state)}`),
      env: { ...ENV, DB: loginDb() },
    })

    expect(res.status).toBe(302)
    expect(res.headers.get('set-cookie') || '').toContain('line_oauth_state=nonce-scan')
    const location = new URL(res.headers.get('Location'))
    expect(location.origin).toBe('https://access.line.me')
    expect(location.searchParams.get('state')).toBe(state)
    expect(location.searchParams.get('client_id')).toBe('2001234567')
    expect(location.searchParams.get('redirect_uri')).toBe('https://x.test/api/auth/line/callback')
  })

  it('rejects a resume_state handoff with an invalid signature', async () => {
    const res = await loginGet({
      request: new Request('https://x.test/api/auth/line/login?resume_state=forged-state'),
      env: { ...ENV, DB: loginDb() },
    })

    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toContain('line_error=')
    expect(res.headers.get('Location')).not.toContain('access.line.me')
  })
})
