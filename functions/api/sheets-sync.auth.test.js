import { describe, it, expect, vi, afterEach } from 'vitest'
import { createAuthToken } from './_auth.js'
import { onRequestPost } from './sheets-sync.js'

const ENV = { AUTH_SECRET: 'test-secret', VITE_SHEETS_SYNC_WEBHOOK: 'https://script.google.test/exec' }

function makeRequest(body, token) {
  return {
    json: () => Promise.resolve(body),
    url: 'https://x.test/api/sheets-sync',
    headers: {
      get: (k) => {
        const key = String(k).toLowerCase()
        if (key === 'authorization' && token) return `Bearer ${token}`
        if (key === 'content-type') return 'application/json'
        return null
      },
    },
  }
}

const goodBody = {
  sheetName: 'Test',
  columns: [{ key: 'a', label: 'A' }],
  rows: [{ a: '1' }],
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sheets-sync auth gate (TDD)', () => {
  it('rejects sync without a token with 401', async () => {
    const res = await onRequestPost({ request: makeRequest(goodBody, null), env: ENV })
    expect(res.status).toBe(401)
  })

  it('rejects sync with a forged token with 401', async () => {
    const res = await onRequestPost({ request: makeRequest(goodBody, 'forged.token.here'), env: ENV })
    expect(res.status).toBe(401)
  })

  it('proxies sync with a valid token', async () => {
    const token = await createAuthToken(ENV, { uid: 'u1', role: 'viewer' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })))
    const res = await onRequestPost({ request: makeRequest(goodBody, token), env: ENV })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
  })
})
