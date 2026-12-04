import { describe, it, expect, vi, afterEach } from 'vitest'
import { onRequestPost } from './login.js'
import { sha256Hex, hashPassword } from '../../_auth.js'

function makeRequest(body) {
  return new Request('https://x/api/supabase/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

const ENV = { SUPABASE_URL: 'https://demo.supabase.co', SUPABASE_ANON_KEY: 'anon-key' }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('supabase server-side login (TDD)', () => {
  it('returns the user without password hash on valid credentials', async () => {
    const legacyHash = await sha256Hex('pw')
    const fakeFetch = vi.fn(async () => new Response(JSON.stringify([{
      id: 'u1', username: 'aeh', full_name: 'A', role: 'viewer', status: 'active', permissions: {},
      password_hash: legacyHash, password_salt: null,
    }])))
    vi.stubGlobal('fetch', fakeFetch)
    const res = await onRequestPost({ request: makeRequest({ username: 'Aeh', password: 'pw' }), env: ENV })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.user.username).toBe('aeh')
    expect(body.user).not.toHaveProperty('password_hash')
    expect(body.user).not.toHaveProperty('password_salt')
    // server fetches by username only and verifies hash in-memory
    const calledUrl = fakeFetch.mock.calls[0][0]
    expect(calledUrl).toContain('username=eq.aeh')
    expect(calledUrl).not.toContain('password_hash=eq.')
  })

  it('verifies salted PBKDF2 password hashes without locking out migrated users', async () => {
    const { hash, salt } = await hashPassword('pw-salted')
    const fakeFetch = vi.fn(async () => new Response(JSON.stringify([{
      id: 'u2', username: 'salted', full_name: 'S', role: 'technician', status: 'active', permissions: {},
      password_hash: hash, password_salt: salt,
    }])))
    vi.stubGlobal('fetch', fakeFetch)
    const res = await onRequestPost({ request: makeRequest({ username: 'salted', password: 'pw-salted' }), env: ENV })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.user.username).toBe('salted')
    expect(body.user).not.toHaveProperty('password_hash')
    expect(body.user).not.toHaveProperty('password_salt')
  })

  it('rejects wrong credentials with 401 without leaking which field failed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([]))))
    const res = await onRequestPost({ request: makeRequest({ username: 'nope', password: 'nope' }), env: ENV })
    expect(res.status).toBe(401)
  })

  it('fails closed with 500 when server env is not configured', async () => {
    const res = await onRequestPost({ request: makeRequest({ username: 'a', password: 'b' }), env: {} })
    expect(res.status).toBe(500)
  })
})
