import { describe, it, expect } from 'vitest'
import { onRequestPost } from './po-claim.js'
import { createAuthToken } from '../_auth.js'

const AUTH_SECRET = 'po-claim-test-secret'
const FIVE_MINUTES_MS = 5 * 60 * 1000

function makeDb({ claims = [], role = 'admin', status = 'active', permissions = {} } = {}) {
  const state = { claims: claims.map((c) => ({ ...c })), prepared: [] }
  const permissionsJson = typeof permissions === 'string' ? permissions : JSON.stringify(permissions)

  const db = {
    prepare(sql) {
      state.prepared.push(sql)
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.startsWith('SELECT role, status, permissions')) {
                return { role, status, permissions: permissionsJson }
              }
              if (sql.startsWith('SELECT po_id, claimed_at, claimed_by FROM po_receive_claims')) {
                const row = state.claims.find((c) => String(c.po_id) === String(args[0]))
                return row ? { ...row } : null
              }
              if (sql.startsWith('SELECT claimed_at, claimed_by FROM po_receive_claims')) {
                const row = state.claims.find((c) => String(c.po_id) === String(args[0]))
                return row ? { ...row } : null
              }
              return null
            },
            async run() {
              if (sql.startsWith('UPDATE po_receive_claims SET claimed_at')) {
                const [claimedAt, poId, claimedBy] = args
                const row = state.claims.find(
                  (c) => String(c.po_id) === String(poId) && String(c.claimed_by) === String(claimedBy)
                )
                if (!row) return { success: true, meta: { changes: 0 } }
                row.claimed_at = claimedAt
                return { success: true, meta: { changes: 1 } }
              }
              if (sql.startsWith('DELETE FROM po_receive_claims')) {
                const [poId, claimedBy] = args
                const idx = state.claims.findIndex(
                  (c) => String(c.po_id) === String(poId) && String(c.claimed_by) === String(claimedBy)
                )
                if (idx === -1) return { success: true, meta: { changes: 0 } }
                state.claims.splice(idx, 1)
                return { success: true, meta: { changes: 1 } }
              }
              return { success: true, meta: { changes: 0 } }
            },
            async all() {
              if (sql.startsWith('INSERT INTO po_receive_claims')) {
                const [poId, claimedAt, claimedBy, cutoff] = args
                const existing = state.claims.find((c) => String(c.po_id) === String(poId))
                // Mirrors the SQL guard: only write when absent or expired.
                if (existing && existing.claimed_at != null && String(existing.claimed_at) > String(cutoff)) {
                  return { results: [] }
                }
                if (existing) {
                  existing.claimed_at = claimedAt
                  existing.claimed_by = claimedBy
                } else {
                  state.claims.push({ po_id: poId, claimed_at: claimedAt, claimed_by: claimedBy })
                }
                const row = state.claims.find((c) => String(c.po_id) === String(poId))
                return { results: [{ ...row }] }
              }
              return { results: [] }
            },
          }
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
    url: 'https://x.test/api/d1/po-claim',
  }
}

async function post(body, db, token) {
  const res = await onRequestPost({
    request: makeRequest(body, token),
    env: { AUTH_SECRET, DB: db },
  })
  return { res, body: await res.json() }
}

async function tokenFor(payload = { uid: 'u1', role: 'admin' }) {
  return createAuthToken({ AUTH_SECRET }, payload)
}

describe('po-claim endpoint', () => {
  it('requires a valid token', async () => {
    const { db, state } = makeDb()
    const { res } = await post({ poId: 'po-1', action: 'claim' }, db, '')
    expect(res.status).toBe(401)
    expect(state.claims).toHaveLength(0)
    expect(state.prepared.some((sql) => sql.startsWith('INSERT INTO po_receive_claims'))).toBe(false)
  })

  it('rejects inactive users', async () => {
    const { db, state } = makeDb({ status: 'inactive' })
    const token = await tokenFor()
    const { res } = await post({ poId: 'po-1', action: 'claim' }, db, token)
    expect(res.status).toBe(401)
    expect(state.claims).toHaveLength(0)
  })

  it('denies viewer claims', async () => {
    const { db, state } = makeDb({ role: 'viewer' })
    const token = await tokenFor({ uid: 'u1', role: 'viewer' })
    const { res } = await post({ poId: 'po-1', action: 'claim' }, db, token)
    expect(res.status).toBe(403)
    expect(state.claims).toHaveLength(0)
  })

  it('denies a technician without purchasing permission', async () => {
    const { db, state } = makeDb({
      role: 'technician',
      permissions: { workorders: ['view', 'add', 'edit'], spareparts: ['view', 'edit'] },
    })
    const token = await tokenFor({ uid: 'u-tech', role: 'technician' })
    const { res } = await post({ poId: 'po-1', action: 'claim' }, db, token)

    expect(res.status).toBe(403)
    expect(state.claims).toHaveLength(0)
    expect(state.prepared.some((sql) => sql.startsWith('INSERT INTO po_receive_claims'))).toBe(false)
  })

  it('denies a purchasing viewer (view-only permissions)', async () => {
    const { db, state } = makeDb({
      role: 'supervisor',
      permissions: { purchasing: ['view'] },
    })
    const token = await tokenFor({ uid: 'u-sup', role: 'supervisor' })
    const { res } = await post({ poId: 'po-1', action: 'claim' }, db, token)

    expect(res.status).toBe(403)
    expect(state.claims).toHaveLength(0)
  })

  it('allows a non-admin purchasing editor', async () => {
    const { db, state } = makeDb({
      role: 'technician',
      permissions: { purchasing: ['view', 'edit'] },
    })
    const token = await tokenFor({ uid: 'u-tech', role: 'technician' })
    const { res, body } = await post({ poId: 'po-1', action: 'claim' }, db, token)

    expect(res.status).toBe(200)
    expect(body.data).toEqual(expect.objectContaining({ po_id: 'po-1', claimed_by: 'u-tech' }))
    expect(state.claims).toHaveLength(1)
  })

  it('allows a non-admin purchasing adder', async () => {
    const { db } = makeDb({
      role: 'supervisor',
      permissions: { purchasing: ['view', 'add'] },
    })
    const token = await tokenFor({ uid: 'u-sup', role: 'supervisor' })
    const { res } = await post({ poId: 'po-1', action: 'claim' }, db, token)

    expect(res.status).toBe(200)
  })

  it('allows an admin without explicit permissions', async () => {
    const { db } = makeDb({ role: 'admin', permissions: {} })
    const token = await tokenFor({ uid: 'u-admin', role: 'admin' })
    const { res } = await post({ poId: 'po-1', action: 'claim' }, db, token)

    expect(res.status).toBe(200)
  })

  it('validates poId and action', async () => {
    const { db } = makeDb()
    const token = await tokenFor()

    const missingPo = await post({ action: 'claim' }, db, token)
    expect(missingPo.res.status).toBe(400)

    const badAction = await post({ poId: 'po-1', action: 'steal' }, db, token)
    expect(badAction.res.status).toBe(400)
  })

  it('claims a free PO atomically', async () => {
    const { db, state } = makeDb()
    const token = await tokenFor({ uid: 'u1', role: 'admin' })
    const { res, body } = await post({ poId: 'po-1', action: 'claim' }, db, token)

    expect(res.status).toBe(200)
    expect(body.data).toEqual(
      expect.objectContaining({ po_id: 'po-1', claimed_by: 'u1' })
    )
    expect(state.claims).toEqual([
      expect.objectContaining({ po_id: 'po-1', claimed_by: 'u1' }),
    ])

    const insertSql = state.prepared.find((sql) => sql.startsWith('INSERT INTO po_receive_claims'))
    expect(insertSql).toContain('ON CONFLICT')
    expect(insertSql).toContain('RETURNING')
  })

  it('returns 409 when another live claim exists and keeps the original claimer', async () => {
    const { db, state } = makeDb({
      claims: [{ po_id: 'po-1', claimed_at: new Date().toISOString(), claimed_by: 'u1' }],
    })
    const token = await tokenFor({ uid: 'u2', role: 'admin' })
    const { res, body } = await post({ poId: 'po-1', action: 'claim' }, db, token)

    expect(res.status).toBe(409)
    expect(body.claim).toEqual(expect.objectContaining({ claimed_by: 'u1' }))
    expect(state.claims).toHaveLength(1)
    expect(state.claims[0].claimed_by).toBe('u1')
  })

  it('replaces a claim older than five minutes', async () => {
    const staleAt = new Date(Date.now() - FIVE_MINUTES_MS - 60_000).toISOString()
    const { db, state } = makeDb({
      claims: [{ po_id: 'po-1', claimed_at: staleAt, claimed_by: 'u1' }],
    })
    const token = await tokenFor({ uid: 'u2', role: 'admin' })
    const { res, body } = await post({ poId: 'po-1', action: 'claim' }, db, token)

    expect(res.status).toBe(200)
    expect(body.data).toEqual(expect.objectContaining({ claimed_by: 'u2' }))
    expect(state.claims).toHaveLength(1)
    expect(state.claims[0].claimed_by).toBe('u2')
  })

  it('releases only the caller claim', async () => {
    const { db, state } = makeDb({
      claims: [{ po_id: 'po-1', claimed_at: new Date().toISOString(), claimed_by: 'u1' }],
    })

    const otherToken = await tokenFor({ uid: 'u2', role: 'admin' })
    const other = await post({ poId: 'po-1', action: 'release' }, db, otherToken)
    expect(other.res.status).toBe(200)
    expect(other.body.data.released).toBe(false)
    expect(state.claims).toHaveLength(1)

    const ownerToken = await tokenFor({ uid: 'u1', role: 'admin' })
    const owner = await post({ poId: 'po-1', action: 'release' }, db, ownerToken)
    expect(owner.res.status).toBe(200)
    expect(owner.body.data.released).toBe(true)
    expect(state.claims).toHaveLength(0)
  })

  it('renews only the owner claim without changing ownership', async () => {
    const old = new Date(Date.now() - 60_000).toISOString()
    const { db, state } = makeDb({
      claims: [{ po_id: 'po-1', claimed_at: old, claimed_by: 'u1' }],
    })

    const other = await post({ poId: 'po-1', action: 'renew' }, db, await tokenFor({ uid: 'u2', role: 'admin' }))
    expect(other.res.status).toBe(200)
    expect(other.body.data.renewed).toBe(false)
    expect(state.claims[0].claimed_at).toBe(old)

    const owner = await post({ poId: 'po-1', action: 'renew' }, db, await tokenFor({ uid: 'u1', role: 'admin' }))
    expect(owner.res.status).toBe(200)
    expect(owner.body.data.renewed).toBe(true)
    expect(state.claims[0].claimed_by).toBe('u1')
    expect(state.claims[0].claimed_at).not.toBe(old)
  })

  it('denies renew when the caller lost purchasing write permission', async () => {
    const { db, state } = makeDb({
      claims: [{ po_id: 'po-1', claimed_at: new Date().toISOString(), claimed_by: 'u1' }],
      role: 'technician',
      permissions: {},
    })
    const { res } = await post({ poId: 'po-1', action: 'renew' }, db, await tokenFor({ uid: 'u1', role: 'technician' }))
    expect(res.status).toBe(403)
    expect(state.claims[0].claimed_by).toBe('u1')
  })
})
