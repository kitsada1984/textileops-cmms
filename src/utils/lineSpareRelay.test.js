import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  saveLineSettings,
  DEFAULT_LINE_SETTINGS,
  notifyLineSpareNeedleRequested,
  notifyLineSpareNeedlePrepared,
  notifyLineSpareNeedleReceived,
  notifyLineTechnician,
  notifyLineCompleted,
} from './line'

const snr = {
  id: 'SNR-261129-4321',
  request_no: 'SNR-261129-4321',
  machine_mc: 'SA-306W',
  cylinder_serial: '11574',
  gauge: '28',
  technician_name: 'ช่างหนึ่ง',
  shift: 'กะเช้า',
  tracks_requested: { dial: { t1: 0, t2: 0, singker: 0 }, cylinder: { t1: 0, t2: 0, t3: 50, t4: 0 } },
  status: 'PREPARED',
  issued_items: [],
  acknowledged_at: '2026-11-29T04:00:00.000Z',
}

const originalFetch = globalThis.fetch

function mockNetwork() {
  const fetchMock = vi.fn(async (url) => {
    if (String(url).includes('/api/d1/query')) {
      return {
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        json: async () => ({ error: 'Unauthorized: missing or invalid token' }),
      }
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  })
  globalThis.fetch = fetchMock
  return fetchMock
}

const relayBodies = (fetchMock) =>
  fetchMock.mock.calls
    .filter(([url]) => String(url).includes('/api/line-notify'))
    .map(([, init]) => JSON.parse(init.body))

describe('spare needle LINE relay', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('relays the new requisition by id when the device holds no LINE token', async () => {
    saveLineSettings({ ...DEFAULT_LINE_SETTINGS, channel_access_token: '', notify_token: '', needle_keeper_notify_token: '' })
    const fetchMock = mockNetwork()

    await notifyLineSpareNeedleRequested(snr, null)

    expect(relayBodies(fetchMock)).toEqual([{ type: 'spare_needle_new', request: { id: snr.id } }])
  })

  it('relays the prepared and received events by id when the device holds no LINE token', async () => {
    saveLineSettings({ ...DEFAULT_LINE_SETTINGS, channel_access_token: '', notify_token: '', needle_keeper_notify_token: '' })
    const fetchMock = mockNetwork()

    await notifyLineSpareNeedlePrepared(snr, null)
    await notifyLineSpareNeedleReceived(snr, null)

    expect(relayBodies(fetchMock)).toEqual([
      { type: 'spare_needle_prepared', request: { id: snr.id } },
      { type: 'spare_needle_received', request: { id: snr.id } },
    ])
  })

  it('keeps the direct LINE push, with no relay, for devices that hold a token', async () => {
    saveLineSettings({
      ...DEFAULT_LINE_SETTINGS,
      channel_access_token: 'tok-admin',
      needle_keeper_user_id: 'U11111111111111111111111111111111',
      notify_token: '',
      needle_keeper_notify_token: '',
    })
    const fetchMock = mockNetwork()

    await notifyLineSpareNeedleRequested(snr, null)

    const bodies = relayBodies(fetchMock)
    expect(bodies.some((b) => String(b.type).startsWith('spare_needle_'))).toBe(false)
    expect(bodies[0].type).toBe('flex')
    expect(bodies[0].token).toBe('tok-admin')
    expect(bodies[0].targetId).toBe('U11111111111111111111111111111111')
  })

  it('falls back to spare_needle_new server relay when stale localStorage token gets 401', async () => {
    saveLineSettings({
      ...DEFAULT_LINE_SETTINGS,
      channel_access_token: 'stale-admin-tok',
      needle_keeper_user_id: 'U11111111111111111111111111111111',
      notify_token: '',
      needle_keeper_notify_token: '',
    })
    const fetchMock = vi.fn(async (url, init) => {
      if (String(url).includes('/api/d1/query')) {
        return { ok: false, status: 401, json: async () => ({ error: 'Unauthorized' }) }
      }
      const body = JSON.parse(init.body)
      if (body.type === 'flex' || body.type === 'text') {
        return { ok: false, status: 401, json: async () => ({ ok: false, error: 'Unauthorized' }) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })
    globalThis.fetch = fetchMock

    const res = await notifyLineSpareNeedleRequested(snr, null)
    expect(res.ok).toBe(true)
    expect(relayBodies(fetchMock)).toContainEqual({ type: 'spare_needle_new', request: { id: snr.id } })
  })

  it('falls back to server event relay when cached token gets 403/401 on prepared, received, approve, and complete', async () => {
    saveLineSettings({
      ...DEFAULT_LINE_SETTINGS,
      channel_access_token: 'stale-admin-tok',
      supervisors: [{ name: 'หัวหน้า', user_id: 'U22222222222222222222222222222222' }],
      technicians: [{ name: 'ช่างหนึ่ง', user_id: 'U11111111111111111111111111111111' }],
      needle_keeper_user_id: 'U33333333333333333333333333333333',
      notify_token: '',
      needle_keeper_notify_token: '',
      notify_on_approve: true,
      notify_on_complete: true,
    })
    const fetchMock = vi.fn(async (url, init) => {
      if (String(url).includes('/api/d1/query')) {
        return { ok: false, status: 401, json: async () => ({ error: 'Unauthorized' }) }
      }
      const body = JSON.parse(init.body)
      if (body.type === 'flex' || body.type === 'text') {
        return { ok: false, status: 403, json: async () => ({ ok: false, error: 'Forbidden' }) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })
    globalThis.fetch = fetchMock

    const repairReq = { id: 'rr-1', cylinder_serial: '11574', machine_mc: 'SA-306W', technician_name: 'ช่างหนึ่ง', status: 'APPROVED' }
    expect((await notifyLineSpareNeedleRequested(snr, null)).ok).toBe(true)
    expect((await notifyLineSpareNeedlePrepared(snr, null)).ok).toBe(true)
    expect((await notifyLineSpareNeedleReceived(snr, null)).ok).toBe(true)
    expect((await notifyLineTechnician(repairReq)).ok).toBe(true)
    expect((await notifyLineCompleted({ ...repairReq, status: 'COMPLETED' })).ok).toBe(true)

    const types = relayBodies(fetchMock).map((b) => b.type)
    expect(types).toContain('spare_needle_new')
    expect(types).toContain('spare_needle_prepared')
    expect(types).toContain('spare_needle_received')
    expect(types).toContain('repair_approve')
    expect(types).toContain('repair_complete')
  })

  it('A-15: does not duplicate OA and LINE Notify messages when both tokens are configured', async () => {
    saveLineSettings({
      ...DEFAULT_LINE_SETTINGS,
      channel_access_token: 'tok-oa',
      needle_keeper_user_id: 'U11111111111111111111111111111111',
      notify_token: 'tok-notify',
      needle_keeper_notify_token: 'tok-notify-keeper',
    })
    const fetchMock = mockNetwork()
    await notifyLineSpareNeedleRequested(snr, null)
    const bodies = relayBodies(fetchMock)
    expect(bodies.some((b) => b.type === 'notify')).toBe(false)
  })

  it('A-15: reports failure when only LINE Notify is configured and delivery fails', async () => {
    saveLineSettings({
      ...DEFAULT_LINE_SETTINGS,
      channel_access_token: '',
      needle_keeper_user_id: '',
      notify_token: 'tok-bad',
      needle_keeper_notify_token: '',
    })
    const fetchMock = vi.fn(async (url, init) => {
      if (String(url).includes('/api/d1/query')) {
        return { ok: false, status: 401, json: async () => ({ error: 'Unauthorized' }) }
      }
      const body = JSON.parse(init.body)
      if (body.type === 'notify') {
        return { ok: false, status: 401, json: async () => ({ ok: false, error: 'LINE Notify rejected' }) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })
    globalThis.fetch = fetchMock
    const res = await notifyLineSpareNeedleRequested(snr, null)
    expect(res.ok).toBe(false)
  })

  it('B-3: falls back to LINE Notify when OA push fails with a non-401 error', async () => {
    saveLineSettings({
      ...DEFAULT_LINE_SETTINGS,
      channel_access_token: 'tok-oa',
      needle_keeper_user_id: 'U11111111111111111111111111111111',
      notify_token: '',
      needle_keeper_notify_token: 'tok-notify-keeper',
    })
    const fetchMock = vi.fn(async (url, init) => {
      if (String(url).includes('/api/d1/query')) {
        return { ok: false, status: 401, json: async () => ({ error: 'Unauthorized' }) }
      }
      const body = JSON.parse(init.body)
      if (body.type === 'flex' || body.type === 'text') {
        return { ok: false, status: 500, json: async () => ({ ok: false, error: 'OA down' }) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })
    globalThis.fetch = fetchMock

    const res = await notifyLineSpareNeedleRequested(snr, null)
    expect(res.ok).toBe(true)
    expect(relayBodies(fetchMock)).toContainEqual(expect.objectContaining({
      type: 'notify',
      notifyToken: 'tok-notify-keeper',
    }))
  })
})
