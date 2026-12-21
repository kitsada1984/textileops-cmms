import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { verifyLineSignature } from './_auth.js'
import { onRequestPost } from './line-webhook.js'

// Security + failure-feedback tests for the LINE webhook hardening:
// signature gate (fail-closed when a secret is configured) and an explicit
// user-facing reply when account linking fails (no more silent QR spin).

const SECRET = 'chan-secret-123'

function sign(raw, secret = SECRET) {
  return createHmac('sha256', secret).update(raw).digest('base64')
}

function makeRequest(raw, signature) {
  return {
    text: () => Promise.resolve(raw),
    url: 'https://x.test/api/line-webhook',
    headers: { get: (k) => (String(k).toLowerCase() === 'x-line-signature' ? signature : null) },
  }
}

function qrEvent(text = 'เข้าสู่ระบบ TextileOps #ABC123') {
  return { type: 'message', replyToken: 'RT1', source: { userId: 'U111' }, message: { type: 'text', text } }
}

// Minimal in-memory D1 stub routing on SQL shape.
function makeDb(over = {}) {
  const calls = { saves: [], runs: [] }
  const first = vi.fn(async (ctx) => {
    const { sql, args } = ctx
    if (sql.includes('FROM appconfigs') && args[0] === 'line_settings') {
      return over.settings !== undefined ? over.settings : null
    }
    if (sql.includes('FROM appconfigs') && String(args[0] || '').startsWith('line_login_session_')) {
      return over.session !== undefined ? over.session : null
    }
    if (sql.includes('FROM appconfigs')) return null
    if (sql.includes('FROM users')) return over.userRow !== undefined ? over.userRow : null
    return null
  })
  const run = vi.fn(async (ctx) => {
    const { sql, args } = ctx
    calls.runs.push(sql.slice(0, 40))
    if (over.failUsersInsert && sql.includes('INSERT INTO users')) {
      throw new Error('db down')
    }
    if (sql.includes('INSERT INTO appconfigs') || sql.includes('ON CONFLICT')) {
      calls.saves.push(args)
    }
    return {}
  })
  const bound = (sql) => ({
    bind: (...args) => {
      const ctx = { sql, args }
      return { first: () => first(ctx), run: () => run(ctx), all: async () => ({ results: [] }) }
    },
    // Unbound statements (e.g. cleanupExpiredLineAuthRows) call run()/first()
    // directly on the prepared statement.
    first: () => first({ sql, args: [] }),
    run: () => run({ sql, args: [] }),
    all: async () => ({ results: [] }),
  })
  return { db: { prepare: vi.fn((sql) => bound(sql)) }, calls, first, run }
}

function stubFetch(profile = { displayName: 'Tester' }) {
  const calls = []
  vi.stubGlobal('fetch', vi.fn(async (url, opts) => {
    calls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null })
    if (String(url).includes('/v2/bot/profile/')) {
      return { ok: true, json: async () => profile }
    }
    return { ok: true, json: async () => ({}) }
  }))
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('verifyLineSignature', () => {
  it('accepts a correct HMAC and rejects anything else', async () => {
    const raw = '{"events":[]}'

    expect(await verifyLineSignature(raw, sign(raw), SECRET)).toBe(true)
    expect(await verifyLineSignature(raw, sign(raw, 'other'), SECRET)).toBe(false)
    expect(await verifyLineSignature(raw, '', SECRET)).toBe(false)
    expect(await verifyLineSignature(raw, sign(raw), '')).toBe(false)
  })
})

describe('webhook signature gate', () => {
  it('rejects forged events with 403 before any session write', async () => {
    const { db, calls } = makeDb()
    stubFetch()
    const raw = JSON.stringify({ events: [qrEvent()] })
    const res = await onRequestPost({
      request: makeRequest(raw, 'bogus-signature'),
      env: { DB: db, AUTH_SECRET: 'test', LINE_CHANNEL_SECRET: SECRET },
    })

    expect(res.status).toBe(403)
    expect(calls.saves).toHaveLength(0)
    // Forged POSTs must not reach the expired-session cleanup DELETE.
    expect(calls.runs.some((sql) => sql.includes('DELETE FROM appconfigs'))).toBe(false)
  })

  it('falls back to the D1 channel secret when env has none', async () => {
    const { db } = makeDb({
      settings: { value: JSON.stringify({ channel_access_token: 'tok', channel_secret: SECRET }) },
    })
    stubFetch()
    const raw = JSON.stringify({ events: [qrEvent()] })
    const res = await onRequestPost({ request: makeRequest(raw, 'bogus'), env: { DB: db, AUTH_SECRET: 'test' } })

    expect(res.status).toBe(403)
  })

  it('fails closed with 403 when no secret is configured anywhere', async () => {
    const { db, calls } = makeDb()
    stubFetch()
    const raw = JSON.stringify({ events: [qrEvent()] })
    const res = await onRequestPost({
      request: makeRequest(raw, sign(raw)),
      env: { DB: db, AUTH_SECRET: 'test' },
    })

    expect(res.status).toBe(403)
    expect(calls.saves).toHaveLength(0)
    expect(calls.runs.some((sql) => sql.includes('DELETE FROM appconfigs'))).toBe(false)
  })

  it('runs expired-session cleanup only after a valid signature', async () => {
    const { db, calls } = makeDb({
      settings: { value: JSON.stringify({ channel_access_token: 'tok' }) },
    })
    stubFetch()
    const raw = JSON.stringify({ events: [qrEvent()] })
    const res = await onRequestPost({
      request: makeRequest(raw, sign(raw)),
      env: { DB: db, AUTH_SECRET: 'test', LINE_CHANNEL_SECRET: SECRET },
    })

    expect(res.status).toBe(200)
    expect(calls.runs.some((sql) => sql.includes('DELETE FROM appconfigs'))).toBe(true)
  })
})

describe('webhook QR session flow', () => {
  it('marks the matched session authenticated on a valid message', async () => {
    const { db, calls } = makeDb({
      settings: { value: JSON.stringify({ channel_access_token: 'tok' }) },
      session: { value: JSON.stringify({ status: 'pending', created_at: new Date().toISOString() }) },
    })
    const fetchCalls = stubFetch()
    const raw = JSON.stringify({ events: [qrEvent()] })
    const res = await onRequestPost({
      request: makeRequest(raw, sign(raw)),
      env: { DB: db, AUTH_SECRET: 'test', LINE_CHANNEL_SECRET: SECRET },
    })

    expect(res.status).toBe(200)
    const sessionSave = calls.saves.find((args) => args[1] === 'line_login_session_ABC123')
    expect(sessionSave).toBeTruthy()
    expect(JSON.parse(sessionSave[2]).status).toBe('authenticated')
    expect(fetchCalls.some((c) => String(c.url).includes('/message/reply'))).toBe(true)

    // Verify Realtime SSE log and user creation audit log were emitted
    expect(calls.runs.some((sql) => sql.includes('_d1_change_log'))).toBe(true)
    expect(calls.runs.some((sql) => sql.includes('auditlogs'))).toBe(true)
  })

  it('accepts signature using login_channel_secret when channel_secret is empty', async () => {
    const { db } = makeDb({
      settings: { value: JSON.stringify({ channel_access_token: 'tok', channel_secret: '', login_channel_secret: SECRET }) },
    })
    stubFetch()
    const raw = JSON.stringify({ events: [qrEvent()] })
    const res = await onRequestPost({
      request: makeRequest(raw, sign(raw)),
      env: { DB: db, AUTH_SECRET: 'test' },
    })

    expect(res.status).toBe(200)
  })

  it('replies with a clear error when account linking fails', async () => {
    const { db, calls } = makeDb({
      failUsersInsert: true,
      settings: { value: JSON.stringify({ channel_access_token: 'tok' }) },
    })
    const fetchCalls = stubFetch()
    const raw = JSON.stringify({ events: [qrEvent()] })
    const res = await onRequestPost({
      request: makeRequest(raw, sign(raw)),
      env: { DB: db, AUTH_SECRET: 'test', LINE_CHANNEL_SECRET: SECRET },
    })

    expect(res.status).toBe(200)
    const reply = fetchCalls.find((c) => String(c.url).includes('/message/reply'))
    expect(reply.body.messages[0].text).toContain('เชื่อมบัญชีไม่สำเร็จ')
    const authed = calls.saves.filter(
      (args) => String(args[1]).startsWith('line_login_session_') && JSON.parse(args[2]).status === 'authenticated'
    )
    expect(authed).toHaveLength(0)
  })

  it('does not resolve other pending QR sessions when message has no #CODE', async () => {
    const { db, calls } = makeDb({
      settings: { value: JSON.stringify({ channel_access_token: 'tok' }) },
    })
    stubFetch()
    const raw = JSON.stringify({ events: [qrEvent('สวัสดีบอท')] })
    const res = await onRequestPost({
      request: makeRequest(raw, sign(raw)),
      env: { DB: db, AUTH_SECRET: 'test', LINE_CHANNEL_SECRET: SECRET },
    })

    expect(res.status).toBe(200)
    const sessionSaves = calls.saves.filter((args) => String(args[1]).startsWith('line_login_session_'))
    expect(sessionSaves).toHaveLength(0)
  })

  it('rejects #CODE binding when no pending QR session exists (prevents session fixation)', async () => {
    const { db, calls } = makeDb({
      settings: { value: JSON.stringify({ channel_access_token: 'tok' }) },
      session: null,
    })
    stubFetch()
    const raw = JSON.stringify({ events: [qrEvent('#XYZ999')] })
    const res = await onRequestPost({
      request: makeRequest(raw, sign(raw)),
      env: { DB: db, AUTH_SECRET: 'test', LINE_CHANNEL_SECRET: SECRET },
    })

    expect(res.status).toBe(200)
    const sessionSaves = calls.saves.filter((args) => String(args[1]).startsWith('line_login_session_'))
    expect(sessionSaves).toHaveLength(0)
  })

  it('never mints magic_token or replies with login Flex inside LINE group/room messages', async () => {
    const { db, calls } = makeDb({
      settings: { value: JSON.stringify({ channel_access_token: 'tok' }) },
      session: { value: JSON.stringify({ status: 'pending', created_at: Date.now() }) },
      userRow: { id: 'u-admin', username: 'admin1', role: 'admin', status: 'active', line_user_id: 'U111' },
    })
    const fetchCalls = stubFetch({ displayName: 'Admin' })
    const groupEvent = {
      type: 'message',
      replyToken: 'RT-GROUP',
      source: { type: 'group', groupId: 'Cgroup1234567890abcdef', userId: 'U111' },
      message: { type: 'text', text: 'OK #ABC123' },
    }
    const raw = JSON.stringify({ events: [groupEvent] })
    const res = await onRequestPost({
      request: makeRequest(raw, sign(raw)),
      env: { DB: db, AUTH_SECRET: 'test', LINE_CHANNEL_SECRET: SECRET },
    })

    expect(res.status).toBe(200)
    // Must not mint magic links, bind QR sessions, or reply login cards into a group
    expect(calls.saves.some((args) => String(args[1]).startsWith('line_magic_'))).toBe(false)
    expect(calls.saves.some((args) => String(args[1]).startsWith('line_login_session_'))).toBe(false)
    expect(fetchCalls.some((c) => String(c.url).includes('/message/reply'))).toBe(false)
    // Group itself should still be registered in line_contacts
    const contactsSave = calls.saves.find((args) => args[1] === 'line_contacts')
    expect(contactsSave).toBeTruthy()
    expect(JSON.parse(contactsSave[2]).some((c) => c.user_id === 'Cgroup1234567890abcdef')).toBe(true)
  })

  it('OS-6: ignores legacy textileops-cmms.vercel.app app_base_url when generating LINE Magic Login link', async () => {
    const { db } = makeDb({
      settings: {
        value: JSON.stringify({
          channel_access_token: 'tok',
          app_base_url: 'https://textileops-cmms.vercel.app',
        }),
      },
      session: { value: JSON.stringify({ status: 'pending', created_at: Date.now() }) },
      userRow: { id: 'u-admin', username: 'admin1', role: 'admin', status: 'active', line_user_id: 'U111' },
    })
    const fetchCalls = stubFetch({ displayName: 'Admin' })
    const raw = JSON.stringify({ events: [qrEvent('เข้าสู่ระบบ TextileOps #ABC123')] })
    const res = await onRequestPost({
      request: makeRequest(raw, sign(raw)),
      env: { DB: db, AUTH_SECRET: 'test', LINE_CHANNEL_SECRET: SECRET },
    })

    expect(res.status).toBe(200)
    const replyCall = fetchCalls.find((c) => String(c.url).includes('/message/reply'))
    const replyStr = JSON.stringify(replyCall.body)
    expect(replyStr).not.toContain('textileops-cmms.vercel.app')
    expect(replyStr).toContain('https://x.test/?line_magic=')
    expect(replyStr).toContain('openExternalBrowser=1')
  })
})

describe('bot QR phone confirmation', () => {
  it('stores a desktop bot session as awaiting_confirm and replies with a confirm URL', async () => {
    const { db, calls } = makeDb({
      settings: { value: JSON.stringify({
        channel_access_token: 'token',
        login_enabled: true,
        app_base_url: 'https://textileops-cmms.pages.dev',
      }) },
      session: { value: JSON.stringify({
        code: 'ABC123',
        status: 'pending',
        poll_secret: 'poll-secret',
        created_at: Date.now(),
        returnTo: '/',
      }) },
      userRow: {
        id: 'usr-1',
        username: 'line_u1',
        full_name: 'LINE User',
        role: 'viewer',
        status: 'active',
        line_user_id: 'U111',
      },
    })
    const fetchCalls = stubFetch({ displayName: 'LINE User' })
    const raw = JSON.stringify({ events: [qrEvent('TextileOps #ABC123')] })

    const res = await onRequestPost({
      request: makeRequest(raw, sign(raw)),
      env: { DB: db, AUTH_SECRET: 'test', LINE_CHANNEL_SECRET: SECRET },
    })

    expect(res.status).toBe(200)
    const saved = calls.saves.find(([, key]) => key === 'line_login_session_ABC123')
    expect(saved).toBeTruthy()
    const value = JSON.parse(saved[2])
    expect(value.status).toBe('awaiting_confirm')
    expect(value.confirm_id).toBeTruthy()
    expect(value.token).toBeTruthy()
    expect(value.poll_secret).toBe('poll-secret')

    const reply = fetchCalls.find((entry) => String(entry.url).includes('/v2/bot/message/reply'))
    expect(JSON.stringify(reply?.body)).toContain('/api/auth/line/confirm?token=')
  })
})
