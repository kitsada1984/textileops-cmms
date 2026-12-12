# Batch 2 — Stock / Purchasing Correctness Fixes (2026-12-12)

> **For agentic workers:** implement task-by-task (`subagent-driven-development` or inline). Every task is independently reviewable and must end GREEN on its own tests. Steps use `- [ ]` checkboxes.

**Date:** 2026-12-12
**Worktree:** `/home/kitsada/Documents/opencode/GemmaKnitCmms-batch2` (branch `fix/2026-12-12-batch2`)
**HEAD at plan time:** `575b1bf`
**Spec:** `docs/superpowers/reports/2026-12-12-bug-hunt-d.md` (findings B2, B5, B7, B12, B15, B21)
**Fixes are code-only:** no migrations, no new dependencies, no new status values.

## Objective

Close the six stock/purchasing findings in the 2026-12-12 sweep without changing any behavior outside the stated Bug Contracts. Two of them are silent stock corruption (B2 reverses received stock when a PO line is re-keyed; B5 double-refunds a deleted spare-needle request), one is a swallowed rollback (B7 confuses a stock CAS 409 with a PO claim 409), and three are identity/idempotency gaps (B12 receive key is per part+warehouse, B15 void marker is random and written after the stock write, B21 warehouse filter compares raw strings). Fixes must be **narrow**: add a line identity, a claim, or a deterministic marker; keep the ledger schema and the existing apply-key/aggregate model intact.

## Scope

**In scope (6 findings, 6 tasks)**

| Task | Finding | Area |
|---|---|---|
| 1 | B7 | Quick-receive claim 409 vs stock-CAS 409 + partial rollback |
| 2 | B2 | Partially-received PO line re-key / part-identity guard |
| 3 | B12 | Quick-receive selection keyed by PO line id |
| 4 | B5 | Spare-needle request delete claim + idempotent return logs |
| 5 | B15 | Void marker deterministic id + create-before-CAS |
| 6 | B21 | Month-end audit warehouse filter normalization |

**Explicitly out of scope:** every other finding in the report — A1–A6, B1, B3, B4, B6, B8, B9, B10, B11, B13, B14, B16–B20, B22. Do not opportunistically fix them; if a change requires touching one, stop and report. Do not add duplicate-line blocking/validation (B12 is selection-only), do not trim stored warehouse values (B21 is filter-only), do not change the PO apply-key format or the receive/replay key format.

## Context — the bug classes

1. **Aggregate identity used as line identity (B12).** `InventoryAppliedItems` is keyed by `Part_Code::Location_Store` (`getPOItemApplyKey`), so two PO lines of the same part+warehouse share one key. The quick-receive checkbox state uses that key, so selecting one row selects both, and the payload aggregates both. The fix keeps the aggregate key for stock math but gives every line a stable selection id (`item.id`).
2. **Re-keying loses received stock (B2).** When a partially-received line's warehouse (or code) changes, its old apply key no longer matches, so the edit path treats the line as deleted: it reverses the received quantity and removes the applied metadata. The correct behavior is to move the metadata when only the warehouse changes, and to refuse a real part-identity change while applied stock exists.
3. **A 409 is not a 409 (B7).** The PO claim endpoint throws 409 with `claimConflict: true`. The stock CAS endpoint also throws `status: 409` (with `stale: true`). The quick-receive catch treats any 409 as "another user is saving this PO" and returns **before** rolling back the lines that already landed.
4. **No claim before a destructive refund (B5).** Deleting a spare-needle request refunds every in-system set and then deletes the request. Two tabs can both pass the read/ack guard and both refund; the request row is never claimed. RETURN_SPARE log ids are random, so retries cannot recognize an earlier refund.
5. **Check-then-act void marker (B15).** The void flow checks the ledger, then applies `updateStockCas`, then creates a **random-id** void ledger row. Between the CAS and the marker insert, another tab can pass the same check, re-read the new balance, and reverse again. The PK on `needle_history_logs.id` (`migrations/0001_initial_schema.sql:130`) is the natural idempotency guard if the id is deterministic and the marker is created first.
6. **Raw string comparison on a normalized domain (B21).** The month-end audit compares `part.Location_Store` to the `WAREHOUSE_OPTIONS` value with `!==`. Seed rows SP-007 and SP-005 store `'Store '` (trailing space, `migrations/0002_seed_data.sql:502`, `:514`), so they disappear when the user filters by `Store`.

## Global Constraints

- **Preserve existing behavior 100%.** No change to payload shape, field names, toasts, status transitions, or ledger semantics outside the Bug Contract of the task at hand.
- **Bug Contract + RED → GREEN.** Every task starts with a failing test (asserting the correct new behavior), then the minimal fix, then the whole suite.
- **No weakened, skipped, deleted, or `.only` tests.** Test mocks may be *completed* (e.g. adding a spy method to an existing `vi.mock`), never loosened.
- **Dual-key writes both keys** when a record has both (`quantity`/`Quantity`, `status`/`Status`, `Technicians`/`Tech`), per `AGENTS.md` §2.3. The existing `updateStockCas` field spreads already do this; keep them.
- **Per-record locks keyed by the parent record** (`poId`, request id), never by sub-entry (line id/set id), per `AGENTS.md` §2.4. New claims are keyed by the parent request/PO.
- **Live read before any stock write.** Read the PO/request/set immediately before computing deltas or a claim token. Abort on missing rows (`isMissingRowError` for PostgREST `PGRST116`).
- **Local test command must pin the timezone:** `TZ=Asia/Bangkok npx vitest run <files>`.
- **Final gate (all three, after the last edit):** `npm run lint` (0 errors), `npm test` (100% pass), `npm run build` (clean).
- **Worktree policy B:** all work stays in this worktree/branch. **Never `git push` without explicit approval.** One commit per task.
- **No new dependencies. No DB migrations.** Deterministic ids and CAS use existing columns (`updated_at`, PK `id`).
- Reserve the failure code names below verbatim: `PO_APPLIED_PART_CHANGED`, `PO_APPLIED_KEY_AMBIGUOUS`, `PO_APPLIED_QTY_REDUCED`, `SPARE_REQUEST_CLAIM_CONFLICT`.
- Do **not** change `getPOItemApplyKey`, `buildPOReceiveKey`, `buildPOReverseKey`, `parsePOReceiveKey`, `resolvePOReceiveReplay`, or `findStockTxnByReceiveKey` semantics.

---

### Task 1: Distinguish a claim 409 from a stock-CAS 409 and always roll back partial receives

**Finding:** B7. **Effort:** S.

**Files**
- Modify: `src/features/purchasing/Purchasing.jsx` (only the `confirmQuickReceive` catch at ~`:1346-1354`)
- Test: `src/features/purchasing/poReceiveClaim.regression.test.jsx` (extend)

**Bug Contract**
- **C:** a quick receive applies line A's stock successfully, then line B's `SparePartAPI.update`/`updateStockCas` rejects with `{ status: 409, stale: true }` (a stock CAS conflict, **not** a PO claim conflict).
- **P:** the catch rolls back every operation recorded for line A (stock restored to its pre-receive value, ledger marker left for deterministic replay), does not save the PO, releases the receive claim, and shows the stock-conflict error message (`เกิดข้อผิดพลาดในการรับสินค้า` + the CAS message), not the "another user is saving this PO" warning.
- **C2:** the PO claim itself rejects with `{ status: 409, claimConflict: true }`.
- **P2:** unchanged: no stock write, the existing Thai claim warning, `load()` refresh, claim released in `finally`.
- **Preserved:** claim/renew/release ordering, receive replay, all rollback operations, all toasts for non-409 failures, and the edit-modal/cancel paths.

**Exact RED test** (`src/features/purchasing/poReceiveClaim.regression.test.jsx`, `describe('PO receive claim lock')`)

`it('rolls back the first line when a later line hits a stock-CAS 409', ...)`
- Seed `mockState.orders` with one PO `{ id:'po-two', PO_Number:'PO-2026-TWO', Status:'ORDERED', Location_Store:'Store', Items: JSON.stringify([{ id:'line-a', Part_Code:'SP-001', Location_Store:'Store', Qty:4 }, { id:'line-b', Part_Code:'SP-002', Location_Store:'Store', Qty:3 }]) }`.
- Seed `mockState.parts` with `SP-001` (`id:'sp-1'`, Store, `Stock_Qty:10`) and `SP-002` (`id:'sp-2'`, Store, `Stock_Qty:10`).
- Make `SparePartAPI.update` resolve for `sp-1` (`Stock_Qty:14`), reject for `sp-2` (`Stock_Qty:13`) with `Object.assign(new Error('สต็อกถูกแก้ไขโดยผู้ใช้อื่น (ล่าสุด 10) กรุณาตรวจสอบแล้วลองใหม่'), { status: 409, stale: true })`, and resolve for the rollback call to `sp-1` (`Stock_Qty:10`).
- Open quick receive and confirm (default selects both lines).
- Assert:
  - `mockToast.warning` was **not** called with `'ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น'`.
  - `mockToast.error` called with `'เกิดข้อผิดพลาดในการรับสินค้า'` and `expect.stringContaining('สต็อก')`.
  - `SparePartAPI.update` called with `('sp-1', expect.objectContaining({ Stock_Qty: 14 }))` and later with `('sp-1', expect.objectContaining({ Stock_Qty: 10 }))`.
  - `mockState.save` **not** called.
  - `mockState.releaseReceive` called with `'po-two'`.

**Implementation steps (ordered)**
1. In the `confirmQuickReceive` catch, replace `if (e?.claimConflict || e?.status === 409)` with `if (e?.claimConflict === true)`.
2. Add a one-line comment: the stock CAS path throws `status: 409, stale: true` but never `claimConflict`; only the claim endpoint sets `claimConflict = true` (`src/api/entities.js:985-991`).
3. Do not touch `claimPOForWrite`, `releasePOClaim`, `updateSparePartStock`, `updateSparePartStockCas`, or `rollbackInventoryOperations`.

**Edge cases / failure modes**
- The claim endpoint is unavailable (404/405/501) → `claimReceive` returns `{claimed:false, supported:false}`; no 409, so nothing changes.
- A rollback itself fails → existing best-effort behavior (`console.warn` inside `rollbackInventoryOperations`); the stock error toast still shows.
- A 409 from a non-claim, non-stock call (e.g. a mocked `StockTxnAPI.create` with status 409) now takes the rollback path; that is the safe default.
- Do not set `claimConflict` on stock CAS errors in `entities.js` (it is absent today; keep it absent).

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/purchasing/poReceiveClaim.regression.test.jsx src/features/purchasing/poReceiveIdempotency.regression.test.jsx src/features/purchasing/PurchasingView.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] A stock CAS 409 no longer shows the PO-claim warning.
- [ ] The successful line's stock is rolled back and the PO is not saved.
- [ ] A real claim conflict still aborts before any stock write (existing test passes unchanged).
- [ ] The receive claim is released in `finally` on both paths.

---

### Task 2: Re-key a partially-received PO line when its warehouse changes; refuse a real part-identity change

**Finding:** B2. **Effort:** M.

**Files**
- Modify: `src/features/purchasing/purchaseOrderUtils.jsx` (new pure helpers next to `getPOItemApplyKey`/`isPOItemFullyApplied`)
- Modify: `src/features/purchasing/Purchasing.jsx` (the `else` branch of `syncInventoryOnStatusChange`, ~`:997-1047`)
- Test: `src/features/purchasing/poPartialReceiveRekey.regression.test.jsx` (new; integration + helper units)
- Preserved test: `src/features/purchasing/poOldBugs.regression.test.jsx` (`#15` / `OS-2b` unchanged)

**Bug Contract**
- **C1:** a PO line has `applied qty > 0` under key `Part_Code::OldLocation`; the user edits only its `Location_Store` (the `Part_Code` is unchanged, case-insensitively) and saves while the PO status stays non-`RECEIVED`.
- **P1:** no stock movement occurs; the applied metadata for that line moves from the old key to the new key with the same qty; the saved `Note` still contains `InventoryAppliedItems` with the new key; `Status` stays `ORDERED` (or the current non-received status).
- **C2:** the same line's `Part_Code` changes (after `trim().toLowerCase()`) while its allocated applied qty is `> 0`.
- **P2:** the save is refused before any stock write with code `PO_APPLIED_PART_CHANGED` and a Thai message telling the user to receive the line fully or cancel the PO first; no `SparePartAPI.update`/`updateStockCas`, no `StockTxnAPI.create` for that line.
- **C3:** a line is removed, or its quantity is reduced at the **same** location, with applied stock present.
- **P3:** unchanged: the removal reverses the applied stock at the old location; the same-key quantity reduction reverses the excess (existing `#15` behavior).
- **Preserved:** the `nextStatus === 'RECEIVED'` branch (it deliberately receives the full new key and reverses the old key — see Ruling R1), `shouldRollbackPOInventory`, cancel/delete rollback, `buildPOReceiveKey`/replay, and `openEdit`/`buildPurchasePayload`.
- **Preserved:** legacy bare applied keys (e.g. `{"SP-01": 4}`) still map to the single line that owns the code.

**New pure helpers (exact names/shapes)**

```js
// src/features/purchasing/purchaseOrderUtils.jsx
export function isSamePOPartIdentity(a, b) // String(a).trim().toLowerCase() === String(b).trim().toLowerCase()

export function allocatePOAppliedQtyByKey(items = [], appliedQty = 0) {
  // items are the items sharing one applyKey, in line order.
  // Returns [{ item, allocated, remaining }] allocating `appliedQty` greedily in order.
  // allocated = max(0, min(qty, pool)); remaining = max(0, qty - allocated); pool -= allocated.
}

export function resolvePOAppliedKeyReconciliation({
  appliedItems = {}, prevItems = [], prevPo = {}, nextItems = [], nextPo = {},
} = {}) {
  // Returns { blocked: null | { code, prevKey, partCode, appliedQty, message }, rekeys: [...] }
}
```

`resolvePOAppliedKeyReconciliation` algorithm (decision-complete):
1. Group `prevItems` by `getPOItemApplyKey(it, prevPo)` (skip empty keys). For each group, `appliedInfo = getItemAppliedInfo(appliedItems, group[0], prevPo)`; use **`appliedInfo.key` as the group's `prevKey`** (this is the key that actually lives in `InventoryAppliedItems`, e.g. the legacy bare `SP-001`, not necessarily the item-level composite key) and `appliedQty = appliedInfo.qty`; allocate across the group with `allocatePOAppliedQtyByKey(group, appliedQty)`.
2. **Identity guard (per line):** for every prev entry with `allocated > 0` that has a next item with the same `id` (`nextItems.find(n => n.id === item.id)`), if `!isSamePOPartIdentity(item.Part_Code, next.Part_Code)` → return `{ blocked: { code:'PO_APPLIED_PART_CHANGED', ... }, rekeys: [] }` immediately.
3. **Key reconciliation (per prev key group)** where `appliedQty > 0`:
   - Resolve each owner's next item by `id`. If **any** owner has no next item → `continue` (line deleted/mixed: leave it to the existing reverse logic, do not block).
   - Compute each owner's `prevItemKey = getPOItemApplyKey(owner.item, prevPo)` and `nextKey = getPOItemApplyKey(next, nextPo)`. If no owner's item key actually changed (`prevItemKey === nextKey` for every owner) → `continue`. This is critical for legacy bare applied keys: an unchanged line can have applied key `SP-001` but item key `SP-001::Store`; do **not** normalize it on an unrelated edit.
   - If the owners' `nextKey`s are not all identical → blocked `PO_APPLIED_KEY_AMBIGUOUS`.
   - If the single next key equals every owner's `prevItemKey` → `continue`.
   - `groupTotal = sum(toNumber(n.Qty) for every next item with that key)`; if `groupTotal < appliedQty` → blocked `PO_APPLIED_QTY_REDUCED`.
   - Push `{ prevKey, targetKey, appliedQty, partCode: parsePOAppliedKey(prevKey).partCode }`.
4. Return `{ blocked: null, rekeys }`. Block messages (verbatim):
   - `PO_APPLIED_PART_CHANGED`: `'ไม่สามารถเปลี่ยนรหัสอะไหล่ของรายการที่รับของแล้วได้ กรุณารับของให้ครบหรือยกเลิกใบสั่งซื้อก่อน'`
   - `PO_APPLIED_KEY_AMBIGUOUS`: `'ไม่สามารถย้ายคลังของรายการที่รับบางส่วนแล้วได้ เพราะมีหลายรายการแชร์คลังเดิม กรุณาแยกแก้ทีละรายการหลังรับของครบ'`
   - `PO_APPLIED_QTY_REDUCED`: `'ไม่สามารถย้ายคลังพร้อมลดจำนวนต่ำกว่าที่รับแล้วได้ กรุณาปรับจำนวนที่คลังเดิมก่อน'`

**Exact RED tests**

1. `src/features/purchasing/poPartialReceiveRekey.regression.test.jsx` — `it('re-keys the applied entry when only the warehouse changes on a partially received line', ...)`
   - Mock shape copied from `poOldBugs.regression.test.jsx` (PurchaseOrderAPI.get, SparePartAPI list/get/update/create, StockTxnAPI.create, `useEntity`, auth, toast). Add `claimReceive: vi.fn().mockResolvedValue({ claimed:true, supported:true })` and `releaseReceive: vi.fn()`.
   - PO: `{ id:'po-rekey', PO_Number:'PO-REKEY', Status:'ORDERED', Location_Store:'Store', Items: JSON.stringify([{ id:'line-1', Part_Code:'SP-001', Part_Name_EN:'Bearing', Location_Store:'Store', Qty:10, UnitPrice:100 }]), Note: appendPOMetaToNote('', { appliedItems: JSON.stringify({ 'SP-001::Store': 4 }) }) }`.
   - Parts: `{ id:'sp-store', Part_Code:'SP-001', Location_Store:'Store', Stock_Qty:6 }` and `{ id:'sp-gmk3', Part_Code:'SP-001', Location_Store:'GMK3', Stock_Qty:0 }`.
   - Render, click the first `title="แก้ไขใบสั่งซื้อ"`, change the warehouse select (`aria-label="คลังปลายทาง"`, added in this task) to `GMK3`, click `save`.
   - Assert: `SparePartAPI.update` **not** called; `mockState.save` called with `Status:'ORDERED'` and `Note` containing `'"SP-001::GMK3":4'` and not containing `'"SP-001::Store"'`; `toast.success` called.
2. `it('refuses to change the part identity of a line that has applied stock', ...)` — unit-test `resolvePOAppliedKeyReconciliation` with `appliedItems={'SP-001::Store':4}`, `prevItems=[{id:'line-1',Part_Code:'SP-001',Location_Store:'Store',Qty:10}]`, `nextItems=[{id:'line-1',Part_Code:'SP-002',Location_Store:'Store',Qty:10}]` → `blocked.code === 'PO_APPLIED_PART_CHANGED'`, `rekeys` empty.
3. `it('blocks an ambiguous move when duplicate lines share the old key and only one moves', ...)` — two prev lines (same code/location, ids `line-1`/`line-2`), applied 4, `nextItems` keeps `line-2` at Store and moves `line-1` to GMK3 → `blocked.code === 'PO_APPLIED_KEY_AMBIGUOUS'`.
4. `it('blocks a warehouse move that also reduces qty below the applied qty', ...)` — one line applied 10, `nextItems` location GMK3 and `Qty:4` → `blocked.code === 'PO_APPLIED_QTY_REDUCED'`.
5. `it('re-keys a legacy bare applied key when its only line moves warehouse', ...)` — `appliedItems={'SP-001':4}`, prev line Store, next line GMK3 → one rekey `{ prevKey:'SP-001', targetKey:'SP-001::GMK3', appliedQty:4 }`.
6. `it('does not re-key a legacy bare applied key when the line did not change', ...)` — `appliedItems={'SP-001':4}`, prev and next line both Store → `rekeys` empty, `blocked` null (prevents an unrelated edit from rewriting the metadata).
7. Preserved: `poOldBugs.regression.test.jsx` `#15` (qty reduction at the same location) must stay green unchanged.

**Implementation steps (ordered)**
1. Add `isSamePOPartIdentity`, `allocatePOAppliedQtyByKey`, and `resolvePOAppliedKeyReconciliation` to `purchaseOrderUtils.jsx` with doc comments. Reuse `parsePOAppliedKey`, `getPOItemApplyKey`, `getItemAppliedInfo`, `toNumber`.
2. In `Purchasing.jsx` `syncInventoryOnStatusChange`, inside the final `else` branch (the non-`RECEIVED`, non-rollback branch), **before** the `for (const [prevKey, rawPrevQty] of Object.entries(previousAppliedItems))` loop:
   ```js
   const { blocked, rekeys } = resolvePOAppliedKeyReconciliation({
     appliedItems: previousAppliedItems,
     prevItems: parsePOItems(currentRecord || nextForm),
     prevPo: currentRecord || nextForm,
     nextItems: items,
     nextPo: nextForm,
   })
   if (blocked) {
     const err = new Error(blocked.message)
     err.code = blocked.code
     throw err
   }
   const rekeyByPrevKey = new Map(rekeys.map((r) => [r.prevKey, r]))
   ```
3. In the loop, after `let matchedKey = groupedCurrent.has(prevKey) ? prevKey : ''`, add:
   ```js
   const rekey = rekeyByPrevKey.get(prevKey)
   if (!matchedKey && rekey) matchedKey = rekey.targetKey
   ```
   (The existing bare-key fallback stays after this; a rekey takes precedence.)
4. In the same loop, branch before the existing `if (!matchedGroup && prevQty > 0)`:
   ```js
   if (rekey && matchedGroup) {
     delete nextAppliedItems[prevKey]
     nextAppliedItems[matchedKey] = (toNumber(nextAppliedItems[matchedKey]) || 0) + prevQty
     continue // metadata only: no stock movement, no loadParts
   }
   ```
   Do **not** add the re-key branch to the `nextStatus === 'RECEIVED'` path or to `shouldRollbackPOInventory`.
5. Add `aria-label="คลังปลายทาง"` to the `Location_Store` `<select>` in the PO item editor (`Purchasing.jsx:2140-2149`). Attribute only; no visual/behavior change.
6. Do not change `openEdit`, `buildPurchasePayload`, `aggregateItemsByKey`, `resolvePORollbackPlan`, or `rollbackPOAppliedItems`.

**Edge cases / failure modes**
- A line is deleted and re-added with a different id/code: the helper sees the old owner with no next item → `continue`; the existing reverse path runs (explicit deletion). This is unchanged behavior.
- A line moves warehouse **and** qty increases: rekey the applied qty; the remaining qty stays unapplied and can be received later.
- A line moves warehouse and qty decreases below applied: blocked (Ruling R1).
- Legacy items without ids: `parsePOItems` gives stable `item-${idx}` ids; matching by id still works as long as order is stable between the live read and the form (both derive from the same row).
- After a re-key, a later cancel/delete rollback targets the **new** location (the applied key is the only stored location). If the stock is still in the old warehouse, `validatePORollback` aborts loudly (insufficient stock) instead of silently going negative. Documented residual; do not add per-line location metadata.
- A blocked identity change may happen after `ensureMissingSparePartsForPO` created a new spare part; the `submit` catch calls `rollbackInventoryOperations` and deletes it. Do not move the validation earlier (the post-create items can differ from the raw form).

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/purchasing/poPartialReceiveRekey.regression.test.jsx src/features/purchasing/poOldBugs.regression.test.jsx src/features/purchasing/PurchasingPartSync.test.jsx src/features/purchasing/PurchasingView.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] A warehouse-only change on a partially received line saves with the applied entry re-keyed and no stock movement.
- [ ] A part-code change with applied stock is rejected before any stock write.
- [ ] Deleting a line and reducing qty at the same location still reverse as today.
- [ ] Legacy bare applied keys re-key correctly.
- [ ] Ambiguous duplicate moves and qty-reduction-with-move are rejected with a clear Thai message.
- [ ] The `RECEIVED` branch is byte-identical to today.

---

### Task 3: Key quick-receive selection by PO line id (keep the apply key for stock aggregation)

**Finding:** B12. **Effort:** M.

**Files**
- Modify: `src/features/purchasing/purchaseOrderUtils.jsx` (new pure selection helpers; export `aggregatePOItemsByKey`)
- Modify: `src/features/purchasing/Purchasing.jsx` (`openQuickReceive`, `confirmQuickReceive`, the quick-receive modal UI, the `aggregateItemsByKey` local helper)
- Test: `src/features/purchasing/poDuplicateLineReceive.regression.test.jsx` (new)
- Test: `src/features/purchasing/poReceiveSelection.test.js` (new)

**Bug Contract**
- **C1:** a PO has two lines with the same `Part_Code` and `Location_Store`.
- **P1:** the quick-receive table renders two independent checkboxes; selecting row 1 and confirming applies only row 1's remaining qty; the PO stays `ORDERED`; the applied map is `{ "<code>::<store>": <row1 qty> }`.
- **C2:** row 1 was already received (aggregate applied qty equals its qty) and row 2 is still outstanding.
- **P2:** opening quick receive preselects only row 2 (row 1 is disabled/"รับแล้ว"), and confirming adds row 2's remaining qty, sets `Status: 'RECEIVED'`, and leaves the applied map at the sum of both lines.
- **C3:** a line's `Qty` was increased after a partial receipt.
- **P3:** only the outstanding difference is offered/received (`remaining = Qty - allocated`), never the full qty again.
- **Preserved:** the legacy `selectedItemCodes` path (bare codes / apply keys) used by unit tests and the shared contracts; `getPOItemApplyKey`, `buildPOReceiveKey`, replay/idempotency; the `syncInventoryOnStatusChange` path used by the edit modal (`selectedCodes = null`); all UI copy/columns except the added line selection.
- **Preserved:** the applied metadata shape stays `Record<applyKey, qty>` — **no new `InventoryAppliedLines` key, no migration** (Ruling R2).

**New pure helpers (exact names/shapes)**

```js
// src/features/purchasing/purchaseOrderUtils.jsx
export function aggregatePOItemsByKey(items = [], po = {}) // moved verbatim from Purchasing.jsx

export function buildPOReceiveLineEntries(po = {}) {
  // Returns, in item order:
  // { item, index, selectionKey, applyKey, code, qty,
  //   appliedKey, appliedQty, allocatedQty, remainingQty, fullyApplied }
}

export function buildPOReceiveSelectionPlan({ po = {}, selectedLineIds = null } = {}) {
  // selectedLineIds === null/undefined -> select every selectable line (remainingQty > 0)
  // Returns { entries, selectableEntries, selectedEntries,
  //           targets: [{ applyKey, item, code, prevKey, prevQty, targetQty }],
  //           isAllReceived, selectedCount, selectableCount }
}
```

Rules for `buildPOReceiveLineEntries`:
- `items = parsePOItems(po)`, `applied = getPOAppliedItems(po)`.
- `selectionKey = String(item.id || '').trim()`; if that key was already used, append `#${index}` (deterministic duplicate-id guard). Never use the apply key as the selection key.
- Group by `applyKey` (skip empty); for each group, `appliedInfo = getItemAppliedInfo(applied, group[0].item, po)`; allocate with `allocatePOAppliedQtyByKey(group, appliedInfo.qty)` from Task 2.
- `fullyApplied = qty > 0 && remainingQty === 0`; `appliedQty` is the key-level aggregate (for display only).

Rules for `buildPOReceiveSelectionPlan`:
- `selectableEntries = entries.filter(e => e.applyKey && e.remainingQty > 0)`.
- `selectedEntries = Array.isArray(selectedLineIds) ? selectableEntries.filter(e => selectedSet.has(e.selectionKey)) : selectableEntries`.
- Group selected by `applyKey`; for each group `prevQty = group[0].appliedQty`, `targetQty = prevQty + sum(selected.remainingQty)`; include `prevKey = group[0].appliedKey`.
- `isAllReceived = entries.every(e => !e.applyKey || e.remainingQty === 0 || selectedSet.has(e.selectionKey))`. When `selectedLineIds` is `null`, this is `true` when every selectable line is selected.
- Unknown/stale ids are ignored. An empty array yields `targets: []`.

**Exact RED tests**

1. `src/features/purchasing/poReceiveSelection.test.js`
   - `it('allocates the aggregate applied qty across duplicate lines in order', ...)`: two lines qty 5 each, applied `{'SP-001::Store':5}` → line 1 `allocated 5/remaining 0`, line 2 `0/5`.
   - `it('targets only the selected duplicate line', ...)`: same PO, `selectedLineIds:[<line-1 key>]`, no applied → `targets[0] = { applyKey:'SP-001::Store', prevQty:0, targetQty:5 }`, `isAllReceived false`.
   - `it('marks the PO received when the last outstanding duplicate line is selected', ...)`: applied 5, `selectedLineIds:[<line-2 key>]` → `targetQty:10`, `isAllReceived true`.
   - `it('keeps stable selection keys for a legacy PO without item ids', ...)`: `parsePOItems` fallback ids produce two distinct keys.
   - `it('offers only the remaining qty after a line qty increase', ...)`: one line qty 8, applied `{ 'SP-001::Store': 5 }` → `remainingQty 3`, `targetQty 8`.
2. `src/features/purchasing/poDuplicateLineReceive.regression.test.jsx`
   - Mock shape copied from `poReceiveClaim.regression.test.jsx`; add `claimReceive`/`releaseReceive` mocks; make `mockState.save` capture the payload (do not try to mutate the rendered list).
   - PO `{ id:'po-dup', PO_Number:'PO-DUP', Status:'ORDERED', Location_Store:'Store', Items: JSON.stringify([{ id:'line-1', Part_Code:'SP-001', Location_Store:'Store', Qty:5, UnitPrice:10 }, { id:'line-2', Part_Code:'SP-001', Location_Store:'Store', Qty:5, UnitPrice:10 }]) }`; part `sp-1` Store `Stock_Qty:10`.
   - `it('receives only the selected duplicate line', ...)`: open quick receive, click `screen.getByLabelText('เลือกรับรายการที่ 2')` to uncheck it, confirm. Assert `SparePartAPI.update` called with `('sp-1', expect.objectContaining({ Stock_Qty:15 }))`; `mockState.save` called with `Status:'ORDERED'` and `Note` containing `'"SP-001::Store":5'`; toast `'รับสินค้าเข้าสต็อกบางส่วนแล้ว'`.
   - `it('receives the last outstanding duplicate line and marks the PO received', ...)`: seed `Note: appendPOMetaToNote('', { appliedItems: JSON.stringify({ 'SP-001::Store':5 }) })` and `Stock_Qty:15`; open quick receive; assert row 1's checkbox `screen.getByLabelText('เลือกรับรายการที่ 1')` is disabled; confirm; assert `Stock_Qty:20`, `Status:'RECEIVED'`, `Note` contains `'"SP-001::Store":10'`.

**Implementation steps (ordered)**
1. Move the local `aggregateItemsByKey` from `Purchasing.jsx:898-913` to `purchaseOrderUtils.jsx` as `aggregatePOItemsByKey` (same logic/shape) and import it in `Purchasing.jsx`; update the three call sites (selected branch, `RECEIVED` branch, and the `groupedCurrent` in the else branch).
2. Add `buildPOReceiveLineEntries` and `buildPOReceiveSelectionPlan` to `purchaseOrderUtils.jsx`. Use `allocatePOAppliedQtyByKey` from Task 2.
3. Extend `buildQuickReceivePayload({ po, receivedDate, note, selectedItemCodes, selectedLineIds })`:
   - If `Array.isArray(selectedLineIds)` → build the plan; `isAllReceived = plan.isAllReceived`; `isPartial = !isAllReceived && plan.selectedCount > 0`; summary uses `plan.selectedCount` / `plan.entries.filter(e => e.applyKey).length` (this mirrors today's `allCodes.length`, so the note is unchanged for rows without a part code; keep the exact Thai note format `[รับของบางส่วนเมื่อ ${date} (${n}/${total} รายการ)]`).
   - Else keep the current `selectedItemCodes` path byte-for-byte.
4. Extend `syncInventoryOnStatusChange(nextForm, currentRecord, selectedCodes = null, operations = null, options = {})`:
   - If `options.quickReceivePlan` is present, run a plan branch **before** the `Array.isArray(selectedCodes)` branch:
     ```js
     const plan = options.quickReceivePlan
     nextAppliedItems = { ...previousAppliedItems }
     for (const target of plan.targets) {
       const prevEntry = getItemAppliedInfo(previousAppliedItems, target.item, currentRecord || nextForm)
       if (prevEntry.key !== target.applyKey && prevEntry.key in nextAppliedItems) delete nextAppliedItems[prevEntry.key]
       const delta = computeReceiveDelta(target.targetQty, prevEntry.qty)
       if (delta !== 0) {
         await updateSparePartStock(target.code, delta, nextForm, target.item, operations, {
           receiveKey: delta > 0 ? buildReceiveKeyFor(target.applyKey, prevEntry.qty, target.targetQty) : '',
           allowPendingFallback: delta > 0 && toNumber(prevEntry.qty) === 0,
           targetQty: target.targetQty,
         })
       }
       nextAppliedItems[target.applyKey] = target.targetQty
     }
     await loadParts()
     ```
     Keep the existing selected-codes branch for compatibility (no current caller after this task).
5. `Purchasing.jsx` state/UI:
   - Rename `selectedReceiveCodes`/`setSelectedReceiveCodes` → `selectedReceiveLineIds`/`setSelectedReceiveLineIds` everywhere (state at `:140`, `openQuickReceive`, confirm, modal).
   - `openQuickReceive`: `const plan = buildPOReceiveSelectionPlan({ po, selectedLineIds: null }); setSelectedReceiveLineIds(plan.selectableEntries.map(e => e.selectionKey))`.
   - In the modal IIFE, replace the item list derivation with `const { entries, selectableEntries } = buildPOReceiveSelectionPlan({ po: receiveItem, selectedLineIds: null })` (or `buildPOReceiveLineEntries` + counts); render `entries` in item order.
   - Row checkbox: `checked={isSelected}`, `disabled={!entry.applyKey || entry.remainingQty <= 0}`, toggle `entry.selectionKey`; add `aria-label={'เลือกรับรายการที่ ' + (idx + 1)}` to every variant (disabled no-code, already-applied, selectable).
   - Header select-all: compare against `selectableEntries`; set all their keys / clear.
   - Counts/labels: `selectableEntries.length` in place of `unappliedCodes.length`; `selectedReceiveLineIds.length`; selected qty = sum of `remainingQty`.
6. `confirmQuickReceive`: read live PO; `const plan = buildPOReceiveSelectionPlan({ po: livePO, selectedLineIds: selectedReceiveLineIds })`; if `plan.targets.length === 0` → warning (keep the existing `'กรุณาระบุรหัสอะไหล่ (Part Code) ก่อนรับเข้าสต็อก'` when no keyed selectable entries; otherwise `'ไม่พบรายการที่เลือก กรุณาโหลดใหม่แล้วลองอีกครั้ง'`) and return; `formToSync = buildQuickReceivePayload({ po: livePO, receivedDate: receiveDate, note: receiveNote, selectedLineIds: selectedReceiveLineIds })`; `syncedForm = await syncInventoryOnStatusChange(formToSync, livePO, null, rollbackOps, { quickReceivePlan: plan })`; toast count uses `plan.selectedCount` and `items.length`.
7. Do not change the edit-modal `submit` path, `StatusPill`, `isPOItemFullyApplied`, or the applied-map format.

**Edge cases / failure modes**
- Two lines share an apply key but one has `Qty: 0` (data import): allocation gives it 0; it is never selectable.
- Applied qty exceeds the sum of line qty (over-received legacy): every `remainingQty` is 0 → no selectable lines; the modal opens empty. Same as today's fully-applied behavior.
- A selected line is deleted between opening the modal and confirming: its `selectionKey` no longer matches any live entry → ignored; if no targets remain, the warning path runs.
- Synthetic `item-${idx}` ids (legacy `Items` with no ids) are positional: if the live row is reordered between open and confirm, the selection can point to a different line. Legacy single-line rows are unaffected; document, do not add a new id schema.
- The toast/note count uses all items; items without a part code are still counted in the denominator (they cannot be selected, so the PO can still reach `RECEIVED` when every keyed line is done, matching today's `itemKeys` behavior).
- `poReceiveIdempotency` keys must stay identical for single-line/legacy POs (`PO_RECEIVE:po-a1:SP-001::Store:0:4`).

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/purchasing/poDuplicateLineReceive.regression.test.jsx src/features/purchasing/poReceiveSelection.test.js src/features/purchasing/poReceiveIdempotency.regression.test.jsx src/features/purchasing/PurchasingPartSync.test.jsx src/features/purchasing/poOldBugs.regression.test.jsx src/contracts/sharedContracts.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] Two identical lines can be selected independently.
- [ ] Receiving one leaves the PO `ORDERED` and adds only that line's remaining qty.
- [ ] The second line remains selectable and receiving it sets `RECEIVED`.
- [ ] The applied map is still keyed by apply key (no new metadata key).
- [ ] The legacy `selectedItemCodes` path and all existing unit/contract tests are unchanged.

---

### Task 4: Atomically claim a spare-needle request before refunding issued stock on delete

**Finding:** B5. **Effort:** M.

**Files**
- Modify: `src/api/entities.js` (`SpareNeedleRequestAPI.update` accepts `expectedUpdatedAt`, typed conflict code; `getById` gains an optional `withMeta`)
- Modify: `src/utils/needleLedger.js` (`buildSpareReturnLogId`, `findSpareReturnLog`)
- Modify: `src/features/needlestock/NeedleStock.jsx` (`handleConfirmDeleteSpareRequest`)
- Test: `src/features/needlestock/NeedleStock.guards.test.jsx` (extend)
- Test: `src/utils/needleLedger.test.js` (extend)

**Bug Contract**
- **C1:** two tabs/devices delete the same spare-needle request; both read the same row version.
- **P1:** exactly one tab wins the claim (a CAS write on `updated_at`); the loser aborts **before any stock write** with `SPARE_REQUEST_CLAIM_CONFLICT` and a Thai "being deleted by another user" warning. No `updateStockCas`, no RETURN_SPARE log, no request delete from the loser.
- **C2:** a crash/retry after the set refund **and** its RETURN_SPARE log were written but before the request row was deleted.
- **P2:** the retry claims the (still existing) request, sees the deterministic return log `LOG-RETURN-SPARE-<requestId>-<setId>` for that set, skips the refund for that set, and continues to delete the request. Stock is not refunded twice and no duplicate ledger row is created.
- **C3:** the stock CAS succeeds but the RETURN_SPARE log write then fails.
- **P3:** the outer catch restores the set through the same CAS (expected = the balance this flow just applied) and the request is not deleted; no half-refunded state is left behind.
- **Preserved:** the `COMPLETED` + `deleteAckReturned` guard, the grouped-per-set refund order, missing-set warnings, the request-delete-last order, the rollback of earlier sets when a later step fails, and the final success/error toasts (except the new claim warning).
- **Preserved:** `SpareNeedleRequestAPI.update` behavior for existing callers that pass `status`/`expectedStatus`/fields without `expectedUpdatedAt`; `getById`'s default return shape.

**Exact RED tests** (`src/features/needlestock/NeedleStock.guards.test.jsx` — complete the mock with `update: vi.fn()` and `deleteManyByIds: vi.fn()`)

1. `it('claims the spare request with its live version before refunding stock', ...)`
   - `mocks.spareReqs[0].updated_at = 'V1'`; `SpareNeedleRequestAPI.getById.mockResolvedValue({ record:{ ...mocks.spareReqs[0] }, storedUpdatedAt:'V1' })`; `SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], updated_at:'V2' })`.
   - The existing tests leave `getById` returning a plain record; the component's `liveResult?.record ?? liveResult` fallback must keep them working (no `withMeta` shape).
   - Trigger the delete flow (`title="ลบใบเบิกและคืนเข็มเข้าคลังสต็อกอัตโนมัติ"` → `ยืนยันลบ`).
   - Assert `SpareNeedleRequestAPI.update` called with `('req-del-1', expect.objectContaining({ expectedUpdatedAt:'V1' }))`; its invocation order is **before** `NeedleSetAPI.updateStockCas`; `updateStockCas` called with `{ expectedQty:50, nextQty:60 }`; `SpareNeedleRequestAPI.delete` called.
2. `it('aborts without refunding when another tab already claimed the deletion', ...)`
   - `SpareNeedleRequestAPI.update.mockRejectedValueOnce(Object.assign(new Error('ใบเบิกนี้ถูกแก้ไขหรือลบโดยผู้ใช้อื่น'), { code:'SPARE_REQUEST_CLAIM_CONFLICT' }))`.
   - Assert `mocks.toast.warning` called with a string containing `'กำลังถูกลบ'`; `NeedleSetAPI.updateStockCas` **not** called; `NeedleHistoryAPI.create` **not** called; `SpareNeedleRequestAPI.delete` **not** called.
3. `it('writes the deterministic RETURN log after the refund and rolls the refund back when the log write fails', ...)`
   - `NeedleSetAPI.updateStockCas` resolves the first call; `NeedleHistoryAPI.create.mockRejectedValueOnce(new Error('mirror down'))`.
   - Assert the CAS invocation order is **before** `NeedleHistoryAPI.create`; the created payload (attempted) `id === 'LOG-RETURN-SPARE-req-del-1-s2'`; the outer rollback calls `updateStockCas` again with `{ expectedQty:60, nextQty:50 }`; `SpareNeedleRequestAPI.delete` **not** called; `toast.error` called.
4. `it('skips the refund when the deterministic return log already exists', ...)`
   - `mocks.liveLogs = [...initialLogs, { id:'LOG-RETURN-SPARE-req-del-1-s2', actionType:'RETURN_SPARE', requestId:'req-del-1', setId:'s2', quantity:10, qtyChange:'+10', balanceAfter:60 }]`.
   - Confirm the delete; assert `NeedleSetAPI.updateStockCas` **not** called, `NeedleHistoryAPI.create` **not** called for `s2`, `SpareNeedleRequestAPI.delete` called.
5. `src/utils/needleLedger.test.js`: `it('builds a deterministic return log id per request and set', ...)` — `buildSpareReturnLogId({id:'req-1'}, 's2') === 'LOG-RETURN-SPARE-req-1-s2'`; stable across calls. `it('finds an existing return log by id or by request/set', ...)` — matches by deterministic id, matches by `requestId`+`setId`+`RETURN_SPARE`, does not match another request or set.

**Implementation steps (ordered)**
1. `SpareNeedleRequestAPI.update`:
   - Destructure `expectedUpdatedAt` (and `__expectedUpdatedAt` if you want parity with `expectedStatus`) out of `item`; never write it.
   - Add `.eq('updated_at', targetExpectedUpdatedAt)` to the update query when set.
   - When the update returns no row and `targetExpectedUpdatedAt` is set → throw `Object.assign(new Error('ใบเบิกนี้ถูกแก้ไขหรือลบโดยผู้ใช้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง'), { code:'SPARE_REQUEST_CLAIM_CONFLICT' })`.
   - Mirror the check in the sys-config fallback: while mapping, if `r.id === id` and the normalized `r.updated_at` differs from the expected value → throw the same coded error before `saveAll`.
2. `SpareNeedleRequestAPI.getById(id, options = {})`: add an optional `withMeta` mode (default off, so every existing caller is unchanged):
   - Table path: `const stored = data.updated_at ?? null; const record = normalizeSpareNeedleRequest(data); return options.withMeta ? { record, storedUpdatedAt: stored } : record`.
   - Fallback path: resolve the record from the raw fallback row when possible so `storedUpdatedAt` is the stored value (or `null`), not the fabricated normalized timestamp; return the same `{ record, storedUpdatedAt }` shape when `withMeta` is requested.
   - Do not change `list()` or the default `getById` return shape.
3. `src/utils/needleLedger.js`:
   - `export function buildSpareReturnLogId(req = {}, setId = '')` → `LOG-RETURN-SPARE-${req.id || req.request_no}-${setId}` (trim; return '' if either part is missing).
   - `export function findSpareReturnLog(logs = [], req = {}, setId = '')` → find by `id === buildSpareReturnLogId(...)`, else by `actionType === 'RETURN_SPARE' && requestId matches && setId matches`; ignore other actions.
4. `handleConfirmDeleteSpareRequest`:
   - Keep the live read and the `COMPLETED`/`deleteAckReturned` guard. Read with meta:
     ```js
     const liveResult = await fetchLiveReq(initialReq.id, { withMeta: true })
     const liveReq = liveResult?.record ?? liveResult
     const storedUpdatedAt = liveResult?.record ? liveResult.storedUpdatedAt : undefined
     ```
   - Claim immediately after the guard. Resolve the claim token as `const claimVersion = storedUpdatedAt !== undefined ? storedUpdatedAt : req.updated_at`; pass the stored string **verbatim** (never parse/re-format it; PostgREST compares the literal). When `claimVersion` is null/empty (legacy/versionless row), skip the atomic claim with a `console.warn` and keep the existing live-read guard (same protection as today; see R3). Otherwise:
     ```js
     try {
       const claimed = await SpareNeedleRequestAPI.update(req.id, { expectedUpdatedAt: claimVersion })
       if (claimed) req = claimed
     } catch (e) {
       if (e?.code === 'SPARE_REQUEST_CLAIM_CONFLICT') {
         toast.warning('ใบเบิกนี้กำลังถูกลบโดยผู้ใช้อื่น', 'กรุณารอสักครู่แล้วโหลดใหม่ก่อนลองอีกครั้ง')
         setDeleteConfirmModalOpen(false)
         setSelectedDeleteReq(null)
         loadData(true)
         return
       }
       throw e
     }
     ```
   - Fetch live logs once for idempotency (`NeedleHistoryAPI.list()`; on failure fall back to `historyLogs`).
   - Per set group:
     1. `const existingReturn = findSpareReturnLog(liveLogs, req, targetSetId)`. If present → `continue` (do not CAS, do not create, do not count in `returnedCount`). A RETURN_SPARE log is only written **after** a successful refund CAS, so its existence proves the refund landed (see the hard-crash residual below).
     2. Read the set, compute `newBal`/`nextStatus` as today, `await updateStockCas(...)`, and push `{ id, prev: setRecord, applied: newBal }` to `setRollbacks`.
     3. Create the RETURN_SPARE log with `id: buildSpareReturnLogId(req, targetSetId)` (if the builder returns '', keep the existing random id and log a warning). Keep the log **after** the CAS; if this write fails, the outer catch restores the set from `setRollbacks` (existing behavior) and the request is not deleted.
   - Keep the request delete last and the existing outer catch restore/delete logic.
5. Do not add a `DELETING` status or a `deleting_at` column (Ruling R3).
6. Keep `deleteLockRef`/`deleteLoading` in `try/finally` (guardrail 8).

**Edge cases / failure modes**
- A legacy row whose **stored** `updated_at` is NULL has `storedUpdatedAt === null`, so the delete flow skips the atomic claim and uses the existing live-read guard (no dead-end). Schema-migrated rows (D1 default, seed data, app-created rows) always have a version, so the claim applies there.
- Do not use the normalized `req.updated_at` for the claim when `getById({withMeta:true})` reports a null stored version: `normalizeSpareNeedleRequest` fabricates a timestamp on every read, which would never match the DB. The `storedUpdatedAt` meta exists precisely to avoid that. If a production versionless row is reported, a follow-up migration is required (out of scope).
- Request with no in-system issued items: claim, then delete; no logs.
- The delete API's 0-row tolerance is unchanged (out of scope). The claim guarantees the row existed at claim time; a retry after another tab deleted it fails at the live read (`ไม่พบใบเบิกเข็ม`), not at the delete.
- A return log exists for one set but not another: skip the first, refund the second.
- The request delete fails after refunds: existing rollback restores the sets and deletes `createdLogIds`; the claim remains (only `updated_at` bumped), so a retry re-claims.
- **Hard crash between the CAS and the RETURN log write:** no log exists, so a retry can refund that set again. The claim prevents *concurrent* double refunds but cannot close a process-death window between two writes; this is the same window the flow has today. Do not claim otherwise in the commit message.
- **Log write fails after the CAS:** the outer catch restores the set from `setRollbacks` and removes any earlier logs; the request stays. This is the normal error path, not a residual.
- **Rollback + log-delete double failure:** a stale RETURN log can remain after the stock was restored; a later retry would see the log and skip the refund (under-refund). The log delete is best-effort; surface the error so the operator can check the ledger. Rare and strictly better than the old double-refund.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/needlestock/NeedleStock.guards.test.jsx src/features/needlestock/NeedleStockView.test.jsx src/utils/needleLedger.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] Delete claims the request before any stock write; a losing claim aborts.
- [ ] Return logs use deterministic ids per request+set.
- [ ] A retry with an existing return log skips the refund and completes the delete.
- [ ] A log write failure rolls the refund back and leaves the request undeleted.
- [ ] Rollback on request-delete failure still restores stock and removes the created logs.
- [ ] Existing `spare_needle_requests.update` callers and the default `getById` shape are unaffected.

---

### Task 5: Deterministic void marker id and create-before-CAS so a double void cannot reverse twice

**Finding:** B15. **Effort:** S.

**Files**
- Modify: `src/utils/needleLedger.js` (`buildVoidLedgerEntry` marker id)
- Modify: `src/features/needlestock/NeedleStock.jsx` (`handleConfirmVoidLedger`)
- Test: `src/features/needlestock/NeedleStock.guards.test.jsx` (extend)
- Test: `src/utils/needleLedger.test.js` (extend)

**Bug Contract**
- **C:** two tabs/devices void the same manual ledger row at nearly the same time; both read the same set balance and see no existing void marker.
- **P:** at most one tab reverses stock. The marker id is `LOG-VOID-<originalId>`; the marker is created **before** `updateStockCas`; the losing tab's marker insert fails on the PK (or its guard sees the marker) and it aborts before the CAS. Stock is reversed exactly once and exactly one `ยกเลิกรายการ (Void)` row exists.
- **C2:** the marker insert succeeds but the stock CAS loses (another writer moved the set).
- **P2:** the marker is deleted (`NeedleHistoryAPI.deleteManyByIds([markerId])`) and the error is shown; a later retry can void again with the same deterministic id.
- **Preserved:** the pre-check guard (`findVoidEntry`), the live set read, balance clamping (`Math.max(0, ...)`), the Thai messages, local state updates, and `voidLockRef`/`voidSaving`. The old post-CAS "create history, roll back stock if history fails" block is intentionally replaced by "create marker first, delete it if the CAS fails" (this is the fix, not a regression).
- **Preserved:** `buildVoidLedgerEntry`'s entry shape (only `id`/`logId` change); `findVoidEntry` matching by remarks is unchanged.

**Exact RED tests**

1. `src/utils/needleLedger.test.js` — `it('builds a deterministic void marker id from the original log id', ...)`:
   - `const log = { id:'LOG-1', logId:'LOG-1', setId:'NS-9', actionType:'เบิกออก (Stock Out)', qtyChange:'-10' }`; two `buildVoidLedgerEntry({ log, set:{ quantity:50 } })` calls → both `id === 'LOG-VOID-LOG-1'` and `logId === 'LOG-VOID-LOG-1'`.
   - A log with no id keeps the random fallback (assert two calls differ) — legacy-only.
2. `src/features/needlestock/NeedleStock.guards.test.jsx` — `it('creates the void marker before reversing stock', ...)`:
   - Open the ledger, click the void button for `LOG-1`, enter a reason, confirm.
   - Assert `NeedleHistoryAPI.create` invocation order < `NeedleSetAPI.updateStockCas` order; the created payload `id === 'LOG-VOID-LOG-1'`.
3. `it('aborts before the stock CAS when another tab already created the void marker', ...)`:
   - `NeedleHistoryAPI.create.mockImplementationOnce(async () => { mocks.liveLogs = [...mocks.initialLogs, { id:'LOG-VOID-LOG-1', actionType:'ยกเลิกรายการ (Void)', setId:'SET-B-01', remarks:'[อ้างอิง LOG-1]' }]; const e = new Error('UNIQUE constraint failed: needle_history_logs.id'); e.code='SQLITE_CONSTRAINT'; throw e })`.
   - Assert `NeedleSetAPI.updateStockCas` **not** called; `mocks.toast.warning` called with `'รายการนี้ถูกยกเลิกไปแล้ว'`.
4. `it('removes the void marker when the stock CAS loses', ...)`:
   - `NeedleHistoryAPI.create` resolves; `NeedleSetAPI.updateStockCas.mockRejectedValueOnce(Object.assign(new Error('conflict'), { code:'NEEDLE_STOCK_CONFLICT' }))`.
   - Assert `NeedleHistoryAPI.deleteManyByIds` called with `['LOG-VOID-LOG-1']`; `toast.error` called; no local success toast.
5. Preserved: the existing `re-checks live NeedleHistoryAPI.list during void...` test must stay green unchanged.

**Implementation steps (ordered)**
1. `buildVoidLedgerEntry`: compute the marker id and set both `id` and `logId` to it. Keep every other field identical.
   ```js
   const originalId = log.logId || log.Log_ID || log.id || ''
   const markerId = originalId
     ? `LOG-VOID-${originalId}`
     : `LOG-VOID-${stamp}-${Math.floor(Math.random() * 1000)}`
   // ... return { ...existing entry fields..., id: markerId, logId: markerId }
   ```
2. `handleConfirmVoidLedger`:
   - Keep the guard + live list refresh + set read + `entry` build.
   - Create the marker **before** `updateStockCas`:
     ```js
     let markerCreated = false
     try {
       await NeedleHistoryAPI.create(entry)
       markerCreated = true
     } catch (markerErr) {
       const latest = await NeedleHistoryAPI.list().catch(() => null)
       if (latest && findVoidEntry(latest, log.logId || log.id)) {
         setHistoryLogs(latest)
         toast.warning('รายการนี้ถูกยกเลิกไปแล้ว', 'ไม่สามารถยกเลิกซ้ำได้')
         return
       }
       throw markerErr
     }
     ```
   - Then `updateStockCas({ expectedQty: voidLiveQty, nextQty: entry.balanceAfter, fields: {...} })`.
   - Wrap **only the CAS** so that on any CAS failure after `markerCreated`, call `await NeedleHistoryAPI.deleteManyByIds([entry.id]).catch(() => {})` before rethrowing. Do not delete a marker created by another tab (track `markerCreated`). **Never delete the marker after the CAS has succeeded** — a local state/toast error must not leave stock reversed without its ledger row.
   - Remove the old "create history after CAS, roll back stock if history fails" block; stock no longer needs a rollback because the marker is the first write and the CAS is the last stock write.
3. The create catch re-reads the ledger and uses `findVoidEntry` to decide whether the marker exists; the deterministic PK failure is the signal that another tab won. Do not add a duplicate-error regex; the re-read is authoritative.
4. Keep `voidLockRef`/`voidSaving` and the final `loadData(true)`.

**Edge cases / failure modes**
- Marker create succeeds, CAS fails, marker delete fails → the ledger has a void row but stock was not reversed; the next attempt is blocked by the guard. Show an error naming the ledger; the operator must remove the stale marker manually. Rare (requires two DB failures); documented in Ruling R4.
- `NeedleHistoryAPI.create` throws **after** the table insert (e.g. the sys-config mirror write fails, the B8 class): the marker exists but no CAS ran, and the duplicate path treats it as another tab's marker and aborts. This is a pre-existing `NeedleHistoryAPI.create` failure mode (B8 is out of scope); include the marker id in the error/console message so it can be removed manually. Do not try to distinguish "our partial create" from another tab's marker without a schema change.
- The original log has no id (legacy) → random marker; the PK backstop does not apply; the pre-check remains the only guard. All current rows have a PK id.
- A void marker exists from a previous **successful** void → the guard returns first; no create.
- `findVoidEntry` uses remarks, so it still works for old random-id markers.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/features/needlestock/NeedleStock.guards.test.jsx src/utils/needleLedger.test.js src/features/purchasing/recurringFixBatchA.regression.test.jsx`
- Then the full gate.

**Acceptance checklist**
- [ ] Void ids are deterministic (`LOG-VOID-<originalId>`).
- [ ] The marker is created before the stock CAS.
- [ ] A duplicate marker aborts before the CAS.
- [ ] The marker is removed when the CAS loses.
- [ ] Existing void guard tests pass unchanged.

---

### Task 6: Normalize warehouse names in the month-end stock audit filter

**Finding:** B21. **Effort:** S.

**Files**
- Modify: `src/components/inventory/MonthEndStockAuditModal.jsx` (warehouse filter at `:220`)
- Test: `src/components/inventory/MonthEndStockAuditModal.test.jsx` (extend)

**Bug Contract**
- **C:** `parts` contains rows whose `Location_Store` has leading/trailing whitespace (seed: `'Store '` for SP-007/SP-005), and the user selects the matching `WAREHOUSE_OPTIONS` value (`'Store'`).
- **P:** those rows are included in `visibleRows` exactly as if they were stored as `'Store'`; rows in other warehouses remain excluded; the count inputs and the audit/print list include them.
- **Preserved:** the empty filter (`''`) shows everything; exact matches keep working; status filters, search, the commit flow, and the printed/exported values are unchanged. No stored data is modified (Ruling R5).

**Exact RED test** (`src/components/inventory/MonthEndStockAuditModal.test.jsx`)

`it('includes legacy warehouse values with trailing spaces when the trimmed filter is selected', ...)`
- `parts = [{ id:'sp-7', Part_Code:'SP-007', Part_Name_EN:'ตัวล๊อคแกนม้วนผ้า', Stock_Qty:20, Min_Qty:0, Location_Store:'Store ' }, { id:'sp-8', Part_Code:'SP-008', Part_Name_EN:'Belt', Stock_Qty:5, Location_Store:'GMK3' }, { id:'sp-9', Part_Code:'SP-009', Part_Name_EN:'Blade', Stock_Qty:1, Location_Store:'Store' }]`.
- Render with `open={true}`; `fireEvent.change(screen.getByLabelText('กรองตามคลัง'), { target: { value: 'Store' } })`.
- Assert `screen.getByLabelText('นับจริง SP-007')` and `screen.getByLabelText('นับจริง SP-009')` are in the document; `screen.queryByLabelText('นับจริง SP-008')` is null.
- Add a second assertion: `fireEvent.change(..., { target: { value: 'GMK3' } })` → `นับจริง SP-008` present, `SP-007`/`SP-009` absent.

**Implementation steps (ordered)**
1. Import `normalizeWarehouseName` from `../../utils/inventory` in `MonthEndStockAuditModal.jsx` (it currently does not import it).
2. Change the filter line to:
   ```js
   if (warehouseFilter && normalizeWarehouseName(r.part.Location_Store) !== normalizeWarehouseName(warehouseFilter)) return false
   ```
3. Do not change `WAREHOUSE_OPTIONS`, the table/print rendering, or any spare-part save/import path.
4. Do not add a data migration or rewrite seed rows.

**Edge cases / failure modes**
- `part.Location_Store` is `undefined`/`null` → `normalizeWarehouseName` returns `''`; the empty filter shows the row, a specific filter hides it (same as today for unlocated parts).
- A row stored as `' store '` (lowercase) does **not** match `'Store'` (case-sensitive, as today); `normalizeWarehouseName` only trims. Do not lowercase (avoids accidentally merging distinct legacy values).
- Whitespace inside the value (`'Store 1'`) is preserved.
- The search box still matches raw values; that is out of scope.

**Verification**
- `TZ=Asia/Bangkok npx vitest run src/components/inventory/MonthEndStockAuditModal.test.jsx src/features/spareparts/monthEndStockAudit.test.js`
- Then the full gate.

**Acceptance checklist**
- [ ] `'Store '` rows appear under the `Store` filter.
- [ ] Exact-match rows and the empty filter behave as before.
- [ ] Other warehouses are unaffected.
- [ ] No stored data or save/import path is changed.

---

## Rulings on ambiguities (decision-complete)

**R1 — B2: re-key vs part-identity change vs qty reduction.**
- Same `Part_Code` (case-insensitive, trimmed) + location-only change → **re-key the applied metadata, no stock movement**.
- Real `Part_Code` change with allocated applied qty > 0 → **refuse the save** (`PO_APPLIED_PART_CHANGED`).
- Duplicate lines sharing the old key that do not all move to the same new key → **refuse** (`PO_APPLIED_KEY_AMBIGUOUS`); the aggregate map cannot attribute the received qty.
- Move + reduce `Qty` below the applied qty → **refuse** (`PO_APPLIED_QTY_REDUCED`); moving and reversing in one step is ambiguous.
- **Do not** change the `RECEIVED` branch. It currently receives the full new key and reverses the old key, which keeps the total and the applied metadata self-consistent for a later rollback (all qty tracked at the new location). Re-keying there would leave applied qty at a location that never received it and break cancel.
- **Cost if wrong:** a user who needs to correct a warehouse after a partial receipt must receive the line fully or cancel it; a later cancel after a successful re-key may abort loudly if the stock is still physically at the old warehouse (insufficient to reverse at the new one). That is preferred over silently deleting the received quantity. Adding per-line "received into" location metadata would remove the residual but needs a schema change; out of scope.

**R2 — B12: line selection key vs the `InventoryAppliedItems` audit.**
- Keep the stored map keyed by `Part_Code::Location_Store` (aggregate). Add a **transient** selection key (`item.id`) used only by the quick-receive UI/plan.
- Allocate the aggregate applied qty across lines in item order (greedy) to compute each line's `remainingQty`; the plan's target for a key is `prevAggregate + sum(selectedRemaining)`.
- **Do not** add an `InventoryAppliedLines` map/key or a migration: it would touch receive replay, rollback, status pills, edit/cancel, and the note parser for a LOW-severity display/selection bug.
- **Cost if wrong:** when two identical lines are partially received, the system attributes the received quantity to the earlier line (order-based), not necessarily the one the operator scanned first. Totals, stock, and `RECEIVED` transitions are correct; per-line cost attribution is not tracked (it was not tracked before either). If per-line accounting is ever required, introduce a dedicated line-applied map in a separate, planned change.

**R3 — B5: claim value vs schema/status set.**
- Claim by **CAS on `updated_at`** (`SpareNeedleRequestAPI.update(id, { expectedUpdatedAt })`, writing only the timestamp). Do **not** add a `DELETING` status or a `deleting_at` column.
- Rationale: `updated_at` exists in the D1 schema (`migrations/0001_initial_schema.sql:277`) and in app-created rows; the API already stamps it on every update. A `DELETING` status would hide the row from the PENDING/PREPARED/COMPLETED filters and from `summarizeSpareNeedlesByMonthAndYear` if a crash leaves it behind; `deleting_at` needs a migration.
- **Cost if wrong:** a legacy row whose **stored** `updated_at` is NULL (`getById({withMeta:true}).storedUpdatedAt === null`) skips the atomic claim and falls back to the existing live-read guard, so two tabs could still race on that row. The deployed D1/Supabase schemas default the column and the seed/app rows set it; if such a row is observed in production, a follow-up data fix/migration is required (not this batch). Do **not** fabricate a claim token from the normalized record; that is why `getById` exposes the meta shape.

**R4 — B15: marker-first vs CAS-first and rollback.**
- **Marker-first** is required: create `LOG-VOID-<originalId>` before `updateStockCas`, because the PK is the only cross-tab atomic guard available without a new table/column. Delete the marker if the CAS loses.
- **Cost if wrong:** if the CAS fails **and** the marker delete also fails, the ledger shows a void that did not apply; the next attempt is blocked by the guard until the stale marker is removed. The error toast must tell the operator which marker to check. The alternative (CAS-first) silently double-reverses stock, which is worse.

**R5 — B21: normalize vs trim stored data.**
- Fix the **comparison only** (both sides through `normalizeWarehouseName`, which trims). Do not trim on save/import in this batch.
- Rationale: trimming stored values changes persisted data and could break exact-match consumers (spare-part filters, stock movement location matching) outside the Bug Contract; the audit must tolerate legacy whitespace anyway.
- **Cost if wrong:** the stored `'Store '` remains, and other screens may still present it as a separate filter value. The month-end audit (the reported defect) is correct; a later data-quality task can normalize the rows.

**R6 — B7: only `claimConflict === true` means a claim conflict.**
- Do not map generic 409s to the claim warning. The claim API sets `claimConflict` (`src/api/entities.js:989`); the stock CAS does not.
- **Cost if wrong:** if a future claim endpoint returns 409 without the flag, the catch will roll back and show the stock error. The API contract must keep the flag; add it server-side if the claim endpoint ever changes.

---

## Intentional test-lock updates (not weakening)

- `src/features/purchasing/poReceiveClaim.regression.test.jsx`: add the new stock-409 test; the existing claim-409 test already sets `claimConflict: true` and must pass unchanged. The `SparePartAPI` mock gains no methods (the test uses the existing `update` fallback).
- `src/features/purchasing/poOldBugs.regression.test.jsx`: **do not** change `#15` (qty reduction at the same location) or `OS-2b` (bare/located rollback); they are the preserved behavior for Task 2.
- `src/features/purchasing/PurchasingPartSync.test.jsx` and `src/contracts/sharedContracts.test.js`: unchanged; they cover the legacy `selectedItemCodes` path (Task 3 must keep it).
- `src/features/purchasing/poReceiveIdempotency.regression.test.jsx`: unchanged; the single-line receive key `PO_RECEIVE:po-a1:SP-001::Store:0:4` must remain byte-identical.
- `src/features/needlestock/NeedleStock.guards.test.jsx`: the `SpareNeedleRequestAPI` mock gains `update: vi.fn()`, and the `NeedleHistoryAPI` mock gains `deleteManyByIds: vi.fn()` (mock completion). The existing tests' assertions stay; the `#7` test ("refunds stock before deleting…") still expects `updateStockCas` called and `delete` not called — the return log is still created after the CAS. The "rolls the refund back…" test still expects two CAS calls with the same `{expectedQty:60,nextQty:50}` rollback.
- `src/utils/needleLedger.test.js`: existing `buildVoidLedgerEntry`/`findVoidEntry` assertions are unchanged (they do not assert the random id format); only new deterministic-id tests are added.
- `src/components/inventory/MonthEndStockAuditModal.test.jsx`: existing tests unchanged; the new filter test is additive.

**Forbidden unrelated changes:** `getPOItemApplyKey`, `buildPOReceiveKey`, `parsePOReceiveKey`, `findStockTxnByReceiveKey`, `resolvePOReceiveReplay`, `resolvePORollbackPlan` semantics, `StatusPill`, the `RECEIVED` inventory branch, the receive-claim server endpoint, `NeedleSetAPI.updateStockCas`, and any schema/migration file.

---

## Execution notes

**Order:** 1 → 2 → 3 → 4 → 5 → 6.
- Task 1 is independent and tiny; land it first.
- Task 2 must precede Task 3 because Task 3 reuses `allocatePOAppliedQtyByKey` and both touch `purchaseOrderUtils.jsx`.
- Tasks 4 and 5 both touch `NeedleStock.jsx`; do 4 before 5 so the claim/return-log pattern is settled before the void marker.
- Task 6 is independent; do it last to keep the purchasing/needle reviews uninterrupted.
- One commit per task; never `push`.

**Commit convention** (`fix(<scope>): <imperative>`):
1. `fix(purchasing): roll back partial receives when a stock CAS conflicts`
2. `fix(purchasing): re-key applied stock when a received PO line changes warehouse`
3. `fix(purchasing): key quick receive by PO line id`
4. `fix(needlestock): claim spare-request deletion before refunding stock`
5. `fix(needlestock): create the void marker before reversing stock`
6. `fix(inventory): normalize warehouse names in the month-end audit filter`

**Per-task review focus**
- T1: no `status === 409` remains in the quick-receive catch; rollback runs for every non-claim error; claim conflicts still abort before any stock write; `releaseReceive` still runs.
- T2: block happens **before** the first stock write in the else branch; re-key never calls `updateSparePartStock`; the `RECEIVED` branch and deletion/reduction paths are untouched; legacy bare keys re-key; duplicate ambiguity is refused.
- T3: selection key is the line id everywhere (no apply key left in the checkbox state); the applied map stays aggregate; the legacy `selectedItemCodes` path is untouched; the receive key for single-line POs is unchanged; `selectedCount`/`isAllReceived` use remaining qty.
- T4: claim is before any stock/log write; the loser aborts; deterministic return ids; the log is written after the CAS; a log failure rolls the refund back; retry skips the refund when the log exists; existing callers of `SpareNeedleRequestAPI.update`/`getById` still work.
- T5: marker id deterministic and created before the CAS; duplicate marker aborts; marker cleanup on CAS failure; the old post-CAS history/stock rollback block is gone; the guard still wins first.
- T6: both sides normalized; no data writes; exact matches still work; empty filter unchanged.

**Final whole-branch review focus**
- Cross-task interactions: Task 2's helpers are reused by Task 3 (allocation) — confirm only one implementation of the allocation rule. Task 3's `syncInventoryOnStatusChange` 5th argument must not change Task 2's else branch. Task 4 and Task 5 both write a deterministic marker, but in opposite orders (B5 log after CAS because the refund is reversible; B15 marker before CAS because the PK is the only cross-tab guard) — confirm neither pattern leaks into the other. Task 1's 409 rule must not be undone by any other purchasing catch.
- Grep the touched paths:
  - `rg "claimConflict|status === 409" src/features/purchasing/Purchasing.jsx` → only `claimConflict === true` should remain in the quick-receive catch.
  - `rg "selectedReceiveCodes" src/features/purchasing` → none.
  - `rg "LOG-VOID-|LOG-RETURN-SPARE-" src` → deterministic builders only (plus tests).
  - `rg "normalizeWarehouseName" src/components/inventory/MonthEndStockAuditModal.jsx` → the filter uses it.
- Gate: `npm run lint` → 0 errors; `TZ=Asia/Bangkok npm test` → all pass, no skips; `npm run build` → clean.
- Ask for explicit approval before any `git push`.

## Risks / trade-offs

- **B2 re-key leaves the already-received stock at the old warehouse** while the metadata moves. A later cancel/delete after a re-key can abort loudly ("insufficient stock") instead of silently going negative; that is the accepted residual (R1).
- **B2 refuses some edits** (identity change, ambiguous duplicate move, move+reduce) that the UI previously accepted destructively. The Thai messages must explain the required action.
- **B12 changes the quick-receive state from apply-key strings to line ids.** The legacy `selectedItemCodes` API remains for unit tests, but the component no longer uses it; a reviewer should confirm no other caller depends on the component's old selection behavior.
- **B5's claim adds one write before the refund.** On a slow link this is one extra round-trip; on failure the user must refresh/retry. The request stays visible (no new status).
- **B5 keeps the RETURN log after the stock CAS** (opposite of B15). The log is only written once the refund landed, so its existence is a reliable "already refunded" marker for a retry; a log-write failure is compensated by the existing CAS rollback. The remaining residual is a process death between the CAS and the log write (no marker; a retry could refund again) — the claim fixes the reported concurrent-delete trigger, not an unavoidable two-write crash window.
- **B15 creates the void marker before the CAS.** A crash between marker and CAS leaves a marker that blocks a retry; the CAS-failure path deletes it, but a crash cannot. The alternative is double stock reversal.
- **B21 only fixes the audit filter.** Other screens may still show `'Store '` as a distinct value; a data-quality cleanup is a separate task.

## What NOT to do

- Do not change `getPOItemApplyKey` or the receive-key format; do not add a new applied-items metadata key or migration.
- Do not change the `nextStatus === 'RECEIVED'` branch of `syncInventoryOnStatusChange`.
- Do not add duplicate-line blocking or validation (B12 is selection-only).
- Do not reintroduce `e?.status === 409` as a claim conflict anywhere.
- Do not add a `DELETING` spare-request status or a `deleting_at` column.
- Do not trim or rewrite stored `Location_Store` values (B21 is filter-only).
- Do not add new statuses, tables, columns, or dependencies.
- Do not touch repair/PM/technician paths (Batches 1/3) or any finding listed in `docs/superpowers/reports/2026-12-12-accepted-risks.md`.
- Do not weaken, skip, delete, or `.only` any test.
- Do not `git push`, tag, or bump the version.
