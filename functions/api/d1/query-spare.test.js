import { describe, it, expect, vi, beforeEach } from 'vitest'
import { onRequestPost } from './query'
import * as authModule from '../_auth'

const TABLE = 'spare_needle_requests'
const ORIGIN = 'https://test'

function mockSpareDb() {
  const calls = []
  const inserted = []
  const counters = new Map()
  const DB = {
    prepare: (sql) => {
      const call = { sql, args: [] }
      calls.push(call)
      const stmt = {
        bind: (...args) => {
          call.args = args
          return stmt
        },
        first: async () => {
          if (sql.startsWith('SELECT count, window_start FROM rate_limits')) {
            return counters.get(call.args[0]) || null
          }
          if (sql.startsWith('INSERT INTO rate_limits')) {
            const [key, , windowStart] = call.args
            const current = counters.get(key)
            const count = current && current.window_start === windowStart ? current.count + 1 : 1
            const row = { count, window_start: windowStart }
            counters.set(key, row)
            return row
          }
          if (sql.startsWith('SELECT id FROM spare_needle_requests')) return null
          if (sql.startsWith(`INSERT INTO "${TABLE}"`)) {
            const cols = (sql.match(/INSERT INTO "spare_needle_requests" \(([^)]+)\) VALUES/) || [])[1] || ''
            const row = {}
            cols
              .split(',')
              .map((c) => c.trim().replace(/^"|"$/g, ''))
              .forEach((col, i) => {
                row[col] = call.args[i]
              })
            inserted.push(row)
            return row
          }
          return null
        },
        all: async () => ({ results: [] }),
        run: async () => ({}),
      }
      return stmt
    },
  }
  return { DB, calls, inserted }
}

const anonRequest = (body, ip = null) =>
  new Request(`${ORIGIN}/api/d1/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(ip ? { 'CF-Connecting-IP': ip } : {}) },
    body: JSON.stringify(body),
  })

const requisitionInsert = (data, ip = null) => anonRequest({ table: TABLE, action: 'insert', data }, ip)

const validRequisition = {
  id: 'SNR-261129-4321',
  request_no: 'SNR-261129-4321',
  machine_mc: 'SA-306W',
  cylinder_serial: '11574',
  gauge: '28',
  technician_name: 'ช่างหนึ่ง',
  shift: 'กะเช้า',
  tracks_requested: { dial: { t1: 0, t2: 0, singker: 0 }, cylinder: { t1: 0, t2: 0, t3: 50, t4: 0 } },
  request_comment: '',
  status: 'PENDING',
  created_at: '2026-11-29T03:00:00.000Z',
}

describe('functions/api/d1/query.js - anonymous spare-needle requisition', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue(null)
  })

  it('accepts a one-row anonymous requisition and assigns the id and request number on the server', async () => {
    const { DB } = mockSpareDb()
    const res = await onRequestPost({ request: requisitionInsert([validRequisition], '203.0.113.40'), env: { DB } })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.error).toBeNull()
    expect(json.data.id).toMatch(/^SNR-\d{6}-\d{4}$/)
    expect(json.data.request_no).toBe(json.data.id)
    expect(json.data.status).toBe('PENDING')
    expect(json.data.technician_name).toBe('ช่างหนึ่ง')
    expect(JSON.parse(json.data.tracks_requested).cylinder.t3).toBe(50)
  })

  it('stores only the allowlisted fields, forcing PENDING and blanking approval and issuance data', async () => {
    const { DB, inserted } = mockSpareDb()
    await onRequestPost({
      request: requisitionInsert(
        [
          {
            ...validRequisition,
            id: 'SNR-FORGED-0001',
            issuer_name: 'attacker',
            issuer_comment: 'forged',
            issued_items: [{ quantity: 999 }],
            prepared_at: '2020-01-01T00:00:00.000Z',
            acknowledged_at: '2020-01-02T00:00:00.000Z',
            status: 'COMPLETED',
          },
        ],
        '203.0.113.41'
      ),
      env: { DB },
    })

    expect(inserted).toHaveLength(1)
    const row = inserted[0]
    expect(row.id).not.toBe('SNR-FORGED-0001')
    expect(row.status).toBe('PENDING')
    expect(row.issuer_name).toBe('')
    expect(row.issuer_comment).toBe('')
    expect(row.issued_items).toBe('[]')
    expect(row.prepared_at).toBeNull()
    expect(row.acknowledged_at).toBeNull()
  })

  it('rejects multi-row, empty-track, and blank-technician requisitions with 400', async () => {
    const { DB } = mockSpareDb()

    const multi = await onRequestPost({
      request: requisitionInsert([validRequisition, validRequisition], '203.0.113.42'),
      env: { DB },
    })
    expect(multi.status).toBe(400)

    const noTracks = await onRequestPost({
      request: requisitionInsert(
        { ...validRequisition, tracks_requested: { dial: { t1: 0 }, cylinder: { t3: 0 } } },
        '203.0.113.43'
      ),
      env: { DB },
    })
    expect(noTracks.status).toBe(400)
    expect((await noTracks.json()).error).toMatch(/Track/)

    const noTech = await onRequestPost({
      request: requisitionInsert({ ...validRequisition, technician_name: '  ' }, '203.0.113.44'),
      env: { DB },
    })
    expect(noTech.status).toBe(400)
  })

  it('keeps anonymous reads and updates of spare requests unauthorized', async () => {
    const { DB } = mockSpareDb()

    const read = await onRequestPost({
      request: anonRequest({
        table: TABLE,
        action: 'select',
        select: '*',
        filters: [{ column: 'id', op: 'eq', value: 'SNR-261129-4321' }],
      }),
      env: { DB },
    })
    expect(read.status).toBe(401)

    const write = await onRequestPost({
      request: anonRequest({
        table: TABLE,
        action: 'update',
        data: { status: 'COMPLETED' },
        filters: [{ column: 'id', op: 'eq', value: 'SNR-261129-4321' }],
      }),
      env: { DB },
    })
    expect(write.status).toBe(401)
  })

  it('rate limits anonymous requisitions per client IP', async () => {
    const { DB } = mockSpareDb()
    let last = null
    for (let i = 0; i < 31; i++) {
      last = await onRequestPost({ request: requisitionInsert(validRequisition, '203.0.113.50'), env: { DB } })
    }
    expect(last.status).toBe(429)
  })

  it('leaves authenticated spare inserts unchanged, keeping the client-supplied id', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce({ username: 'store', role: 'user', permissions: { needlestock: ['add'] } })
    const { DB, calls } = mockSpareDb()
    const res = await onRequestPost({
      request: new Request(`${ORIGIN}/api/d1/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t' },
        body: JSON.stringify({ table: TABLE, action: 'insert', data: [validRequisition] }),
      }),
      env: { DB },
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data[0].id).toBe('SNR-261129-4321')
    expect(calls.some((c) => c.sql.startsWith('SELECT id FROM spare_needle_requests'))).toBe(false)
  })
})
