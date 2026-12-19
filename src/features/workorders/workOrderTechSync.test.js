import { describe, it, expect, vi } from 'vitest'

const upsert = vi.fn().mockResolvedValue({})
const maybeSingle = vi.fn().mockResolvedValue({ data: null })
const updateCalls = []

vi.mock('../../api/dbClient', () => ({
  db: {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ maybeSingle })),
      })),
      upsert,
      update: vi.fn((payload) => {
        const call = { payload, filters: [] }
        updateCalls.push(call)
        const builder = {
          eq: vi.fn((col, val) => {
            call.filters.push({ op: 'eq', col, val })
            return builder
          }),
          is: vi.fn((col, val) => {
            call.filters.push({ op: 'is', col, val })
            return builder
          }),
          select: vi.fn(async () => ({ data: [{ key: 'cfg', ...call.payload }], error: null })),
        }
        return builder
      }),
    })),
  },
}))

import { syncTechToNotifications } from './workOrderTechSync.js'

// Behavior lock: the moved sync must upsert LINE + Telegram configs
// exactly as the in-component version did.
describe('workOrderTechSync behavior', () => {
  it('upserts both notification configs from the tech list', async () => {
    await syncTechToNotifications([{ Name: 'ช่างA', Line_ID: ' L1 ', Telegram_ID: '' }])

    expect(upsert).toHaveBeenCalledTimes(2)
    const lineCall = upsert.mock.calls[0][0]
    expect(lineCall.key).toBe('line_settings')
    expect(JSON.parse(lineCall.value).technicians).toEqual([{ name: 'ช่างA', user_id: 'L1' }])
    const tgCall = upsert.mock.calls[1][0]
    expect(tgCall.key).toBe('telegram_settings')
    expect(JSON.parse(tgCall.value).technicians).toEqual([{ name: 'ช่างA', chat_id: '' }])
  })

  it('merges a technician added by another admin into the mirrored roster', async () => {
    upsert.mockClear()
    maybeSingle
      .mockResolvedValueOnce({
        data: {
          value: JSON.stringify([
            { id: 'T1', Name: 'ช่างA', Line_ID: 'L1' },
            { id: 'T2', Name: 'ช่างใหม่', Line_ID: 'L2' },
          ]),
        },
      })
      .mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: null })

    await syncTechToNotifications([{ id: 'T1', Name: 'ช่างA', Line_ID: 'L1' }])

    const lineRoster = JSON.parse(upsert.mock.calls[0][0].value).technicians
    expect(lineRoster.map((t) => t.name)).toEqual(['ช่างA', 'ช่างใหม่'])
  })

  it('survives db failures without throwing', async () => {
    // First read = live registry (failure falls back to the local list);
    // the channel read then rejects and is reported.
    maybeSingle
      .mockRejectedValueOnce(new Error('db down'))
      .mockRejectedValueOnce(new Error('db down'))

    await expect(syncTechToNotifications([])).resolves.toMatchObject({ ok: false })
  })

  it('skips upsert when db select returns { data: null, error } so existing credentials are not wiped', async () => {
    upsert.mockClear()
    maybeSingle
      // registry read, then both channel configs
      .mockResolvedValueOnce({ data: null, error: { message: 'timeout' } })
      .mockResolvedValueOnce({ data: null, error: { message: 'timeout' } })
      .mockResolvedValueOnce({ data: null, error: { message: 'timeout' } })

    await syncTechToNotifications([{ Name: 'ช่างA', Line_ID: 'L1', Telegram_ID: 'T1' }])
    expect(upsert).not.toHaveBeenCalled()
  })

  it('A-06 regression: aborts roster mirror when live registry read errors instead of overwriting other admin additions', async () => {
    upsert.mockClear()
    maybeSingle.mockReset()
    maybeSingle
      .mockResolvedValueOnce({ data: null, error: { message: 'registry timeout' } })
      .mockResolvedValue({
        data: {
          value: JSON.stringify({ technicians: [{ name: 'ช่างใหม่', user_id: 'L2' }] }),
          updated_at: 'V1',
        },
        error: null,
      })

    const res = await syncTechToNotifications([{ id: 'T1', Name: 'ช่างA', Line_ID: 'L1' }])

    expect(res.ok).toBe(false)
    expect(res.errors[0].channel).toBe('ALL')
    expect(maybeSingle).toHaveBeenCalledTimes(1)
    expect(upsert).not.toHaveBeenCalled()
  })

  it('reports the rejected channel instead of pretending the roster synced', async () => {
    upsert.mockClear()
    maybeSingle.mockResolvedValue({ data: null })
    upsert
      .mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 }))
      .mockResolvedValueOnce({})
    localStorage.removeItem('line_settings')
    localStorage.removeItem('telegram_settings')

    const res = await syncTechToNotifications([{ Name: 'ช่างA', Line_ID: 'L1', Telegram_ID: 'T1' }])

    expect(res.ok).toBe(false)
    expect(res.errors).toHaveLength(1)
    expect(res.errors[0].channel).toBe('LINE')
    expect(res.errors[0].message).toMatch(/forbidden/)
    expect(localStorage.getItem('line_settings')).toBeNull()
    expect(JSON.parse(localStorage.getItem('telegram_settings')).technicians).toEqual([
      { name: 'ช่างA', chat_id: 'T1' },
    ])
  })

  it('A-05: legacy channel row with updated_at NULL is guarded with IS NULL instead of an unguarded upsert', async () => {
    upsert.mockClear()
    updateCalls.length = 0
    maybeSingle
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValue({
        data: {
          value: JSON.stringify({ channel_access_token: 'secret', technicians: [] }),
          updated_at: null,
        },
        error: null,
      })

    const res = await syncTechToNotifications([{ Name: 'ช่างA', Line_ID: 'L1', Telegram_ID: 'T1' }])

    expect(res.ok).toBe(true)
    expect(upsert).not.toHaveBeenCalled()
    expect(updateCalls).toHaveLength(2)
    expect(updateCalls[0].filters).toContainEqual({ op: 'is', col: 'updated_at', val: null })
  })


  it('A-16: non-object channel JSON falls back to a plain object instead of throwing/array wipe', async () => {
    upsert.mockClear()
    updateCalls.length = 0
    maybeSingle
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: { value: JSON.stringify(['not-an-object']), updated_at: 'V1' }, error: null })
      .mockResolvedValueOnce({ data: { value: 'null', updated_at: 'V2' }, error: null })
    localStorage.setItem('line_settings', JSON.stringify({ channel_access_token: 'keep-token' }))
    localStorage.setItem('telegram_settings', JSON.stringify({ bot_token: 'keep-bot' }))

    const res = await syncTechToNotifications([{ Name: 'ช่างA', Line_ID: 'L1', Telegram_ID: 'T1' }])

    expect(res.ok).toBe(true)
    expect(updateCalls).toHaveLength(2)
    const lineSaved = JSON.parse(updateCalls[0].payload.value)
    const tgSaved = JSON.parse(updateCalls[1].payload.value)
    expect(Array.isArray(lineSaved)).toBe(false)
    expect(Array.isArray(tgSaved)).toBe(false)
    expect(lineSaved.channel_access_token).toBe('keep-token')
    expect(tgSaved.bot_token).toBe('keep-bot')
    expect(lineSaved.technicians).toEqual([{ name: 'ช่างA', user_id: 'L1' }])
  })

  it('C8/B14: reports error and skips localStorage update when server preserves old technicians roster', async () => {
    const { db } = await import('../../api/dbClient')
    const origFrom = db.from
    localStorage.setItem('line_settings', JSON.stringify({ technicians: [{ name: 'OLD', user_id: 'U_OLD' }] }))
    db.from = () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { value: JSON.stringify({ technicians: [{ name: 'OLD', user_id: 'U_OLD' }] }), updated_at: 'V1' },
            error: null,
          }),
        }),
      }),
      update: () => ({
        eq: () => ({
          eq: () => ({
            select: async () => ({
              data: [{ value: JSON.stringify({ technicians: [{ name: 'OLD', user_id: 'U_OLD' }] }) }],
              error: null,
            }),
          }),
        }),
      }),
    })
    try {
      const res = await syncTechToNotifications([{ Name: 'NEW', Line_ID: 'U_NEW', Telegram_ID: 'T_NEW' }])
      expect(res.ok).toBe(false)
      expect(res.errors.length).toBeGreaterThan(0)
      expect(JSON.parse(localStorage.getItem('line_settings')).technicians).toEqual([{ name: 'OLD', user_id: 'U_OLD' }])
    } finally {
      db.from = origFrom
    }
  })
})
