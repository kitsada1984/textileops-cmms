import { describe, it, expect, vi } from 'vitest'
import { onRequestGet } from './login.js'

describe('A-6: magic-link one-time consume fails closed', () => {
  it('does not issue a session when DELETE ... RETURNING fails', async () => {
    const magicRow = {
      value: JSON.stringify({
        token: 'old-token',
        user: { id: 'u1', username: 'u1', role: 'viewer', status: 'active' },
        created_at: Date.now(),
        returnTo: '/',
      }),
    }
    const db = {
      prepare: vi.fn((sql) => ({
        bind: () => ({
          first: async () => {
            if (sql.startsWith('DELETE FROM appconfigs WHERE key = ? RETURNING value')) {
              throw new Error('D1 delete failed')
            }
            if (sql.includes('FROM appconfigs')) return magicRow
            return null
          },
          run: async () => {
            if (sql.includes('DELETE FROM appconfigs')) throw new Error('D1 delete failed')
            return {}
          },
          all: async () => ({ results: [] }),
        }),
      })),
    }
    const res = await onRequestGet({
      request: new Request('https://x.test/api/auth/line/login?magic_token=MAGICFAIL123'),
      env: { DB: db, AUTH_SECRET: 'test-secret' },
    })

    expect(res.status).toBe(302)
    const location = res.headers.get('Location') || ''
    expect(location).toContain('line_error=')
    expect(location).not.toContain('line_auth=success')
    expect(location).not.toContain('line_code=')
    expect(db.prepare).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO users'))
  })
})
