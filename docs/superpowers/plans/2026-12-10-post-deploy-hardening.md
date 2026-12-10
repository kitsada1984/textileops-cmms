# Post-Deploy Hardening (re-sweep 2026-12-10) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the remaining re-sweep findings (N1–N3, O1–O5) so a transient read failure, a legacy blob-only row, a first-write race, or a partial-failure rollback can never lose or silently revert data.

**Architecture:** (1) Make config reads able to report a cloud error instead of impersonating an empty value, and gate every legacy-migration marker on a successful read. (2) Treat "could not read the row version" as a conflict, never as permission to write. (3) Resolve a row's full identity (`id` + `Set_ID`/`Log_ID`) before deleting so the blob copy is removed too, and let a blob-only row be edited in the blob instead of reporting it as deleted. (4) Roll back through the same quantity compare-and-set that wrote the value. (5) Do not fail a successful stock write because the offline mirror failed, and do not seed sample data when the server state cannot be read.

**Tech Stack:** React/Vite, Vitest, Cloudflare D1 + Supabase fallback (`dbClient`), `appconfigs` key-value store, Cloudflare Pages Functions (`functions/api/d1/query.js`).

**Spec:** the 2026-12-10 post-deploy bug-hunt report (sections A and B). Prior work: commits `7376f19..81a423f`.

## Global Constraints

- Full gate before every push: `npm run lint` (0 errors), `npm test` (100%), `npm run build` (clean).
- RED→GREEN per finding: write the failing regression test first, watch it fail for the stated reason, then fix.
- Never weaken, skip, or delete an existing passing test. Update a mock only to model real database behaviour.
- Preserve behavior outside each bug condition (normal reads, rows that exist in the table, single-device writes).
- Thai user-facing copy; keep the existing message style and `console.warn` style.
- Do not touch the two pre-existing user files: `.agents/skills/grill-with-docs/SKILL.md`, `docs/superpowers/plans/2026-12-09-cloudflare-quota-truthfulness.md`.
- `TZ=Asia/Bangkok` for local test runs (CI sets it).

## Review Focus

- A failed `appconfigs` read (quota/network) must never be treated as "no legacy data": the migration marker must stay unset and the next successful read must still migrate.
- A PM sync that could not read the row version must conflict and retry, never write over another device's completed progress.
- A needle set/log that exists only in the legacy blob must stay editable, and a deleted one must never come back in either store.
- A rollback after a partial failure (history write fails, request delete fails) must not overwrite a concurrent winner's quantity.
- The first-ever PM sync of a month from two devices must merge, not silently drop the loser; sample data must not appear when the server state cannot be read.

---

### Task 1: Strict config reads and a trustworthy migration marker (N1)

**Files:**
- Modify: `src/modules/systemConfig/systemConfigRepository.js:31-135`
- Modify: `src/api/entities.js` (`mergeLegacyNeedleSets` ~1263, `isLegacyMigrationDone` ~1233, `NeedleHistoryAPI.list` ~1648)
- Test: `src/modules/systemConfig/systemConfigRepository.test.js` (extend)
- Test: `src/api/needleMigrationMarker.test.js` (create)

**Interfaces:**
- Produces: `getSystemConfig(configKey, { throwOnCloudError = false })` — when `throwOnCloudError` is true and any cloud read failed, it throws `Error` with `code = 'SYSTEM_CONFIG_CLOUD_ERROR'` instead of returning cache/default.
- Produces: `isLegacyMigrationDone(kind)` returns `false` when the marker read fails.
- Consumes: nothing from earlier tasks.

- [ ] **Step 1: Write the failing repository tests**

Add to `src/modules/systemConfig/systemConfigRepository.test.js`:

```js
it('throws on a cloud error when throwOnCloudError is requested instead of returning the default', async () => {
  vi.spyOn(supabase, 'from').mockImplementation(() => { throw new Error('Network offline') })
  await expect(
    getSystemConfig('needle_sets', { defaultValue: [], throwOnCloudError: true })
  ).rejects.toMatchObject({ code: 'SYSTEM_CONFIG_CLOUD_ERROR' })
})

it('throws even when a local cache exists, so callers never migrate from stale cache', async () => {
  localStorage.setItem('txops_tbl_needle_sets', JSON.stringify([{ id: 'NS-CACHED' }]))
  vi.spyOn(supabase, 'from').mockImplementation(() => { throw new Error('Network offline') })
  await expect(
    getSystemConfig('needle_sets', {
      localCacheKey: 'txops_tbl_needle_sets',
      defaultValue: [],
      throwOnCloudError: true,
    })
  ).rejects.toMatchObject({ code: 'SYSTEM_CONFIG_CLOUD_ERROR' })
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/modules/systemConfig/systemConfigRepository.test.js`
Expected: both new tests FAIL because the promise resolves with `[]` / the cached array.

- [ ] **Step 3: Implement `throwOnCloudError`**

In `systemConfigRepository.js`, add `throwOnCloudError = false` to the destructured options, and insert this **after the legacy-workorders fallback block and before the local-cache fallback (step 3)**:

```js
if (cloudError && throwOnCloudError) {
  const err = new Error(`ไม่สามารถอ่านค่า config "${configKey}" ได้ (cloud error)`)
  err.code = 'SYSTEM_CONFIG_CLOUD_ERROR'
  throw err
}
```

- [ ] **Step 4: Write the failing marker test**

Create `src/api/needleMigrationMarker.test.js` with its own mocks (do not reuse the preservation file: its `getSystemConfig` mock is shared by every test in that file):

```js
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({ saved: [] }))
vi.mock('./dbClient', () => ({
  db: {
    from: (table) => ({
      select: vi.fn(() => {
        const result = table === 'needle_sets'
          ? { data: [{ id: 'NS-T', Set_ID: 'NS-T', Quantity: 5 }], error: null }
          : { data: null, error: { message: 'D1_ERROR: quota exceeded' } }
        const builder = { eq: () => builder, maybeSingle: async () => result, then: (ok) => Promise.resolve(result).then(ok) }
        return builder
      }),
      upsert: vi.fn(async () => ({ data: [], error: null })),
      insert: vi.fn(async () => ({ data: [], error: null })),
      update: vi.fn(() => ({ eq: vi.fn(async () => ({ data: [], error: null })) })),
      delete: vi.fn(() => ({ eq: vi.fn(async () => ({ data: [], error: null })) })),
    }),
  },
}))
vi.mock('../modules/systemConfig', () => ({
  // Emulates the real repository: on a cloud error it returns the default
  // value, unless the caller asked for strict reads.
  getSystemConfig: vi.fn(async (key, opts) => {
    if (key === 'needle_sets') {
      if (opts?.throwOnCloudError) throw Object.assign(new Error('cloud error'), { code: 'SYSTEM_CONFIG_CLOUD_ERROR' })
      return []
    }
    return undefined
  }),
  saveSystemConfig: vi.fn(async (key) => { mocks.saved.push(key); return true }),
  deleteSystemConfig: vi.fn(async () => true),
}))

import { NeedleSetAPI } from './entities'

describe('legacy migration marker', () => {
  beforeEach(() => { localStorage.clear(); mocks.saved = [] })

  it('does not mark the migration as done when the legacy blob cannot be read', async () => {
    const listed = await NeedleSetAPI.list()

    expect(listed.map((s) => s.id)).toEqual(['NS-T'])
    expect(mocks.saved).not.toContain('needle_sets_legacy_migrated')
  })
})
```

- [ ] **Step 5: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/api/needleMigrationMarker.test.js`
Expected: the new test FAILS because `saved` contains `needle_sets_legacy_migrated`.

- [ ] **Step 6: Implement strict reads in the migration paths**

In `src/api/entities.js`:
- `isLegacyMigrationDone`: pass `throwOnCloudError: true` to `getSystemConfig` (keep the `catch { return false }`).
- `mergeLegacyNeedleSets`: pass `throwOnCloudError: true`; keep `.catch(() => undefined)`; the existing `if (!Array.isArray(blobSets)) return tableRows` now works as designed.
- `NeedleHistoryAPI.list`: pass `throwOnCloudError: true` to the `extraLogs` read and change `.catch(() => [])` to `.catch(() => undefined)`. If `extraLogs` is not an array, return `mergedTableRows.map(normalizeNeedleLog)` **without** writing the marker (early return before the marker write).

- [ ] **Step 7: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/modules/systemConfig/systemConfigRepository.test.js src/api/needleMigrationMarker.test.js src/api/needleBlobPreservation.regression.test.js src/api/needleSetEntities.regression.test.js`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/modules/systemConfig/systemConfigRepository.js src/api/entities.js src/modules/systemConfig/systemConfigRepository.test.js src/api/needleMigrationMarker.test.js
git commit -m "fix(config): fail strict reads instead of treating a cloud error as an empty value"
```

---

### Task 2: PM schedule must conflict when the version could not be read (N2)

**Files:**
- Modify: `src/components/pm/monthlyScheduleSync.js:70-103` (`loadScheduleSnapshot`), `:144-181` (`persistScheduleItems`)
- Modify: `src/components/pm/PMMonthlyScheduleView.jsx:343-362`
- Test: `src/components/pm/monthlyScheduleSync.test.js` (extend)

**Interfaces:**
- Consumes: `persistScheduleItems(configKey, items, { expectedUpdatedAt })` from the prior work.
- Produces: `loadScheduleSnapshot(configKey)` → `{ items: object[], updatedAt: string|null, readFailed: boolean }`.
- Produces: `createScheduleConflictError()` → `Error` with `code = 'PM_SCHEDULE_CONFLICT'`.

- [ ] **Step 1: Write the failing tests**

Add to `src/components/pm/monthlyScheduleSync.test.js`:

```js
it('reports a failed snapshot read instead of pretending the month had no version', async () => {
  vi.spyOn(AppConfigAPI, 'list').mockRejectedValueOnce(new Error('network down'))
  localStorage.setItem('pm_monthly_schedule_2026-11', JSON.stringify([{ id: 'nov-a' }]))

  const snapshot = await loadScheduleSnapshot('pm_monthly_schedule_2026-11')

  expect(snapshot.readFailed).toBe(true)
  expect(snapshot.updatedAt).toBeNull()
  expect(snapshot.items).toEqual([{ id: 'nov-a' }])
})

it('conflicts instead of writing unguarded when the loaded version is unknown', async () => {
  vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([
    { id: 'cfg-1', key: 'pm_monthly_schedule_2026-11', value: '[]', updated_at: 'U2' },
  ])
  const casSpy = vi.spyOn(AppConfigAPI, 'updateCas')
  const updSpy = vi.spyOn(AppConfigAPI, 'update').mockResolvedValue({})

  await expect(
    persistScheduleItems('pm_monthly_schedule_2026-11', [{ id: 'nov-a' }], { expectedUpdatedAt: null })
  ).rejects.toMatchObject({ code: 'PM_SCHEDULE_CONFLICT' })
  expect(casSpy).not.toHaveBeenCalled()
  expect(updSpy).not.toHaveBeenCalled()
})

it('retries the sync once when the first snapshot read fails, then merges the other device item', async () => {
  const otherDevice = [{ id: 'nov-b', mc: 'OTHER', status: 'SCHEDULED' }]
  let listCalls = 0
  vi.spyOn(AppConfigAPI, 'list').mockImplementation(async () => {
    listCalls += 1
    if (listCalls === 1) throw new Error('network down')
    return [{
      id: 'cfg-1',
      key: 'pm_monthly_schedule_2026-11',
      value: JSON.stringify(otherDevice),
      updated_at: `U${listCalls}`,
    }]
  })
  const casSpy = vi.spyOn(AppConfigAPI, 'updateCas').mockResolvedValue({})
  const wo = {
    Job_ID: 'WO-PM-READ-RETRY', JobType: 'PM', MC: 'DA-306M', KI: '66936',
    StartDate: '2026-11-02', EndDate: '2026-11-02', Status: 'COMPLETED',
  }
  vi.spyOn(WorkOrderAPI, 'list').mockResolvedValue([wo])

  await syncPMWorkOrderToMonthlySchedule(wo, [{ NewMC: 'DA-306M', Serial_OLD: '66936', Location: 'GK3', Type: 'D' }])

  expect(casSpy).toHaveBeenCalledTimes(1)
  const written = JSON.parse(casSpy.mock.calls[0][1].value)
  expect(written.map((i) => i.id)).toContain('nov-b')
})
```

Import `loadScheduleSnapshot` and `persistScheduleItems` alongside the existing imports.

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/components/pm/monthlyScheduleSync.test.js`
Expected: FAIL — `readFailed` is `undefined`; persist resolves (unguarded) instead of rejecting; sync rejects with the raw network error.

- [ ] **Step 3: Implement**

In `monthlyScheduleSync.js`:
- Add and export `createScheduleConflictError()` returning `Object.assign(new Error('ตาราง PM รายเดือนถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก กรุณาลองใหม่อีกครั้ง'), { code: 'PM_SCHEDULE_CONFLICT' })`.
- `loadScheduleSnapshot`: set `let readFailed = false`; in the `try` around `AppConfigAPI.list()`, on `catch` set `readFailed = true` (do not swallow silently into no-version). Return `{ items, updatedAt, readFailed }`.
- `persistScheduleItems`: in the existing-row branch, if `hasExpectedVersion && !expectedUpdatedAt && existing.updated_at` → `throw createScheduleConflictError()`; otherwise keep the current CAS/no-version branches.

In `PMMonthlyScheduleView.jsx`:
- Inside the retry loop after the snapshot: `if (snapshot.readFailed) throw createScheduleConflictError()`.
- Import `createScheduleConflictError`.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/components/pm/monthlyScheduleSync.test.js src/components/pm/PMMonthlyScheduleView.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/pm/monthlyScheduleSync.js src/components/pm/PMMonthlyScheduleView.jsx src/components/pm/monthlyScheduleSync.test.js
git commit -m "fix(pm): treat an unreadable schedule version as a conflict, not a licence to write"
```

---

### Task 3: First PM sync of a month must not silently drop the loser (O1)

**Files:**
- Modify: `src/components/pm/monthlyScheduleSync.js:144-181`
- Test: `src/components/pm/monthlyScheduleSync.test.js` (extend)

**Interfaces:**
- Consumes: `createScheduleConflictError()` from Task 2.
- Produces: nothing new.

- [ ] **Step 1: Write the failing test**

```js
it('surfaces a conflict instead of silently dropping the write when another device created the month first', async () => {
  vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([])            // no row yet
  vi.spyOn(AppConfigAPI, 'create').mockRejectedValue(new Error('UNIQUE constraint failed: appconfigs.key'))

  await expect(
    persistScheduleItems('pm_monthly_schedule_2026-11', [{ id: 'nov-a', status: 'COMPLETED' }])
  ).rejects.toMatchObject({ code: 'PM_SCHEDULE_CONFLICT' })
})
```

The retry-and-merge half is already covered by the Task 2 test "retries the sync once ... then merges the other device item" — do not duplicate it.

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/components/pm/monthlyScheduleSync.test.js -t "created the month first"`
Expected: FAIL — `persistScheduleItems` resolves and `updateCas` is never called.

- [ ] **Step 3: Implement**

In `persistScheduleItems`, wrap the no-row `create`:

```js
try {
  await AppConfigAPI.create({ key: configKey, value: jsonStr })
} catch (err) {
  if (/unique|duplicate|constraint/i.test(String(err?.message || err))) throw createScheduleConflictError()
  throw err
}
```

(Keeping the outer `catch` behavior for other errors unchanged.)

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/components/pm/monthlyScheduleSync.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/pm/monthlyScheduleSync.js src/components/pm/monthlyScheduleSync.test.js
git commit -m "fix(pm): surface a first-write conflict so the loser retries and merges"
```

---

### Task 4: Delete by full identity, and edit blob-only rows without a false "deleted" (N3, O2)

**Files:**
- Modify: `src/api/entities.js` (`NeedleSetAPI.delete` ~1543, `NeedleHistoryAPI.deleteManyByIds` ~1808, `updateStockCas` ~1459, new helpers near `removeLegacyRowsFromBlob` ~1297)
- Test: `src/api/needleBlobPreservation.regression.test.js` (extend)
- Test: `src/api/needleStockCas.test.js` (extend)

**Interfaces:**
- Produces (module-private): `loadNeedleSetIdentityKeys(id): Promise<string[]>` and `loadNeedleLogIdentityKeys(id): Promise<string[]>` — probe the table by `id` then `Set_ID`/`Log_ID`; fall back to `[String(id)]`.
- Produces: `updateStockCas({ id, expectedQty, nextQty, fields })` now resolves for a row visible only in the blob (writes the blob mirror) and still throws `ไม่พบชุดเข็ม …` for a row that exists in neither store.
- Consumes: `removeLegacyRowsFromBlob(kind, keys, legacyWorkOrderId)` from the prior work.

- [ ] **Step 1: Write the failing tests**

In `src/api/needleBlobPreservation.regression.test.js`:

```js
it('deleting a legacy row whose table id differs from Set_ID removes the blob copy too', async () => {
  mocks.systemConfigStore.needle_sets_legacy_migrated = true
  mocks.needleRows = [
    { id: 'uuid-1', Set_ID: 'NS-1', Quantity: 5 },
    { id: 'NS-KEEP', Set_ID: 'NS-KEEP', Quantity: 3 },
  ]
  mocks.systemConfigStore.needle_sets = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5 }]

  await NeedleSetAPI.delete('uuid-1')

  expect(mocks.needleRows.map((r) => r.id)).toEqual(['NS-KEEP'])
  expect((mocks.systemConfigStore.needle_sets || []).map((r) => r.id)).toEqual([])
})
```

Mock requirements for this test (update `src/api/needleBlobPreservation.regression.test.js`):
- `from('needle_sets').delete().eq('id', id)` must filter `mocks.needleRows` by `id`/`Set_ID` (model a real delete).
- `from('needle_sets').select('id, Set_ID')` must return a builder with `.eq(column, value).maybeSingle()` that resolves the matching row from `mocks.needleRows` (the identity probe), while `select('*')` keeps returning the table snapshot.

In `src/api/needleStockCas.test.js`:

```js
it('updates a row that exists only in the blob instead of reporting it deleted', async () => {
  mocks.matchedRows = []                 // both CAS branches miss
  mocks.probeRow = null                  // the table has no such row
  mocks.tableRows = []                   // the table read is empty
  mocks.systemConfigStore.needle_sets = [{ id: 'NS-BLOB', Set_ID: 'NS-BLOB', quantity: 7 }]

  const updated = await NeedleSetAPI.updateStockCas({
    id: 'NS-BLOB', expectedQty: 7, nextQty: 4, fields: { id: 'NS-BLOB', grade: 'เกรด A' },
  })

  expect(updated.quantity).toBe(4)
  expect(mocks.systemConfigStore.needle_sets[0].quantity).toBe(4)
})
```

`list()` falls back to `systemConfigStore.needle_sets`; the merge in that path may also call `upsert`, which the file's mock already tolerates.

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/api/needleBlobPreservation.regression.test.js src/api/needleStockCas.test.js`
Expected: resurrection test leaves `NS-1` behind; CAS test rejects with `ไม่พบชุดเข็ม`.

- [ ] **Step 3: Implement**

- Add `loadNeedleSetIdentityKeys(id)` / `loadNeedleLogIdentityKeys(id)`: `db.from(table).select('id, Set_ID')` (logs: `id, Log_ID, Set_ID`) `.eq('id', id).maybeSingle()`; on miss try `.eq('Set_ID', id)` / `.eq('Log_ID', id)`; return `needleSetKeys(row)` / `needleLogKeys(row)` when found, else `[String(id)]`. Swallow probe errors and return the fallback key.
- `NeedleSetAPI.delete`: resolve `removedKeys` **before** the table delete; after `tableDeleted`, call `removeLegacyRowsFromBlob('needle_sets', removedKeys, 'SYS_NEEDLE_SETS')`; filter `updated` with `!needleSetKeys(s).some((k) => removedKeys.includes(k))` (keep the existing id filters too).
- `NeedleHistoryAPI.deleteManyByIds`: resolve the union of `loadNeedleLogIdentityKeys(id)` for every id before deleting; pass the union to `removeLegacyRowsFromBlob`; filter `updated` with the union.
- `updateStockCas` `missingRow` branch: `const visible = (await NeedleSetAPI.list()).find((s) => needleSetKeys(s).includes(targetId))`. If not visible, keep the existing `NeedleSetAPI.update(...)` fallback (throws "not found"). If visible, build the merge as today, `await mirrorNeedleSetToConfig(targetId, merged)`, and `return merged`.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/api/needleBlobPreservation.regression.test.js src/api/needleStockCas.test.js src/api/needleSetEntities.regression.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/api/entities.js src/api/needleBlobPreservation.regression.test.js src/api/needleStockCas.test.js
git commit -m "fix(needle): delete by full identity and keep blob-only rows editable"
```

---

### Task 5: Roll back through the quantity compare-and-set (O3)

**Files:**
- Modify: `src/features/needlestock/StockTransactionModal.jsx:366`
- Modify: `src/features/needlestock/NeedleStock.jsx:276,433`
- Modify: `src/features/needlestock/needleSetModals.jsx:725`
- Test: `src/features/needlestock/StockTransactionModal.test.jsx` (extend)
- Test: `src/features/needlestock/NeedleStock.guards.test.jsx` (extend)

**Interfaces:**
- Consumes: `NeedleSetAPI.updateStockCas({ id, expectedQty, nextQty, fields })` from the prior work (Task 4 keeps it unchanged for rows that exist in the table).
- Produces: rollback calls with `expectedQty` = the value this flow just wrote.

- [ ] **Step 1: Write the failing tests**

In `StockTransactionModal.test.jsx`, replace the rollback test's `NeedleSetAPI.update` spy with an `updateStockCas` spy (the forward write must be the spy too, otherwise it falls back to `update`):

```js
const getSpy = vi.spyOn(NeedleSetAPI, 'getById').mockResolvedValue({ ...sets[0], quantity: 10 })
const casSpy = vi.spyOn(NeedleSetAPI, 'updateStockCas').mockResolvedValue({})
const updSpy = vi.spyOn(NeedleSetAPI, 'update').mockResolvedValue({})
// ... submit IN 5, history create rejects ...
expect(casSpy).toHaveBeenCalledTimes(2)              // forward write + rollback
expect(casSpy.mock.calls[1][0]).toEqual(expect.objectContaining({ expectedQty: 15, nextQty: 10 }))
expect(updSpy).not.toHaveBeenCalled()
```

In `NeedleStock.guards.test.jsx`, keep the existing "refund fails" test but assert no absolute update is used:

```js
expect(NeedleSetAPI.updateStockCas).toHaveBeenCalled()   // the refund attempt itself
expect(NeedleSetAPI.update).not.toHaveBeenCalled()
```

Add one rollback test for the delete-after-refund failure (this is the path that actually rolls back):

```js
it('rolls the refund back through the CAS when the request delete fails', async () => {
  SpareNeedleRequestAPI.getById.mockResolvedValue({ ...mocks.spareReqs[0] })
  const casSpy = vi.spyOn(NeedleSetAPI, 'updateStockCas').mockResolvedValue({})
  SpareNeedleRequestAPI.delete.mockRejectedValueOnce(new Error('delete failed'))

  render(<NeedleStock />)
  await screen.findAllByText('SET-B-01')
  fireEvent.click(screen.getAllByText('ขอเบิกเข็ม')[0])
  await screen.findAllByText('SNR-DEL-1')
  fireEvent.click(screen.getByTitle('ลบใบเบิกและคืนเข็มเข้าคลังสต็อกอัตโนมัติ'))
  fireEvent.click(await screen.findByRole('button', { name: /ยืนยันลบ/ }))

  await waitFor(() => expect(SpareNeedleRequestAPI.delete).toHaveBeenCalled())
  expect(casSpy).toHaveBeenCalledTimes(2)               // refund + rollback
  expect(casSpy.mock.calls[1][0]).toEqual(expect.objectContaining({ expectedQty: 60, nextQty: 50 }))
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/features/needlestock/StockTransactionModal.test.jsx src/features/needlestock/NeedleStock.guards.test.jsx`
Expected: FAIL — `update` is still called for the rollback.

- [ ] **Step 3: Implement**

- `StockTransactionModal`: replace the compensating `NeedleSetAPI.update(targetSetId, latestSet)` with `updateStockCas({ id: targetSetId, expectedQty: nextQty, nextQty: liveQty, fields: latestSet }).catch(() => {})`.
- `NeedleStock` void: rollback `updateStockCas({ id, expectedQty: entry.balanceAfter, nextQty: voidLiveQty, fields: setRecord }).catch(() => {})`.
- `NeedleStock` refund: push `{ id: setTargetId, prev: setRecord, applied: newBal }`; rollback `updateStockCas({ id: rb.id, expectedQty: rb.applied, nextQty: parseInt(rb.prev.quantity, 10) || 0, fields: rb.prev }).catch(() => {})`.
- `needleSetModals`: rollback `updateStockCas({ id: targetSetId, expectedQty: resolvedQty, nextQty: quantityEdited ? liveQty : null, fields: latestSet }).catch(() => {})`.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/features/needlestock`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/needlestock/StockTransactionModal.jsx src/features/needlestock/NeedleStock.jsx src/features/needlestock/needleSetModals.jsx src/features/needlestock/StockTransactionModal.test.jsx src/features/needlestock/NeedleStock.guards.test.jsx
git commit -m "fix(needle): roll back through the same quantity compare-and-set"
```

---

### Task 6: Successful stock write survives a mirror failure; no sample seeding on an unreadable server (O4, O5)

**Files:**
- Modify: `src/api/entities.js:1313-1321` (`mirrorNeedleSetToConfig` call site in `updateStockCas`), `:415-441` (`isCenterCheckInitialized`), `CenterCheckAPI.list` ~444-465
- Test: `src/api/needleStockCas.test.js` (extend)
- Test: `src/api/needleSetEntities.regression.test.js` (extend)

**Interfaces:**
- Consumes: `getSystemConfig(..., { throwOnCloudError: true })` from Task 1.
- Produces: `updateStockCas` resolves with the updated row even when the blob mirror write fails.

- [ ] **Step 1: Write the failing tests**

In `needleStockCas.test.js`:

```js
it('returns the updated row when the offline mirror write fails after the database write', async () => {
  mocks.matchedRows = [{ id: 'NS-1', Set_ID: 'NS-1', Quantity: 5 }]
  const { saveSystemConfig } = await import('../modules/systemConfig')
  saveSystemConfig.mockRejectedValueOnce(new Error('appconfigs write failed'))

  const updated = await NeedleSetAPI.updateStockCas({
    id: 'NS-1', expectedQty: 7, nextQty: 5, fields: { id: 'NS-1', grade: 'เกรด A' },
  })

  expect(updated.quantity).toBe(5)
})
```

In `needleSetEntities.regression.test.js`:

```js
it('does not show sample center checks when the server state cannot be read', async () => {
  mocks.centerCheckRows = []
  const { getSystemConfig } = await import('../modules/systemConfig')
  getSystemConfig.mockRejectedValueOnce(Object.assign(new Error('cloud error'), { code: 'SYSTEM_CONFIG_CLOUD_ERROR' }))
  localStorage.clear()

  const listed = await CenterCheckAPI.list()

  expect(listed).toEqual([])
})
```

- [ ] **Step 2: Run red**

Run: `TZ=Asia/Bangkok npx vitest run src/api/needleStockCas.test.js src/api/needleSetEntities.regression.test.js`
Expected: the CAS test rejects; the CenterCheck test returns 94 samples.

- [ ] **Step 3: Implement**

- `updateStockCas`: wrap `await mirrorNeedleSetToConfig(targetId, resultNorm)` in `try { ... } catch (err) { console.warn('[NeedleSetAPI] Stock saved but the offline mirror failed:', err?.message || err) }`, then `return resultNorm`.
- `isCenterCheckInitialized`: call `getSystemConfig(CENTER_CHECK_INIT_KEY, { defaultValue: false, throwOnCloudError: true })`; on error return `true` (fail closed: unknown server state must not seed samples). Keep the localStorage fallback for a successful `false` read.
- `CenterCheckAPI.list`: read the blob with `throwOnCloudError: true`; on error return `[]`.

- [ ] **Step 4: Run green**

Run: `TZ=Asia/Bangkok npx vitest run src/api/needleStockCas.test.js src/api/needleSetEntities.regression.test.js src/features/pm`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/api/entities.js src/api/needleStockCas.test.js src/api/needleSetEntities.regression.test.js
git commit -m "fix(needle): keep the successful stock write when the mirror fails; fail closed on unreadable center checks"
```

---

### Task 7: Full gate and push decision

- [ ] **Step 1:** `npm run lint` → 0 errors (warnings are pre-existing).
- [ ] **Step 2:** `npm test` → all files pass, no skipped tests.
- [ ] **Step 3:** `npm run build` → clean Vite build.
- [ ] **Step 4:** Report the diff stat and the residual risks below, then **ask the user before `git push`** (push triggers CI → production deploy).

## Residual Risks (explicitly accepted, do not fix in this plan)

- **N4 (delete vs concurrent migration):** the delete now removes every identity key from the blob, but a migration upsert already in flight can still insert the table row afterwards. Fully closing it needs a transactional tombstone; the window is milliseconds and only on legacy deployments. Documented, LOW.
- **O6 (PM dedupe `Serial_OLD`):** unverified until production data is checked; no code change.
- **Compensating mirror writes** (`NeedleSetAPI.update` for non-stock fields) stay absolute; Task 5 covers quantity rollbacks only.
- **Legacy rows without `updated_at`** still use the unguarded PM write (there is nothing to compare); Task 2 only refuses to write when a version exists but could not be read.