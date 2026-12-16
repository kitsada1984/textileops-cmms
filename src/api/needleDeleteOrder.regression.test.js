import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  needleRows: [],
  historyRows: [],
  store: {},
  log: [],
  failSaveKey: null,
}))

vi.mock('./dbClient', () => ({
  getActiveDbProvider: () => 'supabase',
  db: {
    from: (table) => {
      const rowsKey = table === 'needle_sets' ? 'needleRows' : table === 'needle_history_logs' ? 'historyRows' : null
      const getRows = () => (rowsKey ? mocks[rowsKey] : [])
      const setRows = (next) => { if (rowsKey) mocks[rowsKey] = next }
      if (table === 'needle_sets') {
        return {
          select: (columns) => {
            if (columns === 'id, Set_ID') {
              return {
                eq: (column, value) => ({
                  maybeSingle: async () => ({
                    data: getRows().find((r) => String(r[column]) === String(value)) || null,
                    error: null,
                  }),
                }),
              }
            }
            return { data: [...getRows()], error: null }
          },
          insert: async (payload) => {
            const list = Array.isArray(payload) ? payload : [payload]
            setRows([...getRows(), ...list])
            return { data: list, error: null }
          },
          upsert: async (payload) => {
            const list = Array.isArray(payload) ? payload : [payload]
            const next = [...getRows()]
            for (const row of list) {
              const idx = next.findIndex((r) => String(r.id) === String(row.id))
              if (idx >= 0) next[idx] = { ...next[idx], ...row }
              else next.push(row)
            }
            setRows(next)
            return { data: list, error: null }
          },
          delete: () => ({
            eq: async (column, value) => {
              mocks.log.push(`delete:${table}`)
              const doomed = getRows().filter((r) => String(r[column]) === String(value))
              setRows(getRows().filter((r) => String(r[column]) !== String(value)))
              return { data: doomed, error: null }
            },
          }),
        }
      }
      if (table === 'needle_history_logs') {
        return {
          select: (columns) => {
            if (columns === 'id, Log_ID, Set_ID') {
              return {
                eq: (column, value) => ({
                  maybeSingle: async () => ({
                    data: getRows().find((r) => String(r[column]) === String(value)) || null,
                    error: null,
                  }),
                }),
              }
            }
            return { order: async () => ({ data: [...getRows()], error: null }) }
          },
          insert: async (payload) => {
            const list = Array.isArray(payload) ? payload : [payload]
            setRows([...getRows(), ...list])
            return { data: list, error: null }
          },
          upsert: async (payload) => {
            const list = Array.isArray(payload) ? payload : [payload]
            const next = [...getRows()]
            for (const row of list) {
              const idx = next.findIndex((r) => String(r.id) === String(row.id))
              if (idx >= 0) next[idx] = { ...next[idx], ...row }
              else next.push(row)
            }
            setRows(next)
            return { data: list, error: null }
          },
          delete: () => ({
            eq: async (column, value) => {
              mocks.log.push(`delete:${table}`)
              const doomed = getRows().filter((r) => String(r[column]) === String(value))
              setRows(getRows().filter((r) => String(r[column]) !== String(value)))
              return { data: doomed, error: null }
            },
          }),
        }
      }
      return { select: async () => ({ data: [], error: null }) }
    },
  },
}))

vi.mock('../modules/systemConfig', () => ({
  getSystemConfig: vi.fn(async (key, opts) => (key in mocks.store ? mocks.store[key] : opts?.defaultValue)),
  saveSystemConfig: vi.fn(async (key, val) => {
    mocks.log.push(`save:${key}`)
    if (mocks.failSaveKey === key) throw new Error('blob save failed')
    mocks.store[key] = val
    return true
  }),
  saveSystemConfigVersioned: vi.fn(async (key, val) => {
    mocks.log.push(`save:${key}`)
    if (mocks.failSaveKey === key) throw new Error('blob save failed')
    mocks.store[key] = val
    return true
  }),
  deleteSystemConfig: vi.fn(async (key) => {
    delete mocks.store[key]
    return true
  }),
}))

import { NeedleSetAPI, NeedleHistoryAPI } from './entities'

describe('B-05: legacy blob cleanup happens before the dedicated-table delete', () => {
  beforeEach(() => {
    localStorage.clear()
    mocks.log = []
    mocks.failSaveKey = null
    mocks.needleRows = [
      { id: 'NS-A', Set_ID: 'NS-A', Quantity: 5 },
      { id: 'NS-B', Set_ID: 'NS-B', Quantity: 4 },
    ]
    mocks.historyRows = [
      { id: 'LOG-A', Log_ID: 'LOG-A', Set_ID: 'NS-A', Action_Type: 'รับเข้า (Stock In)' },
      { id: 'LOG-B', Log_ID: 'LOG-B', Set_ID: 'NS-B', Action_Type: 'รับเข้า (Stock In)' },
    ]
    mocks.store = {
      needle_sets: [...mocks.needleRows],
      needle_history_logs: [...mocks.historyRows],
    }
  })

  it('aborts the needle-set delete before touching the table when blob cleanup fails', async () => {
    mocks.failSaveKey = 'needle_sets'

    await expect(NeedleSetAPI.delete('NS-A')).rejects.toThrow(/blob save failed/)
    expect(mocks.log).not.toContain('delete:needle_sets')
    expect(mocks.needleRows.map((r) => r.id)).toContain('NS-A')
  })

  it('aborts the history delete before touching the table when blob cleanup fails', async () => {
    mocks.failSaveKey = 'needle_history_logs'

    await expect(NeedleHistoryAPI.deleteManyByIds(['LOG-A'])).rejects.toThrow(/blob save failed/)
    expect(mocks.log).not.toContain('delete:needle_history_logs')
    expect(mocks.historyRows.map((r) => r.id)).toContain('LOG-A')
  })

  it('cleans the legacy blob before deleting the needle-set table row', async () => {
    await NeedleSetAPI.delete('NS-A')

    const saveIdx = mocks.log.indexOf('save:needle_sets')
    const deleteIdx = mocks.log.indexOf('delete:needle_sets')
    expect(saveIdx).toBeGreaterThanOrEqual(0)
    expect(deleteIdx).toBeGreaterThan(saveIdx)
    expect(mocks.needleRows.map((r) => r.id)).toEqual(['NS-B'])
  })
})
