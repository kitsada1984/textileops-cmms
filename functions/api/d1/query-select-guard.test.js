import { describe, expect, it, vi } from 'vitest'
import { onRequestPost } from './query.js'
import { createAuthToken } from '../_auth.js'

function makeDb(role = 'viewer') {
  return {
    prepare: vi.fn((sql) => ({
      bind: vi.fn((...params) => ({
        first: vi.fn(async () => {
          if (sql.includes('FROM users') && sql.includes('WHERE id = ?')) {
            return { role, status: 'active', permissions: '{}', token_version: 0 }
          }
          return null
        }),
        all: vi.fn(async () => ({
          results: [{ id: 'u-target', username: 'tech', role: 'viewer' }],
        })),
        run: vi.fn(async () => ({})),
      })),
    })),
  }
}

async function post(body, role = 'viewer') {
  const env = { AUTH_SECRET: 'test-sec', DB: makeDb(role) }
  const token = await createAuthToken(env, { uid: 'u-actor', role })
  const res = await onRequestPost({
    request: new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }),
    env,
  })
  const json = await res.json()
  return { status: res.status, json }
}

describe('select filter guard (credential oracle)', () => {
  it('blocks a viewer from filtering users by password_hash', async () => {
    const res = await post({
      table: 'users',
      action: 'select',
      select: 'id',
      filters: [{ column: 'password_hash', op: 'like', value: 'a%' }],
    })
    expect(res.status).toBe(403)
    expect(res.json.data).toBeNull()
  })

  it('blocks a viewer from filtering users by password_salt', async () => {
    const res = await post({
      table: 'users',
      action: 'select',
      select: 'id',
      filters: [{ column: 'password_salt', op: 'gte', value: 'a' }],
    })
    expect(res.status).toBe(403)
  })

  it('blocks a viewer from ordering users by password_hash', async () => {
    const res = await post({
      table: 'users',
      action: 'select',
      select: 'id',
      order: { column: 'password_hash', ascending: true },
    })
    expect(res.status).toBe(403)
  })

  it('blocks a viewer from filtering appconfigs by value', async () => {
    const res = await post({
      table: 'appconfigs',
      action: 'select',
      select: 'key,value',
      filters: [{ column: 'value', op: 'like', value: '%token%' }],
    })
    expect(res.status).toBe(403)
  })

  it('keeps ordinary viewer selects working', async () => {
    const res = await post({
      table: 'users',
      action: 'select',
      select: 'id,username,role',
      filters: [{ column: 'role', op: 'eq', value: 'viewer' }],
    })
    expect(res.status).toBe(200)
    expect(Array.isArray(res.json.data)).toBe(true)
  })

  it('keeps admin access to password_hash filters (admin-only view)', async () => {
    const res = await post(
      {
        table: 'users',
        action: 'select',
        select: 'id',
        filters: [{ column: 'password_hash', op: 'like', value: 'a%' }],
      },
      'admin'
    )
    expect(res.status).toBe(200)
  })
})
