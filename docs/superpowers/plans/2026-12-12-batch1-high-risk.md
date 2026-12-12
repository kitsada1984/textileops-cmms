# Batch 1 — High-Risk Silent Data Loss Fixes (2026-12-12)

> **For agentic workers:** implement task-by-task (`subagent-driven-development` or inline). Every task is independently reviewable and must end GREEN on its own tests. Steps use `- [ ]` checkboxes.

**Date:** 2026-12-12
**Worktree:** `/home/kitsada/Documents/opencode/GemmaKnitCmms-batch1` (branch `fix/2026-12-12-batch1`)
**HEAD at plan time:** `92bc2d1`
**Spec:** `docs/superpowers/reports/2026-12-12-bug-hunt-d.md` (findings A1, A2, B1, B3, B9, B14, B19, B22)

## Objective

Close the four HIGH findings plus the four technician-surface findings that share the same rework, without changing any behavior outside the stated Bug Contracts. The failure mode for all of them is the same: a whole-record write built from a stale snapshot (or from a redacted read) silently replaces live state. Fixes must be *narrow*: live read, version check, merge the live truth for fields the user did not touch, and never report success for a write that did not land.

## Scope

**In scope (8 findings, 5 tasks)**

| Task | Findings |
|---|---|
| 1 | B1 (server half), B14 |
| 2 | B1 (client half), B9, B19, B22 |
| 3 | A1 |
| 4 | A2 |
| 5 | B3 |

**Explicitly out of scope:** A3 (repair drawer `updated_at`), and every MEDIUM/LOW item assigned to batches 2–4 in the report (B2, B4, B5, B6, B7, B8, B10, B11, B12, B13, B15, B16, B17, B18, B20, B21, A4, A5, A6). Do not opportunistically fix them; if a change requires touching one, stop and report.

## Context — the bug classes

1. **Whole-record writers over a stale snapshot.** A modal/page loads a row once, the user works, another device writes (log, completion, technician change), then the first device saves the whole row. Two sub-classes: writes with **no version check at all** (A1, A2), and writes **with a fresh CAS token but a stale payload** (B3, and the already-fixed append-only collection case). A fresh token makes these worse: the CAS passes *because* the payload was rebuilt from the live row.
2. **Read-modify-write over a redacted or failed read.** The server redacts technician PII for non-admins (`functions/api/d1/query.js`), the client reads the redacted array, and writes it back as the complete registry (B1). When the read *fails*, `TechnicianAPI.list()` returns `[]` and the write persists an empty registry (B9). Writes are unversioned, so two admins lose one addition (B19).
3. **PII exposure.** The legacy `workorders` row `WO_ID='SYS_TECHNICIANS'` carries the same full-PII array but is not redacted (B14), which also nullifies the appconfigs redaction.
4. **False success.** A failed cloud write is swallowed and the UI reports/saves locally anyway (A2, B22).

Why this batch is HIGH-risk: each item can destroy shared configuration for every device (technician registry, whole-month PM plan) or reopen a completed work order. They are also the fixes most likely to *introduce* regressions, because the write paths are shared by admin and non-admin, online and offline. Hence the strict "no behavior change outside the contract" rule below.

## Global Constraints

- **Preserve existing behavior 100%.** No change to payload shape, field names, toasts, or state transitions outside the Bug Contract of the task at hand.
- **Bug Contract + RED → GREEN.** Every task starts with a failing test (`expect` on the correct new behavior), then the minimal fix, then the whole suite.
- **No weakened, skipped, deleted, or `.only` tests.** Test mocks may be *completed* (e.g. a new spy method added to an existing `vi.mock`), never loosened.
- **Dual-key fields write both keys** (`Technicians`/`Tech`, `ProblemCause`/`problem_cause`, `RollNo`/`roll_no`, `Line_ID`/`line_id`, `Telegram_ID`/`telegram_id`), per `AGENTS.md` §2.3.
- **Per-record locks keyed by parent** (`jobKey`, `poId`, `configKey`), never by sub-entry.
- **Live read before write.** Read the row immediately before computing a patch or a version; abort cleanly on missing rows (`isMissingRowError` for PostgREST `PGRST116`).
- **Local test command must pin the timezone:** `TZ=Asia/Bangkok npx vitest run <files>`.
- **Final gate (all three, after the last edit):** `npm run lint` (0 errors), `npm test` (100% pass), `npm run build` (clean).
- **Worktree policy B:** all work stays in this worktree/branch. **Never `git push` without explicit approval.** One commit per task.
- **No new dependencies.** No DB migrations unless a task proves one is strictly required (none should be).
- Reserve the failure code names used below verbatim: `TECH_REGISTRY_UNAVAILABLE`, `TECH_REGISTRY_CONFLICT`, `PM_SCHEDULE_CONFLICT`, `RECORD_CONFLICT`.

---

### Task 1: Server-side technician PII merge + `SYS_TECHNICIANS` read redaction

**Findings:** B1 (server half), B14. **Effort:** M.

**Files**
- Modify: `functions/api/d1/query.js`
- Test: `functions/api/d1/query-security.test.js` (extend; existing helpers are already exported and imported there)

**Bug Contract**
- **C1 (B1):** a non-admin (`role !== 'admin'`) writes the `appconfigs` row `key='technicians'`, or the `workorders` row `WO_ID='SYS_TECHNICIANS'`, with values read back through the PII projection (`TECHNICIAN_SAFE_FIELDS` only).
- **P1:** stored `Line_ID`/`line_id`, `Telegram_ID`/`telegram_id`, `Phone`/`phone`, `User_ID`/`user_id`, `Avatar_URL`/`avatar_url` for every technician still present by `id`/`Technician_ID` are preserved; a non-empty incoming PII value overwrites; a blank/absent incoming PII value preserves; technicians omitted from the incoming array are deleted (no resurrection).
- **C2 (B14):** any non-admin selects the `workorders` row `WO_ID='SYS_TECHNICIANS'` (direct query, `get(id)`, or the realtime broadcast).
- **P2:** its `Comment` JSON array is projected through the same technician-safe field set as `appconfigs`; admin output is unchanged.
- **Preserved:** admin writes keep explicit-clear semantics; `canWriteTable` decisions are unchanged; `redactPiiAppConfigValue` output for `appconfigs`/`line_contacts` is unchanged; secret-key behavior and the existing `sanitizeRowForRole` cases for `users`/`appconfigs` are unchanged.

**Exact RED tests** (`functions/api/d1/query-security.test.js`)

1. `it('merges stored technician PII back into a non-admin technicians write', ...)`
   - Unit-test the new exported helper `mergeTechnicianPiiValue(incoming, live)`.
   - `live` = `[{ id:'T1', Technician_ID:'T1', Name:'A', SkillLevel:'Senior', Status:'ACTIVE', Phone:'081', Line_ID:'U1', line_id:'U1', Telegram_ID:'tg1', User_ID:'u1' }]` (JSON string).
   - `incoming` = `[{ id:'T1', Technician_ID:'T1', Name:'A2', SkillLevel:'Senior', Status:'ACTIVE', Phone:'', Line_ID:'', Telegram_ID:'', User_ID:'' }, { id:'T2', Technician_ID:'T2', Name:'B' }]` (JSON string).
   - Assert: `T1.Name === 'A2'` (non-PII edit wins), `T1.Phone === '081'`, `T1.Line_ID === 'U1'`, `T1.line_id === 'U1'`, `T1.Telegram_ID === 'tg1'`, `T1.User_ID === 'u1'`; `T2` present with no invented PII.
2. `it('does not resurrect a technician deleted by a non-admin', ...)` — `live` has T1+T2, `incoming` only T1 → result length 1, T2 absent.
3. `it('keeps an explicitly cleared PII value for an admin-shaped payload', ...)` — `incoming` T1 `Phone:'081-2'` (non-empty) overwrites; and `mergeTechnicianPiiValue` is a no-op passthrough when `incoming` is not a JSON array (returns the original value string unchanged).
4. `it('redacts the SYS_TECHNICIANS legacy workorders row for non-admin readers', ...)`
   - `sanitizeRowForRole('workorders', { WO_ID:'SYS_TECHNICIANS', Comment: JSON.stringify([...full PII...]) }, 'viewer')` → parsed Comment entry has `Name` but no `Phone`/`Line_ID`/`Telegram_ID`/`User_ID`.
   - Same row with `'admin'` → returned unchanged (identity-equal).
   - A normal `workorders` row (e.g. `WO_ID:'WO-1'`, plain-text Comment with `<!--INTERRUPT_LOGS:` tags) → returned unchanged for `'viewer'`.
5. `it('applies the PII merge on a non-admin appconfigs update through the query API', ...)`
   - `onRequestPost` with a `technician`-role token (`createAuthToken(env, { uid:'u1', role:'technician', permissions:{ workorders:['add','edit','delete'] } })`), `table:'appconfigs'`, `action:'update'`, `filters:[{column:'id',op:'eq',value:'cfg-tech'}]`, `data:{ value: JSON.stringify(incoming) }`.
   - DB mock: the guard `SELECT "key"…` returns `{ results:[{ key:'technicians', value: liveJson }] }`; the pre-update `SELECT *` returns `{ results:[{ id:'cfg-tech', key:'technicians', value: liveJson }] }`; the `UPDATE … RETURNING *` returns the row whose value was bound. Capture `bind` args and assert the bound `value` contains `"Line_ID":"U1"` and `"Name":"A2"`.
6. `it('rejects a non-admin empty technicians write so a failed read cannot wipe the registry', ...)`
   - Same `onRequestPost` setup with `data:{ value:'[]' }` and a live row holding 2 technicians → response `status === 409`, error contains `ทะเบียนช่างว่างเปล่า`, and the UPDATE statement was never executed (assert the captured SQL list has no `UPDATE "appconfigs"`).
   - `mergeTechnicianPiiValue('[]', liveJson)` returns `{ ok:false, reason:'EMPTY_REGISTRY_WRITE' }`; with `liveJson = '[]'` it returns `'[]'`.

**Implementation steps (ordered)**

1. Add module-level constants next to the existing PII constants:
   - `TECHNICIAN_PII_FIELDS = ['Line_ID','line_id','Telegram_ID','telegram_id','Phone','phone','User_ID','user_id','Avatar_URL','avatar_url']`
   - `SYS_TECHNICIANS_WO_ID = 'SYS_TECHNICIANS'`
2. Add and export `mergeTechnicianPiiValue(incoming, live)`:
   - If `incoming` is a string, parse; if parsing fails or the result is not an array → return `incoming` unchanged. Same for `live` (unparseable live → return `incoming` unchanged).
   - Index `live` by `String(entry.id ?? entry.Technician_ID ?? '').trim()`; skip entries without an identity.
   - Output array in `incoming` order. For each incoming entry with a matching live entry: for each field in `TECHNICIAN_PII_FIELDS`, treat `undefined`/`null`/`''`/whitespace-only as blank; when blank **and** the live entry has a non-blank value → copy the live value; when incoming is non-blank → keep incoming. Do not synthesize alias keys that neither side has.
   - Entries with no matching live id → pushed as-is. Live entries absent from incoming → dropped.
   - Preserve the input shape: string in → `JSON.stringify(out)` out; array in → array out.
   - **Empty-array guard:** when the parsed `incoming` is an empty array and the parsed `live` has ≥1 entry → return a sentinel (`{ ok:false, reason:'EMPTY_REGISTRY_WRITE' }`) instead of a value; the call sites in step 5/6 then reject the request with HTTP 409 and error `'ไม่อนุญาต: ทะเบียนช่างว่างเปล่า (การอ่านค่าอาจล้มเหลว) กรุณาลองใหม่'`. Admins bypass the helper entirely, so an admin may still clear the registry.
3. Add `redactTechnicianValueForRole(role, value)` (private) = `role === 'admin' ? value : redactPiiAppConfigValue('technicians', value)`.
4. Extend `sanitizeRowForRole` with a `workorders` branch **before** the final `return row`:
   - Resolve the row id from `row.WO_ID ?? row.wo_id ?? row.Job_ID ?? row.job_id ?? row.id` (trim). If it is not `SYS_TECHNICIANS` → return `row`.
   - Find the `Comment` key case-insensitively (`getFieldCaseInsensitive(row, 'Comment')`). If absent → return `row`.
   - Return the row with only that key replaced by the redacted value (skip the copy when the redaction is identity-equal).
5. In the appconfigs non-admin guard block inside `onRequestPost` (currently `SELECT "key" FROM "appconfigs"${whereSql}`): select `"key", "value"`; after the secret-key check, if `normAction === 'update'` and any returned row has `key === 'technicians'` **and** `data?.value !== undefined` → set `data.value = mergeTechnicianPiiValue(data.value, technicianRow.value)`; when the helper returns the empty-registry sentinel → return the 409 response described in step 2. (Mutating `data` before the UPDATE branch builds `updateData` is what makes the merge take effect.)
6. In the `UPDATE` branch: move the existing `SELECT * …` (`oldRows`) fetch **above** `const keys = Object.keys(updateData)`, then add a workorders guard:
   - If `auth?.role !== 'admin' && normTable === 'workorders' && Object.prototype.hasOwnProperty.call(updateData, 'Comment')` and any `oldRows[i]` row id resolves to `SYS_TECHNICIANS` → `updateData.Comment = mergeTechnicianPiiValue(updateData.Comment, thatOldRow.Comment)`; the empty-registry sentinel → 409 as above.
   - Keep the existing try/catch around the fetch (a failed pre-read must not block the update) and keep the diff/audit behavior identical afterwards.
7. Do **not** add merging to `insert`/`delete`/`upsert` in this task. INSERT into an absent technicians row has no stored PII to preserve, and the technician client path is switched to `update` in Task 2.

**Edge cases / failure modes**
- Incoming or stored value is a non-array JSON (legacy shapes) → passthrough, never throw.
- Duplicate ids in incoming → first occurrence wins; do not crash.
- A technician entry whose id exists only as `Technician_ID` → matched through the normalized key.
- `data.value` may be non-string (array) if a caller sends a raw array → handle both shapes (the helper already does).
- A `SYS_TECHNICIANS` row with a plain-text Comment (corrupt legacy) → redactor returns it unchanged (parse failure path).
- Multiple appconfigs rows matched by the guard query → use the first row with `key === 'technicians'`.

**Verification**
- `TZ=Asia/Bangkok npx vitest run functions/api/d1/query-security.test.js functions/api/d1/query.test.js functions/api/d1/query-mutation-redaction.test.js`
- Full gate at the end of the task (or at branch end if batching): `npm run lint && TZ=Asia/Bangkok npm test && npm run build`.

**Acceptance checklist**
- [ ] A non-admin technicians update/insert through the API can no longer remove stored PII of retained technicians.
- [ ] A non-admin empty-array write against a non-empty stored registry is rejected with 409 (admin clear still works).
- [ ] Deleted technicians stay deleted (no resurrection).
- [ ] Non-admin workorders reads of `SYS_TECHNICIANS` contain no PII; admin and non-SYS rows are byte-identical to today.
- [ ] All existing `query-security` / `query-mutation-redaction` / `query-select-guard` tests pass unchanged.

---

### Task 2: Client technician write path — strict read, versioned write, notification-sync error reporting

**Findings:** B1 (client half), B9, B19, B22. **Effort:** M.

**Files**
- Modify: `src/modules/systemConfig/systemConfigRepository.js`, `src/modules/systemConfig/index.js`
- Modify: `src/api/entities.js` (`TechnicianAPI`)
- Modify: `src/utils/technicianSync.js`
- Modify: `src/features/workorders/workOrderTechSync.js`
- Modify: `src/features/workorders/workOrderTechHandlers.js`
- Tests: `src/modules/systemConfig/systemConfigRepository.test.js`, `src/utils/technicianSync.test.js`, `src/features/workorders/workOrderTechSync.test.js` (extend each)

**Bug Contract**
- **C1 (B9):** the registry read fails (`getSystemConfig` would throw with `SYSTEM_CONFIG_CLOUD_ERROR`) on a cache-less device while the user creates/updates/deletes a technician or runs the LINE/Telegram→registry sync.
- **P1:** the write aborts with a typed error (`TECH_REGISTRY_UNAVAILABLE`), no `saveAll`/upsert happens, no success toast is shown, and no local cache is overwritten with the failed list.
- **C2 (B19):** two admins mutate the registry concurrently (create/create, or create/update).
- **P2:** each write is compare-and-set on the `appconfigs` row `updated_at`; the loser retries once against a freshly read snapshot and both mutations survive; a persistent conflict surfaces `TECH_REGISTRY_CONFLICT` and writes nothing.
- **C3 (B1 client):** a non-admin edits/deletes one technician; the array it read lacks PII.
- **P3:** the write still lands (the server merge of Task 1 restores PII); the client never needs admin rights for this flow and never clears PII itself.
- **C4 (B22):** a non-admin's registry save succeeds but the `line_settings`/`telegram_settings` mirror is rejected (403/5xx).
- **P4:** `syncTechToNotifications` returns `{ ok, errors }`; the caller shows a warning toast naming the failed channel; the local copy of that channel's config is **not** overwritten; the technician save itself is still reported successful.
- **Preserved:** `TechnicianAPI.list()` (read paths in RepairPage, spare-needle modals, RepairRequests, `loadTechData`) keeps its current lenient behavior, including the offline localStorage fallback and `DEFAULT_TECHS` for a first-time empty registry. `saveSystemConfig`/`getSystemConfig` behavior for every non-technician key is unchanged. `syncNotificationTechsToRegistry` return shape (`updatedCount`, `createdCount`, `createdNames`, `list`) is unchanged on success. `WorkOrders` technician CRUD toasts/locks are unchanged on success.

**Exact RED tests**

1. `src/modules/systemConfig/systemConfigRepository.test.js`
   - `it('returns the row version alongside the value when withMeta is requested', ...)` — appconfigs `maybeSingle` resolves `{ data:{ value:'[{...}]', updated_at:'U1' }, error:null }` → `getSystemConfig('technicians', { withMeta:true, localCacheKey:'txops_tbl_technicians' })` resolves `{ value:[...], updatedAt:'U1' }`. Plain calls still return the bare value.
   - `it('rejects a stale versioned technicians write instead of overwriting the row', ...)` — spy `db.from('appconfigs')` builder; `update(...).eq('id','cfg-1').eq('updated_at','U1').select()` resolves `{ data: [], error: null }` → `saveSystemConfigVersioned('technicians', [...], { expectedUpdatedAt:'U1', legacyWorkOrderId:'SYS_TECHNICIANS', localCacheKey:'txops_tbl_technicians' })` rejects `{ code:'TECH_REGISTRY_CONFLICT' }`, and neither the legacy `workorders` update nor `localStorage.setItem('txops_tbl_technicians', …)` ran.
   - `it('writes the versioned value, the legacy mirror, and the local cache only on success', ...)` — update resolves the updated row; assert the appconfigs payload contains `value` + a fresh `updated_at`, the legacy `Comment` equals the serialized list, and the cache equals the list.
2. `src/utils/technicianSync.test.js`
   - Add `listStrict`-compatible mocks: extend the existing `vi.mock('../api/entities')` object with `list: vi.fn()` (already) — the sync will call `TechnicianAPI.list({ strict:true, withMeta:true })`, and the mock must be able to return `{ value:[...], updatedAt:'U1' }`. Add `it('aborts without saving when the registry cannot be read', ...)`: `TechnicianAPI.list.mockRejectedValueOnce(Object.assign(new Error('read failed'), { code:'TECH_REGISTRY_UNAVAILABLE' }))` → `expect(syncNotificationTechsToRegistry([{ name:'ช่างA', user_id:'U1' }], 'LINE')).rejects.toMatchObject({ code:'TECH_REGISTRY_UNAVAILABLE' })` and `saveAll` not called.
   - Add `it('retries once against a fresh registry version on a CAS conflict', ...)`: first `saveAll` rejects `{ code:'TECH_REGISTRY_CONFLICT' }`, second resolves; assert `saveAll` called twice and the second call got `{ expectedUpdatedAt: <newer version> }`.
3. `src/features/workorders/workOrderTechSync.test.js`
   - Rewrite `it('survives db failures without throwing', ...)` to `expect(syncTechToNotifications([])).resolves.toMatchObject({ ok:false })` (it must still not throw).
   - Add `it('reports the rejected channel instead of pretending the roster synced', ...)`: first `upsert` (line_settings) rejects with `{ message:'forbidden' }`/403 shape, second resolves → result `{ ok:false, errors:[{ channel:'LINE', message:/forbidden/ }] }`, and `localStorage.getItem('line_settings')` is unchanged/absent while `telegram_settings` local copy is written.

**Implementation steps**

1. `systemConfigRepository.js`
   - `getSystemConfig(configKey, options)`: accept `withMeta = false`. Change the appconfigs select to `select('value, updated_at')`. Build the result `{ value: parsed, updatedAt: data.updated_at ?? null, source:'appconfigs' }`; legacy fallback `{ value: parsed, updatedAt: null, source:'legacy' }`; default `{ value: defaultValue, updatedAt: null, source:'default' }`; cache fallback `{ value: cached, updatedAt: null, source:'cache' }`. Return `result.value` unless `withMeta` (then the whole result). Cache writes stay as today.
   - Add `saveSystemConfigVersioned(configKey, value, options = {})`:
     - `const { legacyWorkOrderId, localCacheKey, expectedUpdatedAt = null } = options`.
     - Strictly read the target row: `db.from('appconfigs').select('id, value, updated_at').eq('key', configKey).maybeSingle()`; on `error` or throw → rethrow (never fall through to a blind upsert).
     - If a row exists: `if (hasExpectedVersion && !expectedUpdatedAt && row.updated_at) throw conflict`. Then `db.from('appconfigs').update({ value: serialized, updated_at: new Date().toISOString() }).eq('id', row.id).eq('updated_at', expectedUpdatedAt).select()` (omit the second `.eq` only when `expectedUpdatedAt` is null). Zero rows → `TECH_REGISTRY_CONFLICT` (message: `ทะเบียนช่างถูกแก้ไขโดยผู้ใช้อื่น กรุณาลองใหม่อีกครั้ง`, code set on the error).
     - If no row exists: `db.from('appconfigs').insert({ key, value: serialized, updated_at: stamp })`; a UNIQUE/duplicate error maps to `TECH_REGISTRY_CONFLICT`.
     - Legacy mirror: same shape as `saveSystemConfig` step 3 (`select id … eq('WO_ID', legacyWorkOrderId)`, then `update({ Comment: serialized, updated_at })` or `insert({ MC:'__SYSTEM__', Problem:'__SYS_CONFIG__', WO_ID, Comment: serialized, Status:'COMPLETED' })`). Mirror failures stay `console.warn` (existing semantics).
     - Local cache: `localStorage.setItem(localCacheKey, serialized)` **after** the cloud write succeeds (do not touch other keys' behavior).
   - Export both from `src/modules/systemConfig/index.js`.
2. `src/api/entities.js` — `TechnicianAPI`:
   - `list: async (options = {}) => getSystemConfig('technicians', { legacyWorkOrderId:'SYS_TECHNICIANS', localCacheKey:'txops_tbl_technicians', defaultValue: DEFAULT_TECHS, throwOnCloudError: Boolean(options.strict), withMeta: Boolean(options.withMeta) })`, wrapped so a thrown `SYSTEM_CONFIG_CLOUD_ERROR` is re-thrown as `Object.assign(new Error('ไม่สามารถอ่านทะเบียนช่างได้'), { code:'TECH_REGISTRY_UNAVAILABLE', cause })`.
   - `saveAll: async (techsList, options = {}) => saveSystemConfigVersioned('technicians', Array.isArray(techsList) ? techsList : [], { legacyWorkOrderId:'SYS_TECHNICIANS', localCacheKey:'txops_tbl_technicians', expectedUpdatedAt: options.expectedUpdatedAt ?? null })`.
   - Internal `readRegistrySnapshot()` → `const snap = await TechnicianAPI.list({ strict:true, withMeta:true }); const items = Array.isArray(snap) ? snap : (Array.isArray(snap?.value) ? snap.value : []); const updatedAt = Array.isArray(snap) ? undefined : (snap?.updatedAt ?? null);` (the array branch keeps the existing contract-test spies working).
   - Internal `mutateRegistry(mutate)` → up to 2 attempts: snapshot, `next = mutate(items)`, `saveAll(next, { expectedUpdatedAt: updatedAt })`, return `{ list: next, result: mutateResult }`; retry only when `err.code === 'TECH_REGISTRY_CONFLICT'` and `attempt === 0`.
   - `create`: compute the next `TECH-###` **inside** the mutation (from the snapshot list) and return the created item. `update`: map by `id || Technician_ID`, keep `{ ...t, ...item, id }` exactly as today. `delete`: filter as today. All three go through `mutateRegistry`.
3. `src/utils/technicianSync.js`
   - Read once at the top of the (now wrapped) attempt: `TechnicianAPI.list({ strict:true, withMeta:true })`; do **not** swallow a read failure into `[]` — let `TECH_REGISTRY_UNAVAILABLE` propagate. Normalize the snapshot exactly like `readRegistrySnapshot`.
   - Pass `{ expectedUpdatedAt: updatedAt }` to `saveAll`. Wrap the build+save in a 2-attempt loop that retries only on `TECH_REGISTRY_CONFLICT` (recompute from the freshly read list). Keep the existing local-cache write after a successful save and the return shape.
4. `src/features/workorders/workOrderTechSync.js`
   - Return `{ ok, errors }` where `errors` entries are `{ channel:'LINE'|'TELEGRAM', message }`. Sources of error: read error (`!lineErr` is false), upsert error, and thrown exceptions (catch → `{ ok:false, errors:[{ channel:'ALL', message }] }`).
   - Write `localStorage.setItem('line_settings'|'telegram_settings', …)` and the technician cache **only** when the corresponding write succeeded. Keep the function non-throwing.
5. `src/features/workorders/workOrderTechHandlers.js`
   - In `saveTech` and `deleteTech`, capture the result: `const syncRes = await syncTechToNotifications(nextList)`; `if (syncRes && syncRes.ok === false) toast.warning('ซิงค์รายชื่อแจ้งเตือนไม่สำเร็จ', <channel list + first message>)`. Keep the existing success toasts and ordering; `syncTechToNotifications` still runs after the success toast (unchanged sequence).

**Edge cases / failure modes**
- `withMeta` snapshot returns `updatedAt: null` while the row exists (legacy row without `updated_at`) → the versioned save performs the unguarded update branch, matching `persistScheduleItems`' documented legacy behavior.
- Read succeeds but the key is absent (first-time install) → snapshot `{ value: DEFAULT_TECHS, updatedAt: null }`; the save inserts the row; if a concurrent insert wins, retry once.
- `list({strict:true})` also throws when the legacy read failed but appconfigs succeeded (`cloudError` is sticky) — acceptable fail-closed; do not change `getSystemConfig`'s strict semantics.
- `deleteTech` removing the last technician as a non-admin: the server rejects that write with 409 (`EMPTY_REGISTRY_WRITE` guard, Task 1 step 2). The handler turns it into the existing `ไม่สามารถบันทึกข้อมูลช่าง…` error toast. Admin-only clear remains possible. Verify with the reviewer that this trade-off is acceptable; the alternative (per-row endpoint) is out of scope.
- `syncTechToNotifications` is fire-and-forget in old call sites? It is awaited in both handlers; do not make it reject.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/modules/systemConfig/systemConfigRepository.test.js src/utils/technicianSync.test.js src/features/workorders/workOrderTechSync.test.js src/features/workorders/workOrderTechHandlers.test.js src/contracts/sharedContracts.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] A failed registry read aborts create/update/delete and the LINE/Telegram sync with a typed error and a user-visible failure (no success toast).
- [ ] Every registry mutation is CAS-guarded; a concurrent mutation retries once and both survive.
- [ ] Non-admin saves still succeed and rely on the server merge (no client-side PII handling).
- [ ] A 403 on the notification mirror produces a warning and no local copy overwrite.
- [ ] Read paths (`TechnicianAPI.list()` with no options) behave exactly as before.

---

### Task 3: One-stop approve — live read, CAS, finished guard

**Finding:** A1. **Effort:** M.

**Files**
- Modify: `src/features/repairflow/RepairPage.jsx` (`StepApprove`, `if (isSelectedBusy)` block, rollback, realtime hook; import `isFinishedStatusValue` from `../../modules/repair` — it is not imported today)
- Modify: `src/modules/repair/repairLifecycle.js` (`approveRepairRequest` gains optional `expectedStatus`)
- Tests: `src/features/repairflow/stepApproveInterruption.test.jsx` (extend + **replace** the absolute-write assertions), `src/modules/repair/repairLifecycle.test.js` (extend)

**Bug Contract**
- **C:** a supervisor has the approve page open while the busy technician's source work order (`busyJob`) or source repair request changes on another device (daily log added, technician removed, WO completed/cancelled, repair completed).
- **P:** approving only ever pulls the technician from the **live** source; the release is CAS-guarded with the live `updated_at`; a live source that is finished, deleted, or no longer includes that technician aborts the approval with the existing Thai error banner and writes nothing; a failed approval rolls back from the live pre-release row through its own new version; the target repair request is approved only while it is still `PENDING`.
- **Preserved:** the free-technician standard flow (no reads, no CAS), the LINE interruption notification, the auto `WAITING_TECH` transition, the repair-source `WAITING_TECH`/`resume` computation, all existing toasts/messages, `skipNotification` semantics, and the double-click lock (`approveLockRef`).

**Exact RED tests** (`src/features/repairflow/stepApproveInterruption.test.jsx`)

First extend the `WorkOrderAPI` mock with `get: vi.fn(async () => ({ ...listJob, updated_at:'L1' }))` and `updateCas: vi.fn(async (id, job) => ({ ...job, updated_at:'L2' }))`.

1. `it('approves against the live source work order with its version instead of the list snapshot', ...)`
   - Click the busy-technician card, then the orange approve button.
   - Assert `WorkOrderAPI.update` **not** called; `WorkOrderAPI.get` called with `'job-101'`; `WorkOrderAPI.updateCas` called with `('job-101', expect.objectContaining({ Status:'WAITING_TECH', Technicians:'' }), { expectedUpdatedAt:'L1' })`; keep the existing assertions on `Interruption_Logs[0]` (`is_active`, `status:'PENDING_ACCEPT'`, `pulled_techs:['ช่างทดสอบ']`), the LINE dispatch, and `onUpdated`.
   - Replace the current `{ skipNotification: true }` expectation with `expect.objectContaining({ skipNotification: true, expectedStatus: 'PENDING' })`.
2. `it('aborts the interruption when the live source was completed by another device', ...)`
   - `WorkOrderAPI.get` resolves `{ ...listJob, Status:'COMPLETED', updated_at:'L9' }`.
   - Assert `updateCas` not called, `approveRepairRequest` not called, and the rendered error banner matches `/ปิดงานไปแล้ว|ตรวจสอบข้อมูลล่าสุด/`.
3. `it('aborts the interruption when the live source no longer lists that technician', ...)`
   - `get` resolves `{ ...listJob, Technicians:'ช่างคนอื่น', updated_at:'L1' }` → same "nothing written" assertions.
4. `it('rolls back the live pre-release row through the release version when approval fails', ...)`
   - `approveRepairRequest.mockRejectedValueOnce(new Error('DB write error'))`; `updateCas` first call resolves `{ ...payload, updated_at:'L2' }`.
   - Assert `updateCas` called twice; the 2nd call is `('job-101', expect.objectContaining({ Status:'IN_PROGRESS', Technicians:'ช่างทดสอบ', Interruption_Logs: [] }), { expectedUpdatedAt:'L2' })`; error banner shows `DB write error`.
5. `src/modules/repair/repairLifecycle.test.js`: `it('approveRepairRequest refuses to approve a request that is no longer PENDING when expectedStatus is given', ...)` — 0-row update result → rejects `{ code:'RECORD_CONFLICT' }`; without `expectedStatus` the old behavior (`ไม่พบข้อมูล…`) is unchanged (assert the existing test still passes).
6. In the H5 repair-source test, add the third argument expectation `expect.objectContaining({ expectedUpdatedAt: expect.any(String) })` (the source repair's `updated_at`; mock it explicitly as `'R1'` and assert `'R1'`).

**Implementation steps**

1. `repairLifecycle.approveRepairRequest(id, approvalPayload, options)`: accept `expectedStatus = options.expectedStatus || null`; inside `runWithSchemaRetry`, add `.eq('status', expectedStatus)` when set (chain before `.select()`); when `!updatedData` and `expectedStatus` → throw `Object.assign(new Error('ใบแจ้งซ่อมนี้ถูกดำเนินการโดยผู้ใช้อื่นแล้ว'), { code:'RECORD_CONFLICT' })`.
2. `RepairPage.jsx` — inside `if (busyJob)`:
   - Compute `const targetBusyId = busyJob.id || busyJob._id || busyJob.Job_ID` **before** the read.
   - `const liveRes = await readLiveBusyJob(targetBusyId)` implemented inline with `WorkOrderAPI.get`; treat a thrown error or a null result as "cannot verify" → `setError('ไม่สามารถตรวจสอบสถานะล่าสุดของใบสั่งงานต้นทางได้ กรุณาลองใหม่')` and `return`.
   - Guards on the live row: `isFinishedStatusValue(live.Status || live.status)` or `isDeletedRecord(live)` → `setError('งานต้นทางถูกปิดงานไปแล้ว กรุณาตรวจสอบข้อมูลล่าสุด')`, `return`. `!parseJobTechnicians(live).includes(tech.trim())` → `setError('ช่างคนนี้ถูกย้ายออกจากงานต้นทางแล้ว กรุณาตรวจสอบข้อมูลล่าสุด')`, `return`.
   - Rebuild the release patch from `live` instead of `busyJob`: `currentLogs = getJobInterruptions(live)`, `originalTechs = parseJobTechnicians(live)`, `remainingTechs = deductTechnicians(...)`, `nextBusyStatus = resolveAutoWaitingStatus({ currentStatus: live.Status || live.status || 'IN_PROGRESS', technicians: remainingTechs })`, `nextBusyHistory = appendStatusHistoryEntry(parseStatusHistory(live), ...)`, `updatedBusyJob = { ...live, ... }` (same keys as today: `Status`, `StatusHistory`, `Technicians`, `Tech` when present, `Interruption_Logs`).
   - Save: `if (typeof WorkOrderAPI.updateCas === 'function' && live.updated_at) saved = await WorkOrderAPI.updateCas(targetBusyId, updatedBusyJob, { expectedUpdatedAt: live.updated_at })` else the existing `update`/`save` fallback (keeps local-only deployments working, consistent with accepted risk A4). On `RECORD_CONFLICT` → `setError('งานต้นทางถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')`, `return` (no approval).
   - Set `interruptedWoRollback = { targetBusyId, prevBusyJob: live, releasedVersion: saved?.updated_at }` **after** the successful save.
   - Pass `{ skipNotification: Boolean(busyJob && interruptionLineSent), expectedStatus: 'PENDING' }` to `approveRepairRequest`; clamp `skipNotification` to the same expression as today.
3. `if (busyRepair)` branch: add `{ expectedUpdatedAt: busyRepair.updated_at }` as the 3rd argument of `updateRepairRequest` (keep the payload `updated_at: pullIso`). On `RECORD_CONFLICT` → `setError(...)`, `return` before approving.
4. Rollback in `catch`: if `interruptedWoRollback?.prevBusyJob`, restore it with `updateCas(targetBusyId, prevBusyJob, { expectedUpdatedAt: interruptedWoRollback.releasedVersion })` when both are available, else the current absolute `update`/`save` (keep the `console.warn`). Do not attempt a rollback when the release itself never landed.
5. Add `'workorders'` to the `useRealtimeTables([...])` list so an open approve page refreshes when the source WO changes.

**Edge cases / failure modes**
- `WorkOrderAPI.get` unavailable (tests/mocks/offline) → abort with the "cannot verify" message; do **not** silently fall back to the snapshot (that is exactly the bug). Local-only deployments without `get` therefore cannot use one-stop interruption; note this in the commit body.
- Live row has no `updated_at` → absolute `update` fallback only if `updateCas` is unavailable; otherwise `updateCas` with `allowUnguarded: true` is *not* used (fail closed with the verify message).
- `targetBusyId` missing → same abort path.
- The busy repair path must not approve when the source repair patch conflicts; the target approval must not run.
- Do not change `deductTechnicians`, `resolveAutoWaitingStatus`, or `parseJobTechnicians`.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/repairflow/stepApproveInterruption.test.jsx src/modules/repair/repairLifecycle.test.js src/features/repairflow/stepReport.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] No absolute `WorkOrderAPI.update` call remains on the successful one-stop path.
- [ ] A completed/deleted/changed source aborts before any write and shows the Thai banner.
- [ ] Rollback targets the live pre-release row and its post-release version.
- [ ] Target approval carries `expectedStatus:'PENDING'`; free-tech flow unchanged.

---

### Task 4: PM `saveSchedule` — versioned queue, honest failure, all call sites

**Finding:** A2. **Effort:** M.

**Files**
- Modify: `src/components/pm/monthlyScheduleSync.js` (shared queue, `saveScheduleItems`, success-only local write)
- Modify: `src/components/pm/PMMonthlyScheduleView.jsx` (`saveSchedule`, `syncWithWorkOrders`, auto-heal, all call sites)
- Tests: `src/components/pm/monthlyScheduleSync.test.js` (extend), `src/components/pm/PMMonthlyScheduleView.test.jsx` (mock completion only)

**Bug Contract**
- **C1:** two devices edit the same month's schedule and save, or a device saves while another device's sync wrote the month first.
- **P1:** the UI save runs inside the per-config-key queue, reads a snapshot with its `updated_at`, writes with `expectedUpdatedAt`, retries **once** on `PM_SCHEDULE_CONFLICT` by re-applying the caller's mutation to the freshly loaded items, and never overwrites the other device's items silently beyond the caller's intended mutation.
- **C2:** the cloud write fails (5xx/401/offline) or the snapshot read fails twice.
- **P2:** no success toast, no state update, no localStorage write; a Thai error/conflict toast is shown (unless `silent`), and the month is re-loaded so the user sees the current server state.
- **Preserved:** the manual add/edit, actual-execution save, delete-item, delete-month, auto-generate dialogs' payload contents and success toasts; the `canEdit`/`canAdd`/`canDelete` guards; the background WO sync behavior and its `textileops_pm_schedule_updated` event; `persistScheduleItems`' conflict/version semantics and its existing callers (`syncPMWorkOrderToMonthlySchedule`, `removePMWorkOrderFromMonthlySchedule`).

**Exact RED tests** (`src/components/pm/monthlyScheduleSync.test.js`)

1. `it('retries a UI schedule save once against the freshly loaded month', ...)`
   - Mock `AppConfigAPI.list` to return the row with `updated_at:'U1'` on the first call and `[...otherDeviceItems] , updated_at:'U2'` on the second; `updateCas` rejects `{ code:'PM_SCHEDULE_CONFLICT' }` once then resolves.
   - Call `saveScheduleItems({ configKey:'pm_monthly_schedule_2026-11', mutate: (items) => [...items, { id:'local-1' }] })`.
   - Assert two `updateCas` calls with `expectedUpdatedAt:'U1'` then `'U2'`, and the second payload contains both the other device's item and `local-1`.
2. `it('does not report success or touch localStorage when the cloud save fails', ...)`
   - `localStorage.setItem(key, JSON.stringify([{ id:'old' }]))`; `list` resolves `updated_at:'U1'`; `updateCas` rejects `new Error('network down')` (twice).
   - `await expect(saveScheduleItems(...)).rejects.toThrow('network down')`; assert the localStorage value is still `[{ id:'old' }]`.
3. `it('fails closed when the month version cannot be read', ...)` — `list` rejects both attempts → rejects `{ code:'PM_SCHEDULE_CONFLICT' }`, `updateCas` not called, localStorage unchanged.
4. `src/components/pm/PMMonthlyScheduleView.test.jsx`: add `updateCas: vi.fn().mockResolvedValue({ ok: true })` to the existing `vi.mock('../../api/entities')` `AppConfigAPI` object (mock completion; the view now uses the versioned path). `it('shows no success toast when the schedule save is rejected', ...)` — `updateCas` rejects once, `create` rejects too (or list returns a row) → after clicking save in the manual-add modal, assert `toast`/screen does **not** show `/บันทึก.*สำเร็จ|เพิ่ม.*สำเร็จ/` and the localStorage month was not extended with the new machine.

**Implementation steps**

1. `monthlyScheduleSync.js`
   - Export a module-level `export const scheduleSyncQueue = createKeyedTaskQueue()`.
   - Move the localStorage write in `persistScheduleItems` to **after** the appconfigs create/update succeeds (keep the try/catch and keep throwing on failure). Do not change the CAS/snapshot logic.
   - Add:
     ```js
     export async function saveScheduleItems({ configKey, mutate, attempts = 2 }) {
       const apply = typeof mutate === 'function' ? mutate : () => mutate
       return scheduleSyncQueue(configKey, async () => {
         for (let attempt = 0; attempt < attempts; attempt += 1) {
           const { items, updatedAt, readFailed } = await loadScheduleSnapshot(configKey)
           const nextItems = apply(items, { attempt })
           if (readFailed) {
             if (attempt < attempts - 1) continue
             throw createScheduleConflictError()
           }
           await persistScheduleItems(configKey, nextItems, { expectedUpdatedAt: updatedAt })
           dispatchScheduleUpdated(configKey, null, null, nextItems)
           return nextItems
         }
         throw createScheduleConflictError()
       })
     }
     ```
     (`dispatchScheduleUpdated` accepts `targetYear/targetMonth`; passing `null` keeps the detail key/items contract used by the view listener.)
2. `PMMonthlyScheduleView.jsx`
   - Import `scheduleSyncQueue, saveScheduleItems`; delete the local `const scheduleSyncQueue = createKeyedTaskQueue()` and use the imported queue in `runMonthlyScheduleTargets`.
   - Rewrite `saveSchedule(mutate, targetConfigKey = configKey, customSuccessMsg = null, silent = false, { allowDelete = false } = {})`:
     - Guard: `if (allowDelete ? !canDelete : (!canEdit && !canAdd)) return false`.
     - `setSavingSchedule(true)` / `finally setSavingSchedule(false)` (per guardrail 8).
     - `const savedItems = await saveScheduleItems({ configKey: targetConfigKey, mutate })`.
     - Only then: `setAllSchedules(prev => ({ ...prev, [targetConfigKey]: savedItems }))` and the existing success toast (`customSuccessMsg` else `!silent`), and `return true`.
     - `catch`: `if (!silent) toast.error('บันทึกไม่สำเร็จ', isConflict ? err.message : (err?.message || 'ไม่สามารถบันทึกแผน PM ได้'))`; `if (isConflict) loadMonthSchedule(targetConfigKey)`; `return false`.
     - Deps: `[configKey, canEdit, canAdd, canDelete, loadMonthSchedule]`.
   - Convert call sites to mutation form and close dialogs only on success:
     - `syncWithWorkOrders`: `const ok = await saveSchedule((live) => syncWorkOrdersToMonthlyPlan(live, wos, effectiveMachines, selectedYear, selectedMonth), configKey, null, !showToast); if (ok && showToast) toast.success('ซิงค์ใบสั่งงาน PM สำเร็จ', ...)`. Keep the `else if (hasChanges)` state-only branch for users without edit rights.
     - `handleExplicitSaveSchedule`: `await saveSchedule(() => currentItems, ...)` — the explicit save is a snapshot save; pass the array to keep semantics: `await saveSchedule(currentItems, ...)`.
     - Delete-month: `await saveSchedule(() => [], configKey, {...}, false, { allowDelete:true })`; close the modal only when it returns `true`.
     - `handleConfirmGenerate`: make it async; `const ok = await saveSchedule(() => newSchedule)`; only on `ok` show `สร้างแผน PM สำเร็จ` and close the modal.
     - `handleSaveActual`: `const ok = await saveSchedule((live) => live.map(item => item.id === selectedItem.id ? {...item, ...form fields} : item)); if (ok) setUpdateModalOpen(false)`.
     - `handleAddEdit` (add/edit item): same — mutation over live items (map by `editItemForm.id`, else append `newItem`), close modal on success.
     - `handleDeleteItem`: `await saveSchedule((live) => live.filter(i => i.id !== id), configKey, {...}, false, { allowDelete:true })`.
   - Auto-heal effect: replace the absolute write with `scheduleSyncQueue(configKey, async () => { const { items, updatedAt, readFailed } = await loadScheduleSnapshot(configKey); if (readFailed) return; const healed = items.map(i => resolveItemMachine(i, effectiveMachines)); if (JSON.stringify(healed) === JSON.stringify(items)) return; await persistScheduleItems(configKey, healed, { expectedUpdatedAt: updatedAt }); setAllSchedules(prev => ({...prev, [configKey]: healed })); })` with `.catch(() => {})` (background, silent).
3. Keep the `savingSchedule` flag and any `syncingWO` flag behavior identical; do not change `loadMonthSchedule`.

**Edge cases / failure modes**
- `mutate` array form (explicit save, generate) is a deliberate full-month replacement; the retry re-writes the same array against the newer version — documented last-writer-wins for those two actions.
- `mutate` returning `undefined`/non-array → throw a clear error before persisting (guard the shape).
- The queue must not be re-entered from inside a queued task (deadlock). `saveScheduleItems` is only called from event handlers and effects, never from `runMonthlyScheduleTargets`.
- A month with no row yet: snapshot `updatedAt:null` → `persistScheduleItems` inserts; a concurrent insert → conflict → retry once.
- Users without edit rights: no write, only the state-only sync branch (unchanged).
- `silent` (background) saves must not toast but must still not mutate state on failure.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/components/pm/monthlyScheduleSync.test.js src/components/pm/PMMonthlyScheduleView.test.jsx src/components/pm/monthlyScheduleProgress.test.jsx src/features/pm/auditFixBatch3.regression.test.jsx src/features/pm/recurringFixBatchB.regression.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] Every UI schedule write is version-guarded; a conflict retries once with the caller's mutation re-applied.
- [ ] Cloud failure → no success toast, no state change, no localStorage write.
- [ ] All seven call sites route through the same helper; modal/dialog closing happens only on success.
- [ ] Auto-heal no longer writes absolute.

---

### Task 5: Edit modal — merge live status/history/`_wo_meta` when the user did not edit status

**Finding:** B3. **Effort:** M.

**Files**
- Modify: `src/features/workorders/workOrderEdit.js` (`saveEditJob`, new pure helper next to `mergeLiveAppendOnlyCollections`)
- Test: `src/features/workorders/workOrderEdit.test.js` (extend)

**Bug Contract**
- **C:** the edit modal was opened on an `IN_PROGRESS` work order; another device completes it (status `COMPLETED`, completion stamps, `_wo_meta.completed_by`/durations, history entry) while the modal stays open; the user saves a non-status edit (comment/tech/date).
- **P:** the save keeps the live `Status`, the live `StatusHistory` (plus any snapshot entries the live row lacks), the live completion stamps and `_wo_meta` fields; the interruption/daily-log merge keeps working; the user's comment/technician/date edits still win; if the user did change the status selector (including an auto `IN_PROGRESS`↔`WAITING_TECH` flip caused by editing technicians), the payload's status/history win exactly as today.
- **Preserved:** the completion path (edit-as-COMPLETED closes interruptions from the live log list and recomputes durations), the reopen path (`REOPEN_CLEAR_FIELDS`), repair-linked JSON comments, transfer release/rollback, CAS with `expectedUpdatedAt`, and all existing toasts.

**Exact RED tests** (`src/features/workorders/workOrderEdit.test.js`, inside `describe('workOrderEdit CAS save paths')`)

1. `it('saveEditJob: keeps the live completed status and completion meta when the user did not edit status', ...)`
   - `editJob` = `{ id:'wo-edit-status', Job_ID:'JOB-EDIT-STATUS', Status:'IN_PROGRESS', _prevStatus:'IN_PROGRESS', Comment:'ซ่อมมอเตอร์', Technicians:'ช่างA', updated_at:'STALE' }`.
   - `liveJob` = the same row plus `updated_at:'U1'`, `Status:'COMPLETED'`, `CompletedBy:'admin'`, `WorkingDurationText:'2 วัน'`, `WorkingHoursDecimal:12`, `GrossDurationHours:13`, `LostDurationHours:1`, `EndDate:'2026-12-11'`, `EndTime:'17:00:00'`, `EndTimestamp:'2026-12-11T10:00:00.000Z'`, `DateEnd:'2026-12-11T10:00:00.000Z'`, `StatusHistory:[{status:'IN_PROGRESS',start_at:'S1',end_at:'S2'},{status:'COMPLETED',start_at:'S2',end_at:'S2'}]`.
   - `workOrderApi = { get: vi.fn().mockResolvedValue(liveJob) }`.
   - Assert the single `saveJob` payload: `Status:'COMPLETED'`, `CompletedBy:'admin'`, `WorkingDurationText:'2 วัน'`, `WorkingHoursDecimal:12`, `LostDurationHours:1`, `EndTimestamp`/`EndDate` from live, `StatusHistory` last entry `status:'COMPLETED'`, `Comment:'ซ่อมมอเตอร์'` (user's text), and `saveJob` options `{ expectedUpdatedAt:'U1' }`; `toast.success` called.
2. `it('saveEditJob: a user status change still wins over the live status', ...)` — same setup but `editJob.Status:'WAITING_PARTS'` (and `_prevStatus:'IN_PROGRESS'`) → payload `Status:'WAITING_PARTS'` and its history last entry is `WAITING_PARTS`.
3. `it('saveEditJob: a JSON-meta repair comment carries the live status history after a non-status edit', ...)`
   - `editJob._rawRepairCommentMeta = { request_no:'RR-1', status_history:[{status:'IN_PROGRESS',start_at:'S1',end_at:null}] }`, `Comment:'รายละเอียดเดิม'`; live Comment = `JSON.stringify({ request_no:'RR-1', status_history:[{status:'IN_PROGRESS',start_at:'S1',end_at:'S2'},{status:'COMPLETED',start_at:'S2',end_at:'S2'}], _wo_meta:{completed_by:'admin'} })`, live `Status:'COMPLETED'`.
   - Assert `JSON.parse(saved.Comment).status_history` last entry is `COMPLETED` (not `IN_PROGRESS`) and `saved.Status === 'COMPLETED'`.
4. `it('mergeLiveStatusFields: is a no-op when the status was edited or the snapshot has no _prevStatus', ...)` — direct unit test of the new helper: `_prevStatus` missing → returns the payload object values unchanged (status/history untouched); `payload.Status !== snapshot._prevStatus` → unchanged.

**Implementation steps**

1. Add `const COMPLETION_SNAPSHOT_KEYS = ['CompletedBy','WorkingDurationText','WorkingHoursDecimal','Duration','GrossDurationHours','GrossDurationText','OffShiftDurationHours','OffShiftDurationText','SundayDurationHours','SundayDurationText','LostDurationHours','LostDurationText','EndDate','EndTime','EndTimestamp','DateEnd','CancellationReason']`.
2. Add `function mergeStatusHistory(liveHistory, payloadHistory)`: start from the live array (cloned), append payload entries whose signature (`entry.id` if present, else `${canonical status}|${start_at}`) is absent; return the merged array.
3. Add and export `mergeLiveStatusFields(payload, snapshotJob, liveJob)`:
   - `if (!payload || !liveJob) return payload`.
   - `const statusEdited = snapshotJob?._prevStatus === undefined || payload.Status !== snapshotJob._prevStatus`; if `statusEdited` → `return payload`.
   - `const merged = { ...payload }`; `merged.Status = liveJob.Status`; `merged.StatusHistory = mergeStatusHistory(liveJob.StatusHistory, payload.StatusHistory)`.
   - For each key in `COMPLETION_SNAPSHOT_KEYS`: `if (payload[key] === snapshotJob?.[key] && liveJob[key] !== undefined) merged[key] = liveJob[key]` (a user-edited value differs from the snapshot and wins; note `undefined !== ''`, so a field the snapshot did not have is *not* overridden — that is intentional and keeps the existing reopen path).
   - If `typeof merged.Comment === 'string'` and it parses to a plain object (`trim().startsWith('{')`): rewrite `status_history` to `merged.StatusHistory` only when the object already has a `status_history` key; leave every other meta field untouched.
4. In `saveEditJob`, apply the merge **last**, immediately before `saveJob`: after the `payload = mergeLiveAppendOnlyCollections(payload, editJob, liveJob)` line and after the `isCompleted` live-log block (so the live status wins over the completion branch when the user did not edit status, while the completion branch still runs for a user-driven completion).
5. Do not touch `buildEditJobPayload`, `buildWoMetaFromItem`, or `workOrderModalOpeners.buildEditModalState`.

**Edge cases / failure modes**
- Live row missing (`readLiveSourceJobResult` returned the snapshot, `liveVersion` undefined) → `mergeLiveStatusFields(payload, editJob, editJob)` is a no-op; the legacy absolute path is unchanged.
- Live `StatusHistory` is a JSON string (raw decode edge) → normalize with `parseStatusHistory(liveJob.StatusHistory)` before merging.
- Live status is `CANCELLED` → the live `CancellationReason` is copied (it is in the key list) and `buildWoMetaFromItem` keeps `cancellation_reason`.
- `Comment` is plain text with `<!--STATUS_HIST:` tags (decode strips them) → the encoded history comes from `payload.StatusHistory`, which the merge already replaced with the live history.
- Do not copy `Technicians` from live: the edit's technician selection is a user decision (transfers are planned from `editJob`).

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderEdit.test.js src/features/workorders/workOrderBatchB.regression.test.js src/features/workorders/workOrderModalOpeners.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] A concurrent completion survives a non-status edit (status, stamps, meta, history).
- [ ] An explicit status change (including a technician-driven auto-flip) still wins.
- [ ] Repair-linked JSON comments carry the merged history.
- [ ] No change to the completion/reopen/transfer paths.

---

## Execution notes

**Order:** 1 → 2 (hard dependency: Task 2's versioned write assumes the server merge exists, otherwise a CAS retry could still wipe PII) → 5 → 3 → 4. Tasks 3 and 4 are independent of 1/2/5 and can be done in any order after Task 2; keep one commit per task regardless of order.

**Commit convention** (`fix(<scope>): <imperative>`, one commit per task, no `push`):
1. `fix(d1): merge technician PII on non-admin writes and redact the SYS_TECHNICIANS row`
2. `fix(technicians): strict reads, versioned registry writes, and honest notification sync`
3. `fix(workorders): keep the live status and completion meta in a non-status edit`
4. `fix(repairflow): approve from the live source with a CAS and a finished guard`
5. `fix(pm): version the monthly schedule save and never report a failed write as success`

**Per-task review focus**
- T1: is the merge applied to exactly the two write shapes and to no other table; can a non-admin still delete (but not resurrect) a technician; is admin output byte-identical; does the realtime broadcast (viewer-sanitized) stay redacted.
- T2: every mutation goes through one code path; a failed read can never reach `saveAll`; the retry uses the version from the *same* read as the list; no local cache write before cloud success; `list()` (no options) untouched; `syncTechToNotifications` never throws.
- T3: no write before all live guards pass; rollback uses the post-release version and the pre-release live row; the target approval carries `expectedStatus`; the free-tech path is untouched.
- T4: the queue is shared (one key → one queue); the retry re-applies the mutation over a *fresh* snapshot; failure path touches neither state nor localStorage; every call site awaits and closes dialogs only on success.
- T5: the merge runs only when the status was untouched; completion keys are copied only when untouched; a user status change wins; history is not duplicated.

**Final whole-branch review focus**
- Cross-task interactions: Task 2's `saveSystemConfigVersioned` must not be used by non-technician keys; Task 1's merge must not run for admin; Task 4's shared queue must not be nested inside `runMonthlyScheduleTargets`; Task 5's merge must run after Task 3's untouched paths (no interaction, but confirm).
- Grep for leftover absolute writers on the touched paths: `WorkOrderAPI.update(` in `RepairPage.jsx`, `AppConfigAPI.update(` in `PMMonthlyScheduleView.jsx` (only the legacy no-version row path inside `persistScheduleItems` may remain).
- Gate: `npm run lint` → 0 errors; `TZ=Asia/Bangkok npm test` → all pass, no skips; `npm run build` → clean.
- Ask for explicit approval before any `git push`.

**Known test-locks that must be updated intentionally (not weakened)**
- `src/features/repairflow/stepApproveInterruption.test.jsx`: the absolute-`update` expectations in "clicking orange interruption button…" and "rolls back busy WorkOrder…" are replaced by `updateCas(..., { expectedUpdatedAt })` expectations (plus the new live-read/finished-guard tests); the `{ skipNotification: true }` option assertion becomes `expect.objectContaining({ skipNotification: true, expectedStatus: 'PENDING' })`; the H5 repair-source assertion gains the `{ expectedUpdatedAt: 'R1' }` options object. The `WorkOrderAPI` mock gains `get` and `updateCas`.
- `src/features/workorders/workOrderEdit.test.js` "source-release conflict warns and continues": the assertion remains valid (warn-and-continue is unchanged by Task 5) — **do not** change it; if any new merge changes the payload it inspects, update only the payload expectation, never the warn/continue contract.
- `src/components/pm/PMMonthlyScheduleView.test.jsx`: the `AppConfigAPI` mock gains `updateCas` (mock completion).
- `src/utils/technicianSync.test.js`: the mocked `TechnicianAPI` must accept `list({ strict, withMeta })` and `saveAll(list, options)`; assertions on `saveAll.mock.calls[0][0]` stay valid.
- `src/features/workorders/workOrderTechSync.test.js`: "survives db failures without throwing" changes its resolved value from `undefined` to `{ ok:false }` (the no-throw contract stays).

## Risks / trade-offs

- **Task 1 is server code with no local D1 runtime.** The merge is unit-tested plus one `onRequestPost` integration test; the SQL paths are not executed against real D1. Keep the merge purely in the JS layer (before binding) so no raw SQL changes are needed.
- **Non-admin cannot clear PII** (blank = preserve). This is the deliberate cost of keeping the redacted-read round trip. Admins keep full clear semantics.
- **Task 2's strict read makes the technician screen fail closed when the cloud is unreachable.** Delete/create/update show an error instead of queuing locally. That is the B9 requirement; the read-only screens keep their offline behavior.
- **Task 3 removes the offline fallback for one-stop interruption** when `get` is unavailable; the user gets a retry message instead of a possibly destructive write.
- **Task 4 changes `saveSchedule`'s first parameter** from an array to a mutation function (arrays still accepted for whole-month replacement). This is the only way to make the conflict retry merge rather than clobber.
- **Task 5 does not copy `Technicians` or `Comment` from live**; a concurrent comment edit is still last-writer-wins on the text field. That matches the existing contract and is out of scope.

**What NOT to do**
- Do not change `getPOItemApplyKey`/PO apply-key logic (batch 2).
- Do not widen or remove the PII redaction (`TECHNICIAN_SAFE_FIELDS`, `redactPiiAppConfigValue`, `line_contacts`) — only add the workorders branch.
- Do not add DB migrations or new tables (a per-row technicians table is a future option, not this batch).
- Do not retry a CAS blindly on a stale payload in A1/B3 (abort with the conflict message instead).
- Do not touch `workOrderInterruptionHandlers.js`, `workOrderDailyLogHandlers.js`, `purchasing/*`, `NeedleStock.jsx`, or `repairLifecycle` beyond the additive `expectedStatus` option.
- Do not "fix" any item listed in `docs/superpowers/reports/2026-12-12-accepted-risks.md`.
- Do not push, tag, or bump the version.