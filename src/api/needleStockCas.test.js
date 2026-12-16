import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  updateCalls: [],
  matchedRows: [],
  tableRows: [],
  probeRow: null,
  upsertFails: false,
  systemConfigStore: { needle_sets: [] },
}))

vi.mock('./dbClient', () => ({
  db: {
    from: (table) => {
      if (table !== 'needle_sets') return { select: vi.fn(async () => ({ data: [], error: null })) }
      return {
        // list() reads with '*'; updateStockCas probes existence with 'id'.
        select: vi.fn((columns) => {
          if (columns === 'id') {
            return { eq: () => ({ maybeSingle: async () => ({ data: mocks.probeRow, error: null }) }) }
          }
          return Promise.resolve({ data: [...mocks.tableRows], error: null })
        }),
        insert: vi.fn(async () => ({ data: [], error: null })),
        // A real upsert lands the row in the table so a later read sees it.
        upsert: vi.fn(async (rows) => {
          // The legacy migration's insert: tests fail it to keep a blob row blob-only.
          if (mocks.upsertFails) throw new Error('legacy migration upsert failed')
          const list = Array.isArray(rows) ? rows : [rows]
          for (const row of list) {
            const idx = mocks.tableRows.findIndex((r) => String(r.id) === String(row.id))
            if (idx >= 0) mocks.tableRows[idx] = { ...mocks.tableRows[idx], ...row }
            else mocks.tableRows.push(row)
          }
          return { data: list, error: null }
        }),
        update: (payload) => {
          const call = { payload, filters: [] }
          mocks.updateCalls.push(call)
          // A real UPDATE filters the current table by every eq condition and
          // lands the payload on the matched rows. When the modelled table has
          // no matching row, the caller-provided matchedRows fixture stands in
          // for rows that live in the table but not in the fixture.
          const resolveWrite = async () => {
            const hits = mocks.tableRows.filter((row) =>
              call.filters.every((f) => String(row[f.column]) === String(f.value))
            )
            if (hits.length === 0) return { data: mocks.matchedRows, error: null }
            const written = hits.map((row) => {
              const idx = mocks.tableRows.indexOf(row)
              mocks.tableRows[idx] = { ...row, ...payload }
              return mocks.tableRows[idx]
            })
            return { data: written, error: null }
          }
          const builder = {
            eq: (column, value) => {
              call.filters.push({ column, value })
              return builder
            },
            select: resolveWrite,
            then: (onFulfilled, onRejected) => resolveWrite().then(onFulfilled, onRejected),
          }
          return builder
        },
        delete: vi.fn(() => ({ eq: vi.fn(async () => ({ data: [], error: null })) })),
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

import { NeedleSetAPI } from './entities'

describe('NeedleSetAPI.updateStockCas', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.updateCalls = []
    mocks.matchedRows = []
    mocks.tableRows = []
    mocks.probeRow = null
    mocks.upsertFails = false
    mocks.systemConfigStore = { needle_sets: [] }
  })

  it('guards the write with the live quantity and returns the updated row', async () => {
    mocks.matchedRows = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5 }]

    const updated = await NeedleSetAPI.updateStockCas({
      id: 'NS-1',
      expectedQty: 15,
      nextQty: 5,
      fields: { id: 'NS-1', setId: 'NS-1', grade: 'เกรด A' },
    })

    expect(updated.quantity).toBe(5)
    expect(mocks.updateCalls[0].filters).toEqual([
      { column: 'id', value: 'NS-1' },
      { column: 'Quantity', value: 15 },
    ])
    expect(mocks.updateCalls[0].payload.Quantity).toBe(5)
  })

  it('returns the updated row when the offline mirror write fails after the database write', async () => {
    mocks.matchedRows = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5 }]
    // Seed the legacy-migration marker so the mirror's list() never reaches its
    // own saveSystemConfig (the marker write swallows errors), and the mirror
    // write below is the first saveSystemConfig call the rejection can hit.
    mocks.systemConfigStore.needle_sets_legacy_migrated = true
    const { saveSystemConfig } = await import('../modules/systemConfig')
    saveSystemConfig.mockRejectedValueOnce(new Error('appconfigs write failed'))

    const updated = await NeedleSetAPI.updateStockCas({
      id: 'NS-1', expectedQty: 7, nextQty: 5, fields: { id: 'NS-1', grade: 'เกรด A' },
    })

    expect(updated.quantity).toBe(5)
  })

  it('keeps a grade-only save working when its blob row is migrated under the same version', async () => {
    mocks.systemConfigStore.needle_sets = [
      { id: 'NS-7', Set_ID: 'NS-7', Quantity: 5, Grade: 'เกรด B', updated_at: 'V1' },
    ]

    const updated = await NeedleSetAPI.updateStockCas({
      id: 'NS-7',
      nextQty: null,
      fields: { id: 'NS-7', grade: 'เกรด A' },
      expectedUpdatedAt: 'V1',
    })

    expect(updated.grade).toBe('เกรด A')
    // The migrated row carries the blob version, so the retry's CAS matched.
    const lastWrite = mocks.updateCalls[mocks.updateCalls.length - 1]
    expect(lastWrite.filters).toEqual([
      { column: 'id', value: 'NS-7' },
      { column: 'updated_at', value: 'V1' },
    ])
  })

  it('rejects a blob-only row whose failed migration leaves the unguarded mirror as its only store', async () => {
    // The guarded table write misses on the empty table, and with the legacy
    // migration's upsert failing the visible blob row stays blob-only. The blob
    // mirror cannot guard the quantity, so the write must fail closed with
    // NEEDLE_SET_NOT_MIGRATED before attempting the unguarded mirror: seeding a
    // mirror rejection below that stays unconsumed proves nothing was written.
    mocks.matchedRows = []
    mocks.probeRow = null
    mocks.tableRows = []
    mocks.systemConfigStore.needle_sets = [{ id: 'NS-BLOB', Set_ID: 'NS-BLOB', quantity: 7 }]
    mocks.upsertFails = true
    const { saveSystemConfig } = await import('../modules/systemConfig')
    saveSystemConfig.mockRejectedValueOnce(new Error('appconfigs write failed'))

    await expect(
      NeedleSetAPI.updateStockCas({
        id: 'NS-BLOB', expectedQty: 7, nextQty: 4, fields: { id: 'NS-BLOB', grade: 'เกรด A' },
      })
    ).rejects.toMatchObject({ code: 'NEEDLE_SET_NOT_MIGRATED' })
    // The blob keeps its pre-edit quantity: the unguarded write never happened.
    expect(mocks.systemConfigStore.needle_sets[0].quantity).toBe(7)
  })

  it('rejects the write when the live quantity no longer matches (lost update)', async () => {
    mocks.matchedRows = []
    mocks.probeRow = { id: 'NS-1' }

    await expect(
      NeedleSetAPI.updateStockCas({ id: 'NS-1', expectedQty: 15, nextQty: 5, fields: { id: 'NS-1' } })
    ).rejects.toMatchObject({ code: 'NEEDLE_STOCK_CONFLICT' })
  })

  it('does not rewrite the blob mirror when the write was rejected', async () => {
    mocks.matchedRows = []
    mocks.probeRow = { id: 'NS-1' }

    await expect(
      NeedleSetAPI.updateStockCas({ id: 'NS-1', expectedQty: 15, nextQty: 5, fields: { id: 'NS-1' } })
    ).rejects.toMatchObject({ code: 'NEEDLE_STOCK_CONFLICT' })
    expect(mocks.systemConfigStore.needle_sets).toEqual([])
  })

  it('leaves the live quantity untouched for a grade-only save', async () => {
    mocks.matchedRows = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5 }]

    const updated = await NeedleSetAPI.updateStockCas({
      id: 'NS-1',
      nextQty: null,
      fields: { id: 'NS-1', grade: 'เกรด A' },
    })

    expect(updated.quantity).toBe(5)
    expect(mocks.updateCalls[0].filters).toEqual([{ column: 'id', value: 'NS-1' }])
    expect(mocks.updateCalls[0].payload).not.toHaveProperty('Quantity')
  })

  it('guards a grade-only save with the row version it read', async () => {
    mocks.tableRows = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5, updated_at: 'V1' }]

    const updated = await NeedleSetAPI.updateStockCas({
      id: 'NS-1',
      nextQty: null,
      fields: { id: 'NS-1', grade: 'เกรด A' },
      expectedUpdatedAt: 'V1',
    })

    expect(mocks.updateCalls[0].filters).toEqual([
      { column: 'id', value: 'NS-1' },
      { column: 'updated_at', value: 'V1' },
    ])
    expect(updated.updated_at).toBe(mocks.updateCalls[0].payload.updated_at)
    expect(updated.updated_at).not.toBe('V1')
  })

  it('rejects a grade-only save whose row version moved concurrently', async () => {
    mocks.tableRows = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5, updated_at: 'V2' }]
    mocks.probeRow = { id: 'NS-1' }

    const err = await NeedleSetAPI.updateStockCas({
      id: 'NS-1',
      nextQty: null,
      fields: { id: 'NS-1', grade: 'เกรด A' },
      expectedUpdatedAt: 'V1',
    }).catch((e) => e)

    expect(err.code).toBe('NEEDLE_STOCK_CONFLICT')
    expect(err.message).toContain('ข้อมูลชุดเข็มถูกแก้ไข')
    expect(mocks.tableRows[0].Grade ?? mocks.tableRows[0].grade).toBeUndefined()
  })

  it('does not write a stale Status on a grade-only save and reports the live status', async () => {
    mocks.matchedRows = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 200, Status: 'พร้อมใช้งาน' }]

    const updated = await NeedleSetAPI.updateStockCas({
      id: 'NS-1',
      nextQty: null,
      fields: { id: 'NS-1', grade: 'เกรด A', status: 'หมดสต็อก', Status: 'หมดสต็อก' },
    })

    expect(mocks.updateCalls[0].payload).not.toHaveProperty('Status')
    expect(updated.status).toBe('พร้อมใช้งาน')
    expect(updated.Status).toBe('พร้อมใช้งาน')
  })

  it('falls back to the legacy absolute update when the row lives only in the blob', async () => {
    mocks.matchedRows = []
    mocks.probeRow = null
    const updateSpy = vi.spyOn(NeedleSetAPI, 'update').mockResolvedValue({ id: 'NS-1', quantity: 5 })

    try {
      await expect(
        NeedleSetAPI.updateStockCas({ id: 'NS-1', expectedQty: 5, nextQty: 5, fields: { id: 'NS-1' } })
      ).resolves.toBeTruthy()
      expect(updateSpy).toHaveBeenCalledWith('NS-1', expect.objectContaining({ id: 'NS-1', quantity: 5 }))
    } finally {
      updateSpy.mockRestore()
    }
  })

  it('updates a row that exists only in the blob instead of reporting it deleted', async () => {
    mocks.matchedRows = []                 // both CAS branches miss
    mocks.probeRow = null                  // the table has no such row
    mocks.tableRows = []                   // the table read is empty
    mocks.systemConfigStore.needle_sets = [{ id: 'NS-BLOB', Set_ID: 'NS-BLOB', quantity: 7 }]

    const updated = await NeedleSetAPI.updateStockCas({
      id: 'NS-BLOB', expectedQty: 7, nextQty: 4, fields: { id: 'NS-BLOB', grade: 'เกรด A' },
    })

    expect(updated.quantity).toBe(4)
    expect(mocks.systemConfigStore.needle_sets[0].quantity).toBe(4)
    // The visibility probe through list() migrates the blob row into the table with
    // its stale quantity; the guarded retry must land the edit on the TABLE too,
    // because the table is authoritative for every later read.
    expect(mocks.tableRows.map((r) => r.id)).toEqual(['NS-BLOB'])
    expect(mocks.tableRows[0].Quantity).toBe(4)
  })

  it('fails closed instead of writing an unguarded blob when the row never reaches the table', async () => {
    mocks.matchedRows = []
    mocks.probeRow = null
    mocks.tableRows = []
    mocks.upsertFails = true                    // migration upsert keeps failing
    mocks.systemConfigStore.needle_sets = [{ id: 'NS-BLOB', Set_ID: 'NS-BLOB', quantity: 7 }]

    await expect(
      NeedleSetAPI.updateStockCas({ id: 'NS-BLOB', expectedQty: 7, nextQty: 4, fields: { id: 'NS-BLOB' } })
    ).rejects.toMatchObject({ code: 'NEEDLE_SET_NOT_MIGRATED' })
  })

  it('A-05: stock-changing writes honor expectedUpdatedAt and reject stale metadata snapshots', async () => {
    mocks.tableRows = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5, updated_at: 'V2', Grade: 'เกรดใหม่' }]
    mocks.probeRow = { id: 'NS-1' }

    await expect(
      NeedleSetAPI.updateStockCas({
        id: 'NS-1',
        expectedQty: 5,
        nextQty: 4,
        fields: { id: 'NS-1', setId: 'NS-1', grade: 'เกรดเก่า', quantity: 4, Quantity: 4 },
        expectedUpdatedAt: 'V1',
      })
    ).rejects.toMatchObject({ code: 'NEEDLE_STOCK_CONFLICT' })
    expect(mocks.tableRows[0].Quantity).toBe(5)
    expect(mocks.tableRows[0].Grade).toBe('เกรดใหม่')
    expect(mocks.updateCalls[0].filters).toEqual(expect.arrayContaining([
      { column: 'id', value: 'NS-1' },
      { column: 'Quantity', value: 5 },
      { column: 'updated_at', value: 'V1' },
    ]))
  })

  it('rejects a write with no set id or a negative next quantity', async () => {
    await expect(
      NeedleSetAPI.updateStockCas({ id: '  ', expectedQty: 5, nextQty: 4, fields: {} })
    ).rejects.toThrow('ไม่พบรหัสชุดเข็ม')
    await expect(
      NeedleSetAPI.updateStockCas({ id: 'NS-1', expectedQty: 5, nextQty: -1, fields: {} })
    ).rejects.toThrow('ข้อมูลจำนวนสต็อกไม่ถูกต้อง')
  })
})
