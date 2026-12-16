import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  getSystemConfig: vi.fn(),
  saveSystemConfig: vi.fn(),
}))

vi.mock('../modules/systemConfig/systemConfigRepository', () => ({
  getSystemConfig: mocks.getSystemConfig,
  saveSystemConfig: mocks.saveSystemConfig,
}))

import { getGeminiConfig, saveGeminiConfig, GEMINI_LOCAL_CACHE_KEY } from './geminiVision'

describe('geminiVision save failure keeps previous active config (A-11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.getSystemConfig.mockResolvedValue(null)
  })

  it('restores memory and localStorage config when cloud save fails', async () => {
    const previous = { apiKey: 'old-key', model: 'gemini-2.0-flash', isEnabled: true }
    localStorage.setItem(GEMINI_LOCAL_CACHE_KEY, JSON.stringify(previous))
    mocks.saveSystemConfig.mockImplementationOnce(async () => {
      localStorage.setItem(GEMINI_LOCAL_CACHE_KEY, JSON.stringify({ apiKey: 'new-key' }))
      throw new Error('cloud down')
    })

    await expect(saveGeminiConfig({ apiKey: 'new-key', model: 'gemini-2.0-flash', isEnabled: true }))
      .rejects.toThrow('cloud down')

    expect(JSON.parse(localStorage.getItem(GEMINI_LOCAL_CACHE_KEY)).apiKey).toBe('old-key')
    const loaded = await getGeminiConfig()
    expect(loaded.apiKey).toBe('old-key')
  })
})
