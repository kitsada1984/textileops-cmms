import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  dispatchServerRepairNotification,
  dispatchServerSpareNeedleNotification,
  dispatchServerPMNotification,
} from './line-dispatch.js'

const SUP_A = 'U11111111111111111111111111111111'
const SUP_B = 'U22222222222222222222222222222222'
const KEEPER = 'U33333333333333333333333333333333'

function makeDb({ lineSettings = {}, spareRow = null } = {}) {
  const claims = new Map()
  const db = {
    prepare: (sql) => {
      let args = []
      const stmt = {
        bind: (...a) => {
          args = a
          return stmt
        },
        first: async () => {
          if (sql.includes("key = 'line_settings'")) {
            return lineSettings ? { value: JSON.stringify(lineSettings) } : null
          }
          if (sql.includes('FROM spare_needle_requests')) return spareRow
          if (sql.includes("key = 'technicians'")) return { value: '[]' }
          return null
        },
        all: async () => ({ results: [] }),
        run: async () => {
          if (sql.startsWith('INSERT OR IGNORE INTO appconfigs')) {
            const key = args[1]
            if (claims.has(key)) return { meta: { changes: 0 } }
            claims.set(key, true)
            return { meta: { changes: 1 } }
          }
          if (sql.startsWith('DELETE FROM appconfigs WHERE key = ?')) {
            claims.delete(args[0])
            return { meta: { changes: 1 } }
          }
          if (sql.startsWith('DELETE FROM appconfigs WHERE key LIKE')) {
            return { meta: { changes: 1 } }
          }
          return { meta: { changes: 1 } }
        },
      }
      return stmt
    },
  }
  return { db, claims }
}

const lineOk = () => ({ ok: true, status: 200, text: async () => '{}' })
const lineFail = () => ({ ok: false, status: 500, text: async () => JSON.stringify({ message: 'down' }) })

describe('BUG-026 (C-3): per-target LINE claims retry only failed recipients', () => {
  let fetchMock
  beforeEach(() => {
    fetchMock = vi.fn(async () => lineOk())
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('retries only the failed supervisor on a partial repair completion without duplicating the successful one', async () => {
    const { db, claims } = makeDb({
      lineSettings: {
        channel_access_token: 'tok-1',
        supervisors: [{ user_id: SUP_A }, { user_id: SUP_B }],
      },
    })
    const record = {
      id: 'rr-partial-1',
      status: 'COMPLETED',
      cylinder_serial: 'SER-1',
      machine_mc: 'MC-1',
      problem_description: 'ซ่อมเสร็จ',
      technician_name: 'ช่างเอ',
      updated_at: '2026-12-16T01:00:00.000Z',
    }
    let call = 0
    fetchMock.mockImplementation(async (_url, init) => {
      call += 1
      const to = JSON.parse(init.body).to
      if (call === 2 && to === SUP_B) return lineFail()
      return lineOk()
    })

    const first = await dispatchServerRepairNotification(db, {}, 'complete', record)
    expect(first.ok).toBe(false)
    expect(first.sent.supervisors).toBe(1)
    expect(first.errors.length).toBe(1)

    const second = await dispatchServerRepairNotification(db, {}, 'complete', record)
    expect(second.ok).toBe(true)
    expect(second.already_sent).not.toBe(true)
    expect(second.sent.supervisors).toBe(1)

    const recipients = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).to)
    expect(recipients.filter((to) => to === SUP_A)).toHaveLength(1)
    expect(recipients.filter((to) => to === SUP_B)).toHaveLength(2)

    const third = await dispatchServerRepairNotification(db, {}, 'complete', record)
    expect(third.already_sent).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(3)

    const keys = Array.from(claims.keys())
    expect(keys.some((key) => key.includes(record.id) && key.includes(record.updated_at))).toBe(true)
    expect(keys.every((key) => !key.includes(SUP_A) && !key.includes(SUP_B))).toBe(true)
  })

  it('retries only the failed spare-needle recipient without duplicating successful recipients', async () => {
    const spareRow = {
      id: 'SNR-partial-1',
      request_no: 'SNR-partial-1',
      machine_mc: 'MC-1',
      cylinder_serial: 'SER-1',
      gauge: '28G',
      technician_name: 'ช่างเอ',
      shift: 'กะเช้า',
      tracks_requested: JSON.stringify({ dial: {}, cylinder: { t1: 10 } }),
      issued_items: '[]',
      status: 'COMPLETED',
      acknowledged_at: '2026-12-16T02:00:00.000Z',
      updated_at: '2026-12-16T02:00:00.000Z',
    }
    const { db, claims } = makeDb({
      lineSettings: {
        channel_access_token: 'tok-1',
        supervisors: [{ user_id: SUP_A }],
        needle_keepers: [{ user_id: KEEPER }],
      },
      spareRow,
    })
    let phase = 1
    fetchMock.mockImplementation(async (_url, init) => {
      const to = JSON.parse(init.body).to
      if (phase === 1 && to === KEEPER) return lineFail()
      return lineOk()
    })

    const first = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_received', { id: spareRow.id }, 'https://cmms.example')
    expect(first.ok).toBe(true)
    expect(first.sent).toBe(1)
    expect(first.failed).toBe(1)

    phase = 2
    const second = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_received', { id: spareRow.id }, 'https://cmms.example')
    expect(second.ok).toBe(true)
    expect(second.already_sent).not.toBe(true)
    expect(second.sent).toBe(1)
    expect(second.failed).toBe(0)

    const recipients = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).to)
    expect(recipients.filter((to) => to === SUP_A)).toHaveLength(1)
    expect(recipients.filter((to) => to === KEEPER)).toHaveLength(3)

    const third = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_received', { id: spareRow.id }, 'https://cmms.example')
    expect(third.already_sent).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(Array.from(claims.keys()).every((key) => !key.includes(SUP_A) && !key.includes(KEEPER))).toBe(true)
  })

  it('releases the claim when dispatch throws unexpectedly after claiming', async () => {
    const { db, claims } = makeDb({
      lineSettings: {
        channel_access_token: 'tok-1',
        notify_on_new_request: true,
        technicians: [{ name: 'ช่างหนึ่ง', user_id: SUP_A }],
      },
    })
    const throwingName = {
      toString() {
        throw new Error('unexpected dispatch failure')
      },
    }
    const record = {
      id: 'rr-throw-1',
      status: 'APPROVED',
      repair_type: 'EASY',
      technician_name: throwingName,
      cylinder_serial: 'SER-1',
      machine_mc: 'MC-1',
      problem_description: 'thread broken',
      updated_at: '2026-12-16T03:00:00.000Z',
    }
    await expect(dispatchServerRepairNotification(db, {}, 'new_repair', record)).rejects.toThrow(/unexpected dispatch failure/)
    expect(claims.size).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('releases the PM claim when dispatch throws unexpectedly after claiming', async () => {
    const { db, claims } = makeDb({
      lineSettings: {
        channel_access_token: 'tok-1',
        supervisors: [{ user_id: SUP_A }],
      },
    })
    const pmRecord = {
      id: 'pm-throw-1',
      doc_no: 'CS-1',
      status: 'ผ่าน',
      get mc() {
        throw new Error('unexpected pm failure')
      },
    }
    await expect(dispatchServerPMNotification(db, {}, pmRecord)).rejects.toThrow(/unexpected pm failure/)
    expect(claims.size).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
