import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAuthToken } from '../_auth.js'
import { onRequestPost } from './stock-txn-marker.js'

const ENV = { AUTH_SECRET: 'a3-stock-txn-marker-secret' }

function makeDb(options = {}) {
  const state = {
    txn: options.txn === null
      ? null
      : {
          id: 'txn-1',
          Part_ID: 'sp-1',
          Qty_Before: 5,
          Qty_Change: 2,
          Qty_After: 7,
          ...options.txn,
        },
    parts: options.parts ?? [{ id: 'sp-1', Stock_Qty: 5 }],
    role: options.role || 'admin',
    permissions: options.permissions || {},
  }
  return {
    state,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => {
              if (sql.includes('FROM users WHERE id = ?')) {
                return {
                  role: state.role,
                  status: 'active',
                  permissions: JSON.stringify(state.permissions),
                  token_version: 0,
                  tokens_revoked_before: 0,
                }
              }
              if (sql.startsWith('SELECT * FROM stocktransactions')) {
                return state.txn && String(state.txn.id) === String(args[0]) ? { ...state.txn } : null
              }
              if (sql.startsWith('SELECT id FROM spareparts')) {
                return state.parts.find((part) => String(part.id) === String(args[0])) || null
              }
              if (sql.includes('SET Part_ID = NULL')) {
                if (
                  !state.txn
                  || String(state.txn.id) !== String(args[0])
                  || String(state.txn.Part_ID) !== String(args[1])
                ) return null
                const linkedPart = state.parts.find(
                  (candidate) => String(candidate.id) === String(state.txn.Part_ID)
                )
                const liveQty = linkedPart ? Number(linkedPart.Stock_Qty) : null
                const safe = Number(state.txn.Qty_Change ?? 0) === 0
                  || !linkedPart
                  || Number(state.txn.Qty_Before) === liveQty
                if (!safe) return null
                state.txn.Part_ID = null
                return { ...state.txn }
              }
              if (sql.startsWith('UPDATE stocktransactions') && sql.includes('SET Part_ID = ?')) {
                if (!state.txn || String(state.txn.id) !== String(args[1])) return null
                const current = String(state.txn.Part_ID || '')
                if (current && current !== String(args[0])) return null
                state.txn.Part_ID = args[0]
                return { ...state.txn }
              }
              if (sql.startsWith('DELETE FROM stocktransactions')) {
                if (!state.txn || String(state.txn.id) !== String(args[0])) return null
                const partId = String(state.txn.Part_ID || '')
                const part = state.parts.find((candidate) => String(candidate.id) === partId)
                const liveQty = part ? Number(part.Stock_Qty) : null
                const safe = Number(state.txn.Qty_Change ?? 0) === 0
                  || !partId
                  || liveQty === null
                  || Number(state.txn.Qty_Before) === liveQty
                if (!safe) return null
                const removed = state.txn
                state.txn = null
                return { ...removed }
              }
              if (sql.includes('INSERT INTO _d1_change_log')) return { id: 'log' }
              return null
            },
            run: async () => ({ meta: { changes: 1 } }),
            all: async () => ({ results: [] }),
          }
        },
      }
    },
  }
}

async function authHeader(role = 'admin') {
  const token = await createAuthToken(ENV, {
    uid: role === 'viewer' ? 'u-view' : 'u-admin',
    username: role,
    role,
    ver: 0,
  })
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

async function post(body, { role = 'admin', db } = {}) {
  return onRequestPost({
    request: new Request('https://x.test/api/d1/stock-txn-marker', {
      method: 'POST',
      headers: await authHeader(role),
      body: JSON.stringify(body),
    }),
    env: { ...ENV, DB: db },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('A3: stock txn marker endpoint', () => {
  it('links an unlinked marker to an existing part', async () => {
    const db = makeDb({ txn: { Part_ID: null } })
    const res = await post({ id: 'txn-1', partId: 'sp-1' }, { db })

    expect(res.status).toBe(200)
    expect(db.state.txn.Part_ID).toBe('sp-1')
  })

  it('detaches only the expected link', async () => {
    const db = makeDb()
    const mismatch = await post(
      { id: 'txn-1', partId: null, expectedPartId: 'sp-other' },
      { db }
    )
    expect(mismatch.status).toBe(409)
    expect(db.state.txn.Part_ID).toBe('sp-1')

    const detached = await post(
      { id: 'txn-1', partId: null, expectedPartId: 'sp-1' },
      { db }
    )
    expect(detached.status).toBe(200)
    expect(db.state.txn.Part_ID).toBeNull()
  })

  it('refuses to delete a ledger row while its stock move is still applied', async () => {
    const db = makeDb({ parts: [{ id: 'sp-1', Stock_Qty: 7 }] })
    const res = await post({ id: 'txn-1' }, { db })

    expect(res.status).toBe(409)
    expect(db.state.txn).not.toBeNull()
  })

  it('deletes a compensated or orphan marker', async () => {
    const compensated = makeDb({ parts: [{ id: 'sp-1', Stock_Qty: 5 }] })
    const first = await post({ id: 'txn-1' }, { db: compensated })
    expect(first.status).toBe(200)
    expect(compensated.state.txn).toBeNull()

    const orphan = makeDb({ txn: { Part_ID: null }, parts: [] })
    const second = await post({ id: 'txn-1' }, { db: orphan })
    expect(second.status).toBe(200)
    expect(orphan.state.txn).toBeNull()
  })

  it('refuses to detach a marker while its stock move is still applied', async () => {
    const db = makeDb({ parts: [{ id: 'sp-1', Stock_Qty: 7 }] })
    const res = await post(
      { id: 'txn-1', partId: null, expectedPartId: 'sp-1' },
      { db }
    )

    expect(res.status).toBe(409)
    expect(db.state.txn.Part_ID).toBe('sp-1')
  })

  it('requires edit to link and delete to remove a marker', async () => {
    const permissions = { stock: ['edit'] }
    const deleteDb = makeDb({ role: 'technician', permissions, parts: [{ id: 'sp-1', Stock_Qty: 5 }] })
    const denied = await post({ id: 'txn-1' }, { role: 'technician', db: deleteDb })
    expect(denied.status).toBe(403)
    expect(deleteDb.state.txn).not.toBeNull()

    const linkDb = makeDb({ role: 'technician', permissions, txn: { Part_ID: null } })
    const linked = await post({ id: 'txn-1', partId: 'sp-1' }, { role: 'technician', db: linkDb })
    expect(linked.status).toBe(200)
    expect(linkDb.state.txn.Part_ID).toBe('sp-1')

    const addOnlyDb = makeDb({ role: 'technician', permissions: { stock: ['add'] }, txn: { Part_ID: null } })
    const addOnly = await post({ id: 'txn-1', partId: 'sp-1' }, { role: 'technician', db: addOnlyDb })
    expect(addOnly.status).toBe(403)
    expect(addOnlyDb.state.txn.Part_ID).toBeNull()
  })

  it('returns a missing-row 404 message the strict client predicate recognizes', async () => {
    const db = makeDb({ txn: null })
    const res = await post(
      { id: 'txn-missing', partId: null, expectedPartId: 'sp-1' },
      { db }
    )

    expect(res.status).toBe(404)
    expect((await res.json()).error).toContain('ไม่พบข้อมูล')
  })

  it('rejects a view-only account', async () => {
    const db = makeDb({ role: 'viewer' })
    const res = await post({ id: 'txn-1' }, { role: 'viewer', db })
    expect(res.status).toBe(403)
    expect(db.state.txn).not.toBeNull()
  })
})
