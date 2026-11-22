import { render, screen, fireEvent, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Cylinders from './Cylinders'

let mockDeviceView = { isMobile: false, isTablet: false, isDesktop: true }

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin' } }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../hooks/useDeviceView', () => ({
  default: () => mockDeviceView,
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: () => ({
    data: [
      {
        id: 'cyl-1',
        Serial_NOW: 'CYL-2026-01',
        Serial_OLD: 'OLD-01',
        NewMC: 'MC-01',
        Location: 'KNITTING-A',
        Standard: 'STD-1',
        Diameter: '30',
        Gauge: '28',
        Needle: '2640',
        Machine_Ref: 'In-use-GMK1',
        Type: 'D',
        Comment: 'ตรวจเช็คปกติ',
      },
      {
        id: 'cyl-2',
        Serial_NOW: 'CYL-2026-02',
        Serial_OLD: 'OLD-02',
        NewMC: 'MC-02',
        Location: 'KNITTING-B',
        Standard: 'STD-2',
        Diameter: '34',
        Gauge: '24',
        Needle: '2560',
        Machine_Ref: 'Spare-GMK1',
        Type: 'S',
        Comment: 'กระบอกสำรอง',
      },
    ],
    loading: false,
    load: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  }),
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => ({ columns: [], loading: false }),
  useWebBuilderColumn: () => ({ columns: [] }),
}))

describe('Cylinders Unified Summary & Mobile Filter Box', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDeviceView = { isMobile: false, isTablet: false, isDesktop: true }
  })

  it('renders the single unified summary card header and toggles content', async () => {
    render(<Cylinders />)

    // Verify Unified Header is present
    expect(screen.getByText('สเป็กเครื่อง')).toBeInTheDocument()
    expect(screen.getByText(/2 กระบอก · 1 เครื่องเดินงาน/)).toBeInTheDocument()

    // Initially collapsed: inner summary sections should not be visible
    expect(screen.queryByText(/สรุปอ้างอิงกระบอก \(/)).not.toBeInTheDocument()

    // Click toggle button (icon-only button with aria-label)
    const toggleBtn = screen.getByRole('button', { name: /เปิดดูสรุป/i })
    fireEvent.click(toggleBtn)

    // Now expanded: Both Machine Ref summary and Spec Group summary are visible in the same card!
    expect(screen.getByText(/สรุปอ้างอิงกระบอก \(/)).toBeInTheDocument()
    expect(screen.getByText(/สเปกเครื่องเดินงาน \(In-use\)/)).toBeInTheDocument()

    // Toggle button now shows label "พับเก็บสรุป"
    expect(screen.getByRole('button', { name: /พับเก็บสรุป/i })).toBeInTheDocument()

    // Click to collapse
    fireEvent.click(screen.getByRole('button', { name: /พับเก็บสรุป/i }))
    expect(screen.queryByText(/สรุปอ้างอิงกระบอก \(/)).not.toBeInTheDocument()
  })

  it('renders mobile collapsible search & filter box on mobile view', async () => {
    mockDeviceView = { isMobile: true, isTablet: false, isDesktop: false }
    render(<Cylinders />)

    // Mobile filter card header should be visible
    expect(screen.getByText('ค้นหา & ตัวกรอง')).toBeInTheDocument()
    expect(screen.getByText('2 กระบอก')).toBeInTheDocument()

    // By default, content is collapsed
    expect(screen.queryByTestId('cylinders-mobile-filter-content')).not.toBeInTheDocument()

    // Click header to expand
    const headerBtn = screen.getByTitle('คลิกเพื่อขยายตัวกรองและค้นหา')
    fireEvent.click(headerBtn)

    // Content should now be expanded
    expect(screen.getByTestId('cylinders-mobile-filter-content')).toBeInTheDocument()

    // Click again to collapse
    fireEvent.click(screen.getByTitle('คลิกเพื่อพับเก็บ'))
    expect(screen.queryByTestId('cylinders-mobile-filter-content')).not.toBeInTheDocument()
  })

  it('renders action buttons outside the collapsible box on mobile in a single row', async () => {
    mockDeviceView = { isMobile: true, isTablet: false, isDesktop: false }
    render(<Cylinders />)

    // The action buttons row should be rendered outside the collapsible content
    const actionRow = screen.getByTestId('cylinder-action-buttons-row')
    expect(actionRow).toBeInTheDocument()

    // Verify all 4 buttons (Add Cylinder, Update Sheet, Batch QR, Swap Cylinder) are present within the action row
    expect(within(actionRow).getByRole('button', { name: /cyl_add|เพิ่ม Cylinder/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /อัปเดต Sheet/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /QR ทั้งหมด/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /^สลับกระบอก$/i })).toBeInTheDocument()
    expect(within(actionRow).getByTitle('ตั้งค่าสลับกระบอก')).toBeInTheDocument()

    // The search & filter box is initially collapsed
    expect(screen.queryByTestId('cylinders-mobile-filter-content')).not.toBeInTheDocument()

    // Action buttons MUST still remain visible and accessible outside the box!
    expect(screen.getByTestId('cylinder-action-buttons-row')).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /cyl_add|เพิ่ม Cylinder/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /อัปเดต Sheet/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /QR ทั้งหมด/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /^สลับกระบอก$/i })).toBeInTheDocument()
    expect(within(actionRow).getByTitle('ตั้งค่าสลับกระบอก')).toBeInTheDocument()
  })

  it('renders action buttons outside the collapsible box on desktop and tablet views in a single row', async () => {
    mockDeviceView = { isMobile: false, isTablet: true, isDesktop: true }
    localStorage.clear()
    render(<Cylinders />)

    // The action buttons row should be rendered outside the desktop collapsible filter box
    const actionRow = screen.getByTestId('cylinder-action-buttons-row')
    expect(actionRow).toBeInTheDocument()

    // Verify all 4 buttons are present within the action row
    expect(within(actionRow).getByRole('button', { name: /cyl_add|เพิ่ม Cylinder/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /อัปเดต Sheet/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /QR ทั้งหมด/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /^สลับกระบอก$/i })).toBeInTheDocument()
    expect(within(actionRow).getByTitle('ตั้งค่าสลับกระบอก')).toBeInTheDocument()

    // Initially desktop filter content is collapsed
    expect(screen.queryByTestId('cylinders-desktop-filter-content')).not.toBeInTheDocument()

    // Click desktop accordion header to expand
    const collapseBtn = screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ })
    fireEvent.click(collapseBtn)
    expect(screen.getByTestId('cylinders-desktop-filter-content')).toBeInTheDocument()

    // Click again to collapse
    fireEvent.click(collapseBtn)
    expect(screen.queryByTestId('cylinders-desktop-filter-content')).not.toBeInTheDocument()

    // Action buttons MUST still remain visible and accessible outside the box!
    expect(screen.getByTestId('cylinder-action-buttons-row')).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /cyl_add|เพิ่ม Cylinder/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /อัปเดต Sheet/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /QR ทั้งหมด/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /^สลับกระบอก$/i })).toBeInTheDocument()
    expect(within(actionRow).getByTitle('ตั้งค่าสลับกระบอก')).toBeInTheDocument()
  })
})
