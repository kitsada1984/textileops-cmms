# Remaining Bug Fixes (post bug-hunt re-sweep) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close every open finding from the 2026-12-10 re-sweep (N1–N3, O1–O7) with regression tests so none can recur, without changing behavior outside the bug conditions.

**Architecture:** (1) Make the needle legacy-blob migration a **one-time, marker-gated** operation that matches both identifiers and never resurrects deleted rows. (2) Add **compare-and-set (CAS)** on `Quantity` for needle stock writes and on `updated_at` for the PM monthly schedule, rejecting concurrent losers instead of overwriting. (3) Move `token_version` bump for password resets to the **server** (atomic). (4) Finish local-date and export-sign normalization. (5) Replace the per-device CenterCheck "initialized" localStorage flag with a server marker.

**Tech Stack:** React/Vite, Vitest, Cloudflare D1 + Supabase fallback (`dbClient`), `systemConfigRepository`, Cloudflare Pages Functions (`functions/api/d1/query.js`).

**Spec:** bug-hunt re-sweep report (2026-12-10), sections A (new) and B (old/repeated). Prior fixes: commits `6fb97b5..a708c04`.

## Global Constraints

- Full gate before every commit: `npm run lint` (0 errors), `npm test` (100%), `npm run build` (clean).
- RED→GREEN per bug: write the failing regression test first, run it red, fix, run green.
- Never weaken/delete an existing passing test to make the suite green; update a mock only to model real DB behavior (e.g. upsert actually adds rows).
- Preserve behavior for inputs outside the bug condition (table-only deployments, single-writer flows, admin paths).
- Thai UI copy; keep existing error-message style.
- Do not touch the two pre-existing uncommitted user files.

## Review Focus

- A needle set deleted from the table while the blob mirror is stale must NOT reappear on the next `list()`.
- A legacy table row whose `id` differs from `Set_ID`/`Log_ID` must not be duplicated by migration.
- Two concurrent needle OUT/void/refund writes on the same set: the loser must be rejected (conflict), never silently overwrite.
- Two devices syncing the same PM month: the later writer must not revert the earlier completed progress.
- An admin password reset must revoke sessions even if the user logs out between the admin's read and write.
- Night-shift (00:00–06:59 ICT) note/export dates must use the local day.

---

### Task 1: Marker-gated, both-key needle blob migration (N1, N2, N3)

**Files:**
- Modify: `src/api/entities.js` (`mergeLegacyNeedleSets`, `NeedleSetAPI.list`, `NeedleHistoryAPI.list`)
- Test: `src/api/needleBlobPreservation.regression.test.js` (extend; make upsert mocks mutate rows)

**Interfaces:**
- Produces: `needleKeys(row)` → `string[]`; `isLegacyMigrationDone(kind)` / `markLegacyMigrationDone(kind)` (kind = `needle_sets` | `needle_history_logs`), backed by appconfigs keys `<kind>_legacy_migrated`.

- [ ] **Step 1: Write failing tests**

Add to `needleBlobPreservation.regression.test.js`:
```js
it('does not resurrect a set deleted from the table when the blob is stale (marker set)', async () => {
  mocks.systemConfigStore.needle_sets_legacy_migrated = true
  mocks.needleRows = [{ id: 'NS-KEEP', Set_ID: 'NS-KEEP', Quantity: 5 }]
  mocks.systemConfigStore.needle_sets = [{ id: 'NS-DELETED', Set_ID: 'NS-DELETED', Quantity: 9 }, mocks.needleRows[0]]
  const listed = await NeedleSetAPI.list()
  expect(listed.map(s => s.id)).not.toContain('NS-DELETED')
})
it('does not duplicate a legacy row whose id differs from Set_ID', async () => {
  mocks.needleRows = [{ id: 'uuid-1', Set_ID: 'NS-1', Quantity: 5 }]
  mocks.systemConfigStore.needle_sets = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5 }]
  const listed = await NeedleSetAPI.list()
  expect(listed.filter(s => (s.id === 'NS-1' || s.Set_ID === 'NS-1'))).toHaveLength(1)
})
```
Also update the `needle_sets`/`needle_history_logs` upsert mocks to append rows to `mocks.needleRows`/`mocks.historyRows` (model real DB), so the existing preservation test still passes after the marker is set.

- [ ] **Step 2: Run red**

Run: `npx vitest run src/api/needleBlobPreservation.regression.test.js`
Expected: the two new tests FAIL.

- [ ] **Step 3: Implement marker + both-key matching**

In `entities.js`:
- `needleKeys(row)` returns `[row.id, row.Set_ID]` (sets) / `[row.id, row.Log_ID, row.logId]` (logs), filtered/truthy/String.
- `mergeLegacyNeedleSets(tableRows)`: if `await isLegacyMigrationDone('needle_sets')` return `tableRows`; else read blob, build `tableIds` from **all** `needleKeys` of each table row, blob-only = blob rows whose every key is absent from `tableIds`; upsert them; on full success `markLegacyMigrationDone('needle_sets')`; return merged. On upsert failure return merged without marking.
- `NeedleSetAPI.list`: when table query succeeds and `data.length === 0` and marker done → return `[]` (table authoritative; do not fall back to stale blob). Keep existing fallback when marker absent or table query fails.
- Mirror the same for `NeedleHistoryAPI.list` (kind `needle_history_logs`).

- [ ] **Step 4: Run green**

Run: `npx vitest run src/api/needleBlobPreservation.regression.test.js src/api/needleSetEntities.regression.test.js`
Expected: PASS (incl. existing OS-1 / #6 resurrection guards).

- [ ] **Step 5: Commit**

```bash
git add src/api/entities.js src/api/needleBlobPreservation.regression.test.js
git commit -m "fix(needle): gate legacy blob migration with a marker and match both identifiers"
```

### Task 2: Needle stock CAS (O1)

**Files:**
- Modify: `src/api/entities.js` (add `NeedleSetAPI.updateStockCas`), `src/features/needlestock/StockTransactionModal.jsx`, `src/features/needlestock/NeedleStock.jsx` (void + refund)
- Test: `src/api/needleStockCas.test.js` (new), extend `StockTransactionModal.test.jsx`

**Interfaces:**
- Produces: `NeedleSetAPI.updateStockCas({ id, expectedQty, nextQty, fields })` → updated row; throws `Error` with `.code = 'NEEDLE_STOCK_CONFLICT'` when 0 rows matched.

- [ ] **Step 1: Write failing test**

`needleStockCas.test.js`: mock `db.from('needle_sets').update(...).eq('id',..).eq('Quantity',..).select()` to return `{ data: [] }` → expect `updateStockCas` rejects with code `NEEDLE_STOCK_CONFLICT`; return `{ data:[row] }` → resolves row.

- [ ] **Step 2: Run red** — `npx vitest run src/api/needleStockCas.test.js` → FAIL (method missing).

- [ ] **Step 3: Implement**

`updateStockCas` builds `{ ...fields, Quantity: nextQty, quantity: nextQty }`, chains `.eq('id', id).eq('Quantity', expectedQty).select()`, checks rows; 0 → conflict error. Replace the absolute `NeedleSetAPI.update` in the 4 write paths with `updateStockCas` passing `expectedQty` = the live quantity used to compute; on conflict, surface a Thai "สต็อกเปลี่ยนระหว่างบันทึก กรุณาลองใหม่" message and abort (do not overwrite). Update needle test mocks to a chainable `update` builder.

- [ ] **Step 4: Run green** — `npx vitest run src/api/needleStockCas.test.js src/features/needlestock/StockTransactionModal.test.jsx` → PASS.

- [ ] **Step 5: Commit** — `fix(needle): reject concurrent stock writes with a Quantity CAS`.

### Task 3: Server-side token_version bump on password reset (O3)

**Files:**
- Modify: `functions/api/d1/query.js` (update branch), `src/features/users/Users.jsx` (stop sending token_version)
- Test: `functions/api/d1/query-user-version.test.js` (new)

- [ ] **Step 1: failing test** — admin update `users` with `password_hash` must produce SQL containing `token_version = COALESCE(token_version,0)+1` and must not trust a client `token_version`.

- [ ] **Step 2: red** → FAIL.

- [ ] **Step 3: implement** — in query.js update, when `normTable==='users'` and `updateData.password_hash` present: delete `updateData.token_version`, append raw SET `token_version = COALESCE(token_version,0)+1`. In `Users.jsx` remove the client `tokenVersion` computation (server owns it).

- [ ] **Step 4: green** + `npx vitest run src/features/users/userSavePayload.test.js` → PASS.

- [ ] **Step 5: commit** — `fix(users): bump token_version server-side on password reset`.

### Task 4: PM monthly schedule cross-device CAS (O2)

**Files:**
- Modify: `src/components/pm/monthlyScheduleSync.js` (`persistScheduleItems`), `src/components/pm/PMMonthlyScheduleView.jsx` (`runMonthlyScheduleTargets` retry)
- Test: `src/components/pm/monthlyScheduleSync.test.js` (extend)

- [ ] **Step 1: failing test** — `persistScheduleItems` must update with `.eq('updated_at', expectedUpdatedAt)`; when 0 rows matched it signals conflict; `runMonthlyScheduleTargets` re-loads + recomputes once and succeeds.

- [ ] **Step 2: red** → FAIL.

- [ ] **Step 3: implement** — read existing row's `updated_at`; update with id+updated_at filters; on conflict throw; caller retries once (re-load items, re-run compute, persist). Keep in-page queue.

- [ ] **Step 4: green** → PASS.

- [ ] **Step 5: commit** — `fix(pm): CAS the monthly schedule write and retry on conflict`.

### Task 5: Local dates + export sign + CenterCheck marker (O4, O7, O5)

**Files:**
- Modify: `QuickSparePartIssueModal.jsx:120`, `QuickSparePartReturnModal.jsx:117`, `monthEndStockAudit.js:123`, `NeedleStock.jsx:600,641`, `supabaseClient.js:92` (use `formatLocalDateYMD`); `sheetExportConfigs.js` (stocktransactions `Qty_Change` getter via `getSignedStockDelta`); `entities.js` CenterCheckAPI (server marker `center_checks_initialized`)
- Test: extend `sheetExportConfigs.test.js`, `needleStockUtils.test.js`, `needleSetEntities.regression.test.js`

- [ ] **Step 1: failing tests** — export `Qty_Change` for an ISSUE row with stored `-5` returns `-5` (signed) consistently; CenterCheck list on a fresh device with server marker set and empty table returns `[]` (no samples).

- [ ] **Step 2: red** → FAIL.

- [ ] **Step 3: implement** — date helper replacements; export getter; CenterCheck marker set on first successful table read/create/delete and consulted instead of localStorage.

- [ ] **Step 4: green** → PASS.

- [ ] **Step 5: commit** — `fix(reporting): local dates, signed export quantities, server-side center-check marker`.

### Task 6: Full gate + push decision

- [ ] **Step 1:** `npm run lint && npm test && npm run build` → all green.
- [ ] **Step 2:** report; ask user before `git push` (triggers CI → production deploy).
