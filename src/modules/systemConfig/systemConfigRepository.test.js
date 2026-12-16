import { describe, it, expect, beforeEach, vi } from 'vitest'
import { getSystemConfig, saveSystemConfig, saveSystemConfigVersioned, deleteSystemConfig } from './index'
import { supabase } from '../../supabase'

// Builds a versioned-write appconfigs mock that records the CAS filters the
// repository actually applies, so tests can assert the update is really guarded
// by `id` + `updated_at` (not just that a payload was built).
function mockVersionedAppConfigs({ row = null, insertError = null, updateResult = [{ id: 'cfg-1' }] } = {}) {
  const eqCalls = []
  const chain = {
    eq: vi.fn((column, value) => {
      eqCalls.push([column, value])
      return chain
    }),
    select: vi.fn().mockResolvedValue({ data: updateResult, error: null }),
  }
  const update = vi.fn(() => chain)
  const insert = vi.fn().mockResolvedValue({ data: null, error: insertError })

  vi.spyOn(supabase, 'from').mockImplementation((table) => {
    if (table !== 'appconfigs') return {}
    return {
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
        }),
      }),
      update,
      insert,
    }
  })

  return { eqCalls, update, insert, chain }
}

describe('System Configuration Repository & Seam', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    // Pin the db proxy to the supabase adapter so the supabase mocks below apply
    localStorage.setItem('textileops_db_provider', 'supabase')
    sessionStorage.setItem('textileops_db_provider', 'supabase')
  })

  it('reads configuration from appconfigs table first', async () => {
    const mockData = [{ id: 'tech_1', name: 'ช่างทดสอบ' }]

    vi.spyOn(supabase, 'from').mockImplementation((table) => {
      if (table === 'appconfigs') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { value: JSON.stringify(mockData) },
                error: null,
              }),
            }),
          }),
        }
      }
      return { select: vi.fn() }
    })

    const result = await getSystemConfig('technicians', {
      legacyWorkOrderId: 'SYS_TECHNICIANS',
      localCacheKey: 'txops_tbl_technicians',
      defaultValue: [],
    })

    expect(result).toEqual(mockData)
    expect(localStorage.getItem('txops_tbl_technicians')).toBe(JSON.stringify(mockData))
  })

  it('does not insert a duplicate legacy SYS_* row when the mirror read fails', async () => {
    const insertSpy = vi.fn()
    const updateSpy = vi.fn()
    vi.spyOn(supabase, 'from').mockImplementation((table) => {
      if (table === 'appconfigs') {
        return { upsert: vi.fn().mockResolvedValue({ data: null, error: null }) }
      }
      if (table === 'workorders') {
        return {
          select: () => ({
            eq: () => ({
              limit: () => Promise.resolve({ data: null, error: { message: 'timeout' } }),
            }),
          }),
          insert: insertSpy,
          update: updateSpy,
        }
      }
      return {}
    })

    await saveSystemConfig('unit_test_key', { a: 1 }, { legacyWorkOrderId: 'SYS_UNIT_TEST' })

    expect(insertSpy).not.toHaveBeenCalled()
    expect(updateSpy).not.toHaveBeenCalled()
  })

  it('falls back to legacy workorders.Comment if appconfigs is empty, and caches to localStorage', async () => {
    const legacyData = [{ no: 1, item: 'กลม cylinder', std: '0.03' }]

    vi.spyOn(supabase, 'from').mockImplementation((table) => {
      if (table === 'appconfigs') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
          upsert: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }
      if (table === 'workorders') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { Comment: JSON.stringify(legacyData) },
                error: null,
              }),
            }),
          }),
        }
      }
      return {}
    })

    const result = await getSystemConfig('center_check_standards', {
      legacyWorkOrderId: 'SYS_CENTER_CHECK_STANDARDS',
      localCacheKey: 'txops_center_check_standards',
      defaultValue: null,
    })

    expect(result).toEqual(legacyData)
    expect(localStorage.getItem('txops_center_check_standards')).toBe(JSON.stringify(legacyData))
  })

  it('self-heals legacy config with insert-if-absent, never blind upsert over a concurrent row (A-04)', async () => {
    const legacyData = [{ id: 'T1', Name: 'Legacy Tech' }]
    const insertSpy = vi.fn().mockResolvedValue({ data: null, error: { message: 'UNIQUE constraint failed: appconfigs.key' } })
    const upsertSpy = vi.fn().mockResolvedValue({ data: null, error: null })
    vi.spyOn(supabase, 'from').mockImplementation((table) => {
      if (table === 'appconfigs') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
          insert: insertSpy,
          upsert: upsertSpy,
        }
      }
      if (table === 'workorders') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { Comment: JSON.stringify(legacyData) },
                error: null,
              }),
            }),
          }),
        }
      }
      return {}
    })

    const result = await getSystemConfig('technicians', {
      legacyWorkOrderId: 'SYS_TECHNICIANS',
      defaultValue: [],
    })
    await Promise.resolve()
    expect(result).toEqual(legacyData)
    expect(insertSpy).toHaveBeenCalled()
    expect(upsertSpy).not.toHaveBeenCalled()
  })

  it('falls back to localStorage if network / cloud throws error', async () => {
    const cachedData = ['Tech A', 'Tech B']
    localStorage.setItem('txops_tbl_technicians', JSON.stringify(cachedData))

    vi.spyOn(supabase, 'from').mockImplementation(() => {
      throw new Error('Network offline')
    })

    const result = await getSystemConfig('technicians', {
      legacyWorkOrderId: 'SYS_TECHNICIANS',
      localCacheKey: 'txops_tbl_technicians',
      defaultValue: [],
    })

    expect(result).toEqual(cachedData)
  })

  it('returns defaultValue if not found anywhere', async () => {
    vi.spyOn(supabase, 'from').mockImplementation(() => ({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      }),
    }))

    const result = await getSystemConfig('non_existent', {
      defaultValue: 'DEFAULT_VAL',
    })

    expect(result).toBe('DEFAULT_VAL')
  })

  it('saveSystemConfig dual-writes to localStorage, appconfigs, and legacy workorders', async () => {
    const payload = [{ id: 'tech_1', name: 'สมชาย' }]
    const upsertSpy = vi.fn().mockResolvedValue({ data: null, error: null })
    const updateSpy = vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) })

    vi.spyOn(supabase, 'from').mockImplementation((table) => {
      if (table === 'appconfigs') {
        return { upsert: upsertSpy }
      }
      if (table === 'workorders') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({ data: [{ id: 'wo_sys_1' }], error: null }),
            }),
          }),
          update: updateSpy,
        }
      }
      return {}
    })

    const res = await saveSystemConfig('technicians', payload, {
      legacyWorkOrderId: 'SYS_TECHNICIANS',
      localCacheKey: 'txops_tbl_technicians',
    })

    expect(res).toEqual(payload)
    expect(localStorage.getItem('txops_tbl_technicians')).toBe(JSON.stringify(payload))
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'technicians', value: JSON.stringify(payload) }),
      expect.anything()
    )
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ Comment: JSON.stringify(payload) })
    )
  })

  it('deleteSystemConfig deletes from appconfigs, legacy workorders, and localStorage', async () => {
    localStorage.setItem('txops_key', 'some_val')
    const deleteSpy = vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) })

    vi.spyOn(supabase, 'from').mockImplementation(() => ({
      delete: deleteSpy,
    }))

    await deleteSystemConfig('test_key', {
      legacyWorkOrderId: 'SYS_TEST',
      localCacheKey: 'txops_key',
    })

    expect(localStorage.getItem('txops_key')).toBeNull()
    expect(deleteSpy).toHaveBeenCalled()
  })

  it('A-18: leaves localStorage untouched when saveSystemConfig cloud write fails', async () => {
    localStorage.setItem('cache_a18', JSON.stringify({ old: true }))
    vi.spyOn(supabase, 'from').mockImplementation(() => ({
      upsert: vi.fn().mockRejectedValue(new Error('network down')),
    }))

    await expect(
      saveSystemConfig('test_a18', { new: true }, { localCacheKey: 'cache_a18' })
    ).rejects.toThrow('network down')
    expect(localStorage.getItem('cache_a18')).toBe(JSON.stringify({ old: true }))
  })

  it('A-18: leaves localStorage untouched when deleteSystemConfig cloud delete fails', async () => {
    localStorage.setItem('cache_a18_del', JSON.stringify({ keep: true }))
    vi.spyOn(supabase, 'from').mockImplementation(() => ({
      delete: vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: { message: 'network down' } }),
      }),
    }))

    await expect(
      deleteSystemConfig('test_a18_del', { localCacheKey: 'cache_a18_del' })
    ).rejects.toThrow('network down')
    expect(localStorage.getItem('cache_a18_del')).toBe(JSON.stringify({ keep: true }))
  })

  it('clears stale localStorage when cloud is online and confirms config is absent, preventing PC/Mobile drift', async () => {
    localStorage.setItem('txops_tbl_technicians', JSON.stringify([{ id: 'TECH-OLD', Name: 'ช่างเก่าในแคช' }]))

    vi.spyOn(supabase, 'from').mockImplementation(() => ({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      }),
    }))

    const result = await getSystemConfig('technicians', {
      legacyWorkOrderId: 'SYS_TECHNICIANS',
      localCacheKey: 'txops_tbl_technicians',
      defaultValue: [],
    })

    expect(result).toEqual([])
    expect(localStorage.getItem('txops_tbl_technicians')).toBeNull()
  })

  it('throws on a cloud error when throwOnCloudError is requested instead of returning the default', async () => {
    vi.spyOn(supabase, 'from').mockImplementation(() => { throw new Error('Network offline') })
    await expect(
      getSystemConfig('needle_sets', { defaultValue: [], throwOnCloudError: true })
    ).rejects.toMatchObject({ code: 'SYSTEM_CONFIG_CLOUD_ERROR' })
  })

  it('throws even when a local cache exists, so callers never migrate from stale cache', async () => {
    localStorage.setItem('txops_tbl_needle_sets', JSON.stringify([{ id: 'NS-CACHED' }]))
    vi.spyOn(supabase, 'from').mockImplementation(() => { throw new Error('Network offline') })
    await expect(
      getSystemConfig('needle_sets', {
        localCacheKey: 'txops_tbl_needle_sets',
        defaultValue: [],
        throwOnCloudError: true,
      })
    ).rejects.toMatchObject({ code: 'SYSTEM_CONFIG_CLOUD_ERROR' })
  })

  it('returns the row version alongside the value when withMeta is requested', async () => {
    const mockData = [{ id: 'tech_1', name: 'ช่างทดสอบ' }]

    vi.spyOn(supabase, 'from').mockImplementation((table) => {
      if (table === 'appconfigs') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { value: JSON.stringify(mockData), updated_at: 'U1' },
                error: null,
              }),
            }),
          }),
        }
      }
      return {}
    })

    const result = await getSystemConfig('technicians', {
      withMeta: true,
      localCacheKey: 'txops_tbl_technicians',
    })
    expect(result).toEqual({ value: mockData, updatedAt: 'U1', source: 'appconfigs' })

    const plain = await getSystemConfig('technicians', { localCacheKey: 'txops_tbl_technicians' })
    expect(plain).toEqual(mockData)
  })

  it('rejects a stale versioned technicians write instead of overwriting the row', async () => {
    const techs = [{ id: 'TECH-001', Name: 'ช่างA' }]
    const legacyUpdate = vi.fn()
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')

    vi.spyOn(supabase, 'from').mockImplementation((table) => {
      if (table === 'appconfigs') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: 'cfg-1', value: JSON.stringify(techs), updated_at: 'U2' },
                error: null,
              }),
            }),
          }),
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                select: vi.fn().mockResolvedValue({ data: [], error: null }),
              }),
            }),
          }),
        }
      }
      if (table === 'workorders') {
        return { update: legacyUpdate, select: vi.fn() }
      }
      return {}
    })

    await expect(
      saveSystemConfigVersioned('technicians', techs, {
        expectedUpdatedAt: 'U1',
        legacyWorkOrderId: 'SYS_TECHNICIANS',
        localCacheKey: 'txops_tbl_technicians',
      })
    ).rejects.toMatchObject({ code: 'TECH_REGISTRY_CONFLICT' })

    expect(legacyUpdate).not.toHaveBeenCalled()
    expect(setItemSpy).not.toHaveBeenCalledWith('txops_tbl_technicians', expect.anything())
  })

  it('writes the versioned value, the legacy mirror, and the local cache only on success', async () => {
    const techs = [{ id: 'TECH-001', Name: 'ช่างA' }]
    const appUpdateCalls = []
    const appEqCalls = []
    const legacyUpdateCalls = []

    const chain = {
      eq: vi.fn((column, value) => {
        appEqCalls.push([column, value])
        return chain
      }),
      select: vi.fn().mockResolvedValue({ data: [{ id: 'cfg-1' }], error: null }),
    }
    const appUpdate = vi.fn((payload) => {
      appUpdateCalls.push(payload)
      return chain
    })
    const legacyUpdate = vi.fn((payload) => {
      legacyUpdateCalls.push(payload)
      const legacyChain = { eq: vi.fn().mockResolvedValue({ data: null, error: null }) }
      return legacyChain
    })

    vi.spyOn(supabase, 'from').mockImplementation((table) => {
      if (table === 'appconfigs') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: 'cfg-1', value: JSON.stringify([]), updated_at: 'U1' },
                error: null,
              }),
            }),
          }),
          update: appUpdate,
        }
      }
      if (table === 'workorders') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({ data: [{ id: 'wo_sys_1' }], error: null }),
            }),
          }),
          update: legacyUpdate,
        }
      }
      return {}
    })

    const res = await saveSystemConfigVersioned('technicians', techs, {
      expectedUpdatedAt: 'U1',
      legacyWorkOrderId: 'SYS_TECHNICIANS',
      localCacheKey: 'txops_tbl_technicians',
    })

    expect(res).toEqual(techs)
    expect(appUpdateCalls).toHaveLength(1)
    expect(appUpdateCalls[0].value).toBe(JSON.stringify(techs))
    expect(typeof appUpdateCalls[0].updated_at).toBe('string')
    expect(appUpdateCalls[0].updated_at).not.toBe('U1')
    // The core P2 guarantee: the write is filtered on the row id AND the
    // version the caller read — a payload-only assertion would not catch a
    // silently unguarded update.
    expect(appEqCalls).toEqual([
      ['id', 'cfg-1'],
      ['updated_at', 'U1'],
    ])
    expect(legacyUpdateCalls[0].Comment).toBe(JSON.stringify(techs))
    expect(localStorage.getItem('txops_tbl_technicians')).toBe(JSON.stringify(techs))
  })

  it('accepts the D1 adapter single-row shape on a successful versioned write', async () => {
    const techs = [{ id: 'TECH-001', Name: 'ช่างA' }]
    const chain = {
      eq: vi.fn(() => chain),
      // D1's query endpoint returns the single updated row as an object,
      // not as a one-element array like PostgREST.
      select: vi.fn().mockResolvedValue({ data: { id: 'cfg-1' }, error: null }),
    }

    vi.spyOn(supabase, 'from').mockImplementation((table) => {
      if (table === 'appconfigs') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: 'cfg-1', value: JSON.stringify([]), updated_at: 'U1' },
                error: null,
              }),
            }),
          }),
          update: vi.fn(() => chain),
        }
      }
      return {}
    })

    await expect(
      saveSystemConfigVersioned('technicians', techs, {
        expectedUpdatedAt: 'U1',
        localCacheKey: 'txops_tbl_technicians',
      })
    ).resolves.toEqual(techs)
    expect(localStorage.getItem('txops_tbl_technicians')).toBe(JSON.stringify(techs))
  })

  it('fails closed when an explicit null version meets a live versioned row', async () => {
    const techs = [{ id: 'TECH-001', Name: 'ช่างA' }]
    const { update } = mockVersionedAppConfigs({
      row: { id: 'cfg-1', value: JSON.stringify([]), updated_at: 'U1' },
    })

    await expect(
      saveSystemConfigVersioned('technicians', techs, {
        expectedUpdatedAt: null,
        localCacheKey: 'txops_tbl_technicians',
      })
    ).rejects.toMatchObject({ code: 'TECH_REGISTRY_CONFLICT' })

    expect(update).not.toHaveBeenCalled()
    expect(localStorage.getItem('txops_tbl_technicians')).toBeNull()
  })

  it('fails closed when expectedUpdatedAt is omitted while the live row has a version', async () => {
    const techs = [{ id: 'TECH-001', Name: 'ช่างA' }]
    const { update } = mockVersionedAppConfigs({
      row: { id: 'cfg-1', value: JSON.stringify([]), updated_at: 'U1' },
    })

    await expect(
      saveSystemConfigVersioned('technicians', techs, { localCacheKey: 'txops_tbl_technicians' })
    ).rejects.toMatchObject({ code: 'TECH_REGISTRY_CONFLICT' })

    expect(update).not.toHaveBeenCalled()
    expect(localStorage.getItem('txops_tbl_technicians')).toBeNull()
  })

  it('allows an explicitly unversioned write only with allowUnversioned', async () => {
    const techs = [{ id: 'TECH-001', Name: 'ช่างA' }]
    const { eqCalls } = mockVersionedAppConfigs({
      row: { id: 'cfg-1', value: JSON.stringify([]), updated_at: 'U1' },
    })

    await expect(
      saveSystemConfigVersioned('technicians', techs, {
        localCacheKey: 'txops_tbl_technicians',
        allowUnversioned: true,
      })
    ).resolves.toEqual(techs)

    expect(eqCalls).toEqual([['id', 'cfg-1']])
    expect(localStorage.getItem('txops_tbl_technicians')).toBe(JSON.stringify(techs))
  })

  it('still updates a legacy row that has no updated_at', async () => {
    const techs = [{ id: 'TECH-001', Name: 'ช่างA' }]
    const { eqCalls } = mockVersionedAppConfigs({
      row: { id: 'cfg-1', value: JSON.stringify([]), updated_at: null },
    })

    await expect(
      saveSystemConfigVersioned('technicians', techs, { localCacheKey: 'txops_tbl_technicians' })
    ).resolves.toEqual(techs)

    // No version column on the row: the documented unguarded legacy update.
    expect(eqCalls).toEqual([['id', 'cfg-1']])
  })

  it('does not treat a non-unique insert failure as a version conflict', async () => {
    const techs = [{ id: 'TECH-001', Name: 'ช่างA' }]
    const { insert } = mockVersionedAppConfigs({
      row: null,
      insertError: { message: 'NOT NULL constraint failed: appconfigs.value' },
    })

    const err = await saveSystemConfigVersioned('technicians', techs, {
      localCacheKey: 'txops_tbl_technicians',
    }).catch((e) => e)

    expect(insert).toHaveBeenCalledTimes(1)
    expect(err.code).not.toBe('TECH_REGISTRY_CONFLICT')
    expect(err.message).toMatch(/NOT NULL/)
    expect(localStorage.getItem('txops_tbl_technicians')).toBeNull()
  })
})
