# Work-Order Write-Path CAS Completion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close all eight findings from the 2026-12-11 re-sweep: the remaining unguarded whole-row work-order writers, the double-stop logic, the repair-release race, the delete/stop failure semantics, and the skipped-release double assignment.

**Architecture:** Finish the CAS rollout on the remaining work-order writers (`accept_interrupt`, `quickStatusChange`, `completeJob`, `linkInterruptionTargetJob`, `saveEditJob`, `releaseTransferredSources`) using the existing `readLiveSourceJobResult` + `saveJob(payload, { expectedUpdatedAt })` pattern. Make the interruption stop idempotent per entry. Make target release **never throw** (all failures → `{ skipped: true }` with a warning) and reorder the stop so a skipped release does not restore technicians to the source (the target keeps them — no double assignment). Add an `updated_at` guard to the repair-request release. These are multi-entity actions, so a source conflict aborts with the Thai conflict message rather than retrying.

**Tech Stack:** React/Vite, Vitest, `useEntity.save(payload, { expectedUpdatedAt })`, `WorkOrderAPI.updateCas`, `updateRepairRequest`, `readLiveSourceJobResult`/`readLiveTargetJob`/`readLiveRepairRequest`.

**Spec:** `docs/superpowers/reports/2026-12-11-bug-hunt.md` (findings A1–A4, B1, B2, B4, B7).

## Global Constraints

- Full gate before any push: `npm run lint` (0 errors), `npm test` (100%), `npm run build` (clean).
- RED→GREEN per task; never weaken, skip, or delete an existing passing test.
- Preserve behavior outside each finding: successful single-device flows, missing API/failed live read (absolute path), all existing toasts/setters/side effects.
- Thai user-facing copy; the conflict message stays `งานนี้ถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่`.
- Do not touch `.agents/skills/grill-with-docs/SKILL.md` or `docs/superpowers/plans/2026-12-09-cloudflare-quota-truthfulness.md`.
- Local tests: prefix `TZ=Asia/Bangkok`.

## Review Focus

- Two technicians accepting different interruptions via LINE links must both keep their acceptance.
- A second stop of an already-stopped entry must not change its duration/end time or add history.
- A status change/complete/edit/link running while another device CAS-writes must not silently replace the other write.
- A target release failure must never leave a technician on both the source and the target.
- A delete/stop whose target release fails must tell the truth about what persisted.

---

### Task 1: `accept_interrupt` reads live and saves with CAS

**Files:**
- Modify: `src/features/workorders/WorkOrders.jsx` (the `accept_interrupt` effect ~:916-1046)
- Test: `src/features/workorders/WorkOrders.acceptInterrupt.test.jsx` (create)

**Interfaces:**
- Consumes: `readLiveSourceJobResult({ job, workOrderApi })`, `createWorkOrderConflictError()` from `./workOrderLiveSource`.
- Produces: acceptance saves with `{ expectedUpdatedAt: liveVersion }`; a conflict aborts with the Thai message and routes using the live log.

- [ ] **Step 1: Write the failing test**

Mock `useEntity`/`WorkOrderAPI` per the existing WorkOrders tests so `saveJob` is a spy; set `window.location.search = '?action=accept_interrupt&jobId=J1&logId=I1&tech=ช่างA'`; render with `allJobs` containing a stale log and make `workOrderApi.get` return a live job with an extra interruption `I2`. Assert:
- `saveJob` called with a payload whose `Interruption_Logs` includes both `I1` (with `accepted_techs` containing `ช่างA`) and `I2`;
- the second argument is `{ expectedUpdatedAt: 'U2' }` (the live version).

Also add: `saveJob` rejects with `{ code: 'RECORD_CONFLICT' }` → `toast.error` called with the Thai conflict text, no success toast.

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/WorkOrders.acceptInterrupt.test.jsx`
Expected: FAIL — the save uses the snapshot and no second argument.

- [ ] **Step 3: Implement**

In the effect, replace `targetJob = allJobs.find(...)` with a live read when `WorkOrderAPI` is available:
```js
const snapshotJob = allJobs.find(...)
const liveRead = await readLiveSourceJobResult({ job: snapshotJob, workOrderApi: WorkOrderAPI })
const targetJob = liveRead.job
```
Recompute `logs`/`logIdx` from the live job; build `updatedJob`; `await saveJob(updatedJob, { expectedUpdatedAt: liveRead.liveVersion })`. On `RECORD_CONFLICT`, `toast.error('บันทึกการรับงานแทรกไม่สำเร็จ', createWorkOrderConflictError().message)` and `routeAfterAccept(log)`; keep the existing success route.

- [ ] **Step 4: Run green** — the focused test plus `WorkOrders`-related tests.

- [ ] **Step 5: Commit** — `fix(workorders): accept LINE interruptions from the live row with a CAS`.

---

### Task 2: `stopInterruption` is idempotent per entry

**Files:**
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (`stopInterruption` ~:655-682)
- Test: `src/features/workorders/workOrderInterruptionHandlers.test.js` (extend)

**Interfaces:**
- Consumes: existing live read + CAS from Batch B.
- Produces: when `logId` matches an entry that is already `is_active === false` or has `end_time`, the handler returns early with `toast.info('งานแทรกนี้ถูกหยุดไปแล้ว', ...)` and performs no save.

- [ ] **Step 1: Write the failing test**

```js
it('does not rewrite an interruption that was already stopped', async () => {
  const live = { id: 'J1', updated_at: 'U2', Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: false, end_time: 'T1', duration_minutes: 5 }]) }
  const saveJob = vi.fn()
  const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
  // ... stopInterruption({ interruptionJob: live, logId: 'I1', ... }) ...
  expect(saveJob).not.toHaveBeenCalled()
  expect(toast.info).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('หยุด'))
})
```

- [ ] **Step 2: Run red** — currently it re-saves.

- [ ] **Step 3: Implement**

When `logId` is supplied, match only `log.id === logId && log.is_active && !log.end_time`. If the id exists but is inactive, `toast.info` and return before any save/release. Keep the legacy no-`logId` path.

- [ ] **Step 4: Run green** — focused file.

- [ ] **Step 5: Commit** — `fix(workorders): make stopping an interruption idempotent`.

---

### Task 3: Target release never throws; skip compensation; repair release CAS

**Files:**
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (`releaseInterruptionTargets` ~:460-620, `stopInterruption` ~:582-760, `deleteInterruption` ~:801-940)
- Modify: `src/modules/repair/repairLifecycle.js` (`updateRepairRequest` ~:344-371)
- Test: `src/features/workorders/workOrderInterruptionHandlers.test.js` (extend)

**Interfaces:**
- Produces: `releaseInterruptionTargets` returns `{ released, skipped, reason }` and **never throws**; any WO/repair failure is caught, warned, and reported as `skipped`.
- Produces: `updateRepairRequest(id, payload, { expectedUpdatedAt })` adds `.eq('updated_at', expectedUpdatedAt)`; a 0-row result throws `Error` with `code = 'RECORD_CONFLICT'` when the option was supplied.
- Behavior: `stopInterruption` computes the stopped entry and `pulledList` **before** the source save; when `returnTechsToJob` and a target release is needed, it releases the target first. It restores the technicians to the source **only when `skipped === false`**; when skipped it saves the source with the log stopped but technicians left as-is, and the success copy must not claim they returned. `deleteInterruption` keeps deleting first, then releases; on `skipped` it warns and does not claim technicians returned.

- [ ] **Step 1: Write the failing tests**

1. Repair release conflict → `releaseInterruptionTargets` returns `{ skipped: true }` and does not throw.
2. Stop with a target whose release is skipped → the saved source payload's `Technicians` does **not** contain the pulled tech (no double assignment), `toast.warning` called, and the success copy does not contain `กลับมาทำงานต่อ`.
3. Stop with a successful release → technicians restored (existing behavior).
4. Delete with a skipped release → success toast without `คืนช่าง`, `toast.warning` called, `toast.error` not called.
5. `updateRepairRequest` with `expectedUpdatedAt` sends the `updated_at` filter and throws `RECORD_CONFLICT` on 0 rows.

- [ ] **Step 2: Run red** — the current helper throws non-conflicts, and stop restores techs before release.

- [ ] **Step 3: Implement**

`updateRepairRequest`: add `expectedUpdatedAt` to options; `if (expectedUpdatedAt) q = q.eq('updated_at', expectedUpdatedAt)`; when `!updatedData && expectedUpdatedAt`, throw `Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'RECORD_CONFLICT' })`.

`releaseInterruptionTargets`: wrap the WO target save and the repair update in try/catch; on any error log `console.warn` and set `skipped = true` (continue to the next branch); return `{ released, skipped, reason }`. The repair call passes `{ expectedUpdatedAt: liveReq?.updated_at }`.

`stopInterruption`: find `stoppedEntry`/`pulledList` before building the restore; if `returnTechsToJob && pulledList.length` and the target needs release, call the helper first. Build the source payload with restored techs only when `!releaseResult.skipped`; otherwise stop the log and keep the current `Technicians`/`Status` (or set `WAITING_TECH` when no techs remain). Save the source with CAS; keep the conflict abort. Adjust the success copy when skipped.

`deleteInterruption`: keep the delete first; call the helper; on `skipped` warn and use a success copy without the return claim.

- [ ] **Step 4: Run green** — focused file.

- [ ] **Step 5: Commit** — `fix(workorders): make target release best-effort and CAS the repair release`.

---

### Task 4: Submit handlers save with CAS

**Files:**
- Modify: `src/features/workorders/workOrderSubmitHandlers.js` (`quickStatusChange` ~:368-463, `completeJob` ~:221-340, `linkInterruptionTargetJob` ~:24-67)
- Test: `src/features/workorders/workOrderSubmitHandlers.test.js` (extend)

**Interfaces:**
- Consumes: the live rows those functions already read (`liveJob`, `latestCompJob`, `sourceJob`), and `saveJob(payload, { expectedUpdatedAt })`.
- Produces: each save passes the live row's `updated_at`; a conflict surfaces through the existing catch/toast (no retry).

- [ ] **Step 1: Write the failing tests**

For each of the three functions: spy `saveJob`, provide a live row with `updated_at: 'U1'`, assert `saveJob` called with `{ expectedUpdatedAt: 'U1' }`. For `quickStatusChange`, also assert a `RECORD_CONFLICT` rejection reaches its existing error toast.

- [ ] **Step 2: Run red** — no second argument.

- [ ] **Step 3: Implement**

Pass `{ expectedUpdatedAt: <liveRow>.updated_at }` at the three `saveJob` calls. Keep the existing live reads; do not add retries.

- [ ] **Step 4: Run green** — focused file.

- [ ] **Step 5: Commit** — `fix(workorders): CAS the status, completion and interruption-link saves`.

---

### Task 5: Edit handlers save with CAS

**Files:**
- Modify: `src/features/workorders/workOrderEdit.js` (`saveEditJob` ~:651-775, `releaseTransferredSources` ~:588-647)
- Test: `src/features/workorders/workOrderEdit.test.js` (extend)

**Interfaces:**
- Consumes: `readLiveSourceJobResult` (import) or an existing `workOrderApi.get`; `saveJob(payload, { expectedUpdatedAt })`; `createWorkOrderConflictError` (import from `./workOrderLiveSource`).
- Produces: `saveEditJob` saves the edit payload with the live version; a conflict aborts through the existing catch. `releaseTransferredSources` saves each source with its live version, best-effort (a conflict warns and continues).

- [ ] **Step 1: Write the failing tests**

1. `saveEditJob` with a live job `updated_at: 'U1'` → `saveJob` second arg `{ expectedUpdatedAt: 'U1' }`; a conflict rejection → `toast.error` called and no success toast.
2. `releaseTransferredSources` with a transfer source live `updated_at: 'S1'` → `saveJob` second arg `{ expectedUpdatedAt: 'S1' }`; a conflict warns and does not throw.

- [ ] **Step 2: Run red** — no second argument.

- [ ] **Step 3: Implement**

`saveEditJob`: read the live row (`readLiveSourceJobResult({ job: editJob, workOrderApi })`), keep `payload` from the modal, save with `{ expectedUpdatedAt: liveVersion }`; on `RECORD_CONFLICT` throw `createWorkOrderConflictError()` (the existing catch shows it).
`releaseTransferredSources`: for each WO transfer, read the live source and save with its version; catch conflicts and `console.warn` (continue).

- [ ] **Step 4: Run green** — focused file.

- [ ] **Step 5: Commit** — `fix(workorders): CAS the edit and transfer-release saves`.

---

### Task 6: Full gate and push decision

- [ ] **Step 1:** `npm run lint` → 0 errors.
- [ ] **Step 2:** `npm test` → all pass, no skips.
- [ ] **Step 3:** `npm run build` → clean.
- [ ] **Step 4:** Report and **ask before `git push`**.

## Residual after this plan

- `releaseInterruptionTargets` repair branch CAS depends on the live repair row carrying `updated_at`; a legacy repair row without it falls back to the absolute write (documented).
- `useEntity` optimistic revert and `WorkOrderAPI.updateCas` local-only fallback are unchanged.
- Remaining deferred minors from the 2026-12-11 review (leaked once-mock, JSON-string PO test, etc.) stay outside this plan.