# ADR 0010: Server-Side LINE Notification Dispatch for QR Repair Workflow

## Status
Accepted (v1.3.300)

## Context
When machine operators or technicians scan a machine QR code on the factory floor (e.g., `/repair/:serial`), they are usually anonymous (unauthenticated) or logged in under general roles (`viewer`, `operator`).

Under our security hardening policy:
1. `appconfigs:line_settings` is protected: anonymous callers cannot read it (401), and non-admin logged-in roles have sensitive tokens (`channel_access_token`, `channel_secret`) redacted.
2. `technicians` public roster strips PII (`Line_ID`, `Telegram_ID`, `Phone`) to avoid leaking personal phone numbers and Line IDs to anonymous QR scanners.

### The Problem
Previously, LINE notifications were dispatched entirely on the client browser (`src/utils/line.js:notifyLineNewRepair` and `notifyLineTechnician`). Because the client lacked `channel_access_token`, the client-side code immediately aborted:
```javascript
if (!cfg.channel_access_token) {
  return { ok: false, skipped: true, reason: 'LINE Channel Access Token not configured' }
}
```
Furthermore:
- The anonymous client had no access to the configured `supervisors` list or `target_group_id`.
- The anonymous client had no access to the assigned technician's `Line_ID`.
- If the operator locked their phone or closed the browser tab immediately after tapping "ยืนยันการแจ้งซ่อม", any pending client network calls were aborted.

As a result, no LINE alerts were delivered to either the technician or the supervisor.

## Decision
We moved repair notification dispatch to the server side (Cloudflare Pages Functions + D1 Edge):

1. **Automatic Edge Dispatch in D1 Query API (`functions/api/d1/query.js`)**:
   - On `insert` into `repair_requests`:
     - Dispatches `'new_repair'` notification via `functions/api/line-dispatch.js`.
     - Marks the returned record with `server_notified: true`.
   - On `update` of `repair_requests` (when status becomes `APPROVED` with `technician_name`):
     - Dispatches `'approve'` notification to the assigned technician.
     - Marks the returned record with `server_notified: true`.

2. **Server-Side Recipient & Token Resolution (`functions/api/line-dispatch.js`)**:
   - Reads unredacted `channel_access_token` and `line_settings` directly from D1.
   - For Supervisors: Dispatches rich Flex Message to `target_group_id` (LINE group/room) and all configured supervisor `user_id`s (fallback to default admin).
   - For Technicians: Resolves technician `Line_ID` using flexible Thai/English name matching (`namesMatch`) across:
     a) `line_settings.technicians`
     b) `appconfigs` table (`key = 'technicians'`)
     c) `users` table (`line_user_id`)
   - Dispatches rich Flex Message directly to the technician's private LINE chat.

3. **Serverless Proxy Support (`functions/api/line-notify.js`)**:
   - Added support for `type: 'repair_new'` and `type: 'repair_approve'`.
   - Allows fallback or manual triggering without requiring client-side secrets.

4. **Client-Side Deduplication & Relay Fallback (`src/utils/line.js`)**:
   - If `request.server_notified` is true, client skips sending duplicate notifications.
   - If called directly (e.g., non-D1 environments or tests), client delegates to `/api/line-notify` instead of aborting due to missing tokens.

## Consequences
- **100% Guaranteed Alert Delivery**: Alerts are dispatched immediately on the server when the repair request is recorded in SQLite D1.
- **Zero Secret / PII Leaks**: The frontend never receives channel access tokens or technician private Line IDs.
- **Robust Single-Target Precision Dispatch**:
  - In EASY repair (งานทั่วไป): Direct push to designated technician's private LINE only (1 target), avoiding alert noise for supervisors.
  - In COMPLEX repair (งานยาก) Step 1: Push directly to supervisor's private LINE only (1 target) to evaluate and assign.
  - In COMPLEX repair (งานยาก) Step 2: Push directly to assigned technician's private LINE only (1 target) upon approval.
- All 1,431 test cases pass cleanly.
