import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { onRequestPost } from './line-notify.js'
import { createAuthToken } from './_auth.js'

function makeRequest(body) {
  return new Request('https://test/api/line-notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
    body: JSON.stringify(body),
  })
}

function makeDb({ repairRow = null, rateCount = 1 } = {}) {
  return {
    prepare: vi.fn((sql) => ({
      bind: vi.fn((...args) => ({
        first: vi.fn(async () => {
          if (sql.includes('FROM rate_limits')) {
            return { count: rateCount, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
          }
          if (sql.includes('INSERT INTO rate_limits')) {
            return { count: rateCount + 1, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
          }
          if (sql.includes('FROM "repair_requests"')) return repairRow
          if (sql.includes('FROM appconfigs')) return null
          return null
        }),
        all: vi.fn(async () => ({ results: [] })),
        run: vi.fn(async () => ({})),
      })),
    })),
  }
}

describe('functions/api/line-notify.js repair_new public guards', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rejects unauthenticated repair_new replay when the repair is already COMPLETED or CANCELLED', async () => {
    const db = makeDb({
      repairRow: { id: 'rr-done', request_no: 'RR202612-0001', status: 'COMPLETED', completed_at: '2026-12-01T10:00:00Z' },
    })
    const res = await onRequestPost({
      request: makeRequest({ type: 'repair_new', request: { request_no: 'RR202612-0001' } }),
      env: { DB: db, AUTH_SECRET: 'sec' },
    })
    expect(res.status).toBe(400)
  })

  it('enforces public rate limiting (429) on unauthenticated repair_new requests', async () => {
    const db = makeDb({
      repairRow: { id: 'rr-open', request_no: 'RR202612-0002', status: 'PENDING' },
      rateCount: 999,
    })
    const res = await onRequestPost({
      request: makeRequest({ type: 'repair_new', request: { id: 'rr-open' } }),
      env: { DB: db, AUTH_SECRET: 'sec' },
    })
    expect(res.status).toBe(429)
  })

  it('rejects inactive or viewer-demoted stale JWTs on spare_needle_prepared and repair_new', async () => {
    const envBase = { AUTH_SECRET: 'sec' }
    const staleTechTok = await createAuthToken(envBase, { uid: 'u-demoted', role: 'technician' })
    const makeLiveUserDb = (liveUser) => ({
      prepare: vi.fn((sql) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => {
            if (sql.includes('FROM users')) return liveUser
            return null
          }),
          all: vi.fn(async () => ({ results: [] })),
          run: vi.fn(async () => ({})),
        })),
      })),
    })
    const makeAuthedReq = (body) =>
      new Request('https://test/api/line-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staleTechTok}` },
        body: JSON.stringify(body),
      })

    // Inactive user on spare_needle_prepared -> 401
    const resInactiveSpare = await onRequestPost({
      request: makeAuthedReq({ type: 'spare_needle_prepared', request: { id: 's1' } }),
      env: { ...envBase, DB: makeLiveUserDb({ role: 'technician', status: 'inactive' }) },
    })
    expect(resInactiveSpare.status).toBe(401)

    // Viewer-demoted user on spare_needle_prepared -> 403
    const resViewerSpare = await onRequestPost({
      request: makeAuthedReq({ type: 'spare_needle_prepared', request: { id: 's1' } }),
      env: { ...envBase, DB: makeLiveUserDb({ role: 'viewer', status: 'active' }) },
    })
    expect(resViewerSpare.status).toBe(403)

    // Inactive user on repair_new -> 401
    const resInactiveRepair = await onRequestPost({
      request: makeAuthedReq({ type: 'repair_new', request: { machine_mc: 'FAKE-999' } }),
      env: { ...envBase, DB: makeLiveUserDb({ role: 'technician', status: 'inactive' }) },
    })
    expect(resInactiveRepair.status).toBe(401)

    // Viewer-demoted user on repair_new -> 403
    const resViewerRepair = await onRequestPost({
      request: makeAuthedReq({ type: 'repair_new', request: { machine_mc: 'FAKE-999' } }),
      env: { ...envBase, DB: makeLiveUserDb({ role: 'viewer', status: 'active' }) },
    })
    expect(resViewerRepair.status).toBe(403)
  })
})
