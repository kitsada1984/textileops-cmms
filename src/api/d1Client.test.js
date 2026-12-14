import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { D1Client } from './d1Client'

describe('d1Client - execute query paths', () => {
  const realFetch = global.fetch

  afterEach(() => {
    global.fetch = realFetch
    vi.restoreAllMocks()
  })

  it('short-circuits empty IN() selects without fetching', async () => {
    const fetchSpy = vi.fn()
    global.fetch = fetchSpy
    const client = new D1Client({ apiUrl: '/api/d1/query' })

    const res = await client.from('machines').select().in('Mc', []).execute()

    expect(res.error).toBeNull()
    expect(res.data).toEqual([])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('runs the head-count branch and returns the count', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ count: 7 }),
    })
    const client = new D1Client({ apiUrl: '/api/d1/query' })

    const res = await client.from('machines').select('*', { count: 'exact' }).execute()

    expect(res.error).toBeNull()
    expect(res.count).toBe(7)
    expect(res.data).toBeNull()
  })

  it(' surfaces server error messages on HTTP failure', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Server Error',
      json: async () => ({ error: 'boom' }),
    })
    const client = new D1Client({ apiUrl: '/api/d1/query' })

    const res = await client.from('machines').select().execute()

    expect(res.data).toBeNull()
    expect(res.error.message).toBe('boom')
  })

  it('exposes status and retryAfter for a 429 response', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      statusText: 'Too Many Requests',
      headers: { get: (name) => (name === 'Retry-After' ? '537' : null) },
      json: async () => ({
        error: 'ส่งคำขอถี่เกินไป กรุณารอ 537 วินาทีแล้วลองใหม่',
        retry_after: 537,
      }),
    })
    const client = new D1Client({ apiUrl: '/api/d1/query' })

    const res = await client.from('repair_requests').insert({ problem_description: 'x' }).execute()

    expect(res.data).toBeNull()
    expect(res.error.status).toBe(429)
    expect(res.error.retryAfter).toBe(537)
    expect(res.error.message).toMatch(/537 วินาที/)
  })

  it('falls back to the Retry-After header when the body omits retry_after', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      statusText: 'Too Many Requests',
      headers: { get: (name) => (name === 'Retry-After' ? '120' : null) },
      json: async () => ({ error: 'too many' }),
    })
    const client = new D1Client({ apiUrl: '/api/d1/query' })

    const res = await client.from('repair_requests').insert({ problem_description: 'x' }).execute()

    expect(res.error.status).toBe(429)
    expect(res.error.retryAfter).toBe(120)
  })

  it('unwraps single() to the only row', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ id: 1 }] }),
    })
    const client = new D1Client({ apiUrl: '/api/d1/query' })

    const res = await client.from('machines').select().single().execute()

    expect(res.error).toBeNull()
    expect(res.data).toEqual({ id: 1 })
  })

  it('single() reports PGRST116 when the select returns more than one row', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ id: 1 }, { id: 2 }] }),
    })
    const client = new D1Client({ apiUrl: '/api/d1/query' })

    const res = await client.from('machines').select().single().execute()

    expect(res.data).toBeNull()
    expect(res.error).toMatchObject({ code: 'PGRST116', status: 404 })
  })
})

describe('d1Client - Realtime Channel & Page Visibility Quota Saver', () => {
  let client
  let channel
  let mockEventSourceInstances = []

  beforeEach(() => {
    vi.clearAllMocks()
    mockEventSourceInstances = []

    // Mock global EventSource
    global.EventSource = vi.fn().mockImplementation(function (url) {
      this.url = url
      this.readyState = 1 // OPEN
      this.addEventListener = vi.fn()
      this.close = vi.fn().mockImplementation(() => {
        this.readyState = 2 // CLOSED
      })
      mockEventSourceInstances.push(this)
    })
    global.EventSource.OPEN = 1
    global.EventSource.CLOSED = 2

    client = new D1Client({ realtimeUrl: '/api/d1/realtime' })
    channel = client.channel('test-channel')
  })

  afterEach(() => {
    if (channel) channel.unsubscribe()
  })

  it('subscribes and connects EventSource', () => {
    const statusCb = vi.fn()
    channel.subscribe(statusCb)

    expect(global.EventSource).toHaveBeenCalledWith(expect.stringContaining('/api/d1/realtime?stream=true'))
    expect(channel.isSubscribed).toBe(true)
  })

  it('suspends realtime stream and alerts PAUSED_IDLE when browser tab becomes hidden', () => {
    const statusCb = vi.fn()
    channel.subscribe(statusCb)

    const esInstance = mockEventSourceInstances[0]
    expect(esInstance).toBeDefined()

    // Simulate tab switching to hidden
    Object.defineProperty(document, 'visibilityState', {
      value: 'hidden',
      configurable: true,
    })
    document.dispatchEvent(new Event('visibilitychange'))

    // EventSource should be closed to save quota
    expect(esInstance.close).toHaveBeenCalled()
    expect(channel.eventSource).toBeNull()
    expect(statusCb).toHaveBeenCalledWith('PAUSED_IDLE')
  })

  it('resumes realtime stream when browser tab becomes visible again', () => {
    const statusCb = vi.fn()
    channel.subscribe(statusCb)

    // 1. Hide tab
    Object.defineProperty(document, 'visibilityState', {
      value: 'hidden',
      configurable: true,
    })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(channel.eventSource).toBeNull()

    // 2. Re-open / focus tab
    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      configurable: true,
    })
    document.dispatchEvent(new Event('visibilitychange'))

    // Should create a new EventSource stream with the latest event id
    expect(channel.eventSource).not.toBeNull()
    expect(global.EventSource).toHaveBeenCalledTimes(2)
  })

  it('cleans up visibility listeners and connections on unsubscribe', () => {
    localStorage.setItem('textileops_auth_token', 'tok-test')
    channel.subscribe()
    const esInstance = mockEventSourceInstances[0]

    channel.unsubscribe()
    expect(esInstance.close).toHaveBeenCalled()
    expect(channel.isSubscribed).toBe(false)
    expect(channel._visibilityHandler).toBeNull()
    localStorage.removeItem('textileops_auth_token')
  })

  it('stops polling immediately on 401/403 and pauses _resumeStream until auth token changes', async () => {
    vi.useFakeTimers()
    localStorage.setItem('textileops_auth_token', 'expired-tok')
    const fetchSpy = vi.fn().mockResolvedValue({ ok: false, status: 401 })
    const realFetch = global.fetch
    global.fetch = fetchSpy
    const statusCb = vi.fn()
    channel.isSubscribed = true
    channel.statusCallback = statusCb
    try {
      channel._startPolling()
      await vi.advanceTimersByTimeAsync(2100)
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(channel.pollInterval).toBeNull()
      expect(statusCb).toHaveBeenCalledWith('UNAUTHORIZED')

      global.EventSource.mockClear()
      channel._resumeStream()
      expect(global.EventSource).not.toHaveBeenCalled()

      localStorage.setItem('textileops_auth_token', 'fresh-tok')
      channel._resumeStream()
      expect(global.EventSource).toHaveBeenCalledTimes(1)
    } finally {
      global.fetch = realFetch
      localStorage.removeItem('textileops_auth_token')
      vi.useRealTimers()
    }
  })

  it('preserves listeners and client channel registration across tab hidden -> visible transitions (only unsubscribe clears them)', () => {
    const listener = vi.fn()
    const statusCb = vi.fn()
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'machines' }, listener)
    channel.subscribe(statusCb)

    expect(channel.listeners).toHaveLength(1)
    expect(client.channel('test-channel')).toBe(channel)

    const origDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    try {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))

      // Suspending stream must NOT drop registered listeners or client channel registration
      expect(channel.listeners).toHaveLength(1)
      expect(client.channel('test-channel')).toBe(channel)

      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))

      expect(global.EventSource).toHaveBeenCalledTimes(2)
      channel._notifyListeners({ table: 'machines', eventType: 'UPDATE', new: { id: 'm1' } })
      expect(listener).toHaveBeenCalledTimes(1)
    } finally {
      if (origDescriptor) {
        Object.defineProperty(document, 'visibilityState', origDescriptor)
      } else {
        delete document.visibilityState
      }
    }

    // Explicit unsubscribe still performs full teardown
    channel.unsubscribe()
    expect(channel.listeners).toHaveLength(0)
    expect(client.channels.has('test-channel')).toBe(false)
  })
})
