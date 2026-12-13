# Batch 6 — HIGH regressions (CAS bypass + technician auto-flip)

Source: `docs/superpowers/reports/2026-12-13-bug-hunt-e.md` items A1 and A2.
Both are regressions of fixes shipped in batches 3–5, so the contracts below state
exactly which prior protection must survive.

## Task 1 — A2: stop the CAS → absolute fallback on D1

### Bug Contract

- **C (Condition):** a work-order CAS save whose encoded payload carries a column the
  provider does not have — on D1 that is `UpdatedBy` and lowercase `problem_cause`
  (`workorders` has only `ProblemCause`, added by `migrations/0008`). Six paths hit
  this: edit save, quick status/completion, daily-log save, daily-log delete, cancel,
  and edit-transfer source release.
- **P (Postcondition):**
  1. `createEntityClient.updateCas` strips a missing column reported by the provider
     and retries **with the `updated_at` filter intact**, so the write stays
     compare-and-set.
  2. `WorkOrderAPI.updateCas` falls back to the absolute `update` **only** when the
     table itself is missing (local-only deployments), never for a missing column.
  3. D1 work-order payloads no longer carry `UpdatedBy` / `problem_cause`, so the
     normal save does not burn an extra 500 + retry.
  4. `ProblemCause` is still written, so `workOrder.ProblemCause || problem_cause`
     readers are unchanged.
- **Preserved:**
  - Supabase payloads are unchanged (`UpdatedBy` is a real Supabase column and must
    keep being written there).
  - The missing-table local fallback (`workOrderUpdateCas.test.js` "no such table")
    still works.
  - `update()`'s existing missing-column retry and its schema-fallback behavior.
  - Conflict semantics: a zero-row CAS result still throws `RECORD_CONFLICT`; a
    missing version still throws `RECORD_VERSION_MISSING`.
  - Only *missing column* errors are retried. Invalid date/number field errors keep
    their current behavior (they must not be silently dropped by CAS).

### Regression tests (RED first)

- `src/api/updateCas.test.js`: first attempt fails with
  `Could not find the 'stray_col' column of 'appconfigs' in the schema cache`, second
  attempt succeeds → result returned, second payload lacks `stray_col`, both attempts
  filter on `id` + `updated_at`.
- `src/api/updateCas.test.js`: an `invalid input syntax for type timestamp` error is
  thrown immediately (no retry loop).
- `src/api/workOrderUpdateCas.test.js`: `no such column: UpdatedBy` → `WorkOrderAPI.update`
  is **not** called; the retry strips `UpdatedBy` and keeps the `updated_at` filter.
- `src/api/workOrderUpdateCas.test.js`: D1 provider strips `UpdatedBy` /
  `problem_cause` from the payload while keeping `ProblemCause`.
- Existing missing-table fallback test stays green.

## Task 2 — A1: keep the technician auto-flip when the live row is unchanged

### Bug Contract

- **C (Condition):** the edit modal was opened on a work order, the user changes only
  the technician list (`statusTouched === false`), and the live row has **not**
  changed status since the snapshot. The derived status moves
  `IN_PROGRESS ↔ WAITING_TECH` (`buildEditJobPayload` → `resolveAutoWaitingStatus`).
- **P (Postcondition):** the saved payload keeps the derived `Status` and its derived
  `StatusHistory` segment, together with the edited `Technicians`.
  - Clearing the last technician on `IN_PROGRESS` persists `WAITING_TECH` with 0 techs.
  - Adding a technician on `WAITING_TECH` persists `IN_PROGRESS` with that tech.
- **Preserved:**
  - A concurrent completion/cancel/reopen (`liveJob.Status !== snapshotJob.Status`)
    still wins: live status, live history (verbatim on an auto flip) and completion
    meta are adopted; `REOPEN_CLEAR_FIELDS` still clears a live reopen.
  - A deliberate status dropdown edit (`statusTouched === true`) still wins.
  - Legacy snapshots without `statusTouched` keep the `_prevStatus` heuristic.
  - CAS still uses the live `updated_at`.
  - `Technicians` and comment text are never taken from the live row.

### Regression tests (RED first)

- `src/features/workorders/workOrderEdit.test.js` — update the "symmetric case"
  assertion (it currently encodes the bug: live `WAITING_TECH` wins over a derived
  `IN_PROGRESS`). Correct expectation: `Status === 'IN_PROGRESS'`,
  `StatusHistory === waitPayload.StatusHistory`.
- New `saveEditJob` integration test: technician-only edit against an **unchanged**
  live row persists the derived flip (both directions).
- Existing concurrent-completion tests stay green (they are the protection A1 must
  not break).

## Gate

`npm run lint` (0 errors) · `TZ=Asia/Bangkok npm test` (100% pass) · `npm run build`.
