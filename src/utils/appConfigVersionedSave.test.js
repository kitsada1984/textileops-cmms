import { describe, it, expect, vi } from 'vitest'
import { saveAppConfigWithCas } from './appConfigVersionedSave'

describe('saveAppConfigWithCas — B14 server-persisted return verification', () => {
  it('insert path returns server-persisted value when server preserves protected fields', async () => {
    const serverValue = { enabled: true, technicians: [{ name: 'ServerTech', user_id: 'U-old' }] }
    const db = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
        insert: vi.fn().mockResolvedValue({
          data: { key: 'line_settings', value: JSON.stringify(serverValue) },
          error: null,
        }),
      }),
    }

    const saved = await saveAppConfigWithCas({
      db,
      key: 'line_settings',
      buildNext: () => ({ enabled: true, technicians: [{ name: 'DraftTech', user_id: 'U-new' }] }),
    })

    expect(saved).toEqual(serverValue)
  })

  it('upsert path returns server-persisted value when insert is unavailable', async () => {
    const serverValue = { enabled: true, technicians: [{ name: 'ServerTech', user_id: 'U-old' }] }
    const db = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
        upsert: vi.fn().mockResolvedValue({
          data: [{ key: 'telegram_settings', value: JSON.stringify(serverValue) }],
          error: null,
        }),
      }),
    }

    const saved = await saveAppConfigWithCas({
      db,
      key: 'telegram_settings',
      buildNext: () => ({ enabled: true, technicians: [{ name: 'DraftTech', user_id: 'U-new' }] }),
    })

    expect(saved).toEqual(serverValue)
  })

  it('update path returns server-persisted value when server preserves protected fields', async () => {
    const serverValue = { enabled: true, technicians: [{ name: 'ServerTech', user_id: 'U-old' }] }
    const db = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { value: JSON.stringify(serverValue), updated_at: '2026-12-20T00:00:00.000Z' },
              error: null,
            }),
          }),
        }),
        update: () => ({
          eq: () => ({
            eq: () => ({
              select: vi.fn().mockResolvedValue({
                data: [{ key: 'line_settings', value: JSON.stringify(serverValue) }],
                error: null,
              }),
            }),
          }),
        }),
      }),
    }

    const saved = await saveAppConfigWithCas({
      db,
      key: 'line_settings',
      buildNext: () => ({ enabled: true, technicians: [{ name: 'DraftTech', user_id: 'U-new' }] }),
    })

    expect(saved).toEqual(serverValue)
  })
})
