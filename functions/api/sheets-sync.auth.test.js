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
    const techToken = await createAuthToken(ENV, { uid: 'u1', role: 'technician', permissions: { workorders: ['view', 'edit'] } })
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

  it('A-06: requires a real menu write permission for sheets-sync and drive-upload', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, webViewLink: 'https://x.test/a.jpg' }), { status: 200 })))
    const noPermsToken = await createAuthToken(ENV, { uid: 'u-none', role: 'technician', permissions: {} })
    const viewOnlyToken = await createAuthToken(ENV, { uid: 'u-viewonly', role: 'technician', permissions: { workorders: ['view'] } })
    const editorToken = await createAuthToken(ENV, { uid: 'u-editor', role: 'technician', permissions: { workorders: ['view', 'edit'] } })

    for (const token of [noPermsToken, viewOnlyToken]) {
      const syncRes = await onRequestPost({ request: makeRequest(goodBody, token), env: ENV })
      expect(syncRes.status).toBe(403)
      const uploadRes = await onDriveUploadPost({
        request: makeRequest({ base64: 'YWJj', filename: 'a.jpg' }, token),
        env: ENV,
      })
      expect(uploadRes.status).toBe(403)
    }

    const okSync = await onRequestPost({ request: makeRequest(goodBody, editorToken), env: ENV })
    expect(okSync.status).toBe(200)
    const okUpload = await onDriveUploadPost({
      request: makeRequest({ base64: 'YWJj', filename: 'a.jpg' }, editorToken),
      env: ENV,
    })
    expect(okUpload.status).toBe(200)
  })

  it('SHEETS-1: does not forward raw unescaped rows/columns alongside escaped values', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const editorToken = await createAuthToken(ENV, { uid: 'u-editor', role: 'technician', permissions: { workorders: ['view', 'edit'] } })
    const formulaBody = {
      sheetName: 'Test',
      columns: [{ key: 'a', label: 'A' }],
      rows: [{ a: '=SUM(1,2)' }],
    }

    const res = await onRequestPost({ request: makeRequest(formulaBody, editorToken), env: ENV })
    expect(res.status).toBe(200)
    const forwarded = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(forwarded.values[1][0]).toBe("'=SUM(1,2)")
    expect(forwarded.rows).toBeUndefined()
  })

  it('BUG-001 (A20): forwards GOOGLE_WEBHOOK_SECRET in body and header on sheets-sync and drive-upload fallback', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, webViewLink: 'https://x.test/a.jpg' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const secretEnv = { ...ENV, GOOGLE_WEBHOOK_SECRET: 'shared-secret-123' }
    const editorToken = await createAuthToken(secretEnv, { uid: 'u-editor', role: 'technician', permissions: { workorders: ['view', 'edit'] } })

    const syncRes = await onRequestPost({ request: makeRequest(goodBody, editorToken), env: secretEnv })
    expect(syncRes.status).toBe(200)
    const syncInit = fetchMock.mock.calls[0][1]
    expect(syncInit.headers['x-webhook-secret']).toBe('shared-secret-123')
    expect(JSON.parse(syncInit.body).webhookSecret).toBe('shared-secret-123')

    const uploadRes = await onDriveUploadPost({
      request: makeRequest({ base64: 'YWJj', filename: 'a.jpg' }, editorToken),
      env: secretEnv,
    })
    expect(uploadRes.status).toBe(200)
    const uploadInit = fetchMock.mock.calls[1][1]
    expect(uploadInit.headers['x-webhook-secret']).toBe('shared-secret-123')
    expect(JSON.parse(uploadInit.body).webhookSecret).toBe('shared-secret-123')
  })
})
