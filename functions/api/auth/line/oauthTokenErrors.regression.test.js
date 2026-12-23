import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequestGet as loginGet } from './login.js'
import { onRequestGet as callbackGet } from './callback.js'
import { createAuthToken } from '../../_auth.js'

const ENV = { AUTH_SECRET: 'line-oauth-token-err-test-secret' }

function makeDb(lineSettings) {
  return {
    prepare: vi.fn((sql) => {
      const respond = {
        bind: (...args) => {
          respond._args = args
          return respond
        },
        first: async () => {
          if (sql.includes('FROM appconfigs') && sql.includes('SELECT value')) {
            if (respond._args?.[0] === 'line_settings') {
              return { value: JSON.stringify(lineSettings) }
            }
          }
          if (sql.includes('FROM users WHERE line_user_id = ?')) {
            return {
              id: 'u1',
              username: 'line_u1',
              full_name: 'Line User',
              role: 'viewer',
              status: 'active',
              permissions: '{}',
              line_user_id: 'U1234',
              line_display_name: 'Line User',
              line_picture_url: null,
            }
          }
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
}

function makeState(nonce, returnTo = '/') {
  return createAuthToken(ENV, { purpose: 'line_login_state', nonce, returnTo })
}

describe('LINE OAuth setup whitespace trimming & invalid authorization code handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('trims whitespace around login_channel_id in login initiate and resume_state redirects', async () => {
    const db = makeDb({
      login_enabled: true,
      login_mode: 'oauth_only',
      login_channel_id: '  2009998888  ',
      login_channel_secret: '  secret_abc  ',
    })

    const state = await makeState('nonce-trim-1')
    const res = await loginGet({
      request: new Request(`https://x.test/api/auth/line/login?resume_state=${encodeURIComponent(state)}`),
      env: { ...ENV, DB: db },
    })

    expect(res.status).toBe(302)
    const location = new URL(res.headers.get('Location'))
    expect(location.searchParams.get('client_id')).toBe('2009998888')
  })

  it('trims whitespace around login_channel_id and login_channel_secret during token exchange', async () => {
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('/oauth2/v2.1/token')) {
        return new Response(JSON.stringify({ access_token: 'tok-ok' }), { status: 200 })
      }
      return new Response(JSON.stringify({ userId: 'U1234', displayName: 'Tester' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const db = makeDb({
      login_enabled: true,
      login_channel_id: '  2009998888  ',
      login_channel_secret: '  secret_abc  ',
    })
    const state = await makeState('nonce-trim-2')

    const res = await callbackGet({
      request: new Request(`https://x.test/api/auth/line/callback?code=CODE_OK&state=${encodeURIComponent(state)}`, {
        headers: { Cookie: 'line_oauth_state=nonce-trim-2' },
      }),
      env: { ...ENV, DB: db },
    })

    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toContain('line_auth=success')
    const tokenCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/oauth2/v2.1/token'))
    expect(tokenCall).toBeTruthy()
    const body = new URLSearchParams(tokenCall[1].body)
    expect(body.get('client_id')).toBe('2009998888')
    expect(body.get('client_secret')).toBe('secret_abc')
  })

  it('clears line_oauth_state cookie and returns a clear Thai message on invalid authorization code', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ error: 'invalid_grant', error_description: 'invalid authorization code' }),
        { status: 400 }
      )
    )
    vi.stubGlobal('fetch', fetchMock)

    const db = makeDb({
      login_enabled: true,
      login_channel_id: '2009998888',
      login_channel_secret: 'secret_abc',
    })
    const state = await makeState('nonce-invalid-code')

    const res = await callbackGet({
      request: new Request(`https://x.test/api/auth/line/callback?code=USED_CODE&state=${encodeURIComponent(state)}`, {
        headers: { Cookie: 'line_oauth_state=nonce-invalid-code' },
      }),
      env: { ...ENV, DB: db },
    })

    expect(res.status).toBe(302)
    const location = new URL(res.headers.get('Location'))
    const errMsg = location.searchParams.get('line_error') || ''
    expect(errMsg).toContain('หมดอายุหรือถูกใช้งานไปแล้ว')
    expect(errMsg).toContain('เข้าสู่ระบบด้วย LINE')
    const setCookie = res.headers.get('set-cookie') || ''
    expect(setCookie).toContain('line_oauth_state=;')
  })

  it('clears line_oauth_state cookie and preserves non-code LINE error descriptions', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ error: 'invalid_client', error_description: 'invalid client_secret' }),
        { status: 401 }
      )
    )
    vi.stubGlobal('fetch', fetchMock)

    const db = makeDb({
      login_enabled: true,
      login_channel_id: '2009998888',
      login_channel_secret: 'wrong_secret',
    })
    const state = await makeState('nonce-invalid-client')

    const res = await callbackGet({
      request: new Request(`https://x.test/api/auth/line/callback?code=CODE_X&state=${encodeURIComponent(state)}`, {
        headers: { Cookie: 'line_oauth_state=nonce-invalid-client' },
      }),
      env: { ...ENV, DB: db },
    })

    expect(res.status).toBe(302)
    const location = new URL(res.headers.get('Location'))
    expect(location.searchParams.get('line_error')).toBe('LINE Login ล้มเหลว: invalid client_secret')
    expect(res.headers.get('set-cookie') || '').toContain('line_oauth_state=;')
  })

  it('replays the first redirect without calling LINE token endpoint twice when callback is hit twice with the same code', async () => {
    const store = new Map()
    const lineSettings = {
      login_enabled: true,
      login_channel_id: '2009998888',
      login_channel_secret: 'secret_abc',
    }
    const db = {
      prepare: vi.fn((sql) => {
        const respond = {
          bind: (...args) => {
            respond._args = args
            return respond
          },
          first: async () => {
            if (sql.includes('FROM appconfigs') && sql.includes('SELECT value')) {
              const key = respond._args?.[0]
              if (key === 'line_settings') return { value: JSON.stringify(lineSettings) }
              if (store.has(key)) return { value: store.get(key) }
              return null
            }
            if (sql.includes('FROM users WHERE line_user_id = ?')) {
              return {
                id: 'u1',
                username: 'line_u1',
                full_name: 'Line User',
                role: 'viewer',
                status: 'active',
                permissions: '{}',
                line_user_id: 'U1234',
                line_display_name: 'Line User',
                line_picture_url: null,
              }
            }
            if (sql.includes('token_version')) return { token_version: 0 }
            if (sql.includes('tokens_revoked_before')) return { tokens_revoked_before: 0 }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => {
            if (sql.includes('INSERT INTO appconfigs') || sql.includes('REPLACE INTO appconfigs')) {
              const key = respond._args?.[0] === 'line_oauth_cb_' || String(respond._args?.[1] || '').startsWith('line_')
                ? respond._args?.[1]
                : respond._args?.[0]
              const val = key === respond._args?.[1] ? respond._args?.[2] : respond._args?.[1]
              if (sql.includes('INSERT OR IGNORE') && store.has(key)) {
                return { meta: { changes: 0 } }
              }
              if (key) store.set(key, val)
              return { meta: { changes: 1 } }
            }
            return { meta: { changes: 1 } }
          },
        }
        return respond
      }),
      batch: vi.fn(async () => []),
    }

    let tokenCalls = 0
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('/oauth2/v2.1/token')) {
        tokenCalls += 1
        if (tokenCalls > 1) {
          return new Response(
            JSON.stringify({ error: 'invalid_grant', error_description: 'invalid authorization code' }),
            { status: 400 }
          )
        }
        return new Response(JSON.stringify({ access_token: 'tok-ok' }), { status: 200 })
      }
      return new Response(JSON.stringify({ userId: 'U1234', displayName: 'Tester' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const state = await makeState('nonce-double-hit')
    const url = `https://x.test/api/auth/line/callback?code=SINGLE_USE_CODE&state=${encodeURIComponent(state)}`

    const res1 = await callbackGet({
      request: new Request(url, { headers: { Cookie: 'line_oauth_state=nonce-double-hit' } }),
      env: { ...ENV, DB: db },
    })
    const res2 = await callbackGet({
      request: new Request(url, { headers: { Cookie: 'line_oauth_state=nonce-double-hit' } }),
      env: { ...ENV, DB: db },
    })

    expect(res1.status).toBe(302)
    expect(res2.status).toBe(302)
    expect(res1.headers.get('Location')).toContain('line_auth=success')
    expect(res2.headers.get('Location')).toBe(res1.headers.get('Location'))
    expect(tokenCalls).toBe(1)
  })

  it('B20: coordinates concurrent duplicate callbacks so only one calls LINE token endpoint', async () => {
    const store = new Map()
    const lineSettings = {
      login_enabled: true,
      login_channel_id: '2009998888',
      login_channel_secret: 'secret_abc',
    }
    const db = {
      prepare: vi.fn((sql) => {
        const respond = {
          bind: (...args) => {
            respond._args = args
            return respond
          },
          first: async () => {
            if (sql.includes('FROM appconfigs') && sql.includes('SELECT value')) {
              const key = respond._args?.[0]
              if (key === 'line_settings') return { value: JSON.stringify(lineSettings) }
              if (store.has(key)) return { value: store.get(key) }
              return null
            }
            if (sql.includes('FROM users WHERE line_user_id = ?')) {
              return {
                id: 'u1',
                username: 'line_u1',
                full_name: 'Line User',
                role: 'viewer',
                status: 'active',
                permissions: '{}',
                line_user_id: 'U1234',
                line_display_name: 'Line User',
                line_picture_url: null,
              }
            }
            if (sql.includes('token_version')) return { token_version: 0 }
            if (sql.includes('tokens_revoked_before')) return { tokens_revoked_before: 0 }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => {
            if (sql.includes('DELETE FROM appconfigs')) {
              store.delete(respond._args?.[0])
              return { meta: { changes: 1 } }
            }
            if (sql.includes('INSERT OR IGNORE INTO appconfigs')) {
              const key = respond._args?.[0]
              const val = respond._args?.[1]
              if (store.has(key)) return { meta: { changes: 0 } }
              store.set(key, val)
              return { meta: { changes: 1 } }
            }
            if (sql.includes('INSERT INTO appconfigs') || sql.includes('REPLACE INTO appconfigs')) {
              const key = String(respond._args?.[1] || '').startsWith('line_')
                ? respond._args?.[1]
                : respond._args?.[0]
              const val = key === respond._args?.[1] ? respond._args?.[2] : respond._args?.[1]
              if (key) store.set(key, val)
              return { meta: { changes: 1 } }
            }
            return { meta: { changes: 1 } }
          },
        }
        return respond
      }),
      batch: vi.fn(async () => []),
    }

    let tokenCalls = 0
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('/oauth2/v2.1/token')) {
        tokenCalls += 1
        const callNum = tokenCalls
        await new Promise((r) => setTimeout(r, 40))
        if (callNum > 1) {
          return new Response(
            JSON.stringify({ error: 'invalid_grant', error_description: 'invalid authorization code' }),
            { status: 400 }
          )
        }
        return new Response(JSON.stringify({ access_token: 'tok-ok' }), { status: 200 })
      }
      return new Response(JSON.stringify({ userId: 'U1234', displayName: 'Tester' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const state = await makeState('nonce-concurrent-hit')
    const url = `https://x.test/api/auth/line/callback?code=CONCURRENT_CODE&state=${encodeURIComponent(state)}`

    const [res1, res2] = await Promise.all([
      callbackGet({
        request: new Request(url, { headers: { Cookie: 'line_oauth_state=nonce-concurrent-hit' } }),
        env: { ...ENV, DB: db },
      }),
      callbackGet({
        request: new Request(url, { headers: { Cookie: 'line_oauth_state=nonce-concurrent-hit' } }),
        env: { ...ENV, DB: db },
      }),
    ])

    expect(res1.status).toBe(302)
    expect(res2.status).toBe(302)
    expect(res1.headers.get('Location')).toContain('line_auth=success')
    expect(res2.headers.get('Location')).toBe(res1.headers.get('Location'))
    expect(tokenCalls).toBe(1)
  })

  it('B24/B20: rejects cookie-less replay requests while replaying for the originating browser via replay cookie', async () => {
    const store = new Map()
    const lineSettings = {
      login_enabled: true,
      login_channel_id: '2009998888',
      login_channel_secret: 'secret_abc',
    }
    const db = {
      prepare: vi.fn((sql) => {
        const respond = {
          bind: (...args) => {
            respond._args = args
            return respond
          },
          first: async () => {
            if (sql.includes('FROM appconfigs') && sql.includes('SELECT value')) {
              const key = respond._args?.[0]
              if (key === 'line_settings') return { value: JSON.stringify(lineSettings) }
              if (store.has(key)) return { value: store.get(key) }
              return null
            }
            if (sql.includes('FROM users WHERE line_user_id = ?')) {
              return {
                id: 'u1',
                username: 'line_u1',
                full_name: 'Line User',
                role: 'viewer',
                status: 'active',
                permissions: '{}',
                line_user_id: 'U1234',
                line_display_name: 'Line User',
                line_picture_url: null,
              }
            }
            if (sql.includes('token_version')) return { token_version: 0 }
            if (sql.includes('tokens_revoked_before')) return { tokens_revoked_before: 0 }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => {
            if (sql.includes('DELETE FROM appconfigs')) {
              store.delete(respond._args?.[0])
              return { meta: { changes: 1 } }
            }
            if (sql.includes('INSERT OR IGNORE INTO appconfigs')) {
              const key = respond._args?.[0]
              const val = respond._args?.[1]
              if (store.has(key)) return { meta: { changes: 0 } }
              store.set(key, val)
              return { meta: { changes: 1 } }
            }
            if (sql.includes('INSERT INTO appconfigs') || sql.includes('REPLACE INTO appconfigs')) {
              const key = String(respond._args?.[1] || '').startsWith('line_')
                ? respond._args?.[1]
                : respond._args?.[0]
              const val = key === respond._args?.[1] ? respond._args?.[2] : respond._args?.[1]
              if (key) store.set(key, val)
              return { meta: { changes: 1 } }
            }
            return { meta: { changes: 1 } }
          },
        }
        return respond
      }),
      batch: vi.fn(async () => []),
    }

    let tokenCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (reqUrl) => {
      if (String(reqUrl).includes('oauth2/v2.1/token')) {
        tokenCalls += 1
        return new Response(JSON.stringify({ access_token: 'tok-seq' }), { status: 200 })
      }
      return new Response(JSON.stringify({ userId: 'U1234', displayName: 'Tester' }), { status: 200 })
    }))

    const state = await makeState('nonce-seq-cleared')
    const url = `https://x.test/api/auth/line/callback?code=SEQ_CODE&state=${encodeURIComponent(state)}`

    // First callback includes the OAuth state cookie, clears it, and sets a 60s replay cookie.
    const res1 = await callbackGet({
      request: new Request(url, { headers: { Cookie: 'line_oauth_state=nonce-seq-cleared' } }),
      env: { ...ENV, DB: db },
    })
    expect(res1.status).toBe(302)
    expect(res1.headers.get('Location')).toContain('line_auth=success')
    expect(res1.headers.get('Set-Cookie')).toContain('line_oauth_state=; HttpOnly')
    expect(res1.headers.get('Set-Cookie')).toContain('Max-Age=0')
    expect(res1.headers.get('Set-Cookie')).toContain('line_oauth_replay=nonce-seq-cleared')

    // B24: A cookie-less attacker browser with leaked code+state MUST be rejected (CSRF Failed).
    const cookieLessRes = await callbackGet({
      request: new Request(url),
      env: { ...ENV, DB: db },
    })
    expect(cookieLessRes.status).toBe(302)
    expect(cookieLessRes.headers.get('Location')).toContain('CSRF')
    expect(cookieLessRes.headers.get('Location')).not.toContain('line_code=')

    // B20: Sequential duplicate on the SAME browser (carrying the replay cookie) still replays.
    const sameBrowserReplay = await callbackGet({
      request: new Request(url, { headers: { Cookie: 'line_oauth_replay=nonce-seq-cleared' } }),
      env: { ...ENV, DB: db },
    })
    expect(sameBrowserReplay.status).toBe(302)
    expect(sameBrowserReplay.headers.get('Location')).toBe(res1.headers.get('Location'))
    expect(tokenCalls).toBe(1)

    // Replay cookie alone cannot authorize a different/uncached authorization code.
    const otherCodeUrl = `https://x.test/api/auth/line/callback?code=OTHER_CODE&state=${encodeURIComponent(state)}`
    const otherCodeRes = await callbackGet({
      request: new Request(otherCodeUrl, { headers: { Cookie: 'line_oauth_replay=nonce-seq-cleared' } }),
      env: { ...ENV, DB: db },
    })
    expect(otherCodeRes.status).toBe(302)
    expect(otherCodeRes.headers.get('Location')).toContain('CSRF')
    expect(tokenCalls).toBe(1)
  })

  it('B20 residual: releases pending claim on non-token error paths (e.g. login_enabled=false)', async () => {
    const store = new Map()
    const db = {
      prepare: vi.fn((sql) => {
        const respond = {
          bind: (...args) => {
            respond._args = args
            return respond
          },
          first: async () => {
            if (sql.includes('FROM appconfigs') && sql.includes('SELECT value')) {
              const key = respond._args?.[0]
              if (key === 'line_settings') return { value: JSON.stringify({ login_enabled: false }) }
              if (store.has(key)) return { value: store.get(key) }
              return null
            }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => {
            if (sql.includes('DELETE FROM appconfigs')) {
              store.delete(respond._args?.[0])
              return { meta: { changes: 1 } }
            }
            if (sql.includes('INSERT OR IGNORE INTO appconfigs')) {
              const key = respond._args?.[0]
              const val = respond._args?.[1]
              if (store.has(key)) return { meta: { changes: 0 } }
              store.set(key, val)
              return { meta: { changes: 1 } }
            }
            return { meta: { changes: 1 } }
          },
        }
        return respond
      }),
      batch: vi.fn(async () => []),
    }

    const state = await makeState('nonce-release-err')
    const res = await callbackGet({
      request: new Request(`https://x.test/api/auth/line/callback?code=ERR_PATH_CODE&state=${encodeURIComponent(state)}`, {
        headers: { Cookie: 'line_oauth_state=nonce-release-err' },
      }),
      env: { ...ENV, DB: db },
    })

    expect(res.status).toBe(302)
    expect(new URL(res.headers.get('Location')).searchParams.get('line_error')).toContain('ถูกปิดใช้งาน')
    expect([...store.keys()].filter((k) => k.startsWith('line_oauth_cb_'))).toHaveLength(0)
  })

  it('B20 residual: aborts instead of calling LINE token endpoint when existing pending claim does not resolve in time', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const db = {
      prepare: vi.fn((sql) => {
        const respond = {
          bind: (...args) => {
            respond._args = args
            return respond
          },
          first: async () => {
            if (sql.includes('FROM appconfigs') && sql.includes('SELECT value')) {
              const key = respond._args?.[0]
              if (key === 'line_settings') {
                return { value: JSON.stringify({ login_enabled: true, login_channel_id: '2009998888', login_channel_secret: 'secret_abc' }) }
              }
              if (String(key).startsWith('line_oauth_cb_')) {
                return { value: JSON.stringify({ status: 'pending', created_at: Date.now() }) }
              }
              return null
            }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => {
            if (sql.includes('INSERT OR IGNORE INTO appconfigs')) return { meta: { changes: 0 } }
            return { meta: { changes: 1 } }
          },
        }
        return respond
      }),
      batch: vi.fn(async () => []),
    }

    const state = await makeState('nonce-pending-timeout')
    const res = await callbackGet({
      request: new Request(`https://x.test/api/auth/line/callback?code=SLOW_CODE&state=${encodeURIComponent(state)}`, {
        headers: { Cookie: 'line_oauth_state=nonce-pending-timeout' },
      }),
      env: { ...ENV, DB: db },
    })

    expect(res.status).toBe(302)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(new URL(res.headers.get('Location')).searchParams.get('line_error')).toContain('เข้าสู่ระบบด้วย LINE')
  })
})
