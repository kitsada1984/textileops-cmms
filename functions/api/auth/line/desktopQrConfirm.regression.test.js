import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequestGet as loginGet } from './login.js'
import { onRequestGet as callbackGet } from './callback.js'
import { onRequestGet as confirmGet, onRequestPost as confirmPost } from './confirm.js'
import { createAuthToken, verifyAuthToken } from '../../_auth.js'
import { isSecretAppConfigKey } from '../../d1/query.js'
import { cleanupExpiredLineAuthRows } from '../../line-webhook.js'

const ENV = { AUTH_SECRET: 'a1-desktop-qr-confirm-secret' }
const CONFIRM_COOKIE = 'line_qr_confirm_state'

function makeDb(store, users = [], { forceUpdateChanges } = {}) {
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
            store.set(record.args[1], record.args[2])
            return { meta: { changes: 1 } }
          }
          if (sql.includes('UPDATE appconfigs SET value = ?')) {
            if (forceUpdateChanges !== undefined) return { meta: { changes: forceUpdateChanges } }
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

function seedUser(overrides = {}) {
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
    ...overrides,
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

async function startDesktopQr(users = [seedUser()]) {
  const store = new Map()
  seedOauthSettings(store)
  const db = makeDb(store, users)
  const startRes = await loginGet({
    request: new Request('https://x.test/api/auth/line/login?format=json'),
    env: { ...ENV, DB: db },
  })
  expect(startRes.status).toBe(200)
  const start = await startRes.json()
  const stateData = await verifyAuthToken(ENV, start.state)
  return {
    store,
    db,
    start,
    stateData,
    sessionKey: `line_login_session_${start.session_code}`,
    bindKey: `line_login_bind_${stateData.qrBindId}`,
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

async function authorizeDesktopQr({ db, stateData, start }) {
  stubLineProfileFetch()
  const callbackRes = await callbackGet({
    request: new Request(
      `https://x.test/api/auth/line/callback?code=CODE1&state=${encodeURIComponent(start.state)}`,
      { headers: { Cookie: `line_oauth_state=${encodeURIComponent(stateData.nonce)}` } }
    ),
    env: { ...ENV, DB: db },
  })
  expect(callbackRes.status).toBe(302)
  const location = new URL(callbackRes.headers.get('Location'))
  return {
    callbackRes,
    location,
    confirmToken: readResponseCookie(callbackRes, CONFIRM_COOKIE),
  }
}

function confirmCookieHeaders(token, extra = {}) {
  return {
    ...extra,
    Cookie: `${CONFIRM_COOKIE}=${encodeURIComponent(token)}`,
  }
}

function formPostRequest({ token, action }) {
  return new Request('https://x.test/api/auth/line/confirm', {
    method: 'POST',
    headers: confirmCookieHeaders(token, {
      'Content-Type': 'application/x-www-form-urlencoded',
    }),
    body: new URLSearchParams({ action }).toString(),
  })
}

describe('A-1 security: desktop LINE OAuth QR requires phone confirmation and separated poll secret', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps sessionCode and poll secret out of QR state, enforces poll secret, and logs in desktop only after phone confirmation', async () => {
    const { store, db, start, stateData, sessionKey, bindKey } = await startDesktopQr()
    const originalCreatedAt = JSON.parse(store.get(sessionKey)).created_at

    expect(start.ok).toBe(true)
    expect(start.mode).toBe('oauth')
    expect(start.session_code).toMatch(/^[A-Z0-9]{6}$/)
    expect(typeof start.poll_secret).toBe('string')
    expect(start.poll_secret.length).toBeGreaterThanOrEqual(32)
    expect(stateData.purpose).toBe('line_login_state')
    expect(stateData).not.toHaveProperty('sessionCode')
    expect(stateData).not.toHaveProperty('poll_secret')
    expect(typeof stateData.qrBindId).toBe('string')
    expect(stateData.qrBindId).not.toBe(start.session_code)
    expect(stateData.qrBindId).not.toBe(start.poll_secret)

    const handoff = new URL(start.url)
    expect(handoff.searchParams.get('resume_state')).toBe(start.state)
    expect(handoff.searchParams.has('session_code')).toBe(false)
    expect(handoff.searchParams.has('poll_secret')).toBe(false)

    const pendingSession = JSON.parse(store.get(sessionKey))
    expect(pendingSession.status).toBe('pending')
    expect(pendingSession.bind_id).toBe(stateData.qrBindId)
    expect(pendingSession.poll_secret).toBe(start.poll_secret)
    expect(JSON.parse(store.get(bindKey))).toMatchObject({ code: start.session_code })
    expect(isSecretAppConfigKey(bindKey)).toBe(true)

    const noSecretRes = await loginGet({
      request: pollRequest(start.session_code),
      env: { ...ENV, DB: db },
    })
    expect(noSecretRes.status).toBe(403)
    expect((await noSecretRes.json()).status).toBe('forbidden')
    expect(store.has(sessionKey)).toBe(true)

    const wrongSecretRes = await loginGet({
      request: pollRequest(start.session_code, 'wrong-secret'),
      env: { ...ENV, DB: db },
    })
    expect(wrongSecretRes.status).toBe(403)
    expect((await wrongSecretRes.json()).status).toBe('forbidden')

    const pendingRes = await loginGet({
      request: pollRequest(start.session_code, start.poll_secret),
      env: { ...ENV, DB: db },
    })
    expect(pendingRes.status).toBe(200)
    expect((await pendingRes.json()).status).toBe('pending')

    const { callbackRes, location, confirmToken } = await authorizeDesktopQr({ db, stateData, start })
    expect(location.origin).toBe('https://x.test')
    expect(location.pathname).toBe('/api/auth/line/confirm')
    expect(location.search).toBe('')
    expect(confirmToken).toBeTruthy()
    const confirmData = await verifyAuthToken(ENV, confirmToken)
    expect(confirmData.purpose).toBe('line_qr_confirm')
    expect(confirmData.code).toBe(start.session_code)

    const callbackCookies = callbackRes.headers.get('set-cookie') || ''
    expect(callbackCookies).toContain('line_oauth_state=;')
    expect(callbackCookies).toMatch(/Max-Age=0/i)
    expect(callbackCookies).toContain(`${CONFIRM_COOKIE}=`)
    expect(callbackCookies).toMatch(/HttpOnly/i)

    const awaitingSession = JSON.parse(store.get(sessionKey))
    expect(awaitingSession.status).toBe('awaiting_confirm')
    expect(awaitingSession.user.id).toBe('usr_1')
    expect(awaitingSession.confirm_id).toBe(confirmData.confirmId)
    expect(awaitingSession).not.toHaveProperty('token')
    expect(awaitingSession.created_at).toBe(originalCreatedAt)
    expect([...store.keys()].some((k) => k.startsWith('line_exchange_'))).toBe(false)
    expect(store.has(bindKey)).toBe(true)

    const awaitingPollRes = await loginGet({
      request: pollRequest(start.session_code, start.poll_secret),
      env: { ...ENV, DB: db },
    })
    expect(awaitingPollRes.status).toBe(200)
    expect((await awaitingPollRes.json()).status).toBe('awaiting_confirm')

    const pageRes = await confirmGet({
      request: new Request('https://x.test/api/auth/line/confirm', {
        headers: confirmCookieHeaders(confirmToken),
      }),
      env: { ...ENV, DB: db },
    })
    expect(pageRes.status).toBe(200)
    expect(pageRes.headers.get('content-type') || '').toContain('text/html')
    const pageHtml = await pageRes.text()
    expect(pageHtml).toContain(start.session_code)
    expect(pageHtml).toContain('Test User')
    expect(pageHtml).toContain('ยืนยันการเข้าสู่ระบบ')
    expect(pageHtml).not.toContain(confirmToken)
    expect(pageHtml).not.toMatch(/name="token"/)
    expect(pageHtml).toMatch(/value="confirm"/)
    expect(pageHtml).toMatch(/value="cancel"/)

    const confirmRes = await confirmPost({
      request: formPostRequest({ token: confirmToken, action: 'confirm' }),
      env: { ...ENV, DB: db },
    })
    expect(confirmRes.status).toBe(200)
    expect(confirmRes.headers.get('set-cookie') || '').toContain(`${CONFIRM_COOKIE}=;`)
    expect(await confirmRes.text()).toContain('ยืนยันการเข้าสู่ระบบสำเร็จ')

    const confirmedSession = JSON.parse(store.get(sessionKey))
    expect(confirmedSession.status).toBe('authenticated')
    expect(confirmedSession.user.id).toBe('usr_1')
    expect(confirmedSession).not.toHaveProperty('token')
    expect(confirmedSession).not.toHaveProperty('confirm_id')
    expect(store.has(bindKey)).toBe(false)

    const replayConfirmRes = await confirmPost({
      request: formPostRequest({ token: confirmToken, action: 'confirm' }),
      env: { ...ENV, DB: db },
    })
    expect(replayConfirmRes.status).toBe(410)
    expect(await replayConfirmRes.text()).toContain('หมดอายุหรือถูกใช้งาน')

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

  it('reports phone-side cancellation to desktop polling and consumes the session once', async () => {
    const { store, db, start, stateData, sessionKey, bindKey } = await startDesktopQr()
    const { confirmToken } = await authorizeDesktopQr({ db, stateData, start })

    const cancelRes = await confirmPost({
      request: formPostRequest({ token: confirmToken, action: 'cancel' }),
      env: { ...ENV, DB: db },
    })
    expect(cancelRes.status).toBe(200)
    expect(await cancelRes.text()).toContain('ยกเลิกการเข้าสู่ระบบแล้ว')

    const denied = JSON.parse(store.get(sessionKey))
    expect(denied.status).toBe('denied')
    expect(denied.error).toContain('ยกเลิก')
    expect(denied).not.toHaveProperty('user')
    expect(store.has(bindKey)).toBe(false)

    const pollRes = await loginGet({
      request: pollRequest(start.session_code, start.poll_secret),
      env: { ...ENV, DB: db },
    })
    expect(pollRes.status).toBe(403)
    const poll = await pollRes.json()
    expect(poll.ok).toBe(false)
    expect(poll.status).toBe('denied')
    expect(poll.error).toContain('ยกเลิก')
    expect(store.has(sessionKey)).toBe(false)

    const replayRes = await loginGet({
      request: pollRequest(start.session_code, start.poll_secret),
      env: { ...ENV, DB: db },
    })
    expect(replayRes.status).toBe(404)
  })

  it('rejects missing, forged, wrong-purpose, mismatched, and expired confirmations', async () => {
    const store = new Map()
    const db = makeDb(store, [seedUser()])
    const code = 'WAIT01'
    const sessionKey = `line_login_session_${code}`
    store.set(
      sessionKey,
      JSON.stringify({
        code,
        status: 'awaiting_confirm',
        confirm_id: 'confirm-1',
        user: { id: 'usr_1', username: 'line_u1', full_name: 'Test User' },
        created_at: Date.now(),
        bind_id: 'bind-1',
        poll_secret: 'poll-1',
      })
    )
    const validToken = await createAuthToken(ENV, {
      purpose: 'line_qr_confirm',
      code,
      confirmId: 'confirm-1',
    })

    const urlOnlyRes = await confirmGet({
      request: new Request(
        `https://x.test/api/auth/line/confirm?token=${encodeURIComponent(validToken)}`
      ),
      env: { ...ENV, DB: db },
    })
    expect(urlOnlyRes.status).toBe(400)

    const forgedRes = await confirmGet({
      request: new Request('https://x.test/api/auth/line/confirm', {
        headers: confirmCookieHeaders('forged-token'),
      }),
      env: { ...ENV, DB: db },
    })
    expect(forgedRes.status).toBe(400)
    expect(await forgedRes.text()).toContain('ไม่ถูกต้องหรือหมดอายุ')

    const loginStateToken = await createAuthToken(ENV, {
      purpose: 'line_login_state',
      nonce: 'n1',
      returnTo: '/',
      qrBindId: 'bind-1',
    })
    const wrongPurposeRes = await confirmGet({
      request: new Request('https://x.test/api/auth/line/confirm', {
        headers: confirmCookieHeaders(loginStateToken),
      }),
      env: { ...ENV, DB: db },
    })
    expect(wrongPurposeRes.status).toBe(400)

    const mismatchedToken = await createAuthToken(ENV, {
      purpose: 'line_qr_confirm',
      code,
      confirmId: 'confirm-other',
    })
    const mismatchedRes = await confirmPost({
      request: formPostRequest({ token: mismatchedToken, action: 'confirm' }),
      env: { ...ENV, DB: db },
    })
    expect(mismatchedRes.status).toBe(410)
    expect(JSON.parse(store.get(sessionKey)).status).toBe('awaiting_confirm')

    const expiredSessionKey = 'line_login_session_OLD777'
    store.set(
      expiredSessionKey,
      JSON.stringify({
        code: 'OLD777',
        status: 'awaiting_confirm',
        confirm_id: 'confirm-old',
        user: { id: 'usr_1' },
        created_at: Date.now() - 11 * 60 * 1000,
        bind_id: 'bind-old',
        poll_secret: 'poll-old',
      })
    )
    const expiredToken = await createAuthToken(ENV, {
      purpose: 'line_qr_confirm',
      code: 'OLD777',
      confirmId: 'confirm-old',
    })
    const expiredGetRes = await confirmGet({
      request: new Request('https://x.test/api/auth/line/confirm', {
        headers: confirmCookieHeaders(expiredToken),
      }),
      env: { ...ENV, DB: db },
    })
    expect(expiredGetRes.status).toBe(410)
    const expiredPostRes = await confirmPost({
      request: formPostRequest({ token: expiredToken, action: 'confirm' }),
      env: { ...ENV, DB: db },
    })
    expect(expiredPostRes.status).toBe(410)
    expect(JSON.parse(store.get(expiredSessionKey)).status).toBe('awaiting_confirm')
  })

  it('does not overwrite a session already changed concurrently (CAS)', async () => {
    const store = new Map()
    const code = 'CAS001'
    const sessionKey = `line_login_session_${code}`
    store.set(
      sessionKey,
      JSON.stringify({
        code,
        status: 'awaiting_confirm',
        confirm_id: 'confirm-cas',
        user: { id: 'usr_1', username: 'u1', full_name: 'Test User' },
        created_at: Date.now(),
        bind_id: 'bind-cas',
        poll_secret: 'poll-cas',
      })
    )
    store.set('line_login_bind_bind-cas', JSON.stringify({ code, created_at: Date.now() }))
    const token = await createAuthToken(ENV, {
      purpose: 'line_qr_confirm',
      code,
      confirmId: 'confirm-cas',
    })
    const db = makeDb(store, [seedUser()], { forceUpdateChanges: 0 })

    const res = await confirmPost({
      request: formPostRequest({ token, action: 'confirm' }),
      env: { ...ENV, DB: db },
    })
    expect(res.status).toBe(410)
    expect(await res.text()).toContain('หมดอายุหรือถูกใช้งาน')
    expect(JSON.parse(store.get(sessionKey)).status).toBe('awaiting_confirm')
    expect(store.has('line_login_bind_bind-cas')).toBe(true)
  })

  it('cleans up expired login bind mappings', async () => {
    const run = vi.fn().mockResolvedValue({})
    const prepare = vi.fn(() => ({ run }))

    await cleanupExpiredLineAuthRows({ prepare })

    expect(prepare.mock.calls[0][0]).toContain("key LIKE 'line_login_bind_%'")
    expect(run).toHaveBeenCalled()
  })

  it('accepts a bot-flow URL token only after exchanging it for the confirm cookie', async () => {
    const store = new Map()
    const db = makeDb(store, [seedUser()])
    const code = 'BOT001'
    const sessionKey = `line_login_session_${code}`
    store.set(sessionKey, JSON.stringify({
      code,
      status: 'awaiting_confirm',
      confirm_id: 'confirm-bot',
      user: { id: 'usr_1', username: 'line_u1', full_name: 'Bot User' },
      token: 'bot-session-token',
      poll_secret: 'poll-bot',
      created_at: Date.now(),
    }))
    const token = await createAuthToken(ENV, {
      purpose: 'line_qr_confirm',
      flow: 'bot',
      code,
      confirmId: 'confirm-bot',
    })

    const urlRes = await confirmGet({
      request: new Request(`https://x.test/api/auth/line/confirm?token=${encodeURIComponent(token)}`),
      env: { ...ENV, DB: db },
    })
    expect(urlRes.status).toBe(302)
    const setCookie = urlRes.headers.get('set-cookie') || ''
    expect(setCookie).toContain(`${CONFIRM_COOKIE}=`)

    const pageRes = await confirmGet({
      request: new Request('https://x.test/api/auth/line/confirm', { headers: confirmCookieHeaders(token) }),
      env: { ...ENV, DB: db },
    })
    expect(pageRes.status).toBe(200)

    const postRes = await confirmPost({
      request: formPostRequest({ token, action: 'confirm' }),
      env: { ...ENV, DB: db },
    })
    expect(postRes.status).toBe(200)
    const saved = JSON.parse(store.get(sessionKey))
    expect(saved.status).toBe('authenticated')
    expect(saved.token).toBe('bot-session-token')
    expect(saved.confirm_id).toBeUndefined()
  })

  it('escapes the LINE profile name on the phone confirmation page', async () => {
    const store = new Map()
    const db = makeDb(store, [seedUser()])
    const code = 'ESC001'
    store.set(
      `line_login_session_${code}`,
      JSON.stringify({
        code,
        status: 'awaiting_confirm',
        confirm_id: 'confirm-esc',
        user: { id: 'usr_1', username: 'u1', full_name: '<script>alert(1)</script>' },
        created_at: Date.now(),
        bind_id: 'bind-esc',
        poll_secret: 'poll-esc',
      })
    )
    const token = await createAuthToken(ENV, {
      purpose: 'line_qr_confirm',
      code,
      confirmId: 'confirm-esc',
    })

    const res = await confirmGet({
      request: new Request('https://x.test/api/auth/line/confirm', {
        headers: confirmCookieHeaders(token),
      }),
      env: { ...ENV, DB: db },
    })
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('replaces a stale confirm cookie when a fresh bot-flow URL token is opened', async () => {
    const store = new Map()
    const db = makeDb(store, [seedUser()])
    const staleToken = await createAuthToken(ENV, {
      purpose: 'line_qr_confirm',
      flow: 'bot',
      code: 'OLD001',
      confirmId: 'confirm-old',
    })
    const freshCode = 'NEW002'
    store.set(`line_login_session_${freshCode}`, JSON.stringify({
      code: freshCode,
      status: 'awaiting_confirm',
      confirm_id: 'confirm-new',
      user: { id: 'usr_1', username: 'line_u1', full_name: 'Fresh User' },
      token: 'fresh-session-token',
      poll_secret: 'poll-new',
      created_at: Date.now(),
    }))
    const freshToken = await createAuthToken(ENV, {
      purpose: 'line_qr_confirm',
      flow: 'bot',
      code: freshCode,
      confirmId: 'confirm-new',
    })

    const res = await confirmGet({
      request: new Request(`https://x.test/api/auth/line/confirm?token=${encodeURIComponent(freshToken)}`, {
        headers: confirmCookieHeaders(staleToken),
      }),
      env: { ...ENV, DB: db },
    })
    expect(res.status).toBe(302)
    const setCookie = res.headers.get('set-cookie') || ''
    expect(setCookie).toContain(`${CONFIRM_COOKIE}=${encodeURIComponent(freshToken)}`)
    expect(setCookie).not.toContain(encodeURIComponent(staleToken))
  })

  it('clears the confirm cookie on GET 410 when the session is missing or expired', async () => {
    const store = new Map()
    const db = makeDb(store, [seedUser()])
    const staleToken = await createAuthToken(ENV, {
      purpose: 'line_qr_confirm',
      flow: 'bot',
      code: 'GONE01',
      confirmId: 'confirm-gone',
    })

    const res = await confirmGet({
      request: new Request('https://x.test/api/auth/line/confirm', {
        headers: confirmCookieHeaders(staleToken),
      }),
      env: { ...ENV, DB: db },
    })
    expect(res.status).toBe(410)
    const setCookie = res.headers.get('set-cookie') || ''
    expect(setCookie).toContain(`${CONFIRM_COOKIE}=;`)
    expect(setCookie).toContain('Max-Age=0')
  })

  it('keeps a valid confirm cookie when query token is forged or non-bot', async () => {
    const store = new Map()
    const db = makeDb(store, [seedUser()])
    const code = 'KEEP01'
    store.set(`line_login_session_${code}`, JSON.stringify({
      code,
      status: 'awaiting_confirm',
      confirm_id: 'confirm-keep',
      user: { id: 'usr_1', username: 'line_u1', full_name: 'Keep User' },
      created_at: Date.now(),
      bind_id: 'bind-keep',
      poll_secret: 'poll-keep',
    }))
    const validCookieToken = await createAuthToken(ENV, {
      purpose: 'line_qr_confirm',
      code,
      confirmId: 'confirm-keep',
    })
    const oauthQueryToken = await createAuthToken(ENV, {
      purpose: 'line_qr_confirm',
      code: 'OTHER1',
      confirmId: 'confirm-other',
    })

    const forgedRes = await confirmGet({
      request: new Request('https://x.test/api/auth/line/confirm?token=forged', {
        headers: confirmCookieHeaders(validCookieToken),
      }),
      env: { ...ENV, DB: db },
    })
    expect(forgedRes.status).toBe(200)

    const oauthRes = await confirmGet({
      request: new Request(`https://x.test/api/auth/line/confirm?token=${encodeURIComponent(oauthQueryToken)}`, {
        headers: confirmCookieHeaders(validCookieToken),
      }),
      env: { ...ENV, DB: db },
    })
    expect(oauthRes.status).toBe(200)
  })
})
