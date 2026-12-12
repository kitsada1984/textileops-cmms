# Batch 3 — Repair / PM Correctness Fixes (2026-12-12)

> **For agentic workers:** implement task-by-task (`subagent-driven-development` or inline). Every task is independently reviewable and must end GREEN on its own tests. Steps use `- [ ]` checkboxes.

**Date:** 2026-12-12
**Worktree:** `/home/kitsada/Documents/opencode/GemmaKnitCmms-batch3` (branch `fix/2026-12-12-batch3`)
**HEAD at plan time:** `8960a41`
**Spec:** `docs/superpowers/reports/2026-12-12-bug-hunt-d.md` (findings A3, B4, B6, B8, B10, B11, B13, B20) + the five deferred minors M2, M3, M4, M5, M7 carried from Batch 1's final review.

## Objective

Close the repair/PM findings plus the five Batch-1 minors without changing behavior outside the stated Bug Contracts. Three classes dominate: (1) **whole-row writers built from a stale snapshot** in the repair drawer/modal and the repair→WO sync, (2) **PM schedule writes/retries that reason over stale lists or report the wrong failure**, and (3) **status/date rules applied in only one of several sibling paths** (paused repair release, end-before-start validation, last-technician deletion). Fixes are narrow: live read, CAS, one shared pure rule per business rule, and honest error reporting.

## Scope

**In scope (13 findings, 11 tasks)**

| Task | Findings | Area |
|---|---|---|
| 1 | A3 | Repair drawer/modal `updated_at` ownership + versioned save |
| 2 | B6 | Repair→WO sync live merge + CAS (both writers) |
| 3 | B10 | Paused repair targets released through one open-status rule |
| 4 | B13 | End-before-start validation in complete/edit/daily-log |
| 5 | M2 | Explicit `statusTouched` from the WO edit modal |
| 6 | M3 + M4 | Busy-repair live guard, repair-specific message, versioned rollback |
| 7 | B4 + M5 | PM sync retry refetch + read-failure vs conflict |
| 8 | B20 | PM duplicate-block matching by work-order identity/date |
| 9 | B11 | Annual PM prefetch of all twelve months |
| 10 | B8 | Needle-set create survives a failed config mirror |
| 11 | M7 | Last-technician delete guard + clear message |

**Explicitly out of scope:** every other finding in the report — A1, A2, A4, A5, A6, B1, B2, B3, B5, B7, B9, B12, B14–B19, B21, B22 — and every item in `docs/superpowers/reports/2026-12-12-accepted-risks.md`. Do not opportunistically fix them; if a change requires touching one, stop and report. In particular: do **not** change the technician PII merge/redaction, the PM `saveSchedule` queue design, the PO/stock paths, or the one-stop approve WO branch (A1 is already fixed).

## Context — the bug classes

1. **Stale whole-row writers (A3, B6, M2).** The repair edit form spreads the whole row (`...r`) and `updateRepairRequest` writes every whitelisted column, including the modal-open `updated_at`; quick status sends no CAS token at all. The repair→WO sync rebuilds the single `Comment` column (which carries logs/history/meta) from a `list()` snapshot. The WO edit modal's `mergeLiveStatusFields` treats the automatic IN_PROGRESS↔WAITING_TECH flip as a deliberate status edit because it infers intent from `payload.Status !== _prevStatus`. Fix: the writer owns `updated_at`; the caller supplies a version/status token; the sync re-reads the live row; the modal reports intent explicitly.
2. **Cross-module sync over a list snapshot (B6).** `syncRepairWorkOrderRecord` and the StepComplete copy both build one `Comment` from a list row and `update` absolute. A daily log appended between the list and the write is erased.
3. **One status set applied in one path only (B10, M2).** Start accepts paused repair statuses as interruption targets; release only accepts APPROVED/IN_PROGRESS, so the technician is never released and no warning fires. The edit-modal status flip is derived from technicians in one handler but read as intent in the save merge.
4. **Date validation by clamp only (B13).** The only guard is a 60-second clamp; an end time more than a minute before the start is stored as COMPLETED with `EndTimestamp < StartTimestamp`, duration 0, and a false on-time KPI.
5. **PM matching/reporting (B4, B11, B20, M5).** The retry loop reuses the WO list loaded before the first attempt; the annual summary only sees months loaded into state; machine matching takes the first block of a machine that legitimately appears several times (auto-generate wraps machines across blocks); an offline read failure is reported as a cross-device conflict.
6. **Mirror failure treated as create failure (B8).** `NeedleSetAPI.create` inserts, then awaits the legacy config mirror; a mirror failure rejects a create that already landed, and the modal's retry computes a new id from a list that now contains the first row.
7. **Copy/UX (M3, M7).** The busy-repair branch reuses the work-order "cannot verify" copy and does not verify technician membership; deleting the last technician as a non-admin surfaces the server's raw empty-registry 409.

## Global Constraints

- **Preserve existing behavior 100%.** No change to payload shape, field names, toasts, status transitions, or persistence semantics outside the Bug Contract of the task at hand.
- **Bug Contract + RED → GREEN.** Every task starts with a failing test (asserting the correct new behavior), then the minimal fix, then the whole suite.
- **No weakened, skipped, deleted, or `.only` tests.** Test mocks may be *completed* (a new spy method on an existing `vi.mock`), never loosened.
- **Dual-key writes both keys** when a record has both (`Technicians`/`Tech`, `ProblemCause`/`problem_cause`, `RollNo`/`roll_no`), per `AGENTS.md` §2.3.
- **Per-record locks keyed by the parent** (`jobKey`, `request id`, `configKey`), never by sub-entry, per `AGENTS.md` §2.4.
- **Live read before write.** Read the row immediately before computing a patch/version; abort cleanly on missing rows (`isMissingRowError` for PostgREST `PGRST116`).
- **Date arithmetic stays local-time and TZ-pinned:** `TZ=Asia/Bangkok npx vitest run <files>`.
- **Final gate (all three, after the last edit):** `npm run lint` (0 errors), `npm test` (100% pass), `npm run build` (clean).
- **Worktree policy B:** all work stays in this worktree/branch. **Never `git push` without explicit approval.** One commit per task.
- **No new dependencies. No DB migrations.** All guards use existing columns (`updated_at`, `status`) and existing payload fields.
- Reserve the failure codes/messages used below verbatim: `RECORD_CONFLICT`, `PM_SCHEDULE_CONFLICT`, `PM_SCHEDULE_READ_FAILED`. Do not invent new status values.

---

### Task 1: Repair drawer/modal — writer-owned `updated_at`, modal version CAS, quick-status status CAS

**Finding:** A3. **Effort:** S/M.

**Files**
- Modify: `src/modules/repair/repairLifecycle.js` (`updateRepairRequest`)
- Modify: `src/features/workorders/RepairRequests.jsx` (`openAdd`/`openEdit`, `submit`, `quickRepairStatus`)
- Tests: `src/modules/repair/repairLifecycle.test.js`, `src/features/workorders/RepairRequestsView.test.jsx`

**Bug Contract**
- **C1:** the edit modal was opened on a row with version `U0`; another device completes the same repair (status `COMPLETED`, completion stamps, version `U1`); the first device saves a non-status edit (comment/technician/date). The form still holds `status: APPROVED`, `completed_at: null`, `updated_at: U0`.
- **P1:** the save is rejected with `RECORD_CONFLICT` (no row written), the user sees a conflict toast, the list is reloaded, and the modal closes so it cannot be retried against stale fields. The completed row is never reopened.
- **C2:** the drawer quick-status dropdown was opened while the row was `APPROVED`; another device completes it.
- **P2:** the quick status update is rejected with `RECORD_CONFLICT`, no write occurs, a conflict toast is shown, and the list reloads. A quick status taken from the current drawer state still succeeds.
- **C3:** any normal edit save (no concurrent writer).
- **P3:** the row is written with a **fresh** `updated_at` stamped by `updateRepairRequest`; a stale `updated_at` carried in the modal payload is discarded, never persisted.
- **Preserved:** create/approve/complete/reopen flows, the `sanitizeRepairRequestPayload` whitelist, `isReopeningFromCompleted` semantics, all success toasts, the modal session guard (`modalSessionRef`), and legacy rows without `updated_at` (they save unguarded exactly as today).

**Exact RED tests**

1. `src/modules/repair/repairLifecycle.test.js`, inside `describe('updateRepairRequest optimistic concurrency (expectedUpdatedAt)')`:
   `it('stamps a fresh updated_at and discards the caller snapshot version', ...)`
   - Mock `update` to capture the payload; `maybeSingle` resolves `{ data:{ id:802, status:'APPROVED', updated_at:'NEW' }, error:null }`.
   - `const before = Date.now(); await updateRepairRequest(802, { status:'APPROVED', updated_at:'OLD-SNAPSHOT' })`.
   - Assert the captured payload `updated_at !== 'OLD-SNAPSHOT'`, `Number.isFinite(Date.parse(payload.updated_at))`, `Date.parse(payload.updated_at) >= before - 1000`.
2. `src/features/workorders/RepairRequestsView.test.jsx` (convert the toast mock to hoisted spies `toastSpies` so the conflict can be asserted):
   `it('save: sends the modal-open updated_at as the CAS guard', ...)`
   - Seed `{ id:'r-cas', request_no:'REQ-CAS', status:'APPROVED', cylinder_serial:'CYL-CAS', technician_name:'ช่างทดสอบ', updated_at:'U1', created_at:'2026-06-01T10:00:00Z' }`.
   - Open edit, change the status select to `IN_PROGRESS`, click `save`.
   - Assert `updateRepairRequest` called with `('r-cas', expect.objectContaining({ status:'IN_PROGRESS' }), { expectedUpdatedAt:'U1' })`.
3. `it('save: reports a stale repair edit as a conflict, reloads, and closes the stale form', ...)`
   - Same seed; `updateRepairRequest.mockRejectedValueOnce(Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code:'RECORD_CONFLICT' }))`.
   - Save; assert `toastSpies.error` called with `'ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'` and a reload hint, `mockReload` called, and the save button is gone (`await waitFor(() => expect(screen.queryByText('save')).toBeNull())`).
4. Update the three quick-status assertions to include the new third argument:
   - `expect(updateRepairRequest).toHaveBeenCalledWith('r1', { status:'WAITING_TECH' }, { expectedStatus:'PENDING' })`
   - `... ('r-assigned', { status:'IN_PROGRESS' }, { expectedStatus:'APPROVED' })`
   - `... ('r-assigned', { status:'WAITING_TECH' }, { expectedStatus:'IN_PROGRESS' })`
   - Keep the existing two-argument payload assertions where the seed carries no `updated_at` (e.g. `_id-only`), so the legacy path stays locked.
5. `it('quick status: a stale status shows a conflict, reloads, and reports no success', ...)`
   - `updateRepairRequest.mockRejectedValueOnce({ code:'RECORD_CONFLICT', message:'ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น' })`; trigger a quick status change; assert `toastSpies.error` conflict copy, `mockReload` called, `toastSpies.success` not called.

**Implementation steps (ordered)**

- [ ] 1. `updateRepairRequest`: after `sanitizeRepairRequestPayload`, `delete cleanPayload.id`, **`delete cleanPayload.updated_at`**, then `cleanPayload.updated_at = new Date().toISOString()`. Do not change the `expectedStatus`/`expectedUpdatedAt` filter logic or the `RECORD_CONFLICT` error.
- [ ] 2. `RepairRequests.jsx`: add `const editSnapshotVersionRef = useRef(null)` next to `modalSessionRef`. In `openAdd` set it to `null`; in `openEdit` set it to `r?.updated_at ?? null`.
- [ ] 3. `submit`: capture `const snapshotVersion = editSnapshotVersionRef.current` before the save. For the edit branch call `updateRepairRequest(editTargetId, payload, snapshotVersion ? { expectedUpdatedAt: snapshotVersion } : {})`. In the `catch`, handle `e?.code === 'RECORD_CONFLICT'` first: `toast.error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาโหลดข้อมูลล่าสุดแล้วลองอีกครั้ง')`; `await load()`; close the modal when `mySession === modalSessionRef.current`; `return`. Leave every other error on the existing path.
- [ ] 4. `quickRepairStatus`: call `updateRepairRequest(id, updateData, { expectedStatus: rec.status })`. In the `catch`, on `RECORD_CONFLICT` show the same conflict toast, `await load()`, and `return` (no success toast, no `onRepairChanged`). Leave the `finally { setStatusSaving(false) }` untouched.
- [ ] 5. Do **not** change `isReopeningFromCompleted` or `wasCompleted`; the CAS is the guard. Do not add `expectedStatus` to the full-modal save (its payload is a whole-row edit, so a version is the correct token).

**Edge cases / failure modes**
- Legacy row without `updated_at`: `snapshotVersion` is null → the call has no options (2 arguments), preserving today's behavior and the existing `_id-only` test.
- A conflict after the modal was switched to another record: `mySession !== modalSessionRef.current` → do not close the new modal.
- A row deleted between open and save: the API throws "ไม่พบข้อมูล…" (not `RECORD_CONFLICT`); keep the existing generic toast.
- Quick status on a row whose status matches `expectedStatus` but another field changed: the narrow patch cannot clobber that field; it succeeds. That is intentional.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/modules/repair/repairLifecycle.test.js src/features/workorders/RepairRequestsView.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] `updateRepairRequest` never persists a caller-supplied `updated_at`.
- [ ] The edit modal CASes with the version captured at open.
- [ ] Quick status CASes with the status shown in the drawer.
- [ ] Both conflict paths toast, reload, and do not reopen a completed repair.
- [ ] Legacy versionless rows behave exactly as before.

---

### Task 2: Repair→WO sync — live `Comment` merge + CAS, in one shared writer

**Finding:** B6. **Effort:** M.

**Files**
- Modify: `src/modules/repair/repairWorkOrderSync.js` (new shared writer)
- Modify: `src/modules/repair/repairLifecycle.js` (`buildSyncedWoPayload`, `syncRepairWorkOrderRecord`)
- Modify: `src/modules/repair/index.js` (export the writer)
- Modify: `src/features/repairflow/repairSteps.jsx` (StepComplete completion sync copy)
- Tests: `src/modules/repair/repairLifecycle.test.js`, `src/features/repairflow/stepComplete.test.jsx`

**Bug Contract**
- **C1:** a synced WO exists; after `syncRepairWorkOrderRecord` loads it via `list()`, another device appends a daily log / interruption log / status-history entry to the same WO; then the repair completion sync writes the WO.
- **P1:** the WO is re-read with `get()` immediately before the write; the payload's `Comment` contains the live `daily_logs`, `interruption_logs`, other live meta keys, and the repair's status/history; the write is CAS-guarded with the live `updated_at`.
- **C2:** the CAS loses because another write landed between the live read and the write.
- **P2:** the sync re-reads once, rebuilds the payload from the newer live row, and retries once; a second conflict aborts the sync (callers keep their existing warn-and-continue behavior).
- **C3:** the live read fails or the row is gone.
- **P3:** the sync writes nothing (fail closed), logs a warning, and returns an action other than `updated`; the repair write that triggered it is unaffected.
- **Preserved:** create-on-first-completion (`createIfMissing`), the repair-authoritative `Status`/`Tech`/dates/durations, the `REPAIR_TO_WO_STATUS_MAP` mapping, the StepComplete custom start time (`startTimeStr`) and its extra duration keys, `Comment` title/parts fields, and the legacy absolute `update` path for rows/deployments without a version.

**Exact RED tests**

1. `src/modules/repair/repairLifecycle.test.js` — `it('syncRepairWorkOrderRecord merges the live Comment and CASes with the live version', ...)`
   - `existingWo = { id:'wo-501', WO_ID:'WO-RR202611-0009', Status:'IN_PROGRESS', updated_at:'U1', Comment: JSON.stringify({ synced_from_repair:true, request_no:'RR202611-0009', req_id:501, daily_logs:[{id:'D1'}], interruption_logs:[{id:'I1'}] }) }`.
   - `liveWo = { ...existingWo, updated_at:'U2', Comment: JSON.stringify({ synced_from_repair:true, request_no:'RR202611-0009', req_id:501, daily_logs:[{id:'D1'},{id:'D2'}], interruption_logs:[{id:'I1'}], custom_tag:'keep' }) }`.
   - `api = { list: vi.fn().mockResolvedValue([existingWo]), get: vi.fn().mockResolvedValue(liveWo), updateCas: vi.fn(async (id, patch) => ({ ...patch, updated_at:'U3' })), update: vi.fn(), create: vi.fn() }`.
   - Define a local `record = { id:501, request_no:'RR202611-0009', machine_mc:'DA-301M', KI:'261382', Design:'RAY-051', problem_description:'เข็มหัก', problem_cause:'เครื่องจักร', technician_name:'ช่างสมชาย', status:'COMPLETED', approved_at:'2026-11-18T01:00:00.000Z', completed_at:'2026-11-18T05:00:00.000Z', net_working_hours:4, repair_details:'เปลี่ยนเข็มเรียบร้อย' }` (the same shape as the existing sync test).
   - Sync `record`; assert `updateCas` called with `('wo-501', expect.any(Object), { expectedUpdatedAt:'U2' })`; `JSON.parse(patch.Comment).daily_logs` equals `[{id:'D1'},{id:'D2'}]`; `custom_tag === 'keep'`; `api.update` not called.
2. `it('syncRepairWorkOrderRecord retries once from a fresh live row on a sync conflict', ...)`
   - `updateCas` rejects `{ code:'RECORD_CONFLICT' }` once, then resolves; `get` returns `U2` then `U3` whose Comment adds `{id:'D3'}`.
   - Assert two `updateCas` calls with `U2`/`U3`; the second payload contains D1/D2/D3.
3. `it('syncRepairWorkOrderRecord writes nothing when the live row cannot be read', ...)`
   - `get` rejects `Object.assign(new Error('missing'), { code:'PGRST116', status:404 })`; assert `updateCas`/`update` not called and `res.action !== 'updated'`.
4. `src/features/repairflow/stepComplete.test.jsx` — `it('merges a daily log added to the live work order before the completion sync', ...)`
   - Module mock gains `get` and `updateCas` (the `WorkOrderAPI.list` spy is hoisted so `get` can resolve the matched row). The default `get` returns the matched list row; the default `updateCas` resolves.
   - `list` returns the matched WO with `Comment` containing `daily_logs:[{id:'D1'}]` **and `updated_at:'U1'`**; `get` returns the same row with `updated_at:'U2'` and `daily_logs:[{id:'D1'},{id:'D2'}]`; `updateCas` resolves.
   - Confirm the completion; assert the `updateCas` payload `Comment` contains D2 and options `{ expectedUpdatedAt:'U2' }`.
5. Preserved: the existing `matches numeric spare-part IDs…` test's matched WO has no `updated_at`, so the shared writer takes the legacy absolute `update` path and its `WorkOrderAPI.update` assertion stays green unchanged (it locks the versionless fallback).

**Implementation steps (ordered)**

- [ ] 1. `repairWorkOrderSync.js`: add and export
  ```js
  export async function writeSyncedWorkOrder({ workOrderApi, matchedWo, buildPayload, attempts = 2 } = {})
  ```
  - Resolve `woTargetId = matchedWo.id || matchedWo._id || matchedWo.WO_ID`; return `null` if absent.
  - If `typeof workOrderApi?.get === 'function'`: `liveWo = await workOrderApi.get(woTargetId)`; if falsy → `throw Object.assign(new Error('ไม่พบใบสั่งงานที่เชื่อมโยง'), { code:'SYNC_WO_MISSING' })` (caller warns, no write). Do **not** fall back to the list snapshot after a failed read.
  - Else `liveWo = matchedWo` (mocks/legacy clients).
  - Loop `attempts` times: `const payload = buildPayload(liveWo)`; if `typeof workOrderApi.updateCas === 'function' && liveWo.updated_at` → `return await workOrderApi.updateCas(woTargetId, payload, { expectedUpdatedAt: liveWo.updated_at })`; else `return typeof workOrderApi.update === 'function' ? await workOrderApi.update(woTargetId, payload) : payload`.
  - Catch `err.code === 'RECORD_CONFLICT'`: if `attempts` exhausted or there is no `get` → throw; else `const nextLive = await workOrderApi.get(woTargetId)`; if `!nextLive` → throw the conflict error (do not build from a null row); else `liveWo = nextLive` and continue.
- [ ] 2. `buildSyncedWoPayload`: keep the existing meta merge, but source the collections from the **live** row passed in:
  - `liveDailyLogs = Array.isArray(existingMeta?.daily_logs) ? existingMeta.daily_logs : (Array.isArray(existingWo?.DailyLogs) ? existingWo.DailyLogs : (Array.isArray(existingWo?.daily_logs) ? existingWo.daily_logs : null))`
  - `liveInterruptions = Array.isArray(existingMeta?.interruption_logs) ? existingMeta.interruption_logs : (Array.isArray(existingWo?.Interruption_Logs) ? existingWo.Interruption_Logs : null)`
  - Use those in `extraComment` instead of reading only `existingMeta`; keep `mergedHistory` and every cleared-meta rule unchanged.
- [ ] 3. `syncRepairWorkOrderRecord` (update branch): replace the direct `workOrderApi.update` with
  ```js
  const updated = await writeSyncedWorkOrder({
    workOrderApi,
    matchedWo: existingWo,
    buildPayload: (live) => buildSyncedWoPayload(savedRecord, live, live.WO_ID || woId, targetStatus, fallback),
  })
  return { action: updated ? 'updated' : 'none', workOrder: updated || null }
  ```
  `findExistingSyncedWorkOrder` keeps using `list()`. The create branch is unchanged.
- [ ] 4. `index.js`: export `writeSyncedWorkOrder`.
- [ ] 5. `repairSteps.jsx`: in the StepComplete completion block, keep the current `matchedWo` lookup and the “no match → create” branch, but replace the direct `WorkOrderAPI.update` with `writeSyncedWorkOrder({ workOrderApi: WorkOrderAPI, matchedWo, buildPayload: (liveWo) => { ...current buildRepairWorkOrderPayload call... } })`. Inside the builder, read `existingCommentMeta` from `liveWo.Comment` (parse failures → `{}`), add decoded fallbacks (`...(Array.isArray(liveWo.DailyLogs) ? { daily_logs: liveWo.DailyLogs } : {})`, `...(Array.isArray(liveWo.Interruption_Logs) ? { interruption_logs: liveWo.Interruption_Logs } : {})`) before the explicit overrides, keep `startIso: startTimeStr`, `endIso`, `durationHours`, `detail`, `woStatus: closingStatus`, and the same `extraComment` keys (gross/sunday/lost/net, merged interruption logs, status_history). Keep the outer `try/catch` warn.

**Edge cases / failure modes**
- `get` is absent on a legacy/local client → the list snapshot + absolute `update` path is kept (accepted A4).
- Live row exists but has no `updated_at` → absolute `update` (no CAS possible), with a `console.warn` naming the WO.
- `get` is present but the row was deleted → skip, no create (do not resurrect a deleted synced WO).
- The live Comment is plain text with `<!--...-->` tags (decoded away by `WorkOrderAPI.get`) → the decoded `DailyLogs`/`Interruption_Logs` arrays are used as fallbacks.
- `buildRepairWorkOrderPayload` must keep throwing on unknown columns; do not add new columns to `WORKORDER_COLUMNS`.
- Do not change `syncWorkOrderToRepairRequest` (the reverse direction).

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/modules/repair/repairLifecycle.test.js src/modules/repair/repairWorkOrderSync.test.js src/features/repairflow/stepComplete.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] The repair→WO update re-reads the live row and merges its logs/history.
- [ ] The write is CAS-guarded with the live version and retries once from a fresh read.
- [ ] A failed live read writes nothing.
- [ ] Both writers (module + StepComplete) use the same shared writer.
- [ ] The existing absolute fallback for mocks/legacy still passes.

---

### Task 3: Paused repair targets — one open-status rule for start and release

**Finding:** B10. **Effort:** S.

**Files**
- Modify: `src/modules/repair/statusHistory.js` (export `OPEN_REPAIR_STATUSES`, `isOpenRepairStatus`)
- Modify: `src/modules/repair/index.js` (export both)
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (start gate + release gate)
- Tests: `src/modules/repair/statusHistory.test.js`, `src/features/workorders/workOrderInterruptionHandlers.test.js`

**Bug Contract**
- **C:** a WO-A technician T is inserted into repair RR-B while RR-B is paused (`WAITING_PARTS`, `WAITING_SUMMARY`, or `WAITING_DYE_TEST`); later the interruption is stopped or its log deleted.
- **P:** the release removes T from RR-B's `technician_name` and leaves RR-B's paused status intact (only APPROVED/IN_PROGRESS drop to `WAITING_TECH` when the last technician is pulled). The stop is not reported as skipped and the source technicians are restored normally.
- **Preserved:** start's target eligibility (the same 10 codes), the auto-approve/auto-assign behavior, every other release branch (WO target, dual target, conflicts, compensation), the `skipped`/`reason` contract, and all status-history encoding.

**Exact RED tests**

1. `src/modules/repair/statusHistory.test.js` — `it('isOpenRepairStatus covers paused and active repair statuses', ...)`
   - True for `PENDING`, `WAITING_TECH`, `APPROVED`, `WAIT_PARTS`, `WAITING_PARTS`, `IN_PROGRESS`, `WAITING_SUMMARY`, `WAITING_DYE_TEST`; case-insensitive (`waiting_parts`).
   - False for `COMPLETED`, `CANCELLED`, `REJECTED`, `''`, `null`.
2. `src/features/workorders/workOrderInterruptionHandlers.test.js` — `it('stop: releases a paused WAITING_PARTS repair target and keeps its paused status', ...)`
   - Interruption entry `{ id:'INT-RR-PARTS', is_active:true, pulled_techs:['ช่าง1'], target_req_id:'rr-parts', start_time:'2026-11-01T08:00:00.000Z' }`; `repairRequests: [{ id:'rr-parts', status:'WAITING_PARTS', technician_name:'ช่าง1, ช่าง2' }]`.
   - `repairModule.updateRepairRequest` resolves `{ ok:true, data:{ id:'rr-parts', status:'WAITING_PARTS', technician_name:'ช่าง2' } }`.
   - `await stopInterruption({ ...d, logId:'INT-RR-PARTS', returnTechsToJob:true })`.
   - Assert `updateRepairRequest` called with `expect.objectContaining({ status:'WAITING_PARTS', technician_name:'ช่าง2' })` and `expect.objectContaining({ expectedUpdatedAt: expect.anything() })` when the row has a version; assert the source WO restore ran (`d.saveJob` called).
3. `it('delete: releases a paused WAITING_DYE_TEST repair target instead of skipping it', ...)` — mirror the existing delete-release test at `delete: releases pulled technicians from active target Work Order`; assert `updateRepairRequest` is called with the paused status and the pulled technician removed.

**Implementation steps (ordered)**

- [ ] 1. `statusHistory.js`: add the module-level set with exactly the codes used today by start — `PENDING`, `WAITING_TECH`, `APPROVED`, `WAIT_PARTS`, `WAITING_PARTS`, `IN_PROGRESS`, `WAITING_SUMMARY`, `WAITING_DYE_TEST` (upper-cased comparison; no Thai aliases to avoid widening start eligibility) — and `export function isOpenRepairStatus(status)`.
- [ ] 2. `index.js`: export both.
- [ ] 3. `workOrderInterruptionHandlers.js`: delete the local `OPEN_REPAIR_STATUSES` and use `isOpenRepairStatus(currentReqStatus)` in the start branch. Import it from `../../modules/repair`.
- [ ] 4. In `releaseInterruptionTargets`, replace `if (matchedReq && (reqStatus === 'APPROVED' || reqStatus === 'IN_PROGRESS'))` with `if (matchedReq && isOpenRepairStatus(reqStatus))`.
- [ ] 5. Next-status rule:
  ```js
  const isActiveStatus = reqStatus === 'APPROVED' || reqStatus === 'IN_PROGRESS'
  const nextReqStatus = isActiveStatus && remainingReqTechs.length === 0 ? 'WAITING_TECH' : reqStatus
  ```
  Keep the existing history encoding only when `nextReqStatus !== reqStatus`.
- [ ] 6. Do not touch the WO-target release or the source compensation.

**Edge cases / failure modes**
- A paused repair with zero remaining technicians keeps the paused status; assigning a technician later must not silently resume it without the parts/test flow. That is the deliberate ruling (see R3).
- `WAITING_TECH` with remaining technicians (data drift) keeps `WAITING_TECH`; no new transition is invented.
- A completed/cancelled/rejected target is still excluded by `isOpenRepairStatus` → no release, same as today.
- The delete path uses the same `releaseInterruptionTargets`, so no second implementation is needed.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/modules/repair/statusHistory.test.js src/features/workorders/workOrderInterruptionHandlers.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] Start and release use one exported open-status set.
- [ ] A paused target is released (technician removed) and keeps its status.
- [ ] An active target with the last technician pulled still becomes `WAITING_TECH`.
- [ ] No other release/compensation behavior changes.

---

### Task 4: End-before-start validation on every completion path

**Finding:** B13. **Effort:** S.

**Files**
- Modify: `src/utils/safeDate.js` (`shouldRejectEndBeforeStart`, `WORK_ORDER_END_START_TOLERANCE_MS`)
- Modify: `src/features/workorders/workOrderInterruptions.js` (`resolveWorkOrderStartValue`; reuse in `computeCompleteDuration`)
- Modify: `src/features/workorders/workOrderSubmitHandlers.js` (`completeJob`)
- Modify: `src/features/workorders/workOrderEdit.js` (`saveEditJob`)
- Modify: `src/features/workorders/workOrderDailyLogHandlers.js` (`saveDailyLog`)
- Tests: `src/utils/safeDate.test.js`, `src/features/workorders/workOrderSubmitHandlers.test.js`, `src/features/workorders/workOrderEdit.test.js`, `src/features/workorders/workOrderDailyLogHandlers.test.js`

**Bug Contract**
- **C:** a completion/edit/daily-log sets the job to a completed status with an end time at least 60 seconds before the start (admin mis-entry, a previous-day end, or a future `StartTimestamp`).
- **P:** the save is refused before any write; the user sees a Thai error naming the date problem; no COMPLETED row with `EndTimestamp < StartTimestamp`, no duration 0, and no false on-time KPI.
- **Preserved:** the existing 60-second clamp (an end 1–59 seconds before the start is still clamped to the start), valid completions, the missing-date warnings, reopen paths, and duration computation for valid input.

**Exact RED tests**

1. `src/utils/safeDate.test.js` — `it('rejects an end at or beyond one minute before the start', ...)`
   - `shouldRejectEndBeforeStart('2026-12-12T10:00:00', '2026-12-12T09:00:00') === true`
   - `...('2026-12-12T10:00:00', '2026-12-12T09:59:30') === false`
   - `...('2026-12-12T10:00:00', '2026-12-12T09:59:00') === true`
   - invalid/missing either side → `false`.
2. `src/features/workorders/workOrderSubmitHandlers.test.js` — `it('complete: rejects an end time more than a minute before the start', ...)`
   - Start `10:00`, end `09:00` on the same local date; assert `saveJob` not called, `toast.error('เวลาจบงานไม่ถูกต้อง', expect.stringContaining('ก่อนเวลาเริ่มงาน'))`, and `setCompSubmitting` last called with `false`.
3. `src/features/workorders/workOrderEdit.test.js` — `it('saveEditJob: rejects completing with an end before the start before any transfer or write', ...)`
   - `editJob.Status='COMPLETED'`, `_prevStatus='IN_PROGRESS'`, start `10:00`, end `09:00`; `workOrderApi.get` resolves the live row; assert `saveJob` not called and `toast.error` shows the date message.
4. `src/features/workorders/workOrderDailyLogHandlers.test.js` — `it('save: refuses to complete when the start time is more than a minute in the future', ...)`
   - `dailyLogJob.StartTimestamp = new Date(Date.now() + 2*3600_000).toISOString()`, status `COMPLETED`, details filled; assert `saveJob` not called and `toast.error` shows the date message.
5. Preserved: the existing `complete: clamps same-minute completion…` test stays green unchanged.

**Implementation steps (ordered)**

- [ ] 1. `safeDate.js`: add `export const WORK_ORDER_END_START_TOLERANCE_MS = 60_000` and
  ```js
  export function shouldRejectEndBeforeStart(startValue, endValue, toleranceMs = WORK_ORDER_END_START_TOLERANCE_MS) {
    const start = parseValidDate(startValue)
    const end = parseValidDate(endValue)
    if (!start || !end) return false
    return end.getTime() <= start.getTime() - toleranceMs
  }
  ```
- [ ] 2. `workOrderInterruptions.js`: add `export function resolveWorkOrderStartValue(job)` with the exact expression currently inside `computeCompleteDuration` (`StartTimestamp || DateStart || (StartDate && StartTime ? ... ) || created_at`); use it inside `computeCompleteDuration` (output-identical).
- [ ] 3. `completeJob`: replace the inline `startRaw` expression with `resolveWorkOrderStartValue(latestCompJob)`; after `parsedEnd` is validated, **before** the clamp:
  ```js
  if (shouldRejectEndBeforeStart(startRaw, parsedEnd)) {
    toast.error('เวลาจบงานไม่ถูกต้อง', 'เวลาจบงานต้องไม่ก่อนเวลาเริ่มงานเกิน 1 นาที กรุณาตรวจสอบอีกครั้ง')
    return
  }
  ```
  Keep the clamp block exactly as-is after this guard.
- [ ] 4. `saveEditJob`: immediately after `buildEditJobPayload`, compute `const wasCompleted = getWorkOrderStatusMeta(editJob._prevStatus).isCompleted` (reuse the existing `wasCompleted` value computed just below) and:
  ```js
  const sameDateValue = (a, b) => {
    const ta = String(a || '').trim()
    const tb = String(b || '').trim()
    if (!ta && !tb) return true
    const ma = Date.parse(ta)
    const mb = Date.parse(tb)
    return Number.isFinite(ma) && Number.isFinite(mb) ? ma === mb : ta === tb
  }
  const datesChanged =
    !sameDateValue(payload.StartTimestamp, editJob.StartTimestamp) ||
    !sameDateValue(payload.EndTimestamp, editJob.EndTimestamp) ||
    !sameDateValue(payload.EndDate, editJob.EndDate) ||
    !sameDateValue(payload.EndTime, editJob.EndTime)
  if (isCompleted && (!wasCompleted || datesChanged)) {
    const startValue = resolveWorkOrderStartValue(payload)
    const endValue = payload.EndTimestamp || payload.DateEnd
    if (shouldRejectEndBeforeStart(startValue, endValue)) {
      toast.error('เวลาจบงานไม่ถูกต้อง', 'เวลาจบงานต้องไม่ก่อนเวลาเริ่มงานเกิน 1 นาที กรุณาตรวจสอบอีกครั้ง')
      return
    }
  }
  ```
  Comparing parsed times (not raw strings) avoids a false `datesChanged` when `syncEditedDateFields` normalizes `HH:mm` to an ISO `EndTime` on an otherwise unchanged row.
  This runs **before** `planEditTechnicianTransfers`/`releaseTransferredSources`, so a rejected date edit releases nothing. It leaves a comment-only save of a legacy invalid completed row untouched.
- [ ] 5. `saveDailyLog`: inside the retry loop after `buildDailyLogSavePayload`, when the handler is about to write a completion (`nextMeta.isCompleted && (!currentMeta.isCompleted || !currentJob.EndDate)` — the same condition that builds `completionPatch`), validate `resolveWorkOrderStartValue(liveJob)` against `payload.EndTimestamp || payload.DateEnd`; on violation → the same toast and `return` (the `finally` resets `dailyLogSubmitting`). A log added to an already-completed job does not re-validate its existing dates.
- [ ] 6. Do not change `computeCompleteDuration` math, `syncEditedDateFields`, or the clamp tolerance.

**Edge cases / failure modes**
- Missing/invalid start or end → not this guard's job; existing presence warnings and duration fallbacks stay.
- An existing COMPLETED row with legacy inverted dates is still saved on a comment-only edit (no date change, no completion transition); a date edit or a fresh completion is rejected until corrected. This is the deliberate cost (R4).
- The end date/time built from `compEndDate`/`compEndTime` is local time (Asia/Bangkok in tests), consistent with `computeCompleteDuration`.
- Exact 60 seconds is rejected (the clamp only covers `< 60_000`), so there is no gap where a negative duration slips through.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/utils/safeDate.test.js src/features/workorders/workOrderSubmitHandlers.test.js src/features/workorders/workOrderEdit.test.js src/features/workorders/workOrderDailyLogHandlers.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] Complete/edit/daily-log all reject an end ≥60s before the start with the same Thai message.
- [ ] The 1–59s clamp is unchanged.
- [ ] No write/transfer happens before the rejection.
- [ ] Valid completions and durations are byte-identical.

---

### Task 5: WO edit modal — explicit `statusTouched` signal (M2)

**Finding:** M2. **Effort:** S.

**Files**
- Modify: `src/features/workorders/workOrderModalOpeners.js` (`buildEditModalState`)
- Modify: `src/features/workorders/WorkOrders.jsx` (`toggleEditTechSelection`, `handleEditStatusChange`)
- Modify: `src/features/workorders/WorkOrdersEditModal.jsx` (status select fallback)
- Modify: `src/features/workorders/workOrderEdit.js` (`mergeLiveStatusFields`)
- Tests: `src/features/workorders/workOrderEdit.test.js`, `src/features/workorders/workOrderModalOpeners.test.js`, `src/features/workorders/WorkOrdersEditModal.test.jsx`

**Bug Contract**
- **C:** the edit modal is open on an IN_PROGRESS WO; the user only adds/removes technicians (the UI auto-flips IN_PROGRESS↔WAITING_TECH); another device completes the WO meanwhile.
- **P:** the save does not treat the auto flip as a status edit: the live `COMPLETED` status/history/completion meta survive, while the technician edit still wins.
- **C2:** the user explicitly changes the status dropdown (including to WAITING_TECH).
- **P2:** the payload status/history win exactly as today, even if the live row changed.
- **C3:** the snapshot has no `statusTouched` field (legacy callers/tests).
- **P3:** the old `payload.Status !== _prevStatus` heuristic remains the fallback.
- **Preserved:** B3's live-status merge, completion/reopen clearing, history de-duplication, and all toasts.

**Exact RED tests**

1. `src/features/workorders/workOrderEdit.test.js` — `it('mergeLiveStatusFields: an auto tech-driven flip is not a deliberate status edit when statusTouched is false', ...)`
   - `payload = { Status:'WAITING_TECH', Technicians:'', StatusHistory:[{status:'WAITING_TECH'}] }`; `live = { Status:'COMPLETED', CompletedBy:'admin', StatusHistory:[{status:'IN_PROGRESS'},{status:'COMPLETED'}] }`.
   - `mergeLiveStatusFields(payload, { _prevStatus:'IN_PROGRESS', statusTouched:false }, live)` → `Status === 'COMPLETED'`, `CompletedBy === 'admin'`.
   - `statusTouched:true` → `Status === 'WAITING_TECH'`.
   - No `statusTouched` → old behavior (`Status === 'WAITING_TECH'` because `payload.Status !== _prevStatus`).
2. `it('saveEditJob: a technician-only edit preserves a concurrent completion', ...)`
   - `editJob = { id:'wo-m2', Job_ID:'JOB-M2', Status:'IN_PROGRESS', _prevStatus:'IN_PROGRESS', statusTouched:false, Technicians:'ช่างA', updated_at:'STALE' }`; `editTechs: []` (payload auto-flips to WAITING_TECH); live is COMPLETED with `updated_at:'U1'` and completion meta.
   - Assert the saved payload `Status === 'COMPLETED'`, completion meta from live, `Technicians === ''` (the user's edit), and options `{ expectedUpdatedAt:'U1' }`.
3. `src/features/workorders/workOrderModalOpeners.test.js` — `it('buildEditModalState: starts with statusTouched false', ...)` → `s.editJob.statusTouched === false`.
4. `src/features/workorders/WorkOrdersEditModal.test.jsx` — `it('marks statusTouched when the status select changes through the fallback setter', ...)` → render without `onEditStatusChange`, change the status select, assert `setEditJob` called with `expect.objectContaining({ statusTouched:true, Status:'WAITING_TECH' })`.

**Implementation steps (ordered)**

- [ ] 1. `buildEditModalState`: add `statusTouched: false` to the returned `editJob` (after `_prevStatus`).
- [ ] 2. `WorkOrders.handleEditStatusChange`: return `{ ...prev, Status: nextStatusCode, statusTouched: true }`. Leave `toggleEditTechSelection`/`syncEditStatusOnTechToggle` **without** setting it (the auto flip is derived, not a user status edit).
- [ ] 3. `WorkOrdersEditModal`: in the fallback branch (`else setEditJob({ ...editJob, Status: nextStatusVal })`) also set `statusTouched: true`. The `onEditStatusChange` path is handled by step 2. Do not change the date-field setters (they spread `editJob`, preserving the flag).
- [ ] 4. `mergeLiveStatusFields`:
  ```js
  const hasStatusTouched = typeof snapshotJob?.statusTouched === 'boolean'
  const statusEdited = hasStatusTouched
    ? snapshotJob.statusTouched
    : (snapshotJob?._prevStatus === undefined || payload.Status !== snapshotJob._prevStatus)
  if (statusEdited) return payload
  ```
  Leave the rest of the merge unchanged.
- [ ] 5. Do not strip `statusTouched` from `editJob` in `buildEditJobPayload`; it is not a DB column and `encodeWorkOrderForDb` drops unknown fields, but add it to the destructured UI-only fields if the encoder logs unknown keys (prefer `const { ..., statusTouched, ...cleanJob }` next to `_prevStatus` to be explicit).

**Edge cases / failure modes**
- `statusTouched` absent (older tests/other callers) → the exact old heuristic, so no behavior change outside the modal.
- A user changes the status and then toggles technicians: `statusTouched` stays `true`; the user's status wins.
- A user toggles technicians and then changes the status: `true`; wins.
- The auto flip with a concurrent live pause (WAITING_TECH) adopts the live status; the technician list may temporarily not match the derived flip until the next status edit (documented residual).

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderEdit.test.js src/features/workorders/workOrderModalOpeners.test.js src/features/workorders/WorkOrdersEditModal.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] The modal starts with `statusTouched:false`.
- [ ] Only explicit dropdown changes set it true.
- [ ] The merge honors it and falls back to `_prevStatus` when absent.
- [ ] B3's existing merge tests pass unchanged.

---

### Task 6: Busy-repair source — live membership guard + versioned rollback (M3 + M4)

**Findings:** M3, M4. **Effort:** S/M.

**Files**
- Modify: `src/features/repairflow/RepairPage.jsx` (`StepApprove` `if (isSelectedBusy)` busy-repair branch, `cannotVerifyMsg`, catch rollback)
- Tests: `src/features/repairflow/stepApproveInterruption.test.jsx`

**Bug Contract**
- **C1 (M3):** the selected busy technician's source is an active repair request that is changed on another device while the approve page is open (finished, technician removed, or unreadable).
- **P1:** the interruption aborts before any write with a **repair-specific** message (`ใบแจ้งซ่อมต้นทาง…`), never the work-order copy; a finished source or one that no longer lists the technician is refused. The payload is rebuilt from the live repair row and patched with its live `updated_at`.
- **C2 (M4):** the detached repair release succeeded, then the target approval fails.
- **P2:** the rollback restores the live pre-release repair through the version returned by the release (`expectedUpdatedAt = releasedVersion`); if the release response carries no version, the legacy absolute patch is used; a rollback conflict is warned, not thrown.
- **Preserved:** the WO busy-source branch (A1), the free-technician flow, the target approval `expectedStatus:'PENDING'`, the LINE notification, and the approve lock.

**Exact RED tests** (`src/features/repairflow/stepApproveInterruption.test.jsx`)

Add `get: vi.fn(async () => null)` to the `RepairRequestAPI` mock (mock completion).

1. `it('busy-repair: aborts when the live source repair was completed by another device', ...)`
   - `WorkOrderAPI.list` → `[]`; `RepairRequestAPI.list` → the APPROVED `rr-source`; `RepairRequestAPI.get` → `{ ...source, status:'COMPLETED', updated_at:'R1' }`.
   - Trigger the orange approve; assert the repair-specific finished message (e.g. `/ใบแจ้งซ่อมต้นทางถูกปิดงานไปแล้ว/`), `updateRepairRequest` not called, `approveRepairRequest` not called.
2. `it('busy-repair: aborts when the live source no longer lists the technician', ...)`
   - `get` → `{ ...source, technician_name:'ช่างคนอื่น', updated_at:'R1' }` → repair-specific technician-removed message; nothing written.
3. `it('busy-repair: uses a repair-specific cannot-verify message when the live read fails', ...)`
   - `get` rejects `Object.assign(new Error('read failed'), { status:500 })` → banner matches `/ไม่สามารถตรวจสอบสถานะล่าสุดของใบแจ้งซ่อมต้นทางได้/` and **not** `/ใบสั่งงาน/`; nothing written.
4. Update the existing `aborts the busy-repair interruption when the source repair request has no version` test: it must set `get` to the versionless source and expect the **repair** cannot-verify message.
5. Update the existing H5 test: set `get` to the live source (same fields, `updated_at:'R1'`); the `updateRepairRequest` expectation stays `{ expectedUpdatedAt:'R1' }`.
6. `it('busy-repair: rolls the detached repair back through the release version when approval fails', ...)`
   - `get` → live `{ id:'rr-source', status:'APPROVED', technician_name:'ช่างสมชาย', updated_at:'R1' }`; `updateRepairRequest.mockResolvedValueOnce({ ok:true, data:{ id:'rr-source', updated_at:'R2' } })`; `approveRepairRequest.mockRejectedValueOnce(new Error('DB write error'))`.
   - Trigger; assert a second `updateRepairRequest` call with `('rr-source', expect.objectContaining({ status:'APPROVED', technician_name:'ช่างสมชาย' }), { expectedUpdatedAt:'R2' })` and the error banner `DB write error`.

**Implementation steps (ordered)**

- [ ] 1. In the `busyRepair` branch, replace the snapshot guard with a live read:
  ```js
  const readLiveBusyRepair = async (id) => {
    if (!id || typeof RepairRequestAPI.get !== 'function') return null
    try { return (await RepairRequestAPI.get(id)) || null } catch { return null }
  }
  ```
  Use the busy repair id (`busyRepair.id || busyRepair.request_no`). If null → `setError('ไม่สามารถตรวจสอบสถานะล่าสุดของใบแจ้งซ่อมต้นทางได้ กรุณาลองใหม่')`; return.
- [ ] 2. Guards on the normalized live row: `isFinishedStatusValue(live.status)` → `setError('ใบแจ้งซ่อมต้นทางถูกปิดงานไปแล้ว กรุณาตรวจสอบข้อมูลล่าสุด')`; `!parseJobTechnicians({ Technicians: live.technician_name }).includes(tech.trim())` → `setError('ช่างคนนี้ถูกย้ายออกจากใบแจ้งซ่อมต้นทางแล้ว กรุณาตรวจสอบข้อมูลล่าสุด')`; `!live.updated_at` → the repair cannot-verify message. All before any write.
- [ ] 3. Build the release patch from `liveBusyRepair` (normalized via `normalizeRepairRecord`): `busyOrigTechs`, `busyRemainingTechs`, and `nextBusyRepairStatus` using **today's exact expression** — `busyRemainingTechs.length === 0 ? 'WAITING_TECH' : resolveAutoWaitingStatus({ currentStatus: live.status || 'APPROVED', technicians: busyRemainingTechs })`. This is the busy **source** release (an active APPROVED/IN_PROGRESS repair), not B10's paused-target release. Build `sourceNextHist` and `sourceProblem` from the live row; use `{ expectedUpdatedAt: liveBusyRepair.updated_at }`.
- [ ] 4. Capture the release result: `const releaseRes = await updateRepairRequest(...)`; set `detachedRepairRollback = { repairId: liveBusyRepair.id || liveBusyRepair.request_no, liveRepair: liveBusyRepair, releasedVersion: releaseRes?.data?.updated_at ?? null }` **after** the successful release.
- [ ] 5. In the `catch`, for `detachedRepairRollback`: build the rollback patch from `liveRepair` (status, technician_name, `raw_problem_description || problem_description`; `updateRepairRequest` stamps its own `updated_at`), and call `updateRepairRequest(repairId, patch, releasedVersion ? { expectedUpdatedAt: releasedVersion } : {})`. Keep the `console.warn` on failure.
- [ ] 6. Keep the WO `cannotVerifyMsg` constant for the WO branch; define the repair messages next to it. Do not change the standard/free-tech path.

**Edge cases / failure modes**
- `RepairRequestAPI.get` missing (legacy mock/client): treat as cannot-verify (fail closed), not as the snapshot.
- The live repair still has a version but the target approval fails for a non-conflict reason → rollback with the release version; if another device changed the repair since the release, the rollback CAS loses and only warns (the user sees the original error).
- The source repair is finished between the live read and the patch → `RECORD_CONFLICT` → the existing conflict banner, before the target approval.
- A repair with multiple technicians: only `tech` is removed; the rest stay.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/repairflow/stepApproveInterruption.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] The busy-repair branch live-reads and verifies finished/technician membership before writing.
- [ ] Repair-specific messages are used for repair sources.
- [ ] The detached rollback is CAS-guarded with the release version.
- [ ] Existing WO-source tests and the free-tech path pass unchanged.

---

### Task 7: PM sync retry refetches work orders; read failures are not conflicts (B4 + M5)

**Findings:** B4, M5. **Effort:** S.

**Files**
- Modify: `src/components/pm/monthlyScheduleSync.js` (`createScheduleReadFailedError`, `saveScheduleItems`, `runMonthlyScheduleTargets`)
- Modify: `src/components/pm/PMMonthlyScheduleView.jsx` (`runMonthlyScheduleTargets` call site — no signature change expected; verify the error surfacing)
- Tests: `src/components/pm/monthlyScheduleSync.test.js`

**Bug Contract**
- **C1 (B4):** device A completes WO-A and device B completes WO-B at nearly the same time; B's month write wins; A's attempt conflicts and retries. A's WO list was loaded before the retry and still shows WO-B as IN_PROGRESS.
- **P1:** the retry (and the first attempt) load the WO list **inside** the attempt loop; the retried payload reflects WO-B's current COMPLETED status. Both devices' completions survive.
- **C2 (M5):** the month snapshot cannot be read (offline/5xx) twice.
- **P2:** the write fails with `PM_SCHEDULE_READ_FAILED` and a Thai "cannot read the PM plan" message; it is not reported as `PM_SCHEDULE_CONFLICT` / "another user edited". A genuine version/CAS/unique conflict still uses `PM_SCHEDULE_CONFLICT`.
- **Preserved:** the per-key queue, one conflict retry for UI saves, success-only local/state commits, the auto-heal and explicit-save mutations, `persistScheduleItems` semantics (including its null-version-vs-existing-row conflict), and the background sync's best-effort behavior.

**Exact RED tests** (`src/components/pm/monthlyScheduleSync.test.js`)

1. `it('refetches work orders on the conflict retry so a concurrent completion is not downgraded', ...)`
   - `seededItems` includes an OTHER-machine block linked to WO-B (`workOrderId:'WO-B'`, status SCHEDULED).
   - `WorkOrderAPI.list` call 1 returns `[woA(COMPLETED), woB(IN_PROGRESS)]`; call 2 returns `[woA, woB(COMPLETED)]`.
   - `AppConfigAPI.list` returns the month with `updated_at:'U1'` then `'U2'`; `updateCas` rejects `PM_SCHEDULE_CONFLICT` once then resolves.
   - Call `syncPMWorkOrderToMonthlySchedule(woA, machines)`; assert the **second** written payload's WO-B item is COMPLETED (and the first attempt's was IN_PROGRESS).
2. `it('reports an unreadable month snapshot as a read failure, not a cross-device conflict', ...)`
   - `AppConfigAPI.list` rejects `new Error('network down')` for both attempts; `updateCas` not called.
   - `await expect(saveScheduleItems({ configKey, mutate: (items) => [...items, { id:'local-1' }] }))`
     `.rejects.toMatchObject({ code:'PM_SCHEDULE_READ_FAILED' })`; assert the message contains `อ่าน` and does not contain `ถูกแก้ไขโดยผู้ใช้อื่น`.
3. Update the existing `fails closed when the month version cannot be read` test: expected code becomes `PM_SCHEDULE_READ_FAILED` (intentional test-lock; the localStorage/`updateCas` assertions stay).
4. Keep the existing `retries once with freshly loaded items when another device wrote the month first` and the `retries the sync once when the first snapshot read fails…` tests green — they lock the retry/progress behavior.

**Implementation steps (ordered)**

- [ ] 1. In `monthlyScheduleSync.js`:
  ```js
  export function createScheduleReadFailedError() {
    return Object.assign(
      new Error('อ่านข้อมูลแผน PM จากเซิร์ฟเวอร์ไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่'),
      { code: 'PM_SCHEDULE_READ_FAILED' }
    )
  }
  ```
- [ ] 2. `saveScheduleItems`: replace the final `throw createScheduleConflictError()` on `readFailed` with `throw createScheduleReadFailedError()`; keep the retry-once loop. Do not change the conflict branch.
- [ ] 3. `runMonthlyScheduleTargets`: move `const allWos = await loadWos()` **inside** the per-attempt loop (before `loadScheduleSnapshot`, so each attempt computes from a fresh WO list). On `readFailed`: `if (attempt === 0) continue; throw createScheduleReadFailedError()` (check before computing, and do not treat it as a conflict). Keep the conflict retry logic otherwise.
- [ ] 4. `PMMonthlyScheduleView.saveSchedule`: the existing `isConflict` branch already shows `err.message` for non-conflict errors; no change needed, but verify the read-failed message reaches the toast and no success toast/local write occurs. Do not add a reload on read failure.
- [ ] 5. Do not add a COMPLETED/CANCELLED downgrade guard (see R7) and do not make `saveScheduleItems` await async mutations.

**Edge cases / failure modes**
- `loadWos` throws: the current code has no catch around it; the background sync's caller catches. Keep that (do not swallow).
- A WO list that is empty on the retry: `syncWorkOrdersToMonthlyPlan` keeps the live month items and applies no WO fields; that is the current behavior.
- `persistScheduleItems` with `expectedUpdatedAt: null` and an existing versioned row stays `PM_SCHEDULE_CONFLICT` (concurrent create); only the snapshot-read branches produce the read-failed code.
- A read failure during a **background** sync is caught by the caller; no user toast is added.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/components/pm/monthlyScheduleSync.test.js src/components/pm/PMMonthlyScheduleView.test.jsx src/components/pm/monthlyScheduleProgress.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] Each sync attempt loads the WO list after the previous conflict.
- [ ] A retried payload reflects a concurrent completion.
- [ ] Read failures use `PM_SCHEDULE_READ_FAILED` and the read message.
- [ ] Version/CAS conflicts still use `PM_SCHEDULE_CONFLICT`.
- [ ] No success toast/local write on failure.

---

### Task 8: PM duplicate blocks — match by work-order identity, then planned date window

**Finding:** B20. **Effort:** M.

**Files**
- Modify: `src/components/pm/monthlyMachineResolve.js` (`isDateInPlannedWindow`, `selectSyncPlanItemIndex`, `selectRemovalPlanItemIndex`; `matchSyncPlanItem` delegates)
- Modify: `src/components/pm/monthlyPlanRemoval.js` (`resolveDeletedWoKeys` adds `delStartDate`; `removePMWorkOrderFromMonthlyPlan` resets/removes at most one block)
- Modify: `src/components/pm/PMMonthlyScheduleView.jsx` (`syncWorkOrdersToMonthlyPlan` passes `sDate`; removal passes the start date)
- Tests: `src/components/pm/monthlyPlanRemoval.test.js`, `src/components/pm/monthlyScheduleSync.test.js`

**Bug Contract**
- **C1:** the month has two or more blocks for the same machine (legitimate: auto-generate wraps a small machine set across blocks; or a manual duplicate), and a PM work order is completed for one of them.
- **P1:** the sync updates the block linked to that WO (`workOrderId`) when present; otherwise the block whose planned window contains the WO start date; otherwise the single machine match; otherwise the first **unlinked** block. If no block can be chosen without guessing, the sync appends an unplanned item and leaves every planned block untouched.
- **C2:** a PM work order for that machine is deleted.
- **P2:** the removal resets/removes exactly one block: the one linked to the WO, else the one whose window contains the WO start date, else the only machine match. With two or more machine matches and no id/date match, nothing is changed (a warning is logged).
- **Preserved:** the status/timing fields written by `applySyncWoToItem`, the unplanned-item builder, the alt-WO relink/reset rules, the existing `matchMonthlyItem` predicate and its tests, and the auto-generate schedule shape.

**New pure helpers (exact shapes)**

```js
// monthlyMachineResolve.js
export function isDateInPlannedWindow(item, dateStr) // plannedStartDate <= dateStr <= plannedEndDate (missing end → start only)

export function selectSyncPlanItemIndex(items = [], { effectiveKI = '', effectiveMC = '', woId = '', startDate = '' } = {})
// 0) workOrderId exact -> index
// 1) among machine matches (KI or MC, case-insensitive), a window containing startDate -> index
// 2) exactly one machine match -> index
// 3) among machine matches, the first item with no workOrderId -> index
// 4) otherwise -1 (caller appends an unplanned item)

export function selectRemovalPlanItemIndex(items = [], { delWoId = '', effectiveKI = '', effectiveMC = '', startDate = '' } = {})
// 0) workOrderId exact, or the id ends with `-UNPLANNED-<delWoId>` -> index
// 1) machine match + window containing startDate -> index
// 2) exactly one machine match -> index
// 3) otherwise -1 (caller changes nothing)
```

**Exact RED tests**

1. `src/components/pm/monthlyPlanRemoval.test.js` — `it('resets only the block linked to the deleted work order', ...)`
   - `items = [block1(mc:'M1',ki:'K1',planned 01–03,status:'IN_PROGRESS',actualTech:'A'), block2(mc:'M1',ki:'K1',planned 05–07,status:'COMPLETED',workOrderId:'WO-2')]`; delete `{ Job_ID:'WO-2', MC:'M1', KI:'K1', StartDate:'2026-11-05' }`.
   - Assert block2 is reset (`status:'SCHEDULED'`, `workOrderId:null`) and block1 keeps `status:'IN_PROGRESS'`/`actualTech:'A'`.
2. `it('uses the deleted work order start date when no block is linked', ...)` — both blocks unlinked, deleted WO StartDate in block2's window → only block2 reset.
3. `it('leaves duplicate unlinked blocks untouched when the date is outside every window', ...)` — deleted WO StartDate `2026-11-20` → both blocks unchanged.
4. `src/components/pm/monthlyScheduleSync.test.js` — `it('sync: updates the block whose window contains the WO start date, not the first block of that machine', ...)`
   - Two unlinked blocks for the same machine (Nov 1–3 and Nov 5–7); `wo = { Job_ID:'WO-B20', JobType:'PM', MC:'M1', KI:'K1', StartDate:'2026-11-05', Status:'COMPLETED' }`.
   - `syncWorkOrdersToMonthlyPlan(items, [wo], [], 2026, 11)` → block2 `status:'COMPLETED'`, block1 `status:'SCHEDULED'`.
5. `it('sync: appends an unplanned item instead of guessing between duplicate unlinked blocks', ...)`
   - Two blocks with windows that do not contain the WO start date and neither linked → both stay SCHEDULED; a new `isUnplanned:true` item with `workOrderId:'WO-B20'` is appended.
6. Preserved: the existing `matchMonthlyItem` tests stay green unchanged.

**Implementation steps (ordered)**

- [ ] 1. Add the three helpers to `monthlyMachineResolve.js`. Normalize machine comparisons with `String(...).trim().toUpperCase()`; treat an empty `plannedEndDate` as a start-only match.
- [ ] 2. `matchSyncPlanItem(updatedItems, effectiveKI, effectiveMC, woId, startDate)` → `return selectSyncPlanItemIndex(updatedItems, { effectiveKI, effectiveMC, woId, startDate })`. Keep the export and the old 4-arg signature working (5th optional).
- [ ] 3. `PMMonthlyScheduleView.syncWorkOrdersToMonthlyPlan`: call `matchSyncPlanItem(updatedItems, effectiveKI, effectiveMC, woId, sDate)` (the `woFields` already contain `sDate`). If it returns `-1`, the existing append branch runs (unplanned item) — no other change.
- [ ] 4. `monthlyPlanRemoval.resolveDeletedWoKeys`: add `delStartDate = extractLocalScheduleDateStr(StartDate || DateStart || StartTime || StartTimestamp || created_at)` (import `extractLocalScheduleDateStr` from `./monthlyMachineResolve`).
- [ ] 5. `removePMWorkOrderFromMonthlyPlan`: compute `const matchIndex = selectRemovalPlanItemIndex(monthlyItems, { delWoId, effectiveMC, effectiveKI, startDate: delStartDate })`; iterate with the index and push every non-matching item unchanged. At `matchIndex`, keep the existing unplanned/re-link/reset logic (derive `itemMC`/`itemKI` directly from the item). If `matchIndex < 0`, return a shallow copy of the items and `console.warn` once (do not guess).
- [ ] 6. Do not add a hard duplicate-creation block in `handleSaveItem` (see R9); duplicates are legitimate. Do not change `applySyncWoToItem`, `buildUnplannedSyncItem`, `resetPlannedItem`, or `buildRelinkedItem`.

**Edge cases / failure modes**
- An item with no `workOrderId` and an empty planned window: only a unique machine match can select it; otherwise ambiguous → append/none.
- A WO with no dates: `resolveSyncWoDates` supplies `${prefix}-01`; it can match only a block whose window includes the 1st. Ambiguity is handled by the unlinked fallback.
- A `delWoId` matching an unplanned item's synthetic id (`...-UNPLANNED-WO-2`) is matched by suffix; the alt-WO logic still runs.
- Completed blocks with the same machine: date/id matching picks one; the others keep their progress.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/components/pm/monthlyPlanRemoval.test.js src/components/pm/monthlyScheduleSync.test.js src/components/pm/PMMonthlyScheduleView.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] A completion lands on the intended block of a duplicated machine.
- [ ] A deletion resets/removes at most one block.
- [ ] Ambiguous cases never guess: append an unplanned item / change nothing.
- [ ] Existing matching helpers and their tests are unchanged.

---

### Task 9: Annual PM summary — prefetch the twelve month rows

**Finding:** B11. **Effort:** S.

**Files**
- Modify: `src/components/pm/PMMonthlyScheduleView.jsx` (annual prefetch effect)
- Test: `src/components/pm/PMMonthlyScheduleView.test.jsx`

**Bug Contract**
- **C:** the user opens the annual 12-month view on a device that has not loaded most months (new device / cleared cache); `AppConfigAPI.list()` contains rows for months that are not in `allSchedules`/localStorage.
- **P:** the view fetches the config list once for the selected year and fills every missing `pm_monthly_schedule_<year>-MM` key from those rows, so every month's plan/completed counts are real (not 0) without navigating to each month.
- **Preserved:** the currently loaded/edited month is never overwritten by the prefetch; no localStorage writes; parse failures and read failures are skipped silently; month navigation/realtime/focus behavior is unchanged.

**Exact RED test** (`src/components/pm/PMMonthlyScheduleView.test.jsx`)

`it('prefetches all twelve months for the annual summary without visiting them', ...)`
- `const year = new Date().getFullYear()`; `AppConfigAPI.list.mockResolvedValue([{ id:'cfg-jan', key:`pm_monthly_schedule_${year}-01`, value: JSON.stringify([{id:'jan-1'},{id:'jan-2'}]), updated_at:'J1' }, { id:'cfg-feb', key:`pm_monthly_schedule_${year}-02`, value: JSON.stringify([{id:'feb-1'}]), updated_at:'F1' }])`.
- Render; click the annual tab (`/สรุปภาพรวมทั้งปี/`); `await waitFor` until the January row shows `2`.
- Assert with `within(screen.getByText('มกราคม').closest('tr'))`: the "แผนทั้งหมด" cell is `2`; the February row shows `1`.
- Restore `AppConfigAPI.list.mockResolvedValue([])` at the end of the test so later tests do not inherit the rows.
- Add `within` to the testing-library import.

**Implementation steps (ordered)**

- [ ] 1. Add an effect after `loadMonthSchedule`:
  ```js
  useEffect(() => {
    if (viewMode !== 'annual') return undefined
    let cancelled = false
    ;(async () => {
      try {
        const list = await AppConfigAPI.list()
        if (cancelled || !Array.isArray(list)) return
        const prefix = `pm_monthly_schedule_${selectedYear}-`
        const incoming = {}
        for (const row of list) {
          const key = row?.key
          if (!key || !key.startsWith(prefix)) continue
          try {
            const parsed = JSON.parse(row.value)
            if (Array.isArray(parsed)) incoming[key] = parsed
          } catch {}
        }
        if (Object.keys(incoming).length === 0) return
        setAllSchedules((prev) => {
          const next = { ...prev }
          for (const [key, items] of Object.entries(incoming)) {
            if (!Object.hasOwn(next, key)) next[key] = items
          }
          return next
        })
      } catch {}
    })()
    return () => { cancelled = true }
  }, [viewMode, selectedYear])
  ```
- [ ] 2. Fill **missing keys only** (`Object.hasOwn`): never overwrite the loaded/edited month.
- [ ] 3. Do not write localStorage, do not `resolveItemMachine`, and do not toast on failure.
- [ ] 4. Keep `annualSummary` reading `allSchedules` (the prefetch feeds it); no change to its computation.

**Edge cases / failure modes**
- The currently selected month is missing from the list: it stays as loaded (possibly empty) — no regression.
- A row value is malformed: skipped; its month stays 0.
- Switching the year in the annual view re-runs the effect (`selectedYear` dependency) and prefetches that year.
- The effect must not re-run on every `allSchedules` change (it does not depend on it).

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/components/pm/PMMonthlyScheduleView.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] All twelve month keys present in the config list appear in the annual summary after one visit.
- [ ] The loaded/edited month is not overwritten.
- [ ] No localStorage write and no failure toast.
- [ ] Switching years prefetches the new year.

---

### Task 10: Needle-set create — mirror failure is best-effort, not a failed create

**Finding:** B8. **Effort:** S.

**Files**
- Modify: `src/api/entities.js` (`NeedleSetAPI.create` post-insert block)
- Test: `src/api/needleSetCreateMirror.regression.test.js` (new)

**Bug Contract**
- **C:** `NeedleSetAPI.create` inserts the `needle_sets` row successfully, then the legacy config list/mirror write throws (5xx/413/offline).
- **P:** `create` resolves with the created set (no exception); the table insert happens exactly once; the modal closes and no retry creates a duplicate. A warning is logged with the failed mirror.
- **Preserved:** the schema-fallback insert path, the normal mirror (`NeedleSetAPI.list` + `saveSystemConfig`) when it succeeds, the returned normalized record, and all other `NeedleSetAPI` methods.

**Exact RED test** (`src/api/needleSetCreateMirror.regression.test.js`)

`it('keeps the create successful and inserts once when the legacy config mirror fails', ...)`
- `vi.mock('./dbClient')` router: `needle_sets.insert` resolves `{ data:[row], error:null }`; `needle_sets.select` resolves `{ data:[row], error:null }`; appconfig/workorders calls are irrelevant because the mirror is mocked.
- `vi.mock('../modules/systemConfig')`: `getSystemConfig: vi.fn(async () => [])`, `saveSystemConfig: vi.fn(async () => { throw new Error('mirror down') })`, plus the other named exports used by `entities.js` (`saveSystemConfigVersioned`, `deleteSystemConfig`) as `vi.fn()`.
- `const record = { id:'NS-9001', setId:'NS-9001', Set_ID:'NS-9001', machineId:'M1', needleModel:'N1', quantity:10 }`.
- `await expect(NeedleSetAPI.create(record)).resolves.toMatchObject({ id:'NS-9001' })`.
- Assert the `needle_sets` insert spy called once and `console.warn` called (spy).

**Implementation steps (ordered)**

- [ ] 1. In `NeedleSetAPI.create`, wrap the post-insert block (`const list = await NeedleSetAPI.list()` … `await saveSystemConfig('needle_sets', updated, { legacyWorkOrderId:'SYS_NEEDLE_SETS', localCacheKey:'textileops_tbl_needle_sets' })`) in `try { ... } catch (mirrorErr) { console.warn('[NeedleSetAPI] Legacy needle-set mirror failed; the table row is authoritative:', mirrorErr?.message || mirrorErr) }`.
- [ ] 2. Return `norm` unconditionally after the insert succeeds. Do not roll back the table row and do not rethrow.
- [ ] 3. Do not change `NeedleSetAPI.update`/`delete`/`updateStockCas` or the mirror helper used by `update`.

**Edge cases / failure modes**
- `NeedleSetAPI.list()` itself fails after the insert → also caught by the same block (best-effort), create resolves.
- A genuine insert failure still throws before the block (unchanged).
- A schema-fallback insert (`rethrowUnlessSchemaFallback`) still returns/proceeds exactly as today.
- The table is authoritative for `list()`; a stale blob is healed by the next successful mirror/list migration.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/api/needleSetCreateMirror.regression.test.js src/api/needleSetEntities.regression.test.js src/api/entities.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] A mirror failure no longer fails the create or invites a duplicate retry.
- [ ] The insert happens once and the created record is returned.
- [ ] A successful mirror path is unchanged.

---

### Task 11: Last-technician deletion — clear guard and message

**Finding:** M7. **Effort:** S.

**Files**
- Modify: `src/features/workorders/workOrderTechHandlers.js` (`deleteTech`)
- Modify: `src/features/workorders/WorkOrders.jsx` (pass `user` at the `deleteTech` call site)
- Test: `src/features/workorders/workOrderTechHandlers.test.js`

**Bug Contract**
- **C1:** a non-admin deletes the last remaining technician.
- **P1:** the delete is blocked before confirmation/API with `toast.warning('ต้องเก็บช่างอย่างน้อย 1 คน', 'เฉพาะ Admin เท่านั้นที่ล้างทะเบียนช่างทั้งหมดได้')`; no `confirm`, no `delete`, no state mutation.
- **C2:** the server rejects a delete with the empty-registry 409 (`status:409`, message containing `ทะเบียนช่างว่างเปล่า`) despite the pre-check (race/legacy).
- **P2:** the error toast shows the same clear "keep at least one / admin required" message, not the raw server text.
- **Preserved:** admin deletion of the last technician (server allows a clear), deletion when ≥2 technicians remain, the notification-roster warning, the success toast/reload, and the delete lock/`try` behavior.

**Exact RED tests** (`src/features/workorders/workOrderTechHandlers.test.js`)

1. `it('deleteTech: blocks a non-admin from deleting the last technician with a clear message', ...)`
   - `technicians: [{ id:'TECH-001', Technician_ID:'TECH-001', Name:'ช่างA' }]`, `user: { role:'technician' }`, `confirmFn: vi.fn()`, `deleteTechFn.delete: vi.fn()`.
   - Assert `confirmFn` not called, `deleteTechFn.delete` not called, `setTechnicians` not called, `toast.warning` called with `'ต้องเก็บช่างอย่างน้อย 1 คน'` and a body containing `Admin`.
2. `it('deleteTech: maps the server empty-registry 409 to the clear message', ...)`
   - `technicians` has 2 rows; `user` non-admin; `deleteTechFn.delete` rejects `Object.assign(new Error('ไม่อนุญาต: ทะเบียนช่างว่างเปล่า (การอ่านค่าอาจล้มเหลว) กรุณาลองใหม่'), { status:409 })`.
   - Assert `toast.error` title/body contain `ต้องเก็บช่างอย่างน้อย 1 คน` / `Admin`, and the raw `ทะเบียนช่างว่างเปล่า` string is not the body passed to the user (or is only in the warning log).
3. Update the existing `deleteTech: confirms, removes, reloads` test to pass `user: { role:'admin' }` (it deletes the only technician). Keep its assertions unchanged.
4. Add `user: { role:'admin' }` to the existing notification-mirror delete test (it deletes the only technician and its point is the mirror warning, not the guard).

**Implementation steps (ordered)**

- [ ] 1. Import `isAdminUser` from `./workOrderNormalize.js` in `workOrderTechHandlers.js`.
- [ ] 2. `deleteTech` signature: add `user = null`. At the top (after the `canDelete` guard, before `confirmFn`):
  ```js
  const isAdmin = isAdminUser(user)
  if (!isAdmin && Array.isArray(technicians) && technicians.length === 1) {
    toast?.warning?.('ต้องเก็บช่างอย่างน้อย 1 คน', 'เฉพาะ Admin เท่านั้นที่ล้างทะเบียนช่างทั้งหมดได้')
    return
  }
  ```
- [ ] 3. In the `catch`, before the generic error toast:
  ```js
  const isEmptyRegistryWrite = /ทะเบียนช่างว่างเปล่า/.test(String(e?.message || ''))
  if (isEmptyRegistryWrite) {
    toast.error('ต้องเก็บช่างอย่างน้อย 1 คน', 'เฉพาะ Admin เท่านั้นที่ล้างทะเบียนช่างทั้งหมดได้')
    return
  }
  ```
  Keep the `console.warn` before the branch (diagnostics). Match the message rather than requiring `e.status === 409`: the D1 adapter throws the raw `{ message, status }` error, while other adapters wrap it in `new Error(message)`, so the message is the stable signal.
- [ ] 4. `WorkOrders.jsx` line ~1408: pass `user` into the `deleteTech({ ... })` call.
- [ ] 5. Do not change `saveTech`, `TechnicianAPI`, the server guard, or the PII merge.

**Edge cases / failure modes**
- `technicians` is empty/undefined (failed load): the guard checks exactly `length === 1`, so an empty list reaches the server instead of being misclassified as "last technician".
- An admin deletes the last technician: allowed (the server bypasses the empty-registry guard for admins).
- A 409 from a non-empty-registry cause falls through to the generic error toast.
- `toast` is optional in this module (`toast?.warning?.`); keep the optional chaining style.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderTechHandlers.test.js src/features/workorders/workOrderTechSync.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] Non-admins cannot delete the last technician and see a clear message.
- [ ] The server 409 empty-registry case maps to the same message.
- [ ] Admin last-technician deletion and multi-technician deletion still work.
- [ ] No change to technician registry/PII code.

---

## Rulings on ambiguities (decision-complete)

**R1 — A3: `updated_at` ownership and the CAS token.**
`updateRepairRequest` owns `updated_at`: strip the caller's value and stamp a fresh ISO timestamp on every update. The edit modal CASes on the version captured **at open** (`editSnapshotVersionRef`), not on the live list copy — using the fresh list version with a stale payload would let the stale write pass the CAS. Quick status CASes on `status` only (`expectedStatus = rec.status`), because its patch is narrow (status/completion fields) and a whole-version guard would reject harmless concurrent technician/comment edits. On conflict: conflict toast → reload → close the modal (the form cannot be safely retried). **Cost if wrong:** a user loses typed text on a racing save and must reopen; a quick status that races with a status change fails even though only one field changed (desired).
**Rejected alternative:** passing `expectedUpdatedAt` on quick status — it would make a drawer stale after any concurrent tech edit and turn routine status changes into conflicts.

**R2 — B6: merge keys, retry, missing rows.**
- The live row is authoritative for `Comment` meta: keep live `daily_logs` and `interruption_logs` (from the JSON Comment or the decoded `DailyLogs`/`Interruption_Logs` arrays), other live meta keys, and the merged status history; the repair is authoritative for `Status`, `Tech`, dates, durations, and parts.
- One retry after a fresh `get` on `RECORD_CONFLICT`; a second conflict aborts. The sync is best-effort: the repair write has already succeeded and the next repair edit/completion heals the WO.
- A failed live read or a missing row → no write (fail closed). A row with no `updated_at` → absolute update (legacy, accepted A4).
**Cost if wrong:** a transient read failure skips the WO mirror until the next sync; a versionless legacy row still has no cross-device protection (same as A4).

**R3 — B10: paused next-status.**
Use one exported `isOpenRepairStatus` for start and release. On release, only `APPROVED`/`IN_PROGRESS` with zero remaining technicians become `WAITING_TECH`; `PENDING`, `WAITING_TECH`, and every paused status (`WAIT_PARTS`, `WAITING_PARTS`, `WAITING_SUMMARY`, `WAITING_DYE_TEST`) keep their status and only the technician is removed. This is a deliberate refinement of the report's `remaining===0 ? WAITING_TECH` shorthand: flipping a paused job to `WAITING_TECH` would silently resume/lose the parts/test reason. **Cost if wrong:** a paused job with no technician shows the pause status rather than "waiting for tech"; the parts/test flow must explicitly move it, which matches the existing pause semantics.

**R4 — B13: tolerance and scope.**
Tolerance is 60,000 ms. `end < start` and a gap `< 60s` → clamp (unchanged). `end <= start - 60s` → reject with `เวลาจบงานไม่ถูกต้อง` / `เวลาจบงานต้องไม่ก่อนเวลาเริ่มงานเกิน 1 นาที กรุณาตรวจสอบอีกครั้ง`. Scope: the complete modal always validates; the edit modal validates when it transitions to completed or touches a start/end field; the daily-log validates only when it writes a fresh completion. Missing/invalid dates fall through to the existing required-field checks. **Cost if wrong:** a legacy completed row with an edited date must be corrected before it can be saved; a completion exactly 60 seconds early is rejected rather than stored as 0. A comment-only edit/log on a legacy completed row is still allowed.
**Rejected alternative:** validating only when dates changed would let a completion transition with an auto-stamped `now` pair with a future start and write a negative interval; validating unconditionally would block harmless comment edits of legacy rows.

**R5 — M2: `statusTouched` plumbing.**
`buildEditModalState` sets `statusTouched:false`; `handleEditStatusChange` and the modal's fallback select set `true`; the technician toggle leaves it untouched. `mergeLiveStatusFields` prefers the boolean when present, else keeps the `_prevStatus` comparison (legacy callers/tests). **Cost if wrong:** when another device moved an ACTIVE WO between IN_PROGRESS and WAITING_TECH, a technician-only edit adopts the live status; the technician list may temporarily not match the derived flip until the next status edit. That is preferable to reverting a concurrent completion.

**R6 — M3/M4: live repair read, messages, rollback version.**
The busy-repair source gets the same live-read discipline as the busy WO: `RepairRequestAPI.get`, fail closed on a read failure/missing row, reject finished or technician-removed sources, and build the patch from the live row. Repair sources use `ใบแจ้งซ่อมต้นทาง` messages; the WO branch keeps `ใบสั่งงาน`. The detached rollback records `{repairId, liveRepair, releasedVersion}` where `releasedVersion` is `updateRepairRequest(...).data.updated_at`; CAS with it, and fall back to an unguarded patch only when the response has no version (mocks/legacy). **Cost if wrong:** a read failure blocks one-stop interruption from a repair source (fail closed); a rollback can still lose a race (warned, repair visible for manual correction).

**R7 — B4/M5: refetch, no downgrade guard, read-failure code.**
Refetch the WO list inside every `runMonthlyScheduleTargets` attempt. Do **not** add a COMPLETED/CANCELLED downgrade guard: a deliberate WO reopen must downgrade the month item, and the refetch supplies the current truth; a guard would hide reopens. Introduce `PM_SCHEDULE_READ_FAILED` for snapshot read failures in `saveScheduleItems`/`runMonthlyScheduleTargets`; keep `PM_SCHEDULE_CONFLICT` for CAS/version/unique conflicts and for `persistScheduleItems`' null-version-vs-existing-row case (concurrent create). **Cost if wrong:** an eventually consistent WO list on the retry can still project a stale status until the next sync; an offline save shows a connectivity message rather than "another user edited".

**R8 — B11: prefetch scope.**
Prefetch only when `viewMode === 'annual'`, only the selected year's 12 keys, and only fill keys absent from `allSchedules` (never overwrite the loaded/edited month). No localStorage write, no machine resolution, no error toast. **Cost if wrong:** a month already loaded stale (e.g. the selected month) is not refreshed by the annual view; realtime/focus reload still applies.

**R9 — B20: identity/window vs duplicate guard.**
Duplicate machine blocks are legitimate (auto-generate wraps a small machine set across 9 blocks; manual extra visits exist), so there is **no hard duplicate-creation block**. “Guard duplicate” means never guess when two or more blocks match: sync falls back to the first unlinked block or appends an unplanned item; removal changes nothing. Matching order is work-order id → planned window containing the WO start date → unique machine match → unlinked/first. **Cost if wrong:** an ambiguous completion creates an extra unplanned row (visible and correct, not destructive); an ambiguous deletion leaves the block's actual progress until an operator resets it.

**R10 — B8: mirror fail-open.**
Treat the post-insert legacy list/mirror as best-effort: warn and return the inserted row; do not roll back the table row. The table is authoritative for `list()`; a rollback could fail and would delete a row the user was told was saved. **Cost if wrong:** the legacy blob can lag until the next successful mirror/migration; no stock or identity data is lost.

**R11 — M7: message and guard.**
Block a non-admin deleting the **only** technician (exactly `length === 1`) before confirmation, and map the server's empty-registry 409 to the same message: title `ต้องเก็บช่างอย่างน้อย 1 คน`, body `เฉพาะ Admin เท่านั้นที่ล้างทะเบียนช่างทั้งหมดได้`. **Cost if wrong:** a non-admin cannot remove the last technician even in a workflow where the server would have merged; the admin can. This is the deliberate Batch-1 server-guard contract.

---

## Intentional test-lock updates (not weakening)

- `src/features/workorders/RepairRequestsView.test.jsx`: the toast mock becomes hoisted spies; the three quick-status `updateRepairRequest` assertions gain `{ expectedStatus: ... }`; new version/conflict tests. The `_id-only` no-version edit assertion stays two-argument (legacy path).
- `src/modules/repair/repairLifecycle.test.js`: the existing sync test's mock (no `get`/`updateCas`) keeps the absolute fallback path and stays green; new live/CAS/retry/skip tests are additive. The new `updated_at` test is additive.
- `src/features/repairflow/stepComplete.test.jsx`: the `WorkOrderAPI` mock gains `get`/`updateCas` (hoisted list); the existing numeric-ID test's matched WO has no `updated_at`, so it keeps asserting the absolute `update` fallback and passes unchanged. The new live/CAS test sets `updated_at` and asserts `updateCas`.
- `src/features/repairflow/stepApproveInterruption.test.jsx`: `RepairRequestAPI` gains `get`; the no-version test and H5 set `get`; the no-version expectation changes to the repair-specific message. New live-guard/rollback tests.
- `src/features/workorders/workOrderEdit.test.js`: new M2/date tests; the existing B3 merge test (no `statusTouched`) must pass unchanged and locks the fallback. The edit-date reject test is additive.
- `src/features/workorders/WorkOrdersEditModal.test.jsx`: additive fallback `statusTouched` assertion; existing status-routing test unchanged.
- `src/features/workorders/workOrderTechHandlers.test.js`: the existing “deletes the only technician” and notification-mirror delete tests pass `user:{role:'admin'}` (both delete the only fixture technician); new guard/409 tests are additive.
- `src/components/pm/monthlyScheduleSync.test.js`: the “fails closed when the month version cannot be read” test changes its expected code to `PM_SCHEDULE_READ_FAILED`; the retry/progress tests and the conflict tests stay unchanged. New B4/B20 tests are additive.
- `src/components/pm/monthlyPlanRemoval.test.js`: existing `matchMonthlyItem` tests unchanged; new single-match integration tests are additive.
- `src/components/pm/PMMonthlyScheduleView.test.jsx`: additive annual-prefetch test (with `within`); no existing assertion changes.
- `src/api/needleSetCreateMirror.regression.test.js`: new file.
- `src/utils/safeDate.test.js`: additive tolerance tests.

## Forbidden unrelated changes

- No change to `WorkOrderAPI.updateCas`, `createEntityClient`, `TechnicianAPI`, the technician PII merge/redaction, `SYS_TECHNICIANS`, or `functions/api/d1/query.js`.
- No change to `getPOItemApplyKey`, PO receive/replay/rollback, `NeedleSetAPI.updateStockCas`, `NeedleStock.jsx`, or the needle ledger.
- No change to `syncWorkOrderToRepairRequest` (the reverse direction) or `buildRepairWorkOrderPayload`'s column whitelist.
- No new status values, no `DELETING` status, no migrations, no new dependencies.
- Do not add a hard duplicate-machine block in `handleSaveItem`.
- Do not “fix” any accepted risk (A1–A8/B1–B10 in `2026-12-12-accepted-risks.md`).
- Do not change the PM `saveSchedule` queue/`saveScheduleItems` conflict semantics beyond the read-failed code.
- Do not push, tag, or bump the version.

---

## Execution notes

**Order:** 1 → 2 (same module/file family; Task 1 settles `updateRepairRequest` before Task 2's sync tests) → 3 → 4 → 5 (4 before 5: date validation lands before the `statusTouched` merge in the same file/test file) → 6 → 7 → 8 → 9 (PM: logic, then matching, then the read-only annual prefetch) → 10 → 11. Tasks 3, 6, 10, 11 are independent of the rest and can move, but keep one commit per task.

**Commit convention** (`fix(<scope>): <imperative>`, one commit per task, no `push`):
1. `fix(repair): stamp repair updates and CAS the drawer/modal writes`
2. `fix(repair): merge the live work order before the repair→WO sync writes`
3. `fix(workorders): release paused repair targets with one open-status rule`
4. `fix(workorders): reject end times before the start across completion paths`
5. `fix(workorders): track explicit status edits in the edit modal`
6. `fix(repairflow): verify the live repair source and version its rollback`
7. `fix(pm): refetch work orders on the sync retry and distinguish read failures`
8. `fix(pm): match PM schedule blocks by work-order identity and date`
9. `fix(pm): prefetch all twelve months for the annual summary`
10. `fix(needlestock): keep a needle-set create successful when the config mirror fails`
11. `fix(technicians): block deleting the last technician for non-admins with a clear message`

**Per-task review focus**
- T1: `updated_at` is writer-owned; the version captured at open (not the live list copy) is the token; quick status uses status only; both conflict paths reload and close; legacy versionless rows still save.
- T2: one shared writer; live read before build; live `Comment` logs/history survive; CAS + one fresh retry; failed read writes nothing; the StepComplete custom start/durations are unchanged.
- T3: one exported open set; paused status is preserved; only active statuses drop to WAITING_TECH; no other release branch changed.
- T4: one shared comparison; all three paths reject before any write/transfer; the clamp is unchanged; missing dates are not misclassified.
- T5: only the explicit dropdown sets `statusTouched`; the tech toggle does not; the fallback heuristic is intact for legacy snapshots.
- T6: no write before the live guards pass; repair-specific messages; rollback uses the release version and the live pre-release row.
- T7: `loadWos` is inside the attempt; read failures use the new code; CAS/unique conflicts keep the old code.
- T8: id → window → unique → unlinked ordering; at most one block transformed; ambiguous sync appends, ambiguous removal is a no-op; no duplicate-creation block.
- T9: annual-only, selected-year-only, missing keys only; no localStorage; the loaded month is untouched.
- T10: insert once, mirror best-effort, create resolves; the success mirror path unchanged.
- T11: non-admin last-technician guard before confirm; 409 mapping; admin path unchanged.

**Final whole-branch review focus**
- Cross-task interactions: Task 1's `updateRepairRequest` timestamp ownership must not conflict with Task 2's `buildSyncedWoPayload` (the sync writes the WO, not the repair). Task 4's date guard runs on the `buildEditJobPayload` output **before** Task 5's live status merge; therefore it only rejects a payload that the builder produced as COMPLETED (a real completion/date edit) and never a technician-only edit whose live row is still active. Task 5's `statusTouched` must not be treated as a DB column.
- Task 7's refetch and Task 8's date matching both affect the same background sync: confirm the refetched WO list is passed to `computeUpdatedItems` and the `sDate` used for matching comes from that same refreshed WO.
- Task 9 must not overwrite the current month loaded by Task 7's queue.
- Grep checks:
  - `rg "updated_at" src/features/workorders/RepairRequests.jsx` → no payload assignment; only the ref.
  - `rg "WorkOrderAPI.update\(" src/modules/repair src/features/repairflow/repairSteps.jsx` → no absolute WO update on the sync path (only the legacy fallback inside `writeSyncedWorkOrder`).
  - `rg "OPEN_REPAIR_STATUSES|isOpenRepairStatus" src` → one definition, used by start and release.
  - `rg "PM_SCHEDULE_READ_FAILED" src` → `monthlyScheduleSync.js` + tests only.
  - `rg "matchSyncPlanItem|selectRemovalPlanItemIndex" src/components/pm` → one matching implementation each.
  - `rg "statusTouched" src/features/workorders` → opener, WorkOrders handlers, modal fallback, merge, tests.
- Gate: `npm run lint` → 0 errors; `TZ=Asia/Bangkok npm test` → all pass, no skips; `npm run build` → clean.
- Ask for explicit approval before any `git push`.

**What NOT to do**
- Do not add a status/CAS guard to the repair modal that blocks legacy versionless rows from saving.
- Do not write `updated_at` from the caller or re-read it from the list for the repair modal CAS.
- Do not unify the StepComplete payload builder with `buildSyncedWoPayload` by changing the start time/durations; share only the writer.
- Do not add a COMPLETED/CANCELLED downgrade guard to the PM sync.
- Do not make the annual prefetch overwrite loaded months or write localStorage.
- Do not block duplicate machine blocks in the manual add form.
- Do not change the server, add migrations, or touch any accepted risk.
- Do not weaken, skip, delete, or `.only` any test.
- Do not `git push`, tag, or bump the version.
