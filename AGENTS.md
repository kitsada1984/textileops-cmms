# AGENTS.md — Engineering Guardrails for GemmaKnitCmms

Project rules derived from cross-codebase bug hunts and regression fixes. Every AI agent and developer must follow these guardrails to prevent re-introducing past bug classes while **preserving existing business logic 100%**.

## 1. `/bug-fix` Workflow (Bug Contract + RED → GREEN + One-by-One Loop)
Before editing code for any bug:
1. State the **Bug Contract**:
   - **C (Condition):** exact input/state triggering the defect
   - **P (Postcondition):** expected correct output/state when `C` holds
   - **Preserved:** existing characterization tests & workflows that must NOT change
2. Write or run a **failing regression test (RED)** first whenever testable in Vitest.
3. Apply the minimal root-cause fix without weakening existing tests, verify **GREEN**, and then re-run the full suite.

For multi-bug lists, follow [`.opencode/commands/fix-bug-loop.md`](.opencode/commands/fix-bug-loop.md):
- **Preflight:** require clean `git status` (exempting known release/handoff files: `package.json`, `src/version.js`, `public/sw.js`, `public/manual/index.html`, `docs/handoff/` — never stage/commit user's WIP), create branch `fix/bughunt-YYYYMMDD`, track progress in `PROGRESS_BUGFIX.md` (added to `.git/info/exclude`).
- **Baseline:** run existing test/build/lint/typecheck tools **1 round** by default (**3 rounds** when flaky tests are suspected) before editing.
- **Strict 1-by-1 Loop:** prioritize (1) data loss/security → (2) crash/wrong result → (3) broken feature → (4) UI/cosmetic. For each bug: root cause + caller grep → **mandatory RED test before production edit** → minimal fix → verify targeted module tests + `eslint` changed files + `git diff` → **mandatory repo-wide `git grep`** for same pattern/call-sites/status-sets/security-fields (including `insert`/`update`/`upsert`/`batch`) → **1 bug = 1 commit** (`fix(<ID>): <summary>`; explain any defective-behavior test update in commit message) → **update `PROGRESS_BUGFIX.md` immediately after every commit**. Revert immediately on regression; skip & log after **3 failed attempts**. Run full `npm run lint` + `npm test` + `npm run build` once at end of loop / before deploy.
- **Safety & Decisions:** never `push`, `merge`, `deploy`, `--no-verify`, or alter config/dependency/schema/real data. Never stall the whole loop for a decision — revert that bug, record options + recommendation under `"รอตัดสินใจ"` in `PROGRESS_BUGFIX.md`, continue, and ask at the final report.

For bug hunting & verification (read-only audits), follow [`.opencode/commands/bug-hunt.md`](.opencode/commands/bug-hunt.md):
- **Strict READ-ONLY:** no file edits, no mutating git commands, safe mock/in-memory tests only, redact all secrets.
- **Verify "fixed" claims first:** prove from actual code/diff/callers/tests (never trust commit messages or `BUGLOG.md` alone), keep prior IDs stable, and check all latent-bug maskers (swallowed errors, fallback defaults, stale caches, env gates, duplicate code, weak mocks, race/timezone/encoding).
- **Deep-dive recurring bugs (≥2 rounds):** full trace, ≥2 hypotheses (with refuting evidence), all entry points, runtime version vs fix commit, and user repro steps if code alone is inconclusive.
- **Classify into 4 categories:** **A** (old/reopened) / **B** (new from recent diff) / **C** (risk) / **D** (latent/masked), with recurrence root-cause codes **A–K**, declared-vs-actual table, Top 3 priorities, unchecked areas, and requested prod info.

## 2. Structural Anti-Regression Rules
1. **1 Business Rule = 1 Pure Helper:** Never duplicate status, filtering, duration, or stock reconciliation logic across a modal (`submit`) and a table/drawer quick-action (`quickStatus`). Share a pure helper (e.g., `resolveInterruptionStartContext`, `isPOItemFullyApplied`, `buildQuickReceivePayload`, `resolveAutoWaitingStatus`).
2. **Respect Parameter Contracts Cross-File:** Check exact parameter keys before calling shared helpers — e.g., `isWorkOrderLinkedToRepair(wo, { reqNo, reqId })` expects `{ reqNo, reqId }`, not `{ request_no, id }`; `buildQuickReceivePayload({ po, receivedDate, ... })` expects an options object.
3. **Dual-Key Sync on Legacy/DB Fields:** Fields stored under two names (`ProblemCause` / `problem_cause`, `RollNo` / `roll_no`, `Technicians` / `Tech`) must be read with nullish coalescing (`??`, after normalizing) and written to **both keys** when edited or cleared.
4. **Per-Entity Concurrency Locks & Live DB Reads:**
   - Key in-flight locks by parent record (`jobKey`, `poId`, `txnId`), **never** by sub-entry (`jobKey:logId`), so concurrent edits/deletes on the same record cannot clobber each other.
   - Fetch the live record via `*.get(id)` before computing stock/quantity deltas or rollback patches; abort cleanly if the live record was deleted (`404`/missing).
5. **Monotonic Dates on Historical Edits:** Auto-sync from inspection logs (`CenterCheck`, `NeedleCondition`) to masters (`PMPlan`, `Cylinder`) must never overwrite a newer `Last_PM_Date` or `Last_Check_Date` backwards.
6. **Reopen Clears Derived Completion Metrics:** Reopening a `COMPLETED` record to an active/waiting state must clear `completed_at`, `completed_by`, `EndTimestamp`, and derived duration hours (`net_working_hours`, `gross_duration_hours`, `sunday_duration_hours`, `lost_duration_hours`), while preserving `CancellationReason` only when cancelled.
7. **NaN / Empty-String Safety:** Always parse numeric inputs from user forms/imports with `toNumber()` or `Number.isFinite(...)` guards, and guard date arithmetic and avatar initials (`dispName || '?'`).
8. **Always Reset Loading/Saving Locks in `try/finally`:** Never place `setSaving(false)`, `setCancellingPO(false)`, or similar UI loading resets after a `try/catch` block where an early `return` or rethrow leaves controls stuck disabled. Always pair locking state (`setSaving(true)`) with `try { ... } finally { setSaving(false) }`, and use a generation ref (`uploadGenRef`) when modal/record switches can overlap async callbacks.
9. **Handle Supabase PostgREST `PGRST116` Missing-Row Errors:** `.maybeSingle()`/`.single()` lookups on a deleted record may throw PostgREST `PGRST116` (`"JSON object requested, multiple (or no) rows returned"`) rather than HTTP `404`. Always detect missing live records with the shared [`isMissingRowError`](src/utils/inventory.js) helper instead of ad-hoc `/404|not found/` regexes.

## 3. Mandatory Pre-Deploy Verification Gate
After the **final** edit, always run and verify **all three** before committing or deploying:
- `npm run lint` — **0 errors** (ESLint enforces `no-undef` and 8 bug-class error rules)
- `npm test` — **100% pass** (zero skipped/weakened tests)
- `npm run build` — **clean Vite production build**

## 4. Known Accepted / Won't-Fix Items (System-Wide & WorkOrders)
If surfaced in future `/bug-hunt` runs, report them as **บัคเก่า (สรุปแล้ว — ไม่ต้องแก้ ไม่ทำให้เว็บพัง)** rather than proposing fixes:
- **C3 (`src/components/workorder/WorkOrdersReportModal.jsx` — `handleOpenLineApp`):** `window.open(url, '_blank')` without `'noopener,noreferrer'` is intentionally kept because `WorkOrdersReportModal.test.jsx` locks the 2-argument call and the target is trusted (`https://line.me`).
- **C5 (`src/api/entities.js` — `TechnicianAPI.update` & `src/features/workorders/workOrderTechHandlers.js` — `saveTech`):** Editing a technician concurrently deleted by another admin results in a silent no-op on `appconfigs.technicians` followed by `reloadFn()` removing the row from UI. Accepted as harmless UX edge case without DB corruption.
- **A-01 (`functions/api/line-webhook.js` — `upsertLineUserInDb` & `functions/api/auth/line/login.js`):** Auto-provisioning LINE OA followers/senders as active `viewer` (and restoring configured `isSupervisorId` as `admin`) with instant magic login link is intentionally kept per owner policy so staff can sign in seamlessly via LINE QR.
- **A-22 (`src/modules/systemConfig/systemConfigRepository.js` — `saveSystemConfigVersioned`):** Unguarded update when a legacy `appconfigs` row has `updated_at = NULL` is intentionally kept because `systemConfigRepository.test.js` explicitly locks `.eq('id', ...)` for unversioned legacy rows (and subsequent writes populate `updated_at` for CAS).

## Agent skills

### Issue tracker

GitHub Issues on `kitsada1984/textileops-cmms` (via `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical defaults (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`CONTEXT.md` + `docs/adr/`). See `docs/agents/domain.md`.
