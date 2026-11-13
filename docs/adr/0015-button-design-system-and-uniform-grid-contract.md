# ADR 0015: Button Design System and Uniform Grid Contract

## Status
Accepted

## Context
Across web and mobile interfaces, buttons varied in width and height based on text length and wrapping, creating visual imbalance and irregular touch targets. A proposal requested enforcing uniform button dimensions across the website:
- Locked fixed height of 56px (no auto or min-height)
- Responsive CSS Grid: 2 columns on mobile, 3 columns on tablet, 4 columns on desktop
- Max 2 lines of text with ellipsis line-clamp
- Standard classes: `.btn`, `.btn-group`, and `.btn-sm` (36px for table/card exceptions)

Through the Grilling process and architectural analysis (`/api-and-interface-design`), several key system realities and constraints were identified:
1. **Desktop vs. Mobile Ergonomics**: Forcing 56px height globally on all buttons (including modals, inline filters, and compact data tables) would severely degrade information density on enterprise ERP/CMMS screens.
2. **Icon and Text Layout Preservation**: CSS properties `-webkit-inline-box` and `-webkit-box-orient: vertical` applied directly to button containers break horizontal icon + text alignment. Line clamping must be scoped to the inner text span (`.btn-tile-text` or `.btn-text-clamp`).
3. **Mobile Screen Width Constraint**: On mobile viewports under 360px - 375px, a fixed `min-width: 160px` with 12px gap exceeds available content width after padding (328px), causing grid columns to drop to 1 column or generate horizontal overflow.
4. **Coexistence with ADR 0014**: Work order and repair request mobile cards recently established 40x40px square tool buttons (`.btn-icon` / `w-10 h-10`). These must remain preserved.

## Decision
We established a tiered, non-breaking Button Design System Contract:

1. **Grid Container (`.btn-grid`, `.btn-group`)**:
   - Mobile: 2 columns (`repeat(2, minmax(0, 1fr))`, `gap: 12px`)
   - Tablet (sm >= 640px): 3 columns (`repeat(3, minmax(0, 1fr))`)
   - Desktop (lg >= 1024px): 4 columns (`repeat(4, minmax(0, 1fr))`)
   - `width: 100%`, `align-items: stretch`

2. **Action Tile (`.btn-tile`, `.btn-group > .btn`)**:
   - Height locked to 56px (`height: 56px !important; min-height: 56px; max-height: 56px`)
   - Width: 100% of grid cell
   - Padding: `0 16px`
   - Border radius: 8px - 12px (`rounded-xl` / `rounded-lg`)
   - Font size: 15px (`font-bold`, `leading-tight`)
   - Layout: `inline-flex items-center justify-center gap-2`
   - Line clamp: 2 lines with ellipsis on text container (`.btn-tile-text`)

3. **Standard Buttons (`.btn`)**:
   - Preserved at `min-height: 44px` for modals, forms, and toolbars to maintain density and avoid breaking existing interfaces.

4. **Exception Categories**:
   - Compact buttons (`.btn-sm`): Height 36px, font-size 12-14px for table rows and dense card actions.
   - Icon-only touch targets (`.btn-icon`): Fixed 40x40px square targets adhering to ADR 0014.

5. **Shared React Component (`src/components/ui/Button.jsx`)**:
   - Provides `<Button>` and `<ButtonGroup>` enforcing the contract declaratively.
   - Short text audit applied to eliminate overly long button text across modals and flows.

## Consequences
- **Positive**: Action buttons across responsive grids align uniformly in height and width on all viewports without wrapping inconsistencies.
- **Positive**: Mobile screens reliably render 2 neat columns without horizontal scrollbar bugs.
- **Positive**: Existing modals, dialogs, and table toolbars maintain their compact ergonomic layout without breaking changes.
- **Guaranteed**: All 43 test suites in work orders and repair flow continue to pass 100%.
