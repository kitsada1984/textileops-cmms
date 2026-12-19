import { describe, it, expect } from 'vitest'
import { onRequestGet } from './login.js'
import { createAuthToken, verifyAuthToken } from '../../_auth.js'

describe('round 6 LINE QR session token freshness', () => {
  it('A-17: check_session mints a fresh token for the live user instead of returning the stored token', async () => {
    const env = { AUTH_SECRET: 'round6-line-secret' }
    const oldToken = await createAuthToken(env, {
      uid: 'u-old',
      username: 'old_user',
      role: 'viewer',
      ver: 0,
      iat: 1000,
    })
    const store = new Map([
      ['line_login_session_OK1234', JSON.stringify({
        status: 'authenticated',
        token: oldToken,
        poll_secret: 'round6-poll-secret',
        user: { id: 'u-old', username: 'old_user', role: 'viewer', line_user_id: 'U999' },
        created_at: Date.now(),
      })],
    ])
    const db = {
      prepare: (sql) => ({
        bind: (...args) => ({
          first: async () => {
            if (sql.includes('FROM appconfigs')) {
              const val = store.get(args[0])
              return val ? { value: val } : null
            }
            if (sql.includes('SELECT token_version FROM users WHERE id = ?')) {
              return { token_version: 3 }
            }
            if (sql.includes('SELECT tokens_revoked_before FROM users WHERE id = ?')) {
              return { tokens_revoked_before: 0 }
            }
            if (sql.includes('FROM users WHERE id = ?')) {
              return {
                id: 'u-old',
                username: 'old_user',
                full_name: 'Old User',
                role: 'admin',
                status: 'active',
                permissions: '{}',
                line_user_id: 'U999',
              }
            }
            return null
          },
          run: async () => {
            if (sql.includes('DELETE FROM appconfigs')) store.delete(args[0])
            return {}
          },
        }),
      }),
    }

    const res = await onRequestGet({
      request: new Request('https://x.test/api/auth/line/login?check_session=OK1234', {
        headers: { 'X-QR-Poll-Secret': 'round6-poll-secret' },
      }),
      env: { ...env, DB: db },
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.token).not.toBe(oldToken)
    const payload = await verifyAuthToken(env, body.token)
    expect(payload.uid).toBe('u-old')
    expect(payload.role).toBe('admin')
    expect(payload.ver).toBe(3)
    expect(store.has('line_login_session_OK1234')).toBe(false)
  })
})
