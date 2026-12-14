import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Purchasing from './Purchasing'
import { PurchaseOrderAPI, SparePartAPI, StockTxnAPI } from '../../api/entities'

// Regression: a second tab/device must not apply stock for a PO whose receive
// claim is held by another tab. The claim is always released in `finally`.

const { seedOrders, mockState, mockToast } = vi.hoisted(() => ({
  seedOrders: [
    {
      id: 'po-claim',
      PO_Number: 'PO-2026-CLAIM',
      Part_Code: 'SP-001',
      Part_Name_EN: 'Bearing 6204',
      Qty: 4,
      Status: 'ORDERED',
      Location_Store: 'Store',
      Total_Amount: 400,
    },
  ],
  mockState: {
    orders: null,
    parts: [
      {
        id: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Stock_Qty: 10,
        Min_Qty: 2,
      },
    ],
    save: vi.fn().mockResolvedValue({}),
    remove: vi.fn().mockResolvedValue({}),
    load: vi.fn().mockResolvedValue([]),
    claimReceive: vi.fn(),
    releaseReceive: vi.fn(),
  },
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    PurchaseOrderAPI: {
      ...(actual.PurchaseOrderAPI || {}),
      get: vi.fn().mockImplementation((id) =>
        (mockState.orders ?? seedOrders).find((o) => (o.id || o._id) === id) || null
      ),
      claimReceive: (...args) => mockState.claimReceive(...args),
      releaseReceive: (...args) => mockState.releaseReceive(...args),
    },
    SparePartAPI: {
      list: vi.fn().mockImplementation(() => Promise.resolve(mockState.parts)),
      get: vi.fn().mockImplementation((id) => Promise.resolve(mockState.parts.find((p) => (p.id || p._id) === id) || null)),
      update: vi.fn().mockImplementation((id, payload) => {
        mockState.parts = mockState.parts.map((p) => ((p.id || p._id) === id ? { ...p, ...payload } : p))
        return Promise.resolve({ id, ...payload })
      }),
      create: vi.fn().mockImplementation((payload) => Promise.resolve({ id: 'sp-new', ...payload })),
    },
    StockTxnAPI: {
      create: vi.fn().mockResolvedValue({ id: 'txn-1' }),
    },
  }
})

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', full_name: 'Test Admin' }, refreshUser: vi.fn() }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: (apiClient) => {
    if (apiClient === SparePartAPI) {
      return {
        data: mockState.parts,
        loading: false,
        load: vi.fn().mockResolvedValue(mockState.parts),
        save: vi.fn(),
        remove: vi.fn(),
      }
    }
    return {
      data: mockState.orders ?? seedOrders,
      loading: false,
      load: mockState.load,
      save: mockState.save,
      remove: mockState.remove,
    }
  },
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

async function openQuickReceiveOnly() {
  render(
    <MemoryRouter>
      <Purchasing />
    </MemoryRouter>
  )
  fireEvent.click(await screen.findByTitle('รับของเข้าสต็อก (ใส่วันที่รับวันนี้อัตโนมัติ)'))
}

async function openQuickReceiveAndConfirm() {
  render(
    <MemoryRouter>
      <Purchasing />
    </MemoryRouter>
  )
  const quickReceiveBtn = await screen.findByTitle('รับของเข้าสต็อก (ใส่วันที่รับวันนี้อัตโนมัติ)')
  fireEvent.click(quickReceiveBtn)
  const confirmBtn = await screen.findByRole('button', { name: /ยืนยันรับของ/ })
  fireEvent.click(confirmBtn)
}

describe('PO receive claim lock', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    SparePartAPI.update.mockImplementation((id, payload) => {
      mockState.parts = mockState.parts.map((p) => ((p.id || p._id) === id ? { ...p, ...payload } : p))
      return Promise.resolve({ id, ...payload })
    })
    SparePartAPI.updateStockCas = undefined
    mockState.orders = null
    mockState.parts = [
      {
        id: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Stock_Qty: 10,
        Min_Qty: 2,
      },
    ]
    mockState.claimReceive.mockResolvedValue({ claimed: true, supported: true })
    mockState.releaseReceive.mockResolvedValue({ released: true, supported: true })
    window.print = vi.fn()
    window.confirm = vi.fn().mockReturnValue(true)
  })

  it('aborts without touching stock when another tab holds the claim', async () => {
    const conflict = Object.assign(new Error('PO is being received by another user'), {
      status: 409,
      claimConflict: true,
    })
    mockState.claimReceive.mockRejectedValueOnce(conflict)

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith(
        'ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น',
        expect.stringContaining('5 นาที')
      )
    })
    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(SparePartAPI.create).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    expect(mockState.save).not.toHaveBeenCalled()
    expect(mockState.releaseReceive).not.toHaveBeenCalled()
  })

  it('claims before applying stock and releases after a successful receive', async () => {
    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-1',
        expect.objectContaining({ Stock_Qty: 14 })
      )
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po-claim', Status: 'RECEIVED' })
      )
      expect(mockState.releaseReceive).toHaveBeenCalledWith('po-claim')
    })

    const claimOrder = mockState.claimReceive.mock.invocationCallOrder[0]
    const updateOrder = SparePartAPI.update.mock.invocationCallOrder[0]
    expect(claimOrder).toBeLessThan(updateOrder)
  })

  it('releases the claim even when applying stock fails', async () => {
    SparePartAPI.update.mockRejectedValueOnce(new Error('stock write failed'))

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
      expect(mockState.releaseReceive).toHaveBeenCalledWith('po-claim')
    })
  })

  it('claims before the edit-modal save applies stock and releases afterwards', async () => {
    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไขใบสั่งซื้อ'))[0])
    const qtyInput = (await screen.findAllByDisplayValue('4'))[0]
    fireEvent.change(qtyInput, { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(mockState.claimReceive).toHaveBeenCalledWith('po-claim')
      expect(mockState.releaseReceive).toHaveBeenCalledWith('po-claim')
    })
    // The claim must be held before the live row is read, otherwise a second
    // device can slip a write between the read and the save.
    const claimOrder = mockState.claimReceive.mock.invocationCallOrder[0]
    const getOrder = PurchaseOrderAPI.get.mock.invocationCallOrder[0]
    expect(claimOrder).toBeLessThan(getOrder)
  })

  it('lets a metadata-only edit proceed when a stale claim is held', async () => {
    mockState.orders = [{ ...seedOrders[0], updated_at: 'V1' }]
    mockState.claimReceive.mockRejectedValueOnce(
      Object.assign(new Error('ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น'), { status: 409, claimConflict: true })
    )

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไขใบสั่งซื้อ'))[0])
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      // Same status and lines: no stock is applied, so the CAS save is safe.
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po-claim' }),
        { expectedUpdatedAt: 'V1' }
      )
    })
  })

  it('does not treat a legacy RECEIVED row without applied meta as a neutral edit', async () => {
    mockState.orders = [{
      ...seedOrders[0],
      Status: 'RECEIVED',
      updated_at: 'V1',
      Note: '',
    }]
    mockState.claimReceive.mockRejectedValueOnce(
      Object.assign(new Error('ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น'), { status: 409, claimConflict: true })
    )

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไขใบสั่งซื้อ'))[0])
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        'เกิดข้อผิดพลาด',
        expect.stringContaining('กำลังถูกบันทึกโดยผู้ใช้อื่น')
      )
    })
    expect(mockState.save).not.toHaveBeenCalled()
  })

  it('does not treat a warehouse change on a received line as a neutral edit', async () => {
    mockState.orders = [{
      ...seedOrders[0],
      Status: 'ORDERED',
      updated_at: 'V1',
      Note: 'InventoryAppliedQty: 4\nInventoryAppliedPartCode: SP-001\nInventoryAppliedItems: {"SP-001::Store":4}',
    }]
    mockState.claimReceive.mockRejectedValueOnce(
      Object.assign(new Error('ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น'), { status: 409, claimConflict: true })
    )

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไขใบสั่งซื้อ'))[0])
    const locationInput = (await screen.findAllByLabelText('คลังปลายทาง'))[0]
    fireEvent.change(locationInput, { target: { value: 'GMK1' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        'เกิดข้อผิดพลาด',
        expect.stringContaining('กำลังถูกบันทึกโดยผู้ใช้อื่น')
      )
    })
    expect(mockState.save).not.toHaveBeenCalled()
  })

  it('uses the claim-conflict read as the save base instead of reading twice', async () => {
    mockState.orders = [{ ...seedOrders[0], updated_at: 'V1' }]
    mockState.claimReceive.mockRejectedValueOnce(
      Object.assign(new Error('ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น'), { status: 409, claimConflict: true })
    )
    PurchaseOrderAPI.get.mockClear()

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไขใบสั่งซื้อ'))[0])
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po-claim' }),
        { expectedUpdatedAt: 'V1' }
      )
    })
    expect(PurchaseOrderAPI.get).toHaveBeenCalledTimes(1)
  })

  it('still blocks a stock-changing edit when the claim is held', async () => {
    mockState.orders = [{ ...seedOrders[0], updated_at: 'V1' }]
    mockState.claimReceive.mockRejectedValueOnce(
      Object.assign(new Error('ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น'), { status: 409, claimConflict: true })
    )

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไขใบสั่งซื้อ'))[0])
    const qtyInput = (await screen.findAllByDisplayValue('4'))[0]
    fireEvent.change(qtyInput, { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        'เกิดข้อผิดพลาด',
        expect.stringContaining('กำลังถูกบันทึกโดยผู้ใช้อื่น')
      )
    })
    expect(mockState.save).not.toHaveBeenCalled()
  })

  it('CASes the quick-receive PO save against the post-claim version', async () => {
    mockState.orders = [{ ...seedOrders[0], updated_at: 'V1' }]
    // The live read after the claim carries a newer version than the dialog
    // snapshot; the save must CAS on the live one.
    PurchaseOrderAPI.get.mockResolvedValueOnce({ ...seedOrders[0], updated_at: 'V2' })

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po-claim', Status: 'RECEIVED' }),
        { expectedUpdatedAt: 'V2' }
      )
    })
  })

  it('cancels the receive and warns when the PO changed after the claim', async () => {
    mockState.orders = [{ ...seedOrders[0], updated_at: 'V1' }]
    mockState.save.mockRejectedValueOnce(
      Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'RECORD_CONFLICT' })
    )

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith(
        'ใบสั่งซื้อถูกแก้ไขระหว่างรับสินค้า',
        expect.stringContaining('ถูกคืนกลับ')
      )
    })
    // The +4 applied before the conflicting save must be undone.
    expect(mockState.parts[0].Stock_Qty).toBe(10)
  })

  it('cancel claims before reading and CASes the post-claim version', async () => {
    mockState.orders = [{ ...seedOrders[0], updated_at: 'V1' }]
    PurchaseOrderAPI.get.mockClear()
    PurchaseOrderAPI.get.mockResolvedValueOnce({ ...seedOrders[0], updated_at: 'V2' })

    await openQuickReceiveOnly()
    fireEvent.click(await screen.findByText('ยกเลิกใบสั่งซื้อ'))
    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันยกเลิกใบสั่งซื้อนี้/ }))

    await waitFor(() => {
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po-claim', Status: 'CANCELLED' }),
        { expectedUpdatedAt: 'V2' }
      )
    })
    const claimOrder = mockState.claimReceive.mock.invocationCallOrder[0]
    const getOrder = PurchaseOrderAPI.get.mock.invocationCallOrder[0]
    expect(claimOrder).toBeLessThan(getOrder)
  })

  it('aborts a receive when the row has no version and no claim was held', async () => {
    mockState.orders = [{ ...seedOrders[0] }] // legacy row, no updated_at
    mockState.claimReceive.mockResolvedValueOnce({ claimed: false, supported: false })

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith(
        'ไม่พบเวอร์ชันของใบสั่งซื้อ',
        expect.stringContaining('ไม่ได้ล็อกการรับสินค้า')
      )
    })
    expect(mockState.save).not.toHaveBeenCalled()
    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
  })

  it('allows an unversioned receive when the claim is held', async () => {
    mockState.orders = [{ ...seedOrders[0] }]

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po-claim', Status: 'RECEIVED' })
      )
    })
  })

  it('aborts a cancel when the row has no version and no claim was held', async () => {
    mockState.orders = [{ ...seedOrders[0] }]
    mockState.claimReceive.mockResolvedValueOnce({ claimed: false, supported: false })

    await openQuickReceiveOnly()
    fireEvent.click(await screen.findByText('ยกเลิกใบสั่งซื้อ'))
    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันยกเลิกใบสั่งซื้อนี้/ }))

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith(
        'ไม่พบเวอร์ชันของใบสั่งซื้อ',
        expect.stringContaining('ไม่ได้ล็อกการรับสินค้า')
      )
    })
    expect(mockState.save).not.toHaveBeenCalled()
  })

  it('warns to check stock manually when the conflict rollback cannot land', async () => {
    mockState.orders = [{ ...seedOrders[0], updated_at: 'V1' }]
    SparePartAPI.get.mockResolvedValueOnce(null)
    mockState.save.mockRejectedValueOnce(
      Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'RECORD_CONFLICT' })
    )

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith(
        'ใบสั่งซื้อถูกแก้ไขระหว่างรับสินค้า',
        expect.stringContaining('คืนยอดสต็อกอัตโนมัติไม่สำเร็จ')
      )
    })
  })

  it('rolls back the stock it cut when the cancel save conflicts', async () => {
    mockState.orders = [{
      ...seedOrders[0],
      Status: 'ORDERED',
      updated_at: 'V1',
      Items: JSON.stringify([
        { id: 'line-a', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Qty: 10 },
      ]),
      Note: 'InventoryAppliedQty: 4\nInventoryAppliedPartCode: SP-001\nInventoryAppliedItems: {"SP-001::Store":4}',
    }]
    PurchaseOrderAPI.get.mockResolvedValueOnce({ ...mockState.orders[0], updated_at: 'V2' })
    mockState.save.mockRejectedValueOnce(
      Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'RECORD_CONFLICT' })
    )

    await openQuickReceiveOnly()
    fireEvent.click(await screen.findByText('ยกเลิกใบสั่งซื้อ'))
    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันยกเลิกใบสั่งซื้อนี้/ }))

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith(
        'ใบสั่งซื้อถูกแก้ไขระหว่างยกเลิก',
        expect.stringContaining('ถูกคืนกลับ')
      )
    })
    // The cancel reversed the 4 applied units, then the conflict restored them.
    expect(mockState.parts[0].Stock_Qty).toBe(10)
    expect(mockState.releaseReceive).toHaveBeenCalledWith('po-claim')
  })

  it('rolls back the first line when a later line hits a stock-CAS 409', async () => {
    mockState.orders = [
      {
        id: 'po-two',
        PO_Number: 'PO-2026-TWO',
        Status: 'ORDERED',
        Location_Store: 'Store',
        Items: JSON.stringify([
          { id: 'line-a', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 4 },
          { id: 'line-b', Part_Code: 'SP-002', Location_Store: 'Store', Qty: 3 },
        ]),
      },
    ]
    mockState.parts = [
      {
        id: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Stock_Qty: 10,
        Min_Qty: 2,
      },
      {
        id: 'sp-2',
        Part_Code: 'SP-002',
        Part_Name_EN: 'Bearing 6205',
        Location_Store: 'Store',
        Stock_Qty: 10,
        Min_Qty: 2,
      },
    ]
    const staleError = Object.assign(
      new Error('สต็อกถูกแก้ไขโดยผู้ใช้อื่น (ล่าสุด 10) กรุณาตรวจสอบแล้วลองใหม่'),
      { status: 409, stale: true }
    )
    SparePartAPI.update.mockImplementation((id, payload) => {
      if (id === 'sp-2') return Promise.reject(staleError)
      mockState.parts = mockState.parts.map((p) => ((p.id || p._id) === id ? { ...p, ...payload } : p))
      return Promise.resolve({ id, ...payload })
    })

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        'เกิดข้อผิดพลาดในการรับสินค้า',
        expect.stringContaining('สต็อก')
      )
      expect(mockState.releaseReceive).toHaveBeenCalledWith('po-two')
    })
    expect(mockToast.warning).not.toHaveBeenCalledWith(
      'ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น',
      expect.any(String)
    )
    expect(SparePartAPI.update).toHaveBeenCalledWith(
      'sp-1',
      expect.objectContaining({ Stock_Qty: 14 })
    )
    expect(SparePartAPI.update).toHaveBeenCalledWith(
      'sp-1',
      expect.objectContaining({ Stock_Qty: 10 })
    )
    const applyIndex = SparePartAPI.update.mock.calls.findIndex(
      ([id, payload]) => id === 'sp-1' && payload?.Stock_Qty === 14
    )
    const rollbackIndex = SparePartAPI.update.mock.calls.findIndex(
      ([id, payload]) => id === 'sp-1' && payload?.Stock_Qty === 10
    )
    expect(applyIndex).toBeGreaterThanOrEqual(0)
    expect(rollbackIndex).toBeGreaterThan(applyIndex)
    expect(mockState.save).not.toHaveBeenCalled()
  })

  it('rolls back the first line when a later line hits a stock-CAS 409 via updateStockCas', async () => {
    mockState.orders = [
      {
        id: 'po-two',
        PO_Number: 'PO-2026-TWO',
        Status: 'ORDERED',
        Location_Store: 'Store',
        Items: JSON.stringify([
          { id: 'line-a', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 4 },
          { id: 'line-b', Part_Code: 'SP-002', Location_Store: 'Store', Qty: 3 },
        ]),
      },
    ]
    mockState.parts = [
      {
        id: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Stock_Qty: 10,
        Min_Qty: 2,
      },
      {
        id: 'sp-2',
        Part_Code: 'SP-002',
        Part_Name_EN: 'Bearing 6205',
        Location_Store: 'Store',
        Stock_Qty: 10,
        Min_Qty: 2,
      },
    ]
    const staleError = Object.assign(
      new Error('สต็อกถูกแก้ไขโดยผู้ใช้อื่น (ล่าสุด 10) กรุณาตรวจสอบแล้วลองใหม่'),
      { status: 409, stale: true }
    )
    SparePartAPI.updateStockCas = vi.fn().mockImplementation(({ id, expectedStock, nextStock }) => {
      if (id === 'sp-2') return Promise.reject(staleError)
      const part = mockState.parts.find((p) => p.id === id)
      const previousPart = { ...part, Stock_Qty: expectedStock }
      mockState.parts = mockState.parts.map((p) => (p.id === id ? { ...p, Stock_Qty: nextStock } : p))
      return Promise.resolve({ data: { ...part, Stock_Qty: nextStock }, previousPart, expectedStock, nextStock })
    })

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        'เกิดข้อผิดพลาดในการรับสินค้า',
        expect.stringContaining('สต็อก')
      )
      expect(mockState.releaseReceive).toHaveBeenCalledWith('po-two')
    })
    expect(mockToast.warning).not.toHaveBeenCalledWith(
      'ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น',
      expect.any(String)
    )
    expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sp-1', expectedStock: 10, nextStock: 14 })
    )
    // The rollback applies the inverse delta against the live row (14 -> 10)
    // instead of writing the whole pre-write snapshot.
    expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sp-1', expectedStock: 14, nextStock: 10 })
    )
    expect(SparePartAPI.update).not.toHaveBeenCalledWith(
      'sp-1',
      expect.objectContaining({ Stock_Qty: 10 })
    )
    expect(mockState.save).not.toHaveBeenCalled()
  })
})
