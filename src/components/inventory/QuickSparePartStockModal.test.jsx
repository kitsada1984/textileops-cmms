import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import QuickSparePartStockModal from './QuickSparePartStockModal'
import { SparePartAPI, StockTxnAPI } from '../../api/entities'

vi.mock('../../api/entities', () => ({
  SparePartAPI: {
    update: vi.fn().mockResolvedValue({ id: 'sp-1', Stock_Qty: 3 }),
    updateStockCas: vi.fn(),
    get: vi.fn(),
  },
  StockTxnAPI: {
    create: vi.fn().mockResolvedValue({ id: 'txn-1', TXN_Type: 'ADJUST' }),
  },
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { name: 'Kitsada Auditor', username: 'kitsada' },
  }),
}))

const mockToast = {
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
}
vi.mock('../ui/Toast', () => ({
  useToast: () => mockToast,
}))

describe('QuickSparePartStockModal', () => {
  const currentPart = {
    id: 'sp-1',
    Part_Code: 'SP-201',
    Part_Name_EN: 'Oil Filter OF-01',
    Stock_Qty: 5,
    Min_Qty: 4,
    Unit: 'ลูก',
    Unit_Price: 320,
    Location_Store: 'คลังหลัก A',
    Category: 'ฟิลเตอร์',
    Compatible_Machines: ['LA341M', 'DG-343W'],
  }

  const allParts = [
    currentPart,
    {
      id: 'sp-2',
      Part_Code: 'SP-201',
      Part_Name_EN: 'Oil Filter OF-01',
      Stock_Qty: 8,
      Min_Qty: 4,
      Unit: 'ลูก',
      Location_Store: 'คลังย่อยช่าง',
    },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    SparePartAPI.get.mockResolvedValue(currentPart)
    SparePartAPI.updateStockCas.mockImplementation(async ({ id, expectedStock, nextStock, status, part }) => ({
      data: { ...(part || {}), id, Stock_Qty: nextStock, Status: status },
      previousPart: { ...(part || {}), id, Stock_Qty: expectedStock },
      expectedStock,
      nextStock,
      retried: false,
    }))
  })

  it('renders multi-warehouse stock calculation and health gauge', () => {
    render(
      <QuickSparePartStockModal
        open={true}
        onClose={vi.fn()}
        part={currentPart}
        allPartsData={allParts}
      />
    )

    expect(screen.getByText('เช็คสต็อกและตรวจนับจริง (Stock Audit)')).toBeInTheDocument()
    expect(screen.getByText('SP-201')).toBeInTheDocument()
    expect(screen.getByText('Oil Filter OF-01')).toBeInTheDocument()
    // Total across both warehouses (5 + 8 = 13)
    expect(screen.getByText('13')).toBeInTheDocument()
    // Warehouse breakdown
    expect(screen.getAllByText('คลังหลัก A').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('คลังย่อยช่าง')).toBeInTheDocument()
  })

  it('navigates to Issue, Return, and Reorder actions from shortcuts', () => {
    const onIssue = vi.fn()
    const onReturn = vi.fn()
    const onReorder = vi.fn()
    const onClose = vi.fn()

    render(
      <QuickSparePartStockModal
        open={true}
        onClose={onClose}
        part={currentPart}
        allPartsData={allParts}
        onNavigateIssue={onIssue}
        onNavigateReturn={onReturn}
        onNavigateReorder={onReorder}
      />
    )

    const issueBtn = screen.getByRole('button', { name: /⚡ เบิก/ })
    fireEvent.click(issueBtn)
    expect(onIssue).toHaveBeenCalledWith(currentPart)
    expect(onClose).toHaveBeenCalled()

    const returnBtn = screen.getByRole('button', { name: /↩️ คืน/ })
    fireEvent.click(returnBtn)
    expect(onReturn).toHaveBeenCalledWith(currentPart)

    const reorderBtn = screen.getByRole('button', { name: /🛒 ขอซื้อ/ })
    fireEvent.click(reorderBtn)
    expect(onReorder).toHaveBeenCalledWith(currentPart)
  })

  it('handles matched physical count without stock adjustment (confirming accuracy)', async () => {
    const onClose = vi.fn()
    render(
      <QuickSparePartStockModal
        open={true}
        onClose={onClose}
        part={currentPart}
        allPartsData={allParts}
      />
    )

    // Initial counted stock equals 5
    expect(screen.getByText(/ยอดตรวจนับตรงกับระบบ \(5 ลูก\) — สต็อกถูกต้อง/)).toBeInTheDocument()

    const confirmBtn = screen.getByRole('button', { name: /ยืนยันยอดสต็อกถูกต้อง/ })
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(mockToast.info).toHaveBeenCalledWith(
        'ยอดสต็อกถูกต้อง',
        expect.stringContaining('SP-201 ยอดในระบบตรงกับสต็อกจริง (5 ลูก)')
      )
    })
    expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('re-reads live stock before closing a stale "matches system" audit', async () => {
    SparePartAPI.get.mockResolvedValueOnce({ ...currentPart, Stock_Qty: 3 })
    const onClose = vi.fn()
    const onSuccess = vi.fn()

    render(
      <QuickSparePartStockModal
        open={true}
        onClose={onClose}
        part={currentPart}
        allPartsData={allParts}
        onSuccess={onSuccess}
      />
    )

    // Stale prop says 5 = counted, but the live row is 3. The submit must
    // re-read before deciding there is nothing to adjust.
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันยอดสต็อกถูกต้อง/ }))

    await waitFor(() => {
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(expect.objectContaining({
        id: 'sp-1',
        expectedStock: 3,
        nextStock: 5,
      }))
      expect(StockTxnAPI.create).toHaveBeenCalledWith(expect.objectContaining({
        TXN_Type: 'ADJUST',
        Qty_Before: 3,
        Qty_Change: 2,
        Qty_After: 5,
      }))
      expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({
        partId: 'sp-1',
        nextStock: 5,
      }))
      expect(onClose).toHaveBeenCalled()
    })
  })

  it('A-3: follows live part stock updates while the user has not edited the count', async () => {
    const onClose = vi.fn()
    const { rerender } = render(
      <QuickSparePartStockModal
        open={true}
        onClose={onClose}
        part={currentPart}
        allPartsData={allParts}
      />
    )
    const countInput = screen.getByLabelText('ยอดตรวจนับได้จริง')
    expect(countInput).toHaveValue(5)

    const updatedPart = { ...currentPart, Stock_Qty: 8 }
    SparePartAPI.get.mockResolvedValue(updatedPart)
    rerender(
      <QuickSparePartStockModal
        open={true}
        onClose={onClose}
        part={updatedPart}
        allPartsData={allParts}
      />
    )

    await waitFor(() => expect(countInput).toHaveValue(8))
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันยอดสต็อกถูกต้อง/ }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
  })

  it('submits physical stock adjustment when deficit (countedStock < currentStock)', async () => {
    const onClose = vi.fn()
    const onSuccess = vi.fn()

    render(
      <QuickSparePartStockModal
        open={true}
        onClose={onClose}
        part={currentPart}
        allPartsData={allParts}
        onSuccess={onSuccess}
      />
    )

    // Change count to 3 (deficit of -2)
    const countInput = screen.getByLabelText('ยอดตรวจนับได้จริง')
    fireEvent.change(countInput, { target: { value: '3' } })

    // Verify discrepancy alert
    expect(screen.getByText(/ยอดตรวจนับขาดไป 2 ลูก \(-2\)/)).toBeInTheDocument()

    // Select reason preset
    const presetBtn = screen.getByRole('button', { name: 'ปรับยอดสูญหาย/หาไม่พบ' })
    fireEvent.click(presetBtn)

    // Click submit adjust button
    const submitBtn = screen.getByRole('button', { name: /บันทึกปรับยอดตามสต็อกจริง \(-2 ลูก\)/ })
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(expect.objectContaining({
        id: 'sp-1',
        expectedStock: 5,
        nextStock: 3,
        status: 'LOW_STOCK', // 3 <= minStock (4)
      }))

      expect(StockTxnAPI.create).toHaveBeenCalledWith(expect.objectContaining({
        TXN_Type: 'ADJUST',
        Reference: 'เช็คสต๊อก',
        Reference_Type: 'AUDIT',
        Part_Code: 'SP-201',
        Qty_Before: 5,
        Qty_Change: -2,
        Qty_After: 3,
        Performed_By: 'Kitsada Auditor',
        Note: expect.stringContaining('ปรับยอดสูญหาย/หาไม่พบ'),
      }))

      expect(mockToast.success).toHaveBeenCalledWith(
        'ปรับยอดสต็อกสำเร็จ',
        expect.stringContaining('อัปเดต SP-201 เป็น 3 ลูก (บันทึก: เช็คสต๊อก -2)')
      )
      expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({
        partId: 'sp-1',
        nextStock: 3,
      }))
      expect(onClose).toHaveBeenCalled()
    })
  })

  it('submits physical stock adjustment when surplus (countedStock > currentStock)', async () => {
    const onClose = vi.fn()
    const onSuccess = vi.fn()

    render(
      <QuickSparePartStockModal
        open={true}
        onClose={onClose}
        part={currentPart}
        allPartsData={allParts}
        onSuccess={onSuccess}
      />
    )

    // Change count to 8 (surplus of +3)
    const countInput = screen.getByLabelText('ยอดตรวจนับได้จริง')
    fireEvent.change(countInput, { target: { value: '8' } })

    // Verify discrepancy alert
    expect(screen.getByText(/ยอดตรวจนับเกินมา 3 ลูก \(\+3\)/)).toBeInTheDocument()

    // Click submit adjust button
    const submitBtn = screen.getByRole('button', { name: /บันทึกปรับยอดตามสต็อกจริง \(\+3 ลูก\)/ })
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(expect.objectContaining({
        id: 'sp-1',
        expectedStock: 5,
        nextStock: 8,
        status: 'IN_STOCK', // 8 > minStock (4)
      }))

      expect(StockTxnAPI.create).toHaveBeenCalledWith(expect.objectContaining({
        TXN_Type: 'ADJUST',
        Reference: 'เช็คสต๊อก',
        Reference_Type: 'AUDIT',
        Qty_Before: 5,
        Qty_Change: 3,
        Qty_After: 8,
      }))

      expect(mockToast.success).toHaveBeenCalledWith(
        'ปรับยอดสต็อกสำเร็จ',
        expect.stringContaining('อัปเดต SP-201 เป็น 8 ลูก (บันทึก: เช็คสต๊อก +3)')
      )
      expect(onSuccess).toHaveBeenCalled()
      expect(onClose).toHaveBeenCalled()
    })
  })
})
