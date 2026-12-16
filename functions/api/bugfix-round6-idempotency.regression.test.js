import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { onRequestPost } from './line-notify.js'

function makeRequest(body) {
  return new Request('https://test/api/line-notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
    body: JSON.stringify(body),
  })
}

function makeDedupeDb({ repairRow, spareRow, settings }) {
  const claimed = new Set()
  const db = {
    prepare: (sql) => {
      let boundArgs = []
      const stmt = {
        bind: (...args) => {
          boundArgs = args
          return stmt
        },
        first: async () => {
          if (sql.includes("SELECT value FROM appconfigs WHERE key = 'line_settings'")) {
            return { value: JSON.stringify(settings) }
          }
          if (sql.includes('FROM "repair_requests"')) return repairRow
          if (sql.includes('FROM spare_needle_requests')) return spareRow
          if (sql.includes('FROM rate_limits')) return null
          if (sql.includes('FROM cylinders')) return null
          return null
        },
        run: async () => ({}),
        all: async () => ({ results: [] }),
      }
      if (sql.startsWith('INSERT OR IGNORE INTO appconfigs')) {
        stmt.run = async () => {
          const key = boundArgs[1]
          if (claimed.has(key)) return { meta: { changes: 0 } }
          claimed.add(key)
          return { meta: { changes: 1 } }
        }
      }
      if (sql.startsWith('DELETE FROM appconfigs')) {
        stmt.run = async () => {
          claimed.delete(boundArgs[0])
          return { meta: { changes: 1 } }
        }
      }
      if (sql.startsWith('INSERT INTO rate_limits')) {
        stmt.first = async () => ({ count: 1, window_start: 0 })
      }
      return stmt
    },
  }
  return { db, claimed }
}

describe('round 6 public notification idempotency (C-01)', () => {
  let fetchMock
  beforeEach(() => {
    fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => '{}',
      json: async () => ({}),
    }))
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('does not re-send public repair_new alerts on replay of the same repair request', async () => {
    const { db } = makeDedupeDb({
      repairRow: {
        id: 'rr-replay',
        request_no: 'RR202612-0100',
        cylinder_serial: 'SER-1',
        machine_mc: 'MC-1',
        problem_description: 'เข็มหัก',
        reported_by: 'ผู้แจ้ง',
        status: 'PENDING',
        repair_type: 'COMPLEX',
      },
      settings: {
        channel_access_token: 'org-token',
        supervisors: [{ name: 'หัวหน้า', user_id: 'U22222222222222222222222222222222' }],
      },
    })
    const env = { AUTH_SECRET: 'sec', DB: db }
    const first = await onRequestPost({
      request: makeRequest({ type: 'repair_new', request: { id: 'rr-replay' } }),
      env,
    })
    const second = await onRequestPost({
      request: makeRequest({ type: 'repair_new', request: { id: 'rr-replay' } }),
      env,
    })

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not re-send public spare_needle_new alerts on replay of the same request', async () => {
    const { db } = makeDedupeDb({
      spareRow: {
        id: 'SNR-REPLAY-1',
        request_no: 'SNR-REPLAY-1',
        machine_mc: 'MC-2',
        cylinder_serial: 'SER-2',
        gauge: '24G',
        technician_name: 'ช่างเอ',
        shift: 'กะเช้า',
        tracks_requested: { dial: { t1: 10 } },
        request_comment: 'needle',
        status: 'PENDING',
        issued_items: [],
        created_at: '2026-12-16T08:00:00.000Z',
      },
      settings: {
        channel_access_token: 'org-token',
        needle_keeper_user_id: 'U33333333333333333333333333333333',
      },
    })
    const env = { AUTH_SECRET: 'sec', DB: db }
    const first = await onRequestPost({
      request: makeRequest({ type: 'spare_needle_new', request: { id: 'SNR-REPLAY-1' } }),
      env,
    })
    const second = await onRequestPost({
      request: makeRequest({ type: 'spare_needle_new', request: { id: 'SNR-REPLAY-1' } }),
      env,
    })

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
