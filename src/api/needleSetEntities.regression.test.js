import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  needleRows: [],
  updateEqIdResult: { data: [], error: null },
  updateEqSetIdResult: { data: [], error: null },
  upsertSpy: vi.fn().mockResolvedValue({ data: [], error: null }),
  deleteResult: { data: [{ id: 's1' }], error: null },
  spareReqUpdateResult: { data: null, error: null },
  spareReqEqSpy: vi.fn(),
  systemConfigStore: {},
}))

vi.mock('./dbClient', () => ({
  db: {
    from: (table) => {
      if (table === 'needle_sets') {
        return {
          select: vi.fn(async () => ({ data: mocks.needleRows, error: null })),
          update: vi.fn(() => ({
            eq: vi.fn(async (col) => {
              if (col === 'id') return mocks.updateEqIdResult
              if (col === 'Set_ID') return mocks.updateEqSetIdResult
              return { data: [], error: null }
            }),
          })),
          upsert: mocks.upsertSpy,
          delete: vi.fn(() => ({
            eq: vi.fn(async () => mocks.deleteResult),
          })),
        }
      }
      if (table === 'spare_needle_requests') {
        const builder = {
          update: vi.fn(() => builder),
          eq: vi.fn((col, val) => {
            mocks.spareReqEqSpy(col, val)
            return builder
          }),
          select: vi.fn(() => builder),
          maybeSingle: vi.fn(async () => mocks.spareReqUpdateResult),
        }
        return builder
      }
      return {
        select: vi.fn(async () => ({ data: [], error: null })),
      }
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

import { NeedleSetAPI, SpareNeedleRequestAPI } from './entities'

describe('NeedleSetAPI & SpareNeedleRequestAPI deletion/resurrection/expectedStatus guards (#6, #10, #13)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.needleRows = []
    mocks.systemConfigStore = {}
    mocks.updateEqIdResult = { data: [], error: null }
    mocks.updateEqSetIdResult = { data: [], error: null }
    mocks.spareReqUpdateResult = { data: null, error: null }
  })

  it('#6: deleting the final row from needle_sets does NOT resurrect initialNeedleSets sample data in subsequent list()', async () => {
    mocks.needleRows = [{ id: 'NS-ONLY', Set_ID: 'NS-ONLY', Quantity: 10, Machine_Type: 'Single', Gauge: '28G', Needle_Model: 'M1', Grade: 'เกรด B' }]
    mocks.systemConfigStore.needle_sets = { _notice: 'Legacy cache migrated to dedicated table' }
    await NeedleSetAPI.delete('NS-ONLY')
    mocks.needleRows = []
    mocks.systemConfigStore.needle_sets = { _notice: 'Legacy cache migrated to dedicated table' }

    const afterDeleteList = await NeedleSetAPI.list()
    expect(afterDeleteList).toEqual([])
  })

  it('#6: NeedleSetAPI.update throws missing-row error instead of upserting deleted set back into DB', async () => {
    mocks.updateEqIdResult = { data: [], error: null }
    mocks.updateEqSetIdResult = { data: [], error: null }

    await expect(
      NeedleSetAPI.update('NS-DELETED', { id: 'NS-DELETED', quantity: 5 })
    ).rejects.toThrow(/ไม่พบ|not found|deleted/i)
    expect(mocks.upsertSpy).not.toHaveBeenCalled()
  })

  it('#10 & #13: SpareNeedleRequestAPI.update enforces expectedStatus filter and throws instead of appconfigs fallback when 0 rows matched', async () => {
    mocks.spareReqUpdateResult = { data: null, error: null }

    await expect(
      SpareNeedleRequestAPI.update('snr-missing', { status: 'PREPARED', expectedStatus: 'PENDING' })
    ).rejects.toThrow(/ไม่พบ|สถานะเปลี่ยน|ถูกดำเนินการ|not found|conflict/i)

    expect(mocks.spareReqEqSpy).toHaveBeenCalledWith('id', 'snr-missing')
    expect(mocks.spareReqEqSpy).toHaveBeenCalledWith('status', 'PENDING')
  })
})
