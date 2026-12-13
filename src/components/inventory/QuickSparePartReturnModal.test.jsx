import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import QuickSparePartReturnModal from './QuickSparePartReturnModal'
import { SparePartAPI, StockTxnAPI, MachineAPI } from '../../api/entities'

vi.mock('../../api/entities', () => ({
  MachineAPI: {
    list: vi.fn().mockResolvedValue([{ MC: 'LA341M' }, { MC: 'GK1' }]),
  },
  SparePartAPI: {
    update: vi.fn().mockResolvedValue({ id: 'sp-1', Stock_Qty: 12 }),
    updateStockCas: vi.fn(),
    get: vi.fn(),
  },
  StockTxnAPI: {
    create: vi.fn().mockResolvedValue({ id: 'txn-1', TXN_Type: 'RETURN' }),
  },
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { name: 'Kitsada Tech', username: 'kitsada' },
  }),
}))

const mockToast = {
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}
vi.mock('../ui/Toast', () => ({
  useToast: () => mockToast,
}))

describe('QuickSparePartReturnModal', () => {
  const samplePart = {
    id: 'sp-1',
    Part_Code: 'SP-101',
    Part_Name_EN: 'Sinkers S-01',
    Part_Name_TH: 'ซิงเกอร์ S-01',
    Stock_Qty: 10,
    Min_Qty: 5,
    Unit: 'ตัว',
    Unit_Price: 250,
    Location_Store: 'คลังอะไหล่ชั้น 1',
    Category: 'อะไหล่ถัก',
    Compatible_Machines: ['LA341M'],
  }

  beforeEach(() => {
    vi.clearAllMocks()
    SparePartAPI.get.mockResolvedValue({ ...samplePart })
    SparePartAPI.updateStockCas.mockImplementation(async ({ id, expectedStock, nextStock, status, part }) => ({
      data: { ...(part || {}), id, Stock_Qty: nextStock, Status: status },
      previousPart: { ...(part || {}), id, Stock_Qty: expectedStock },
      expectedStock,
      nextStock,
      retried: false,
    }))
  })

  it('renders return modal with part details and projected stock correctly', () => {
    render(
      <QuickSparePartReturnModal
        open={true}
        onClose={vi.fn()}
        part={samplePart}
        onSuccess={vi.fn()}
      />
    )

    expect(screen.getByText('คืนอะไหล่เข้าสต็อก (Quick Return)')).toBeInTheDocument()
    expect(screen.getByText('SP-101')).toBeInTheDocument()
    expect(screen.getByText('Sinkers S-01')).toBeInTheDocument()
    // Default return qty is 1, so projection shows +1 ➔ 11 ตัว
    expect(screen.getByText(/\+1 ➔ 11 ตัว/)).toBeInTheDocument()
  })

  it('updates return quantity using preset buttons', () => {
    render(
      <QuickSparePartReturnModal
        open={true}
        onClose={vi.fn()}
        part={samplePart}
        onSuccess={vi.fn()}
      />
    )

    const plus5Btn = screen.getByRole('button', { name: '+5' })
    fireEvent.click(plus5Btn)

    expect(screen.getByText(/\+5 ➔ 15 ตัว/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /ยืนยันคืนเข้าสต็อก \(\+5\)/ })).toBeInTheDocument()
  })

  it('submits return transaction and updates spare part stock', async () => {
    const onSuccessMock = vi.fn()
    const onCloseMock = vi.fn()

    render(
      <QuickSparePartReturnModal
        open={true}
        onClose={onCloseMock}
        part={samplePart}
        onSuccess={onSuccessMock}
      />
    )

    // Select preset +2
    const plus2Btn = screen.getByRole('button', { name: '+2' })
    fireEvent.click(plus2Btn)

    // Submit form
    const submitBtn = screen.getByRole('button', { name: /ยืนยันคืนเข้าสต็อก/ })
    fireEvent.click(submitBtn)

    await waitFor(() => {
      // Atomic CAS computes 10 + 2 = 12 from the live stock snapshot
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(expect.objectContaining({
        id: 'sp-1',
        expectedStock: 10,
        nextStock: 12,
      }))

      // Check StockTxnAPI.create called with TXN_Type: 'RETURN'
      expect(StockTxnAPI.create).toHaveBeenCalledWith(expect.objectContaining({
        TXN_Type: 'RETURN',
        Part_Code: 'SP-101',
        Qty_Before: 10,
        Qty_Change: 2,
        Qty_After: 12,
        Performed_By: 'Kitsada Tech',
      }))

      expect(mockToast.success).toHaveBeenCalledWith(
        'คืนอะไหล่สำเร็จ',
        expect.stringContaining('SP-101')
      )
      expect(onSuccessMock).toHaveBeenCalled()
      expect(onCloseMock).toHaveBeenCalled()
    })
  })

  it('rolls back SparePartAPI stock update when StockTxnAPI.create fails', async () => {
    SparePartAPI.get = vi.fn()
      .mockResolvedValueOnce({ ...samplePart, Stock_Qty: 10 })
      .mockResolvedValue({ ...samplePart, Stock_Qty: 12 })
    StockTxnAPI.create.mockRejectedValueOnce(new Error('TXN create failed'))

    render(
      <QuickSparePartReturnModal
        open={true}
        onClose={vi.fn()}
        part={samplePart}
        onSuccess={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '+2' }))
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันคืนเข้าสต็อก/ }))

    await waitFor(() => {
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'sp-1', expectedStock: 10, nextStock: 12 })
      )
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'sp-1', expectedStock: 12, nextStock: 10 })
      )
      expect(SparePartAPI.update).not.toHaveBeenCalled()
    })
  })

  it('populates machine selector from D1 machines rows using Mc column', async () => {
    MachineAPI.list.mockResolvedValue([{ id: 'm-d1', Mc: 'D1-RET-77' }])
    render(
      <QuickSparePartReturnModal
        open={true}
        onClose={vi.fn()}
        part={{ ...samplePart, Compatible_Machines: [] }}
        onSuccess={vi.fn()}
      />
    )
    await waitFor(() => {
      expect(document.querySelector('option[value="D1-RET-77"]')).not.toBeNull()
    })
  })
})
