# Public Repair Insert (Anon QR Submit) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a worker submit a repair request from the QR scan page without logging in, while keeping every other D1 write authenticated.

**Architecture:** Add a narrow public-write exception in `functions/api/d1/query.js` for `repair_requests` insert only. Validate and sanitize the payload server-side, force status/approval rules, generate `request_no`, and keep audit/realtime logging working without an auth identity.

**Tech Stack:** Cloudflare Pages Functions, D1, Vitest, React/Vite client (unchanged).

**Spec:** `.lattice/skill-router/session.md` + this plan.

## Global Constraints

- Only `repair_requests` insert is public. No select/update/delete/upsert, no batch, no other table.
- `spare_needle_requests` remains authenticated (out of scope).
- No secrets/PII added to responses.
- Existing authenticated behavior must stay identical.
- No git in this workspace: skip commit steps.

## Review Focus

- Anonymous payload with forged `id`, `request_no`, `status`, `approved_by`, `completed_at`, `Design`, `KI`, `roll_no`, `priority` must not persist those fields.
- `APPROVED` without a technician must be rejected.
- `COMPLEX`/`PENDING` must not carry approval fields.
- `request_no` must be server-generated in `RRYYYYMM-NNNN`.
- Audit log must not crash when `auth` is null.

---

### Task 1: Red tests for public repair insert

**Files:**
- Modify: `functions/api/d1/query.test.js`

**Interfaces:**
- Consumes: `onRequestPost({ request, env })`
- Produces: test helpers `mockRepairInsertDb`, `anonRepairInsert`

- [x] **Step 1: Add the mock helper and request builder**

Add after the existing `anonSelect` helper. The mock records every SQL call and returns a synthetic row for the `INSERT INTO "repair_requests"` statement, plus the latest `request_no` for the numbering query.

- [x] **Step 2: Add the RED EASY test**

`anon can submit a valid EASY repair request` expects 200, a server-generated `request_no`, `status: APPROVED`, the technician name, and no forged fields in the INSERT SQL/args.

- [x] **Step 3: Add the remaining RED tests**

- `anon COMPLEX insert is forced to PENDING and strips approval fields`
- `anon APPROVED insert without technician is rejected` (400)
- `anon repair insert missing problem/reporter/serial is rejected` (400)
- `anon repair insert with array payload is rejected` (400)
- `anon insert of another table is still 401`
- `anon update of repair_requests is still 401`

- [x] **Step 4: Run the targeted test file**

Run: `npx vitest run functions/api/d1/query.test.js`
Expected: the new public-insert tests fail with 401 (RED), while the rest pass.

### Task 2: Implement the public insert gate and sanitizer

**Files:**
- Modify: `functions/api/d1/query.js`

**Interfaces:**
- Produces: `isPublicRepairInsertRequest({ table, action })`, `validatePublicRepairInsert(data)`, `generatePublicRequestNo(db)`

- [x] **Step 1: Add constants and helpers**

Add near the existing public-read helpers:
- `PUBLIC_REPAIR_TABLE = 'repair_requests'`
- allowed-field set (no `id`, no completion/approval-forgery fields, no `Design/KI/roll_no/priority/repair_type`)
- `validatePublicRepairInsert` returns `{ ok, value }` or `{ ok: false, error }`
- `generatePublicRequestNo` uses the Bangkok month and the latest `RRYYYYMM-%` row

- [x] **Step 2: Wire the auth gate**

Allow anon only when `isPublicRepairInsertRequest(body)` is true. Validate and sanitize before the insert. Invalid payloads return 400 with a Thai message, not 401.

- [x] **Step 3: Fix the audit actor fallback**

`logAuditEvent` must not read `auth.username` when `auth` is null; use `ผู้แจ้งซ่อม (ไม่ระบุตัวตน)` for public inserts.

- [x] **Step 4: Run the targeted test file**

Run: `npx vitest run functions/api/d1/query.test.js`
Expected: all tests pass.

### Task 3: Verify non-regression and security

- [x] **Step 1: Run the D1 test directory**

Run: `npx vitest run functions/api/d1`
Expected: all tests pass.

- [x] **Step 2: Run repair-flow preservation tests**

Run: `npx vitest run src/features/repairflow src/modules/repair`
Expected: all tests pass.

- [x] **Step 3: Lint the changed files**

Run: `npx eslint functions/api/d1/query.js functions/api/d1/query.test.js`
Expected: 0 errors.

- [x] **Step 4: Security self-review**

Check: trust boundary is one table/one action; every field is allowlisted; SQL is parameterized; no secret/PII leak; `APPROVED` requires a technician; `PENDING` strips approval fields; audit actor fallback works.

- [x] **Step 5: Run the full suite and build**

Run: `npm test -- --run`
Run: `npm run build`
Expected: all tests pass and the build exits 0.

- [x] **Step 6: Live smoke test (after deploy, separate round)**

After deploy, POST a test repair request without a token, verify 200 + one row, then delete the test row with `wrangler d1 execute`.
