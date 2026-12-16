import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  needleRows: [],
  needleListResult: null,
  centerCheckRows: [],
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
          select: vi.fn(async () => mocks.needleListResult || ({ data: mocks.needleRows, error: null })),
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
      if (table === 'center_checks') {
        return {
          select: vi.fn(async () => ({ data: mocks.centerCheckRows, error: null })),
          delete: vi.fn(() => ({
            eq: vi.fn(async (_col, id) => {
              mocks.centerCheckRows = mocks.centerCheckRows.filter((r) => r.id !== id)
              return { data: [], error: null }
            }),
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
  saveSystemConfigVersioned: vi.fn(async (key, val) => {
    mocks.systemConfigStore[key] = val
    return true
  }),
  deleteSystemConfig: vi.fn(async (key) => {
    delete mocks.systemConfigStore[key]
    return true
  }),
}))

import { NeedleSetAPI, SpareNeedleRequestAPI, CenterCheckAPI } from './entities'

describe('NeedleSetAPI & SpareNeedleRequestAPI deletion/resurrection/expectedStatus guards (#6, #10, #13)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.needleRows = []
    mocks.needleListResult = null
    mocks.centerCheckRows = []
    mocks.systemConfigStore = {}
    mocks.updateEqIdResult = { data: [], error: null }
    mocks.updateEqSetIdResult = { data: [], error: null }
    mocks.spareReqUpdateResult = { data: null, error: null }
  })

  it('#6 / NR-1: deleting the final row from needle_sets does NOT resurrect initialNeedleSets sample data even on a fresh browser', async () => {
    mocks.needleRows = [{ id: 'NS-ONLY', Set_ID: 'NS-ONLY', Quantity: 10, Machine_Type: 'Single', Gauge: '28G', Needle_Model: 'M1', Grade: 'เกรด B' }]
    mocks.systemConfigStore.needle_sets = { _notice: 'Legacy cache migrated to dedicated table' }
    await NeedleSetAPI.delete('NS-ONLY')
    mocks.needleRows = []
    // Simulate a second device/fresh browser without localStorage initialization flag
    localStorage.clear()

    const afterDeleteList = await NeedleSetAPI.list()
    expect(afterDeleteList).toEqual([])
  })

  it('A-1: a needle_sets table read failure does not return bundled samples or overwrite the blob', async () => {
    mocks.needleListResult = { data: null, error: { message: 'D1 read failed' } }
    mocks.systemConfigStore.needle_sets = { _notice: 'Legacy cache migrated to dedicated table' }
    localStorage.clear()

    const listed = await NeedleSetAPI.list()

    expect(listed).toEqual([])
    expect(mocks.systemConfigStore.needle_sets).toEqual({ _notice: 'Legacy cache migrated to dedicated table' })
  })

  it('does not resurrect sample center checks on a fresh device when the server marker says initialized', async () => {
    mocks.centerCheckRows = []
    mocks.systemConfigStore.center_checks_initialized = true
    // fresh browser: no per-device localStorage flag
    localStorage.clear()

    const listed = await CenterCheckAPI.list()

    expect(listed).toEqual([])
  })

  it('does not show sample center checks when the server state cannot be read and no cache exists', async () => {
    mocks.centerCheckRows = []
    const { getSystemConfig } = await import('../modules/systemConfig')
    getSystemConfig.mockRejectedValueOnce(Object.assign(new Error('cloud error'), { code: 'SYSTEM_CONFIG_CLOUD_ERROR' }))
    localStorage.clear()

    const listed = await CenterCheckAPI.list()

    expect(listed).toEqual([])
  })

  it('serves the cached center checks when the server state cannot be read', async () => {
    mocks.centerCheckRows = []
    // An offline device keeps the real rows getSystemConfig cached on its last
    // successful read; fail-closed must suppress only the bundled samples.
    localStorage.setItem('txops_tbl_center_checks', JSON.stringify([{ id: 'cc-cached', doc_no: 'CS-CACHED' }]))
    const { getSystemConfig } = await import('../modules/systemConfig')
    const cloudError = () => Object.assign(new Error('cloud error'), { code: 'SYSTEM_CONFIG_CLOUD_ERROR' })
    // Both reads (marker, then blob) fail: the server is unreachable.
    getSystemConfig.mockRejectedValueOnce(cloudError()).mockRejectedValueOnce(cloudError())

    const listed = await CenterCheckAPI.list()

    expect(listed).toEqual([{ id: 'cc-cached', doc_no: 'CS-CACHED' }])
  })

  it('keeps a real center-check row set as initialized on the server even with an empty blob', async () => {
    mocks.centerCheckRows = [{ id: 'cc-1', doc_no: 'CS-S-20261201-001', mc: 'DA-301M', type: 'Single' }]
    mocks.systemConfigStore = {}
    localStorage.clear()

    await CenterCheckAPI.list()

    expect(mocks.systemConfigStore.center_checks_initialized).toBe(true)
  })

  it('OS-1: deleting the final row from center_checks does NOT resurrect initialCenterChecks sample data on a fresh browser', async () => {
    mocks.centerCheckRows = [{ id: 'cc-only', doc_no: 'CS-S-20261201-001', mc: 'DA-301M', type: 'Single' }]
    await CenterCheckAPI.delete('cc-only')
    // Simulate a second device/fresh browser without txops_cc_initialized in localStorage
    localStorage.clear()

    const afterDeleteList = await CenterCheckAPI.list()
    expect(afterDeleteList).toEqual([])
  })

  it('keeps surviving legacy center checks when one blob-only row is deleted', async () => {
    mocks.centerCheckRows = []
    mocks.systemConfigStore = {
      center_checks_initialized: true,
      center_checks: [
        { id: 'cc-A', doc_no: 'CS-S-20261101-001' },
        { id: 'cc-B', doc_no: 'CS-S-20261102-001' },
      ],
    }

    await CenterCheckAPI.delete('cc-A')

    const blob = mocks.systemConfigStore.center_checks || []
    expect(blob.map((c) => c.id)).toEqual(['cc-B'])
    const listed = await CenterCheckAPI.list()
    expect(listed.map((c) => c.id)).toEqual(['cc-B'])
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
