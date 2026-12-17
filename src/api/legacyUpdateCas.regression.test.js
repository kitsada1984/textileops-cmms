import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  tables: { center_checks: [], needle_conditions: [] },
  tableErrors: {},
  config: {},
  configVersions: {},
}))

vi.mock('./dbClient', () => {
  const execute = (table, builder) => {
    const rows = mocks.tables[table] || []
    const matches = (row) => builder.filters.every(([col, val]) => String(row?.[col] ?? '') === String(val ?? ''))
    if (builder.action === 'select') {
      const selected = rows.filter(matches)
      return { data: builder.singleResult ? (selected[0] || null) : selected, error: null }
    }
    if (builder.action === 'update') {
      if (mocks.tableErrors[table]) {
        return { data: null, error: mocks.tableErrors[table] }
      }
      const updated = []
      mocks.tables[table] = rows.map((row) => {
        if (!matches(row)) return row
        const next = { ...row, ...builder.payload }
        updated.push(next)
        return next
      })
      return { data: builder.singleResult ? (updated[0] || null) : updated, error: null }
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
    mocks.configVersions[key] = `V-${Date.now()}-${Math.random()}`
    return true
  }),
  saveSystemConfigVersioned: vi.fn(async (key, value, opts = {}) => {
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

describe('AO-1: updateCas falls back to legacy blob with row version guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.tables.center_checks = []
    mocks.tables.needle_conditions = []
    mocks.tableErrors = {}
    mocks.config = {}
    mocks.configVersions = {}
  })

  it('CenterCheck updateCas updates a legacy-only row carrying updated_at', async () => {
    mocks.tables.center_checks = [{ id: 'cc-table', doc_no: 'CS-T', mc: 'MC-00' }]
    mocks.config.center_checks_initialized = true
    mocks.config.center_checks = [
      { id: 'cc-legacy', doc_no: 'CS-L', mc: 'MC-OLD', mechanic: 'Old Tech', updated_at: 'V1' },
    ]
    mocks.configVersions.center_checks = 'BLOB-V1'

    const updated = await CenterCheckAPI.updateCas(
      'cc-legacy',
      { mechanic: 'New Tech' },
      { expectedUpdatedAt: 'V1' }
    )

    expect(updated.mechanic).toBe('New Tech')
    expect(updated.updated_at).not.toBe('V1')
    expect(mocks.config.center_checks[0].mechanic).toBe('New Tech')
    expect(mocks.config.center_checks[0].updated_at).toBe(updated.updated_at)
    expect(mocks.tables.center_checks[0].mechanic).toBeUndefined()
  })

  it('NeedleCondition updateCas updates a legacy-only row carrying updated_at', async () => {
    mocks.tables.needle_conditions = [{ id: 'nc-table', machine_mc: 'MC-01' }]
    mocks.config.needle_conditions = [
      { id: 'nc-legacy', machine_mc: 'MC-OLD', status: 'ผ่าน', updated_at: 'V1' },
    ]
    mocks.configVersions.needle_conditions = 'BLOB-V1'

    const updated = await NeedleConditionAPI.updateCas(
      'nc-legacy',
      { status: 'ไม่ผ่าน' },
      { expectedUpdatedAt: 'V1' }
    )

    expect(updated.status).toBe('ไม่ผ่าน')
    expect(updated.updated_at).not.toBe('V1')
    expect(mocks.config.needle_conditions[0].status).toBe('ไม่ผ่าน')
  })

  it('legacy CAS rejects a stale expected version without overwriting', async () => {
    mocks.tables.center_checks = [{ id: 'cc-table', doc_no: 'CS-T' }]
    mocks.config.center_checks_initialized = true
    mocks.config.center_checks = [
      { id: 'cc-legacy', doc_no: 'CS-L', mechanic: 'Peer New', updated_at: 'V2' },
    ]
    mocks.configVersions.center_checks = 'BLOB-V1'

    await expect(
      CenterCheckAPI.updateCas('cc-legacy', { mechanic: 'My Stale Edit' }, { expectedUpdatedAt: 'V1' })
    ).rejects.toMatchObject({ code: 'RECORD_CONFLICT' })
    expect(mocks.config.center_checks[0].mechanic).toBe('Peer New')
    expect(mocks.config.center_checks[0].updated_at).toBe('V2')
  })

  it('a real table row conflict does not overwrite a stale legacy blob copy', async () => {
    mocks.tables.center_checks = [
      { id: 'cc-1', doc_no: 'CS-1', mechanic: 'Table New', updated_at: 'V2' },
    ]
    mocks.config.center_checks_initialized = true
    mocks.config.center_checks = [
      { id: 'cc-1', doc_no: 'CS-1', mechanic: 'Blob Old', updated_at: 'V1' },
    ]
    mocks.configVersions.center_checks = 'BLOB-V1'

    await expect(
      CenterCheckAPI.updateCas('cc-1', { mechanic: 'My Stale Edit' }, { expectedUpdatedAt: 'V1' })
    ).rejects.toMatchObject({ code: 'RECORD_CONFLICT' })
    expect(mocks.config.center_checks[0].mechanic).toBe('Blob Old')
    expect(mocks.tables.center_checks[0].mechanic).toBe('Table New')
  })

  it('a missing table falls back to the legacy blob row instead of throwing', async () => {
    mocks.tableErrors.center_checks = new Error('no such table: center_checks')
    mocks.tables.center_checks = []
    mocks.config.center_checks_initialized = true
    mocks.config.center_checks = [
      { id: 'cc-legacy', doc_no: 'CS-L', mechanic: 'Old Tech', updated_at: 'V1' },
    ]
    mocks.configVersions.center_checks = 'BLOB-V1'

    const updated = await CenterCheckAPI.updateCas(
      'cc-legacy',
      { mechanic: 'New Tech' },
      { expectedUpdatedAt: 'V1' }
    )

    expect(updated.mechanic).toBe('New Tech')
    expect(mocks.config.center_checks[0].mechanic).toBe('New Tech')
  })

  it('auth errors are rethrown without touching the legacy blob', async () => {
    mocks.tableErrors.center_checks = Object.assign(new Error('Unauthorized'), { status: 401 })
    mocks.config.center_checks_initialized = true
    mocks.config.center_checks = [
      { id: 'cc-legacy', doc_no: 'CS-L', mechanic: 'Old Tech', updated_at: 'V1' },
    ]
    mocks.configVersions.center_checks = 'BLOB-V1'

    await expect(
      CenterCheckAPI.updateCas('cc-legacy', { mechanic: 'New Tech' }, { expectedUpdatedAt: 'V1' })
    ).rejects.toThrow('Unauthorized')
    expect(mocks.config.center_checks[0].mechanic).toBe('Old Tech')
  })
})
