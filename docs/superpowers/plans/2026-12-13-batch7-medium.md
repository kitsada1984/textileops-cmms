# Batch 7 — MEDIUM fixes (sweep 6, items B1–B6)

Source: `docs/superpowers/reports/2026-12-13-bug-hunt-e.md`. Each task states the
condition, the required postcondition, and the behavior that must not change.

## B1 — Category save must fail loudly
- **C:** `saveSystemConfig('sparepart_categories')` fails (5xx/quota/network).
- **P:** `saveSparePartCategories` rejects; add/rename/delete roll the optimistic
  list back and return `{success:false, error}`; part rows are not rewritten.
- **Preserved:** the saved list shape/sort/dedupe; the hook's public result shape;
  reset still restores defaults.

## B5 — Needle migration marker only after a confirmed upsert
- **C:** a legacy blob upsert resolves `{error}` (D1/Supabase do not reject).
- **P:** the done marker is not written for `needle_sets` or `needle_history_logs`;
  the merged rows are still returned for mirror writers.
- **Preserved:** marker semantics, blob-preservation fallbacks, one-time migration.

## B4 — Technician names must not contain the list separator
- **C:** a technician name contains `,`.
- **P:** create/update rejects it (`TECH_NAME_INVALID` at the API, friendly toast in
  the add/edit handler); no registry write occurs.
- **Preserved:** existing names are not rewritten; `saveAll` (roster mirror) and
  legacy rows keep working; comma-free names unchanged.

## B6 — Completion durations/interruptions survive without columns
- **C:** a repair is completed/reopened on a schema without the five columns.
- **P:** `interruption_logs`, `gross/sunday/lost_duration_hours`, `net_working_hours`
  are encoded in the `<!--PROD:...-->` meta inside `problem_description`, decoded on
  read, preserved by the status-history rewrite, and cleared on reopen. No request
  sends them as columns.
- **Preserved:** Design/KI/roll_no/priority/problem_cause/status_history meta,
  `normalizeRepairRecord` defaults, in-session returned object shape.

## B2 — Stock rollback applies the inverse delta
- **C:** a multi-step stock write fails after the part update and the rollback runs.
- **P:** the rollback reads the live part and CAS-es `live - delta` (one retry on a
  concurrent movement); without a CAS helper it writes only `Stock_Qty`/`Status`
  and only when the live row still holds the applied quantity.
- **Preserved:** LIFO order, best-effort error swallowing, created-part/txn
  compensation, the `previousPart` journal field.

## B3 — WO→repair reverse sync is live + CAS
- **C:** a work-order save reverse-syncs a linked repair whose list entry is stale.
- **P:** the patch is built from the live repair, CANCELLED is terminal like
  PENDING/REJECTED, the write is CAS-guarded on the live `updated_at` with one
  fresh-read retry, and no absolute fallback write is attempted.
- **Preserved:** status mapping, reopen clearing, loop guard, notification
  behaviour, `sync_error` reporting.

## Gate

`npm run lint` (0 errors) · `TZ=Asia/Bangkok npm test` (100%) · `npm run build`.
