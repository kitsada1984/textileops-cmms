# Bug-Hunt 2026-12-11b Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close all nine confirmed findings from the 2026-12-11b re-sweep without changing behavior outside their conditions: repair-writer CAS visibility, edit-transfer repair release, completion merge, stop compensation, release error semantics, shared stopped predicate, stale stop ids, and dual-target release.

**Architecture:** (1) Make repair `approve`/`complete` advance `updated_at` so the release CAS can see them. (2) Give the edit-modal repair transfer the same live-read + CAS + best-effort contract as its work-order sibling, and roll back through the saved version. (3) On edit-as-COMPLETED, close interruptions over the **live** log list (and make `closeActiveInterruptionsAt` reuse the shared stopped predicate and preserve the input reference when nothing changed). (4) Release the target before the source save on both stop paths; on a source conflict, retry the source save once against the fresh row, and if that fails, compensate by re-adding the pulled techs to the target. (5) Distinguish conflict from transient release failures in the warning. (6) Guard a missing `logId` and release the repair target even when a work-order target exists.

**Tech Stack:** React/Vite, Vitest, `useEntity.save(payload, { expectedUpdatedAt })`, `WorkOrderAPI.updateCas`, `updateRepairRequest(..., { expectedUpdatedAt })`, `readLiveSourceJobResult`/`readLiveTargetJob`.

**Spec:** `docs/superpowers/reports/2026-12-11-bug-hunt-b.md` (A1–A5, B1, B2, B4, B5; B3/B6 are unverifiable and remain informational).

## Global Constraints

- Full gate before any push: `npm run lint` (0 errors), `npm test` (100%), `npm run build` (clean).
- RED→GREEN per task; never weaken, skip, or delete an existing passing test.
- Preserve behavior outside each finding: successful single-device flows, missing API/failed live read (absolute path), all existing toasts/setters/side effects/locks.
- Thai user-facing copy; the canonical conflict message stays `งานนี้ถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่`.
- Do not touch `.agents/skills/grill-with-docs/SKILL.md` or `docs/superpowers/plans/2026-12-09-cloudflare-quota-truthfulness.md`.
- Local tests: prefix `TZ=Asia/Bangkok`.

## Review Focus

- A repair request completed/reassigned concurrently with a technician release must not be reopened or overwritten.
- A completion saved from the edit modal must not erase an interruption added by another device after the modal opened.
- A stop whose source save conflicts after the target release must end with technicians on exactly one record, not zero.
- A transient release failure must not be reported as "another user edited it", and the pool path must not claim technicians were returned while they remain on the target.
- A stale stop id must not perform a write or claim success.

---

### Task 1: Repair writers advance `updated_at`

**Files:**
- Modify: `src/modules/repair/repairLifecycle.js` (`approveRepairRequest` ~:216-260, `completeRepairRequest` ~:269-336)
- Test: `src/modules/repair/repairLifecycle.test.js` (extend)

**Interfaces:**
- Produces: every `approveRepairRequest` / `completeRepairRequest` payload includes `updated_at: new Date().toISOString()`, including closed completions.

- [ ] **Step 1: Write the failing tests**

```js
it('approveRepairRequest bumps updated_at so CAS readers can see the write', async () => {
  // ... existing harness ...
  await approveRepairRequest('RR1', { status: 'APPROVED', technician_name: 'ช่างA' })
  const payload = updateSpy.mock.calls[0][0]
  expect(payload.updated_at).toEqual(expect.any(String))
})

it('completeRepairRequest bumps updated_at even when closing', async () => {
  await completeRepairRequest('RR1', { status: 'COMPLETED' })
  const payload = updateSpy.mock.calls[0][0]
  expect(payload.updated_at).toEqual(expect.any(String))
})
```

- [ ] **Step 2: Run red** — the payloads lack `updated_at` today.

- [ ] **Step 3: Implement** — add `updated_at: new Date().toISOString()` to both payloads (replace the `...(isClosed ? {} : { updated_at })` conditional with an unconditional field).

- [ ] **Step 4: Run green** — focused file.

- [ ] **Step 5: Commit** — `fix(repair): bump updated_at on approve and complete so CAS readers see the write`.

---

### Task 2: Edit-transfer repair release uses live data + CAS; rollbacks use the live pre-release row

**Files:**
- Modify: `src/features/workorders/workOrderEdit.js` (`releaseSourceRepair` ~:386-462, `releaseTransferredSources` ~:588-647, catch ~:800-830)
- Test: `src/features/workorders/workOrderEdit.test.js` (extend)

**Interfaces:**
- Produces: `releaseSourceRepair` reads the live repair row (via `repairRequestApi.get` when available; snapshot fallback), computes `remainingTechs` from the live `technician_name`, and calls `updateRepairFn(id, patch, { expectedUpdatedAt: live.updated_at })`. A `RECORD_CONFLICT` is caught, warned, and treated as "not released" (no absolute fallback).
- Produces: the release save's `updated_at` is stashed (`tr.releasedVersion`, `repairTransfer.releasedVersion`) and used for the catch rollback; the work-order rollback uses the **live pre-release source** (`tr.liveSourceJob`), not the modal snapshot.

- [ ] **Step 1: Write the failing tests**

1. `releaseSourceRepair` with a live repair `updated_at: 'R1'` and a snapshot `"ช่างX, ช่างY"` while live is `"ช่างX, ช่างY, ช่างZ"` → `updateRepairFn` receives `{ expectedUpdatedAt: 'R1' }` and the patch keeps `ช่างZ` (live-based merge).
2. `releaseSourceRepair` conflict (`code: RECORD_CONFLICT`) → no absolute `repairRequestApi.update` fallback; warns and continues.
3. Transfer rollback uses the live pre-release source: live source `"X,W"`, snapshot `"X"`; after the release returns `{ updated_at: 'S1' }` and the target save conflicts, the rollback payload includes `W` and the options `{ expectedUpdatedAt: 'S1' }`.

- [ ] **Step 2: Run red** — no CAS, snapshot-based release, snapshot rollback.

- [ ] **Step 3: Implement** — as above. `updateRepairFn`'s optional third argument is already supported by `updateRepairRequest`; do not fall back to the absolute API on conflict.

- [ ] **Step 4: Run green** — focused file.

- [ ] **Step 5: Commit** — `fix(workorders): CAS the edit-transfer repair release and roll back from live rows`.

---

### Task 3: Completion closes interruptions over the live log list

**Files:**
- Modify: `src/features/workorders/workOrderInterruptions.js` (`closeActiveInterruptionsAt` ~:34-53; export `isStoppedInterruptionLog`)
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (remove the local predicate; import the shared one)
- Modify: `src/features/workorders/workOrderEdit.js` (`saveEditJob` ~:763-774)
- Test: `src/features/workorders/workOrderEdit.test.js`, `src/features/workorders/workOrderInterruptionHandlers.test.js` (extend)

**Interfaces:**
- Produces: `isStoppedInterruptionLog(log)` exported from `workOrderInterruptions.js` with `is_active === false || is_active === 0 || end_time || EndTime`.
- Produces: `closeActiveInterruptionsAt` uses it and returns the **input array** when no entry changed (reference preservation).
- Produces: `saveEditJob`, when the payload status is completed, recomputes `payload.Interruption_Logs = closeActiveInterruptionsAt(getJobInterruptions(liveJob), payload.EndTimestamp || new Date().toISOString())` after the live read, before saving.

- [ ] **Step 1: Write the failing tests**

1. Edit-as-COMPLETED with modal snapshot `[A]` and live `[A active, B active]` → the saved payload closes both A and B (B survives, closed).
2. An `is_active: 0` legacy entry is not re-closed by completion (keeps its `end_time`/duration).
3. `closeActiveInterruptionsAt` returns the same array reference when nothing changed.

- [ ] **Step 2: Run red** — the completion payload uses the snapshot; the predicate diverges.

- [ ] **Step 3: Implement** — shared predicate; reference-preserving close; completion recompute from live logs.

- [ ] **Step 4: Run green** — focused files.

- [ ] **Step 5: Commit** — `fix(workorders): close interruptions over the live logs on edit completion`.

---

### Task 4: Stop releases first on both paths, compensates a source conflict, and reports the real release failure

**Files:**
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (`releaseInterruptionTargets` ~:495-625, `stopInterruption` ~:655-820, `deleteInterruption` warning ~:980-990)
- Test: `src/features/workorders/workOrderInterruptionHandlers.test.js` (extend)

**Interfaces:**
- Produces: `releaseInterruptionTargets` returns `{ released, skipped, reason }` plus `targetReleasedVersion` (the target save's `updated_at`) and `targetSnapshot` (the pre-release live target row) when a work-order target was released. It distinguishes `reason: 'RECORD_CONFLICT'` from transient failures (`'TARGET_SAVE_FAILED'`, `'REPAIR_RELEASE_FAILED'`).
- Produces: `stopInterruption` releases the target **before** the source save on both `returnTechsToJob` true and false (so `returned_to_pool` reflects the release outcome). On a source save conflict after a successful release, it re-reads the source and retries the source save once (rebuild the payload from the fresh logs, restore/keep techs per the release outcome). If the retry also conflicts, it compensates the target release by re-adding `pulledList` to the target with `{ expectedUpdatedAt: targetReleasedVersion }` (warn on failure), then aborts with the Thai conflict message.
- Produces: the skipped-release warning branches on `reason`: a conflict keeps the "ถูกแก้ไขโดยผู้ใช้อื่น" copy; a transient failure uses `บันทึกงานเป้าหมายไม่สำเร็จ กรุณาตรวจสอบแล้วลองใหม่`. The pool path sets `returned_to_pool: !releaseResult.skipped`.

- [ ] **Step 1: Write the failing tests**

1. Pool path releases first: with `returnTechsToJob: false` and a target, `saveJob` calls are release-first; the source payload has `returned_to_pool: false` when the release is skipped.
2. Source conflict after a successful release: first source save conflicts, the retry re-reads and succeeds; no target compensation; the saved source restores the techs (release succeeded).
3. Double conflict after a successful release: the compensation re-adds the techs to the target with `{ expectedUpdatedAt: <released version> }`, then shows the conflict message.
4. Transient release failure → warning copy `บันทึกงานเป้าหมายไม่สำเร็จ` (not "ถูกแก้ไขโดยผู้ใช้อื่น").
5. Delete path: a transient release failure no longer claims "edited by another user".

- [ ] **Step 2: Run red** — the pool path saves first; no retry/compensation; warning is unconditional.

- [ ] **Step 3: Implement** — as above, keeping the per-job lock/`finally`, CAS conflict abort, and success toasts. Keep `deleteInterruption` delete-first (its release is after the delete; the warning branches on `reason`).

- [ ] **Step 4: Run green** — focused file.

- [ ] **Step 5: Commit** — `fix(workorders): compensate a stop source conflict and report release failures accurately`.

---

### Task 5: Stop guards and dual-target release

**Files:**
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (`stopInterruption` ~:680-715, `releaseInterruptionTargets` ~:556-560)
- Test: `src/features/workorders/workOrderInterruptionHandlers.test.js` (extend)

**Interfaces:**
- Produces: when a named `logId` exists in neither the live logs nor as a stopped entry (no matching entry at all), `stopInterruption` shows `toast.info('ไม่พบรายการงานแทรก', 'รายการนี้อาจถูกลบไปแล้ว')` and returns before any save/release.
- Produces: the repair release runs when `target_req_id` is present and `pulledList.length > 0`, regardless of `target_job_id`.

- [ ] **Step 1: Write the failing tests**

1. `stopInterruption` with a `logId` absent from the live logs → `saveJob` not called, `toast.info` shown.
2. A stopped entry with both `target_job_id` and `target_req_id` → both the WO target and the repair request are released (two update calls), and the source restore happens once.

- [ ] **Step 2: Run red** — the stale id still saves; the repair release is skipped.

- [ ] **Step 3: Implement** — early return on `!stoppedEntry`; remove `!targetJobId` from the repair-release gate.

- [ ] **Step 4: Run green** — focused file.

- [ ] **Step 5: Commit** — `fix(workorders): guard stale stop ids and release both target kinds`.

---

### Task 6: Full gate and push decision

- [ ] **Step 1:** `npm run lint` → 0 errors.
- [ ] **Step 2:** `npm test` → all pass, no skips.
- [ ] **Step 3:** `npm run build` → clean.
- [ ] **Step 4:** Report and **ask before `git push`**.

## Residual after this plan

- B3/B6 legacy shapes (`EndTime` + `is_active: true` with no id; `technicians`-only entries) remain unverifiable; the shared predicate and the `pulledList` fallback reduce exposure but are not testable without real legacy rows.
- `readLiveSourceJobResult` fail-open on a failed read stays the documented offline behavior.
- Local-only `updateCas` schema fallback stays unchanged.