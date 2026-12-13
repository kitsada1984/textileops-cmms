import { describe, it, expect, vi, beforeEach } from 'vitest'
import { onRequestPost } from './query'
import * as authModule from '../_auth'

describe('functions/api/d1/query.js - D1 & Batch Operations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ user: 'admin', role: 'admin' })
  })

  it('rejects unauthenticated requests', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)

    const request = new Request('https://test/api/d1/query', {
      method: 'POST',
      body: JSON.stringify({ table: 'machines', action: 'select' }),
    })
    const response = await onRequestPost({ request, env: { DB: {} } })
    expect(response.status).toBe(401)
    const json = await response.json()
    expect(json.error).toMatch(/Unauthorized/)
  })

  it('executes multi-record insert using db.batch', async () => {
    const mockBatch = vi.fn().mockResolvedValue([
      { results: [{ id: 'm1', Mc: 'MC-01' }] },
      { results: [{ id: 'm2', Mc: 'MC-02' }] },
    ])
    const mockPrepare = vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnThis(),
      run: vi.fn().mockResolvedValue({}),
    })

    const env = {
      DB: {
        batch: mockBatch,
        prepare: mockPrepare,
      },
    }

    const request = new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-token',
      },
      body: JSON.stringify({
        table: 'machines',
        action: 'insert',
        data: [
          { Mc: 'MC-01', Location: 'A1' },
          { Mc: 'MC-02', Location: 'A2' },
        ],
      }),
    })

    const response = await onRequestPost({ request, env })
    expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.error).toBeNull()
    expect(json.data).toHaveLength(2)
    expect(mockBatch).toHaveBeenCalledTimes(1)
  })

  it('executes multi-record upsert using db.batch', async () => {
    const mockBatch = vi.fn().mockResolvedValue([
      { results: [{ id: 'p1', Part_Code: 'PART-01' }] },
      { results: [{ id: 'p2', Part_Code: 'PART-02' }] },
    ])
    const mockPrepare = vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnThis(),
      run: vi.fn().mockResolvedValue({}),
    })

    const env = {
      DB: {
        batch: mockBatch,
        prepare: mockPrepare,
      },
    }

    const request = new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-token',
      },
      body: JSON.stringify({
        table: 'spareparts',
        action: 'upsert',
        onConflict: 'Part_Code',
        data: [
          { Part_Code: 'PART-01', Stock_Qty: 10 },
          { Part_Code: 'PART-02', Stock_Qty: 20 },
        ],
      }),
    })

    const response = await onRequestPost({ request, env })
    expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.error).toBeNull()
    expect(json.data).toHaveLength(2)
    expect(mockBatch).toHaveBeenCalledTimes(1)
  })

  it('blocks mutation actions (insert/update/delete/upsert) when auth.role is viewer', async () => {

    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce({ user: 'viewer_user', role: 'viewer' })

    const request = new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer viewer-token',
      },
      body: JSON.stringify({
        table: 'machines',
        action: 'insert',
        data: { Mc: 'MC-99' },
      }),
    })

    const response = await onRequestPost({ request, env: { DB: {} } })
    expect(response.status).toBe(403)
    const json = await response.json()
    expect(json.error).toMatch(/View Only/)
  })

  // ── Public scan reads (no token): cylinders/machines by exact serial ──
  const mockSelectDb = (rows) => {
    const seen = { sql: '' }
    return {
      seen,
      DB: {
        prepare: (sql) => {
          seen.sql = sql
          return {
            bind: () => ({
              all: () => Promise.resolve({ results: rows }),
            }),
          }
        },
      },
    }
  }

  const anonSelect = (body) =>
    new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'select', select: '*', ...body }),
    })

  // ── Public repair submission (anon QR flow): repair_requests insert only ──
  const bangkokPrefix = () => {
    const now = new Date(Date.now() + 7 * 60 * 60 * 1000)
    return `RR${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}-`
  }

  const mockRepairInsertDb = ({ latestRequestNo = null } = {}) => {
    const calls = []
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
          first: () => {
            if (sql.includes('SELECT request_no')) {
              return Promise.resolve(latestRequestNo ? { request_no: latestRequestNo } : null)
            }
            if (sql.startsWith('SELECT count, window_start FROM rate_limits')) {
              return Promise.resolve(counters.get(call.args[0]) || null)
            }
            if (sql.startsWith('INSERT INTO rate_limits')) {
              const [key, , windowStart] = call.args
              const current = counters.get(key)
              const count = current && current.window_start === windowStart ? current.count + 1 : 1
              const row = { count, window_start: windowStart }
              counters.set(key, row)
              return Promise.resolve(row)
            }
            if (sql.startsWith('INSERT INTO "repair_requests"')) {
              const cols = (sql.match(/INSERT INTO "repair_requests" \(([^)]+)\) VALUES/) || [])[1]
              if (!cols) return Promise.resolve(null)
              const row = {}
              cols
                .split(',')
                .map((c) => c.trim().replace(/^"|"$/g, ''))
                .forEach((col, i) => {
                  row[col] = call.args[i]
                })
              return Promise.resolve(row)
            }
            return Promise.resolve(null)
          },
          all: () => Promise.resolve({ results: [] }),
          run: () => Promise.resolve({}),
        }
        return stmt
      },
    }
    return { DB, calls, counters }
  }

  const anonRepairInsert = (data, ip = null) =>
    new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(ip ? { 'CF-Connecting-IP': ip } : {}),
      },
      body: JSON.stringify({ table: 'repair_requests', action: 'insert', data }),
    })

  const anonInsert = (table, data) =>
    new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table, action: 'insert', data }),
    })

  const validEasyRepair = {
    problem_description: '<!--PROD:{"repair_type":"EASY"}-->\n\nเข็มหัก',
    reported_by: 'ช่างทดสอบ',
    cylinder_serial: '76495',
    machine_mc: 'DB-3013M',
    status: 'APPROVED',
    technician_name: 'ช.หนึ่ง',
    id: 'attacker-id',
    request_no: 'RR209901-9999',
    repair_details: 'forged completion',
    parts_used: 'forged parts',
    completed_at: '2020-01-01',
    completed_by: 'attacker',
    created_at: '2020-01-01',
    updated_at: '2020-01-01',
    Design: 'FORGED',
    KI: '999',
    roll_no: '9',
    priority: 'ด่วนที่สุด',
    repair_type: 'EASY',
  }

  it('RED: anon can read cylinders by exact Serial_NOW (scan page)', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const { seen, DB } = mockSelectDb([{ id: 'c1', Serial_NOW: '81797', NewMC: 'DB-3013M' }])
    const response = await onRequestPost({
      request: anonSelect({ table: 'cylinders', filters: [{ column: 'Serial_NOW', op: 'eq', value: '81797' }] }),
      env: { DB },
    })
    expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.error).toBeNull()
    expect(json.data?.[0]?.NewMC).toBe('DB-3013M')
    expect(seen.sql).toMatch(/LIMIT 5/)
  })

  it('RED: anon can read machines by Serial_OLD and suffix LIKE (scan fallback)', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const { DB } = mockSelectDb([{ id: 'm1', Mc: 'DB3013-M', Serial_NEW: 'AT23052601(DBW)' }])
    const response = await onRequestPost({
      request: anonSelect({
        table: 'machines',
        filters: [{ column: 'Serial_NEW', op: 'like', value: '%AT23052601%' }],
      }),
      env: { DB },
    })
    expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.error).toBeNull()
    expect(json.data?.[0]?.Mc).toBe('DB3013-M')
  })

  it('anon select with no filters is still 401', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const response = await onRequestPost({
      request: anonSelect({ table: 'cylinders', filters: [] }),
      env: { DB: {} },
    })
    expect(response.status).toBe(401)
  })

  it('anon cannot read users table', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const response = await onRequestPost({
      request: anonSelect({ table: 'users', filters: [{ column: 'id', op: 'eq', value: 'x' }] }),
      env: { DB: {} },
    })
    expect(response.status).toBe(401)
  })

  it('anon cannot read repair_requests', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const response = await onRequestPost({
      request: anonSelect({ table: 'repair_requests', filters: [{ column: 'id', op: 'eq', value: 'x' }] }),
      env: { DB: {} },
    })
    expect(response.status).toBe(401)
  })

  it('anon LIKE with short core is still 401', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const response = await onRequestPost({
      request: anonSelect({ table: 'machines', filters: [{ column: 'Serial_NEW', op: 'like', value: '%ab%' }] }),
      env: { DB: {} },
    })
    expect(response.status).toBe(401)
  })

  it('anon insert of another table is still 401', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const response = await onRequestPost({
      request: new Request('https://test/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ table: 'machines', action: 'insert', data: { Mc: 'MC-99' } }),
      }),
      env: { DB: {} },
    })
    expect(response.status).toBe(401)
  })

  it('anon update of repair_requests is still 401', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const response = await onRequestPost({
      request: new Request('https://test/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          table: 'repair_requests',
          action: 'update',
          data: { status: 'COMPLETED' },
          filters: [{ column: 'id', op: 'eq', value: 'x' }],
        }),
      }),
      env: { DB: {} },
    })
    expect(response.status).toBe(401)
  })

  // ── Public repair submission: valid anon insert is allowed, forged fields stripped ──
  it('RED: anon can submit a valid EASY repair request', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const prefix = bangkokPrefix()
    const { DB, calls } = mockRepairInsertDb({ latestRequestNo: `${prefix}0042` })
    const response = await onRequestPost({
      request: anonRepairInsert(validEasyRepair),
      env: { DB },
    })
    expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.error).toBeNull()
    expect(json.data.request_no).toBe(`${prefix}0043`)
    expect(json.data.status).toBe('APPROVED')
    expect(json.data.technician_name).toBe('ช.หนึ่ง')
    expect(json.data.approved_by).toBe('ผู้แจ้งซ่อม (งานง่าย)')
    const insertCall = calls.find((c) => c.sql.startsWith('INSERT INTO "repair_requests"'))
    expect(insertCall).toBeTruthy()
    expect(insertCall.sql).not.toMatch(/repair_details|parts_used|completed_at|completed_by|Design|KI|roll_no|priority|repair_type/)
    expect(insertCall.args).not.toContain('attacker-id')
    expect(insertCall.args).not.toContain('RR209901-9999')
  })

  it('anon COMPLEX insert is forced to PENDING and strips approval fields', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const prefix = bangkokPrefix()
    const { DB } = mockRepairInsertDb({ latestRequestNo: `${prefix}0007` })
    const response = await onRequestPost({
      request: anonRepairInsert({
        ...validEasyRepair,
        status: 'PENDING',
        technician_name: 'แอบอ้าง',
        approved_by: 'แอบอ้าง',
        approved_at: '2020-01-01T00:00:00.000Z',
        approval_notes: 'forged',
      }),
      env: { DB },
    })
    expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.data.status).toBe('PENDING')
    expect(json.data.technician_name).toBeUndefined()
    expect(json.data.approved_by).toBeUndefined()
    expect(json.data.approved_at).toBeUndefined()
    expect(json.data.approval_notes).toBeUndefined()
  })

  it('anon APPROVED insert without technician is rejected', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const { DB } = mockRepairInsertDb()
    const response = await onRequestPost({
      request: anonRepairInsert({ ...validEasyRepair, technician_name: '' }),
      env: { DB },
    })
    expect(response.status).toBe(400)
    expect((await response.json()).error).toMatch(/ชื่อช่าง/)
  })

  it('anon repair insert missing problem/reporter/serial is rejected', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue(null)
    const { DB } = mockRepairInsertDb()
    const cases = [
      { ...validEasyRepair, problem_description: '' },
      { ...validEasyRepair, reported_by: '' },
      { ...validEasyRepair, cylinder_serial: '', machine_mc: '' },
    ]
    const responses = await Promise.all(
      cases.map((data) => onRequestPost({ request: anonRepairInsert(data), env: { DB } }))
    )
    responses.forEach((response) => expect(response.status).toBe(400))
  })

  it('anon repair insert with array payload is rejected', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const { DB } = mockRepairInsertDb()
    const response = await onRequestPost({
      request: anonRepairInsert([validEasyRepair]),
      env: { DB },
    })
    expect(response.status).toBe(400)
    expect((await response.json()).error).toMatch(/หลายรายการ/)
  })

  it('anon repair insert with invalid status is rejected', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const { DB } = mockRepairInsertDb()
    const response = await onRequestPost({
      request: anonRepairInsert({ ...validEasyRepair, status: 'COMPLETED' }),
      env: { DB },
    })
    expect(response.status).toBe(400)
    expect((await response.json()).error).toMatch(/สถานะ/)
  })

  // ── Rate limiting: anon repair insert only, 30 requests / 10 minutes / IP ──
  it('blocks the 31st anon repair insert from the same IP with 429', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue(null)
    const { DB, calls } = mockRepairInsertDb({ latestRequestNo: `${bangkokPrefix()}0000` })
    const responses = []
    for (let i = 0; i < 31; i++) {
      responses.push(
        await onRequestPost({
          request: anonRepairInsert(validEasyRepair, '203.0.113.9'),
          env: { DB, AUTH_SECRET: 'test-secret' },
        })
      )
    }

    expect(responses.slice(0, 30).every((r) => r.status === 200)).toBe(true)
    const blocked = responses[30]
    expect(blocked.status).toBe(429)
    const body = await blocked.json()
    expect(body.retry_after).toBeGreaterThan(0)
    expect(body.error).toMatch(/ถี่เกินไป/)
    expect(blocked.headers.get('Retry-After')).toBe(String(body.retry_after))
    expect(blocked.headers.get('Access-Control-Expose-Headers')).toContain('Retry-After')
    const repairInserts = calls.filter((c) => c.sql.startsWith('INSERT INTO "repair_requests"'))
    expect(repairInserts).toHaveLength(30)
  })

  it('does not share a window across different IPs', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue(null)
    const { DB } = mockRepairInsertDb({ latestRequestNo: `${bangkokPrefix()}0000` })
    for (let i = 0; i < 30; i++) {
      await onRequestPost({
        request: anonRepairInsert(validEasyRepair, '203.0.113.9'),
        env: { DB, AUTH_SECRET: 'test-secret' },
      })
    }
    const otherIp = await onRequestPost({
      request: anonRepairInsert(validEasyRepair, '203.0.113.10'),
      env: { DB, AUTH_SECRET: 'test-secret' },
    })
    expect(otherIp.status).toBe(200)
  })

  it('does not rate limit authenticated repair inserts', async () => {
    const { DB, calls } = mockRepairInsertDb({ latestRequestNo: `${bangkokPrefix()}0000` })
    const response = await onRequestPost({
      request: anonRepairInsert(validEasyRepair, '203.0.113.9'),
      env: { DB, AUTH_SECRET: 'test-secret' },
    })
    expect(response.status).toBe(200)
    expect(calls.every((c) => !c.sql.includes('rate_limits'))).toBe(true)
  })

  it('does not rate limit anonymous public reads', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const { seen, DB } = mockSelectDb([{ id: 'c1', Serial_NOW: '81797' }])
    const response = await onRequestPost({
      request: anonSelect({ table: 'cylinders', filters: [{ column: 'Serial_NOW', op: 'eq', value: '81797' }] }),
      env: { DB },
    })
    expect(response.status).toBe(200)
    expect(seen.sql).not.toContain('rate_limits')
  })

  it('does not rate limit anon inserts into other tables (still 401)', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const { DB, calls } = mockRepairInsertDb()
    const response = await onRequestPost({
      request: anonInsert('machines', { Mc: 'MC-01' }),
      env: { DB },
    })
    expect(response.status).toBe(401)
    expect(calls).toHaveLength(0)
  })

  it('counts invalid anon payloads before validation', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue(null)
    const { DB } = mockRepairInsertDb({ latestRequestNo: `${bangkokPrefix()}0000` })
    for (let i = 0; i < 30; i++) {
      await onRequestPost({
        request: anonRepairInsert(validEasyRepair, '203.0.113.9'),
        env: { DB, AUTH_SECRET: 'test-secret' },
      })
    }
    const invalid = await onRequestPost({
      request: anonRepairInsert({ ...validEasyRepair, problem_description: '' }, '203.0.113.9'),
      env: { DB, AUTH_SECRET: 'test-secret' },
    })
    expect(invalid.status).toBe(429)
    expect((await invalid.json()).error).toMatch(/ถี่เกินไป/)
  })

  it('fails open when the rate-limit query throws', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue(null)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const prefix = bangkokPrefix()
    const { DB: inner } = mockRepairInsertDb({ latestRequestNo: `${prefix}0001` })
    const DB = {
      prepare: (sql) => {
        if (sql.includes('rate_limits')) throw new Error('D1 unavailable')
        return inner.prepare(sql)
      },
      batch: inner.batch,
    }
    const response = await onRequestPost({
      request: anonRepairInsert(validEasyRepair, '203.0.113.9'),
      env: { DB, AUTH_SECRET: 'test-secret' },
    })
    expect(response.status).toBe(200)
    expect((await response.json()).data.request_no).toBe(`${prefix}0002`)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[rate-limit]'), expect.anything())
  })

  // ── Public tech roster (anon EASY flow): appconfigs key=technicians only ──
  const TECH_ROWS = [
    {
      id: 'r1',
      key: 'technicians',
      value: JSON.stringify([
        { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'ช.ต๋อง', Phone: '081-000-0001', Line_ID: 'U8ce7b7dd', Telegram_ID: '123', SkillLevel: 'Junior', Specialization: 'เตรียมเครื่อง', Status: 'ACTIVE' },
        { id: 'TECH-002', Technician_ID: 'TECH-002', Name: 'ช.หนึ่ง', Phone: '', Line_ID: '', Telegram_ID: '', SkillLevel: 'Junior', Specialization: 'เตรียมเครื่อง', Status: 'ACTIVE' },
      ]),
    },
  ]

  const anonAppSelect = (select, filters) =>
    new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table: 'appconfigs', action: 'select', select, filters }),
    })

  it('RED: anon can read technicians roster with PII stripped', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const { DB } = mockSelectDb(TECH_ROWS)
    const response = await onRequestPost({
      request: anonAppSelect('value', [{ column: 'key', op: 'eq', value: 'technicians' }]),
      env: { DB },
    })
    expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.error).toBeNull()
    const items = JSON.parse(json.data[0].value)
    expect(items).toHaveLength(2)
    expect(items[0].Name).toBe('ช.ต๋อง')
    expect(JSON.stringify(json.data)).not.toMatch(/Line_ID|Telegram_ID|Phone|U8ce7b7dd/)
  })

  it('anon can read repair_issue_options configuration', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const issueConfig = {
      easy: [{ id: 'needle_broken', label: 'เข็มหัก', icon: '🪡' }],
      complex: [{ id: 'motor_overheat', label: 'มอเตอร์ร้อนจัด', icon: '🔥' }],
    }
    const { DB } = mockSelectDb([{ id: 'r2', key: 'repair_issue_options', value: JSON.stringify(issueConfig) }])
    const response = await onRequestPost({
      request: anonAppSelect('value', [{ column: 'key', op: 'eq', value: 'repair_issue_options' }]),
      env: { DB },
    })
    expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.error).toBeNull()
    const parsed = JSON.parse(json.data[0].value)
    expect(parsed.easy[0].label).toBe('เข็มหัก')
    expect(parsed.complex[0].label).toBe('มอเตอร์ร้อนจัด')
  })

  it('anon cannot read telegram_settings (has bot token)', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const response = await onRequestPost({
      request: anonAppSelect('value', [{ column: 'key', op: 'eq', value: 'telegram_settings' }]),
      env: { DB: {} },
    })
    expect(response.status).toBe(401)
  })

  it('anon appconfigs read with select=* is still 401', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const response = await onRequestPost({
      request: anonAppSelect('*', [{ column: 'key', op: 'eq', value: 'technicians' }]),
      env: { DB: {} },
    })
    expect(response.status).toBe(401)
  })

  it('anon appconfigs read with no filters is still 401', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const response = await onRequestPost({
      request: anonAppSelect('value', []),
      env: { DB: {} },
    })
    expect(response.status).toBe(401)
  })

  it('rejects underscore-only wildcard serials (____%) and negative limit on public serial reads', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)

    const wildcardRes = await onRequestPost({
      request: new Request('https://test/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          table: 'cylinders',
          action: 'select',
          select: '*',
          filters: [{ column: 'Serial_NOW', op: 'like', value: '____%' }],
        }),
      }),
      env: { DB: {} },
    })
    expect(wildcardRes.status).toBe(401)

    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const { seen, DB } = mockSelectDb([{ id: 'c1', Serial_NOW: 'CYL-1234' }])
    const negLimitRes = await onRequestPost({
      request: new Request('https://test/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          table: 'cylinders',
          action: 'select',
          select: '*',
          filters: [{ column: 'Serial_NOW', op: 'eq', value: 'CYL-1234' }],
          limit: -1,
          offset: 50,
        }),
      }),
      env: { DB },
    })
    expect(negLimitRes.status).toBe(200)
    expect(seen.sql).toContain('LIMIT 1')
    expect(seen.sql).not.toContain('LIMIT -1')
    expect(seen.sql).not.toContain('OFFSET')
  })

  it('maps a duplicate repair request_no unique violation to a 409', async () => {
    const DB = {
      prepare: (sql) => ({
        bind: () => ({
          all: async () => {
            if (String(sql).trim().toUpperCase().startsWith('UPDATE')) {
              throw new Error('D1_ERROR: UNIQUE constraint failed: repair_requests.request_no: SQLITE_CONSTRAINT')
            }
            return { results: [] }
          },
          run: async () => ({ success: true }),
          first: async () => null,
        }),
        all: async () => ({ results: [] }),
        run: async () => ({ success: true }),
        first: async () => null,
      }),
    }

    const response = await onRequestPost({
      request: new Request('https://test/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-token' },
        body: JSON.stringify({
          table: 'repair_requests',
          action: 'update',
          data: { request_no: 'RR202612-0001' },
          filters: [{ column: 'id', op: 'eq', value: 'rr-1' }],
        }),
      }),
      env: { DB },
    })

    expect(response.status).toBe(409)
    expect((await response.json()).error).toMatch(/ถูกใช้แล้ว/)
  })
})
