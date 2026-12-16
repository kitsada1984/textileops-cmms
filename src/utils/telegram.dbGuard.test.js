import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  liveRow: null,
  insertCalls: [],
  upsertCalls: [],
  updateCalls: [],
  onInsert: null,
  upsertError: null,
  selectError: null,
}))

vi.mock('../api/dbClient', () => ({
  db: {
    from: vi.fn(() => {
      const builder = {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn(async () => ({ data: mocks.liveRow, error: mocks.selectError })),
          })),
        })),
        update: vi.fn((payload) => {
          const call = { payload, filters: [] }
          mocks.updateCalls.push(call)
          const updateBuilder = {
            eq: vi.fn((col, val) => {
              call.filters.push({ op: 'eq', col, val })
              return updateBuilder
            }),
            is: vi.fn((col, val) => {
              call.filters.push({ op: 'is', col, val })
              return updateBuilder
            }),
            select: vi.fn(async () => {
              mocks.liveRow = { key: 'telegram_settings', ...call.payload }
              return { data: [{ key: 'telegram_settings', ...call.payload }], error: null }
            }),
          }
          return updateBuilder
        }),
        insert: vi.fn(async (payload) => {
          mocks.insertCalls.push(payload)
          if (mocks.onInsert) {
            const res = await mocks.onInsert(payload)
            if (res) return res
          }
          mocks.liveRow = { key: 'telegram_settings', ...payload }
          return { data: null, error: null }
        }),
        upsert: vi.fn(async (payload) => {
          mocks.upsertCalls.push(payload)
          if (mocks.upsertError) return { error: mocks.upsertError }
          mocks.liveRow = payload
          return { error: null }
        }),
      }
      return builder
    }),
  },
}))

import { saveTelegramSettingsDB, loadTelegramSettings, loadTelegramSettingsDB } from './telegram'

describe('saveTelegramSettingsDB atomicity guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    mocks.liveRow = null
    mocks.insertCalls = []
    mocks.upsertCalls = []
    mocks.updateCalls = []
    mocks.onInsert = null
    mocks.upsertError = null
    mocks.selectError = null
  })

  it('does not poison localStorage when DB upsert returns an error', async () => {
    localStorage.setItem('telegram_settings', JSON.stringify({ bot_token: 'old-good-token' }))
    mocks.onInsert = async () => ({ error: { message: 'Permission denied' } })

    await expect(saveTelegramSettingsDB({ bot_token: 'bad-new-token' })).rejects.toThrow('Permission denied')

    expect(JSON.parse(localStorage.getItem('telegram_settings')).bot_token).toBe('old-good-token')
  })

  it('writes localStorage only after DB upsert succeeds', async () => {
    await saveTelegramSettingsDB({ bot_token: 'fresh-saved-token' })

    expect(JSON.parse(localStorage.getItem('telegram_settings')).bot_token).toBe('fresh-saved-token')
  })

  it('updates an existing row with an updated_at CAS guard instead of a blind upsert', async () => {
    mocks.liveRow = {
      key: 'telegram_settings',
      value: JSON.stringify({ bot_token: 'old-token', technicians: [{ name: 'A', chat_id: '1' }] }),
      updated_at: 'TG-V1',
    }

    await saveTelegramSettingsDB({ bot_token: 'new-token', technicians: [{ name: 'A', chat_id: '1' }] })

    expect(mocks.upsertCalls).toHaveLength(0)
    expect(mocks.updateCalls).toHaveLength(1)
    expect(mocks.updateCalls[0].filters).toContainEqual({ op: 'eq', col: 'updated_at', val: 'TG-V1' })
    expect(JSON.parse(mocks.updateCalls[0].payload.value).bot_token).toBe('new-token')
  })

  it('uses guarded insert when row is absent instead of blind upsert (B-01)', async () => {
    await saveTelegramSettingsDB({ bot_token: 'fresh-token' })
    expect(mocks.insertCalls).toHaveLength(1)
    expect(mocks.upsertCalls).toHaveLength(0)
  })

  it('merges concurrent admin additions without dropping them (B-04)', async () => {
    localStorage.setItem('telegram_settings', JSON.stringify({
      admins: [{ name: 'A', chat_id: '1' }],
      technicians: [],
    }))
    mocks.liveRow = {
      key: 'telegram_settings',
      value: JSON.stringify({
        admins: [{ name: 'A', chat_id: '1' }, { name: 'B', chat_id: '2' }],
        technicians: [],
      }),
      updated_at: 'TG-V1',
    }
    await saveTelegramSettingsDB({
      admins: [{ name: 'A', chat_id: '1' }, { name: 'C', chat_id: '3' }],
      technicians: [],
    })
    const saved = JSON.parse(mocks.updateCalls[0].payload.value)
    expect(saved.admins.map((a) => a.name)).toEqual(['A', 'B', 'C'])
  })

  it('persists deletion of a technician instead of keeping it from live (A-19)', async () => {
    localStorage.setItem('telegram_settings', JSON.stringify({
      technicians: [{ name: 'A', chat_id: '1' }, { name: 'B', chat_id: '2' }],
    }))
    mocks.liveRow = {
      key: 'telegram_settings',
      value: JSON.stringify({
        technicians: [{ name: 'A', chat_id: '1' }, { name: 'B', chat_id: '2' }],
      }),
      updated_at: 'TG-V1',
    }
    await saveTelegramSettingsDB({ technicians: [{ name: 'A', chat_id: '1' }] })
    const saved = JSON.parse(mocks.updateCalls[0].payload.value)
    expect(saved.technicians.map((t) => t.name)).toEqual(['A'])
  })

  it('C-5: strict DB load rejects on a cloud read error instead of silently using stale local settings', async () => {
    localStorage.setItem('telegram_settings', JSON.stringify({ bot_token: 'stale-local-bot' }))
    mocks.selectError = { message: 'D1 read timeout' }
    await expect(loadTelegramSettingsDB()).resolves.toMatchObject({ bot_token: 'stale-local-bot' })
    await expect(loadTelegramSettingsDB({ throwOnCloudError: true })).rejects.toThrow(/D1 read timeout/)
  })

  it('C-4: a read-only getter after another tab saves does not reset the baseline', async () => {
    localStorage.setItem('telegram_settings', JSON.stringify({
      bot_token: 'old-token',
      admins: [{ name: 'A', chat_id: '1' }],
      technicians: [{ name: 'T1', chat_id: '2' }],
    }))
    const baseline = loadTelegramSettings()
    localStorage.setItem('telegram_settings', JSON.stringify({
      bot_token: 'other-tab-token',
      admins: [{ name: 'A', chat_id: '1' }],
      technicians: [{ name: 'T1', chat_id: '2' }],
    }))
    // Getter call (without saving) must not move the baseline.
    loadTelegramSettings()
    mocks.liveRow = {
      key: 'telegram_settings',
      value: JSON.stringify({
        bot_token: 'other-tab-token',
        admins: [{ name: 'A', chat_id: '1' }],
        technicians: [{ name: 'T1', chat_id: '2' }],
      }),
      updated_at: 'TG-V1',
    }
    await saveTelegramSettingsDB({ ...baseline, admins: [{ name: 'A', chat_id: '1' }] })
    const saved = JSON.parse(mocks.updateCalls[0].payload.value)
    expect(saved.bot_token).toBe('other-tab-token')
    expect(saved.admins).toEqual([{ name: 'A', chat_id: '1' }])
  })

  it('B-1/B-2: preserves admins when a legacy live row has no admins field and uses the load-time baseline', async () => {
    localStorage.setItem('telegram_settings', JSON.stringify({
      bot_token: 'old-token',
      supervisors: [{ name: 'S1', chat_id: '1' }],
      technicians: [{ name: 'T1', chat_id: '2' }],
    }))
    const baseline = loadTelegramSettings()
    expect(baseline.admins).toEqual([{ name: 'S1', chat_id: '1' }])

    mocks.liveRow = {
      key: 'telegram_settings',
      value: JSON.stringify({
        bot_token: 'old-token',
        supervisors: [{ name: 'S1', chat_id: '1' }],
        technicians: [{ name: 'T1', chat_id: '2' }],
      }),
      updated_at: 'TG-V1',
    }

    await saveTelegramSettingsDB({ ...baseline, bot_token: 'new-token' })

    const saved = JSON.parse(mocks.updateCalls[0].payload.value)
    expect(saved.admins).toEqual([{ name: 'S1', chat_id: '1' }])
    expect(saved.bot_token).toBe('new-token')
  })

  it('B-1: keeps concurrent roster/scalar changes from another tab using the load-time baseline', async () => {
    localStorage.setItem('telegram_settings', JSON.stringify({
      bot_token: 'old-token',
      admins: [{ name: 'A', chat_id: '1' }],
      technicians: [{ name: 'T1', chat_id: '2' }],
    }))
    const baseline = loadTelegramSettings()

    localStorage.setItem('telegram_settings', JSON.stringify({
      bot_token: 'other-tab-token',
      admins: [{ name: 'A', chat_id: '1' }, { name: 'B', chat_id: '3' }],
      technicians: [{ name: 'T1', chat_id: '2' }],
    }))
    mocks.liveRow = {
      key: 'telegram_settings',
      value: JSON.stringify({
        bot_token: 'other-tab-token',
        admins: [{ name: 'A', chat_id: '1' }, { name: 'B', chat_id: '3' }],
        technicians: [{ name: 'T1', chat_id: '2' }],
      }),
      updated_at: 'TG-V1',
    }

    await saveTelegramSettingsDB({ ...baseline, app_base_url: 'https://example.test' })

    const saved = JSON.parse(mocks.updateCalls[0].payload.value)
    expect(saved.admins.map((a) => a.name)).toEqual(['A', 'B'])
    expect(saved.bot_token).toBe('other-tab-token')
    expect(saved.app_base_url).toBe('https://example.test')
  })

})
