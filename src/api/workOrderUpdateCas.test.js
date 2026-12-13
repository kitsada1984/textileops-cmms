import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  provider: 'd1',
  payloads: [],
  filters: [],
  rows: [],
  error: null,
  errors: [],
}))

vi.mock('./dbClient', () => ({
  getActiveDbProvider: () => mocks.provider,
  db: {
    from: () => {
      const builder = {
        update: (payload) => {
          if (payload !== undefined) mocks.payloads.push(payload)
          return builder
        },
        eq: (column, value) => {
          mocks.filters.push({ column, value })
          return builder
        },
        select: async () => {
          const error = mocks.errors.length > 0 ? mocks.errors.shift() : mocks.error
          return { data: error ? null : mocks.rows, error }
        },
      }
      return builder
    },
  },
}))

import { WorkOrderAPI } from './entities'

describe('WorkOrderAPI.updateCas', () => {
  beforeEach(() => {
    mocks.provider = 'd1'
    mocks.payloads = []
    mocks.filters = []
    mocks.rows = []
    mocks.error = null
    mocks.errors = []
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
    expect(mocks.payloads[0]).not.toHaveProperty('DailyLogs')
    expect(mocks.payloads[0]).not.toHaveProperty('daily_logs')
    expect(mocks.payloads[0]).not.toHaveProperty('dailyLogs')
    expect(mocks.payloads[0]).not.toHaveProperty('StatusHistory')
    expect(mocks.payloads[0]).not.toHaveProperty('Interruption_Logs')
    expect(mocks.payloads[0]).not.toHaveProperty('Technicians')
    expect(mocks.payloads[0].WO_ID).toBe('WO-1')
    expect(mocks.payloads[0].Comment).toContain('<!--STATUS_HIST:')
    expect(mocks.payloads[0].Comment).toContain('<!--INTERRUPT_LOGS:')
    expect(mocks.payloads[0].Comment).toContain('<!--DAILY_LOGS:')
    expect(mocks.filters).toEqual([
      { column: 'id', value: 'WO-1' },
      { column: 'updated_at', value: 'U1' },
    ])
  })

  it('strips D1-unsupported work-order fields before the request', async () => {
    mocks.rows = [{ id: 'WO-1', WO_ID: 'WO-1', Status: 'IN_PROGRESS' }]

    await WorkOrderAPI.updateCas(
      'WO-1',
      { id: 'WO-1', WO_ID: 'WO-1', Status: 'IN_PROGRESS', UpdatedBy: 'admin', problem_cause: 'คน', ProblemCause: 'คน' },
      { expectedUpdatedAt: 'U1' }
    )

    // `workorders` on D1 has `ProblemCause` only: no `UpdatedBy`, no lowercase
    // `problem_cause`. Sending them turns the CAS into a 500 + absolute retry.
    expect(mocks.payloads[0]).not.toHaveProperty('UpdatedBy')
    expect(mocks.payloads[0]).not.toHaveProperty('problem_cause')
    expect(mocks.payloads[0]).toHaveProperty('ProblemCause', 'คน')
    expect(mocks.filters).toContainEqual({ column: 'updated_at', value: 'U1' })
  })

  it('keeps UpdatedBy on Supabase, where it is a real column', async () => {
    mocks.provider = 'supabase'
    mocks.rows = [{ id: 'WO-1', WO_ID: 'WO-1', Status: 'IN_PROGRESS' }]

    await WorkOrderAPI.updateCas(
      'WO-1',
      { id: 'WO-1', WO_ID: 'WO-1', Status: 'IN_PROGRESS', UpdatedBy: 'admin' },
      { expectedUpdatedAt: 'U1' }
    )

    expect(mocks.payloads[0]).toHaveProperty('UpdatedBy', 'admin')
  })

  it('does not degrade to an absolute write when the provider reports a missing column', async () => {
    mocks.errors = [{ message: 'no such column: LegacyCol' }]
    mocks.rows = [{ id: 'WO-1', WO_ID: 'WO-1', Status: 'IN_PROGRESS' }]
    const updateSpy = vi.spyOn(WorkOrderAPI, 'update').mockResolvedValue({ id: 'WO-1' })

    const result = await WorkOrderAPI.updateCas(
      'WO-1',
      { id: 'WO-1', WO_ID: 'WO-1', Status: 'IN_PROGRESS', LegacyCol: 'x' },
      { expectedUpdatedAt: 'U1' }
    )

    expect(updateSpy).not.toHaveBeenCalled()
    expect(result).toMatchObject({ id: 'WO-1' })
    expect(mocks.payloads[1]).not.toHaveProperty('LegacyCol')
    // The retry must stay compare-and-set.
    expect(mocks.filters).toEqual([
      { column: 'id', value: 'WO-1' },
      { column: 'updated_at', value: 'U1' },
      { column: 'id', value: 'WO-1' },
      { column: 'updated_at', value: 'U1' },
    ])
  })

  it('fails loudly instead of falling back when the missing column cannot be stripped', async () => {
    mocks.errors = [
      { message: 'no such column: LegacyCol' },
      { message: 'no such column: LegacyCol' },
    ]
    const updateSpy = vi.spyOn(WorkOrderAPI, 'update').mockResolvedValue({ id: 'WO-1' })

    await expect(
      WorkOrderAPI.updateCas(
        'WO-1',
        { id: 'WO-1', WO_ID: 'WO-1', Status: 'IN_PROGRESS', LegacyCol: 'x' },
        { expectedUpdatedAt: 'U1' }
      )
    ).rejects.toThrow('no such column: LegacyCol')
    expect(updateSpy).not.toHaveBeenCalled()
  })

  it('never degrades to an absolute write when the guard column itself is missing', async () => {
    mocks.errors = [
      { message: 'no such column: updated_at' },
      { message: 'no such column: updated_at' },
    ]
    const updateSpy = vi.spyOn(WorkOrderAPI, 'update').mockResolvedValue({ id: 'WO-1' })

    await expect(
      WorkOrderAPI.updateCas(
        'WO-1',
        { id: 'WO-1', WO_ID: 'WO-1', Status: 'IN_PROGRESS' },
        { expectedUpdatedAt: 'U1' }
      )
    ).rejects.toThrow('no such column: updated_at')
    expect(updateSpy).not.toHaveBeenCalled()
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
