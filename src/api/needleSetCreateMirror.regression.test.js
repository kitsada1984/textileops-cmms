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
    expect(console.warn).toHaveBeenCalled()
  })
})
