import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import SpareParts from './SpareParts'

// Mock sub-features to keep integration test fast and isolated
vi.mock('../purchasing/Purchasing', () => ({
  default: ({ initialLocationState }) => (
    <div data-testid="purchasing-module">
      <span>Purchasing Module View</span>
      {initialLocationState?.partCode && (
        <span data-testid="pr-part-code">{initialLocationState.partCode}</span>
      )}
    </div>
  ),
}))

vi.mock('../stock/StockMovement', () => ({
  default: () => <div data-testid="stock-module">Stock Movement Module View</div>,
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', full_name: 'Test Admin' }, refreshUser: vi.fn() }),
  canAccess: () => true,
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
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
})
