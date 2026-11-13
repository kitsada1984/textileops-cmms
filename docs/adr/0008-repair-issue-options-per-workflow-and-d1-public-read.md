# ADR-0008: Strict Separation of Repair Issue Options by Workflow Type and D1 Public Read Authorization

## Status
Accepted

## Date
2026-11-10

## Context
In TextileOps CMMS, machine QR scanning allows shopfloor operators and technicians to report machine breakdowns without requiring prior login credentials. To streamline problem reporting, configurable quick symptom chips (`repair_issue_options`) were introduced.

Two critical issues were identified:
1. **D1 Authorization Barrier:** The Cloudflare D1 query security gate in `functions/api/d1/query.js` only permitted public unauthenticated reads for `key = 'technicians'`. When anonymous scan users requested `key = 'repair_issue_options'`, the server rejected the query with `401 Unauthorized`. The scan page then reverted to hardcoded defaults, preventing operators from seeing the custom options configured by administrators.
2. **Redundant Workflow Selection:** The repair form already required the user to choose their workflow type (`EASY` vs `COMPLEX`) at the top of the form (`StepReportTypeSelector`). However, inside `StepReportProblem`, another set of segmented tab buttons ("งานทั่วไป", "งานยาก", "งานทั้งหมด") was displayed. This introduced unnecessary UI clutter and contradicted the user choice made in the preceding step.

## Decision

1. **Cloudflare D1 Public Read Authorization:**
   - Expanded `PUBLIC_APPCONFIG_KEYS` in `functions/api/d1/query.js` to include `repair_issue_options`.
   - Verified that symptom options contain no sensitive credentials or personal data, making them safe for anonymous read access.
   - Preserved strict PII scrubbing for technician rosters (`projectPublicTechnicians`).

2. **Dual-Write and Legacy Fallback Seam:**
   - Added `legacyWorkOrderId: 'SYS_REPAIR_ISSUE_OPTIONS'` in `src/features/repairflow/repairIssueOptions.js` to ensure dual-write to the `workorders` table and resilient fallback across both Cloudflare D1 and Supabase storage layers.

3. **Immediate Persistence in Settings:**
   - Refactored `src/features/settings/repairIssueSettings.jsx` to immediately persist additions, deletions, reordering, and defaults resets to the database in real-time, preventing data loss if an administrator neglects to tap the manual save button on mobile.

4. **Strict Elimination of Redundant Tabs in `StepReportProblem`:**
   - Completely removed the 3 segmented tab buttons ("งานทั่วไป", "งานยาก", "งานทั้งหมด") from `src/features/repairflow/stepReportProblem.jsx`.
   - The symptom chips are now strictly bound to the active `repairType`:
     - If `repairType === 'EASY'`: renders only `issues.easy` chips with emerald green styling.
     - If `repairType === 'COMPLEX'`: renders only `issues.complex` chips with sapphire blue styling.
   - Added an informative category counter header and a contextual "ล้างที่เลือก (N)" button that operates only on the active category.

## Consequences
- **Positive:** Operators scanning QR codes on mobile devices immediately see the exact symptoms configured in Settings.
- **Positive:** Cleaner, faster, and more intuitive repair reporting experience on smartphones.
- **Positive:** Zero redundant buttons or conflicting selections between workflow type and symptom choices.
- **Verification:** 100% test pass rate across 58 unit and integration tests covering query security, option normalization, settings persistence, and problem reporting.
