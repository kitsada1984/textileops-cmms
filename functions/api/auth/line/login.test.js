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
  })
})
