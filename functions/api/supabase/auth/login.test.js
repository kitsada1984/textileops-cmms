import { describe, it, expect } from 'vitest'
import { onRequestPost } from './login.js'

function makeRequest(body) {
  return {
    json: async () => body,
    headers: { get: () => null },
  }
}

describe('supabase server-side login (deprecated)', () => {
  it('returns 410 Gone for legacy Supabase auth endpoint', async () => {
    const res = await onRequestPost({ request: makeRequest({ username: 'admin', password: 'pw' }), env: {} })
    expect(res.status).toBe(410)
    const body = await res.json()
    expect(body.ok).toBe(false)
  })
})
