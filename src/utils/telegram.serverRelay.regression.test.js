import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const maybeSingle = vi.fn()

vi.mock('../api/dbClient', () => ({
  db: {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle }),
      }),
    }),
  },
}))

vi.mock('../api/d1Client', () => ({
  getAuthToken: () => 'viewer-token',
}))

import { notifySystemCrash, notifyTechnician, loadTelegramSettingsDB } from './telegram'

describe('A2: non-admin notification uses the server relay without leaking secrets', () => {
  beforeEach(() => {
    localStorage.clear()
    maybeSingle.mockReset()
    vi.unstubAllGlobals()
  })

  afterEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  it('uses /api/telegram-notify when the cloud read is redacted and keeps a cached admin token', async () => {
    localStorage.setItem('telegram_settings', JSON.stringify({
      bot_token: 'cached-admin-token',
      technicians: [{ name: 'ช่างก', chat_id: '222' }],
    }))
    maybeSingle.mockResolvedValue({
      data: {
        value: JSON.stringify({
          technicians: [{ name: 'ช่างก', chat_id: '222' }],
          supervisors: [{ name: 'หัวหน้า', chat_id: '111' }],
          needle_keepers: [],
          admins: [],
        }),
      },
      error: null,
    })
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, sent: 1, failed: 0 }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const cfg = await loadTelegramSettingsDB()
    expect(cfg.bot_token).toBe('')
    expect(JSON.parse(localStorage.getItem('telegram_settings')).bot_token).toBe('cached-admin-token')

    const result = await notifyTechnician({ id: 'r1', request_no: 'REQ-1', technician_name: 'ช่างก' })
    expect(result.ok).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/telegram-notify')
    expect(JSON.parse(options.body)).toMatchObject({ kind: 'technician', technicianName: 'ช่างก' })
    expect(JSON.stringify(JSON.parse(options.body))).not.toContain('cached-admin-token')
  })

  it('relays crash alerts when the bot token is redacted', async () => {
    maybeSingle.mockResolvedValue({
      data: {
        value: JSON.stringify({
          admins: [{ name: 'แอดมิน', chat_id: '444' }],
          supervisors: [{ name: 'หัวหน้า', chat_id: '111' }],
        }),
      },
      error: null,
    })
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, sent: 1, failed: 0 }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await notifySystemCrash({
      error: new Error('A2 crash relay probe'),
      path: '/dashboard',
    })

    expect(result.ok).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/telegram-notify')
    expect(JSON.parse(options.body)).toMatchObject({
      kind: 'crash',
      text: '',
      details: { message: 'A2 crash relay probe', path: '/dashboard' },
    })
    expect(options.headers.Authorization).toBe('Bearer viewer-token')
  })

  it('treats a 2xx response without ok:true as a failure', async () => {
    maybeSingle.mockResolvedValue({
      data: {
        value: JSON.stringify({
          technicians: [{ name: 'ช่างก', chat_id: '222' }],
        }),
      },
      error: null,
    })
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({}),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await notifyTechnician({ id: 'r2', technician_name: 'ช่างก' })

    expect(result.ok).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
