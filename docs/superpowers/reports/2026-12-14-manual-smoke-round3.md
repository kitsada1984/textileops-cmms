# Manual smoke — round 3 (read-only) — 2026-12-14

**Build:** `6f7050a` (Batch 12, CI run `49233153520` success)
**Environment:** production `https://textileops-cmms.pages.dev`
**Mode:** read-only. No record was created, edited, or deleted. The browser
session was already authenticated; no credentials were entered.

## Deploy evidence

| Check | Result |
|---|---|
| CI run for `6f7050a` | completed / success (test, build, deploy) |
| Main bundle | `/assets/index-BaqHTsTT.js` (200) |
| `DataLoadErrorBanner` (B9) | main bundle contains `โหลดข้อมูลไม่สำเร็จ` |
| D1 `.single()` parity (B14) | main bundle contains `PGRST116` |
| 24h auto-complete warning (B16) | main bundle contains `24h auto-complete warning` |
| Needle metadata conflict (A5) | main bundle contains `ข้อมูลชุดเข็มถูกแก้ไขโดยผู้ใช้อื่น` |
| PO note marker (B12) | shared chunk `documentGenerators-C2xoPOqj.js` contains `PO_META:` |
| Annual prefetch retry (B8) | PM chunk contains `โหลดข้อมูลแผน PM ทั้งปีไม่สำเร็จ` |
| Repair renumber notice (B18) | `RepairRequests-CqaobyZC.js` contains `ระบบเปลี่ยนเลขที่ใบแจ้งซ่อม` |
| No false stock-restore claim (B7) | spare-parts chunk contains `คืนยอดอัตโนมัติไม่สำเร็จ` |

## Read-only UI checks (real browser, production)

| Page | Result | Evidence |
|---|---|---|
| Dashboard | loads (100 machines) | 0 console errors, no load-error banner |
| Work orders | loads | 0 console errors, no load-error banner |
| Repair requests | loads | 0 console errors, no load-error banner |
| Spare parts | loads (75 rows) | 0 console errors, no load-error banner |
| Purchasing | loads | 0 console errors, no load-error banner |
| Needle stock | 201 sets | 0 console errors, no load-error banner |
| PM plan → monthly → annual | 12-month table renders (Dec 4 planned / 2 done / 2 in progress) | 0 console errors; prefetch banner absent (read succeeded) |

The new app-level error banner never appeared during the run, which is the expected
state when every list read succeeds; it was verified to be present in the deployed
bundle and is covered by unit tests for the failure path.

## Not run — blocked on prerequisites

Same write/concurrency matrix as round 2 (needs a staging URL or explicit permission
to create/clean test records, plus a non-admin account):

- Quick receive partial/duplicate/warehouse re-key and rollback.
- Spare-needle double delete / ledger double void.
- Repair CAS / one-stop approve with a concurrent source change.
- PM two-device conflict, grade-only needle concurrent edit, PO note mixed-version save.
- Non-admin PII / role-projection checks.

**Prerequisites to finish:** a staging URL (preferred) or permission to create and
clean up a test PO / repair / needle set / PM plan on production, plus one non-admin
(supervisor/technician) test account.

## Notes

- Production still reports app version `V1.3.458`; the smoke verifies the deployed
  bundle by its asset hash and feature strings, not the version label.
- The PM annual table was reached through the real UI (`แผนรายเดือน` → `สรุปภาพรวมทั้งปี`);
  no data was modified.
