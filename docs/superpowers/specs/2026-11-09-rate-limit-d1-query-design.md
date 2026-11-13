# Spec & Design: Rate Limiting for `/api/d1/query` (Anon Repair Insert)

- **Status:** draft — awaiting human approval
- **Date:** 2026-11-09
- **Scope:** `functions/api/d1/query.js` + repair form UI
- **Related:** `docs/superpowers/plans/2026-11-09-public-repair-insert.md`

## 1. Objective

Protect the public QR repair-submission path from spam and accidental retry loops by adding an in-code rate limiter for anonymous `repair_requests` inserts on `/api/d1/query`, and show a clear Thai cooldown message on the repair form.

Success means a single client/IP cannot create an unbounded number of repair requests, while normal QR submissions, authenticated users, and public scan reads continue to work unchanged.

## 2. Approved Decisions

| Decision | Choice |
|---|---|
| Approach | **A. D1-backed fixed window** |
| Scope | Only anonymous `repair_requests` insert |
| Threshold | **30 requests / 10 minutes / IP** |
| Schema change | Allowed: add `rate_limits` table |
| Authenticated requests | Not rate limited (trusted) |
| Anonymous reads | Not rate limited (avoid D1 write amplification) |
| Response | `429` + `Retry-After` + Thai message |
| UI | Show cooldown message and disable submit during wait |
| Limiter failure | Fail-open (log warning, allow submission) |

## 3. Findings That Shape the Design

- Cloudflare Pages Functions do **not** support the Workers Rate Limiting binding. The official Pages bindings list covers KV, Durable Objects, R2, D1, Queues, Hyperdrive, Analytics Engine, env, and secrets only.
- The project has a single D1 binding (`DB`) and no KV, Durable Object, or cache binding configured.
- There is no existing `rate_limits` table or rate-limit code in the repo.
- The only anonymous write currently allowed is `repair_requests` insert. That is the abuse vector this round targets.
- The client (`src/api/d1Client.js`) returns the server error message; the repair form already renders it. It does not yet parse `429`/`Retry-After`, so the UI cannot show a countdown or disable the button.

## 4. Goals, Non-Goals, Anti-Goals

### Goals
- Enforce a per-IP limit of 30 anonymous repair inserts per 10-minute window.
- Keep the limiter durable across Cloudflare isolates by storing counters in D1.
- Return a machine-readable `429` response with `Retry-After` and a Thai user message.
- Show the wait time on the repair form and prevent repeated clicks while cooling down.
- Keep all existing auth behavior and public-read behavior unchanged.

### Non-Goals
- Replacing Cloudflare WAF or bot management.
- Rate limiting authenticated users, public scan reads, or `spare_needle_requests`.
- Per-user quotas, CAPTCHA, or IP reputation.
- Migrating the project from Pages Functions to Workers.

### Anti-Goals
- Storing raw IP addresses in D1.
- Adding a D1 write to every public read.
- Blocking legitimate submissions because the limiter table is missing or D1 is temporarily unavailable.
- Changing the existing public-insert validation or approval rules.

## 5. Approaches Considered

### A. D1-backed fixed window (chosen)
- New `rate_limits` table; one row per hashed IP + scope.
- Atomic UPSERT with window reset.
- Durable across isolates and data centers.
- Cost: 1 read + 1 write per allowed anon insert; migration required.
- Fail-open if D1 errors.

### B. In-memory per isolate
- `Map` inside the Pages Function isolate.
- No schema, fastest, zero D1 cost.
- Not shared across isolates; an attacker can spread requests and bypass it.
- Suitable only as a best-effort first line.

### C. Cache API per-colo
- Store counters in `caches.default`.
- No schema; shared within a colo.
- Non-atomic increments, cache eviction, and no global consistency.
- More complex than B with only slightly better guarantees.

**Why A:** It is the only option that gives durable, shared counters with the existing bindings. The write volume is small because the limiter runs only for anonymous repair inserts.

## 6. Design

### 6.1 Architecture Seam

Add a deep module:

`functions/api/d1/rateLimit.js`

It owns:
- client IP extraction,
- key hashing,
- fixed-window counter logic,
- policy constants,
- 429 response construction.

`functions/api/d1/query.js` remains the HTTP orchestrator and calls the module only for anonymous `repair_requests` inserts. The module receives `db`, `request`, and `env` as inputs; it does not import domain or UI code. This keeps the infrastructure concern out of the already-large query handler and makes it unit-testable.

### 6.2 Data Model

New migration: `migrations/0010_rate_limits.sql`

```sql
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

- `rate_key` = SHA-256 hex of `${salt}:${scope}:${ip}`.
- `scope` = `public_repair_insert` (future scopes can be added without schema changes).
- `window_start` = Unix seconds at the start of the fixed window.
- `count` = requests seen in the current window.
- `updated_at` = UTC timestamp for cleanup/observability.

### 6.3 Key Derivation and Privacy

```js
getClientIp(request):
  CF-Connecting-IP -> trim
  else X-Forwarded-For -> first value, trim
  else 'unknown'
```

Production Cloudflare always sets `CF-Connecting-IP`; the fallback exists for local development and tests.

```js
buildRateLimitKey({ env, scope, ip }):
  salt = env.RATE_LIMIT_SALT || env.AUTH_SECRET || 'textileops-rate-limit'
  digest = SHA-256(`${salt}:${scope}:${ip}`)
  return hex(digest)
```

Raw IPs are never stored. The hash is one-way; the salt comes from an existing server secret. If hashing fails, the limiter fails open and logs a warning.

### 6.4 Fixed-Window Algorithm

```js
nowSec = Math.floor(now / 1000)
windowStart = Math.floor(nowSec / windowSeconds) * windowSeconds
retryAfter = Math.max(1, windowStart + windowSeconds - nowSec)
```

1. `SELECT count, window_start FROM rate_limits WHERE rate_key = ?`.
2. If the row is in the current window and `count >= limit`, return `{ allowed: false, retryAfter }` **without writing**.
3. Otherwise UPSERT:

```sql
INSERT INTO rate_limits (rate_key, scope, window_start, count, updated_at)
VALUES (?, ?, ?, 1, datetime('now'))
ON CONFLICT(rate_key) DO UPDATE SET
  count = CASE
    WHEN rate_limits.window_start = excluded.window_start
      THEN rate_limits.count + 1
    ELSE 1
  END,
  window_start = excluded.window_start,
  updated_at = datetime('now')
RETURNING count, window_start;
```

4. If the returned `count > limit` (concurrent race), return `429`; otherwise allow.
5. `remaining = max(0, limit - count)`.

Blocked requests perform only the read, so an attacker cannot force unlimited D1 writes after the limit is reached. A small race can allow a few requests over the limit; that is acceptable for this control.

**Cleanup:** with ~1% probability, call `context.waitUntil()` to delete rows whose `window_start` is older than 24 hours. If `waitUntil` is unavailable, skip cleanup. The table stays small because keys are per IP+scope.

**Fail-open:** if the SELECT/UPSERT throws (missing table, D1 outage), log `[rate-limit] ...` and return `{ allowed: true, degraded: true }`. A rate-limit outage must not stop repair reporting.

### 6.5 Policy

```js
export const PUBLIC_REPAIR_INSERT_POLICY = {
  scope: 'public_repair_insert',
  limit: 30,
  windowSeconds: 600,
}
```

Applied only when:
- `auth` is falsy, and
- `body.table === 'repair_requests'`, and
- `body.action === 'insert'`.

Not applied to:
- authenticated requests,
- public `cylinders`/`machines` reads,
- public technician roster reads,
- `spare_needle_requests`,
- any other table or action.

The limiter runs **before payload validation**, so invalid anon payloads cannot be used to bypass the counter. The tradeoff is that an attacker on a shared IP can consume the window with invalid payloads; the window is short (10 minutes) and the alternative is an easy bypass.

### 6.6 Wiring Order in `query.js`

```js
const auth = await verifyAuthToken(env, getBearerToken(request))

let publicRead = false
let publicTechRoster = false
let publicRepairInsert = false

if (!auth) {
  publicRead = isPublicSerialRead(body)
  publicTechRoster = !publicRead && isPublicAppConfigRead(body)
  publicRepairInsert = !publicRead && !publicTechRoster && isPublicRepairInsertRequest(body)

  if (publicRepairInsert) {
    const limited = await enforcePublicRepairRateLimit({ context, request, env, db })
    if (limited) return limited
  }

  if (!publicRead && !publicTechRoster && !publicRepairInsert) {
    return jr({ data: null, error: 'Unauthorized: missing or invalid token' }, 401)
  }
}
```

`enforcePublicRepairRateLimit` returns a `Response` when blocked, otherwise `null`. The existing validation, `request_no` generation, insert path, `canWriteTable` bypass, and audit fallback stay unchanged.

### 6.7 HTTP Contract

Blocked response:

```http
HTTP/1.1 429 Too Many Requests
Content-Type: application/json
Retry-After: 537
X-RateLimit-Limit: 30
X-RateLimit-Remaining: 0
X-RateLimit-Reset: 1762700000
Access-Control-Expose-Headers: Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset
```

```json
{
  "data": null,
  "error": "ส่งคำขอถี่เกินไป กรุณารอ 537 วินาทีแล้วลองใหม่",
  "retry_after": 537
}
```

The existing CORS allowlist is preserved. No new origin is allowed.

### 6.8 Client and UI

`src/api/d1Client.js` — extend `parseErrorBody`:

```js
return {
  data: null,
  error: {
    message: errMsg,
    status: res.status,
    retryAfter: retryAfterFromBodyOrHeader,
  },
}
```

`src/features/repairflow/repairSteps.jsx` — in `StepReport`:
- add `cooldown` state,
- on submit error with `status === 429` and `retryAfter > 0`, set the cooldown,
- decrement once per second with a `setTimeout` effect,
- pass `cooldown` to `StepReportProblem`.

`src/features/repairflow/stepReportProblem.jsx`:
- accept `cooldown`,
- disable the submit button while `cooldown > 0`,
- show `⏳ รออีก N วินาที` on the button and the server message in the existing error box.

The server message already contains the wait time, so the form remains understandable even if header parsing fails.

### 6.9 Failure Modes

| Failure | Behavior |
|---|---|
| `rate_limits` table missing | Fail-open; insert continues; warning logged |
| D1 read/write error | Fail-open; insert continues; warning logged |
| SHA-256/hash error | Fail-open; insert continues; warning logged |
| Concurrent requests | A few may exceed the limit; acceptable |
| Shared factory NAT | 30/10min applies to the shared IP; tune the constant if it blocks legitimate shifts |
| Attacker rotates IPs | Out of scope for in-code limiter; use Cloudflare WAF/custom domain later |

## 7. Files

### New
- `functions/api/d1/rateLimit.js`
- `functions/api/d1/rateLimit.test.js`
- `migrations/0010_rate_limits.sql`

### Modified
- `functions/api/d1/query.js` — call limiter for anon repair insert
- `functions/api/d1/query.test.js` — integration coverage for 429/bypass/fail-open
- `src/api/d1Client.js` — expose `status` and `retryAfter` on errors
- `src/features/repairflow/repairSteps.jsx` — cooldown state
- `src/features/repairflow/stepReportProblem.jsx` — disabled button + countdown
- `src/features/repairflow/stepReport.test.jsx` — UI regression test
- `src/version.js`, `package.json`, `public/sw.js` — version bump for deploy

## 8. Testing Strategy

Framework: Vitest. Tests live next to the code.

### Unit — `functions/api/d1/rateLimit.test.js`
- IP extraction: `CF-Connecting-IP` wins, `X-Forwarded-For` fallback, `unknown`.
- Key: deterministic, differs by IP/scope, does not contain the raw IP.
- Fixed window: first 30 allowed, 31st blocked with correct `retryAfter`.
- Window reset: new window starts at count 1.
- Fail-open on DB error.
- 429 response has `Retry-After`, rate-limit headers, and Thai message.

### Integration — `functions/api/d1/query.test.js`
- 30 anon repair inserts allowed; 31st returns 429 and does not insert.
- Different IP is unaffected.
- Authenticated repair insert skips the limiter (no `rate_limits` query).
- Anon public read does not touch `rate_limits`.
- Anon insert into another table still returns 401.
- Invalid anon repair payload counts toward the limit (limiter before validation).
- D1 limiter error fails open and the insert still succeeds.

### UI — `src/features/repairflow/stepReport.test.jsx`
- A 429 error object shows the Thai message.
- The submit button is disabled during the cooldown and re-enables after it expires.

### Commands
```bash
npx vitest run functions/api/d1/rateLimit.test.js
npx vitest run functions/api/d1
npx vitest run src/features/repairflow src/modules/repair
npx eslint functions/api/d1/query.js functions/api/d1/rateLimit.js \
  functions/api/d1/query.test.js functions/api/d1/rateLimit.test.js \
  src/api/d1Client.js src/features/repairflow/repairSteps.jsx \
  src/features/repairflow/stepReportProblem.jsx
npm test -- --run
npm run build
```

### Migration and live smoke
```bash
npx wrangler d1 execute textileops-db --remote --file=migrations/0010_rate_limits.sql
```
After deploy:
1. Send one valid anonymous repair insert → expect `200`.
2. Confirm a `rate_limits` row exists for `scope = 'public_repair_insert'`.
3. Delete the test repair row and the test rate-limit row.
4. Optionally send 31 invalid anon repair payloads from one IP → first 30 `400`, 31st `429`; verify no repair rows were created.

## 9. Code Style

- Functions: `camelCase`; constants: `UPPER_SNAKE_CASE`.
- User-facing messages: Thai; identifiers/comments: English.
- SQL: parameterized values only; identifiers are fixed strings from code, never user input.
- Keep `query.js` diff minimal: import one module and add one guarded call.
- No `console.log` in normal paths; use `console.warn` only for fail-open diagnostics.

## 10. Boundaries

- **Always:** write tests first; parameterize SQL; hash IPs; fail-open on limiter errors; keep existing auth and public-insert validation unchanged.
- **Ask first:** changing the 30/10min threshold, adding KV/DO bindings, adding a new secret, changing the public-insert allowlist.
- **Never:** store raw IPs, rate limit authenticated users without approval, weaken the auth gate, expose secrets, or bypass the existing `canWriteTable` checks for any other table.

## 11. Success Criteria

- 31st anonymous repair insert from the same IP within 10 minutes returns `429` with `Retry-After` and a Thai message.
- First 30 requests are not blocked by the limiter.
- A different IP is unaffected.
- Authenticated repair inserts and public reads behave exactly as before.
- Limiter failure does not block a legitimate insert.
- The repair form shows the wait message and disables submit during the cooldown.
- `npm test -- --run`, targeted Vitest suites, eslint, and `npm run build` pass.
- Migration is applied and the live smoke test passes.

## 12. Rollout and Rollback

1. Apply `migrations/0010_rate_limits.sql` to remote D1 (additive, no data change).
2. Bump version to `v1.3.290` in the three standard files.
3. Build and deploy with the authorized account.
4. Verify live `sw.js` and smoke test.
5. Monitor D1 writes and `[rate-limit]` warnings for the first day.

**Rollback:** deploy the previous version; the limiter is fail-open, so the new table can remain. If needed, `DROP TABLE rate_limits;` after reverting the code.

## 13. Open Questions

None blocking. The threshold is a constant and can be tuned after observing real traffic. A future round can add Cloudflare WAF on a custom domain for global edge protection.

## 14. Assumptions

- D1 supports `ON CONFLICT ... DO UPDATE ... RETURNING` (the existing insert path already uses `RETURNING`).
- Production requests include `CF-Connecting-IP`; local/tests may use `X-Forwarded-For`.
- `AUTH_SECRET` is configured in production and can be used as the hash salt; `RATE_LIMIT_SALT` can override it later.
- The migration is applied before or together with the deploy; fail-open covers the gap.
- This machine has no `git`; changes will not be committed/pushed here.
