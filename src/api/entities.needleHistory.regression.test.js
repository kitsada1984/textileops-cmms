import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  dbRows: [],
  appConfigLogs: [],
  failExtraColsOnFirstInsert: true,
  failAppConfigUpsert: false,
  failTableDelete: false,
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
            if (mocks.failTableDelete) {
              return { error: { message: 'D1_ERROR: delete failed' } }
            }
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
            if (mocks.failAppConfigUpsert) {
              return { data: null, error: { message: 'AppConfig write failed' } }
            }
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
    mocks.failAppConfigUpsert = false
    mocks.failTableDelete = false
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

  it('A-07: keeps an explicit createdAt as created_at so restored historical logs keep their order', async () => {
    await NeedleHistoryAPI.create({
      id: 'LOG-HIST-1',
      setId: 'NS-001',
      actionType: 'ISSUE',
      quantity: 2,
      createdAt: '2025-01-02T03:04:05.000Z',
    })
    const row = mocks.dbRows.find((r) => r.id === 'LOG-HIST-1')
    expect(row).toBeTruthy()
    expect(row.created_at).toBe('2025-01-02T03:04:05.000Z')
  })

  it('rolls back the inserted row and local mirror when the appconfig mirror write fails', async () => {
    mocks.failAppConfigUpsert = true

    await expect(
      NeedleHistoryAPI.create({
        id: 'LOG-ATOMIC-1',
        setId: 'NS-001',
        actionType: 'ISSUE',
        movementType: 'OUT',
        quantity: 5,
      })
    ).rejects.toThrow(/AppConfig write failed/)

    expect(mocks.dbRows).toEqual([])
    expect(mocks.appConfigLogs).toEqual([])
    expect(localStorage.getItem('textileops_tbl_needle_history_logs')).toBeNull()
  })

  it('flags the orphan id when its own DB rollback also fails so callers can retry cleanup', async () => {
    mocks.failAppConfigUpsert = true
    mocks.failTableDelete = true

    let caught = null
    try {
      await NeedleHistoryAPI.create({
        id: 'LOG-ATOMIC-2',
        setId: 'NS-001',
        actionType: 'ISSUE',
        movementType: 'OUT',
        quantity: 3,
      })
    } catch (err) {
      caught = err
    }

    expect(caught?.message).toMatch(/AppConfig write failed/)
    expect(caught?.orphanHistoryLogId).toBe('LOG-ATOMIC-2')
    // The row is still present because the rollback delete was simulated as failing.
    expect(mocks.dbRows.some((r) => r.id === 'LOG-ATOMIC-2')).toBe(true)
  })
})
