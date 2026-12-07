import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  dbRows: [],
  appConfigLogs: [],
  failExtraColsOnFirstInsert: true,
}))

vi.mock('./dbClient', async (importOriginal) => {
  const actual = await importOriginal()
  const from = (table) => {
    if (table === 'needle_history_logs') {
      return {
        select: () => ({
          order: async () => ({ data: [...mocks.dbRows], error: null }),
        }),
        insert: async ([payload]) => {
          if (
            mocks.failExtraColsOnFirstInsert &&
            Object.prototype.hasOwnProperty.call(payload, 'Movement_Type')
          ) {
            return {
              data: null,
              error: { message: 'D1_ERROR: table needle_history_logs has no column named Movement_Type' },
            }
          }
          mocks.dbRows.unshift({ ...payload })
          return { data: [{ ...payload }], error: null }
        },
        delete: () => ({
          eq: async (col, val) => {
            mocks.dbRows = mocks.dbRows.filter((r) => r[col] !== val)
            return { error: null }
          },
        }),
      }
    }
    if (table === 'appconfigs') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: mocks.appConfigLogs.length > 0 ? { value: JSON.stringify(mocks.appConfigLogs) } : null,
              error: null,
            }),
          }),
        }),
        upsert: async (arg) => {
          const row = Array.isArray(arg) ? arg[0] : arg
          if (row?.key === 'needle_history_logs') {
            mocks.appConfigLogs = JSON.parse(row.value || '[]')
          }
          return { data: [row], error: null }
        },
        delete: () => ({
          eq: async () => {
            mocks.appConfigLogs = []
            return { error: null }
          },
        }),
      }
    }
    return {
      select: () => ({ order: async () => ({ data: [], error: null }) }),
    }
  }
  return {
    ...actual,
    db: { from },
  }
})

import { NeedleHistoryAPI } from './entities'

describe('NeedleHistoryAPI D1 6-column metadata round-trip (#12)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.dbRows = []
    mocks.appConfigLogs = []
    mocks.failExtraColsOnFirstInsert = true
  })

  it('preserves Movement_Type, Request_ID, Request_No, Shift, Issuer_Name, Tracks_Requested across list() when D1 strips extra columns', async () => {
    await NeedleHistoryAPI.create({
      id: 'LOG-SPARE-101',
      setId: 'NS-001',
      actionType: 'ISSUE_SPARE',
      movementType: 'SPARE_ISSUE',
      quantity: 20,
      requestId: 'REQ-55',
      requestNo: 'SNR-55',
      shift: 'กะดึก',
      issuerName: 'วิชัย',
      tracksRequested: { dial: { t1: 20 } },
    })

    expect(mocks.appConfigLogs.length).toBe(1)
    localStorage.clear()
    const logs = await NeedleHistoryAPI.list()
    const found = logs.find((l) => l.id === 'LOG-SPARE-101')
    expect(found).toBeTruthy()
    expect(found.movementType).toBe('SPARE_ISSUE')
    expect(found.requestId).toBe('REQ-55')
    expect(found.requestNo).toBe('SNR-55')
    expect(found.shift).toBe('กะดึก')
    expect(found.issuerName).toBe('วิชัย')
    expect(found.tracksRequested).toEqual({ dial: { t1: 20 } })
  })
})
