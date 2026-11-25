import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import QuickSparePartPurchaseModal from './QuickSparePartPurchaseModal'
import { PurchaseOrderAPI, SparePartAPI, StockTxnAPI } from '../../api/entities'

const { mockToast } = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    PurchaseOrderAPI: {
      create: vi.fn().mockImplementation((payload) => Promise.resolve({ id: 'po-new', ...payload })),
    },
    SparePartAPI: {
      list: vi.fn(),
      get: vi.fn(),
      create: vi.fn().mockImplementation((payload) => Promise.resolve({ id: 'sp-created', ...payload })),
      update: vi.fn().mockImplementation((id, payload) => Promise.resolve({ id, ...payload })),
    },
    StockTxnAPI: {
      create: vi.fn().mockResolvedValue({ id: 'txn-new' }),
    },
  }
})

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Kitsada Buyer' } }),
}))

vi.mock('../ui/Toast', () => ({
  useToast: () => mockToast,
}))

describe('QuickSparePartPurchaseModal', () => {
  const existingParts = [
    {
      id: 'sp-1',
      Part_Code: 'SP-001',
      Part_Name_EN: 'Bearing 6204',
      Category: 'ลูกปืน',
      Unit: 'ตลับ',
      Location_Store: 'Store',
      Stock_Qty: 1,
      Min_Qty: 3,
      Unit_Price: 120,
      Supplier: 'SKF',
    },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    SparePartAPI.list.mockResolvedValue(existingParts)
    SparePartAPI.get.mockResolvedValue(existingParts[0])
  })

  it('pre-fills existing part recommended order qty and creates PO right on the SpareParts screen', async () => {
    const onSuccess = vi.fn()
    render(
      <QuickSparePartPurchaseModal
        open={true}
        onClose={vi.fn()}
        initialPart={existingParts[0]}
        existingParts={existingParts}
        onSuccess={onSuccess}
      />
    )

    // Recommended qty: (3 * 2) - 1 = 5
    expect(screen.getByDisplayValue('5')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันเปิดใบสั่งซื้อ/ }))

    await waitFor(() => {
      expect(SparePartAPI.create).not.toHaveBeenCalled()
      expect(PurchaseOrderAPI.create).toHaveBeenCalledWith(
        expect.objectContaining({
          Status: 'ORDERED',
          Qty: 5,
        })
      )
      expect(onSuccess).toHaveBeenCalled()
    })
  })

  it('auto-creates a brand-new spare part and receives into stock immediately when requested', async () => {
    SparePartAPI.create.mockResolvedValueOnce({
      id: 'sp-002',
      Part_Code: 'SP-002',
      Part_Name_EN: 'Servo Sensor V2',
      Unit: 'ตัว',
      Location_Store: 'GMK3',
      Stock_Qty: 0,
      Min_Qty: 0,
    })
    SparePartAPI.get.mockResolvedValueOnce({
      id: 'sp-002',
      Part_Code: 'SP-002',
      Part_Name_EN: 'Servo Sensor V2',
      Unit: 'ตัว',
      Location_Store: 'GMK3',
      Stock_Qty: 0,
      Min_Qty: 0,
    })

    render(
      <QuickSparePartPurchaseModal
        open={true}
        onClose={vi.fn()}
        existingParts={existingParts}
        onSuccess={vi.fn()}
      />
    )

    const nameInput = screen.getByPlaceholderText(/พิมพ์ชื่ออะไหล่/)
    fireEvent.change(nameInput, { target: { value: 'Servo Sensor V2' } })

    expect(screen.getByText(/ระบบจะสร้างอะไหล่รหัส SP-002/)).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('ชิ้น, ตัว'), { target: { value: 'ตัว' } })
    fireEvent.click(screen.getByText(/ซื้อแล้วรับเข้าสต๊อกทันที/))
    fireEvent.click(screen.getByRole('button', { name: /บันทึกสั่งซื้อ & รับเข้าสต๊อก/ }))

    await waitFor(() => {
      expect(SparePartAPI.create).toHaveBeenCalledWith(
        expect.objectContaining({
          Part_Code: 'SP-002',
          Part_Name_EN: 'Servo Sensor V2',
          Unit: 'ตัว',
          Stock_Qty: 0,
        })
      )
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-002',
        expect.objectContaining({
          Stock_Qty: 1,
          Status: 'IN_STOCK',
        })
      )
      expect(StockTxnAPI.create).toHaveBeenCalledWith(
        expect.objectContaining({
          TXN_Type: 'RECEIVE',
          Part_Code: 'SP-002',
          Qty_Change: 1,
          Qty_After: 1,
        })
      )
      expect(PurchaseOrderAPI.create).toHaveBeenCalledWith(
        expect.objectContaining({
          Status: 'RECEIVED',
        })
      )
    })
  })
})
