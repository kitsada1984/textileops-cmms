import { describe, it, expect } from 'vitest'
import { resolveDbProvider } from './dbClient'

describe('db provider resolution', () => {
  it('honors URL/session overrides only when overrides are allowed', () => {
    expect(resolveDbProvider({ urlDb: 'supabase', envProvider: 'd1', allowOverride: true })).toBe('supabase')
    expect(resolveDbProvider({ stored: 'd1', envProvider: 'supabase', allowOverride: true })).toBe('d1')
  })

  it('ignores URL/session overrides in production', () => {
    expect(resolveDbProvider({ urlDb: 'supabase', envProvider: 'd1', allowOverride: false })).toBe('d1')
    expect(resolveDbProvider({ stored: 'supabase', envProvider: 'd1', allowOverride: false })).toBe('d1')
  })

  it('defaults to D1 when no explicit Supabase provider is configured', () => {
    expect(resolveDbProvider({})).toBe('d1')
    expect(resolveDbProvider({ envProvider: 'supabase' })).toBe('supabase')
  })
})
