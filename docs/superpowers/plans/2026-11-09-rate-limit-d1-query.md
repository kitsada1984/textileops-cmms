# Rate Limit for Anon Repair Insert Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Limit anonymous `repair_requests` inserts on `/api/d1/query` to 30 per 10 minutes per IP, and show a Thai cooldown message in the repair form.

**Architecture:** Add a D1-backed fixed-window limiter in `functions/api/d1/rateLimit.js`. `query.js` calls it only when the request is an anonymous `repair_requests` insert, before payload validation. The client exposes `status`/`retryAfter` from 429 responses, and `StepReport` disables submit while counting down.

**Tech Stack:** Cloudflare Pages Functions, D1, Vitest, React 18, Vite.

**Spec:** `docs/superpowers/specs/2026-11-09-rate-limit-d1-query-design.md`

## Global Constraints

- Only anonymous `repair_requests` insert is limited. No other table, action, authenticated request, or anonymous read is limited.
- Policy values are exactly `limit: 30`, `windowSeconds: 600`, `scope: 'public_repair_insert'`.
- Store only a SHA-256 hash of `salt:scope:ip`; never store the raw IP.
- The limiter runs before payload validation, so invalid anonymous payloads also consume the window.
- Limiter errors (missing table, D1 error, hash error) fail open: log `[rate-limit] ...` with `console.warn` and allow the insert.
- Blocked responses are `429` with `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `Access-Control-Expose-Headers`, and a Thai `error` message containing the wait seconds.
- Authenticated behavior, public reads, and the existing public-insert validation stay unchanged.
- No new binding or required secret. `RATE_LIMIT_SALT` may override the salt; otherwise use `AUTH_SECRET`; otherwise a fixed development fallback.
- This workspace has no `git`: skip every commit step.

## Review Focus

- `CF-Connecting-IP` missing, empty, or accompanied by a spoofed `X-Forwarded-For` must produce a stable key and never crash.
- The exact window rollover must reset the counter and never emit `Retry-After: 0` or a value above `600`.
- A missing `rate_limits` table or D1 error must not block a legitimate repair submission.
- A browser receiving `429` must be able to read `Retry-After`, disable submit for the full wait, then re-enable.
- An invalid anonymous payload sent when the window is full must return `429` (not `400`) and create no repair row.

---

### Task 1: D1 fixed-window limiter module

**Files:**
- Create: `functions/api/d1/rateLimit.js`
- Test: `functions/api/d1/rateLimit.test.js`

**Interfaces:**
- Produces:
  - `PUBLIC_REPAIR_INSERT_POLICY` — `{ scope: 'public_repair_insert', limit: 30, windowSeconds: 600 }`
  - `getClientIp(request) -> string`
  - `buildRateLimitKey({ env, scope, ip }) -> Promise<string>` — 64-char lowercase hex
  - `buildRateLimitResponse({ request, retryAfter, resetAt }) -> Response` — status 429
  - `enforcePublicRepairRateLimit({ context, request, env, db, now = Date.now() }) -> Promise<Response | null>` — `null` means allowed

- [x] **Step 1: Write the failing unit tests**

Create `functions/api/d1/rateLimit.test.js`:

```js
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
```

- [x] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run functions/api/d1/rateLimit.test.js`  
Expected: FAIL because `./rateLimit` does not exist.

- [x] **Step 3: Implement `functions/api/d1/rateLimit.js`**

Use `corsHeaders` from `../_auth.js`. Implement the following exports. Use parameterized SQL only.

```js
import { corsHeaders } from '../_auth.js'

export const PUBLIC_REPAIR_INSERT_POLICY = {
  scope: 'public_repair_insert',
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

export function buildRateLimitResponse({ request, retryAfter, resetAt }) {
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
      'X-RateLimit-Limit': String(PUBLIC_REPAIR_INSERT_POLICY.limit),
      'X-RateLimit-Remaining': '0',
      'X-RateLimit-Reset': String(resetAt),
      'Access-Control-Expose-Headers':
        'Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset',
    },
  })
}

export async function enforcePublicRepairRateLimit({ context, request, env, db, now = Date.now() }) {
  const { scope, limit, windowSeconds } = PUBLIC_REPAIR_INSERT_POLICY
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
      return buildRateLimitResponse({ request, retryAfter, resetAt })
    }

    const upserted = await db
      .prepare(
        `INSERT INTO rate_limits (rate_key, scope, window_start, count, updated_at)
         VALUES (?, ?, ?, 1, datetime('now'))
         ON CONFLICT(rate_key) DO UPDATE SET
           count = CASE
             WHEN rate_limits.window_start = excluded.window_start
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
      return buildRateLimitResponse({ request, retryAfter, resetAt })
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
```

- [x] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run functions/api/d1/rateLimit.test.js`  
Expected: PASS, 12 tests.

---

### Task 2: Migration and wire the limiter into `/api/d1/query`

**Files:**
- Create: `migrations/0010_rate_limits.sql`
- Modify: `functions/api/d1/query.js` — import and call the limiter inside the `!auth` gate
- Test: `functions/api/d1/query.test.js`

**Interfaces:**
- Consumes: `enforcePublicRepairRateLimit({ context, request, env, db })` from Task 1.
- Produces: no new exports; anonymous `repair_requests` inserts may return `429`.

- [x] **Step 1: Add the migration file**

Create `migrations/0010_rate_limits.sql`:

```sql
-- migrations/0010_rate_limits.sql
-- D1-backed fixed-window rate limiting for anonymous repair inserts.

CREATE TABLE IF NOT EXISTS rate_limits (
  rate_key TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_scope_window
  ON rate_limits(scope, window_start);
```

- [x] **Step 2: Extend the test DB mock for rate-limit state**

In `functions/api/d1/query.test.js`, extend `mockRepairInsertDb` so it tracks counters per hashed key. Keep the existing return shape `{ DB, calls }` and add `counters`.

Replace the helper body with:

```js
  const mockRepairInsertDb = ({ latestRequestNo = null } = {}) => {
    const calls = []
    const counters = new Map()
    const DB = {
      prepare: (sql) => {
        const call = { sql, args: [] }
        calls.push(call)
        const stmt = {
          bind: (...args) => {
            call.args = args
            return stmt
          },
          first: () => {
            if (sql.includes('SELECT request_no')) {
              return Promise.resolve(latestRequestNo ? { request_no: latestRequestNo } : null)
            }
            if (sql.startsWith('SELECT count, window_start FROM rate_limits')) {
              return Promise.resolve(counters.get(call.args[0]) || null)
            }
            if (sql.startsWith('INSERT INTO rate_limits')) {
              const [key, , windowStart] = call.args
              const current = counters.get(key)
              const count = current && current.window_start === windowStart ? current.count + 1 : 1
              const row = { count, window_start: windowStart }
              counters.set(key, row)
              return Promise.resolve(row)
            }
            if (sql.startsWith('INSERT INTO "repair_requests"')) {
              const cols = (sql.match(/INSERT INTO "repair_requests" \(([^)]+)\) VALUES/) || [])[1]
              if (!cols) return Promise.resolve(null)
              const row = {}
              cols
                .split(',')
                .map((c) => c.trim().replace(/^"|"$/g, ''))
                .forEach((col, i) => {
                  row[col] = call.args[i]
                })
              return Promise.resolve(row)
            }
            return Promise.resolve(null)
          },
          all: () => Promise.resolve({ results: [] }),
          run: () => Promise.resolve({}),
        }
        return stmt
      },
    }
    return { DB, calls, counters }
  }
```

Extend `anonRepairInsert` to accept an optional IP:

```js
  const anonRepairInsert = (data, ip = null) =>
    new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(ip ? { 'CF-Connecting-IP': ip } : {}),
      },
      body: JSON.stringify({ table: 'repair_requests', action: 'insert', data }),
    })
```

Add a generic helper for non-repair anon inserts:

```js
  const anonInsert = (table, data) =>
    new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table, action: 'insert', data }),
    })
```

- [x] **Step 3: Add the failing integration tests**

Add these tests near the existing public-repair tests:

```js
  it('blocks the 31st anon repair insert from the same IP with 429', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue(null)
    const { DB, calls } = mockRepairInsertDb({ latestRequestNo: `${bangkokPrefix()}0000` })
    const responses = []
    for (let i = 0; i < 31; i++) {
      responses.push(
        await onRequestPost({
          request: anonRepairInsert(validEasyRepair, '203.0.113.9'),
          env: { DB, AUTH_SECRET: 'test-secret' },
        })
      )
    }

    expect(responses.slice(0, 30).every((r) => r.status === 200)).toBe(true)
    const blocked = responses[30]
    expect(blocked.status).toBe(429)
    const body = await blocked.json()
    expect(body.retry_after).toBeGreaterThan(0)
    expect(body.error).toMatch(/ถี่เกินไป/)
    expect(blocked.headers.get('Retry-After')).toBe(String(body.retry_after))
    expect(blocked.headers.get('Access-Control-Expose-Headers')).toContain('Retry-After')
    const repairInserts = calls.filter((c) => c.sql.startsWith('INSERT INTO "repair_requests"'))
    expect(repairInserts).toHaveLength(30)
  })

  it('does not share a window across different IPs', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue(null)
    const { DB } = mockRepairInsertDb({ latestRequestNo: `${bangkokPrefix()}0000` })
    for (let i = 0; i < 30; i++) {
      await onRequestPost({
        request: anonRepairInsert(validEasyRepair, '203.0.113.9'),
        env: { DB, AUTH_SECRET: 'test-secret' },
      })
    }
    const otherIp = await onRequestPost({
      request: anonRepairInsert(validEasyRepair, '203.0.113.10'),
      env: { DB, AUTH_SECRET: 'test-secret' },
    })
    expect(otherIp.status).toBe(200)
  })

  it('does not rate limit authenticated repair inserts', async () => {
    const { DB, calls } = mockRepairInsertDb({ latestRequestNo: `${bangkokPrefix()}0000` })
    const response = await onRequestPost({
      request: anonRepairInsert(validEasyRepair, '203.0.113.9'),
      env: { DB, AUTH_SECRET: 'test-secret' },
    })
    expect(response.status).toBe(200)
    expect(calls.every((c) => !c.sql.includes('rate_limits'))).toBe(true)
  })

  it('does not rate limit anonymous public reads', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const { seen, DB } = mockSelectDb([{ id: 'c1', Serial_NOW: '81797' }])
    const response = await onRequestPost({
      request: anonSelect({ table: 'cylinders', filters: [{ column: 'Serial_NOW', op: 'eq', value: '81797' }] }),
      env: { DB },
    })
    expect(response.status).toBe(200)
    expect(seen.sql).not.toContain('rate_limits')
  })

  it('does not rate limit anon inserts into other tables (still 401)', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValueOnce(null)
    const { DB, calls } = mockRepairInsertDb()
    const response = await onRequestPost({
      request: anonInsert('machines', { Mc: 'MC-01' }),
      env: { DB },
    })
    expect(response.status).toBe(401)
    expect(calls).toHaveLength(0)
  })

  it('counts invalid anon payloads before validation', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue(null)
    const { DB } = mockRepairInsertDb({ latestRequestNo: `${bangkokPrefix()}0000` })
    for (let i = 0; i < 30; i++) {
      await onRequestPost({
        request: anonRepairInsert(validEasyRepair, '203.0.113.9'),
        env: { DB, AUTH_SECRET: 'test-secret' },
      })
    }
    const invalid = await onRequestPost({
      request: anonRepairInsert({ ...validEasyRepair, problem_description: '' }, '203.0.113.9'),
      env: { DB, AUTH_SECRET: 'test-secret' },
    })
    expect(invalid.status).toBe(429)
    expect((await invalid.json()).error).toMatch(/ถี่เกินไป/)
  })

  it('fails open when the rate-limit query throws', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue(null)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const prefix = bangkokPrefix()
    const { DB: inner } = mockRepairInsertDb({ latestRequestNo: `${prefix}0001` })
    const DB = {
      prepare: (sql) => {
        if (sql.includes('rate_limits')) throw new Error('D1 unavailable')
        return inner.prepare(sql)
      },
      batch: inner.batch,
    }
    const response = await onRequestPost({
      request: anonRepairInsert(validEasyRepair, '203.0.113.9'),
      env: { DB, AUTH_SECRET: 'test-secret' },
    })
    expect(response.status).toBe(200)
    expect((await response.json()).data.request_no).toBe(`${prefix}0002`)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[rate-limit]'), expect.anything())
  })
```

- [x] **Step 4: Run the integration tests to verify they fail**

Run: `npx vitest run functions/api/d1/query.test.js`  
Expected: FAIL — the 31st request still returns `200`, and `rate_limits` is never queried.

- [x] **Step 5: Wire the limiter into `query.js`**

Add the import near the other `_auth.js` import:

```js
import { enforcePublicRepairRateLimit } from './rateLimit.js'
```

Inside `onRequestPost`, after the existing `!auth` gate computes `publicRepairInsert` and after the 401 return, add:

```js
    if (publicRepairInsert) {
      const limited = await enforcePublicRepairRateLimit({ context, request, env, db })
      if (limited) return limited
    }
```

The existing `if (publicRepairInsert) { validatePublicRepairInsert... }` block stays exactly as it is, after the limiter. Do not change `isPublicRepairInsertRequest`, the validation, `request_no`, audit, or realtime code.

- [x] **Step 6: Run the integration tests to verify they pass**

Run: `npx vitest run functions/api/d1/query.test.js`  
Expected: PASS, including all pre-existing tests.

---

### Task 3: Expose `status` and `retryAfter` in the D1 client

**Files:**
- Modify: `src/api/d1Client.js` — `parseErrorBody`
- Test: `src/api/d1Client.test.js`

**Interfaces:**
- Produces: every HTTP error result from `parseErrorBody` includes `error.status: number` and `error.retryAfter: number` (`0` when absent). `error.message` is unchanged.

- [x] **Step 1: Write the failing client tests**

Add to `src/api/d1Client.test.js` inside the first `describe`:

```js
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
```

- [x] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/api/d1Client.test.js`  
Expected: FAIL — `res.error.status` and `res.error.retryAfter` are `undefined`.

- [x] **Step 3: Implement the metadata in `parseErrorBody`**

Replace the function with:

```js
async function parseErrorBody(res) {
  let errMsg = `${res.status} ${res.statusText}`
  const headerRetry = Number(res.headers?.get?.('Retry-After')) || 0
  let retryAfter = headerRetry
  try {
    const errJson = await res.json()
    if (errJson?.error) errMsg = errJson.error
    retryAfter = Number(errJson?.retry_after ?? headerRetry) || 0
  } catch {}
  return { data: null, error: { message: errMsg, status: res.status, retryAfter } }
}
```

- [x] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/api/d1Client.test.js`  
Expected: PASS, including the pre-existing tests.

---

### Task 4: Repair form cooldown UI

**Files:**
- Modify: `src/features/repairflow/repairSteps.jsx` — `StepReport` state, effect, catch, prop
- Modify: `src/features/repairflow/stepReportProblem.jsx` — accept `cooldown`, disable button, countdown label
- Test: `src/features/repairflow/stepReport.test.jsx`

**Interfaces:**
- Consumes: `createRepairRequest` rejection object `{ message, status, retryAfter }` from Task 3.
- Produces: `StepReportProblem` accepts `cooldown: number` (default `0`).

- [x] **Step 1: Add the failing UI test**

In `src/features/repairflow/stepReport.test.jsx`:

1. Change the Testing Library import to include `waitFor`:

```js
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
```

2. Add a partial mock for the repair module below the existing mocks:

```js
vi.mock('../../modules/repair', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, createRepairRequest: vi.fn() }
})

import { createRepairRequest } from '../../modules/repair'
```

3. Add the test:

```js
  it('shows a cooldown message and disables submit after a 429', async () => {
    createRepairRequest.mockRejectedValueOnce({
      message: 'ส่งคำขอถี่เกินไป กรุณารอ 1 วินาทีแล้วลองใหม่',
      status: 429,
      retryAfter: 1,
    })
    renderStep()
    await screen.findAllByText(/ระดับความเร่งด่วน/)

    fireEvent.change(screen.getByPlaceholderText(/อธิบายรายละเอียดอาการเสีย/), {
      target: { value: 'เข็มหัก' },
    })
    fireEvent.change(screen.getByPlaceholderText(/พิมพ์ชื่อ-นามสกุล หรือชื่อเล่นผู้แจ้ง/), {
      target: { value: 'ช่างทดสอบ' },
    })
    fireEvent.change(screen.getByPlaceholderText('พิมพ์ชื่อช่างผู้รับผิดชอบ...'), {
      target: { value: 'ช.หนึ่ง' },
    })
    fireEvent.click(screen.getByText('ยืนยันส่งใบแจ้งซ่อม'))

    expect(await screen.findByText(/ส่งคำขอถี่เกินไป/)).toBeInTheDocument()
    const disabledButton = screen.getByRole('button', { name: /รออีก 1 วินาที/ })
    expect(disabledButton).toBeDisabled()

    await waitFor(
      () => expect(screen.getByRole('button', { name: /ยืนยันส่งใบแจ้งซ่อม/ })).not.toBeDisabled(),
      { timeout: 3000 }
    )
  })
```

- [x] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/features/repairflow/stepReport.test.jsx`  
Expected: FAIL — the button text never changes and the button stays enabled.

- [x] **Step 3: Add cooldown state to `StepReport`**

In `src/features/repairflow/repairSteps.jsx`:

1. Add state next to `saving`/`error`:

```js
  const [cooldown, setCooldown] = useState(0)
```

2. Add the countdown effect after the existing effects:

```js
  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setTimeout(() => setCooldown((seconds) => Math.max(0, seconds - 1)), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])
```

3. Guard submit against re-entry during cooldown:

```js
    if (saving || cooldown > 0) return
```

4. In the `catch` block, set the cooldown before/after `setError`:

```js
    } catch (e) {
      setError(e.message)
      if (e.status === 429 && Number(e.retryAfter) > 0) {
        setCooldown(Number(e.retryAfter))
      }
    }
```

5. Pass the prop:

```jsx
<StepReportProblem ... cooldown={cooldown} />
```

- [x] **Step 4: Update `StepReportProblem`**

1. Add `cooldown = 0` to the props:

```js
export function StepReportProblem({ problem, setProblem, urgency, setUrgency, error, saving, submit, COMMON_ISSUES, inputStyle, cooldown = 0 }) {
```

2. Replace the submit button with:

```jsx
        <Btn
          onClick={submit}
          loading={saving}
          disabled={cooldown > 0}
          variant="primary"
          style={{ marginTop: 4, padding: '14px 20px', fontSize: 16 }}
        >
          {cooldown > 0 ? (
            `⏳ รออีก ${cooldown} วินาที`
          ) : (
            <>
              <ChevronRight size={18} /> ยืนยันส่งใบแจ้งซ่อม
            </>
          )}
        </Btn>
```

Keep the existing error box unchanged.

- [x] **Step 5: Run the test to verify it passes**

Run: `npx vitest run src/features/repairflow/stepReport.test.jsx`  
Expected: PASS, including all pre-existing characterization tests.

---

### Task 5: Full verification, migration, version bump, deploy, and smoke test

**Files:**
- Modify: `src/version.js` — `APP_VERSION = 'v1.3.290'`
- Modify: `package.json` — `"version": "1.3.290"`
- Modify: `public/sw.js` — `const CACHE_NAME = 'textileops-v1.3.290'`

**Interfaces:**
- Consumes: everything from Tasks 1–4.
- Produces: deployed `v1.3.290` with the migration applied.

- [x] **Step 1: Run the targeted suites**

```bash
npx vitest run functions/api/d1/rateLimit.test.js
npx vitest run functions/api/d1
npx vitest run src/api/d1Client.test.js src/features/repairflow/stepReport.test.jsx
```

Expected: all PASS. (Done: 74 passed.)

```bash
npx vitest run functions/api/d1/rateLimit.test.js
npx vitest run functions/api/d1
npx vitest run src/api/d1Client.test.js src/features/repairflow/stepReport.test.jsx
```

Expected: all PASS.

- [x] **Step 2: Run lint on every changed file**

```bash
npx eslint functions/api/d1/rateLimit.js functions/api/d1/rateLimit.test.js \
  functions/api/d1/query.js functions/api/d1/query.test.js \
  src/api/d1Client.js src/api/d1Client.test.js \
  src/features/repairflow/repairSteps.jsx \
  src/features/repairflow/stepReportProblem.jsx \
  src/features/repairflow/stepReport.test.jsx
```

Expected: 0 errors.

- [x] **Step 3: Run the full suite and build**

```bash
npm test -- --run
npm run build
```

Expected: all tests pass and the build exits 0.

- [x] **Step 4: Verify the Cloudflare account before any remote command**

```bash
npx wrangler whoami
```

Expected: `kitsada1984@gmail.com` and account ID `392e2aeb2648effccebd585e5c29611b`. Stop if it shows any other account.

- [x] **Step 5: Apply the migration to remote D1 and verify the table**

```bash
npx wrangler d1 execute textileops-db --remote --file=migrations/0010_rate_limits.sql
npx wrangler d1 execute textileops-db --remote \
  --command "SELECT name FROM sqlite_master WHERE type='table' AND name='rate_limits';"
```

Expected: the second command returns one row named `rate_limits`.

- [x] **Step 6: Bump the version in the three standard files**

Change exactly:

- `src/version.js`: `export const APP_VERSION = 'v1.3.290'`
- `package.json`: `"version": "1.3.290"`
- `public/sw.js`: `const CACHE_NAME = 'textileops-v1.3.290'`

- [x] **Step 7: Build and deploy**

```bash
npm run build
npx wrangler pages deploy dist --project-name textileops-cmms
```

Expected: deploy succeeds for the `kitsada1984@gmail.com` account.

- [x] **Step 8: Verify the live service worker version**

```bash
curl -s https://textileops-cmms.pages.dev/sw.js | head -1
```

Expected: contains `textileops-v1.3.290`.

- [x] **Step 9: Live smoke test — one anonymous insert**

```bash
curl -sS -o /tmp/opencode/rr-rate-limit-smoke.json -w '%{http_code}\n' \
  -X POST https://textileops-cmms.pages.dev/api/d1/query \
  -H 'Content-Type: application/json' \
  -d '{"table":"repair_requests","action":"insert","data":{"problem_description":"smoke test rate limit","reported_by":"smoke test","cylinder_serial":"SMOKE-RL-001","machine_mc":"SMOKE-RL","status":"PENDING"}}'
```

Expected: `200`, and `/tmp/opencode/rr-rate-limit-smoke.json` contains a server-generated `request_no`.

- [x] **Step 10: Verify the limiter row exists**

```bash
npx wrangler d1 execute textileops-db --remote \
  --command "SELECT rate_key, scope, window_start, count FROM rate_limits WHERE scope='public_repair_insert' ORDER BY updated_at DESC LIMIT 5;"
```

Expected: at least one row with `scope = public_repair_insert` and `count >= 1`.

- [x] **Step 11: Clean up the smoke data**

Use the `request_no` from Step 9 and the newest `rate_key` from Step 10:

```bash
npx wrangler d1 execute textileops-db --remote \
  --command "DELETE FROM repair_requests WHERE request_no='<REQUEST_NO>';"
npx wrangler d1 execute textileops-db --remote \
  --command "DELETE FROM rate_limits WHERE rate_key='<RATE_KEY>';"
```

Expected: both deletes succeed. Do not run a live 31-request flood test; it would consume the real client IP's window. The integration tests already prove the limit.

- [x] **Step 12: Record the result in the skill-router session log**

Update `.lattice/skill-router/session.md` with round 1 (`categories: [1, 2, 7]`, skills used, result, next). This workspace has no `git`; do not commit or push.

**Rollback note:** if the limiter causes unexpected blocking, redeploy the previous build (`v1.3.289`). The limiter fails open, so the `rate_limits` table can stay. Drop it only after reverting the code:

```bash
npx wrangler d1 execute textileops-db --remote --command "DROP TABLE IF EXISTS rate_limits;"
```
