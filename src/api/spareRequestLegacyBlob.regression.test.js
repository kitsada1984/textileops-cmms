import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  tableRows: [],
  tableError: false,
  store: {},
  saveCalls: [],
}))

vi.mock('./dbClient', () => {
  const tableErr = () => ({ message: 'relation "spare_needle_requests" does not exist' })
  const makeBuilder = (table) => {
    let action = 'select'
    let payload = null
    let idFilter = null
    const builder = {
      select: () => builder,
      order: async () => {
        if (mocks.tableError) return { data: null, error: tableErr() }
        return { data: mocks.tableRows.map((r) => ({ ...r })), error: null }
      },
      insert: (rows) => {
        action = 'insert'
        payload = Array.isArray(rows) ? rows[0] : rows
        return builder
      },
      update: (fields) => {
        action = 'update'
        payload = fields
        return builder
      },
      delete: () => {
        action = 'delete'
        return builder
      },
      eq: (column, value) => {
        if (column === 'id') idFilter = value
        return builder
      },
      maybeSingle: async () => {
        if (action === 'select' && idFilter !== null) {
          if (mocks.tableError) return { data: null, error: tableErr() }
          return {
            data: mocks.tableRows.find((r) => String(r.id) === String(idFilter)) || null,
            error: null,
          }
        }
        if (mocks.tableError) return { data: null, error: tableErr() }
        if (action === 'insert') {
          mocks.tableRows.push({ ...payload, updated_at: 'V-NEW' })
          return { data: { ...payload, updated_at: 'V-NEW' }, error: null }
        }
        if (action === 'update') {
          const idx = mocks.tableRows.findIndex((r) => String(r.id) === String(idFilter))
          if (idx < 0) return { data: null, error: null }
          mocks.tableRows[idx] = { ...mocks.tableRows[idx], ...payload }
          return { data: { ...mocks.tableRows[idx] }, error: null }
        }
        return { data: null, error: null }
      },
    }
    // delete path awaits `.eq('id', id)` directly
    builder.then = (ok) => {
      if (mocks.tableError) return Promise.resolve({ error: tableErr() }).then(ok)
      if (action === 'delete') {
        const before = mocks.tableRows.length
        mocks.tableRows = mocks.tableRows.filter((r) => String(r.id) !== String(idFilter))
        return Promise.resolve({ error: null, data: before === mocks.tableRows.length ? [] : [{ id: idFilter }] }).then(ok)
      }
      return Promise.resolve({ data: null, error: null }).then(ok)
    }
    return builder
  }
  return {
    db: {
      from: (table) => {
        if (table !== 'spare_needle_requests') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }
        return makeBuilder(table)
      },
    },
    getActiveDbProvider: () => 'supabase',
  }
})

vi.mock('../modules/systemConfig', () => ({
  getSystemConfig: vi.fn(async (key, opts) => (
    Object.prototype.hasOwnProperty.call(mocks.store, key) ? mocks.store[key] : opts?.defaultValue
  )),
  saveSystemConfig: vi.fn(async (key, value) => {
    mocks.saveCalls.push(key)
    mocks.store[key] = value
    return true
  }),
  saveSystemConfigVersioned: vi.fn(async (key, value) => {
    mocks.saveCalls.push(key)
    mocks.store[key] = value
    return true
  }),
  deleteSystemConfig: vi.fn(async (key) => {
    delete mocks.store[key]
    return true
  }),
}))

import { SpareNeedleRequestAPI } from './entities'

describe('A-08: SpareNeedleRequestAPI keeps the legacy appconfigs blob in sync', () => {
  beforeEach(() => {
    localStorage.clear()
    mocks.tableRows = []
    mocks.tableError = false
    mocks.store = {}
    mocks.saveCalls = []
  })

  it('updates the legacy blob row on a table update success so fallback reads are not stale', async () => {
    mocks.tableRows = [{ id: 'SNR-1', request_no: 'SNR-1', status: 'PENDING', updated_at: 'V1' }]
    mocks.store.spare_needle_requests = [{ id: 'SNR-1', request_no: 'SNR-1', status: 'PENDING', updated_at: 'V1' }]

    await SpareNeedleRequestAPI.update('SNR-1', { status: 'PREPARED', expectedUpdatedAt: 'V1' })

    mocks.tableError = true
    const fallback = await SpareNeedleRequestAPI.getById('SNR-1')
    expect(fallback.status).toBe('PREPARED')
    expect(mocks.saveCalls).toContain('spare_needle_requests')
  })

  it('removes the deleted row from the legacy blob on a table delete success', async () => {
    mocks.tableRows = [{ id: 'SNR-1', request_no: 'SNR-1', status: 'PENDING', updated_at: 'V1' }]
    mocks.store.spare_needle_requests = [{ id: 'SNR-1', request_no: 'SNR-1', status: 'PENDING', updated_at: 'V1' }]

    await SpareNeedleRequestAPI.delete('SNR-1')

    mocks.tableError = true
    expect(await SpareNeedleRequestAPI.getById('SNR-1')).toBeNull()
    const list = await SpareNeedleRequestAPI.list()
    expect(list.some((r) => r.id === 'SNR-1')).toBe(false)
  })

  it('adds a newly created request to an existing legacy blob array', async () => {
    mocks.store.spare_needle_requests = []
    mocks.tableRows = []

    await SpareNeedleRequestAPI.create({
      id: 'SNR-NEW',
      request_no: 'SNR-NEW',
      machine_mc: 'MC-1',
      status: 'PENDING',
    })

    mocks.tableError = true
    const fallback = await SpareNeedleRequestAPI.getById('SNR-NEW')
    expect(fallback?.id).toBe('SNR-NEW')
  })
})
