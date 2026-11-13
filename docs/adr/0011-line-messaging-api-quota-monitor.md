# ADR 0011: LINE Messaging API Quota & Monthly Consumption Monitor

## Status
Accepted (v1.3.300)

## Context
The TextileOps CMMS relies on LINE Messaging API push messages for instant machine breakdown dispatches to technicians and supervisors. Under LINE Official Account pricing plans:
- Free Tier accounts have a hard monthly limit of 500 push messages.
- Paid plans (Basic / Pro) have monthly quotas (e.g., 15,000 or more).
- If the monthly message quota is exhausted, subsequent push requests are rejected by LINE with error 429 / quota exceeded, resulting in missed work orders.

Previously, administrators had no visibility into message consumption within the CMMS PWA. They had to leave the app, open LINE Official Account Manager in a separate browser, and sign in to check monthly usage.

## Decision
We implemented a server-side Edge Quota Monitor that integrates directly with LINE's Messaging API quota telemetry endpoints:

1. **Edge Function (`functions/api/line-quota.js`)**:
   - `GET /api/line-quota`:
     - Reads `channel_access_token` securely from SQLite D1 (`appconfigs: line_settings`).
     - Reads `quota_warning_threshold` (10%, 15%, or 20%) from `line_settings`.
     - Issues parallel requests to LINE Messaging API:
       - `GET https://api.line.me/v2/bot/message/quota` (monthly limit or unlimited status)
       - `GET https://api.line.me/v2/bot/message/quota/consumption` (messages consumed this month)
       - `GET https://api.line.me/v2/bot/info` (bot display name and basic ID)
     - Computes real-time statistics:
       - `limit`: Monthly quota limit
       - `used`: Messages pushed in current calendar month
       - `remaining`: Remaining available push messages
       - `percent`: Percentage consumed
       - `remaining_percent`: Percentage remaining
       - `warning_threshold`: Active threshold (defaults to 15%)
       - `level`: `normal`, `warning` (remaining <= threshold), or `critical` (remaining <= 5% or <= 15 msgs)
   - `POST /api/line-quota`:
     - Dispatches a test or automated low-quota alert directly to the supervisor's personal LINE account.
     - Builds rich Flex Message (`buildQuotaAlertFlexMessage`) with status breakdown and direct PWA settings button.

2. **Security & Zero Leaks**:
   - The frontend never handles `channel_access_token`.
   - The Edge Function handles token injection and returns only calculated telemetry metrics to the client.

3. **Frontend Integration (`src/features/settings/LineQuotaMonitor.jsx`)**:
   - Embedded inside LINE Settings tab in SettingsPage.
   - Shows live progress bar with dynamic color grading (emerald / amber / rose).
   - Displays 4-card metric grid (Monthly Quota, Used, Remaining, Risk Level).
   - Allows choosing warning threshold pills (10%, 15%, 20%).
   - Provides a "Test Alert" button (`🧪 ส่งทดสอบแจ้งเตือนเข้า LINE หัวหน้า`) allowing immediate verification of the supervisor alert flow.
   - Shows bot identity and last refreshed timestamp.
   - Provides a manual one-tap refresh button.

4. **Dashboard Quota Alert Banner (`src/features/dashboard/Dashboard.jsx`)**:
   - Appears prominently at the top of the main dashboard when quota is below the warning threshold.
   - Alerts shift supervisors and managers to replenish or upgrade quota before messages fail.

## Consequences
- Administrators have complete, instant visibility into LINE message quota directly within the CMMS.
- Proactive warning badges and personal LINE notifications alert administrators before quotas run out, preventing unexpected message dispatch failures.
- Zero secret leakage, 100% test coverage with Vitest unit tests.
