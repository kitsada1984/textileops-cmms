# Batch 10a — MEDIUM correctness (sweep 7: B1, B3, B4, B5)

## B1 — Approve/reject guards
- **C:** a repair is approved/rejected from one UI while another device decides/completes it.
- **P:** all five approve/reject call sites pass `expectedStatus: 'PENDING'`; a conflict surfaces
  the writer's "status changed" message instead of overwriting technician/notes.
- **Preserved:** deep-link auto-approve still navigates on conflict (warning only), notifications,
  the one-stop interruption flow.

## B3 — Spare-needle refund rollback
- **C:** a refund is applied, a later delete step fails, and the compensating CAS also fails.
- **P:** the `RETURN_SPARE` marker for the un-restored set is kept (and re-created if needed), so
  a retry skips the refund; a warning names the set and asks for a stock check.
- **Preserved:** a successful rollback still deletes its marker (retry refunds correctly), the
  non-stock log cleanup, the request claim.

## B4 — Pause states must not publish a completion duration
- **C:** the technician saves a repair with a non-closed status (WAITING_DYE_TEST etc.).
- **P:** the WO comment carries no `*_duration_hours`; a later completion uses the actual
  start→end duration (or the repair's own value), not the pause measurement.
- **Preserved:** closed-status durations, interruption/status-history meta.

## B5 — Daily-log completion correctness
- **C:** a daily log is saved on a legacy COMPLETED row (no EndDate after the live read).
- **P:** the completion permission is required (same `isFreshCompletion` predicate as the patch),
  an existing `EndTime`/`EndTimestamp` is preserved, and the full 12-field duration set is written.
- **Preserved:** fresh completions, reopen clearing, the end-before-start guard.

## Gate
`npm run lint` · `TZ=Asia/Bangkok npm test` · `npm run build`.
