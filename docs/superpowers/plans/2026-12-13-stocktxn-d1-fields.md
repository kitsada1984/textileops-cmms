# Plan — D1 stock transaction payload cleanup (2026-12-13)

**Worktree:** `/home/kitsada/Documents/opencode/GemmaKnitCmms-batch6` · **Branch:** `fix/2026-12-13-stocktxn-d1` · **Base:** `dc01d65`

## Objective

Stop the avoidable `POST /api/d1/query` 500 (`no such column: created_date`) observed on every stock transaction during the manual smoke. The D1 `stocktransactions` schema has no `created_date`, `Date`, `MC`, or `Machine_MC`; the client currently sends them and relies on `runWithMissingColumnRetry`, producing one 500 per missing column before succeeding.

**Behavior contract:** D1 writes must send only schema columns; Supabase/dev payloads stay byte-identical (those fields remain useful there). The stored/read behavior on D1 is already what the retry produced, so no data shape changes.

## Global constraints

- Preserve behavior 100% outside the contract; no schema/migration changes; no new dependencies.
- RED → GREEN; no weakened/skipped tests; `TZ=Asia/Bangkok` for local runs.
- Gate: `npm run lint` (0 errors), `npm test` (all pass), `npm run build`.
- One commit; no push until approval.

## Task 1: Strip D1-unsupported stock-transaction fields before the insert

**Files:** `src/api/entities.js`; new test `src/api/entities.stockTxnD1Payload.test.js`.

**Bug Contract**
- **C:** `getActiveDbProvider() === 'd1'`; `StockTxnAPI.create(payload)` is called with `created_date`, `Date`, `MC`, `Machine_MC` (the builders add some of these).
- **P:** the `stocktransactions` insert receives **none** of those four keys; `created_at`, `Note`, `TXN_ID`, and every schema column are preserved. No 500 is triggered by those keys.
- **C2:** provider is `supabase`.
- **P2:** the payload is passed through unchanged (all four keys retained).
- **Preserved:** `StockTxnAPI`'s public shape (`tableName`, `realtimeTables`, list/get/update/delete/upsert/create), the builders (`buildStockTransactionPayload`, `buildStockPayload`), the retry fallback for genuinely unknown future columns, and all other entity clients.

**Exact RED test** (`src/api/entities.stockTxnD1Payload.test.js`)
1. `it('strips D1-unsupported stock transaction fields before the insert', ...)`
   - Mock `./dbClient` with `getActiveDbProvider: () => 'd1'`, `db.from` chain capturing `insert(payload)`.
   - Payload `{ TXN_ID:'SM-T1', Part_Code:'SP-001', Qty_Change:1, created_at:'ISO', Note:'n', created_date:'ISO', Date:'2026-12-13', MC:'M1', Machine_MC:'M1' }`.
   - Call `StockTxnAPI.create(payload)`; assert the captured insert payload has no `created_date`/`Date`/`MC`/`Machine_MC`, and keeps `TXN_ID`/`created_at`/`Note`.
2. `it('keeps the full payload for the supabase provider', ...)`
   - Same mock with `getActiveDbProvider: () => 'supabase'`; assert the four keys survive.

**Implementation**
- In `entities.js`, build a local `stockTxnClient = createEntityClient('stocktransactions')` and export `StockTxnAPI = { ...stockTxnClient, create: (item) => { if (getActiveDbProvider() !== 'd1' || !item) return stockTxnClient.create(item); const clean = { ...item }; ['created_date','Date','MC','Machine_MC'].forEach(k => delete clean[k]); return stockTxnClient.create(clean); } }`.
- Do not change `createEntityClient`, `runWithMissingColumnRetry`, `buildStockTransactionPayload`, or `buildStockPayload`.

**Verification:** `TZ=Asia/Bangkok npx vitest run src/api/entities.stockTxnD1Payload.test.js src/api/entities.test.js src/features/stock/stockMovementPayload.test.js` → gate.
**Commit:** `fix(stock): omit D1-unsupported fields from stock transaction inserts`
