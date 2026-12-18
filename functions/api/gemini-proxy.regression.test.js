import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAuthToken } from './_auth.js'
import { onRequestPost as geminiPost } from './gemini-proxy.js'

const ENV = { AUTH_SECRET: 'a2-gemini-proxy-secret' }

function makeDb({
  role = 'technician',
  permissions = { workorders: ['view', 'edit'] },
  settings = {
    apiKey: 'server-gemini-secret',
    model: 'gemini-3.1-flash-lite',
    isEnabled: true,
  },
} = {}) {
  return {
    prepare: (sql) => ({
      bind: () => ({
        first: async () => {
          if (sql.includes('FROM users WHERE id = ?')) {
            return {
              id: 'u-tech',
              username: 'tech1',
              full_name: 'Tech One',
              role,
              status: 'active',
              permissions: JSON.stringify(permissions),
              token_version: 0,
              tokens_revoked_before: 0,
            }
          }
          return null
        },
        run: async () => ({ meta: { changes: 1 } }),
        all: async () => ({ results: [] }),
      }),
      first: async () => {
        if (!sql.includes('gemini_settings')) return null
        return { value: JSON.stringify(settings) }
      },
    }),
  }
}

async function authHeader(role = 'technician') {
  const token = await createAuthToken(ENV, {
    uid: role === 'viewer' ? 'u-view' : 'u-tech',
    username: role,
    role,
    ver: 0,
  })
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('A2: server-side Gemini proxy for redacted non-admin clients', () => {
  it('forwards generateContent with the server key and returns no key in the response', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await geminiPost({
      request: new Request('https://x.test/api/gemini-proxy', {
        method: 'POST',
        headers: await authHeader(),
        body: JSON.stringify({
          action: 'generateContent',
          model: 'gemini-3.1-flash-lite',
          body: { contents: [{ parts: [{ text: 'ping' }] }] },
        }),
      }),
      env: { ...ENV, DB: makeDb() },
    })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(JSON.stringify(body)).not.toContain('server-gemini-secret')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/gemini-3.1-flash-lite:generateContent?key=server-gemini-secret')
  })

  it('rejects AI calls when Gemini is disabled on the server', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const res = await geminiPost({
      request: new Request('https://x.test/api/gemini-proxy', {
        method: 'POST',
        headers: await authHeader(),
        body: JSON.stringify({
          action: 'generateContent',
          model: 'gemini-3.1-flash-lite',
          body: { contents: [{ parts: [{ text: 'ping' }] }] },
        }),
      }),
      env: {
        ...ENV,
        DB: makeDb({ settings: { apiKey: 'server-gemini-secret', isEnabled: false } }),
      },
    })

    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects a viewer before reading settings or calling Gemini', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const res = await geminiPost({
      request: new Request('https://x.test/api/gemini-proxy', {
        method: 'POST',
        headers: await authHeader('viewer'),
        body: JSON.stringify({
          action: 'generateContent',
          model: 'gemini-3.1-flash-lite',
          body: { contents: [{ parts: [{ text: 'ping' }] }] },
        }),
      }),
      env: {
        ...ENV,
        DB: makeDb({ role: 'viewer', permissions: { dashboard: ['view'] } }),
      },
    })

    expect(res.status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
