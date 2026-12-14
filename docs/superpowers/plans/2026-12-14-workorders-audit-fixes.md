# Work Orders audit — Round 2 fix plan (2026-12-14)

Scope: Work Orders tab `records` only. BUG IDs refer to `BUG_LOG.md` (32 confirmed:
critical 1, high 8, medium 16, low 7). Order: severity, then coupling.

Principles: minimal diff, no refactor/rename, one shared helper per rule, regression test
that fails before / passes after, no test weakening, no business-rule change without the
approval listed below.

## Approved decisions (2026-12-14)

- **G1:** tag wins whenever a valid `<!--DAILY_LOGS:-->` tag exists; the first save on a
  column-only row seeds a tag from the column + new entries.
- **G2:** allow cancellation from the existing surfaces but always require a reason; quick
  status routes CANCELLED to the reason modal; CANCELLED is removed from the create/edit
  status selects (cancellation stays available from the table quick status and the daily-log
  cancel modal); cancel closes active interruption logs; cancelling a COMPLETED row is
  allowed but clears completion metrics; reopening from CANCELLED clears them too.
- **G3:** block and explain — approve requires `target_req_id`; create/quick-status block a
  busy technician or an unknown repair list.
- **G4:** rollback the just-created work order when the interruption link fails; keep the
  source log active so the user retries the flow.
- **G5:** shared fixes allowed (`repairLifecycle.js`, `useEntity.js`).
- **G6:** add a cancelled card/line to the printed report.

## Original approval gates (record)

| # | Bugs | Decision | Options | Recommendation |
|---|---|---|---|---|
| G1 | BUG-001 | Which daily-log store wins when both exist | A) tag wins whenever a valid tag exists; first save seeds a tag from column+new entries. B) union column+tag by id, newest wins. C) keep column authoritative and start writing it again. | **A** — smallest, fixes column-only and column+tag rows; legacy tab still open writes only the column and would be ignored (mixed-version window). B is safer for mixed versions but needs tombstones for deletes. C changes persistence on every row and needs a schema/permission review. |
| G2 | BUG-019, BUG-005, BUG-025, BUG-006 | Cancellation policy bundle | A) CANCELLED only from the daily-log reason modal; remove it from quick/edit/create selects; cancel closes active interruption logs; cancelling a COMPLETED row is rejected ("reopen first"); reopen from CANCELLED clears completion metrics. B) Allow quick cancel but require a reason prompt; allow cancelling completed rows and clear their metrics; close logs; same reopen rule. C) Keep current paths, only add the reason/log. | **A** — one cancellation path, preserves the documented reason + audit log, and avoids silently discarding a completed job. |
| G3 | BUG-007, BUG-012, BUG-024 | Safety guards | A) Approve CTA requires an explicit `target_req_id` (no machine fallback); create and quick-status re-check availability and block when a tech is busy or the RR list is unknown (banner explains). B) Same but warn instead of block. C) Only fix the display, keep current writes. | **A** — matches the 1-tech-1-machine invariant and the routing module's rule. |
| G4 | BUG-013 | Failed interruption link after create | A) Retry once from a fresh source read; if it still fails, keep the pending link in `localStorage` and retry on the next WorkOrders mount, with a warning. B) Delete the just-created WO and keep the source log active so the user retries the whole flow. C) Keep current clear-and-warn. | **A** — no destructive delete; the link self-heals on the next visit. |
| G5 | BUG-022, BUG-023 | Shared-file changes | A) Approve touching `modules/repair/repairLifecycle.js` (version-aware sync abort) and `hooks/useEntity.js` (no ghost re-add). B) Keep shared files untouched: WO-only mitigation (abort stale sync from the WO side; WO-only ghost cleanup). C) Defer these two bugs. | **A** — both root causes live in the shared code; B leaves the repair list able to revert a newer reopen. |
| G6 | BUG-029 | Printed report cancelled bucket | A) Add a "ยกเลิก" card + LINE line and keep total inclusive. B) Relabel the three cards "ไม่รวมยกเลิก". C) Exclude cancelled from total. | **A** — reconciles the printed KPI without changing the data shown. |

Everything else is a pure defect fix (no business-rule change) and proceeds without a gate.

## Fix groups

### P1 — Persistence & export (BUG-001, 002, 026, 027, 028, 029)

| Bug | Why chain (root) | Options | Chosen / impact | Same pattern |
|---|---|---|---|---|
| 001 | New log is written to the Comment tag → decode prefers the stale `DailyLogs` column → the tag is dropped → the next save rebuilds it from the column. The column was made UI-only in `f044662` but reads were not switched. | G1 | G1-A. Affects `decodeWorkOrderFromDb` + `getJobDailyLogs`; no schema change. | `getJobDailyLogs` and repair-sync `parseLogsArray` both read the decoded field. |
| 002 | Export sends `rows=filteredJobs`; the guard compares against `totalCount`, but the caller passes the same filtered length. | pass `effectiveTotal` vs `allJobs.length` | `effectiveTotal` (respects `showDeleted`). | Other callers already pass the unfiltered total; document the contract in the component. |
| 026 | ID is derived from a client list; two clients can compute the same sequence; the unique index rejects the loser with a raw message. | retry once vs server-side sequence | Retry once from a fresh `WorkOrderAPI.list()` on a unique-`WO_ID` error; map to a Thai message. No schema change. | Any future client-side business ID; note in `generateJobId`. |
| 027 | Cascade deletes each linked RR in a per-item catch that only warns; the caller toasts success regardless. | partial-failure warning vs abort | Return `{deleted, failed}` and show one warning naming the survivors. Also stop treating a failed RR list as "no links". | Same cascade pattern in `confirmAndRemoveJob`. |
| 028 | Parent/child prop names diverged; the child falls back to its own key, so the parent's state/handlers are dead. | wire props vs remove dead state | Wire `isFilterOpen`/`onToggleFilterOpen` to the type-panel state and delete the unused status/cause open props (one accordion controls the whole body). | Check other accordion call sites for the same prop drift. |
| 029 | Summary counts partition non-cancelled rows while `total` includes cancelled. | G6 | G6-A. | LINE summary text uses the same counts. |

### P2 — Interruption correctness (BUG-003, 007, 008, 010, 011, 013, 017, 032)

| Bug | Why chain (root) | Options | Chosen / impact | Same pattern |
|---|---|---|---|---|
| 003 | Target release commits → source save fails with a non-conflict error → the non-conflict branch rethrows before `sourceSaved` → no compensation. | compensate on all failures vs only conflicts | Compensate the released target in the non-conflict/outer failure path; warn if compensation also fails. Recovery by retry remains possible. | `releaseInterruptionTargets` is shared by stop/delete; apply the same guard. |
| 007 | `linkedReq` falls back to a machine match; the approve CTA uses it. | require `target_req_id` vs tighten status filter | G3-A: require `target_req_id` for approve; machine match stays display-only. | Routing module already has the exact rule; reuse its helper. |
| 008 | Table action gate lacks `!isCompleted`; manual add has no finished guard. | hide action vs allow with recompute | Hide on completed (match card) + reject manual add on finished rows. | Card gate test already exists; add a row-cell test. |
| 010 | UI state is set after the source save; later failure rollback + state restore share a try whose catch only warns. | re-read live row vs force-refresh | Re-read the live source on rollback failure, move `setInterruptionJob` out of the try, warn "อาจเริ่มไปแล้ว". | Same rollback shape in stop/delete interruption. |
| 011 | Target RR resolves only from the page list / list(); unresolved id returns not-released and the success toast fires. | getById fallback vs skip | Resolve by `target_req_id` (`getById`), and mark skipped/warn when still unresolved. | Stop's target WO branch already uses a live read. |
| 013 | Link helper swallows failures; caller clears the pending link. | G4 | G4-B: on a failed link, delete the just-created WO, keep the source log active, and abort with a clear retry message. | `linkInterruptionTargetJob` is the only link path. |
| 017 | Manual minutes validate only `>0`. | clamp vs reject | Reject with a warning when `mins > elapsed` (and require finite/positive). | Completion duration math already clips shift minutes; do not change it. |
| 032 | Seeding effect depends on live technicians, not only open/job id. | split effect vs dirty ref | Re-seed only on modal open/job identity; keep user ticks when the live list changes. | Check the daily-log modal's equivalent effect. |

### P3 — Status / edit lifecycle (BUG-004, 005, 006, 009, 014, 015, 016, 019, 020, 021, 025, 030, 031)

| Bug | Why chain (root) | Options | Chosen / impact | Same pattern |
|---|---|---|---|---|
| 004 | `needsDurationCalc` is effectively always true for completed rows (`datesChanged` from `DateStart`), so editing a comment recomputes and overwrites `Duration`. | gate on actual date change vs preserve stored duration | Recompute only on a real completion transition or when the start/end values actually changed; otherwise keep the stored `Duration`/text. | `recomputeDurationForEdit` and the completion path share `buildCompletionDurationFields`; add a legacy-row test. |
| 005/025 | Reopen is keyed on `isCompleted` only; cancel-after-complete keeps stamps; a stale cancel re-reads only the version. | G2 | G2-B: cancelling a completed row is allowed but clears completion metrics; reopen from CANCELLED/COMPLETED clears metrics via `isFinishedStatusValue`. | Quick status, edit, daily log all use the same reopen helper; consolidate the predicate. |
| 006 | Cancel never closes active interruption logs. | G2 | G2-A: close at the cancel timestamp and include them. | Completion already closes; reuse `closeActiveInterruptionsAt`. |
| 009 | Edit always writes technicians from the modal snapshot; live merge ignores them. | live adoption + delta vs always-live | Dirty tracking: if `editTechs` equals the snapshot, keep the live list; otherwise apply the user's add/remove delta to the live list. Preserve intentional removal (existing test). | Daily-log handler already has `haveSameTechnicians`; extract/reuse. |
| 014 | Rollback failures are console-only; RR rollback notifies even on failure. | aggregate warning vs silent | Aggregate failed restores into one warning; only call `onRepairChanged` after a successful rollback. | Transfer release path has the same structure. |
| 015 | IN_PROGRESS guard gated by `!isCompleted`. | any transition vs only reopen | Apply to every transition into IN_PROGRESS. | Same guard in create (BUG-024). |
| 016 | Lock is taken after the live read. | lock before await vs button debounce | Module-level in-flight set before the first await, release in `finally` (same shape as quick status). | Quick status already has `inFlightQuickStatus`. |
| 019 | Cancel paths bypass the reason/log. | G2 | G2-A: only the daily-log reason modal can cancel. | Create/edit/table selects share `WORK_ORDER_STATUS_OPTIONS`; introduce a non-cancel option list for selects. |
| 020 | Open KI confirm box is treated as confirmed on the next submit. | block submit vs disable button | Block form submits while `pendingSubmitConfirm` is true. | Confirm box is the only 2-step guard. |
| 021 | Raw vs canonical status comparison. | canonicalize both vs normalize on read | Canonicalize both sides and write canonical. | Anywhere comparing `Status` strings should use the canonical helper. |
| 030 | Hours parse accepts negative/non-finite. | clamp vs reject | `Number.isFinite && >= 0`, else null. | Check other numeric free-text fields in the modal. |
| 031 | `availableYears` ignores `showDeleted`. | filter vs count all | Filter with the same visibility set. | `yearCounts` already does it. |

### P4 — Shared sync (BUG-022, 023) — gated by G5

| Bug | Why chain (root) | Options | Chosen / impact | Same pattern |
|---|---|---|---|---|
| 022 | `buildPatch` derives status/tech/durations from the caller snapshot; retry re-reads only the repair. | version-aware abort vs serialize | Pass the WO `updated_at`; abort/adopt when the live repair is newer than the WO sync baseline. | PM sync already re-reads inside its loop; follow that shape. |
| 023 | Live read swallows missing-row; rollback re-adds a row that vanished. | shared hook vs WO-only | Detect `isMissingRowError`, abort with a deleted-row toast, and stop the rollback re-add. | `readLiveTargetJob` already uses `isMissingRowError`. |

### P5 — Availability guards (BUG-012, 024) — gated by G3

| Bug | Why chain (root) | Options | Chosen / impact | Same pattern |
|---|---|---|---|---|
| 012 | RR list failure leaves `repairRequests=[]` and no error state; availability sees everyone free. | banner + block vs bias-to-busy | Report the failure with retry and block create/IN_PROGRESS while the RR list is unknown. | `dataLoadErrors` store already exists (Batch 12). |
| 024 | Create checks only tech count. | live re-check vs selection-only | Re-check the live availability map before create; block busy techs with the same message as quick status. | Quick status already does it. |

## Regression-test plan

Each bug gets a focused test that fails on the current code:
- pure helpers: Vitest unit tests (`workOrderEdit`, `workOrderDailyLogHandlers`, `workOrderInterruptionHandlers`, `workOrderFilters`, `entities`).
- modals: Testing Library interaction tests (create/edit/complete/daily-log/interruption/report).
- persistence: `entities` decode/encode tests with both `DailyLogs` column and tag.
- concurrency: deferred-promise tests for double submit and stale snapshots.
- no test may be skipped, weakened, or deleted.

## Execution order

1. P1 (critical/high data + export) — BUG-001 first, then 002, 026, 027, 028, 029.
2. P3 lifecycle (004, 005/025, 006, 009, 014, 015, 016, 019, 020, 021, 030, 031).
3. P2 interruption (003, 007, 008, 010, 011, 013, 017, 032).
4. P5 availability (012, 024), then P4 shared sync (022, 023) if G5 approves.
5. Full gate + Round 4 re-hunt; repeat until 1 clean round or 10 rounds.
