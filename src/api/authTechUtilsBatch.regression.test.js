import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createAuthToken } from '../../functions/api/_auth.js'
import { onRequestPost as d1QueryPost } from '../../functions/api/d1/query.js'
import { onRequestGet as d1AuthMeGet } from '../../functions/api/d1/auth/me.js'
import { TechnicianAPI } from './entities.js'
import { summarizeMachineParts } from '../utils/stockMovementMC.js'
import { buildDesktopViewerHtml } from '../utils/pdfDesktopViewer.js'

describe('Batch 1 — Auth Live Role, TechnicianAPI IDs, StockMC NaN & PDF Orientation Guards', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('1. D1 query enforces live DB role/status (blocks demoted viewer write & allows promoted technician write) and /me refreshes token', async () => {
    const env = { AUTH_SECRET: 'test-secret-key-123' }

    // Case A: User promoted from viewer -> technician in DB, still holding old viewer token
    const oldViewerToken = await createAuthToken(env, { uid: 'u1', username: 'line1', role: 'viewer' })
    const dbPromoted = {
      prepare: (sql) => ({
        bind: (...args) => ({
          first: async () => {
            if (sql.includes('FROM users WHERE id = ?')) return { id: 'u1', username: 'line1', full_name: 'Line 1', role: 'technician', status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit'] }) }
            return null
          },
          all: async () => ({ results: [{ id: 'wo-1', Job_ID: 'JOB-1' }] }),
          run: async () => ({ success: true }),
        }),
      }),
      batch: async () => [{ results: [{ id: 'wo-1' }] }],
    }

    const writeReq = new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${oldViewerToken}`,
      },
      body: JSON.stringify({
        table: 'workorders',
        action: 'insert',
        data: { Job_ID: 'JOB-1', MC: 'MC-1', Status: 'IN_PROGRESS' },
      }),
    })
    const writeRes = await d1QueryPost({ request: writeReq, env: { ...env, DB: dbPromoted } })
    expect(writeRes.status).toBe(200)

    // /api/d1/auth/me should issue a refreshed token when DB role !== token role
    const meReq = new Request('https://test/api/d1/auth/me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${oldViewerToken}` },
    })
    const meRes = await d1AuthMeGet({ request: meReq, env: { ...env, DB: dbPromoted } })
    const meJson = await meRes.json()
    expect(meJson.ok).toBe(true)
    expect(meJson.token).toBeTruthy()

    // Case B: Demoted/inactive user holding old admin token must be rejected
    const oldAdminToken = await createAuthToken(env, { uid: 'u2', username: 'admin2', role: 'admin' })
    const dbInactive = {
      prepare: (sql) => ({
        bind: () => ({
          first: async () => {
            if (sql.includes('FROM users WHERE id = ?')) return { role: 'viewer', status: 'inactive' }
            return null
          },
          all: async () => ({ results: [] }),
        }),
      }),
    }
    const adminReq = new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${oldAdminToken}`,
      },
      body: JSON.stringify({ table: 'workorders', action: 'select' }),
    })
    const adminRes = await d1QueryPost({ request: adminReq, env: { ...env, DB: dbInactive } })
    expect(adminRes.status).toBe(401)
  })

  it('2. TechnicianAPI.create does not collide with existing TECH-00N IDs after deleting an earlier entry', async () => {
    let store = [
      { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'A' },
      { id: 'TECH-003', Technician_ID: 'TECH-003', Name: 'C' },
    ]
    vi.spyOn(TechnicianAPI, 'list').mockImplementation(async () => [...store])
    vi.spyOn(TechnicianAPI, 'saveAll').mockImplementation(async (next) => { store = next })

    const created = await TechnicianAPI.create({ Name: 'D' })
    expect(created.id).toBe('TECH-004')
    expect(created.Technician_ID).toBe('TECH-004')
  })

  it('2b. TechnicianAPI.create allocates a free id when the UI-requested id is already taken', async () => {
    let store = [
      { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'A' },
      { id: 'TECH-002', Technician_ID: 'TECH-002', Name: 'B' },
    ]
    vi.spyOn(TechnicianAPI, 'list').mockImplementation(async () => [...store])
    vi.spyOn(TechnicianAPI, 'saveAll').mockImplementation(async (next) => { store = next })

    // Two admins both opened the modal when TECH-003 was the next free id.
    const created = await TechnicianAPI.create({ id: 'TECH-003', Name: 'C' })
    const second = await TechnicianAPI.create({ id: 'TECH-003', Name: 'D' })

    expect(created.id).toBe('TECH-003')
    expect(second.id).not.toBe('TECH-003')
    expect(store.filter((t) => t.id === second.id)).toHaveLength(1)
    expect(new Set(store.map((t) => t.id)).size).toBe(store.length)
  })

  it('3. summarizeMachineParts handles non-numeric strings without producing NaN', () => {
    const res = summarizeMachineParts([
      { Part_Code: 'SP-1', Qty_Change: '-3', Unit_Price: '1200' },
      { Part_Code: 'SP-2', Qty_Change: 'bad', Unit_Price: '-' },
    ])
    expect(Number.isNaN(res.totalQty)).toBe(false)
    expect(Number.isNaN(res.totalCost)).toBe(false)
    expect(res.totalQty).toBe(3)
    expect(res.totalCost).toBe(3600)
  })

  it('4. buildDesktopViewerHtml sanitizes orientation inside inline script', () => {
    const html = buildDesktopViewerHtml({
      title: 'Test',
      contentHtml: '<p>Hello</p>',
      orientation: "portrait'; alert(1);//",
    })
    expect(html).toContain("var currentOrientation = 'portrait';")
    expect(html).not.toContain('alert(1)')
  })
})
