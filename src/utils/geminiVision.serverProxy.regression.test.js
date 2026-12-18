import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getSystemConfig: vi.fn(),
  saveSystemConfig: vi.fn(),
  saveSystemConfigVersioned: vi.fn(),
}))

vi.mock('../api/d1Client', () => ({
  getAuthToken: () => 'user-token',
}))
vi.mock('../modules/systemConfig/systemConfigRepository', () => ({
  getSystemConfig: mocks.getSystemConfig,
  saveSystemConfig: mocks.saveSystemConfig,
  saveSystemConfigVersioned: mocks.saveSystemConfigVersioned,
}))

import {
  clearGeminiConfigCache,
  getGeminiConfig,
  identifySparePartWithGemini,
} from './geminiVision'

describe('A2: non-admin Gemini uses the server proxy', () => {
  beforeEach(() => {
    localStorage.clear()
    clearGeminiConfigCache()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
    clearGeminiConfigCache()
  })

  it('treats a redacted enabled config as server-managed and routes AI calls through /api/gemini-proxy', async () => {
    mocks.getSystemConfig.mockResolvedValue({ model: 'gemini-3.1-flash-lite', isEnabled: true })
    const config = await getGeminiConfig()
    expect(config).toMatchObject({ serverManaged: true, apiKey: 'server', model: 'gemini-3.1-flash-lite' })

    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        modelUsed: 'gemini-3.1-flash-lite',
        data: {
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  identified_object: 'เข็ม',
                  best_match_code: 'SP-1',
                  best_match_confidence: 90,
                  ranked_candidates: [{ part_code: 'SP-1', similarity: 90 }],
                }),
              }],
            },
          }],
        },
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await identifySparePartWithGemini(
      'data:image/png;base64,AAAA',
      [{ Part_Code: 'SP-1', Part_Name_EN: 'Needle' }]
    )
    expect(result.bestMatchCode).toBe('SP-1')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/gemini-proxy')
    expect(JSON.parse(options.body)).toMatchObject({
      action: 'generateContent',
      model: 'gemini-3.1-flash-lite',
    })
    expect(options.headers.Authorization).toBe('Bearer user-token')
  })
})
