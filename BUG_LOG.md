# BUG_LOG — Work Orders menu audit (2026-12-14)

## Engagement meta

| Field | Value |
|---|---|
| Scope | เมนู "ใบสั่งงาน" และเมนูย่อย "ใบสั่งงาน" (tab `records`) — หน้า, ฟอร์ม, ปุ่ม, ตาราง, ตัวกรอง, create/edit/delete, status changes, machine linkage |
| Out of scope | `repair_requests` tab, `dashboard`, `technicians`, `settings` tabs; menus outside Work Orders; schema changes; shared API rewrites |
| Backup | git tag `backup/workorders-audit-2026-12-14` at `4eb8977` |
| Baseline recorded | 2026-12-14 (ก่อนแก้ไขใด ๆ) |
| Method | `bug-hunt` skill: 5 finders (logic / error / edge / concurrency / API) → adversarial verifiers → confirmed only |
| Rules | minimal fix, no refactor/rename, regression test per bug (RED→GREEN), no test weakening, no business-logic change without approval |

### Classification

- **ใหม่ (new):** ไม่เคยพบใน log นี้มาก่อน
- **ซ้ำ-ยังไม่แก้ (repeat-open):** เคยพบและยังไม่แก้ หรือแก้แล้วไม่สำเร็จ
- **ซ้ำ-กลับมา (regression):** เคยแก้แล้วแต่กลับมาเป็นอีก
- **ผลข้างเคียง (side-effect):** เกิดจากการแก้บัคอื่นในรอบก่อน

Comparison uses symptom + file/function + root cause, not only error text.

---

## Baseline behaviour (pre-fix)

### B-01 Work-order list (records tab)

- Tabs: `records` (ใบสั่งงาน), `repair_requests`, `dashboard`, `technicians`, `settings`.
- Default view: `records`, default status filter = the 5 active statuses
  (`IN_PROGRESS`, `WAITING_TECH`, `WAITING_PARTS`, `WAITING_SUMMARY`, `WAITING_DYE_TEST`);
  `COMPLETED` and `CANCELLED` are unticked by default.
- Empty status selection = ALL (including finished/cancelled).
- Deleted rows (`IsDeleted`) are hidden unless "แสดงรายการที่ลบ" is checked; when
  checked only deleted rows are shown.
- Default sort: `Date` descending.
- Search covers Job ID, M/C, KI, Design, Technicians, ProblemCause, CreatedBy,
  details/comment.
- Type / status / cause multi-select; year multi-select; date range (`StartDate`
  preferred, fallback `Date`/`created_at`); "ล้าง" resets every filter (status back
  to the active default).
- Table on desktop; cards on mobile/tablet.

### B-02 Create work order ("เปิดใบสั่งงาน")

- Requires M/C and KI (`toast.error` and abort when blank).
- Requires at least one technician unless status = `WAITING_TECH` (or the "รอช่าง"
  checkbox is used); selected tech list auto-resolves to `WAITING_TECH` when empty.
- `COMPLETED` at creation is only allowed for admin/supervisor/assigned tech.
- Job ID = `generateJobId(allJobs)`; start date/time = now; status default
  `IN_PROGRESS` (or `WAITING_TECH`).
- Payload writes modern + legacy columns (`Job_ID`/`WO_ID`, `Details`/`Detail`,
  `Technicians`/`Tech`, `ProblemCause`/`problem_cause`, `RollNo`/`roll_no`).
- Creating directly as completed stamps end = start, 0 duration, `CompletedBy`.
- Success: toast + reset form + close modal; PM jobs sync to monthly schedule;
  LINE notification is background/best-effort.
- Failure: toast "ไม่สามารถเปิดใบสั่งงานได้".

### B-03 Edit work order

- Opens with the current row; M/C, KI, design, roll no, type, cause, details,
  status, technicians editable; dates are admin-only.
- Saving re-reads the live row and CASes on `updated_at`; merges append-only
  collections (daily logs, interruptions) so a concurrent append survives.
- Technician transfers: adding a tech assigned to another WO/RR releases that tech
  from the source (live/CAS, best-effort conflict skip); rollback restores sources.
- Status changes by technician toggle follow `syncEditStatusOnTechToggle`
  (`WAITING_TECH` clears techs); reopening a completed row clears completion fields.
- Success toast + close; linked repair request reverse-sync is background;
  failure toast "ไม่สามารถบันทึกการแก้ไขได้" (conflict has its own Thai message).

### B-04 Quick status change (table/card)

- Re-reads the live row; no-op when the target equals the current status.
- Target `COMPLETED` opens the complete modal (does not save directly).
- `IN_PROGRESS` requires ≥1 assigned tech and rejects a technician who is busy on
  another job/repair (the linked repair that produced this WO is excluded).
- `WAITING_TECH` clears technicians.
- Reopening (`COMPLETED` → active) clears completion fields (`REOPEN_CLEAR_FIELDS`).
- Saves with CAS; duplicate clicks on the same record are ignored while in flight.
- PM/repair reverse-sync background; failure toast "ไม่สามารถอัปเดตสถานะใบสั่งงานได้".

### B-05 Complete job

- Requires end date + time; rejects end before start by more than 1 minute;
  same-minute earlier time is clamped to the start.
- Closes active interruption logs at the end timestamp.
- Computes net/gross/off-shift/Sunday/lost hours and day text; writes
  `EndDate`/`EndTime`/`EndTimestamp`/`DateEnd`, duration fields, `Status: COMPLETED`,
  status history, `CompletedBy`.
- Recomputes duration from the live row when interruption logs changed while the
  modal was open.
- CAS on the live `updated_at`; permission enforced for admin/supervisor/assigned tech.
- PM monthly-schedule and linked repair sync are background.

### B-06 Cancel job (via daily log modal)

- Cancellation requires a reason (trimmed, non-empty).
- Confirmation modal; writes `Status: CANCELLED`, cancellation reason/log entry,
  status history; CAS on live version; conflict aborts without blind retry.
- PM monthly-schedule and linked repair sync are background.
- Duplicate submissions for the same job are ignored while in flight.

### B-07 Daily log

- Requires details; date defaults to today; technician list defaults to the row's techs.
- Appends a daily-log entry (encoded in the Comment tag) and can update status.
- A finished (`COMPLETED`) row accepts documentary append only (no re-stamp/zeroing);
  a fresh completion stamps the full 12 duration fields and needs completion permission.
- CAS with one re-read/merge retry; no blind retry when the live version is unknown.
- Delete daily log is admin/edit-permission guarded and appends a void marker first.

### B-08 Interruption (งานแทรก)

- Start interruption requires a technician and a target machine; creates a child
  work order (interruption) and a log on the source row.
- Stop closes the log; delete removes it (permission guarded).
- A job with an active interruption shows "กำลังพักงาน"; duration excludes lost time.
- Interruption logs are preserved by append-only merge on edit/complete.

### B-09 Delete work order

- Confirm dialog; hard delete via `removeJob(id)`.
- PM job: removes its monthly schedule item (best-effort).
- Repair-linked job: cascade-deletes the linked repair request after confirmation
  warning; technician is released back to the pool.
- Missing ID: toast error, no write.

### B-10 Print / export / sheet

- Print report uses the current filtered list.
- "อัปเดต Sheet" exports the current filtered rows with the configured columns.
- Print/export are read-only; they must not mutate records.

### B-11 Machine linkage

- M/C datalist comes from machines + in-use cylinders; selecting a machine can
  fill design/KI defaults; location comes from the linked cylinder.
- In-use cylinder priority: `Machine_Ref` starting with `in-use`.
- Machine/cylinder reads are hints only; the typed M/C is stored even when no
  master row matches.

### B-12 Permissions

- Add = `canAdd`, edit = `canEdit`, delete = `canDelete` from `usePagePerms('workorders')`.
- Completion requires admin/supervisor (`supervisor`, `head_tech`, `lead_tech`,
  `หัวหน้าช่าง`, `หัวหน้างาน`, `manager`) or an assigned technician; `viewer` never.
- Delete daily log requires `canDelete`.

### B-13 Normalization / persistence

- Status values are canonicalized; Thai/legacy variants map to the canonical set.
- `Technicians` and `Tech` are dual-written; one missing side is tolerated on read.
- `ProblemCause`/`problem_cause`, `RollNo`/`roll_no` are dual-key.
- Dates use local time (Asia/Bangkok in tests); `EndTime` is normalized to
  `HH:mm:ss`; invalid dates must not produce NaN durations.
- Optimistic `useEntity.save` rolls back only the saved row on failure.

---

## Bug registry

All confirmed bugs are **ใหม่ (new)** — this is the first entry for each in this log. Refuted candidates are listed in the round log, not here.

| ID | Type | Severity | Status | Symptom | Root cause | Fix | Files | Seen |
|---|---|---|---|---|---|---|---|---|
| BUG-001 | ใหม่ | critical | fixed (Task 1, 485c42e + ccb4a61) | Daily logs on rows with a non-empty `DailyLogs` column are ignored: new entries disappear, deletes resurrect, cancel log never shows. | `decodeWorkOrderFromDb` prefers the column and drops the `<!--DAILY_LOGS:-->` tag; `DailyLogs` is stripped from every write (`WORK_ORDER_UI_ONLY_FIELDS`), so the column can never update and the tag is unreadable. | decode now lets a valid tag (including `[]`) win; encode writes a plain-text `<!--DAILY_LOGS:[]-->` tombstone and a JSON `daily_logs: []` tombstone; decode hydrates JSON comments. | api/entities.js, features/workorders/workOrderNormalize.js, workOrderDailyLogHandlers.js, WorkOrders.jsx | 1 |
| BUG-002 | ใหม่ | high | fixed (Task 1, b744481) | "อัปเดต Sheet" replaces the whole Jobs sheet with the filtered subset and never asks for confirmation. | `WorkOrdersRecords` passes `totalCount={filteredJobs.length}`; `GoogleSheetSyncButton` only warns when `rows.length < totalCount` (always false). | `totalCount={effectiveTotal}`; the overwrite confirm now fires for a filtered subset. | features/workorders/WorkOrdersRecords.jsx | 1 |
| BUG-003 | ใหม่ | high | fixed (Task 4, bbae01a + ad5929c + cd5932e) | Stopping an interruption can remove pulled technicians from the target while the source save fails, leaving them on neither record with only a generic error. | Target release runs first; the non-conflict source-save failure rethrows before `sourceSaved` is set and no branch compensates the target. | the released target is compensated on any source-save failure (plain or conflict), including a definitely-missing RR target; compensation failure warns with the technicians; retry remains safe. | features/workorders/workOrderInterruptionHandlers.js | 1 |
| BUG-004 | ใหม่ | high | fixed (Task 3a, e4215d6) | Editing a legacy COMPLETED work order rewrites its stored `Duration`/duration text on a comment-only save. | `needsDurationCalc` is effectively always true for completed rows (`datesChanged` from `DateStart`), so `buildCompletionDurationFields` overwrites the historical `Duration`; no "dates actually changed" gate. | duration recompute gates on a real completion transition or actual start/end change; legacy stored Duration/text preserved on comment-only edits; end time derived from EndTimestamp/DateEnd when EndTime is missing. | features/workorders/workOrderEdit.js | 1 |
| BUG-005 | ใหม่ | high | fixed (Task 3b, 3e665bf + 99af50c) | Reopening from CANCELLED keeps completion stamps (`EndTimestamp`, durations, `CompletedBy`), freezing SLA/duration/print for an active job. | Reopen checks only `currentMeta.isCompleted`; a cancelled row that was completed first keeps the stamps, and `REOPEN_CLEAR_FIELDS` never runs. | `isReopenTransition` treats CANCELLED/COMPLETED as finished; quick, edit and daily-log reopen apply the full `REOPEN_CLEAR_FIELDS` (including the four text duration siblings). | workOrderSubmitHandlers.js, workOrderEdit.js, workOrderDailyLogHandlers.js, api/entities.js | 1 |
| BUG-006 | ใหม่ | high | fixed (Task 2, 073be0e) | Cancelling a job leaves active interruption logs open; after reopening, lost time accrues across the cancelled interval and cannot be stopped. | Cancel writes only status/history/daily log; unlike completion it never closes active `Interruption_Logs`, and the action is hidden on cancelled rows. | cancel closes every active interruption at the cancellation instant and includes the closed logs; targets are not released (approved scope). | workOrderDailyLogHandlers.js, WorkOrders.jsx | 1 |
| BUG-007 | ใหม่ | high | fixed (Task 4, bbae01a) | Interruption modal can approve an unrelated PENDING repair request that only matches the machine. | `linkedReq` falls back to any non-completed repair with the same `machine_mc`; the approve CTA/handler uses that fallback, contradicting the routing rule that a machine match is never a repair target. | the approve action requires an explicit `target_req_id`; a machine match is display-only. | features/workorders/WorkOrdersInterruptionModal.jsx | 1 |
| BUG-008 | ใหม่ | high | fixed (Task 4, bbae01a) | Desktop table allows back-dated manual interruptions on COMPLETED rows; stored completion duration/lost fields stay stale. | Row action gate lacks `!isCompleted` (card has it) and `addManualInterruption` has no finished-status guard/recompute. | the desktop row hides the interruption action on completed rows; `addManualInterruption` rejects finished rows. | workOrderRowCells.jsx, workOrderInterruptionHandlers.js, WorkOrdersInterruptionModal.jsx | 1 |
| BUG-009 | ใหม่ | high | fixed (Task 3a, e4215d6) | An edit save silently removes technicians another device added while the modal was open. | `buildEditJobPayload` always writes `Technicians`/`Tech` from the modal snapshot; the live merge copies status/history but never the technician list, and the CAS matches the freshly re-read version. | technician list is merged as a delta on the live row: untouched → live wins; changed → live − removed + added, both dual keys; intentional removal still wins. | features/workorders/workOrderEdit.js | 1 |
| BUG-010 | ใหม่ | medium | fixed (Task 4, bbae01a) | A failed interruption start rollback leaves the modal/UI showing a running interruption after a "failed" toast; retry can append a second active log. | `setInterruptionJob(updatedJob)` happens after the source save; on later failure the rollback and the state restore share a try block whose catch only warns. | state restore moved out of the rollback try; a failed rollback re-reads/adopts the live source and warns distinctly; no double active log via the modal. | workOrderInterruptionHandlers.js | 1 |
| BUG-011 | ใหม่ | medium | fixed (Task 4, bbae01a + ad5929c) | Stop reports success while the pulled technician remains on the target repair request when the RR list cannot resolve `target_req_id`. | `releaseInterruptionTargets` resolves only from the page list / a failing `list()`; unresolved ids return `{released:false, skipped:false}` and the success toast still fires. | the target RR is resolved by id; a missing target is skipped and compensated where possible; unresolved/transient read failures warn and do not fire the success toast. | workOrderInterruptionHandlers.js | 1 |
| BUG-012 | ใหม่ | medium | fixed (Task 3b, 3e665bf) | A failed repair-request list quietly disables the 1-tech-1-machine guard (availability map sees everyone as free). | `loadRepairRequests` only console.warns; `repairRequests` stays empty and no load-error state is surfaced. | load failure is published to the shared banner with retry and clears on success; technician-assigning saves are blocked while the repair list is unknown. | WorkOrders.jsx | 1 |
| BUG-013 | ใหม่ | medium | fixed (Task 4, bbae01a + ad5929c) | A failed link between a newly created work order and its interruption log is toasted then dropped, leaving the log unlinked and a later stop double-assigning the technicians. | `linkInterruptionTargetJob` catches/returns without signalling; `startJob` clears `pendingInterruptionLink` unconditionally. | a failed link deletes the just-created WO and keeps the source log/pending link; a vanished source/log is a no-op (`ok:true, skipped:true`) instead of a delete loop; delete failure is warned. | workOrderSubmitHandlers.js | 1 |
| BUG-014 | ใหม่ | medium | fixed (Task 3a, e4215d6 + 4a64af5) | Edit-with-transfer rollback failures are invisible; a technician can end up on neither the source nor the edited job with only a generic error. | Released sources are restored with console-only catches; the RR rollback also notifies the UI even when its write rejected. | rollback failures are collected and warned once; onRepairChanged fires only after a successful rollback write, and a throwing callback is not counted as a failed write. | workOrderEdit.js | 1 |
| BUG-015 | ใหม่ | medium | fixed (Task 3b, 3e665bf) | Reopening a COMPLETED job as IN_PROGRESS bypasses the no-technician/busy-technician checks. | The IN_PROGRESS guard is gated by `!currentMeta.isCompleted`; completed→IN_PROGRESS skips both. | the zero-tech/busy checks run for every transition into IN_PROGRESS, including COMPLETED/CANCELLED reopen. | workOrderSubmitHandlers.js | 1 |
| BUG-016 | ใหม่ | medium | fixed (Task 3b, 3e665bf) | Double-clicking "ยืนยันจบงาน" performs two completions (duplicate success/conflict toasts, duplicate PM/repair syncs). | The `compSubmitting` guard is checked before `setCompSubmitting(true)`, which happens after the live read await; no module-level lock. | an in-flight completion lock is acquired before the first await and released in `finally`; a double click saves once. | workOrderSubmitHandlers.js | 1 |
| BUG-017 | ใหม่ | medium | fixed (Task 4, bbae01a) | Manual back-dated interruption minutes are accepted beyond the job's elapsed time, producing lost hours greater than gross. | `addManualInterruption` validates only `mins > 0`; the input's min is not enforced because save is a plain button. | manual back-dated minutes are rejected against the job elapsed time with a warning; finite/positive checks retained. | workOrderInterruptionHandlers.js | 1 |
| BUG-018 | ใหม่ | medium | fixed (Task 3a, e4215d6) | Trailing-space technician registry names look unselected and get duplicated on click; an assigned tech cannot be removed. | Seed names have trailing spaces; `parseAssignedTechList` trims but modal checkboxes/toggles compare raw `t.Name`, so the trimmed assignment never matches. | parseAssignedTechList trims and dedupes; edit/daily-log modals compare/toggle the trimmed name; dual-key payload unchanged. | workOrderNormalize.js, WorkOrdersEditModal.jsx, WorkOrdersDailyLogModal.jsx, WorkOrders.jsx | 1 |
| BUG-019 | ใหม่ | medium | fixed (Task 2, 073be0e + 56bca0e + e38811c) | CANCELLED can be saved from the table status dropdown, edit modal, and create modal with no reason, no confirm, and no cancel daily-log entry. | Only `confirmCancelJob` writes the reason + log; the other paths write `Status: CANCELLED` directly. | quick status routes CANCELLED to the reason modal; create/edit selects exclude CANCELLED; the daily-log status select excludes it and the handler refuses a genuine cancel transition without the reason dialog; a stale draft is allowed. | workOrderSubmitHandlers.js, WorkOrdersEditModal.jsx, WorkOrdersCreateModal.jsx, workOrderRowCells.jsx | 1 |
| BUG-020 | ใหม่ | medium | fixed (Task 3b, 3e665bf + 99af50c) | The KI-integrity 2-step confirmation is bypassed by submitting the create form a second time while the confirm box is open. | `handleFormSubmit` treats the open `pendingSubmitConfirm` as "confirmed" on the next submit; the footer button stays enabled. | submits are ignored while the KI confirm box is open; a stale pending flag self-heals when the alert disappears. | WorkOrdersCreateModal.jsx | 1 |
| BUG-021 | ใหม่ | medium | fixed (Task 3a, e4215d6) | A legacy/Thai live status is misread as a concurrent change and overrides the technician status flip, leaving IN_PROGRESS with no techs. | `liveStatusChanged` compares raw `liveJob.Status` against canonical `_prevStatus`. | both statuses canonicalized before the concurrent-change test; adopted live status is canonical; WAITING_TECH + technicians resolves IN_PROGRESS; genuine transitions still win. | workOrderEdit.js | 1 |
| BUG-022 | ใหม่ | medium | fixed (Task 5, 52d2d6f) | Repair reverse-sync retries with the stale work-order snapshot and can re-complete a repair that a newer reopen changed. | `buildPatch` derives status/technicians/durations from the caller's snapshot; the retry re-reads only the repair. | Reverse syncs are queued per work-order identity so a sync starts only after the previous sync for the same work order settles; invocation order is preserved and a rejected sync does not poison the queue. | modules/repair/repairLifecycle.js | 1 |
| BUG-023 | ใหม่ | medium | fixed (Task 5, 0989c5c) | Saving an edit for a work order another device deleted produces a raw missing-row error and can re-insert a ghost row. | `readLiveSourceJobResult` swallows every read error; the rollback re-adds the row when it vanished from the live list. | The live read reports `missing` for `isMissingRowError`; every write path aborts with a Thai deleted-row warning and closes/clears the stale modal; `saveEditJob` maps a missing-row save failure to the same message; the optimistic rollback never re-adds a row that left the live list. | workOrderLiveSource.js, workOrderEdit.js, workOrderDailyLogHandlers.js, workOrderInterruptionHandlers.js, WorkOrders.jsx, hooks/useEntity.js | 1 |
| BUG-024 | ใหม่ | medium | fixed (Task 3b, 3e665bf) | Create writes the selected technicians without a live availability re-check; a technician can end up on two machines. | `startJob` only checks "≥1 tech"; the busy check exists only at selection time and in quick status. | create re-checks the live availability map (and the unknown-list block); only a technician pulled by the pending interruption link is exempt, and only for that source job. | workOrderSubmitHandlers.js | 1 |
| BUG-025 | ใหม่ | medium | fixed (Task 2, 073be0e) | A cancel confirmed from a stale dialog overwrites a concurrent completion; cancelling a completed row keeps completion stamps and downgrades the linked repair. | `confirmCancelJob` re-reads only for the version; no live-status guard, and `buildCancelJobPayload` spreads completion fields. | cancelling a COMPLETED row applies REOPEN_CLEAR_FIELDS before CANCELLED, keeps the reason (WO_META), the cancel log and closed interruptions. | workOrderDailyLogHandlers.js, WorkOrders.jsx | 1 |
| BUG-026 | ใหม่ | low | fixed (Task 1, 7f2142d + e9ad73e) | Two concurrent creates can mint the same `JOB-…` code; the unique `WO_ID` index rejects the loser with a raw DB error and no retry. | `generateJobId` scans the client list; the create path has no uniqueness retry. | one retry from a fresh list only for a work-order `WO_ID` unique violation; friendly Thai message on the second collision. | api/entities.js, workOrderSubmitHandlers.js | 1 |
| BUG-027 | ใหม่ | low | fixed (Task 1, c1fe75d) | Deleting a repair-linked WO can leave the linked repair request alive while reporting full success. | `cascadeDeleteLinkedRepairs` swallows per-repair failures and `confirmAndRemoveJob` always toasts success; a failed repair list resolves to `[]`. | cascade returns `{deletedRepairIds, deletedRequestNos, failedRequestNos, listFailed}`; success + warning naming survivors or the list failure. | workOrderEdit.js | 1 |
| BUG-028 | ใหม่ | low | fixed (Task 1, 9e53428) | The filter accordion's parent state/handlers are dead; a legacy persisted open preference is ignored. | `WorkOrders` passes `isTypeFilterOpen`/`toggleTypeFilterOpen` while `WorkOrdersRecords` reads `isFilterOpen`/`onToggleFilterOpen`. | dead parent filter-panel state/props removed; the child keeps its persisted `gemma_wo_filter_open` behavior (baseline preserved). | WorkOrders.jsx, WorkOrdersRecords.jsx | 1 |
| BUG-029 | ใหม่ | low | fixed (Task 1, e737804) | The printed report KPI has no cancelled bucket: total includes cancelled rows but the three category counts do not. | `total = items.length`; the loop skips CANCELLED and renders no cancelled card. | cancelled count/card and LINE line added; total stays inclusive. | components/workorder/WorkOrdersReportModal.jsx | 1 |
| BUG-030 | ใหม่ | low | fixed (Task 2, 073be0e) | Negative daily-log hours are accepted and displayed (`-2 ชม.`). | `hours: dailyLogHours ? parseFloat(dailyLogHours) : null` has no finite/≥0 guard and the min attribute is never enforced. | daily-log hours are stored only when finite and >= 0; negative/non-numeric become null. | workOrderDailyLogHandlers.js, WorkOrdersDailyLogModal.jsx | 1 |
| BUG-031 | ใหม่ | low | fixed (Task 1, 9e53428) | Year filter pills include years that only exist on deleted rows (0-count pill, empty result). | `availableYears` is built without the `showDeleted` visibility filter while `yearCounts` applies it. | `availableYears` uses the same `showDeleted` visibility set; stale `selectedYears` pruned. | WorkOrders.jsx | 1 |
| BUG-032 | ใหม่ | low | fixed (Task 4, bbae01a) | A realtime technician change wipes the supervisor's unsaved technician selection in the interruption modal. | The seeding effect depends on live `Technicians`/`Tech`, not only modal-open/job identity; no dirty guard. | the interruption selection re-seeds only on open/job identity, so a realtime technician change does not drop unsaved ticks. | WorkOrdersInterruptionModal.jsx | 1 |

### Candidate → verdict map (round 1)

| Candidate | Bug ID | Verdict |
|---|---|---|
| A1 | BUG-001 | confirmed |
| A2 | BUG-002 | confirmed |
| A3 | BUG-026 | confirmed (severity low: unique index exists) |
| A4 | BUG-027 | confirmed (low/medium) |
| A5 | BUG-028 | confirmed |
| A6 | BUG-029 | confirmed |
| B1 | BUG-003 | confirmed |
| B2 | BUG-010 | confirmed (severity medium) |
| B3 | BUG-011 | confirmed |
| B4 | BUG-012 | confirmed |
| B5 | BUG-014 | confirmed (low/medium) |
| B6 | — | refuted |
| B7 | BUG-013 | confirmed |
| C1 | BUG-004 | confirmed |
| C2 | BUG-015 | confirmed (severity medium) |
| C3 | BUG-016 | confirmed |
| C4 | BUG-017 | confirmed |
| C5 | BUG-018 | confirmed |
| C6 | BUG-030 | confirmed |
| C7 | — | refuted |
| C8 | — | refuted |
| D1 | BUG-019 | confirmed (severity medium) |
| D2 | BUG-005 | confirmed |
| D3 | BUG-006 | confirmed |
| D4 | BUG-007 | confirmed |
| D5 | BUG-008 | confirmed |
| D6 | BUG-020 | confirmed |
| D7 | BUG-021 | confirmed |
| D8 | BUG-031 | confirmed |
| E1 | BUG-009 | confirmed |
| E2 | BUG-022 | confirmed |
| E3 | BUG-023 | confirmed |
| E4 | BUG-024 | confirmed |
| E5 | BUG-025 | confirmed |
| E6 | BUG-032 | confirmed |

## Round log

| Round | Date | Finders | Candidates | Deduped | Confirmed | Refuted | Fixed |
|---|---|---|---|---|---|---|---|
| 1 | 2026-12-14 | logic / error / edge / concurrency / API | 48 | 35 | 32 | 3 (B6, C7, C8) | 0 |

## Fix rounds

### Task 1 — persistence, export, list edges (2026-12-14)

Bugs: BUG-001, BUG-002, BUG-026, BUG-027, BUG-028, BUG-029, BUG-031.
Commits: `485c42e` (tag precedence), `b744481` (sheet total), `7f2142d` (WO_ID retry),
`c1fe75d` (cascade warning), `b09beee` (accordion/year pills), `e737804` (cancelled report card),
then review fixes `ccb4a61` (empty-array tombstone end to end), `9e53428` (remove dead panel
state + prune years), `e9ad73e` (narrow duplicate-key retry).
Why: fix at the single decode/encode boundary for daily logs; pass the already-computed visible
total for the sheet guard; retry only the work-order unique key; keep the cascade delete's
`onJobRemoved` contract byte-identical; preserve the pre-fix accordion behavior by deleting dead
parent state instead of changing the default.
Review: APPROVE after one fix round. Full suite green; lint 0 errors; build clean.

### Task 2 — cancellation and daily-log validation (2026-12-14)

Bugs: BUG-006, BUG-019, BUG-025, BUG-030.
Commits: `073be0e` (close interruptions on cancel, reason-only cancels, clear completion on
cancel, reject negative hours), `56bca0e` (daily-log status select cannot cancel without the
reason dialog; defense in depth), `e38811c` (only a genuine CANCELLED status edit is blocked; a
stale draft is a documentary append).
Why: one cancel writer (`buildCancelJobPayload` + `confirmCancelJob`) owns the reason, the daily
log and the interrupted-log close; every UI surface routes there. The status selects exclude
CANCELLED so no second writer can bypass it.
Review: APPROVE after one fix round plus one Minor. Full suite green; lint 0 errors; build clean.

### Task 3a — edit lifecycle (2026-12-14)

Bugs: BUG-004, BUG-009, BUG-014, BUG-018, BUG-021.
Commits: `e4215d6` (legacy duration gate, live-technician delta, rollback warning, trimmed/deduped
tech names, canonical status compare), `4a64af5` (rollback callback/label polish).
Why: keep the stored duration unless the start/end truly moved or the row completes; merge the
technician list as a delta so concurrent additions and intentional removals both survive; one
shared trim/dedupe at `parseAssignedTechList`; canonicalize status before comparing.
Review: APPROVE after two Minors. Full suite green; lint 0 errors; build clean.

### Task 3b — status guards, availability, reopen (2026-12-14)

Bugs: BUG-005, BUG-012, BUG-015, BUG-016, BUG-020, BUG-024.
Commits: `3e665bf` (reopen clearing, banner + unknown-list block, IN_PROGRESS guards, completion
lock, KI submit guard, create availability), `99af50c` (stale KI flag, text duration fields).
Why: one `isReopenTransition` rule for all three reopen paths; one availability rule shared by
create and quick status; the lock is taken before any await; the banner reuses the existing
`dataLoadErrors` store with a unique key.
Review: APPROVE after two Minors. Full suite green; lint 0 errors; build clean.

### Task 4 — interruptions (2026-12-14)

Bugs: BUG-003, BUG-007, BUG-008, BUG-010, BUG-011, BUG-013, BUG-017, BUG-032.
Commits: `bbae01a` (compensation, target guard, completed-row guard, rollback state, target by id,
link rollback create, minute clamp, selection seeding), `ad5929c` (missing vs transient target,
vanished source no-op), `cd5932e` (conflict-branch compensation).
Why: one release-compensation rule used by every source-save failure; approve requires the log's
own `target_req_id`; the link failure path follows approved G4 (delete the new WO, keep the
source log) but a vanished source is a no-op rather than a delete loop.
Review: APPROVE after two Minors + one follow-up. Full suite green; lint 0 errors; build clean.

### Task 5 — shared sync and deleted-row safety (2026-12-14)

Bugs: BUG-022, BUG-023.
Commits: `52d2d6f` (reverse syncs queued per work-order identity), `0989c5c` (missing-row
detection end to end + no ghost rollback).
Why: both root causes live in shared code (approved G5). The sync queue wraps the existing
implementation unchanged and preserves invocation order per work-order identity, so an older
COMPLETED patch can no longer land after a newer reopen. Deleted-row detection is returned by
the one live reader and consumed by every write path instead of writing the render snapshot
back; `saveEditJob` also catches the post-read delete race, and `useEntity` keeps the realtime
delete authoritative while still restoring rows that are present.
Tests: BUG-022 (serialization, key isolation, rejected-task continuation in
`repairLifecycle.test.js`), BUG-023 (`workOrderLiveSource.test.js`, `saveEditJob` abort + race,
daily-log/interruption aborts, `useEntity` rollback) — each RED before the fix.
Review: pending. Full suite green (3118 tests); lint 0 errors; build clean.

---

## Round 4 re-hunt registry (2026-12-14)

Re-hunt after the 32 fixes: 5 finders → 4 verifiers. **23 confirmed, 2 refuted** (I8, P4).
Classifications are relative to this log: `ซ้ำ-กลับมา` = a previously fixed bug's class
reappeared on another path; `ผลข้างเคียง` = introduced/left by a Round-3 fix.

| ID | Type | Severity | Symptom | Root cause | Fix | Files | Seen |
|---|---|---|---|---|---|---|---|
| BUG-033 | ซ้ำ-กลับมา (BUG-018) | high | Interruption selector shows/stores raw trailing-space names; `deductTechnicians`/`restoreTechnicians` miss them → release no-ops, tech on two records with success toast. | Selector uses `t.Name` raw; pulled lists are raw while target reads are trimmed. | Trim at the selector and normalize both sides in deduct/restore; store parsed `pulled_techs`. **[fixed (R4 Task 6, 38c4ebd)]** | InterruptionTechSelector.jsx, workOrderInterruptionHandlers.js | 1 |
| BUG-034 | ผลข้างเคียง (BUG-003) | medium | Repair-only release sets `released:true` but `targetSnapshot` is null; a source-save failure cannot compensate the RR → tech on neither. | Compensation only captures a WO target snapshot. | Capture the pre-release RR row+version and compensate via the repair API; warn on failure. **[fixed (R4 Task 6, 38c4ebd + 19cfcad)]** | workOrderInterruptionHandlers.js | 1 |
| BUG-035 | ผลข้างเคียง (BUG-003) | high | Concurrent stop: winner returns techs to source; loser's conflict path re-adds them to the target → double assignment. | Compensation runs even when the fresh source shows the entry already stopped by the winner. | Compensate only when the fresh source lacks the pulled techs / the entry is still active; otherwise skip. **[fixed (R4 Task 6, 38c4ebd)]** | workOrderInterruptionHandlers.js | 1 |
| BUG-036 | ผลข้างเคียง (BUG-011) | medium | A provably deleted RR target sets `skipped`, suppressing the source-tech restore and success toast; tech on neither record. | `TARGET_NOT_FOUND` is folded into the transient `skipped` flag. | Separate `targetMissing` from `skipped`; allow source restore when the target is provably gone. **[fixed (R4 Task 6, 38c4ebd)]** | workOrderInterruptionHandlers.js | 1 |
| BUG-037 | ผลข้างเคียง (BUG-013) | medium | A deleted source row throws on the bare `get()`, falls back to the stale snapshot, CAS conflicts → deletes the just-created WO. | Link helper does not use `readLiveSourceJobResult`/missing detection. | Treat missing source/log as `{ok:true, skipped:true}`; only roll back on a real link-write failure. **[fixed (R4 Task 6, 38c4ebd)]** | workOrderSubmitHandlers.js | 1 |
| BUG-038 | ซ้ำ-กลับมา (BUG-011) | medium | `target_req_id` may be a `request_no`; by-id lookup misses → TARGET_NOT_FOUND although the RR exists → wrong skip/compensation. | Resolver only queries `id`. | Resolve by id **or** request_no (list fallback); classify missing only when both miss. **[fixed (R4 Task 6, 38c4ebd + 19cfcad)]** | workOrderInterruptionHandlers.js | 1 |
| BUG-039 | ใหม่ | medium | Target WO absent from `allJobs` resolves to no target with no skip reason → success toast and source restore while the target keeps the techs. | No by-id fetch / no `woSkipped` when the snapshot misses. | Fetch the target WO by id; if unresolved, set skipped/reason so no false success. **[fixed (R4 Task 6, 38c4ebd + 19cfcad)]** | workOrderInterruptionHandlers.js | 1 |
| BUG-040 | ใหม่ | medium | Interruption fallback selector ignores availability; a busy tech can be pulled to a target without release. | Availability map is not passed to the interruption modal/start. | Pass the map, filter/disable busy techs, and block start for a busy selection. **[fixed (R4 Task 6, 38c4ebd + 19cfcad)]** | WorkOrdersInterruptionModal.jsx, InterruptionTechSelector.jsx, workOrderInterruptionHandlers.js | 1 |
| BUG-041 | ใหม่ | medium | Link accepts a log already stopped/deleted; the created WO keeps pulled techs while the source already restored them. | Only the log id is checked, not `isStoppedInterruptionLog`/active. | Require an active, unlinked log; otherwise treat as link failure (G4 rollback/warn). **[fixed (R4 Task 6, 38c4ebd)]** | workOrderSubmitHandlers.js | 1 |
| BUG-042 | ใหม่ | low | Closing an active interruption at a back-dated completion before its start writes `end_time < start_time`, duration 0, inverted UI. | `closeActiveInterruptionsAt` stamps unconditionally. | Clamp `end_time` to the log start (or skip closing) when the completion is earlier. **[fixed (R4 Task 6, 38c4ebd)]** | workOrderInterruptions.js | 1 |
| BUG-043 | ผลข้างเคียง (BUG-005/025) | medium | A stale edit opened on COMPLETED writes completion metrics back onto a row another device cancelled. | The completion-copy guard skips cleared keys (`undefined`) and `isFinishedStatusValue(CANCELLED)` is true; no explicit "live cancelled → clear" branch. | If the live/merged status is CANCELLED and the snapshot was completed, apply `REOPEN_CLEAR_FIELDS`; never emit completion meta for CANCELLED. **[fixed (R4 Task 7, 26df605)]** | workOrderEdit.js, api/entities.js | 1 |
| BUG-044 | ซ้ำ-กลับมา (BUG-012) | medium | Edit save bypasses the unknown-repair-list guard; it assigns a tech who is active on an RR. | Only create/quick status call `resolveTechnicianAvailabilityWarning`; edit passes `repairsLoaded` but never uses it. | Pass `repairsError` and block technician-assigning edit saves when the list is unknown. **[fixed (R4 Task 7, 26df605)]** | workOrderEdit.js, WorkOrders.jsx | 1 |
| BUG-045 | ซ้ำ-กลับมา (BUG-008) | medium | Manual back-dated interruption lands on a row another device just completed (stale snapshot guard only). | No finished re-check after the live read. | Re-check `isFinishedStatusValue` after every live read and abort with a warning. **[fixed (R4 Task 7, 26df605)]** | workOrderInterruptionHandlers.js | 1 |
| BUG-046 | ใหม่ (product decision) | medium | A daily-log technician edit replaces the whole list and drops a concurrent addition. | `effectiveTechs = userEditedTechs ? selectedTechs : liveTechs`. | Approved: delta merge on the live list (same as edit modal); update the test-locked replacement intentionally. **[fixed (R4 Task 7, 26df605)]** | workOrderDailyLogHandlers.js | 1 |
| BUG-047 | ผลข้างเคียง (BUG-021) | low | `resolveMergedTechnicianStatus` flips WAITING_TECH→IN_PROGRESS after history merge; saved history ends with an open WAITING_TECH segment. | Status changed without closing/appending the timeline. | When the resolver flips, close/append the history entry with the same timestamp. **[fixed (R4 Task 7, 26df605)]** | workOrderEdit.js | 1 |
| BUG-048 | ใหม่ (product decision) | medium | CANCELLED row can be set to COMPLETED from the dropdown/daily log; completion spans the cancelled interval and drops the cancel reason. | No cancelled→completed guard; `isFreshCompletion` treats CANCELLED as fresh. | Approved: block COMPLETED on CANCELLED; require reopen first. **[fixed (R4 Task 7, 26df605)]** | workOrderSubmitHandlers.js, WorkOrdersDailyLogModal.jsx, WorkOrdersEditModal.jsx | 1 |
| BUG-049 | ซ้ำ-กลับมา (BUG-023) | low | Quick status and complete show a generic conflict/raw missing error for a deleted row instead of "ถูกลบไปแล้ว". | They use a bare live-read fallback, not the missing-row signal. | Use `readLiveSourceJobResult`/strict missing detection; warn and close/clear. **[fixed (R4 Task 7, 26df605)]** | workOrderSubmitHandlers.js | 1 |
| BUG-050 | ผลข้างเคียง (BUG-001) | medium | A Comment starting with `{` but not valid JSON loses its daily-log tag on decode; deletes write no tombstone. | Both decoders skip tag extraction for any brace-leading Comment; tombstone helper returns unchanged on JSON parse failure. | Always try the tag (then JSON); write the `[]` tombstone for brace non-JSON; prefer the tag in getJobDailyLogs. **[fixed (R4 Task 8, f89d5ec)]** | api/entities.js, workOrderNormalize.js | 1 |
| BUG-051 | ผลข้างเคียง (BUG-023) | low | `useEntity.remove` updates state but not `dataRef`; a failed post-delete reload lets a later failed save re-add the ghost. | `remove` uses `setData`, not `commitData`. | Use `commitData` in `remove` so ref/state cannot diverge. **[fixed (R4 Task 8, f89d5ec)]** | hooks/useEntity.js | 1 |
| BUG-052 | ซ้ำ-กลับมา (BUG-002) | medium | In "show deleted" mode `effectiveTotal` equals the deleted-only count, so the sheet overwrite confirm is dead again. | Total follows the current visibility mode, not the full sheet set. | Pass the full sheet total (independent of `showDeleted`) for the confirm. **[fixed (R4 Task 8, f89d5ec + bc6572d)]** | WorkOrdersRecords.jsx, WorkOrders.jsx | 1 |
| BUG-053 | ผลข้างเคียง (BUG-023) | low | A transport 404 ("404 Not Found") is classified as a deleted row; the edit modal closes and discards input. | `isMissingRowError`'s message regex matches any 404; `readLiveSourceJobResult` trusts it. | Use a strict row-level predicate (PGRST116 / row-not-found text) in WO paths; keep transient 404s as errors. **[fixed (R4 Task 8, f89d5ec + bc6572d)]** | workOrderLiveSource.js, workOrderEdit.js | 1 |
| BUG-054 | ซ้ำ-กลับมา (BUG-018) | low | Create modal compares raw registry names; a prefilled trimmed tech shows unchecked and duplicates on click. | BUG-018 fixed edit/daily-log only; create still uses raw `tech.Name`. | Compare/toggle trimmed names; normalize `selectedTechs` in `startJob`. **[fixed (R4 Task 7, 26df605)]** | WorkOrdersCreateModal.jsx, workOrderSubmitHandlers.js | 1 |
| BUG-055 | ใหม่ | low | A second stale cancel dialog appends a duplicate cancel log and overwrites the reason. | `confirmCancelJob` has no already-CANCELLED no-op. | After the live read, no-op + info when the row is already CANCELLED. **[fixed (R4 Task 7, 26df605)]** | workOrderDailyLogHandlers.js | 1 |

### Round 4 decisions

- **BUG-046:** delta merge (preserve concurrent technician additions) — approved.
- **BUG-048:** block `CANCELLED → COMPLETED`; require reopen first — approved.

### Round 4 refuted

- I8 (second active interruption): the modal renders stop-only while an active log exists; concurrent starts are serialized by CAS. No fix.
- P4 (SQLite timestamp UTC/local divergence): no app writer produces that shape in the duration/SLA path. No fix.

### Round 4 fix tasks

- Task 6: BUG-033–042 (interruptions).
- Task 7: BUG-043–049, 054, 055 (edit/status/create/cancel).
- Task 8: BUG-050–053 (persistence/export/shared).

### Task 6 (Round 4) — interruptions (2026-12-14)

Bugs: BUG-033..042. Commit `38c4ebd`, review fix `19cfcad`.
Why: one normalized technician boundary, one compensation helper for WO/RR, target lookup by id or
request_no with a list fallback, availability excludes the source WO + linked RR, and a
stopped/deleted link follows G4.
Review: APPROVE after one fix round. Full suite green; lint 0 errors; build clean.

### Task 7 (Round 4) — edit/status/create/cancel (2026-12-14)

Bugs: BUG-043..049, 054, 055. Commit `26df605`.
Why: explicit live-cancelled clearing for stale completed edits; fresh availability + planned-transfer
exemption; live finished re-check; approved daily-log delta merge; history close/append on the status
flip; block CANCELLED→COMPLETED; strict missing-row messages; trimmed create names; already-cancelled
cancel no-op.
Review: APPROVE, no findings. Full suite green; lint 0 errors; build clean.

### Task 8 (Round 4) — persistence/export/shared (2026-12-14)

Bugs: BUG-050..053. Commit `f89d5ec`, review fix `bc6572d`.
Why: daily tags are always parsed (brace non-JSON included) and a delete writes a tombstone;
`useEntity.remove` keeps dataRef in sync; sheet overwrite compares against the full non-deleted
export set; missing-row detection is strict about row-level signals so transport 404s do not
discard the form.
Review: APPROVE after one fix round. Full suite green; lint 0 errors; build clean.


---

## Round 5 re-hunt registry (2026-12-15)

Re-hunt after the 23 Round-4 fixes: 5 finders → 4 verifiers. **28 confirmed, 0 refuted**.

| ID | Type | Severity | Symptom | Root cause | Fix | Files | Seen |
|---|---|---|---|---|---|---|---|
| BUG-056 | ผลข้างเคียง (BUG-035) | medium | Concurrent stop with winner's pool return re-adds the pulled tech to the target. | winnerRestoredToSource only checks source-restored winner, not `returned_to_pool`. | Skip target compensation when the fresh entry is already stopped (any winner outcome). **[fixed (R5 Task 9, 3693fb4): target compensation is skipped when the fresh entry is already stopped, regardless of the winner tech placement (source/pool).]** | workOrderInterruptionHandlers.js | 1 |
| BUG-057 | ใหม่ | medium | Failed target-WO rollback during interruption start is silent; source rollback leaves tech on both. | Target rollback catch is console.warn only. | Surface a compensation warning naming techs (or adopt live target) before source rollback. **[fixed (R5 Task 9, 3693fb4): a failed target rollback adopts the live target or emits a compensation warning naming the pulled techs before restoring the source.]** | workOrderInterruptionHandlers.js | 1 |
| BUG-058 | ซ้ำ-กลับมา (BUG-036) | medium | Target deleted between live read and CAS yields RECORD_CONFLICT → skipped, source techs not restored. | Zero-row CAS is mapped to conflict, not a missing target. | After zero-row target CAS, re-read; missing → targetMissing (restore source). **[fixed (R5 Task 9, 3693fb4): a zero-row target CAS re-reads the target; a missing target becomes targetMissing so source techs are restored.]** | workOrderInterruptionHandlers.js | 1 |
| BUG-059 | ซ้ำ-กลับมา (BUG-012/040) | medium | Interruption start ignores unknown repair-list state. | resolveTechnicianAvailabilityWarning called without repsLoaded/repairsError; WorkOrders omits repairsError. | Forward both and block when the list is unknown. **[fixed (R5 Task 9, 3693fb4): repairsLoaded/repairsError are forwarded to startInterruption and block pulling techs while the list is unknown.]** | workOrderInterruptionHandlers.js, WorkOrders.jsx | 1 |
| BUG-060 | ซ้ำ-กลับมา (BUG-036) | medium | Deleted RR still present in stale list → readLiveRepairRequest returns snapshot → CAS conflict → source not restored. | readLiveRepairRequest swallows missing-row errors into the snapshot. | Detect missing/null as targetMissing; classify before update. **[fixed (R5 Task 9, 3693fb4): readLiveRepairRequest returns a missing sentinel for missing/null reads; release classifies it targetMissing and restores source techs.]** | workOrderInterruptionHandlers.js | 1 |
| BUG-061 | ผลข้างเคียง (BUG-039/036) | medium | Target WO proved missing by list() still sets TARGET_READ_FAILED, blocking source restore. | Snapshot-absent branch does not track an authoritative list miss. | Treat a successful list miss as targetMissing; keep READ_FAILED only for transient errors. **[fixed (R5 Task 9, 3693fb4): an authoritative list miss sets targetMissing instead of TARGET_READ_FAILED; transient failures stay conservative.]** | workOrderInterruptionHandlers.js | 1 |
| BUG-062 | ใหม่ | medium | Pending RR task wrapper `req-…` treated as a raw RR → approve/update fail. | readLiveRepairRequest/startInterruption do not unwrap `raw`/`reqId`. | Normalize wrapper at the boundary; use the real RR id. **[fixed (R5 Task 9, 3693fb4): pending RR wrappers are unwrapped (raw/reqId) before the live read; approve/update use the real RR id.]** | workOrderInterruptionHandlers.js, workOrderPendingMachines.js | 1 |
| BUG-063 | ซ้ำ-กลับมา (BUG-042) | low | Stop writes end_time < start_time when the log start is in the future (clock skew). | buildStoppedSourceJob clamps duration but not end_time/resumed_at. | Clamp end_time/resumed_at to the start (same rule as closeActiveInterruptionsAt). **[fixed (R5 Task 9, 3693fb4): stop clamps end_time/resumed_at to the log start, matching closeActiveInterruptionsAt.]** | workOrderInterruptionHandlers.js | 1 |
| BUG-064 | ผลข้างเคียง (BUG-039) | low | Create-from-interruption exemption ignores the source WO's linked RR, blocking free prefill. | ignoreBusyJobIds/freeInitialTechs only include the source WO id. | Include the resolved linked repair id. **[fixed (R5 Task 9, 3693fb4): the source linked repair id is included in the create-from-interruption prefill and startJob exemption.]** | workOrderSubmitHandlers.js, WorkOrders.jsx | 1 |
| BUG-065 | ใหม่ | low | Cancelling a completed linked WO leaves completed_at/duration meta on the linked RR. | Reverse-sync clear branch requires !nextIsFinished. | Clear RR completion metrics when leaving COMPLETED (including CANCELLED). **[fixed (R5 Task 9, 3693fb4): reverse sync clears RR completed_at/completed_by/duration meta when leaving COMPLETED for CANCELLED/other finished statuses.]** | modules/repair/repairLifecycle.js | 1 |
| BUG-066 | ใหม่ | high | Edit plans transfers from raw editTechs, releasing a technician from another WO on a comment-only edit; guard uses live while transfers use raw. | Transfers are planned before the effective technician delta. | Derive the effective assignment delta once; transfer only technicians this save adds; guard the same list. **[fixed (R5 Task 10a, 5239ce7): shared `resolveEditTechnicianDelta` derives effective/added/removed once; transfers plan only effective-added techs and the guard uses the same list.]** **[fixed (R5 Task 10a, 5239ce7): effective technician delta drives transfers and the availability guard; untouched technicians are not transferred.]** | workOrderEdit.js | 1 |
| BUG-067 | ใหม่ | medium | Stale COMPLETED edit closes an interruption started after a concurrent reopen. | Interruption closure runs on snapshot isCompleted before the live status merge. | Close/recompute only when the final merged status is still COMPLETED; preserve live active logs. **[fixed (R5 Task 10a, 5239ce7): completion interruption closure/recompute runs only when the preview final merged status is still COMPLETED; otherwise the live logs are preserved.]** **[fixed (R5 Task 10a, 5239ce7): completion interruption closure only runs when the final merged status is still COMPLETED; live active logs are preserved after reopen.]** | workOrderEdit.js | 1 |
| BUG-068 | ใหม่ | medium | Complete dialog re-completes a row another device already completed, overwriting end/duration/by. | Live read checks CANCELLED only, not COMPLETED. | Abort with an already-completed warning when the live row is COMPLETED. **[fixed (R5 Task 10a, 5239ce7): completeJob aborts with the 'จบงานแล้ว' warning when the live row is already COMPLETED.]** **[fixed (R5 Task 10a, 5239ce7): completeJob aborts with a warning when the live row is already COMPLETED.]** | workOrderSubmitHandlers.js | 1 |
| BUG-069 | ผลข้างเคียง (BUG-014) | medium | Edit-transfer rollback restores the source row but not the release-triggered repair/PM syncs. | Rollback saves the source snapshot without re-running its syncs. | Re-run the corresponding sync from the restored row (or defer release syncs until the target commits). **[fixed (R5 Task 10a, 5239ce7): successful rollback restores re-run WO→repair/WO→PM or repair→WO syncs from the restored source row.]** **[fixed (R5 Task 10a, 5239ce7): successful edit-transfer rollback re-runs the corresponding repair/PM sync from the restored row.]** | workOrderEdit.js | 1 |
| BUG-070 | ซ้ำ-กลับมา (BUG-044) | medium | Edit unknown-list guard only runs when a tech is added; a status transition to IN_PROGRESS with existing techs skips it. | guardAddedTechs compares to live and is empty for existing techs. | Guard any save that leaves active assigned technicians under an unknown list/busy check. **[fixed (R5 Task 10a, 5239ce7): the guard runs for the effective final list whenever the final merged status is active (including WAITING_PARTS→IN_PROGRESS), using the fresh map.]** **[fixed (R5 Task 10a, 5239ce7): the availability/unknown-list guard runs for any save that leaves active assigned techs, including status transitions.]** | workOrderEdit.js | 1 |
| BUG-071 | ผลข้างเคียง (BUG-021) | medium | Status dropdown away-and-back leaves statusTouched=true, overwriting a concurrent completion. | statusTouched is not reset when the final status equals the baseline. | Treat deliberate edit only when the canonical final status differs from _prevStatus. **[fixed (R5 Task 10a, 5239ce7): statusEdited requires canonical final status ≠ canonical `_prevStatus`; dropdown handlers reset statusTouched when returning to the baseline and concurrent completion is adopted.]** **[fixed (R5 Task 10a, 5239ce7): statusTouched only counts when the final canonical status differs from the baseline; away-and-back adopts live completion.]** | workOrderEdit.js, WorkOrders.jsx, WorkOrdersEditModal.jsx | 1 |
| BUG-072 | ซ้ำ-กลับมา (BUG-044) | medium | Daily-log save bypasses availability/unknown-repair guard. | saveDailyLog never calls resolveTechnicianAvailabilityWarning; modal lacks repairsError. | Pass repairsError/repairsLoaded and guard effective technician/status changes before save. **[fixed (R5 Task 10b, 82f018d): daily-log save passes repairsError and runs the shared availability guard on effective tech/status changes (excluding current WO/linked RR).]** | workOrderDailyLogHandlers.js, WorkOrders.jsx, WorkOrdersDailyLogModal.jsx | 1 |
| BUG-073 | ใหม่ | medium | Deleting a daily log leaves the open modal's status/techs stale; next save re-completes/reassigns from the old snapshot. | deleteDailyLog updates only dailyLogJob. | Resync modal state from the returned payload or close/remount the modal. **[fixed (R5 Task 10b, 82f018d): after a successful daily-log delete the modal status/tech draft state resyncs from the returned payload (no re-complete on next save).]** | workOrderDailyLogHandlers.js, WorkOrders.jsx | 1 |
| BUG-074 | ใหม่ | medium | Deleting a reopen daily log cannot restore completion from decoded rows (DateEnd/EndTime only). | Restore predicate requires EndTimestamp/EndDate. | Accept DateEnd/EndTime or normalize the captured completion snapshot. **[fixed (R5 Task 10b, 82f018d): completion snapshot/restore accepts DateEnd/EndTime (decoded rows) as valid completion evidence.]** | workOrderDailyLogHandlers.js | 1 |
| BUG-075 | ซ้ำ-กลับมา (BUG-049) | low | Post-live-read deleted rows on quick/complete/daily/cancel/interruption return generic/raw errors. | Shared post-save deleted-row mapper missing outside edit. | Use one shared mapper to show 'ถูกลบไปแล้ว' and close/clear the stale modal. **[fixed (R5 Task 10a, 5239ce7): quick status/complete catch blocks map strict missing-row OR RECORD_CONFLICT+missing probe to the deleted-row warning and close/clear the complete modal.]** **[partially fixed (R5 Task 10a, 5239ce7): quick status and complete have strict deleted-row handling; daily log/cancel/interruption remain in Task 10b.]** **[fixed (R5 Task 10b, 82f018d + 50d7458): shared strict deleted-row mapper now covers quick/complete, daily-log save/delete, cancel, and interruption start/stop/add/delete including retry-exhausted conflicts.]** | workOrderSubmitHandlers.js, workOrderDailyLogHandlers.js, workOrderInterruptionHandlers.js | 1 |
| BUG-076 | ซ้ำ-กลับมา (BUG-026) | low | Duplicate-ID retry ignores WO_ID so it recomputes the same Job ID. | generateJobId reads Job_ID/Job ID/job_id/id, not WO_ID. | Include WO_ID/wo_id (or normalize the fresh list) and test decoded rows. **[fixed (R5 Task 10b, 82f018d): generateJobId includes WO_ID/wo_id so the duplicate-ID retry advances on decoded rows.]** | api/entities.js | 1 |
| BUG-077 | ซ้ำ-กลับมา (BUG-052) | medium | Sheet showDeleted mode bypasses the overwrite confirm when deleted rows >= active rows. | Count comparison across disjoint populations. | Force confirm when the selection is not the complete non-deleted export (e.g. showDeleted or row-identity check). **[fixed (R5 Task 10b, 82f018d): GoogleSheetSyncButton gets an additive forced-confirm/subset flag; showDeleted mode always confirms; full active list does not.]** | WorkOrdersRecords.jsx, GoogleSheetSyncButton.jsx | 1 |
| BUG-078 | ผลข้างเคียง (BUG-053) | medium | Deleted source repair during edit is misclassified as deleted WO and discards the form. | isMissingWorkOrderRowError matches repair not-found messages; fallback absolute update throws. | Scope missing-row mapping to WO errors; treat missing repair source as released/skip; never downgrade to unguarded update after updateRepairFn. **[fixed (R5 Task 10a, 5239ce7): missing/null live source repair skips release with a warning; absolute repair update only runs without updateRepairFn; repair errors are tagged and excluded from deleted-WO mapping.]** **[fixed (R5 Task 10a, 5239ce7): missing source repair is treated as already released/skipped; no unguarded absolute update after updateRepairFn; deleted-WO mapping scoped to WO errors.]** | workOrderEdit.js, workOrderLiveSource.js | 1 |
| BUG-079 | ซ้ำ-กลับมา (BUG-022) | medium | Cross-device reverse-sync retry re-applies a stale WO snapshot and re-completes a reopened repair. | Per-browser queue; retry re-reads only the repair. | On conflict, fail closed or re-read/validate the live WO before rebuilding a status patch. **[fixed (R5 Task 9, 3693fb4): on conflict the sync fails closed when the live repair is newer than the work-order snapshot; stale status patches are not retried.]** | modules/repair/repairLifecycle.js | 1 |
| BUG-080 | ผลข้างเคียง (BUG-053) | low | Repair reverse-sync still treats transport 404 as a missing row and silently drops the sync. | Shared repair sync uses broad isMissingRowError. | Use a strict row-level missing predicate in repair sync reads/writes. **[fixed (R5 Task 9, 3693fb4): shared repair sync uses the strict row-level missing-row helper; transport 404s are no longer silently dropped.]** | modules/repair/repairLifecycle.js, repairWorkOrderSync.js | 1 |
| BUG-081 | ซ้ำ-กลับมา (BUG-024) | medium | Availability checks are non-atomic stale snapshot reads across devices; true cross-device exclusion needs server claim. | No server-side technician lock/transaction; daily-log save has no guard. | Client: fresh read + daily-log guard; full guarantee: server-side technician claim/constraint (needs schema/API approval). **[DEFERRED — server-lock protocol redesign needed; client guards remain; not deployed in Round-5 deploy branch]** | workOrderSubmitHandlers.js, workOrderEdit.js, workOrderDailyLogHandlers.js, server | 1 |
| BUG-082 | ใหม่ | medium | Deep-link accept failure still auto-approves the RR and redirects away, losing the error toast. | Catch/liveRead.missing/logIdx===-1 still call routeAfterAccept with auto-approve+redirect. | Skip auto-approve/redirect on failure/missing; surface approval failure. **[fixed (R5 Task 10b, 82f018d): failed/missing deep-link accept no longer auto-approves the RR or redirects; approval failure is surfaced.]** | WorkOrders.jsx | 1 |
| BUG-083 | ใหม่ | medium | Technician/KPI/user/cylinder load failures are silently swallowed and wipe the technician list. | Promise.allSettled rejections ignored; falls back to [] and writes localStorage. | Surface via banner/retry, keep current list on refresh failure, don't overwrite storage with []. **[fixed (R5 Task 10b, 82f018d): loadTechData inspects allSettled rejections, reports via dataLoadErrors with retry, preserves the current list on refresh failure, avoids overwriting localStorage with [], and distinguishes load failure from all-busy in the create modal.]** | workOrderTechHandlers.js, WorkOrders.jsx | 1 |

### Round 5 stop conditions

- Recurrence rule triggered: BUG-036 and BUG-044 classes reappeared on multiple paths in Round 5 (3 each); BUG-022, BUG-026, BUG-035, BUG-042, BUG-049, BUG-052 also reappeared.
- BUG-081 requires a server-side technician claim/constraint (schema/API change) to guarantee cross-device 1-tech-1-machine; requires approval.
- BUG-079 cross-device reverse-sync needs a shared repair-sync decision (fail-closed / live WO re-read).

### Round 5 decisions (2026-12-15)

- **BUG-081:** approved a server-side technician claim/constraint to guarantee cross-device
  1-tech-1-machine; client-side guards remain as first-line defense.
- **BUG-065/079/080:** shared repair module fixes approved.
- Round 4 (23 bugs) merged and deployed from `3d9d8ca`; CI run in progress at decision time.

### Task 9 (Round 5) — interruption + shared repair sync (2026-12-15)

Bugs: BUG-056..065, 079, 080. Commit `3693fb4`.
Why: one release-compensation rule (skip on a settled stop), target lookup/missing authority, wrapper
unwrapping, clamped stop time, linked-RR exemption, clear RR completion on cancel, fail-closed
stale reverse sync, strict row-level missing helper shared with WO paths.
Review: APPROVE, no findings. Full suite 3215 tests; lint 0 errors; build clean.

### Task 10a (Round 5) — edit/complete/status fixes (2026-12-15)

Bugs: BUG-066..071, 075, 078. Commit `5239ce7`.
Why: one effective technician delta/status preview shared by transfers, availability guard and
completion closure; live-completion guards for complete dialog and status away-and-back; rollback
re-runs restart syncs; deleted-row mapper for quick/complete; repair errors no longer map to the
deleted-WO flow.
Verification: Full suite 3238 tests; lint 0 errors; build clean.

### Task 10a (Round 5) — edit/complete/status (2026-12-15)

Bugs: BUG-066..071, 075 (partial), 078. Commit `5239ce7`.
Review: APPROVE, no findings. Full suite 3238 tests; lint 0 errors; build clean.

### Task 10b (Round 5) — daily-log, retry, sheet, deep-link, load errors (2026-12-15)

Bugs: BUG-072..077, 075 remainder, 082, 083. Commits `82f018d`, review fix `50d7458`.
Review: APPROVE after one fix round. Full suite green; lint 0 errors; build clean.

### Round 6 outcome — BUG-081 server-side lock deferred (2026-12-15)

Round 6 re-hunt on the server-lock branch found critical design gaps in the first claim protocol
(holder id alias mismatch `Job_ID` vs row `id`, claim-before-save stale eviction, missing lock
lease/token, rollback reclaim gaps, no-target/delete-daily-log lock gaps, plus legacy-status scan
gaps). Decision: **defer BUG-081** and ship the other 27 Round-5 fixes first.

- `fix/workorders-r5-deploy` (this branch, from `80974bc`) contains Round-5 Tasks 9, 10a, 10b
  only (BUG-056..080 excluding BUG-081; 27 bugs).
- The server-lock work (Tasks 11a/11b/11c) remains on branch `fix/workorders-r5` for a future
  protocol redesign (lease/token + canonical holder alias + atomic transfer).
- BUG-081 stays open/deferred; client-side availability guards from Tasks 9/10a/10b remain active.
- Migration `0014_technician_locks.sql` was NOT applied to production and is not part of this
  deploy.

### Root-cause fix A-23 — linked repair ProblemCause clear (2026-12-17)

- `[A-23]` อาการ: เคลียร์ `ProblemCause` บน repair-linked WO แล้ว `problem_cause` / PROD meta ของ linked repair ยังเป็นค่าเดิม
- Root cause + ประเภท: `buildPatch` ใช้ truthy check รวม "ไม่ได้ส่ง cause" กับ "ส่งค่าว่างเพื่อเคลียร์" และอัปเดตเฉพาะ top-level cause ไม่ซิงก์ `<!--PROD:...-->` meta (state/condition handling + dual-key drift)
- จุดแก้: `src/modules/repair/repairLifecycle.js` `syncWorkOrderToRepairRequestNow` (`buildPatch`)
- Regression tests: `src/modules/repair/repairLifecycle.test.js` — `A-23 regression` 6 cases + `A-23 characterization` 1 case
- รอบลูป: 0 (ไม่มีการวนซ้ำ; review fixes: ใช้ `buildRepairProblemDescriptionMeta`, รองรับ meta drift, เพิ่ม assertions)
- เหตุผลที่ไม่กลับมา: explicit empty vs omitted ถูกแยกด้วย `hasCauseField`; เขียนทั้ง top-level `problem_cause` และ PROD meta (ลบ key เมื่อค่าว่าง) และมี revert-check พิสูจน์ว่า test จับบัคได้
- Commit: branch `fix/old-repeat-rootcause-20261217` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-23\\]'`)

### Root-cause fix A-18 — reopen CANCELLED/REJECTED after COMPLETED (2026-12-17)

- `[A-18]` อาการ: `COMPLETED → CANCELLED → IN_PROGRESS` ยังค้าง `completed_at`/`completed_by`/duration meta/interruption logs
- Root cause + ประเภท: `isReopeningFromCompleted` เช็กเฉพาะ previous status `COMPLETED`; สูญเสียประวัติ completion เมื่อผ่าน `CANCELLED`/`REJECTED` (state/condition handling + duplicated rule across modal/quick)
- จุดแก้: `src/features/workorders/RepairRequests.jsx` — pure helpers `hasCompletionArtifacts` / `isReopeningCompletedRecord` ใช้ทั้ง `submit` และ `quickRepairStatus`
- Regression tests: `RepairRequestsView.test.jsx` — 2 A-18 regression + 1 characterization
- รอบลูป: 0; revert-check: source revert fail 2 regression / characterization pass, restore pass 3
- เหตุผลที่ไม่กลับมา: ตรวจ completion artifacts (completed_at/by, meta durations, COMPLETED history) และใช้ helper เดียวทั้ง 2 path; existing active rows ที่ไม่เคย complete ยังคง interruption meta เดิม
- Commit: branch `fix/old-repeat-a18-reopen-metrics` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-18\\]'`)

### Root-cause fix A-26 — LINE Notify complete error reporting (2026-12-17)

- `[A-26]` อาการ: LINE Notify complete HTTP non-2xx ถูกตีเป็น skipped/no recipient (HTTP 200) ทำให้ error/status หาย
- Root cause + ประเภท: `complete` branch คืนเฉพาะ `{ok:Boolean(res.ok)}` ไม่มี `error`; error push อาศัยตัวแปรจาก catch เท่านั้น (error handling / branching mismatch กับ `new_repair`)
- จุดแก้: `functions/api/line-dispatch.js` — shared `sendRepairLineNotify` + `applyRepairLineNotifyOutcome` ใช้ทั้ง `complete` และ `new_repair`
- Regression tests: `functions/api/line-dispatch-complete-notify.regression.test.js` — 1 regression (non-2xx + claim release + retry) + 1 characterization (2xx success)
- รอบลูป: 0; revert-check: source revert fail regression 1 / characterization pass, restore pass 2
- เหตุผลที่ไม่กลับมา: shared helper คืน `LINE Notify HTTP ${res.status}` สำหรับ non-2xx, push error เสมอ, ไม่ set skipped เมื่อมี errors; claim ถูก release และ retry ได้
- Commit: branch `fix/old-repeat-a26-line-notify-complete` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-26\\]'`)

### Root-cause fix A-19 — Settings test buttons dirty flag (2026-12-17)

- `[A-19]` อาการ: ปุ่มทดสอบ Telegram/LINE save settings แต่ไม่ clear `dirtySectionsRef` ทำให้ realtime/focus reload ข้าม section ถาวร
- Root cause + ประเภท: duplicate save handlers (`handleTestTg`/`handleTestLine`) persist cloud settings without clearing dirty flag used by `reloadSettings` (state/guard inconsistency)
- จุดแก้: `src/features/settings/SettingsPage.jsx` — clear `dirtySectionsRef.current.tg/.line` หลัง save สำเร็จใน test handlers
- Regression tests: `SettingsPage.guards.test.jsx` — A-19 success reload (2) + failed save keeps draft (2)
- รอบลูป: 0; revert-check: source revert fail 2 success-path regressions; restore pass
- เหตุผลที่ไม่กลับมา: flags ถูก clear หลัง await save เท่านั้น (failed save ยัง dirty) และมี test ครอบทั้ง success/failed paths
- Residual/รออนุมัติ: พบ pre-existing AGENTS §2.8 `setTgTesting(false)` / `setLineTesting(false)` อยู่นอก finally ใน handler เดียวกัน; ไม่แก้ใน diff นี้ (นอก scope A-19)
- Commit: branch `fix/old-repeat-a19-settings-test-dirty` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-19\\]'`)

### Root-cause fix A-12 — SparePartsTable 1-Click PR null handler (2026-12-17)

- `[A-12]` อาการ: ผู้ใช้มี spareparts add/edit แต่ไม่มี purchasing add กดปุ่ม 1-Click PR แล้วเกิด `TypeError` (handler เป็น null)
- Root cause + ประเภท: `SparePartsTable` gate ปุ่มด้วย `canMutate` เท่านั้น ไม่ตรวจว่า `handle1ClickPR` เป็น function (null handling / contract mismatch)
- จุดแก้: `src/features/spareparts/sparePartsTable.jsx` — `canOpen1ClickPR = canMutate && typeof handle1ClickPR === 'function'` ใช้กับ onClick/disabled/class/title
- Regression tests: `SparePartsQuickIssue.test.jsx` — A-12 regression (null handler disabled + safe click)
- รอบลูป: 0; revert-check fail regression/pass; full suite 420 files / 3667 tests passed; lint 0 errors; build clean
- Commit: branch `fix/old-repeat-a12-oneclick-pr-null` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-12\\]'`)

### Root-cause fix A-09 — StepAcknowledge normalized version fallback (2026-12-17)

- `[A-09]` อาการ: legacy row `updated_at=NULL` + `getById` ล้มเหลว → ใช้ normalized `snr.updated_at` ปลอมเป็น `expectedUpdatedAt` → false `SPARE_REQUEST_CLAIM_CONFLICT`
- Root cause + ประเภท: `expectedVersion` initialize จาก normalized prop `snr.updated_at` ก่อน live read และ catch `{}` คงค่าเดิม (state/fallback handling)
- จุดแก้: `src/components/repair/SpareNeedleFlow.jsx` — เริ่ม `expectedVersion = null`; ใช้ `storedUpdatedAt` จาก live read; fallback `snr.updated_at` เฉพาะเมื่อ API ไม่มี `getById`
- Regression tests: `SpareNeedleFlow.test.jsx` — A-09 regression (getById reject omits expectedUpdatedAt) + B9 characterization เดิม
- รอบลูป: 0; revert-check fail 1/pass; full suite 420/3668; lint 0 errors; build clean
- Residual: review ชี้ `catch {}` live-read failure pre-existing; Acknowledge ยังมี `expectedStatus:'PREPARED'` claim guard และ update throw เองเมื่อ conflict/row หาย; ไม่ขยาย diff
- Commit: branch `fix/old-repeat-a09-ack-version-fallback` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-09\\]'`)

### Root-cause fix A-06 — roster sync registry read error (2026-12-17)

- `[A-06]` อาการ: live technician registry อ่านไม่ได้ → `syncTechToNotifications` ใช้ local `techList` ต่อ และ mirror ทับ LINE/Telegram roster ทำให้ช่างที่ admin อื่นเพิ่มหาย
- Root cause + ประเภท: `readLiveTechnicianRegistry` collapse `error`/exception เป็น `null` เหมือนไม่มี registry (error handling / fallback state collapse)
- จุดแก้: `src/features/workorders/workOrderTechSync.js` — คืน `{ok,list,error}`; `!ok` abort พร้อม `{ok:false, errors:[{channel:'ALL',message}]}` ก่อน mirror
- Regression tests: `workOrderTechSync.test.js` — A-06 regression (registry error + channel success abort)
- รอบลูป: 0; revert-check fail/pass; full suite 420/3669; lint 0 errors; build clean
- Commit: branch `fix/old-repeat-a06-rostersync-registry-error` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-06\\]'`)

### Root-cause fix A-17 — StepComplete interruption log merge (2026-12-17)

- `[A-17]` อาการ: มี local closed interruption แล้วปิดงาน ขณะอีกอุปกรณ์เพิ่ม interruption log ใน linked WO → live log ใหม่หาย
- Root cause + ประเภท: `mergedInterruptions = closedInterruptions.length > 0 ? closedInterruptions : liveInterruptions` เลือกชุดเดียว ไม่ union (merge logic / lossy condition)
- จุดแก้: `src/features/repairflow/repairSteps.jsx` — pure helper `mergeInterruptionLogs(localClosed, live)` local closed ชนะ same id + append live-only; ใช้ใน `buildWoPayload`
- Regression tests: `stepComplete.test.jsx` — A-17 regression (local closed + live concurrent) + legacy live-only characterization เดิม
- รอบลูป: 0; revert-check fail/pass; full suite 420/3670; lint 0 errors; build clean
- Commit: branch `fix/old-repeat-a17-interruption-merge` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-17\\]'`)

### Root-cause fix A-21 — Sheet export hidden metadata + Tape5 (2026-12-17)

- `[A-21]` อาการ: Sheet export ออก `ImageFingerprint:`/`ImageEmbedding:`/`PO_RECEIVE:`/`Tape5:` ใน Remark/Note และคอลัมน์ `Tape5_No` ว่าง
- Root cause + ประเภท: exporter blacklist/prefix drift จาก writer metadata contract (missing prefixes + อ่าน `Tape5_No:` ผิดจาก `Tape5:`) — duplicated metadata contract
- จุดแก้: `src/utils/sheetExportConfigs.js` — เพิ่ม hidden prefixes (`ImageFingerprint:`, `ImageEmbedding:`, `Tape5:`, `PO_RECEIVE:`) + แก้ machines Tape5 getter อ่าน `Tape5:` พร้อม legacy `Tape5_No:` fallback
- Regression tests: `sheetExportConfigs.test.js` — A-21 regression 3 cases (Tape5/strip, sparepart image meta, PO_RECEIVE)
- รอบลูป: 0; revert-check fail/pass; full suite 420/3673; lint 0 errors; build clean
- Commit: branch `fix/old-repeat-a21-sheet-export-meta` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-21\\]'`)

### Root-cause fix A-05 — PMPlan live-read error fails open (2026-12-17)

- `[A-05]` อาการ: edit PMPlan ขณะ `PMPlanAPI.get` ล้มเหลวชั่วคราว → `fetchLivePMPlan` คืน null → save แบบไม่มี `expectedUpdatedAt` ทับข้อมูลผู้ใช้อื่น
- Root cause + ประเภท: `fetchLivePMPlan` catch ทุก error เป็น `null` (missing vs transient error collapse / error handling)
- จุดแก้: `src/features/pm/PMPlan.jsx` — ใช้ `isMissingRowErrorStrict`: missing row คืน null ได้; transient error rethrow เพื่อ fail closed
- Regression tests: `pmLiveReadBatch.regression.test.jsx` — A-05 regression (edit save rejects transient live read, no save)
- รอบลูป: 0; revert-check fail/pass; full suite 420/3674; lint 0 errors; build clean
- Commit: branch `fix/old-repeat-a05-pmplan-live-read` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-05\\]'`)

### Root-cause fix A-24 — org LINE Notify taskName injection (2026-12-17)

- `[A-24]` อาการ: non-admin org-token notify event แทรก `taskName` จาก client ลงข้อความ LINE Notify (spoof/ข้อความอิสระ)
- Root cause + ประเภท: guard assignment event อ่าน `body.taskName` ทั้งที่ contract ระบุข้อความต้องมาจาก live workorders row เท่านั้น (trust boundary / untrusted input)
- จุดแก้: `functions/api/line-notify.js` — ลบ `taskName` interpolation ออกจาก `effectiveNotifyText`
- Regression tests: `line-notify.test.js` — A-24 regression (newline/spoof taskName not in org-token message)
- รอบลูป: 0; revert-check fail/pass; full suite 420/3675; lint 0 errors; build clean
- Commit: branch `fix/old-repeat-a24-line-notify-taskname` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-24\\]'`)

### Root-cause fix A-16 — cylinder machine batch import UPDATE unguarded (2026-12-17)

- `[A-16]` อาการ: batch import จากเครื่องจักรอัปเดต cylinder ด้วย `saveWithImageFallback` แบบไม่มี version guard ทับข้อมูลที่ผู้ใช้อื่นแก้พร้อมกัน
- Root cause + ประเภท: `handleBatchImportCylinders` UPDATE branch ไม่ใช้ CAS จาก `existingCylinder.updated_at` (lost update / missing concurrency guard; ซ้ำ logic กับ single edit)
- จุดแก้: `src/features/cylinders/Cylinders.jsx` — helper `saveCylinderUpdateWithVersion` ใช้ร่วม batch import + single edit: มี version → `updateCylinderWithImageFallback({ expectedUpdatedAt })`; versionless legacy → `saveWithImageFallback`
- Regression tests: `cylindersLiveEdit.regression.test.jsx` — A-16 regression (batch import UPDATE เรียก `updateCas` ด้วย `CYL-V1`, ไม่เรียก unguarded save)
- รอบลูป: 1 (Standards §2.1 duplicated CAS dispatch → shared helper; rerun targeted 6×3, lint 0 errors, build clean, revert-check fail/pass)
- Full suite: 420/3676 passed; lint 0 errors (2174 warnings); build clean
- Commit: branch `fix/old-repeat-a16-cylinder-batch-cas` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-16\\]'`)

### Root-cause fix A-11 — PO part name change keeps stale Part_Code (2026-12-17)

- `[A-11]` อาการ: เปลี่ยนชื่ออะไหล่ใน PO เป็นชื่อใหม่ที่ไม่พบใน catalog แต่ `Part_Code` เดิมยังค้าง → `isNewCatalogPOItem` เห็นรหัสเดิมมีอยู่แล้ว ไม่สร้างอะไหล่ใหม่ และรับ stock ผูกผิดรายการ
- Root cause + ประเภท: `handleItemPartNameChange` ใช้ `part?.Part_Code || current.Part_Code` และสร้างรหัสใหม่เฉพาะ `!code` ทำให้ stale code บล็อกการสร้างรหัส; ซ้ำกฎเดียวกับ QuickSparePartPurchaseModal ที่แก้ไปแล้วแต่ diverge กัน (shared business rule drift)
- จุดแก้: `src/utils/inventory.js` — pure helper `resolvePartCodeForNameChange` (matched part คงรหัส/fallback ผู้เรียก; unmatched non-empty สร้างรหัสใหม่โดย exclude draft row; ว่างเคลียร์รหัส) ใช้ร่วม `Purchasing.jsx` + `QuickSparePartPurchaseModal.jsx`; `Purchasing` ไม่ส่ง fallbackCode จึงไม่ค้างรหัสเมื่อ matched part ไม่มีรหัส
- Regression tests: `PurchasingView.test.jsx` — A-11 regression (unmatched name → SP-002, clear → '') + characterization (matched part ใช้ SP-001, matched empty-code part เคลียร์ SP-999); `inventory.test.js` — helper 3 cases
- รอบลูป: 2 (Standards §2.1 duplicated rule → shared helper; Spec matched empty-code fallback → omit fallback in Purchasing + test; rerun targeted 88×3, lint 0 errors, build clean, revert-check fail/pass)
- Full suite: 420/3681 passed; lint 0 errors (2174 warnings); build clean
- Commit: branch `fix/old-repeat-a11-po-partname-code` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-11\\]'`)

### Root-cause fix A-08 — logout same-ms slot sibling revocation (2026-12-17)

- `[A-08]` อาการ: token สองตัวถูก mint ใน ms เดียวกันแต่คนละ slot (มี jti ต่างกัน); logout token slot สูงกว่าทำให้ sibling slot ต่ำกว่าถูก revoke ด้วย, และ logout slot ต่ำหลัง cutoff slot สูงไม่ revoke ตัวเองเพราะ marker อยู่คนละ key
- Root cause + ประเภท: `isTokenRevokedByEpoch` เทียบ `issuedAt` ตรง ๆ ระดับ slot แทน wall-clock ms bucket; marker key/prefix ใช้ exact iat ทำให้ same-ms siblings แยกกันไม่ตรง bucket (epoch ordering collision)
- จุดแก้: `functions/api/_auth.js` — `tokenIssuedAtBucket` แปลง slot-scale iat (`ms*4096+slot`) เป็น ms bucket (legacy/synthetic iat คงค่าเดิม), ใช้เทียบ revocation และใช้ใน marker key/prefix ร่วมกับ `jti`; token bucket เก่ากว่า revoked, ใหม่กว่า alive, bucket เดียวกันใช้ jti marker + legacy inclusive fallback/fail-closed เดิม
- Regression tests: `collision-revocation.regression.test.js` — A-08 regression (same-ms distinct slots: logout higher slot → sibling alive; logout lower slot ต่อ → ทั้งคู่ revoked)
- รอบลูป: 0; revert-check fail/pass; full suite 420/3682; lint 0 errors; build clean
- Review note: Standards แจ้ง judgement smells (magic threshold/legacy vs slot scale, test setup ซ้ำ) — ยอมรับเพราะเป็น input format boundary เดิมและไม่ใช่ hard violation; Spec compliant
- Commit: branch `fix/old-repeat-a08-logout-collision` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-08\\]'`)

### Root-cause fix A-07 — KPI modal/Settings save uses stale row versions (2026-12-17)

- `[A-07]` อาการ: เปิด KPI modal/Settings draft ค้างไว้แล้วผู้ใช้อื่นแก้ KPI → save ดึง `KpiSettingsAPI.list()` สดแล้วใช้ `updated_at` สดทันที ทำให้เขียนทับการแก้ของผู้ใช้อื่นเงียบ ๆ; หลัง save สำเร็จ/partial failure versions snapshot ไม่อัปเดตทำให้ save ครั้งถัดไป conflict ผิด
- Root cause + ประเภท: draft ไม่ได้ผูก version snapshot จากตอนโหลด/เปิด modal; `saveKpiSettings` ใช้ fresh list versions เป็น CAS expected; versions state ไม่ refresh จาก write results (optimistic concurrency / stale snapshot)
- จุดแก้: `workOrderTechHandlers.js` — `loadTechData` ส่ง KPI row versions map (`setKpiVersions`), `WorkOrders.jsx` เก็บ `kpiVersions` ส่งเข้า modal/Settings และ `saveKpiSettings`; `WorkOrdersKpiModal.jsx` + `WorkOrdersSettings.jsx` — snapshot versions ตอนเปิด/ mount และส่งเข้า save; `workOrderStats.js` — รับ `expectedVersions` ใช้กับ `updateCas`, conflict เมื่อ row ถูกสร้าง/ลบหลัง snapshot, ใช้ `Promise.allSettled` อัปเดต versions จาก successful writes แม้ partial failure (conflict precedence), fallback legacy เมื่อไม่มี snapshot
- Regression tests: `workOrderStats.kpiCas.regression.test.js` — 5 A-07 tests (expected versions, rows appear, versions refresh, partial failure, rows deleted); `workOrderTechHandlers.test.js` loader versions; `WorkOrdersKpiModal.test.jsx` open snapshot; `WorkOrdersSettings.test.jsx` mount snapshot
- รอบลูป: 2 (Spec review 1: Settings snapshot + refresh + deleted-row test; Spec follow-up: partial failure allSettled + test; rerun targeted 61×3, lint 0 errors, build clean, revert-check fail/pass)
- Full suite: 420/3690 passed; lint 0 errors (2178 warnings); build clean
- Commit: branch `fix/old-repeat-a07-kpi-modal-versions` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-07\\]'`)

### Root-cause fix A-02 — broad isMissingRowError treats transport 404 as deleted (2026-12-17)

- `[A-02]` อาการ: production call sites ใช้ `isMissingRowError` แบบ broad ซึ่ง match transport 404 (`"404 Not Found"`, `"Request failed with status 404"`) → live read/deleted/update/refill paths ตีความ transient error เป็นแถวถูกลบ: skip inspection sync, abort/report deleted, fallback ไป legacy blob, stock CAS คืน 404 แทน 409, หรือ logout user
- Root cause + ประเภท: legacy predicate `isMissingRowError` รวม `status===404` / regex `404|not found` กับ row-level missing signals; หลาย call sites ยังใช้ helper นี้แทน `isMissingRowErrorStrict` (error classification / transport vs row-missing)
- จุดแก้: migrate production call sites ทั้งหมดไป `isMissingRowErrorStrict` — `src/utils/inventory.js` (`resolveLatestPartRecord`), `src/api/entities.js` (CenterCheck/NeedleCondition legacy fallback + stock CAS re-read), `src/contexts/AuthContext.jsx`, `src/features/pm/CenterCheck.jsx`, `src/features/pm/NeedleCondition.jsx`, `src/features/needlestock/StockTransactionModal.jsx`, `src/features/needlestock/needleSetModals.jsx`, `src/features/stock/StockMovement.jsx`, `src/features/purchasing/Purchasing.jsx`, `src/features/cylinders/Cylinders.jsx`; คง legacy `isMissingRowError` export/behavior ตาม characterization test เดิม
- Regression tests: `entities.stockCas.test.js`, `legacyBlobMergeParity.regression.test.js` (2), `StockTransactionModal.test.jsx`, `AuthContext.strictMissing.regression.test.jsx` (new file), `inventorySiblingGuards.regression.test.jsx` (#4 extended), `PurchasingView.test.jsx`, `cylindersSiblingBatch4.regression.test.jsx`, `StockMovementView.test.jsx` (2), `pmLiveReadBatch.regression.test.jsx` (2)
- รอบลูป: 0; revert-check fail/pass (12 regression behaviors fail on source revert); full suite 421 files / 3701 tests; lint 0 errors; build clean
- Review note: Standards no hard violations (smells: test fixture duplication, legacy helper name); Spec PASS no findings
- Commit: branch `fix/old-repeat-a02-strict-missing-row` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-02\\]'`)

### Root-cause fix B-01 — KPI Settings stale versions snapshot (2026-12-17)

- `[B-01]` อาการ: `WorkOrdersSettings` แช่ `versionsSnapshotRef` ตั้งแต่ mount ทำให้ save KPI ครั้งที่สองในแท็บเดิม (หรือหลัง draft reload/background refresh) ใช้ expected version เก่า → `updateCas` conflict ตลอด; ถ้า mount ก่อน `kpiVersions` โหลดเสร็จ snapshot เป็น null และเสีย CAS protection
- Root cause + ประเภท: snapshot ref ถูก initialize ด้วย `useRef(initial)` ครั้งเดียว ไม่ refresh ตาม draft ที่ถูก reload/save; เกิดจาก commit `b04d396` (A-07) (stale optimistic-concurrency snapshot / state lifecycle)
- จุดแก้: `src/features/workorders/WorkOrdersSettings.jsx` — sync snapshot จาก latest versions เมื่อ draft ถูก reload (ไม่ rebase จาก versions prop drift อย่างเดียวหรือ local typing ตาม A-07); adopt late-loaded versions เมื่อ snapshot ยัง null
- Regression tests: `WorkOrdersSettings.test.jsx` — B-01 regression 2 cases (second save after reload, late-loaded versions with unchanged draft) + characterization local typing after prop drift
- รอบลูป: 1 (Spec review: late-load adopt + local typing test; rerun Gates 8–10, revert-check fail/pass, full suite 421/3704)
- Full suite: 421/3704 passed; lint 0 errors; build clean
- Commit: branch `fix/review-b01-kpi-settings-versions` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[B-01\\]'`)

### Task 12 — BUG-081 tech-lock v2 redesign (2026-12-15)

Branch `fix/tech-lock-v2` (from master `5dc13fe`): lease/token protocol with pending TTL,
commit rekey, committed-only terminal release, verified alias resolution (id/WO_ID/Job_ID,
RR id/request_no, linked WO↔RR), canonical status live scan (blank/legacy/Thai), INTERRUPTION
holder for targetless interruptions, client rollback/commit-failure handling and terminal
wiring. Design: `docs/superpowers/plans/2026-12-15-tech-lock-v2.md`.
Commits: `de77b0b`/`588247b` (server), `56287c6`/`23c584a`/`676d3ca` (client), `adc54d6`/`0be474a`/`c8f88f5`/`295d56b`
(interruption/terminal). Full gate 3431 tests / 375 files, lint 0 errors, build clean.
Status: pending Round 7 re-hunt and production migration `0014_technician_locks.sql` before deploy.

### Root-cause fix A-03 — server-side technician lock (BUG-081) (2026-12-17)

- `[A-03]` อาการ: availability guard ฝั่ง client ตรวจ snapshot ที่อ่านมาก่อนหน้าแบบไม่ atomic ทำให้สองอุปกรณ์จองช่างคนเดียวกันพร้อมกันได้; direct repair flows/terminal transitions ไม่มี server lock lifecycle ครบ; migration `0014_technician_locks.sql` ยังไม่เคย deploy
- Root cause + ประเภท: ไม่มี server-side exclusive technician lease/constraint และไม่มี lease/token lifecycle กลาง (pending → committed → release) ครอบคลุม workorder, repair และ interruption writes (cross-device concurrency / missing server-enforced invariant)
- จุดแก้: รวม `fix/tech-lock-v2` เข้า branch ปัจจุบันและแก้ integration/security gaps — `functions/api/d1/tech-lock.js` (claim/commit/release lease protocol, pending TTL 2m, committed-only terminal release, canonical holder resolution จาก verified row aliases, live scan WO/RR + active targetless interruption log validation, permission restriction สำหรับ INTERRUPTION, same-holder pending lease reuse, compare-and-delete stale rows), `migrations/0014_technician_locks.sql` (additive), `src/api/techLockClient.js` + `src/features/workorders/workOrderTechLock.js` (shared claim/commit/finalize/reclaim/release + `resolveRepairRequestLockContext`), wiring ใน `workOrderSubmitHandlers.js`/`workOrderEdit.js`/`workOrderDailyLogHandlers.js`/`workOrderInterruptionHandlers.js`/`WorkOrders.jsx` และ direct repair flows ใน `RepairRequests.jsx`; `docs/superpowers/plans/2026-12-15-tech-lock-v2.md` อัปเดต contract (holderAliases untrusted, committed self idempotent rekey, stale interruption log cleanup). Bug-hunt fix rounds: target compensation เมื่อ source claim fail, await target RR sync, source RR/WO sync failure propagation, startJob create-from-interruption lock handoff/reclaim, linked/terminal interruption lock cleanup, duplicate-ID retry re-claim + pending lease reuse
- Regression tests: `functions/api/d1/tech-lock.test.js` (50), `src/api/techLockClient.test.js` (17), `src/features/workorders/workOrderTechLock12c.test.js` (52), `workOrderEdit.test.js`, `workOrderSubmitHandlers.test.js`, `workOrderInterruptionHandlers.test.js`, `workOrderDailyLogHandlers.test.js`, `RepairRequestsView.test.jsx` (6 A-03 direct-lock cases รวม create renumber/rollback), `migrationsSchema.test.js` (0014 schema/order); existing write-handler tests เพิ่ม module mock/timing adjustments โดยไม่ลด assertion
- รอบลูป: 2 bug-hunt recheck rounds + 1 Step-12 review fix round (Spec: direct repair locks, RepairRequests renumber release/re-claim + create commit-failure rollback, target WO RR sync failure restore, targetless interruption truth, doc clarifications; edit-transfer condition คงตาม regression test เดิม; Standards duplication mirrors across Cloudflare Functions/client accepted เป็น boundary/residual)
- Full suite: 424 files / 3881 tests passed; lint 0 errors (2315 warnings); build clean; revert-check source-only FAIL=1/PASS=0 sha256 `720f6906291e0d8c2a2bae108e7fbd334bc17075349cdda14411f69b1b78daaa`
- Migration/deploy plan: apply `migrations/0014_technician_locks.sql` (additive `CREATE TABLE IF NOT EXISTS technician_locks` + indexes) ก่อน deploy; ถ้าไม่ apply endpoint คืน 503 `TECH_LOCK_TABLE_MISSING` และ client fail-closed; rollback = revert code commit ได้โดยไม่ต้อง drop table (table additive/ignored by prior code)
- Commit: branch `fix/review-a03-tech-server-lock` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-03\\]'`)

### Root-cause fix A-01 — KPI save generic failure fails closed (BUG-031) (2026-12-17)

- `[A-01]` อาการ: `saveKpiSettings` เมื่อ `KpiSettingsAPI.list/create/updateCas/update/upsertBy` ล้มเหลวแบบ generic/partial (network down/HTTP 500) จะ fallback เขียน `localStorage`/`setKpiTargets` ด้วยค่าใหม่และปิด modal พร้อม toast warning/local-success แม้ค่าฝั่ง server ไม่ได้บันทึกจริง
- Root cause + ประเภท: catch block รวม generic error กับ offline fallback path เดิม (silent fallback / state mutation before confirmed persistence)
- จุดแก้: `src/features/workorders/workOrderStats.js` — generic/partial failure ทุกกรณี fail closed: ไม่ `setKpiTargets`, ไม่เขียน `localStorage`, ไม่ปิด modal, แสดง `toast.error('บันทึกเป้าหมาย KPI ไม่สำเร็จ', message)`; คง success path, canEdit guard, conflict path และ A-07 version snapshot updates (partial failure ยังเก็บ version ของ row ที่สำเร็จ)
- Regression tests: `workOrderStats.kpiCas.regression.test.js` — A-01 generic list failure, partial generic updateCas failure, `upsertBy` rejection; ปรับ characterization test เดิม `workOrderStats.test.js` ที่ lock offline fallback ให้ทดสอบ success path และ fail-closed ตาม owner approval (FIX_PLAN §2.3)
- รอบลูป: 1 (Step-12 Spec review: เพิ่ม coverage `upsertBy` rejection; rerun targeted 48, lint/build/full suite); bug-hunt read-only: verified no defects
- Full suite: 424 files / 3883 tests passed; lint 0 errors (2316 warnings); build clean; revert-check source-only FAIL=1/PASS=0 sha256 `d28a12fc7e1a506a3fe0462770c089459b36c8fa3e32b6104fd3dfd9134f8446`
- Review note: Standards no hard violations (judgement smells only: test fixture duplication/inline constants); Spec no remaining gaps after `upsertBy` test; owner approved fail-closed and updating conflicting characterization tests
- Data plan: none (no schema/local data repair; existing local unsaved values remain untouched on failure)
- Rollback plan: revert this commit; no schema/data migration
- Commit: branch `fix/review-a01-kpi-save-fail-closed` (2026-12-17; hash ดู `git log --all --oneline --grep='\\[A-01\\]'`)

### Root-cause fix AO-1 — CenterCheck/NeedleCondition updateCas legacy-blob fallback (2026-12-17)

- `[AO-1]` อาการ: แถว legacy ใน appconfigs blob ที่มี `updated_at` (หรือ deployment ที่ table ยังไม่มี) แก้ไขไม่ได้ เพราะ UI เรียก `updateCas` ซึ่ง inherit จาก raw client ไม่มี legacy fallback → `RECORD_CONFLICT`/missing-table error
- Root cause + ประเภท: `CenterCheckAPI`/`NeedleConditionAPI` spread `createEntityClient` แล้วได้ raw `updateCas` โดยไม่มี override; legacy fallback (`updateRowInLegacyBlob`) มีเฉพาะ `update()` (sibling-path omission / optimistic concurrency)
- จุดแก้: `src/api/entities.js` — เพิ่ม `updateCasWithLegacyBlobFallback` ใช้ร่วมสอง API; probe row existence ก่อน fallback (ไม่ fallback เมื่อ table row มีจริง/เป็น conflict จริง), ตรวจ version ของ legacy/local row ก่อนเขียน, stamp `updated_at` ใหม่, rethrow auth/transport/schema errors ที่ไม่ใช่ missing table; `updateRowInLegacyBlob` รองรับ optional `expectedUpdatedAt` + conflict factory (callers เดิมไม่ส่ง = behavior เดิม)
- Regression tests: `src/api/legacyUpdateCas.regression.test.js` — 6 cases (CenterCheck/NeedleCondition legacy row updateCas สำเร็จ, stale legacy version reject, table row conflict ไม่เขียนทับ blob copy, missing table fallback, auth error rethrow)
- รอบลูป: 0; targeted 96 tests ×3 ผ่าน; lint 0 errors (2358 warnings); build clean; revert-check source-only fail 3/pass 6; full suite 430 files / 3933 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หายครบ, caller เดิมไม่เปลี่ยน contract; ไม่มี legacy data ต้องกู้ (แถวเดิมยังอยู่และแก้ได้)
- Rollback plan: revert commit นี้ได้จบ (code + test + BUG_LOG)
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-17; hash ดู `git log --oneline -1`)

### Root-cause fix AO-2 — reset PM counter state when machine/serial target changes (2026-12-17)

- `[AO-2]` อาการ: กรอก/แก้ counter ของเครื่อง/ซีเรียล A แล้วเปลี่ยนไป B ในฟอร์มเดียวกัน ค่า `counter`/`counter_latest` และ `counter_prev`/`counter_diff` เดิมค้าง → บันทึก counter/diff ผิดเครื่อง
- Root cause + ประเภท: state ในฟอร์มไม่ได้ reset ตาม target identity เมื่อ target เปลี่ยน (stale form state); `NeedleCondition.populateFromSerial` ใช้ `prev.counter || ''` และ fallback `prev.counter_prev`, `populateFromMachine` / `CenterCheck.handleMcChange` ไม่ล้าง latest counter
- จุดแก้: `src/utils/counterDiff.js` — pure helper `isCounterTargetChanged`; `NeedleCondition.jsx` — `populateFromSerial`/`populateFromMachine` reset counter/prev/date/diff เมื่อ serial/machine target เปลี่ยน (ใช้ prevCondition ของ target ใหม่เท่านั้น); `CenterCheck.jsx` — `handleMcChange` ล้าง `counter_latest` และคำนวณ diff จาก 0 เมื่อ mcSwitched
- Regression tests: `src/features/pm/pmCounterSwitch.regression.test.jsx` — 4 cases (CenterCheck MC switch clears latest/recomputes diff, NeedleCondition serial switch uses new prev, serial switch with no history clears stale prev, machine switch clears counter)
- รอบลูป: 0; targeted 79 tests ×3 ผ่าน; lint 0 errors (2367 warnings); build clean; revert-check source-only fail 4/pass 4; full suite 431 files / 3937 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หายครบ, normal same-target flow ไม่เปลี่ยน; ไม่มีขั้นข้อมูลต้องกู้ (เป็น state ในฟอร์มก่อน save)
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-17; hash ดู `git log --oneline -1`)

### Root-cause fix BN-1 — INTERRUPTION pending expiry / live-scan lock gap (2026-12-17)

- `[BN-1]` อาการ: targetless interruption save สำเร็จแต่ commit lock unavailable → pending lease หมดอายุ 2 นาที ทั้งที่ log ยัง active → เครื่องอื่น claim ช่างคนเดิมได้; และ active targetless log ที่ไม่มี lock row ไม่ถูก live conflict scan
- Root cause + ประเภท: `isLockHolderStillActive` เช็ค `expires_at` ของ INTERRUPTION ก่อนตรวจ active log; `findLiveConflicts` สแกนเฉพาะ WO/RR techs ไม่สแกน pulled techs ใน active interruption logs (lease lifecycle / live conflict gap)
- จุดแก้: `functions/api/d1/tech-lock.js` — แยก `isActiveTargetlessInterruptionLog`; INTERRUPTION holder ใช้ active log เป็น authoritative (ไม่ตัด expired ของ pending/committed ถ้า log ยัง active); `findLiveConflicts` scan active targetless interruption logs (ข้าม log ของ context ตัวเอง)
- Regression tests: `functions/api/d1/tech-lock.test.js` — BN-1 2 cases (pending expired lock + active log → 409; live active log without lock row → 409 และ self holder exemption → 200)
- รอบลูป: 0; targeted 297 tests ×3 ผ่าน; lint 0 errors (2367 warnings); build clean; revert-check source-only fail 2/pass 50; full suite 431 files / 3939 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย, ป้องกัน double-book ทั้ง lock row และ log-only paths; existing expired committed lock without active log ยัง evict ได้ตาม test เดิม
- Rollback plan: revert commit นี้ได้จบ (ไม่แตะ schema/ข้อมูล)
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-17; hash ดู `git log --oneline -1`)

### Root-cause fix BN-2 — create-from-interruption lock reclaim fail-open (2026-12-17)

- `[BN-2]` อาการ: สร้าง WO จาก targetless interruption → release INTERRUPTION lock แล้ว claim WO ใหม่ล้มเหลว → `reclaimPendingInterruptionLock` อ่าน source job live ไม่ได้แล้ว return ทันที (ไม่ reclaim จาก snapshot) → source log ยัง active แต่ไม่มี lock → ช่างถูก claim ซ้ำได้; และ release ที่ fail (`ok:false`) ถูกนับว่า released ทำให้ reclaim ผิดเงื่อนไข
- Root cause + ประเภท: error catch ใน reclaim ทิ้ง snapshot (`lockContext.sourceJob`) และ fail-open; เงื่อนไข mark released ตรวจแค่ `!skipped` ไม่ตรวจ `ok` (lease reclaim fail-open)
- จุดแก้: `src/features/workorders/workOrderSubmitHandlers.js` — เก็บ snapshot เป็น fallback เมื่อ live read reject/คืน null (fail-closed reclaim); mark `pendingInterruptionLockReleased` เฉพาะ `releaseResult?.ok && !skipped`
- Regression tests: `src/features/workorders/workOrderSubmitHandlers.test.js` — BN-2 2 cases (live read fail → reclaim จาก snapshot สำเร็จ; release fail → ไม่ trigger bogus reclaim)
- รอบลูป: 0; targeted 333 tests ×3 ผ่าน; lint 0 errors (2368 warnings); build clean; revert-check source-only fail 2/pass 85; full suite 431 files / 3941 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; live read return stoppedSource ยัง skip reclaim ตาม test เดิม; caller/helper อื่นไม่กระทบ
- Rollback plan: revert commit นี้ได้จบ (ไม่แตะ schema/ข้อมูล)
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-17; hash ดู `git log --oneline -1`)

### Root-cause fix BN-4 — lease-less INTERRUPTION release + source WO lock takeover (2026-12-17)

- `[BN-4]` อาการ: non-viewer ที่มีสิทธิ์ edit ส่ง `release` แบบไม่มี `leaseId` พร้อม `holderType:'INTERRUPTION'`/`holderId` (logId จาก WO Comment) แล้วลบ committed lock ของ active interruption log ได้; เมื่อรวมกับ BN-1 live scan ต้องคง flow stop/return-to-source ที่ claim source WO ระหว่าง log ยัง active
- Root cause + ประเภท: `handleRelease` branch ไม่มี `leaseId` ลบ committed row ตาม holder โดยไม่ตรวจว่า log ยัง active (authorization/trust boundary + lease-less delete)
- จุดแก้: `functions/api/d1/tech-lock.js` — ปฏิเสธ lease-less INTERRUPTION release ด้วย 409 `LEASE_REQUIRED` เมื่อ active log ยังอยู่ (อนุญาตเมื่อ log ปิดแล้ว); `handleClaim` ให้ source WORK_ORDER ที่owns active interruption log takeover lock ของ log ได้ระหว่าง stop/return-to-source; `findLiveConflicts` exempt active log ของ source row ที่กำลัง claim
- Regression tests: `functions/api/d1/tech-lock.test.js` — BN-4 3 cases (lease-less active rejected + with lease allowed, stopped log cleanup allowed, source WO takeover + no-lock live scan exemption)
- รอบลูป: 0; targeted 336 tests ×3 ผ่าน; lint 0 errors (2368 warnings); build clean; revert-check source-only fail 2/pass 53; full suite 431 files / 3944 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: release lease-less unsafe path ปิด; stop/delete return-to-source ยังทำงานผ่าน takeover; existing WORK_ORDER/REPAIR lease-less release behavior ไม่เปลี่ยน
- Rollback plan: revert commit นี้ได้จบ (ไม่แตะ schema/ข้อมูล)
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-17; hash ดู `git log --oneline -1`)

### Root-cause fix BN-3 — legacy id-less interruption log lock identity (2026-12-17)

- `[BN-3]` อาการ: legacy/import interruption log ที่ไม่มี `id` ถูก client ผูก lock ด้วย composite holderId (`sourceKey:start_time`) แต่ server match เฉพาะ `log.id` → lock ถูก evict ทันที / live scan ไม่เห็น ทำให้ claim ช่างซ้ำได้
- Root cause + ประเภท: identity contract drift ระหว่าง client `resolveInterruptionLogLockHolder` กับ server `hasActiveInterruptionLog`/`findLiveConflicts` (legacy compatibility)
- จุดแก้: `functions/api/d1/tech-lock.js` — `interruptionLogHolderId` / `interruptionLogMatchesHolderId` ใช้ composite `${sourceKey}:${start_time|created_at|timestamp|task_name|'log'}` ตาม client (priority source id/_id/WO_ID/Job_ID/'Job ID'), ใช้ร่วม active-log match, source takeover, live scan และ lease-less release guard
- Regression tests: `functions/api/d1/tech-lock.test.js` — BN-3 regression (legacy id-less log + composite lock row → 409; live id-less log ไม่มี lock row → 409)
- รอบลูป: 0; targeted 337 tests ×3 ผ่าน; lint 0 errors (2368 warnings); build clean; revert-check source-only fail 1/pass 55; full suite 431 files / 3945 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: log ที่มี id เดิม behavior ไม่เปลี่ยน (id ยัง優先); composite ตรงกับ client ทุกกรณี; ไม่มี schema/data change
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-17; hash ดู `git log --oneline -1`)

### Root-cause fix BN-7 — KPI partial failure stale snapshot recovery (2026-12-17)

- `[BN-7]` อาการ: save KPI 4 rows แล้วสำเร็จบางส่วน/ล้มบางส่วน → `setKpiVersions` มี version ใหม่ของ row ที่สำเร็จ แต่ snapshot ใน `WorkOrdersKpiModal`/`WorkOrdersSettings` ยังเป็นค่าเดิม → กด save ซ้ำใช้ expected version เก่าของ row ที่บันทึกแล้ว → `KPI_SETTINGS_CONFLICT` ตลอดจนปิด/เปิด modal หรือ reload
- Root cause + ประเภท: `saveKpiSettings` อัปเดต state แต่ไม่คืน saved versions ให้ caller; component snapshot lifecycle อัปเดตเฉพาะ open/draft reload (partial failure ไม่มี draft เปลี่ยน) (stale snapshot lifecycle)
- จุดแก้: `workOrderStats.js` — `saveKpiSettings` คืน `{ ok, versions }` (has own `versions` เฉพาะเมื่อมี saved result; คง null เมื่อ version ไม่รู้) และคง setKpiVersions เดิม; `WorkOrders.jsx` — `handleSaveKpiSettings` return result; `WorkOrdersKpiModal.jsx` + `WorkOrdersSettings.jsx` — หลัง save รับ result.versions ไปอัปเดต snapshot โดยไม่ rebase draft (failed row ยังใช้ version เดิมของตัวเอง)
- Regression tests: `kpiPartialFailureSnapshot.regression.test.jsx` — 2 cases (modal/settings retry ใช้ versions ใหม่หลัง partial failure); `workOrderStats.kpiCas.regression.test.js` — BN-7 return versions map
- รอบลูป: 0; targeted 38 tests ×3 ผ่าน; lint 0 errors (2369 warnings); build clean; revert-check source-only fail 3/pass 38; full suite 432 files / 3948 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; existing A-07/B-01/AO-10 snapshot behavior คงเดิม; failed row version ไม่ถูก rebase
- Rollback plan: revert commit นี้ได้จบ (ไม่แตะ schema/ข้อมูล)
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-17; hash ดู `git log --oneline -1`)

### Root-cause fix BN-5 — deleteInterruption reverse-sync + terminal source guard (2026-12-17)

- `[BN-5]` อาการ: ลบ open interruption log แล้ว restore ช่างเข้า source WO แต่ไม่ reverse-sync linked repair request (repair ยัง WAITING_TECH/ไม่มีช่าง); ถ้า source ถูก complete/cancel จากอีกอุปกรณ์ระหว่างนั้น restore ยังเขียน Technicians เพิ่มเข้างานที่จบแล้ว
- Root cause + ประเภท: `deleteInterruption` ไม่เรียก `syncWorkOrderToRepairRequest` หลัง save source (ต่างจาก `stopInterruption`) และ restore block ไม่ตรวจ `isFinishedStatusValue(sourceJob)` (cross-record sync omission + missing terminal guard)
- จุดแก้: `src/features/workorders/workOrderInterruptionHandlers.js` — เพิ่ม reverse-sync หลัง save/commit สำเร็จ; เพิ่ม guard `!isFinishedStatusValue(sourceJob.Status || sourceJob.status)` ก่อน restore technicians
- Regression tests: `src/features/workorders/workOrderInterruptionHandlers.test.js` — BN-5 2 cases (delete open log เรียก reverse-sync พร้อม payload ที่ restore แล้ว; terminal source ไม่ถูกเพิ่มช่าง)
- รอบลูป: 0; targeted 287 tests ×3 ผ่าน; lint 0 errors (2369 warnings); build clean; revert-check source-only fail 2/pass 142; full suite 432 files / 3950 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; stopInterruption behavior ไม่เปลี่ยน; sync เป็น best-effort pattern เดียวกับ stop
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-17; hash ดู `git log --oneline -1`)

### Root-cause fix BN-6 — Repair create commit-unavailable pending lease cleanup (2026-12-17)

- `[BN-6]` อาการ: create repair request สำเร็จแล้ว `commitWorkOrderTechLocks` unavailable → rollback ลบ row ที่สร้างแต่ pending lease ยังค้างจนหมด TTL 2 นาที → ช่างถูกมองว่าไม่ว่าง; ถ้า rollback row fail row ยังอยู่แต่ lock หมดอายุใน 2 นาที
- Root cause + ประเภท: create commit failure branch release lease เฉพาะ `leaseLost`; `unavailable` หลัง rollbackCreatedRepair ไม่ release pending lease (lease cleanup incomplete)
- จุดแก้: `src/features/workorders/RepairRequests.jsx` — `rollbackCreatedRepair` คืน boolean สำเร็จ; กรณี `unavailable` release lease ด้วย holder/leaseId เดิมหลัง rollback row สำเร็จจริงเท่านั้น (ถ้า rollback fail คง pending lease ไว้จน TTL เพื่อปกป้อง row ที่ยังอยู่)
- Regression tests: `src/features/workorders/RepairRequestsView.test.jsx` — BN-6 regression (commit unavailable + rollback สำเร็จ → releaseTechnicianLocks ถูกเรียกด้วย holder/leaseId เดิม, ไม่ success toast)
- รอบลูป: 0; targeted 104 tests ×3 ผ่าน; lint 0 errors (2369 warnings); build clean; revert-check source-only fail 1/pass 34; full suite 432 files / 3951 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; leaseLost behavior เดิมไม่เปลี่ยน; rollback failure branch ยังคง pending lease
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-17; hash ดู `git log --oneline -1`)

### Root-cause fix RK-1 — legacy logout marker raw-iat compatibility (2026-12-17)

- `[RK-1]` อาการ: marker logout เก่าก่อน A-08 ใช้ raw slot-scaled iat ใน key (`auth_revoked:<uid>:<ms*4096+slot>:<jti>`) แต่ lookup ใหม่ใช้ prefix bucket ms → ไม่เจอ marker → same-ms sibling token ถูก revoke ผิด
- Root cause + ประเภท: legacy marker key format drift หลังเปลี่ยนเป็น millisecond bucket (legacy data compatibility)
- จุดแก้: `functions/api/_auth.js` — `isTokenRevokedByEpoch` หลังตรวจ new-format marker แล้ว สแกน `SELECT key FROM appconfigs WHERE key LIKE 'auth_revoked:<uid>:%'`, parse raw iatPart → `tokenIssuedAtBucket` เทียบ cutoffBucket; ถ้า jti ตรง revoke, ถ้ามี sibling jti อื่นใน bucket เดียวกันให้ alive, ถ้าไม่มี marker เลยคง legacy inclusive fail-closed เดิม
- Regression tests: `functions/api/d1/auth/legacyRevocationMarker.regression.test.js` — 2 cases (legacy raw-iat marker + same-ms sibling alive / logged-out token revoked; no marker ยัง inclusive fail-closed)
- รอบลูป: 0; targeted 19 tests ×3 ผ่าน; lint 0 errors (2372 warnings); build clean; revert-check source-only fail 1/pass 1; full suite 433 files / 3953 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; new-format path ยัง return เร็วเหมือนเดิม; query legacy ทำงานเฉพาะกรณี same bucket และไม่พบ new marker; ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-17; hash ดู `git log --oneline -1`)

### Root-cause fix RK-2 — Telegram notification fail-closed on 401 (owner policy: Telegram strict, LINE keeps offline fallback) (2026-12-17)

- `[RK-2]` อาการ: Telegram notification callers ใช้ `TELEGRAM_NOTIFY_LOAD_OPTIONS` ที่มี `fallbackOnUnauthorized: true` → cloud read ได้ 401 แล้ว fallback ไปใช้ bot token/roster เก่าใน localStorage แล้วส่งต่อ แทนที่จะ fail closed
- Root cause + ประเภท: notification loader options ผ่อน 401 เป็น offline fallback ทั้งที่การส่ง notification เป็น side effect (policy/options mismatch)
- Owner decision: fail closed เฉพาะ Telegram; คง LINE offline fallback ตามนโยบายเดิม (loader-level explicit `fallbackOnUnauthorized` option และ test เดิมไม่แก้)
- จุดแก้: `src/utils/telegram.js` — `TELEGRAM_NOTIFY_LOAD_OPTIONS = { throwOnCloudError: true }` (เอา `fallbackOnUnauthorized` ออกจาก notification callers ทั้ง 6 ฟังก์ชัน)
- Regression tests: `src/utils/notificationSettingsFailClosed.regression.test.js` — RK-2 2 cases (Telegram notification ทั้ง 6 ฟังก์ชัน reject บน 401 และไม่ยิง fetch; LINE ยัง fallback ส่งต่อบน 401 ตาม policy)
- รอบลูป: 0; targeted 124 tests ×3 ผ่าน; lint 0 errors (2372 warnings); build clean; revert-check source-only fail 1/pass 1; full suite 433 files / 3955 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; callers ของ Telegram notifications (repairDispatcher/SpareNeedleFlow/CreateSpareNeedleModal) มี catch อยู่แล้ว; LINE และ explicit loader option เดิมไม่เปลี่ยน; notifySystemCrash คง offline fallback best-effort เดิม
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-17; hash ดู `git log --oneline -1`)

### Root-cause fix AO-5 residual — validate dirty settings sections on load/reload (2026-12-18)

- `[AO-5 residual]` อาการ: เมื่อ section LINE/Telegram/Gemini ถูกแก้ (dirty) ก่อน initial load หรือระหว่าง reload ระบบข้ามการอ่าน/ตรวจสอบ condition ของ section นั้นทั้งหมด ทำให้ `settingsLoadErrors` ไม่ถูกตั้งแม้ cloud config อ่านไม่ได้/พัง และกดบันทึกได้โดยไม่เคย validate ค่าฝั่ง server
- Root cause + ประเภท: dirty guard ครอบทั้งการ validate/read ไม่ได้แยก "อ่านเพื่อตรวจ error" ออกจาก "apply ค่าลง draft" (async race guard incompleteness)
- จุดแก้: `src/features/settings/SettingsPage.jsx` — initial effect และ `reloadSettings` อ่าน/validate ทุก section แม้ dirty; apply ค่าลง state เฉพาะเมื่อไม่ dirty; อัปเดต loadErrors จากผล validation จริง
- Regression tests: `src/features/settings/SettingsPage.guards.test.jsx` — AO-5 residual 3 cases (dirty LINE reload + dirty Telegram reload + dirty initial LINE read error ต้อง block save)
- รอบลูป: 0; targeted 29 tests ×3 ผ่าน; lint 0 errors (2372 warnings); build clean; revert-check source-only fail 3/pass 20; full suite 433 files / 3958 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; dirty draft ยังไม่ถูกทับ; successful validation clears stale error even when dirty
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix AO-8 residual — clear configFailed after track config modal saves (2026-12-18)

- `[AO-8 residual]` อาการ: เมื่อ initial `loadTrackNeedleConfigDB` ล้มเหลว `initPromiseRef` จำ `configFailed:true`; ผู้ใช้เปิด modal ตั้งค่ารหัสเข็มแล้วบันทึกสำเร็จ แต่ `onSaved` อัปเดตแค่ rules/state ไม่ clear configFailed → กดยืนยันจัดเตรียมเข็มยังถูกบล็อกถาวรจนต้อง reload
- Root cause + ประเภท: recovery path after fail-closed load failure missing (stale init promise state)
- จุดแก้: `src/components/repair/SpareNeedleFlow.jsx` — `TrackNeedleConfigModal onSaved` clear errorMsg และอัปเดต `initPromiseRef` เป็น `configFailed:false` พร้อม rules/machines/issuerName ล่าสุด
- Regression tests: `src/components/repair/SpareNeedleFlow.test.jsx` — AO-8 residual (initial load failed → modal save success → confirm prepare ผ่านและเรียก onPrepared)
- รอบลูป: 0; targeted 41 tests ×3 ผ่าน; lint 0 errors (2372 warnings); build clean; revert-check source-only fail 1/pass 22; full suite 433 files / 3959 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; failure path เดิมยัง fail-closed; modal save ยังไม่เขียนทับ machines/issuer
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix R-10 — single canonical needle ledger id (id === logId) (2026-12-18)

- `[R-10]` อาการ: `StockTransactionModal` สร้าง `id` และ `logId` ด้วย `Date.now()` สองครั้งติดกัน ถ้าข้ามมิลลิวินาทีหรือชนกันใน ms เดียวกัน id กับ logId ไม่ตรงกัน/ซ้ำ ทำให้ void marker (อ้าง logId) หาไม่เจอเมื่อโหลดใหม่ → เสี่ยง void ซ้ำ/คืนสต็อกซ้ำ หรือชน PK ของ `needle_history_logs`
- Root cause + ประเภท: ledger identity generated twice instead of one canonical id (idempotency key mismatch)
- จุดแก้: `src/features/needlestock/StockTransactionModal.jsx` — สร้าง `logId` ครั้งเดียวด้วย `crypto.randomUUID()` (fallback `Date.now()+random`) แล้วใช้ทั้ง `id` และ `logId`
- Regression tests: `src/features/needlestock/StockTransactionModal.test.jsx` — residual test บังคับ Date.now เพิ่มทีละครั้งและยืนยัน `id === logId`
- รอบลูป: 0; targeted 76 tests ×3 ผ่าน; lint 0 errors (2372 warnings); build clean; revert-check source-only fail 1/pass 15; full suite 433 files / 3960 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; รูปแบบ LOG-* เดิมคงอยู่; normalizeNeedleLog ยังใช้ canonical id เดียวกัน
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix R-11 — Gemini save conflict refreshes version snapshot for retry (2026-12-18)

- `[R-11]` อาการ: admin 2 อุปกรณ์แก้ Gemini settings; เครื่องที่ version เก่ากดบันทึกโดน `GEMINI_CONFIG_CONFLICT` แต่ `geminiVersionRef` ยังเป็น version เก่าและ dirty flag ยังกัน reload → กดบันทึกซ้ำก็ conflict ตลอดจน reload หน้า
- Root cause + ประเภท: CAS conflict recovery missing — failed versioned save didn't refresh version snapshot (stale form version lifecycle)
- จุดแก้: `src/features/settings/SettingsPage.jsx` — `handleSaveGemini` catch เมื่อ `err.code === 'GEMINI_CONFIG_CONFLICT'` เรียก `refreshGeminiConfig()` แล้วอัปเดต `geminiVersionRef.current` โดยไม่ทับ draft `geminiKey/geminiModel`
- Regression tests: `src/features/settings/SettingsPage.guards.test.jsx` — residual test (conflict → refresh version → draft คงอยู่ → save ครั้งถัดไปใช้ expectedUpdatedAt ใหม่สำเร็จ)
- รอบลูป: 0; targeted 33 tests ×3 ผ่าน; lint 0 errors (2372 warnings); build clean; revert-check source-only fail 1/pass 23; full suite 433 files / 3961 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; non-conflict errors ยังแค่ toast; success path refresh version เดิมไม่เปลี่ยน
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix R-6 — classify Supabase/PostgREST auth and permission error shapes (2026-12-18)

- `[R-6 / AO-6 residual]` อาการ: บน Supabase/PostgREST error 401/403 มาพร้อม `code` (`42501`, `PGRST301`, `PGRST302`, `28P01`) และข้อความ `permission denied`, `row-level security`, `JWT expired` แต่ไม่มี numeric `status` → `isAuthOrPermError`/`shouldPropagateListError` คืน false → `SpareNeedleRequestAPI.list` / `NeedleSetAPI.list` / `NeedleHistoryAPI.list` ยัง fallback เป็น legacy cache แทน fail-closed
- Root cause + ประเภท: auth/permission error classification incomplete for Supabase error shape (error collapse fail-open)
- จุดแก้: `src/api/entities.js` — `isAuthOrPermError` ตรวจ `code` ของ Supabase/PostgREST และ message patterns เพิ่ม (`permission denied`, `row-level security`, `JWT expired/invalid`)
- Regression tests: `src/api/listErrorPropagation.regression.test.js` — 12 cases ครอบ 3 list APIs × `42501`/`PGRST301`/`PGRST302`/RLS error
- รอบลูป: 0; targeted 93 tests ×3 ผ่าน; lint 0 errors (2372 warnings); build clean; revert-check source-only fail 12/pass 16; full suite 433 files / 3973 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; unsupported/unclassified read failure (`D1 read failed`) ยัง fallback เดิมตาม characterization test
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix R-8 — CenterCheckAPI/NeedleConditionAPI list propagate auth and server errors (2026-12-18)

- `[R-8]` อาการ: `CenterCheckAPI.list` catch ทิ้ง error ของ `center_checks` แล้ว fallback cache/[]; `NeedleConditionAPI.list` catch ทิ้ง error ของ `needle_conditions` แล้วเรียก `needleConditionBlob()` แบบ non-strict → 401/403/42501/JWT expired/5xx ถูกกลืนเป็นรายการว่าง/แคชเก่า และ `useEntity` ไม่ขึ้น error banner
- Root cause + ประเภท: list wrapper swallows errors before `shouldPropagateListError` (error collapse fail-open; sibling-path omission จาก AO-6)
- จุดแก้: `src/api/supabaseClient.js` — `createEntityClient.list` preserve `status`/`statusCode`/`code` ใน Error ที่ throw; `src/api/entities.js` — `CenterCheckAPI.list` และ `NeedleConditionAPI.list` เรียก `shouldPropagateListError(e)` แล้ว rethrow; blob fallback ของ NeedleCondition ใช้ strict read ก่อน fallback cache เมื่อ error ไม่ใช่ auth/server
- Regression tests: `src/api/listErrorPropagation.regression.test.js` — 10 cases (2 APIs × 401/403/500/42501/PGRST301) ยืนยัน reject และไม่เรียก getSystemConfig fallback
- รอบลูป: 0; targeted 109 tests ×3 ผ่าน; lint 0 errors (2372 warnings); build clean; revert-check source-only fail 10/pass 28; full suite 433 files / 3983 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; offline cache fallback ของ CenterCheck ยังทำงาน (test เดิมผ่าน); error code ของ Supabase ใช้ร่วมกับ R-6; missing table fallback เดิมไม่เปลี่ยน
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix R-7 — preserve non-admin detailed audit entries via sanitized append endpoint (2026-12-18)

- `[R-7 / AO-14 residual]` อาการ: หลัง AO-14 ปิด `auditlogs` ของ `/api/d1/query` สำหรับ non-admin ทั้งหมด ทำให้ `AuditLogAPI.create` จากหน้า PM/Cylinders (CenterCheck `CHECK_PLAN`, NeedleCondition, PM backfill, Cylinder update/swap) โดน 403 และ caller catch เงียบ → detailed audit entries หายถาวร เหลือแค่ generic server mutation audit
- Root cause + ประเภท: security fix denied the table path but did not provide a safe replacement for legitimate detailed client audit entries (trust-boundary fix incomplete)
- จุดแก้: `functions/api/d1/audit-log.js` — endpoint ใหม่รับ POST จาก active non-viewer, derive `User` จาก token, รับเฉพาะ allowlist fields (`Module`, `ActionType`, `RecordID`, `FieldName`, `OldValue`, `NewValue`, `Comment`) แบบ string จำกัดความยาว, ปฏิเสธ object/field แปลกปลอม; `src/api/entities.js` — `AuditLogAPI.create` route ไป endpoint นี้เมื่อ provider เป็น d1 (Supabase คง generic เดิม); `/api/d1/query` auditlogs gate เดิมยัง 403 กับ non-admin
- Regression tests: `functions/api/d1/auditLogAppend.regression.test.js` — 4 cases (non-admin append derive User/ignore forged, viewer 403, missing Module/ActionType 400, object field 400); `src/api/auditLogAppendClient.regression.test.js` — 2 cases (D1 client POST + Bearer, error propagation)
- รอบลูป: 0; targeted 70 tests ×3 ผ่าน; lint 0 errors (2379 warnings); build clean; revert-check source-only fail 2/pass 0 (endpoint/library missing; client 2 failures); full suite 435 files / 3989 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; direct query auditlogs non-admin ยัง denied; admin write path เดิมไม่เปลี่ยน; client callers เดิม catch best-effort ไม่ تغییر
- Rollback plan: revert commit นี้ได้จบ (ลบ endpoint ใหม่ + คืน AuditLogAPI เดิม; ไม่แตะ schema/ข้อมูล)
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix R-5 — save spare-part custom category after pending initial load without dropping failures (2026-12-18)

- `[R-5 / AO-12 residual]` อาการ: ผู้ใช้บันทึกอะไหล่พร้อมหมวดหมู่ใหม่ระหว่างที่ initial category fetch ยังโหลดไม่เสร็จ → `SpareParts.submit` เรียก `addCategory(form.Category).catch(() => {})`; guard ใหม่คืน `{success:false}` (ไม่ throw) และ caller ไม่ตรวจผล → หมวดหมู่ใหม่ไม่ถูก persist หายจาก dropdown โดยไม่มี error
- Root cause + ประเภท: caller ignores structured failure / stale loading guard returns object; async category creation dropped (error/failure handling omission)
- จุดแก้: `src/modules/sparePart/useSparePartCategories.js` — ใช้ refs เป็น source of truth กัน stale closure, เพิ่ม `addCategoryWhenReady` รอ pending load แล้ว persist ต่อ; `src/features/spareparts/SpareParts.jsx` — `submit` await `addCategoryWhenReady` (fallback addCategory), ตรวจ `success:false`/exception แล้ว toast warning แทนการกลืน
- Regression tests: `src/modules/sparePart/useSparePartCategories.test.js` — AO-12 residual (addCategoryWhenReady ขณะ loading รอ fetch resolve แล้วบันทึกหมวดหมู่สำเร็จ)
- รอบลูป: 0; targeted 47 tests ×3 ผ่าน; lint 0 errors (2379 warnings); build clean; revert-check source-only fail 1/pass 8; full suite 435 files / 3990 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; existing `addCategory` ยัง reject/block while loading ตาม test เดิม; rollback/concurrent edit behavior ใช้ refs เพิ่มความถูกต้อง; mocked callers ที่ไม่มี addCategoryWhenReady ใช้ fallback เดิม
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix R-4 — surface linked-WO sync failures from interruption flows (2026-12-18)

- `[R-4 / AO-16 residual]` อาการ: เมื่อ linked WO sync ของ repair target ล้มเหลวใน `startInterruption`/`releaseInterruptionTargets` helper ส่ง `woSyncAction:'failed'` แต่ `WorkOrders.handleRepairChanged` ทำแค่ reload jobs ไม่แจ้งเตือน; `startInterruption` ยังขึ้น toast สำเร็จปกติ; modal manual approve ยังใช้ `.catch(() => ({action:'none'}))` กลืน error เป็น none
- Root cause + ประเภท: failed sync result not surfaced to user and modal still catches as none (swallowed cross-record sync failure)
- จุดแก้: `src/features/workorders/workOrderInterruptionHandlers.js` — ส่ง `error` ไปกับ event, track `linkedWoRepairSyncFailed` แล้วเปลี่ยน toast เป็น warning ระบุว่าซิงค์ linked WO ไม่สำเร็จ; `src/features/workorders/WorkOrders.jsx` — `handleRepairChanged` แสดง `toast.warning` เมื่อ `woSyncAction === 'failed'`; `src/features/workorders/WorkOrdersInterruptionModal.jsx` — เปลี่ยน `.catch` เป็น try/catch log warning + คืน `{action:'failed', error}` และส่ง event พร้อม error
- Regression tests: `src/features/workorders/workOrderInterruptionHandlers.test.js` — AO-16 residual (toast warning แทน info + event มี error); `src/features/workorders/WorkOrdersInterruptionModal.test.jsx` — manual approve sync fail ส่ง failed/error และ log warning
- รอบลูป: 0; targeted 179 tests ×3 ผ่าน; lint 0 errors (2379 warnings); build clean; revert-check source-only fail 1/pass 161 (modal); full suite 435 files / 3992 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; success path toast.info เดิมไม่เปลี่ยนเมื่อ sync สำเร็จ; release failure ยัง reload jobs และแจ้งเตือนผ่าน handler; modal ยังคง updatedReq ใน local state
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix R-12 — duplicate deterministic history PK on prepare retry is idempotent success (2026-12-18)

- `[R-12]` อาการ: retry prepare ของใบเบิกที่ partial state มี `LOG-SPARE-<request>-<track>` อยู่แล้ว → `NeedleHistoryAPI.create` โยน duplicate/unique error; catch เดิมไม่ revert สถานะ (ถูกต้อง) แต่ยัง `throw logErr` ต่อ → UI แสดง error, ไม่เรียก `onPrepared`, สถานะใน UI ค้าง PENDING ทั้งที่ DB เป็น PREPARED แล้ว
- Root cause + ประเภท: duplicate-PK idempotency branch still threw instead of completing the retried prepare (partial-failure recovery bug)
- จุดแก้: `src/components/repair/SpareNeedleFlow.jsx` — เมื่อ `isDuplicatePk` ให้ log warning แล้วถือว่า ledger row ถูกเขียนแล้ว (idempotent retry) ดำเนินการต่อจนจบ prepare/onPrepared; กรณี error อื่นยัง rollback + throw เหมือนเดิม
- Regression tests: `src/components/repair/SpareNeedleFlow.test.jsx` — residual test duplicate PK → `onPrepared` ถูกเรียกด้วย PREPARED และไม่มี error message
- รอบลูป: 0; targeted 31 tests ×3 ผ่าน; lint 0 errors (2379 warnings); build clean; revert-check source-only fail 1/pass 23; full suite 435 files / 3993 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; non-duplicate rollback behavior เดิมไม่เปลี่ยน; existing #10 test (ไม่ revert PREPARED) ผ่านต่อ; deterministic log id ยังผูก request+track
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix R-9 — refuse deleting spare parts with remaining stock or stock ledger history (2026-12-18)

- `[R-9]` อาการ: `SpareParts.del` ลบอะไหล่ที่มี `Stock_Qty > 0` หรือมี `stocktransactions` อ้าง `Part_ID` ได้ทันที → แถวอะไหล่หายแต่ ledger ยังอยู่เป็น orphan; ต่อมาแก้/ลบ ledger แถวนั้นไม่ได้เพราะ resolve part ไม่เจอ
- Root cause + ประเภท: delete path ไม่มี stock/history guard (missing referential guard ก่อนลบ)
- จุดแก้: `src/features/spareparts/SpareParts.jsx` — `del` อ่าน live part ก่อน, ปฏิเสธถ้า `Stock_Qty > 0` หรือมี stocktxn ที่ `Part_ID` ตรง; ถ้าอ่านประวัติไม่ได้ fail closed; แสดง toast ชัดเจน และย้าย confirm ไปหลัง guard
- Regression tests: `src/features/spareparts/inventorySiblingGuards.regression.test.jsx` — 2 cases (สต็อกคงเหลือปฏิเสธ, zero-stock แต่มี ledger history ปฏิเสธ; remove/confirm ไม่ถูกเรียก)
- รอบลูป: 0; targeted 60 tests ×3 ผ่าน; lint 0 errors (2379 warnings); build clean; revert-check source-only fail 2/pass 4; full suite 435 files / 3995 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; ยังลบอะไหล่ใหม่ที่ไม่มีสต็อก/ประวัติได้ตามเดิม; rollback paths ที่เรียก SparePartAPI.delete ตรงไม่ถูก guard นี้กระทบ
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix R-1 — cross-device LINE OAuth QR handoff binds cookie on scanning browser (2026-12-18)

- `[R-1 / AO-15 residual]` อาการ: โหมด `oauth_only` บนหน้าจอ QR (`/api/auth/line/login?format=json`) แสดง LINE authorize URL ตรง ๆ; เมื่อสแกนด้วยโทรศัพท์ callback มาที่เบราว์เซอร์โทรศัพท์ซึ่งไม่มี `line_oauth_state` cookie ของเครื่อง desktop → ถูกปฏิเสธ `ไม่ผูกกับเบราว์เซอร์นี้ (CSRF Failed)` (cross-device QR regression)
- Root cause + ประเภท: browser-binding cookie ถูกตั้งเฉพาะเครื่องที่เรียก JSON แต่ QR ถูกเปิดบนอีกเครื่อง; ไม่มี handoff endpoint ให้เครื่องสแกนผูก cookie (cross-device auth flow regression)
- จุดแก้: `functions/api/auth/line/login.js` — ในโหมด OAuth JSON ส่ง `url` เป็น same-origin `/api/auth/line/login?resume_state=<signed state>`; เพิ่ม branch `resume_state` ตรวจ HMAC state (`purpose/nonce`) แล้วตั้ง `line_oauth_state` cookie บนเบราว์เซอร์ที่เปิด handoff ก่อน redirect ไป LINE authorize (`state` เดิม); state ปลอม/หมดอายุ reject ด้วย `line_error`; same-device direct flow และ cookie check ใน callback เดิมยังทำงานเหมือนเดิม
- Regression tests: `functions/api/auth/line/oauthCookieBinding.regression.test.js` — 3 cases (JSON คืน handoff URL; resume_state ตั้ง cookie + redirect ไป LINE ด้วย state/config เดิม; forged resume_state reject)
- รอบลูป: 0; targeted 17 tests ×3 ผ่าน; lint 0 errors (2379 warnings); build clean; revert-check source-only fail 3/pass 4; full suite 435 files / 3998 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; callback ยังบังคับ cookie ทุกครั้ง; state HMAC ต้องถูกต้องและหมดอายุตาม token; bot QR flow เดิมไม่เปลี่ยน; ไม่มี schema/data change
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix R-0 — fail closed when prepare live-version read fails (2026-12-18)

- `[R-0 / AO-7 residual]` อาการ: `StepPrepareSpareNeedle` อ่าน live version (`getById withMeta`) ล้มเหลวหรือไม่ได้ meta → เดิม proceeds เรียก `SpareNeedleRequestAPI.update` โดยไม่มี `expectedUpdatedAt` (fail-open) ทำให้ concurrent edit ในสถานะ PENDING อาจถูกเขียนทับ
- Root cause + ประเภท: live-read failure collapse to null and still perform unguarded write (fail-open)
- จุดแก้: `src/components/repair/SpareNeedleFlow.jsx` — track `prepareVersionFailedRef` เมื่อ `getById` reject หรือ response ไม่มี `storedUpdatedAt`; ส่ง `__versionReadFailed: true` ไปกับ payload; `src/api/entities.js` — `SpareNeedleRequestAPI.update` strip flag นี้และ reject ทันที (`โหลดเวอร์ชันใบเบิกไม่สำเร็จ`) ก่อนแตะ DB; legacy row ที่ `storedUpdatedAt: null` (มี meta property) ยังคง path เดิมตาม characterization BUG-032
- Regression tests: `src/api/entities.spareRequestClaim.test.js` — flag ถูก reject ก่อน DB query (ไม่มี eq/save); `src/components/repair/SpareNeedleFlow.test.jsx` — live read failure ส่ง `__versionReadFailed` และไม่มี fabricated expectedUpdatedAt
- รอบลูป: 0; targeted 39 tests ×3 ผ่าน; lint 0 errors (2379 warnings); build clean; revert-check source-only fail 2 (API + component); full suite 435 files / 4000 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; existing AO-7 tests (update ถูกเรียก, ไม่มี expectedUpdatedAt) ผ่านต่อ; legacy versionless row path ไม่改變; API strip flag ไม่หลุดลง DB
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix A12 — EditSpareNeedleModal stops fabricated version fallback and fails closed on live read failure (2026-12-18)

- `[A12]` อาการ: legacy row/`getById` ล้มเหลวทำให้ EditSpareNeedleModal ใช้ `req.updated_at` ที่ normalize สร้างขึ้นเอง หรือ version prop เก่าเป็น `expectedUpdatedAt` → เกิด false `SPARE_REQUEST_CLAIM_CONFLICT` หรือเขียนด้วย version เก่า; sibling ของ A-09/AO-7 ที่ Edit modal ยังไม่ถูกแก้
- Root cause + ประเภท: optimistic-concurrency version fallback fabricated on live read failure (sibling-path omission)
- จุดแก้: `src/components/repair/EditSpareNeedleModal.jsx` — ตัด fallback `req.updated_at` เมื่อมี `getById` และ live metadata ไม่มี `storedUpdatedAt`/อ่านล้มเหลว; track `versionFailedRef` แล้วส่ง `__versionReadFailed` ให้ API (R-0 strip + reject โหลดเวอร์ชันไม่สำเร็จก่อนแตะ DB); legacy row ที่ `storedUpdatedAt:null` ยังคงส่ง expectedStatus-only ตามเดิม; fallback `req.updated_at` ใช้เฉพาะเมื่อ API ไม่มี `getById`
- Regression tests: `src/components/repair/SpareNeedleModals.test.jsx` — 2 cases (live read reject ไม่ส่ง fabricated + flag fail-closed; legacy null meta ไม่ส่ง fabricated และไม่ fail-closed)
- รอบลูป: 0; targeted 22 tests ×3 ผ่าน; lint 0 errors (2379 warnings); build clean; revert-check source-only fail 1; full suite 435 files / 4002 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; A-7 captured-version behavior เดิมไม่เปลี่ยน; API sentinel ถูก strip ไม่หลุด DB; ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix A5 — StepComplete auto-accept surfaces linked-WO sync failure (2026-12-18)

- `[A5 / AO-16 sibling]` อาการ: `repairSteps.jsx` auto-accept (`StepComplete`) เรียก `syncRepairWorkOrderRecord(...).catch(() => {})` กลืน error เงียบ; เมื่อ linked-WO sync ล้มเหลว ผู้ใช้ไม่รู้ว่า linked WO อาจ stale (caller สุดท้ายที่ยัง swallow หลังแก้ handler + modal)
- Root cause + ประเภท: remaining sibling caller still swallowed sync error in auto-accept background flow (cross-record sync error hidden from UI)
- จุดแก้: `src/features/repairflow/repairSteps.jsx` — เปลี่ยน `.catch(() => {})` เป็น try/catch log warning (`[StepComplete] Auto-accept sync warning`) และตั้ง error banner ว่า `ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ` โดยยังคง auto-accept + `onRequestChange` ตามเดิม
- Regression tests: `src/features/repairflow/stepComplete.test.jsx` — residual test sync fail → แสดง warning, log warning, ยังคง onRequestChange IN_PROGRESS
- รอบลูป: 0; targeted 50 tests ×3 ผ่าน; lint 0 errors (2381 warnings); build clean; revert-check source-only fail 1/pass 19; full suite 435 files / 4003 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; success/auto-accept behavior เดิมไม่เปลี่ยน; ไม่มี caller `syncRepairWorkOrderRecord` ที่ swallow เงียบเหลือใน flow นี้ (rollback path อื่นมี console.warn)
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix A14 remainder — shared canonical needle ledger id across all log creators (2026-12-18)

- `[A14 / sibling]` อาการ: นอกจาก `StockTransactionModal` แล้ว ยังมี `UpdateGradeModal` (`needleSetModals.jsx`) และ `recordOpeningStockLog` (`needleInventoryModals.jsx`) ที่สร้าง `id` กับ `logId` ด้วย `Date.now()` สองครั้งแยกกัน → ข้าม ms/same-ms แล้ว id ไม่ตรง logId, void marker lookup ผิด/ชน PK ได้
- Root cause + ประเภท: duplicated ledger-id generation across sibling creators (exception ของ R-10 ที่แก้เฉพาะ StockTransactionModal)
- จุดแก้: `src/utils/needleLedger.js` — เพิ่ม `createNeedleLedgerId(prefix='LOG')` ใช้ `crypto.randomUUID()` fallback `Date.now()+random`; ใช้ helper นี้ใน `StockTransactionModal.jsx`, `needleSetModals.jsx` (UpdateGradeModal), `needleInventoryModals.jsx` (`recordOpeningStockLog`) โดยใช้ค่าเดียวเป็นทั้ง `id`/`logId`
- Regression tests: `src/utils/needleLedger.test.js` — same-ms 2 calls ได้ id ไม่ซ้ำ + prefix; `src/features/needlestock/StockTransactionModal.test.jsx` — UpdateGradeModal `id === logId`; `src/features/needlestock/needleInventoryModals.test.js` — opening log `id === logId` + prefix `LOG-OPEN-`
- รอบลูป: 0; targeted 82 tests ×3 ผ่าน; lint 0 errors (2381 warnings); build clean; revert-check source-only fail 2; full suite 435 files / 4006 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; รูปแบบ prefix `LOG-` / `LOG-OPEN-` เดิมคงอยู่; normalizeNeedleLog/void/return helpers ไม่เปลี่ยน; R-10 test เดิมผ่าน
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix A4 server guard — reject sparepart delete with stock or ledger history in D1 query (2026-12-18)

- `[A4 / server-side]` อาการ: UI guard ใน `SpareParts.del` กันได้เฉพาะ path หน้าจอ แต่ client/API ตรงยังส่ง `DELETE spareparts` ผ่าน `/api/d1/query` ได้ ทำให้อะไหล่ที่มี `Stock_Qty` หรือ `stocktransactions` อ้างอิงหายและเกิด orphan ledger
- Root cause + ประเภท: destructive delete guard ไม่มีที่ server (client-only guard)
- จุดแก้: `functions/api/d1/query.js` — ใน delete branch เมื่อ `table === 'spareparts'`: fail closed 503 ถ้าอ่านแถว/spare transactions ไม่ได้; reject 409 ถ้า `Stock_Qty !== 0` หรือมี `stocktransactions WHERE Part_ID = ?`; ปฏิเสธก่อน `DELETE`
- Regression tests: `functions/api/d1/sparePartDeleteGuard.regression.test.js` — 4 cases (stock >0 409, zero-stock + ledger 409, zero-stock no ledger 200, pre-read failure 503; ทุก reject case ไม่ execute DELETE)
- รอบลูป: 0; targeted 106 tests ×3 ผ่าน; lint 0 errors (2386 warnings); build clean; revert-check source-only fail 3/pass 1; full suite 436 files / 4010 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: symptom หาย; rollback paths ที่ลบอะไหล่ใหม่ (stock 0/no txn) ยังผ่าน; admin/permission gate เดิมไม่เปลี่ยน; ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ
- Commit: branch `fix/bughunt-remaining-a01-a02-bn-rk` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix B-1 — rollback newly created spare part with opening stock rejected by delete guard (2026-12-18)

- `[B-1]` อาการ: `SpareParts.submit` สร้างอะไหล่ใหม่ที่มี `Stock_Qty` เริ่มต้น > 0 สำเร็จ แต่ `StockTxnAPI.create` ล้มเหลว → rollback เรียก `SparePartAPI.delete` ตรง ๆ แล้ว server guard (`functions/api/d1/query.js`) ตอบ 409 เพราะ `Stock_Qty !== 0` → คืนสถานะไม่สำเร็จ อะไหล่/สต็อกใหม่ค้างเป็น orphan ไม่มี ledger
- Root cause + ประเภท: shared `compensateSingleOperation` (`src/utils/inventory.js`) ไม่รู้ยอด stock ที่สร้าง จึงไม่ zero ก่อนลบ และ caller ไม่ส่ง `stockQty` ของรายการที่สร้าง (rollback compensation gap)
- จุดแก้: `src/utils/inventory.js` — compensation `createPart` อ่าน live row ผ่าน `get`, ตรวจ `liveQty === recordedQty` (ถ้าเปลี่ยน fail safe reason `live-row-changed`), zero stock ด้วย `updateStockCas` (fallback `update`) ก่อน `delete`, restore stock เดิมถ้า delete ล้มเหลว และถือว่า row หายระหว่าง restore = delete สำเร็จ; `rollbackSparePartMutation` ส่ง `stockQty: appliedQty`; `isMissingRowErrorStrict` รู้จักข้อความ row-not-found ของ stock-cas (`ไม่พบอะไหล่รหัส`); `SpareParts.jsx`, `Purchasing.jsx`, `StockMovement.jsx` ส่ง `stockQty` ของ part ที่สร้างเข้า rollback op
- Regression tests: `src/utils/inventory.test.js` — 6 cases (zero→delete, forward appliedQty, restore เมื่อ delete fail, รวม delete+restore error, ปฏิเสธเมื่อ live stock เปลี่ยน, lost delete response + restore 404 row missing); `src/features/spareparts/SparePartsView.test.jsx` — 1 case B-1 component rollback สำเร็จและ toast คืนยอดเดิม
- รอบลูป: 1 (Step-10 bug-hunt พบ restore error handling ของ delete response lost → แก้ + เพิ่มเทสต์); targeted 99 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source-only fail 7/pass 53; restored 60/60 pass; full suite 436 files / 4017 tests passed
- Review note: self-review + Step-10 bug-hunt read-only: target symptom หาย; server guard invariant เดิม (stock != 0 / มี ledger → 409, pre-read fail → 503) ไม่เปลี่ยน; existing call-order tests `deleteTxn→casPart→deletePart` ผ่าน; ยังพบ sibling path ใหม่ที่ `Purchasing` PO receive marker ผูก Part_ID กับ part ใหม่ก่อน PO save (แยก finding รออนุมัติ ไม่รวมใน diff นี้); ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ (คืน `inventory.js` + 3 callers + tests + BUG_LOG; server guard/DB ไม่ถูกแก้)
- Commit: branch `fix/b1-sparepart-rollback-delete-guard` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix B-1 sibling — PO receive rollback detaches receive marker before deleting newly created spare part (2026-12-18)

- `[B-1 sibling]` อาการ: PO receive สร้างอะไหล่ใหม่ (หรือ part ถูก pre-create จาก `ensureMissingSparePartsForPO` ด้วย `Stock_Qty: 0`) แล้วสร้าง/ผูก receive marker (`stocktransactions.Part_ID`) ก่อน save PO; เมื่อ save PO ล้มเหลว rollback zero stock แล้ว `delete` ถูก server guard ปฏิเสธ 409 เพราะ marker ยังอ้าง Part_ID → part/stock/marker ค้าง และ draft/pending marker ไม่ถูก cleanup
- Root cause + ประเภท: rollback journal `createPart` ไม่มี marker ที่ต้อง detach ก่อนลบ; compensation ลบ part ขณะ ledger ยัง link Part_ID (referential guard conflict) และกรณี marker linked ก่อน `writePartStock` ล้มเหลวก็ไม่ถูก attach
- จุดแก้: `src/features/purchasing/Purchasing.jsx` — `attachReceiveMarkerToCreatePartOp` ผูก `releaseTxnId` ให้ `createPart` rollback op ทั้งกรณี pending marker และ recovered `existingReceiveTxn` โดย attach ก่อน `writePartStock` เมื่อ part ถูก pre-create (กัน write fail) และ attach ซ้ำหลัง backfill สำเร็จ; `src/utils/inventory.js` — compensation `createPart` zero stock ก่อน, อ่าน live marker ผ่าน `stockTxnApi.get`, detach `Part_ID: null` (missing row ถือว่า detach แล้ว; marker ชี้ part อื่น → fail safe `receive-txn-relinked`), delete part, restore stock + relink marker ถ้า delete/zero-detach ล้มเหลว; cleanup draft/pending marker ใน submit ยังคงผูก `rollbackOk` ตาม B-12 characterization
- Regression tests: `src/features/purchasing/poReceiveNewPartRollback.regression.test.jsx` — 4 cases (quick receive conflict detach+delete+retry recover, recovered marker path, failed new RECEIVED PO cleanup draft/part/marker, stock write fail หลัง marker linked); `src/utils/inventory.test.js` — 6 cases (zero→live marker read→detach→delete order, zero-stock detach, missing marker, delete fail restore+relink, marker linked other part fail safe, detach fail restore stock / live stock changed)
- รอบลูป: 1 (Step-10 bug-hunt พบ gap attach marker ก่อน `writePartStock` → แก้ + add test); targeted 171 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source-only fail 9/pass 40; restored 49/49 pass; full suite 437 files / 4027 tests passed
- Review note: self-review + Step-10 bug-hunt read-only + Code Review 2 แกน: target symptom หาย; detach reorder หลัง zero สำเร็จ + live read + relink เมื่อ delete fail ตามผล review; server guard invariant เดิมไม่เปลี่ยน; existing idempotency/recovery/B-12 tests ผ่าน; ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ (คืน `Purchasing.jsx` + `inventory.js` + tests + BUG_LOG; server guard/DB ไม่ถูกแก้)
- Commit: branch `fix/b1-sibling-po-receive-rollback` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix A-1 — desktop LINE OAuth QR polling never completes after phone authorization (2026-12-18)

- `[A-1]` อาการ: โหมด LINE OAuth (`login_mode: 'oauth_only'`/OAuth fallback) บน desktop Login ขอ `/api/auth/line/login?format=json` ได้ `session_code` + handoff URL (signed state) แล้ว poll `check_session=CODE`; เมื่อสแกน QR บนมือถือและ authorize LINE สำเร็จ `/api/auth/line/callback` สร้าง user/token/exchangeCode ให้มือถือแต่ไม่เคยอัปเดต `line_login_session_<CODE>` เป็น authenticated → desktop polling ค้าง `pending` จนหมดอายุ 410
- Root cause + ประเภท: signed OAuth state ไม่มี reference ไปยัง QR session และ callback ไม่ได้ bind ผล OAuth กลับไปยัง pending session ที่ desktop กำลัง poll (cross-device state propagation gap)
- จุดแก้: `functions/api/auth/line/login.js` — ฝัง `sessionCode` ใน signed state เฉพาะ flow ที่ต้อง poll (`format=json` และไม่ใช่ `bind_session=0`); `functions/api/auth/line/callback.js` — `bindQrLoginSession` อ่าน pending session แล้วอัปเดตเป็น authenticated + user (ไม่เก็บ raw bearer token), ไม่แตะ session ที่หมดอายุ/ไม่ใช่ pending, และถ้า sync ล้มเหลว redirect `line_error` แทนการเงียบ; `functions/api/auth/line/qrSession.js` — shared pure helper สำหรับ key/parser/TTL 10 นาที/สร้าง authenticated payload; `src/features/auth/Login.jsx` — mobile direct LINE login ส่ง `bind_session=0` (ไม่ bind session ที่ไม่มี desktop poll), ปุ่ม QR ยัง bind ตามเดิม
- Regression tests: `functions/api/auth/line/oauthQrPolling.regression.test.js` — 4 cases (full flow: format=json → pending poll → handoff cookie → callback bind → desktop authenticated + single-use replay 404, expired session not resurrected, mobile direct bind_session=0 ไม่ bind, session sync fail → line_error + ไม่มี exchange orphan)
- รอบลูป: 1 (Step-10/Code Review แก้ duplication TTL/key/parser, token-at-rest, bind scope, error surfacing); targeted 21 tests ผ่าน; lint 0 errors; build clean; revert-check source-only fail 2/pass 19; restored 21/21 pass; full suite 438 files / 4031 tests passed
- Review note: self-review + Step-10 bug-hunt read-only + Code Review 2 แกน: target symptom หาย; OAuth state HMAC + nonce cookie binding/CSRF, single-use poll consume, fresh token mint/live user resolution, bot QR, magic link คงเดิม; พบ residual security/UX findings แยกและรายงานรออนุมัติ (QR-login session fixation class เดิม + inactive user desktop polling ยัง pending) ไม่รวมใน diff; ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ (คืน `login.js` + `callback.js` + `qrSession.js` + `Login.jsx` + tests + BUG_LOG; DB schema ไม่เปลี่ยน)
- Commit: branch `fix/a1-line-oauth-qr-polling` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix A-1 residual — inactive user OAuth QR rejected session reports 403 to desktop polling (2026-12-18)

- `[A-1 residual / inactive]` อาการ: ผู้ใช้ `status='inactive'` สแกน OAuth QR → callback redirect `line_error` ไปมือถือแต่ไม่ mark `line_login_session_<CODE>` → desktop ยัง poll ได้ `pending` ทุก 2 วินาทีจนครบ 10 นาทีแล้วขึ้น “QR Code หมดอายุ” (misleading) แทนที่จะได้ 403 inactive
- Root cause + ประเภท: early return ฝั่ง inactive ใน callback ออกก่อนขั้น bind/sync QR session ทำให้ pending session ไม่มีสถานะ rejected ให้ `handleCheckSession` consume
- จุดแก้: `functions/api/auth/line/qrSession.js` — เพิ่ม `buildInactiveQrSession` + `INACTIVE_LINE_USER_MESSAGE` ใช้ pending/expiry guard เดิม (`resolvePendingSessionCode`) และไม่เก็บ user/token; `functions/api/auth/line/callback.js` — `rejectInactiveQrSession` อัปเดต pending session เป็น `status:'inactive'` + `error` ก่อน redirect มือถือ (sync fail ส่ง `line_error` ให้ผู้ใช้ทันที ไม่กลืนเงียบ); `functions/api/auth/line/login.js` — `handleCheckSession` consume session `inactive` แบบ single-use ผ่าน shared `consumeQrSession` แล้วตอบ 403 `{ok:false,status:'inactive',error}` (replay ได้ 404; authenticated branch ใช้ consume helper เดียวกัน)
- Regression tests: `functions/api/auth/line/oauthQrPolling.regression.test.js` — เพิ่ม 3 cases (inactive callback → session status inactive/no user → desktop poll 403 + error → session ถูกลบ → replay 404; guard ไม่เขียนทับ missing/expired/authenticated session; reject sync fail → line_error + ไม่มี exchange orphan) รวมไฟล์ 7 cases
- รอบลูป: 1 (Code Review แก้ duplication consume/message/status และเพิ่ม guard/error-path tests); targeted 24 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source-only fail 3/pass 21; restored 24/24 pass; full suite 438 files / 4034 tests passed
- Review note: self-review + Step-10 bug-hunt read-only + Code Review 2 แกน: target symptom หาย; expired/missing/non-pending sessions ไม่ถูกเขียนทับ; phone redirect `line_error` เดิมยังอยู่; authenticated inactive mid-flight branch เดิมไม่เปลี่ยน; security residual ข้อ QR-login session fixation บันทึกเป็น pending approval ชัดเจนใน BUG_LOG; ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ (คืน `qrSession.js` + `callback.js` + `login.js` + tests + BUG_LOG; DB schema ไม่เปลี่ยน)
- Commit: branch `fix/a1-inactive-qr-polling` (2026-12-18; hash ดู `git log --oneline -1`)

### Resolved — A-1 security residual: QR-login session fixation / poll credential exposure (2026-12-18)

- สถานะ: **แก้แล้ว (full fix - Desktop QR OAuth)** — ผู้ใช้อนุมัติแนวทาง full fix (phone-side confirmation + device binding + แยก poll credential ออกจาก QR) ดูรายละเอียดที่ Root-cause fix A-1 security residual ท้ายไฟล์ (branch `fix/a1-security-desktop-qr-confirm`)
- Finding (High): `sessionCode` ถูกฝังใน signed OAuth state (base64url JSON ไม่ได้ encrypt) ที่อยู่ใน handoff URL/QR และเป็น credential เดียวกับ `check_session=CODE`; ไม่มี phone-side confirmation/device binding ก่อน bind บัญชีผู้สแกนเข้ากับ pending session ของ desktop
- Trigger 1 (session fixation): attacker สร้าง QR/handoff URL ของตัวเอง (`session_code=AB12CD`) แล้วส่งให้เหยื่อสแกน/authorize LINE → callback bind บัญชีเหยื่อเข้ากับ session `AB12CD` → attacker poll `check_session=AB12CD` รับ bearer token ใหม่ของเหยื่อ
- Trigger 2 (QR decode): ผู้ที่ถ่ายภาพ/เห็น QR decode `resume_state` ออกมาเห็น `sessionCode` แล้วแข่ง poll หลังเหยื่อ authorize เพื่อรับ token ก่อน desktop
- Impact: ผู้โจมตีได้ bearer token ของบัญชีเหยื่อ (สิทธิ์ตาม user นั้น); เป็น session fixation/login-CSRF class เดียวกับ bot QR flow เดิม
- แนวทางแก้ที่ต้องอนุมัติ: แยก poll secret ออกจาก QR/state (server-side opaque mapping หรือ encrypt state), เพิ่มขั้นตอนยืนยันการ Login บนมือถือ/แสดงอุปกรณ์ปลายทาง, พิจารณาลด TTL/หมุนรหัส/ไม่ bind direct mobile OAuth, และเพิ่ม regression/security tests ตามแนวทางที่เลือก
- งานที่ทำแล้วใน A-1 ที่ช่วยลดผลกระทบบางส่วน: ไม่เก็บ raw bearer token ลง QR session, mobile direct ใช้ `bind_session=0`, session ถูก consume ครั้งเดียว และต้องมี valid signed state + nonce cookie ก่อน callback

### Root-cause fix A-2 — dirty initial Telegram draft skips malformed/unreadable config validation (2026-12-18)

- `[A-2]` อาการ: `SettingsPage` อ่าน `telegram_settings` ครั้งแรกแบบ async; ถ้าผู้ใช้แก้ Telegram ก่อน read resolve (`dirtySectionsRef.tg = true`) และค่า cloud เป็น malformed JSON → เดิม `JSON.parse` อยู่ใน dirty guard จึงถูกข้าม → `settingsLoadErrors.tg` เป็น false → กดบันทึกได้และเขียนทับค่า cloud ที่อ่านไม่ได้; รวมถึง JSON ที่ parse ผ่านแต่ไม่ใช่ object (`null`/array/primitive) ก็หลุด validation ตอน dirty
- Root cause + ประเภท: validation ถูกผูกอยู่หลัง dirty guard แทนที่จะ validate ก่อนแล้วค่อย skip การ apply draft (validation-order gap)
- จุดแก้: `src/features/settings/SettingsPage.jsx` — เพิ่ม pure helper `parseTelegramSettingsValue` (parse JSON + บังคับ plain object ไม่รับ null/array/primitive) ใช้ทั้ง initial mount effect และ `reloadSettings` โดย validate ก่อน dirty guard และ apply เฉพาะตอน clean; malformed/unreadable ถูก catch เข้า `loadErrors.tg` และ block save/test/admin ตาม guard เดิม; draft ผู้ใช้ไม่ถูกทับ
- Regression tests: `src/features/settings/SettingsPage.guards.test.jsx` — 4 cases (dirty initial + malformed JSON block save & preserve draft; dirty initial + non-object JSON `null` / `[]` / `123` block save & preserve draft)
- รอบลูป: 1 (Step-10 bug-hunt พบ non-object JSON หลุด validation เพิ่ม helper shape check + tests); targeted 41 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source-only fail 4/pass 37; restored 41/41 pass; full suite 438 files / 4038 tests passed
- Review note: self-review + Step-10 bug-hunt read-only + Code Review 2 แกน: target symptom หาย; clean Telegram load ยัง setTg + saveTelegramSettings(cfg) ตามเดิม; reload/save/test/admin permission guards เดิมไม่เปลี่ยน; existing tests ไม่ถูกแก้; ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ (คืน `SettingsPage.jsx` + tests + BUG_LOG; DB schema ไม่เปลี่ยน)
- Commit: branch `fix/a2-settings-initial-dirty-telegram-validation` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix B-2 — audit append endpoint accepts arbitrary non-viewer entries and emits no realtime event (2026-12-18)

- `[B-2]` อาการ: `POST /api/d1/audit-log` เปิดให้ active non-viewer ทุกคน append audit entry ได้โดยไม่มี allowlist ของ `Module`/`ActionType`/`FieldName` → ปลอม action type/field ใดก็ได้ (เช่น `WORKORDER/DELETE`) และหลัง insert ไม่ได้เขียน `_d1_change_log` ทำให้หน้า Logs/PMLog ไม่ได้รับ realtime update
- Root cause + ประเภท: dedicated append endpoint sanitize แค่ความยาว/ชนิด field + derive actor แต่ไม่จำกัด entry shape และไม่ broadcast realtime event ตาม convention ของ D1 query route
- จุดแก้: `functions/api/d1/audit-log.js` — เพิ่ม `ALLOWED_APPEND_ENTRIES` allowlist เฉพาะ client detail entries จริง (PM: CHECK_PLAN/CenterCheck, BACKFILL_PM_LAST_DATE/Last_PM_Date, CREATE/CREATE_PLAN, UPDATE/UPDATE_PLAN|LOG_PM|EDIT_PLAN, DELETE/MERGE_DUPLICATE; PM_NEEDLE: CREATE|UPDATE/NeedleCondition; CYLINDERS: UPDATE/MachineChange|CylinderUpdate, SWAP/SwapCylinder) ตรวจ own-property ก่อน insert (ไม่ผ่าน → 400, ไม่มี write); หลัง insert สำเร็จเขียน `_d1_change_log` (`auditlogs`, `INSERT`, id, JSON ของ `sanitizeRowForRole('auditlogs', row, 'viewer')`) แบบ best-effort (fail → console.warn แต่ audit append ยัง 200)
- Regression tests: `functions/api/d1/auditLogAppend.regression.test.js` — เพิ่ม 5 cases (reject arbitrary Module/ActionType; reject forged ActionType/FieldName combo; allow documented client shapes ครบ 12 แบบ; change log INSERT event sanitized; change-log fail ไม่ทำให้ append fail) รวมไฟล์ 9 cases
- รอบลูป: 0; targeted 14 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source-only fail 4/pass 10; restored 14/14 pass; full suite 438 files / 4043 tests passed
- Review note: self-review + Step-10 bug-hunt read-only + Code Review 2 แกน: target symptom หาย; actor derive จาก token, length/type sanitize เดิม, viewer 403, generic `/api/d1/query` auditlogs admin-only เดิมไม่เปลี่ยน; client call sites ทั้งหมดตรง allowlist; ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ (คืน `audit-log.js` + tests + BUG_LOG; DB schema ไม่เปลี่ยน)
- Commit: branch `fix/b2-audit-append-allowlist-realtime` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix B-3 — stale version-read failure atomic contamination in spare-needle edit/prepare (2026-12-18)

- `[B-3]` อาการ: `EditSpareNeedleModal` เก็บสถานะอ่าน version ล้มเหลวใน `versionFailedRef` ที่ promise เก่าเขียนทับได้; ถ้า request/modal เปลี่ยนแล้ว promise เดิม reject ภายหลัง จะทำให้ submit ของ request ปัจจุบันได้ `__versionReadFailed: true` ผิด ๆ และถูก API reject (fail-closed ปลอม) — sibling `StepPrepareSpareNeedle` (`prepareVersionFailedRef`) มี race เดียวกัน
- Root cause + ประเภท: async read outcome ถูกแยกเป็น mutable ref ร่วมกัน แทนการผูกผลลัพธ์ไว้กับ promise ของ effect ปัจจุบัน (async shared-state race)
- จุดแก้: `src/components/repair/EditSpareNeedleModal.jsx` — version read promise resolve เป็น `{ version, failed }` ในตัวเอง; ลบ `versionFailedRef`/`.then` ref rewrite; submit await promise ปัจจุบันแล้วใช้ `failed` จากผลลัพธ์; `src/components/repair/SpareNeedleFlow.jsx` — ใช้ pattern เดียวกันกับ `prepareVersionRef` ลบ `prepareVersionFailedRef`
- Regression tests: `src/components/repair/SpareNeedleModals.test.jsx` — 1 case stale rejected read จาก request A ไม่ทำให้ draft ของ request B (legacy `storedUpdatedAt:null`) ส่ง `__versionReadFailed`/`expectedUpdatedAt`; `src/components/repair/SpareNeedleFlow.test.jsx` — 1 case sibling prepare race เดียวกัน
- รอบลูป: 0; targeted 49 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source-only fail 2/pass 47; restored 49/49 pass; full suite 438 files / 4045 tests passed
- Review note: self-review + Step-10 bug-hunt read-only + Code Review 2 แกน: target symptom หาย; A-7 stored version capture, A-12/R-0 fail-closed, legacy storedUpdatedAt:null, no-getById fallback เดิมครบ; `SpareNeedleRequestAPI.update` strip/reject `__versionReadFailed` ก่อนแตะ DB ตามเดิม; ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ (คืน `EditSpareNeedleModal.jsx` + `SpareNeedleFlow.jsx` + tests + BUG_LOG; DB schema ไม่เปลี่ยน)
- Commit: branch `fix/b3-version-failed-race` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix C-1 — SpareParts.submit could hang awaiting a stuck category load (2026-12-18)

- `[C-1]` อาการ: `SpareParts.submit` บันทึกอะไหล่แล้วเรียก `await addCategoryWhenReady(form.Category)`; ถ้า initial category fetch (`loadPromiseRef.current`) ค้างไม่ settle (network hang) การ await จะไม่มีที่สิ้นสุด → modal ค้างสถานะ saving และไม่แสดง warning/ปิด modal แม้ part ถูกบันทึกแล้ว
- Root cause + ประเภท: wait-for-initial-load ใน `addCategoryInternal` ไม่มี timeout bound (unbounded async wait)
- จุดแก้: `src/modules/sparePart/useSparePartCategories.js` — export `CATEGORY_LOAD_WAIT_TIMEOUT_MS = 5000`; race `loadPromiseRef.current` กับ timer ใน `waitForLoading` path, clearTimeout ใน `finally`; ครบเวลา → คืน `{success:false, error:'โหลดหมวดหมู่ใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง'}` โดยไม่ mutate/persist หมวดหมู่; โหลดปกติยังรอแล้วบันทึกต่อ/ตรวจ `loadErrorRef` เดิม; non-waiting paths (add/edit/delete/reset) ไม่เปลี่ยน
- Regression tests: `src/modules/sparePart/useSparePartCategories.test.js` — 1 case (fake timers: stuck initial fetch → addCategoryWhenReady resolve failure หลัง timeout, ไม่เรียก saveSparePartCategories แม้ fetch resolve มาทีหลัง)
- รอบลูป: 0; targeted 53 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source-only fail 1/pass 52; restored 53/53 pass; full suite 438 files / 4046 tests passed
- Review note: self-review + Step-10 bug-hunt read-only + Code Review 2 แกน: target symptom หาย; AO-12 residual normal wait behavior คงเดิม; loadError blocking เดิม; non-waiting mutations เดิม; timer cleanup ครบ; rename `loaded` → `settled` ตาม Standards; ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ (คืน `useSparePartCategories.js` + tests + BUG_LOG; DB schema ไม่เปลี่ยน)
- Commit: branch `fix/c1-category-load-timeout` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix C-2 — duplicate linked-WO sync warning toasts in interruption start (2026-12-18)

- `[C-2]` อาการ: เมื่อ linked WO sync ของ repair target ล้มเหลวใน `startInterruption` handler แสดง `toast.warning` เองอยู่แล้ว และส่ง `onRepairChanged({ woSyncAction:'failed', error })` ให้ `WorkOrders.handleRepairChanged` ซึ่งก็ `toast.warning` อีกครั้ง → ผู้ใช้เห็น warning ซ้อน 2 อันสำหรับ failure เดียวกัน
- Root cause + ประเภท: warning toast ownership ซ้ำซ้อนระหว่าง interruption handler กับ WorkOrders event handler โดยไม่มี marker ว่า producer แจ้งเตือนไปแล้ว
- จุดแก้: `src/features/workorders/workOrderInterruptionHandlers.js` — export pure helper `shouldWarnLinkedRepairSyncFailure(event)`; `startInterruption` ใช้ `emitTargetRepairSyncChanged` สร้าง event เดียวและใส่ `woSyncWarningHandled: true` เมื่อ `woSyncAction === 'failed'` (ทั้ง approved/updated repair branches); helper warning กลาง `warnLinkedRepairSyncFailed` ใช้ทั้ง early-return กรณี lock commit unavailable และ final toast; `src/features/workorders/WorkOrders.jsx` — `handleRepairChanged` ใช้ `shouldWarnLinkedRepairSyncFailure(event)` จึงข้าม warning ที่ producer แจ้งแล้ว แต่ยังเตือนสำหรับ manual-approve modal/release path ที่ไม่ได้แจ้งเอง
- Regression tests: `src/features/workorders/workOrderInterruptionHandlers.test.js` — 2 cases (failed sync event มี `woSyncWarningHandled` + helper false/true ตาม producer, handler toast เดียว; lock commit unavailable early return ยังแสดง linked-sync warning)
- รอบลูป: 1 (Step-10 bug-hunt พบ early-return lock commit unavailable ไม่มี warning เพราะ flag ถูก suppress → เพิ่ม warning ก่อน return + test); targeted 172 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source-only fail 2/pass 170; restored 172/172 pass; full suite 438 files / 4048 tests passed
- Review note: self-review + Step-10 bug-hunt read-only + Code Review 2 แกน: target symptom หาย; manual approve modal/release path ยังได้ warning 1 ครั้ง; success/info toast เดิมไม่เปลี่ยน; helper/event builder ลด duplicated branch ตาม Standards; ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ (คืน `workOrderInterruptionHandlers.js` + `WorkOrders.jsx` + tests + BUG_LOG; DB schema ไม่เปลี่ยน)
- Commit: branch `fix/c2-duplicate-sync-warning-toasts` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix A-1 security residual — desktop LINE OAuth QR phone confirmation + opaque bind/poll secret separation (2026-12-18)

- `[A-1 security / full Desktop QR OAuth]` อาการ: `sessionCode` ถูกฝังใน signed OAuth state (base64url JSON ไม่ได้ encrypt) ที่อยู่ใน handoff URL/QR และเป็น credential เดียวกับ `check_session=CODE`; ไม่มี phone-side confirmation/device binding ก่อน bind บัญชีผู้สแกนเข้ากับ pending session ของ desktop → attacker สร้าง QR เองหรือ decode QR แล้ว poll รับ bearer token ของเหยื่อได้
- Root cause + ประเภท: QR/handoff artifact ทำหน้าที่เป็นทั้ง poll credential และ bind credential; callback bind บัญชีเข้ากับ desktop session ทันทีโดยไม่มีการยืนยันจากมือถือ (credential confusion + missing confirmation / session fixation)
- จุดแก้:
  - `functions/api/auth/line/qrSession.js` — shared pure helpers: `normalizeQrSessionCode`, `generateOpaqueToken` (crypto เท่านั้น ไม่ fallback `Math.random`), `secureTokenEquals`, `readCookieValue`, `qrBindKey`, state builders/validators `buildAwaitingConfirmQrSession`/`isQrSessionAwaitingConfirm`/`buildConfirmedQrSession`/`buildDeniedQrSession`, confirm cookie helpers (`line_qr_confirm_state` HttpOnly SameSite=Lax path `/api/auth/line/confirm` max-age 600)
  - `functions/api/auth/line/_lineStore.js` — shared D1 appconfigs helpers (`getConfigValue`/`getConfigRecord` พร้อม `throwOnError` สำหรับ fail-closed paths, `saveConfigValue`, `saveConfigValueCas` แบบ conditional `WHERE key = ? AND value = ?`, `deleteConfigValue`)
  - `functions/api/auth/line/login.js` — desktop OAuth QR (`format=json` + `bind_session!=0`) สร้าง `poll_secret` (opaque 48 hex) และ opaque `bindId`; เก็บ session `poll_secret`/`bind_id` + mapping `line_login_bind_<bindId>` → `{code, created_at}` (TTL 10 นาที); signed OAuth state มีแค่ `qrBindId` (ไม่มี `sessionCode`/`poll_secret`); JSON ส่ง `poll_secret` กลับเฉพาะ desktop; polling อ่าน `X-QR-Poll-Secret` header และเทียบ constant-time เมื่อ session มี `poll_secret` (legacy session ที่ไม่มี `poll_secret` ยัง poll ได้ตามเดิม), ตอบ `awaiting_confirm`, consume `denied` 403, ลบ bind mapping เมื่อ consume/expire/inactive/denied
  - `functions/api/auth/line/callback.js` — resolve bound session ด้วย strict DB read; pending session ที่ยังไม่หมดอายุ → อัปเดตเป็น `awaiting_confirm` + `confirm_id` + `user` (ไม่เก็บ/ส่ง token), สร้าง signed `line_qr_confirm` token แล้ว set เป็น HttpOnly cookie `line_qr_confirm_state` (ไม่ใส่ token ใน URL), redirect `/api/auth/line/confirm` พร้อม clear OAuth state cookie; bound session expired/missing/ไม่ pending → redirect phone `line_error` (ไม่ fallback auto phone login); inactive rejection ใช้ bound session; direct mobile `bind_session=0` คงเดิม
  - `functions/api/auth/line/confirm.js` — หน้า HTML ยืนยันบนมือถือ (GET แสดง code + ชื่อบัญชีที่ escape แล้ว + ปุ่มยืนยัน/ยกเลิก; headers CSP/no-store/no-referrer/X-Frame-Options DENY); POST อ่าน token จาก HttpOnly cookie เท่านั้น ตรวจ signed token purpose `line_qr_confirm` + session `awaiting_confirm` + `confirm_id` + TTL, อัปเดต session เป็น `authenticated` หรือ `denied` (ลบ `confirm_id`/`user` ตามสถานะ) ผ่าน CAS, ลบ bind mapping, clear confirm cookie; CAS conflict/ใช้ซ้ำ/หมดอายุ → 410; DB read/write fail → 503/500 (ไม่กลืนเงียบ); เขียน audit `AUTH/LOGIN` เฉพาะตอน confirm สำเร็จแบบ best-effort
  - `src/features/auth/Login.jsx` — เก็บ `poll_secret` และส่งผ่าน `X-QR-Poll-Secret` header (ไม่ใส่ query), แสดงสถานะ `awaiting_confirm` พร้อมรหัสตรวจสอบบนมือถือ, จัดการ `denied`/`forbidden`/`inactive`/`expired` และหยุด poll, คงข้อความ/โฟลว์ `bot_qr` เดิม
  - `functions/api/d1/query.js` — เพิ่ม `line_login_bind_` เป็น secret config key (ไม่ให้ generic API/audit เห็น); `functions/api/line-webhook.js` — cleanup ลบ `line_login_bind_%` ที่หมดอายุ
- Regression tests: `functions/api/auth/line/desktopQrConfirm.regression.test.js` — 6 cases (full flow: state/QR ไม่มี sessionCode/poll secret, poll secret enforcement, cookie-only confirm, awaiting_confirm → authenticated, replay/forged/wrong-purpose/mismatched/expired, cancel/denied, CAS concurrent, cleanup bind, HTML escaping); `functions/api/auth/line/oauthQrPolling.regression.test.js` — ปรับ 7 cases ของ A-1 ให้เป็น confirm contract ใหม่ (รวม expired bound callback → `line_error`, direct mobile คงเดิม, inactive/read/write fail); `src/features/auth/Login.qrConfirm.test.jsx` — 1 case (header poll secret, awaiting_confirm UI, denied error + stops polling)
- รอบลูป: 1 (Standards/Spec review findings แก้ครบ: shared store/validation helpers, strict DB read ไม่ bypass confirmation, CAS update confirm, crypto ไม่มี weak fallback, poll secret ย้ายเข้า header, confirm token ย้ายเข้า HttpOnly cookie/device binding, expired bound callback เป็น error); targeted 97 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source-only fail 3 ไฟล์ (1 test assertion + 2 import) / pass 83 of 84; restored 97/97 pass; full suite 440 files / 4055 tests passed
- Review note: self-review + Step-10 bug-hunt read-only (no confirmed findings) + Code Review 2 แกน: target symptom หาย; `bot_qr` flow คงเดิม (อยู่นอก scope full Desktop QR OAuth ที่เลือก); phone confirmation page แสดงรหัสตรวจสอบให้ผู้ใช้เทียบกับหน้าจอคอมพิวเตอร์; attacker-initiated QR phishing ยังอาศัยการตรวจรหัส/ปฏิเสธของผู้ใช้; ไม่มี schema/data migration
- Rollback plan: revert commit นี้ได้จบ (คืน `callback.js` + `login.js` + `qrSession.js` + `query.js` + `line-webhook.js` + `Login.jsx` + tests + BUG_LOG; ลบไฟล์ใหม่ `confirm.js` + `_lineStore.js`; DB schema ไม่เปลี่ยน; QR ที่ค้างก่อน deploy จะหมดอายุเองภายใน 10 นาที)
- Commit: branch `fix/a1-security-desktop-qr-confirm` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix A1 — linked-WO sync failures remain silent/missing in primary repair paths (2026-12-18)

- `[A1]` อาการ: ปิดงานซ่อมผ่าน `StepComplete.submit`, เปลี่ยนสถานะด่วนจาก `RepairRequests`, หรือ approve งานแทรกด้วย busy WO/repair แล้ว linked WorkOrder/Repair sync ล้มเหลว — ระบบยังรายงานสำเร็จหรือกลืน error ทำให้ linked record stale; กรณี StepApprove อาจเหลือช่างทั้งงานเดิมและงานใหม่
- Root cause + ประเภท: linked-WO sync result ถูก swallow/ไม่เรียกใน sibling call sites (`catch { console.warn }`, `{action:'none'}`, `.catch(() => {})`, missing reverse sync) — incomplete sibling-path fix (D) + regression test coverage gap (C)
- จุดแก้:
  - `src/features/repairflow/repairSteps.jsx` — manual `StepComplete.submit` sync catch แสดง error banner `ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ` แต่ยังคง `onUpdated` หลัง repair save สำเร็จ
  - `src/features/workorders/RepairRequests.jsx` — `syncCompletedRepair` normalize `{action:'none', error}` เป็น failed และคืน error; callers (edit submit + quick status) แสดง `toast.warning` และส่ง `error` ใน `onRepairChanged`
  - `src/features/repairflow/RepairPage.jsx` — StepApprove busy-WO reverse sync await/throw on failed (outer rollback คืน source WO + reverse sync กลับ), busy-repair branch sync linked WO หลัง release และ throw/rollback เมื่อ failed (rollback reverse sync linked WO กลับด้วย), rollback reverse sync failure ถูกเพิ่มใน `rollbackFailures`
  - `src/modules/repair/repairLifecycle.js` + `index.js` — shared `isRepairWorkOrderSyncFailure(result)` ใช้ร่วมทุก caller (failed action หรือ attached error)
- Call-site matrix: `StepComplete.submit` (repairSteps), `RepairRequests.submit`/`quickRepairStatus` (RepairRequests), `StepApprove` busyWorkOrder/busyRepair (RepairPage); tests ครอบทุก caller
- Regression tests: `src/features/repairflow/stepComplete.test.jsx` (manual completion sync failure → toast/error + repair completed), `src/features/workorders/RepairRequestsView.test.jsx` (quick status + edit submit failed → warning + forwarded `woSyncWarningHandled` error), `src/features/repairflow/stepApproveInterruption.test.jsx` (busy-repair + busy-WO linked sync failure → abort + rollback, approve not called), `src/modules/repair/repairLifecycle.test.js` (shared failure predicate)
- ประวัติ/เกิดซ้ำ: class นี้เคยแก้ `9286db8` (interruption flows), `be97296` (StepComplete auto-accept), BUG_LOG A5/R-4/AO-16 แต่ไม่ครอบ submit/quick/busy paths — **D (แก้ไม่ครบทุกจุด) + C (test ไม่ครอบทุก caller)**; process gap: ไม่มี call-site matrix/pattern sweep
- วิธีกันซ้ำ: บังคับ call-site matrix ต่อ shared sync helper; test warning/error path ต่อ caller; grep `.catch(() => {})` และ `action:'none'` ใน review/CI
- รอบลูป: 0; targeted 153 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source-only fail 5 A1 assertions (pass 77/82); restored 82/82 pass; full suite 440 files / 4061 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน `repairSteps.jsx` + `RepairRequests.jsx` + `RepairPage.jsx` + tests + BUG_LOG; DB schema ไม่เปลี่ยน)
- Commit: branch `fix/a1-linked-wo-sync-failures` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix A2 — non-admin Telegram/Gemini secret redaction breaks notifications and AI (2026-12-18)

- `[A2]` อาการ: non-admin อ่าน `telegram_settings`/`gemini_settings` ผ่าน D1 query แล้วได้ค่าที่ server redact (`bot_token`/`apiKey` หาย); client นำค่าที่ redact ไปเขียนทับ cache และเรียก Telegram/Gemini ด้วย token/key ว่าง → notification/AI ล้มเหลวแบบเงียบ
- Root cause + ประเภท: client-side operations ต้องใช้ secret ที่ server ตั้งใจซ่อนจาก non-admin (architecture mismatch หลัง security redaction)
- จุดแก้:
  - `functions/api/telegram-notify.js` — server relay สำหรับ supervisor/technician/completed/spare/test/crash; อ่าน `telegram_settings`+registry ฝั่ง server, resolve target ตาม kind (รวม `technician_chat_id` fallback), ส่ง Telegram, ไม่คืน token/chat id; viewer ส่งได้เฉพาะ crash
  - `functions/api/gemini-proxy.js` — POST รองรับ `models`/`generateContent` โดยแนบ API key จาก D1 ฝั่ง server และไม่คืน key (ไม่มี GET endpoint)
  - `src/utils/telegram.js` — เมื่อ cloud config ไม่มี `bot_token` (redacted) ใช้ `/api/telegram-notify`; admin/local token path เดิมยังใช้ direct API; `loadTelegramSettingsDB` ไม่เขียนทับ cache เต็มด้วยค่าที่ redact; crash relay ทำงานได้แม้ token ถูก redact
  - `src/utils/geminiVision.js` — redacted config ที่ enabled → `{apiKey:'server', serverManaged:true}`; `identifySparePartWithGemini` และ model fallback เรียก `/api/gemini-proxy` พร้อม Bearer token; direct API path เดิมสำหรับ key ที่ผู้ใช้มี
- Regression tests: `functions/api/telegram-notify.regression.test.js` (4 cases: relay technician/no token leak, technician_chat_id fallback with empty name, viewer 403, viewer crash rendered server-side without raw HTML), `functions/api/gemini-proxy.regression.test.js` (2 cases: generate forwards server key/no leak, disabled server config 400), `src/utils/telegram.serverRelay.regression.test.js` (3 cases: redacted config uses relay/cache token preserved, crash relay with structured details, 2xx without `ok:true` treated as failure), `src/utils/geminiVision.serverProxy.regression.test.js` (redacted enabled config routes AI via proxy)
- Residual risk (accepted): relay ยังรับข้อความที่ client render สำหรับ kind ที่ผู้ใช้มี write permission (ผู้ใช้เหล่านี้เดิมมี bot token จึงส่งได้กว้างกว่า); crash ถูก render ฝั่ง server เพื่อไม่ให้ viewer ฝัง HTML เข้าแชทแอดมิน; การย้าย template ที่เหลือไป server เป็นงานแยก
- รอบลูป: 0; targeted 79 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source/remove new endpoints fail 4 ไฟล์ (2 assertion + 2 import); restored 10/10 pass; full suite 444 files / 4071 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน `telegram.js` + `geminiVision.js` + tests + BUG_LOG; ลบ `telegram-notify.js` + `gemini-proxy.js`; DB secret ไม่เปลี่ยน)
- Commit: branch `fix/a2-server-notification-secrets` (2026-12-18; hash ดู `git log --oneline -1`)

#### A2 follow-up — Gemini quota gate + server-managed Settings save (2026-12-18)

- `[A2-follow-up]` ปิดช่องที่พบจาก hidden-bug sweep:
  - `/api/gemini-proxy` เดิมอนุญาตทุก role ที่ login (รวม `viewer`) ใช้ Gemini key/quota ขององค์กร → ตอนนี้ reject `viewer` 403 ก่อนอ่าน settings หรือเรียก Gemini
  - non-admin settings editor โหลด `gemini_settings` แบบ redacted (key ว่าง) แล้วกดบันทึกเพื่อแก้ model → เดิมส่ง `isEnabled:false` ทำให้ AI ของ non-admin ดับทั้งระบบ; ตอนนี้ `SettingsPage` จำ `geminiServerManaged` และคง `isEnabled:true` เมื่อ key ว่าง, `saveGeminiConfigVersioned` ไม่ derive enabled จาก apiKey อีกต่อไป (server restore key ให้)
- Regression tests: `functions/api/gemini-proxy.regression.test.js` (viewer 403), `src/features/settings/SettingsPage.guards.test.jsx` (non-admin model save → apiKey '', isEnabled true), existing conflict-refresh test
- รอบลูป: 0; targeted 70 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check fail 3 tests; restored 32/32 pass; full suite 446 files / 4088 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน `gemini-proxy.js` + `geminiVision.js` + `SettingsPage.jsx` + tests + BUG_LOG; ไม่แตะ server secret)
- Commit: branch `fix/a2-gemini-followups` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix A3 — generic D1 mutations rewrite/delete stock ledger (2026-12-18)

- `[A3]` อาการ: client ที่มีสิทธิ์เขียนสามารถยิง `/api/d1/query` เพื่อ update/delete/upsert แถว `stocktransactions` ตรง ๆ ได้ (แก้ Qty/Type หรือลบ ledger) โดยไม่แตะ `spareparts.Stock_Qty` และไม่ผ่าน CAS/atomic endpoint → ยอดสต็อกกับประวัติการเคลื่อนไหวขัดกัน
- Root cause + ประเภท: generic query ไม่มี table-level guard สำหรับ ledger; ทางแก้ที่ reject delete ตรง ๆ ชนกับ rollback ภายในที่ลบ txn ก่อนคืนสต็อก (LIFO เดิม)
- จุดแก้:
  - `functions/api/d1/query.js` — reject generic `stocktransactions` update/delete/upsert ด้วย 409 ชี้ไป atomic endpoint (insert ยังใช้สร้าง ledger ตามปกติ)
  - `functions/api/d1/stock-txn-marker.js` — endpoint เฉพาะ: link/detach `Part_ID` (link เฉพาะ marker ที่ยังว่างหรือผูกกับ part เดิม; detach ต้องตรง `expectedPartId` และสต็อกต้องถูกคืนแล้ว/ไม่มี part) — delete ต้องมีสิทธิ์ `delete` และทำได้เฉพาะ Qty_Change = 0 / orphan / part หาย / live stock = Qty_Before โดยตรวจใน DELETE statement เดียวกัน
  - `src/api/entities.js` — `StockTxnAPI.update` ส่งเฉพาะ payload marker (`Part_ID`/`expectedPartId`) ไป endpoint ใหม่; `StockTxnAPI.delete` ใช้ endpoint ใหม่บน D1 (Supabase dev คงเดิม); บังคับสิทธิ์ stock/spareparts/purchasing
  - `src/utils/inventory.js` — rollback คืน stock/ลบ part ก่อนลบ ledger row (two-phase) และส่ง `expectedPartId` ตอน detach
  - `src/features/purchasing/Purchasing.jsx` — backfill receive marker ส่งเฉพาะ `{ Part_ID }` ไม่เขียนทับทั้งแถว
- Regression tests: `functions/api/d1/stockTxnMarker.regression.test.js` (8 cases: link, detach mismatch/match, refuse detach while applied, delete permission add-only, reject applied delete, delete compensated/orphan, missing-row 404 for strict client, viewer 403), `functions/api/d1/stockTxnGenericGuard.regression.test.js` (4 cases: update/delete/upsert 409 + other-table update still 200), `src/utils/inventory.test.js` (rollback restores each stock step before deleting its ledger row, incl. multi-row receive), existing purchasing rollback tests
- รอบลูป: 0; targeted 323 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source-only fail 5 tests ใน 3 ไฟล์ + import 1 ไฟล์; restored 62/62 pass; full suite 446 files / 4084 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน query.js + entities.js + inventory.js + Purchasing.jsx + inventory.test.js + BUG_LOG; ลบ stock-txn-marker.js + 2 regression tests; DB schema ไม่เปลี่ยน) — แต่ต้องคง guard เดิมไว้หากมี hotfix อื่นอ้างอิง
- Commit: branch `fix/a3-stock-txn-marker-endpoint` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix A4 — targetless INTERRUPTION commit-unavailable leaves a stale pending lease (2026-12-18)

- `[A4]` อาการ: เริ่มงานแทรกแบบไม่มี target แล้ว source log ถูกบันทึกสำเร็จ แต่ `commitWorkOrderTechLocks` unavailable → client เก็บ pending lease ไว้ให้หมดอายุเอง; แม้ server จะถือ active log เป็น authoritative (แก้แล้วใน `b7f024e`) แต่ client contract ยังทิ้ง pending row ค้างและพึ่ง TTL/cleanup ของเครื่องอื่น
- Root cause + ประเภท: client ใช้กฎ "keep pending until TTL" กับ holder ที่มี active log ซึ่งเป็นแหล่งยืนยันตัวตนที่แรงกว่า; ไม่มี release เมื่อ commit unavailable เฉพาะ INTERRUPTION
- จุดแก้:
  - `src/features/workorders/workOrderInterruptionHandlers.js` — เมื่อ commit unavailable และ holder เป็น `INTERRUPTION` ให้ release pending lease ด้วย `leaseId` ทันทีหลัง log ถูกบันทึก; ยังคง saved rows + warning เดิม (ไม่ rollback งานแทรก) และถ้า release ก็ล้มเหลว server ยังกันซ้ำจาก active log
  - `functions/api/d1/tech-lock.js` — follow-up: active targetless log ยัง authoritative แม้ source WO กลายเป็น terminal ภายใน TTL 7 วัน (เดิม scan ข้าม terminal ทันที); log terminal ที่ไม่มี `start_time` หรือเก่ากว่า TTL ยังถือว่า stale และ evict ได้; active source คงพฤติกรรมเดิม
  - server protection เดิม `functions/api/d1/tech-lock.js` (`b7f024e`): expired pending INTERRUPTION lock ยัง conflict ขณะ log active + `findLiveConflicts` scan targetless logs
- Regression tests: `src/features/workorders/workOrderTechLock12c.test.js` (targetless INTERRUPTION commit unavailable → release called once, after the log save, with log id/leaseId; saved active log kept; existing WORK_ORDER unavailable path ยังคง keep pending), `functions/api/d1/tech-lock.test.js` (BN-1 cases + A4 residual: fresh active log on terminal source still 409; stale terminal log still evicted; 57 tests)
- รอบลูป: 0; targeted 305 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check source-only fail 1 test; restored 57/57 pass; full suite 446 files / 4086 tests passed
- Rollback plan: revert commits ของ A4 ตามลำดับ (server follow-up ก่อน แล้ว `2015f25`) — คืน `workOrderInterruptionHandlers.js` + `tech-lock.js` + tests + BUG_LOG; `b7f024e` ไม่เปลี่ยน
- Commits: branch `fix/a4-interruption-pending-lease` — `2015f25` (client) + server follow-up (hash ดู `git log --oneline -1`)

### Root-cause fix FH-1 — terminal repair→WO sync leaves an active interruption log (2026-12-18)

- `[FH-1 / A4 follow-up]` อาการ: WO ที่ผูก repair มี targetless interruption log ที่ยัง active อยู่; เมื่อปิด/ยกเลิก repair ผ่าน `syncRepairWorkOrderRecord` หรือ StepComplete direct sync → WO ถูกเขียนเป็น COMPLETED/CANCELLED แต่ log ยัง `is_active:true`; A4 terminal-source guard (`dadecaa`) ถือ log นั้นเป็น authoritative 7 วัน → ช่างที่ถูก pull ถูก claim จากงานอื่นไม่ได้จนกว่าจะแก้ WO/reopen
- Root cause + ประเภท: terminal transition copy `interruption_logs` แบบ verbatim; A4 guard เปิดใช้ terminal-source log authority แต่ไม่มี caller ปิด log ก่อนเขียน (D. แก้ไม่ครบทุกจุด + E. การเปลี่ยน A4 ทำให้เงื่อนไขเปลี่ยน)
- จุดแก้:
  - `src/modules/repair/repairLifecycle.js` — `buildSyncedWoPayload` เรียก `closeActiveInterruptionsAt(liveInterruptions, endIso)` เมื่อ `isClosed` ก่อนใส่ `interruption_logs`
  - `src/features/repairflow/repairSteps.jsx` — direct WO sync block ปิด `mergedInterruptions` ด้วย `closeActiveInterruptionsAt(..., nowIso)` เมื่อ `isClosedStatus` (กัน live log ที่ถูกเพิ่มหลัง mount)
  - non-terminal sync คง log active เดิม (characterization test)
- Call-site matrix: `syncRepairWorkOrderRecord` (RepairRequests submit/quick, RepairPage, repairSteps, workOrderInterruptionHandlers, workOrderEdit) ผ่าน `buildSyncedWoPayload`; StepComplete direct sync แยกได้แก้แล้ว; completeJob/cancel/daily-log/edit ปิด log อยู่แล้ว
- Regression tests: `src/modules/repair/repairLifecycle.test.js` (terminal sync closes explicit + legacy active logs; non-ISO end never becomes end_time; non-terminal preserves active), `src/features/repairflow/stepComplete.test.jsx` (live log appended after mount → closed)
- รอบลูป: 0; targeted 506 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check fail 3 tests; restored 96/96 pass; full suite 446 files / 4092 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน repairLifecycle.js + repairSteps.jsx + tests + BUG_LOG; ไม่มี schema change)
- Commit: branch `fix/high1-terminal-sync-interruption` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix FH-2 — manual stock movement replay double-applies stock/ledger (2026-12-18)

- `[FH-2 / high]` อาการ: manual ISSUE/RECEIVE/ADJUST commit stock+ledger สำเร็จ แต่ response หาย; client throw ไม่มี compensation; ผู้ใช้ retry แล้ว CAS อ่าน live stock ใหม่และ `recompute` ใช้ delta เดิมซ้ำ → stock ถูกปรับสองครั้ง + ledger 2 row
- Root cause + ประเภท: ไม่มี idempotency key ฝั่ง manual movement; `stock-cas` สร้าง `TXN_ID` ใหม่ทุก request และไม่ตรวจรายการที่ commit แล้ว
- จุดแก้:
  - `functions/api/d1/stock-cas.js` — รับ `txn.TXN_ID` (validate/allowlist), ตรวจ existing TXN_ID ก่อน CAS → คืน `{replayed:true, data: livePart}` โดยไม่แตะ stock/ledger; ใช้ TXN_ID ที่ client ส่งใน INSERT; unique-index race ตกไป replay path
  - `src/api/entities.js` — ส่งต่อ `replayed` จาก stock-cas
  - `src/features/stock/StockMovement.jsx` — สร้าง stable TXN_ID ต่อหนึ่ง logical submit (ref), reuse เมื่อ retry, clear เมื่อ form เปลี่ยน/สำเร็จ; ใช้ค่าเดียวกันใน txnFields + finalPayload; replay ใช้ live stock ไม่เขียน ledger ซ้ำ
  - unique index `stocktransactions(TXN_ID)` มีอยู่แล้ว (`migrations/20261208_unique_business_keys.sql`) — no schema change
- Regression tests: `functions/api/d1/stock-cas.test.js` (replay same TXN_ID → no batch/no second row; mismatched part/type → 409), `src/features/stock/StockMovementView.test.jsx` (failed movement retry reuses same TXN_ID)
- Residual (ยังไม่ปิด — high): new-part path ยัง create part แล้วเขียน ledger แยก; lost response อาจทิ้ง orphan ledger และ retry ด้วย TXN_ID เดิมชน unique ถาวร — ต้องมี create-part+txn atomic endpoint แยก (พร้อม test) ก่อนถือว่าปิด FH-2 ครบ
- รอบลูป: 0; targeted 130 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check fail 6 tests; restored 56/56 pass; full suite 446 files / 4098 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน stock-cas.js + entities.js + StockMovement.jsx + 2 tests + BUG_LOG; unique index เดิมไม่เปลี่ยน)
- Commit: branch `fix/high2-stock-idempotency` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix FH-3 — sparepart delete check-then-act race (2026-12-18)

- `[FH-3 / medium]` อาการ: server อ่าน stock/ledger ว่าปลอดภัยแล้วค่อย DELETE ด้วย filter เดิม; ถ้า PO receive/stock-cas commit stock หรือ ledger ใน window นี้ part จะถูกลบพร้อม stock/ledger กำพร้า
- Root cause + ประเภท: TOCTOU ระหว่าง pre-read guard กับ DELETE (ไม่มี atomic predicate)
- จุดแก้: `functions/api/d1/query.js` — spareparts DELETE เพิ่ม `AND "Stock_Qty" = 0 AND NOT EXISTS (SELECT 1 FROM stocktransactions WHERE Part_ID = spareparts.id)` ใน statement เดียว; ถ้า `changes=0` คืน 409 แทนสำเร็จ
- Regression tests: `functions/api/d1/sparePartDeleteGuard.regression.test.js` — race (deleteChanges 0) → 409 + SQL guard present; existing sequential guards ยังผ่าน
- รอบลูป: 0; targeted 95 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check fail 1 test; restored 5/5 pass; full suite 446 files / 4099 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน query.js + test + BUG_LOG; no schema change)
- Commit: branch `fix/medium3-sparepart-delete-atomic` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix FH-4 — PO-sourced ledger rows were editable (2026-12-18)

- `[FH-4 / medium]` อาการ: ปุ่ม delete ของ StockMovement บล็อก `Reference_Type === 'PO'` แต่ปุ่ม edit/drawer ยังแก้ Qty/Part_Code ของ row PO ได้ → `InventoryAppliedItems` ของ PO ไม่ตรง; การ cancel/receive ต่อมาอาจ reverse ผิดจำนวนหรือ stock ไม่พอ
- Root cause + ประเภท: guard ทำเฉพาะ delete path; edit path (client + `stock-txn-update` endpoint) ไม่มี PO rule (D. แก้ไม่ครบทุกจุด)
- จุดแก้:
  - `src/features/stock/StockMovement.jsx` — `openEdit` ปฏิเสธ PO receipt พร้อม warning
  - `functions/api/d1/stock-txn-update.js` — server reject PO row 409 ก่อน batch
- Regression tests: `functions/api/d1/stock-txn-update.test.js` (PO edit → 409/no batch), `src/features/stock/StockMovementView.test.jsx` (PO edit → warning/no atomic call)
- รอบลูป: 0; targeted 82 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check fail 2 tests; restored 46/46 pass; full suite 446 files / 4101 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน StockMovement.jsx + stock-txn-update.js + tests + BUG_LOG)
- Commit: branch `fix/medium4-po-ledger-edit-guard` (2026-12-18; hash ดู `git log --oneline -1`)

### Root-cause fix FH-2 residual — new-part create is now create-at-zero + atomic CAS (2026-12-19)

- `[FH-2 residual / high]` อาการ: new-part path เดิมสร้าง part พร้อม stock สุดท้าย แล้วเขียน ledger แยก; ถ้า response หาย/rollback ลบ part จะเหลือ orphan ledger และ retry ด้วย TXN_ID เดิมชน unique ถาวร
- Root cause + ประเภท: two-step non-atomic create+ledger; rollback op ถูก push ก่อน CAS สำเร็จ (D/E)
- จุดแก้:
  - `src/features/stock/StockMovement.jsx` — new-part สร้างด้วย `Stock_Qty: 0` ก่อน แล้วเรียก `updateStockCas` พร้อม txn (stable TXN_ID); push rollback ops (createPart stock 0 + updatePart + createTxn) เฉพาะหลัง CAS สำเร็จ; ถ้า CAS fail/lost part จะคงอยู่ที่ 0 เพื่อให้ retry ใช้ TXN_ID เดิม replay/apply ได้
  - `functions/api/d1/stock-cas.js` — คืน `txnId` ทั้ง success และ replay เพื่อให้ rollback ลบ ledger ได้ถูกแถว
  - `src/api/entities.js` — ส่งต่อ `txnId`
- Regression tests: existing stock-cas replay/unique-race tests + StockMovement existing-part tests + full suite; **ยังไม่มี UI test เฉพาะ new-part** (form harness ของ SearchableDropdown รับรหัสใหม่ไม่ได้ใน test) — ระบุเป็น test gap
- รอบลูป: 0; targeted 119 tests ผ่าน; lint 0 errors; build clean; full suite 446 files / 4101 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน StockMovement.jsx + stock-cas.js + entities.js + BUG_LOG)
- Commit: branch `fix/fh2-new-part-atomic` (2026-12-19; hash ดู `git log --oneline -1`)

### Root-cause fix FH-5 — stale modal version after RECORD_CONFLICT (2026-12-19)

- `[FH-5 / medium]` อาการ: modal เก็บ `updated_at` ตอนเปิด; ผู้ใช้อีกเครื่อง save ก่อน → save แรกได้ RECORD_CONFLICT; retry ส่ง version เก่าเดิม → conflict ตลอดจนปิด/เปิด modal
- Root cause + ประเภท: conflict handler แสดง error แต่ไม่ refresh version token จาก live row (stale optimistic-concurrency state)
- จุดแก้:
  - `src/utils/conflictVersion.js` — helper `loadConflictLiveRow` (เฉพาะ RECORD_CONFLICT, fail-safe) + `conflictVersionOf`
  - `src/features/users/Users.jsx` — catch conflict → โหลด live, อัปเดต `updated_at`/`Updated_At`, warning ให้ตรวจสอบแล้วกดบันทึกซ้ำ
  - `src/features/pm/NeedleCondition.jsx` — catch conflict → refresh `formData.updated_at` + warning
  - `src/features/pm/CenterCheck.jsx` — catch conflict → refresh `editingVersionRef` + `formData.updated_at` + warning
- Regression tests: `src/utils/conflictVersion.test.js` (3), `src/features/users/Users.cas.regression.test.jsx` (conflict → warning → retry ใช้ V2)
- รอบลูป: 0; targeted 29 tests ผ่าน; lint 0 errors; build clean; revert-check fail 1 test; restored 2/2 pass; full suite 446 files / 4105 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน Users/NeedleCondition/CenterCheck + helper/test + BUG_LOG)
- Commit: branch `fix/fh5-record-conflict-refresh` (2026-12-19; hash ดู `git log --oneline -1`)

### Root-cause fix FH-6 — malformed web_builder_config bricks menus and blocks save (2026-12-19)

- `[FH-6 / medium]` อาการ: `appconfigs.web_builder_config` มี JSON เสีย/legacy → `JSON.parse` throw ใน `reload()`; `loaded` ไม่เป็น true, menus=[], callers กลืน error, ปุ่ม save/reset ถูกบล็อก; กด refresh ก็ parse ค่าเดิมซ้ำ
- Root cause + ประเภท: parse failure ถูกจัดเป็น load failure ทั้งที่ row อ่านสำเร็จ; ไม่มี sequence guard สำหรับ reload ซ้อน
- จุดแก้:
  - `src/contexts/WebBuilderConfigContext.jsx` — parse failure → menus=[] + `loadError` ที่อ่านได้ + `loaded=true` เพื่อให้ reset/overwrite ได้; reload sequence token กันผลเก่าทับใหม่
  - `src/features/webbuilder/WebBuilder.jsx` — แสดง banner `loadError` ด้านซ้าย
- Regression tests: `src/contexts/WebBuilderConfigContext.test.jsx` (malformed JSON → loaded true/error/menus 0; valid config → menus 1/error cleared)
- รอบลูป: 0; targeted 9 tests ผ่าน; lint 0 errors; build clean; revert-check fail 1 test; restored 2/2 pass; full suite 447 files / 4107 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน context + WebBuilder + BUG_LOG)
- Commit: branch `fix/fh6-webbuilder-config-recovery` (2026-12-19; hash ดู `git log --oneline -1`)

### Root-cause fix FH-7 — non-admin could replace the Gemini API key (2026-12-19)

- `[FH-7 / medium]` อาการ: `AiVisionSettings` ไม่มี security-field lock เหมือน LINE/Telegram; non-admin settings editor พิมพ์ Gemini key ใหม่แล้ว save/test ได้; server merge เก็บค่า non-empty → AI ไปใช้ key ผู้ใช้
- Root cause + ประเภท: client permission gap + server non-admin secret preservation ไม่ครอบ `gemini_settings.apiKey`
- จุดแก้:
  - `src/features/settings/aiVisionSettings.jsx` — disable key input + test; save อนุญาตเฉพาะ model-only (key ว่าง) สำหรับ non-admin
  - `src/features/settings/SettingsPage.jsx` — guard save/test; admin-only key replacement
  - `functions/api/d1/query.js` — `GEMINI_SECURITY_FIELDS = apiKey`; non-admin writes preserve stored key (model/isEnabled ยังแก้ได้)
- Regression tests: `src/features/settings/securityFieldsLock.regression.test.jsx` (non-admin key/save/test disabled); existing A2 non-admin model save + conflict tests pass
- รอบลูป: 0; targeted 100 tests ผ่าน; lint 0 errors; build clean; revert-check fail 1 test; restored 4/4 pass; full suite 447 files / 4108 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน 3 source files + test + BUG_LOG)
- Commit: branch `fix/fh7-gemini-key-admin-only` (2026-12-19; hash ดู `git log --oneline -1`)

### Root-cause fix FH-8 — tech-lock context no longer full-scans history (2026-12-19)

- `[FH-8 / medium-perf]` อาการ: ทุก claim/commit/release เรียก `SELECT * FROM workorders` + `SELECT * FROM repair_requests` ทั้งตาราง แล้ว loop/parse Comment ทุก row → latency/CPU/memory โตตามประวัติงาน
- Root cause + ประเภท: live conflict/holder resolution ใช้ full-table scan เป็น prefilter แทน targeted query (performance debt ที่กลายเป็น availability risk)
- จุดแก้:
  - `functions/api/d1/tech-lock.js` — `resolveHolderContext` รับ `techs` และสร้าง SQL prefilter:
    - holder id/WO_ID/Comment LIKE สำหรับ holder
    - `Tech LIKE`/`Comment LIKE` ต่อชื่อช่าง
    - repair `technician_name LIKE`/`problem_description LIKE`
  - **JS predicates เดิมยังเป็น authoritative** (`workOrderTechKeys`, `repairTechKeys`, `parseInterruptionLogsFromRow`, `rowMatchesContext`) — SQL เป็นเพียง prefilter
  - escape `%`/`_` ใน LIKE; ยัง fail-closed เมื่ออ่านไม่ได้
- Regression tests: `functions/api/d1/tech-lock.test.js` — existing 57 cases + FH-8 query-shape test (WHERE/Tech LIKE/Comment LIKE/repair LIKE)
- ข้อจำกัด: SQLite ยังอาจ scan เพราะ leading-wildcard LIKE; การวัด production p95/rows-read ยังต้องทำ (Phase 0 metrics) และ mock ไม่ได้กรอง WHERE จริง — ต้องมี integration test กับ D1 จริงก่อนถือว่าปิด perf ครบ
- รอบลูป: 0; targeted 58 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check fail 1 test; restored 58/58 pass; full suite 448 files / 4109 tests passed
- Rollback plan: revert commit นี้ได้จบ (คืน tech-lock.js + test + BUG_LOG; no schema change)
- Commit: branch `fix/fh8-tech-lock-targeted-context` (2026-12-19; hash ดู `git log --oneline -1`)

### FH-8 Phase 2 — production shadow compare for tech-lock context (2026-12-19)

- เป้าหมาย: พิสูจน์ก่อนสลับว่า prefilter ให้ decision เท่ากับ full scan ใน traffic จริง โดยไม่เปลี่ยนคำตอบผู้ใช้
- โหมดที่เพิ่ม (env ของ Pages Functions):
  - `TECH_LOCK_CONTEXT_MODE=legacy` (default) — full scan เหมือนก่อน FH-8; deploy ได้ปลอดภัย
  - `TECH_LOCK_CONTEXT_MODE=shadow` — full scan ยังเป็น authoritative; prefilter รันคู่กันเพื่อเทียบ + log
  - `TECH_LOCK_CONTEXT_MODE=prefilter` — ใช้ prefilter เป็นคำตอบ (หลัง shadow ผ่านเท่านั้น)
  - `TECH_LOCK_SHADOW_RATE=0.05` — สัดส่วน request ที่จะรัน shadow (clamp 0..1)
- Shadow decision compare: canonicalId, aliases ทุก tipo, linked WO/RR, และ live conflict ต่อ tech; raw missing/extra rows ถูก log เพื่อ diagnose
- Fail-safe: prefilter error ใน shadow → log `prefilter_error` แล้วตอบด้วย full scan ต่อ; full scan error ยัง fail เหมือนเดิม
- Log: structured `{"evt":"tech_lock_shadow",...}` ทาง console — มีเฉพาะ row id/count/duration/holder type ไม่มีชื่อช่างหรือเนื้อหา Comment
- Regression tests: `functions/api/d1/tech-lock.test.js` (67 tests) — config parsing, compare matrix (linked repair, inactive row, live conflict), request wiring (default legacy, shadow match, prefilter failure, rate 0)
- รอบลูป: 0; targeted 67 tests ×3 ผ่าน; lint 0 errors; build clean; revert-check (force legacy) fail 1; restored 67/67; full suite 448 files / 4118 tests passed
- Rollback plan: ตั้ง `TECH_LOCK_CONTEXT_MODE=legacy` หรือลบ env → กลับ full scan ทันที; revert commit นี้ได้จบ (ไม่ schema change)
- Commit: branch `fix/fh8-tech-lock-targeted-context` (2026-12-19; hash ดู `git log --oneline -1`)
