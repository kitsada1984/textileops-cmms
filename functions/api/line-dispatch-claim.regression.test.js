import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { dispatchServerRepairNotification, dispatchServerSpareNeedleNotification } from './line-dispatch.js'

const SUPERVISOR = 'U22222222222222222222222222222222'

function makeDb() {
  const claims = new Map()
  const settings = {
    channel_access_token: 'tok-1',
    supervisors: [{ user_id: SUPERVISOR }],
  }
  return {
    claims,
    db: {
      prepare: (sql) => {
        let args = []
        const stmt = {
          bind: (...a) => {
            args = a
            return stmt
          },
          first: async () => {
            if (sql.includes("key = 'line_settings'")) return { value: JSON.stringify(settings) }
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
            if (sql.startsWith('DELETE FROM appconfigs')) {
              claims.delete(args[0])
              return { meta: { changes: 1 } }
            }
            return { meta: { changes: 1 } }
          },
        }
        return stmt
      },
    },
  }
}

describe('B-9: LINE notification claim key follows the record lifecycle', () => {
  let fetchMock
  beforeEach(() => {
    fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => '{}' }))
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('notifies again when a repair is reopened and completed with a new updated_at', async () => {
    const { db } = makeDb()
    const base = {
      id: 'rr-reopen-1',
      request_no: 'RR202612-5000',
      status: 'COMPLETED',
      cylinder_serial: 'SER-1',
      machine_mc: 'MC-1',
      problem_description: 'ซ่อมเสร็จ',
      technician_name: 'ช่างเอ',
      completed_by: 'ช่างเอ',
    }
    const first = await dispatchServerRepairNotification(db, {}, 'complete', { ...base, updated_at: '2026-12-16T01:00:00.000Z' })
    const second = await dispatchServerRepairNotification(db, {}, 'complete', { ...base, updated_at: '2026-12-16T02:00:00.000Z' })
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(second.already_sent).not.toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('uses a lifecycle-aware claim key for spare needle notifications too', async () => {
    const claims = new Map()
    const row = {
      id: 'SNR-reopen-1',
      request_no: 'SNR-reopen-1',
      machine_mc: 'MC-1',
      cylinder_serial: 'SER-1',
      gauge: '28G',
      technician_name: 'ช่างเอ',
      shift: 'กะเช้า',
      tracks_requested: JSON.stringify({ dial: {}, cylinder: { t1: 50 } }),
      issued_items: '[]',
      status: 'PENDING',
      updated_at: '2026-12-16T01:00:00.000Z',
    }
    const db = {
      prepare: (sql) => {
        let args = []
        const stmt = {
          bind: (...a) => { args = a; return stmt },
          first: async () => {
            if (sql.includes("key = 'line_settings'")) {
              return { value: JSON.stringify({ channel_access_token: 'tok', needle_keepers: [{ user_id: SUPERVISOR }] }) }
            }
            if (sql.includes('FROM spare_needle_requests')) return row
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
            if (sql.startsWith('DELETE FROM appconfigs')) {
              claims.delete(args[0])
              return { meta: { changes: 1 } }
            }
            return { meta: { changes: 1 } }
          },
        }
        return stmt
      },
    }
    const first = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_new', { id: row.id }, 'https://cmms.example')
    row.updated_at = '2026-12-16T02:00:00.000Z'
    const second = await dispatchServerSpareNeedleNotification(db, {}, 'spare_needle_new', { id: row.id }, 'https://cmms.example')
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(second.already_sent).not.toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(Array.from(claims.keys()).every((k) => k.includes(row.id) && k.includes('2026-12-16T'))).toBe(true)
  })

  it('prunes stale claim rows so appconfigs does not grow forever', async () => {
    const { db } = makeDb()
    const deletedSql = []
    const origPrepare = db.prepare
    db.prepare = (sql) => {
      if (sql.startsWith('DELETE FROM appconfigs')) deletedSql.push(sql)
      return origPrepare(sql)
    }
    await dispatchServerRepairNotification(db, {}, 'complete', {
      id: 'rr-prune-1',
      request_no: 'RR202612-6000',
      status: 'COMPLETED',
      cylinder_serial: 'SER-1',
      machine_mc: 'MC-1',
      problem_description: 'ซ่อมเสร็จ',
      technician_name: 'ช่างเอ',
      updated_at: '2026-12-16T04:00:00.000Z',
    })
    expect(deletedSql.some((sql) => sql.includes("key LIKE 'line_notify:%'") && sql.includes('datetime'))).toBe(true)
  })

  it('still deduplicates an exact replay with the same updated_at', async () => {
    const { db } = makeDb()
    const row = {
      id: 'rr-replay-2',
      request_no: 'RR202612-5001',
      status: 'COMPLETED',
      cylinder_serial: 'SER-2',
      machine_mc: 'MC-2',
      problem_description: 'ซ่อมเสร็จ',
      technician_name: 'ช่างเอ',
      updated_at: '2026-12-16T03:00:00.000Z',
    }
    await dispatchServerRepairNotification(db, {}, 'complete', row)
    const replay = await dispatchServerRepairNotification(db, {}, 'complete', row)
    expect(replay.already_sent).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
