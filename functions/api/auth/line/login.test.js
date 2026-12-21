import { describe, it, expect, vi } from 'vitest'
import { onRequestGet } from './login.js'

// Locks the bot-QR login URL shape: short ASCII-only prefilled message so
// the QR stays sparse and scannable (Thai text percent-encodes ~9x and
// pushed the URL past 200 chars). The #CODE must survive for webhook match.
function makeDb() {
  const run = vi.fn(async () => ({}))
  const first = vi.fn(async () => null)
  const prepare = vi.fn((sql) => ({
    bind: (...args) => ({ first, run, all: async () => ({ results: [] }) }),
  }))
  return { prepare }
}

function getRequest(query = 'format=json') {
  return { url: `https://x.test/api/auth/line/login?${query}` }
}

describe('line login QR url', () => {
  it('returns a short scannable bot deep-link carrying the session code', async () => {
    const res = await onRequestGet({ request: getRequest(), env: { DB: makeDb() } })
    const data = await res.json()

    expect(data.ok).toBe(true)
    expect(data.mode).toBe('bot_qr')
    expect(data.url.length).toBeLessThan(100)
    expect(data.url).toContain(encodeURIComponent(`#${data.session_code}`))
    expect(decodeURIComponent(new URL(data.url).search.slice(1))).toBe(`TextileOps #${data.session_code}`)
  })

  it('requires the bot-QR poll secret for check_session', async () => {
    const rows = new Map()
    const db = {
      prepare: (sql) => ({
        bind: (...args) => ({
          first: async () => {
            if (sql.startsWith('SELECT value FROM appconfigs')) {
              const value = rows.get(args[0])
              return value ? { value } : null
            }
            return null
          },
          run: async () => {
            if (sql.startsWith('INSERT INTO appconfigs')) rows.set(args[1], args[2])
            return {}
          },
          all: async () => ({ results: [] }),
        }),
      }),
    }
    const created = await (await onRequestGet({ request: getRequest(), env: { DB: db } })).json()
    expect(created.poll_secret).toMatch(/^[a-f0-9]{48}$/)

    const denied = await onRequestGet({
      request: getRequest(`check_session=${created.session_code}`),
      env: { DB: db },
    })
    expect(denied.status).toBe(403)

    const allowed = await onRequestGet({
      request: {
        url: `https://x.test/api/auth/line/login?check_session=${created.session_code}`,
        headers: { get: (key) => key.toLowerCase() === 'x-qr-poll-secret' ? created.poll_secret : null },
      },
      env: { DB: db },
    })
    expect(allowed.status).toBe(200)
    expect((await allowed.json()).status).toBe('pending')
  })

  it('answers pending for an unknown session instead of leaking state', async () => {
    const res = await onRequestGet({
      request: getRequest('check_session=NOPE12'),
      env: { DB: makeDb() },
    })
    const data = await res.json()

    expect(res.status).toBe(404)
    expect(data.status).toBe('expired')
  })

  it('re-provisions a deleted user when exchanged via magic token', async () => {
    const run = vi.fn(async () => ({}))
    const prepare = vi.fn((sql) => ({
      bind: (...args) => ({
        first: async () => {
          if (sql.includes('FROM appconfigs') && args[0] === 'line_magic_MAGICTOKEN123') {
            return {
              value: JSON.stringify({
                token: 'old-token',
                user: { id: 'usr_deleted', line_user_id: 'U999999', full_name: 'Test ReLogin' },
                returnTo: '/dashboard',
                created_at: Date.now(),
              }),
            }
          }
          if (sql.includes('FROM appconfigs') && args[0] === 'line_settings') {
            return { value: JSON.stringify({ login_default_role: 'user' }) }
          }
          if (sql.includes('FROM users WHERE')) return null
          return null
        },
        run,
        all: async () => ({ results: [] }),
      }),
    }))

    const res = await onRequestGet({
      request: getRequest('magic_token=MAGICTOKEN123'),
      env: { DB: { prepare }, AUTH_SECRET: 'test-secret' },
    })

    expect(res.status).toBe(302)
    const location = res.headers.get('Location')
    expect(location).toContain('line_auth=success')
    expect(location).toContain('line_code=')
    expect(location).not.toContain('line_token=')
    expect(location).not.toContain('line_user=')
    expect(location).not.toContain('old-token')
    // Verification that INSERT INTO users was called to re-provision the deleted user
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO users'))
    // Magic token is single-use: consumed/deleted upon exchange
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM appconfigs'))
  })

  it('does not write global line_latest_pending_session and rejects expired magic tokens', async () => {
    const run = vi.fn(async () => ({}))
    const prepare = vi.fn(() => ({
      bind: () => ({ first: async () => null, run, all: async () => ({ results: [] }) }),
    }))
    const loginRes = await onRequestGet({ request: getRequest(), env: { DB: { prepare } } })
    expect(loginRes.status).toBe(200)
    const savedKeys = prepare.mock.calls.flatMap((c) => c)
    expect(savedKeys.join(' ')).not.toContain('line_latest_pending_session')

    const expiredRes = await onRequestGet({
      request: getRequest('magic_token=OLD123'),
      env: {
        DB: {
          prepare: () => ({
            bind: () => ({
              first: async () => ({
                value: JSON.stringify({
                  token: 'old',
                  user: { id: 'u1' },
                  created_at: Date.now() - 20 * 60 * 1000,
                }),
              }),
              run: async () => ({}),
            }),
          }),
        },
        AUTH_SECRET: 'test-secret',
      },
    })
    expect(expiredRes.status).toBe(302)
    expect(expiredRes.headers.get('Location')).toContain('line_error=')
  })

  it('check_session rejects inactive user with 403 and deletes session token after single use', async () => {
    const store = new Map([
      [
        'line_login_session_ACT999',
        JSON.stringify({ status: 'authenticated', token: 'tok-act', poll_secret: 'sec-act', user: { id: 'u-inactive' }, created_at: Date.now() }),
      ],
      [
        'line_login_session_OK1234',
        JSON.stringify({ status: 'authenticated', token: 'tok-ok', poll_secret: 'sec-ok', user: { id: 'u-active' }, created_at: Date.now() }),
      ],
    ])
    const db = {
      prepare: (sql) => ({
        bind: (...args) => ({
          first: async () => {
            if (sql.includes('FROM appconfigs')) {
              const val = store.get(args[0])
              return val ? { value: val } : null
            }
            if (sql.includes('FROM users')) {
              if (args[0] === 'u-inactive') {
                return { id: 'u-inactive', username: 'disabled', role: 'viewer', status: 'inactive' }
              }
              if (args[0] === 'u-active') {
                return { id: 'u-active', username: 'active', role: 'admin', status: 'active' }
              }
            }
            return null
          },
          run: async () => {
            if (sql.includes('DELETE FROM appconfigs')) {
              store.delete(args[0])
            }
            return {}
          },
        }),
      }),
    }

    const inactiveRes = await onRequestGet({
      request: new Request('https://x.test/api/auth/line/login?check_session=ACT999', {
        headers: { 'X-QR-Poll-Secret': 'sec-act' },
      }),
      env: { DB: db, AUTH_SECRET: 'test-secret' },
    })
    expect(inactiveRes.status).toBe(403)
    expect(store.has('line_login_session_ACT999')).toBe(false)

    const firstOkRes = await onRequestGet({
      request: new Request('https://x.test/api/auth/line/login?check_session=OK1234', {
        headers: { 'X-QR-Poll-Secret': 'sec-ok' },
      }),
      env: { DB: db, AUTH_SECRET: 'test-secret' },
    })
    expect(firstOkRes.status).toBe(200)
    const firstBody = await firstOkRes.json()
    expect(firstBody.ok).toBe(true)
    expect(firstBody.status).toBe('authenticated')
    expect(typeof firstBody.token).toBe('string')
    expect(firstBody.token.length).toBeGreaterThan(10)
    expect(firstBody.token).not.toBe('tok-ok')
    expect(store.has('line_login_session_OK1234')).toBe(false)

    const replayRes = await onRequestGet({
      request: new Request('https://x.test/api/auth/line/login?check_session=OK1234'),
      env: { DB: db, AUTH_SECRET: 'test-secret' },
    })
    expect(replayRes.status).toBe(404)
  })

  it('A-23: rejects magic tokens with missing or invalid created_at fail-closed', async () => {
    for (const createdAt of [undefined, null, '', 0, 'not-a-date']) {
      const prepare = vi.fn((sql) => ({
        bind: () => ({
          first: async () => ({
            value: JSON.stringify({
              token: 'old',
              user: { id: 'u1', username: 'u1', role: 'viewer', status: 'active' },
              ...(createdAt === undefined ? {} : { created_at: createdAt }),
            }),
          }),
          run: async () => ({}),
          all: async () => ({ results: [] }),
        }),
      }))
      const res = await onRequestGet({
        request: getRequest('magic_token=MISSING1'),
        env: { DB: { prepare }, AUTH_SECRET: 'test-secret' },
      })
      expect(res.status).toBe(302)
      expect(res.headers.get('Location')).toContain('line_error=')
      expect(res.headers.get('Location')).not.toContain('line_token=')
    }
  })

  it('A-18: refuses LINE login when line_settings.login_enabled is false', async () => {
    const prepare = vi.fn((sql) => ({
      bind: () => ({
        first: async () => {
          if (sql.includes('FROM appconfigs')) {
            return { value: JSON.stringify({ login_enabled: false }) }
          }
          return null
        },
        run: async () => ({}),
        all: async () => ({ results: [] }),
      }),
    }))
    const res = await onRequestGet({
      request: getRequest('format=json'),
      env: { DB: { prepare } },
    })
    expect(res.status).toBe(403)
    const data = await res.json()
    expect(data.ok).toBe(false)
    expect(data.error).toMatch(/disabled|ปิดใช้งาน/i)
    expect(prepare.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO appconfigs') && String(sql).includes('line_login_session'))).toBe(false)
  })

  it('A-07: exchange code is single-use and returns token/user via POST body only', async () => {
    const { onRequestPost: exchangePost } = await import('./exchange.js')
    const store = new Map()
    const prepare = vi.fn((sql) => ({
      bind: (...args) => ({
        first: async () => {
          if (sql.includes('DELETE FROM appconfigs') && args[0] === 'line_magic_MAGICX1') {
            return {
              value: JSON.stringify({
                token: 'old-token',
                user: { id: 'u1', line_user_id: 'U777777', full_name: 'Exchange User' },
                returnTo: '/dashboard',
                created_at: Date.now(),
              }),
            }
          }
          if (sql.includes('DELETE FROM appconfigs') && String(args[0]).startsWith('line_exchange_')) {
            const key = args[0]
            const value = store.get(key) || null
            store.delete(key)
            return value ? { value } : null
          }
          if (sql.includes('FROM users WHERE')) {
            return { id: 'u1', username: 'line_u', full_name: 'Exchange User', role: 'technician', status: 'active', permissions: '{}', line_user_id: 'U777777' }
          }
          return null
        },
        run: async () => {
          if (sql.includes('INSERT INTO appconfigs') && String(args[1] || '').startsWith('line_exchange_')) {
            store.set(args[1], args[2])
          }
          return {}
        },
        all: async () => ({ results: [] }),
      }),
    }))
    const env = { DB: { prepare }, AUTH_SECRET: 'test-secret' }
    const loginRes = await onRequestGet({ request: getRequest('magic_token=MAGICX1'), env })
    const location = new URL(loginRes.headers.get('Location'))
    const code = location.searchParams.get('line_code')
    expect(code).toBeTruthy()
    expect(location.searchParams.get('line_token')).toBeNull()
    expect(location.searchParams.get('line_user')).toBeNull()
    expect([...store.keys()].some((k) => k.startsWith('line_exchange_'))).toBe(true)

    const makeExchangeReq = (body) => ({
      json: async () => body,
      url: 'https://x.test/api/auth/line/exchange',
      headers: { get: () => null },
    })
    const res = await exchangePost({ request: makeExchangeReq({ code }), env })
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.ok).toBe(true)
    expect(typeof data.token).toBe('string')
    expect(data.token.length).toBeGreaterThan(10)
    expect(data.user.full_name).toBe('Exchange User')

    const replay = await exchangePost({ request: makeExchangeReq({ code }), env })
    expect(replay.status).toBe(401)
    expect((await replay.json()).ok).toBe(false)
  })
})

describe('bot redirect flow', () => {
  it('does not create a pollable session for the redirect-only bot flow', async () => {
    const saves = []
    const db = {
      prepare: () => ({
        bind: (...args) => ({
          first: async () => null,
          run: async () => { saves.push(args); return {} },
          all: async () => ({ results: [] }),
        }),
      }),
    }
    const res = await onRequestGet({ request: getRequest(''), env: { DB: db } })
    expect(res.status).toBe(302)
    expect(saves).toHaveLength(0)
  })

  it('does not create a pollable session for mobile bot login when bind_session=0', async () => {
    const saves = []
    const db = {
      prepare: () => ({
        bind: (...args) => ({
          first: async () => null,
          run: async () => { saves.push(args); return {} },
          all: async () => ({ results: [] }),
        }),
      }),
    }
    const res = await onRequestGet({
      request: getRequest('format=json&bind_session=0'),
      env: { DB: db },
    })
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.ok).toBe(true)
    expect(data.mode).toBe('bot_qr')
    expect(data.poll_secret).toBe('')
    expect(data.url).toContain(encodeURIComponent(`#${data.session_code}`))
    expect(saves).toHaveLength(0)
  })

  it('POST /api/auth/line/exchange consumes magic_token atomically and mints a fresh session token', async () => {
    const { onRequestPost: exchangePost } = await import('./exchange.js')
    const store = new Map([
      [
        'line_magic_MAGICPOST1',
        JSON.stringify({
          token: 'old-token',
          user: { id: 'u1', username: 'line_u1', full_name: 'Mobile User', role: 'viewer', status: 'active', line_user_id: 'U123456' },
          returnTo: '/',
          created_at: Date.now(),
        }),
      ],
    ])
    const prepare = vi.fn((sql) => ({
      bind: (...args) => ({
        first: async () => {
          if (sql.includes('DELETE FROM appconfigs') && String(args[0]).startsWith('line_magic_')) {
            const key = args[0]
            const value = store.get(key) || null
            store.delete(key)
            return value ? { value } : null
          }
          if (sql.includes('FROM users WHERE')) {
            return {
              id: 'u1',
              username: 'line_u1',
              full_name: 'Mobile User',
              role: 'viewer',
              status: 'active',
              permissions: '{"dashboard":["view"]}',
              line_user_id: 'U123456',
            }
          }
          return null
        },
        run: async () => ({}),
        all: async () => ({ results: [] }),
      }),
    }))
    const env = { DB: { prepare }, AUTH_SECRET: 'test-secret' }
    const makeReq = (body) => ({
      json: async () => body,
      url: 'https://x.test/api/auth/line/exchange',
      headers: { get: () => null },
    })

    const res = await exchangePost({ request: makeReq({ magic_token: 'MAGICPOST1' }), env })
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.ok).toBe(true)
    expect(typeof data.token).toBe('string')
    expect(data.token).not.toBe('old-token')
    expect(data.user.full_name).toBe('Mobile User')
    expect(data.user.permissions).toEqual({ dashboard: ['view'] })
    expect(store.has('line_magic_MAGICPOST1')).toBe(false)

    // Strictly single-use
    const replay = await exchangePost({ request: makeReq({ magic_token: 'MAGICPOST1' }), env })
    expect(replay.status).toBe(401)
  })
})
