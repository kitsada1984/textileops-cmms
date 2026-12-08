import { describe, it, expect } from 'vitest'
import { createAuthToken, verifyAuthToken, resolveLiveAuthUser } from '../_auth.js'
import { onRequestPost as queryPost } from './query.js'

const ENV = { AUTH_SECRET: 'state-token-test-secret' }

function emptyDb() {
  return {
    prepare: () => ({
      bind: () => ({
        all: async () => ({ results: [] }),
        first: async () => null,
        run: async () => ({}),
      }),
    }),
  }
}

function queryRequest(body, token) {
  return {
    json: async () => body,
    headers: { get: (k) => (k.toLowerCase() === 'authorization' ? `Bearer ${token}` : null) },
    url: 'https://x.test/api/d1/query',
  }
}

describe('OAuth state tokens are not sessions', () => {
  it('does not resolve a uid-less state token as a live user', async () => {
    const state = await createAuthToken(ENV, {
      purpose: 'line_login_state',
      nonce: 'nonce-1',
      returnTo: '/',
    })

    expect(await resolveLiveAuthUser(emptyDb(), await verifyAuthToken(ENV, state))).toBeNull()
  })

  it('rejects a state token on the D1 query API', async () => {
    const state = await createAuthToken(ENV, {
      purpose: 'line_login_state',
      nonce: 'nonce-2',
      returnTo: '/',
    })

    const res = await queryPost({
      request: queryRequest(
        {
          table: 'spareparts',
          action: 'update',
          filters: [{ column: 'id', op: 'eq', value: 'part-1' }],
          data: { Stock_Qty: 0 },
        },
        state
      ),
      env: { ...ENV, DB: emptyDb() },
    })

    expect(res.status).toBe(401)
  })
})
