import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  PUBLIC_REPAIR_INSERT_POLICY,
  getClientIp,
  buildRateLimitKey,
  buildRateLimitResponse,
  enforcePublicRepairRateLimit,
} from './rateLimit'

const NOW = Date.parse('2026-11-09T00:10:00Z')
const NOW_SEC = Math.floor(NOW / 1000)
const WINDOW_START = Math.floor(NOW_SEC / 600) * 600

function makeDb({ selectRow = null, upsertRow = null, throwOnRateLimit = false } = {}) {
  const calls = []
  const db = {
    prepare(sql) {
      if (throwOnRateLimit && sql.includes('rate_limits')) throw new Error('D1 unavailable')
      const call = { sql, args: [] }
      calls.push(call)
      const stmt = {
        bind(...args) {
          call.args = args
          return stmt
        },
        first: async () => {
          if (sql.startsWith('SELECT count, window_start FROM rate_limits')) return selectRow
          if (sql.startsWith('INSERT INTO rate_limits')) return upsertRow
          return null
        },
        run: async () => ({}),
      }
      return stmt
    },
  }
  return { db, calls }
}

function makeRequest(headers = {}) {
  return new Request('https://test/api/d1/query', { method: 'POST', headers })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('getClientIp', () => {
  it('prefers CF-Connecting-IP over X-Forwarded-For', () => {
    const request = makeRequest({
      'CF-Connecting-IP': '203.0.113.9',
      'X-Forwarded-For': '198.51.100.1, 198.51.100.2',
    })
    expect(getClientIp(request)).toBe('203.0.113.9')
  })

  it('falls back to the first X-Forwarded-For value', () => {
    const request = makeRequest({ 'X-Forwarded-For': '198.51.100.1, 198.51.100.2' })
    expect(getClientIp(request)).toBe('198.51.100.1')
  })

  it('returns unknown when no IP header exists', () => {
    expect(getClientIp(makeRequest())).toBe('unknown')
  })
})

describe('buildRateLimitKey', () => {
  it('is deterministic, hex, and does not contain the raw IP', async () => {
    const env = { RATE_LIMIT_SALT: 'test-salt' }
    const first = await buildRateLimitKey({ env, scope: 'public_repair_insert', ip: '203.0.113.9' })
    const second = await buildRateLimitKey({ env, scope: 'public_repair_insert', ip: '203.0.113.9' })
    const otherIp = await buildRateLimitKey({ env, scope: 'public_repair_insert', ip: '203.0.113.10' })

    expect(first).toBe(second)
    expect(first).toMatch(/^[a-f0-9]{64}$/)
    expect(first).not.toContain('203.0.113.9')
    expect(otherIp).not.toBe(first)
  })

  it('falls back to AUTH_SECRET and then the development salt', async () => {
    const fromAuth = await buildRateLimitKey({
      env: { AUTH_SECRET: 'auth-secret' },
      scope: 'public_repair_insert',
      ip: '203.0.113.9',
    })
    const fromFallback = await buildRateLimitKey({
      env: {},
      scope: 'public_repair_insert',
      ip: '203.0.113.9',
    })
    expect(fromAuth).toMatch(/^[a-f0-9]{64}$/)
    expect(fromFallback).toMatch(/^[a-f0-9]{64}$/)
    expect(fromAuth).not.toBe(fromFallback)
  })
})

describe('buildRateLimitResponse', () => {
  it('returns 429 with Thai message, retry headers, and CORS', async () => {
    const response = buildRateLimitResponse({
      request: makeRequest(),
      retryAfter: 42,
      resetAt: 1762700042,
    })

    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('42')
    expect(response.headers.get('X-RateLimit-Limit')).toBe('30')
    expect(response.headers.get('X-RateLimit-Remaining')).toBe('0')
    expect(response.headers.get('X-RateLimit-Reset')).toBe('1762700042')
    expect(response.headers.get('Access-Control-Expose-Headers')).toContain('Retry-After')
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeTruthy()

    const body = await response.json()
    expect(body.retry_after).toBe(42)
    expect(body.error).toMatch(/ถี่เกินไป/)
    expect(body.error).toContain('42')
  })
})

describe('enforcePublicRepairRateLimit', () => {
  it('allows the first request in a new window and records count 1', async () => {
    const { db, calls } = makeDb({ selectRow: null, upsertRow: { count: 1, window_start: WINDOW_START } })
    const result = await enforcePublicRepairRateLimit({
      context: {},
      request: makeRequest({ 'CF-Connecting-IP': '203.0.113.9' }),
      env: { AUTH_SECRET: 'test' },
      db,
      now: NOW,
    })

    expect(result).toBeNull()
    const upsert = calls.find((c) => c.sql.startsWith('INSERT INTO rate_limits'))
    expect(upsert).toBeTruthy()
    expect(upsert.args[1]).toBe('public_repair_insert')
    expect(upsert.args[2]).toBe(WINDOW_START)
  })

  it('blocks the 31st request without writing', async () => {
    const { db, calls } = makeDb({ selectRow: { count: 30, window_start: WINDOW_START } })
    const response = await enforcePublicRepairRateLimit({
      context: {},
      request: makeRequest({ 'CF-Connecting-IP': '203.0.113.9' }),
      env: { AUTH_SECRET: 'test' },
      db,
      now: NOW,
    })

    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('600')
    expect(calls.some((c) => c.sql.startsWith('INSERT INTO rate_limits'))).toBe(false)
  })

  it('blocks when the atomic upsert returns a count above the limit', async () => {
    const { db } = makeDb({
      selectRow: { count: 29, window_start: WINDOW_START },
      upsertRow: { count: 31, window_start: WINDOW_START },
    })
    const response = await enforcePublicRepairRateLimit({
      context: {},
      request: makeRequest({ 'CF-Connecting-IP': '203.0.113.9' }),
      env: { AUTH_SECRET: 'test' },
      db,
      now: NOW,
    })

    expect(response.status).toBe(429)
  })

  it('resets an expired window and allows the request', async () => {
    const { db, calls } = makeDb({
      selectRow: { count: 30, window_start: WINDOW_START - 600 },
      upsertRow: { count: 1, window_start: WINDOW_START },
    })
    const result = await enforcePublicRepairRateLimit({
      context: {},
      request: makeRequest({ 'CF-Connecting-IP': '203.0.113.9' }),
      env: { AUTH_SECRET: 'test' },
      db,
      now: NOW,
    })

    expect(result).toBeNull()
    const upsert = calls.find((c) => c.sql.startsWith('INSERT INTO rate_limits'))
    expect(upsert.args[2]).toBe(WINDOW_START)
    expect(upsert.sql).toContain('CASE WHEN rate_limits.window_start = excluded.window_start')
  })

  it('fails open when D1 throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { db } = makeDb({ throwOnRateLimit: true })
    const result = await enforcePublicRepairRateLimit({
      context: {},
      request: makeRequest({ 'CF-Connecting-IP': '203.0.113.9' }),
      env: { AUTH_SECRET: 'test' },
      db,
      now: NOW,
    })

    expect(result).toBeNull()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[rate-limit]'), expect.anything())
  })

  it('exposes the policy values', () => {
    expect(PUBLIC_REPAIR_INSERT_POLICY).toEqual({
      scope: 'public_repair_insert',
      limit: 30,
      windowSeconds: 600,
    })
  })
})
