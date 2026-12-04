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
    expect(location).toContain('line_token=')
    expect(location).toContain('line_user=')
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
        JSON.stringify({ status: 'authenticated', token: 'tok-act', user: { id: 'u-inactive' }, created_at: Date.now() }),
      ],
      [
        'line_login_session_OK1234',
        JSON.stringify({ status: 'authenticated', token: 'tok-ok', user: { id: 'u-active' }, created_at: Date.now() }),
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
      request: new Request('https://x.test/api/auth/line/login?check_session=ACT999'),
      env: { DB: db, AUTH_SECRET: 'test-secret' },
    })
    expect(inactiveRes.status).toBe(403)
    expect(store.has('line_login_session_ACT999')).toBe(false)

    const firstOkRes = await onRequestGet({
      request: new Request('https://x.test/api/auth/line/login?check_session=OK1234'),
      env: { DB: db, AUTH_SECRET: 'test-secret' },
    })
    expect(firstOkRes.status).toBe(200)
    const firstBody = await firstOkRes.json()
    expect(firstBody.ok).toBe(true)
    expect(firstBody.status).toBe('authenticated')
    expect(firstBody.token).toBe('tok-ok')
    expect(store.has('line_login_session_OK1234')).toBe(false)

    const replayRes = await onRequestGet({
      request: new Request('https://x.test/api/auth/line/login?check_session=OK1234'),
      env: { DB: db, AUTH_SECRET: 'test-secret' },
    })
    expect(replayRes.status).toBe(404)
  })
})
