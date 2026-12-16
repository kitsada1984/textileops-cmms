import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { onRequestPost } from './line-notify.js'
import { createAuthToken } from './_auth.js'

const LINE_SETTINGS = {
  channel_access_token: 'org-line-token',
  supervisors: [{ name: 'หัวหน้า', user_id: 'U22222222222222222222222222222222' }],
}

function makeDb({ centerRow = null } = {}) {
  const claims = new Set()
  return {
    prepare: vi.fn((sql) => {
      let boundArgs = []
      const stmt = {
        bind: (...args) => {
          boundArgs = args
          return stmt
        },
        first: async () => {
          if (sql.includes('FROM users')) {
            return {
              role: 'technician',
              status: 'active',
              permissions: JSON.stringify({ pm: ['view', 'add', 'edit'] }),
              token_version: 0,
              tokens_revoked_before: 0,
            }
          }
          if (sql.includes('FROM appconfigs')) return { value: JSON.stringify(LINE_SETTINGS) }
          if (sql.includes('FROM center_checks')) {
            if (!centerRow) return null
            if (sql.includes('"doc_no"') && boundArgs[0] === centerRow.doc_no) return centerRow
            if (sql.includes('"id"') && boundArgs[0] === centerRow.id) return centerRow
            return null
          }
          return null
        },
        all: async () => ({ results: [] }),
        run: async () => {
          if (sql.startsWith('INSERT OR IGNORE INTO appconfigs')) {
            const key = boundArgs[1]
            if (claims.has(key)) return { meta: { changes: 0 } }
            claims.add(key)
            return { meta: { changes: 1 } }
          }
          if (sql.startsWith('DELETE FROM appconfigs')) {
            if (boundArgs.length > 0) claims.delete(boundArgs[0])
            return { meta: { changes: 1 } }
          }
          return {}
        },
      }
      return stmt
    }),
  }
}

function req(body, token) {
  return new Request('https://test/api/line-notify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'CF-Connecting-IP': '1.2.3.4',
    },
    body: JSON.stringify(body),
  })
}

describe('A-5: PM LINE notification must dispatch the stored row, not client payload', () => {
  let fetchMock
  beforeEach(() => {
    fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => '{}', json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('rejects a spoofed pm_report that has no DB row and sends nothing', async () => {
    const env = { AUTH_SECRET: 'sec', DB: makeDb({ centerRow: null }) }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician', ver: 0 })
    const res = await onRequestPost({
      request: req({
        type: 'pm_report',
        record: { doc_no: 'CS-FAKE-1', mc: 'SPOOF-MC', serial: 'SPOOF-SN', status: 'ผ่าน', mechanic: 'ปลอม' },
      }, token),
      env,
    })
    expect(res.status).toBe(404)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('dispatches the live center_checks row and ignores client-supplied fields', async () => {
    const liveRow = {
      id: 'cc-live-1',
      doc_no: 'CS-S-20261216-001',
      mc: 'REAL-MC',
      serial: 'REAL-SERIAL',
      status: 'ผ่าน',
      mechanic: 'ช่างจริง',
    }
    const env = { AUTH_SECRET: 'sec', DB: makeDb({ centerRow: liveRow }) }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician', ver: 0 })
    const res = await onRequestPost({
      request: req({
        type: 'pm_report',
        record: { id: 'cc-live-1', doc_no: 'CS-S-20261216-001', mc: 'SPOOF-MC', serial: 'SPOOF-SERIAL', status: 'ผ่าน' },
      }, token),
      env,
    })
    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const payload = String(fetchMock.mock.calls[0][1].body)
    expect(payload).toContain('REAL-MC')
    expect(payload).toContain('REAL-SERIAL')
    expect(payload).not.toContain('SPOOF')
  })

  it('deduplicates an exact PM report replay via the lifecycle claim key', async () => {
    const liveRow = {
      id: 'cc-live-2',
      doc_no: 'CS-S-20261216-002',
      mc: 'REAL-MC-2',
      serial: 'REAL-SERIAL-2',
      status: 'ผ่าน',
      mechanic: 'ช่างจริง',
      updated_at: '2026-12-16T05:00:00.000Z',
    }
    const env = { AUTH_SECRET: 'sec', DB: makeDb({ centerRow: liveRow }) }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician', ver: 0 })
    const body = {
      type: 'pm_report',
      record: { id: 'cc-live-2', doc_no: 'CS-S-20261216-002' },
    }
    const first = await onRequestPost({ request: req(body, token), env })
    const second = await onRequestPost({ request: req(body, token), env })
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
