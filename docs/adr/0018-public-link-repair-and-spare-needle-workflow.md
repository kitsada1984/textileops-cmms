# ADR 0018: Public-Link Repair and Spare-Needle Workflow (No Login Required)

## Status
Accepted (2026-12-23)

## Context
Supervisors, needle keepers, and technicians receive LINE and Telegram notifications containing deep links to `/repair/:serial?req=<id>&step=<approve|complete|view>` and `/repair/:serial?needle_req=<id>&step=<prepare|ack|view>`. On the factory floor, recipients often tap these links from their phone without an active login session.

Previously:
- `/repair/:serial` allowed anonymous users to **create** (`INSERT`) new repair or spare-needle requests (ADR 0005).
- `/api/d1/query` rejected anonymous **reads** (`SELECT`) and **updates** (`UPDATE`) on `repair_requests`, `spare_needle_requests`, `needle_sets`, and `needle_history_logs` with HTTP `401`.
- As a result, recipients opening a notification link without logging in could not view the existing request or complete the next workflow step (`approve`, `complete`, `prepare`, `ack`).

We evaluated two options for authenticating these links:
1. **Signed Action Link (HMAC token in URL)** — stronger protection against guessing record IDs, but breaks existing links already sent in LINE/Telegram chat histories.
2. **Public `recordId` URL (no token)** with strict server-side guards — preserves 100% compatibility with existing notification links and matches owner policy for frictionless factory-floor operation.

## Decision
We adopt **Public `recordId` Action Links** exclusively through **dedicated server-side endpoints** (keeping `/api/d1/query` locked down for anonymous reads/writes):

1. **Scope (Only `/repair/:serial`):**
   - **Repair requests:** `view`, `approve` (`PENDING → APPROVED`), `complete` (`APPROVED → COMPLETED`).
   - **Spare-needle requisitions:** `view`, `prepare` (`PENDING → PREPARED` with server-side stock deduction), `ack` (`PREPARED → COMPLETED`).
   - **Out of scope:** `/workorders` (Work Orders & urgent interruption assignments) **remains login-protected**.

2. **Dedicated Server-Side API (No Public `/api/d1/query` Exposure):**
   - Do **not** open `repair_requests`, `spare_needle_requests`, `needle_sets`, or `needle_history_logs` to anonymous `SELECT`/`UPDATE` in `/api/d1/query`.
   - Route anonymous form loading and step transitions through dedicated server endpoints that validate inputs, minimize returned fields, and perform stock deductions atomically inside D1.

3. **Minimum Required Safeguards (Defense in Depth):**
   - **IP Rate Limiting:** Reuse existing D1-backed fixed-window rate limiting (`functions/api/d1/rateLimit.js`).
   - **One-Way Atomic Status Transitions:** Use conditional `WHERE status = ...` updates so transitions cannot be replayed or moved backward (`PENDING → APPROVED → COMPLETED` for repairs; `PENDING → PREPARED → COMPLETED` for spare needles).
   - **Mandatory Actor Attribution (`public_link`):** Because there is no logged-in session, the form must require the user to select or enter their name (`approved_by`, `completed_by`, `issuer_name`) before submitting, and the server records the action channel as `public_link` in audit/history metadata.
   - **URL Compatibility:** Keep existing URL query formats (`?req=...&step=...`, `?needle_req=...&step=...`) so previously sent LINE/Telegram messages work immediately after deployment.
   - **Notification Integrity (A21):** Server-side LINE/Telegram notifications remain strictly rebuilt from live D1 rows with HTML escaping.

## Consequences
- **Zero-friction mobile workflow:** All existing and new LINE/Telegram links open and allow completing repair and spare-needle steps immediately without login.
- **Accepted trade-off / risk:** Anyone who obtains or guesses a valid `recordId` (`req` / `needle_req`) can view the minimized request details and advance its next valid step once. We mitigate blast radius via rate limiting, one-way status locks, mandatory actor name capture (`public_link`), minimized payloads, and keeping `/workorders` and `/api/d1/query` protected.
- **Clear rollback path:** Disabling the dedicated public action endpoint immediately restores the previous login-only read/update boundary without touching database records or `/api/d1/query`.
