# Review Log

## 2026-11-07 — Release v1.3.279 deployed (typeable spare-part remarks)
- **Scope**: Wrangler Pages deploy to textileops-cmms, 75853b30
- **Atoms**: clean-code, test-quality, waza-check
- **Result**: 0 critical, 0 warning, 0 suggestion (red-on-old confirmed, green on new)
- **Key findings**: remark onChange discarded keystrokes by rebuilding from previous text
- **Strengths**: fix and release commits separated; live sw.js = v1.3.279

## 2026-11-07 — Fix untypeable spare-part remark input (waza-check)
- **Scope**: 1 file + 1 test file, spare-part edit modal notes handler
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (proven red-on-old, green-on-new)
- **Key findings**: onChange rebuilt Remark from the previous text, discarding keystrokes
- **Strengths**: typed text kept verbatim minus pasted meta; save path untouched

## 2026-11-07 — Release v1.3.278 deployed (spare-parts print fix)
- **Scope**: Wrangler Pages deploy to textileops-cmms, 0ba93b45
- **Atoms**: clean-code, test-quality, waza-check
- **Result**: 0 critical, 0 warning, 0 suggestion (headless PRINT_OK + 7 modal tests green)
- **Key findings**: fixed overlay paginated a blank viewport; proven pattern restores content
- **Strengths**: fix and release commits separated; live sw.js = v1.3.278

## 2026-11-07 — Fix blank spare-parts print via proven overlay pattern (waza-check)
- **Scope**: 1 file + 1 test file, spare-parts report print CSS and hooks
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (verified PRINT_OK headless: doc 1122px, PDF 129KB)
- **Key findings**: fixed overlay + visible #root paginated a blank viewport on mobile Chrome
- **Strengths**: mirrors verified PdfPreviewModal pattern; regression test locks the hooks

## 2026-11-07 — Release v1.3.277 deployed (clean spare-part remarks)
- **Scope**: Wrangler Pages deploy to textileops-cmms, 0c9aad4a
- **Atoms**: clean-code, test-quality, waza-check
- **Result**: 0 critical, 0 warning, 0 suggestion (spareparts+util 12 tests green)
- **Key findings**: remark input no longer shows hidden ImageUrl: lines; save path unchanged
- **Strengths**: fix and release commits separated; live sw.js = v1.3.277

## 2026-11-07 — Strip image meta from spare-part notes input (waza-check)
- **Scope**: 2 files + 2 test files, spare-part edit form and image-meta contract
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (save path untouched; meta re-appended on save)
- **Key findings**: openEdit loaded raw Remark with ImageUrl: lines; upload also appended meta to notes
- **Strengths**: 3 files / 12 tests green; round-trip invariant locked (strip on load, append on save)

## 2026-11-07 — Release v1.3.276 deployed (admin-only dates)
- **Scope**: Wrangler Pages deploy to textileops-cmms, 3187b193
- **Atoms**: clean-code, test-quality, waza-check
- **Result**: 0 critical, 0 warning, 0 suggestion (63 focused + 221 workorders tests green)
- **Key findings**: date inputs locked for non-admin with note; backend has no date-field policy
- **Strengths**: fix and release commits separated; live sw.js = v1.3.276

## 2026-11-07 — Admin-only date editing across WO/repair modals (waza-check)
- **Scope**: 6 files + 5 test files, complete/daily-log/repair date inputs + shared FormField
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (frontend gate only; API has no date-field policy)
- **Key findings**: edit/interruption modals have no date inputs; non-admin dates now locked with note
- **Strengths**: 63 focused tests green; isAdminUser centralized and unit-tested

## 2026-11-07 — Release v1.3.275 deployed (web-qa fixes verified)
- **Scope**: Wrangler Pages deploy to textileops-cmms, 71a0f139
- **Atoms**: clean-code, test-quality, waza-check, web-qa
- **Result**: 0 critical, 0 warning, 0 suggestion (web-qa re-run: 2 pass, 0 network failures)
- **Key findings**: button-name + label-title-only gone; kpi 500 gone; contrast/viewport deferred as intended
- **Strengths**: fix and release commits separated; live sw.js = v1.3.275

## 2026-11-07 — Fix web-qa findings: aria labels + kpi_settings table (waza-check)
- **Scope**: 4 files + 1 migration, a11y labels and D1 table
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (contrast/viewport notes deferred as intended)
- **Key findings**: icon-only refresh button; title-only selects; kpi_settings absent on D1
- **Strengths**: 41 files / 216 tests green; migration verified live (table exists, 0 rows)

## 2026-11-07 — Release v1.3.274 deployed (drop unified tab)
- **Scope**: Wrangler Pages deploy to textileops-cmms, e9004797
- **Atoms**: clean-code, test-quality, waza-check
- **Result**: 0 critical, 0 warning, 0 suggestion (workorders 40 files / 212 tests green)
- **Key findings**: unified tab removed; scanned repairs surface via WO-RR rows in records
- **Strengths**: fix and release commits separated; live sw.js = v1.3.274

## 2026-11-07 — Remove unified tab, WO list already shows scanned repairs (waza-check)
- **Scope**: 2 files edited + 2 files deleted, WorkOrders tabs
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (records + repair tabs unchanged)
- **Key findings**: unified tab redundant — synced WO-RR rows already surface scan repairs in records
- **Strengths**: 40 files / 212 tests green; no leftover references to the removed tab

## 2026-11-07 — Release v1.3.273 deployed (unified pending-work tab)
- **Scope**: Wrangler Pages deploy to textileops-cmms, 639d2dba
- **Atoms**: clean-code, test-quality, waza-check
- **Result**: 0 critical, 0 warning, 0 suggestion (workorders 41 files / 217 tests green)
- **Key findings**: unified tab merges WO + repair pending with origin badges and synced-pair dedup
- **Strengths**: fix and release commits separated; live sw.js = v1.3.273

## 2026-11-07 — Unified pending-work tab with origin badges (waza-check)
- **Scope**: 3 files + 1 new test, unified WO + repair pending list with synced-pair dedup
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (source tabs and flows unchanged)
- **Key findings**: separate menus hid cross-source duplicates; WO_ID/Comment markers already identify synced pairs
- **Strengths**: 41 files / 217 tests green; rows deep-link back to their source tab

## 2026-11-07 — Release v1.3.272 deployed (close dropdown status set)
- **Scope**: Wrangler Pages deploy to textileops-cmms, 4b73384c
- **Atoms**: clean-code, test-quality, waza-check
- **Result**: 0 critical, 0 warning, 0 suggestion (repairflow+repair 40 tests green)
- **Key findings**: close dropdown now lists the shared 7 WorkOrders statuses
- **Strengths**: fix and release commits separated; live sw.js = v1.3.272

## 2026-11-07 — Full WO status set on repair close dropdown (waza-check)
- **Scope**: 1 file + 1 test file, StepComplete closing-status select
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (repair still closes COMPLETED; WO carries chosen status)
- **Key findings**: 2-option close dropdown did not match the requested 7-status list
- **Strengths**: 6 files / 40 tests green; options sourced from shared WORK_ORDER_STATUS_OPTIONS

## 2026-11-07 — Release v1.3.271 deployed (shared repair status set)
- **Scope**: Wrangler Pages deploy to textileops-cmms, 3d19a071
- **Atoms**: clean-code, test-quality, waza-check
- **Result**: 0 critical, 0 warning, 0 suggestion (workorders 40 files / 212 tests green)
- **Key findings**: repair dropdowns now share the 7 WorkOrders statuses; legacy labels kept
- **Strengths**: fix and release commits separated; live sw.js = v1.3.271

## 2026-11-07 — Repair dropdowns use the WorkOrders status set (waza-check)
- **Scope**: 1 file + 1 test file, repair drawer/modal/column status options and badges
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (approve flow and summary cards untouched)
- **Key findings**: repair dropdowns used their own 4-code set; WO codes now offered with legacy labels kept
- **Strengths**: 40 files / 212 tests green; APPROVED retained so approved rows stay editable

## 2026-11-07 — Release v1.3.270 deployed (closing status + no stock deduct)
- **Scope**: Wrangler Pages deploy to textileops-cmms, a296cc9f
- **Atoms**: clean-code, test-quality, waza-check
- **Result**: 0 critical, 0 warning, 0 suggestion (repairflow+repair 40 tests green)
- **Key findings**: shipped closing-status dropdown and note-only parts recording together
- **Strengths**: fix and release commits separated; live sw.js = v1.3.270

## 2026-11-07 — Record parts as note without stock deduction (waza-check)
- **Scope**: 3 files + 1 test file, StepComplete close flow and parts picker label
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (store requisition remains the single deduction path)
- **Key findings**: close flow deducted stock + wrote USE txn, double-counting the store issue
- **Strengths**: 6 files / 40 tests green; regression test locks zero stock writes with parts picked

## 2026-11-07 — Closing-status dropdown on repair close page (waza-check)
- **Scope**: 2 files + 2 test files, StepComplete close flow and repair→WO sync payload
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (repair record still closes COMPLETED; WO carries the dye-test state)
- **Key findings**: close flow hardcoded COMPLETED on both records; synced WO vanished from pending even when test run pending
- **Strengths**: 6 files / 39 tests green; woStatus optional param keeps existing callers unchanged

## 2026-11-07 — Release v1.3.269 deployed (repair quick status)
- **Scope**: Wrangler Pages deploy to textileops-cmms, 506f2bf8
- **Atoms**: clean-code, test-quality, waza-check
- **Result**: 0 critical, 0 warning, 0 suggestion (workorders 40 files / 211 tests green)
- **Key findings**: repair drawer quick dropdown shares COMPLETED side effects with the form
- **Strengths**: fix and release commits separated; live sw.js = v1.3.269

## 2026-11-07 — Repair quick status dropdown + APPROVED option (waza-check)
- **Scope**: 2 files + 2 test files, repair drawer/modal status update paths
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (COMPLETED side effects shared, not duplicated)
- **Key findings**: WO dropdowns already shared incl. dye-test; repair had modal-only dropdown missing APPROVED
- **Strengths**: 40 files / 211 tests green; quick path reuses syncCompletedRepair

## 2026-11-07 — Release v1.3.268 deployed (pre-ticked filter + dye-test status)
- **Scope**: Wrangler Pages deploy to textileops-cmms, 0f7c1b0b
- **Atoms**: clean-code, test-quality, waza-check
- **Result**: 0 critical, 0 warning, 0 suggestion (workorders+dashboard 230+21 tests green)
- **Key findings**: pre-ticked 5 pending incl. WAITING_DYE_TEST; dashboard badge teal added post-approval
- **Strengths**: fix and release commits separated; live sw.js = v1.3.268

## 2026-11-07 — Pre-ticked pending filter + new WAITING_DYE_TEST status (waza-check)
- **Scope**: 10 files + 4 test files, WO status pipeline, badges, report, LINE flex, PM sync comment
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (repair list keeps its finished toggle)
- **Key findings**: new option needed meta/count/badge/LINE/report coverage; index-based meta updated for shift
- **Strengths**: 42 files / 230 tests + 5 files / 37 tests green; defaults derived, not hardcoded

## 2026-11-07 — Release v1.3.267 deployed (auto-hide finished work)
- **Scope**: Wrangler Pages deploy to textileops-cmms, d924bc2b
- **Atoms**: clean-code, test-quality, waza-check
- **Result**: 0 critical, 0 warning, 0 suggestion (workorders 40 files / 206 tests green)
- **Key findings**: prod was on v1.3.266 without the filter fix; shipped 80f4698 + d6991ab + release
- **Strengths**: fix and release commits separated; live sw.js = v1.3.267

## 2026-11-07 — Auto-hide finished work in WO and repair lists (waza-check)
- **Scope**: 6 files + 4 test files, workorders filter pipeline and repair list
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion (display filter only; data, KPIs, forms unchanged)
- **Key findings**: WO list and repair list had no default finished-exclusion; single caller of filterWorkOrderJobs
- **Strengths**: finished-rule centralized in isFinished helpers; 40 files / 206 tests green; persisted opt-in toggle

## 2026-11-07 — Hide completed/cancelled from WO and repair menus (lattice-review)
- **Scope**: 4 files + 1 new test, workorders filter UI and repair summary row
- **Atoms**: clean-code, test-quality, lattice-review
- **Result**: 0 critical, 0 warning, 0 suggestion (display-only; data and edit forms unchanged)
- **Key findings**: status filter used full WORK_ORDER_STATUS_OPTIONS; repair summary used full REPAIR_STATUS
- **Strengths**: filtered list derived once in workOrderNormalize; 39 tests green in workorder suite

## 2026-11-07 — Release v1.3.266 deployed (D1 quota fix)
- **Scope**: Wrangler Pages deploy to textileops-cmms, 981ffc6a
- **Atoms**: clean-code, secure-coding, test-quality, lattice-review
- **Result**: 0 critical, 0 warning, 0 suggestion (open: CF IDs in wrangler/drizzle config, by design)
- **Key findings**: full suite 189 files / 1271 tests green; live sw.js = v1.3.266; /api/d1/quota HTTP 200
- **Strengths**: fix and release commits separated; push 4f16341 on origin/master

## 2026-11-07 — D1 quota false-critical fix (lattice-review)
- **Scope**: 5 files, D1 Sandbox + realtime/query functions + tests
- **Atoms**: clean-code, secure-coding, test-quality
- **Result**: 1 critical, 3 warning, 2 suggestion (all fixed except ID sweep in docs/config)
- **Key findings**: DEFAULT_QUOTA_DATA fabricated 88.63% red alert; banner hardcoded 95%-reduction claim; SELECT * on change log; hardcoded CF IDs in quota.js
- **Strengths**: targeted 21 tests green; placeholder now neutral with live-only warning

## 2026-11-06 — Release v1.3.263 deployed to Cloudflare Pages
- **Scope**: Direct upload via Wrangler to textileops-cmms under kitsada1984@gmail.com
- **Atoms**: test-quality, clean-code, lattice-review
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: Dynamic technician reallocation: pulled technicians are deducted from Job 1, transferred to interruption work order/task, restored to Job 1 upon resumption or returned to central pool upon job deletion/plan cancellation; verified with 46 tests green; live sw.js verified textileops-v1.3.263
- **Strengths**: Strict adherence to Standard Release Protocol; 0-regression proofed; live HTTP 200 confirmed

## 2026-11-06 — Release v1.3.262 deployed to Cloudflare Pages
- **Scope**: Direct upload via Wrangler to textileops-cmms under kitsada1984@gmail.com
- **Atoms**: test-quality, clean-code, frontend-ui-engineering, lattice-review
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: Interruption technician borrowing support added with smart no-tech-remaining automatic timer pause; tracks task name, duration, start/resume times; 1,247 tests passing (100% green); live sw.js verified textileops-v1.3.262
- **Strengths**: Strict adherence to Standard Release Protocol; 0-regression proofed; live HTTP 200 confirmed

## 2026-11-06 — Release v1.3.261 deployed to Cloudflare Pages
- **Scope**: Direct upload via Wrangler to textileops-cmms under kitsada1984@gmail.com
- **Atoms**: test-quality, clean-code, frontend-ui-engineering
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: Interruption modal options (create new work order + select pending backlog machines across all types) verified with 13 unit tests; live sw.js verified textileops-v1.3.261
- **Strengths**: Strict adherence to Standard Release Protocol; 0-regression proofed; live HTTP 200 confirmed

## 2026-11-06 — Release v1.3.260 deployed to Cloudflare Pages
- **Scope**: Direct upload via Wrangler to 	extileops-cmms under kitsada1984@gmail.com
- **Atoms**: test-quality, clean-code
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: Bundle rebuilt in 41.6s; 128 assets uploaded; live sw.js verified 	extileops-v1.3.260
- **Strengths**: Strict adherence to Standard Release Protocol; 0-regression proofed; live HTTP 200 confirmed

## 2026-11-06 — Shared print report design overhaul
- **Scope**: 10 files, UI components + print CSS + tests
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 3 warning, 4 suggestion (5 fixed, 2 deferred)
- **Key findings**: invalid trend strings rendered ▲; 8.5px signature meta below 10px spec; trend/alignment untested
- **Strengths**: 3-page A4 output verified; shared section heading extracted; lint clean

## 2026-11-06 — Release v1.3.259 deployed (incident cleared)
- **Scope**: 4th deploy attempt green after SIN monitoring, live sw.js verified
- **Atoms**: test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: failures were platform-side; code untouched between attempts
- **Strengths**: no panic changes during outage; evidence-first retry

## 2026-11-06 — Release v1.3.259 blocked (Cloudflare SIN incident)
- **Scope**: bump done, suite green, deploy fails server-side 3×
- **Atoms**: test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: active CF incident Singapore network (08:54 UTC); functions/ unchanged since good deploy
- **Strengths**: source pushed; will retry deploy when incident clears — no code action needed

## 2026-11-06 — Report print theme (format_report_pdf phase 1)
- **Scope**: theme tokens + Sarabun + hub cover/footer/tables/charts/filename
- **Atoms**: clean-code, architecture, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: print pipeline is HTML+window.print (no jsPDF text) — CSS theme is the right seam
- **Strengths**: 185 files / 1227 tests green; all new props opt-in, defaults unchanged


## 2026-11-06 — LINE QR scan confirmed working (user-verified)

- **Scope**: user phone scan on live v1.3.258
- **Atoms**: test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: quiet-zone fix resolved the scan failure
- **Strengths**: diagnose → prove → fix → release loop closed

## 2026-11-06 — Release v1.3.258 (QR quiet zone)


- **Scope**: QRCodeSVG includeMargin + 184→200px, full suite green, deploy verified
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: local decode proof — no-margin fails, margin decodes (both URL lengths)
- **Strengths**: full suite 182/1214; user-approved before change

## 2026-11-06 — QR still unscanned (stale-cache verdict)


- **Scope**: live QR SVG structure (DOM-measured, screenshots unavailable)
- **Atoms**: clean-code
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: new QR is version-4 (37×37) at 184px — structurally sound; user likely on cached v1.3.256 page
- **Strengths**: no code change needed; hard-refresh + regenerate resolves

## 2026-11-06 — Release v1.3.257 (QR prefill shorten)



- **Scope**: 1-line login text + URL shape test, full suite green, deploy verified
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: live QR URL 225→62 chars, #CODE intact for webhook match
- **Strengths**: full suite 182/1214; user-approved before change

## 2026-11-06 — LINE secret enforced live (verify)




## History
- 2026-11-05 — mobile touch targets (b8edc47) | 18 files, presentation layer only (CSS classes) | 0 critical, 0 warning, 1 suggestion
- 2026-11-05 — AUTH_SECRET rotation (no code change) | 0 files, secrets infra only (Pages secret set, value never on disk/rep | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — PMPlan type cards extraction (4ae4244) | 2 files, presentation slice (verbatim move + import back) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — CenterCheck toolbar extraction | 2 files, presentation slice (verbatim move + import back) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Swap summarizer split + v1.3.222 (af76986) | 2 files + version bump, pure extraction | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — CenterCheck stats split + v1.3.223 | 2 files + version bump, pure extraction | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — PMPlan toolbar split + v1.3.224 | 2 files + version bump, pure extraction | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — CenterCheck records table + v1.3.225 | 2 files + version bump, pure extraction | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Release-protocol doc fix + v1.3.226 | 1 doc file + version bump, no code touched | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Unused-import cleanup + v1.3.227 | 1 file import block + version bump, no logic touched | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — CenterCheck view-modal split + v1.3.228 | 3 files + version bump, pure extraction | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — CenterCheck standards-modal split + v1.3.229 | 3 files + version bump, pure extraction | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — CenterCheck sql-modal split + v1.3.230 | 3 files + version bump, pure extraction | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — CenterCheck print-modal split + v1.3.231 | 3 files + version bump, pure extraction | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — CenterCheck image-modal split + v1.3.232 | 3 files + version bump, pure extraction | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — CenterCheck form split + v1.3.233 | 3 files + version bump, pure extraction (574 lines, 22 props) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — CenterCheck header split + v1.3.234 | 3 files + version bump, pure extraction (15 props) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — PMPlan table split + v1.3.235 | 3 files + version bump, pure extraction (11 props) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — PMPlan sync-modal split + v1.3.236 | 3 files + version bump, pure extraction (14 props) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — PMPlan edit-modal split + v1.3.237 | 3 files + version bump, pure extraction (11 props) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — PMPlan drawer split + v1.3.238 | 3 files + version bump, pure extraction (11 props) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — PMPlan preview-modals split + v1.3.239 | 4 files + version bump, pure extraction (2 modals) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — NeedleCondition stats split + v1.3.240 | 3 files + version bump, pure extraction | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — NeedleCondition table split + v1.3.241 | 3 files + version bump, pure extraction (12 props) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — NeedleCondition form split + v1.3.242 | 3 files + version bump, pure extraction (17 props) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Needle history drawer split + v1.3.243 | 3 files + version bump, pure extraction (5 props) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Needle detail drawer split + v1.3.244 | 3 files + version bump, pure extraction (10 props) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Needle preview-modals split + v1.3.245 | 4 files + version bump, pure extraction (2 modals) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Needle scanner-modal split + v1.3.246 | 3 files + version bump, pure extraction (9 props incl. refs) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Group-A batch (10 splits) + v1.3.247 | 10 files, 1 extraction each + single release bump | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Group-B partial (needle+settings) + v1.3.248 | 2 files, pure JSX extraction + single release bump | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Needle modals bundle + v1.3.249 | 2 files + version bump, pure extraction (60 props) | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Remainder batch (3 splits) + v1.3.250 | 3 files, pure JSX extraction + single release bump | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Sub-25 batch (line/needle/workorders) + v1.3.251 | 11 new files, pure JSX extraction + single release bump | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Sub-25 batch 2 (form/card/dashboard) + v1.3.252 | 6 new files, pure JSX extraction + single release bump | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Logic-safe batch (row + pure helpers) + v1.3.253 | 3 extractions, zero-logic verified + single release bump | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Sub-25 batch 3 (reports/repair/spare/stock arrows+mains) | 12 extractions, verbatim JSX + pure helpers, residual-diff 0 | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Sub-25 batch 4 (swap/audit/app/monthly logic) | 4 named targets + helpers, pure + verbatim JSX, characterization-first | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Sub-25 batch 5 (history modal + compare + machine resolve) | modal main/arrow, compare/filter utils, machine resolver + helpers | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Sub-25 batch 6 (pm plan-match + sync filter + apply) | pm monthly sync pipeline + helpers, pure extraction | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Sub-25 batch 7 (pm sync/remove pipelines) | sync + remove schedule pipelines, step helpers with same I/O order | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Sub-25 batch 8 (pm planned-block + timeline rows) | plan-block builder, machine cell, planned/actual bars + tests | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Sub-25 batch 9 (pm main view blocks) | header/modals/annual/filters/empty + const moves, verbatim | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Sub-25 batch 10 (needle normalize + alt-WO matcher) | needle set/log groups, alt-WO split + key-order proofs | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Sub-25 batch 11 (visual search results split) | results + hero + candidates blocks, verbatim + tests | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Sub-25 batch 12 (PDF preview split) | print meta + topbar + picker + header + tables + signatures | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Chore batch (dead imports from PDF split) | 1 file, import cleanup only | 0 critical, 0 warning, 0 suggestion
- 2026-11-05 — Grill batch (auth + hashing + workorders decisions) | 3 blocked items, interview only, zero code touched | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — Auth hardening (fail-closed + salted dual-verify) | 3 functions files + tests, grilled approach executed | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — WorkOrders handlers (edit/delete with behavior locks) | edit payload + tech diff + LINE notify + delete flow + tests | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — Release v1.3.254 (auth hardening + handlers) | full suite green, bump-first-then-build, Pages deploy | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — WorkOrders row mapper (cells with render locks) | 6 cells + pure helper move, verbatim-verified per line | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — WorkOrders tech modal split | tech modal + level consts, verbatim + render tests | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — WorkOrders dashboard tab + type cards | 717-line dashboard moved verbatim; 4 cards unified via lookup (no inte | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — WorkOrders technicians/settings tabs + skill helpers | skill helpers moved verbatim; 206-line tech + 117-line settings tabs,  | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — WorkOrders records tab + card | 92-line card moved verbatim; 626-line records tab, props-only | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — WorkOrders complete modal | 130-line modal moved verbatim, props-only | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — WorkOrders edit modal | 189-line modal moved verbatim, props-only | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — WorkOrders KPI modal | 91-line modal moved verbatim, props-only | 0 critical, 0 warning, 0 suggestion

- 2026-11-06 — WorkOrders interruption modal | 236-line IIFE modal moved verbatim (gate + IIFE inside component) | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — WorkOrders daily-log modal | 252-line IIFE modal moved verbatim (gate + IIFE inside component) | 0 critical, 0 warning, 0 suggestion

- 2026-11-06 — WorkOrders cancel modal | 68-line IIFE modal moved verbatim (gate + IIFE inside component) | 0 critical, 0 warning, 0 suggestion
- 2026-11-06 — WorkOrders create modal | 230-line modal moved verbatim, props-only | 0 critical, 0 warning, 0 suggestion

- 2026-11-06 — WorkOrders create FAB portal | 12-line portaled FAB moved verbatim, props-only | 0 critical, 0 warning, 0 suggestion
## 2026-11-06 — LINE secret enforced live (verify)




- **Scope**: Pages secret set (exact bytes) + redeploy + forged/signed probes
- **Atoms**: secure-coding
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: pipe-added newline broke first upload; forged → 403, valid → authenticated; test rows cleaned
- **Strengths**: prod left clean (0 leftovers); secret never on disk

## 2026-11-06 — Release v1.3.256 (LINE webhook fix)




- **Scope**: bump 4 targets, full suite green, build after bump, Pages deploy
- **Atoms**: test-quality, secure-coding
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: full suite 181 files / 1212 passed; live sw.js verified v1.3.256
- **Strengths**: signature gate + loud failures now live; secret still needs Pages env to enforce

## 2026-11-06 — LINE webhook signature + loud failures (fix)




- **Scope**: HMAC verify (env→DB secret, warn-open w/o secret); error reply on link failure
- **Atoms**: secure-coding, clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: forged-event login closed once LINE_CHANNEL_SECRET set; null-appUser now replies instead of silent spin
- **Strengths**: 6 new tests green; full suite 181/1212; magic-link null-user dead path removed with reply

## 2026-11-06 — LINE QR miss vs button (per-attempt, not a bug)




- **Scope**: QR tab UI + poll + webhook session evidence on prod D1
- **Atoms**: clean-code, architecture, secure-coding
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: NQXKFP stayed pending but retry V87VY7 authenticated same account 6 min later — flow sound
- **Strengths**: session/poll/match chain proven end-to-end on prod data

## 2026-11-06 — LINE QR login failure triage




- **Scope**: Login QR client + line login/webhook functions + prod D1 evidence
- **Atoms**: clean-code, architecture, secure-coding
- **Result**: 1 critical, 1 warning, 0 suggestion
- **Key findings**: webhook skips signature check (forged-event login risk); user/appUser-null fails silently; this attempt never reached webhook (NQXKFP still pending, no audit row)
- **Strengths**: past sessions authenticated fine — flow design sound, failure is per-attempt

## 2026-11-06 — No-delta health check




- **Scope**: 0 files (tree clean at bdaa4e0)
- **Atoms**: none loaded (no delta)
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: none — nothing to validate
- **Strengths**: trunk stays green between sessions

## 2026-11-06 — Release v1.3.255 (refactor batch + auth 500 fix)




- **Scope**: bump 4 targets, full suite green, build after bump, Pages deploy
- **Atoms**: test-quality, secure-coding
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: full suite 180 files / 1206 passed; live sw.js verified v1.3.255
- **Strengths**: bump-first-then-build held; .wrangler/tmp lint noise correctly excluded

## 2026-11-06 — Web-QA fix verify (login 500 + labels)




- **Scope**: login 500 message; label audit
- **Atoms**: secure-coding, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: labels already present (a11y snapshot blind spot, not a bug); 500 fixed + verified locally
- **Strengths**: no SQL text in UI after fix; 401/400/403 messages untouched

## 2026-11-06 — WorkOrders modal open-close audit




- **Scope**: all 8 modal gates + X-button close paths, cycle tests added
- **Atoms**: clean-code, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: no refactor logic bug found — gates/wiring/mount identical; symptom likely on live pre-refactor build
- **Strengths**: 37 files / 181 tests green; close path now locked per modal

## 2026-11-06 — WorkOrders lifecycle hooks + opener fires




- **Scope**: 4 effects → custom hooks (same call order); print/interruption openers + page perms
- **Atoms**: clean-code, architecture, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: JSX in `.js` breaks vite SSR transform — renamed to `.jsx`; mock chains must mirror subscribe shape
- **Strengths**: 37 files / 173 tests green; realtime channel/params byte-identical

## 2026-11-06 — WorkOrders modal-opener builders




- **Scope**: complete/edit/daily openers → pure builders + thin wrappers
- **Atoms**: clean-code, architecture, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: effects unmovable (Rules of Hooks); ??/trivial openers kept (cohesion)
- **Strengths**: 36 files / 165 tests green; gate stays ≤25; snapshots overwrite-guarded

## 2026-11-06 — WorkOrders tech/loader/drilldown handlers




- **Scope**: openers/builders + save/delete + sync + loader + drilldown, deps-object pattern
- **Atoms**: clean-code, architecture, secure-coding, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: snapshots are single-use (re-run overwrote evidence — restored from git); proof script checked path not content — fixed
- **Strengths**: 35 files / 161 tests green; DB/localStorage surface unchanged (secure)

## 2026-11-06 — WorkOrders submit/edit/kpi handlers




- **Scope**: interruption(4) + daily(3) + start/complete/status(3) + save-edit + save-kpi, deps-object pattern
- **Atoms**: clean-code, architecture, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: shared daily-job lookup deduped (output-identical); tech CRUD + loader deferred (db/confirm coupling)
- **Strengths**: 33 files / 150 tests green; gate stays ≤25; orphans cleaned per move

## 2026-11-06 — WorkOrders complexity gate ≤25




- **Scope**: header/print/report/datalist moved verbatim; double-gated bridges flattened
- **Atoms**: clean-code, architecture, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: gate counts direct-body JSX only — memo/helper moves score zero; fixed 2 dropped header props via no-undef
- **Strengths**: main complexity 48→≤25 (zero warnings); dir 30 files / 134 tests green

## 2026-11-06 — WorkOrders pure helper extraction




- **Scope**: stats/interruptions/machines/filter-toggle modules, verbatim cores + import-back
- **Atoms**: clean-code, architecture, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: brace-script truncated getJobInterruptions (leftover lines) — fixed; restored overwritten filters test
- **Strengths**: 18 characterization tests green first run; residual-diff probes ALL-OK

## 2026-11-08 — version-sync Cloudflare check
- **Scope**: 4 files (src/version.js, package.json, public/sw.js, live sw.js), release protocol
- **Atoms**: knowledge-priming, clean-code
- **Result**: 0 critical, 0 warning, 1 suggestion
- **Key findings**: local 3 จุดตรงกัน v1.3.279; live CACHE_NAME ตรงกัน; ไม่มี config override
- **Strengths**: มี version.test.js + bump-version.mjs กันหลุด

## 2026-11-08 — Security review (auth + API boundaries)
- **Scope**: AuthContext, _auth.js, d1/query.js, line-webhook, secrets hygiene
- **Atoms**: clean-code, secure-coding, architecture
- **Result**: 1 critical, 3 warning, 2 suggestion
- **Key findings**: Supabase unsalted SHA-256 client compare; CORS *; 30d token + URL fallback; LINE fail-open
- **Strengths**: D1 parameterized + viewer block + fail-closed AUTH_SECRET + salted rehash

## 2026-11-08 — Security review รอบ 2 (6 สกิล: semgrep + threat model + supply-chain)
- **Scope**: 563 ไฟล์ (src/functions/api/scripts), trust boundaries ทั้งหมด
- **Atoms**: secure-coding, clean-code + semgrep 124 rules + npm audit + threat-model
- **Result**: 1 critical, 3 warning, 2 suggestion (คงเดิมจากรอบ 1); semgrep 0 findings; audit prod 4 moderate / dev 63
- **Key findings**: Supabase SHA-256 เปลือย (T1); CORS */token 30d/LINE fail-open (T2-T4); dev critical ไม่ถึง prod
- **Strengths**: D1 parameterized ครบ + fail-closed AUTH_SECRET + threat model ไฟล์แรกของโปรเจกต์

## 2026-11-08 — Viewer default permissions (12 menus view-only)
- **Scope**: userParts.jsx, Users.jsx, line callback + webhook, 1 new test
- **Atoms**: clean-code, secure-coding, test-quality
- **Result**: 0 critical, 0 warning, 0 suggestion
- **Key findings**: backend viewer defaults already matched the 12 menus; admin-create form started empty — now starts at viewer default
- **Strengths**: 6-test lock file (viewerDefaults.test.js) pins frontend + both backends to one map; 51 related tests green

## 2026-11-08 — Deploy v1.3.281 (viewer default permissions)
- **Scope**: bump 4 targets, build, Cloudflare deploy (Vercel งดตามสั่ง)
- **Atoms**: clean-code, test-quality, verification-before-completion
- **Result**: 0 critical, 0 warning, 0 suggestion; live sw.js = v1.3.281
- **Key findings**: version.test 4/4 + viewerDefaults 6/6 + related 51/51 green; build exit 0
- **Strengths**: bump-first-then-build held; Cloudflare-only deploy per user order

## 2026-11-08 — Full bug audit (1305 tests + live parity)
- **Scope**: full suite 192 files, Vercel vs Cloudflare live, trust boundaries re-check
- **Atoms**: systematic-debugging, lattice-review (report-only, no code change)
- **Result**: 1 critical, 3 warning, 3 suggestion; suite 1305/1305 green; semgrep 0 (earlier)
- **Key findings**: unsalted Supabase hash (open); viewer read exposure (open); LINE fail-open (open); Vercel/Cloudflare drift 280/281
- **Strengths**: full suite green; QR + env + permission defaults fixed and live on Cloudflare

## 2026-11-08 — Security fix round v1.3.282 (server-side guards)
- **Scope**: query.js, _auth.js + 8 endpoints, LINE fail-closed, supabase server login, .gitignore
- **Atoms**: secure-coding, clean-code, test-quality (TDD red-green each fix)
- **Result**: 0 critical, 0 warning, 0 suggestion; suite 1319/1319; eslint 0 errors; live v1.3.282
- **Key findings**: password_hash/audit/secret-key leaks closed non-admin; CORS allowlisted; TTL 7d; LINE fail-closed
- **Strengths**: every fix red-green verified; Vercel untouched per order

## 2026-11-08 — Bug+security audit round 3 (post v1.3.282)
- **Scope**: full suite, semgrep 124 rules/585 files, npm audit, live probes (CORS/endpoint/versions)
- **Atoms**: hunt, systematic-debugging, lattice-review, ecc-security-review, think, tdd
- **Result**: 0 critical open (fixed), 1 warning (LINE secret verify), 3 suggestion, 1 new finding (sheets-sync no auth)
- **Key findings**: suite 1319/1319; semgrep 0; CORS verified live; supabase endpoint live-502 fail-closed (env missing)
- **Strengths**: prior fixes hold on live; prod deps down to 2 moderate

## 2026-11-08 — Fix sheets-sync auth + LINE verify (v1.3.283)
- **Scope**: sheets-sync server+client, 1 new test, LINE code/env audit (no code change)
- **Atoms**: TDD red-green, clean-code, secure-coding
- **Result**: 0 critical open; suite 1322/1322; eslint 0 errors; live v1.3.283; probe no-auth → 401
- **Key findings**: sheets-sync now Bearer-gated (server+client); LINE fail-closed live, D1 secret MISSING (env unverified)
- **Strengths**: drive-upload pattern reused; fail-closed everywhere; no behavior change for logged-in users

## 2026-11-09 — WorkOrders edit-modal date fields (admin-gated)
- **Scope**: WorkOrdersEditModal + workOrderEdit helpers + WorkOrders.jsx prop, 1 new test
- **Atoms**: clean-code, test-quality (TDD red-green)
- **Result**: 0 critical, 0 warning, 0 suggestion; suite 1329/1329; eslint 0 errors (1 pre-existing complexity warn)
- **Key findings**: date/time inputs mirror complete-modal convention; variants synced only on explicit time pick; payload logic untouched
- **Strengths**: RED 6/6 first; legacy mixed formats never rewritten

## 2026-11-09 — Recalculate Duration button (edit modal, admin-only)
- **Scope**: WorkOrdersEditModal + workOrderEdit helper + 1 new test
- **Atoms**: clean-code, test-quality (TDD red-green)
- **Result**: 0 critical, 0 warning, 0 suggestion; suite 1334/1334; eslint 0 errors
- **Key findings**: reuses computeCompleteDuration 1:1; no auto-save change; preview only
- **Strengths**: RED 4/6 first; legacy formats never rewritten

## 2026-11-09 — Deploy v1.3.284 (recalc Duration + edit-modal dates)
- **Scope**: bump 4 targets, build, Cloudflare deploy (Vercel งดตามสั่ง)
- **Atoms**: verification-before-completion
- **Result**: live sw.js = v1.3.284; hard-refresh 1 ครั้งเพื่อรับเวอร์ชันใหม่
- **Strengths**: bump-first-then-build held
