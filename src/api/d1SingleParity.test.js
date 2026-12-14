import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { d1 } from './d1Client'

const mockFetch = (data) => vi.fn(async () => ({
  ok: true,
  json: async () => ({ data, error: null }),
}))

describe('D1 single/maybeSingle parity', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch([]))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('.single() reports PGRST116 for zero rows', async () => {
    vi.stubGlobal('fetch', mockFetch([]))
    const res = await d1.from('workorders').select('*').eq('id', 'x').single()
    expect(res.error).toMatchObject({ code: 'PGRST116', status: 404 })
    expect(res.data).toBeNull()
  })

  it('.maybeSingle() returns null without an error for zero rows', async () => {
    vi.stubGlobal('fetch', mockFetch([]))
    const res = await d1.from('workorders').select('*').eq('id', 'x').maybeSingle()
    expect(res.error).toBeNull()
    expect(res.data).toBeNull()
  })

  it('.single() still returns the one row', async () => {
    vi.stubGlobal('fetch', mockFetch([{ id: 'x' }]))
    const res = await d1.from('workorders').select('*').eq('id', 'x').single()
    expect(res.error).toBeNull()
    expect(res.data).toEqual({ id: 'x' })
  })
})
