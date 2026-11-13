# ADR 0016: QR Scan-to-Repair End-to-End Flow and One-Stop Interruption Approval

## Status
Accepted

## Date
2026-11-11

## Context
In the textile manufacturing operations (TextileOps CMMS), plant technicians and operators report machinery breakdowns and request spare needles by scanning QR codes attached directly to circular knitting machines and cylinders.

Previously, the workflow encountered several operational frictions:
1. **Multi-Step Interruption Friction:** When a supervisor needed to pull a busy technician from their current machine to handle an urgent repair, the interface forced the supervisor to open a new tab (`/workorders?tab=records&action=interrupt...`), navigate to the Interruption Modal, start a timer manually, and return to the approval form.
2. **Duplicate Notification Spams:** Assigning a busy technician previously triggered both a standard blue work order notification and an orange interruption card, causing confusion.
3. **Approval Gating Mismatches:** Technicians arriving via deep links occasionally encountered a blocked screen stating "ไม่สามารถปิดงานได้ งานซ่อมนี้ยังไม่ได้รับการอนุมัติ" due to lifecycle timing discrepancies.

## Decision
We unified and finalized the end-to-end QR Scan-to-Repair lifecycle into a cohesive, zero-friction 3-step pipeline with **One-Stop Approval**:

```mermaid
flowchart TD
    Scan["1. สแกน QR Code หน้าเครื่อง (/repair/:serial)"] --> Choice{"ActionChoiceModal"}
    
    Choice -->|"🧵 ขอเบิกเข็ม Spare"| SpareFlow["StepSpareNeedleRequest -> สโตร์จัดเตรียม -> ช่างรับของ"]
    Choice -->|"🔧 แจ้งซ่อมเครื่องจักร"| Step1["Step 1: ฟอร์มแจ้งซ่อม (StepReport)"]
    
    Step1 --> CheckType{"ประเภทงานซ่อม?"}
    CheckType -->|"⚡ งานทั่วไป (EASY)"| AutoApprove["อนุมัติอัตโนมัติ (Auto-Approve) -> ส่งการ์ดแจ้งช่าง"]
    CheckType -->|"🛡️ งานยาก (COMPLEX)"| Step2["Step 2: ฟอร์มอนุมัติ (StepApprove)"]
    
    Step2 --> PickTech{"หัวหน้าเลือกช่างคนใด?"}
    PickTech -->|"ช่างว่าง (Idle)"| StandardApprove["กดยืนยันปกติ -> ส่งการ์ดสีน้ำเงินใบเดียว"]
    PickTech -->|"ช่างติดงาน (Busy)"| OneStopInterrupt["⚡ อนุมัติและแทรกงานทันที (One-Stop Approval)<br/>1. หยุดเวลางานเดิมอัตโนมัติ (Pause Timer)<br/>2. ดึงช่างออกจากเครื่องเดิม<br/>3. อนุมัติใบแจ้งซ่อมเป็น APPROVED<br/>4. ยิง LINE การ์ดสีส้มใบเดียว"]
    
    AutoApprove --> Step3["Step 3: บันทึกผลซ่อม & ปิดงาน (StepComplete)"]
    StandardApprove --> Step3
    OneStopInterrupt -->|"ช่างแตะ 'กดรับงานแทรกทันที'"| Step3
    
    Step3 --> CloseJob["บันทึกผลการซ่อม + ตัดสต็อกอะไหล่ + ปิดงาน"]
```

### Detailed Component Specifications

### 1. Initial Scan Entry (`ActionChoiceModal`)
- **Route:** `/repair/:serial` (Public, unauthenticated).
- **Behavior:** Reads `:serial` from the route parameters. If no `reqId`, `step`, or `needle_req` parameters exist, displays the `ActionChoiceModal` presenting two distinct cards:
  - 🔧 **แจ้งซ่อมเครื่องจักร (Report Machine Repair):** Navigates to `StepReport`.
  - 🧵 **ขอเบิกเข็ม Spare (Request Spare Needle):** Navigates to `StepSpareNeedleRequest`.

### 2. Step 1: Repair Report (`StepReport`)
- **Target Asset Pre-population:** Automatically resolves Machine M/C, Cylinder Serial, Location, and Standard from Supabase/cache.
- **Production Information:** Automatically binds Design, KI number, and Roll number.
- **Issue Selection:** Quick chips classified by repair category without redundant nested tabs.
- **Technician & Routing Rules:**
  - `EASY`: Technicians are selectable regardless of busy state. Submitting marks status as `APPROVED` immediately and pushes direct alert to technician.
  - `COMPLEX`: Filters to idle technicians. Submitting creates a `PENDING` request requiring supervisor approval.

### 3. Step 2: One-Stop Interruption Approval (`StepApprove`)
- **Dropdown Availability:** Technicians are marked with `(ว่าง)` or `(ติดเครื่อง ...) [⚡ ดึงแทรกงาน]`. Busy technicians are non-disabled so supervisors can select them directly.
- **Dynamic Contextual Alert:** Selecting a busy technician renders an orange warning banner outlining the automatic background pause and reassignment.
- **One-Click Execution:**
  - Finds the active job of the busy technician.
  - Generates an active interruption log (`is_active: true`, `status: 'PENDING_ACCEPT'`) with sanitized task title (HTML metadata tags stripped).
  - Deducts technician from the previous job; if no technicians remain, sets `no_tech_remaining: true` to pause machine uptime.
  - Approves current repair request with `skipNotification: true` to suppress duplicate blue cards.
  - Dispatches a single orange LINE interruption card (`buildInterruptionAssignedFlexMessage`) directly to the technician.

### 4. Step 3: Repair Completion (`StepComplete`)
- **Instant Acceptance & Unblocking:** Tapping `⚡ กดรับงานแทรกทันที` in LINE routes to `action=accept_interrupt`, updates acceptance status, and opens `StepComplete` with status `APPROVED`.
- **Spare Parts & Stock Integration:** Integrated catalog picker with live inventory levels and custom part fallback.
- **Interruption Time Logging:** Captures lost time and deducts paused durations accurately from gross machine downtime.
- **Auto-Unblock Fallback:** In the rare event that a request arrives in `PENDING`, an emergency quick-unlock button (`handleQuickApprove`) approves the request in-place without navigating away.

## Verification Evidence
- Unit test suite: `src/features/repairflow/stepApproveInterruption.test.jsx` verified 100% passing.
- Full repairflow suite: 8 test files, 41 unit tests pass with zero regressions.
- Cross-module test suite: 55 test files, 326 tests pass across repairflow, workorders, and repair modules.
- Production build & Cloudflare Pages deployment: `v1.3.333` deployed to `https://textileops-cmms.pages.dev`.

## Consequences
- **Positive:** Technicians and supervisors experience a frictionless single-screen workflow without bouncing between browser tabs.
- **Positive:** Zero LINE notification spam (exactly 1 blue card for standard jobs, exactly 1 orange card for interruptions).
- **Positive:** Downtime and lost time are automatically synchronized across work orders and repair logs without human timer-tracking errors.
