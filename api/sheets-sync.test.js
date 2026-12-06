import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createHmac } from 'node:crypto'
import handler, { verifyBearerJwt } from './sheets-sync.js'
import { createAuthToken } from '../functions/api/_auth.js'

const TEST_SECRET = 'sheets-sync-regression-secret'

function signHs256Jwt(payload, secret) {
  const b64u = (obj) =>
    Buffer.from(JSON.stringify(obj))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
  const header = b64u({ alg: 'HS256', typ: 'JWT' })
  const body = b64u(payload)
  const sig = createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  return `${header}.${body}.${sig}`
}

describe('api/sheets-sync verifyBearerJwt', () => {
  const prevSecret = process.env.AUTH_SECRET

  beforeEach(() => {
    process.env.AUTH_SECRET = TEST_SECRET
  })

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.AUTH_SECRET
    else process.env.AUTH_SECRET = prevSecret
  })

  it('accepts Cloudflare 2-part HMAC tokens minted by createAuthToken', async () => {
    const token = await createAuthToken({ AUTH_SECRET: TEST_SECRET }, {
      uid: 'u-1',
      username: 'kitsada',
      role: 'admin',
    })
    expect(token.split('.')).toHaveLength(2)
    expect(verifyBearerJwt(token)).toBe(true)
  })

  it('accepts legacy 3-part HS256 JWT tokens', () => {
    const jwt = signHs256Jwt({ uid: 'u-2', role: 'technician', exp: Math.floor(Date.now() / 1000) + 600 }, TEST_SECRET)
    expect(verifyBearerJwt(jwt)).toBe(true)
  })

  it('rejects expired or tampered tokens', async () => {
    const expiredJwt = signHs256Jwt({ uid: 'u-3', role: 'admin', exp: Math.floor(Date.now() / 1000) - 10 }, TEST_SECRET)
    const badCloudflare = await createAuthToken({ AUTH_SECRET: 'other-secret' }, { uid: 'u-4', role: 'admin' })
    expect(verifyBearerJwt(expiredJwt)).toBe(false)
    expect(verifyBearerJwt(badCloudflare)).toBe(false)
    expect(verifyBearerJwt('')).toBe(false)
  })

  it('returns 500 error (not 200 ok:true) when Apps Script webhook returns { ok: false, error } or non-JSON HTML', async () => {
    const prevWebhook = process.env.GOOGLE_SHEETS_SYNC_WEBHOOK
    process.env.GOOGLE_SHEETS_SYNC_WEBHOOK = 'https://script.google.com/macros/s/test/exec'
    const token = await createAuthToken({ AUTH_SECRET: TEST_SECRET }, { uid: 'u-1', role: 'admin' })

    const runHandler = async (fetchMock) => {
      vi.stubGlobal('fetch', fetchMock)
      let statusCode = 200
      let payload = null
      const req = {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: { sheetName: 'WorkOrders', columns: ['id'], rows: [{ id: '1' }] },
      }
      const res = {
        setHeader: vi.fn(),
        status: (code) => {
          statusCode = code
          return { json: (body) => { payload = body }, end: () => {} }
        },
      }
      await handler(req, res)
      return { statusCode, payload }
    }

    try {
      const logicalFail = await runHandler(
        vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify({ ok: false, error: 'Sheet not found' }) })
      )
      expect(logicalFail.statusCode).toBeGreaterThanOrEqual(400)
      expect(logicalFail.payload.ok).not.toBe(true)

      const htmlFail = await runHandler(
        vi.fn().mockResolvedValue({ ok: false, status: 502, text: async () => '<html>Bad Gateway</html>' })
      )
      expect(htmlFail.statusCode).toBeGreaterThanOrEqual(400)
      expect(htmlFail.payload.error).toBeTruthy()
    } finally {
      vi.unstubAllGlobals()
      if (prevWebhook === undefined) delete process.env.GOOGLE_SHEETS_SYNC_WEBHOOK
      else process.env.GOOGLE_SHEETS_SYNC_WEBHOOK = prevWebhook
    }
  })
})
