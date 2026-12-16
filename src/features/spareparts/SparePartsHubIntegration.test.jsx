import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import SpareParts from './SpareParts'

// Mock sub-features to keep integration test fast and isolated
vi.mock('../purchasing/Purchasing', () => ({
  default: ({ initialLocationState, onConsumeInitialState }) => (
    <div data-testid="purchasing-module">
      <span>Purchasing Module View</span>
      {initialLocationState?.partCode && (
        <span data-testid="pr-part-code">{initialLocationState.partCode}</span>
      )}
      {initialLocationState?.autoOpen && (
        <button type="button" onClick={onConsumeInitialState}>
          consume-pr-state
        </button>
      )}
    </div>
  ),
}))

vi.mock('../stock/StockMovement', () => ({
  default: () => <div data-testid="stock-module">Stock Movement Module View</div>,
}))

const hubMocks = vi.hoisted(() => ({
  canAccessPurchasing: true,
  canAddPurchasing: true,
  canEditPurchasing: true,
  user: { role: 'admin', full_name: 'Test Admin' },
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: hubMocks.user, refreshUser: vi.fn() }),
  canAccess: (_u, key) => (key === 'purchasing' ? hubMocks.canAccessPurchasing : true),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: (key) => (key === 'purchasing'
    ? { canAdd: hubMocks.canAddPurchasing, canEdit: hubMocks.canEditPurchasing, canDelete: false }
    : { canAdd: true, canEdit: true, canDelete: true }),
}))

const seedParts = [
  { id: 'p1', Part_Code: 'SP-001', Part_Name_EN: 'Needle S-01', Part_Name: 'เข็ม S-01', Stock_Qty: 10, Min_Qty: 2, Unit_Price: 100 },
  { id: 'p2', Part_Code: 'SP-002', Part_Name_EN: 'Belt X-01', Part_Name: 'สายพาน X-01', Stock_Qty: 0, Min_Qty: 5, Unit_Price: 500 },
]

vi.mock('../../hooks/useEntity', () => ({
  default: () => ({
    data: seedParts,
    loading: false,
    load: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  }),
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

describe('SpareParts Unified Inventory Hub Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hubMocks.canAccessPurchasing = true
    hubMocks.canAddPurchasing = true
    hubMocks.canEditPurchasing = true
    hubMocks.user = { role: 'admin', full_name: 'Test Admin' }
  })

  it('renders parts tab by default with tab pills and stats', () => {
    render(
      <MemoryRouter initialEntries={['/spareparts']}>
        <SpareParts defaultTab="parts" />
      </MemoryRouter>
    )

    // Tab pills exist
    expect(screen.getAllByText(/รายการอะไหล่|อะไหล่/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/จัดซื้อ/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/เคลื่อนไหวสต๊อก/).length).toBeGreaterThan(0)

    // Parts content is displayed
    expect(screen.getByText('SP-001')).toBeInTheDocument()
    expect(screen.queryByTestId('purchasing-module')).not.toBeInTheDocument()
    expect(screen.queryByTestId('stock-module')).not.toBeInTheDocument()
  })

  it('switches to purchasing tab when purchasing pill is clicked', () => {
    render(
      <MemoryRouter initialEntries={['/spareparts']}>
        <SpareParts defaultTab="parts" />
      </MemoryRouter>
    )

    const purchasingBtns = screen.getAllByRole('button').filter((b) => b.textContent.includes('จัดซื้อ'))
    fireEvent.click(purchasingBtns[0])

    expect(screen.getByTestId('purchasing-module')).toBeInTheDocument()
    expect(screen.queryByText('SP-001')).not.toBeInTheDocument()
  })

  it('switches to stock movement tab when stock movement pill is clicked', () => {
    render(
      <MemoryRouter initialEntries={['/spareparts']}>
        <SpareParts defaultTab="parts" />
      </MemoryRouter>
    )

    const stockBtns = screen.getAllByRole('button').filter((b) => b.textContent.includes('เคลื่อนไหวสต๊อก'))
    fireEvent.click(stockBtns[0])

    expect(screen.getByTestId('stock-module')).toBeInTheDocument()
    expect(screen.queryByText('SP-001')).not.toBeInTheDocument()
  })

  it('directly initializes with purchasing tab when defaultTab="purchasing"', () => {
    render(
      <MemoryRouter initialEntries={['/purchasing']}>
        <SpareParts defaultTab="purchasing" />
      </MemoryRouter>
    )

    expect(screen.getByTestId('purchasing-module')).toBeInTheDocument()
    expect(screen.queryByText('SP-001')).not.toBeInTheDocument()
  })

  it('directly initializes with stock tab when defaultTab="stock"', () => {
    render(
      <MemoryRouter initialEntries={['/stock']}>
        <SpareParts defaultTab="stock" />
      </MemoryRouter>
    )

    expect(screen.getByTestId('stock-module')).toBeInTheDocument()
    expect(screen.queryByText('SP-001')).not.toBeInTheDocument()
  })

  it('opens Quick Purchase on the main screen first, and routes to full Purchasing tab on request', () => {
    render(
      <MemoryRouter initialEntries={['/spareparts']}>
        <SpareParts defaultTab="parts" />
      </MemoryRouter>
    )

    // 4 quick action buttons live right on the first screen
    expect(screen.getByRole('button', { name: 'เบิกอะไหล่' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'คืนอะไหล่' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /สั่งซื้อ/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'เช็คสต๊อกสิ้นเดือน' })).toBeInTheDocument()

    // Clicking 1-Click PR in Drawer keeps user on screen 1 via QuickSparePartPurchaseModal
    fireEvent.click(screen.getAllByText('Belt X-01')[0])
    const prBtn = screen.getByTitle('เปิดใบขอซื้อ (1-Click PR)')
    fireEvent.click(prBtn)

    expect(screen.getByText(/เปิดใบสั่งซื้อด่วน \(จากหน้าอะไหล่\)/)).toBeInTheDocument()
    expect(screen.queryByTestId('purchasing-module')).not.toBeInTheDocument()

    // Explicitly jumping to full Purchasing tab passes & clears initialLocationState
    fireEvent.click(screen.getByRole('button', { name: /ไปแท็บจัดซื้อเต็มรูปแบบ/ }))
    expect(screen.getByTestId('pr-part-code')).toHaveTextContent('SP-002')
    fireEvent.click(screen.getByRole('button', { name: 'consume-pr-state' }))
    expect(screen.queryByTestId('pr-part-code')).not.toBeInTheDocument()
  })

  it('A-18: disables the quick purchase action when the user lacks purchasing add permission', () => {
    hubMocks.canAccessPurchasing = true
    hubMocks.canAddPurchasing = false

    render(
      <MemoryRouter initialEntries={['/spareparts']}>
        <SpareParts defaultTab="parts" />
      </MemoryRouter>
    )

    const quickPurchaseBtn = screen.getByRole('button', { name: /สั่งซื้อ/ })
    expect(quickPurchaseBtn).toBeDisabled()
  })

  it('OLD-1: blocks purchasing actions and full-tab switch in SpareParts when user lacks purchasing access', () => {
    hubMocks.canAccessPurchasing = false
    hubMocks.canAddPurchasing = false
    hubMocks.user = { role: 'user', permissions: { spareparts: ['view', 'add'] } }

    render(
      <MemoryRouter initialEntries={['/spareparts']}>
        <SpareParts defaultTab="parts" />
      </MemoryRouter>
    )

    fireEvent.click(screen.getAllByText('Belt X-01')[0])
    expect(screen.queryByTitle('เปิดใบขอซื้อ (1-Click PR)')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /สั่งซื้อ/ })).toBeDisabled()
    expect(screen.queryByTestId('purchasing-module')).not.toBeInTheDocument()
  })
})
