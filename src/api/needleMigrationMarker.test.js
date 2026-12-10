import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({ saved: [] }))
vi.mock('./dbClient', () => ({
  db: {
    from: (table) => ({
      select: vi.fn(() => {
        const result = table === 'needle_sets'
          ? { data: [{ id: 'NS-T', Set_ID: 'NS-T', Quantity: 5 }], error: null }
          : { data: null, error: { message: 'D1_ERROR: quota exceeded' } }
        const builder = { eq: () => builder, maybeSingle: async () => result, then: (ok) => Promise.resolve(result).then(ok) }
        return builder
      }),
      upsert: vi.fn(async () => ({ data: [], error: null })),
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
      if (opts?.throwOnCloudError) throw Object.assign(new Error('cloud error'), { code: 'SYSTEM_CONFIG_CLOUD_ERROR' })
      return []
    }
    return undefined
  }),
  saveSystemConfig: vi.fn(async (key) => { mocks.saved.push(key); return true }),
  deleteSystemConfig: vi.fn(async () => true),
}))

import { NeedleSetAPI } from './entities'

describe('legacy migration marker', () => {
  beforeEach(() => { localStorage.clear(); mocks.saved = [] })

  it('does not mark the migration as done when the legacy blob cannot be read', async () => {
    const listed = await NeedleSetAPI.list()

    expect(listed.map((s) => s.id)).toEqual(['NS-T'])
    expect(mocks.saved).not.toContain('needle_sets_legacy_migrated')
  })
})
