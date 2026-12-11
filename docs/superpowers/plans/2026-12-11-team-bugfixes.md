# Team Bug-Hunt Fixes (2026-12-11) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the six confirmed findings from the 2026-12-10 team bug-hunt without changing behavior outside each condition: two work-order lost-update races, a swallowed PM write error, a stale derived status, an unguarded blob-only stock write, and a zero-quantity PO coercion.

**Architecture:** (1) Extend `useEntity.save` with an opt-in `updated_at` compare-and-set and have the two work-order handlers re-read the live row, merge the whole-array field, save with CAS, and retry once on conflict. (2) Make the PM sync surface non-conflict write failures instead of reporting success. (3) Stop `preserveStock` from writing the derived `Status`, and take the live status from the database row. (4) Fail closed when a stock write can only reach a blob-only row (table present, migration failed), while keeping the pure blob-deployment path. (5) Preserve an explicit PO quantity of 0.

**Tech Stack:** React/Vite, Vitest, Cloudflare D1 + Supabase fallback (`dbClient`), `createEntityClient.updateCas`, `useEntity` optimistic save.

**Spec:** `docs/superpowers/reports/2026-12-10-team-bug-hunt.md` (findings 1–6).

## Global Constraints

- Full gate before any push: `npm run lint` (0 errors), `npm test` (100%), `npm run build` (clean).
- RED→GREEN per finding: write the failing test first, watch it fail for the stated reason, then fix.
- Never weaken, skip, or delete an existing passing test.
- Preserve behavior outside each bug condition (single-device saves, rows with no `updated_at`, pure blob deployments, non-zero PO quantities).
- Thai user-facing copy; keep the existing `console.warn`/toast style.
- Do not touch `.agents/skills/grill-with-docs/SKILL.md` or `docs/superpowers/plans/2026-12-09-cloudflare-quota-truthfulness.md`.
- Local tests: prefix `TZ=Asia/Bangkok`.

## Review Focus

- Two devices appending a daily log at the same time must both keep their entries; a delete must not drop a concurrently appended entry.
- A manual interruption added while another device starts/stops one must not erase the other's entry.
- A PM sync that fails to write the cloud row must not report success or dispatch the optimistic event.
- A grade-only save must not restore a stale `Status` over a concurrent stock change, and must not touch `Quantity`.
- A stock write that cannot reach any table row must fail closed with a clear message, not silently write an unguarded blob.
- A PO line saved with quantity 0 must still read 0.

---

### Task 1: Opt-in `updated_at` CAS in `useEntity.save`

**Files:**
- Modify: `src/hooks/useEntity.js` (the `save` function, ~`:59-105`)
- Test: `src/hooks/useEntity.test.jsx` (extend)

**Interfaces:**
- Produces: `save(item, { expectedUpdatedAt } = {})` — when `expectedUpdatedAt` is truthy and the item is an update, call `api.updateCas(targetId, item, { expectedUpdatedAt, conflictCode: 'RECORD_CONFLICT' })`; otherwise call `api.update` exactly as today.
- Consumes: `createEntityClient.updateCas` from the prior hardening batch.

- [ ] **Step 1: Write the failing tests**

Add to `src/hooks/useEntity.test.jsx`:

```js
it('uses the compare-and-set update when a row version is supplied', async () => {
  const rows = [{ id: '1', name: 'Machine', updated_at: 'U1' }]
  const api = {
    list: vi.fn().mockResolvedValue(rows),
    update: vi.fn().mockResolvedValue(rows[0]),
    updateCas: vi.fn().mockResolvedValue({ id: '1', name: 'Renamed', updated_at: 'U2' }),
    create: vi.fn(),
    delete: vi.fn(),
  }
  const { result } = renderHook(() => useEntity(api))
  await waitFor(() => expect(result.current.data).toHaveLength(1))

  await act(async () => {
    await result.current.save({ id: '1', name: 'Renamed' }, { expectedUpdatedAt: 'U1' })
  })

  expect(api.updateCas).toHaveBeenCalledWith('1', { id: '1', name: 'Renamed' }, {
    expectedUpdatedAt: 'U1',
    conflictCode: 'RECORD_CONFLICT',
  })
  expect(api.update).not.toHaveBeenCalled()
})

it('reverts the optimistic row and rethrows when the compare-and-set conflicts', async () => {
  const rows = [{ id: '1', name: 'Machine', updated_at: 'U1' }]
  const api = {
    list: vi.fn().mockResolvedValue(rows),
    update: vi.fn(),
    updateCas: vi.fn().mockRejectedValue(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })),
    create: vi.fn(),
    delete: vi.fn(),
  }
  const { result } = renderHook(() => useEntity(api))
  await waitFor(() => expect(result.current.data).toHaveLength(1))

  await expect(
    act(async () => {
      await result.current.save({ id: '1', name: 'Stale edit' }, { expectedUpdatedAt: 'U1' })
    })
  ).rejects.toMatchObject({ code: 'RECORD_CONFLICT' })

  expect(result.current.data).toEqual(rows)
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/hooks/useEntity.test.jsx`
Expected: FAIL — `api.updateCas` is never called.

- [ ] **Step 3: Implement**

Change the `save` signature to `const save = async (item, options = {}) => {`, and in the update branch:

```js
const expectedUpdatedAt = options?.expectedUpdatedAt
res = isUpdate
  ? (expectedUpdatedAt
      ? await api.updateCas(targetId, item, { expectedUpdatedAt, conflictCode: 'RECORD_CONFLICT' })
      : await api.update(targetId, item))
  : await api.create(item)
```

Keep the existing optimistic update and revert-on-error logic unchanged.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/hooks/useEntity.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/hooks/useEntity.js src/hooks/useEntity.test.jsx
git commit -m "feat(workorders): allow an opt-in updated_at compare-and-set on entity saves"
```

---

### Task 2: Daily-log save/delete read the live job and merge

**Files:**
- Create: `src/features/workorders/workOrderLiveSource.js`
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (import the shared helper; keep behavior)
- Modify: `src/features/workorders/workOrderDailyLogHandlers.js` (`saveDailyLog` ~:150-205, `deleteDailyLog` ~:302-400; extract the delete payload builder)
- Modify: `src/features/workorders/WorkOrders.jsx` (both call sites ~:1287 and ~:1314: pass `workOrderApi: WorkOrderAPI`)
- Test: `src/features/workorders/workOrderDailyLogHandlers.test.js` (extend)

**Interfaces:**
- Produces: `readLiveSourceJob({ job, workOrderApi }) → Promise<object>` — resolves the live row by `id`/`_id`/`Job_ID`/`WO_ID`; falls back to `job` when the API is missing or the read fails.
- Produces: `saveDailyLog(..., workOrderApi, ...)` and `deleteDailyLog(..., workOrderApi, ...)` accept the API (optional; absent = snapshot behavior).
- Produces (module-private): `buildDailyLogDeletePayload(currentJob, { logId, user, allowRevertToCompleted })`.
- Consumes: `saveJob(payload, { expectedUpdatedAt })` from Task 1.

- [ ] **Step 1: Write the failing tests**

Add to `workOrderDailyLogHandlers.test.js`:

```js
it('merges a concurrent daily log from the live job instead of overwriting it', async () => {
  const snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: JSON.stringify([{ id: 'L1', timestamp: 't1' }]) }
  const live = {
    id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U2',
    DailyLogs: JSON.stringify([{ id: 'L1', timestamp: 't1' }, { id: 'L2', timestamp: 't2' }]),
  }
  const saveJob = vi.fn().mockResolvedValue({})
  const workOrderApi = { get: vi.fn().mockResolvedValue(live) }

  await saveDailyLog({
    dailyLogJob: snapshot, dailyLogDetails: 'งานวันนี้', dailyLogDate: '2026-12-11',
    dailyLogStatus: 'IN_PROGRESS', dailyLogHours: '', dailyLogTechs: [],
    allJobs: [snapshot], saveJob, setDailyLogSubmitting: vi.fn(), setDailyLogModalOpen: vi.fn(),
    setDailyLogJob: vi.fn(), toast, user: { role: 'admin', username: 'a' }, cylinders: [],
    canEdit: true, workOrderApi,
  })

  const saved = JSON.parse(saveJob.mock.calls[0][0].DailyLogs)
  expect(saved.map((l) => l.id)).toEqual(['L1', 'L2', expect.any(String)])
  expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U2' })
})

it('retries once with the refreshed job when the save conflicts', async () => {
  const snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: '[]' }
  const live1 = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U1', DailyLogs: '[]' }
  const live2 = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U2', DailyLogs: JSON.stringify([{ id: 'L9' }]) }
  const saveJob = vi.fn()
    .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    .mockResolvedValueOnce({})
  const workOrderApi = { get: vi.fn().mockResolvedValueOnce(live1).mockResolvedValueOnce(live2) }

  await saveDailyLog({ /* same props, workOrderApi, saveJob */ })

  expect(workOrderApi.get).toHaveBeenCalledTimes(2)
  expect(saveJob).toHaveBeenCalledTimes(2)
  const retried = JSON.parse(saveJob.mock.calls[1][0].DailyLogs)
  expect(retried.map((l) => l.id)).toContain('L9')
  expect(saveJob.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U2' })
})

it('keeps a concurrently appended log when deleting a different one', async () => {
  const snapshot = { id: 'J1', Status: 'IN_PROGRESS', DailyLogs: JSON.stringify([{ id: 'L1' }]) }
  const live = { id: 'J1', Status: 'IN_PROGRESS', updated_at: 'U2', DailyLogs: JSON.stringify([{ id: 'L1' }, { id: 'L2' }]) }
  const saveJob = vi.fn().mockResolvedValue({})
  const workOrderApi = { get: vi.fn().mockResolvedValue(live) }

  await deleteDailyLog({ dailyLogJob: snapshot, canDelete: true, allJobs: [snapshot], logId: 'L1', saveJob, workOrderApi, /* setters/toast */ })

  const saved = JSON.parse(saveJob.mock.calls[0][0].DailyLogs)
  expect(saved.map((l) => l.id)).toEqual(['L2'])
  expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U2' })
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderDailyLogHandlers.test.js`
Expected: FAIL — `workOrderApi` is ignored; the payload still uses the snapshot (no L2/L9) and no second `saveJob` argument.

- [ ] **Step 3: Implement**

1. Create `workOrderLiveSource.js` with the generalized `readLiveSourceJob({ job, workOrderApi })` (move the existing body from `workOrderInterruptionHandlers.js:109-124`, renaming `interruptionJob` → `job`). Update the three interruption call sites to import it and pass `{ job: interruptionJob, workOrderApi }`.
2. In `saveDailyLog`: add `workOrderApi` to the destructured params. Replace `const currentJob = resolveDailyLogJob(allJobs, dailyLogJob)` with:
   ```js
   const snapshotJob = resolveDailyLogJob(allJobs, dailyLogJob)
   let liveJob = await readLiveSourceJob({ job: snapshotJob, workOrderApi })
   ```
   Wrap the payload build + save in a 2-attempt loop: build with `currentJob: liveJob`; `await saveJob(payload, { expectedUpdatedAt: liveJob.updated_at })`; on `err.code === 'RECORD_CONFLICT'` and attempt 0, re-read and retry; on attempt 1, `toast.warning('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')` and return without throwing. Keep the success side effects (`syncPMWorkOrderToMonthlySchedule`, repair sync, close modal) inside the success branch.
3. In `deleteDailyLog`: add `workOrderApi`; read the live job first; extract the payload assembly into `buildDailyLogDeletePayload(currentJob, { logId, user, allowRevertToCompleted: false })`; run the same 2-attempt conflict loop; keep the success side effects.
4. Pass `workOrderApi: WorkOrderAPI` at both `WorkOrders.jsx` call sites.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderDailyLogHandlers.test.js src/features/workorders/workOrderInterruptionHandlers.test.js`
Expected: PASS (existing interruption tests unchanged).

- [ ] **Step 5: Commit**

```bash
git add src/features/workorders/workOrderLiveSource.js src/features/workorders/workOrderInterruptionHandlers.js src/features/workorders/workOrderDailyLogHandlers.js src/features/workorders/WorkOrders.jsx src/features/workorders/workOrderDailyLogHandlers.test.js
git commit -m "fix(workorders): merge daily logs from the live job and save with a CAS"
```

---

### Task 3: Manual interruption reads the live job and saves with a CAS

**Files:**
- Modify: `src/features/workorders/workOrderInterruptionHandlers.js` (`addManualInterruption` ~:724-790)
- Modify: `src/features/workorders/WorkOrders.jsx` (`handleAddManualInterruption` ~:706-725: pass `workOrderApi: WorkOrderAPI`)
- Test: `src/features/workorders/workOrderInterruptionHandlers.test.js` (extend)

**Interfaces:**
- Consumes: `readLiveSourceJob({ job, workOrderApi })` from Task 2; `saveJob(payload, { expectedUpdatedAt })` from Task 1.
- Produces: `addManualInterruption({ ..., workOrderApi })`.

- [ ] **Step 1: Write the failing tests**

```js
it('merges a concurrent interruption from the live job and saves with a CAS', async () => {
  const snapshot = { id: 'J1', Interruption_Logs: JSON.stringify([{ id: 'I1' }]) }
  const live = { id: 'J1', updated_at: 'U2', Interruption_Logs: JSON.stringify([{ id: 'I1' }, { id: 'I2' }]) }
  const saveJob = vi.fn().mockResolvedValue({})
  const workOrderApi = { get: vi.fn().mockResolvedValue(live) }

  await addManualInterruption({
    interruptionJob: snapshot, canEdit: true, interruptionTaskName: 'ไปขึ้นด้าย',
    interruptionManualMins: 30, interruptionManualNotes: '', selectedTechs: [],
    noTechRemaining: false, saveJob, workOrderApi, /* setters/toast */
  })

  const saved = JSON.parse(saveJob.mock.calls[0][0].Interruption_Logs)
  expect(saved.map((l) => l.id)).toEqual(['I1', 'I2', expect.any(String)])
  expect(saveJob.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U2' })
})

it('retries once with the refreshed job on a conflict', async () => {
  const live1 = { id: 'J1', updated_at: 'U1', Interruption_Logs: '[]' }
  const live2 = { id: 'J1', updated_at: 'U2', Interruption_Logs: JSON.stringify([{ id: 'I9' }]) }
  const saveJob = vi.fn()
    .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
    .mockResolvedValueOnce({})
  const workOrderApi = { get: vi.fn().mockResolvedValueOnce(live1).mockResolvedValueOnce(live2) }
  // ... call with the same required props ...

  expect(saveJob).toHaveBeenCalledTimes(2)
  expect(JSON.parse(saveJob.mock.calls[1][0].Interruption_Logs).map((l) => l.id)).toContain('I9')
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderInterruptionHandlers.test.js`
Expected: FAIL — the snapshot is used and no CAS option is passed.

- [ ] **Step 3: Implement**

Add `workOrderApi` to the params. Replace `const currentLogs = getJobInterruptions(interruptionJob)` with a live read (`readLiveSourceJob`) and a 2-attempt loop that rebuilds `updatedJob` from the attempt's live job, calls `saveJob(updatedJob, { expectedUpdatedAt: liveJob.updated_at })`, and on a second conflict calls `toast.warning('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')` and returns. Keep the success setters/toast.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/features/workorders/workOrderInterruptionHandlers.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/workorders/workOrderInterruptionHandlers.js src/features/workorders/WorkOrders.jsx src/features/workorders/workOrderInterruptionHandlers.test.js
git commit -m "fix(workorders): add manual interruptions on the live job with a CAS"
```

---

### Task 4: PM schedule sync surfaces non-conflict write failures

**Files:**
- Modify: `src/components/pm/monthlyScheduleSync.js:209-213`
- Test: `src/components/pm/monthlyScheduleSync.test.js` (extend)

**Interfaces:**
- Consumes: `persistScheduleItems` (unchanged signature).
- Produces: non-conflict errors propagate to the caller (the conflict code still propagates and still triggers the retry).

- [ ] **Step 1: Write the failing test**

```js
it('rejects instead of reporting success when the cloud write fails for a non-conflict reason', async () => {
  vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([
    { id: 'cfg-1', key: 'pm_monthly_schedule_2026-11', value: '[]', updated_at: 'U1' },
  ])
  vi.spyOn(AppConfigAPI, 'updateCas').mockRejectedValue(new Error('network down'))

  await expect(
    persistScheduleItems('pm_monthly_schedule_2026-11', [{ id: 'nov-a' }], { expectedUpdatedAt: 'U1' })
  ).rejects.toThrow('network down')
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/components/pm/monthlyScheduleSync.test.js -t "non-conflict"`
Expected: FAIL — the promise resolves.

- [ ] **Step 3: Implement**

In the outer `catch`, after the conflict rethrow, `throw e` instead of only `console.warn` (keep the warn).

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/components/pm/monthlyScheduleSync.test.js src/components/pm/PMMonthlyScheduleView.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/pm/monthlyScheduleSync.js src/components/pm/monthlyScheduleSync.test.js
git commit -m "fix(pm): surface non-conflict schedule write failures instead of reporting success"
```

---

### Task 5: Preserve the live `Status` on a grade-only save

**Files:**
- Modify: `src/api/entities.js` (`updateStockCas` preserveStock payload + result merge, ~:1560-1580, ~:1680-1690)
- Test: `src/api/needleStockCas.test.js` (extend)

**Interfaces:**
- Consumes: `updateStockCas` (unchanged signature).
- Produces: in `preserveStock` mode, the payload omits `Status` and the returned row takes `status/Status` from the updated table row when present.

- [ ] **Step 1: Write the failing tests**

```js
it('does not write a stale Status on a grade-only save and reports the live status', async () => {
  mocks.matchedRows = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 200, Status: 'พร้อมใช้งาน' }]

  const updated = await NeedleSetAPI.updateStockCas({
    id: 'NS-1',
    nextQty: null,
    fields: { id: 'NS-1', grade: 'เกรด A', status: 'หมดสต็อก', Status: 'หมดสต็อก' },
  })

  expect(mocks.updateCalls[0].payload).not.toHaveProperty('Status')
  expect(updated.status).toBe('พร้อมใช้งาน')
  expect(updated.Status).toBe('พร้อมใช้งาน')
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/api/needleStockCas.test.js -t "stale Status"`
Expected: FAIL — the payload contains `Status: 'หมดสต็อก'`.

- [ ] **Step 3: Implement**

When `preserveStock`, also `delete payload.Status`. In the result merge for `preserveStock`, take `status/Status` from `updatedRow` when present (same pattern as the live quantity), so the blob mirror and return value reflect the live status.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/api/needleStockCas.test.js src/features/needlestock/StockTransactionModal.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/api/entities.js src/api/needleStockCas.test.js
git commit -m "fix(needle): keep the live status on a grade-only save"
```

---

### Task 6: Fail closed when a stock write can only reach a blob-only row

**Files:**
- Modify: `src/api/entities.js` (`updateStockCas` `missingRow` tail, ~:1615-1690)
- Test: `src/api/needleStockCas.test.js` (extend)

**Interfaces:**
- Produces: when `missingRow` is true, the retry touches nothing, and `rowExistsInTable()` is false, `updateStockCas` throws `Error` with `code = 'NEEDLE_SET_NOT_MIGRATED'` and a Thai message instead of writing the blob mirror. The `schemaFallback` branch (no dedicated table) keeps the absolute `NeedleSetAPI.update` path.
- Note: the successful-migration case (the retry touches the migrated row) still succeeds; only the migration-failed case changes.

- [ ] **Step 1: Write the failing test**

```js
it('fails closed instead of writing an unguarded blob when the row never reaches the table', async () => {
  mocks.matchedRows = []
  mocks.probeRow = null
  mocks.tableRows = []
  mocks.upsertFails = true                    // migration upsert keeps failing
  mocks.systemConfigStore.needle_sets = [{ id: 'NS-BLOB', Set_ID: 'NS-BLOB', quantity: 7 }]

  await expect(
    NeedleSetAPI.updateStockCas({ id: 'NS-BLOB', expectedQty: 7, nextQty: 4, fields: { id: 'NS-BLOB' } })
  ).rejects.toMatchObject({ code: 'NEEDLE_SET_NOT_MIGRATED' })
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/api/needleStockCas.test.js -t "never reaches the table"`
Expected: FAIL — the promise resolves after writing the blob mirror.

- [ ] **Step 3: Implement**

Replace the `else { await mirrorNeedleSetToConfig(...) }` blob fall-through in the `missingRow` path with a `NEEDLE_SET_NOT_MIGRATED` error (Thai message: `ชุดเข็มนี้ยังไม่ถูกย้ายเข้าตารางหลัก กรุณารีเฟรชแล้วลองใหม่`). Leave the `schemaFallback` branch and the successful-retry tail untouched.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/api/needleStockCas.test.js src/api/needleBlobPreservation.regression.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/api/entities.js src/api/needleStockCas.test.js
git commit -m "fix(needle): fail closed when a stock write cannot reach the table"
```

---

### Task 7: Preserve an explicit PO line quantity of 0

**Files:**
- Modify: `src/features/purchasing/purchaseOrderUtils.jsx:92,120`
- Test: create `src/features/purchasing/purchaseOrderQty.test.js`

**Interfaces:**
- Consumes: `parsePOItems(items)` and `calculatePOTotals(items)`.
- Produces: a finite stored quantity (including 0) is preserved; only a missing/NaN quantity defaults to 1.

- [ ] **Step 1: Write the failing test**

```js
import { describe, it, expect } from 'vitest'
import { parsePOItems, calculatePOTotals } from './purchaseOrderUtils.jsx'

describe('PO zero-quantity lines', () => {
  it('keeps an explicit zero quantity through parse and totals', () => {
    const items = parsePOItems([
      { Part_Code: 'SP-001', Qty: 0, UnitPrice: 10 },
      { Part_Code: 'SP-002', Qty: 2, UnitPrice: 10 },
    ])
    expect(items[0].Qty).toBe(0)
    expect(calculatePOTotals(items).totalQty).toBe(2)
    expect(calculatePOTotals(items).totalAmount).toBe(20)
  })
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/features/purchasing/purchaseOrderQty.test.js`
Expected: FAIL — `items[0].Qty` is 1 and totals are inflated.

- [ ] **Step 3: Implement**

Replace both `Number(...) || 1` coercions with a finite check that preserves 0:

```js
const qty = Number(item.Qty)
// ...
Qty: Number.isFinite(qty) ? qty : 1
```

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/features/purchasing/purchaseOrderQty.test.js src/features/purchasing/poReceiveReverseConsumption.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/purchasing/purchaseOrderUtils.jsx src/features/purchasing/purchaseOrderQty.test.js
git commit -m "fix(purchasing): keep an explicit zero PO line quantity"
```

---

### Task 8: Full gate and push decision

- [ ] **Step 1:** `npm run lint` → 0 errors.
- [ ] **Step 2:** `npm test` → all pass, no skips.
- [ ] **Step 3:** `npm run build` → clean.
- [ ] **Step 4:** Report and **ask before `git push`**.

## Review Focus Tests

The Review Focus lines are covered by: Task 2 (daily-log merge/delete), Task 3 (manual interruption), Task 4 (PM failure surfaced), Task 5 (stale status), Task 6 (fail-closed stock), Task 7 (zero qty). The cross-device retry path is tested in Tasks 2 and 3.