import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  getSystemConfig: vi.fn(),
  saveSystemConfig: vi.fn(),
  saveSystemConfigVersioned: vi.fn(),
}))

vi.mock('../modules/systemConfig/systemConfigRepository', () => ({
  getSystemConfig: mocks.getSystemConfig,
  saveSystemConfig: mocks.saveSystemConfig,
  saveSystemConfigVersioned: mocks.saveSystemConfigVersioned,
}))

import {
  getGeminiConfig,
  refreshGeminiConfig,
  saveGeminiConfigVersioned,
  GEMINI_LOCAL_CACHE_KEY,
} from './geminiVision'

describe('A-2: Gemini settings cloud-first refresh and CAS save', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('refreshGeminiConfig bypasses stale memory/local cache and returns the live key/version', async () => {
    localStorage.setItem(GEMINI_LOCAL_CACHE_KEY, JSON.stringify({ apiKey: 'stale-key', model: 'gemini-3.1-flash-lite' }))
    await getGeminiConfig() // warm stale in-memory cache
    mocks.getSystemConfig.mockResolvedValueOnce({
      value: { apiKey: 'fresh-key', model: 'gemini-3.1-flash-lite', isEnabled: true },
      updatedAt: 'V2',
      source: 'appconfigs',
    })

    const result = await refreshGeminiConfig()

    expect(result.config.apiKey).toBe('fresh-key')
    expect(result.updatedAt).toBe('V2')
    expect(JSON.parse(localStorage.getItem(GEMINI_LOCAL_CACHE_KEY)).apiKey).toBe('fresh-key')
    expect(mocks.getSystemConfig).toHaveBeenLastCalledWith(
      'gemini_settings',
      expect.objectContaining({ throwOnCloudError: true, withMeta: true })
    )
  })

  it('saveGeminiConfigVersioned forwards expectedUpdatedAt to the CAS writer', async () => {
    mocks.saveSystemConfigVersioned.mockResolvedValueOnce(undefined)
    await saveGeminiConfigVersioned(
      { apiKey: 'new-key', model: 'gemini-3.1-flash-lite', isEnabled: true },
      { expectedUpdatedAt: 'V2' }
    )
    expect(mocks.saveSystemConfigVersioned).toHaveBeenCalledWith(
      'gemini_settings',
      expect.objectContaining({ apiKey: 'new-key' }),
      expect.objectContaining({ expectedUpdatedAt: 'V2', localCacheKey: GEMINI_LOCAL_CACHE_KEY })
    )
  })

  it('maps a stale version conflict to GEMINI_CONFIG_CONFLICT', async () => {
    mocks.saveSystemConfigVersioned.mockRejectedValueOnce(
      Object.assign(new Error('ทะเบียนช่างถูกแก้ไข'), { code: 'TECH_REGISTRY_CONFLICT' })
    )
    await expect(saveGeminiConfigVersioned(
      { apiKey: 'new-key', model: 'gemini-3.1-flash-lite', isEnabled: true },
      { expectedUpdatedAt: 'V2' }
    )).rejects.toMatchObject({ code: 'GEMINI_CONFIG_CONFLICT' })
  })
})
