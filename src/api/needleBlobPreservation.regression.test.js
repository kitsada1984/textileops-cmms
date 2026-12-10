import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  needleRows: [],
  historyRows: [],
  systemConfigStore: {},
  needleUpsert: vi.fn(async () => ({ data: [], error: null })),
  historyUpsert: vi.fn(async () => ({ data: [], error: null })),
}))

vi.mock('./dbClient', () => ({
  db: {
    from: (table) => {
      if (table === 'needle_sets') {
        return {
          select: vi.fn(async () => ({ data: mocks.needleRows, error: null })),
          insert: vi.fn(async () => ({ data: [], error: null })),
          upsert: mocks.needleUpsert,
          update: vi.fn(() => ({ eq: vi.fn(async () => ({ data: [], error: null })) })),
          delete: vi.fn(() => ({ eq: vi.fn(async () => ({ data: [], error: null })) })),
        }
      }
      if (table === 'needle_history_logs') {
        return {
          select: vi.fn(() => ({ order: vi.fn(async () => ({ data: mocks.historyRows, error: null })) })),
          insert: vi.fn(async () => ({ data: [], error: null })),
          upsert: mocks.historyUpsert,
          delete: vi.fn(() => ({ eq: vi.fn(async () => ({ data: [], error: null })) })),
        }
      }
      return { select: vi.fn(async () => ({ data: [], error: null })) }
    },
  },
}))

vi.mock('../modules/systemConfig', () => ({
  getSystemConfig: vi.fn(async (key, opts) => (key in mocks.systemConfigStore ? mocks.systemConfigStore[key] : opts?.defaultValue)),
  saveSystemConfig: vi.fn(async (key, val) => {
    mocks.systemConfigStore[key] = val
    return true
  }),
  deleteSystemConfig: vi.fn(async (key) => {
    delete mocks.systemConfigStore[key]
    return true
  }),
}))

import { NeedleSetAPI, NeedleHistoryAPI } from './entities'

describe('legacy needle blob preservation once the dedicated table is non-empty', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.needleRows = []
    mocks.historyRows = []
    mocks.systemConfigStore = {}
  })

  it('keeps blob-only needle sets visible and preserved across a create', async () => {
    const tableSet = { id: 'NS-TABLE', Set_ID: 'NS-TABLE', Quantity: 5, Machine_Type: 'Single', Gauge: '28G', Needle_Model: 'M1', Grade: 'เกรด B' }
    const blobOnlySet = { id: 'NS-BLOB', Set_ID: 'NS-BLOB', Quantity: 7, Machine_Type: 'Double', Gauge: '24G', Needle_Model: 'M2', Grade: 'เกรด A' }
    mocks.needleRows = [tableSet]
    mocks.systemConfigStore.needle_sets = [tableSet, blobOnlySet]

    const listed = await NeedleSetAPI.list()
    expect(listed.map((s) => s.id)).toContain('NS-BLOB')

    await NeedleSetAPI.create({ id: 'NS-NEW', Set_ID: 'NS-NEW', quantity: 3, machineType: 'Single', gauge: '28G', needleModel: 'M3', grade: 'เกรด B' })

    const blobAfter = mocks.systemConfigStore.needle_sets || []
    expect(blobAfter.map((s) => s.id || s.Set_ID)).toContain('NS-BLOB')
    expect(blobAfter.map((s) => s.id || s.Set_ID)).toContain('NS-NEW')
  })

  it('keeps blob-only history logs preserved across a create', async () => {
    const tableLog = { id: 'LOG-TABLE', Log_ID: 'LOG-TABLE', Set_ID: 'NS-TABLE', Action_Type: 'รับเข้า (Stock In)', Qty_Change: 5, Balance_After: 5, created_at: '2026-12-01T08:00:00.000Z' }
    const blobOnlyLog = { id: 'LOG-BLOB', Log_ID: 'LOG-BLOB', Set_ID: 'NS-BLOB', Action_Type: 'เบิกออก (Stock Out)', Qty_Change: -2, Balance_After: 5, created_at: '2026-12-02T08:00:00.000Z' }
    mocks.historyRows = [tableLog]
    mocks.systemConfigStore.needle_history_logs = [tableLog, blobOnlyLog]

    await NeedleHistoryAPI.create({ id: 'LOG-NEW', logId: 'LOG-NEW', setId: 'NS-TABLE', actionType: 'รับเข้า (Stock In)', quantity: 1, qtyChange: 1, balanceAfter: 6, dateAction: '2026-12-03' })

    const blobAfter = mocks.systemConfigStore.needle_history_logs || []
    expect(blobAfter.map((l) => l.id || l.Log_ID)).toContain('LOG-BLOB')
    expect(blobAfter.map((l) => l.id || l.Log_ID)).toContain('LOG-NEW')
  })
})
