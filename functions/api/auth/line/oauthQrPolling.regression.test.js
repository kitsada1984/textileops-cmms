import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequestGet as loginGet } from './login.js'
import { onRequestGet as callbackGet } from './callback.js'
import { onRequestPost as confirmPost } from './confirm.js'
import { createAuthToken, verifyAuthToken } from '../../_auth.js'
import { buildInactiveQrSession } from './qrSession.js'

const ENV = { AUTH_SECRET: 'a1-line-oauth-qr-polling-secret' }

function makeDb(store, users = [], { failOnKeyPrefix = '' } = {}) {
  return {
    prepare: (sql) => {
      const record = { sql, args: [] }
      const respond = {
        bind: (...args) => {
          record.args = args
          return respond
        },
        first: async () => {
          if (sql.includes('SELECT value FROM appconfigs WHERE key = ?')) {
            const value = store.get(record.args[0])
            return value ? { value } : null
          }
          if (sql.includes('SELECT token_version FROM users WHERE id = ?')) {
            return { token_version: 0 }
          }
          if (sql.includes('SELECT tokens_revoked_before FROM users WHERE id = ?')) {
            return { tokens_revoked_before: 0 }
          }
          if (sql.includes('FROM users WHERE line_user_id = ?')) {
            return users.find((u) => u.line_user_id === record.args[0]) || null
          }
          if (sql.includes('FROM users WHERE id = ?')) {
            return users.find((u) => u.id === record.args[0]) || null
          }
          return null
        },
        run: async () => {
          if (sql.includes('INSERT INTO appconfigs')) {
            const key = record.args[1]
            if (failOnKeyPrefix && String(key).startsWith(failOnKeyPrefix)) {
              throw new Error('session sync write failed')
            }
            store.set(key, record.args[2])
            return { meta: { changes: 1 } }
          }
          if (sql.includes('UPDATE appconfigs SET value = ?')) {
            const [nextValue, , key, expectedRaw] = record.args
            if (store.get(key) !== expectedRaw) return { meta: { changes: 0 } }
            store.set(key, nextValue)
            return { meta: { changes: 1 } }
          }
          if (sql.includes('DELETE FROM appconfigs')) {
            const existed = store.delete(record.args[0])
            return { meta: { changes: existed ? 1 : 0 } }
          }
          return { meta: { changes: 1 } }
        },
        all: async () => ({ results: [] }),
      }
      return respond
    },
    batch: vi.fn(async () => []),
  }
}

function stubLineProfileFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'line-access' }) })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ userId: 'U1', displayName: 'Test User' }),
      })
  )
}

function seedOauthSettings(store) {
  store.set(
    'line_settings',
    JSON.stringify({
      login_enabled: true,
      login_mode: 'oauth_only',
      login_channel_id: '2001234567',
      login_channel_secret: 'secret',
      supervisors: [],
      technicians: [],
      needle_keepers: [],
    })
  )
}

function seedUser() {
  return {
    id: 'usr_1',
    username: 'line_u1',
    full_name: 'Test User',
    role: 'technician',
    status: 'active',
    permissions: '{}',
    line_user_id: 'U1',
    line_display_name: 'Test User',
    line_picture_url: null,
    token_version: 0,
    tokens_revoked_before: 0,
  }
}

function pollRequest(code, secret) {
  const headers = secret === undefined ? undefined : { 'X-QR-Poll-Secret': secret }
  return new Request(
    `https://x.test/api/auth/line/login?check_session=${code}`,
    headers ? { headers } : undefined
  )
}

function readResponseCookie(response, name) {
  const setCookie = response.headers.get('set-cookie') || ''
  const match = setCookie.match(new RegExp(`${name}=([^;,\\s]+)`))
  return match ? decodeURIComponent(match[1]) : ''
}

describe('A-1: desktop LINE OAuth QR polling completes after phone callback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('binds the signed OAuth state to the QR session and delivers the token to desktop polling after phone confirmation', async () => {
    const store = new Map()
    const users = [seedUser()]
    seedOauthSettings(store)
    const db = makeDb(store, users)

    const startRes = await loginGet({
      request: new Request('https://x.test/api/auth/line/login?format=json'),
      env: { ...ENV, DB: db },
    })
    expect(startRes.status).toBe(200)
    const start = await startRes.json()
    expect(start.ok).toBe(true)
    expect(start.mode).toBe('oauth')
    expect(start.session_code).toMatch(/^[A-Z0-9]{6}$/)

    const stateData = await verifyAuthToken(ENV, start.state)
    expect(stateData.purpose).toBe('line_login_state')
    expect(stateData).not.toHaveProperty('sessionCode')
    expect(typeof stateData.qrBindId).toBe('string')

    const sessionKey = `line_login_session_${start.session_code}`
    const pendingSession = JSON.parse(store.get(sessionKey))
    const originalCreatedAt = pendingSession.created_at
    expect(pendingSession.status).toBe('pending')

    const pendingRes = await loginGet({
      request: pollRequest(start.session_code, start.poll_secret),
      env: { ...ENV, DB: db },
    })
    expect(pendingRes.status).toBe(200)
    expect((await pendingRes.json()).status).toBe('pending')

    const handoffRes = await loginGet({
      request: new Request(start.url),
      env: { ...ENV, DB: db },
    })
    expect(handoffRes.status).toBe(302)
    expect(handoffRes.headers.get('set-cookie') || '').toContain(
      `line_oauth_state=${encodeURIComponent(stateData.nonce)}`
    )
    const authorizeUrl = new URL(handoffRes.headers.get('Location'))
    expect(authorizeUrl.origin).toBe('https://access.line.me')
    expect(authorizeUrl.searchParams.get('state')).toBe(start.state)

    stubLineProfileFetch()

    const callbackRes = await callbackGet({
      request: new Request(
        `https://x.test/api/auth/line/callback?code=CODE1&state=${encodeURIComponent(start.state)}`,
        { headers: { Cookie: `line_oauth_state=${encodeURIComponent(stateData.nonce)}` } }
      ),
      env: { ...ENV, DB: db },
    })
    expect(callbackRes.status).toBe(302)
    const callbackLocation = new URL(callbackRes.headers.get('Location'))
    expect(callbackLocation.pathname).toBe('/api/auth/line/confirm')
    const confirmToken = readResponseCookie(callbackRes, 'line_qr_confirm_state')
    expect(confirmToken).toBeTruthy()

    const awaitingSession = JSON.parse(store.get(sessionKey))
    expect(awaitingSession.status).toBe('awaiting_confirm')
    expect(awaitingSession.user.id).toBe('usr_1')
    expect(awaitingSession).not.toHaveProperty('token')
    expect(awaitingSession.created_at).toBe(originalCreatedAt)

    const awaitingRes = await loginGet({
      request: pollRequest(start.session_code, start.poll_secret),
      env: { ...ENV, DB: db },
    })
    expect(awaitingRes.status).toBe(200)
    expect((await awaitingRes.json()).status).toBe('awaiting_confirm')

    const confirmRes = await confirmPost({
      request: new Request('https://x.test/api/auth/line/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: `line_qr_confirm_state=${encodeURIComponent(confirmToken)}`,
        },
        body: new URLSearchParams({ action: 'confirm' }).toString(),
      }),
      env: { ...ENV, DB: db },
    })
    expect(confirmRes.status).toBe(200)

    const boundSession = JSON.parse(store.get(sessionKey))
    expect(boundSession.status).toBe('authenticated')
    expect(boundSession.user.id).toBe('usr_1')
    expect(boundSession).not.toHaveProperty('token')
    expect(boundSession.created_at).toBe(originalCreatedAt)

    const doneRes = await loginGet({
      request: pollRequest(start.session_code, start.poll_secret),
      env: { ...ENV, DB: db },
    })
    expect(doneRes.status).toBe(200)
    const done = await doneRes.json()
    expect(done.ok).toBe(true)
    expect(done.status).toBe('authenticated')
    expect(typeof done.token).toBe('string')
    expect(done.token.length).toBeGreaterThan(10)
    expect(done.user.id).toBe('usr_1')
    expect(store.has(sessionKey)).toBe(false)

    const replayRes = await loginGet({
      request: pollRequest(start.session_code, start.poll_secret),
      env: { ...ENV, DB: db },
    })
    expect(replayRes.status).toBe(404)
  })

  it('does not resurrect an expired QR session when the OAuth callback arrives late', async () => {
    const store = new Map()
    seedOauthSettings(store)
    const db = makeDb(store, [seedUser()])
    const sessionKey = 'line_login_session_OLD999'
    const expiredCreatedAt = Date.now() - 11 * 60 * 1000
    const expiredSession = JSON.stringify({
      code: 'OLD999',
      status: 'pending',
      returnTo: '/',
      created_at: expiredCreatedAt,
      bind_id: 'bind-old',
      poll_secret: 'poll-old',
    })
    store.set(sessionKey, expiredSession)
    store.set(
      'line_login_bind_bind-old',
      JSON.stringify({ code: 'OLD999', created_at: expiredCreatedAt })
    )
    const state = await createAuthToken(ENV, {
      purpose: 'line_login_state',
      nonce: 'nonce-expired',
      returnTo: '/',
      qrBindId: 'bind-old',
    })

    stubLineProfileFetch()

    const res = await callbackGet({
      request: new Request(
        `https://x.test/api/auth/line/callback?code=CODE1&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: 'line_oauth_state=nonce-expired' } }
      ),
      env: { ...ENV, DB: db },
    })
    expect(res.status).toBe(302)
    const location = new URL(res.headers.get('Location'))
    expect(location.searchParams.get('line_error')).toContain('QR Code หมดอายุ')
    expect(location.searchParams.get('line_auth')).toBeNull()
    expect(store.get(sessionKey)).toBe(expiredSession)
  })

  it('does not bind a desktop QR session for direct mobile OAuth redirects', async () => {
    const store = new Map()
    seedOauthSettings(store)
    const db = makeDb(store, [seedUser()])

    const startRes = await loginGet({
      request: new Request('https://x.test/api/auth/line/login?format=json&bind_session=0'),
      env: { ...ENV, DB: db },
    })
    const start = await startRes.json()
    expect(start.mode).toBe('oauth')
    const stateData = await verifyAuthToken(ENV, start.state)
    expect(stateData).not.toHaveProperty('sessionCode')
    expect(stateData).not.toHaveProperty('qrBindId')
    const sessionKey = `line_login_session_${start.session_code}`
    expect(JSON.parse(store.get(sessionKey)).status).toBe('pending')

    stubLineProfileFetch()
    const callbackRes = await callbackGet({
      request: new Request(
        `https://x.test/api/auth/line/callback?code=CODE1&state=${encodeURIComponent(start.state)}`,
        { headers: { Cookie: `line_oauth_state=${encodeURIComponent(stateData.nonce)}` } }
      ),
      env: { ...ENV, DB: db },
    })
    expect(callbackRes.status).toBe(302)
    expect(new URL(callbackRes.headers.get('Location')).searchParams.get('line_auth')).toBe('success')
    expect(JSON.parse(store.get(sessionKey)).status).toBe('pending')
  })

  it('returns a clear LINE error when updating the QR session fails', async () => {
    const store = new Map()
    seedOauthSettings(store)
    const sessionCode = 'FAIL01'
    const sessionKey = `line_login_session_${sessionCode}`
    const createdAt = Date.now()
    store.set(
      sessionKey,
      JSON.stringify({
        code: sessionCode,
        status: 'pending',
        returnTo: '/',
        created_at: createdAt,
        bind_id: 'bind-fail',
        poll_secret: 'poll-fail',
      })
    )
    store.set('line_login_bind_bind-fail', JSON.stringify({ code: sessionCode, created_at: createdAt }))
    const db = makeDb(store, [seedUser()], { failOnKeyPrefix: 'line_login_session_' })
    const state = await createAuthToken(ENV, {
      purpose: 'line_login_state',
      nonce: 'nonce-fail',
      returnTo: '/',
      qrBindId: 'bind-fail',
    })
    stubLineProfileFetch()

    const res = await callbackGet({
      request: new Request(
        `https://x.test/api/auth/line/callback?code=CODE1&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: 'line_oauth_state=nonce-fail' } }
      ),
      env: { ...ENV, DB: db },
    })
    expect(res.status).toBe(302)
    const location = new URL(res.headers.get('Location'))
    expect(location.searchParams.get('line_error')).toBeTruthy()
    expect(location.searchParams.get('line_auth')).toBeNull()
    expect(JSON.parse(store.get(sessionKey)).status).toBe('pending')
    expect([...store.keys()].some((k) => k.startsWith('line_exchange_'))).toBe(false)
  })

  it('marks an inactive-user OAuth QR session rejected so desktop polling gets 403 immediately', async () => {
    const store = new Map()
    seedOauthSettings(store)
    const db = makeDb(store, [{ ...seedUser(), status: 'inactive' }])

    const startRes = await loginGet({
      request: new Request('https://x.test/api/auth/line/login?format=json'),
      env: { ...ENV, DB: db },
    })
    const start = await startRes.json()
    const stateData = await verifyAuthToken(ENV, start.state)
    const sessionKey = `line_login_session_${start.session_code}`
    expect(JSON.parse(store.get(sessionKey)).status).toBe('pending')

    stubLineProfileFetch()
    const callbackRes = await callbackGet({
      request: new Request(
        `https://x.test/api/auth/line/callback?code=CODE1&state=${encodeURIComponent(start.state)}`,
        { headers: { Cookie: `line_oauth_state=${encodeURIComponent(stateData.nonce)}` } }
      ),
      env: { ...ENV, DB: db },
    })
    expect(callbackRes.status).toBe(302)
    expect(new URL(callbackRes.headers.get('Location')).searchParams.get('line_error')).toContain(
      'ระงับการใช้งาน'
    )

    const rejected = JSON.parse(store.get(sessionKey))
    expect(rejected.status).toBe('inactive')
    expect(rejected.error).toContain('ระงับการใช้งาน')
    expect(rejected).not.toHaveProperty('user')

    const pollRes = await loginGet({
      request: pollRequest(start.session_code, start.poll_secret),
      env: { ...ENV, DB: db },
    })
    expect(pollRes.status).toBe(403)
    const poll = await pollRes.json()
    expect(poll.ok).toBe(false)
    expect(poll.status).toBe('inactive')
    expect(poll.error).toContain('ระงับการใช้งาน')
    expect(store.has(sessionKey)).toBe(false)

    const replayRes = await loginGet({
      request: pollRequest(start.session_code, start.poll_secret),
      env: { ...ENV, DB: db },
    })
    expect(replayRes.status).toBe(404)
  })

  it('does not overwrite missing, expired, or authenticated sessions when rejecting', () => {
    const now = Date.now()
    expect(buildInactiveQrSession(null, { code: 'ABC123', now })).toBeNull()
    expect(
      buildInactiveQrSession(
        { status: 'pending', created_at: now - 11 * 60 * 1000 },
        { code: 'ABC123', now }
      )
    ).toBeNull()
    expect(
      buildInactiveQrSession(
        { status: 'authenticated', user: { id: 'u1' }, created_at: now },
        { code: 'ABC123', now }
      )
    ).toBeNull()
  })

  it('returns a clear LINE error when rejecting an inactive session cannot be saved', async () => {
    const store = new Map()
    seedOauthSettings(store)
    const sessionCode = 'FAIL02'
    const sessionKey = `line_login_session_${sessionCode}`
    const createdAt = Date.now()
    store.set(
      sessionKey,
      JSON.stringify({
        code: sessionCode,
        status: 'pending',
        returnTo: '/',
        created_at: createdAt,
        bind_id: 'bind-inactive-fail',
        poll_secret: 'poll-inactive-fail',
      })
    )
    store.set(
      'line_login_bind_bind-inactive-fail',
      JSON.stringify({ code: sessionCode, created_at: createdAt })
    )
    const db = makeDb(store, [{ ...seedUser(), status: 'inactive' }], {
      failOnKeyPrefix: 'line_login_session_',
    })
    const state = await createAuthToken(ENV, {
      purpose: 'line_login_state',
      nonce: 'nonce-inactive-fail',
      returnTo: '/',
      qrBindId: 'bind-inactive-fail',
    })
    stubLineProfileFetch()

    const res = await callbackGet({
      request: new Request(
        `https://x.test/api/auth/line/callback?code=CODE1&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: 'line_oauth_state=nonce-inactive-fail' } }
      ),
      env: { ...ENV, DB: db },
    })
    expect(res.status).toBe(302)
    const location = new URL(res.headers.get('Location'))
    expect(location.searchParams.get('line_error')).toContain('ไม่สามารถบันทึกสถานะ')
    expect(location.searchParams.get('line_auth')).toBeNull()
    expect(JSON.parse(store.get(sessionKey)).status).toBe('pending')
    expect([...store.keys()].some((k) => k.startsWith('line_exchange_'))).toBe(false)
  })
})
