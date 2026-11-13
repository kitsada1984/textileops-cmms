# ADR 0012: Work Order and Repair Completion Time Security and Day-Based Duration

## Status
Accepted (v1.3.304)

## Context
In the TextileOps CMMS, technicians previously had direct access to manual time inputs when completing repair requests and work orders. This introduced two operational concerns:
1. Technicians could accidentally or arbitrarily adjust the completion time, resulting in discrepancies with actual machine downtime and shift logs.
2. Duration was previously rendered solely in hours and minutes (e.g. `8 ชม.` or `26 ชม. 30 นาที`), whereas plant supervisors and production management require duration tracking in standard 24-hour day units (e.g. `0 วัน`, `1 วัน`, `2 วัน`), where elapsed time under 24 hours counts as `0 วัน` and each full 24 hours counts as `1 วัน`.

## Decision
We implemented a unified completion time security policy and day-based duration calculation across both Work Orders (`src/features/workorders/`) and Repair Flow (`src/features/repairflow/`):

1. **Background Time Tracking and Role-Based Visibility**:
   - **Non-Admin Technicians**:
     - The completion time input field (`<input type="time">` / `datetime-local`) is completely omitted from the user interface.
     - The completion date is rendered as read-only / disabled.
     - The system automatically captures and saves the exact system timestamp in the background at submission time.
   - **Administrators**:
     - Both date and time inputs remain visible and editable to permit administrative adjustments when necessary.

2. **Standard 24-Hour Day Duration Calculation**:
   - Duration from start timestamp to completion timestamp is measured in calendar elapsed time (Gross Time).
   - Any job completed within `< 24 hours` is counted and displayed as **`0 วัน`**.
   - Jobs exceeding 24 hours increment by 1 day for every completed 24-hour period (`Math.floor(grossMinutes / (24 * 60))`).
   - The string format displays cleanly as `X วัน` across:
     - Work Orders Complete Modal (`WorkOrdersCompleteModal.jsx`)
     - Work Orders Table & Mobile Cards (`workOrderRowCells.jsx`, `workOrderCardMeta.jsx`)
     - Work Orders PDF Report Printout (`WorkOrdersPrintModal.jsx`)
     - Repair Requests Table, Drawer, and Mobile Cards (`RepairRequests.jsx`)
     - Repair Flow Digital Completion Card (`stepCompleteDuration.jsx`, `RepairPage.jsx`)
     - Real-time in-progress timer displays.

3. **100% KPI and SLA Calculation Integrity**:
   - Underlying numeric fields (`WorkingHoursDecimal`, `Duration`, `grossHoursDecimal`, `net_working_hours`) remain strictly preserved as net working hours (deducting off-shift hours, Sundays, and lost time).
   - SLA on-time evaluation and KPI performance targets continue to compute with exact decimal accuracy.

## Consequences
- Prevents tampering or erroneous entry of completion timestamps by regular users while preserving admin flexibility.
- Standardizes day-based duration metrics across all screens, drawers, cards, and printed documents.
- 100% backward compatible with existing records and tests (256 unit tests passing).
