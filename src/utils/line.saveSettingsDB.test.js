import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  liveRow: null,
  insertCalls: [],
  upsertCalls: [],
  updateCalls: [],
  onUpdate: null,
  onInsert: null,
  upsertError: null,
  selectError: null,
}))

vi.mock('../api/dbClient', () => ({
  db: {
    from: () => {
      const builder = {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn(async () => ({ data: mocks.liveRow, error: mocks.selectError })),
          })),
        })),
        update: vi.fn((payload) => {
          const call = { payload, filters: [] }
          mocks.updateCalls.push(call)
          const updateBuilder = {
            eq: vi.fn((col, val) => {
              call.filters.push({ op: 'eq', col, val })
              return updateBuilder
            }),
            is: vi.fn((col, val) => {
              call.filters.push({ op: 'is', col, val })
              return updateBuilder
            }),
            select: vi.fn(async () => {
              if (mocks.onUpdate) {
                const res = await mocks.onUpdate(call)
                if (res) return res
              }
              mocks.liveRow = { key: 'line_settings', ...call.payload }
              return { data: [{ key: 'line_settings', ...call.payload }], error: null }
            }),
          }
          return updateBuilder
        }),
        insert: vi.fn(async (payload) => {
          mocks.insertCalls.push(payload)
          if (mocks.onInsert) {
            const res = await mocks.onInsert(payload)
            if (res) return res
          }
          mocks.liveRow = { key: 'line_settings', ...payload }
          return { data: null, error: null }
        }),
        upsert: vi.fn(async (payload) => {
          mocks.upsertCalls.push(payload)
          if (mocks.upsertError) return { error: mocks.upsertError }
          mocks.liveRow = payload
          return { error: null }
        }),
      }
      return builder
    },
  },
}))

import { saveLineSettingsDB, loadLineSettings, loadLineSettingsDB } from './line'

describe('line.js saveLineSettingsDB rollback/atomicity (Rule #8/sync parity)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    mocks.liveRow = null
    mocks.insertCalls = []
    mocks.upsertCalls = []
    mocks.updateCalls = []
    mocks.onUpdate = null
    mocks.onInsert = null
    mocks.upsertError = null
    mocks.selectError = null
  })

  it('does not write unpersisted settings into localStorage when DB upsert fails', async () => {
    mocks.onInsert = async () => ({ error: { message: 'Forbidden' } })

    await expect(
      saveLineSettingsDB({ channel_access_token: 'bad-unsaved-tok' })
    ).rejects.toThrow('Forbidden')

    expect(localStorage.getItem('line_settings')).toBeNull()
    expect(loadLineSettings().channel_access_token).not.toBe('bad-unsaved-tok')
  })

  it('CAS conflict retries with the live roster and preserves a technician added by another admin', async () => {
    const localBase = {
      channel_access_token: 'tok-old',
      technicians: [{ name: 'ช่าง A', user_id: 'U1' }],
    }
    localStorage.setItem('line_settings', JSON.stringify(localBase))
    mocks.liveRow = {
      key: 'line_settings',
      value: JSON.stringify({
        channel_access_token: 'tok-old',
        technicians: [{ name: 'ช่าง A', user_id: 'U1' }],
      }),
      updated_at: 'V1',
    }

    let updateAttempt = 0
    mocks.onUpdate = async () => {
      updateAttempt += 1
      if (updateAttempt === 1) {
        // Another admin mirrored a new technician while this save was in flight.
        mocks.liveRow = {
          key: 'line_settings',
          value: JSON.stringify({
            channel_access_token: 'tok-old',
            technicians: [
              { name: 'ช่าง A', user_id: 'U1' },
              { name: 'ช่าง B', user_id: 'U2' },
            ],
          }),
          updated_at: 'V2',
        }
        return { data: [], error: null }
      }
      return null
    }

    await saveLineSettingsDB({
      channel_access_token: 'tok-new',
      technicians: [{ name: 'ช่าง A', user_id: 'U1' }, { name: 'ช่าง B', user_id: 'U2' }],
    })

    expect(mocks.upsertCalls).toHaveLength(0)
    expect(mocks.updateCalls).toHaveLength(2)
    expect(mocks.updateCalls[0].filters).toContainEqual({ op: 'eq', col: 'updated_at', val: 'V1' })
    expect(mocks.updateCalls[1].filters).toContainEqual({ op: 'eq', col: 'updated_at', val: 'V2' })
    const saved = JSON.parse(mocks.updateCalls[1].payload.value)
    expect(saved.channel_access_token).toBe('tok-new')
    expect(saved.technicians.map((t) => t.name)).toEqual(['ช่าง A', 'ช่าง B'])
    expect(JSON.parse(localStorage.getItem('line_settings')).channel_access_token).toBe('tok-new')
  })

  it('guards a legacy row whose updated_at is NULL with IS NULL', async () => {
    mocks.liveRow = {
      key: 'line_settings',
      value: JSON.stringify({ channel_access_token: 'legacy-tok', technicians: [] }),
      updated_at: null,
    }

    await saveLineSettingsDB({ channel_access_token: 'legacy-tok-next', technicians: [] })

    expect(mocks.upsertCalls).toHaveLength(0)
    expect(mocks.updateCalls).toHaveLength(1)
    expect(mocks.updateCalls[0].filters).toContainEqual({ op: 'is', col: 'updated_at', val: null })
  })

  it('inserts when row is absent and retries merge after a unique conflict (B-01)', async () => {
    localStorage.setItem('line_settings', JSON.stringify({
      channel_access_token: 'old-token',
      technicians: [{ name: 'ช่าง A', user_id: 'U1' }],
    }))
    let firstInsert = true
    mocks.onInsert = async () => {
      if (!firstInsert) return null
      firstInsert = false
      mocks.liveRow = {
        key: 'line_settings',
        value: JSON.stringify({
          channel_access_token: 'old-token',
          technicians: [
            { name: 'ช่าง A', user_id: 'U1' },
            { name: 'ช่าง B', user_id: 'U2' },
          ],
        }),
        updated_at: 'V1',
      }
      return { error: { message: 'UNIQUE constraint failed: appconfigs.key' } }
    }

    await saveLineSettingsDB({
      channel_access_token: 'new-token',
      technicians: [{ name: 'ช่าง A', user_id: 'U1' }],
    })

    expect(mocks.insertCalls).toHaveLength(1)
    expect(mocks.upsertCalls).toHaveLength(0)
    expect(mocks.updateCalls).toHaveLength(1)
    const saved = JSON.parse(mocks.updateCalls[0].payload.value)
    expect(saved.channel_access_token).toBe('new-token')
    expect(saved.technicians.map((t) => t.name)).toEqual(['ช่าง A', 'ช่าง B'])
  })

  it('merges concurrent additions to supervisor arrays instead of replacing the live array (B-04)', async () => {
    localStorage.setItem('line_settings', JSON.stringify({
      supervisors: [{ name: 'S1', user_id: 'U1' }],
      technicians: [{ name: 'ช่าง A', user_id: 'U1' }],
    }))
    mocks.liveRow = {
      key: 'line_settings',
      value: JSON.stringify({
        supervisors: [
          { name: 'S1', user_id: 'U1' },
          { name: 'S2', user_id: 'U2' },
        ],
        technicians: [{ name: 'ช่าง A', user_id: 'U1' }],
      }),
      updated_at: 'V1',
    }

    await saveLineSettingsDB({
      supervisors: [
        { name: 'S1', user_id: 'U1' },
        { name: 'S3', user_id: 'U3' },
      ],
      technicians: [{ name: 'ช่าง A', user_id: 'U1' }],
    })

    const saved = JSON.parse(mocks.updateCalls[0].payload.value)
    expect(saved.supervisors.map((s) => s.name)).toEqual(['S1', 'S2', 'S3'])
  })

  it('persists removing a technician from the roster instead of union-resurrecting it (A-19)', async () => {
    localStorage.setItem('line_settings', JSON.stringify({
      technicians: [
        { name: 'ช่าง A', user_id: 'U1' },
        { name: 'ช่าง B', user_id: 'U2' },
      ],
    }))
    mocks.liveRow = {
      key: 'line_settings',
      value: JSON.stringify({
        technicians: [
          { name: 'ช่าง A', user_id: 'U1' },
          { name: 'ช่าง B', user_id: 'U2' },
        ],
      }),
      updated_at: 'V1',
    }

    await saveLineSettingsDB({ technicians: [{ name: 'ช่าง A', user_id: 'U1' }] })

    const saved = JSON.parse(mocks.updateCalls[0].payload.value)
    expect(saved.technicians.map((t) => t.name)).toEqual(['ช่าง A'])
  })

  it('B-1: uses the load-time baseline so a multi-tab localStorage write is not treated as user deletion/change', async () => {
    localStorage.setItem('line_settings', JSON.stringify({
      channel_access_token: 'tok-old',
      technicians: [{ name: 'ช่าง A', user_id: 'U1' }],
    }))
    const baseline = loadLineSettings()

    // Simulate another tab saving later: shared localStorage changes, but this
    // tab's React state (and baseline) still reflects the load-time snapshot.
    localStorage.setItem('line_settings', JSON.stringify({
      channel_access_token: 'tok-other-tab',
      technicians: [
        { name: 'ช่าง A', user_id: 'U1' },
        { name: 'ช่าง B', user_id: 'U2' },
      ],
    }))
    mocks.liveRow = {
      key: 'line_settings',
      value: JSON.stringify({
        channel_access_token: 'tok-other-tab',
        technicians: [
          { name: 'ช่าง A', user_id: 'U1' },
          { name: 'ช่าง B', user_id: 'U2' },
        ],
      }),
      updated_at: 'V1',
    }

    await saveLineSettingsDB({ ...baseline, notify_on_complete: false })

    const saved = JSON.parse(mocks.updateCalls[0].payload.value)
    expect(saved.technicians.map((t) => t.name)).toEqual(['ช่าง A', 'ช่าง B'])
    expect(saved.channel_access_token).toBe('tok-other-tab')
    expect(saved.notify_on_complete).toBe(false)
  })

  it('C-5: strict DB load rejects on a cloud read error instead of silently using stale local settings', async () => {
    localStorage.setItem('line_settings', JSON.stringify({ channel_access_token: 'stale-local-token' }))
    mocks.selectError = { message: 'D1 read timeout' }
    await expect(loadLineSettingsDB()).resolves.toMatchObject({ channel_access_token: 'stale-local-token' })
    await expect(loadLineSettingsDB({ throwOnCloudError: true })).rejects.toThrow(/D1 read timeout/)
  })

  it('C-4: a read-only loadLineSettings call after another tab saves does not reset the baseline', async () => {
    localStorage.setItem('line_settings', JSON.stringify({
      channel_access_token: 'tok-old',
      technicians: [{ name: 'ช่าง A', user_id: 'U1' }],
    }))
    const baseline = loadLineSettings()

    localStorage.setItem('line_settings', JSON.stringify({
      channel_access_token: 'tok-other-tab',
      technicians: [{ name: 'ช่าง A', user_id: 'U1' }],
    }))
    // Read-only getter after the shared localStorage changed must not move baseline.
    loadLineSettings()
    mocks.liveRow = {
      key: 'line_settings',
      value: JSON.stringify({
        channel_access_token: 'tok-other-tab',
        technicians: [{ name: 'ช่าง A', user_id: 'U1' }],
      }),
      updated_at: 'V1',
    }

    await saveLineSettingsDB({ ...baseline, notify_on_complete: false })

    const saved = JSON.parse(mocks.updateCalls[0].payload.value)
    expect(saved.channel_access_token).toBe('tok-other-tab')
    expect(saved.notify_on_complete).toBe(false)
  })

})
