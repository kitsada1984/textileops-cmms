# bug-hunt report: GemmaKnitCmms (team sweep, 2026-12-10)

**Method:** 5 finder subagents (one per lens: logic, error handling, edge cases, concurrency, API misuse), then 2 adversarial verifier subagents. Read-only; no code changed. HEAD `b156944`.
**Result:** 22 candidates after finder self-refutation → verifiers confirmed **6**, refuted **16** (finders also refuted 35 locally).

## Verdict

The recently hardened paths (needle stock CAS, migration markers, PM schedule versioning, token_version, local dates) survived adversarial verification: the stock/PM/delete logic itself produced no confirmed data-loss bug. The confirmed findings are mostly **work-order concurrency** on whole-array fields and two **derived-field/write-failure** issues. The scariest is the daily-log/interruption whole-array overwrite: two devices silently lose each other's progress logs, and the sibling handlers already show the guard that these two lack.

## Scorecard

| Lens | Score (0-5) | Summary |
|---|---|---|
| Logic | 4/5 | recent fixes hold; one stale derived `Status` write |
| Error handling | 3/5 | PM persist still swallows non-conflict write failures |
| Edge cases | 4/5 | PO zero/blank qty reopens as 1 |
| Concurrency | 2/5 | daily-log and manual-interruption lost updates; blob-only path unguarded |
| API misuse | 4/5 | D1 `.single()` collapse is latent only; no live trigger |

## Findings

### [MEDIUM] Daily-log save/delete overwrite the whole `DailyLogs` array from a stale snapshot
- **Lens:** Concurrency
- **Where:** `src/features/workorders/workOrderDailyLogHandlers.js:165,176` (save), `:309,376` (delete); payload built at `:49-150`; `saveJob` → `useEntity.save` → `api.update` (no CAS).
- **Trigger:** Devices A and B both render a job with `DailyLogs=[L1]`. A appends L2 and saves `[L1,L2]`. B (stale) appends L3 and saves `[L1,L3]`. L2 is silently lost. Delete has the same class.
- **Why it matters:** Progress history disappears; the `Comment` sync also rewrites stale text. No cross-device guard (the in-flight sets are single-browser only).
- **Fix:** Re-read the live job (`WorkOrderAPI.get`) before building the payload — the pattern `quickStatusChange` already uses — and/or append/delete by log id server-side with an `updated_at` CAS.
- **Effort:** S–M

### [MEDIUM] Manual interruption builds `Interruption_Logs` from the stale snapshot
- **Lens:** Concurrency
- **Where:** `src/features/workorders/workOrderInterruptionHandlers.js:750,772-776`; the sibling `start/stop/delete` all call `readLiveSourceJob` (`:109-124`), this one does not.
- **Trigger:** A starts an interruption (saves `[I1,I2]`); B submits a manual add from a stale `[I1]` snapshot → writes `[I1,I3]`; I2 and its technician/accounting effects vanish.
- **Why it matters:** Lost interruption entries corrupt downtime/technician accounting.
- **Fix:** Call `readLiveSourceJob` before reading `getJobInterruptions`, mirroring the siblings; pass `workOrderApi` from the caller.
- **Effort:** S

### [MEDIUM] `persistScheduleItems` swallows non-conflict write failures and reports success
- **Lens:** Error handling
- **Where:** `src/components/pm/monthlyScheduleSync.js:209-213` (only `PM_SCHEDULE_CONFLICT` rethrows; everything else is `console.warn` + `return jsonStr`); caller dispatches as success at `PMMonthlyScheduleView.jsx:358-360`.
- **Trigger:** A PM sync while the cloud write fails for a transient non-conflict reason (`updateCas` network error, `update` error, non-UNIQUE create error). The UI shows the month updated; the `appconfigs` row was never written; the change disappears on reload with no user-facing error.
- **Why it matters:** Silent loss of PM progress exactly when connectivity is flaky (the case the CAS work targets).
- **Fix:** Rethrow non-conflict errors (or return `{ persisted: false }`) so the caller can surface failure; keep the unique-conflict retry.
- **Effort:** S

### [LOW] Grade-only save overwrites a concurrent stock change's `Status`/metadata
- **Lens:** Concurrency / Logic
- **Where:** `src/api/entities.js:1560-1576` (preserveStock deletes only `Quantity` from the payload), caller `src/features/needlestock/needleSetModals.jsx:690-734`.
- **Trigger:** Set `Quantity=0, Status='หมดสต็อก'`; A issues → `Quantity=200, Status='พร้อมใช้งาน'`; B submits a grade-only edit from the stale snapshot → writes `Status='หมดสต็อก'` and stale remarks over A's row. Quantity stays 200 but the badge/metadata skew and do not self-heal.
- **Why it matters:** Misleading stock status until the next stock write; audit fields drift.
- **Fix:** For preserveStock, drop `Status` (and fields not intentionally edited) from the payload, or merge only the edited grade/condition fields from a live read.
- **Effort:** S

### [LOW] Blob-only stock writes have no CAS at all
- **Lens:** Concurrency
- **Where:** `src/api/entities.js:1627` (absolute `NeedleSetAPI.update`) and `:1673` (`mirrorNeedleSetToConfig`, read-modify-write) in the `missingRow`/migration-failed path.
- **Trigger:** A needle set lives only in the legacy blob (table absent or migration upsert failing); two devices issue concurrently against the same base quantity; the mirror's last-writer-wins drops one delta while both ledger rows book balances.
- **Why it matters:** Stock/ledger divergence, but only in a degraded deployment (the migrated path is guarded).
- **Fix:** Fail closed with `NEEDLE_STOCK_CONFLICT` when no row can be CAS'd, or implement a blob-level version CAS.
- **Effort:** S (reject) / M (blob CAS)

### [LOW] PO line `Qty: 0` / blank reopens as `1`
- **Lens:** Edge cases
- **Where:** `src/features/purchasing/purchaseOrderUtils.jsx:92` (`Qty: Number(item.Qty) || 1`), also `:120`.
- **Trigger:** A saved PO line with `Qty: 0` (or blank, stored as 0) is re-opened via `parsePOItems`; the line shows Qty 1, inflating `calculatePOTotals` and the export, and `isPOItemFullyApplied` can mark it applied after one unit.
- **Why it matters:** Total inflation and false "fully applied" on zero/cancelled lines; cosmetic otherwise.
- **Fix:** `const q = Number(item.Qty); Qty: Number.isFinite(q) ? q : 1` (preserve a genuine 0).
- **Effort:** S

## Backlog (leverage-sorted)

1. `[MEDIUM/S–M]` Daily-log save/delete lost update — re-read live + CAS (concurrency)
2. `[MEDIUM/S]` Manual interruption lost update — use `readLiveSourceJob` (concurrency)
3. `[MEDIUM/S]` PM persist swallows non-conflict failures — surface/retry (error handling)
4. `[LOW/S]` preserveStock stale `Status` — drop non-edited fields (concurrency)
5. `[LOW/M]` Blob-only stock writes unguarded — fail closed or blob CAS (concurrency)
6. `[LOW/S]` PO zero/blank qty → 1 (edge cases)

## Refuted (16)

A4 delete-vs-migration resurrection (marker gate makes it self-contradictory), A5 concurrent blob deletes (no post-marker consequence), A6 PM rows without `updated_at` (single self-healing write), A8 phantom stock conflict (D1 returns errors, never throws), A9 `create` without `updated_at` (DB default covers it), B2 total-amount semantics (intended), B3 NaN cells (no import path), B4 `days_since_last` (auto-derived/clamped, no input), B5 missing-table conflation (fail-closed is the design), B7 broad unique regex (only UNIQUE(key) exists), B8 D1 `.single()` collapse (no caller relies on the throw), B9 legacy-success cloud flag (returns before the throw).

## Not checked

- No real multi-device E2E; concurrency findings come from code paths and sibling-handler comparison.
- Production data (O6 PM dedupe `Serial_OLD`) not queried.
- Performance/load, Google Apps Script, and Worker files outside `functions/api/d1/query.js`.
- Probes were not needed; no test files were created or left behind.