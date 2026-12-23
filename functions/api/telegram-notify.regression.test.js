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
        body: JSON.stringify({ kind: 'technician', technicianName: 'ช่างก', text: '<b>hello</b>' }),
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
    expect(JSON.parse(options.body)).toMatchObject({ chat_id: '222', text: '<b>hello</b>' })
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
        body: JSON.stringify({ kind: 'technician', text: 'hi' }),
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
        body: JSON.stringify({ kind: 'technician', technicianName: 'ช่างก', text: '<b>hello</b>' }),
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
        body: JSON.stringify({ kind: 'technician', technicianName: 'ช่างก', text: '<b>hello</b>' }),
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
        body: JSON.stringify({ kind: 'technician', technicianName: 'ช่างก', text: '<b>hello</b>' }),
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
        body: JSON.stringify({ kind: 'supervisor', text: 'ok' }),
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
        body: JSON.stringify({ kind: 'supervisor', text: 'nope' }),
      }),
      env: { ...ENV, DB: needleDb },
    })
    expect(needleSupRes.status).toBe(403)
    const needleSpareRes = await telegramPost({
      request: new Request('https://x.test/api/telegram-notify', {
        method: 'POST',
        headers: woHeaders,
        body: JSON.stringify({ kind: 'spare_requested', text: 'ok spare' }),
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
})
