# Manual smoke — round 2 (read-only subset) — 2026-12-14

**Build:** `8fc0563` (Batch 8, CI run 49139738179 success)
**Environment:** production `https://textileops-cmms.pages.dev`
**Mode:** read-only. No record was created, edited, or deleted. The browser
session was already authenticated; no credentials were entered.

## Environment / deploy evidence

| Check | Result |
|---|---|
| `GET /` | 200 |
| Bundle | `assets/index-BDOo-OEm.js` (200) |
| Batch 8 chunk markers | `NeedleStock-B9b4jsdc.js` contains "คืนยอดอัตโนมัติไม่สำเร็จ"; `RepairRequests-BR-7D3x2.js` contains "เลขที่ใบแจ้งซ่อมซ้ำ"; `Purchasing-sX358b3X.js` 200 |
| `GET /api/d1/auth/me` without token | 401 |
| `POST /api/d1/query` without token | 401 |

## Read-only UI checks (real browser, production)

| Page | Result | Evidence |
|---|---|---|
| Dashboard | loads (100 machines, 5 open work orders) | 0 console errors |
| Work orders | 24 rows render | 0 console errors, 0 network responses ≥ 400 |
| Spare parts | loads | 0 console errors |
| PM plan | loads | 0 console errors |
| Needle stock | 201 sets / 53 ledger rows | 0 console errors |
| Needle ledger CSV export | `Needle_Stock_Ledger_2026-12-14.csv` downloaded | 0 console errors (B20/B24 exercised) |

## Not run — blocked on prerequisites

These checks need a staging URL or explicit permission to create/clean test
records, plus a non-admin account. They were **not** run on production:

- Quick receive partial/duplicate/warehouse re-key (A1–A3) and rollback.
- Spare-needle double delete / ledger double void (A4–A5).
- Month-end audit legacy-warehouse filter (A6).
- One-stop approve with a concurrent source change (B1).
- Edit modal over a concurrent completion; technician auto-flip; repair CAS (B2+).
- PM monthly two-device conflict and annual prefetch (C).
- Non-admin PII / role-projection checks.
- Batch 6–8 write paths: CAS work-order saves on D1, stock rollback, WO→repair
  reverse sync, repair completion meta, PO claim, category save failure.
- Two-session concurrency matrix (repair CAS, PM two-device, spare double
  delete/void, B2 re-key).

**Prerequisites to finish round 2:** a staging URL (preferred) or permission to
create and clean up a test PO / repair / needle set / PM plan on production, plus
one non-admin (supervisor/technician) test account.

## Notes

- The production session is already authenticated; no login/logout flow was
  exercised.
- The CSV download was observed in the browser download list; the file was not
  parsed field-by-field in this round.
