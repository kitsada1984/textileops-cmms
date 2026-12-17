import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  inserts: [],
  resultRow: null,
}))

vi.mock('./dbClient', () => ({
  getActiveDbProvider: () => 'd1',
  db: {
    from: (table) => {
      const chain = {
        insert: (payload) => {
          mocks.inserts.push({ table, payload })
          return chain
        },
        select: () => chain,
        single: async () => ({
          data: mocks.resultRow || { id: 'row-1', ...mocks.inserts.at(-1)?.payload },
          error: null,
        }),
      }
      return chain
    },
  },
}))

import { CenterCheckAPI, KpiSettingsAPI } from './entities'
import { createEntityClient } from './supabaseClient'

describe('AO-3: create stamps updated_at for tables without a DB default', () => {
  beforeEach(() => {
    mocks.inserts = []
    mocks.resultRow = null
  })

  it('KpiSettingsAPI.create sends an ISO updated_at version', async () => {
    await KpiSettingsAPI.create({ Key: 'kpi_target_repair', Value: '2' })

    expect(mocks.inserts).toHaveLength(1)
    const { table, payload } = mocks.inserts[0]
    expect(table).toBe('kpi_settings')
    expect(typeof payload.updated_at).toBe('string')
    expect(Number.isFinite(Date.parse(payload.updated_at))).toBe(true)
    expect(payload).toMatchObject({ Key: 'kpi_target_repair', Value: '2' })
  })

  it('CenterCheckAPI.create sends updated_at while preserving an explicit created_at', async () => {
    await CenterCheckAPI.create({
      id: 'cc-1',
      doc_no: 'CS-1',
      mc: 'MC-01',
      created_at: '2026-12-17T01:00:00.000Z',
    })

    expect(mocks.inserts).toHaveLength(1)
    const { table, payload } = mocks.inserts[0]
    expect(table).toBe('center_checks')
    expect(typeof payload.updated_at).toBe('string')
    expect(Number.isFinite(Date.parse(payload.updated_at))).toBe(true)
    expect(payload.created_at).toBe('2026-12-17T01:00:00.000Z')
  })

  it('preserves an explicit updated_at supplied by the caller', async () => {
    await KpiSettingsAPI.create({
      Key: 'kpi_target_pm',
      Value: '2',
      updated_at: '2026-12-17T02:00:00.000Z',
    })

    expect(mocks.inserts[0].payload.updated_at).toBe('2026-12-17T02:00:00.000Z')
  })

  it('characterization: generic clients without the option keep the payload unchanged', async () => {
    const api = createEntityClient('machines')
    await api.create({ MC: 'MC-99' })

    expect(mocks.inserts[0].payload).toEqual({ MC: 'MC-99' })
  })
})
