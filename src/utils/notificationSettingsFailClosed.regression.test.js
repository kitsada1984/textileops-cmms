import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  selectError: null,
  selectData: null,
}))

vi.mock('../api/dbClient', () => ({
  db: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: mocks.selectData, error: mocks.selectError }),
        }),
      }),
    }),
  },
}))

import {
  loadLineSettingsDB,
  notifyLineNewRepair,
  notifyLineSpareNeedleRequested,
  testLineNotification,
  DEFAULT_LINE_SETTINGS,
} from './line'
import {
  loadTelegramSettingsDB,
  notifySupervisor,
  notifyTechnician,
  notifyCompleted,
  notifySpareNeedleRequested,
  notifySpareNeedlePrepared,
  notifySpareNeedleReceived,
  notifySystemCrash,
} from './telegram'

const snr = {
  id: 'SNR-C5-1',
  request_no: 'SNR-C5-1',
  machine_mc: 'MC-1',
  cylinder_serial: 'SER-1',
  gauge: '28G',
  technician_name: 'ช่างหนึ่ง',
  shift: 'กะเช้า',
  tracks_requested: { dial: {}, cylinder: { t1: 10 } },
  issued_items: [],
  status: 'PENDING',
}

describe('BUG-028 (C-5): remaining callers fail closed on cloud read errors', () => {
  let fetchMock
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    mocks.selectError = null
    mocks.selectData = null
    fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: { message_id: 1 } }),
    }))
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('loader supports explicit unauthenticated-offline fallback while strict mode still rejects 401', async () => {
    localStorage.setItem('line_settings', JSON.stringify({ ...DEFAULT_LINE_SETTINGS, channel_access_token: 'stale-token' }))
    mocks.selectError = { message: 'Unauthorized', status: 401 }
    await expect(loadLineSettingsDB({ throwOnCloudError: true })).rejects.toThrow(/Unauthorized/)
    await expect(
      loadLineSettingsDB({ throwOnCloudError: true, fallbackOnUnauthorized: true })
    ).resolves.toMatchObject({ channel_access_token: 'stale-token' })

    localStorage.setItem('telegram_settings', JSON.stringify({ bot_token: 'stale-bot' }))
    await expect(loadTelegramSettingsDB({ throwOnCloudError: true })).rejects.toThrow(/Unauthorized/)
    await expect(
      loadTelegramSettingsDB({ throwOnCloudError: true, fallbackOnUnauthorized: true })
    ).resolves.toMatchObject({ bot_token: 'stale-bot' })
  })

  it('notifyLineNewRepair fails closed instead of sending with stale local LINE settings', async () => {
    localStorage.setItem('line_settings', JSON.stringify({
      ...DEFAULT_LINE_SETTINGS,
      channel_access_token: 'stale-token',
      supervisors: [{ name: 'หัวหน้า', user_id: 'U99999999999999999999999999999999' }],
      technicians: [{ name: 'ช่างหนึ่ง', user_id: 'U88888888888888888888888888888888' }],
    }))
    mocks.selectError = { message: 'D1 read timeout' }

    const res = await notifyLineNewRepair({
      id: 'rr-c5-1',
      request_no: 'RR-C5-1',
      machine_mc: 'MC-1',
      cylinder_serial: 'SER-1',
      problem_description: 'เข็มหัก',
      repair_type: 'EASY',
      status: 'APPROVED',
      technician_name: 'ช่างหนึ่ง',
    }, null, true)

    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/D1 read timeout/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('notifyLineSpareNeedleRequested fails closed on non-401 cloud errors instead of using stale local settings', async () => {
    localStorage.setItem('line_settings', JSON.stringify({
      ...DEFAULT_LINE_SETTINGS,
      channel_access_token: 'stale-token',
      needle_keeper_user_id: 'U77777777777777777777777777777777',
    }))
    mocks.selectError = { message: 'D1 read timeout' }

    const res = await notifyLineSpareNeedleRequested(snr, null)
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/D1 read timeout/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('testLineNotification rejects on cloud read errors instead of testing with stale local credentials', async () => {
    localStorage.setItem('line_settings', JSON.stringify({
      ...DEFAULT_LINE_SETTINGS,
      channel_access_token: 'stale-token',
      supervisors: [{ name: 'หัวหน้า', user_id: 'U99999999999999999999999999999999' }],
    }))
    mocks.selectError = { message: 'D1 read timeout' }

    await expect(testLineNotification()).rejects.toThrow(/D1 read timeout/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('notifySupervisor rejects on cloud read errors instead of sending with a stale Telegram bot token', async () => {
    localStorage.setItem('telegram_settings', JSON.stringify({
      bot_token: 'stale-bot-token',
      supervisors: [{ name: 'หัวหน้า', chat_id: '111' }],
    }))
    mocks.selectError = { message: 'D1 read timeout' }

    await expect(
      notifySupervisor({
        id: 'rr-c5-2',
        request_no: 'RR-C5-2',
        cylinder_serial: 'SER-1',
        machine_mc: 'MC-1',
        problem_description: 'เข็มหัก',
      }, null, false)
    ).rejects.toThrow(/D1 read timeout/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('notifySystemCrash keeps the documented offline fallback for best-effort crash reporting', async () => {
    localStorage.setItem('telegram_settings', JSON.stringify({
      bot_token: 'crash-bot-token',
      admins: [{ name: 'Admin', chat_id: '777' }],
    }))
    mocks.selectError = { message: 'D1 read timeout' }
    const res = await notifySystemCrash({
      error: new Error('boom'),
      path: '/x',
      version: 'v-test',
      user: { username: 'tester' },
    })
    expect(res.ok).toBe(true)
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('api.telegram.org'))).toBe(true)
  })
})

describe('RK-2 regression: Telegram notifications fail closed on 401 while LINE keeps offline fallback', () => {
  let fetchMock
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    mocks.selectError = null
    mocks.selectData = null
    fetchMock = vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ ok: true, result: { message_id: 1 } }),
    }))
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rejects Telegram notification callers on 401 instead of sending with stale local settings', async () => {
    localStorage.setItem('telegram_settings', JSON.stringify({
      bot_token: 'stale-bot-token',
      admins: [{ name: 'Admin', chat_id: '111' }],
      supervisors: [{ name: 'หัวหน้า', chat_id: '111' }],
      needle_keepers: [{ name: 'สโตร์', chat_id: '222' }],
      technicians: [{ name: 'ช่างหนึ่ง', chat_id: '333' }],
      app_base_url: '',
    }))
    mocks.selectError = { message: 'Unauthorized', status: 401 }

    const request = {
      id: 'rr-rk2-1',
      request_no: 'RR-RK2-1',
      machine_mc: 'MC-1',
      cylinder_serial: 'SER-1',
      problem_description: 'เข็มหัก',
      repair_type: 'EASY',
      status: 'APPROVED',
      technician_name: 'ช่างหนึ่ง',
    }

    await expect(notifySupervisor(request, null, false)).rejects.toThrow(/Unauthorized/)
    await expect(notifyTechnician(request)).rejects.toThrow(/Unauthorized/)
    await expect(notifyCompleted(request)).rejects.toThrow(/Unauthorized/)
    await expect(notifySpareNeedleRequested(snr, null)).rejects.toThrow(/Unauthorized/)
    await expect(notifySpareNeedlePrepared(snr, null)).rejects.toThrow(/Unauthorized/)
    await expect(notifySpareNeedleReceived(snr, null)).rejects.toThrow(/Unauthorized/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('keeps LINE notification offline fallback on 401 per owner policy', async () => {
    localStorage.setItem('line_settings', JSON.stringify({
      ...DEFAULT_LINE_SETTINGS,
      channel_access_token: 'stale-line-token',
      supervisors: [{ name: 'หัวหน้า', user_id: 'U99999999999999999999999999999999' }],
      technicians: [{ name: 'ช่างหนึ่ง', user_id: 'U88888888888888888888888888888888' }],
    }))
    mocks.selectError = { message: 'Unauthorized', status: 401 }

    const res = await notifyLineNewRepair({
      id: 'rr-rk2-line',
      request_no: 'RR-RK2-LINE',
      machine_mc: 'MC-1',
      cylinder_serial: 'SER-1',
      problem_description: 'เข็มหัก',
      repair_type: 'EASY',
      status: 'APPROVED',
      technician_name: 'ช่างหนึ่ง',
    }, null, true)

    expect(res.ok).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith('/api/line-notify', expect.any(Object))
  })
})
