# ADR 0013: Real-Time Dynamic Technician Availability and Multi-Machine Mutual Exclusion

## Status
Accepted (v1.3.306)

## Context
In knitting plant operations, multiple technicians (e.g. 6 registered technicians) are assigned to maintain and repair knitting machines. Previously, during Work Order creation or Repair Request dispatching, all active technicians were presented in a flat checklist regardless of their current operational status.

This presented several operational problems:
1. Operators or supervisors could mistakenly assign an already busy technician to another machine without knowing they were already actively working on another machine.
2. There was no real-time status indication showing who was available ("ว่าง") versus who was occupied on a machine ("กำลังเข้าเครื่อง").
3. A cross-module gap existed: a technician busy repairing a machine in the Repair Flow module could still be selected in the Work Orders module, and vice versa.

## Decision
We implement a unified, real-time Dynamic Technician Availability Pool (`src/features/workorders/workOrderTechAvailability.js`) with the following rules:

1. **Mutual Exclusion Based on Active `IN_PROGRESS` Status**:
   - A technician is considered **Occupied / Busy (เข้าเครื่อง)** if and only if they are assigned to an active work order or repair request with status `IN_PROGRESS`.
   - Technicians assigned to jobs with status `COMPLETED` or `CANCELLED` (or any other inactive status) immediately return to the **Available (ว่าง)** pool.
   - Dynamic calculation is performed as a pure memoized evaluation across all active jobs in the system, requiring zero schema migrations and preventing stale state in the database.

2. **Cross-Module Unified Tech Pool**:
   - Both `WorkOrders` and `RepairRequests` participate in the same technician availability registry.
   - Being active in either module automatically marks the technician as occupied in both modules.

3. **Machine Multiplicity vs Technician Exclusivity**:
   - **Machine Multiplicity**: A machine can have multiple technicians assigned simultaneously (e.g. MC-01 can have Technician A and Technician B).
   - **Technician Exclusivity**: A technician can be assigned to at most one machine at any given time.

4. **UI Behavior & Role-Based Permissions**:
   - **Non-Admin Users**:
     - Occupied technicians are disabled with a visual badge: `🔴 ติดเครื่อง MC-xx`.
     - When all technicians are busy, an alert banner warns: `⚠️ ช่างทุกคนกำลังปฏิบัติงานเข้าเครื่องจักรอยู่ ไม่มีช่างว่างในขณะนี้`.
   - **Administrators**:
     - Retain full authority to override and assign an occupied technician to an urgent job if needed.
     - Selecting an occupied technician shows an amber badge `⚠️ ติดเครื่อง MC-xx (มอบหมายซ้อน)` along with a brief toast notification.
   - **Job Editing (Self-Exclusion)**:
     - When editing an existing in-progress job, technicians already assigned to that specific job are not blocked from their own job.

5. **Real-Time Status in Technicians Registry**:
   - The Technicians tab (`WorkOrdersTechnicians.jsx`) displays live status badges:
     - `🟢 ว่าง (พร้อมรับงาน)` for available technicians.
     - `🟡 กำลังเข้าเครื่อง MC-xx (KI-xxxx)` with click-to-view interaction to inspect the job details.

## Consequences
- Prevents accidental double-booking of technicians across machines.
- Provides supervisors with immediate visibility into technician allocation and floor workload.
- Safe and non-destructive: 100% backward compatible with existing records, schemas, and notifications.
