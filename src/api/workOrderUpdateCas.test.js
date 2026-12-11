import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  payload: null,
  filters: [],
  rows: [],
  error: null,
}))

vi.mock('./dbClient', () => ({
  getActiveDbProvider: () => 'd1',
  db: {
    from: () => {
      const builder = {
        update: (payload) => {
          if (payload !== undefined) mocks.payload = payload
          return builder
        },
        eq: (column, value) => {
          mocks.filters.push({ column, value })
          return builder
        },
        select: async () => ({ data: mocks.rows, error: mocks.error }),
      }
      return builder
    },
  },
}))

import { WorkOrderAPI } from './entities'

describe('WorkOrderAPI.updateCas', () => {
  beforeEach(() => {
    mocks.payload = null
    mocks.filters = []
    mocks.rows = []
    mocks.error = null
    vi.restoreAllMocks()
  })

  it('encodes the decoded UI shape into Comment tags instead of writing UI-only keys as columns', async () => {
    mocks.rows = [{ id: 'WO-1', WO_ID: 'WO-1', Status: 'IN_PROGRESS' }]

    const result = await WorkOrderAPI.updateCas(
      'WO-1',
      {
        id: 'WO-1',
        WO_ID: 'WO-1',
        DailyLogs: JSON.stringify([{ id: 'L1' }]),
        StatusHistory: [{ s: 'IN_PROGRESS' }],
        Interruption_Logs: [{ id: 'I1' }],
        Technicians: 'ช่างA',
      },
      { expectedUpdatedAt: 'U1' }
    )

    expect(result).toBeDefined()
    expect(mocks.payload).not.toHaveProperty('DailyLogs')
    expect(mocks.payload).not.toHaveProperty('daily_logs')
    expect(mocks.payload).not.toHaveProperty('dailyLogs')
    expect(mocks.payload).not.toHaveProperty('StatusHistory')
    expect(mocks.payload).not.toHaveProperty('Interruption_Logs')
    expect(mocks.payload).not.toHaveProperty('Technicians')
    expect(mocks.payload.WO_ID).toBe('WO-1')
    expect(mocks.payload.Comment).toContain('<!--STATUS_HIST:')
    expect(mocks.payload.Comment).toContain('<!--INTERRUPT_LOGS:')
    expect(mocks.payload.Comment).toContain('<!--DAILY_LOGS:')
    expect(mocks.filters).toEqual([
      { column: 'id', value: 'WO-1' },
      { column: 'updated_at', value: 'U1' },
    ])
  })

  it('falls back to the absolute update path when the workorders table is missing locally', async () => {
    mocks.error = { message: 'There is no such table: workorders' }
    const updateSpy = vi.spyOn(WorkOrderAPI, 'update').mockResolvedValue({ id: 'WO-1', WO_ID: 'WO-1' })

    const result = await WorkOrderAPI.updateCas(
      'WO-1',
      { id: 'WO-1', WO_ID: 'WO-1', Status: 'IN_PROGRESS' },
      { expectedUpdatedAt: 'U1' }
    )

    expect(updateSpy).toHaveBeenCalledWith('WO-1', { id: 'WO-1', WO_ID: 'WO-1', Status: 'IN_PROGRESS' })
    expect(result).toEqual({ id: 'WO-1', WO_ID: 'WO-1' })
  })
})