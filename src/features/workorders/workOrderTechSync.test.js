import { describe, it, expect, vi } from 'vitest'

const upsert = vi.fn().mockResolvedValue({})
const maybeSingle = vi.fn().mockResolvedValue({ data: null })

vi.mock('../../api/dbClient', () => ({
  db: {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ maybeSingle })),
      })),
      upsert,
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
})
