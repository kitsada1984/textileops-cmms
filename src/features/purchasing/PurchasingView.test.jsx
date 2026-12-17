import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Purchasing from './Purchasing'
import { SparePartAPI, StockTxnAPI, PurchaseOrderAPI } from '../../api/entities'

// Characterization tests: lock Purchasing stats behavior before
// splitting presentational blocks out of the main component.

const {
  seedOrders,
  mockState,
  mockToast,
} = vi.hoisted(() => ({
  seedOrders: [
    { id: 'po1', PO_No: 'PO-001', Status: 'ORDERED', Total_Amount: 1000 },
    { id: 'po2', PO_No: 'PO-002', Status: 'RECEIVED', Total_Amount: 2000 },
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
  },
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    PurchaseOrderAPI: {
      ...(actual.PurchaseOrderAPI || {}),
      get: vi.fn().mockImplementation(async (id) => (mockState.orders ?? seedOrders).find((o) => (o.id || o._id) === id) || null),
    },
    SparePartAPI: {
      list: vi.fn().mockImplementation(() => Promise.resolve(mockState.parts)),
      update: vi.fn().mockImplementation((id, payload) => Promise.resolve({ id, ...payload })),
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

describe('Purchasing characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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
    window.print = vi.fn()
    window.confirm = vi.fn().mockReturnValue(true)
  })

  it('shows stats summary computed from seeded orders', async () => {
    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )
    await screen.findAllByText(/ใบสั่งซื้อ/)

    expect(screen.getAllByText(/ใบสั่งซื้อ/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/มูลค่า/).length).toBeGreaterThan(0)
  })

  it('rolls back inventory with signed negative ADJUST delta when deleting a received PO', async () => {
    mockState.orders = [
      {
        id: 'po-rec',
        PO_Number: 'PO-2026-REC',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Qty: 4,
        Status: 'RECEIVED',
        Total_Amount: 400,
        Note: 'InventoryAppliedItems: {"SP-001":4}',
      },
    ]

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    const delBtn = await screen.findByTitle('ลบใบสั่งซื้อ')
    fireEvent.click(delBtn)

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-1',
        expect.objectContaining({ Stock_Qty: 6, Status: 'IN_STOCK' })
      )
      expect(StockTxnAPI.create).toHaveBeenCalledWith(
        expect.objectContaining({
          TXN_Type: 'ADJUST',
          Part_Code: 'SP-001',
          Qty_Before: 10,
          Qty_Change: -4,
          Qty_After: 6,
          Reference_Type: 'PO',
        })
      )
      expect(mockState.remove).toHaveBeenCalledWith('po-rec')
    })
  })

  it('blocks PO deletion and preserves stock if remaining stock is insufficient to roll back', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Stock_Qty: 2, Min_Qty: 1 },
    ]
    mockState.orders = [
      {
        id: 'po-rec',
        PO_Number: 'PO-2026-REC',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Qty: 5,
        Status: 'RECEIVED',
        Note: 'InventoryAppliedItems: {"SP-001":5}',
      },
    ]

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    const delBtn = await screen.findByTitle('ลบใบสั่งซื้อ')
    fireEvent.click(delBtn)

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
      expect(SparePartAPI.update).not.toHaveBeenCalled()
      expect(mockState.remove).not.toHaveBeenCalled()
    })
  })

  it('rolls back partially received items when cancelling a PO from quick receive modal', async () => {
    mockState.orders = [
      {
        id: 'po-part',
        PO_Number: 'PO-2026-PART',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Qty: 10,
        Status: 'ORDERED',
        updated_at: 'V1',
        Note: 'InventoryAppliedItems: {"SP-001":4}',
      },
    ]

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    const quickReceiveBtn = await screen.findByTitle('รับของเข้าสต็อก (ใส่วันที่รับวันนี้อัตโนมัติ)')
    fireEvent.click(quickReceiveBtn)

    const cancelStartBtn = await screen.findByText('ยกเลิกใบสั่งซื้อ')
    fireEvent.click(cancelStartBtn)

    const confirmCancelBtn = await screen.findByText('ยืนยันยกเลิกใบสั่งซื้อนี้')
    fireEvent.click(confirmCancelBtn)

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-1',
        expect.objectContaining({ Stock_Qty: 6 })
      )
      expect(StockTxnAPI.create).toHaveBeenCalledWith(
        expect.objectContaining({
          TXN_Type: 'ADJUST',
          Qty_Change: -4,
          Qty_After: 6,
        })
      )
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'po-part',
          Status: 'CANCELLED',
        }),
        { expectedUpdatedAt: 'V1' }
      )
    })
  })

  it('opens PR modal from initialLocationState and invokes onConsumeInitialState', async () => {
    const consumeSpy = vi.fn()
    render(
      <MemoryRouter>
        <Purchasing
          initialLocationState={{
            autoOpen: true,
            partCode: 'SP-001',
            partName: 'Bearing 6204',
            qty: 5,
            price: 120,
            locationStore: 'Store',
          }}
          onConsumeInitialState={consumeSpy}
        />
      </MemoryRouter>
    )

    expect(await screen.findByText(/สร้างใบสั่งซื้อใหม่/)).toBeInTheDocument()
    expect(consumeSpy).toHaveBeenCalledTimes(1)
  })

  it('H2, H3 & H4: unlocks cancel button on stale/missing PO, treats PGRST116 as missing on delete, and keeps PO Note free of hidden meta on typing', async () => {
    const pgrst116Err = Object.assign(
      new Error('JSON object requested, multiple (or no) rows returned'),
      { code: 'PGRST116' }
    )
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2, Unit_Price: 100 },
      { id: 'sp-zero', Part_Code: 'SP-ZERO', Part_Name_EN: 'Free Washer', Location_Store: 'Store', Stock_Qty: 5, Min_Qty: 1, Unit_Price: 0 },
    ]
    mockState.orders = [
      {
        id: 'po-race-1',
        PO_Number: 'PO-2026-RACE',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Qty: 5,
        Status: 'ORDERED',
        Note: 'InventoryAppliedItems: {"SP-001::Store":5}',
      },
    ]

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    // H3: concurrent delete returning PGRST116 must abort without stock rollback
    PurchaseOrderAPI.get.mockRejectedValueOnce(pgrst116Err)
    const delBtn = await screen.findByTitle('ลบใบสั่งซื้อ')
    fireEvent.click(delBtn)
    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith('ไม่พบใบสั่งซื้อ', 'รายการนี้อาจถูกลบไปแล้ว')
      expect(mockState.remove).not.toHaveBeenCalled()
      expect(SparePartAPI.update).not.toHaveBeenCalled()
    })

    // H4 & L22: editing Note must not inject PartCode/InventoryAppliedItems into visible input, and switching to 0-price part sets Total_Amount = 0
    const editBtn = await screen.findByTitle('แก้ไขใบสั่งซื้อ')
    fireEvent.click(editBtn)
    const noteInput = await screen.findByPlaceholderText('ข้อคิดเห็น หรือบันทึกเพิ่มเติม')
    fireEvent.change(noteInput, { target: { value: 'hello ' } })
    expect(noteInput.value).toBe('hello ')
    expect(noteInput.value).not.toContain('InventoryAppliedItems')

    // Also verify switching item part to 0-price resets Total_Amount to 0 (not stale previous price)
    const nameInput = screen.getByPlaceholderText('ชื่ออะไหล่ หรือเลือกจากดรอปดาวน์...')
    fireEvent.change(nameInput, { target: { value: 'Free Washer' } })
    await waitFor(() => {
      const zeroTotalInputs = screen.getAllByDisplayValue('0')
      expect(zeroTotalInputs.length).toBeGreaterThanOrEqual(1)
    })

    // H2: handleConfirmCancelPO on missing PO must reset cancellingPO so Quick Receive action buttons are not locked afterwards
    fireEvent.click(screen.getByText('cancel'))
    const quickReceiveBtn = await screen.findByTitle('รับของเข้าสต็อก (ใส่วันที่รับวันนี้อัตโนมัติ)')
    fireEvent.click(quickReceiveBtn)
    fireEvent.click(await screen.findByText('ยกเลิกใบสั่งซื้อ'))
    PurchaseOrderAPI.get.mockRejectedValueOnce(pgrst116Err)
    fireEvent.click(await screen.findByText('ยืนยันยกเลิกใบสั่งซื้อนี้'))

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith('ไม่พบใบสั่งซื้อ', 'รายการนี้อาจถูกลบไปแล้ว')
    })

    // Open Quick Receive again — buttons must NOT be disabled from stuck cancellingPO
    fireEvent.click(await screen.findByTitle('รับของเข้าสต็อก (ใส่วันที่รับวันนี้อัตโนมัติ)'))
    expect(await screen.findByText('ยกเลิกใบสั่งซื้อ')).not.toBeDisabled()
  })

  it('A-02 regression: transport 404 on live PO read falls back to snapshot instead of claiming deleted', async () => {
    mockState.orders = [
      {
        id: 'po-transport',
        PO_Number: 'PO-2026-TRANSPORT',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Qty: 1,
        Status: 'ORDERED',
        Total_Amount: 120,
      },
    ]
    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    PurchaseOrderAPI.get.mockRejectedValueOnce(Object.assign(new Error('404 Not Found'), { status: 404 }))
    const delBtn = await screen.findByTitle('ลบใบสั่งซื้อ')
    fireEvent.click(delBtn)

    await waitFor(() => {
      expect(mockState.remove).toHaveBeenCalledWith('po-transport')
    })
    expect(mockToast.warning).not.toHaveBeenCalledWith('ไม่พบใบสั่งซื้อ', 'รายการนี้อาจถูกลบไปแล้ว')
  })

  it('replaces a stale part code when an unmatched new name is typed and clears it when cleared (A-11 regression)', async () => {
    render(
      <MemoryRouter>
        <Purchasing
          initialLocationState={{
            autoOpen: true,
            partCode: 'SP-001',
            partName: 'Bearing 6204',
            qty: 2,
            price: 120,
            locationStore: 'Store',
          }}
        />
      </MemoryRouter>
    )

    const nameInput = await screen.findByPlaceholderText('ชื่ออะไหล่ หรือเลือกจากดรอปดาวน์...')
    const codeInput = screen.getByPlaceholderText('เช่น SP-001...')
    expect(codeInput.value).toBe('SP-001')

    fireEvent.change(nameInput, { target: { value: 'Brand New Custom Part' } })
    await waitFor(() => {
      expect(screen.getByPlaceholderText('เช่น SP-001...').value).toBe('SP-002')
    })

    const clearButton = screen.getAllByLabelText('ล้างค่า').find((btn) => btn.closest('[data-testid="searchable-dropdown"]') === nameInput.closest('[data-testid="searchable-dropdown"]'))
    fireEvent.click(clearButton)
    await waitFor(() => {
      expect(screen.getByPlaceholderText('เช่น SP-001...').value).toBe('')
    })
  })

  it('adopts the catalog Part_Code when selecting a matching part name (A-11 characterization)', async () => {
    mockState.parts = [
      ...mockState.parts,
      { id: 'sp-nocode', Part_Code: '', Part_Name_EN: 'Uncoded Part', Location_Store: 'Store' },
    ]
    render(
      <MemoryRouter>
        <Purchasing
          initialLocationState={{
            autoOpen: true,
            partCode: 'SP-999',
            partName: 'Legacy Placeholder',
            qty: 1,
            price: 50,
            locationStore: 'Store',
          }}
        />
      </MemoryRouter>
    )

    const nameInput = await screen.findByPlaceholderText('ชื่ออะไหล่ หรือเลือกจากดรอปดาวน์...')
    fireEvent.change(nameInput, { target: { value: 'Bearing 6204' } })
    await waitFor(() => {
      expect(screen.getByPlaceholderText('เช่น SP-001...').value).toBe('SP-001')
    })

    fireEvent.change(nameInput, { target: { value: 'Uncoded Part' } })
    await waitFor(() => {
      expect(screen.getByPlaceholderText('เช่น SP-001...').value).toBe('')
    })
  })
})
