import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ inserts: [] }))

vi.mock('./dbClient', () => ({
  getActiveDbProvider: () => 'd1',
  db: {
    from: () => ({
      insert: (payload) => {
        h.inserts.push(payload)
        return Promise.resolve({ data: payload, error: null })
      },
    }),
  },
}))

vi.mock('../modules/systemConfig', () => ({
  getSystemConfig: vi.fn(async () => []),
  saveSystemConfig: vi.fn(async () => true),
  saveSystemConfigVersioned: vi.fn(),
  deleteSystemConfig: vi.fn(),
}))

import { NeedleHistoryAPI } from './entities'

describe('NeedleHistoryAPI.create on D1', () => {
  beforeEach(() => {
    h.inserts = []
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('inserts only core columns instead of one 500 per unsupported field', async () => {
    vi.spyOn(NeedleHistoryAPI, 'list').mockResolvedValue([])

    await NeedleHistoryAPI.create({
      id: 'LOG-D1-1',
      setId: 'NS-1',
      actionType: 'IN',
      movementType: 'IN',
      quantity: 5,
      remarks: 'r',
      requestNo: 'SNR-1',
      shift: 'A',
      issuerName: 'X',
      tracksRequested: { dial: 1 },
    })

    expect(h.inserts).toHaveLength(1)
    const row = h.inserts[0][0]
    expect(row).toMatchObject({ id: 'LOG-D1-1', Set_ID: 'NS-1', Action_Type: 'IN' })
    for (const key of ['Movement_Type', 'Request_No', 'Shift', 'Issuer_Name', 'Tracks_Requested']) {
      expect(row).not.toHaveProperty(key)
    }
  })
})
