import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAuthToken } from './_auth.js'
import { onRequestPost as telegramPost } from './telegram-notify.js'

const ENV = { AUTH_SECRET: 'a2-telegram-relay-secret' }

function makeDb(store) {
  return {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => {
          if (sql.includes('FROM users WHERE id = ?')) {
            return {
              id: 'u-tech',
              username: 'tech1',
              full_name: 'Tech One',
              role: 'technician',
              status: 'active',
              permissions: JSON.stringify({ workorders: ['view', 'edit'] }),
              token_version: 0,
              tokens_revoked_before: 0,
            }
          }
          if (sql.includes('SELECT value FROM appconfigs WHERE key = ?')) {
            const value = store.get(args[0])
            return value ? { value } : null
          }
          if (sql.includes('FROM repair_requests')) {
            return {
              id: 'rr-default',
              request_no: 'RR-DEFAULT',
              machine_mc: 'MC-01',
              cylinder_serial: 'CYL-01',
              problem_description: 'Test repair',
              technician_name: 'ช่างก',
              status: 'APPROVED',
            }
          }
          if (sql.includes('FROM spare_needle_requests')) {
            return {
              id: 'snr-default',
              request_no: 'SNR-DEFAULT',
              machine_mc: 'MC-01',
              technician_name: 'ช่างก',
            }
          }
          return null
        },
        run: async () => ({ meta: { changes: 1 } }),
        all: async () => ({ results: [] }),
      }),
    }),
  }
}

function makeViewerDb(store) {
  return {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => {
          if (sql.includes('FROM users WHERE id = ?')) {
            return {
              id: 'u-view',
              username: 'view',
              full_name: 'Viewer',
              role: 'viewer',
              status: 'active',
              permissions: JSON.stringify({ dashboard: ['view'] }),
              token_version: 0,
              tokens_revoked_before: 0,
            }
          }
          if (sql.includes('SELECT value FROM appconfigs WHERE key = ?')) {
            const value = store.get(args[0])
            return value ? { value } : null
          }
          return null
        },
        run: async () => ({ meta: { changes: 1 } }),
        all: async () => ({ results: [] }),
      }),
    }),
  }
}

function seedSettings(store) {
  store.set('telegram_settings', JSON.stringify({
    bot_token: 'server-bot-secret',
    supervisors: [{ name: 'หัวหน้า', chat_id: '111' }],
    technicians: [{ name: 'ช่างก', chat_id: '222' }],
    needle_keepers: [{ name: 'สโตร์', chat_id: '333' }],
    admins: [{ name: 'แอดมิน', chat_id: '444' }],
  }))
  store.set('technicians', JSON.stringify([]))
}

async function authHeader() {
  const token = await createAuthToken(ENV, {
    uid: 'u-tech',
    username: 'tech1',
    role: 'technician',
    ver: 0,
  })
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

async function viewerAuthHeader() {
  const token = await createAuthToken(ENV, {
    uid: 'u-view',
    username: 'view',
    role: 'viewer',
    ver: 0,
  })
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('A2: server-side Telegram relay for redacted non-admin clients', () => {
  it('sends to the configured technician without returning the bot token', async () => {
    const store = new Map()
    seedSettings(store)
    const db = makeDb(store)
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: await authHeader(),
        body: JSON.stringify({ kind: 'technician', recordId: 'rr-default', technicianName: 'ช่างก', text: '<b>hello</b>' }),
      }),
      env: { ...ENV, DB: db },
    })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(JSON.stringify(body)).not.toContain('server-bot-secret')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toContain('/botserver-bot-secret/sendMessage')
    const sentPayload = JSON.parse(options.body)
    expect(sentPayload.chat_id).toBe('222')
    expect(sentPayload.text).toContain('RR-DEFAULT')
    expect(sentPayload.text).not.toContain('<b>hello</b>')
  })

  it('falls back to technician_chat_id like the client helper', async () => {
    const store = new Map()
    store.set('telegram_settings', JSON.stringify({
      bot_token: 'server-bot-secret',
      technicians: [],
      technician_chat_id: '999',
    }))
    store.set('technicians', JSON.stringify([]))
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: await authHeader(),
        body: JSON.stringify({ kind: 'technician', recordId: 'rr-default', text: 'hi' }),
      }),
      env: { ...ENV, DB: makeDb(store) },
    })

    expect(res.status).toBe(200)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ chat_id: '999' })
  })

  it('rejects a viewer before reading or sending Telegram secrets', async () => {
    const store = new Map()
    seedSettings(store)
    const db = makeViewerDb(store)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const res = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: await viewerAuthHeader(),
        body: JSON.stringify({ kind: 'supervisor', text: 'hello' }),
      }),
      env: { ...ENV, DB: db },
    })

    expect(res.status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lets a viewer relay crash alerts rendered server-side', async () => {
    const store = new Map()
    seedSettings(store)
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: await viewerAuthHeader(),
        body: JSON.stringify({
          kind: 'crash',
          text: '<a href="https://evil.test">click</a>',
          details: {
            message: 'boom <b>',
            path: '/dashboard',
            version: 'v1.3.474',
            userName: 'Viewer',
            userRole: 'viewer',
            stack: 'at x',
          },
        }),
      }),
      env: { ...ENV, DB: makeViewerDb(store) },
    })

    expect(res.status).toBe(200)
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent.chat_id).toBe('444')
    expect(sent.text).toContain('boom &lt;b&gt;')
    expect(sent.text).toContain('/dashboard')
    expect(sent.text).not.toContain('evil.test')
    expect(sent.text).not.toContain('<a href')
  })

  it('B14 round7: prefers live technicians registry Telegram_ID over stale cfg.technicians', async () => {
    const store = new Map()
    seedSettings(store)
    store.set('technicians', JSON.stringify([{ Name: 'ช่างก', Telegram_ID: '999' }]))
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: await authHeader(),
        body: JSON.stringify({ kind: 'technician', recordId: 'rr-default', technicianName: 'ช่างก', text: '<b>hello</b>' }),
      }),
      env: { ...ENV, DB: makeDb(store) },
    })
    expect(res.status).toBe(200)
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent.chat_id).toBe('999')
  })

  it('B17 round8: falls back to legacy cfg.technicians when live registry entry has blank Telegram_ID', async () => {
    const store = new Map()
    seedSettings(store)
    store.set('technicians', JSON.stringify([{ Name: 'ช่างก', Telegram_ID: '' }]))
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: await authHeader(),
        body: JSON.stringify({ kind: 'technician', recordId: 'rr-default', technicianName: 'ช่างก', text: '<b>hello</b>' }),
      }),
      env: { ...ENV, DB: makeDb(store) },
    })
    expect(res.status).toBe(200)
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent.chat_id).toBe('222')
  })

  it('B18 round9: does not fall back to stale cfg.technicians when Telegram_ID_Cleared tombstone is true', async () => {
    const store = new Map()
    seedSettings(store)
    store.set('technicians', JSON.stringify([{ Name: 'ช่างก', Telegram_ID: '', Telegram_ID_Cleared: true }]))
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: await authHeader(),
        body: JSON.stringify({ kind: 'technician', recordId: 'rr-default', technicianName: 'ช่างก', text: '<b>hello</b>' }),
      }),
      env: { ...ENV, DB: makeDb(store) },
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.ok).toBe(false)
  })

  it('BUG-004 (A21): enforces per-kind menu write permission matrix on Telegram relay', async () => {
    const store = new Map()
    seedSettings(store)
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const makeRoleDb = (role, permissions) => ({
      prepare: (sql) => ({
        bind: (...args) => ({
          first: async () => {
            if (sql.includes('FROM users WHERE id = ?')) {
              return {
                id: 'u-custom',
                username: 'custom',
                full_name: 'Custom',
                role,
                status: 'active',
                permissions: JSON.stringify(permissions),
                token_version: 0,
                tokens_revoked_before: 0,
              }
            }
            if (sql.includes('SELECT value FROM appconfigs WHERE key = ?')) {
              const value = store.get(args[0])
              return value ? { value } : null
            }
            if (sql.includes('FROM repair_requests')) {
              return { id: 'rr-perm', request_no: 'RR-PERM', technician_name: 'ช่างก', status: 'PENDING' }
            }
            if (sql.includes('FROM spare_needle_requests')) {
              return { id: 'snr-perm', request_no: 'SNR-PERM', technician_name: 'ช่างก' }
            }
            return null
          },
          run: async () => ({ meta: { changes: 1 } }),
          all: async () => ({ results: [] }),
        }),
      }),
    })

    const tokFor = async (role) => {
      const token = await createAuthToken(ENV, { uid: 'u-custom', username: 'custom', role, ver: 0 })
      return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    }

    // stock-edit-only user must NOT send supervisor/technician/completed/spare/test relays
    const stockDb = makeRoleDb('technician', { stock: ['view', 'edit'] })
    const stockHeaders = await tokFor('technician')
    for (const kind of ['supervisor', 'completed', 'technician', 'spare_requested', 'spare_prepared', 'spare_received', 'test', 'unknown']) {
      const res = await telegramPost({
        request: new Request('https://x.test/api/telegram-notify', {
          method: 'POST',
          headers: stockHeaders,
          body: JSON.stringify({ kind, technicianName: 'ช่างก', text: '<b>spoof</b>' }),
        }),
        env: { ...ENV, DB: stockDb },
      })
      expect(res.status, `stock-only should be rejected for kind=${kind}`).toBe(403)
    }
    expect(fetchMock).not.toHaveBeenCalled()

    // workorders-edit user can send supervisor/technician/completed, NOT test
    const woDb = makeRoleDb('technician', { workorders: ['view', 'edit'] })
    const woHeaders = await tokFor('technician')
    const woTestRes = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: woHeaders,
        body: JSON.stringify({ kind: 'test', text: 'test' }),
      }),
      env: { ...ENV, DB: woDb },
    })
    expect(woTestRes.status).toBe(403)
    const woSupRes = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: woHeaders,
        body: JSON.stringify({ kind: 'supervisor', recordId: 'rr-perm', text: 'ok' }),
      }),
      env: { ...ENV, DB: woDb },
    })
    expect(woSupRes.status).toBe(200)

    // needlestock-edit user can send spare_requested, NOT supervisor
    const needleDb = makeRoleDb('technician', { needlestock: ['view', 'edit'] })
    const needleSupRes = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: woHeaders,
        body: JSON.stringify({ kind: 'supervisor', recordId: 'rr-perm', text: 'nope' }),
      }),
      env: { ...ENV, DB: needleDb },
    })
    expect(needleSupRes.status).toBe(403)
    const needleSpareRes = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: woHeaders,
        body: JSON.stringify({ kind: 'spare_requested', recordId: 'snr-perm', text: 'ok spare' }),
      }),
      env: { ...ENV, DB: needleDb },
    })
    expect(needleSpareRes.status).toBe(200)

    // admin can still send test
    const adminDb = makeRoleDb('admin', {})
    const adminHeaders = await tokFor('admin')
    const adminTestRes = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ kind: 'test', text: 'admin test' }),
      }),
      env: { ...ENV, DB: adminDb },
    })
    expect(adminTestRes.status).toBe(200)
  })

  it('B25: allows non-admin with settings write permission to send kind=test using fixed server message', async () => {
    const store = new Map()
    seedSettings(store)
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const settingsDb = {
      prepare: (sql) => ({
        bind: (...args) => ({
          first: async () => {
            if (sql.includes('FROM users WHERE id = ?')) {
              return {
                id: 'u-settings',
                username: 'settings_editor',
                full_name: 'Settings Editor',
                role: 'technician',
                status: 'active',
                permissions: JSON.stringify({ settings: ['view', 'edit'] }),
                token_version: 0,
                tokens_revoked_before: 0,
              }
            }
            if (sql.includes('SELECT value FROM appconfigs WHERE key = ?')) {
              const value = store.get(args[0])
              return value ? { value } : null
            }
            return null
          },
          run: async () => ({ meta: { changes: 1 } }),
          all: async () => ({ results: [] }),
        }),
      }),
    }

    const token = await createAuthToken(ENV, { uid: 'u-settings', username: 'settings_editor', role: 'technician', ver: 0 })
    const res = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'test', text: '<b>spoofed test payload</b>' }),
      }),
      env: { ...ENV, DB: settingsDb },
    })

    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent.text).not.toContain('spoofed')
    expect(sent.text).toContain('ทดสอบการเชื่อมต่อ Telegram')
  })

  it('A21 Option 1: rebuilds non-admin Telegram messages from live D1 records and ignores spoofed client text', async () => {
    const store = new Map()
    seedSettings(store)
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const repairRow = {
      id: 'rr-100',
      request_no: 'RR202612-0100',
      machine_mc: 'MC-10',
      cylinder_serial: 'CYL-10',
      problem_description: 'เข็มหัก <script>alert(1)</script>',
      reported_by: 'สมชาย',
      technician_name: 'ช่างก',
      status: 'APPROVED',
      approval_notes: 'ด่วนมาก',
      repair_details: 'เปลี่ยนเข็มใหม่',
      parts_used: 'NDL-01 x2',
      completed_by: 'ช่างก',
      completed_at: '2026-12-23T05:00:00Z',
    }
    const spareRow = {
      id: 'snr-200',
      request_no: 'SNR-200',
      machine_mc: 'MC-20',
      cylinder_serial: 'CYL-20',
      gauge: '28G',
      technician_name: 'ช่างก',
      shift: 'กะเช้า',
      tracks_requested: JSON.stringify({ dial: { t1: 2 }, cylinder: { t1: 3 } }),
      issued_items: JSON.stringify([{ needleModel: 'GROZ-A', quantity: 5, grade: 'A' }]),
      request_comment: 'ขอเบิกด่วน',
      issuer_name: 'สโตร์เอ',
      issuer_comment: 'จัดครบแล้ว',
      prepared_at: '2026-12-23T06:00:00Z',
      acknowledged_at: '2026-12-23T07:00:00Z',
    }

    const db = {
      prepare: (sql) => ({
        bind: (...args) => ({
          first: async () => {
            if (sql.includes('FROM users WHERE id = ?')) {
              return {
                id: 'u-wo',
                username: 'wo_editor',
                full_name: 'WO Editor',
                role: 'technician',
                status: 'active',
                permissions: JSON.stringify({ workorders: ['view', 'edit'], needlestock: ['view', 'edit'] }),
                token_version: 0,
                tokens_revoked_before: 0,
              }
            }
            if (sql.includes('SELECT value FROM appconfigs WHERE key = ?')) {
              const value = store.get(args[0])
              return value ? { value } : null
            }
            if (sql.includes('FROM repair_requests')) {
              return args[0] === 'rr-100' ? repairRow : null
            }
            if (sql.includes('FROM spare_needle_requests')) {
              return args[0] === 'snr-200' ? spareRow : null
            }
            return null
          },
          run: async () => ({ meta: { changes: 1 } }),
          all: async () => ({ results: [] }),
        }),
      }),
    }

    const token = await createAuthToken(ENV, { uid: 'u-wo', username: 'wo_editor', role: 'technician', ver: 0 })
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    // Missing recordId -> 400
    const missingIdRes = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers,
        body: JSON.stringify({ kind: 'supervisor', text: '<a href="https://evil.example">phish</a>' }),
      }),
      env: { ...ENV, DB: db },
    })
    expect(missingIdRes.status).toBe(400)

    // Nonexistent recordId -> 404
    const notFoundRes = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers,
        body: JSON.stringify({ kind: 'supervisor', recordId: 'rr-missing', text: 'phish' }),
      }),
      env: { ...ENV, DB: db },
    })
    expect(notFoundRes.status).toBe(404)
    expect(fetchMock).not.toHaveBeenCalled()

    // Valid repair record -> rebuilt server-side, client text ignored, HTML escaped
    const supRes = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          kind: 'supervisor',
          recordId: 'rr-100',
          text: '<a href="https://evil.example">Click here to reset password</a>',
        }),
      }),
      env: { ...ENV, DB: db },
    })
    expect(supRes.status).toBe(200)
    const sentSup = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sentSup.text).not.toContain('evil.example')
    expect(sentSup.text).not.toContain('<script>')
    expect(sentSup.text).toContain('&lt;script&gt;')
    expect(sentSup.text).toContain('RR202612-0100')
    expect(sentSup.text).toContain('MC-10')

    // Valid spare needle record -> rebuilt server-side, client text ignored
    const spareRes = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          kind: 'spare_prepared',
          recordId: 'snr-200',
          technicianName: 'evil-tech',
          text: '<b>SPOOFED SPARE</b>',
        }),
      }),
      env: { ...ENV, DB: db },
    })
    expect(spareRes.status).toBe(200)
    const sentSpare = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(sentSpare.text).not.toContain('SPOOFED SPARE')
    expect(sentSpare.text).toContain('SNR-200')
    expect(sentSpare.text).toContain('GROZ-A')
  })

  it('allows unauthenticated D1-verified repair/spare Telegram notifications with status checks and rate limit', async () => {
    const store = new Map()
    seedSettings(store)
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const repairRows = {
      'rr-pending': { id: 'rr-pending', request_no: 'RR-PEND', machine_mc: 'MC-1', technician_name: 'ช่างก', status: 'PENDING' },
      'rr-approved': { id: 'rr-approved', request_no: 'RR-APP', machine_mc: 'MC-2', technician_name: 'ช่างก', status: 'APPROVED' },
      'rr-done': { id: 'rr-done', request_no: 'RR-DONE', machine_mc: 'MC-3', technician_name: 'ช่างก', status: 'COMPLETED', completed_by: 'ช่างก' },
    }
    const spareRows = {
      'snr-pending': { id: 'snr-pending', request_no: 'SNR-PEND', machine_mc: 'MC-4', technician_name: 'ช่างก', status: 'PENDING' },
      'snr-prepared': { id: 'snr-prepared', request_no: 'SNR-PREP', machine_mc: 'MC-5', technician_name: 'ช่างก', status: 'PREPARED' },
      'snr-done': { id: 'snr-done', request_no: 'SNR-DONE', machine_mc: 'MC-6', technician_name: 'ช่างก', status: 'COMPLETED', acknowledged_at: '2026-12-23T07:00:00Z' },
    }

    const makePublicDb = (rateCount = 1) => ({
      prepare: (sql) => ({
        bind: (...args) => ({
          first: async () => {
            if (sql.includes('FROM rate_limits')) {
              return { count: rateCount, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
            }
            if (sql.includes('INSERT INTO rate_limits')) {
              return { count: rateCount + 1, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
            }
            if (sql.includes('FROM users WHERE id = ?')) return null
            if (sql.includes('SELECT value FROM appconfigs WHERE key = ?')) {
              const value = store.get(args[0])
              return value ? { value } : null
            }
            if (sql.includes('FROM repair_requests')) return repairRows[args[0]] || null
            if (sql.includes('FROM spare_needle_requests')) return spareRows[args[0]] || null
            return null
          },
          run: async () => ({ meta: { changes: 1 } }),
          all: async () => ({ results: [] }),
        }),
      }),
    })

    const postAnon = (body, db = makePublicDb()) =>
      telegramPost({
        request: new Request('https://x.test/api/telegram-notify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
          body: JSON.stringify(body),
        }),
        env: { ...ENV, DB: db },
      })

    // test & crash still require login -> 401
    expect((await postAnon({ kind: 'test', text: 'hi' })).status).toBe(401)
    expect((await postAnon({ kind: 'crash', details: { message: 'boom' } })).status).toBe(401)

    // Missing recordId -> 400; nonexistent -> 404
    expect((await postAnon({ kind: 'supervisor', text: 'spoof' })).status).toBe(400)
    expect((await postAnon({ kind: 'supervisor', recordId: 'rr-404' })).status).toBe(404)

    // Mismatched statuses -> 400
    expect((await postAnon({ kind: 'completed', recordId: 'rr-pending' })).status).toBe(400)
    expect((await postAnon({ kind: 'technician', recordId: 'rr-pending' })).status).toBe(400)
    expect((await postAnon({ kind: 'spare_prepared', recordId: 'snr-pending' })).status).toBe(400)
    expect((await postAnon({ kind: 'spare_received', recordId: 'snr-prepared' })).status).toBe(400)

    // Rate limit exceeded -> 429
    expect((await postAnon({ kind: 'supervisor', recordId: 'rr-pending' }, makePublicDb(999))).status).toBe(429)

    // Valid unauthenticated calls succeed and ignore spoofed text/technicianName
    const cases = [
      { kind: 'supervisor', recordId: 'rr-pending', expectText: 'RR-PEND' },
      { kind: 'technician', recordId: 'rr-approved', expectText: 'RR-APP' },
      { kind: 'completed', recordId: 'rr-done', expectText: 'RR-DONE' },
      { kind: 'spare_requested', recordId: 'snr-pending', expectText: 'SNR-PEND' },
      { kind: 'spare_prepared', recordId: 'snr-prepared', expectText: 'SNR-PREP' },
      { kind: 'spare_received', recordId: 'snr-done', expectText: 'SNR-DONE' },
    ]
    for (const c of cases) {
      const res = await postAnon({
        kind: c.kind,
        recordId: c.recordId,
        technicianName: 'evil-tech',
        text: '<a href="https://evil.example">phish</a>',
      })
      expect(res.status, `anon ${c.kind}`).toBe(200)
      const sent = JSON.parse(fetchMock.mock.calls.at(-1)[1].body)
      expect(sent.text).toContain(c.expectText)
      expect(sent.text).not.toContain('evil.example')
    }
  })

  it('still rejects inactive JWT on repair/spare Telegram notifications with 401', async () => {
    const store = new Map()
    seedSettings(store)
    const inactiveDb = {
      prepare: (sql) => ({
        bind: () => ({
          first: async () => {
            if (sql.includes('FROM users WHERE id = ?')) {
              return { id: 'u-dead', role: 'technician', status: 'inactive', token_version: 0, tokens_revoked_before: 0 }
            }
            return null
          },
          run: async () => ({ meta: { changes: 1 } }),
          all: async () => ({ results: [] }),
        }),
      }),
    }
    const token = await createAuthToken(ENV, { uid: 'u-dead', role: 'technician', ver: 0 })
    const res = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'supervisor', recordId: 'rr-default' }),
      }),
      env: { ...ENV, DB: inactiveDb },
    })
    expect(res.status).toBe(401)
  })
})
