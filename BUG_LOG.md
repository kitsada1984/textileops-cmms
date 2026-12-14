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

| ID | Type | Severity | Status | Symptom | Root cause | Fix | Files | Seen |
|---|---|---|---|---|---|---|---|---|
| _(none yet)_ | | | | | | | | |

---

## Round log

| Round | Date | Finders | Candidates | Confirmed | Refuted | Fixed |
|---|---|---|---|---|---|---|
| 1 | 2026-12-14 | logic / error / edge / concurrency / API | pending | | | |
