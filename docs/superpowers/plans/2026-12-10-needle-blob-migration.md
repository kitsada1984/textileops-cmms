# Needle Legacy Blob Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop `NeedleSetAPI` / `NeedleHistoryAPI` from silently dropping legacy `appconfigs` blob records once the dedicated D1 table becomes non-empty, without changing behavior for deployments that never used the blob.

**Architecture:** Make blob-only records first-class by lazily migrating them into the dedicated table during `list()` (idempotent `upsert` keyed by `id`), then returning the merged rows. After migration the table is the single source of truth and every subsequent create/update/delete preserves the records. No blob-only record is ever deleted; records already present in the table are untouched.

**Tech Stack:** React/Vite, Vitest, Cloudflare D1 + Supabase fallback via `dbClient`, `systemConfigRepository`.

**Spec:** bug-hunt finding #12 (legacy needle blob data loss). Regression loop: `src/api/needleBlobPreservation.regression.test.js`.

## Global Constraints

- Preserve existing behavior for table-only and blob-only deployments (no migration when there are no blob-only rows).
- Never delete blob records; migration is additive and idempotent (`upsert` on `id`).
- Keep the existing schema-resilience fallbacks (`assertCloudMutationResult`, `rethrowUnlessSchemaFallback`).
- Full gate before commit: `npm run lint` (0 errors), `npm test` (100%), `npm run build`.

## Review Focus

- Blob-only record whose `id` differs from `Set_ID` must still be matched and migrated once.
- A blob record already present in the table must not be duplicated or overwritten.
- Migration failure (schema/offline) must not break `list()`; it should still return the merged rows.
- History logs with extra camelCase fields must migrate using only core table columns.
- Repeated `list()` calls after migration must not re-upsert (no blob-only rows remain).

---

### Task 1: Migrate blob-only needle sets on list

**Files:**
- Modify: `src/api/entities.js` (`NeedleSetAPI.list`, `create`, `update`)
- Test: `src/api/needleBlobPreservation.regression.test.js`

**Interfaces:**
- Produces: `buildNeedleSetRow(norm)` (pure payload builder), `mergeLegacyNeedleSets(tableRows)` (async, returns merged rows).

- [ ] **Step 1: Run the failing regression test**

Run: `npx vitest run src/api/needleBlobPreservation.regression.test.js`
Expected: FAIL — `NS-BLOB` missing from list and from the blob after create.

- [ ] **Step 2: Extract `buildNeedleSetRow(norm)` and use it in create/update**

Move the existing payload object into a module-level pure function; `update` adds `updated_at`.

- [ ] **Step 3: Add `mergeLegacyNeedleSets(tableRows)`**

Read `getSystemConfig('needle_sets', …)`; collect blob rows whose `id || Set_ID` is absent from `tableRows`; `upsert` them via `buildNeedleSetRow(normalizeNeedleSet(row))` with `onConflict: 'id'` inside try/catch; return `[...tableRows, ...blobOnly]`.

- [ ] **Step 4: Call it from `list()` when the table is non-empty**

Replace the early `return data.map(normalizeNeedleSet)` with the merged result.

- [ ] **Step 5: Run the regression test**

Run: `npx vitest run src/api/needleBlobPreservation.regression.test.js`
Expected: PASS for the sets case.

### Task 2: Migrate blob-only history logs on list

**Files:**
- Modify: `src/api/entities.js` (`NeedleHistoryAPI.list`, `create`)
- Test: `src/api/needleBlobPreservation.regression.test.js`

**Interfaces:**
- Produces: `buildNeedleHistoryCoreRow(norm)` (core columns only).

- [ ] **Step 1: Extract `buildNeedleHistoryCoreRow(norm)` from the create fallback**

- [ ] **Step 2: In `list()`, compute blob-only logs from `extraLogs` not present in `data`**

Upsert them with core rows (`onConflict: 'id'`, try/catch); append them to the merged rows before `normalizeNeedleLog`.

- [ ] **Step 3: Run the regression test**

Run: `npx vitest run src/api/needleBlobPreservation.regression.test.js`
Expected: PASS for both cases.

### Task 3: Gate and commit

- [ ] **Step 1: Full gate**

Run: `npm run lint && npm test && npm run build`
Expected: 0 lint errors, all tests pass, clean build.

- [ ] **Step 2: Commit**

```bash
git add src/api/entities.js src/api/needleBlobPreservation.regression.test.js
git commit -m "fix(needle): migrate legacy blob records into dedicated tables instead of dropping them"
```
