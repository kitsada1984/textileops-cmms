import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  needleRows: [],
  historyRows: [],
  systemConfigStore: {},
  needleUpsert: vi.fn(async (rows) => {
    const list = Array.isArray(rows) ? rows : [rows]
    for (const row of list) {
      const idx = mocks.needleRows.findIndex((r) => String(r.id) === String(row.id))
      if (idx >= 0) mocks.needleRows[idx] = { ...mocks.needleRows[idx], ...row }
      else mocks.needleRows.push(row)
    }
    return { data: list, error: null }
  }),
  historyUpsert: vi.fn(async (rows) => {
    const list = Array.isArray(rows) ? rows : [rows]
    for (const row of list) {
      const idx = mocks.historyRows.findIndex((r) => String(r.id) === String(row.id))
      if (idx >= 0) mocks.historyRows[idx] = { ...mocks.historyRows[idx], ...row }
      else mocks.historyRows.push(row)
    }
    return { data: list, error: null }
  }),
}))

vi.mock('./dbClient', () => ({
  getActiveDbProvider: () => 'supabase',
  db: {
    from: (table) => {
      if (table === 'needle_sets') {
        return {
          // A real SELECT returns its own snapshot; the upsert must not mutate the
          // array the previous read returned. The identity probe reads only
          // 'id, Set_ID' through an eq/maybeSingle builder.
          select: vi.fn((columns) => {
            if (columns === 'id, Set_ID') {
              return {
                eq: (column, value) => ({
                  maybeSingle: async () => ({
                    data: mocks.needleRows.find((r) => String(r[column]) === String(value)) || null,
                    error: null,
                  }),
                }),
              }
            }
            return { data: [...mocks.needleRows], error: null }
          }),
          insert: vi.fn(async () => ({ data: [], error: null })),
          upsert: mocks.needleUpsert,
          update: vi.fn(() => ({ eq: vi.fn(async () => ({ data: [], error: null })) })),
          // A real DELETE removes the rows matched by the eq filter.
          delete: vi.fn(() => ({
            eq: vi.fn(async (column, value) => {
              const doomed = mocks.needleRows.filter((r) => String(r[column]) === String(value))
              mocks.needleRows = mocks.needleRows.filter((r) => String(r[column]) !== String(value))
              return { data: doomed, error: null }
            }),
          })),
        }
      }
      if (table === 'needle_history_logs') {
        return {
          // The identity probe reads 'id, Log_ID, Set_ID' through an
          // eq/maybeSingle builder; the list keeps its ordered snapshot read.
          select: vi.fn((columns) => {
            if (columns === 'id, Log_ID, Set_ID') {
              return {
                eq: (column, value) => ({
                  maybeSingle: async () => ({
                    data: mocks.historyRows.find((r) => String(r[column]) === String(value)) || null,
                    error: null,
                  }),
                }),
              }
            }
            return { order: vi.fn(async () => ({ data: [...mocks.historyRows], error: null })) }
          }),
          insert: vi.fn(async () => ({ data: [], error: null })),
          upsert: mocks.historyUpsert,
          // A real DELETE removes the rows matched by the eq filter.
          delete: vi.fn(() => ({
            eq: vi.fn(async (column, value) => {
              const doomed = mocks.historyRows.filter((r) => String(r[column]) === String(value))
              mocks.historyRows = mocks.historyRows.filter((r) => String(r[column]) !== String(value))
              return { data: doomed, error: null }
            }),
          })),
        }
      }
      return { select: vi.fn(async () => ({ data: [], error: null })) }
    },
  },
}))

vi.mock('../modules/systemConfig', () => ({
  getSystemConfig: vi.fn(async (key, opts) => {
    // Simulate a cloud read failure for the needle blob keys during a strict
    // (throwOnCloudError) read when the key is absent from the mock store. The
    // marker keys (needle_sets_legacy_migrated / needle_history_logs_legacy_migrated)
    // are never treated as blob keys so existing tests keep their marker behaviour.
    const isBlobKey = key === 'needle_sets' || key === 'needle_history_logs'
    if (opts?.throwOnCloudError && isBlobKey && !(key in mocks.systemConfigStore)) {
      const err = new Error(`ไม่สามารถอ่านค่า config "${key}" ได้ (cloud error)`)
      err.code = 'SYSTEM_CONFIG_CLOUD_ERROR'
      throw err
    }
    return key in mocks.systemConfigStore ? mocks.systemConfigStore[key] : opts?.defaultValue
  }),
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

  it('does not resurrect a set deleted from the table when the blob is stale (marker set)', async () => {
    mocks.systemConfigStore.needle_sets_legacy_migrated = true
    const tableSet = { id: 'NS-KEEP', Set_ID: 'NS-KEEP', Quantity: 5 }
    const staleDeleted = { id: 'NS-DELETED', Set_ID: 'NS-DELETED', Quantity: 9 }
    mocks.needleRows = [tableSet]
    mocks.systemConfigStore.needle_sets = [staleDeleted, tableSet]

    const listed = await NeedleSetAPI.list()

    expect(listed.map((s) => s.id)).not.toContain('NS-DELETED')
    expect(mocks.needleUpsert).not.toHaveBeenCalled()
  })

  it('does not resurrect a set from the blob when the table is empty and the marker is set', async () => {
    mocks.systemConfigStore.needle_sets_legacy_migrated = true
    mocks.needleRows = []
    mocks.systemConfigStore.needle_sets = [{ id: 'NS-DELETED', Set_ID: 'NS-DELETED', Quantity: 9 }]

    const listed = await NeedleSetAPI.list()

    expect(listed).toEqual([])
    expect(mocks.needleUpsert).not.toHaveBeenCalled()
  })

  it('does not duplicate a legacy row whose id differs from Set_ID', async () => {
    mocks.needleRows = [{ id: 'uuid-1', Set_ID: 'NS-1', Quantity: 5 }]
    mocks.systemConfigStore.needle_sets = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5 }]

    const listed = await NeedleSetAPI.list()

    expect(listed).toHaveLength(1)
    expect(mocks.needleUpsert).not.toHaveBeenCalled()
  })

  it('does not duplicate a legacy history log whose id differs from Log_ID', async () => {
    mocks.historyRows = [{ id: 'uuid-log-1', Log_ID: 'LOG-1', Set_ID: 'NS-1', Action_Type: 'รับเข้า (Stock In)' }]
    mocks.systemConfigStore.needle_history_logs = [{ id: 'LOG-1', Log_ID: 'LOG-1', Set_ID: 'NS-1', Action_Type: 'รับเข้า (Stock In)' }]

    const listed = await NeedleHistoryAPI.list()

    expect(listed).toHaveLength(1)
    expect(mocks.historyUpsert).not.toHaveBeenCalled()
  })

  it('does not resurrect a history log deleted from the table when the blob is stale (marker set)', async () => {
    mocks.systemConfigStore.needle_history_logs_legacy_migrated = true
    mocks.historyRows = [{ id: 'LOG-KEEP', Log_ID: 'LOG-KEEP', Set_ID: 'NS-KEEP', Action_Type: 'รับเข้า (Stock In)' }]
    mocks.systemConfigStore.needle_history_logs = [{ id: 'LOG-DELETED', Log_ID: 'LOG-DELETED', Set_ID: 'NS-KEEP', Action_Type: 'เบิกออก (Stock Out)' }]

    const listed = await NeedleHistoryAPI.list()

    expect(listed.map((l) => l.id)).not.toContain('LOG-DELETED')
    expect(mocks.historyUpsert).not.toHaveBeenCalled()
  })

  it('migrates blob-only sets into an empty table instead of losing them when one is deleted', async () => {
    const survivor = { id: 'NS-B', Set_ID: 'NS-B', Quantity: 4, Machine_Type: 'Single', Gauge: '28G', Needle_Model: 'M2', Grade: 'เกรด B' }
    const doomed = { id: 'NS-A', Set_ID: 'NS-A', Quantity: 9, Machine_Type: 'Single', Gauge: '28G', Needle_Model: 'M1', Grade: 'เกรด B' }
    mocks.needleRows = []
    mocks.systemConfigStore.needle_sets = [doomed, survivor]

    await NeedleSetAPI.delete('NS-A')

    expect(mocks.needleRows.map((r) => r.id)).toEqual(['NS-B'])
    expect((mocks.systemConfigStore.needle_sets || []).map((r) => r.id || r.Set_ID)).toEqual(['NS-B'])
    const listed = await NeedleSetAPI.list()
    expect(listed.map((s) => s.id)).toEqual(['NS-B'])
  })

  it('deleting a legacy row whose table id differs from Set_ID removes the blob copy too', async () => {
    mocks.systemConfigStore.needle_sets_legacy_migrated = true
    mocks.needleRows = [
      { id: 'uuid-1', Set_ID: 'NS-1', Quantity: 5 },
      { id: 'NS-KEEP', Set_ID: 'NS-KEEP', Quantity: 3 },
    ]
    mocks.systemConfigStore.needle_sets = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5 }]

    await NeedleSetAPI.delete('uuid-1')

    expect(mocks.needleRows.map((r) => r.id)).toEqual(['NS-KEEP'])
    expect((mocks.systemConfigStore.needle_sets || []).map((r) => r.id)).toEqual([])
  })

  it('migrates blob-only history logs into an empty table instead of losing them when one is deleted', async () => {
    const survivor = { id: 'LOG-B', Log_ID: 'LOG-B', Set_ID: 'NS-B', Action_Type: 'รับเข้า (Stock In)', Qty_Change: 4 }
    const doomed = { id: 'LOG-A', Log_ID: 'LOG-A', Set_ID: 'NS-A', Action_Type: 'เบิกออก (Stock Out)', Qty_Change: -2 }
    mocks.historyRows = []
    mocks.systemConfigStore.needle_history_logs = [doomed, survivor]

    await NeedleHistoryAPI.deleteManyByIds(['LOG-A'])

    expect(mocks.historyRows.map((r) => r.id)).toEqual(['LOG-B'])
    expect((mocks.systemConfigStore.needle_history_logs || []).map((r) => r.id || r.Log_ID)).toEqual(['LOG-B'])
  })

  it('deleting history logs by full identity keeps the blob mirror surgical when the marker is set', async () => {
    mocks.systemConfigStore.needle_history_logs_legacy_migrated = true
    mocks.historyRows = [
      { id: 'uuid-log-1', Log_ID: 'LOG-1', Set_ID: 'NS-KEEP', Action_Type: 'รับเข้า (Stock In)' },
      { id: 'LOG-KEEP', Log_ID: 'LOG-KEEP', Set_ID: 'NS-KEEP', Action_Type: 'รับเข้า (Stock In)' },
    ]
    mocks.systemConfigStore.needle_history_logs = [{ id: 'LOG-1', Log_ID: 'LOG-1', Set_ID: 'NS-KEEP', Action_Type: 'รับเข้า (Stock In)' }]

    await NeedleHistoryAPI.deleteManyByIds(['uuid-log-1'])

    expect(mocks.historyRows.map((r) => r.id)).toEqual(['LOG-KEEP'])
    expect((mocks.systemConfigStore.needle_history_logs || []).map((r) => r.id)).toEqual([])
  })

  it('preserves cached blob-only sets when the blob read fails', async () => {
    // The dedicated table only has NS-TABLE; the blob read (strict) fails, so
    // the only source of NS-CACHED is the localStorage cache.
    mocks.needleRows = [{ id: 'NS-TABLE', Set_ID: 'NS-TABLE', Quantity: 5 }]
    localStorage.setItem('textileops_tbl_needle_sets', JSON.stringify([{ id: 'NS-CACHED', Set_ID: 'NS-CACHED', Quantity: 7 }]))

    const listed = await NeedleSetAPI.list()

    expect(listed.map((s) => s.id)).toContain('NS-TABLE')
    expect(listed.map((s) => s.id)).toContain('NS-CACHED')
    expect(mocks.needleUpsert).not.toHaveBeenCalled()
    expect(mocks.systemConfigStore.needle_sets_legacy_migrated).toBeUndefined()
  })

  it('preserves cached history extras when the blob read fails', async () => {
    // Migration is marked done, so the core table row is authoritative but the
    // extra fields (Movement_Type / Request_No / ...) live only in the blob
    // cache. A strict blob read fails; list() must merge those extras from the
    // cache and must NOT overwrite the cache with the degraded table rows.
    mocks.historyRows = [{ id: 'LOG-1', Log_ID: 'LOG-1', Set_ID: 'NS-1', Action_Type: 'เบิกออก (Stock Out)' }]
    mocks.systemConfigStore.needle_history_logs_legacy_migrated = true
    localStorage.setItem('textileops_tbl_needle_history_logs', JSON.stringify([{ id: 'LOG-1', Log_ID: 'LOG-1', Movement_Type: 'OUT', Request_No: 'SNR-1', Shift: 'กะเช้า', Issuer_Name: 'พี่ตุ๊ก', Tracks_Requested: { dial: { t1: 5 } } }]))

    const listed = await NeedleHistoryAPI.list()

    expect(listed).toHaveLength(1)
    expect(listed[0].Movement_Type).toBe('OUT')
    expect(listed[0].Request_No).toBe('SNR-1')
    expect(listed[0].Shift).toBe('กะเช้า')
    expect(listed[0].Issuer_Name).toBe('พี่ตุ๊ก')
    expect(listed[0].Tracks_Requested).toEqual({ dial: { t1: 5 } })

    // The cache must still hold the richer cached row, not the degraded list.
    const cachedAfter = JSON.parse(localStorage.getItem('textileops_tbl_needle_history_logs'))
    expect(cachedAfter).toHaveLength(1)
    expect(cachedAfter[0].Movement_Type).toBe('OUT')
    expect(cachedAfter[0].Request_No).toBe('SNR-1')
    expect(cachedAfter[0].Tracks_Requested).toEqual({ dial: { t1: 5 } })
  })
})
