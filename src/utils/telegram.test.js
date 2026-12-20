import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  fetchTelegramContacts,
  loadTelegramSettings,
  saveTelegramSettings,
  getAppBaseUrl,
  encodeRepairProblemDescription,
  normalizeRepairRecord,
  getAdminIds,
  getTechnicianChatId,
  notifySystemCrash,
} from './telegram'

const DEFAULTS = {
  bot_token:   '',
  supervisors: [{ name: 'กฤษดา', chat_id: '6981653027' }],
  technicians: [{ name: 'หนึ่ง',  chat_id: '8207474130' }],
  app_base_url: '',
}

beforeEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

// ─── loadTelegramSettings ─────────────────────────────────────
describe('loadTelegramSettings', () => {
  it('returns defaults when localStorage is empty', () => {
    const cfg = loadTelegramSettings()
    expect(cfg.app_base_url).toBe(DEFAULTS.app_base_url)
    expect(cfg.bot_token).toBe(DEFAULTS.bot_token)
  })

  it('returns fresh object, not same reference as DEFAULTS', () => {
    const cfg = loadTelegramSettings()
    expect(cfg).not.toBe(DEFAULTS)
  })

  it('merges saved settings on top of defaults', () => {
    localStorage.setItem('telegram_settings', JSON.stringify({ app_base_url: 'https://myapp.com' }))
    const cfg = loadTelegramSettings()
    expect(cfg.app_base_url).toBe('https://myapp.com')
    expect(cfg.bot_token).toBe(DEFAULTS.bot_token)
  })

  it('falls back to defaults on invalid JSON', () => {
    localStorage.setItem('telegram_settings', 'INVALID{{{')
    const cfg = loadTelegramSettings()
    expect(cfg.app_base_url).toBe(DEFAULTS.app_base_url)
  })

  it('falls back to defaults when stored value is null', () => {
    localStorage.setItem('telegram_settings', 'null')
    const cfg = loadTelegramSettings()
    expect(cfg.app_base_url).toBe(DEFAULTS.app_base_url)
  })

  it('supervisors array is preserved from saved settings', () => {
    const saved = { supervisors: [{ name: 'Test', chat_id: '123' }] }
    localStorage.setItem('telegram_settings', JSON.stringify(saved))
    const cfg = loadTelegramSettings()
    expect(cfg.supervisors[0].chat_id).toBe('123')
  })
})

// ─── saveTelegramSettings ─────────────────────────────────────
describe('saveTelegramSettings', () => {
  it('persists config to localStorage', () => {
    const cfg = { ...DEFAULTS, app_base_url: 'https://custom.com' }
    saveTelegramSettings(cfg)
    const raw = localStorage.getItem('telegram_settings')
    expect(raw).toBeTruthy()
    expect(JSON.parse(raw).app_base_url).toBe('https://custom.com')
  })

  it('round-trip: save then load returns same data', () => {
    const cfg = { ...DEFAULTS, bot_token: 'NEW_TOKEN' }
    saveTelegramSettings(cfg)
    const loaded = loadTelegramSettings()
    expect(loaded.bot_token).toBe('NEW_TOKEN')
  })
})

// ─── getAppBaseUrl ────────────────────────────────────────────
describe('getAppBaseUrl', () => {
  it('returns saved URL without trailing slash', () => {
    localStorage.setItem('telegram_settings', JSON.stringify({ app_base_url: 'https://example.com/' }))
    expect(getAppBaseUrl()).toBe('https://example.com')
  })

  it('returns URL as-is when no trailing slash', () => {
    localStorage.setItem('telegram_settings', JSON.stringify({ app_base_url: 'https://example.com' }))
    expect(getAppBaseUrl()).toBe('https://example.com')
  })

  it('strips multiple trailing slashes correctly (only last char)', () => {
    localStorage.setItem('telegram_settings', JSON.stringify({ app_base_url: 'https://example.com/' }))
    const url = getAppBaseUrl()
    expect(url.endsWith('/')).toBe(false)
  })

  it('falls back to the current origin when localStorage is empty', () => {
    const url = getAppBaseUrl()
    expect(url).toBe(window.location.origin)
  })

  it('returns window.location.origin fallback when app_base_url is empty string', () => {
    localStorage.setItem('telegram_settings', JSON.stringify({ app_base_url: '' }))
    const url = getAppBaseUrl()
    expect(typeof url).toBe('string')
    expect(url.length).toBeGreaterThan(0)
  })
})

describe('getTechnicianChatId', () => {
  it('A-16: returns null instead of falling back to the first supervisor when technician mapping is missing', () => {
    expect(getTechnicianChatId({
      supervisors: [{ name: 'Boss', chat_id: '699999' }],
      technicians: [],
    }, 'ช่างไม่มีในระบบ')).toBeNull()
  })

  it('B18: returns null when registry has Telegram_ID_Cleared tombstone even if cfg has stale IDs', () => {
    localStorage.setItem('txops_tbl_technicians', JSON.stringify([
      { Name: 'หนึ่ง', Telegram_ID: '', Telegram_ID_Cleared: true },
    ]))
    expect(getTechnicianChatId({
      technicians: [{ name: 'หนึ่ง', chat_id: '8207474130' }],
      technician_chat_id: '9999999999',
    }, 'หนึ่ง')).toBeNull()
  })
})

describe('fetchTelegramContacts', () => {
  it('returns an error when token is missing', async () => {
    const result = await fetchTelegramContacts('')
    expect(result.ok).toBe(false)
  })

  it('maps Telegram updates to unique contact rows', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      json: async () => ({
        ok: true,
        result: [
          {
            message: {
              from: { id: 111, first_name: 'Somchai', last_name: 'Dee', username: 'somchai' },
              chat: { id: 111, type: 'private' },
            },
          },
          {
            message: {
              from: { id: 111, first_name: 'Somchai', last_name: 'Dee', username: 'somchai' },
              chat: { id: 111, type: 'private' },
            },
          },
          {
            message: {
              from: { id: 222, first_name: 'Team' },
              chat: { id: -100222, title: 'Maintenance Team', type: 'supergroup' },
            },
          },
        ],
      }),
    })))

    const result = await fetchTelegramContacts('TOKEN')

    expect(result.ok).toBe(true)
    expect(result.contacts).toHaveLength(2)
    expect(result.contacts[0]).toEqual({
      name: 'Somchai Dee',
      chat_id: '111',
      username: 'somchai',
      type: 'private',
    })
    expect(result.contacts[1].chat_id).toBe('-100222')
  })

  it('passes Telegram API errors through', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      json: async () => ({ ok: false, description: 'Conflict: webhook is active' }),
    })))

    const result = await fetchTelegramContacts('TOKEN')

    expect(result.ok).toBe(false)
    expect(result.error).toContain('webhook')
  })
})

describe('Repair Record Encoding and Normalization with repair_type', () => {
  it('encodes repair_type into problem description metadata', () => {
    const encoded = encodeRepairProblemDescription('เครื่องมีเสียงดัง', {
      Design: 'D-999',
      KI: 12345,
      roll_no: 7,
      priority: 'ด่วน',
      repair_type: 'EASY',
    })

    expect(encoded).toContain('<!--PROD:{"Design":"D-999","KI":12345,"roll_no":7,"priority":"ด่วน","repair_type":"EASY"}-->')
    expect(encoded).toContain('เครื่องมีเสียงดัง')
  })

  it('normalizes repair_type correctly from encoded comment', () => {
    const encoded = encodeRepairProblemDescription('มอเตอร์ร้อน', {
      Design: 'D-888',
      KI: 54321,
      roll_no: 10,
      priority: 'ปกติ',
      repair_type: 'EASY',
    })

    const record = normalizeRepairRecord({
      id: 'test-1',
      problem_description: encoded,
      status: 'APPROVED',
      technician_name: 'ช่างหนึ่ง',
    })

    expect(record.repair_type).toBe('EASY')
    expect(record.Design).toBe('D-888')
    expect(record.KI).toBe(54321)
    expect(record.roll_no).toBe(10)
    expect(record.problem_description).toBe('มอเตอร์ร้อน')
  })

  it('defaults repair_type to COMPLEX when status is PENDING and no explicit type is provided', () => {
    const record = normalizeRepairRecord({
      id: 'test-2',
      problem_description: 'ลูกปืนแตก',
      status: 'PENDING',
    })

    expect(record.repair_type).toBe('COMPLEX')
  })
})

describe('getAdminIds', () => {
  it('returns configured admin chat IDs when present', () => {
    const cfg = { admins: [{ name: 'Admin 1', chat_id: '111' }, { name: 'Admin 2', chat_id: '222' }] }
    expect(getAdminIds(cfg)).toEqual(['111', '222'])
  })

  it('falls back to supervisor IDs when admins is empty or missing', () => {
    const cfg = { supervisors: [{ name: 'Sup', chat_id: '999' }] }
    expect(getAdminIds(cfg)).toEqual(['999'])
  })
})

describe('notifySystemCrash', () => {
  it('dispatches crash alert via Telegram to admin IDs', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({ ok: true, result: { message_id: 123 } }),
    })
    vi.stubGlobal('fetch', fetchMock)

    localStorage.setItem('telegram_settings', JSON.stringify({
      bot_token: 'fake-token-123',
      admins: [{ name: 'Admin Test', chat_id: '777' }],
    }))

    const result = await notifySystemCrash({
      error: new Error('Render failed at MachineTable'),
      path: '/machines',
      version: 'v1.3.150',
      user: { username: 'testuser' },
    })

    expect(result.ok).toBe(true)
    const tgCall = fetchMock.mock.calls.find(c => String(c[0]).includes('api.telegram.org'))
    expect(tgCall).toBeDefined()
    expect(tgCall[0]).toContain('https://api.telegram.org/botfake-token-123/sendMessage')
    const body = JSON.parse(tgCall[1].body)
    expect(body.chat_id).toBe('777')
    expect(body.text).toContain('Render failed at MachineTable')
    expect(body.text).toContain('/machines')
  })
})


