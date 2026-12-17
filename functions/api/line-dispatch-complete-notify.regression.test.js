import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { dispatchServerRepairNotification } from './line-dispatch.js'

function makeDb({ lineSettings = {} } = {}) {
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

const COMPLETE_RECORD = {
  id: 'rr-a26-complete',
  request_no: 'RR202612-1600',
  status: 'COMPLETED',
  cylinder_serial: 'SER-A26',
  machine_mc: 'MC-A26',
  problem_description: 'ซ่อมเสร็จ',
  completed_by: 'ช่างเอ',
  updated_at: '2026-12-16T03:00:00.000Z',
}

describe('A-26 LINE Notify complete error reporting', () => {
  let fetchMock
  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('A-26 regression: LINE Notify complete non-2xx reports error instead of skipped success', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 429, text: async () => '{}' })
    const { db, claims } = makeDb({
      lineSettings: { notify_token: 'tok-notify', is_enabled: true, notify_on_complete: true },
    })

    const res = await dispatchServerRepairNotification(db, {}, 'complete', COMPLETE_RECORD)

    expect(res.ok).toBe(false)
    expect(res.skipped).not.toBe(true)
    expect(res.errors).toEqual([{ target: 'notify', error: 'LINE Notify HTTP 429' }])
    expect(claims.size).toBe(0)

    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, text: async () => '{}' })
    const retry = await dispatchServerRepairNotification(db, {}, 'complete', COMPLETE_RECORD)
    expect(retry.ok).toBe(true)
    expect(retry.already_sent).not.toBe(true)
    expect(retry.sent.supervisors).toBe(1)
  })

  it('A-26 characterization: LINE Notify complete 2xx reports success as before', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '{}' })
    const { db } = makeDb({
      lineSettings: { notify_token: 'tok-notify', is_enabled: true, notify_on_complete: true },
    })

    const res = await dispatchServerRepairNotification(db, {}, 'complete', COMPLETE_RECORD)

    expect(res.ok).toBe(true)
    expect(res.sent.supervisors).toBe(1)
    expect(res.errors).toEqual([])
  })
})
