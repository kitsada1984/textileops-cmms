// functions/api/line-dispatch-spare.test.js
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  resolveSpareAppBaseUrl,
  buildServerSpareNeedleRequestFlexMessage,
  buildServerSpareNeedlePreparedFlexMessage,
  buildServerSpareNeedleReceivedFlexMessage,
  dispatchServerSpareNeedleNotification,
} from './line-dispatch.js'
import { onRequestPost as lineNotifyPost } from './line-notify.js'

const ORIGIN = 'https://cmms.example'
const KEEPER = 'U11111111111111111111111111111111'
const SUPERVISOR = 'U22222222222222222222222222222222'
const TECH = 'U33333333333333333333333333333333'

const snrRow = {
  id: 'SNR-261129-4321',
  request_no: 'SNR-261129-4321',
  machine_mc: 'SA-306W',
  cylinder_serial: '11574',
  gauge: '28',
  technician_name: 'ช่างหนึ่ง',
  shift: 'กะเช้า',
  tracks_requested: JSON.stringify({ dial: { t1: 0, t2: 0, singker: 0 }, cylinder: { t1: 0, t2: 0, t3: 50, t4: 0 } }),
  request_comment: '',
  status: 'PENDING',
  issued_items: '[]',
  created_at: '2026-11-29T03:00:00.000Z',
}

function mockSpareDb({ lineSettings = null, request = null, technicians = [] } = {}) {
  return {
    prepare: (sql) => {
      const stmt = {
        bind: () => stmt,
        first: async () => {
          if (sql.includes("key = 'line_settings'")) {
            return lineSettings ? { value: JSON.stringify(lineSettings) } : null
          }
          if (sql.includes('FROM spare_needle_requests')) return request
          if (sql.includes("key = 'technicians'")) return { value: JSON.stringify(technicians) }
          return null
        },
        all: async () => ({ results: [] }),
        run: async () => ({ meta: { changes: 1 } }),
      }
      return stmt
    },
  }
}

const lineOk = () => ({ ok: true, status: 200, text: async () => '{}' })
const linePushes = (mockFetch) =>
  mockFetch.mock.calls
    .filter(([url]) => String(url).includes('api.line.me'))
    .map(([, init]) => JSON.parse(init.body))

describe('spare needle base URL and cards', () => {
  it('uses the configured app URL, ignores the legacy host, and falls back to the request origin', () => {
    expect(resolveSpareAppBaseUrl('https://cmms.example/', ORIGIN)).toBe('https://cmms.example')
    expect(resolveSpareAppBaseUrl('https://textileops-cmms.vercel.app', ORIGIN)).toBe(ORIGIN)
    expect(resolveSpareAppBaseUrl('', ORIGIN)).toBe(ORIGIN)
  })

  it('deep-links each card to its workflow step with openExternalBrowser=1', () => {
    const request = buildServerSpareNeedleRequestFlexMessage(snrRow, ORIGIN)
    expect(request.altText).toContain('SA-306W')
    expect(request.contents.footer.contents[0].action.uri).toBe(
      `${ORIGIN}/repair/11574?needle_req=SNR-261129-4321&step=prepare&openExternalBrowser=1`
    )

    const prepared = buildServerSpareNeedlePreparedFlexMessage({ ...snrRow, status: 'PREPARED' }, ORIGIN)
    expect(prepared.contents.footer.contents[0].action.uri).toBe(
      `${ORIGIN}/repair/11574?needle_req=SNR-261129-4321&step=ack&openExternalBrowser=1`
    )

    const received = buildServerSpareNeedleReceivedFlexMessage(
      { ...snrRow, status: 'COMPLETED', acknowledged_at: '2026-11-29T04:00:00.000Z' },
      ORIGIN
    )
    expect(received.contents.footer.contents[0].action.uri).toBe(
      `${ORIGIN}/repair/11574?needle_req=SNR-261129-4321&step=view&openExternalBrowser=1`
    )
  })

  it('reads track quantities and issued needles from the stored JSON columns', () => {
    const request = buildServerSpareNeedleRequestFlexMessage(snrRow, ORIGIN)
    expect(JSON.stringify(request)).toContain('Cylinder Track 3: 50 เล่ม')

    const prepared = buildServerSpareNeedlePreparedFlexMessage(
      {
        ...snrRow,
        status: 'PREPARED',
        issuer_name: 'สโตร์A',
        issued_items: JSON.stringify([{ needleModel: 'VO-LS-LC', quantity: 50, grade: 'เกรด B' }]),
      },
      ORIGIN
    )
    expect(JSON.stringify(prepared)).toContain('VO-LS-LC × 50 ตัว (เกรด B)')
  })
})

describe('dispatchServerSpareNeedleNotification', () => {
  let mockFetch

  beforeEach(() => {
    mockFetch = vi.fn().mockResolvedValue(lineOk())
    globalThis.fetch = mockFetch
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('pushes a new requisition card only to needle keepers, using the token from line_settings', async () => {
    const db = mockSpareDb({
      lineSettings: {
        channel_access_token: 'tok-1',
        supervisors: [{ user_id: SUPERVISOR }],
        needle_keepers: [{ user_id: KEEPER }],
      },
      request: snrRow,
    })
    const res = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_new', { id: snrRow.id }, ORIGIN)

    expect(res.ok).toBe(true)
    expect(res.sent).toBe(1)
    const sent = linePushes(mockFetch)
    expect(sent).toHaveLength(1)
    expect(sent[0].to).toBe(KEEPER)
    expect(sent[0].messages[0].type).toBe('flex')
    expect(mockFetch.mock.calls[0][1].headers.Authorization).toBe('Bearer tok-1')
  })

  it('falls back to supervisors when no needle keeper is configured', async () => {
    const db = mockSpareDb({
      lineSettings: { channel_access_token: 'tok-1', supervisors: [{ user_id: SUPERVISOR }] },
      request: snrRow,
    })
    await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_new', { id: snrRow.id }, ORIGIN)
    expect(linePushes(mockFetch).map((p) => p.to)).toEqual([SUPERVISOR])
  })

  it('pushes the prepared card to the technician, supervisor and keepers', async () => {
    const db = mockSpareDb({
      lineSettings: {
        channel_access_token: 'tok-1',
        supervisors: [{ user_id: SUPERVISOR }],
        needle_keepers: [{ user_id: KEEPER }],
        technicians: [{ name: 'ช่างหนึ่ง', user_id: TECH }],
      },
      request: { ...snrRow, status: 'PREPARED' },
    })
    const res = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_prepared', { id: snrRow.id }, ORIGIN)

    expect(res.ok).toBe(true)
    expect(linePushes(mockFetch).map((p) => p.to).sort()).toEqual([KEEPER, SUPERVISOR, TECH].sort())
  })

  it('pushes the received card to supervisors and keepers once the request is COMPLETED', async () => {
    const db = mockSpareDb({
      lineSettings: {
        channel_access_token: 'tok-1',
        supervisors: [{ user_id: SUPERVISOR }],
        needle_keepers: [{ user_id: KEEPER }],
      },
      request: { ...snrRow, status: 'COMPLETED', acknowledged_at: '2026-11-29T04:00:00.000Z' },
    })
    const res = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_received', { id: snrRow.id }, ORIGIN)

    expect(res.ok).toBe(true)
    expect(linePushes(mockFetch).map((p) => p.to).sort()).toEqual([KEEPER, SUPERVISOR].sort())
  })

  it('refuses prepared or received events whose stored request has not reached that status', async () => {
    const db = mockSpareDb({ lineSettings: { channel_access_token: 'tok-1' }, request: snrRow })
    const res = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_prepared', { id: snrRow.id }, ORIGIN)

    expect(res).toMatchObject({ ok: false, status: 409 })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('returns 404 for an unknown request id and sends nothing', async () => {
    const db = mockSpareDb({ lineSettings: { channel_access_token: 'tok-1' }, request: null })
    const res = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_new', { id: 'SNR-000000-0000' }, ORIGIN)

    expect(res).toMatchObject({ ok: false, status: 404 })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('reports push failures as counts without echoing recipient LINE ids to the anonymous caller', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500, text: async () => JSON.stringify({ message: 'down' }) })
    const db = mockSpareDb({
      lineSettings: { channel_access_token: 'tok-1', needle_keepers: [{ user_id: KEEPER }] },
      request: snrRow,
    })
    const res = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_new', { id: snrRow.id }, ORIGIN)

    expect(res).toMatchObject({ ok: false, sent: 0, failed: 1 })
    expect(JSON.stringify(res)).not.toContain(KEEPER)
  })

  it('does nothing when LINE is disabled in settings', async () => {
    const db = mockSpareDb({
      lineSettings: { is_enabled: false, channel_access_token: 'tok-1' },
      request: snrRow,
    })
    const res = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_new', { id: snrRow.id }, ORIGIN)

    expect(res).toMatchObject({ ok: false, skipped: true })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('sends through LINE Notify when the server holds only a notify token', async () => {
    const db = mockSpareDb({ lineSettings: { notify_token: 'notify-tok' }, request: snrRow })
    const res = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_new', { id: snrRow.id }, ORIGIN)

    expect(res.ok).toBe(true)
    const notifyCall = mockFetch.mock.calls.find(([url]) => String(url).includes('notify-api.line.me'))
    expect(notifyCall[1].headers.Authorization).toBe('Bearer notify-tok')
    expect(notifyCall[1].body).toContain('message=')
  })

  it('retries a rejected flex card as plain text for the same recipient', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 400, text: async () => JSON.stringify({ message: 'bad flex' }) })
    const db = mockSpareDb({
      lineSettings: { channel_access_token: 'tok-1', needle_keepers: [{ user_id: KEEPER }] },
      request: snrRow,
    })
    const res = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_new', { id: snrRow.id }, ORIGIN)

    expect(res.ok).toBe(true)
    const sent = linePushes(mockFetch)
    expect(sent).toHaveLength(2)
    expect(sent[0].messages[0].type).toBe('flex')
    expect(sent[1].messages[0].type).toBe('text')
    expect(sent[1].messages[0].text).toContain('ขอเบิกเข็ม Spare')
  })
})

describe('/api/line-notify spare needle routing', () => {
  it('allows unauthenticated D1-verified spare_needle_prepared only when the DB row exists (404 when missing)', async () => {
    const mockFetch = vi.fn()
    globalThis.fetch = mockFetch
    const request = new Request(`${ORIGIN}/api/line-notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'spare_needle_prepared', request: { id: 'SNR-000000-0000' } }),
    })
    const res = await lineNotifyPost({
      request,
      env: { DB: mockSpareDb({ lineSettings: { channel_access_token: 'tok-1' }, request: null }) },
    })

    expect(res.status).toBe(404)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('answers 200 when an unauthenticated spare_needle_prepared matches a PREPARED DB row', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(lineOk())
    const request = new Request(`${ORIGIN}/api/line-notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'spare_needle_prepared', request: { id: snrRow.id } }),
    })
    const res = await lineNotifyPost({
      request,
      env: {
        DB: mockSpareDb({
          lineSettings: {
            channel_access_token: 'tok-1',
            supervisors: [{ user_id: SUPERVISOR }],
            needle_keepers: [{ user_id: KEEPER }],
          },
          request: { ...snrRow, status: 'PREPARED' },
        }),
      },
    })

    expect(res.status).toBe(200)
    expect((await res.json()).ok).toBe(true)
  })

  it('answers 200 when a relayed new requisition is dispatched', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(lineOk())
    const request = new Request(`${ORIGIN}/api/line-notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'spare_needle_new', request: { id: snrRow.id } }),
    })
    const res = await lineNotifyPost({
      request,
      env: {
        DB: mockSpareDb({
          lineSettings: { channel_access_token: 'tok-1', needle_keepers: [{ user_id: KEEPER }] },
          request: snrRow,
        }),
      },
    })

    expect(res.status).toBe(200)
    expect((await res.json()).ok).toBe(true)
  })
})
