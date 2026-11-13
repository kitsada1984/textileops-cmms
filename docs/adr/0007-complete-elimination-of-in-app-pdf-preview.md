# ADR-0007: Complete Elimination of In-App PDF Preview and Resilient Mobile Desktop View Launching

## Status
Accepted

## Date
2026-11-10

## Context
Following the implementation of ADR-0006 (which embedded section filtering, section reordering, and page layout tools directly into the standalone Desktop View window), the in-app `PdfPreviewModal` preview sheet, blue auto-launch banner, and section chips became completely redundant.

On mobile devices, two major friction points remained:
1. **Unprompted Popup Blocking:** Browsers like Google Chrome on Android and Apple Safari on iOS strictly block unprompted asynchronous popups triggered from timers (`setTimeout`). When blocked, `window.open` returned `null`, leaving users stuck on the old in-app modal with cramped mobile proportions.
2. **Modal Retention:** Even when `window.open` succeeded, the in-app modal remained mounted in the background, reappearing once the user closed or navigated away from the desktop view tab.

Users requested that the legacy in-app preview interface never appear again, and that the report launch directly into the optimized Desktop View window.

## Decision
We refactored `PdfPreviewModal.jsx` and related report modals to eliminate the in-app preview interface and provide a bulletproof user-gesture fallback for mobile browsers:

1. **Offscreen Printable DOM:**
   - When `autoOpenDesktop = true` (the system default), the document preview is never displayed in the application viewport.
   - The DOM tree is rendered into an offscreen container (`fixed -left-[9999px] opacity-0 pointer-events-none`) purely to supply `printRef.current` with the fully resolved HTML and styles required by `pdfDesktopViewer.js`.

2. **Immediate In-App Modal Dismissal (`onClose`):**
   - When `openInDesktopPrintWindow` successfully returns a non-null window reference, `onClose()` is called immediately, cleaning up the in-app modal state and returning the user to the active application screen.

3. **Resilient Mobile Popup-Blocked Dialog:**
   - If the browser blocks the automatic popup (`win === null`), instead of displaying the old full-screen modal, the system displays a lightweight centered dialog.
   - The dialog contains an explicit user-gesture action button: **"พิมพ์เอกสาร / บันทึก PDF (Desktop View)"**.
   - Tapping this button executes `window.open` synchronously inside a direct user-click handler, which all mobile browsers permit without restriction.
   - Upon click, the desktop window opens and the dialog dismisses itself immediately.

4. **Synchronized Modal Wrappers:**
   - All feature-specific report modals (`YarnBeltsPrintModal`, `WorkOrdersReportModal`, `PMMonthlyPrintModal`, `SparePartsReportModal`, `PMPdfModal`, `needlePdfModal`, `centerCheckPrintModal`) now cleanly route through this mechanism.

## Consequences
- **Positive:** Zero visual leakage of the old in-app modal, chips, or blue notification banner.
- **Positive:** Complete elimination of popup-blocker entrapment on mobile browsers.
- **Positive:** Unified, high-fidelity A4 document presentation across all devices.
- **Verification:** Unit tests, integration tests, and characterization suites validated 100% across Vitest (25 PDF-related tests passing).
