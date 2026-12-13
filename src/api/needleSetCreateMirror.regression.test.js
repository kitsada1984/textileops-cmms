import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  row: {
    id: 'NS-9001',
    Set_ID: 'NS-9001',
    Machine_ID: 'M1',
    Needle_Model: 'N1',
    Quantity: 10,
  },
  insertSpy: vi.fn(),
}))

vi.mock('./dbClient', () => ({
  db: {
    from: (table) => {
      if (table === 'needle_sets') {
        return {
          insert: mocks.insertSpy,
          select: vi.fn(async () => ({ data: [mocks.row], error: null })),
        }
      }
      return {
        select: vi.fn(async () => ({ data: [], error: null })),
      }
    },
  },
  getActiveDbProvider: () => 'supabase',
}))

vi.mock('../modules/systemConfig', () => ({
  getSystemConfig: vi.fn(async () => []),
  saveSystemConfig: vi.fn(async () => {
    throw new Error('mirror down')
  }),
  saveSystemConfigVersioned: vi.fn(),
  deleteSystemConfig: vi.fn(),
}))

import { NeedleSetAPI } from './entities'
import * as systemConfig from '../modules/systemConfig'

describe('NeedleSetAPI.create + legacy config mirror (B8)', () => {
  let warnSpy

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.insertSpy.mockResolvedValue({ data: [mocks.row], error: null })
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
  })

  it('keeps the create successful and inserts once when the legacy config mirror fails', async () => {
    const record = {
      id: 'NS-9001',
      setId: 'NS-9001',
      Set_ID: 'NS-9001',
      machineId: 'M1',
      needleModel: 'N1',
      quantity: 10,
    }

    await expect(NeedleSetAPI.create(record)).resolves.toMatchObject({ id: 'NS-9001' })

    expect(mocks.insertSpy).toHaveBeenCalledTimes(1)
    // Prove the mirror was actually attempted exactly once. The marker write
    // (`*_legacy_migrated`, issued by NeedleSetAPI.list) is a different key and
    // must not be confused with the mirror; filtering by key keeps this a
    // mirror-specific lock.
    const mirrorCalls = systemConfig.saveSystemConfig.mock.calls.filter(([key]) => key === 'needle_sets')
    expect(mirrorCalls).toHaveLength(1)
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('[NeedleSetAPI] Legacy needle-set mirror failed'),
      expect.anything()
    )
  })
})
