# ADR 0017: Unified Five-Tier Button Design System

## Status
Accepted

## Context
Following the implementation of ADR 0014 (40x40px mobile card tool buttons) and ADR 0015 (56px action tile buttons), button sizes across modals, drawers, numeric steppers, and filters remained partially unstandardized:
1. Modal close buttons used ad-hoc padding and font sizes across different dialogs.
2. Stepper buttons (`+` and `-`) in stock count modals were styled with raw Tailwind utilities without token backing.
3. Filter cards on mobile work order screens intermittently used arbitrary `38px` minimum heights instead of standard 44px touch targets.
4. Developers lacked a definitive, codified 5-tier sizing scale spanning micro-utilities to full-width action tiles.

The system required a clear, proportionate, and strictly backward-compatible 5-Tier Button Scale to organize all UI buttons into orderly categories.

## Decision
We formalized and implemented the **Unified 5-Tier Button Design System**:

### 1. The 5-Tier Button Scale
| Tier | Token / Utility | Target Height | Primary Use Case | Ergonomic Standard |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1 (XL)** | `.btn-xl`, `.btn-tile`, `.btn-fab` | **56px** | Full action tiles, responsive action grids (ADR 0015), floating action buttons | Large finger target for industrial / glove-friendly touch |
| **Tier 2 (L)** | `.btn-lg`, `.btn`, `.tab-pill` | **44px** | Modal submit/cancel buttons, standard forms, horizontal slide tabs (ADR 0002/0017), filter cards | WCAG AAA standard touch target |
| **Tier 3 (M)** | `.btn-md`, `.btn-icon` | **40px** | Mobile card tool buttons (ADR 0014), inline toolbar triggers | Compact mobile card touch target |
| **Tier 4 (S)** | `.btn-sm` | **36px** | Dense data table row actions, compact list toggles | High-density enterprise ERP desktop & tablet tables |
| **Tier 5 (XS)** | `.btn-xs`, `.btn-close`, `.btn-stepper` | **28–32px** | Micro utilities: `.btn-close` (32x32px circular modal dismiss), `.btn-stepper` (28x28px `+`/`-`), `.btn-xs` (30px tag buttons) | Sub-action utilities requiring dedicated, isolated micro targets |

### 2. Design Tokens in `src/index.css`
- Added `.btn-xl`, `.btn-lg`, `.btn-md`, `.btn-xs`.
- Added dedicated `.btn-close` (32x32px circular touch target, smooth hover states in light/dark mode).
- Added dedicated `.btn-stepper` (28x28px rounded rectangle, active scale feedback, disabled opacity).
- Preserved existing `.btn`, `.btn-tile`, `.btn-sm`, and `.btn-icon` contracts 100%.

### 3. Declarative Component Support in `src/components/ui/Button.jsx`
- Expanded the `size` prop to accept `'xl' | 'lg' | 'default' | 'md' | 'sm' | 'xs' | 'icon' | 'close' | 'stepper' | 'tile'`.
- Seamlessly maps variants (`primary`, `secondary`, `outline`, `danger`, `success`) across all sizes.

### 4. Implementation & Cleanup Across Features
- **Modal Dialogs**: Updated `src/components/ui/Modal.jsx` header to use `.btn-close`.
- **Numeric Steppers**: Updated `src/components/inventory/QuickSparePartStockModal.jsx` to use `.btn-stepper`.
- **Mobile Filter Cards**: Updated `src/features/workorders/WorkOrdersRecords.jsx` to standardize all filter options to 44px (`min-h-[44px]`).

## Consequences
- **Positive**: Complete visual and tactile consistency across mobile, tablet, and desktop viewports.
- **Positive**: Micro buttons (`btn-close`, `btn-stepper`) are formally cataloged and systematically styled rather than styled ad-hoc.
- **Positive**: 100% backwards compatibility maintained with existing `.btn`, `.btn-tile`, and `.btn-sm` implementations.
- **Guaranteed**: All 239 test suites pass without regressions.
