# Accepted Risks & Deferred Minors — GemmaKnitCmms

**Date:** 2026-12-12
**HEAD:** `e415ffe`
**Status:** accepted by the maintainer; no code changes in this document
**Scope:** the residuals and minors left after the 2026-12-11 / 2026-12-11b / 2026-12-11c bug-fix rounds.

> **For future agents:** this is the single source of truth for work that was deliberately **not** fixed. Do not "fix" an item here because it looks like a bug. Read its trigger and revisit condition first. Reopening one requires the trigger to be observed (or the maintainer to ask), a new plan, a worktree (policy B), and a regression test. When an item is fixed, update this file in the same change.

---

## A. Accepted residuals (real gaps, deliberately not fixed)

### A1. Repair-only double-conflict has no compensation (WO-scoped)
- **Where:** `src/features/workorders/workOrderInterruptionHandlers.js:742` (`compensateTargetRelease`); compensation/skip paths `:881-899`, `:914-933`, `:946-956`.
- **What:** if a stop releases a **repair** target (no work-order target), and the source save then conflicts twice, `targetSnapshot` is null so the compensation no-ops. The pulled technicians are removed from the repair and never restored to the source.
- **Why accepted:** compensation is work-order-scoped by design; the partial-release gate (`!releaseResult.skipped`) now prevents the opposite double-assignment. Repair-target stops are rare.
- **Mitigation already present:** a reason-based warning is shown; the stop aborts with the Thai conflict message.
- **Revisit if:** a repair-only stop orphan is observed, or repair-target interruptions become common.

### A2. Legacy interruption shapes are unverifiable
- **Where:** `src/features/workorders/workOrderInterruptions.js` (shared predicate) and `workOrderInterruptionHandlers.js` (`isSameStoppedEntry`).
- **What:** two legacy shapes have no producer in the repo: (a) an id-less entry with `EndTime` set but still `is_active: true`; (b) an entry with `technicians` but no `pulled_techs`. The shared predicate and `pulledList` fallback reduce exposure but are not testable without real legacy rows.
- **Why accepted:** no current writer, migration, or seed creates either shape; proving them requires production data.
- **Revisit if:** production data shows either shape (query `Interruption_Logs` for `EndTime` without `end_time`, or entries missing `pulled_techs`).

### A3. Offline fail-open when the live read fails
- **Where:** `src/features/workorders/workOrderLiveSource.js:12` (`readLiveSourceJobResult`), consumed by `useEntity.save`.
- **What:** a failed live read returns `liveVersion: undefined`, so the save takes the legacy absolute `api.update` path. On a flaky connection two devices can still overwrite each other's whole-row edit.
- **Why accepted:** this is the documented offline behavior and is test-locked; failing closed would block offline edits entirely.
- **Revisit if:** offline/multi-device edits become a common workflow, or a lost update is reported while online.

### A4. Local-only `updateCas` falls back to an absolute write
- **Where:** `src/api/entities.js` (`WorkOrderAPI.updateCas`), `isMissingTableOnlyError`.
- **What:** on a deployment whose `workorders` table is absent, the encoded CAS falls back to `WorkOrderAPI.update` (absolute). Cross-device protection is off on such a deployment.
- **Why accepted:** the fallback keeps local-only deployments usable; production D1/Supabase both have the table.
- **History (2026-12-13):** the original premise — "no production trigger" — was false. D1 lacks `UpdatedBy` and lowercase `problem_cause`, and the old predicate treated the resulting `no such column` as a missing deployment, so every work-order CAS save degraded to an absolute write. Batch 6 (`2026-12-13-batch6-high-regressions.md`) strips the D1-unsupported fields, retries a missing column inside `updateCas` with the `updated_at` guard intact, and narrows this fallback to a genuinely missing table.
- **Revisit if:** a deployment reports a missing `updated_at` column, or a shared-table deployment loses concurrent edits.

### A5. A finished repair keeps the transferred technician until manually removed
- **Where:** `src/features/workorders/workOrderEdit.js:429` (finished-status guard).
- **What:** when the live repair is COMPLETED/CANCELLED/REJECTED, `releaseSourceRepair` skips the release. The technician stays listed on the closed repair; the edit itself proceeds.
- **Why accepted:** reopening a closed repair is strictly worse; availability maps already treat finished repairs as free, and the technician can be removed manually.
- **Revisit if:** operators report stale technicians on closed repairs, or a downstream report counts them.

### A6. Stop source-conflict can leave a technician unassigned until a retry
- **Where:** `workOrderInterruptionHandlers.js` (release-first stop + source-conflict retry/compensation).
- **What:** a rare double failure (source save conflicts twice after a successful release, compensation also conflicts) leaves the pulled technicians on neither record. The user sees a conflict/compensation warning.
- **Why accepted:** the alternative (absolute snapshot retry) could resurrect deleted rows or clobber concurrent edits; the retry converges and the warning tells the operator to check.
- **Revisit if:** the warning is observed without a successful retry, or a technician-count mismatch is reported.

### A7. Pool-path release-first can leave a transient orphan until retry
- **Where:** `workOrderInterruptionHandlers.js` (pool path, `returnTechsToJob: false`).
- **What:** if the target release succeeds but the source save fails for a non-conflict reason, the technicians are off the target and the source is unchanged until the user retries.
- **Why accepted:** the pool path must record `returned_to_pool` truthfully; the retry re-runs the release as a no-op and settles the source. An error toast is shown.
- **Revisit if:** non-conflict source failures are observed in practice.

### A8. A repair transfer with no resolvable id skips the release and rollback
- **Where:** `workOrderEdit.js:405` (`releaseSourceRepair` returns `null` when `!targetId`).
- **What:** a repair transfer without `id`/`_id`/`request_no` is skipped entirely (no release, no rollback). Previously it attempted an absolute write.
- **Why accepted:** safer than an id-less write; no current caller produces an id-less repair transfer.
- **Revisit if:** such a transfer is observed.

---

## B. Deferred minors (quality/coverage; no confirmed user-facing trigger)

| # | Item | Where | Why deferred |
|---|---|---|---|
| B1 | Edit-completion duration uses the live `StartTimestamp`, not a modal-edited start | `workOrderEdit.js:846-855` | Requires editing the start **and** a concurrent log; end time is payload-based |
| B2 | The live-log diff uses `JSON.stringify` (order-sensitive) | `workOrderEdit.js:846` | A reorder would only cause a spurious (still live-correct) recompute |
| B3 | Rollback `onRepairChanged` emits the pre-rollback `updated_at`; not directly tested | `workOrderEdit.js:913-918` | Followed by a DB refetch; CAS protects data |
| B4 | Reason assignment asymmetry (WO leg vs repair leg); `woSkipped`/`repairSkipped` returned but unused | `workOrderInterruptionHandlers.js:500-501`, `:649-651` | Same toast copy for both transient codes |
| B5 | TZ-sensitive test assertion (`toBe('17:00')`) | `workOrderEdit.test.js` (ISO EndTime test) | Suite convention is `TZ=Asia/Bangkok`; could be pinned with fake timers |
| B6 | A skipped finished repair release is console-only (no operator toast) | `workOrderEdit.js:429` | The edit success toast does not claim a release |
| B7 | The double-conflict **skipped** path has no reason-based warning (only the generic conflict) | `workOrderInterruptionHandlers.js:964-970` | Technicians remain safely on the un-released leg |
| B8 | Completion with zero live logs writes `Interruption_Logs: []` | `workOrderEdit.js:834-841` | Readers normalize; no behavior change |
| B9 | The no-`logId` legacy retry test title still says "aborts" although it now also compensates | `workOrderInterruptionHandlers.test.js` | Cosmetic |
| B10 | `releasedForThisStop` guard in the retry is defense-in-depth (unreachable today) | `workOrderInterruptionHandlers.js` | Harmless; documents intent |

---

## C. Non-code open items

1. **Cloudflare API token rotation** — a token was exposed in chat. The maintainer must delete/roll it in the Cloudflare dashboard and update the GitHub Actions secret `CLOUDFLARE_API_TOKEN`. **Status:** pending (owner: maintainer).
2. **Learning-harvest candidates (4)** — pending accept/edit/skip:
   - query filter/order guards (restricted columns);
   - modal snapshot + live merge (whole-array writers);
   - TZ-pinned tests for local-date logic;
   - like-for-like idempotency keys for retries.

---

## D. Revisit policy

- Reopen an item only when its **revisit condition** is observed in production/tests, or the maintainer explicitly asks.
- Reopening requires: a concrete trigger, a plan in `docs/superpowers/plans/`, a **worktree** (policy B approved 2026-12-12), a RED regression test, and a final review.
- If an item is fixed, remove it from this file (or mark it fixed with the commit SHA) in the same change.

## E. References

- `docs/superpowers/reports/2026-12-11-bug-hunt-c.md` — the sweep that produced this list.
- `docs/superpowers/plans/2026-12-11c-bugfixes.md` — the fixes that closed the rest.
- `docs/superpowers/reports/2026-12-11-bug-hunt-b.md` — the prior sweep and its residuals.