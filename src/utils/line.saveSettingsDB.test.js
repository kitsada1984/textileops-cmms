import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockUpsert } = vi.hoisted(() => ({
  mockUpsert: vi.fn(),
}))

vi.mock('../api/dbClient', () => ({
  db: {
    from: () => ({
      upsert: mockUpsert,
    }),
  },
}))

import { saveLineSettingsDB, loadLineSettings } from './line'

describe('line.js saveLineSettingsDB rollback/atomicity (Rule #8/sync parity)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('does not write unpersisted settings into localStorage when DB upsert fails', async () => {
    mockUpsert.mockResolvedValueOnce({ error: { message: 'Forbidden' } })

    await expect(
      saveLineSettingsDB({ channel_access_token: 'bad-unsaved-tok' })
    ).rejects.toThrow('Forbidden')

    expect(localStorage.getItem('line_settings')).toBeNull()
    expect(loadLineSettings().channel_access_token).not.toBe('bad-unsaved-tok')
  })
})
