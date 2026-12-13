# Manual Smoke Checklist — 2026-12-12 Bug-Hunt Batches 1–5

**Date:** 2026-12-13
**Build:** `f93eaaa` (production `https://textileops-cmms.pages.dev`)
**Scope:** the 28 confirmed findings fixed in Batches 1–5, plus a regression pass over the flows those fixes touched.
**Purpose:** verify the fixes behave correctly with real UI, real browser, and a real (or staging) backend — the layer unit/integration tests cannot cover.

> **Safety first:** run this on **staging** if available. On production, use **new test records only** (a test PO, a test repair request, a test needle set/request); never edit/delete real in-flight work orders, stock, or technician data. Two browser sessions (normal + private window) are needed for the concurrency checks. Take a screenshot or record the console/network response for every FAIL.

## 0. Environment & prerequisites

| Item | Value |
|---|---|
| URL | `https://textileops-cmms.pages.dev` (or staging) |
| Build marker | `assets/index-VuqqI-p3.js` (production at sign-off time) |
| Accounts | 1 admin, 1 supervisor/technician (non-admin with workorders edit), 1 viewer if available |
| Devices/sessions | 2 independent sessions (normal + private/incognito, or phone + PC) |
| Test data | 1 PO with 2+ lines (one line can be partially received), 1 repair request, 1 needle set, 1 spare-needle request, 1 PM monthly plan |
| Backup | Confirm today's DB backup/export before destructive tests |
| Evidence | screenshot + console (F12) + network response for every failure; note record IDs |

**Priority:** P0 = stop-ship if fail · P1 = must pass before sign-off · P2 = nice to confirm.

---

## A. P0 — stock & money paths

### A1. Quick receive: partial receive + rollback (Batch 2: B7)
- [ ] Create a PO with 2 lines (different parts), status ORDERED.
- [ ] Quick Receive → select only line 1 → confirm.
- [ ] **Expected:** line 1 stock increases by its qty; PO stays ORDERED (partial); applied qty shows line 1; line 2 still selectable.
- [ ] In a second session, change line 2's stock (or run a stock movement) so the expected stock no longer matches, then confirm line 2 in session 1.
- [ ] **Expected:** error toast about stock conflict; line 1's stock is **rolled back**; PO not saved; no "another user is saving this PO" warning; receive claim released (retry works).
- [ ] Evidence: stock before/after, PO status, toast text.

### A2. Quick receive: duplicate identical lines (Batch 2: B12)
- [ ] Create a PO with two identical lines (`same part @ same warehouse`, qty 5 each).
- [ ] Quick Receive → uncheck line 2 → confirm.
- [ ] **Expected:** only line 1's 5 received (+5 stock), PO ORDERED, applied map shows 5; line 2 remains selectable.
- [ ] Receive line 2 → **Expected:** +5 again, PO RECEIVED, applied total 10.
- [ ] Evidence: per-line checkboxes independent, toast count, applied note.

### A3. Partially-received PO line: warehouse change (Batch 2: B2)
- [ ] On the PO from A1, edit line 1 and change **only** the warehouse (Store → GMK3) → save.
- [ ] **Expected:** no stock movement; applied metadata re-keys to the new warehouse with the same qty; PO stays ORDERED.
- [ ] Edit the same line's **part code** while applied qty > 0 → save.
- [ ] **Expected:** save refused with the Thai "cannot change part code after receiving" message; no stock write.
- [ ] Evidence: applied note before/after, stock both warehouses, toast.

### A4. Spare-needle request: double delete (Batch 2: B5)
- [ ] Create/complete a spare-needle request that has issued sets.
- [ ] Open delete in two sessions; confirm in both near-simultaneously.
- [ ] **Expected:** exactly one refund; the loser shows "being deleted by another user" warning; no second RETURN_SPARE ledger row; request deleted once.
- [ ] Evidence: set balance before/after, ledger rows, both toasts.

### A5. Needle ledger: double void (Batch 2: B15)
- [ ] Open a manual needle ledger entry in two sessions; void in both.
- [ ] **Expected:** stock reversed once; second attempt shows "already voided"; exactly one `ยกเลิกรายการ (Void)` row.
- [ ] **Expected failure mode:** if the second attempt is blocked with a stale-marker message, note the marker id from the console for manual cleanup.
- [ ] Evidence: stock before/after, ledger rows, toasts.

### A6. Month-end audit: legacy warehouse whitespace (Batch 2: B21)
- [ ] Open Month-End Stock Audit; filter warehouse = `Store`.
- [ ] **Expected:** parts stored as `'Store '` (e.g. SP-007, SP-005 in seed) appear together with exact `'Store'` rows; GMK3 rows excluded.
- [ ] Switch filter to GMK3 → only GMK3 rows.
- [ ] Evidence: visible part codes, count.

---

## B. P0 — work-order / repair correctness

### B1. One-stop approve with a concurrent source change (Batch 1: A1)
- [ ] Open `/repair/<serial>?req=...&step=approve` where a technician is busy on a WO.
- [ ] In session 2, complete/edit that source WO (add a daily log or change technicians).
- [ ] In session 1, approve with the one-stop interruption.
- [ ] **Expected:** abort with a Thai "source changed / cannot verify" message; source WO **not** reopened; session 2's log/tech/history survive; target repair not approved.
- [ ] Repeat with source WO unchanged → **Expected:** normal approval, source tech moved, interruption log created.
- [ ] Evidence: source WO status/history/logs, target status, toast.

### B2. Edit modal: non-status save over a concurrent completion (Batch 1: B3 + M2)
- [ ] Open Edit on an IN_PROGRESS WO in session 1.
- [ ] In session 2, complete the same WO (daily log or quick status).
- [ ] In session 1, edit only the comment (no status change) → save.
- [ ] **Expected:** WO stays COMPLETED; session 2's completion stamps/history/meta survive; the comment edit is saved.
- [ ] Tech-only variant: open Edit, remove/add a technician (auto status flip), session 2 completes, save → **Expected:** completion survives; technician edit wins; no phantom open `WAITING_TECH` history.
- [ ] Explicit status change in session 1 → **Expected:** the user's status wins (existing behavior).
- [ ] Evidence: status/history/meta before/after.

### B3. End-before-start validation (Batch 3: B13)
- [ ] Complete a job with end date/time **1 hour before** start → **Expected:** Thai "เวลาจบงานไม่ถูกต้อง" error; nothing saved.
- [ ] Complete with end 30 seconds before start → **Expected:** existing clamp behavior (saved, end = start), no error.
- [ ] Edit a COMPLETED job's end date to before start → **Expected:** rejected before transfers/save.
- [ ] Comment-only edit on a legacy inverted COMPLETED row → **Expected:** allowed (no false rejection).
- [ ] Evidence: toasts, saved timestamps.

### B4. Completion duration with a concurrent interruption (Batch 5: A6)
- [ ] Open Complete modal on an IN_PROGRESS WO.
- [ ] In session 2, add/start an interruption on the same WO.
- [ ] Confirm completion in session 1.
- [ ] **Expected:** saved Interruption_Logs includes the new entry closed at completion time; Lost/net hours include it (not the stale modal preview); Status COMPLETED.
- [ ] Evidence: saved row fields, duration tooltip/report.

### B5. Repair drawer/modal CAS (Batch 3: A3)
- [ ] Open Edit on a repair request in session 1.
- [ ] In session 2, complete the same request.
- [ ] Save a comment edit in session 1 → **Expected:** conflict toast, list reloads, modal closes; the repair is **not** reopened; completion metrics survive.
- [ ] Quick status from a stale drawer in session 1 while session 2 changes the status → **Expected:** conflict toast + reload; no success toast.
- [ ] Evidence: status/completed_at/duration before/after.

### B6. Paused repair interruption release (Batch 3: B10)
- [ ] Interrupt a WO technician into a repair request whose status is WAITING_PARTS/WAITING_SUMMARY/WAITING_DYE_TEST.
- [ ] Stop the interruption (return technician).
- [ ] **Expected:** technician removed from the paused repair; repair status **stays paused**; source WO technician restored; no "skipped" warning.
- [ ] Delete the active interruption → same result.
- [ ] Evidence: repair technician_name/status, source WO techs.

### B7. Repair→WO sync keeps live logs (Batch 3: B6 + final I1)
- [ ] Open a repair linked to a synced WO.
- [ ] In session 2, add a daily log / interruption to the linked WO.
- [ ] In session 1, complete the repair (or approve) so the repair→WO sync runs.
- [ ] **Expected:** the linked WO's new daily/interruption log survives; repair status/tech/dates applied; no lost Comment metadata.
- [ ] If a legacy plain-text/tag-encoded comment is available, repeat → same expectation.
- [ ] Evidence: WO Comment/logs before/after.

### B8. Edit-transfer skipped release warning (Batch 5: A4)
- [ ] Open Edit on WO-A and select a technician busy on WO-B.
- [ ] In session 2, modify WO-B so the release CAS will conflict (add a log / change techs) just before save.
- [ ] Save in session 1.
- [ ] **Expected:** edit succeeds (success toast), then one warning "คืนช่างจากงานต้นทางไม่สำเร็จ" naming WO-B; the technician may remain on both; no error toast/abort.
- [ ] Repeat with a repair source → warning names `ใบแจ้งซ่อม <request_no>`.
- [ ] Evidence: both toasts, source/target technician lists.

### B9. Delete an already-deleted daily log (Batch 5: A5)
- [ ] Open a WO's daily logs in session 1; in session 2 delete one entry.
- [ ] In session 1, delete the same stale entry.
- [ ] **Expected:** info toast "ไม่พบรายการบันทึกประจำวัน / รายการนี้อาจถูกลบไปแล้ว"; **no** success toast; no row save/`updated_at` bump (verify by re-opening/refresh); other logs intact.
- [ ] Evidence: toast, updated_at or refresh behavior.

---

## C. P1 — technicians, PM, notifications

### C1. Technician save preserves PII (Batch 1: B1/B14)
- [ ] As **non-admin** with workorders edit, edit a technician's name/skill → save.
- [ ] **Expected:** save succeeds; reopen the technician → Phone/LINE/Telegram/User fields are **still populated** (server merge); other technicians keep their PII.
- [ ] As admin, clear one PII field → **Expected:** admin clear works.
- [ ] Check the legacy `SYS_TECHNICIANS` read path (if used) as non-admin → no PII exposed in network response.
- [ ] Evidence: before/after technician records, network GET response.

### C2. Last-technician deletion (Batch 1: B9/B19 + Batch 3: M7)
- [ ] As non-admin with exactly 1 technician, delete it → **Expected:** warning "ต้องเก็บช่างอย่างน้อย 1 คน / เฉพาะ Admin..."; no confirm/API call.
- [ ] As admin, delete the last technician → **Expected:** allowed (server clear), then restore a technician.
- [ ] With ≥2 technicians, non-admin delete one → **Expected:** normal delete + notification-roster warning only if mirror fails.
- [ ] Evidence: toasts, technician count.

### C3. Notification mirror error honesty (Batch 1: B22)
- [ ] As non-admin, add/edit a technician.
- [ ] **Expected:** technician save succeeds; if the LINE/Telegram mirror is rejected, a warning "ซิงค์รายชื่อแจ้งเตือนไม่สำเร็จ" appears; the local LINE/Telegram config is not overwritten.
- [ ] Evidence: toast, network status (403), local config unchanged.

### C4. PM monthly schedule: two-device save (Batch 1: A2 + Batch 4: I2)
- [ ] Open Monthly Schedule in two sessions on the same month.
- [ ] Session 1 edit machine A actual/status → save. Session 2 edit machine B → save.
- [ ] **Expected:** both edits survive; conflict retry happens transparently; success toast only after the write; no month-wide wipe.
- [ ] Simulate a failed write (offline/throttle) → **Expected:** error toast, no success, local state/localStorage not advanced; reload shows server state.
- [ ] Explicit "Save Plan" with another device's added item → **Expected:** the other device's item is preserved (merge by id).
- [ ] Evidence: month items before/after, toasts, localStorage.

### C5. PM annual summary prefetch (Batch 3: B11)
- [ ] New private window / cleared cache → open PM → Annual Summary **without visiting months**.
- [ ] **Expected:** January/February/etc. counts are real (not 0) for months present in config; switching year loads that year's missing months.
- [ ] Existing loaded month is not overwritten.
- [ ] Evidence: annual table values vs monthly views.

### C6. PM duplicate machine blocks (Batch 3: B20 + Batch 4: M1)
- [ ] Create/keep a month with two blocks for the same machine (manual duplicate or auto-generate with a small machine set).
- [ ] Complete the WO for block 2 → **Expected:** only block 2 becomes COMPLETED; block 1 unchanged.
- [ ] Delete that WO → **Expected:** only block 2 resets/removes; block 1 progress intact.
- [ ] If a window/unique match is ambiguous → **Expected:** an unplanned item is appended (sync) or nothing changes with one console warning (removal); no other WO's block is touched.
- [ ] Evidence: per-block status/technician/dates.

### C7. PM sync read failure message (Batch 3: B4/M5)
- [ ] Go offline (or block the API) and save the monthly plan.
- [ ] **Expected:** "อ่านข้อมูลแผน PM..." connectivity message, **not** "another user edited"; no success toast/local write.
- [ ] Restore network → retry succeeds.
- [ ] Evidence: toast, network failure, local state.

---

## D. P1 — repair source guards

### D1. Busy-repair source changed (Batch 3: M3/M4)
- [ ] Open the repair approve page where the busy technician's source is a **repair request**.
- [ ] In session 2, complete that source repair (or remove the technician).
- [ ] Approve in session 1 → **Expected:** repair-specific Thai abort ("ใบแจ้งซ่อมต้นทาง..."), nothing written; source repair not reopened.
- [ ] If the target approval fails after a successful repair release → **Expected:** rollback restores the live source repair; conflict warns, no crash.
- [ ] Evidence: source/target status, technician lists, toast.

### D2. Status-history write failure (Batch 5: B16 — data-layer only)
- [ ] This cannot be forced from the UI without a fault injection; verify indirectly: approve/complete a repair normally → timeline entry appears after reload.
- [ ] In console/network, confirm no `statusHistoryPersisted:false` warning on the happy path.
- [ ] **Known gap:** no operator toast; a failed history write is console-only. Mark N/A for UI, note as deferred.

---

## E. P2 — regression pass (no new bug expected)

- [ ] Login/logout, role-based menu; viewer cannot write.
- [ ] Work Orders list: filters/search/status counts; open detail; no blank rows.
- [ ] Dashboard KPIs load; no console errors.
- [ ] Stock list/issue/adjust; spare parts stock CAS conflict shows a clear error.
- [ ] Purchasing list/edit/cancel; PO status pills correct.
- [ ] Repair list filters; approve/reject/complete normal flow.
- [ ] PM plan generate/delete month; monthly view loads.
- [ ] Reports/print/export open without errors.
- [ ] LINE/Telegram notification still dispatches on a normal assignment (if configured).
- [ ] Service worker/PWA reload picks the new bundle (no stale cache).

---

## F. Sign-off

| Result | Count |
|---|---|
| P0 passed | / 15 |
| P1 passed | / 9 |
| P2 passed | / 10 |
| Failed (attach IDs/screenshots) | |

**Sign-off:** name / date / build SHA
**Stop-ship rule:** any P0 FAIL blocks sign-off; file a bug ticket with record IDs, screenshots, console/network evidence, and the finding/flow ID above.

## G. Known accepted residuals (do NOT fail smoke for these)

- A4 warning does not auto-fix the double assignment; operator must remove the technician.
- A5 stale row stays on screen until reload (info toast only).
- B16 UI has no toast; failure is console-only.
- Repair-only double-conflict compensation is WO-scoped (accepted A1 in `2026-12-12-accepted-risks.md`).
- Offline live-read falls back to the absolute save (accepted A3/A4).
- Finished-repair transfer keeps the technician until manually removed (accepted A5).
- Versionless legacy rows skip some CAS claims (accepted).
- PM auto-sync holds the per-month queue lock during the WO fetch (bounded availability).

## H. Cleanup

- [ ] Delete test PO/repair/needle/PM records created for this checklist (or mark them clearly as smoke data).
- [ ] Restore any temporarily changed technician/PII/stock values.
- [ ] Export evidence bundle (screenshots/logs) and attach to the release note.
