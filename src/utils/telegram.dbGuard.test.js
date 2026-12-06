import { describe, it, expect, vi, beforeEach } from 'vitest'

const upsertMock = vi.fn()

vi.mock('../api/dbClient', () => ({
  db: {
    from: vi.fn(() => ({
      upsert: upsertMock,
    })),
  },
}))

import { saveTelegramSettingsDB } from './telegram'

describe('saveTelegramSettingsDB atomicity guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('does not poison localStorage when DB upsert returns an error', async () => {
    localStorage.setItem('telegram_settings', JSON.stringify({ bot_token: 'old-good-token' }))
    upsertMock.mockResolvedValueOnce({ error: { message: 'Permission denied' } })

    await expect(saveTelegramSettingsDB({ bot_token: 'bad-new-token' })).rejects.toThrow('Permission denied')

    expect(JSON.parse(localStorage.getItem('telegram_settings')).bot_token).toBe('old-good-token')
  })

  it('writes localStorage only after DB upsert succeeds', async () => {
    upsertMock.mockResolvedValueOnce({ error: null })

    await saveTelegramSettingsDB({ bot_token: 'fresh-saved-token' })

    expect(JSON.parse(localStorage.getItem('telegram_settings')).bot_token).toBe('fresh-saved-token')
  })
})
