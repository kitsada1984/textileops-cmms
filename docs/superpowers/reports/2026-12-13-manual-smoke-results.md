# Manual Smoke Results — 2026-12-13

**Checklist:** `docs/superpowers/reports/2026-12-13-manual-smoke-checklist.md`
**Build:** `f93eaaa` (production `https://textileops-cmms.pages.dev`, bundle `index-VuqqI-p3.js`)
**Session:** 1 admin session (in-app browser), production data, test records only
**Result:** **Partial PASS** — stock/purchasing and read-only PM/tech paths pass; concurrency/PII/repair flows not run (need a second non-admin session and safe repair/PM fixtures)

## Passed

| ID | Flow | Evidence |
|---|---|---|
| P2 | Dashboard loads, no console errors | KPI cards render; 100 machines / 5 open WOs |
| P2 | Work Orders list loads | 23 records, 5 open; tabs/filters render |
| A6 | Month-end audit warehouse filter | `Store` → 17 rows incl. `SP-007` and `SP-005` (legacy `'Store '`); `GMK3` → 39 rows, both absent |
| C5 | PM annual prefetch | Opened annual view without visiting months: Oct 9, Nov 16, Dec 4 (current); Jan/Feb genuinely 0 in config |
| C1 | Technician registry read (admin) | 7 techs; edit modal shows stored LINE ID/phone fields; **not saved** |
| A1 | Quick receive partial + last line | Test PO `PO-504912` (SP-001 ×2 Store, SP-002 ×3 Store): line 1 only → stock Store 0→2, PO `ORDERED (รับแล้ว 1/2)`, applied `{SP-001::Store:2}`; line 2 → stock 18→21, PO `RECEIVED`, applied total 5 |
| B12 | Duplicate identical PO lines | Test PO `PO-704124` (SP-001 ×1 + same ×1 Store): two independent checkboxes; receive line 1 only → stock 0→1, PO `ORDERED`, applied 1; line 2 → stock 2, `RECEIVED`, applied 2 |
| Cleanup | Test POs deleted, stock restored | `PO-504912`/`PO-704124` gone; SP-001 Store back to 0; SP-002 Store back to 18 |

## Not run (and why)

| ID | Flow | Blocker |
|---|---|---|
| B1 | One-stop approve concurrent source | Needs a repair request + two sessions; production has 0 pending repairs |
| B2 | PO re-key / part-code block | Deferred to limit production writes in this pass |
| B3/B5/B8 | Edit modal/repair CAS, skipped-release warning, daily-log guard | Needs two sessions + a test WO/repair |
| A3/A4 | Repair drawer CAS, paused repair release | Needs a test repair request |
| B4 | Completion duration with live interruption | Needs two sessions + a test WO |
| B13 | End-before-start | Needs a test WO (admin mis-entry) |
| B16 | Status-history failure | Cannot fault-inject from UI; console-only by design |
| B17 | Spare double delete | Needs a test spare-needle request + two sessions |
| B15 | Void double reversal | Needs a ledger row + two sessions |
| C2/C3 | Last-tech delete, notification 403 | Needs a non-admin account; last-tech delete would alter real registry |
| C4/C6/C7 | PM two-device save, duplicate blocks, offline read | Needs two sessions / generated test month / network throttle |
| D1 | Busy-repair source guards | Needs a test repair request |
| E | P2 regression (stock issue, reports, LINE, PWA) | Not run in this pass |

## New observations (not blockers, no data loss)

1. **Schema-fallback 500 noise on stock transactions.** Each receive/delete produced one `POST /api/d1/query` 500 with `{"error":"no such column: created_date"}` for a `stocktransactions` insert; the client retried without `created_date` and the ledger row/stock ended correct (verified). This is a schema-drift/retry-cost issue, not a failed write. Worth a cleanup (drop `created_date` from the payload or add the column).
2. **Test data created and removed.** Two POs were created with `SMOKE TEST` / `SMOKE B12` notes, fully received, then deleted; stock was verified restored. No real records were edited.

## Sign-off status

| Section | Passed | Notes |
|---|---|---|
| P0 stock | 3/3 run | A1, A6, B12 pass; B2 not run |
| P0 WO/repair | 0/9 run | Requires 2 sessions/test fixtures |
| P1 | 2/9 run | C1 read-only, C5 pass; rest not run |
| P2 | 2/10 run | Dashboard + WO list pass |

**Conclusion:** the highest-risk stock/purchasing fixes behave correctly in production with real UI and real DB; the concurrency and repair/PM write paths remain smoke-unverified. Recommend a staging run with two sessions (admin + non-admin) and dedicated test repair/PM fixtures to close the remaining P0/P1 items.

## Follow-up ticket candidates

- `stocktransactions.created_date` schema-fallback 500 on every stock write (cleanup payload or schema).
- Remaining smoke items above (P0 concurrency + P1 PM/PII).
- B16 UI surfacing (status-history warning) — product decision.
