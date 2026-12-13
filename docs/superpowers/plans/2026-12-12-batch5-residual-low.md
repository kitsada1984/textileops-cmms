# Batch 5 — Residual LOW Fixes: Transfer Warning, Daily-Log Guard, Live Completion Duration (2026-12-12)

> **For agentic workers:** implement task-by-task (`subagent-driven-development` or inline). Every task is independently reviewable and must end GREEN on its own tests. Steps use `- [ ]` checkboxes.

**Date:** 2026-12-13 (plan authored for the 2026-12-12 hunt, Batch 5)
**Worktree:** `/home/kitsada/Documents/opencode/GemmaKnitCmms-batch5` (branch `fix/2026-12-12-batch5`)
**HEAD at plan time:** `fda8c89` (`test: close the Batch 3 test-hygiene gaps`)
**Spec:** `docs/superpowers/reports/2026-12-12-bug-hunt-d.md` (findings A4, A5, A6 — all LOW)
**Predecessors:** `docs/superpowers/plans/2026-12-12-batch1-high-risk.md`, `…batch2-stock-purchasing.md`, `…batch3-repair-pm.md`, `…batch4-reliability.md`; `docs/superpowers/reports/2026-12-12-accepted-risks.md`; `.lattice/learnings/operational-learnings.md`.

## Objective

Close the last three LOW findings from the 2026-12-12 hunt without changing any behavior outside their Bug Contracts. All three are “the UI tells a small lie after a concurrent change” defects:

1. A4 — an edit-transfer source release that loses its CAS race is silently skipped, then the edit reports plain success; the technician can remain on both the source and the target.
2. A5 — deleting a daily log that another device already deleted still saves a no-op whole row (bumping `updated_at`) and toasts success.
3. A6 — completing a work order closes interruptions from the live row but computes the duration from the stale `allJobs` snapshot; an interruption added after the list refresh is closed but not counted.

Fixes are deliberately narrow: collect-and-warn, return-before-save, and recompute-only-on-diff. No payload shape, status, write path, schema, or success/failure contract changes outside the three contracts below.

**Baseline verified at plan time:** `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderEdit.test.js src/features/workorders/workOrderDailyLogHandlers.test.js src/features/workorders/workOrderSubmitHandlers.test.js` → **3 files / 103 tests passed**; worktree clean at `fda8c89`.

## Scope

**In scope (3 findings, 3 tasks)**

| Task | Finding | Area |
|---|---|---|
| 1 | A4 | Edit-transfer skipped source release is reported with a reason-named warning |
| 2 | A5 | Deleting a missing daily log returns before any save |
| 3 | A6 | Completion duration is recomputed from the live interruption logs when they differ |

**Explicitly out of scope:** every other finding in `2026-12-12-bug-hunt-d.md` (A1–A3, B1–B22), every item in `docs/superpowers/reports/2026-12-12-accepted-risks.md` (A1–A8, B1–B10), and everything already fixed in Batches 1–4. Do not opportunistically fix siblings; if a change requires touching one, stop and report. In particular:

- **A4:** do not change the warn-and-continue contract, do not abort the edit, do not roll back a skipped source, do not warn for the finished-repair skip (accepted-risk B6), and do not alter release payloads/CAS/statuses.
- **A5:** do not change `saveDailyLog`, daily-log payload shaping/status reconciliation, or the conflict-retry semantics for entries that still exist.
- **A6:** do not change the complete-modal preview memo (`WorkOrders.jsx`), `buildCompleteModalState`, end-date validation, or recompute for any difference other than interruption logs.

## Context — the three residuals and why they are LOW-risk

1. **A4 (double assignment after a CAS race).** `releaseTransferredSources` releases each source WO with `saveJob(..., { expectedUpdatedAt })`; a `RECORD_CONFLICT` is caught, logged with `console.warn`, and the release is skipped (never rolled back), then the target save proceeds and the success toast says the edit succeeded. `releaseSourceRepair` does the same for repairs. The trigger is narrow (another device must edit the source in the read→save window), the behavior is already test-locked as “warn and continue”, and the impact is an availability/report inaccuracy on two rows — no stock, ledger, or configuration loss. The fix is one additional, reason-named warning after success.
2. **A5 (no-op whole-row write).** `deleteDailyLog` rebuilds the whole job from the live row; when the requested entry is already gone, `deletedEntry` is `null`, the rebuilt `DailyLogs` equals the live value, but the handler still calls `saveJob` (new `updated_at`, fresh CAS token) and shows “ลบ…เรียบร้อย”. The trigger is a repeated/stale delete; the impact is a misleading success plus a needless version bump. The fix is an early return with an informational toast.
3. **A6 (closed-but-uncounted interruption).** `completeJob` re-reads the live row and closes active interruptions there (the closed list is what gets saved), but it uses the parent-computed `compCalcDuration` memo, whose input is the `allJobs` snapshot. If an interruption was added after that snapshot, it is closed on the row yet excluded from `LostDurationHours`/net hours. The trigger needs a concurrent interruption between modal open and confirm; the impact is a duration/KPI error on one job. The fix mirrors the edit path’s existing JSON-diff recompute.

All three fixes are additive, testable with pure handler tests, and require **no** migration, new dependency, API change, or new status.

## Global Constraints

- **Preserve existing behavior 100%** outside the three Bug Contracts. No change to payload shapes, field names, toasts (other than the two new toasts specified for A4/A5), status transitions, CAS/persistence semantics, or failure/rollback paths.
- **Bug Contract + RED → GREEN.** Every production task starts with a failing test asserting the correct new behavior, then the minimal fix, then the whole suite.
- **No weakened, skipped, deleted, or `.only` tests.** Test mocks may be *completed* (e.g. add `warning`/`info` spies to an existing toast object), never loosened.
- **Dual-key fields write both keys** when a record has both (`Technicians`/`Tech`, `ProblemCause`/`problem_cause`, `RollNo`/`roll_no`, `DailyLogs`/`daily_logs`), per `AGENTS.md` §2.3. These tasks must not create a new one-sided write.
- **Per-record locks keyed by the parent** (`jobKey`, `request id`), never by sub-entry, per `AGENTS.md` §2.4. Do not change `inFlightDailyLogDeletes`.
- **Live read before write.** Read the row immediately before computing a patch/version; abort cleanly on missing rows (`isMissingRowError` for PostgREST `PGRST116`). A5’s guard must use the live-rebuilt `deletedEntry`, not the modal snapshot.
- **Date/time arithmetic stays local-time and TZ-pinned:** run local tests with `TZ=Asia/Bangkok npx vitest run <files>`.
- **Final gate (all three, after the last edit):** `npm run lint` (0 errors), `npm test` (100% pass, zero skipped), `npm run build` (clean Vite build).
- **Worktree policy B:** all work stays in this worktree/branch. **Never `git push`** (or tag/bump the version) without explicit approval. One commit per task.
- **No new dependencies. No DB migrations.** All guards use existing fields (`updated_at`, `Interruption_Logs`, `DailyLogs`) and existing toasts.
- **Reserve the copy/identifiers below verbatim:** `RECORD_CONFLICT`, `คืนช่างจากงานต้นทางไม่สำเร็จ`, `ไม่พบรายการบันทึกประจำวัน`, `รายการนี้อาจถูกลบไปแล้ว`.
- Line numbers below are from HEAD `fda8c89`; re-confirm before editing (they may move).

---

### Task 1: A4 — Warn with the source name when an edit-transfer release is skipped

**Finding:** A4. **Effort:** S.

**Files**
- Modify: `src/features/workorders/workOrderEdit.js` (`releaseSourceRepair`, `releaseTransferredSources`, `saveEditJob`, one private formatter)
- Test: `src/features/workorders/workOrderEdit.test.js` (extend the existing CAS/repair-release describes)

**Bug Contract**
- **C:** an edit transfers technicians away from one or more busy sources; while `releaseTransferredSources` runs, a source release loses its CAS race — a WO `saveJob` rejects `{ code: 'RECORD_CONFLICT' }`, or a repair `updateRepairFn` rejects `{ code: 'RECORD_CONFLICT' }` — and the edit’s target save subsequently **succeeds**.
- **P:** the edit behaves exactly as today (the conflicted source release is skipped with `console.warn`, the target row is saved with its live version, the success toast is shown, no error toast, the skipped source is **not** rolled back and no absolute retry happens), **and** after the success toast the user sees exactly one `toast.warning('คืนช่างจากงานต้นทางไม่สำเร็จ', <body>)` whose body names every skipped source (WO: `Job_ID`; repair: `request_no`, prefixed `ใบแจ้งซ่อม`). If no release was skipped, no warning is emitted.
- **Preserved:** non-conflict release failures still abort the edit and trigger the existing rollback + error toast; the existing conflict warn-and-continue contract; the succeeded-transfer arrays and rollback loop; release payloads, CAS tokens, statuses, PM/repair reverse syncs; the finished-live repair skip stays console-only (accepted-risk B6) and emits **no** warning; `releaseSourceRepair`’s `null` return contract for both skip reasons.

**Exact RED tests** (`src/features/workorders/workOrderEdit.test.js`)

1. **Extend** `it('saveEditJob: a source-release conflict warns and continues instead of failing the edit', …)` (current line ~752).
   - Add `warning: vi.fn()` to the `toast` object.
   - Keep every existing assertion unchanged: `saveJob` called twice (`wo-src2` release CAS `'S1'`, then target `wo-dst2` CAS `'U1'`), `warnSpy` called, `toast.success` called, `toast.error` not called.
   - Add:
     - `expect(toast.warning).toHaveBeenCalledTimes(1)`
     - `expect(toast.warning).toHaveBeenCalledWith('คืนช่างจากงานต้นทางไม่สำเร็จ', expect.stringContaining('JOB-SRC2'))`
     - `expect(toast.success.mock.invocationCallOrder[0]).toBeLessThan(toast.warning.mock.invocationCallOrder[0])` (success first)
     - `expect(saveJob).toHaveBeenCalledTimes(2)` (the skipped source is not rolled back; no extra write)
   - **RED at HEAD:** `toast.warning` is never called.
2. **Add** `it('saveEditJob: a source-repair release conflict warns with the request number and still saves the edit', …)` (same describe).
   - `warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})`; `toast = { success, error, info, warning: vi.fn() }`.
   - `sourceRepair = { id: 88, request_no: 'RR202611-088', status: 'IN_PROGRESS', technician_name: 'ช่างB' }`; `targetWo = { id: 'wo-dst-rr', Job_ID: 'JOB-DST-RR', Status: 'IN_PROGRESS', Technicians: '' }`.
   - `saveJob = vi.fn().mockResolvedValue({})`; `updateRepairFn = vi.fn().mockRejectedValue(conflict())`; `repairRequestApi = { get: vi.fn().mockResolvedValue({ ...sourceRepair, updated_at: 'R1' }), update: vi.fn() }`.
   - `techAvailabilityMap = { ช่างB: { isBusy: true, machineMc: 'SA-303', source: 'REPAIR', jobId: 88, jobRecord: sourceRepair } }`; `repairRequests: [sourceRepair]`; `allJobs: [targetWo]`; `notifyFn` resolves `{ ok: true, sentCount: 0, recipientsText: '' }`.
   - Assert:
     - `expect(saveJob).toHaveBeenCalledTimes(1)`; saved row is `wo-dst-rr` with `Technicians: 'ช่างB'`.
     - `expect(updateRepairFn).toHaveBeenCalledWith(88, expect.objectContaining({ status: 'WAITING_TECH' }), { expectedUpdatedAt: 'R1' })`
     - `expect(repairRequestApi.update).not.toHaveBeenCalled()` (no absolute fallback).
     - `expect(toast.success).toHaveBeenCalled()`; `expect(toast.error).not.toHaveBeenCalled()`.
     - `expect(toast.warning).toHaveBeenCalledWith('คืนช่างจากงานต้นทางไม่สำเร็จ', expect.stringContaining('RR202611-088'))`; success call order before warning.
   - **RED at HEAD:** no warning; the edit otherwise succeeds exactly as asserted.
3. **Extend** `it('releaseSourceRepair: a RECORD_CONFLICT is warned and skipped with no absolute fallback', …)` (current line ~1556).
   - Add `const onReleaseSkipped = vi.fn()` and pass it to `releaseSourceRepair`.
   - Add `expect(onReleaseSkipped).toHaveBeenCalledTimes(1)` and `expect(onReleaseSkipped).toHaveBeenCalledWith(expect.objectContaining({ reason: 'RECORD_CONFLICT', source: sourceRepair }))`.
   - Keep `result === null`, no `repairRequestApi.update`, no `onRepairChanged`.
   - **RED at HEAD:** the callback is never invoked.
4. **Extend** `it('releaseSourceRepair: skips the release when the live repair was finished by another device', …)` (current line ~1587).
   - Pass `onReleaseSkipped = vi.fn()`; assert `expect(onReleaseSkipped).not.toHaveBeenCalled()`.
   - Green at HEAD; this locks the accepted-risk-B6 decision (finished skip is not a conflict warning).
5. **Lock “no warning on success”** in `it('saveEditJob: releases transferred source work orders from the live row with their version', …)` (current line ~716): add `warning: vi.fn()` to its `toast` and `expect(toast.warning).not.toHaveBeenCalled()`.
   - Green at HEAD; prevents a future over-eager warning.

**Implementation steps (ordered)**

- [ ] 1. `releaseSourceRepair({ …, onReleaseSkipped = null })`: add the option. In the `if (!updatedRecord && updateError?.code === 'RECORD_CONFLICT')` branch (current lines 478–483), call `onReleaseSkipped?.({ source: sourceRepair, reason: 'RECORD_CONFLICT', error: updateError })` immediately before `return null`. Keep the existing `console.warn`. Do **not** call it on the finished-live branch (`isFinishedStatusValue`, current line 430) or the missing-id early return.
- [ ] 2. `releaseTransferredSources({ …, skippedTransfers = [] })`: add the option.
- [ ] 3. WO release catch (current lines 678–684): when `err?.code === 'RECORD_CONFLICT'`, push
       `{ sourceType: 'WORK_ORDER', label: sourceJob.Job_ID || sourceJob['Job ID'] || sourceJob.WO_ID || sourceJob.id || '' }`
       into `skippedTransfers`, keep the `console.warn`, and `return` exactly as today. Non-conflict errors still throw.
- [ ] 4. Repair release call (current lines 716–725): pass
       `onReleaseSkipped: ({ source }) => skippedTransfers.push({ sourceType: 'REPAIR_REQUEST', label: source.request_no || String(source.id ?? source._id ?? '') })`.
       Keep `if (result === null) return` and the succeeded-repair push unchanged.
- [ ] 5. Add a private formatter next to `releaseTransferredSources`:
       ```js
       function formatSkippedTransferWarning(skippedTransfers = []) {
         const labels = skippedTransfers.map(({ sourceType, label }) => {
           const name = String(label || '').trim() || 'ไม่ทราบรหัส'
           return sourceType === 'REPAIR_REQUEST' ? `ใบแจ้งซ่อม ${name}` : name
         })
         return `${labels.join(', ')} ถูกแก้ไขโดยผู้ใช้อื่น ช่างอาจยังอยู่ทั้งสองงาน กรุณาตรวจสอบ`
       }
       ```
- [ ] 6. `saveEditJob`: declare `let skippedTransfers = []` next to `releasedWoTransfers`/`releasedRepairTransfers` (current lines 906–908) and pass it to the `releaseTransferredSources` call (current lines 980–996).
- [ ] 7. In `saveEditJob`, immediately **after** `toast.success('แก้ไขข้อมูลใบสั่งงานสำเร็จ', …)` (current line 1058) and before the PM reverse-sync/notify blocks:
       ```js
       if (skippedTransfers.length > 0) {
         toast.warning('คืนช่างจากงานต้นทางไม่สำเร็จ', formatSkippedTransferWarning(skippedTransfers))
       }
       ```
- [ ] 8. Do not touch the rollback loop (current lines 1084–1114), `settleTransferReleases`, `buildSourceWorkOrderReleasePayload`, the `releaseSourceRepair` payload, or the repair-rollback branch.

**Edge cases / failure modes**
- Both a WO and a repair release conflict in the same edit → one aggregated warning; labels joined with `, ` and repair labels prefixed `ใบแจ้งซ่อม`.
- A source has no `Job_ID`/`request_no` → label falls back to `id`/`_id`, then `ไม่ทราบรหัส`; never emit `undefined` in the body.
- A non-conflict release failure after another source was skipped → the batch throws, the edit fails, rollback runs, and the skip warning is **not** shown (only the existing error toast); the skipped source is not rolled back, same as today.
- The target save conflicts after skipped sources → error/rollback path; no success or skip warning.
- A repair live skip (finished status) → no callback, no warning (accepted-risk B6 preserved).
- `toast.warning` is called exactly once per edit; multiple skipped sources change only the body.
- Do not add a warning on `releaseSourceRepair`’s missing-id early return or on a null result without a recorded conflict.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderEdit.test.js src/features/workorders/workOrderBatchB.regression.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] A conflicted WO source release still warns in console, is skipped, is not rolled back, and the edit succeeds with the success toast.
- [ ] A conflicted repair source release does the same and names `request_no`.
- [ ] Exactly one reason-named warning follows the success toast and lists every skipped source.
- [ ] No warning for successful releases or for the finished-live repair skip.
- [ ] Non-conflict failures still abort/rollback and show only the existing error toast.
- [ ] `releaseSourceRepair` still returns `null` for both skip reasons.

---

### Task 2: A5 — A deleted daily log returns before saving a no-op row

**Finding:** A5. **Effort:** S.

**Files**
- Modify: `src/features/workorders/workOrderDailyLogHandlers.js` (`buildDailyLogDeletePayload`, `deleteDailyLog`)
- Test: `src/features/workorders/workOrderDailyLogHandlers.test.js`

**Bug Contract**
- **C:** the user deletes `logId` from a daily-log row; the live rebuild (initial read or the post-conflict re-read) no longer contains that entry (`deletedEntry === null`) — another device already deleted it, or the row has no such entry.
- **P:** `deleteDailyLog` returns before calling `saveJob`; no `updated_at`/CAS bump, no `setDailyLogJob`, no success toast, no PM/repair reverse sync; the user sees `toast.info('ไม่พบรายการบันทึกประจำวัน', 'รายการนี้อาจถูกลบไปแล้ว')`. The in-flight per-job lock is still released in `finally`. This also applies after a `RECORD_CONFLICT` retry when the re-read row no longer carries the entry (the retry rebuild returns early with the same info toast, not the generic conflict warning).
- **Preserved:** a delete of an entry that still exists (including an entry appended concurrently by another device), the two-attempt conflict retry for an existing entry, the second-conflict warning text, live-version CAS, status/technician reconciliation, PM/repair reverse sync, and every permission/lock/`logId` guard.

**Exact RED tests** (`src/features/workorders/workOrderDailyLogHandlers.test.js`)

1. **Add** `it('delete: reports a missing entry from the live row and never saves a no-op', …)` near the existing delete tests.
   - `toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() }`.
   - `snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: JSON.stringify([{ id: 'L1' }]) }`.
   - `live = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U2', DailyLogs: JSON.stringify([{ id: 'L2' }]) }`.
   - `saveJob = vi.fn().mockResolvedValue({})`; `workOrderApi = { get: vi.fn().mockResolvedValue(live) }`; `setDailyLogJob = vi.fn()`.
   - Call `deleteDailyLog({ dailyLogJob: snapshot, canDelete: true, allJobs: [snapshot], logId: 'L1', saveJob, workOrderApi, setDailyLogJob, toast, user: { role: 'admin', username: 'a' }, cylinders: [] })`.
   - Assert: `workOrderApi.get` called with `'J1'`; `expect(saveJob).not.toHaveBeenCalled()`; `expect(toast.info).toHaveBeenCalledWith('ไม่พบรายการบันทึกประจำวัน', 'รายการนี้อาจถูกลบไปแล้ว')`; `toast.success`/`toast.error`/`toast.warning` not called; `setDailyLogJob` not called.
   - **RED at HEAD:** `saveJob` is called once with a new `updated_at`, and `toast.success` is shown.
2. **Add** `it('delete: a conflict retry that finds the entry already gone stops with the info toast', …)`.
   - `snapshot` has `L1`; `live1 = { …snapshot, updated_at: 'U1', DailyLogs: JSON.stringify([{ id: 'L1' }]) }`; `live2 = { …snapshot, updated_at: 'U2', DailyLogs: '[]' }`.
   - `saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))`.
   - `workOrderApi = { get: vi.fn().mockResolvedValueOnce(live1).mockResolvedValueOnce(live2) }`.
   - Assert: `expect(saveJob).toHaveBeenCalledTimes(1)` (only the conflicted attempt; no second no-op save); `expect(toast.info).toHaveBeenCalledWith('ไม่พบรายการบันทึกประจำวัน', 'รายการนี้อาจถูกลบไปแล้ว')`; `toast.success` and `toast.warning` not called; `setDailyLogJob` not called.
   - **RED at HEAD:** attempt 1 saves the no-op payload (2 calls) and shows success.
3. **Mock completion + lock:** add `info: vi.fn()` to the `deps()` toast factory, and in `it('keeps a concurrently appended log when deleting a different one', …)` add `expect(toast.info).not.toHaveBeenCalled()` (keep every existing assertion). Green at HEAD.

**Implementation steps (ordered)**

- [ ] 1. `buildDailyLogDeletePayload`: return `{ payload, finalStatusPatch, deletedEntry }` (the same `deletedEntry` already computed at current line 388). Change no other computation.
- [ ] 2. `deleteDailyLog`: destructure `{ payload, finalStatusPatch, deletedEntry }` at the top of the attempt loop (current line 471), **before** the `try { saveJob(...) }`.
- [ ] 3. Immediately after the destructure:
       ```js
       if (!deletedEntry) {
         toast.info('ไม่พบรายการบันทึกประจำวัน', 'รายการนี้อาจถูกลบไปแล้ว')
         return
       }
       ```
       Because the guard is inside the loop, the conflict-retry rebuild (current lines 480–491) is covered automatically — no duplicate guard.
- [ ] 4. Leave the `RECORD_CONFLICT` branch, `liveVersion` fail-closed branch, second-conflict warning, success path, reverse syncs, `setDailyLogJob`, and `finally` lock release byte-identical for entries that exist.
- [ ] 5. Do not add the guard to `saveDailyLog`/`confirmCancelJob`; do not change `reconcileStatusAfterLogDelete` or the `DailyLogs`/`daily_logs` dual write.

**Edge cases / failure modes**
- Initial live read already shows the entry gone → one info toast, no save (new behavior).
- Entry exists at attempt 0 but vanishes before the conflict retry → attempt 1 info toast; the generic `งานนี้ถูกแก้ไขโดยผู้ใช้อื่น` warning is not also shown (desired end state already reached).
- Live read fails and the snapshot still has the entry → current absolute save path unchanged.
- `DailyLogs` missing/empty and `logId` present → info toast, no save.
- `logId` absent (`''`/null/undefined) → existing early return unchanged (no toast).
- `idx:` ids keep their existing index matching; the guard only checks whether the match produced an entry.
- The lock must still be removed in `finally`; the early `return` runs through it.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderDailyLogHandlers.test.js src/features/workorders/workOrderBatchE.regression.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] A missing entry never calls `saveJob`, never bumps `updated_at`, and never shows the success toast.
- [ ] The info toast uses the exact copy and appears on both the initial read and the conflict-retry rebuild.
- [ ] Existing-entry deletes, conflict retries, reverse syncs, and CAS behavior are unchanged.
- [ ] The per-job in-flight lock is still released.

---

### Task 3: A6 — Completion duration follows the live interruption logs

**Finding:** A6. **Effort:** S.

**Files**
- Modify: `src/features/workorders/workOrderSubmitHandlers.js` (`completeJob`)
- Test: `src/features/workorders/workOrderSubmitHandlers.test.js`

**Bug Contract**
- **C:** the complete modal was opened on a work order whose `allJobs` snapshot had interruption list `S`; before confirm, another device adds an active interruption (`+1 entry`); `completeJob` live-reads the row, closes the active interruptions (the closed list is written), and the memoized `compCalcDuration` was computed from `S`.
- **P:** when `getJobInterruptions(snapshotCompJob)` differs from `getJobInterruptions(liveRow)` (same `JSON.stringify` guard as `saveEditJob`), `completeJob` recomputes the duration with `computeCompleteDuration(jobForDuration, compEndDate, normalizedEndTime)` — where `jobForDuration` is the live row with the closed interruption list — and saves those `Duration`/`WorkingHoursDecimal`/`Gross*`/`Lost*`/`WorkingDurationText` fields; the live interruption is also closed in `Interruption_Logs` (already the current behavior). The saved row uses the live `updated_at` as before.
- **Preserved:** when the logs match, the existing `compCalcDuration` memo path is used unchanged (including the parent preview values); the same-minute clamp path still forces `computeCompleteDuration`; a failed/absent live read keeps the snapshot and the memo path; all completion validation, permission checks, `StatusHistory`, `CompletedBy`, PM/repair reverse syncs, toasts, and `finally` lock release are unchanged; only `Interruption_Logs` is compared (not dates/techs/comment).

**Exact RED tests** (`src/features/workorders/workOrderSubmitHandlers.test.js`)

1. **Add** `it('complete: recomputes the duration from a live interruption missing from the snapshot', …)` after `complete: preserves concurrent technician edits from a live work order`.
   - `toast()` helper already returns `warning`/`info`.
   - `snapshot = { id: 'wo-complete-live-log', Job_ID: 'JOB-COMPLETE-LIVE-LOG', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ', Tech: 'ช่างเอ', StartTimestamp: '2026-12-07T01:00:00.000Z', Interruption_Logs: [], updated_at: 'U0' }`.
   - `liveLog = { id: 'INT-LIVE', task_name: 'งานแทรก', is_active: true, start_time: '2026-12-07T02:00:00.000Z' }`; `live = { ...snapshot, Interruption_Logs: [liveLog], updated_at: 'U1' }`.
   - `compCalcDuration` mock deliberately stale: `{ netHoursDecimal: 9, daysText: '0 วัน', grossHoursDecimal: 9, grossDurationText: '9 ชม.', offShiftHoursDecimal: 0, offShiftDurationText: '0 นาที', sundayHoursDecimal: 0, sundayDurationText: '0 นาที', lostHoursDecimal: 0, lostDurationText: '0 นาที' }`.
   - Call `completeJob({ compSubmitting: false, compJob: snapshot, compEndDate: '2026-12-07', compEndTime: '17:00', compCalcDuration, saveJob, setCompSubmitting: vi.fn(), setCompleteModalOpen: vi.fn(), setCompJob: vi.fn(), toast: t, user: { role: 'admin', username: 'admin' }, cylinders: [], allJobs: [snapshot], workOrderApi: { get: vi.fn().mockResolvedValue(live) } })`.
   - Assert:
     - `saveJob` called once; `saveJob.mock.calls[0][1]` equals `{ expectedUpdatedAt: 'U1' }`.
     - `saved.Interruption_Logs[0]` matches `{ id: 'INT-LIVE', is_active: false }` and has a truthy `end_time` (the closure still happens).
     - `expect(saved.LostDurationHours).toBe(1)` (the mock’s stale `0` must not win; the live log is counted) and `expect(saved.LostDurationText).toContain('ชม.')`.
     - `t.success` called; `t.error` not called.
   - **RED at HEAD:** `LostDurationHours` is `0` from `compCalcDuration`.
2. **Add (lock, green at HEAD)** `it('complete: keeps the modal-calculated duration when the live logs match the snapshot', …)`.
   - `snapshot = { id: 'wo-complete-same-log', Job_ID: 'JOB-COMPLETE-SAME-LOG', Status: 'IN_PROGRESS', StartTimestamp: '2026-12-07T01:00:00.000Z', Interruption_Logs: [{ id: 'INT-SAME', is_active: false, start_time: '2026-12-07T02:00:00.000Z', end_time: '2026-12-07T03:00:00.000Z' }], updated_at: 'U0' }`; `live = { ...snapshot, updated_at: 'U1' }`.
   - `compCalcDuration = { netHoursDecimal: 3, daysText: '0 วัน', grossHoursDecimal: 9, grossDurationText: '9 ชม.', offShiftHoursDecimal: 0, offShiftDurationText: '0 นาที', sundayHoursDecimal: 0, sundayDurationText: '0 นาที', lostHoursDecimal: 0.5, lostDurationText: '30 นาที' }`.
   - Assert `saved.WorkingHoursDecimal === 3`, `saved.LostDurationHours === 0.5`, and `saveJob.mock.calls[0][1]` equals `{ expectedUpdatedAt: 'U1' }`.
   - This locks “no-op when logs equal” and that other live differences do not trigger a recompute.
3. Keep every existing completion test unchanged; they cover the permission guards, missing dates, same-minute clamp, UI-field stripping, concurrent technician preservation, CAS version, and the unauthorized path.

**Implementation steps (ordered)**

- [ ] 1. In `completeJob`, replace the initial snapshot lookup (current lines 242–244) with an explicit snapshot binding:
       ```js
       const snapshotCompJob = (Array.isArray(allJobs) && targetId
         ? allJobs.find((j) => j && (j.id === targetId || j.Job_ID === targetId || j['Job ID'] === targetId))
         : null) || compJob
       let latestCompJob = snapshotCompJob
       ```
       This is behavior-equivalent to today’s selection and matches the row the parent used for `compCalcDuration`.
- [ ] 2. After `existingInterruptions = getJobInterruptions(latestCompJob)`, `closedInterruptions`, and `jobForDuration` (current lines 279–283), compute:
       ```js
       const snapshotInterruptions = getJobInterruptions(snapshotCompJob)
       const logsChanged = JSON.stringify(snapshotInterruptions) !== JSON.stringify(existingInterruptions)
       ```
- [ ] 3. Replace the duration selection (current lines 284–286) with:
       ```js
       const durationResult = (!clampedSameMinute && compCalcDuration && !logsChanged)
         ? compCalcDuration
         : computeCompleteDuration(jobForDuration, compEndDate, normalizedEndTime)
       ```
       Keep the existing `daysText` fallback untouched.
- [ ] 4. Do not change anything below the payload assembly: same fields, same `Interruption_Logs` write, same `StatusHistory`, `saveJob(payload, { expectedUpdatedAt: latestCompJob.updated_at })`, syncs, toasts, `finally`.
- [ ] 5. Do not change `workOrderEdit.js`’s equivalent block, `computeCompleteDuration`, `closeActiveInterruptionsAt`, `getJobInterruptions`, or the `WorkOrders.jsx` memo.

**Edge cases / failure modes**
- Live read fails / no API → `latestCompJob === snapshotCompJob`, logs equal, memo path preserved (offline completion unchanged).
- Snapshot and live both lack logs (or one is a JSON string) → `getJobInterruptions` normalizes both to arrays; no spurious recompute.
- Logs differ only by property order → JSON diff treats them as changed and recomputes from live; the result is still live-correct (same accepted trade-off as `saveEditJob`, accepted-risk B2).
- Live added a stopped (not active) interruption → recompute includes it exactly as `calculateDuration` already counts stopped entries; the written closed list is unchanged (`closeActiveInterruptionsAt` returns the same reference when nothing is active).
- Same-minute clamp → recompute as today (the new condition leaves the `!clampedSameMinute` requirement intact).
- `compCalcDuration` absent → recompute as today.
- Only `Interruption_Logs` is compared; a live change to technicians/start/comment alone keeps the memo path (out of scope for A6).

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderSubmitHandlers.test.js src/features/workorders/workOrderBatchB.regression.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] A live-added interruption is closed and its lost time is included in the saved duration.
- [ ] Equal logs keep the existing `compCalcDuration` values byte-for-byte.
- [ ] The live `updated_at` remains the CAS token; the saved `Interruption_Logs` behavior is unchanged.
- [ ] Clamp, permission, validation, history, sync, and lock paths are untouched.

---

## Rulings on ambiguities (decision-complete)

**R1 — A4: only `RECORD_CONFLICT` skips are warned; the finished-repair skip stays console-only.**
The WO branch warns only when `saveJob` rejects `{ code:'RECORD_CONFLICT' }`; the repair branch warns only when `updateRepairFn` rejects `{ code:'RECORD_CONFLICT' }`. `releaseSourceRepair`’s finished-live skip keeps its `null` return with no callback/warning. This preserves accepted-risk B6 (a finished source repair is skipped by design; availability already treats it as free) and avoids claiming a failure for a deliberate skip. **Cost if wrong:** operators do not get a toast when a technician remains on a closed repair; that was already accepted, and adding it would require a separate copy/decision. Non-conflict failures still abort, so they never need this warning.

**R2 — A4: one aggregated warning, immediately after the success toast.**
Title verbatim `คืนช่างจากงานต้นทางไม่สำเร็จ`; body `` `${labels.join(', ')} ถูกแก้ไขโดยผู้ใช้อื่น ช่างอาจยังอยู่ทั้งสองงาน กรุณาตรวจสอบ` ``. WO labels use `Job_ID` (fallbacks `Job ID`/`WO_ID`/`id`); repair labels are prefixed `ใบแจ้งซ่อม` and use `request_no` (fallback `id`/`_id`); an empty label becomes `ไม่ทราบรหัส`. Emit **after** the success toast and before the PM/reverse-sync/notification follow-ups, so ordering is deterministic and never implies the edit failed. **Cost if wrong:** several skipped sources are combined into one toast (less granular); a success-first ordering is intentional — warning-before-success would read as a failed edit. If per-source toasts are later preferred, only the formatter/emit site changes.

**R3 — A4: warn and continue; never abort or roll back a skipped source.**
The existing test locks the warn-and-continue contract, and aborting the whole edit for a source that another device is actively editing would be a larger behavior change with a worse UX (the target save is usually still valid). The skipped source is not pushed to `succeededWoTransfers`/`succeededRepairTransfers`, so it is not rolled back (rolling it back could clobber the concurrent winner). **Cost if wrong:** the technician can remain on both records until the operator follows the warning and removes them manually; no automatic convergence is added (the existing stop-path compensation is a different code path and out of scope).

**R4 — A5: `toast.info`, not `toast.warning`; guard once inside the delete loop.**
A delete whose entry is already gone has reached the desired end state; it is not a failure requiring operator action. Copy: title `ไม่พบรายการบันทึกประจำวัน`, body `รายการนี้อาจถูกลบไปแล้ว` — the same shape as the existing stop guard (`ไม่พบรายการงานแทรก`). The guard lives in `deleteDailyLog`’s attempt loop and reads `deletedEntry` from `buildDailyLogDeletePayload`, so the conflict-retry rebuild is covered without a second guard; a retry that finds the entry gone shows the info toast instead of the generic second-conflict warning. **Cost if wrong:** the user sees an informational rather than warning-level message for a stale delete (cosmetic; no data impact). If a retry disappearing entry should instead show the conflict warning, that is a one-line copy change, but it would be less accurate (nothing needs retrying).

**R5 — A6: compare exactly the interruption logs the memo was built from, using the same JSON guard.**
Capture `snapshotCompJob` as the pre-live-read `allJobs` match (or `compJob`), i.e. the same selection the parent’s `resolvedCompJob`/`compCalcDuration` memo used. Compare `JSON.stringify(getJobInterruptions(snapshotCompJob))` with `JSON.stringify(getJobInterruptions(latestCompJob))` — no sorting, dedup, or field projection. `getJobInterruptions` already normalizes array/JSON-string/Comment-tag shapes. **Cost if wrong:** a property-order-only change triggers a recompute from the live row (still correct, slightly more work); the alternative (deep canonicalization) adds code and risk for no data benefit. Only logs are compared; extending the diff to dates/technicians would change behavior outside A6 and is deliberately excluded.

**R6 — A6: recompute from the live row with the closed list, and keep the memo when logs are equal.**
`computeCompleteDuration` receives `jobForDuration` = `{ ...latestCompJob, Interruption_Logs: closedInterruptions }` when the list changed, i.e. the exact list that is written to the row; this keeps the saved duration and the saved closed entries consistent. When logs are equal, `compCalcDuration` is used unchanged, preserving the parent preview values and every existing test. The `!clampedSameMinute` guard is retained, so the existing clamp path still forces a recompute. **Cost if wrong:** if the raw live list (with active entries) were used instead, an active entry could be counted up to `Date.now()` while the written entry is closed at the completion time, producing a duration that does not match the row; the chosen path avoids that mismatch.

---

## Intentional test-lock updates (not weakening)

- `src/features/workorders/workOrderEdit.test.js`
  - The existing `saveEditJob: a source-release conflict warns and continues instead of failing the edit` gains a `warning` spy and the new warning/order/call-count assertions; all its existing save/CAS/success/error assertions stay unchanged.
  - The existing successful-release test gains a `warning` spy and a `not.toHaveBeenCalled()` lock; no assertion is removed.
  - The two `releaseSourceRepair` skip tests gain an optional `onReleaseSkipped` spy (conflict → called; finished → not called); `result === null` and no-absolute-write assertions stay unchanged.
  - The new repair-conflict integration test is additive.
- `src/features/workorders/workOrderDailyLogHandlers.test.js`
  - The shared `deps()` toast factory gains `info: vi.fn()`; the existing `keeps a concurrently appended log when deleting a different one` test gains `toast.info` not-called. No existing assertion changes.
  - The two new missing-entry tests are additive.
- `src/features/workorders/workOrderSubmitHandlers.test.js`
  - The two new completion tests are additive; every existing completion assertion (memo duration, clamp, CAS, permission, UI-field stripping) stays unchanged.
- No test is skipped, deleted, `.only`-ed, or made less specific.

## Forbidden unrelated changes

- Do not change `releaseSourceRepair`’s return contract (`null` for both skip reasons), the finished-repair skip, `settleTransferReleases`, the rollback loop, transfer payload builders, status transitions, or CAS tokens.
- Do not abort an edit on a skipped source release; do not push a skipped transfer into the succeeded arrays; do not warn for finished-live repair skips or non-conflict failures.
- Do not change `saveDailyLog`, `confirmCancelJob`, `reconcileStatusAfterLogDelete`, daily-log payload/status reconciliation, the `DailyLogs`/`daily_logs` dual write, or the per-job lock.
- Do not change the complete-modal preview (`resolvedCompJob`/`compCalcDuration` memo), `buildCompleteModalState`, date validation/permissions, `computeCompleteDuration`, `closeActiveInterruptionsAt`, `getJobInterruptions`, or the edit-path duration recompute.
- Do not add a generic live-log recompute for dates/technicians/comments; only `Interruption_Logs` participates in the A6 diff.
- Do not “fix” any accepted risk (A1–A8/B1–B10) or any Batch 1–4 item; do not touch `functions/`, `migrations/`, `src/api/entities.js`, `src/modules/repair/`, or the PM module.
- No new status values, no schema/migration, no new dependency, no UI redesign.
- Do not `git push`, tag, or bump the version.

---

## Execution notes

**Order:** Task 1 (A4) → Task 2 (A5) → Task 3 (A6).
- A4 first: it is the most user-visible residual (double-booked technician) and establishes the warning-copy/ordering decision every later task leaves alone.
- A5 second: it is the smallest and independent of A4; it has no shared helper with A4/A6.
- A6 last: it is a pure computation change in a third handler/test pair; landing it last keeps the completion suite’s baseline stable while the toast/guard changes settle.

**Commit convention** (`fix(<scope>): <imperative>`, one commit per task, no `push`):
1. `fix(workorders): warn when an edit-transfer source release is skipped`
2. `fix(workorders): stop a deleted daily log from saving a no-op row`
3. `fix(workorders): compute completion duration from the live interruption logs`

**Per-task review focus**
- **T1 (A4):** warning fires only on `RECORD_CONFLICT`; one call, after success; source labels correct/fallback-safe; skipped sources are still not rolled back; `saveJob` call count/order unchanged; finished-repair skip silent; non-conflict failure still aborts/rolls back.
- **T2 (A5):** guard runs before `saveJob` on both the initial and retry rebuild; no `updated_at`/CAS/`setDailyLogJob`/success/sync on the missing path; info copy exact; existing-entry delete and second-conflict paths unchanged; lock released.
- **T3 (A6):** snapshot binding equals the memo input; only logs drive the diff; the recompute uses the closed live list; equal-log path keeps `compCalcDuration`; clamp/offline/credential paths untouched; saved CAS version still `latestCompJob.updated_at`.

**Final whole-branch review focus**
- A4’s formatter must never emit `undefined`/empty labels, and the warning must not fire on A5/A6 code paths or on the finished-repair skip.
- A5’s `deletedEntry` return must not alter payload/status computation for existing entries; confirm the retry path cannot reach `saveJob` when the entry vanished.
- A6’s `snapshotCompJob` must be captured **before** the live read (not overwritten), and the diff must use `getJobInterruptions` on both sides so JSON-string/array/Comment shapes compare equal when semantically equal.
- Cross-file: no duplicated business rule; no new one-sided dual-key write; no `console.warn` removed; no toast copy changed outside the exact A4/A5 strings specified above.
- Grep checks:
  - `grep -n "คืนช่างจากงานต้นทางไม่สำเร็จ\|formatSkippedTransferWarning\|skippedTransfers" src/features/workorders/workOrderEdit.js` → one formatter, one emit site, both push sites.
  - `grep -n "onReleaseSkipped" src/features/workorders/workOrderEdit.js` → option + conflict call only.
  - `grep -n "ไม่พบรายการบันทึกประจำวัน\|deletedEntry" src/features/workorders/workOrderDailyLogHandlers.js` → one guard inside the loop; `buildDailyLogDeletePayload` return includes `deletedEntry`.
  - `grep -n "snapshotCompJob\|logsChanged" src/features/workorders/workOrderSubmitHandlers.js` → capture before live read, single duration branch.
  - `grep -rn "Promise.all(" src/features/workorders/workOrderEdit.js` → untouched (settle helper still uses `allSettled` only).
- Gate: `npm run lint` → 0 errors; `TZ=Asia/Bangkok npm test` → all pass, zero skipped; `npm run build` → clean.
- Ask for explicit approval before any `git push`.

**What NOT to do**
- Do not turn a skipped source release into an error, an abort, or an automatic rollback; do not “repair” the availability map/roster.
- Do not show two toasts for multiple skipped sources; do not mention a source that was not skipped.
- Do not save the daily-log row when the entry is missing “to clear stale data”; the live row is already the truth.
- Do not move A5’s guard outside the retry loop or duplicate it in both attempts.
- Do not use the raw live interruption list for A6’s duration; use the closed list that is written.
- Do not add a TOAST for A6 or change the completion success message.
- Do not weaken, skip, delete, or `.only` any test; do not change unrelated fixtures/copy.
- Do not `git push`, tag, or bump the version.
