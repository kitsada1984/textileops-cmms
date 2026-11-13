import { describe, it, expect } from 'vitest'
import { corsHeaders, CORS_HEADERS } from './_auth.js'

function reqWithOrigin(origin) {
  return { headers: { get: (k) => (k.toLowerCase() === 'origin' ? origin : null) } }
}

describe('CORS allowlist (TDD)', () => {
  it('echoes an allowed production origin and varies on Origin', () => {
    const h = corsHeaders(reqWithOrigin('https://textileops-cmms.pages.dev'))
    expect(h['Access-Control-Allow-Origin']).toBe('https://textileops-cmms.pages.dev')
    expect(h['Vary']).toMatch(/Origin/)
  })

  it('echoes the vercel production origin', () => {
    const h = corsHeaders(reqWithOrigin('https://textileops-cmms.vercel.app'))
    expect(h['Access-Control-Allow-Origin']).toBe('https://textileops-cmms.vercel.app')
  })

  it('never reflects an evil origin and never uses *', () => {
    const h = corsHeaders(reqWithOrigin('https://evil.example.com'))
    expect(h['Access-Control-Allow-Origin']).not.toBe('https://evil.example.com')
    expect(h['Access-Control-Allow-Origin']).not.toBe('*')
  })

  it('falls back to the primary origin when no Origin header', () => {
    const h = corsHeaders({ headers: { get: () => null } })
    expect(h['Access-Control-Allow-Origin']).toBe('https://textileops-cmms.pages.dev')
  })

  it('legacy CORS_HEADERS export no longer allows *', () => {
    expect(CORS_HEADERS['Access-Control-Allow-Origin']).not.toBe('*')
  })
})
