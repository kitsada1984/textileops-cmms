// functions/api/line-quota.test.js
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as authModule from './_auth.js'
import { ALLOWED_ORIGINS } from './_auth.js'
import {
  computeLineQuotaStats,
  buildQuotaAlertFlexMessage,
  onRequestGet,
  onRequestPost,
  onRequestOptions,
} from './line-quota.js'

describe('LINE Quota Stats Computation', () => {
  it('computes stats correctly for limited free tier (500 messages)', () => {
    const quota = { type: 'limited', value: 500 }
    const consumption = { totalUsage: 125 }
    const bot = { displayName: 'Gemma Bot', basicId: '@gemma_cmms', pictureUrl: 'https://example.com/bot.png' }

    const stats = computeLineQuotaStats(quota, consumption, bot)
    expect(stats.ok).toBe(true)
    expect(stats.is_unlimited).toBe(false)
    expect(stats.limit).toBe(500)
    expect(stats.used).toBe(125)
    expect(stats.remaining).toBe(375)
    expect(stats.percent).toBe(25.0)
    expect(stats.level).toBe('normal')
    expect(stats.bot_info.display_name).toBe('Gemma Bot')
    expect(stats.bot_info.basic_id).toBe('@gemma_cmms')
  })

  it('detects warning level with default 15% threshold', () => {
    const quota = { type: 'limited', value: 500 }
    const consumption = { totalUsage: 430 } // 86% used, 70 remaining (14% remaining <= 15%)

    const stats = computeLineQuotaStats(quota, consumption, null, { warningThreshold: 15 })
    expect(stats.remaining).toBe(70)
    expect(stats.percent).toBe(86.0)
    expect(stats.remaining_percent).toBe(14.0)
    expect(stats.warning_threshold).toBe(15)
    expect(stats.is_low_quota).toBe(true)
    expect(stats.level).toBe('warning')
  })

  it('respects custom 10% threshold', () => {
    const quota = { type: 'limited', value: 300 }
    // 88% used -> 12% remaining. With 10% threshold, it is not low quota yet
    const consumption = { totalUsage: 264 }
    const stats = computeLineQuotaStats(quota, consumption, null, { warningThreshold: 10 })
    expect(stats.remaining).toBe(36)
    expect(stats.remaining_percent).toBe(12.0)
    expect(stats.is_low_quota).toBe(false)

    // With 15% threshold, 12% remaining IS low quota
    const stats15 = computeLineQuotaStats(quota, consumption, null, { warningThreshold: 15 })
    expect(stats15.is_low_quota).toBe(true)
  })

  it('detects critical level (>= 95% or remaining <= 15)', () => {
    const quota = { type: 'limited', value: 500 }
    const consumption = { totalUsage: 485 } // 97%

    const stats = computeLineQuotaStats(quota, consumption)
    expect(stats.remaining).toBe(15)
    expect(stats.percent).toBe(97.0)
    expect(stats.level).toBe('critical')
    expect(stats.is_low_quota).toBe(true)
    expect(stats.warning_title).toContain('วิกฤต')
  })

  it('handles unlimited plan (type: none)', () => {
    const quota = { type: 'none' }
    const consumption = { totalUsage: 12500 }

    const stats = computeLineQuotaStats(quota, consumption)
    expect(stats.is_unlimited).toBe(true)
    expect(stats.limit).toBeNull()
    expect(stats.remaining).toBeNull()
    expect(stats.used).toBe(12500)
    expect(stats.level).toBe('normal')
  })
})

describe('LINE Quota Flex Message Builder', () => {
  it('builds test alert Flex message with correct test title', () => {
    const stats = {
      level: 'warning',
      limit: 300,
      used: 260,
      remaining: 40,
      percent: 86.7,
      remaining_percent: 13.3,
      warning_threshold: 15,
    }

    const flex = buildQuotaAlertFlexMessage({ stats, appBaseUrl: 'https://cmms.factory.com', isTest: true })
    expect(Array.isArray(flex)).toBe(true)
    expect(flex[0].type).toBe('flex')
    expect(flex[0].altText).toContain('ทดสอบระบบ')
    expect(flex[0].contents.footer.contents[0].action.uri).toBe('https://cmms.factory.com/settings')
  })

  it('builds critical alert with rose header', () => {
    const stats = {
      level: 'critical',
      limit: 300,
      used: 290,
      remaining: 10,
      percent: 96.7,
      remaining_percent: 3.3,
      warning_threshold: 15,
    }

    const flex = buildQuotaAlertFlexMessage({ stats, isTest: false })
    expect(flex[0].altText).toContain('วิกฤต')
    expect(flex[0].contents.header.backgroundColor).toBe('#e11d48')
  })
})

describe('LINE Quota API Endpoint (onRequestGet)', () => {
  let mockFetch
  beforeEach(() => {
    mockFetch = vi.fn()
    globalThis.fetch = mockFetch
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u1', role: 'admin' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('handles CORS options request', async () => {
    const res = await onRequestOptions()
    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ALLOWED_ORIGINS[0])
  })

  it('returns not_configured when no token is set in DB or env', async () => {
    const mockDb = {
      prepare: () => ({
        first: async () => null,
      }),
    }

    const res = await onRequestGet({ env: { DB: mockDb } })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(false)
    expect(json.not_configured).toBe(true)
    expect(json.error).toContain('ยังไม่ได้กำหนด Channel Access Token')
  })

  it('resolves token from D1 line_settings and fetches live quota data', async () => {
    const mockDb = {
      prepare: () => ({
        first: async () => ({
          value: JSON.stringify({
            channel_access_token: 'test-d1-token-12345',
            quota_warning_threshold: 20,
          }),
        }),
      }),
    }

    mockFetch.mockImplementation(async (url) => {
      if (url.includes('/quota/consumption')) {
        return { ok: true, status: 200, json: async () => ({ totalUsage: 80 }) }
      }
      if (url.includes('/quota')) {
        return { ok: true, status: 200, json: async () => ({ type: 'limited', value: 500 }) }
      }
      if (url.includes('/info')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ displayName: 'CMMS Line Bot', basicId: '@cmms_bot' }),
        }
      }
      return { ok: false, status: 404 }
    })

    const res = await onRequestGet({ env: { DB: mockDb } })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.limit).toBe(500)
    expect(json.used).toBe(80)
    expect(json.remaining).toBe(420)
    expect(json.percent).toBe(16.0)
    expect(json.warning_threshold).toBe(20)
    expect(json.bot_info.display_name).toBe('CMMS Line Bot')

    // Verify auth header passed to LINE API
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.line.me/v2/bot/message/quota',
      expect.objectContaining({
        headers: { Authorization: 'Bearer test-d1-token-12345' },
      })
    )
  })

  it('handles invalid or expired token with 401 error', async () => {
    const mockDb = {
      prepare: () => ({
        first: async () => ({
          value: JSON.stringify({
            channel_access_token: 'invalid-token',
          }),
        }),
      }),
    }

    mockFetch.mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => 'Unauthorized',
    })

    const res = await onRequestGet({ env: { DB: mockDb } })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(false)
    expect(json.invalid_token).toBe(true)
    expect(json.error).toContain('ไม่ถูกต้องหรือหมดอายุ')
  })
})

describe('LINE Quota API Endpoint (onRequestPost)', () => {
  let mockFetch
  beforeEach(() => {
    mockFetch = vi.fn()
    globalThis.fetch = mockFetch
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u1', role: 'admin' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sends test quota alert to supervisor personal LINE ID', async () => {
    const mockDb = {
      prepare: () => ({
        first: async () => ({
          value: JSON.stringify({
            channel_access_token: 'test-token',
            supervisors: [{ name: 'กฤษดา', user_id: 'U66f2b207af94e739c10a3cf937af2965' }],
            quota_warning_threshold: 15,
          }),
        }),
      }),
    }

    mockFetch.mockImplementation(async (url) => {
      if (url.includes('/quota/consumption')) {
        return { ok: true, status: 200, json: async () => ({ totalUsage: 250 }) }
      }
      if (url.includes('/quota')) {
        return { ok: true, status: 200, json: async () => ({ type: 'limited', value: 300 }) }
      }
      if (url.includes('/bot/message/push')) {
        return { ok: true, status: 200, text: async () => '{}' }
      }
      return { ok: false, status: 404 }
    })

    const req = new Request('http://localhost/api/line-quota', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'test_alert' }),
    })

    const res = await onRequestPost({ request: req, env: { DB: mockDb } })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.sent_to).toBe('U66f2b207af94e739c10a3cf937af2965')
    expect(json.is_test).toBe(true)

    // Verify push request was sent to supervisor with test title
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.line.me/v2/bot/message/push',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer test-token',
        }),
      })
    )
  })

  it('rejects unauthenticated and non-admin requests', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const unauthRes = await onRequestGet({
      request: new Request('http://localhost/api/line-quota'),
      env: { DB: {} },
    })
    expect(unauthRes.status).toBe(401)

    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce({ uid: 'u2', role: 'technician' })
    const nonAdminPost = await onRequestPost({
      request: new Request('http://localhost/api/line-quota', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok' },
        body: JSON.stringify({ action: 'test_alert' }),
      }),
      env: { DB: {} },
    })
    expect(nonAdminPost.status).toBe(403)
  })

  it('rejects stale admin JWT when live DB shows user was demoted or deactivated', async () => {
    const makeLiveDb = (userRow) => ({
      prepare: vi.fn((sql) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => (sql.includes('FROM users') ? userRow : null)),
        })),
        first: vi.fn(async () => null),
      })),
    })

    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce({ uid: 'u-demoted', role: 'admin' })
    const resGetDemoted = await onRequestGet({
      request: new Request('http://localhost/api/line-quota', { headers: { Authorization: 'Bearer tok' } }),
      env: { DB: makeLiveDb({ role: 'viewer', status: 'active' }) },
    })
    expect(resGetDemoted.status).toBe(403)

    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce({ uid: 'u-dead', role: 'admin' })
    const resPostInactive = await onRequestPost({
      request: new Request('http://localhost/api/line-quota', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok' },
        body: JSON.stringify({ action: 'test_alert' }),
      }),
      env: { DB: makeLiveDb({ role: 'admin', status: 'inactive' }) },
    })
    expect(resPostInactive.status).toBe(401)
  })

  it('OS-6: buildQuotaAlertFlexMessage filters legacy textileops-cmms.vercel.app URL back to Pages domain', () => {
    const flex = buildQuotaAlertFlexMessage({
      stats: { level: 'warning', limit: 300, used: 260, remaining: 40, percent: 86.7, remaining_percent: 13.3, warning_threshold: 15 },
      appBaseUrl: 'https://textileops-cmms.vercel.app',
    })
    expect(flex[0].contents.footer.contents[0].action.uri).toBe('https://textileops-cmms.pages.dev/settings')
  })
})
