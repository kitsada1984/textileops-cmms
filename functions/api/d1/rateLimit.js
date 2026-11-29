// D1-backed fixed-window rate limiting for anonymous repair inserts.
// The limiter fails open: a limiter outage must never block a repair report.
import { corsHeaders } from '../_auth.js'

export const PUBLIC_REPAIR_INSERT_POLICY = {
  scope: 'public_repair_insert',
  limit: 30,
  windowSeconds: 600,
}

export const PUBLIC_SPARE_INSERT_POLICY = {
  scope: 'public_spare_needle_insert',
  limit: 30,
  windowSeconds: 600,
}

const CLEANUP_MAX_AGE_SECONDS = 24 * 60 * 60

export function getClientIp(request) {
  const cfIp = request?.headers?.get?.('CF-Connecting-IP')
  if (cfIp && cfIp.trim()) return cfIp.trim()
  const forwarded = request?.headers?.get?.('X-Forwarded-For')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first
  }
  return 'unknown'
}

export async function buildRateLimitKey({ env, scope, ip }) {
  const salt = env?.RATE_LIMIT_SALT || env?.AUTH_SECRET || 'textileops-rate-limit'
  const input = new TextEncoder().encode(`${salt}:${scope}:${ip}`)
  const digest = await crypto.subtle.digest('SHA-256', input)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function buildRateLimitResponse({ request, retryAfter, resetAt, limit = PUBLIC_REPAIR_INSERT_POLICY.limit }) {
  const body = {
    data: null,
    error: `ส่งคำขอถี่เกินไป กรุณารอ ${retryAfter} วินาทีแล้วลองใหม่`,
    retry_after: retryAfter,
  }
  return new Response(JSON.stringify(body), {
    status: 429,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(request),
      'Retry-After': String(retryAfter),
      'X-RateLimit-Limit': String(limit),
      'X-RateLimit-Remaining': '0',
      'X-RateLimit-Reset': String(resetAt),
      'Access-Control-Expose-Headers':
        'Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset',
    },
  })
}

export async function enforcePublicRepairRateLimit({ context, request, env, db, now = Date.now(), policy = PUBLIC_REPAIR_INSERT_POLICY }) {
  const { scope, limit, windowSeconds } = policy
  try {
    const nowSec = Math.floor(now / 1000)
    const windowStart = Math.floor(nowSec / windowSeconds) * windowSeconds
    const retryAfter = Math.max(1, windowStart + windowSeconds - nowSec)
    const resetAt = windowStart + windowSeconds
    const ip = getClientIp(request)
    const rateKey = await buildRateLimitKey({ env, scope, ip })

    const row = await db
      .prepare('SELECT count, window_start FROM rate_limits WHERE rate_key = ?')
      .bind(rateKey)
      .first()

    if (row && Number(row.window_start) === windowStart && Number(row.count) >= limit) {
      return buildRateLimitResponse({ request, retryAfter, resetAt, limit })
    }

    const upserted = await db
      .prepare(
        `INSERT INTO rate_limits (rate_key, scope, window_start, count, updated_at)
         VALUES (?, ?, ?, 1, datetime('now'))
         ON CONFLICT(rate_key) DO UPDATE SET
           count = CASE WHEN rate_limits.window_start = excluded.window_start
             THEN rate_limits.count + 1
             ELSE 1
           END,
           window_start = excluded.window_start,
           updated_at = datetime('now')
         RETURNING count, window_start`
      )
      .bind(rateKey, scope, windowStart)
      .first()

    if (upserted && Number(upserted.count) > limit) {
      return buildRateLimitResponse({ request, retryAfter, resetAt, limit })
    }

    try {
      if (context?.waitUntil && Math.random() < 0.01) {
        context.waitUntil(
          db
            .prepare('DELETE FROM rate_limits WHERE window_start < ?')
            .bind(nowSec - CLEANUP_MAX_AGE_SECONDS)
            .run()
            .catch(() => {})
        )
      }
    } catch {}

    return null
  } catch (err) {
    console.warn('[rate-limit] failing open:', err?.message || err)
    return null
  }
}

export function enforcePublicSpareRateLimit(args) {
  return enforcePublicRepairRateLimit({ ...args, policy: PUBLIC_SPARE_INSERT_POLICY })
}
