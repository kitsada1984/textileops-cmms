import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  saved: [],
  blobReadThrows: true,
  blobSets: [],
  blobLogs: [],
  upsertError: null,
  historyRows: [],
  historyError: null,
}))
vi.mock('./dbClient', () => ({
  db: {
    from: (table) => ({
      select: vi.fn(() => {
        let result
        if (table === 'needle_sets') {
          result = { data: [{ id: 'NS-T', Set_ID: 'NS-T', Quantity: 5 }], error: null }
        } else if (table === 'needle_history_logs') {
          result = { data: mocks.historyRows, error: mocks.historyError }
        } else {
          result = { data: null, error: { message: `unexpected table ${table}` } }
        }
        const builder = {
          eq: () => builder,
          order: () => builder,
          maybeSingle: async () => result,
          then: (ok) => Promise.resolve(result).then(ok),
        }
        return builder
      }),
      upsert: vi.fn(async () => ({ data: [], error: mocks.upsertError })),
      insert: vi.fn(async () => ({ data: [], error: null })),
      update: vi.fn(() => ({ eq: vi.fn(async () => ({ data: [], error: null })) })),
      delete: vi.fn(() => ({ eq: vi.fn(async () => ({ data: [], error: null })) })),
    }),
  },
}))
vi.mock('../modules/systemConfig', () => ({
  // Emulates the real repository: on a cloud error it returns the default
  // value, unless the caller asked for strict reads.
  getSystemConfig: vi.fn(async (key, opts) => {
    if (key === 'needle_sets') {
      if (mocks.blobReadThrows) throw Object.assign(new Error('cloud error'), { code: 'SYSTEM_CONFIG_CLOUD_ERROR' })
      return mocks.blobSets
    }
    if (key === 'needle_history_logs') {
      if (mocks.blobReadThrows) throw Object.assign(new Error('cloud error'), { code: 'SYSTEM_CONFIG_CLOUD_ERROR' })
      return mocks.blobLogs
    }
    return undefined
  }),
  saveSystemConfig: vi.fn(async (key) => { mocks.saved.push(key); return true }),
  saveSystemConfigVersioned: vi.fn(async (key) => { mocks.saved.push(key); return true }),
  deleteSystemConfig: vi.fn(async () => true),
}))

import { NeedleSetAPI, NeedleHistoryAPI } from './entities'

describe('legacy migration marker', () => {
  beforeEach(() => {
    localStorage.clear()
    mocks.saved = []
    mocks.blobReadThrows = true
    mocks.blobSets = []
    mocks.blobLogs = []
    mocks.upsertError = null
    mocks.historyRows = []
    mocks.historyError = null
  })

  it('does not mark the migration as done when the legacy blob cannot be read', async () => {
    const listed = await NeedleSetAPI.list()

    expect(listed.map((s) => s.id)).toEqual(['NS-T'])
    expect(mocks.saved).not.toContain('needle_sets_legacy_migrated')
  })

  it('does not mark the needle-set migration as done when the upsert fails', async () => {
    mocks.blobReadThrows = false
    mocks.blobSets = [{ id: 'NS-B', Set_ID: 'NS-B', Quantity: 3 }]
    // d1Client resolves `{ error }` instead of rejecting, so a bare try/catch
    // used to treat this as a successful migration.
    mocks.upsertError = { message: 'D1_ERROR: quota exceeded' }

    const listed = await NeedleSetAPI.list()

    expect(listed.map((s) => s.id).sort()).toEqual(['NS-B', 'NS-T'])
    expect(mocks.saved).not.toContain('needle_sets_legacy_migrated')
  })

  it('does not mark the needle-history migration as done when the upsert fails', async () => {
    mocks.blobReadThrows = false
    mocks.blobLogs = [{ id: 'NL-B', Log_ID: 'NL-B', Action_Type: 'OPEN' }]
    mocks.historyRows = [{ id: 'NL-T', Log_ID: 'NL-T', Action_Type: 'OPEN' }]
    mocks.upsertError = { message: 'D1_ERROR: quota exceeded' }

    await NeedleHistoryAPI.list()

    expect(mocks.saved).not.toContain('needle_history_logs_legacy_migrated')
  })
})
