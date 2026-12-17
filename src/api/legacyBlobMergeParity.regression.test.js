import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  tables: { center_checks: [], needle_conditions: [] },
  config: {},
  configVersions: {},
  tableUpdateErrors: {},
  blobReadError: false,
  onVersionedSave: null,
}))

vi.mock('./dbClient', () => {
  const execute = (table, builder) => {
    const rows = mocks.tables[table] || []
    const matches = (row) => builder.filters.every(([col, val]) => String(row?.[col] ?? '') === String(val ?? ''))
    if (builder.action === 'select') {
      const selected = rows.filter(matches)
      return {
        data: builder.singleResult ? (selected[0] || null) : selected,
        error: null,
      }
    }
    if (builder.action === 'update') {
      if (mocks.tableUpdateErrors[table]) {
        return { data: null, error: mocks.tableUpdateErrors[table] }
      }
      const updated = []
      mocks.tables[table] = rows.map((row) => {
        if (!matches(row)) return row
        const next = { ...row, ...builder.payload }
        updated.push(next)
        return next
      })
      return {
        data: builder.singleResult ? (updated[0] || null) : updated,
        error: null,
      }
    }
    if (builder.action === 'delete') {
      mocks.tables[table] = rows.filter((row) => !matches(row))
      return { data: [], error: null }
    }
    return { data: [], error: null }
  }
  const builderFor = (table) => {
    const builder = {
      action: 'select',
      filters: [],
      payload: null,
      singleResult: false,
      select() { return builder },
      limit() { return builder },
      order() { return builder },
      eq(col, val) { builder.filters.push([col, val]); return builder },
      update(payload) { builder.action = 'update'; builder.payload = payload; return builder },
      delete() { builder.action = 'delete'; return builder },
      single() { builder.singleResult = true; return builder },
      maybeSingle() { builder.singleResult = true; return builder },
      then(resolve, reject) {
        try {
          return Promise.resolve(execute(table, builder)).then(resolve, reject)
        } catch (err) {
          return Promise.reject(err).then(resolve, reject)
        }
      },
    }
    return builder
  }
  return {
    db: { from: (table) => builderFor(table) },
    getActiveDbProvider: () => 'supabase',
  }
})

vi.mock('../modules/systemConfig', () => ({
  getSystemConfig: vi.fn(async (key, opts) => {
    if (opts?.throwOnCloudError && key === 'center_checks' && mocks.blobReadError) {
      throw new Error('blob read failed')
    }
    const value = Object.prototype.hasOwnProperty.call(mocks.config, key)
      ? mocks.config[key]
      : opts?.defaultValue
    if (opts?.withMeta) {
      return { value, updatedAt: mocks.configVersions[key] ?? null, source: 'appconfigs' }
    }
    return value
  }),
  saveSystemConfig: vi.fn(async (key, value) => {
    mocks.config[key] = value
    mocks.configVersions[key] = `V-${Date.now()}`
    return true
  }),
  saveSystemConfigVersioned: vi.fn(async (key, value, opts = {}) => {
    if (mocks.onVersionedSave) {
      const res = await mocks.onVersionedSave(key, value, opts)
      if (res) return res
    }
    if (opts.expectedUpdatedAt && mocks.configVersions[key] !== undefined && opts.expectedUpdatedAt !== mocks.configVersions[key]) {
      throw Object.assign(new Error('conflict'), { code: 'TECH_REGISTRY_CONFLICT' })
    }
    mocks.config[key] = value
    mocks.configVersions[key] = `V-${Date.now()}-${Math.random()}`
    return true
  }),
  deleteSystemConfig: vi.fn(async (key) => {
    delete mocks.config[key]
    return true
  }),
}))

import { CenterCheckAPI, NeedleConditionAPI } from './entities'

describe('legacy blob merge/update/delete parity (B-02)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.tables.center_checks = []
    mocks.tables.needle_conditions = []
    mocks.config = {}
    mocks.configVersions = {}
    mocks.tableUpdateErrors = {}
    mocks.blobReadError = false
    mocks.onVersionedSave = null
  })

  it('CenterCheck list dedupes a table row and legacy row that share doc_no', async () => {
    mocks.tables.center_checks = [
      { id: 'uuid-cc-1', doc_no: 'CS-S-20261201-001', mc: 'MC-01' },
    ]
    mocks.config.center_checks_initialized = true
    mocks.config.center_checks = [
      { id: 'legacy-cc-1', doc_no: 'CS-S-20261201-001', mc: 'MC-01' },
    ]

    const listed = await CenterCheckAPI.list()

    expect(listed).toHaveLength(1)
    expect(listed[0].id).toBe('uuid-cc-1')
  })

  it('CenterCheck delete removes the row from the legacy blob even when other table rows remain', async () => {
    mocks.tables.center_checks = [
      { id: 'cc-1', doc_no: 'CS-1', mc: 'MC-01' },
      { id: 'cc-2', doc_no: 'CS-2', mc: 'MC-02' },
    ]
    mocks.config.center_checks_initialized = true
    mocks.config.center_checks = [
      { id: 'cc-1', doc_no: 'CS-1', mc: 'MC-01' },
      { id: 'cc-2', doc_no: 'CS-2', mc: 'MC-02' },
    ]

    await CenterCheckAPI.delete('cc-1')

    expect((mocks.config.center_checks || []).map((r) => r.id)).toEqual(['cc-2'])
    const listed = await CenterCheckAPI.list()
    expect(listed.map((r) => r.id)).toEqual(['cc-2'])
  })

  it('CenterCheck update updates a legacy-only row in the blob when the table has no matching row', async () => {
    mocks.tables.center_checks = [{ id: 'cc-table', doc_no: 'CS-T', mc: 'MC-00' }]
    mocks.config.center_checks_initialized = true
    mocks.config.center_checks = [
      { id: 'cc-legacy', doc_no: 'CS-L', mc: 'MC-OLD', mechanic: 'Old Tech' },
    ]

    const updated = await CenterCheckAPI.update('cc-legacy', { mechanic: 'New Tech' })

    expect(updated.mechanic).toBe('New Tech')
    expect(mocks.config.center_checks.find((r) => r.id === 'cc-legacy').mechanic).toBe('New Tech')
  })

  it('A-02 regression: CenterCheck update rethrows a transport 404 without touching the legacy blob', async () => {
    mocks.tableUpdateErrors.center_checks = Object.assign(new Error('404 Not Found'), { status: 404 })
    mocks.config.center_checks_initialized = true
    mocks.config.center_checks = [
      { id: 'cc-legacy', doc_no: 'CS-L', mc: 'MC-OLD', mechanic: 'Old Tech' },
    ]

    await expect(CenterCheckAPI.update('cc-legacy', { mechanic: 'New Tech' }))
      .rejects.toThrow('404 Not Found')
    expect(mocks.config.center_checks.find((r) => r.id === 'cc-legacy').mechanic).toBe('Old Tech')
  })

  it('A-02 regression: NeedleCondition update rethrows a transport 404 without touching the legacy blob', async () => {
    mocks.tableUpdateErrors.needle_conditions = Object.assign(new Error('404 Not Found'), { status: 404 })
    mocks.config.needle_conditions = [
      { id: 'nc-legacy', mc: 'MC-OLD', status: 'ผ่าน' },
    ]

    await expect(NeedleConditionAPI.update('nc-legacy', { status: 'ไม่ผ่าน' }))
      .rejects.toThrow('404 Not Found')
    expect(mocks.config.needle_conditions.find((r) => r.id === 'nc-legacy').status).toBe('ผ่าน')
  })

  it('NeedleCondition delete removes only the target row and preserves other legacy rows', async () => {
    mocks.tables.needle_conditions = [{ id: 'nc-1', mc: 'MC-01' }]
    mocks.config.needle_conditions = [
      { id: 'nc-1', mc: 'MC-01' },
      { id: 'nc-2', mc: 'MC-02' },
      { id: 'nc-3', mc: 'MC-03' },
    ]

    await NeedleConditionAPI.delete('nc-1')

    expect((mocks.config.needle_conditions || []).map((r) => r.id)).toEqual(['nc-2', 'nc-3'])
    const listed = await NeedleConditionAPI.list()
    expect(listed.map((r) => r.id)).toEqual(['nc-2', 'nc-3'])
  })

  it('NeedleCondition delete removes a legacy-only row from the blob while table rows remain', async () => {
    mocks.tables.needle_conditions = [{ id: 'nc-table', mc: 'MC-01' }]
    mocks.config.needle_conditions = [
      { id: 'nc-table', mc: 'MC-01' },
      { id: 'nc-legacy', mc: 'MC-02' },
    ]

    await NeedleConditionAPI.delete('nc-legacy')

    expect((mocks.config.needle_conditions || []).map((r) => r.id)).toEqual(['nc-table'])
    const listed = await NeedleConditionAPI.list()
    expect(listed.map((r) => r.id)).toEqual(['nc-table'])
  })

  it('NeedleCondition update updates a legacy-only row in the blob when the table has no matching row', async () => {
    mocks.tables.needle_conditions = [{ id: 'nc-table', mc: 'MC-01' }]
    mocks.config.needle_conditions = [
      { id: 'nc-legacy', mc: 'MC-OLD', status: 'ผ่าน' },
    ]

    const updated = await NeedleConditionAPI.update('nc-legacy', { status: 'ไม่ผ่าน' })

    expect(updated.status).toBe('ไม่ผ่าน')
    expect(mocks.config.needle_conditions.find((r) => r.id === 'nc-legacy').status).toBe('ไม่ผ่าน')
  })

  it('CenterCheck delete rejects instead of reporting success when legacy blob cleanup fails (A-08)', async () => {
    mocks.tables.center_checks = [{ id: 'cc-1', doc_no: 'CS-1', mc: 'MC-01' }]
    mocks.config.center_checks_initialized = true
    mocks.config.center_checks = [{ id: 'cc-1', doc_no: 'CS-1', mc: 'MC-01' }]
    mocks.configVersions.center_checks = 'V1'
    mocks.blobReadError = true

    await expect(CenterCheckAPI.delete('cc-1')).rejects.toThrow('blob read failed')
  })

  it('CenterCheck delete retries the blob CAS instead of resurrecting a concurrently deleted row (B-07)', async () => {
    mocks.tables.center_checks = [
      { id: 'cc-1', doc_no: 'CS-1', mc: 'MC-01' },
      { id: 'cc-2', doc_no: 'CS-2', mc: 'MC-02' },
    ]
    mocks.config.center_checks_initialized = true
    mocks.config.center_checks = [
      { id: 'cc-1', doc_no: 'CS-1', mc: 'MC-01' },
      { id: 'cc-2', doc_no: 'CS-2', mc: 'MC-02' },
    ]
    mocks.configVersions.center_checks = 'V1'
    let first = true
    mocks.onVersionedSave = async () => {
      if (!first) return null
      first = false
      mocks.config.center_checks = [{ id: 'cc-1', doc_no: 'CS-1', mc: 'MC-01' }]
      mocks.configVersions.center_checks = 'V2'
      mocks.tables.center_checks = mocks.tables.center_checks.filter((r) => r.id !== 'cc-2')
      throw Object.assign(new Error('conflict'), { code: 'TECH_REGISTRY_CONFLICT' })
    }

    await CenterCheckAPI.delete('cc-1')

    expect(mocks.config.center_checks).toEqual([])
    expect(mocks.tables.center_checks).toEqual([])
  })

})
