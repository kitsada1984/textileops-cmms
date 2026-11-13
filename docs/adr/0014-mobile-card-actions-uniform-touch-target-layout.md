# ADR 0014: Mobile Card Actions Uniform Touch Target Layout and Sizing Standardization

## Status
Accepted (v1.3.307)

## Context
On mobile viewport displays (screen widths 360px - 414px), the action buttons inside Work Orders mobile cards (`workOrderCardActions.jsx`) and Repair Requests mobile cards (`RepairRequests.jsx`) previously shared a single flex row with metadata timestamps.

This introduced several usability challenges:
1. Buttons with text (e.g. "จบงาน" or "พักงาน") alongside icon-only buttons created mismatched button widths and heights.
2. On compact screens, actions wrapped unpredictably into staggered, uneven lines, making touch interaction difficult.
3. In Repair Requests cards, action buttons differed in styling and alignment from Work Orders cards, creating an inconsistent mobile experience.

## Decision
We standardized the mobile card footer architecture across both Work Orders and Repair Requests:

1. **Separated Two-Row Layout**:
   - **Top Row (Metadata & Timestamps)**: Displays start dates, timestamps, assigned technician names, and elapsed duration badges (`⏱️ X วัน`) across the full width without competing with touch targets.
   - **Bottom Row (Dedicated Action Bar, Height 40px)**: A dedicated horizontal bar containing all touch interactions.

2. **Uniform 40x40 px Tool Touch Targets**:
   - All auxiliary tool buttons ([พักงาน], [บันทึกวัน], [พิมพ์ PDF], [แก้ไข], [ลบ] in Work Orders; [QR], [PDF], [แก้ไข], [ลบ] in Repair Requests) are standardized to **40x40 px square rounded rectangles (`w-10 h-10 rounded-xl`)**.
   - Conforms with mobile touch accessibility guidelines (minimum 40px target size).

3. **Prominent Flexible Primary Action Buttons**:
   - In Work Orders: The **"✓ บันทึกจบงาน"** button matches the 40px height while expanding dynamically (`flex-1`) with a prominent green success background and clear typography.
   - In Repair Requests: A matching **"🔧 ตรวจรับ/ดูงานซ่อม"** primary action button (`flex-1 h-10 rounded-xl`) opens the repair flow or review dialog.

4. **Visual Balance in Completed State**:
   - When a job is completed, the complete button is replaced with an elegant green status badge (**"✓ บันทึกจบงานแล้ว"**) on the left, while the 40x40 px tool buttons remain aligned to the right.

## Consequences
- Eliminates staggered, wrapped, or unevenly sized buttons on mobile devices.
- Improves thumb-reachability and tactile feedback for field technicians and supervisors.
- Fully backwards-compatible with existing desktop table views and all test suites.
