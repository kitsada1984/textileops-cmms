# Batch 4 — Reliability Residuals (2026-12-12)

> **For agentic workers:** implement task-by-task (`subagent-driven-development` or inline). Every task is independently reviewable and must end GREEN on its own tests. Steps use `- [ ]` checkboxes.

**Date:** 2026-12-12
**Worktree:** `/home/kitsada/Documents/opencode/GemmaKnitCmms-batch4` (branch `fix/2026-12-12-batch4`)
**HEAD at plan time:** `684cc13` (`fix: close the Batch 3 final review gaps`)
**Spec:** `docs/superpowers/reports/2026-12-12-bug-hunt-d.md` (findings B16, B17, B18) plus the Batch 3 final-review deferred items I2, M1, M2, M7.
**Predecessors:** `docs/superpowers/plans/2026-12-12-batch1-high-risk.md`, `…batch2-stock-purchasing.md`, `…batch3-repair-pm.md`; `docs/superpowers/reports/2026-12-12-accepted-risks.md`; `.lattice/learnings/operational-learnings.md`.

## Objective

Close the last seven reliability residuals of the 2026-12-12 hunt without changing behavior outside the stated Bug Contracts. The remaining classes are all “the happy path lies about a second-order failure”:

1. a status write succeeds but its audit-history write is swallowed and reported as persisted (B16);
2. an interruption start writes repair rows with no version/status guard, so a concurrent writer is silently overwritten (B17);
3. a transfer batch rejects on the first failure while slower siblings keep releasing sources after the rollback loop has already run (B18);
4. the PM **UI** auto-sync retry re-applies a pre-conflict work-order list (I2 — the B4 class fixed only the background sync);
5. PM block matching can claim/reset a block already linked to a different work order (M1 — a B20 residual);
6. a transient live-work-order read failure escapes a best-effort repair→WO sync (M2);
7. five test-hygiene gaps mask regressions in the Batch 1–3 tests (M7).

Fixes are narrow: a persisted flag plus an honest returned row, a CAS token taken from the live row, a settle-all barrier before rollback, a refetch inside the queue mutation, an unlinked-only candidate set, a dedicated read-failure code, and stronger tests. No new product behavior, no UI copy, no schema change.

## Scope

**In scope (7 items, 7 tasks)**

| Task | Finding | Area |
|---|---|---|
| 1 | B16 | Repair status-history write failure is reported, not swallowed |
| 2 | M2 | Repair→WO sync converts live-read failures to a skipped sync |
| 3 | B17 | `startInterruption` repair writes carry live version/status guards |
| 4 | B18 | Edit-transfer waits for every source release before rollback |
| 5 | I2 | PM UI auto-sync refetches work orders on every attempt |
| 6 | M1 | PM matching never claims another work order’s block |
| 7 | M7 | Test-hygiene hardening (no production change) |

**Explicitly out of scope:** every other finding in `2026-12-12-bug-hunt-d.md` — A1–A6, B1–B15, B19–B22 — and everything in `docs/superpowers/reports/2026-12-12-accepted-risks.md` (A1–A8, B1–B10). Also out of scope: the Batch 3 items already fixed (A3, A4, A5, A6, B4, B6, B8, B10, B11, B13, B20, Batch-3 M2/M3/M4/M5/M7), any UI toast/banner for B16, the PM `saveSchedule` queue redesign, a COMPLETED/CANCELLED downgrade guard, and any server/`functions/` change. Do not opportunistically fix them; if a change requires touching one, stop and report.

> **ID note:** I2, M1, M2, and M7 are the IDs assigned in the **Batch 3 final review**. They are not the same numbered items as Batch 3's own Task-5 M2 (`statusTouched`) or Task-11 M7 (last-technician deletion), both already fixed. In this plan, M2 always means the repair→WO live-read error and M7 always means test hygiene.

## Context — the remaining bug classes

1. **Swallowed second write (B16).** `persistEncodedStatusHistory` (`src/modules/repair/repairLifecycle.js:185-208` at HEAD) runs a second update after the status update. Its `try { … } catch {}` discards every failure and still returns the encoded description; `approveRepairRequest` (`:247-250`) and `completeRepairRequest` (`:319-325`) then publish that unpersisted history in the returned row and in the realtime emit. The row is APPROVED/COMPLETED, the timeline has no entry, and no caller can tell.
2. **Unguarded repair write inside an interruption (B17).** `startInterruption` (`src/features/workorders/workOrderInterruptionHandlers.js:162-472`) live-reads the target repair (`:333-336`) but approves it without `expectedStatus` (`:346-363`) and merges technicians without `expectedUpdatedAt` (`:397`). The payload’s `updated_at` is just a value; `updateRepairRequest` overwrites it. The release path already guards (`:613`), so start is the remaining sibling.
3. **`Promise.all` late sibling (B18).** `releaseTransferredSources` (`src/features/workorders/workOrderEdit.js:640-724`) awaits `Promise.all` over the source releases. A non-conflict rejection rejects immediately, while a slower sibling still runs, releases its source, and pushes to `succeededWoTransfers`/`succeededRepairTransfers` **after** `saveEditJob`’s rollback loop (`:1073-1104`) has finished. That source is left without its technician and without a rollback.
4. **Stale WO list inside the UI retry (I2).** `syncWithWorkOrders` (`src/components/pm/PMMonthlyScheduleView.jsx:920-960`) loads `wos` once, then calls `saveSchedule((live) => syncWorkOrdersToMonthlyPlan(live, wos, …))`. `saveScheduleItems` (`src/components/pm/monthlyScheduleSync.js:264-291`) retries the **same closure** on `PM_SCHEDULE_CONFLICT`, so a concurrent completion is re-projected as its pre-conflict status. Batch 3 fixed only the background `runMonthlyScheduleTargets` loop.
5. **Linked-other-WO block matching (M1).** `selectSyncPlanItemIndex` (`src/components/pm/monthlyMachineResolve.js:154-179`) and `selectRemovalPlanItemIndex` (`:181-204`) pick the first window match or the only machine match regardless of `workOrderId`. A block already owned by WO-X can be re-linked to WO-Y (sync) or reset (removal), destroying WO-X’s progress.
6. **Generic live-read error (M2).** `readLiveWorkOrder` (`src/modules/repair/repairWorkOrderSync.js:138-145`) lets any `get()` rejection escape. `syncExistingWorkOrder` (`src/modules/repair/repairLifecycle.js:633-647`) recovers only `SYNC_WO_MISSING`/`isMissingRowError`, so a 5xx/offline read fails a best-effort sync that runs after the repair write already succeeded.
7. **Test hygiene (M7).** The annual PM test restores its mock inline (skipped if the test throws); the B8 test accepts any `console.warn`; the deleteTech 409 test is status-keyed even though the code matches the message; StepComplete’s hoisted `WorkOrderAPI`/repair mocks leak implementations between tests; the date-rejection tests never assert the submit lock is released.

## Global Constraints

- **Preserve existing behavior 100%.** No change to payload shape, field names, toasts, status transitions, or persistence semantics outside the Bug Contract of the task at hand.
- **Bug Contract + RED → GREEN.** Every production task starts with a failing test (asserting the correct new behavior), then the minimal fix, then the whole suite. M7 is the explicit exception: it changes no production behavior, so it is a green-only hardening task (see Task 7).
- **No weakened, skipped, deleted, or `.only` tests.** Test mocks may be *completed* (a new spy method / reset block on an existing `vi.mock`), never loosened.
- **Dual-key writes both keys** when a record has both (`Technicians`/`Tech`, `ProblemCause`/`problem_cause`, `RollNo`/`roll_no`), per `AGENTS.md` §2.3.
- **Per-record locks keyed by the parent** (`jobKey`, `request id`, `configKey`), never by sub-entry, per `AGENTS.md` §2.4.
- **Live read before write.** Read the row immediately before computing a patch/version; abort cleanly on missing rows (`isMissingRowError` for PostgREST `PGRST116`).
- **Date arithmetic stays local-time and TZ-pinned:** `TZ=Asia/Bangkok npx vitest run <files>`.
- **Final gate (all three, after the last edit):** `npm run lint` (0 errors), `npm test` (100% pass), `npm run build` (clean).
- **Worktree policy B:** all work stays in this worktree/branch. **Never `git push` without explicit approval.** One commit per task.
- **No new dependencies. No DB migrations.** All guards use existing columns (`updated_at`, `status`) and existing payload fields.
- Reserve the failure codes/messages used below verbatim: `RECORD_CONFLICT`, `PM_SCHEDULE_CONFLICT`, `PM_SCHEDULE_READ_FAILED`, `SYNC_WO_MISSING`, **`SYNC_WO_READ_FAILED`** (new in Task 2 only). Do not invent new statuses.
- Line numbers below are from HEAD `684cc13`; re-confirm them before editing (Batches 1–3 already moved several).

---

### Task 1: Repair status-history write — report the failure, keep the status change

**Finding:** B16. **Effort:** S.

**Files**
- Modify: `src/modules/repair/repairLifecycle.js` (`persistEncodedStatusHistory`, `approveRepairRequest`, `completeRepairRequest`)
- Test: `src/modules/repair/repairLifecycle.test.js`

**Bug Contract**
- **C1:** an approve update succeeds (row becomes `APPROVED`); the subsequent encoded-history update throws (5xx / schema-retry exhaustion) or matches no row.
- **P1:** `approveRepairRequest` still resolves `{ ok: true, data }`, the returned row keeps the status change, **and** the result carries `statusHistoryPersisted: false`. The returned row does **not** advertise the unpersisted history entry (no fabricated `status_history`, no encoded `raw_problem_description`). A `console.warn` names the failed history write and includes the underlying error.
- **C2:** a completion update succeeds (row becomes `COMPLETED` with completion stamps); the history update fails as in C1.
- **P2:** `completeRepairRequest` still resolves with the completion, `statusHistoryPersisted: false`, the honest (pre-write) description, and the same warning.
- **C3:** the history update succeeds, or no history needs encoding (`problem_description`/`raw_problem_description` absent, or the completion supplied an already-encoded `problem_description`).
- **P3:** `statusHistoryPersisted: true`; the encoded entry is returned exactly as today.
- **Preserved:** the first update’s payload, `expectedStatus` filtering, `RECORD_CONFLICT`/missing-row errors from the first update, `updated_at` stamping, notification dispatch, realtime emit, schema retry, and every existing caller that only destructures `{ data }`.

**Exact RED tests** (`src/modules/repair/repairLifecycle.test.js`, next to the existing `persistEncodedStatusHistory stamps updated_at …` test)

1. `it('approveRepairRequest keeps the status change but reports a failed status-history write', …)`
   - `const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})`.
   - `mockMaybeSingle = vi.fn()` with `.mockResolvedValueOnce({ data: { id:903, request_no:'RR3', status:'APPROVED', technician_name:'ช่างA', problem_description:'เข็มหัก' }, error:null })` then `.mockRejectedValueOnce(new Error('history write failed'))`.
   - Chain: `mockEq = vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle }) })`; `supabase.from.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: mockEq }) })`.
   - `const res = await approveRepairRequest('RR3', { status:'APPROVED', technician_name:'ช่างA' })`.
   - Assert `res.ok === true`, `res.data.status === 'APPROVED'`, `res.statusHistoryPersisted === false`, `res.data.raw_problem_description === 'เข็มหัก'`, `(res.data.status_history || [])` has no `{ status:'APPROVED' }` entry, and `warnSpy` called with `expect.stringContaining('Status history write failed')` plus a second argument.
   - RED at HEAD: `statusHistoryPersisted` is `undefined`, the encoded description is spread back so `status_history` contains APPROVED and `raw_problem_description` is the encoded tag; `console.warn` is never called.
2. `it('completeRepairRequest keeps the completion but reports a failed status-history write', …)`
   - First result `{ data: { id:904, status:'COMPLETED', problem_description:'เข็มหัก', completed_at:'2026-12-12T09:00:00.000Z' }, error:null }`, second rejects `new Error('history write failed')`.
   - `const res = await completeRepairRequest(904, { status:'COMPLETED', completed_by:'ช่างA', net_working_hours:1 })`.
   - Assert `res.ok === true`, `res.data.status === 'COMPLETED'`, `res.data.completed_at` truthy, `res.statusHistoryPersisted === false`, no COMPLETED history entry, warn called.
3. `it('approveRepairRequest marks the history as unpersisted when the history update matches no row', …)`
   - First result as in test 1; second `.mockResolvedValueOnce({ data: null, error: null })` (0-row update after a concurrent delete).
   - Assert `res.ok === true`, `res.statusHistoryPersisted === false`, no APPROVED history entry, warn called.
4. Intentional test-lock update: in the existing `persistEncodedStatusHistory stamps updated_at so CAS readers see the history write` test, capture `const res = await approveRepairRequest(...)` and add `expect(res.statusHistoryPersisted).toBe(true)`; keep the two-update assertions unchanged.

**Implementation steps (ordered)**

- [ ] 1. `persistEncodedStatusHistory`: change the early return to `{ encoded: null, persisted: true, error: null }`.
- [ ] 2. Build `encoded` exactly as today, then:
  ```js
  try {
    const result = await runWithSchemaRetry({ problem_description: encoded, updated_at: nowIso }, (p) => {
      const q = db.from('repair_requests').update(p, { skipNotification: true }).eq(idField, id).select()
      return typeof q.maybeSingle === 'function' ? q.maybeSingle() : q.single()
    })
    if (!result?.data) {
      return { encoded: null, persisted: false, error: Object.assign(new Error('ไม่พบข้อมูลใบแจ้งซ่อมสำหรับบันทึกประวัติสถานะ'), { code: 'RECORD_CONFLICT' }) }
    }
    return { encoded, persisted: true, error: null }
  } catch (error) {
    return { encoded: null, persisted: false, error }
  }
  ```
  Do **not** rethrow, do **not** retry the history write, and do **not** return `encoded` on failure.
- [ ] 3. `approveRepairRequest`: replace `const resolvedProblemDesc = await persistEncodedStatusHistory(...)` with `const historyResult = await persistEncodedStatusHistory(...)`, `const resolvedProblemDesc = historyResult?.encoded`; when `historyResult?.persisted === false`, `console.warn('[RepairLifecycle] Status history write failed after approving; the status change is saved but the timeline entry is missing:', historyResult.error)`.
- [ ] 4. `approveRepairRequest` return: `{ ok: true, data: normalized, statusHistoryPersisted: historyResult?.persisted !== false }`.
- [ ] 5. `completeRepairRequest`: initialise `let historyResult = { encoded: completionPayload.problem_description || null, persisted: true, error: null }`; only when `!historyResult.encoded` call `persistEncodedStatusHistory`. Keep the same `completed_by || updatedData.technician_name` tech names, warn on `persisted === false` with “after completing”, and return `statusHistoryPersisted` in the same shape.
- [ ] 6. Do not change `updateRepairRequest`, `createRepairRequest`, notification dispatch, `emitRepairTableChange`, or any UI caller.

**Edge cases / failure modes**
- `problem_description` absent on the updated row → nothing to encode; `statusHistoryPersisted: true` (nothing failed).
- Completion supplied an explicit `problem_description` → it was persisted by the first update; `statusHistoryPersisted: true`, no second write.
- 0-row history update (row deleted between writes) → treated as unpersisted (step 2), not as success.
- The first update still throws its own `RECORD_CONFLICT`/missing-row errors unchanged; only the second write is reported softly.
- The unpersisted entry is intentionally not shown in memory: the DB has no entry, so the next reload must not contradict the UI.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/modules/repair/repairLifecycle.test.js src/features/repairflow/stepComplete.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] A failed history write no longer resolves as if persisted.
- [ ] The status/completion change and all its fields survive.
- [ ] The returned row does not contain the unpersisted entry.
- [ ] The happy path returns `statusHistoryPersisted: true` and is byte-identical otherwise.

---

### Task 2: Repair→WO sync — a live-read failure is a skipped sync, not an exception

**Finding:** M2 (Batch 3 final-review deferred). **Effort:** S.

**Files**
- Modify: `src/modules/repair/repairWorkOrderSync.js` (`readLiveWorkOrder`, `writeSyncedWorkOrder`)
- Modify: `src/modules/repair/repairLifecycle.js` (`syncExistingWorkOrder` catch)
- Tests: `src/modules/repair/repairLifecycle.test.js`, `src/modules/repair/repairWorkOrderSync.test.js`

**Bug Contract**
- **C1:** `writeSyncedWorkOrder` reads the live synced work order and `workOrderApi.get()` rejects with a non-missing error (5xx/offline), on the initial read.
- **P1:** the error is tagged `SYNC_WO_READ_FAILED`; `syncExistingWorkOrder` catches it, logs “Live work-order read failed; skipping the sync”, returns `{ action:'none', workOrder:null, error }`, and writes nothing. The repair write/flow that triggered the sync is unaffected.
- **C2:** the conflict retry’s fresh `get()` rejects the same way.
- **P2:** tagged `SYNC_WO_READ_FAILED` and recovered identically (no raw exception escapes `syncRepairWorkOrderRecord`).
- **C3:** a missing row (`PGRST116`, 404, or a falsy `get`) on either read.
- **P3:** still tagged `SYNC_WO_MISSING`, recovered as `{ action:'none' }` exactly as today.
- **C4:** the write itself fails (`updateCas` conflict exhaustion or any `update` rejection) after a successful read.
- **P4:** the write error still propagates unchanged (never converted to a skipped sync).
- **Preserved:** the CAS retry from a fresh live row, the legacy absolute path when `get`/`updated_at` is absent, the create-on-first-completion branch, `parseLogsArray`/Comment merging, and every caller’s existing `.catch(...)`/warn handling.

**Exact RED tests**

1. `src/modules/repair/repairLifecycle.test.js`, immediately after `syncRepairWorkOrderRecord writes nothing when the live row cannot be read`:
   `it('syncRepairWorkOrderRecord treats a transient live-row read failure as a skipped sync', …)`
   - `existingWo = { id:'wo-601', WO_ID:'WO-RR202612-0601', Status:'IN_PROGRESS', updated_at:'U1', Comment: JSON.stringify({ synced_from_repair:true, request_no:'RR202612-0601', req_id:601 }) }`.
   - `api = { list: vi.fn().mockResolvedValue([existingWo]), get: vi.fn().mockRejectedValue(Object.assign(new Error('read failed'), { status:503 })), updateCas: vi.fn(), update: vi.fn(), create: vi.fn() }`.
   - `record` as in the neighbouring test (`id:601`, `request_no:'RR202612-0601'`, `status:'COMPLETED'`, stamps).
   - `const warnSpy = vi.spyOn(console,'warn').mockImplementation(() => {})`; `const res = await syncRepairWorkOrderRecord(record, { workOrderApi: api })`.
   - Assert `res.action === 'none'`, `api.updateCas`/`api.update`/`api.create` not called, and `warnSpy` called with `expect.stringContaining('Live work-order read failed')`, `expect.anything()`.
   - RED at HEAD: `readLiveWorkOrder` rethrows the raw 503 error, `syncExistingWorkOrder` does not recognise it, and `syncRepairWorkOrderRecord` rejects.
2. `src/modules/repair/repairWorkOrderSync.test.js` (add `writeSyncedWorkOrder` to the import):
   `it('writeSyncedWorkOrder tags a failed live read as SYNC_WO_READ_FAILED', …)`
   - `api = { get: vi.fn().mockRejectedValue(Object.assign(new Error('read failed'), { status:503 })) }`.
   - `await expect(writeSyncedWorkOrder({ workOrderApi: api, matchedWo: { id:'wo-1' }, buildPayload: () => ({}) })).rejects.toMatchObject({ code:'SYNC_WO_READ_FAILED' })`.
   - RED at HEAD: the raw error has no `code`.
3. `it('writeSyncedWorkOrder tags a failed read on the conflict retry as SYNC_WO_READ_FAILED', …)`
   - `get` resolves `{ id:'wo-1', updated_at:'U1' }` once, then rejects `Object.assign(new Error('read failed'), { status:503 })`; `updateCas` rejects once with `Object.assign(new Error('conflict'), { code:'RECORD_CONFLICT' })`.
   - Expect rejection `{ code:'SYNC_WO_READ_FAILED' }` and `updateCas` called exactly once.
   - RED at HEAD: the retry `get` is raw and throws without a code.
4. `it('writeSyncedWorkOrder still propagates a write failure after a successful read', …)`
   - `get` resolves `{ id:'wo-1', updated_at:'U1' }`; `updateCas` rejects `Object.assign(new Error('write failed'), { status:500 })`.
   - Expect rejection with message `write failed` (no code conversion). Green at HEAD; locks P4.
5. The existing `writes nothing when the live row cannot be read` test (PGRST116) stays green unchanged and locks P3.

**Implementation steps (ordered)**

- [ ] 1. In `repairWorkOrderSync.js`, import `isMissingRowError` from `../../utils/inventory`.
- [ ] 2. Add a private factory and make all live reads go through one function:
  ```js
  function createLiveReadError(code, message, cause) {
    return Object.assign(new Error(message), { code, cause })
  }

  async function readLiveWorkOrder(workOrderApi, woTargetId, matchedWo) {
    if (typeof workOrderApi?.get !== 'function') return matchedWo
    let liveWo
    try {
      liveWo = await workOrderApi.get(woTargetId)
    } catch (err) {
      if (isMissingRowError(err)) {
        throw createLiveReadError('SYNC_WO_MISSING', 'ไม่พบใบสั่งงานที่เชื่อมโยง', err)
      }
      throw createLiveReadError(
        'SYNC_WO_READ_FAILED',
        'อ่านข้อมูลใบสั่งงานที่เชื่อมโยงไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่',
        err
      )
    }
    if (!liveWo) throw createLiveReadError('SYNC_WO_MISSING', 'ไม่พบใบสั่งงานที่เชื่อมโยง')
    return liveWo
  }
  ```
- [ ] 3. `writeSyncedWorkOrder`: keep the initial `readLiveWorkOrder`. In the `RECORD_CONFLICT` branch replace the raw `const nextLive = await workOrderApi.get(woTargetId); if (!nextLive) throw err; liveWo = nextLive` with `liveWo = await readLiveWorkOrder(workOrderApi, woTargetId, liveWo)` (the helper throws `SYNC_WO_MISSING` on a vanished row; do **not** fall back to the snapshot).
- [ ] 4. `repairLifecycle.js` `syncExistingWorkOrder`: define `const RECOVERABLE_SYNC_READ_CODES = new Set(['SYNC_WO_MISSING', 'SYNC_WO_READ_FAILED'])` at module scope (or a local constant) and replace the catch guard with
  ```js
  if (!RECOVERABLE_SYNC_READ_CODES.has(err?.code) && !isMissingRowError(err)) throw err
  ```
  Keep the existing `console.warn('[syncRepairWorkOrderRecord] Live work-order read failed; skipping the sync:', err)` and `{ action:'none', workOrder:null, error:err }`.
- [ ] 5. Do not wrap `updateCas`/`update` calls, change the payload builder, or alter the create branch.

**Edge cases / failure modes**
- A mock/legacy client without `get` → snapshot + absolute update exactly as today.
- `get` present but returns `null` → `SYNC_WO_MISSING` (no resurrection).
- A read failure after the first `updateCas` conflict → skipped sync, no second write; the repair write already succeeded and the next repair edit heals the mirror.
- `isMissingRowError` accepts PostgREST `PGRST116`, 404, and “not found” shapes; do not replace it with a regex.
- Write failures are never converted, so genuine data errors still surface to the caller/warn path.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/modules/repair/repairLifecycle.test.js src/modules/repair/repairWorkOrderSync.test.js src/features/repairflow/stepComplete.test.jsx src/features/workorders/workOrderInterruptionHandlers.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] A transient live read yields `{ action:'none' }` and a warning, never a rejection.
- [ ] Missing rows keep `SYNC_WO_MISSING` semantics.
- [ ] Conflict retries still re-read and retry once.
- [ ] Write errors still propagate.
- [ ] The repair→WO comment merge/server behavior is untouched.

---

### Task 3: `startInterruption` — live version/status guards on both repair writes

**Finding:** B17. **Effort:** S.

**Files**
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (`startInterruption` repair branches)
- Test: `src/features/workorders/workOrderInterruptionHandlers.test.js`

**Bug Contract**
- **C1:** a PENDING repair target is live-read, then another device approves/rejects it before `startInterruption` writes.
- **P1:** the auto-approve passes `expectedStatus:'PENDING'` to `approveRepairRequest`; if the status moved, the call throws `RECORD_CONFLICT`, `startInterruption` aborts before the WO sync/notification, rolls the source interruption save back, and shows the Thai conflict message through the existing outer catch.
- **C2:** an APPROVED/WAITING_TECH repair target with a live `updated_at` is changed by another device before the technician merge.
- **P2:** the merge passes `expectedUpdatedAt:<live version>` to `updateRepairRequest`; a conflict aborts and rolls the source back; a normal merge succeeds.
- **C3:** the repair row has no `updated_at` (legacy/mock fixtures), or the live read fell back to the snapshot.
- **P3:** the merge call stays two options exactly as today (`{ skipNotification:true }`), so versionless rows keep their current behavior.
- **Preserved:** start eligibility (the open-status set), the PENDING/APPROVED branch split, `approved_by`/`approved_at` preservation, history encoding, `syncRepairWorkOrderRecord`/`onRepairChanged`, the release path’s existing `expectedUpdatedAt`, all toasts, and the source/target rollback order.

**Exact RED tests** (`src/features/workorders/workOrderInterruptionHandlers.test.js`)

1. `it('start: guards the repair auto-approve with expectedStatus PENDING', …)`
   - Clear `approveRepairRequest`/`updateRepairRequest`; set `syncRepairWorkOrderRecord.mockReset().mockResolvedValue({ action:'none' })`; `approveRepairRequest.mockResolvedValueOnce({ ok:true, data:{ id:'rr-pend', request_no:'RR202612-0011', status:'APPROVED', technician_name:'ช่าง1' } })`.
   - Snapshot `repairRequests: [{ id:'rr-pend', request_no:'RR202612-0011', status:'PENDING', technician_name:'' }]`; `repairRequestApi: { get: vi.fn().mockResolvedValue({ id:'rr-pend', request_no:'RR202612-0011', status:'PENDING', technician_name:'', updated_at:'R1' }) }`; `targetInfo:{ reqId:'rr-pend', mc:'MC-22' }`; `targetJob:{ source:'REPAIR_REQUEST', id:'rr-pend', reqId:'rr-pend', request_no:'RR202612-0011', status:'PENDING', mc:'MC-22' }`; `selectedTechs:['ช่าง1']`.
   - `await startInterruption(d)`; assert
     `expect(approveRepairRequest).toHaveBeenCalledWith('rr-pend', expect.objectContaining({ status:'APPROVED', technician_name:'ช่าง1' }), { skipNotification:true, expectedStatus:'PENDING' })`.
   - RED at HEAD: the third argument is `{ skipNotification:true }`.
2. `it('start: CASes the approved-repair technician merge with the live version', …)`
   - `updateRepairRequest.mockResolvedValueOnce({ ok:true, data:{ id:'rr-approved', status:'APPROVED', technician_name:'ช่างเดิม, ช่าง1' } })`; `syncRepairWorkOrderRecord.mockReset().mockResolvedValue({ action:'none' })`.
   - Snapshot/live row `{ id:'rr-approved', request_no:'RR202612-0010', status:'APPROVED', technician_name:'ช่างเดิม', approved_by:'หัวหน้ากะเดิม', approved_at:'2026-11-01T07:00:00.000Z', updated_at:'R1' }`; `repairRequestApi.get` returns the same; `selectedTechs:['ช่าง1']`; `targetInfo:{ reqId:'rr-approved', mc:'MC-22' }`; `targetJob:{ source:'REPAIR_REQUEST', id:'rr-approved', reqId:'rr-approved', request_no:'RR202612-0010', status:'APPROVED', mc:'MC-22', technicians:'ช่างเดิม' }`.
   - Assert `updateRepairRequest` called with `('rr-approved', expect.objectContaining({ technician_name:'ช่างเดิม, ช่าง1' }), { skipNotification:true, expectedUpdatedAt:'R1' })`.
   - RED at HEAD: the third argument is `{ skipNotification:true }`.
3. `it('start: aborts and rolls the source back when the repair approve conflicts', …)` (behavior lock)
   - PENDING target as in test 1; `approveRepairRequest.mockRejectedValueOnce(Object.assign(new Error('ใบแจ้งซ่อมนี้ถูกดำเนินการโดยผู้ใช้อื่นแล้ว'), { code:'RECORD_CONFLICT' }))`.
   - Assert `saveJob` called twice (source save + rollback), `toast.error('บันทึกงานแทรกไม่สำเร็จ', expect.stringContaining('ผู้ใช้อื่น'))`, `updateRepairRequest` not called, `syncRepairWorkOrderRecord` not called.
4. `it('start: aborts and rolls the source back when the repair technician merge conflicts', …)` (behavior lock)
   - APPROVED target as in test 2; `updateRepairRequest.mockRejectedValueOnce(Object.assign(new Error('ใบแจ้งซ่อมนี้ถูกแก้ไขหรือลบโดยผู้ใช้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง'), { code:'RECORD_CONFLICT' }))`.
   - Assert the same rollback/toast contract; `syncRepairWorkOrderRecord` not called.
5. Preserved locks: the existing `#9 Case B` and the existing `preserves existing approved_by/approved_at …` tests seed rows **without** `updated_at`; their `updateRepairRequest` expectation must remain exactly `{ skipNotification:true }` (two options) — do not add the third key for versionless rows.

**Implementation steps (ordered)**

- [ ] 1. After `matchedReq`/`currentReqStatus` are resolved (`:333-340`), compute:
  ```js
  const repairWriteOptions = matchedReq?.updated_at
    ? { skipNotification: true, expectedUpdatedAt: matchedReq.updated_at }
    : { skipNotification: true }
  ```
- [ ] 2. PENDING branch (`:343-370`): call
  `approveRepairRequest(matchedReq?.id || targetReqId, { …unchanged payload… }, { skipNotification: true, expectedStatus: 'PENDING' })`.
  Do not add `expectedUpdatedAt` here: `approveRepairRequest` does not support it, and the status guard serialises the PENDING transition.
- [ ] 3. Non-PENDING branch (`:371-405`): call `updateRepairRequest(matchedReq?.id || targetReqId, patch, repairWriteOptions)`. Keep `patch.updated_at = nowIso` in the payload (the writer owns/strips it) and keep the history encoding exactly as is.
- [ ] 4. Do not add a new toast branch: the existing outer catch already rolls back the source/target and shows `toast.error('บันทึกงานแทรกไม่สำเร็จ', err.message)`; the conflict messages are already Thai and specific.
- [ ] 5. Do not touch `releaseInterruptionTargets` (its `expectedUpdatedAt` at `:613` is already correct) or `approveRepairRequest`’s signature.

**Edge cases / failure modes**
- Live read fails and `readLiveRepairRequest` falls back to the snapshot → the snapshot’s `updated_at` (if any) is still a valid CAS token; a stale one conflicts (desired).
- A repair with no `updated_at` → two-argument call; no cross-device protection on legacy rows (same accepted behavior as the rest of the app).
- Multiple pulled technicians: the patch merges all of them; only the CAS/status guards changed.
- The source WO rollback still uses the version produced by the source save (`savedSource?.updated_at`); the repair conflict happens before the reverse sync.
- A conflict after the repair write but before the WO sync is impossible here because the sync runs after a successful write; it keeps its own best-effort catch.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderInterruptionHandlers.test.js src/modules/repair/repairLifecycle.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] Auto-approve carries `expectedStatus:'PENDING'`.
- [ ] The technician merge carries the live `expectedUpdatedAt` when the row has a version.
- [ ] Both conflicts abort, roll the source back, and toast the Thai message.
- [ ] Versionless rows still send exactly `{ skipNotification:true }`.

---

### Task 4: Edit transfer — settle every source release before rolling back

**Finding:** B18. **Effort:** S.

**Files**
- Modify: `src/features/workorders/workOrderEdit.js` (`releaseTransferredSources` + a private settle helper)
- Test: `src/features/workorders/workOrderEdit.test.js`

**Bug Contract**
- **C:** an edit transfers technicians from two or more source records; one source release rejects with a non-conflict error while another sibling release resolves after that rejection.
- **P:** the batch waits for **all** source releases to settle; every release that succeeded (including the late sibling) is in `succeededWoTransfers`/`succeededRepairTransfers` before the catch runs; the rollback restores each of them through its own release version; the first rejection is rethrown so the edit still fails and the target save is not attempted.
- **Preserved:** a `RECORD_CONFLICT` release still warns and continues (not a rejection); the repair-release rollback; the live-row/version rollback; the success path and toasts.

**Exact RED test** (`src/features/workorders/workOrderEdit.test.js`, `describe('workOrderEdit CAS save paths')`)

`it('saveEditJob: rolls back a slowly released sibling source after another source fails', …)`
- `warnSpy = vi.spyOn(console,'warn').mockImplementation(() => {})`; `toast = { success:vi.fn(), error:vi.fn(), info:vi.fn() }`.
- Three sources `src1/src2/src3` (`id:'wo-src1'/'wo-src2'/'wo-src3'`, `Status:'IN_PROGRESS'`, `Technicians:'A'/'B'/'C'`) and `target = { id:'wo-dst-b18', Job_ID:'JOB-DST-B18', MC:'SA-302', Status:'IN_PROGRESS', Technicians:'' }`.
- `saveJob = vi.fn().mockImplementation(async (payload) => { if (payload.id === 'wo-src1') return { updated_at:'S1R' }; if (payload.id === 'wo-src2') throw new Error('source two failed'); if (payload.id === 'wo-src3') { await new Promise((r) => setTimeout(r, 25)); return { updated_at:'S3R' } }; return {} })`.
- `workOrderApi.get` returns `{ ...srcN, updated_at:'S1V'/'S2V'/'S3V' }` per id, and the target with `updated_at:'U1'`.
- `editJob = { ...target, Comment:'ย้ายช่าง', Status:'IN_PROGRESS' }`; `editTechs:['A','B','C']`; `techAvailabilityMap` maps A/B/C to the three sources with `source:'WORK_ORDER'`, `jobId`, `jobRecord`; `allJobs:[src1,src2,src3,target]`; pass `...baseHandlers()`, `cylinders:[]`, `toast`, `editSubmitting:false`, `notifyFn` resolving `{ ok:true, sentCount:0, recipientsText:'' }`.
- `await saveEditJob({...})`.
- Assert calls per id:
  - `saveJob.mock.calls.filter(([p]) => p.id === 'wo-src1').map(([,o]) => o.expectedUpdatedAt)` → `['S1V','S1R']` (release, rollback).
  - `… 'wo-src3' …` → `['S3V','S3R']` (release, late rollback) — **this is the RED assertion**.
  - `… 'wo-src2' …` → `['S2V']` (only the failed release).
  - `… 'wo-dst-b18' …` → `[]` (target save never attempted).
  - `toast.error` called with `'ไม่สามารถแก้ไขใบสั่งงานได้'` and `expect.stringContaining('source two failed')`.
- RED at HEAD: `Promise.all` rejects on src2; the catch rolls src1 back and `saveEditJob` resolves before src3’s 25 ms release settles, so src3 has only `['S3V']`.

**Implementation steps (ordered)**

- [ ] 1. Add a private helper next to `releaseTransferredSources`:
  ```js
  async function settleTransferReleases(tasks) {
    const results = await Promise.allSettled(tasks)
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
  }
  ```
- [ ] 2. Replace `await Promise.all(workOrderTransfers.map(async (tr) => { … }))` with `await settleTransferReleases(workOrderTransfers.map(async (tr) => { … }))`; keep the body byte-identical (read live, release, push after success, PM/repair reverse syncs).
- [ ] 3. Replace `await Promise.all(repairTransfers.map(async (tr) => { … }))` the same way; keep the `result === null` skip and the push after success.
- [ ] 4. Do not change the rollback loop, the conflict warn-and-continue branch, or the order of the two batches (WO batch first, then repair batch).
- [ ] 5. Do not add a cancellation flag or timeout; the barrier is the whole fix.

**Edge cases / failure modes**
- A release conflict is caught inside the task and returns; it never rejects the batch, so the edit still succeeds (test-locked).
- Two releases reject: the first rejection’s reason is thrown after all settle; every succeeded source is rolled back.
- A source with no live version → `saveJob(..., { expectedUpdatedAt: undefined })` exactly as today.
- The repair batch only runs when the WO batch completes without a rejection; the old code also skipped it on the first WO rejection. The difference is that all WO siblings have now settled.
- A hung source release delays the failure; accepted trade-off for correct rollback (see R3).

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderEdit.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] The late sibling is rolled back.
- [ ] Every successful source is in the rollback set exactly once.
- [ ] The target save is not attempted on failure.
- [ ] Conflict warn-and-continue and the repair rollback tests stay green.

---

### Task 5: PM UI auto-sync — refetch work orders inside every queue attempt

**Finding:** I2 (Batch 3 final-review deferred; B4 class). **Effort:** S/M.

**Files**
- Modify: `src/components/pm/monthlyScheduleSync.js` (`saveScheduleItems`)
- Modify: `src/components/pm/PMMonthlyScheduleView.jsx` (`syncWithWorkOrders`, new private `loadWorkOrdersForScheduleSync`)
- Tests: `src/components/pm/monthlyScheduleSync.test.js`, `src/components/pm/PMMonthlyScheduleView.test.jsx`

**Bug Contract**
- **C:** the PM screen auto-sync computes changes and calls `saveSchedule` with a mutation; `saveScheduleItems` loses the first CAS with `PM_SCHEDULE_CONFLICT` and retries; the work-order list was read before the attempt (and, on the retry, is the same closure value).
- **P:** the mutation may be async and is awaited; each attempt loads its **own** fresh work-order list inside the queue task; the retried payload reflects a concurrent completion. The queue still retries exactly once, still returns `PM_SCHEDULE_CONFLICT` on a second conflict and `PM_SCHEDULE_READ_FAILED` on an unreadable snapshot.
- **Preserved:** explicit save/generate/replace mutations (arrays or sync functions), the `hasChanges` precheck, success-only local/state commits and toasts, `persistScheduleItems` semantics, the background `runMonthlyScheduleTargets` refetch, and the deliberate absence of a COMPLETED/CANCELLED downgrade guard.

**Exact RED tests**

1. `src/components/pm/monthlyScheduleSync.test.js` (inside the existing guards describe):
   `it('awaits an async mutation so a conflict retry can refetch work orders', …)`
   - `key = 'pm_monthly_schedule_2026-11'`; `AppConfigAPI.list` returns `updated_at:'U1'` with `[]` on call 1 and `updated_at:'U2'` with `[{ id:'other-1' }]` on later calls; `AppConfigAPI.updateCas` rejects once with `{ code:'PM_SCHEDULE_CONFLICT' }` then resolves.
   - `const seen = []`; `const saved = await saveScheduleItems({ configKey:key, mutate: async (items, { attempt }) => { seen.push(attempt); return [...items, { id:`local-${attempt}` }] } })`.
   - Assert `seen` equals `[0,1]`; `saved.map(i => i.id)` equals `['other-1','local-1']`; `updateCas` called twice.
   - RED at HEAD: `apply(items,{attempt})` returns a Promise, `Array.isArray` fails, and the call rejects with `PM schedule mutation must return an array of items`.
2. `it('rejects a non-array result from an async mutation', …)` (lock)
   - `AppConfigAPI.list` resolves `[{ id:'cfg-1', key, value:'[]', updated_at:'U1' }]`; `saveScheduleItems({ configKey:key, mutate: async () => ({ nope:true }) })` rejects with `PM schedule mutation must return an array of items`.
3. `src/components/pm/PMMonthlyScheduleView.test.jsx` — new `describe('UI auto-sync refetches work orders on the conflict retry', …)`:
   - Use the current year/month: `const year = new Date().getFullYear()`, `const month = String(new Date().getMonth()+1).padStart(2,'0')`, `const key = \`pm_monthly_schedule_${year}-${month}\``.
   - `beforeEach`: clear localStorage, set `pm_monthly_schedule_filter_open`/`header_open` to `'true'`, `vi.clearAllMocks()`.
   - `afterEach`: `AppConfigAPI.list.mockReset().mockResolvedValue([])`, `create/update/updateCas` reset to `{ ok:true }`, `WorkOrderAPI.list.mockReset().mockResolvedValue([])` (prevents leakage; Task 7 later standardises this).
   - Seed `localStorage[key]` and `AppConfigAPI.list` with `[{ id:'blk-b', mc:'OTHER-1', ki:'11111', plannedStartDate:\`${year}-${month}-05\`, plannedEndDate:\`${year}-${month}-07\`, status:'SCHEDULED', workOrderId:'WO-B' }]`, `updated_at:'U1'`.
   - `AppConfigAPI.updateCas.mockRejectedValueOnce(Object.assign(new Error('conflict'), { code:'PM_SCHEDULE_CONFLICT' })).mockResolvedValue({})`.
   - `WorkOrderAPI.list.mockImplementation(async () => [{ Job_ID:'WO-B', JobType:'PM', MC:'OTHER-1', KI:'11111', StartDate:\`${year}-${month}-05\`, EndDate:\`${year}-${month}-06\`, Status: AppConfigAPI.updateCas.mock.calls.length > 0 ? 'COMPLETED' : 'IN_PROGRESS' }])`.
   - `render(<PMMonthlyScheduleView machinesList={[]} />)`; `await waitFor(() => expect(AppConfigAPI.updateCas.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 5000 })` (use “at least 2” so an extra mount effect cannot make the test flaky).
   - Assert at least one written payload has the `WO-B` block `status:'COMPLETED'` (parse every `updateCas.mock.calls[i][1].value`).
   - RED at HEAD: the single pre-conflict `wos` list is re-applied on the retry, so both payloads project `IN_PROGRESS`.
   - Add `WorkOrderAPI` and `afterEach` to the test file imports; keep every existing assertion untouched.

**Implementation steps (ordered)**

- [ ] 1. `monthlyScheduleSync.js` `saveScheduleItems`: change `const nextItems = apply(items, { attempt })` to `const nextItems = await apply(items, { attempt })`. Update the JSDoc/comment: “A non-array mutation result (or a promise resolving to a non-array) is rejected before anything is written.” Do not change `attempts`, the conflict/read-failed branches, or `persistScheduleItems`.
- [ ] 2. `PMMonthlyScheduleView.jsx`: add a module-scope helper above the component (next to `runMonthlyScheduleTargets`):
  ```js
  async function loadWorkOrdersForScheduleSync() {
    let wos = []
    try {
      wos = await WorkOrderAPI.list()
    } catch {}
    if (!Array.isArray(wos) || wos.length === 0) {
      try {
        const raw = localStorage.getItem('textileops_tbl_workorders') || localStorage.getItem('txops_tbl_workorders')
        wos = raw ? JSON.parse(raw) : []
      } catch {}
    }
    return Array.isArray(wos) ? wos : []
  }
  ```
  This is the exact existing fetch (API then localStorage fallback), extracted unchanged.
- [ ] 3. `syncWithWorkOrders`: replace the inline fetch block (`:924-933`) with `const wos = await loadWorkOrdersForScheduleSync()`; keep the `hasChanges` computation.
- [ ] 4. Replace the mutation `(live) => syncWorkOrdersToMonthlyPlan(live, wos, …)` with
  ```js
  async (live) => {
    const freshWos = await loadWorkOrdersForScheduleSync()
    return syncWorkOrdersToMonthlyPlan(live, freshWos, effectiveMachines, selectedYear, selectedMonth)
  }
  ```
  i.e. the list is loaded inside **every** attempt, not only the retry (removes the initial-load → queue window as well).
- [ ] 5. Do not add a COMPLETED/CANCELLED guard, do not change `saveSchedule`’s toast/error handling, and do not touch `runMonthlyScheduleTargets` (already correct from Batch 3).
- [ ] 6. Do not change `persistScheduleItems`, `loadScheduleSnapshot`, or the queue’s per-key serialization.

**Edge cases / failure modes**
- An explicit save passes an array → `await` is a no-op; behavior identical.
- An async mutation that resolves to a non-array → still rejected before any write (lock test 2).
- `loadWorkOrdersForScheduleSync` never throws (both reads are caught); an empty list keeps the live month items unchanged, as today.
- The precheck still uses one list; if it yields no change, no save/retry happens (unchanged).
- A second conflict still throws `PM_SCHEDULE_CONFLICT`; an unreadable snapshot still throws `PM_SCHEDULE_READ_FAILED`.
- Extra cost: one additional `WorkOrderAPI.list()` per auto-sync that has changes (acknowledged in R4).

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/components/pm/monthlyScheduleSync.test.js src/components/pm/PMMonthlyScheduleView.test.jsx src/components/pm/monthlyScheduleProgress.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] `saveScheduleItems` awaits async mutations.
- [ ] The UI retry reads a fresh WO list and keeps a concurrent completion.
- [ ] Conflict/read-failed codes and retry counts are unchanged.
- [ ] Explicit saves and the background sync are unaffected.

---

### Task 6: PM block matching — never claim another work order’s block

**Finding:** M1 (B20 residual). **Effort:** S.

**Files**
- Modify: `src/components/pm/monthlyMachineResolve.js` (`selectSyncPlanItemIndex`, `selectRemovalPlanItemIndex`)
- Tests: `src/components/pm/monthlyScheduleSync.test.js`, `src/components/pm/monthlyPlanRemoval.test.js`

**Bug Contract**
- **C1:** a machine has several blocks in the month; a work order’s start date falls in the planned window of a block already linked (`workOrderId`) to a different work order.
- **P1:** the sync never selects the linked-other block. It updates a **unique unlinked** window match; otherwise a **unique unlinked** machine block; otherwise it appends an unplanned item and leaves every planned block untouched. A block linked to the same WO is still selected by exact `workOrderId`.
- **C2:** the same duplicate-block shape for a deleted work order.
- **P2:** removal resets/removes at most one **unlinked** block (same order); with no unique candidate it changes nothing and warns once. A block linked to the deleted WO is still selected first.
- **Preserved:** the exact `workOrderId` (and `-UNPLANNED-<woId>` suffix) match, `isDateInPlannedWindow`, `matchMonthlyItem`, `applySyncWoToItem`, `buildUnplannedSyncItem`, `resetPlannedItem`, `buildRelinkedItem`, `findAlternativeWO`, and every existing B20 test.
- **Note:** multiple unlinked window matches are ambiguous (return `-1`), not “first wins”.

**Exact RED tests**

`src/components/pm/monthlyScheduleSync.test.js` (append to `describe('syncWorkOrdersToMonthlyPlan duplicate blocks (B20)')`):
1. `it('sync: does not claim a block linked to another work order even when its window matches', …)`
   - `items = [{ id:'PMSCH-1', mc:'M1', ki:'K1', plannedStartDate:'2026-11-01', plannedEndDate:'2026-11-03', status:'IN_PROGRESS', workOrderId:'WO-OTHER', actualTech:'A' }, { id:'PMSCH-2', mc:'M1', ki:'K1', plannedStartDate:'2026-11-05', plannedEndDate:'2026-11-07', status:'SCHEDULED' }]`.
   - `wo = { Job_ID:'WO-B20', JobType:'PM', MC:'M1', KI:'K1', StartDate:'2026-11-02', Status:'COMPLETED' }`.
   - Assert `synced[0]` keeps `status:'IN_PROGRESS'`, `workOrderId:'WO-OTHER'`, `actualTech:'A'`; `synced[1]` becomes `status:'COMPLETED'`, `workOrderId:'WO-B20'`; length 2.
   - RED at HEAD: the window match is index 0, so the other WO’s block becomes COMPLETED/WO-B20 and the free block is untouched.
2. `it('sync: prefers an unlinked window match over a linked work order block', …)`
   - `items[0]` linked `WO-OTHER`, window `01–05`; `items[1]` free, window `01–03`; WO start `11-02`.
   - Assert `items[0]` unchanged and `items[1]` COMPLETED/WO-B20.
   - RED at HEAD: `.find` returns index 0 first.
3. `it('sync: appends an unplanned item when the only window match is linked and two free blocks remain', …)`
   - `items[0]` linked `WO-OTHER`, window contains `11-02`; `items[1]` free `05–07`; `items[2]` free `09–11`; WO start `11-02`.
   - Assert length 3 → length 4; the three planned blocks keep their original status/owner; the appended item is `isUnplanned:true`, `workOrderId:'WO-B20'`.
   - RED at HEAD: index 0 is reset/claimed.

`src/components/pm/monthlyPlanRemoval.test.js` (append to `describe('removePMWorkOrderFromMonthlyPlan duplicate blocks (B20)')`):
4. `it('removal: prefers an unlinked window match over a block linked to another work order', …)`
   - `items[0]` linked `WO-OTHER`, window `01–05`, `status:'IN_PROGRESS'`, `actualTech:'A'`; `items[1]` free, window `01–03`, `status:'IN_PROGRESS'`, `actualTech:'B'`; deleted `{ Job_ID:'WO-X', MC:'M1', KI:'K1', StartDate:'2026-11-02' }`; `remainingWorkOrders=[]`.
   - Assert `items[0]` unchanged; `items[1]` reset to `SCHEDULED`/`workOrderId:null`.
   - RED at HEAD: index 0 is reset.
5. `it('removal: changes nothing when the only window match is linked and two free blocks remain', …)`
   - `items[0]` linked `WO-OTHER` window contains `11-02`; `items[1]` free `05–07`; `items[2]` free `09–11`; deleted start `11-02`.
   - `warnSpy = vi.spyOn(console,'warn').mockImplementation(() => {})`; assert all three items unchanged and `warnSpy` called once; restore.
   - RED at HEAD: index 0 is reset.

**Implementation steps (ordered)**

- [ ] 1. `selectSyncPlanItemIndex`: after the exact `workOrderId` match, compute `machineIndexes = collectMachineMatchIndexes(...)`, then
  ```js
  const freeIndexes = machineIndexes.filter(index => !String(list[index].workOrderId || '').trim())
  const windowIndexes = freeIndexes.filter(index => isDateInPlannedWindow(list[index], startDate))
  if (windowIndexes.length === 1) return windowIndexes[0]
  if (windowIndexes.length > 1) return -1
  if (freeIndexes.length === 1) return freeIndexes[0]
  return -1
  ```
  Delete the old `machineIndexes.find(...)` / `machineIndexes.length === 1` / `unlinkedIndexes` block.
- [ ] 2. `selectRemovalPlanItemIndex`: keep the exact/suffix step; apply the identical free-only window/unique logic to the remaining candidates.
- [ ] 3. Do not change `isMachineMatch`, `collectMachineMatchIndexes`, `isDateInPlannedWindow`, `matchSyncPlanItem`, or any caller.
- [ ] 4. Do not add a duplicate-creation block in the manual add form; duplicates remain legitimate.

**Edge cases / failure modes**
- A block linked to the same WO but with no exact `workOrderId` string (e.g. an id-normalization difference) is treated as owned and skipped; the sync appends an unplanned item instead of guessing. This is deliberate (never steal).
- A WO with no id: step 0 is skipped; only free candidates can match.
- Two free blocks whose windows both contain the date → `-1` (append/no-op). This is stricter than the old “first match” and is the correct non-destructive choice.
- An in-plan block with no `workOrderId` and one unique machine match → still selected (B20 fallback).
- CANCELLED WOs with no match → no unplanned item (existing branch).

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/components/pm/monthlyScheduleSync.test.js src/components/pm/monthlyPlanRemoval.test.js src/components/pm/PMMonthlyScheduleView.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] No linked-other-WO block is ever claimed or reset.
- [ ] A unique free window match wins; a unique free machine block is the fallback.
- [ ] Ambiguity appends (sync) / changes nothing (removal).
- [ ] Every existing B20 and `matchMonthlyItem` test stays green.

---

### Task 7: Test-hygiene hardening (no production change)

**Finding:** M7 (Batch 3 final-review deferred). **Effort:** S.

**Files**
- Modify: `src/components/pm/PMMonthlyScheduleView.test.jsx` (annual describe)
- Modify: `src/api/needleSetCreateMirror.regression.test.js`
- Modify: `src/features/workorders/workOrderTechHandlers.test.js`
- Modify: `src/features/repairflow/stepComplete.test.jsx`
- Modify: `src/features/workorders/workOrderEdit.test.js`

**Decision:** one final test-only task (not folded into Tasks 1–6). The edits span four unrelated test files and one Batch-3 assertion; folding them would blur the production commits and make each task’s review noisier. M7 changes no production file.

**Bug Contract / intent (test hygiene)**
- **C1:** the annual PM prefetch test fails before its inline `AppConfigAPI.list.mockResolvedValue([])` restore.
- **P1:** an `afterEach` restores the config mocks to their defaults, so the next describe never inherits January/February rows.
- **C2:** the B8 mirror test’s `expect(console.warn).toHaveBeenCalled()` can pass on an unrelated warning.
- **P2:** the assertion requires the exact `[NeedleSetAPI] Legacy needle-set mirror failed` warning and proves the mirror write was attempted (`saveSystemConfig` once) with exactly one insert.
- **C3:** the deleteTech empty-registry test supplies `{ status:409 }` although the implementation matches the message.
- **P3:** the fixture is a plain `Error` with no `status`; the mapped “keep at least one / Admin” message is still asserted. The branch is proven status-independent.
- **C4:** StepComplete’s hoisted `WorkOrderAPI`/repair mocks keep the last test’s implementations (`list`, `get`, `update`, `updateCas`, `create`, `completeRepairRequest`, `updateRepairRequest`, spare-part mocks).
- **P4:** an `afterEach` restores every mutated mock to its factory default, so test order cannot mask a failure.
- **C5:** the date-rejection tests never assert that the submit lock is released.
- **P5:** both rejections assert `setEditSubmitting` ends on `false` (the `finally` contract in `AGENTS.md` §2.8).
- **Preserved:** every existing assertion and all production behavior. M7 is exempt from the RED→GREEN rule because it changes no production code; each strengthened assertion is a discriminating lock (temporarily deleting the warning / branch / `finally` must fail it).

**Exact edits**

1. `src/components/pm/PMMonthlyScheduleView.test.jsx` (annual describe `describe('Annual PM summary — prefetch the twelve month rows')`):
   - Add `afterEach` to the vitest import.
   - Add:
     ```js
     afterEach(() => {
       AppConfigAPI.list.mockReset().mockResolvedValue([])
       AppConfigAPI.create.mockReset().mockResolvedValue({ ok: true })
       AppConfigAPI.update.mockReset().mockResolvedValue({ ok: true })
       AppConfigAPI.updateCas.mockReset().mockResolvedValue({ ok: true })
       WorkOrderAPI.list.mockReset().mockResolvedValue([])
     })
     ```
   - Delete the inline `AppConfigAPI.list.mockResolvedValue([])` at the end of the prefetch test (now redundant). Leave every assertion unchanged.
2. `src/api/needleSetCreateMirror.regression.test.js`:
   - `import * as systemConfig from '../modules/systemConfig'` after the mocks.
   - Replace `expect(console.warn).toHaveBeenCalled()` with
     ```js
     expect(systemConfig.saveSystemConfig).toHaveBeenCalledTimes(1)
     expect(warnSpy).toHaveBeenCalledWith(
       expect.stringContaining('[NeedleSetAPI] Legacy needle-set mirror failed'),
       expect.anything()
     )
     ```
   - Keep `expect(mocks.insertSpy).toHaveBeenCalledTimes(1)` and the `resolves.toMatchObject({ id:'NS-9001' })` assertion. (`NeedleSetAPI.create` does not read `getSystemConfig`; only the mirror write is attempted once.)
3. `src/features/workorders/workOrderTechHandlers.test.js`:
   - In `deleteTech: maps the server empty-registry 409 to the clear message`, change the fixture to `const serverError = new Error('ไม่อนุญาต: ทะเบียนช่างว่างเปล่า (การอ่านค่าอาจล้มเหลว) กรุณาลองใหม่')` — **no** `{ status:409 }`.
   - Rename the test to `it('deleteTech: maps the server empty-registry rejection (message only, no status) to the clear message', …)`.
   - Keep every assertion (`t.error` title/body, no raw message, no `setTechnicians`, `reloadFn` once).
4. `src/features/repairflow/stepComplete.test.jsx`:
   - Add `afterEach` to the vitest import and add a reset block inside `describe('StepComplete characterization')`:
     ```js
     afterEach(() => {
       workOrderApiMocks.list.mockReset().mockResolvedValue([])
       workOrderApiMocks.get.mockReset().mockImplementation(async (id) => {
         const rows = await workOrderApiMocks.list()
         return (Array.isArray(rows) ? rows : []).find((row) => (row.id || row._id || row.WO_ID) === id) || null
       })
       workOrderApiMocks.update.mockReset().mockResolvedValue({})
       workOrderApiMocks.updateCas.mockReset().mockImplementation(async (id, patch) => ({ ...patch, id }))
       workOrderApiMocks.create.mockReset().mockResolvedValue({})
       completeRepairRequest.mockReset().mockResolvedValue({ ok:true, data:{ id:'r1', status:'COMPLETED' } })
       updateRepairRequest.mockReset().mockImplementation(async (id, payload) => ({ ok:true, data:{ id, ...payload } }))
       SparePartAPI.list.mockReset().mockResolvedValue([{ id:'p1', Part_Code:'NDL-01', Part_Name_EN:'เข็ม', Unit:'ชิ้น', Unit_Price:10, Stock_Qty:5 }])
       SparePartAPI.update.mockReset().mockResolvedValue({})
       StockTxnAPI.create.mockReset().mockResolvedValue({})
     })
     ```
   - Do not change any test body or assertion; the existing `mockClear`/`mockResolvedValueOnce` calls keep working.
5. `src/features/workorders/workOrderEdit.test.js`:
   - `saveEditJob: rejects completing with an end before the start before any transfer or write`: create `const setEditSubmitting = vi.fn()`, pass it instead of the inline `vi.fn()`, and after the call assert `expect(setEditSubmitting).toHaveBeenLastCalledWith(false)`.
   - `saveEditJob: allows a comment-only save of a legacy inverted completed row but rejects an end-date edit`: after the second (rejected) save, assert `expect(base.setEditSubmitting).toHaveBeenLastCalledWith(false)`.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/components/pm/PMMonthlyScheduleView.test.jsx src/api/needleSetCreateMirror.regression.test.js src/features/workorders/workOrderTechHandlers.test.js src/features/repairflow/stepComplete.test.jsx src/features/workorders/workOrderEdit.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] The annual test cannot leak its config rows.
- [ ] The B8 assertion fails if the mirror warning is removed or the mirror is skipped.
- [ ] The deleteTech mapping is proven without a status field.
- [ ] StepComplete tests are order-independent.
- [ ] Both date rejections prove the submit lock is released.
- [ ] No production file changed in this task.

---

## Rulings on ambiguities (decision-complete)

**R1 — B16: flag + warning, not throw, not one-update.**
`persistEncodedStatusHistory` returns `{ encoded, persisted, error }`; on failure `encoded` is `null` and `persisted` is `false`. `approveRepairRequest`/`completeRepairRequest` log one `console.warn` with their action context and expose `statusHistoryPersisted` on the result; they do **not** throw. The returned row is normalized from the DB row (no unpersisted entry). The one-update design was rejected: it needs a pre-write live read, moves history encoding into the status update, and would change how `problem_description` merges with concurrent edits — more risk for a LOW finding. No UI toast is added in this batch; the data layer serves background/bulk callers where a toast would be noise. **Cost if wrong:** end users still do not get an on-screen warning; the timeline entry is missing until a later edit re-encodes it, and only the console/flag signal exists. If the maintainer wants a toast, it is a follow-up in `StepApprove`/`StepComplete` reading `statusHistoryPersisted`.

**R2 — B17: existing `expectedStatus` option + conditional `expectedUpdatedAt`.**
The auto-approve uses `approveRepairRequest`’s existing `{ expectedStatus:'PENDING' }`; do not extend that function with `expectedUpdatedAt`. The merge passes `expectedUpdatedAt` only when the live/snapshot row has `updated_at`, preserving the two-argument legacy call. Conflicts reuse the existing outer catch/toast (`บันทึกงานแทรกไม่สำเร็จ` + the Thai conflict message) and the existing source rollback; no new copy. **Cost if wrong:** a concurrent non-status edit on a PENDING repair is not detected by the approve guard, but the approve payload writes only status/approver fields, so it cannot clobber that edit; on APPROVED repairs any concurrent field edit conflicts (intended, because the merge recomputes `problem_description`).

**R3 — B18: `Promise.allSettled` barrier, rethrow first rejection.**
Replace both `Promise.all` calls with `settleTransferReleases`, which awaits all tasks, then throws the first rejection. Every successful release is pushed before the catch/rollback, so all of them are rolled back. A cancellation flag was rejected: it still lets late writes land after the catch and would have to be threaded through every sibling and the repair path. **Cost if wrong:** a failure waits for the slowest release (possibly a hung request) before surfacing; if several releases fail, the first reason is the toast message (others are visible in the rollback/warn logs).

**R4 — I2: await async mutations and load WOs inside every attempt.**
`saveScheduleItems` awaits `apply(items, { attempt })`; an async mutation resolving to a non-array is still rejected. The UI mutation loads the WO list via the extracted `loadWorkOrdersForScheduleSync()` on every attempt, not just retries — this also closes the initial-load → queue window. The precheck keeps one load for `hasChanges`. **Rejected alternatives:** a dedicated UI retry loop (duplicates queue/conflict semantics) and passing `attempt` with a conditional load (leaves the window and makes the retry depend on the attempt index). **Cost if wrong:** one extra `WorkOrderAPI.list()` per auto-sync that has changes; the queue still retries once and the error codes are unchanged. No COMPLETED/CANCELLED downgrade guard is added.

**R5 — M1: exact WO → unique free window → unique free machine → ambiguous.**
Blocks with a non-empty `workOrderId` different from the target are never candidates for the window/unique fallbacks. A window match must be unique among free blocks; multiple free window matches are ambiguous (`-1`), not “first wins”. Sync appends an unplanned item; removal returns a copy with a single warning. Exact `workOrderId` (and `-UNPLANNED-<woId>` suffix for removal) still wins first. **Cost if wrong:** overlapping duplicate free windows now produce an unplanned row instead of updating the first block; a machine whose only block is linked to another WO gets a visible unplanned item for the second WO instead of stealing the block. Both are non-destructive and operator-correctable.

**R6 — M2: `SYNC_WO_READ_FAILED` for non-missing read errors only.**
Missing rows (`isMissingRowError`/falsy) stay `SYNC_WO_MISSING`. Any other `get` rejection (initial or conflict-retry) becomes `SYNC_WO_READ_FAILED` with the original error as `cause`. `syncExistingWorkOrder` catches both codes + `isMissingRowError` and returns `{ action:'none', workOrder:null, error }` with the existing warning. `updateCas`/`update` errors are never wrapped and still propagate. **Cost if wrong:** a transient read failure silently skips the WO mirror until the next repair edit (console-only signal); callers no longer see a rejected sync for a read they cannot act on.

**R7 — M7: one test-only task, strengthen don’t weaken.**
Keep M7 as the final, separate task. It changes only the five test files listed; the deleteTech fixture intentionally drops `status:409` (the production branch must stay message-based), and the B8 assertion intentionally requires the exact warning plus the mirror attempt. **Cost if wrong:** none to production; if a future implementation changes the warning text or the message-based branch, these tests fail loudly (intended).

---

## Intentional test-lock updates (not weakening)

- `src/modules/repair/repairLifecycle.test.js`: the existing `persistEncodedStatusHistory stamps updated_at …` test gains a `statusHistoryPersisted === true` assertion (capture the result); the existing missing-row sync test and CAS-retry tests stay unchanged; new B16/M2 tests are additive.
- `src/modules/repair/repairWorkOrderSync.test.js`: adds `writeSyncedWorkOrder` to the import; the new read/write tests are additive; the existing payload/columns tests are unchanged.
- `src/features/workorders/workOrderInterruptionHandlers.test.js`: no existing fixture gains `updated_at`; `#9 Case B` and the APPROVED merge test keep asserting exactly `{ skipNotification:true }` (locks the legacy two-argument call). New B17 tests are additive.
- `src/features/workorders/workOrderEdit.test.js`: the new B18 test is additive; existing rollback/CAS tests are unchanged. M7 adds `setEditSubmitting` assertions to the two date-rejection tests (strengthening only).
- `src/components/pm/monthlyScheduleSync.test.js`: new async-mutation and linked-other-WO tests are additive; existing B20/queue tests are unchanged.
- `src/components/pm/monthlyPlanRemoval.test.js`: new linked-other-WO removal tests are additive; existing `matchMonthlyItem`/B20 tests are unchanged.
- `src/components/pm/PMMonthlyScheduleView.test.jsx`: adds `WorkOrderAPI`/`afterEach` imports and a new I2 describe (with its own mock reset); the annual describe gains an `afterEach` and loses the inline restore; no existing assertion changes.
- `src/api/needleSetCreateMirror.regression.test.js`: the warning assertion becomes exact and the mirror attempts are asserted; the create/insert assertions are unchanged.
- `src/features/workorders/workOrderTechHandlers.test.js`: the 409 fixture drops `{ status:409 }` and the title says “message only” (the production branch is unchanged and message-based).
- `src/features/repairflow/stepComplete.test.jsx`: adds an `afterEach` restoring the hoisted/default mocks; no test body or assertion changes.

## Forbidden unrelated changes

- No change to `WorkOrderAPI.updateCas`, `createEntityClient`, `TechnicianAPI`, the technician PII merge/redaction, `SYS_TECHNICIANS`, or `functions/api/d1/query.js`.
- No change to `getPOItemApplyKey`, PO receive/replay/rollback, `NeedleSetAPI`, `NeedleStock.jsx`, or the needle ledger (M7 only edits the B8 test).
- No change to `syncWorkOrderToRepairRequest` (the reverse direction), `buildRepairWorkOrderPayload`’s column whitelist, `approveRepairRequest`’s signature, or `updateRepairRequest`’s options.
- No new status values, no `DELETING` status, no migrations, no new dependencies.
- No UI toast/banner for B16; no change to `StepApprove`/`StepComplete`/`RepairRequests` save flows.
- No COMPLETED/CANCELLED downgrade guard in the PM sync; no change to `persistScheduleItems`, `loadScheduleSnapshot`, the per-key queue, or the retry counts.
- No hard duplicate-machine block in `handleSaveItem`; no change to `applySyncWoToItem`, `buildUnplannedSyncItem`, `resetPlannedItem`, `buildRelinkedItem`, `findAlternativeWO`, or `matchMonthlyItem`.
- Do not “fix” any accepted risk (A1–A8/B1–B10 in `2026-12-12-accepted-risks.md`) or any Batch 1–3 finding that is already closed.
- Do not push, tag, or bump the version.

---

## Execution notes

**Order:** 1 (B16) → 2 (M2) → 3 (B17) → 4 (B18) → 5 (I2) → 6 (M1) → 7 (M7).
- 1 before 2: both live in `repairLifecycle.js`/its test file; Task 1 settles the history result shape before Task 2 edits the neighbouring `syncExistingWorkOrder` catch.
- 3 after 2: the interruption handler’s `syncRepairWorkOrderRecord(...).catch(...)` benefits from Task 2’s no-throw read handling, and both tests mock the repair module.
- 4 is independent but stays after the repair cluster.
- 5 before 6: both touch the PM sync/view; I2’s async mutation and M1’s matching are in different files but the same test file, so land I2’s new describe first.
- 7 last: it strengthens tests written in Tasks 1–6 and in Batch 3; running it last avoids rebasing test edits.

**Commit convention** (`fix(<scope>): <imperative>`, one commit per task, no `push`):
1. `fix(repair): report a failed status-history write without failing the status change`
2. `fix(repair): treat a failed live work-order read as a skipped sync`
3. `fix(workorders): guard interruption repair writes with live version and status`
4. `fix(workorders): roll back every released transfer after all sources settle`
5. `fix(pm): refetch work orders on every UI auto-sync attempt`
6. `fix(pm): never project a completion onto another work order's block`
7. `test: close the Batch 3 test-hygiene gaps`

**Per-task review focus**
- T1: the first update is untouched; the flag is `true` on the happy path and `false` on throw/0-row; the returned row contains no unpersisted entry; no caller breaks on the new field.
- T2: all `get` failures are normalized; missing rows keep `SYNC_WO_MISSING`; the conflict retry uses the same reader; write errors still propagate; no snapshot fallback after a failed read.
- T3: `expectedStatus:'PENDING'` only on the approve branch; `expectedUpdatedAt` only when a version exists; both conflicts roll back and toast; versionless tests still send two arguments.
- T4: both `Promise.all` replaced; the bodies are otherwise byte-identical; every succeeded transfer is rolled back exactly once; the target save is not attempted.
- T5: `saveScheduleItems` awaits; the mutation loads WOs each attempt; conflict/read-failed semantics unchanged; explicit saves and background sync untouched.
- T6: linked-other-WO blocks are never candidates; unique free window then unique free machine; ambiguity appends/no-ops; B20 tests unchanged.
- T7: test-only; the B8 assertion is exact; the deleteTech fixture has no status; StepComplete resets are complete; the annual describe cannot leak; the date tests assert the lock.

**Final whole-branch review focus**
- Cross-task interactions: Task 1’s `statusHistoryPersisted` is a top-level result field only — confirm no caller spreads the whole result into a record. Task 2’s `SYNC_WO_READ_FAILED` must be caught only by `syncExistingWorkOrder`; confirm StepComplete’s direct `writeSyncedWorkOrder` still catches it in its existing `try/catch` and does not fail the repair completion.
- Task 3’s `repairWriteOptions` must not leak into the release path or the approve branch; the release path’s `expectedUpdatedAt` stays as-is.
- Task 4’s barrier must not swallow a rejection (the edit still fails) and must not roll back a conflicted release that was skipped.
- Task 5’s async mutation must not change explicit-save behavior; Task 6’s free-only candidates must still pass Task 5’s retry test and every Batch-3 B20 test.
- Task 7 must not weaken any assertion; the deleteTech test remains a mapping test, not a status test.

Grep checks:
- `grep -rn "persistEncodedStatusHistory" src` → one helper; both callers use `historyResult` and `statusHistoryPersisted`.
- `grep -rn "statusHistoryPersisted" src` → `repairLifecycle.js` + tests only.
- `grep -rn "SYNC_WO_READ_FAILED\|SYNC_WO_MISSING" src` → `repairWorkOrderSync.js`, `repairLifecycle.js`, tests only.
- `grep -n "expectedStatus: 'PENDING'\|expectedUpdatedAt" src/features/workorders/workOrderInterruptionHandlers.js` → approve branch / merge branch / release path only.
- `grep -n "Promise.all\b\|Promise.allSettled" src/features/workorders/workOrderEdit.js` → no `Promise.all(` inside `releaseTransferredSources`; `allSettled` only in the settle helper.
- `grep -n "apply(items" src/components/pm/monthlyScheduleSync.js` → `await apply(items, { attempt })`.
- `grep -n "loadWorkOrdersForScheduleSync" src/components/pm/PMMonthlyScheduleView.jsx` → helper + precheck + mutation.
- `grep -n "freeIndexes\|windowIndexes" src/components/pm/monthlyMachineResolve.js` → both selectors use the free-only sets.
- Gate: `npm run lint` → 0 errors; `TZ=Asia/Bangkok npm test` → all pass, no skips; `npm run build` → clean.
- Ask for explicit approval before any `git push`.

**What NOT to do**
- Do not make the history write throw or fail the already-successful status change; do not add a toast in the data layer.
- Do not return the unpersisted encoded description from either lifecycle function.
- Do not fall back to the list snapshot after a failed live read; do not convert write errors into skipped syncs.
- Do not extend `approveRepairRequest` with a version token; do not add `expectedStatus` to the technician-merge branch.
- Do not cancel siblings or add timeouts in the transfer batch; do not change the rollback payloads.
- Do not make the PM sync refetch only on attempt 1; do not add a downgrade guard; do not change the queue’s retry count or error codes.
- Do not let a linked-other-WO block be selected by window/unique fallbacks; do not add a hard duplicate-creation block.
- Do not weaken, skip, delete, or `.only` any test.
- Do not `git push`, tag, or bump the version.
