# ADR 0009: LINE Login Auto Re-provisioning and Realtime Users Synchronization

## Status
Accepted

## Context
When a user logs in using LINE (LINE Official Account QR/Bot or LINE OAuth 2.1), their account is auto-provisioned into the system (`users` table in Cloudflare D1).
However, if an administrator deletes this user account from the Users Management page (`จัดการผู้ใช้งาน`) and the user subsequently attempts to log in again with LINE, the user reported that no new user was added to the system (`ไม่มีการเพิ่ม userเข้ามา`).

Root-cause analysis revealed four interconnected factors:
1. **Stale User Payloads in Magic Links & Session Polling**: When exchanging a mobile magic link (`?magic_token=...`) or polling QR login session status (`?check_session=...`), the API in `functions/api/auth/line/login.js` returned the stored user object without verifying whether the user still existed in the `users` table. If the user was deleted in D1 after the session or magic link was created, the client received a ghost user object whose session failed immediately on `/api/d1/auth/me`.
2. **Missing Realtime SSE & Audit Broadcasts**: Both `functions/api/line-webhook.js` and `functions/api/auth/line/callback.js` inserted newly provisioned accounts directly via `INSERT INTO users`, but did not write to `_d1_change_log` or `auditlogs` (`Module: 'USER', ActionType: 'CREATE'`). As a result, active administrators viewing the Users page never received a real-time update that a new user had arrived.
3. **Desktop vs Mobile LINE Redirect Boundary**: In `src/features/auth/Login.jsx`, clicking "เข้าสู่ระบบด้วย LINE" on a desktop computer unconditionally redirected the browser to a mobile URL scheme (`https://line.me/R/oaMessage/...`), which leads to a generic LINE marketing page on desktop instead of keeping the user on the QR scanner view.
4. **Resilient Username Conflict Handling**: When re-provisioning an account for a previously deleted user whose base username format collided, the fallback logic only checked once rather than generating a randomized safe suffix.

## Decision
1. **Verify and Auto Re-provision on Magic Link & Session Exchange**:
   - In `functions/api/auth/line/login.js`, before completing magic link or session verification, query `users WHERE id = ?` and `WHERE line_user_id = ?`.
   - If the user record is missing (meaning the account was deleted by an admin), invoke `upsertLineUserInDb` to automatically re-provision the account with default role and permissions, and issue a fresh authentication token.
2. **Emit Realtime SSE Events & User Audit Logs**:
   - In both `functions/api/line-webhook.js` and `functions/api/auth/line/callback.js`, ensure newly created accounts write an `INSERT` event to `_d1_change_log` and an audit entry to `auditlogs` (`Module: 'USER', ActionType: 'CREATE'`).
   - The Users Management page now reflects new LINE registrations instantly via SSE without requiring manual refresh.
3. **Adaptive Desktop / Mobile Login UX**:
   - In `src/features/auth/Login.jsx`, detect desktop vs mobile environment. On desktop, clicking "เข้าสู่ระบบด้วย LINE" displays the QR code on screen for mobile camera scanning. On mobile, it launches the LINE app and displays clear guidance reminding the user to tap "Send" in the LINE chat.
4. **Channel Secret Fallback**:
   - In `functions/api/line-webhook.js`, accept webhook signatures matching `settings.login_channel_secret` in addition to `settings.channel_secret` or `env.LINE_CHANNEL_SECRET`.

## Consequences
- Administrators can delete test accounts safely knowing that subsequent LINE logins will smoothly re-create the user.
- The Users Management table automatically updates in real time whenever a LINE user registers or re-registers.
- Mobile and desktop users receive appropriate, frictionless login paths.
