import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import SpareParts from './SpareParts'
import { StockTxnAPI } from '../../api/entities'

// Characterization tests: lock SpareParts stats behavior before
// splitting presentational blocks out of the main component.

const seedParts = [
  { id: 'p1', Part_Code: 'SP-001', Part_Name_EN: 'Needle S-01', Part_Name: 'เข็ม S-01', Stock_Qty: 10, Min_Qty: 2, Unit_Price: 100 },
  { id: 'p2', Part_Code: 'SP-002', Part_Name_EN: 'Needle D-01', Part_Name: 'เข็ม D-01', Stock_Qty: 0, Min_Qty: 5, Unit_Price: 200 },
  { id: 'p3', Part_Code: 'SP-003', Part_Name_EN: 'Belt X-01', Part_Name: 'สายพาน X-01', Stock_Qty: 3, Min_Qty: 1, Unit_Price: 5500, ImageUrl: 'https://drive.google.com/file/d/abc', Remark: 'ของแท้ เบิกศูนย์\nImageUrl: https://drive.google.com/file/d/abc' },
]

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    StockTxnAPI: {
      create: vi.fn().mockResolvedValue({ id: 'txn-auto' }),
    },
  }
})

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, useNavigate: () => vi.fn() }
})

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', full_name: 'Test Admin' }, refreshUser: vi.fn() }),
  canAccess: () => true,
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: () => ({
    data: seedParts,
    loading: false,
    load: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

describe('SpareParts characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.print = vi.fn()
  })

  it('shows stats summary computed from seeded parts', async () => {
    render(<SpareParts />)

    expect(await screen.findAllByText('รายการอะไหล่ทั้งหมด')).not.toHaveLength(0)
    expect(screen.getAllByText('มูลค่าสต๊อกรวม').length).toBeGreaterThan(0)
  })

  it('opens the add/edit modal from the add button', async () => {
    render(<SpareParts />)
    await screen.findAllByText('รายการอะไหล่ทั้งหมด')

    fireEvent.click(screen.getByText('sp_add'))

    expect(await screen.findAllByText(/เพิ่มข้อมูลอะไหล่ใหม่/)).not.toHaveLength(0)
  })

  it('opens the category modal from the toolbar button', async () => {
    render(<SpareParts />)
    await screen.findAllByText('รายการอะไหล่ทั้งหมด')

    fireEvent.click(screen.getByText('จัดการหมวดหมู่'))

    expect(await screen.findAllByText(/จัดการหมวดหมู่อะไหล่/)).not.toHaveLength(0)
  })

  it('shows the data table with manage column', async () => {
    render(<SpareParts />)
    await screen.findAllByText('รายการอะไหล่ทั้งหมด')

    expect(screen.getAllByText('จัดการ').length).toBeGreaterThan(0)
  })

  it('shows a clean remark without the image URL when editing', async () => {
    render(<SpareParts />)
    await screen.findAllByText('Belt X-01')

    const editButtons = screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')
    fireEvent.click(editButtons[editButtons.length - 1])

    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)
    const remarkInput = screen.getByLabelText('remark')
    expect(remarkInput.value).toBe('ของแท้ เบิกศูนย์')
    expect(remarkInput.value).not.toContain('ImageUrl:')

    fireEvent.change(remarkInput, { target: { value: 'ของแท้ เบิกศูนย์ เพิ่มเติม' } })
    expect(remarkInput.value).toBe('ของแท้ เบิกศูนย์ เพิ่มเติม')
    expect(remarkInput.value).not.toContain('ImageUrl:')
  })

  it('opens the detail drawer on row click', async () => {
    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    fireEvent.click(screen.getAllByText('Needle S-01')[0])

    expect(await screen.findAllByText('dr_general_info')).not.toHaveLength(0)
  })

  it('writes an ADJUST stock ledger entry when Stock_Qty is modified during edit', async () => {
    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    const editButtons = screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')
    fireEvent.click(editButtons[0])

    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)
    const stockInput = screen.getByLabelText('sp_th_stock')
    fireEvent.change(stockInput, { target: { value: '15' } })

    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(StockTxnAPI.create).toHaveBeenCalledWith(
        expect.objectContaining({
          TXN_Type: 'ADJUST',
          Part_Code: 'SP-001',
          Qty_Before: 10,
          Qty_Change: 5,
          Qty_After: 15,
          Reference_Type: 'MANUAL',
        })
      )
    })
  })

  it('places the 4 utility buttons (ค้นหาด้วยรูป, อัปเดต Sheet, พิมพ์รายงาน A4, จัดการหมวดหมู่) in a single-row slide strip directly under sub-menu and above stats', async () => {
    render(<SpareParts />)
    const statsLabel = (await screen.findAllByText('รายการอะไหล่ทั้งหมด'))[0]

    const actionRow = screen.getByTestId('spare-action-buttons-row')
    expect(actionRow).toBeInTheDocument()
    expect(actionRow.className).toContain('flex-nowrap')
    expect(actionRow.className).toContain('overflow-x-auto')
    expect(actionRow.className).toContain('no-scrollbar')

    // All 4 utility buttons exist inside the single-row strip
    expect(within(actionRow).getByRole('button', { name: /ค้นหาอะไหล่ด้วยภาพถ่าย/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /อัปเดต Sheet/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /พิมพ์รายงาน A4/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /จัดการหมวดหมู่/i })).toBeInTheDocument()

    // Action row must appear BEFORE KPI stats in DOM order (directly under sub-menu tabs)
    const position = actionRow.compareDocumentPosition(statsLabel)
    expect(Boolean(position & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
  })

  it('places the 4 workflow action buttons (เบิกอะไหล่, คืนอะไหล่, สั่งซื้อ, เช็คสต๊อก) in row 2 slide strip directly under row 1 and above stats', async () => {
    render(<SpareParts />)
    const statsLabel = (await screen.findAllByText('รายการอะไหล่ทั้งหมด'))[0]

    const actionRow = screen.getByTestId('spare-action-buttons-row')
    const quickActionRow = screen.getByTestId('spare-quick-action-bar-row')
    expect(quickActionRow).toBeInTheDocument()
    expect(quickActionRow.className).toContain('flex-nowrap')
    expect(quickActionRow.className).toContain('overflow-x-auto')
    expect(quickActionRow.className).toContain('no-scrollbar')

    // All 4 workflow action buttons exist inside the single-row slide strip
    expect(within(quickActionRow).getByRole('button', { name: 'เบิกอะไหล่' })).toBeInTheDocument()
    expect(within(quickActionRow).getByRole('button', { name: 'คืนอะไหล่' })).toBeInTheDocument()
    expect(within(quickActionRow).getByRole('button', { name: /สั่งซื้อ/ })).toBeInTheDocument()
    expect(within(quickActionRow).getByRole('button', { name: 'เช็คสต๊อกสิ้นเดือน' })).toBeInTheDocument()

    // Row 1 precedes Row 2 in DOM order
    const rowPosition = actionRow.compareDocumentPosition(quickActionRow)
    expect(Boolean(rowPosition & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)

    // Row 2 precedes KPI stats in DOM order
    const statsPosition = quickActionRow.compareDocumentPosition(statsLabel)
    expect(Boolean(statsPosition & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
  })
})
