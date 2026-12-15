# Cloudflare Quota Truthfulness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** หยุดการแจ้งเตือนโควต้า Cloudflare แบบ false alarm และทำให้หน้า quota แสดงเฉพาะยอดใช้จริงที่ตรวจสอบได้ โดยไม่แตะ business logic หรือ realtime/polling เดิม

**Architecture:** แยก pure metrics helpers ออกจาก HTTP shell ของ `/api/d1/quota`; shell ทำหน้าที่ resolve config → validate token → ดึง analytics จริง (cache 5 นาที) → สร้าง snapshot; เมื่อไม่มี telemetry ให้คืนสถานะ `unavailable` พร้อม metric เป็น `null` และ `has_warning:false` เสมอ ฝั่ง UI แสดง 3 สถานะซื่อสัตย์ (unavailable / live-normal / live-warning) และปฏิเสธ OAuth token

**Tech Stack:** React, Cloudflare Pages Functions (D1), Vitest, wrangler

**Spec:** แผนนี้คือ spec (ไม่มี design doc แยก) — อ้างอิงหลักฐานการวินิจฉัยด้านล่าง

## Diagnosis Evidence (อ่านก่อนลงมือ)

- `wrangler d1 insights textileops-db --time-period 1d`: top queries รวม ~64,000 rows read/วัน (มากสุด `SELECT * FROM appconfigs` 24,648) เทียบลิมิต 5,000,000 ≈ 1.3% → **D1 ไม่ได้เกินโควต้า**
- token ใน `appconfigs` (`cfg_cloudflare_api_token`) ขึ้นต้น `cfoat_` (OAuth token ของ wrangler) และ `GET /user/tokens/verify` ตอบ `Invalid API Token`
- `wrangler.toml` ไม่มี `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_DATABASE_ID`; `quota.js` fallback ตั้ง `has_warning: !hasCloudflareIds` และสร้างตัวเลขสมมติ (`changeLogCount * 10`) → หน้าแดงแม้ใช้ 0%
- `src/api/d1Client.js` มี hidden-tab pause (`_visibilityHandler`) และ SSE เป็น primary อยู่แล้ว → **ไม่ต้องแก้ polling**
- Account ID (จาก `wrangler whoami`): `392e2aeb2648effccebd585e5c29611b`
- Database ID (จาก `wrangler.toml` D1 binding): `b54a2924-8238-408b-ab82-b329dcc6e16d`
- ⚠️ ความปลอดภัย: OAuth token ที่ตรวจพบถูกแสดงใน log เซสชันก่อนหน้า → ผู้ใช้ต้อง revoke/rotate ที่ Cloudflare > My Profile > API Tokens/Sessions ก่อนเริ่ม Task 4

## Global Constraints

- Preserve existing business logic 100% (AGENTS.md): ห้ามแก้ stock/workorder/purchasing/realtime/SSE/polling cadence
- `npm run lint` = 0 errors; `npm test` = 100% pass; `npm run build` = clean ก่อน deploy (AGENTS.md gate)
- Release protocol: `node scripts/bump-version.mjs` → commit → `npm run pages:deploy` → verify live SW `textileops-vX`
- ห้าม commit `.agents/skills/grill-with-docs/SKILL.md`
- ห้ามพิมพ์/commit secret; redact token ทุกครั้งที่แสดง output
- Free plan limits (ค่าตรงตัว): rows_read 5,000,000/วัน; rows_written 100,000/วัน; storage 5,368,709,120 bytes (5 GB); functions_requests 100,000/วัน
- Warning thresholds (คงเดิม): `percent >= 85` → critical; `>= 70` → warning; อื่น ๆ normal
- UI copy ภาษาไทยคงเดิม; ชื่อไฟล์/ฟังก์ชัน/คำสั่งภาษาอังกฤษ
- Admin-only access ของ `/api/d1/quota` คงเดิม (GET/POST)

## Review Focus

1. Invalid/expired/OAuth token ต้องไม่สร้างแถบแดงหรือตัวเลข 0 สมมติ → Task 2 (API) + Task 3 (UI)
2. Missing account/database IDs ต้องเป็น neutral "not configured" ไม่ใช่ warning → Task 2 + Task 3
3. Live telemetry ที่ metric ปกติต้องไม่ warn; warning ต้องระบุชื่อ metric ที่เกินจริง → Task 3
4. POST save token ต้องปฏิเสธ `cfoat_` ด้วยข้อความ actionable และไม่เขียน DB → Task 2
5. Cache ต้องไม่ค้างข้ามการเปลี่ยน token/config (POST reset + TTL) → Task 2
6. Storage ที่ดึงไม่ได้ต้องเป็น `unknown` ไม่ใช่ 0 สมมติ → Task 1 + Task 2

---

### Task 1: Pure quota metrics module

**Files:**
- Create: `functions/api/d1/quotaMetrics.js`
- Create: `functions/api/d1/quotaMetrics.test.js`
- Modify: `functions/api/d1/quota.js` (ลบ `computeQuotaItem`/`QUOTA_LIMITS` เดิม → import จาก module ใหม่; Task 2 จะเขียน shell ต่อ)

**Interfaces:**
- Produces:
  - `QUOTA_LIMITS` = `{ rows_read_daily: 5000000, rows_written_daily: 100000, storage_bytes: 5368709120, functions_requests_daily: 100000 }`
  - `computeQuotaItem(current, limit, unit='รายการ')` → `{ current, limit, percent, level, unit }` (พฤติกรรมเดิม: `Math.max(0, Number(current)||0)`, percent 2 ทศนิยม, level normal/warning/critical)
  - `resolveTelemetryConfig(env)` → `{ accountId, databaseId, hasIds }` (fallback `'not-configured'`; `hasIds` = ทั้งสองไม่ใช่ `'not-configured'`)
  - `isOAuthToken(token)` → boolean (`String(token).trim().startsWith('cfoat_')`)
  - `buildQuotaSnapshot({ rowsRead, rowsWritten, storageBytes, functionsRequests, readQueries, writeQueries, numTables })` → `{ quotas, activity_24h, has_warning, warning_metrics }`
  - `buildUnavailableQuotas()` → `{ quotas, activity_24h, has_warning:false, warning_metrics:[] }` (ทุก metric `current:null, percent:null, level:'unknown', readable_current:'—'`)
  - `TELEMETRY_CACHE_TTL_MS = 300000`
- Consumes: ไม่มี (pure module)

- [ ] **Step 1: Write failing tests for `buildQuotaSnapshot` and unavailable state**

Create `functions/api/d1/quotaMetrics.test.js`:

```js
import { describe, it, expect } from 'vitest'
import {
  QUOTA_LIMITS, computeQuotaItem, resolveTelemetryConfig, isOAuthToken,
  buildQuotaSnapshot, buildUnavailableQuotas,
} from './quotaMetrics'

describe('quotaMetrics', () => {
  it('keeps existing percent/level thresholds', () => {
    expect(computeQuotaItem(75000, 100000).level).toBe('warning')
    expect(computeQuotaItem(85000, 100000).level).toBe('critical')
    expect(computeQuotaItem(1000, 100000).percent).toBe(1)
  })

  it('builds a live snapshot and names only the metrics that warn', () => {
    const snap = buildQuotaSnapshot({
      rowsRead: 4431650, rowsWritten: 685, storageBytes: 2351104,
      functionsRequests: 4937, readQueries: 49919, writeQueries: 111, numTables: 19,
    })
    expect(snap.quotas.rows_read.percent).toBe(88.63)
    expect(snap.quotas.rows_read.level).toBe('critical')
    expect(snap.quotas.rows_read.readable_current).toBe('4.43M')
    expect(snap.has_warning).toBe(true)
    expect(snap.warning_metrics).toEqual(['rows_read'])
    expect(snap.activity_24h.total_queries).toBe(50030)
  })

  it('does not warn when every real metric is normal', () => {
    const snap = buildQuotaSnapshot({
      rowsRead: 64000, rowsWritten: 20, storageBytes: 2351104,
      functionsRequests: 100, readQueries: 10, writeQueries: 1, numTables: 19,
    })
    expect(snap.has_warning).toBe(false)
    expect(snap.warning_metrics).toEqual([])
  })

  it('marks storage unknown (not zero) when storageBytes is null', () => {
    const snap = buildQuotaSnapshot({
      rowsRead: 10, rowsWritten: 1, storageBytes: null,
      functionsRequests: 1, readQueries: 1, writeQueries: 0, numTables: 19,
    })
    expect(snap.quotas.storage.current).toBeNull()
    expect(snap.quotas.storage.level).toBe('unknown')
    expect(snap.quotas.storage.readable_current).toBe('—')
    expect(snap.has_warning).toBe(false)
  })

  it('unavailable quotas never warn and carry null metrics', () => {
    const u = buildUnavailableQuotas()
    expect(u.has_warning).toBe(false)
    expect(u.warning_metrics).toEqual([])
    expect(u.quotas.rows_read.current).toBeNull()
    expect(u.quotas.rows_read.level).toBe('unknown')
    expect(u.quotas.rows_read.limit).toBe(QUOTA_LIMITS.rows_read_daily)
  })

  it('resolves config and detects OAuth tokens', () => {
    expect(resolveTelemetryConfig({}).hasIds).toBe(false)
    expect(resolveTelemetryConfig({
      CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_DATABASE_ID: 'd',
    }).hasIds).toBe(true)
    expect(isOAuthToken('cfoat_abc')).toBe(true)
    expect(isOAuthToken('cf_api_token')).toBe(false)
    expect(isOAuthToken('')).toBe(false)
  })
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run functions/api/d1/quotaMetrics.test.js`
Expected: FAIL — `Cannot find module './quotaMetrics'`

- [ ] **Step 3: Implement `functions/api/d1/quotaMetrics.js`**

ย้าย `QUOTA_LIMITS` และ `computeQuotaItem` จาก `quota.js` มาไว้ที่นี่ (พฤติกรรมเดิมทุกประการ) แล้วเพิ่ม:

```js
export const TELEMETRY_CACHE_TTL_MS = 300000
const OAUTH_TOKEN_PREFIX = 'cfoat_'
const METRIC_LABELS = {
  rows_read: 'การอ่านแถวข้อมูล D1 (Rows Read)',
  rows_written: 'การเขียนแถวข้อมูล D1 (Rows Written)',
  storage: 'พื้นที่จัดเก็บฐานข้อมูล (Storage)',
  functions_requests: 'การเรียกใช้ Pages Functions (Requests)',
}

export function resolveTelemetryConfig(env) { /* accountId/databaseId จาก env, fallback 'not-configured', hasIds */ }
export function isOAuthToken(token) { /* startsWith OAUTH_TOKEN_PREFIX */ }
export function buildQuotaSnapshot(metrics) { /* computeQuotaItem ต่อ metric + readable format + warning_metrics */ }
export function buildUnavailableQuotas() { /* null metrics, level 'unknown', readable '—', has_warning false */ }
```

Readable formats (คงเดิม): rows_read `${(n/1e6).toFixed(2)}M` / limit `'5.00M'`; rows_written `n.toLocaleString()` / `'100,000'`; storage `${(bytes/1048576).toFixed(2)} MB` / `'5.00 GB'`; functions `n.toLocaleString()` / `'100,000'`. `warning_metrics` = keys ที่ level warning/critical เรียงตาม `[rows_read, rows_written, storage, functions_requests]`. metric ที่ `current === null` → level `'unknown'`, ไม่ร่วม warning.

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run functions/api/d1/quotaMetrics.test.js`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add functions/api/d1/quotaMetrics.js functions/api/d1/quotaMetrics.test.js
git commit -m "feat(quota): extract pure quota metrics helpers with honest unavailable state"
```

---

### Task 2: Truthful quota API orchestration

**Files:**
- Modify: `functions/api/d1/quota.js`
- Modify: `functions/api/d1/quota.test.js`

**Interfaces:**
- Consumes: Task 1 exports (`buildQuotaSnapshot`, `buildUnavailableQuotas`, `resolveTelemetryConfig`, `isOAuthToken`, `TELEMETRY_CACHE_TTL_MS`, `QUOTA_LIMITS`, `computeQuotaItem`)
- Produces: `GET /api/d1/quota` response contract:
  - `{ ok:true, plan, reset_schedule, last_updated, source, telemetry_state, needs_token, has_warning, warning_metrics, message, quotas, activity_24h }`
  - `source`: `'cloudflare_api'` | `'unavailable'`
  - `telemetry_state`: `'live'` | `'not_configured'` | `'token_missing'` | `'token_invalid'` | `'api_error'`
  - `resetTelemetryCache()` exported (ใช้โดย POST และ tests)
- `POST /api/d1/quota`: ปฏิเสธ empty + `isOAuthToken` + token ที่ verify ไม่ผ่าน (400, ไม่เขียน DB); บันทึกเมื่อ valid + `resetTelemetryCache()`

- [ ] **Step 1: Rewrite failing API tests**

Replace the fallback test in `functions/api/d1/quota.test.js` and add new cases (import helpers from `./quotaMetrics`; import `resetTelemetryCache` from `./quota`):

```js
it('returns honest unavailable state when IDs are missing (no fabricated warning)', async () => {
  const res = await onRequestGet({ env: { DB: mockDb, CLOUDFLARE_API_TOKEN: 'cf_valid' } })
  const data = await res.json()
  expect(data.source).toBe('unavailable')
  expect(data.telemetry_state).toBe('not_configured')
  expect(data.has_warning).toBe(false)
  expect(data.quotas.rows_read.current).toBeNull()
  expect(data.quotas.rows_read.percent).toBeNull()
})

it('returns token_missing without warning when no token exists', async () => {
  const res = await onRequestGet({ env: { DB: mockDbNoToken, CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_DATABASE_ID: 'd' } })
  const data = await res.json()
  expect(data.telemetry_state).toBe('token_missing')
  expect(data.needs_token).toBe(true)
  expect(data.has_warning).toBe(false)
})

it('rejects OAuth tokens as token_invalid without calling analytics', async () => {
  global.fetch = vi.fn()
  const res = await onRequestGet({ env: { DB: mockDbToken('cfoat_x'), CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_DATABASE_ID: 'd' } })
  const data = await res.json()
  expect(data.telemetry_state).toBe('token_invalid')
  expect(data.has_warning).toBe(false)
  expect(global.fetch).not.toHaveBeenCalled()
})

it('marks token_invalid when Cloudflare verify fails', async () => {
  global.fetch = vi.fn().mockResolvedValue({ json: () => Promise.resolve({ success: false, errors: [{ code: 1000, message: 'Invalid API Token' }] }) })
  const res = await onRequestGet({ env: { DB: mockDbNoToken, CLOUDFLARE_API_TOKEN: 'cf_bad', CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_DATABASE_ID: 'd' } })
  const data = await res.json()
  expect(data.telemetry_state).toBe('token_invalid')
  expect(data.has_warning).toBe(false)
})

it('caches live telemetry for the TTL and resets on demand', async () => {
  // liveEnv = { DB: mockDbNoToken, CLOUDFLARE_API_TOKEN:'cf_valid', CLOUDFLARE_ACCOUNT_ID:'a', CLOUDFLARE_DATABASE_ID:'d' }
  // mock fetch: '/user/tokens/verify' -> {success:true}; '/graphql' -> accounts[0] sums; otherwise REST {success:true,result:{...}}
  // one uncached GET = 3 fetches (verify + REST + GraphQL)
  resetTelemetryCache()
  await onRequestGet({ env: liveEnv })
  await onRequestGet({ env: liveEnv }) // cache hit -> no new fetch
  expect(global.fetch).toHaveBeenCalledTimes(3)
  resetTelemetryCache()
  await onRequestGet({ env: liveEnv })
  expect(global.fetch).toHaveBeenCalledTimes(6)
})

it('POST rejects OAuth token without writing to DB', async () => {
  const res = await onRequestPost({ request: postRequest('cfoat_x'), env: { DB: mockDb } })
  expect(res.status).toBe(400)
  expect(mockRun).not.toHaveBeenCalled()
})
```

Keep existing tests: percent/level math (move to Task 1 if duplicated), live aggregation warning, auth 401/403, stale JWT. Update the live test to also assert `warning_metrics` contains `'rows_read'` and `source === 'cloudflare_api'`.

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run functions/api/d1/quota.test.js`
Expected: FAIL — `resetTelemetryCache is not a function` / unavailable contract mismatch

- [ ] **Step 3: Implement the shell in `functions/api/d1/quota.js`**

Structure (guard clauses, one abstraction level per function):

```js
import { QUOTA_LIMITS, computeQuotaItem, resolveTelemetryConfig, isOAuthToken,
         buildQuotaSnapshot, buildUnavailableQuotas, TELEMETRY_CACHE_TTL_MS } from './quotaMetrics'

let telemetryCache = null // { key, expiresAt, payload }
export function resetTelemetryCache() { telemetryCache = null }

async function onRequestGet(context) {
  // 1. auth admin (คงเดิม)
  // 2. config = resolveTelemetryConfig(env); if (!config.hasIds) return unavailable('not_configured', MSG_NOT_CONFIGURED)
  // 3. token = env.CLOUDFLARE_API_TOKEN || env.CF_API_TOKEN || await readTokenFromAppconfigs(db)
  //    if (!token) return unavailable('token_missing', MSG_TOKEN_MISSING)
  //    if (isOAuthToken(token)) return unavailable('token_invalid', MSG_TOKEN_INVALID)
  // 4. cacheKey = `${config.accountId}|${config.databaseId}|${token}`
  //    if (cache hit && Date.now() < expiresAt) return cached payload
  // 5. verify = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: { Authorization: `Bearer ${token}` } }).then(r=>r.json()).catch(()=>null)
  //    if (verify && verify.success === false) return unavailable('token_invalid', MSG_TOKEN_INVALID)
  //    if (!verify) return unavailable('api_error', MSG_API_ERROR)  // network failure, not invalid
  // 6. fetch REST + GraphQL (query เดิม); accountData = gqlRes?.data?.viewer?.accounts?.[0]
  //    if (!accountData) return unavailable('api_error', MSG_API_ERROR)
  //    storageBytes = restRes?.success ? (restRes.result.file_size ?? restRes.result.database_size ?? null) : null
  //    payload = { ok:true, source:'cloudflare_api', telemetry_state:'live', needs_token:false,
  //                ...buildQuotaSnapshot({ rowsRead, rowsWritten, storageBytes, functionsRequests, readQueries, writeQueries, numTables }),
  //                message:null, plan, reset_schedule, account_id, database_id, database_name, last_updated }
  //    telemetryCache = { key: cacheKey, expiresAt: Date.now()+TELEMETRY_CACHE_TTL_MS, payload }
  //    return payload
}
```

Thai messages (ค่าตรงตัว):
- `MSG_NOT_CONFIGURED` = `'ยังไม่ได้ตั้งค่า CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_DATABASE_ID สำหรับดึงสถิติจริง'`
- `MSG_TOKEN_MISSING` = `'ยังไม่ได้ตั้งค่า Cloudflare API Token — กด ตั้งค่า Token เพื่อเชื่อมสถิติจริง'`
- `MSG_TOKEN_INVALID` = `'Cloudflare API Token ใช้ไม่ได้หรือหมดอายุ (OAuth token ใช้ไม่ได้) — กรุณาสร้าง API Token ถาวรใหม่'`
- `MSG_API_ERROR` = `'ดึงสถิติจาก Cloudflare ไม่สำเร็จ — ตรวจสอบ Account ID / Database ID / สิทธิ์ของ Token'`

`unavailable(state, message)` helper คืน `{ ok:true, source:'unavailable', telemetry_state:state, needs_token: state==='token_missing'||state==='token_invalid', has_warning:false, warning_metrics:[], message, ...buildUnavailableQuotas(), plan, reset_schedule, last_updated }`.

ลบ fallback `d1_direct` / `changeLogCount * 10` / `has_warning: !hasCloudflareIds` ทิ้งทั้งหมด.

POST: หลัง trim token → `if (isOAuthToken(token)) return 400 { ok:false, error: MSG_TOKEN_INVALID }`; verify token (reuse verify fetch); ถ้า `success===false` → 400; ถ้า valid → INSERT เดิม + `resetTelemetryCache()`.

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run functions/api/d1/quota.test.js functions/api/d1/quotaMetrics.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add functions/api/d1/quota.js functions/api/d1/quota.test.js
git commit -m "fix(quota): return honest unavailable states, validate tokens, cache live telemetry"
```

---

### Task 3: Honest quota UI

**Files:**
- Modify: `src/features/d1test/D1TestPage.jsx`
- Modify: `src/features/d1test/D1TestPage.test.jsx`

**Interfaces:**
- Consumes: Task 2 response contract (`source`, `telemetry_state`, `needs_token`, `has_warning`, `warning_metrics`, `message`, `quotas[*].level/current/percent`)
- Produces: UI states — neutral unavailable banner; live warning banner naming the actual metric; unknown cards show `—`

- [ ] **Step 1: Write failing UI tests**

Add to `src/features/d1test/D1TestPage.test.jsx`:

```js
it('shows neutral not-configured banner (no red, no 0% risk) when telemetry unavailable', async () => {
  global.fetch = vi.fn().mockImplementation((url) => {
    if (url.includes('/api/d1/quota')) return Promise.resolve({ ok: true, json: () => Promise.resolve({
      ok: true, source: 'unavailable', telemetry_state: 'not_configured', needs_token: false,
      has_warning: false, warning_metrics: [], message: 'ยังไม่ได้ตั้งค่า CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_DATABASE_ID สำหรับดึงสถิติจริง',
      quotas: { rows_read: { current: null, percent: null, level: 'unknown', readable_current: '—', readable_limit: '5.00M', limit: 5000000, label: 'การอ่านแถวข้อมูล D1 (Rows Read)', unit: 'แถว/วัน' }, /* ...null items อื่น ๆ (rows_written/storage/functions_requests)... */ },
      activity_24h: { read_queries: null, write_queries: null, total_queries: null, num_tables: null },
    })})
    return Promise.reject(new Error('unhandled'))
  })
  render(<D1TestPage />)
  await waitFor(() => expect(screen.getByText('ยังไม่เชื่อมต่อข้อมูลโควต้าสด')).toBeInTheDocument())
  expect(screen.queryByText(/อยู่ในระดับเสี่ยงสูง/)).not.toBeInTheDocument()
  expect(screen.queryByText('⚠️ ใกล้ติดลิมิต')).not.toBeInTheDocument()
})

it('names the actual warning metric instead of always rows_read', async () => {
  // mock source cloudflare_api, has_warning true, warning_metrics ['functions_requests'],
  // rows_read level normal percent 1, functions_requests level critical percent 90
  render(<D1TestPage />)
  await waitFor(() => expect(screen.getByText(/การเรียกใช้ Pages Functions/)).toBeInTheDocument())
  expect(screen.queryByText(/การอ่านข้อมูล D1 \(Rows Read\) อยู่ในระดับเสี่ยงสูง/)).not.toBeInTheDocument()
})
```

Update the token modal test: placeholder assertion เปลี่ยนจาก `/เช่น cfoat_.../i` เป็น `/API Token จาก Cloudflare Dashboard/i`.

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/features/d1test/D1TestPage.test.jsx`
Expected: FAIL — neutral banner not shown for `source:'unavailable'`; placeholder mismatch

- [ ] **Step 3: Implement UI changes in `D1TestPage.jsx`**

- Banner condition (line ~510): เปลี่ยนเป็น
  - `quotaData?.source !== 'cloudflare_api'` → neutral banner; heading `'ยังไม่เชื่อมต่อข้อมูลโควต้าสด'`; body แสดง `quotaData?.message` + hint กด ตั้งค่า Token เมื่อ `needs_token`
  - else `quotaData?.has_warning` → warning banner; ใช้ metric แรกใน `warning_metrics` (fallback `rows_read`) เป็น `{label, percent, readable_current, readable_limit}`; heading `⚠️ แจ้งเตือน: {label} อยู่ในระดับเสี่ยงสูง ({percent}%)`
  - else green normal banner (คงเดิม)
- Cards: เมื่อ `level === 'unknown'` หรือ `current === null` → value `'—'`, badge `'ยังไม่เชื่อมต่อ'` (gray `#f1f5f9`/`#64748b`), progress 0, footer `'ใช้งาน —'`; นอกนั้นคงเดิม
- Token modal placeholder (line ~919): `'API Token จาก Cloudflare Dashboard (ไม่ใช่ OAuth token cfoat_...)'`; helper text คงสิทธิ์ `Account:Analytics:Read` + `D1:Read`
- `handleSaveToken`: แสดง `data.error` จาก server (รวม OAuth rejection) ผ่าน alert เดิม; ไม่ต้องเพิ่ม client-side validation ซ้ำ

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run src/features/d1test/D1TestPage.test.jsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/features/d1test/D1TestPage.jsx src/features/d1test/D1TestPage.test.jsx
git commit -m "fix(quota-ui): honest unavailable/warning states and reject OAuth token guidance"
```

---

### Task 4: Production telemetry config + release verification

**Files:**
- Modify: `wrangler.toml` (เพิ่ม `[vars]`)
- External (ผู้ใช้ทำ): สร้าง Cloudflare API Token + revoke OAuth token ที่รั่ว

**Interfaces:**
- Consumes: Tasks 1–3 code; `resolveTelemetryConfig` อ่าน `CLOUDFLARE_ACCOUNT_ID`/`CLOUDFLARE_DATABASE_ID`
- Produces: production `/api/d1/quota` คืน `source:'cloudflare_api'` ด้วยยอดจริง; live SW version ใหม่

- [ ] **Step 1: Add non-secret IDs to `wrangler.toml`**

เพิ่มใต้ `[vars]` (หรือสร้าง section ถ้ายังไม่มี):

```toml
CLOUDFLARE_ACCOUNT_ID = "392e2aeb2648effccebd585e5c29611b"
CLOUDFLARE_DATABASE_ID = "b54a2924-8238-408b-ab82-b329dcc6e16d"
```

ห้ามใส่ API token ในไฟล์นี้ (เป็น secret).

- [ ] **Step 2: User creates a scoped API token (setup cost — ทำครั้งเดียว)**

1. Cloudflare Dashboard > My Profile > API Tokens > Create Token > Custom token
2. Permissions: `Account` → `Analytics` → `Read`; `Account` → `D1` → `Read`
3. Account Resources: Include → Kitsada1984@gmail.com's Account
4. Create → copy token (ขึ้นต้นไม่ใช่ `cfoat_`)
5. Revoke OAuth token/session ที่รั่วใน log ก่อนหน้า (My Profile > API Tokens/Sessions)
6. Verify (redact token): `curl -s -H "Authorization: Bearer $NEW_TOKEN" https://api.cloudflare.com/client/v4/user/tokens/verify` → `success:true`

- [ ] **Step 3: Save the token via the existing admin UI**

เปิด `/d1-test` ในฐานะ admin > ตั้งค่า Token > วาง API token ใหม่ > บันทึก (POST จะ verify + reset cache). หรือ `npx wrangler pages secret put CLOUDFLARE_API_TOKEN --project-name textileops-cmms`.

- [ ] **Step 4: Full gate**

Run: `npm run lint && npm test -- --reporter=dot && npm run build`
Expected: 0 errors; 100% tests pass; clean build

- [ ] **Step 5: Bump + release commit + deploy**

```bash
node scripts/bump-version.mjs
git add wrangler.toml package.json public/sw.js public/manual/index.html src/version.js
git commit -m "release: vX.Y.Z (quota truthfulness + live telemetry config)"
npm run pages:deploy
```

- [ ] **Step 6: Verify production**

- `curl -s https://textileops-cmms.pages.dev/sw.js | grep -o "textileops-v[0-9.]*"` → version ใหม่
- เปิด `/d1-test` เป็น admin: เห็นตัวเลขจริง (rows read ≈ หลักหมื่น ไม่ใช่ 0 สมมติ), ไม่มีแถบแดงเมื่อ usage ปกติ, badge ไม่ใช่ "ยังไม่เชื่อมต่อ"
- Cross-check: `npx wrangler d1 insights textileops-db --sort-by reads --time-period 1d --limit 5` → ยอดสอดคล้องกับหน้าเว็บ
- ถ้า Pages Functions จริง ≥ 70% → เปิดแผนแยกเรื่อง polling (ไม่อยู่ในแผนนี้)

- [ ] **Step 7: Tag**

```bash
git tag -f vX.Y.Z <release-commit>
```

---

## Self-Review (รันแล้ว แก้ inline)

1. **Spec coverage:** false alarm (Task 2/3), invalid/OAuth token (Task 2/3), missing IDs (Task 2/3), real telemetry (Task 4), cache (Task 2), storage unknown (Task 1/2), admin auth (คง tests เดิม) — ครบ
2. **Step scan:** ทุก step มีคำสั่ง/ผลลัพธ์ที่ตรวจได้; ไม่มี TBD; body ให้เฉพาะ algorithm ที่ signature ไม่กำหนด
3. **Type consistency:** `buildQuotaSnapshot`/`buildUnavailableQuotas`/`resolveTelemetryConfig`/`isOAuthToken`/`resetTelemetryCache` ชื่อตรงกันทุก task; response fields (`source`, `telemetry_state`, `warning_metrics`, `level:'unknown'`) ตรงกัน API↔UI
4. **Review Focus:** ทั้ง 6 ข้อมี test ใน task ที่ owns code
5. **Proportion:** แผนเน้น signature/test/command ไม่ใช่ transcript; ไม่แตะ realtime/business logic

## Not Building (out of scope)

- ไม่แก้ realtime/SSE/polling cadence (hidden-tab pause มีอยู่แล้ว)
- ไม่สร้างแผนแยกเรื่อง Pages Functions polling จนกว่าจะมียอดจริง ≥ 70%
- ไม่อัปเกรด paid plan / ไม่เพิ่ม service ใหม่
- ไม่แก้ business logic อื่น (stock/workorder/purchasing)
