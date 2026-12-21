import { beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequestPost as exchangePost } from './exchange.js'

const ENV = { AUTH_SECRET: 'b21-magic-exchange-test-secret' }

function makeRequest(magicToken = 'tok_valid_123456') {
  return new Request('https://x.test/api/auth/line/exchange', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ magic_token: magicToken }),
  })
}

function makeMagicRecord(overrides = {}) {
  return JSON.stringify({
    token: 'old-token',
    user: {
      id: 'usr_deleted',
      username: 'line_old',
      full_name: 'Old User',
      role: 'viewer',
      status: 'active',
      permissions: { dashboard: ['view'] },
      line_user_id: 'U_REPROVISION',
      line_display_name: 'Old User',
      line_picture_url: null,
    },
    created_at: Date.now(),
    ...overrides,
  })
}

describe('B21: magic link POST exchange auto-reprovisions deleted users and fails closed on DB errors', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('auto-reprovisions a deleted user via upsertLineUserInDb and mints token for the live user', async () => {
    let insertedUser = null
    const db = {
      prepare: vi.fn((sql) => {
        const respond = {
          bind: (...args) => {
            respond._args = args
            return respond
          },
          first: async () => {
            if (sql.includes('DELETE FROM appconfigs') && sql.includes('RETURNING value')) {
              return { value: makeMagicRecord() }
            }
            if (sql.includes('FROM appconfigs') && sql.includes('SELECT value')) {
              if (respond._args?.[0] === 'line_settings') {
                return { value: JSON.stringify({ login_default_role: 'viewer', supervisors: [] }) }
              }
              return null
            }
            if (sql.includes('FROM users WHERE id = ?')) return null
            if (sql.includes('FROM users WHERE line_user_id = ?')) return insertedUser
            if (sql.includes('FROM users WHERE username = ?')) return null
            if (sql.includes('token_version')) return { token_version: 0 }
            if (sql.includes('tokens_revoked_before')) return { tokens_revoked_before: 0 }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => {
            if (sql.includes('INSERT INTO users')) {
              insertedUser = {
                id: respond._args[0],
                username: respond._args[1],
                full_name: respond._args[2],
                role: respond._args[3],
                status: 'active',
                permissions: respond._args[4],
                line_user_id: respond._args[5],
                line_display_name: respond._args[6],
                line_picture_url: respond._args[7],
              }
            }
            return { meta: { changes: 1 } }
          },
        }
        return respond
      }),
    }

    const res = await exchangePost({ request: makeRequest(), env: { ...ENV, DB: db } })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(insertedUser).not.toBeNull()
    expect(body.user.id).toBe(insertedUser.id)
    expect(body.user.id).not.toBe('usr_deleted')
  })

  it('fails closed with 503 instead of minting a stale session when user lookup throws', async () => {
    const db = {
      prepare: vi.fn((sql) => ({
        bind: () => ({
          first: async () => {
            if (sql.includes('DELETE FROM appconfigs') && sql.includes('RETURNING value')) {
              return { value: makeMagicRecord() }
            }
            if (sql.includes('FROM users')) {
              throw new Error('D1 read failed')
            }
            return null
          },
          run: async () => ({ meta: { changes: 1 } }),
        }),
      })),
    }

    const res = await exchangePost({ request: makeRequest(), env: { ...ENV, DB: db } })
    const body = await res.json()

    expect(res.status).toBe(503)
    expect(body.ok).toBe(false)
    expect(body.token).toBeUndefined()
  })

  it('fails closed with 401 when user is missing and has no line_user_id to reprovision', async () => {
    const db = {
      prepare: vi.fn((sql) => ({
        bind: () => ({
          first: async () => {
            if (sql.includes('DELETE FROM appconfigs') && sql.includes('RETURNING value')) {
              return {
                value: makeMagicRecord({
                  user: { id: 'usr_gone', username: 'gone', role: 'viewer', status: 'active' },
                }),
              }
            }
            if (sql.includes('FROM users')) return null
            return null
          },
          run: async () => ({ meta: { changes: 1 } }),
        }),
      })),
    }

    const res = await exchangePost({ request: makeRequest(), env: { ...ENV, DB: db } })
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.ok).toBe(false)
    expect(body.token).toBeUndefined()
  })

  it('B22: rejects magic link POST exchange with 403 when login_enabled is false', async () => {
    let deleteCalled = false
    const db = {
      prepare: vi.fn((sql) => {
        const respond = {
          bind: (...args) => {
            respond._args = args
            return respond
          },
          first: async () => {
            if (sql.includes('FROM appconfigs') && sql.includes('SELECT value')) {
              if (respond._args?.[0] === 'line_settings') {
                return { value: JSON.stringify({ login_enabled: false }) }
              }
              return null
            }
            if (sql.includes('DELETE FROM appconfigs')) {
              deleteCalled = true
              return { value: makeMagicRecord() }
            }
            return null
          },
          run: async () => ({ meta: { changes: 1 } }),
        }
        return respond
      }),
    }

    const res = await exchangePost({ request: makeRequest(), env: { ...ENV, DB: db } })
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.ok).toBe(false)
    expect(body.error).toContain('LINE Login ถูกปิดใช้งาน')
    expect(body.token).toBeUndefined()
    expect(deleteCalled).toBe(false)
  })

  it('B22 latent: fails closed with 503 when reading line_settings throws a DB error', async () => {
    let deleteCalled = false
    const db = {
      prepare: vi.fn((sql) => {
        const respond = {
          bind: (...args) => {
            respond._args = args
            return respond
          },
          first: async () => {
            if (sql.includes('FROM appconfigs') && sql.includes('SELECT value')) {
              if (respond._args?.[0] === 'line_settings') throw new Error('D1 settings read error')
              return null
            }
            if (sql.includes('DELETE FROM appconfigs')) {
              deleteCalled = true
              return { value: makeMagicRecord() }
            }
            return null
          },
          run: async () => ({ meta: { changes: 1 } }),
        }
        return respond
      }),
    }

    const res = await exchangePost({ request: makeRequest(), env: { ...ENV, DB: db } })
    const body = await res.json()

    expect(res.status).toBe(503)
    expect(body.ok).toBe(false)
    expect(body.token).toBeUndefined()
    expect(deleteCalled).toBe(false)
  })
})
