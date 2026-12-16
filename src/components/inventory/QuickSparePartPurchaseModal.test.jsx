import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import QuickSparePartPurchaseModal, { persistQuickPurchaseOrder } from './QuickSparePartPurchaseModal'
import { PurchaseOrderAPI, SparePartAPI, StockTxnAPI } from '../../api/entities'
import { getPOAppliedItems } from '../../features/purchasing/purchaseOrderUtils.jsx'

const { mockToast, mockAuth } = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
  mockAuth: { user: { name: 'Kitsada Buyer' } },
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
      delete: vi.fn().mockResolvedValue({ ok: true }),
    },
    StockTxnAPI: {
      create: vi.fn().mockResolvedValue({ id: 'txn-new' }),
      delete: vi.fn().mockResolvedValue({ ok: true }),
    },
  }
})

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockAuth,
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
    mockAuth.user = { name: 'Kitsada Buyer' }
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

  it('stores composite Part_Code::Location_Store key in InventoryAppliedItems when warehouse is specified', async () => {
    const partInWarehouse = {
      id: 'sp-loc-1',
      Part_Code: 'SP-001',
      Part_Name_EN: 'Bearing 6204',
      Unit: 'ตลับ',
      Location_Store: 'GMK3',
      Stock_Qty: 2,
      Min_Qty: 1,
    }
    SparePartAPI.list.mockResolvedValueOnce([partInWarehouse])
    SparePartAPI.get.mockResolvedValueOnce(partInWarehouse)

    await persistQuickPurchaseOrder({
      formState: {
        poNumber: 'PO-LOC-1',
        partCode: 'SP-001',
        partName: 'Bearing 6204',
        category: 'ลูกปืน',
        unit: 'ตลับ',
        locationStore: 'GMK3',
        qty: 3,
        unitPrice: 120,
        supplier: 'SKF',
        status: 'RECEIVED',
        note: '',
      },
      existingParts: [partInWarehouse],
      totalAmount: 360,
      performedBy: 'Kitsada Buyer',
    })

    const payload = PurchaseOrderAPI.create.mock.calls.at(-1)[0]
    expect(payload.Status).toBe('RECEIVED')
    expect(getPOAppliedItems({ Note: payload.Note })).toEqual({ 'SP-001::GMK3': 3 })
  })

  it('rolls back auto-created part, stock update, and StockTxn if PurchaseOrderAPI.create rejects', async () => {
    const newPart = {
      id: 'sp-002',
      Part_Code: 'SP-002',
      Part_Name_EN: 'Rollback Sensor',
      Unit: 'ตัว',
      Location_Store: 'Store',
      Stock_Qty: 0,
      Min_Qty: 0,
    }
    SparePartAPI.create.mockResolvedValueOnce(newPart)
    SparePartAPI.get.mockResolvedValueOnce(newPart)
    PurchaseOrderAPI.create.mockRejectedValueOnce(new Error('PO create timeout'))

    render(
      <QuickSparePartPurchaseModal
        open={true}
        onClose={vi.fn()}
        existingParts={existingParts}
        onSuccess={vi.fn()}
      />
    )

    fireEvent.change(screen.getByPlaceholderText(/พิมพ์ชื่ออะไหล่/), { target: { value: 'Rollback Sensor' } })
    fireEvent.click(screen.getByText(/ซื้อแล้วรับเข้าสต๊อกทันที/))
    fireEvent.click(screen.getByRole('button', { name: /บันทึกสั่งซื้อ & รับเข้าสต๊อก/ }))

    await waitFor(() => {
      expect(StockTxnAPI.delete).toHaveBeenCalledWith('txn-new')
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-002',
        expect.objectContaining({ Stock_Qty: 0 })
      )
      expect(SparePartAPI.delete).toHaveBeenCalledWith('sp-002')
      expect(mockToast.error).toHaveBeenCalledWith('เปิดใบสั่งซื้อไม่สำเร็จ', expect.stringContaining('PO create timeout'))
    })
  })

  it('OLD-1: blocks PO creation when user lacks purchasing add permission', async () => {
    mockAuth.user = {
      name: 'Parts Only',
      role: 'user',
      permissions: { spareparts: ['view', 'add'], purchasing: ['view'] },
    }
    render(
      <QuickSparePartPurchaseModal
        open={true}
        onClose={vi.fn()}
        initialPart={existingParts[0]}
        existingParts={existingParts}
        onSuccess={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /ยืนยันเปิดใบสั่งซื้อ/ }))

    expect(PurchaseOrderAPI.create).not.toHaveBeenCalled()
    expect(mockToast.warning).toHaveBeenCalled()
  })

  it('A-10: aborts instead of creating a RECEIVED PO when immediate stock receipt target is missing', async () => {
    SparePartAPI.get.mockResolvedValueOnce(null)
    await expect(persistQuickPurchaseOrder({
      formState: {
        poNumber: 'PO-MISS-1',
        partCode: 'SP-001',
        partName: 'Bearing 6204',
        category: 'ลูกปืน',
        unit: 'ตลับ',
        locationStore: 'Store',
        qty: 2,
        unitPrice: 120,
        supplier: 'SKF',
        status: 'RECEIVED',
        note: '',
      },
      existingParts,
      totalAmount: 240,
      performedBy: 'Kitsada Buyer',
    })).rejects.toThrow()
    expect(PurchaseOrderAPI.create).not.toHaveBeenCalled()
  })
})
