# Work-Order Interruption & Cancellation CAS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the remaining lost-update windows in `startInterruption`, `stopInterruption`, `deleteInterruption`, their target-release helper, and `confirmCancelJob` by saving through the opt-in `updated_at` compare-and-set.

**Architecture:** Each handler already reads the live source row (`readLiveSourceJobResult`). Capture its `liveVersion` and pass it to `saveJob(payload, { expectedUpdatedAt })`. These are multi-entity operations (source row + target work order + repair request), so a conflict **aborts with a Thai conflict message** instead of retrying: a retry after a partial save could double-apply side effects. The one compensation path (rolling back the source after a downstream failure) saves with the version the successful source write produced, so it cannot clobber a later concurrent edit. The target-release helper treats a conflict as "someone else owns the target": warn and continue, never fail the user's stop/delete.

**Tech Stack:** React/Vite, Vitest, `useEntity.save(payload, { expectedUpdatedAt })`, `WorkOrderAPI.updateCas` (encoded CAS), `readLiveSourceJobResult`/`readLiveTargetJob`.

**Spec:** `docs/superpowers/reports/2026-12-10-team-bug-hunt.md` (residual item) and the final review's out-of-scope list.

## Global Constraints

- Full gate before any push: `npm run lint` (0 errors), `npm test` (100%), `npm run build` (clean).
- RED→GREEN per task; never weaken, skip, or delete an existing passing test.
- Preserve behavior outside the conflict condition: a successful save, a missing API, a failed live read (absolute path), and every existing toast/setter/side effect stay.
- Thai user-facing copy: `งานนี้ถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่`.
- Do not touch `.agents/skills/grill-with-docs/SKILL.md` or `docs/superpowers/plans/2026-12-09-cloudflare-quota-truthfulness.md`.
- Local tests: prefix `TZ=Asia/Bangkok`.

## Review Focus

- A second device editing the source work order while a start/stop/delete/cancel runs must not be overwritten; the user gets a clear conflict message and no partial write.
- A target work order edited concurrently during a start must not be overwritten; the source rolls back through its own saved version, not an absolute snapshot.
- The target-release helper must never fail a stop/delete because the target changed elsewhere.
- A missing API or failed live read keeps today's absolute single-save behavior.

---

### Task 1: `startInterruption` saves source and target with CAS, and rolls back safely

**Files:**
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (`startInterruption` ~:161-455)
- Modify: `src/features/workorders/workOrderLiveSource.js` (add `createWorkOrderConflictError()`)
- Test: `src/features/workorders/workOrderInterruptionHandlers.test.js` (extend)

**Interfaces:**
- Produces: `createWorkOrderConflictError() → Error` with the Thai conflict message and `code = 'RECORD_CONFLICT'`.
- Consumes: `readLiveSourceJobResult` (returns `{ job, liveVersion }`), `readLiveTargetJob` (returns the live target row with `updated_at` or null), `saveJob(payload, { expectedUpdatedAt })`.

- [ ] **Step 1: Write the failing tests**

```js
it('saves the source with the live version and aborts on a conflict without writing', async () => {
  const live = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U1', Interruption_Logs: '[]' }
  const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
  const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
  // ... call startInterruption with required props (taskName, selectedTechs, etc.) ...

  expect(saveJob).toHaveBeenCalledTimes(1)
  expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
  expect(toast.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
})

it('rolls the source back through the saved version when the target save conflicts', async () => {
  const source = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U1', Interruption_Logs: '[]' }
  const target = { id: 'T1', Status: 'IN_PROGRESS', updated_at: 'T1V', Interruption_Logs: '[]' }
  const savedSource = { ...source, updated_at: 'U2' }
  const saveJob = vi.fn()
    .mockResolvedValueOnce(savedSource)                                            // source
    .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // target
    .mockResolvedValueOnce({})                                                     // rollback
  const workOrderApi = {
    get: vi.fn().mockImplementation(async (id) => (id === 'J1' ? source : target)),
  }
  // ... startInterruption with targetJob: { Job_ID: 'T1', ... }, selectedTechs: ['ช่างA'] ...

  expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
  expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'T1V' })
  expect(saveJob.mock.calls[2][1]).toEqual({ expectedUpdatedAt: 'U2' })
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderInterruptionHandlers.test.js -t "live version"`
Expected: FAIL — `saveJob` is called without the options object.

- [ ] **Step 3: Implement**

1. Add `createWorkOrderConflictError` to `workOrderLiveSource.js` (message above, `code: 'RECORD_CONFLICT'`).
2. In `startInterruption`, capture `const liveRead = await readLiveSourceJobResult(...)`; keep `sourceJob = liveRead.job` and `sourceVersion = liveRead.liveVersion`.
3. Save the source with `const savedSource = await saveJob(updatedJob, { expectedUpdatedAt: sourceVersion })`; on `err.code === 'RECORD_CONFLICT'` throw `createWorkOrderConflictError()` (the catch surfaces the Thai message).
4. Save the target with `await saveJob(updatedTargetJob, { expectedUpdatedAt: liveTargetJob.updated_at })`.
5. In the catch rollback, when `sourceSaved`, use `saveJob(sourceJob, { expectedUpdatedAt: savedSource?.updated_at })` so the rollback cannot clobber a later edit.
6. Keep every existing toast/setter/side effect.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderInterruptionHandlers.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/workorders/workOrderInterruptionHandlers.js src/features/workorders/workOrderLiveSource.js src/features/workorders/workOrderInterruptionHandlers.test.js
git commit -m "fix(workorders): CAS the interruption start and its safe rollback"
```

---

### Task 2: `stopInterruption` and the target-release helper

**Files:**
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (`stopInterruption` ~:582-700, `releaseInterruptionTargets` ~:460-580)
- Test: `src/features/workorders/workOrderInterruptionHandlers.test.js` (extend)

**Interfaces:**
- Consumes: `createWorkOrderConflictError()` (Task 1), `readLiveSourceJobResult`, `readLiveTargetJob`.
- Produces: `stopInterruption` aborts on a source conflict; `releaseInterruptionTargets` treats a target conflict as a warning and returns.

- [ ] **Step 1: Write the failing tests**

```js
it('stops the interruption with the live source version and aborts on a conflict', async () => {
  const live = { id: 'J1', updated_at: 'U1', Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: [] }]) }
  const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
  const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
  // ... stopInterruption with logId 'I1' ...

  expect(saveJob).toHaveBeenCalledTimes(1)
  expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
  expect(toast.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
})

it('does not fail the stop when releasing a concurrently edited target conflicts', async () => {
  const live = { id: 'J1', updated_at: 'U1', Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: true, end_time: null, pulled_techs: ['ช่างA'], target_job_id: 'T1' }]) }
  const target = { id: 'T1', updated_at: 'T1V', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
  const saveJob = vi.fn()
    .mockResolvedValueOnce({ ...live, updated_at: 'U2' })                          // source
    .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })) // target
  const workOrderApi = { get: vi.fn().mockImplementation(async (id) => (id === 'J1' ? live : target)) }
  // ... stopInterruption with allJobs containing the target ...

  expect(toast.success).toHaveBeenCalled()
  expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'T1V' })
  expect(toast.error).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderInterruptionHandlers.test.js -t "releasing"`
Expected: FAIL — no CAS options; the target conflict fails the stop.

- [ ] **Step 3: Implement**

1. In `stopInterruption`, capture `sourceVersion` from `readLiveSourceJobResult`, save with `{ expectedUpdatedAt: sourceVersion }`, and throw `createWorkOrderConflictError()` on `RECORD_CONFLICT`.
2. In the catch rollback, use the saved source's `updated_at` (capture the `saveJob` return) as the rollback expectation.
3. In `releaseInterruptionTargets`, save the target with `{ expectedUpdatedAt: targetWo.updated_at }`; wrap in `try/catch` — on `RECORD_CONFLICT`, `console.warn` and return (do not throw).
4. Keep the repair-request path unchanged.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderInterruptionHandlers.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/workorders/workOrderInterruptionHandlers.js src/features/workorders/workOrderInterruptionHandlers.test.js
git commit -m "fix(workorders): CAS the interruption stop and keep target release best-effort"
```

---

### Task 3: `deleteInterruption` saves with CAS

**Files:**
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (`deleteInterruption` ~:801-870)
- Test: `src/features/workorders/workOrderInterruptionHandlers.test.js` (extend)

**Interfaces:**
- Consumes: `createWorkOrderConflictError()`, `readLiveSourceJobResult`.

- [ ] **Step 1: Write the failing test**

```js
it('deletes an interruption with the live source version and aborts on a conflict', async () => {
  const live = { id: 'J1', updated_at: 'U1', Interruption_Logs: JSON.stringify([{ id: 'I1', is_active: false }]) }
  const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
  const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
  // ... deleteInterruption with logId 'I1' ...

  expect(saveJob).toHaveBeenCalledTimes(1)
  expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
  expect(toast.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderInterruptionHandlers.test.js -t "deletes an interruption with the live"`
Expected: FAIL.

- [ ] **Step 3: Implement**

Capture `liveVersion` from the existing `readLiveSourceJobResult`, save with `{ expectedUpdatedAt: liveVersion }`, and throw `createWorkOrderConflictError()` on `RECORD_CONFLICT` (the existing catch shows the message). Keep the `releaseInterruptionTargets` call.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderInterruptionHandlers.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/workorders/workOrderInterruptionHandlers.js src/features/workorders/workOrderInterruptionHandlers.test.js
git commit -m "fix(workorders): CAS the interruption delete"
```

---

### Task 4: `confirmCancelJob` reads live and saves with CAS

**Files:**
- Modify: `src/features/workorders/workOrderDailyLogHandlers.js` (`confirmCancelJob` ~:246-330)
- Modify: `src/features/workorders/WorkOrders.jsx` (`handleConfirmCancelJob` ~:1302: pass `workOrderApi: WorkOrderAPI`)
- Test: `src/features/workorders/workOrderDailyLogHandlers.test.js` (extend)

**Interfaces:**
- Consumes: `readLiveSourceJobResult`, `createWorkOrderConflictError()` (import from `./workOrderLiveSource`).
- Produces: `confirmCancelJob({ ..., workOrderApi })`; the cancel payload is built from the live job and saved with its version.

- [ ] **Step 1: Write the failing test**

```js
it('cancels from the live job with its version and aborts on a conflict', async () => {
  const snapshot = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U1' }
  const live = { ...snapshot, updated_at: 'U2', Technicians: 'ช่างA' }
  const saveJob = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
  const workOrderApi = { get: vi.fn().mockResolvedValue(live) }
  // ... confirmCancelJob with cancelJobReason 'เหตุผล', workOrderApi ...

  expect(saveJob).toHaveBeenCalledTimes(1)
  expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U2' })
  expect(toast.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
  expect(toast.success).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderDailyLogHandlers.test.js -t "cancels from the live"`
Expected: FAIL.

- [ ] **Step 3: Implement**

Add `workOrderApi = null` to the params. Replace `resolveDailyLogJob(allJobs, dailyLogJob)` with a live read fallback (`liveRead.job`, `liveVersion`). Save with `{ expectedUpdatedAt: liveVersion }`; on `RECORD_CONFLICT` throw `createWorkOrderConflictError()` (the existing catch shows the message). Pass `workOrderApi: WorkOrderAPI` at the `WorkOrders.jsx` call site.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderDailyLogHandlers.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/workorders/workOrderDailyLogHandlers.js src/features/workorders/WorkOrders.jsx src/features/workorders/workOrderDailyLogHandlers.test.js
git commit -m "fix(workorders): cancel from the live job with a CAS"
```

---

### Task 5: Full gate and push decision

- [ ] **Step 1:** `npm run lint` → 0 errors.
- [ ] **Step 2:** `npm test` → all pass, no skips.
- [ ] **Step 3:** `npm run build` → clean.
- [ ] **Step 4:** Report and **ask before `git push`**.

## Residual after this plan

- `updateStockCas` blob-only fail-closed (already shipped) · remaining deferred minors from the final review (leaked once-mock, JSON-string PO test, etc.) are outside this plan.
- A source conflict aborts the operation instead of retrying by design; the user re-runs the action after refreshing.