import { describe, it, expect, vi, afterEach } from 'vitest'
import { createAuthToken } from './_auth.js'
import { onRequestPost } from './sheets-sync.js'
import { onRequestPost as onDriveUploadPost } from './drive-upload.js'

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

  it('proxies sync with a non-viewer token and rejects viewer with 403', async () => {
    const techToken = await createAuthToken(ENV, { uid: 'u1', role: 'technician' })
    const viewerToken = await createAuthToken(ENV, { uid: 'u2', role: 'viewer' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })))
    const viewerRes = await onRequestPost({ request: makeRequest(goodBody, viewerToken), env: ENV })
    expect(viewerRes.status).toBe(403)

    const res = await onRequestPost({ request: makeRequest(goodBody, techToken), env: ENV })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
  })

  it('rejects inactive users on sheets-sync and rejects inactive or viewer users on drive-upload', async () => {
    const makeLiveDb = (userRow) => ({
      prepare: () => ({
        bind: () => ({
          first: async () => userRow,
        }),
      }),
    })

    const techTok = await createAuthToken(ENV, { uid: 'u-dead', role: 'technician' })
    const viewerTok = await createAuthToken(ENV, { uid: 'u-view', role: 'viewer' })

    const inactiveSync = await onRequestPost({
      request: makeRequest(goodBody, techTok),
      env: { ...ENV, DB: makeLiveDb({ role: 'technician', status: 'inactive' }) },
    })
    expect(inactiveSync.status).toBe(401)

    const inactiveUpload = await onDriveUploadPost({
      request: makeRequest({ base64: 'YWJj', filename: 'a.jpg' }, techTok),
      env: { ...ENV, DB: makeLiveDb({ role: 'technician', status: 'inactive' }) },
    })
    expect(inactiveUpload.status).toBe(401)

    const viewerUpload = await onDriveUploadPost({
      request: makeRequest({ base64: 'YWJj', filename: 'a.jpg' }, viewerTok),
      env: { ...ENV, DB: makeLiveDb({ role: 'viewer', status: 'active' }) },
    })
    expect(viewerUpload.status).toBe(403)
  })
})
