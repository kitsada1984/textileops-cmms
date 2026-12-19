import { describe, it, expect, vi } from 'vitest'
import {
  onRequestPost,
  normalizeTechName,
  parseTechLockBody,
  parseTechnicianKeys,
  isActiveWorkOrderStatus,
  isActiveRepairStatus,
  resolveRepairType,
  canonicalizeTimelineStatus,
  buildHolderContext,
  compareHolderContexts,
  resolveLockContextConfig,
} from './tech-lock.js'
import { createAuthToken } from '../_auth.js'

const AUTH_SECRET = 'tech-lock-v2-test-secret'

function futureIso(ms = 60 * 1000) {
  return new Date(Date.now() + ms).toISOString()
}

function pastIso(ms = 60 * 1000) {
  return new Date(Date.now() - ms).toISOString()
}

function lockRow(overrides = {}) {
  return {
    tech_key: 'somchai',
    tech_name: 'Somchai',
    holder_type: 'WORK_ORDER',
    holder_id: 'job-old',
    holder_label: 'MC0 KI0',
    lease_id: 'lease-old',
    state: 'pending',
    acquired_at: '2026-12-15T00:00:00.000Z',
    updated_at: '2026-12-15T00:00:00.000Z',
    expires_at: futureIso(),
    ...overrides,
  }
}

function makeDb({
  role = 'admin',
  status = 'active',
  permissions = {},
  locks = [],
  workorders = [],
  repairRequests = [],
  missingTable = false,
  failPrefilter = false,
} = {}) {
  const state = {
    role,
    status,
    locks: locks.map((row) => ({ ...row })),
    workorders: workorders.map((row) => ({ ...row })),
    repairRequests: repairRequests.map((row) => ({ ...row })),
    prepared: [],
    statements: [],
    beforeInsert: null,
    beforeUpdate: null,
    missingTable,
    failPrefilter,
  }
  const permissionsJson = typeof permissions === 'string' ? permissions : JSON.stringify(permissions)

  function assertLockTable() {
    if (state.missingTable) {
      throw new Error('D1_ERROR: no such table: technician_locks: SQLITE_ERROR')
    }
  }

  function selectLocks(sql, args) {
    assertLockTable()
    const match = sql.match(/tech_key IN \(([^)]*)\)/)
    if (match) {
      const count = match[1].split(',').length
      const keys = new Set(args.slice(0, count).map(String))
      return state.locks
        .filter((row) => keys.has(String(row.tech_key)))
        .map((row) => ({ ...row }))
    }
    return state.locks.map((row) => ({ ...row }))
  }

  function executeInsert(sql, args) {
    assertLockTable()
    const [
      techKey,
      techName,
      holderType,
      holderId,
      holderLabel,
      leaseId,
      acquiredAt,
      updatedAt,
      expiresAt,
    ] = args
    if (state.beforeInsert) state.beforeInsert(args)
    const existing = state.locks.find((row) => String(row.tech_key) === String(techKey))
    if (existing) return { success: true, meta: { changes: 0 } }
    state.locks.push({
      tech_key: techKey,
      tech_name: techName,
      holder_type: holderType,
      holder_id: holderId,
      holder_label: holderLabel,
      lease_id: leaseId,
      state: 'pending',
      acquired_at: acquiredAt,
      updated_at: updatedAt,
      expires_at: expiresAt,
    })
    return { success: true, meta: { changes: 1 } }
  }

  function executeUpdate(sql, args) {
    assertLockTable()
    if (state.beforeUpdate) state.beforeUpdate(sql, args)

    if (sql.includes('tech_key IN (')) {
      const keyMatch = sql.match(/tech_key IN \(([^)]*)\)/)
      const keyCount = keyMatch[1].split(',').length
      const [holderType, holderId, holderLabel, expiresAt, updatedAt, leaseId] = args
      const keys = new Set(args.slice(6, 6 + keyCount).map(String))
      const rows = state.locks.filter(
        (row) => String(row.lease_id) === String(leaseId) && keys.has(String(row.tech_key))
      )
      for (const row of rows) {
        row.holder_type = holderType
        row.holder_id = holderId
        if (holderLabel !== null && holderLabel !== undefined) row.holder_label = holderLabel
        row.state = 'committed'
        row.expires_at = expiresAt
        row.updated_at = updatedAt
      }
      return { success: true, meta: { changes: rows.length } }
    }

    const [
      holderType,
      holderId,
      holderLabel,
      expiresAt,
      updatedAt,
      techKey,
      leaseId,
      condType,
      condId,
    ] = args
    const requiresCommitted = sql.includes("AND state = 'committed'")
    const row = state.locks.find(
      (candidate) =>
        String(candidate.tech_key) === String(techKey) &&
        String(candidate.lease_id) === String(leaseId) &&
        String(candidate.holder_type) === String(condType) &&
        String(candidate.holder_id) === String(condId) &&
        (!requiresCommitted || String(candidate.state) === 'committed')
    )
    if (!row) return { success: true, meta: { changes: 0 } }
    row.holder_type = holderType
    row.holder_id = holderId
    row.holder_label = holderLabel
    row.state = 'committed'
    row.expires_at = expiresAt
    row.updated_at = updatedAt
    return { success: true, meta: { changes: 1 } }
  }

  function executeDelete(sql, args) {
    assertLockTable()
    const before = state.locks.length

    if (sql === 'DELETE FROM technician_locks WHERE lease_id = ?') {
      const lease = String(args[0])
      state.locks = state.locks.filter((row) => String(row.lease_id) !== lease)
    } else if (sql.startsWith('DELETE FROM technician_locks WHERE lease_id = ? AND tech_key IN (')) {
      const keyMatch = sql.match(/tech_key IN \(([^)]*)\)/)
      const keyCount = keyMatch[1].split(',').length
      const lease = String(args[0])
      const keys = new Set(args.slice(1, 1 + keyCount).map(String))
      state.locks = state.locks.filter(
        (row) => !(String(row.lease_id) === lease && keys.has(String(row.tech_key)))
      )
    } else if (sql.includes('WHERE tech_key = ? AND lease_id = ?')) {
      const key = String(args[0])
      const lease = String(args[1])
      state.locks = state.locks.filter(
        (row) => !(String(row.tech_key) === key && String(row.lease_id) === lease)
      )
    } else if (sql.includes('WHERE holder_type = ? AND holder_id IN (')) {
      const idMatch = sql.match(/holder_id IN \(([^)]*)\)/)
      const idCount = idMatch[1].split(',').length
      let cursor = 1
      const holderType = String(args[0]).trim().toUpperCase()
      const ids = new Set(args.slice(cursor, cursor + idCount).map((id) => String(id).trim()))
      cursor += idCount
      let leaseFilter = null
      let committedOnly = false
      if (sql.includes('AND lease_id = ?')) {
        leaseFilter = String(args[cursor])
        cursor += 1
      } else if (sql.includes("AND state = 'committed'")) {
        committedOnly = true
      }
      let keyFilter = null
      let impossible = false
      if (sql.includes('AND tech_key IN (')) {
        const keyMatch = sql.match(/tech_key IN \(([^)]*)\)/)
        const keyCount = keyMatch[1].split(',').length
        keyFilter = new Set(args.slice(cursor, cursor + keyCount).map((key) => String(key)))
        cursor += keyCount
      } else if (sql.includes('AND 1 = 0')) {
        impossible = true
      }
      if (!impossible) {
        state.locks = state.locks.filter((row) => {
          if (String(row.holder_type || '').trim().toUpperCase() !== holderType) return true
          if (!ids.has(String(row.holder_id ?? '').trim())) return true
          if (leaseFilter !== null && String(row.lease_id) !== leaseFilter) return true
          if (committedOnly && String(row.state) !== 'committed') return true
          if (keyFilter && !keyFilter.has(String(row.tech_key))) return true
          return false
        })
      }
    }

    return { success: true, meta: { changes: before - state.locks.length } }
  }

  function selectStatement(sql, args) {
    if (sql.startsWith('SELECT role, status, permissions')) {
      return [{ role: state.role, status: state.status, permissions: permissionsJson, token_version: 0 }]
    }
    if (sql.startsWith('SELECT * FROM technician_locks')) {
      return selectLocks(sql, args)
    }
    if (sql.startsWith('SELECT * FROM workorders')) {
      if (state.failPrefilter && sql.includes(' WHERE ')) throw new Error('prefilter boom')
      return state.workorders.map((row) => ({ ...row }))
    }
    if (sql.startsWith('SELECT * FROM repair_requests')) {
      if (state.failPrefilter && sql.includes(' WHERE ')) throw new Error('prefilter boom')
      return state.repairRequests.map((row) => ({ ...row }))
    }
    return []
  }

  function makeBound(sql, args) {
    return {
      sql,
      args,
      async first() {
        const rows = selectStatement(sql, args)
        return rows.length > 0 ? rows[0] : null
      },
      async all() {
        return { results: selectStatement(sql, args) }
      },
      async run() {
        if (sql.startsWith('INSERT INTO technician_locks')) return executeInsert(sql, args)
        if (sql.startsWith('UPDATE technician_locks')) return executeUpdate(sql, args)
        if (sql.startsWith('DELETE FROM technician_locks')) return executeDelete(sql, args)
        return { success: true, meta: { changes: 0 } }
      },
    }
  }

  const db = {
    prepare(sql) {
      state.prepared.push(sql)
      return {
        bind(...args) {
          state.statements.push({ sql, args })
          return makeBound(sql, args)
        },
        async all() {
          return makeBound(sql, []).all()
        },
        async first() {
          return makeBound(sql, []).first()
        },
        async run() {
          return makeBound(sql, []).run()
        },
      }
    },
  }

  return { db, state }
}

function makeRequest(body, token) {
  return {
    json: async () => body,
    headers: {
      get: (key) => (key.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : null),
    },
    url: 'https://x.test/api/d1/tech-lock',
  }
}

function makeBadJsonRequest(token) {
  return {
    json: async () => {
      throw new Error('Unexpected token')
    },
    headers: {
      get: (key) => (key.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : null),
    },
    url: 'https://x.test/api/d1/tech-lock',
  }
}

async function post(body, db, token, envOverrides = {}) {
  const res = await onRequestPost({
    request: makeRequest(body, token),
    env: { AUTH_SECRET, DB: db, ...envOverrides },
  })
  return { res, body: await res.json() }
}

async function tokenFor(role = 'admin', uid = 'u1') {
  return createAuthToken({ AUTH_SECRET }, { uid, role })
}

function claimBody(overrides = {}) {
  return {
    action: 'claim',
    holderType: 'WORK_ORDER',
    holderId: 'job-1',
    holderLabel: 'MC1 KI1',
    techs: ['Somchai'],
    ...overrides,
  }
}

describe('tech-lock v2 pure helpers', () => {
  it('normalizes tech names up to 200 chars and collapses whitespace for the key', () => {
    expect(normalizeTechName('  Somchai   A ')).toEqual({ name: 'Somchai   A', key: 'somchai a' })
    expect(normalizeTechName('A'.repeat(200)).key).toBe('a'.repeat(200))
    expect(normalizeTechName('A'.repeat(201)).error).toBeTruthy()
    expect(normalizeTechName('   ').error).toBeTruthy()
    expect(normalizeTechName(123).error).toBeTruthy()
  })

  it('parses comma-separated technician lists into normalized keys', () => {
    expect(parseTechnicianKeys('Somchai,  Malee  A , ,')).toEqual(['somchai', 'malee a'])
    expect(parseTechnicianKeys(['A, B', 'c'])).toEqual(['a', 'b', 'c'])
    expect(parseTechnicianKeys(null)).toEqual([])
  })

  it('mirrors timeline status canonicalization and EASY repair metadata', () => {
    expect(canonicalizeTimelineStatus('')).toBe('IN_PROGRESS')
    expect(canonicalizeTimelineStatus('legacy-status')).toBe('IN_PROGRESS')
    expect(canonicalizeTimelineStatus('กำลังทำ')).toBe('IN_PROGRESS')
    expect(canonicalizeTimelineStatus('COMPLETED')).toBe('COMPLETED')
    expect(canonicalizeTimelineStatus('เสร็จสิ้น')).toBe('COMPLETED')
    expect(canonicalizeTimelineStatus('ยกเลิก')).toBe('CANCELLED')
    expect(canonicalizeTimelineStatus('อนุมัติแล้ว')).toBe('APPROVED')
    expect(canonicalizeTimelineStatus('รออะไหล่')).toBe('WAITING_PARTS')

    expect(isActiveWorkOrderStatus('IN_PROGRESS')).toBe(true)
    expect(isActiveWorkOrderStatus('กำลังทำ')).toBe(true)
    expect(isActiveWorkOrderStatus('')).toBe(true)
    expect(isActiveWorkOrderStatus('WAITING_TECH')).toBe(false)
    expect(isActiveWorkOrderStatus('COMPLETED')).toBe(false)
    expect(isActiveRepairStatus('APPROVED')).toBe(true)
    expect(isActiveRepairStatus('อนุมัติแล้ว')).toBe(true)
    expect(isActiveRepairStatus('PENDING')).toBe(false)
    expect(isActiveRepairStatus('COMPLETED')).toBe(false)

    expect(resolveRepairType({ problem_description: '<!--PROD:{"repair_type":"EASY"}-->\nfix' })).toBe('EASY')
    expect(resolveRepairType({ approved_by: 'งานง่าย' })).toBe('EASY')
    expect(resolveRepairType({ repair_type: 'COMPLEX' })).toBe('COMPLEX')
  })

  it('parses holder aliases trimmed/deduped and truncates long labels', () => {
    const parsed = parseTechLockBody({
      action: 'claim',
      holderType: 'work_order',
      holderId: ' job-1 ',
      holderAliases: [' alias-1 ', 'alias-1', 'alias-2', '  '],
      holderLabel: `  ${'L'.repeat(260)}  `,
      techs: ['A'],
    })
    expect(parsed.error).toBeUndefined()
    expect(parsed.value.holderType).toBe('WORK_ORDER')
    expect(parsed.value.holderId).toBe('job-1')
    expect(parsed.value.holderAliases).toEqual(['alias-1', 'alias-2'])
    expect(parsed.value.holderLabel).toHaveLength(200)
    expect(parsed.value.holderLabel).toBe('L'.repeat(200))
  })
})

describe('tech-lock endpoint auth and validation', () => {
  it('rejects missing and invalid tokens with 401', async () => {
    for (const token of ['', 'bad.token']) {
      const { db, state } = makeDb()
      const { res } = await post(claimBody(), db, token)
      expect(res.status).toBe(401)
      expect(state.locks).toHaveLength(0)
    }
  })

  it('denies viewers and inactive users', async () => {
    const viewerToken = await tokenFor('viewer', 'u-view')
    const viewer = makeDb({ role: 'viewer' })
    expect((await post(claimBody(), viewer.db, viewerToken)).res.status).toBe(403)

    const inactiveToken = await tokenFor('admin', 'u-inactive')
    const inactive = makeDb({ role: 'admin', status: 'inactive' })
    expect((await post(claimBody(), inactive.db, inactiveToken)).res.status).toBe(401)
  })

  it('denies a technician without add/edit on workorders/repair/technicians', async () => {
    const { db, state } = makeDb({
      role: 'technician',
      permissions: { workorders: ['view'], repair: ['view'], technicians: ['view'] },
    })
    const token = await tokenFor('technician', 'u-tech')
    const { res } = await post(claimBody(), db, token)
    expect(res.status).toBe(403)
    expect(state.locks).toHaveLength(0)
  })

  it('allows admins and non-admins with menu add/edit', async () => {
    const adminToken = await tokenFor('admin', 'u-admin')
    const adminDb = makeDb({ role: 'admin' })
    const adminRes = await post(claimBody(), adminDb.db, adminToken)
    expect(adminRes.res.status).toBe(200)

    const techToken = await tokenFor('technician', 'u-tech')
    const techDb = makeDb({
      role: 'technician',
      permissions: { technicians: ['view', 'edit'] },
    })
    const techRes = await post(
      claimBody({ holderType: 'REPAIR', holderId: 'RR-1', techs: ['Malee'] }),
      techDb.db,
      techToken
    )
    expect(techRes.res.status).toBe(200)
    expect(techDb.state.locks[0]).toEqual(
      expect.objectContaining({ tech_key: 'malee', holder_type: 'REPAIR', holder_id: 'RR-1' })
    )
  })

  it('denies technicians-only users from INTERRUPTION locks but allows workorders editors', async () => {
    const techToken = await tokenFor('technician', 'u-tech-int')
    const techDb = makeDb({
      role: 'technician',
      permissions: { technicians: ['view', 'edit'] },
    })
    const denied = await post(
      claimBody({ holderType: 'INTERRUPTION', holderId: 'INT-FAKE', techs: ['Somchai'] }),
      techDb.db,
      techToken
    )
    expect(denied.res.status).toBe(403)
    expect(techDb.state.locks).toHaveLength(0)

    const woToken = await tokenFor('technician', 'u-wo-int')
    const woDb = makeDb({
      role: 'technician',
      permissions: { workorders: ['view', 'edit'] },
    })
    const allowed = await post(
      claimBody({ holderType: 'INTERRUPTION', holderId: 'INT-REAL', techs: ['Somchai'] }),
      woDb.db,
      woToken
    )
    expect(allowed.res.status).toBe(200)
    expect(woDb.state.locks).toHaveLength(1)
  })

  it('rejects malformed JSON bodies with 400', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb()
    const res = await onRequestPost({
      request: makeBadJsonRequest(token),
      env: { AUTH_SECRET, DB: db },
    })
    expect(res.status).toBe(400)
    expect(state.locks).toHaveLength(0)
  })

  it('rejects invalid body fields with 400 and performs no writes', async () => {
    const token = await tokenFor('admin')
    const cases = [
      {},
      { action: 'bogus', holderType: 'WORK_ORDER', holderId: 'job-1', techs: ['A'] },
      { action: 'claim', holderType: 'MACHINE', holderId: 'job-1', techs: ['A'] },
      { action: 'claim', holderType: 'WORK_ORDER', techs: ['A'] },
      { action: 'claim', holderType: 'WORK_ORDER', holderId: 'x'.repeat(201), techs: ['A'] },
      {
        action: 'claim',
        holderType: 'WORK_ORDER',
        holderId: 'job-1',
        holderLabel: 123,
        techs: ['A'],
      },
      {
        action: 'claim',
        holderType: 'WORK_ORDER',
        holderId: 'job-1',
        holderAliases: 'alias',
        techs: ['A'],
      },
      {
        action: 'claim',
        holderType: 'WORK_ORDER',
        holderId: 'job-1',
        holderAliases: Array.from({ length: 11 }, (_, i) => `a${i}`),
        techs: ['A'],
      },
      {
        action: 'claim',
        holderType: 'WORK_ORDER',
        holderId: 'job-1',
        holderAliases: ['x'.repeat(201)],
        techs: ['A'],
      },
      { action: 'claim', holderType: 'WORK_ORDER', holderId: 'job-1' },
      { action: 'claim', holderType: 'WORK_ORDER', holderId: 'job-1', techs: [] },
      { action: 'claim', holderType: 'WORK_ORDER', holderId: 'job-1', techs: 'Somchai' },
      { action: 'claim', holderType: 'WORK_ORDER', holderId: 'job-1', techs: ['   '] },
      { action: 'claim', holderType: 'WORK_ORDER', holderId: 'job-1', techs: ['x'.repeat(201)] },
      {
        action: 'claim',
        holderType: 'WORK_ORDER',
        holderId: 'job-1',
        techs: Array.from({ length: 51 }, (_, i) => `Tech ${i}`),
      },
      { action: 'commit', holderType: 'WORK_ORDER', holderId: 'job-1', techs: ['A'] },
      { action: 'release', holderType: 'WORK_ORDER', holderId: 'job-1', techs: 'A' },
    ]

    for (const body of cases) {
      const { db, state } = makeDb()
      const { res } = await post(body, db, token)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(state.locks).toHaveLength(0)
    }
  })

  it('accepts tech names up to 200 chars and truncates long holder labels', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb()
    const longTech = 'T'.repeat(200)
    const longLabel = `  ${'L'.repeat(260)}  `
    const { res, body } = await post(
      claimBody({ holderLabel: longLabel, techs: [longTech] }),
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.claimed).toEqual([longTech])
    expect(state.locks).toHaveLength(1)
    expect(state.locks[0].tech_name).toHaveLength(200)
    expect(state.locks[0].holder_label).toBe('L'.repeat(200))
  })

  it('accepts a 110+ char tech name (up to 200)', async () => {
    const token = await tokenFor('admin')
    const { db } = makeDb()
    const tech = ' technician-name-'.repeat(7).slice(0, 120).trim()
    expect(tech.length).toBeGreaterThan(110)
    expect(tech.length).toBeLessThanOrEqual(200)
    const { res } = await post(claimBody({ techs: [tech] }), db, token)
    expect(res.status).toBe(200)
  })
})

describe('tech-lock claim', () => {
  it('inserts a pending lock with a lease and returns newlyClaimed/expiresAt', async () => {
    const token = await tokenFor('technician', 'u-tech')
    const { db, state } = makeDb({
      role: 'technician',
      permissions: { workorders: ['view', 'edit'] },
    })
    const before = Date.now()
    const { res, body } = await post(
      claimBody({
        holderId: 'job-1',
        holderLabel: 'MC1 KI1',
        techs: ['  Somchai   A ', 'Malee'],
      }),
      db,
      token
    )
    const after = Date.now()

    expect(res.status, JSON.stringify(body)).toBe(200)
    expect(body.data).toEqual(
      expect.objectContaining({
        ok: true,
        claimed: ['Somchai   A', 'Malee'],
        newlyClaimed: ['Somchai   A', 'Malee'],
        alreadyOwned: [],
      })
    )
    expect(body.data.leaseId).toMatch(/^[0-9a-f-]{36}$/i)
    const expiresMs = Date.parse(body.data.expiresAt)
    expect(expiresMs).toBeGreaterThanOrEqual(before + 120 * 1000)
    expect(expiresMs).toBeLessThanOrEqual(after + 120 * 1000)

    expect(state.locks).toHaveLength(2)
    const somchai = state.locks.find((row) => row.tech_key === 'somchai a')
    expect(somchai).toEqual(
      expect.objectContaining({
        tech_name: 'Somchai   A',
        holder_type: 'WORK_ORDER',
        holder_id: 'job-1',
        holder_label: 'MC1 KI1',
        lease_id: body.data.leaseId,
        state: 'pending',
        expires_at: body.data.expiresAt,
      })
    )
    expect(somchai.acquired_at).toBeTruthy()
    expect(somchai.updated_at).toBeTruthy()
    expect(
      state.prepared.some(
        (sql) =>
          sql.includes('INSERT INTO technician_locks') &&
          sql.includes('ON CONFLICT(tech_key) DO NOTHING')
      )
    ).toBe(true)
  })

  it('deduplicates tech names within one request', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb()
    const { res, body } = await post(
      claimBody({ holderId: 'job-dup', techs: ['A', ' a ', 'B'] }),
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.claimed).toEqual(['A', 'B'])
    expect(body.data.newlyClaimed).toEqual(['A', 'B'])
    expect(state.locks).toHaveLength(2)
  })

  it('keeps a committed lock for the same holder unchanged and reports alreadyOwned', async () => {
    const token = await tokenFor('admin')
    const original = lockRow({
      tech_key: 'somchai',
      holder_id: 'job-1',
      lease_id: 'lease-existing',
      state: 'committed',
      expires_at: null,
      acquired_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    })
    const { db, state } = makeDb({ locks: [original] })
    const { res, body } = await post(
      claimBody({ holderId: 'job-1', techs: ['Somchai'] }),
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.alreadyOwned).toEqual(['Somchai'])
    expect(body.data.newlyClaimed).toEqual([])
    expect(body.data.leaseId).not.toBe('lease-existing')
    expect(state.locks[0]).toEqual(original)
  })

  it('keeps a pending unexpired lock for the same holder unchanged', async () => {
    const token = await tokenFor('admin')
    const original = lockRow({
      tech_key: 'somchai',
      holder_id: 'job-1',
      lease_id: 'lease-existing',
      state: 'pending',
      expires_at: futureIso(30000),
    })
    const { db, state } = makeDb({ locks: [original] })
    const { res, body } = await post(
      claimBody({ holderId: 'job-1', techs: ['Somchai'] }),
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.alreadyOwned).toEqual(['Somchai'])
    expect(body.data.newlyClaimed).toEqual([])
    expect(state.locks[0]).toEqual(original)
  })

  it('returns the existing lease for an unexpired same-holder pending lock so commit stays consistent', async () => {
    const token = await tokenFor('admin')
    const original = lockRow({
      tech_key: 'somchai',
      holder_id: 'job-1',
      lease_id: 'lease-existing',
      state: 'pending',
      expires_at: futureIso(30000),
    })
    const { db, state } = makeDb({ locks: [original] })
    const { res, body } = await post(
      claimBody({ holderId: 'job-1', techs: ['Somchai'] }),
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.alreadyOwned).toEqual(['Somchai'])
    expect(body.data.newlyClaimed).toEqual([])
    expect(body.data.leaseId).toBe('lease-existing')
    expect(body.data.expiresAt).toBe(original.expires_at)
    expect(state.locks[0]).toEqual(original)

    const commit = await post(
      {
        action: 'commit',
        holderType: 'WORK_ORDER',
        holderId: 'job-1',
        techs: ['Somchai'],
        leaseId: body.data.leaseId,
      },
      db,
      token
    )
    expect(commit.res.status).toBe(200)
    expect(state.locks[0]).toEqual(expect.objectContaining({
      state: 'committed',
      holder_type: 'WORK_ORDER',
      holder_id: 'job-1',
    }))
  })

  it('renews same-holder pending rows alongside newly claimed techs so the batch lease commits', async () => {
    const token = await tokenFor('admin')
    const existing = lockRow({
      tech_key: 'somchai',
      holder_id: 'job-1',
      lease_id: 'lease-existing',
      state: 'pending',
      expires_at: futureIso(30000),
    })
    const { db, state } = makeDb({ locks: [existing] })
    const claim = await post(
      claimBody({ holderId: 'job-1', techs: ['Somchai', 'Malee'] }),
      db,
      token
    )
    expect(claim.res.status).toBe(200)
    expect(claim.body.data.newlyClaimed).toEqual(['Somchai', 'Malee'])
    expect(claim.body.data.alreadyOwned).toEqual([])
    expect(claim.body.data.leaseId).toBeTruthy()
    expect(claim.body.data.leaseId).not.toBe('lease-existing')
    expect(state.locks).toHaveLength(2)
    expect(state.locks.every((row) => row.lease_id === claim.body.data.leaseId)).toBe(true)

    const commit = await post(
      {
        action: 'commit',
        holderType: 'WORK_ORDER',
        holderId: 'job-1',
        techs: ['Somchai', 'Malee'],
        leaseId: claim.body.data.leaseId,
      },
      db,
      token
    )
    expect(commit.res.status).toBe(200)
    expect(state.locks.every((row) => row.state === 'committed')).toBe(true)
  })

  it('renews an expired own pending lock with a new lease and newlyClaimed', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      locks: [
        lockRow({
          tech_key: 'somchai',
          holder_id: 'job-1',
          lease_id: 'lease-old',
          state: 'pending',
          expires_at: pastIso(),
          acquired_at: '2026-12-01T00:00:00.000Z',
          updated_at: '2026-12-01T00:00:00.000Z',
        }),
      ],
    })
    const { res, body } = await post(
      claimBody({ holderId: 'job-1', techs: ['Somchai'] }),
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.newlyClaimed).toEqual(['Somchai'])
    expect(body.data.alreadyOwned).toEqual([])
    expect(state.locks).toHaveLength(1)
    expect(state.locks[0].lease_id).toBe(body.data.leaseId)
    expect(state.locks[0].lease_id).not.toBe('lease-old')
    expect(state.locks[0].state).toBe('pending')
    expect(state.locks[0].expires_at).toBe(body.data.expiresAt)
    expect(state.locks[0].acquired_at).not.toBe('2026-12-01T00:00:00.000Z')
    expect(
      state.prepared.some(
        (sql) => sql === 'DELETE FROM technician_locks WHERE tech_key = ? AND lease_id = ?'
      )
    ).toBe(true)
  })

  it('consolidates/rekeys a Job_ID alias lock to the canonical work-order row id', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [
        {
          id: 'wo-row-1',
          WO_ID: 'WO-1',
          Job_ID: 'JOB-1',
          Status: 'IN_PROGRESS',
          Tech: 'Somchai',
          MC: 'MC1',
          KI: 'KI1',
        },
      ],
      locks: [
        lockRow({
          tech_key: 'somchai',
          holder_type: 'WORK_ORDER',
          holder_id: 'JOB-1',
          lease_id: 'lease-old',
          state: 'pending',
          expires_at: pastIso(),
        }),
      ],
    })
    const { res, body } = await post(
      claimBody({ holderId: 'WO-1', holderLabel: 'MC1 KI1', techs: ['Somchai'] }),
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.newlyClaimed).toEqual(['Somchai'])
    expect(state.locks).toHaveLength(1)
    expect(state.locks[0]).toEqual(
      expect.objectContaining({
        holder_type: 'WORK_ORDER',
        holder_id: 'wo-row-1',
        lease_id: body.data.leaseId,
      })
    )
  })

  it('treats a linked RR lock as the same logical holder for ownership and live-scan exemption', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [
        {
          id: 'wo-link-1',
          WO_ID: 'WO-RR2026-0001',
          Status: 'IN_PROGRESS',
          Tech: 'Somchai',
          MC: 'MC7',
          KI: 'KI7',
        },
      ],
      repairRequests: [
        {
          id: 'rr-link-1',
          request_no: 'RR2026-0001',
          status: 'IN_PROGRESS',
          technician_name: 'Somchai',
          repair_type: 'COMPLEX',
        },
      ],
      locks: [
        lockRow({
          tech_key: 'somchai',
          holder_type: 'REPAIR',
          holder_id: 'rr-link-1',
          lease_id: 'lease-old',
          state: 'pending',
          expires_at: pastIso(),
        }),
      ],
    })
    const { res, body } = await post(
      claimBody({ holderId: 'wo-link-1', holderLabel: 'MC7 KI7', techs: ['Somchai'] }),
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.newlyClaimed).toEqual(['Somchai'])
    expect(state.locks).toHaveLength(1)
    expect(state.locks[0]).toEqual(
      expect.objectContaining({
        holder_type: 'WORK_ORDER',
        holder_id: 'wo-link-1',
        lease_id: body.data.leaseId,
      })
    )
  })

  it('exempts a linked work order when claiming from the repair request side', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [
        {
          id: 'wo-link-2',
          WO_ID: 'WO-RR2026-0002',
          Status: 'IN_PROGRESS',
          Tech: 'Malee',
          MC: 'MC8',
          KI: 'KI8',
        },
      ],
      repairRequests: [
        {
          id: 'rr-link-2',
          request_no: 'RR2026-0002',
          status: 'APPROVED',
          technician_name: 'Malee',
          repair_type: 'COMPLEX',
        },
      ],
      locks: [
        lockRow({
          tech_key: 'malee',
          tech_name: 'Malee',
          holder_type: 'WORK_ORDER',
          holder_id: 'wo-link-2',
          lease_id: 'lease-old',
          state: 'pending',
          expires_at: pastIso(),
        }),
      ],
    })
    const { res, body } = await post(
      claimBody({
        holderType: 'REPAIR',
        holderId: 'RR2026-0002',
        holderLabel: 'RR2026-0002',
        techs: ['Malee'],
      }),
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.newlyClaimed).toEqual(['Malee'])
    expect(state.locks[0]).toEqual(
      expect.objectContaining({
        holder_type: 'REPAIR',
        holder_id: 'rr-link-2',
        lease_id: body.data.leaseId,
      })
    )
  })

  it('does not treat an unverified holderAlias as ownership of a fresh pending lock', async () => {
    const token = await tokenFor('admin')
    const original = lockRow({
      tech_key: 'somchai',
      holder_type: 'WORK_ORDER',
      holder_id: 'legacy-alias',
      holder_label: 'Victim',
      lease_id: 'lease-old',
      state: 'pending',
      expires_at: futureIso(),
    })
    const { db, state } = makeDb({ locks: [original] })
    const { res, body } = await post(
      claimBody({
        holderId: 'job-new',
        holderAliases: ['legacy-alias', '  legacy-alias  '],
        techs: ['Somchai'],
      }),
      db,
      token
    )
    expect(res.status).toBe(409)
    expect(body.error).toBe('TECH_BUSY')
    expect(body.conflicts).toEqual([
      {
        tech: 'Somchai',
        holderType: 'WORK_ORDER',
        holderId: 'legacy-alias',
        holderLabel: 'Victim',
      },
    ])
    expect(state.locks).toEqual([original])
  })

  it('ignores client holderAliases that resolve to a victim row for ownership and live-scan exemption', async () => {
    const token = await tokenFor('admin')
    const victimLock = lockRow({
      tech_key: 'somchai',
      holder_type: 'WORK_ORDER',
      holder_id: 'wo-victim',
      holder_label: 'MCV KIV',
      lease_id: 'lease-victim',
      state: 'committed',
      expires_at: null,
    })
    const scenarios = [
      {
        holderId: 'wo-own',
        ownWorkorders: [
          { id: 'wo-own', Status: 'IN_PROGRESS', Tech: 'Malee', MC: 'MC1', KI: 'KI1' },
        ],
      },
      { holderId: 'job-new', ownWorkorders: [] },
    ]
    for (const scenario of scenarios) {
      const { db, state } = makeDb({
        locks: [victimLock],
        workorders: [
          ...scenario.ownWorkorders,
          { id: 'wo-victim', WO_ID: 'WO-VICTIM', Status: 'IN_PROGRESS', Tech: 'Somchai', MC: 'MCV', KI: 'KIV' },
        ],
      })
      const { res, body } = await post(
        claimBody({
          holderId: scenario.holderId,
          holderAliases: ['wo-victim', 'WO-VICTIM'],
          techs: ['Somchai'],
        }),
        db,
        token
      )
      expect(res.status, scenario.holderId).toBe(409)
      expect(body.error).toBe('TECH_BUSY')
      expect(body.conflicts).toEqual([
        {
          tech: 'Somchai',
          holderType: 'WORK_ORDER',
          holderId: 'wo-victim',
          holderLabel: 'MCV KIV',
        },
      ])
      expect(state.locks).toEqual([victimLock])
    }
  })

  it('never evicts another holder fresh pending lock', async () => {
    const token = await tokenFor('admin')
    const original = lockRow({
      tech_key: 'somchai',
      holder_id: 'job-old',
      holder_label: 'MC0 KI0',
      lease_id: 'lease-old',
      state: 'pending',
      expires_at: futureIso(),
    })
    const { db, state } = makeDb({
      locks: [original],
      // Even if the holder row is missing, a fresh pending lease is never evicted.
      workorders: [],
    })
    const { res, body } = await post(
      claimBody({ holderId: 'job-new', techs: ['Somchai', 'Malee'] }),
      db,
      token
    )
    expect(res.status).toBe(409)
    expect(body).toEqual({
      data: null,
      error: 'TECH_BUSY',
      conflicts: [
        {
          tech: 'Somchai',
          holderType: 'WORK_ORDER',
          holderId: 'job-old',
          holderLabel: 'MC0 KI0',
        },
      ],
    })
    expect(state.locks).toEqual([original])
  })

  it('evicts another holder stale committed lock when row is missing, finished, or no longer holds tech', async () => {
    const token = await tokenFor('admin')
    const scenarios = [
      { workorders: [] },
      {
        workorders: [
          { id: 'job-old', WO_ID: 'JOB-OLD', Status: 'COMPLETED', Tech: 'Somchai' },
        ],
      },
      {
        workorders: [
          { id: 'job-old', WO_ID: 'JOB-OLD', Status: 'IN_PROGRESS', Tech: 'Someone Else' },
        ],
      },
      {
        workorders: [
          {
            id: 'job-old',
            WO_ID: 'JOB-OLD',
            Status: 'IN_PROGRESS',
            Tech: 'Somchai',
            IsDeleted: true,
          },
        ],
      },
    ]
    for (const fixture of scenarios) {
      const { db, state } = makeDb({
        locks: [
          lockRow({
            holder_id: 'job-old',
            lease_id: 'lease-stale',
            state: 'committed',
            expires_at: null,
          }),
        ],
        ...fixture,
      })
      const { res, body } = await post(
        claimBody({ holderId: 'job-new', techs: ['Somchai'] }),
        db,
        token
      )
      expect(res.status, JSON.stringify(fixture)).toBe(200)
      expect(body.data.newlyClaimed).toEqual(['Somchai'])
      expect(state.locks).toHaveLength(1)
      expect(state.locks[0]).toEqual(
        expect.objectContaining({
          tech_key: 'somchai',
          holder_id: 'job-new',
          lease_id: body.data.leaseId,
        })
      )
    }
  })

  it('evicts stale repair locks (finished, EASY, deleted, tech removed) with compare-and-delete by lease', async () => {
    const token = await tokenFor('admin')
    const scenarios = [
      { repairRequests: [] },
      {
        repairRequests: [
          {
            id: 'rr-old',
            request_no: 'RR-OLD',
            status: 'COMPLETED',
            technician_name: 'Malee',
            repair_type: 'COMPLEX',
          },
        ],
      },
      {
        repairRequests: [
          {
            id: 'rr-old',
            request_no: 'RR-OLD',
            status: 'APPROVED',
            technician_name: 'Malee',
            repair_type: 'EASY',
          },
        ],
      },
      {
        repairRequests: [
          {
            id: 'rr-old',
            request_no: 'RR-OLD',
            status: 'APPROVED',
            technician_name: 'Somchai',
            repair_type: 'COMPLEX',
          },
        ],
      },
    ]
    for (const fixture of scenarios) {
      const { db, state } = makeDb({
        locks: [
          lockRow({
            tech_key: 'malee',
            tech_name: 'Malee',
            holder_type: 'REPAIR',
            holder_id: 'rr-old',
            holder_label: 'RR-OLD',
            lease_id: 'lease-stale',
            state: 'committed',
            expires_at: null,
          }),
        ],
        ...fixture,
      })
      const { res, body } = await post(
        claimBody({
          holderType: 'REPAIR',
          holderId: 'RR-NEW',
          holderLabel: 'RR-NEW',
          techs: ['Malee'],
        }),
        db,
        token
      )
      expect(res.status, JSON.stringify(fixture)).toBe(200)
      expect(body.data.newlyClaimed).toEqual(['Malee'])
      expect(state.locks).toHaveLength(1)
      expect(state.locks[0]).toEqual(
        expect.objectContaining({
          tech_key: 'malee',
          holder_type: 'REPAIR',
          holder_id: 'RR-NEW',
          lease_id: body.data.leaseId,
        })
      )
    }
  })

  it('treats pending locks with missing or invalid expires_at as expired', async () => {
    const token = await tokenFor('admin')
    for (const expiresAt of [null, undefined, 'not-a-date']) {
      const { db, state } = makeDb({
        locks: [
          lockRow({
            tech_key: 'somchai',
            holder_id: 'job-old',
            lease_id: 'lease-stale',
            state: 'pending',
            expires_at: expiresAt,
          }),
        ],
        workorders: [],
      })
      const { res, body } = await post(
        claimBody({ holderId: 'job-new', techs: ['Somchai'] }),
        db,
        token
      )
      expect(res.status, String(expiresAt)).toBe(200)
      expect(body.data.newlyClaimed).toEqual(['Somchai'])
      expect(state.locks).toHaveLength(1)
      expect(state.locks[0]).toEqual(
        expect.objectContaining({
          tech_key: 'somchai',
          holder_id: 'job-new',
          lease_id: body.data.leaseId,
          state: 'pending',
        })
      )
    }

    const active = makeDb({
      locks: [
        lockRow({
          tech_key: 'somchai',
          holder_id: 'job-old',
          holder_label: 'MC0 KI0',
          lease_id: 'lease-stale',
          state: 'pending',
          expires_at: null,
        }),
      ],
      workorders: [
        { id: 'job-old', Status: 'IN_PROGRESS', Tech: 'Somchai', MC: 'MC0', KI: 'KI0' },
      ],
    })
    const activeRes = await post(
      claimBody({ holderId: 'job-new', techs: ['Somchai'] }),
      active.db,
      token
    )
    expect(activeRes.res.status).toBe(409)
    expect(activeRes.body.conflicts[0]).toEqual({
      tech: 'Somchai',
      holderType: 'WORK_ORDER',
      holderId: 'job-old',
      holderLabel: 'MC0 KI0',
    })
    expect(active.state.locks[0].lease_id).toBe('lease-stale')
  })

  it('handles INTERRUPTION lock expiry: active future committed conflicts, expired committed is evicted', async () => {
    const token = await tokenFor('admin')
    const active = makeDb({
      workorders: [
        {
          id: 'wo-int-active',
          Status: 'WAITING_TECH',
          Comment: '<!--INTERRUPT_LOGS:[{"id":"int-old","is_active":true,"pulled_techs":["Somchai"]}]-->',
        },
      ],
      locks: [
        lockRow({
          holder_type: 'INTERRUPTION',
          holder_id: 'int-old',
          holder_label: 'Interruption 1',
          lease_id: 'lease-int',
          state: 'committed',
          expires_at: futureIso(24 * 60 * 60 * 1000),
        }),
      ],
    })
    const activeRes = await post(
      claimBody({ holderId: 'job-new', techs: ['Somchai'] }),
      active.db,
      token
    )
    expect(activeRes.res.status).toBe(409)
    expect(activeRes.body.conflicts[0]).toEqual({
      tech: 'Somchai',
      holderType: 'INTERRUPTION',
      holderId: 'int-old',
      holderLabel: 'Interruption 1',
    })
    expect(active.state.locks).toHaveLength(1)

    const expired = makeDb({
      locks: [
        lockRow({
          holder_type: 'INTERRUPTION',
          holder_id: 'int-old',
          lease_id: 'lease-int',
          state: 'committed',
          expires_at: pastIso(),
        }),
      ],
    })
    const expiredRes = await post(
      claimBody({ holderId: 'job-new', techs: ['Somchai'] }),
      expired.db,
      token
    )
    expect(expiredRes.res.status).toBe(200)
    expect(expiredRes.body.data.newlyClaimed).toEqual(['Somchai'])
    expect(expired.state.locks[0]).toEqual(
      expect.objectContaining({
        holder_type: 'WORK_ORDER',
        holder_id: 'job-new',
        lease_id: expiredRes.body.data.leaseId,
      })
    )
  })

  it('evicts a committed INTERRUPTION lock once its log is closed, its terminal-source log is stale, or its source work order is deleted', async () => {
    const token = await tokenFor('admin')
    const closedFixtures = [
      {
        workorders: [
          {
            id: 'wo-int-closed',
            Status: 'IN_PROGRESS',
            Comment: JSON.stringify({
              interruption_logs: [
                { id: 'int-closed', is_active: false, pulled_techs: ['Somchai'], end_time: '2026-12-15T02:00:00.000Z' },
              ],
            }),
          },
        ],
      },
      {
        workorders: [
          {
            id: 'wo-int-terminal',
            Status: 'COMPLETED',
            Comment: JSON.stringify({
              interruption_logs: [{
                id: 'int-closed',
                is_active: true,
                pulled_techs: ['Somchai'],
                start_time: '2020-01-01T00:00:00.000Z',
              }],
            }),
          },
        ],
      },
      {
        workorders: [
          {
            id: 'wo-int-deleted',
            Status: 'IN_PROGRESS',
            IsDeleted: true,
            Comment: JSON.stringify({
              interruption_logs: [{ id: 'int-closed', is_active: true, pulled_techs: ['Somchai'] }],
            }),
          },
        ],
      },
      {
        workorders: [
          {
            id: 'wo-int-linked',
            Status: 'IN_PROGRESS',
            Comment: JSON.stringify({
              interruption_logs: [
                { id: 'int-closed', is_active: true, pulled_techs: ['Somchai'], target_job_id: 'wo-other' },
              ],
            }),
          },
        ],
      },
      { workorders: [] },
    ]
    for (const fixture of closedFixtures) {
      const { db, state } = makeDb({
        ...fixture,
        locks: [
          lockRow({
            tech_key: 'somchai',
            tech_name: 'Somchai',
            holder_type: 'INTERRUPTION',
            holder_id: 'int-closed',
            holder_label: 'Interruption closed',
            lease_id: 'lease-int-closed',
            state: 'committed',
            expires_at: futureIso(24 * 60 * 60 * 1000),
          }),
        ],
      })
      const { res, body } = await post(
        claimBody({ holderId: 'job-new', techs: ['Somchai'] }),
        db,
        token
      )
      expect(res.status).toBe(200)
      expect(body.data.newlyClaimed).toEqual(['Somchai'])
      expect(state.locks[0]).toEqual(
        expect.objectContaining({
          holder_type: 'WORK_ORDER',
          holder_id: 'job-new',
          state: 'pending',
        })
      )
    }
  })

  it('FH-8: claim prefilter scans by holder/tech instead of loading full history', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [{ id: 'job-new', Status: 'IN_PROGRESS', Tech: '' }],
    })

    await post(claimBody({ holderId: 'job-new', techs: ['Somchai'] }), db, token, {
      TECH_LOCK_CONTEXT_MODE: 'prefilter',
    })

    const workSql = state.prepared.find((sql) => sql.startsWith('SELECT * FROM workorders'))
    const repairSql = state.prepared.find((sql) => sql.startsWith('SELECT * FROM repair_requests'))
    expect(workSql).toContain('WHERE')
    expect(workSql).toContain('id = ?')
    expect(workSql).toContain('Tech LIKE ?')
    expect(workSql).toContain('Comment LIKE ?')
    expect(repairSql).toContain('technician_name LIKE ?')
    expect(repairSql).toContain('problem_description LIKE ?')
  })

  it('BN-1 regression: expired pending INTERRUPTION lock still conflicts while its log is active', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [
        {
          id: 'wo-int-active',
          Status: 'IN_PROGRESS',
          Comment: JSON.stringify({
            interruption_logs: [
              { id: 'int-active', is_active: true, pulled_techs: ['Somchai'] },
            ],
          }),
        },
      ],
      locks: [
        lockRow({
          tech_key: 'somchai',
          tech_name: 'Somchai',
          holder_type: 'INTERRUPTION',
          holder_id: 'int-active',
          holder_label: 'Interruption active',
          lease_id: 'lease-int-expired',
          state: 'pending',
          expires_at: pastIso(),
        }),
      ],
    })
    const { res, body } = await post(
      claimBody({ holderId: 'job-new', techs: ['Somchai'] }),
      db,
      token
    )
    expect(res.status).toBe(409)
    expect(body.conflicts[0]).toEqual({
      tech: 'Somchai',
      holderType: 'INTERRUPTION',
      holderId: 'int-active',
      holderLabel: 'Interruption active',
    })
    expect(state.locks).toHaveLength(1)
    expect(state.locks[0].holder_id).toBe('int-active')
  })

  it('BN-1 regression: live active targetless interruption log conflicts even without a lock row', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [
        {
          id: 'wo-int-live',
          Status: 'IN_PROGRESS',
          MC: 'MC9',
          KI: 'KI9',
          Comment: JSON.stringify({
            interruption_logs: [
              { id: 'int-live', is_active: true, pulled_techs: ['Somchai'] },
            ],
          }),
        },
      ],
      locks: [],
    })
    const { res, body } = await post(
      claimBody({ holderId: 'job-new', techs: ['Somchai'] }),
      db,
      token
    )
    expect(res.status).toBe(409)
    expect(body.conflicts[0]).toEqual(
      expect.objectContaining({
        tech: 'Somchai',
        holderType: 'INTERRUPTION',
        holderId: 'int-live',
      })
    )
    expect(state.locks).toHaveLength(0)

    const own = makeDb({
      workorders: [
        {
          id: 'wo-int-live',
          Status: 'IN_PROGRESS',
          Comment: JSON.stringify({
            interruption_logs: [
              { id: 'int-live', is_active: true, pulled_techs: ['Somchai'] },
            ],
          }),
        },
      ],
      locks: [],
    })
    const ownRes = await post(
      claimBody({ holderType: 'INTERRUPTION', holderId: 'int-live', holderLabel: 'int-live', techs: ['Somchai'] }),
      own.db,
      token
    )
    expect(ownRes.res.status).toBe(200)
    expect(ownRes.body.data.newlyClaimed).toEqual(['Somchai'])
  })

  it('A4 residual: a fresh active log still conflicts after its source row turns terminal', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [
        {
          id: 'wo-int-terminal-fresh',
          Status: 'COMPLETED',
          Comment: JSON.stringify({
            interruption_logs: [{
              id: 'int-terminal-fresh',
              is_active: true,
              pulled_techs: ['Somchai'],
              start_time: new Date().toISOString(),
            }],
          }),
        },
      ],
      locks: [
        lockRow({
          tech_key: 'somchai',
          tech_name: 'Somchai',
          holder_type: 'INTERRUPTION',
          holder_id: 'int-terminal-fresh',
          holder_label: 'Interruption terminal fresh',
          lease_id: 'lease-int-terminal-fresh',
          state: 'pending',
          expires_at: pastIso(),
        }),
      ],
    })
    const { res, body } = await post(
      claimBody({ holderId: 'job-new', techs: ['Somchai'] }),
      db,
      token
    )

    expect(res.status).toBe(409)
    expect(body.conflicts[0]).toMatchObject({
      tech: 'Somchai',
      holderType: 'INTERRUPTION',
      holderId: 'int-terminal-fresh',
    })
    expect(state.locks).toHaveLength(1)
    expect(state.locks[0].holder_id).toBe('int-terminal-fresh')
  })

  it('BN-3 regression: legacy id-less interruption log matches the client composite holder id', async () => {
    const token = await tokenFor('admin')
    const legacyLog = {
      is_active: true,
      pulled_techs: ['Somchai'],
      start_time: '2026-12-15T08:00:00.000Z',
    }
    const workorders = [
      {
        id: 'wo-legacy-int',
        Status: 'IN_PROGRESS',
        Comment: JSON.stringify({ interruption_logs: [legacyLog] }),
      },
    ]
    const holderId = 'wo-legacy-int:2026-12-15T08:00:00.000Z'
    const withLock = makeDb({
      workorders,
      locks: [
        lockRow({
          tech_key: 'somchai',
          tech_name: 'Somchai',
          holder_type: 'INTERRUPTION',
          holder_id: holderId,
          holder_label: holderId,
          lease_id: 'lease-legacy',
          state: 'committed',
          expires_at: futureIso(),
        }),
      ],
    })
    const lockedClaim = await post(
      claimBody({ holderId: 'job-new', techs: ['Somchai'] }),
      withLock.db,
      token
    )
    expect(lockedClaim.res.status).toBe(409)
    expect(lockedClaim.body.conflicts[0]).toEqual(
      expect.objectContaining({
        tech: 'Somchai',
        holderType: 'INTERRUPTION',
        holderId,
      })
    )
    expect(withLock.state.locks[0].holder_id).toBe(holderId)

    const noLock = makeDb({ workorders, locks: [] })
    const liveClaim = await post(
      claimBody({ holderId: 'job-new', techs: ['Somchai'] }),
      noLock.db,
      token
    )
    expect(liveClaim.res.status).toBe(409)
    expect(liveClaim.body.conflicts[0]).toEqual(
      expect.objectContaining({
        tech: 'Somchai',
        holderType: 'INTERRUPTION',
        holderId,
      })
    )
  })

  it('scans live active work orders with blank/legacy/Thai statuses and ignores inactive/deleted rows', async () => {
    const token = await tokenFor('admin')
    for (const status of ['', 'OPEN', 'UNKNOWN-LEGACY', 'กำลังทำ', 'IN_PROGRESS']) {
      const { db, state } = makeDb({
        workorders: [
          { id: 'wo-busy', WO_ID: 'JOB-9', Status: status, Tech: 'Somchai', MC: 'MC9', KI: 'KI9' },
        ],
      })
      const { res, body } = await post(
        claimBody({ holderId: 'job-new', techs: ['somchai'] }),
        db,
        token
      )
      expect(res.status, status).toBe(409)
      expect(body.conflicts).toEqual([
        { tech: 'somchai', holderType: 'WORK_ORDER', holderId: 'wo-busy', holderLabel: 'MC9 KI9' },
      ])
      expect(state.locks).toHaveLength(0)
    }

    for (const fixture of [
      { workorders: [{ id: 'wo-paused', Status: 'WAITING_TECH', Tech: 'Somchai' }] },
      { workorders: [{ id: 'wo-wait-parts', Status: 'WAITING_PARTS', Tech: 'Somchai' }] },
      { workorders: [{ id: 'wo-pending', Status: 'PENDING', Tech: 'Somchai' }] },
      { workorders: [{ id: 'wo-done', Status: 'COMPLETED', Tech: 'Somchai' }] },
      { workorders: [{ id: 'wo-thai-done', Status: 'เสร็จสิ้น', Tech: 'Somchai' }] },
      { workorders: [{ id: 'wo-cancel', Status: 'ยกเลิก', Tech: 'Somchai' }] },
      { workorders: [{ id: 'wo-other', Status: 'IN_PROGRESS', Tech: 'Someone Else' }] },
      {
        workorders: [
          { id: 'wo-deleted', Status: 'IN_PROGRESS', Tech: 'Somchai', IsDeleted: true },
          { id: 'wo-deleted-2', Status: 'IN_PROGRESS', Tech: 'Somchai', deleted_at: '2026-12-01' },
        ],
      },
    ]) {
      const { db, state } = makeDb(fixture)
      const { res } = await post(claimBody({ holderId: 'job-new', techs: ['Malee'] }), db, token)
      expect(res.status, JSON.stringify(fixture)).toBe(200)
      expect(state.locks.map((row) => row.tech_key)).toEqual(['malee'])
    }
  })

  it('scans live active repair requests, ignores EASY/paused/finished/deleted rows', async () => {
    const token = await tokenFor('admin')
    for (const status of ['IN_PROGRESS', 'APPROVED', 'กำลังทำ', 'กำลังซ่อม', 'อนุมัติแล้ว', '']) {
      const { db } = makeDb({
        repairRequests: [
          {
            id: 'rr-1',
            request_no: 'RR-1',
            status,
            technician_name: 'Malee',
            repair_type: 'COMPLEX',
          },
        ],
      })
      const { res, body } = await post(
        claimBody({
          holderType: 'REPAIR',
          holderId: 'RR-NEW',
          techs: ['malee'],
        }),
        db,
        token
      )
      expect(res.status, status).toBe(409)
      expect(body.conflicts[0]).toEqual({
        tech: 'malee',
        holderType: 'REPAIR',
        holderId: 'rr-1',
        holderLabel: 'RR-1',
      })
    }

    for (const fixture of [
      {
        repairRequests: [
          {
            id: 'rr-easy',
            request_no: 'RR-EASY',
            status: 'APPROVED',
            technician_name: 'Malee',
            problem_description: '<!--PROD:{"repair_type":"EASY"}-->\nfix',
          },
        ],
      },
      {
        repairRequests: [
          {
            id: 'rr-easy-2',
            request_no: 'RR-EASY-2',
            status: 'APPROVED',
            technician_name: 'Malee',
            approved_by: 'งานง่าย',
          },
        ],
      },
      {
        repairRequests: [
          {
            id: 'rr-paused',
            request_no: 'RR-PAUSED',
            status: 'WAITING_PARTS',
            technician_name: 'Malee',
            repair_type: 'COMPLEX',
          },
        ],
      },
      {
        repairRequests: [
          {
            id: 'rr-done',
            request_no: 'RR-DONE',
            status: 'COMPLETED',
            technician_name: 'Malee',
            repair_type: 'COMPLEX',
          },
        ],
      },
      {
        repairRequests: [
          {
            id: 'rr-deleted',
            request_no: 'RR-DELETED',
            status: 'IN_PROGRESS',
            technician_name: 'Malee',
            repair_type: 'COMPLEX',
            is_deleted: 1,
          },
        ],
      },
    ]) {
      const { db, state } = makeDb(fixture)
      const { res } = await post(
        claimBody({ holderType: 'REPAIR', holderId: 'RR-NEW', techs: ['Malee'] }),
        db,
        token
      )
      expect(res.status, JSON.stringify(fixture)).toBe(200)
      expect(state.locks.map((row) => row.tech_key)).toEqual(['malee'])
    }
  })

  it('does not self-conflict with the requesting holder active record, but still conflicts with unrelated active holders', async () => {
    const token = await tokenFor('admin')
    const selfDb = makeDb({
      workorders: [{ id: 'job-1', Status: 'IN_PROGRESS', Tech: 'Somchai', MC: 'MC1' }],
    })
    expect((await post(claimBody({ holderId: 'job-1', techs: ['Somchai'] }), selfDb.db, token)).res.status).toBe(200)

    const linkedUnrelated = makeDb({
      workorders: [
        { id: 'wo-own', WO_ID: 'WO-RR-OWN', Status: 'IN_PROGRESS', Tech: 'Somchai' },
      ],
      repairRequests: [
        {
          id: 'rr-own',
          request_no: 'RR-OWN',
          status: 'IN_PROGRESS',
          technician_name: 'Somchai',
          repair_type: 'COMPLEX',
        },
        {
          id: 'rr-other',
          request_no: 'RR-OTHER',
          status: 'APPROVED',
          technician_name: 'Somchai',
          repair_type: 'COMPLEX',
        },
      ],
    })
    const { res, body } = await post(
      claimBody({ holderId: 'wo-own', techs: ['Somchai'] }),
      linkedUnrelated.db,
      token
    )
    expect(res.status).toBe(409)
    expect(body.conflicts).toEqual([
      { tech: 'Somchai', holderType: 'REPAIR', holderId: 'rr-other', holderLabel: 'RR-OTHER' },
    ])
    expect(linkedUnrelated.state.locks).toHaveLength(0)
  })

  it('lets only one of two concurrent claims win via the primary key', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb()
    const [first, second] = await Promise.all([
      post(claimBody({ holderId: 'job-a', techs: ['Somchai'] }), db, token),
      post(claimBody({ holderId: 'job-b', techs: ['Somchai'] }), db, token),
    ])
    const results = [first, second]
    const statuses = results.map((result) => result.res.status).sort()
    expect(statuses).toEqual([200, 409])

    const winner = results.find((result) => result.res.status === 200)
    const loser = results.find((result) => result.res.status === 409)
    expect(loser.body.error).toBe('TECH_BUSY')
    expect(loser.body.conflicts).toHaveLength(1)
    expect(state.locks).toHaveLength(1)
    expect(state.locks[0]).toEqual(
      expect.objectContaining({
        tech_key: 'somchai',
        holder_id: winner.body.data.ok ? (winner === first ? 'job-a' : 'job-b') : null,
        lease_id: winner.body.data.leaseId,
        state: 'pending',
      })
    )
  })

  it('rolls back only rows created with this request lease when a race is lost', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb()
    // The loser inserts Somchai first, then a competing holder takes Malee
    // before the loser tries to insert it. Cleanup must delete only the
    // loser's lease rows and leave the competitor's Malee row intact.
    let injected = false
    state.beforeInsert = (args) => {
      if (String(args[0]) === 'malee' && !injected) {
        injected = true
        state.locks.push(
          lockRow({
            tech_key: 'malee',
            tech_name: 'Malee',
            holder_type: 'WORK_ORDER',
            holder_id: 'job-rival',
            holder_label: 'Rival',
            lease_id: 'lease-rival',
            state: 'pending',
            expires_at: futureIso(),
          })
        )
      }
    }
    const { res, body } = await post(
      claimBody({ holderId: 'job-new', techs: ['Somchai', 'Malee'] }),
      db,
      token
    )
    expect(res.status).toBe(409)
    expect(body.conflicts).toEqual([
      { tech: 'Malee', holderType: 'WORK_ORDER', holderId: 'job-rival', holderLabel: 'Rival' },
    ])
    expect(state.locks).toHaveLength(1)
    expect(state.locks[0]).toEqual(
      expect.objectContaining({ tech_key: 'malee', holder_id: 'job-rival', lease_id: 'lease-rival' })
    )
  })

  it('reports TECH_BUSY and leaves fresh pending locks untouched on pre-conflict', async () => {
    const token = await tokenFor('admin')
    const other = lockRow({
      tech_key: 'malee',
      tech_name: 'Malee',
      holder_id: 'job-other',
      lease_id: 'lease-other',
      state: 'pending',
      expires_at: futureIso(),
    })
    const { db, state } = makeDb({ locks: [other] })
    const { res, body } = await post(
      claimBody({ holderId: 'job-new', techs: ['Somchai', 'Malee'] }),
      db,
      token
    )
    expect(res.status).toBe(409)
    expect(body.error).toBe('TECH_BUSY')
    expect(body.conflicts).toHaveLength(1)
    expect(state.locks).toEqual([other])
  })
})

describe('tech-lock commit', () => {
  it('commits a leased pending lock, rekeys holder_id to the canonical row id, and clears expires_at', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb()
    const claim = await post(
      claimBody({ holderId: 'JOB-NEW', holderLabel: 'MC2 KI2', techs: ['Somchai'] }),
      db,
      token
    )
    expect(claim.res.status).toBe(200)
    expect(state.locks[0].holder_id).toBe('JOB-NEW')

    state.workorders.push({
      id: 'wo-row-new',
      WO_ID: 'JOB-NEW',
      Job_ID: 'JOB-NEW',
      Status: 'IN_PROGRESS',
      Tech: 'Somchai',
    })

    const commit = await post(
      {
        action: 'commit',
        holderType: 'WORK_ORDER',
        holderId: 'JOB-NEW',
        holderAliases: ['wo-row-new'],
        techs: ['Somchai'],
        leaseId: claim.body.data.leaseId,
      },
      db,
      token
    )
    expect(commit.res.status).toBe(200)
    expect(commit.body.data).toEqual({
      ok: true,
      committed: ['Somchai'],
      leaseId: claim.body.data.leaseId,
    })
    expect(state.locks[0]).toEqual(
      expect.objectContaining({
        tech_key: 'somchai',
        holder_type: 'WORK_ORDER',
        holder_id: 'wo-row-new',
        holder_label: 'MC2 KI2',
        state: 'committed',
        expires_at: null,
        lease_id: claim.body.data.leaseId,
      })
    )
  })

  it('accepts an already committed self lock even with a different lease id and rekeys aliases', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [
        { id: 'wo-1', WO_ID: 'JOB-1', Status: 'IN_PROGRESS', Tech: 'Somchai' },
      ],
      locks: [
        lockRow({
          tech_key: 'somchai',
          holder_type: 'WORK_ORDER',
          holder_id: 'JOB-1',
          lease_id: 'lease-original',
          state: 'committed',
          expires_at: null,
        }),
      ],
    })
    const { res, body } = await post(
      {
        action: 'commit',
        holderType: 'WORK_ORDER',
        holderId: 'JOB-1',
        techs: ['Somchai'],
        leaseId: 'lease-from-claim',
      },
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data).toEqual({
      ok: true,
      committed: ['Somchai'],
      leaseId: 'lease-from-claim',
    })
    expect(state.locks[0]).toEqual(
      expect.objectContaining({
        holder_id: 'wo-1',
        state: 'committed',
        lease_id: 'lease-original',
        expires_at: null,
      })
    )
  })

  it('rekeys a linked holder lock on commit', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [
        { id: 'wo-link', WO_ID: 'WO-RR2026-0009', Status: 'IN_PROGRESS', Tech: 'Malee' },
      ],
      repairRequests: [
        {
          id: 'rr-link',
          request_no: 'RR2026-0009',
          status: 'APPROVED',
          technician_name: 'Malee',
          repair_type: 'COMPLEX',
        },
      ],
      locks: [
        lockRow({
          tech_key: 'malee',
          tech_name: 'Malee',
          holder_type: 'REPAIR',
          holder_id: 'rr-link',
          lease_id: 'lease-linked',
          state: 'pending',
          expires_at: futureIso(),
        }),
      ],
    })
    const { res } = await post(
      {
        action: 'commit',
        holderType: 'WORK_ORDER',
        holderId: 'wo-link',
        techs: ['Malee'],
        leaseId: 'lease-linked',
      },
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(state.locks[0]).toEqual(
      expect.objectContaining({
        holder_type: 'WORK_ORDER',
        holder_id: 'wo-link',
        state: 'committed',
        expires_at: null,
      })
    )
  })

  it('returns 409 LEASE_LOST with conflicts for missing, foreign, mismatched, or expired leases', async () => {
    const token = await tokenFor('admin')
    const scenarios = [
      {
        name: 'missing row',
        setup: {},
        body: { leaseId: 'lease-x' },
        conflict: { tech: 'Somchai', holderType: null, holderId: null, holderLabel: null },
      },
      {
        name: 'foreign holder',
        setup: {
          locks: [
            lockRow({
              tech_key: 'somchai',
              holder_type: 'WORK_ORDER',
              holder_id: 'job-other',
              holder_label: 'Other',
              lease_id: 'lease-x',
              state: 'pending',
              expires_at: futureIso(),
            }),
          ],
        },
        body: { leaseId: 'lease-x' },
        conflict: {
          tech: 'Somchai',
          holderType: 'WORK_ORDER',
          holderId: 'job-other',
          holderLabel: 'Other',
        },
      },
      {
        name: 'mismatched lease',
        setup: {
          locks: [
            lockRow({
              tech_key: 'somchai',
              holder_type: 'WORK_ORDER',
              holder_id: 'job-1',
              lease_id: 'lease-a',
              state: 'pending',
              expires_at: futureIso(),
            }),
          ],
        },
        body: { leaseId: 'lease-b' },
        conflict: {
          tech: 'Somchai',
          holderType: 'WORK_ORDER',
          holderId: 'job-1',
          holderLabel: 'MC0 KI0',
        },
      },
      {
        name: 'expired pending lease',
        setup: {
          locks: [
            lockRow({
              tech_key: 'somchai',
              holder_type: 'WORK_ORDER',
              holder_id: 'job-1',
              lease_id: 'lease-a',
              state: 'pending',
              expires_at: pastIso(),
            }),
          ],
        },
        body: { leaseId: 'lease-a' },
        conflict: {
          tech: 'Somchai',
          holderType: 'WORK_ORDER',
          holderId: 'job-1',
          holderLabel: 'MC0 KI0',
        },
      },
    ]

    for (const scenario of scenarios) {
      const { db, state } = makeDb(scenario.setup)
      const { res, body } = await post(
        {
          action: 'commit',
          holderType: 'WORK_ORDER',
          holderId: 'job-1',
          techs: ['Somchai'],
          ...scenario.body,
        },
        db,
        token
      )
      expect(res.status, scenario.name).toBe(409)
      expect(body).toEqual({
        data: null,
        error: 'LEASE_LOST',
        conflicts: [scenario.conflict],
      })
      if (scenario.setup.locks) {
        expect(state.locks).toEqual(scenario.setup.locks)
      }
    }
  })

  it('rolls back all rows from this lease when one lease is lost mid-commit and preserves other commits', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      locks: [
        lockRow({
          tech_key: 'somchai',
          tech_name: 'Somchai',
          holder_type: 'WORK_ORDER',
          holder_id: 'job-1',
          lease_id: 'lease-batch',
          state: 'pending',
          expires_at: futureIso(),
        }),
        lockRow({
          tech_key: 'malee',
          tech_name: 'Malee',
          holder_type: 'WORK_ORDER',
          holder_id: 'job-1',
          lease_id: 'lease-batch',
          state: 'pending',
          expires_at: futureIso(),
        }),
        lockRow({
          tech_key: 'self',
          tech_name: 'Self',
          holder_type: 'WORK_ORDER',
          holder_id: 'job-1',
          lease_id: 'lease-self',
          state: 'committed',
          expires_at: null,
        }),
        lockRow({
          tech_key: 'other',
          tech_name: 'Other',
          holder_type: 'WORK_ORDER',
          holder_id: 'job-2',
          lease_id: 'lease-other',
          state: 'committed',
          expires_at: null,
        }),
      ],
    })

    let injected = false
    state.beforeUpdate = () => {
      if (injected) return
      injected = true
      const malee = state.locks.find((row) => row.tech_key === 'malee')
      malee.lease_id = 'lease-rival'
    }

    const { res, body } = await post(
      {
        action: 'commit',
        holderType: 'WORK_ORDER',
        holderId: 'job-1',
        techs: ['Somchai', 'Malee', 'Self'],
        leaseId: 'lease-batch',
      },
      db,
      token
    )
    expect(res.status).toBe(409)
    expect(body.error).toBe('LEASE_LOST')
    expect(injected).toBe(true)
    expect(state.locks.filter((row) => row.lease_id === 'lease-batch')).toEqual([])
    expect(state.locks.find((row) => row.tech_key === 'malee')).toEqual(
      expect.objectContaining({ lease_id: 'lease-rival', state: 'pending' })
    )
    expect(state.locks.find((row) => row.tech_key === 'self')).toEqual(
      expect.objectContaining({ lease_id: 'lease-self', state: 'committed' })
    )
    expect(state.locks.find((row) => row.tech_key === 'other')).toEqual(
      expect.objectContaining({ lease_id: 'lease-other', state: 'committed' })
    )
  })

  it('sets INTERRUPTION committed expiry to now + 7 days', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb()
    const claim = await post(
      claimBody({
        holderType: 'INTERRUPTION',
        holderId: 'int-1',
        holderLabel: 'Interrupt 1',
        techs: ['Somchai'],
      }),
      db,
      token
    )
    expect(claim.res.status).toBe(200)
    const before = Date.now()
    const commit = await post(
      {
        action: 'commit',
        holderType: 'INTERRUPTION',
        holderId: 'int-1',
        techs: ['Somchai'],
        leaseId: claim.body.data.leaseId,
      },
      db,
      token
    )
    const after = Date.now()
    expect(commit.res.status).toBe(200)
    expect(state.locks[0].state).toBe('committed')
    expect(state.locks[0].holder_type).toBe('INTERRUPTION')
    const expiresMs = Date.parse(state.locks[0].expires_at)
    expect(expiresMs).toBeGreaterThanOrEqual(before + 7 * 24 * 60 * 60 * 1000)
    expect(expiresMs).toBeLessThanOrEqual(after + 7 * 24 * 60 * 60 * 1000)
  })
})

describe('tech-lock release', () => {
  it('with leaseId deletes only matching holder + lease rows, optionally filtered by tech', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      locks: [
        lockRow({ tech_key: 'somchai', tech_name: 'Somchai', holder_id: 'job-1', lease_id: 'lease-1' }),
        lockRow({ tech_key: 'malee', tech_name: 'Malee', holder_id: 'job-1', lease_id: 'lease-1' }),
        lockRow({ tech_key: 'other', tech_name: 'Other', holder_id: 'job-1', lease_id: 'lease-2' }),
        lockRow({ tech_key: 'foreign', tech_name: 'Foreign', holder_id: 'job-2', lease_id: 'lease-1' }),
      ],
    })
    const { res, body } = await post(
      {
        action: 'release',
        holderType: 'WORK_ORDER',
        holderId: 'job-1',
        leaseId: 'lease-1',
        techs: [' Somchai ', 'Not Locked'],
      },
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body).toEqual({ data: { ok: true, released: 1 }, error: null })
    expect(state.locks.map((row) => row.tech_key).sort()).toEqual(['foreign', 'malee', 'other'])
  })

  it('with leaseId deletes all leases for that holder when techs are omitted', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      locks: [
        lockRow({ tech_key: 'somchai', holder_id: 'job-1', lease_id: 'lease-1' }),
        lockRow({ tech_key: 'malee', holder_id: 'job-1', lease_id: 'lease-1' }),
        lockRow({ tech_key: 'other', holder_id: 'job-1', lease_id: 'lease-2' }),
        lockRow({ tech_key: 'foreign', holder_id: 'job-2', lease_id: 'lease-1' }),
      ],
    })
    const { res, body } = await post(
      {
        action: 'release',
        holderType: 'WORK_ORDER',
        holderId: 'job-1',
        leaseId: 'lease-1',
      },
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.released).toBe(2)
    expect(state.locks.map((row) => row.tech_key).sort()).toEqual(['foreign', 'other'])
  })

  it('without leaseId deletes committed rows only and leaves pending leases untouched', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      locks: [
        lockRow({
          tech_key: 'somchai',
          holder_id: 'job-1',
          lease_id: 'lease-committed',
          state: 'committed',
          expires_at: null,
        }),
        lockRow({
          tech_key: 'malee',
          tech_name: 'Malee',
          holder_id: 'job-1',
          lease_id: 'lease-pending',
          state: 'pending',
          expires_at: futureIso(),
        }),
        lockRow({
          tech_key: 'other',
          tech_name: 'Other',
          holder_id: 'job-2',
          lease_id: 'lease-other',
          state: 'committed',
          expires_at: null,
        }),
      ],
    })
    const { res, body } = await post(
      { action: 'release', holderType: 'WORK_ORDER', holderId: 'job-1' },
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body).toEqual({ data: { ok: true, released: 1 }, error: null })
    expect(state.locks.map((row) => row.tech_key).sort()).toEqual(['malee', 'other'])
    expect(state.locks.find((row) => row.tech_key === 'malee').lease_id).toBe('lease-pending')
  })

  it('handles holder aliases and linked WO/RR locks on release', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [
        {
          id: 'wo-row-1',
          WO_ID: 'WO-RR2026-0005',
          Job_ID: 'JOB-ALIAS',
          Status: 'IN_PROGRESS',
          Tech: 'Somchai',
        },
      ],
      repairRequests: [
        {
          id: 'rr-1',
          request_no: 'RR2026-0005',
          status: 'IN_PROGRESS',
          technician_name: 'Somchai',
          repair_type: 'COMPLEX',
        },
      ],
      locks: [
        lockRow({
          tech_key: 'somchai',
          holder_type: 'WORK_ORDER',
          holder_id: 'JOB-ALIAS',
          lease_id: 'lease-a',
          state: 'committed',
          expires_at: null,
        }),
        lockRow({
          tech_key: 'malee',
          tech_name: 'Malee',
          holder_type: 'REPAIR',
          holder_id: 'rr-1',
          lease_id: 'lease-b',
          state: 'committed',
          expires_at: null,
        }),
        lockRow({
          tech_key: 'other',
          tech_name: 'Other',
          holder_type: 'WORK_ORDER',
          holder_id: 'job-2',
          lease_id: 'lease-c',
          state: 'committed',
          expires_at: null,
        }),
      ],
    })
    const { res, body } = await post(
      { action: 'release', holderType: 'WORK_ORDER', holderId: 'wo-row-1' },
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.released).toBe(2)
    expect(state.locks.map((row) => row.tech_key)).toEqual(['other'])
  })

  it('BN-4 regression: lease-less INTERRUPTION release is rejected while the log is active', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [
        {
          id: 'wo-int-release',
          Status: 'IN_PROGRESS',
          Comment: JSON.stringify({
            interruption_logs: [
              { id: 'int-locked', is_active: true, pulled_techs: ['Somchai'] },
            ],
          }),
        },
      ],
      locks: [
        lockRow({
          tech_key: 'somchai',
          tech_name: 'Somchai',
          holder_type: 'INTERRUPTION',
          holder_id: 'int-locked',
          holder_label: 'int-locked',
          lease_id: 'lease-int',
          state: 'committed',
          expires_at: futureIso(),
        }),
      ],
    })
    const denied = await post(
      { action: 'release', holderType: 'INTERRUPTION', holderId: 'int-locked' },
      db,
      token
    )
    expect(denied.res.status).toBe(409)
    expect(denied.body.error).toBe('LEASE_REQUIRED')
    expect(state.locks).toHaveLength(1)
    expect(state.locks[0].holder_id).toBe('int-locked')

    const withLease = await post(
      {
        action: 'release',
        holderType: 'INTERRUPTION',
        holderId: 'int-locked',
        leaseId: 'lease-int',
      },
      db,
      token
    )
    expect(withLease.res.status).toBe(200)
    expect(withLease.body.data.released).toBe(1)
    expect(state.locks).toHaveLength(0)
  })

  it('BN-4 regression: lease-less INTERRUPTION release is allowed once the log is stopped', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [
        {
          id: 'wo-int-stopped',
          Status: 'IN_PROGRESS',
          Comment: JSON.stringify({
            interruption_logs: [
              {
                id: 'int-stopped',
                is_active: false,
                end_time: '2026-12-15T02:00:00.000Z',
                pulled_techs: ['Somchai'],
              },
            ],
          }),
        },
      ],
      locks: [
        lockRow({
          tech_key: 'somchai',
          tech_name: 'Somchai',
          holder_type: 'INTERRUPTION',
          holder_id: 'int-stopped',
          lease_id: 'lease-int-stopped',
          state: 'committed',
          expires_at: futureIso(),
        }),
      ],
    })
    const res = await post(
      { action: 'release', holderType: 'INTERRUPTION', holderId: 'int-stopped' },
      db,
      token
    )
    expect(res.res.status).toBe(200)
    expect(res.body.data.released).toBe(1)
    expect(state.locks).toHaveLength(0)
  })

  it('BN-4 regression: source WORK_ORDER can take over its own active interruption lock while stopping', async () => {
    const token = await tokenFor('admin')
    const sourceRow = {
      id: 'wo-src-takeover',
      Status: 'WAITING_TECH',
      Comment: JSON.stringify({
        interruption_logs: [
          { id: 'int-takeover', is_active: true, pulled_techs: ['Somchai'] },
        ],
      }),
    }
    const { db, state } = makeDb({
      workorders: [sourceRow],
      locks: [
        lockRow({
          tech_key: 'somchai',
          tech_name: 'Somchai',
          holder_type: 'INTERRUPTION',
          holder_id: 'int-takeover',
          lease_id: 'lease-int-takeover',
          state: 'committed',
          expires_at: futureIso(),
        }),
      ],
    })
    const { res, body } = await post(
      claimBody({ holderType: 'WORK_ORDER', holderId: 'wo-src-takeover', techs: ['Somchai'] }),
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.newlyClaimed).toEqual(['Somchai'])
    expect(state.locks).toHaveLength(1)
    expect(state.locks[0]).toEqual(
      expect.objectContaining({
        holder_type: 'WORK_ORDER',
        holder_id: 'wo-src-takeover',
        state: 'pending',
        lease_id: body.data.leaseId,
      })
    )

    const noLockDb = makeDb({ workorders: [sourceRow], locks: [] })
    const noLockRes = await post(
      claimBody({ holderType: 'WORK_ORDER', holderId: 'wo-src-takeover', techs: ['Somchai'] }),
      noLockDb.db,
      token
    )
    expect(noLockRes.res.status).toBe(200)
    expect(noLockRes.body.data.newlyClaimed).toEqual(['Somchai'])
  })

  it('lease-less release ignores unverified holderAliases and leaves victim locks intact', async () => {
    const token = await tokenFor('admin')
    const victim = lockRow({
      tech_key: 'somchai',
      holder_type: 'WORK_ORDER',
      holder_id: 'wo-victim',
      holder_label: 'MCV KIV',
      lease_id: 'lease-victim',
      state: 'committed',
      expires_at: null,
    })
    const own = lockRow({
      tech_key: 'own-tech',
      tech_name: 'Own Tech',
      holder_type: 'WORK_ORDER',
      holder_id: 'wo-own',
      lease_id: 'lease-own',
      state: 'committed',
      expires_at: null,
    })
    const { db, state } = makeDb({
      workorders: [
        { id: 'wo-own', Status: 'IN_PROGRESS', Tech: 'Own Tech' },
        { id: 'wo-victim', WO_ID: 'WO-VICTIM', Status: 'IN_PROGRESS', Tech: 'Somchai' },
      ],
      locks: [victim, own],
    })
    const { res, body } = await post(
      {
        action: 'release',
        holderType: 'WORK_ORDER',
        holderId: 'wo-own',
        holderAliases: ['wo-victim'],
      },
      db,
      token
    )
    expect(res.status).toBe(200)
    expect(body.data.released).toBe(1)
    expect(state.locks).toEqual([victim])

    const unsavedDb = makeDb({ locks: [victim] })
    const unsaved = await post(
      {
        action: 'release',
        holderType: 'WORK_ORDER',
        holderId: 'job-new',
        holderAliases: ['wo-victim'],
      },
      unsavedDb.db,
      token
    )
    expect(unsaved.res.status).toBe(200)
    expect(unsaved.body.data.released).toBe(0)
    expect(unsavedDb.state.locks).toEqual([victim])
  })

  it('releases nothing for an empty tech list or unmatched holder', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      locks: [
        lockRow({
          tech_key: 'somchai',
          holder_id: 'job-1',
          state: 'committed',
          expires_at: null,
        }),
      ],
    })
    const empty = await post(
      { action: 'release', holderType: 'WORK_ORDER', holderId: 'job-1', techs: [] },
      db,
      token
    )
    expect(empty.res.status).toBe(200)
    expect(empty.body.data.released).toBe(0)
    expect(state.locks).toHaveLength(1)

    const none = await post(
      { action: 'release', holderType: 'REPAIR', holderId: 'RR-NONE' },
      db,
      token
    )
    expect(none.res.status).toBe(200)
    expect(none.body.data.released).toBe(0)
  })
})

describe('tech-lock missing table', () => {
  it('returns 503 TECH_LOCK_TABLE_MISSING for claim, commit, and release', async () => {
    const token = await tokenFor('admin')
    const claimDb = makeDb({ missingTable: true })
    const claimRes = await post(claimBody(), claimDb.db, token)
    expect(claimRes.res.status).toBe(503)
    expect(claimRes.body).toEqual({ data: null, error: 'TECH_LOCK_TABLE_MISSING' })

    const commitDb = makeDb({ missingTable: true })
    const commitRes = await post(
      {
        action: 'commit',
        holderType: 'WORK_ORDER',
        holderId: 'job-1',
        techs: ['Somchai'],
        leaseId: 'lease-1',
      },
      commitDb.db,
      token
    )
    expect(commitRes.res.status).toBe(503)
    expect(commitRes.body).toEqual({ data: null, error: 'TECH_LOCK_TABLE_MISSING' })

    const releaseDb = makeDb({ missingTable: true })
    const releaseRes = await post(
      { action: 'release', holderType: 'WORK_ORDER', holderId: 'job-1' },
      releaseDb.db,
      token
    )
    expect(releaseRes.res.status).toBe(503)
    expect(releaseRes.body).toEqual({ data: null, error: 'TECH_LOCK_TABLE_MISSING' })
  })
})

describe('FH-8 shadow validation helpers', () => {
  it('defaults to legacy and parses shadow mode/rate safely', () => {
    expect(resolveLockContextConfig({})).toEqual({ mode: 'legacy', shadowRate: 0.05 })
    expect(
      resolveLockContextConfig({
        TECH_LOCK_CONTEXT_MODE: 'shadow',
        TECH_LOCK_SHADOW_RATE: '1',
      })
    ).toEqual({ mode: 'shadow', shadowRate: 1 })
    expect(
      resolveLockContextConfig({
        TECH_LOCK_CONTEXT_MODE: 'PREFILTER',
        TECH_LOCK_SHADOW_RATE: '0.25',
      })
    ).toEqual({ mode: 'prefilter', shadowRate: 0.25 })
    expect(
      resolveLockContextConfig({
        TECH_LOCK_CONTEXT_MODE: 'bogus',
        TECH_LOCK_SHADOW_RATE: '2',
      })
    ).toEqual({ mode: 'legacy', shadowRate: 1 })
    expect(resolveLockContextConfig({ TECH_LOCK_SHADOW_RATE: '-1' })).toEqual({
      mode: 'legacy',
      shadowRate: 0,
    })
    expect(resolveLockContextConfig({ TECH_LOCK_SHADOW_RATE: 'abc' })).toEqual({
      mode: 'legacy',
      shadowRate: 0.05,
    })
  })

  it('compares identical contexts as a match', () => {
    const rows = {
      workOrders: [{ id: 'job-1', Status: 'IN_PROGRESS', Tech: 'Somchai' }],
      repairRequests: [],
    }
    const full = buildHolderContext({ holderType: 'WORK_ORDER', holderId: 'job-1', ...rows })
    const fast = buildHolderContext({ holderType: 'WORK_ORDER', holderId: 'job-1', ...rows })
    const result = compareHolderContexts(full, fast, ['somchai'])
    expect(result.decisionDiff).toBe(false)
    expect(result.missingWorkOrders).toEqual([])
  })

  it('flags a missing linked repair as a decision diff', () => {
    const wo = { id: 'job-1', Status: 'IN_PROGRESS', Tech: 'Somchai', request_no: 'RR-1' }
    const rr = { id: 'rr-1', request_no: 'RR-1', status: 'IN_PROGRESS', technician_name: 'Malee' }
    const full = buildHolderContext({
      holderType: 'WORK_ORDER',
      holderId: 'job-1',
      workOrders: [wo],
      repairRequests: [rr],
    })
    const fast = buildHolderContext({
      holderType: 'WORK_ORDER',
      holderId: 'job-1',
      workOrders: [wo],
      repairRequests: [],
    })
    const result = compareHolderContexts(full, fast, ['somchai'])
    expect(result.decisionDiff).toBe(true)
    expect(result.missingRepairRequests).toEqual(['rr-1'])
    expect(result.aliasDiffs.REPAIR.missing).toEqual(['rr-1', 'RR-1'])
  })

  it('does not fail the decision when a missing row cannot change aliases or conflicts', () => {
    const wo = { id: 'job-1', Status: 'IN_PROGRESS', Tech: 'Somchai' }
    const old = { id: 'job-old', Status: 'COMPLETED', Tech: 'SomeoneElse' }
    const full = buildHolderContext({
      holderType: 'WORK_ORDER',
      holderId: 'job-1',
      workOrders: [wo, old],
      repairRequests: [],
    })
    const fast = buildHolderContext({
      holderType: 'WORK_ORDER',
      holderId: 'job-1',
      workOrders: [wo],
      repairRequests: [],
    })
    const result = compareHolderContexts(full, fast, ['somchai'])
    expect(result.decisionDiff).toBe(false)
    expect(result.missingWorkOrders).toEqual(['job-old'])
  })

  it('flags a missing live technician conflict as a decision diff', () => {
    const holder = { id: 'job-1', Status: 'IN_PROGRESS', Tech: 'Somchai' }
    const busy = { id: 'job-2', Status: 'IN_PROGRESS', Tech: 'Malee' }
    const full = buildHolderContext({
      holderType: 'WORK_ORDER',
      holderId: 'job-1',
      workOrders: [holder, busy],
      repairRequests: [],
    })
    const fast = buildHolderContext({
      holderType: 'WORK_ORDER',
      holderId: 'job-1',
      workOrders: [holder],
      repairRequests: [],
    })
    const result = compareHolderContexts(full, fast, ['malee'])
    expect(result.decisionDiff).toBe(true)
    expect(result.conflictDiffs).toEqual([
      { techIndex: 0, full: { holderType: 'WORK_ORDER', holderId: 'job-2' }, fast: null },
    ])
  })
})

describe('FH-8 shadow mode request wiring', () => {
  it('uses the legacy full scan by default (no prefilter query)', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [{ id: 'job-1', Status: 'IN_PROGRESS', Tech: '' }],
    })
    await post(claimBody({ holderId: 'job-1' }), db, token)
    const workSql = state.prepared.find((sql) => sql.startsWith('SELECT * FROM workorders'))
    expect(workSql).toBe('SELECT * FROM workorders')
  })

  it('shadow mode runs both queries, answers from the full scan, and logs a match', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [{ id: 'job-1', Status: 'IN_PROGRESS', Tech: '' }],
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { res } = await post(claimBody({ holderId: 'job-1' }), db, token, {
        TECH_LOCK_CONTEXT_MODE: 'shadow',
        TECH_LOCK_SHADOW_RATE: '1',
      })
      expect(res.status).toBe(200)
      expect(state.prepared.some((sql) => sql === 'SELECT * FROM workorders')).toBe(true)
      expect(
        state.prepared.some((sql) => sql.startsWith('SELECT * FROM workorders WHERE'))
      ).toBe(true)
      const line = logSpy.mock.calls
        .map(([value]) => String(value))
        .find((value) => value.includes('"evt":"tech_lock_shadow"'))
      expect(line).toBeTruthy()
      expect(JSON.parse(line)).toEqual(
        expect.objectContaining({ outcome: 'match', decisionDiff: false })
      )
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      logSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })

  it('shadow mode keeps the request successful when the prefilter query fails', async () => {
    const token = await tokenFor('admin')
    const { db } = makeDb({
      workorders: [{ id: 'job-1', Status: 'IN_PROGRESS', Tech: 'Somchai' }],
      failPrefilter: true,
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { res } = await post(claimBody({ holderId: 'job-1' }), db, token, {
        TECH_LOCK_CONTEXT_MODE: 'shadow',
        TECH_LOCK_SHADOW_RATE: '1',
      })
      expect(res.status).toBe(200)
      const line = warnSpy.mock.calls
        .map(([value]) => String(value))
        .find((value) => value.includes('"evt":"tech_lock_shadow"'))
      expect(line).toBeTruthy()
      expect(JSON.parse(line)).toEqual(
        expect.objectContaining({ outcome: 'prefilter_error' })
      )
    } finally {
      logSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })

  it('shadow sampling at rate 0 behaves exactly like legacy', async () => {
    const token = await tokenFor('admin')
    const { db, state } = makeDb({
      workorders: [{ id: 'job-1', Status: 'IN_PROGRESS', Tech: '' }],
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { res } = await post(claimBody({ holderId: 'job-1' }), db, token, {
        TECH_LOCK_CONTEXT_MODE: 'shadow',
        TECH_LOCK_SHADOW_RATE: '0',
      })
      expect(res.status).toBe(200)
      expect(
        state.prepared.some((sql) => sql.startsWith('SELECT * FROM workorders WHERE'))
      ).toBe(false)
      expect(logSpy).not.toHaveBeenCalled()
    } finally {
      logSpy.mockRestore()
    }
  })
})
