import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import StockMovement from './StockMovement'
import { SparePartAPI, StockTxnAPI } from '../../api/entities'

// Characterization tests: lock StockMovement stats behavior before
// splitting presentational blocks out of the main component.

const {
  seedTxns,
  mockState,
  mockToast,
} = vi.hoisted(() => ({
  seedTxns: [
    { id: 't1', TXN_Type: 'RECEIVE', Part_Name: 'เข็ม S-01' },
    { id: 't2', TXN_Type: 'ISSUE', Part_Name: 'เข็ม D-01' },
    { id: 't3', TXN_Type: 'ADJUST', Part_Name: 'เข็ม J-01' },
  ],
  mockState: {
    txns: null,
    parts: [],
    save: vi.fn().mockResolvedValue({}),
    remove: vi.fn().mockResolvedValue({}),
    load: vi.fn().mockResolvedValue([]),
  },
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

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
  default: (api) => ({
    data: api && api.__kind === 'sparepart' ? mockState.parts : (mockState.txns ?? seedTxns),
    loading: false,
    load: mockState.load,
    save: mockState.save,
    remove: mockState.remove,
  }),
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    StockTxnAPI: {
      ...(orig.StockTxnAPI || {}),
      get: vi.fn().mockImplementation(async (id) => (mockState.txns ?? seedTxns).find((t) => (t.id || t._id) === id) || null),
    },
    SparePartAPI: {
      ...(orig.SparePartAPI || {}),
      __kind: 'sparepart',
      list: vi.fn().mockImplementation(() => Promise.resolve(mockState.parts)),
      update: vi.fn().mockImplementation((id, payload) => Promise.resolve({ id, ...payload })),
      create: vi.fn().mockImplementation((payload) => Promise.resolve({ id: 'sp-new', ...payload })),
    },
  }
})

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

describe('StockMovement characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockState.txns = null
    mockState.parts = []
    window.print = vi.fn()
    window.confirm = vi.fn().mockReturnValue(true)
  })

  it('shows stats summary computed from seeded transactions', async () => {
    render(<StockMovement />)
    await screen.findAllByText('รายการเคลื่อนไหวทั้งหมด')

    expect(screen.getAllByText('รายการเคลื่อนไหวทั้งหมด').length).toBeGreaterThan(0)
    expect(screen.getAllByText('รับเข้าสต๊อก (Receive)').length).toBeGreaterThan(0)
    expect(screen.getAllByText('เบิกจ่ายสต๊อก (Issue)').length).toBeGreaterThan(0)
  })

  it('opens the add/edit modal from the add button', async () => {
    render(<StockMovement />)
    await screen.findAllByText('รายการเคลื่อนไหวทั้งหมด')

    fireEvent.click(screen.getByText('บันทึกเคลื่อนไหว'))

    expect(await screen.findAllByText(/บันทึกเคลื่อนไหวสต๊อก/)).not.toHaveLength(0)
  })

  it('reverses spare part stock when deleting a movement transaction', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-del-1',
        TXN_ID: 'SM-20261125-001',
        TXN_Type: 'ISSUE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Change: 3,
      },
    ]

    render(<StockMovement />)
    const delBtn = await screen.findByTitle('ลบรายการ')
    fireEvent.click(delBtn)

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-1',
        expect.objectContaining({ Stock_Qty: 13, Status: 'IN_STOCK' })
      )
      expect(mockState.remove).toHaveBeenCalledWith('tx-del-1')
    })
  })

  it('blocks deletion of RECEIVE transaction when current stock is less than received amount', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 2, Min_Qty: 1 },
    ]
    mockState.txns = [
      {
        id: 'tx-del-2',
        TXN_ID: 'SM-20261125-002',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Change: 5,
      },
    ]

    render(<StockMovement />)
    const delBtn = await screen.findByTitle('ลบรายการ')
    fireEvent.click(delBtn)

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
      expect(SparePartAPI.update).not.toHaveBeenCalled()
      expect(mockState.remove).not.toHaveBeenCalled()
    })
  })

  it('H1 & H3: resets saving when edit live record is missing (404/PGRST116) and aborts delete on Supabase PGRST116 without reversing stock', async () => {
    const pgrst116Err = Object.assign(
      new Error('JSON object requested, multiple (or no) rows returned'),
      { code: 'PGRST116' }
    )
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-race-1',
        TXN_ID: 'SM-20261206-001',
        TXN_Type: 'ISSUE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        MC: 'MC-01',
        Qty_Change: 3,
        created_date: '2026-12-06',
      },
    ]

    render(<StockMovement />)
    const editBtn = await screen.findByTitle('แก้ไขรายการเคลื่อนไหว')
    fireEvent.click(editBtn)

    // Simulate concurrent delete on server before Save
    StockTxnAPI.get.mockRejectedValueOnce(pgrst116Err)
    const saveBtn = (await screen.findByText('save')).closest('button')
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith('ไม่พบรายการ', 'รายการนี้อาจถูกลบไปแล้ว')
    })

    // saving state must NOT stay locked (re-opening Add modal keeps Save button enabled)
    fireEvent.click(screen.getByText('บันทึกเคลื่อนไหว'))
    const newSaveBtn = (await screen.findByText('save')).closest('button')
    expect(newSaveBtn).not.toBeDisabled()

    // Concurrent delete when Supabase returns PGRST116 must NOT reverse stock twice
    StockTxnAPI.get.mockRejectedValueOnce(pgrst116Err)
    const delBtn = await screen.findByTitle('ลบรายการ')
    fireEvent.click(delBtn)
    await waitFor(() => {
      expect(mockState.remove).not.toHaveBeenCalled()
      expect(SparePartAPI.update).not.toHaveBeenCalled()
    })
  })

  it('reverses spare part stock BEFORE remove(id), aborts remove on stock failure, and restores stock if remove rejects', async () => {
    const txn = {
      id: 't-del-atomic',
      TXN_Type: 'RECEIVE',
      Part_Name: 'Bearing 6204',
      Part_Code: 'SP-001',
      Location_Store: 'Store',
      MC: 'MC-01',
      Qty_Change: 3,
      created_date: '2026-12-06',
    }
    const basePart = {
      id: 'sp-1',
      Part_Code: 'SP-001',
      Part_Name_EN: 'Bearing 6204',
      Location_Store: 'Store',
      Stock_Qty: 10,
      Min_Qty: 2,
      Status: 'IN_STOCK',
    }
    mockState.txns = [txn]
    mockState.parts = [{ ...basePart }]

    const callOrder = []
    SparePartAPI.update.mockImplementationOnce(async (id, payload) => {
      callOrder.push('spareUpdate')
      return { id, ...payload }
    })
    mockState.remove.mockImplementationOnce(async () => {
      callOrder.push('removeTxn')
      return { ok: true }
    })

    const { unmount } = render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('ลบรายการ'))

    await waitFor(() => {
      expect(mockState.remove).toHaveBeenCalledWith('t-del-atomic')
    })
    expect(callOrder).toEqual(['spareUpdate', 'removeTxn'])
    expect(SparePartAPI.update).toHaveBeenCalledWith(
      'sp-1',
      expect.objectContaining({ Stock_Qty: 7 })
    )
    unmount()

    // Case B: stock reversal fails -> remove(id) must NOT run
    vi.clearAllMocks()
    mockState.parts = [{ ...basePart }]
    SparePartAPI.update.mockRejectedValueOnce(new Error('stock update boom'))

    const { unmount: unmountB } = render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('ลบรายการ'))

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
    })
    expect(mockState.remove).not.toHaveBeenCalled()
    unmountB()

    // Case C: stock reversal succeeds (10 -> 7) then remove(id) rejects -> rollback restores Stock_Qty: 10
    vi.clearAllMocks()
    mockState.parts = [{ ...basePart }]
    SparePartAPI.update
      .mockImplementationOnce(async (id, payload) => ({ id, ...payload }))
      .mockImplementationOnce(async (id, payload) => ({ id, ...payload }))
    mockState.remove.mockRejectedValueOnce(new Error('delete row failed'))

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('ลบรายการ'))

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
    })
    expect(SparePartAPI.update).toHaveBeenCalledTimes(2)
    expect(SparePartAPI.update.mock.calls[0][1].Stock_Qty).toBe(7)
    expect(SparePartAPI.update.mock.calls[1][1].Stock_Qty).toBe(10)
  })
})
