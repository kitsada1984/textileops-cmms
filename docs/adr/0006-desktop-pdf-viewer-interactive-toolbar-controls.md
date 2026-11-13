# ADR-0006: Desktop PDF Viewer Interactive Toolbar Controls (Section Picker, Reordering, Page Layout)

## Status
Accepted

## Date
2026-11-10

## Context
In previous releases, PDF print preview features (Section Picker and Section Reordering) were implemented inside `PdfPreviewModal.jsx` in the main application. However, when users viewed PDF reports on mobile devices, the system automatically opened or redirected to the standalone Desktop View window (`openInDesktopPrintWindow` via `src/utils/pdfDesktopViewer.js`) so that reports could be rendered in full desktop proportions without mobile column crushing.

In that standalone window (`about:blank`), users did not have access to:
1. Section selection and filtering (Section Picker)
2. Section reordering (Reordering)
3. Page layout management (Orientation, margins, page-breaks, and page-break guides)

This led to a discrepancy between what was configured in the in-app modal and what users actually saw and interacted with in the standalone printing window.

## Decision
Implement native, self-contained interactive controls directly within `src/utils/pdfDesktopViewer.js`:

1. **Section Picker (`modal-section-picker`):**
   - Discovers sections via `[data-pdf-section]` tags or heuristic fallback (`.card`, headings).
   - Allows users to toggle visibility of any section on and off.
   - Updates document visibility immediately via `display: none` / `display: block`.
   - Displays real-time selection counter badge `(active/total)` on the top toolbar.

2. **Dynamic Section Reordering (`modal-section-reorder`):**
   - Lists all detected sections in current DOM order with `#1, #2...` order badges.
   - Provides Move Up (`▲`) and Move Down (`▼`) actions that reorder elements in `#paper-root` live using `parentElement.insertBefore`.
   - Includes Reset Order (`↺`) to restore original document order.

3. **Page Layout Management (`modal-page-layout`):**
   - **Orientation:** Instant toggle between Portrait (`210mm x 297mm`) and Landscape (`297mm x 210mm`). Dynamically updates screen paper sheet dimensions and `@page { size: ... }` print rule.
   - **Margins:** Toggle between Compact (`6mm`), Normal (`12mm`), and Wide (`20mm`).
   - **Page Break Before:** Checkbox per section to enforce `.page-break-before` (`break-before: page; page-break-before: always;`).
   - **A4 Page Guides:** Toggleable dashed visual guide lines (`✂️ จุดแบ่งหน้ากระดาษ A4`) displayed at exact A4 page height intervals (297mm in portrait, 210mm in landscape) to visualize pagination before printing.

4. **DOM Metadata Alignment:**
   - Tagged all core sections in `PdfPreviewModal.jsx`, `PdfDataTable.jsx`, and `PdfSignatures.jsx` with `data-pdf-section` and `data-section-title` for 100% semantic accuracy.

## Consequences
- Every report opened via `openInDesktopPrintWindow` across the entire CMMS application (PM reports, Center Check reports, Yarn Belts, Work Orders, Spare Parts) gains these capabilities with zero code duplication.
- Completely self-contained vanilla JS and CSS execution in the popup window, ensuring zero external script dependencies and instant responsiveness on both mobile browsers and desktop.
- 100% test coverage maintained across unit and integration suites.
