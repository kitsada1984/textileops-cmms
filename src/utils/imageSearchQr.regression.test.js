import { describe, it, expect, vi, beforeEach } from 'vitest'

const hoisted = vi.hoisted(() => ({
  qrData: 'SP-QR',
  identify: vi.fn(),
}))
hoisted.identify = vi.fn()

vi.mock('jsqr', () => ({
  default: vi.fn(() => (hoisted.qrData ? { data: hoisted.qrData } : null)),
}))

vi.mock('./geminiVision', () => ({
  isGeminiConfigured: vi.fn(() => true),
  getGeminiConfig: vi.fn(async () => ({ apiKey: 'gem-key', isEnabled: true })),
  identifySparePartWithGemini: (...args) => hoisted.identify(...args),
}))

import { searchSimilarSparePartsByImage } from './imageSearch'

const pixels = {
  data: new Uint8ClampedArray(64 * 64 * 4),
  width: 64,
  height: 64,
}

describe('imageSearch QR exact-match boosts', () => {
  beforeEach(() => {
    hoisted.qrData = 'SP-QR'
    hoisted.identify.mockReset()
    localStorage.clear()
  })

  it('A-8: local search returns an exact QR match outside topK/minSimilarity', async () => {
    const parts = [
      { id: 'p-qr', Part_Code: 'SP-QR', Part_Name_EN: 'QR Part' },
      { id: 'p-other', Part_Code: 'SP-OTHER', Part_Name_EN: 'Other Part' },
    ]
    const result = await searchSimilarSparePartsByImage(pixels, parts, {
      disableAI: true,
      topK: 1,
      minSimilarity: 0.99,
    })

    expect(result.bestMatch?.part?.Part_Code).toBe('SP-QR')
    expect(result.bestMatch?.qrMatch).toBe(true)
    expect(result.bestMatch?.percent).toBe(100)
  })

  it('B-8: blank AI confidence falls back to 95% instead of collapsing to 0%', async () => {
    hoisted.qrData = ''
    hoisted.identify.mockResolvedValue({
      bestMatchCode: 'SP-AI',
      confidence: '   ',
      rankedCandidates: [],
      reasoning: 'blank confidence',
    })
    const parts = [{ id: 'p-ai', Part_Code: 'SP-AI', Part_Name_EN: 'AI Part' }]
    const result = await searchSimilarSparePartsByImage(pixels, parts, { topK: 5 })

    expect(result.bestMatch?.part?.Part_Code).toBe('SP-AI')
    expect(result.bestMatch?.percent).toBe(95)
  })

  it('A-8: AI path still elevates an exact QR match not present in AI candidates', async () => {
    hoisted.identify.mockResolvedValue({
      bestMatchCode: 'SP-AI',
      confidence: 88,
      rankedCandidates: [{ part_code: 'SP-AI', similarity: 88, reason: 'ai' }],
      reasoning: 'ai pick',
    })
    const parts = [
      { id: 'p-ai', Part_Code: 'SP-AI', Part_Name_EN: 'AI Part' },
      { id: 'p-qr', Part_Code: 'SP-QR', Part_Name_EN: 'QR Part' },
    ]
    const result = await searchSimilarSparePartsByImage(pixels, parts, { topK: 5 })

    expect(result.aiPowered).toBe(true)
    expect(result.bestMatch?.part?.Part_Code).toBe('SP-QR')
    expect(result.bestMatch?.qrMatch).toBe(true)
    expect(result.candidates.some((c) => c.part?.Part_Code === 'SP-AI')).toBe(true)
  })
})
