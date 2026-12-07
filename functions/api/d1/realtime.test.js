import { describe, it, expect, vi, beforeEach } from 'vitest'
import { onRequestGet } from './realtime'
import * as authModule from '../_auth'

describe('functions/api/d1/realtime.js - SSE & Realtime Stream', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ user: 'admin', role: 'admin' })
  })

  it('rejects unauthenticated requests', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)

    const request = new Request('https://test/api/d1/realtime', {
      method: 'GET',
    })
    const response = await onRequestGet({ request, env: { DB: {} } })
    expect(response.status).toBe(401)
    const json = await response.json()
    expect(json.error).toMatch(/Unauthorized/)
  })

  it('returns JSON events in polling mode when not requesting SSE stream', async () => {
    const mockAll = vi.fn().mockResolvedValue({
      results: [
        { id: 1, table_name: 'workorders', action: 'UPDATE', record_id: 'w1', data: '{"Status":"IN_PROGRESS"}', created_at: '2026-11-16T10:00:00Z' },
      ],
    })
    const mockFirst = vi.fn().mockResolvedValue({ max_id: 1 })
    const mockPrepare = vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnThis(),
      all: mockAll,
      first: mockFirst,
      run: vi.fn().mockResolvedValue({}),
    })

    const env = {
      DB: {
        prepare: mockPrepare,
      },
    }

    const request = new Request('https://test/api/d1/realtime?since_id=1&limit=10', {
      method: 'GET',
      headers: {
        Authorization: 'Bearer test-token',
      },
    })

    const response = await onRequestGet({ request, env })
    expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.events).toHaveLength(1)
    expect(json.events[0].table).toBe('workorders')
    expect(json.events[0].new).toEqual({ Status: 'IN_PROGRESS' })
  })

  it('initializes SSE text/event-stream response and handles abort cleanly', async () => {
    const mockPrepare = vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnThis(),
      all: vi.fn().mockResolvedValue({ results: [] }),
      first: vi.fn().mockResolvedValue({ max_id: 5 }),
      run: vi.fn().mockResolvedValue({}),
    })

    const env = {
      DB: {
        prepare: mockPrepare,
      },
    }

    const controller = new AbortController()
    const request = new Request('https://test/api/d1/realtime?stream=true&since_id=5', {
      method: 'GET',
      headers: {
        Authorization: 'Bearer test-token',
        Accept: 'text/event-stream',
      },
      signal: controller.signal,
    })

    const response = await onRequestGet({ request, env })
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('text/event-stream')

    // Aborting controller signal triggers abortStream
    controller.abort()
  })

  it('rejects inactive user stale JWT with 401 via resolveLiveAuthUser', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce({ uid: 'u-dead', role: 'admin' })
    const db = {
      prepare: vi.fn((sql) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => (sql.includes('FROM users') ? { role: 'admin', status: 'inactive' } : { max_id: 1 })),
          all: vi.fn(async () => ({ results: [] })),
        })),
      })),
    }
    const res = await onRequestGet({
      request: new Request('https://test/api/d1/realtime?since_id=1', {
        headers: { Authorization: 'Bearer stale-tok' },
      }),
      env: { DB: db },
    })
    expect(res.status).toBe(401)
  })
})
