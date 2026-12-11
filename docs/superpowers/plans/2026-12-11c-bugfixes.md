# Bug-Hunt 2026-12-11c Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close all eight confirmed findings from the 2026-12-11c re-sweep without changing behavior outside their conditions: the finished-repair reopen, the double-stop technician orphan, silent compensation failure, repair rollback fidelity/token, completion duration fidelity, success-after-warning, dual-target release flags, and the history-write CAS token.

**Architecture:** (1) Guard the edit-modal repair release against finished statuses. (2) Return the live pre-release repair row from `releaseSourceRepair`, roll back from it, and stamp `updated_at` on both the rollback and the status-history write. (3) When edit-as-COMPLETED closes interruptions over live logs, recompute the duration fields from those same live logs via a shared field builder. (4) Track per-leg release outcomes, prefer the conflict reason, suppress the success toast when a release was skipped, and surface a failed compensation. (5) On the stop retry's "already stopped" branch, compensate our own target release before returning.

**Tech Stack:** React/Vite, Vitest, `useEntity.save(payload, { expectedUpdatedAt })`, `updateRepairRequest(..., { expectedUpdatedAt })`, `computeCompleteDuration`, `closeActiveInterruptionsAt`.

**Spec:** `docs/superpowers/reports/2026-12-11-bug-hunt-c.md` (A1–A3, B1–B6).

## Global Constraints

- Full gate before any push: `npm run lint` (0 errors), `npm test` (100%), `npm run build` (clean).
- RED→GREEN per task; never weaken, skip, or delete an existing passing test.
- Preserve behavior outside each finding: successful single-device flows, failed live read (absolute path), all existing toasts/setters/locks.
- Thai user-facing copy; keep the existing toast/`console.warn` styles.
- Do not touch `.agents/skills/grill-with-docs/SKILL.md` or `docs/superpowers/plans/2026-12-09-cloudflare-quota-truthfulness.md`.
- Local tests: prefix `TZ=Asia/Bangkok`.

## Review Focus

- A repair completed/cancelled by another device must not be reopened by an edit-modal transfer.
- Two devices stopping the same interruption must end with the technician on exactly one record.
- A failed compensation must be visible to the operator, not only the console.
- A repair rollback must preserve technicians added concurrently and advance the CAS token.
- A completion saved from the edit modal must record duration that matches the live interruption logs.
- A skipped release must not be reported as a plain success.

---

### Task 1: Guard the edit-modal repair release against finished statuses

**Files:**
- Modify: `src/features/workorders/workOrderEdit.js` (`releaseSourceRepair` ~:386-496; add the `isFinishedStatusValue` import)
- Test: `src/features/workorders/workOrderEdit.test.js` (extend)

**Interfaces:**
- Consumes: `isFinishedStatusValue(status)` from `src/modules/repair/statusHistory.js`.
- Produces: when the live repair is finished, `releaseSourceRepair` returns `null` before computing the patch or calling `updateRepairFn`.

- [ ] **Step 1: Write the failing test** — live repair `status: 'COMPLETED'`, snapshot APPROVED, a repair transfer planned → `updateRepairFn` not called, no `onRepairChanged` update.

- [ ] **Step 2: Run red** — the current code writes `IN_PROGRESS`.

- [ ] **Step 3: Implement** — after reading the live repair, `if (isFinishedStatusValue(liveRepair.status || liveRepair.Status)) return null`.

- [ ] **Step 4: Run green** — focused file.

- [ ] **Step 5: Commit** — `fix(workorders): never reopen a finished repair from an edit transfer`.

---

### Task 2: Repair rollback uses the live row and advances the CAS token

**Files:**
- Modify: `src/features/workorders/workOrderEdit.js` (`releaseSourceRepair` return ~:495; `releaseTransferredSources` ~:649-705; catch rollback ~:867-884)
- Modify: `src/modules/repair/repairLifecycle.js` (`persistEncodedStatusHistory` ~:184-207)
- Test: `src/features/workorders/workOrderEdit.test.js`, `src/modules/repair/repairLifecycle.test.js` (extend)

**Interfaces:**
- Produces: `releaseSourceRepair` returns `{ version, liveRepair }` (or `null`), where `liveRepair` is the pre-release live row; the caller stashes `tr.liveSourceRepair` and `tr.releasedVersion = result.version`.
- Produces: the repair rollback builds `origPatch` from `tr.liveSourceRepair` and includes `updated_at: new Date().toISOString()`.
- Produces: `persistEncodedStatusHistory` includes `updated_at: nowIso` in its update payload.

- [ ] **Step 1: Write the failing tests**

1. Snapshot `"X,Y"`, live `"X,Y,Z"`, release removes X, main save conflicts → rollback payload contains `Z` and `updated_at` is a fresh string; the update options still use the released version.
2. `persistEncodedStatusHistory` update payload includes `updated_at` (spy on the update).

- [ ] **Step 2: Run red** — snapshot rollback, no `updated_at`.

- [ ] **Step 3: Implement** — as above.

- [ ] **Step 4: Run green** — focused files.

- [ ] **Step 5: Commit** — `fix(workorders): roll back repair transfers from the live row and advance the token`.

---

### Task 3: Completion duration follows the live logs

**Files:**
- Modify: `src/features/workorders/workOrderEdit.js` (`buildEditJobPayload` ~:148-193; `saveEditJob` ~:817-825; add a shared duration-field builder)
- Test: `src/features/workorders/workOrderEdit.test.js` (extend)

**Interfaces:**
- Produces: `buildCompletionDurationFields(d)` → the 12 duration/text fields currently spread from `computeCompleteDuration`.
- Produces: in `saveEditJob`, when the payload is completed and the live log list differs from the snapshot list, recompute `computeCompleteDuration({ ...liveJob, Interruption_Logs: liveClosed }, payload.EndDate, String(payload.EndTime).slice(0, 5))` and merge its fields into the payload.

- [ ] **Step 1: Write the failing test** — modal snapshot `[A]`, live `[A, B]` both active; complete via edit → `LostDurationHours`/`Duration` reflect B's downtime (compare against `computeCompleteDuration` on the live job), while live logs are preserved.

- [ ] **Step 2: Run red** — duration excludes B.

- [ ] **Step 3: Implement** — shared field builder + live recompute only on a changed live list.

- [ ] **Step 4: Run green** — focused file.

- [ ] **Step 5: Commit** — `fix(workorders): compute edit-completion duration from the live logs`.

---

### Task 4: Release outcomes, success suppression, and visible compensation failure

**Files:**
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (`releaseInterruptionTargets` ~:495-640; `compensateTargetRelease` ~:720-740; stop toasts ~:900-930)
- Test: `src/features/workorders/workOrderInterruptionHandlers.test.js` (extend)

**Interfaces:**
- Produces: `releaseInterruptionTargets` returns `woSkipped`, `repairSkipped`, `skipped` (OR), and `reason` with conflict precedence (`RECORD_CONFLICT` wins over a transient failure). `released`/`targetReleasedVersion`/`targetSnapshot` keep their current meaning.
- Produces: `compensateTargetRelease` returns `true` on success and `false` when the compensation CAS fails; callers show `toast.warning('คืนช่างกลับงานเป้าหมายไม่สำเร็จ', 'ช่างอาจไม่ถูกผูกกับงานใด กรุณาตรวจสอบด้วยตนเอง')` when it returns false.
- Produces: when `releaseResult.skipped`, the stop shows only the warning and no success toast (or a success without the technician claim); the normal path is unchanged.

- [ ] **Step 1: Write the failing tests**

1. WO release conflict + repair transient failure → `reason === 'RECORD_CONFLICT'` (conflict wins) and the warning uses the "another user" copy.
2. Skipped release → no `toast.success` with `กลับสู่เวลาทำงานหลัก` (or no success at all), warning present.
3. Compensation CAS rejects → `compensateTargetRelease` resolves false and the caller shows the "คืนช่างกลับงานเป้าหมายไม่สำเร็จ" warning before the conflict error.

- [ ] **Step 2: Run red**.

- [ ] **Step 3: Implement** — as above; keep the existing reason copy for the transient case.

- [ ] **Step 4: Run green** — focused file.

- [ ] **Step 5: Commit** — `fix(workorders): report release outcomes and compensation failures honestly`.

---

### Task 5: Compensate on the retry "already stopped" branch

**Files:**
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (retry branch ~:875-890)
- Test: `src/features/workorders/workOrderInterruptionHandlers.test.js` (extend)

**Interfaces:**
- Consumes: `releasedForThisStop`, `compensateTargetRelease`, `toast`.
- Produces: when the retry's fresh entry is not the same entry (stopped/gone/different) **and** `releasedForThisStop`, call `compensateTargetRelease` (with the captured version/snapshot) **before** the `toast.info('งานแทรกนี้ถูกหยุดหรือถูกลบไปแล้ว', ...)` return. When `releasedForThisStop` is false, the behavior is unchanged.

- [ ] **Step 1: Write the failing test** — first source save conflicts, fresh read shows the entry already stopped, `releasedForThisStop` true → compensation `saveJob` called with `{ expectedUpdatedAt: <released version> }`, then the info toast; no source save.

- [ ] **Step 2: Run red** — no compensation on this branch.

- [ ] **Step 3: Implement** — as above.

- [ ] **Step 4: Run green** — focused file.

- [ ] **Step 5: Commit** — `fix(workorders): compensate the target when a stop retry finds the entry already stopped`.

---

### Task 6: Full gate and push decision

- [ ] **Step 1:** `npm run lint` → 0 errors.
- [ ] **Step 2:** `npm test` → all pass, no skips.
- [ ] **Step 3:** `npm run build` → clean.
- [ ] **Step 4:** Report and **ask before `git push`**.

## Residual after this plan

- Repair-only double-conflict compensation remains WO-scoped (accepted); B3/B6 legacy shapes remain unverifiable.
- `readLiveSourceJobResult` fail-open on a failed read stays the documented offline behavior.
- Local-only `updateCas` schema fallback stays unchanged.