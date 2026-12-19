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
      list: vi.fn().mockImplementation(() => Promise.resolve(mockState.txns ?? seedTxns)),
      get: vi.fn().mockImplementation(async (id) => (mockState.txns ?? seedTxns).find((t) => (t.id || t._id) === id) || null),
    },
    SparePartAPI: {
      ...(orig.SparePartAPI || {}),
      __kind: 'sparepart',
      list: vi.fn().mockImplementation(() => Promise.resolve(mockState.parts)),
      get: vi.fn().mockImplementation((id) => Promise.resolve(mockState.parts.find((p) => (p.id || p._id) === id) || null)),
      update: vi.fn().mockImplementation((id, payload) => Promise.resolve({ id, ...payload })),
      updateStockCas: vi.fn().mockImplementation(({ id, expectedStock, nextStock, status, part }) => {
        mockState.parts = mockState.parts.map((p) => ((p.id || p._id) === id ? { ...p, Stock_Qty: nextStock } : p))
        return Promise.resolve({
          data: { ...(part || {}), id, Stock_Qty: nextStock, Status: status },
          previousPart: { ...(part || {}), id, Stock_Qty: expectedStock },
          expectedStock,
          nextStock,
          retried: false,
        })
      }),
      updateStockTxnAtomic: vi.fn().mockImplementation(({ part, txn }) => Promise.resolve({
        data: { id: part.id, Stock_Qty: part.nextStock, Status: part.status },
        previousPart: { id: part.id, Stock_Qty: part.expectedStock },
        txn: { ...txn },
      })),
      updateStockTxnAtomicDelete: vi.fn().mockImplementation(async ({ part, mode }) => {
        if (mockState.atomicDeleteUnsupported) {
          const err = new Error('Atomic stock transaction deletes require D1')
          err.code = 'ATOMIC_UNSUPPORTED'
          throw err
        }
        const stockApplied = mode !== 'skip'
        if (stockApplied && part.nextStock < 0) {
          const err = new Error(
            `สต็อกไม่เพียงพอ (คงเหลือ ${part.expectedStock}, ต้องการลด ${part.expectedStock - part.nextStock})`
          )
          err.status = 400
          throw err
        }
        return {
          data: { id: part.id, Stock_Qty: stockApplied ? part.nextStock : part.expectedStock, Status: part.status },
          previousPart: { id: part.id, Stock_Qty: part.expectedStock },
          txn: { id: 'tx-deleted' },
          stockApplied,
        }
      }),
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
    mockState.atomicDeleteUnsupported = false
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
      expect(SparePartAPI.updateStockTxnAtomicDelete).toHaveBeenCalledWith(
        expect.objectContaining({
          txnId: 'tx-del-1',
          part: expect.objectContaining({ id: 'sp-1', expectedStock: 10, nextStock: 13 }),
        })
      )
    })
    expect(mockState.remove).not.toHaveBeenCalled()
    expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
  })

  it('deletes only the row when the user confirms skip for an ambiguous balance', async () => {
    window.confirm
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true)
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 13, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-del-reversed',
        TXN_ID: 'SM-20261125-002',
        TXN_Type: 'ISSUE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Change: 3,
        Qty_Before: 13,
        Qty_After: 10,
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('ลบรายการ'))

    await waitFor(() => {
      expect(SparePartAPI.updateStockTxnAtomicDelete).toHaveBeenCalledWith(
        expect.objectContaining({ txnId: 'tx-del-reversed', mode: 'skip' })
      )
    })
    expect(mockState.remove).not.toHaveBeenCalled()
    expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
  })

  it('blocks an ambiguous delete on the legacy path instead of silently skipping the reversal', async () => {
    mockState.atomicDeleteUnsupported = true
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 13, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-del-reversed',
        TXN_ID: 'SM-20261125-002',
        TXN_Type: 'ISSUE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Change: 3,
        Qty_Before: 13,
        Qty_After: 10,
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('ลบรายการ'))

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
    })
    expect(mockState.remove).not.toHaveBeenCalled()
    expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
  })

  it('allows deleting when stock differs because of an unrelated movement', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 12, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-del-unrelated',
        TXN_ID: 'SM-20261125-003',
        TXN_Type: 'ISSUE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Change: 3,
        Qty_Before: 13,
        Qty_After: 10,
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('ลบรายการ'))

    await waitFor(() => {
      expect(SparePartAPI.updateStockTxnAtomicDelete).toHaveBeenCalled()
    })
    expect(mockState.remove).not.toHaveBeenCalled()
  })

  it('reverses a RECEIVE whose stock returned to Qty_Before through a later ISSUE', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 13, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-receive',
        TXN_ID: 'SM-20261201-001',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Before: 13,
        Qty_After: 18,
        Qty_Change: 5,
        created_date: '2026-12-01',
      },
      {
        id: 'tx-issue',
        TXN_ID: 'SM-20261202-001',
        TXN_Type: 'ISSUE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Before: 18,
        Qty_After: 13,
        Qty_Change: -5,
        created_date: '2026-12-02',
      },
    ]

    render(<StockMovement />)
    const delButtons = await screen.findAllByTitle('ลบรายการ')
    // Newest row first: the older RECEIVE is the last delete button.
    fireEvent.click(delButtons[delButtons.length - 1])

    await waitFor(() => {
      expect(SparePartAPI.updateStockTxnAtomicDelete).toHaveBeenCalledWith(
        expect.objectContaining({
          txnId: 'tx-receive',
          mode: 'reverse',
          part: expect.objectContaining({ id: 'sp-1', expectedStock: 13, nextStock: 8 }),
        })
      )
    })
    expect(mockState.remove).not.toHaveBeenCalled()
  })

  it('deletes a zero-stock orphan when the user confirms skip', async () => {
    window.confirm
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true)
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 0, Min_Qty: 1 },
    ]
    mockState.txns = [
      {
        id: 'tx-zero-orphan',
        TXN_ID: 'SM-20261201-011',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Before: 0,
        Qty_After: 5,
        Qty_Change: 5,
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('ลบรายการ'))

    await waitFor(() => {
      expect(SparePartAPI.updateStockTxnAtomicDelete).toHaveBeenCalledWith(
        expect.objectContaining({
          txnId: 'tx-zero-orphan',
          mode: 'skip',
          part: expect.objectContaining({ expectedStock: 0, nextStock: -5 }),
        })
      )
    })
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(mockState.remove).not.toHaveBeenCalled()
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
      expect(SparePartAPI.updateStockTxnAtomicDelete).toHaveBeenCalledWith(
        expect.objectContaining({ part: expect.objectContaining({ nextStock: -3 }) })
      )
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
    mockState.atomicDeleteUnsupported = true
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
    SparePartAPI.updateStockCas.mockImplementationOnce(async ({ id, expectedStock, nextStock, status, part }) => {
      callOrder.push('spareUpdate')
      return {
        data: { ...(part || {}), id, Stock_Qty: nextStock, Status: status },
        previousPart: { ...(part || {}), id, Stock_Qty: expectedStock },
        expectedStock,
        nextStock,
      }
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
    expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sp-1', nextStock: 7 })
    )
    unmount()

    // Case B: stock reversal fails -> remove(id) must NOT run
    vi.clearAllMocks()
    mockState.parts = [{ ...basePart }]
    SparePartAPI.updateStockCas.mockRejectedValueOnce(new Error('stock update boom'))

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
    SparePartAPI.updateStockCas.mockImplementationOnce(async ({ id, expectedStock, nextStock, status, part }) => {
      mockState.parts = mockState.parts.map((p) => ((p.id || p._id) === id ? { ...p, Stock_Qty: nextStock } : p))
      return {
        data: { ...(part || {}), id, Stock_Qty: nextStock, Status: status },
        previousPart: { ...(part || {}), id, Stock_Qty: expectedStock },
        expectedStock,
        nextStock,
      }
    })
    mockState.remove.mockRejectedValueOnce(new Error('delete row failed'))

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('ลบรายการ'))

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
    })
    // Forward reversal (10 -> 7), then the failed delete rolls it back with
    // the inverse delta against the live row (7 -> 10).
    expect(SparePartAPI.updateStockCas).toHaveBeenCalledTimes(2)
    expect(SparePartAPI.updateStockCas.mock.calls[0][0].nextStock).toBe(7)
    expect(SparePartAPI.updateStockCas.mock.calls[1][0]).toMatchObject({
      id: 'sp-1',
      expectedStock: 7,
      nextStock: 10,
    })
    expect(SparePartAPI.update).not.toHaveBeenCalled()
  })

  it('blocks an ambiguous edit on the legacy path instead of applying a guessed delta', async () => {
    const unsupported = new Error('Atomic stock transaction updates require D1')
    unsupported.code = 'ATOMIC_UNSUPPORTED'
    SparePartAPI.updateStockTxnAtomic.mockRejectedValueOnce(unsupported)
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 13, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-ambiguous-edit',
        TXN_ID: 'SM-20261201-009',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Qty_Before: 13,
        Qty_After: 18,
        Qty_Change: 5,
        created_date: '2026-12-01',
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('แก้ไขรายการเคลื่อนไหว'))
    fireEvent.change(await screen.findByLabelText(/จำนวนที่ทำรายการ/), { target: { value: '8' } })
    const saveBtn = (await screen.findByText('save')).closest('button')
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
    })
    expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
    expect(mockState.save).not.toHaveBeenCalled()
  })

  it('surfaces an atomic endpoint rejection without falling back to CAS', async () => {
    const conflict = Object.assign(new Error('รายการนี้ถูกย้อนสต็อกไปแล้ว ไม่สามารถแก้ไขซ้ำได้'), { status: 409 })
    SparePartAPI.updateStockTxnAtomic.mockRejectedValueOnce(conflict)
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-conflict-edit',
        TXN_ID: 'SM-20261201-010',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Qty_Before: 7,
        Qty_After: 10,
        Qty_Change: 3,
        created_date: '2026-12-01',
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('แก้ไขรายการเคลื่อนไหว'))
    fireEvent.change(await screen.findByLabelText(/จำนวนที่ทำรายการ/), { target: { value: '8' } })
    const saveBtn = (await screen.findByText('save')).closest('button')
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith('เกิดข้อผิดพลาด', expect.stringContaining('ถูกย้อนสต็อก'))
    })
    expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
  })

  it('edits a transaction whose part moved warehouse without creating a duplicate part', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'GMK-1', Stock_Qty: 7, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-moved',
        TXN_ID: 'SM-20261201-001',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Qty_Change: 3,
        created_date: '2026-12-01',
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('แก้ไขรายการเคลื่อนไหว'))

    const saveBtn = (await screen.findByText('save')).closest('button')
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(SparePartAPI.updateStockTxnAtomic).toHaveBeenCalled()
    })
    // The live Part_ID still points at the moved part, so no duplicate copy is
    // created at the stale warehouse and no phantom stock update is applied.
    expect(SparePartAPI.create).not.toHaveBeenCalled()
    expect(SparePartAPI.update).not.toHaveBeenCalled()
  })

  it('edits transaction quantity and stock through one atomic endpoint', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-qty',
        TXN_ID: 'SM-20261201-002',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Qty_Before: 7,
        Qty_After: 10,
        Qty_Change: 3,
        created_date: '2026-12-01',
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('แก้ไขรายการเคลื่อนไหว'))
    fireEvent.change(await screen.findByLabelText(/จำนวนที่ทำรายการ/), { target: { value: '5' } })

    const saveBtn = (await screen.findByText('save')).closest('button')
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(SparePartAPI.updateStockTxnAtomic).toHaveBeenCalledWith(
        expect.objectContaining({
          txnId: 'tx-qty',
          part: expect.objectContaining({
            id: 'sp-1',
            expectedStock: 10,
            nextStock: 12,
            status: 'IN_STOCK',
          }),
        })
      )
    })
    expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
    expect(mockState.save).not.toHaveBeenCalled()
    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(SparePartAPI.create).not.toHaveBeenCalled()
  })

  it('edits a movement that moves stock between two parts through the multi-part atomic endpoint', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
      { id: 'sp-2', Part_Code: 'SP-002', Part_Name_EN: 'Bearing 6205', Location_Store: 'Store', Stock_Qty: 5, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-multi',
        TXN_ID: 'SM-20261201-003',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Qty_Before: 7,
        Qty_After: 10,
        Qty_Change: 3,
        created_date: '2026-12-01',
      },
    ]
    const multiSpy = vi.spyOn(SparePartAPI, 'updateStockTxnAtomicMulti').mockResolvedValue({
      data: [mockState.parts[0], mockState.parts[1]],
      previousParts: mockState.parts,
      txn: mockState.txns[0],
    })

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('แก้ไขรายการเคลื่อนไหว'))
    fireEvent.change(document.getElementById('Part_Code'), { target: { value: 'SP-002' } })
    const saveBtn = (await screen.findByText('save')).closest('button')
    fireEvent.click(saveBtn)

    await waitFor(() => expect(multiSpy).toHaveBeenCalled())
    const args = multiSpy.mock.calls[0][0]
    expect(args.txnId).toBe('tx-multi')
    expect(args.parts.map((part) => part.id).sort()).toEqual(['sp-1', 'sp-2'])
    expect(mockState.save).not.toHaveBeenCalled()
    multiSpy.mockRestore()
  })

  it('creates the destination part inside the multi-part atomic endpoint', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-create',
        TXN_ID: 'SM-20261201-004',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Qty_Before: 7,
        Qty_After: 10,
        Qty_Change: 3,
        created_date: '2026-12-01',
      },
    ]
    const created = { id: 'sp-new', Part_Code: 'SP-NEW', Part_Name_EN: 'New Part', Location_Store: 'Store', Stock_Qty: 0 }
    const createSpy = vi.spyOn(SparePartAPI, 'create')
    const multiSpy = vi.spyOn(SparePartAPI, 'updateStockTxnAtomicMulti').mockResolvedValue({
      data: [mockState.parts[0]],
      createdPart: created,
      previousParts: mockState.parts,
      txn: mockState.txns[0],
    })

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('แก้ไขรายการเคลื่อนไหว'))
    fireEvent.change(document.getElementById('Part_Code'), { target: { value: 'SP-NEW' } })
    fireEvent.click((await screen.findByText('save')).closest('button'))

    await waitFor(() => expect(multiSpy).toHaveBeenCalled())
    expect(createSpy).not.toHaveBeenCalled()
    expect(multiSpy.mock.calls[0][0].createPart).toEqual(expect.objectContaining({
      part: expect.objectContaining({ Part_Code: 'SP-NEW' }),
      nextStock: 3,
    }))
    expect(mockState.save).not.toHaveBeenCalled()
    createSpy.mockRestore()
    multiSpy.mockRestore()
  })

  it('edits an ISSUE row written by the atomic endpoint without retyping the quantity', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-issue-atomic',
        TXN_ID: 'SM-20261202-009',
        TXN_Type: 'ISSUE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        MC: 'DA-301M',
        Qty_Before: 15,
        Qty_After: 10,
        // The atomic endpoint stores the signed movement (-5); the edit form
        // must show the magnitude or its validator rejects the row.
        Qty_Change: -5,
        created_date: '2026-12-02',
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('แก้ไขรายการเคลื่อนไหว'))

    const qtyInput = await screen.findByLabelText(/จำนวนที่ทำรายการ/)
    expect(qtyInput.value).toBe('5')

    const saveBtn = (await screen.findByText('save')).closest('button')
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(SparePartAPI.updateStockTxnAtomic).toHaveBeenCalledWith(
        expect.objectContaining({
          txnId: 'tx-issue-atomic',
          part: expect.objectContaining({
            id: 'sp-1',
            expectedStock: 10,
            nextStock: 10,
          }),
        })
      )
    })
    expect(mockState.save).not.toHaveBeenCalled()
    expect(mockToast.warning).not.toHaveBeenCalledWith(
      'จำนวนไม่ถูกต้อง',
      'กรุณาระบุจำนวนที่เปลี่ยนแปลงให้มากกว่า 0'
    )
  })

  it('blocks an edit the server flags as an ambiguous already-reversed row', async () => {
    const conflict = Object.assign(
      new Error('สต็อกปัจจุบันเท่ากับยอดก่อนทำรายการนี้ จึงยืนยันไม่ได้ว่ารายการนี้ถูกย้อนไปแล้ว กรุณาตรวจสอบก่อนแก้ไข'),
      { status: 409, code: 'AMBIGUOUS_REVERSAL' }
    )
    SparePartAPI.updateStockTxnAtomic.mockRejectedValueOnce(conflict)
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 13, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-receive-edit',
        TXN_ID: 'SM-20261201-001',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Qty_Before: 13,
        Qty_After: 18,
        Qty_Change: 5,
        created_date: '2026-12-01',
      },
      {
        id: 'tx-issue-edit',
        TXN_ID: 'SM-20261202-001',
        TXN_Type: 'ISSUE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Qty_Before: 18,
        Qty_After: 13,
        Qty_Change: -5,
        created_date: '2026-12-02',
      },
    ]

    render(<StockMovement />)
    const editButtons = await screen.findAllByTitle('แก้ไขรายการเคลื่อนไหว')
    fireEvent.click(editButtons[editButtons.length - 1])
    fireEvent.change(await screen.findByLabelText(/จำนวนที่ทำรายการ/), { target: { value: '8' } })

    const saveBtn = (await screen.findByText('save')).closest('button')
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
    })
    expect(SparePartAPI.updateStockTxnAtomic).toHaveBeenCalledWith(
      expect.objectContaining({ txnId: 'tx-receive-edit' })
    )
    expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
  })

  it('falls back to CAS and the ledger save when the atomic endpoint is unavailable', async () => {
    const unsupported = new Error('Atomic stock transaction updates require D1')
    unsupported.code = 'ATOMIC_UNSUPPORTED'
    SparePartAPI.updateStockTxnAtomic.mockRejectedValueOnce(unsupported)
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-fallback',
        TXN_ID: 'SM-20261201-003',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing 6204',
        Location_Store: 'Store',
        Qty_Before: 7,
        Qty_After: 10,
        Qty_Change: 3,
        created_date: '2026-12-01',
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('แก้ไขรายการเคลื่อนไหว'))
    fireEvent.change(await screen.findByLabelText(/จำนวนที่ทำรายการ/), { target: { value: '5' } })

    const saveBtn = (await screen.findByText('save')).closest('button')
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(SparePartAPI.updateStockCas).toHaveBeenCalled()
      expect(mockState.save).toHaveBeenCalled()
    })
  })

  it('aborts deletion and keeps the ledger row when its target part cannot be found', async () => {
    mockState.parts = []
    mockState.txns = [
      {
        id: 'tx-orphan',
        TXN_ID: 'SM-20261202-001',
        TXN_Type: 'ISSUE',
        Part_Code: 'SP-999',
        Location_Store: 'Store',
        Qty_Change: 2,
        created_date: '2026-12-02',
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('ลบรายการ'))

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        'เกิดข้อผิดพลาด',
        expect.stringContaining('ไม่สามารถย้อนสต๊อกได้')
      )
    })
    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(mockState.remove).not.toHaveBeenCalled()
  })

  it('blocks deletion of PO receipt rows so PO cancel/delete cannot reverse stock twice', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-po-receipt',
        TXN_ID: 'SM-20261203-001',
        TXN_Type: 'RECEIVE',
        Reference_Type: 'PO',
        Reference: 'PO-2026-001',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Change: 3,
        created_date: '2026-12-03',
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('ลบรายการ'))

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith(
        'ไม่สามารถลบรายการนี้ได้',
        expect.stringContaining('ยกเลิกใบสั่งซื้อ')
      )
    })
    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(mockState.remove).not.toHaveBeenCalled()
  })

  it('blocks editing PO receipt rows so PO metadata cannot drift from the ledger', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-po-edit',
        TXN_ID: 'SM-20261203-002',
        TXN_Type: 'RECEIVE',
        Reference_Type: 'PO',
        Reference: 'PO-2026-002',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Change: 3,
        created_date: '2026-12-03',
      },
    ]

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('แก้ไขรายการเคลื่อนไหว'))

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith(
        'ไม่สามารถแก้ไขรายการนี้ได้',
        expect.stringContaining('ใบสั่งซื้อ')
      )
    })
    expect(SparePartAPI.updateStockTxnAtomic).not.toHaveBeenCalled()
  })

  it('A-02 regression: transport 404 on live edit read falls back to snapshot instead of claiming deleted', async () => {
    const transport404 = Object.assign(new Error('404 Not Found'), { status: 404 })
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-edit-404',
        TXN_ID: 'SM-20261206-002',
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
    fireEvent.click(await screen.findByTitle('แก้ไขรายการเคลื่อนไหว'))
    StockTxnAPI.get.mockRejectedValueOnce(transport404)
    const saveBtn = (await screen.findByText('save')).closest('button')
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(mockToast.success).toHaveBeenCalledWith('แก้ไขรายการเคลื่อนไหวสำเร็จ', expect.any(String))
    })
    expect(mockToast.warning).not.toHaveBeenCalledWith('ไม่พบรายการ', 'รายการนี้อาจถูกลบไปแล้ว')
  })

  it('A-02 regression: transport 404 on live delete read falls back to snapshot and reverses stock', async () => {
    const transport404 = Object.assign(new Error('404 Not Found'), { status: 404 })
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-del-404',
        TXN_ID: 'SM-20261206-003',
        TXN_Type: 'ISSUE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Change: 3,
        created_date: '2026-12-06',
      },
    ]

    render(<StockMovement />)
    StockTxnAPI.get.mockRejectedValueOnce(transport404)
    fireEvent.click(await screen.findByTitle('ลบรายการ'))

    await waitFor(() => {
      expect(SparePartAPI.updateStockTxnAtomicDelete).toHaveBeenCalled()
    })
    expect(mockToast.warning).not.toHaveBeenCalledWith('ไม่พบรายการ', 'รายการนี้อาจถูกลบไปแล้ว')
  })

  it('A-1: forwards the chosen historical date as txn.created_at on stock-cas path', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2, Unit: 'ชิ้น' },
    ]
    mockState.txns = []
    SparePartAPI.updateStockCas.mockResolvedValueOnce({
      data: { ...mockState.parts[0], Stock_Qty: 8 },
      previousPart: { ...mockState.parts[0] },
      expectedStock: 10,
      nextStock: 8,
      txnApplied: true,
    })

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('บันทึกเคลื่อนไหว'))

    fireEvent.change(document.getElementById('Part_Code'), { target: { value: 'SP-001' } })
    fireEvent.change(document.getElementById('MC'), { target: { value: 'MC-01' } })
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2026-01-02' } })
    fireEvent.change(screen.getByLabelText(/จำนวนที่ทำรายการ/), { target: { value: '2' } })

    fireEvent.click(screen.getByText('save').closest('button'))

    await waitFor(() => {
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'sp-1',
          expectedStock: 10,
          nextStock: 8,
          txn: expect.objectContaining({ TXN_Type: 'ISSUE' }),
        })
      )
    })
    const txn = SparePartAPI.updateStockCas.mock.calls.at(-1)[0].txn
    const parsedDate = new Date(txn.created_at)
    expect(parsedDate.getFullYear()).toBe(2026)
    expect(parsedDate.getMonth()).toBe(0)
    expect(parsedDate.getDate()).toBe(2)
  })

  it('creates a new part with its opening ledger in one atomic call from the movement form', async () => {
    mockState.parts = []
    mockState.txns = []
    const openSpy = vi.spyOn(SparePartAPI, 'createStockPartWithOpening').mockResolvedValueOnce({
      data: {
        id: 'sp-new',
        Part_Code: 'SP-NEW',
        Part_Name_EN: 'New Part',
        Location_Store: 'Store',
        Stock_Qty: 4,
        Min_Qty: 0,
        Status: 'IN_STOCK',
      },
      txnId: 'tx-new',
    })
    const createSpy = vi.spyOn(SparePartAPI, 'create')

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('บันทึกเคลื่อนไหว'))
    fireEvent.change(screen.getByLabelText('ประเภทรายการ'), { target: { value: 'RECEIVE' } })
    fireEvent.change(document.getElementById('Part_Code'), { target: { value: 'SP-NEW' } })
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2026-01-02' } })
    fireEvent.change(screen.getByLabelText(/จำนวนที่ทำรายการ/), { target: { value: '4' } })

    fireEvent.click(screen.getByText('save').closest('button'))

    await waitFor(() => expect(openSpy).toHaveBeenCalledWith(expect.objectContaining({
      part: expect.objectContaining({ Part_Code: 'SP-NEW' }),
      nextStock: 4,
      txn: expect.objectContaining({ TXN_Type: 'RECEIVE' }),
    })))
    expect(createSpy).not.toHaveBeenCalled()
    expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
    createSpy.mockRestore()
    openSpy.mockRestore()
  })

  it('FH-2: reuses the same client TXN_ID when a failed movement is retried', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2, Unit: 'ชิ้น' },
    ]
    mockState.txns = []
    SparePartAPI.updateStockCas
      .mockRejectedValueOnce(new Error('network lost after commit'))
      .mockResolvedValueOnce({
        data: { ...mockState.parts[0], Stock_Qty: 8 },
        previousPart: { ...mockState.parts[0] },
        expectedStock: 10,
        nextStock: 8,
        txnApplied: true,
      })

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('บันทึกเคลื่อนไหว'))
    fireEvent.change(document.getElementById('Part_Code'), { target: { value: 'SP-001' } })
    fireEvent.change(document.getElementById('MC'), { target: { value: 'MC-01' } })
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2026-01-02' } })
    fireEvent.change(screen.getByLabelText(/จำนวนที่ทำรายการ/), { target: { value: '2' } })

    fireEvent.click(screen.getByText('save').closest('button'))
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled())

    fireEvent.click(screen.getByText('save').closest('button'))
    await waitFor(() => expect(mockToast.success).toHaveBeenCalled())

    const txnIds = SparePartAPI.updateStockCas.mock.calls.map(([args]) => args.txn.TXN_ID)
    expect(txnIds).toHaveLength(2)
    expect(txnIds[0]).toBeTruthy()
    expect(txnIds[1]).toBe(txnIds[0])
  })

  it('FH-2: a form edit after a lost response keeps the same TXN_ID', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2, Unit: 'ชิ้น' },
    ]
    mockState.txns = []
    SparePartAPI.updateStockCas
      .mockRejectedValueOnce(new Error('network lost after commit'))
      .mockResolvedValueOnce({
        data: { ...mockState.parts[0], Stock_Qty: 8 },
        previousPart: { ...mockState.parts[0] },
        expectedStock: 10,
        nextStock: 8,
        txnApplied: true,
      })

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('บันทึกเคลื่อนไหว'))
    fireEvent.change(document.getElementById('Part_Code'), { target: { value: 'SP-001' } })
    fireEvent.change(document.getElementById('MC'), { target: { value: 'MC-01' } })
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2026-01-02' } })
    fireEvent.change(screen.getByLabelText(/จำนวนที่ทำรายการ/), { target: { value: '2' } })

    fireEvent.click(screen.getByText('save').closest('button'))
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled())

    fireEvent.change(screen.getByLabelText(/หมายเหตุ/), { target: { value: 'edited after lost response' } })
    fireEvent.click(screen.getByText('save').closest('button'))
    await waitFor(() => expect(mockToast.success).toHaveBeenCalled())

    const txnIds = SparePartAPI.updateStockCas.mock.calls.map(([args]) => args.txn.TXN_ID)
    expect(txnIds).toHaveLength(2)
    expect(txnIds[1]).toBe(txnIds[0])
  })

  it('FH-2: a replay stays successful when the parts reload fails', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Location_Store: 'Store', Stock_Qty: 8, Min_Qty: 2, Unit: 'ชิ้น' },
    ]
    mockState.txns = []
    SparePartAPI.updateStockCas.mockResolvedValueOnce({
      data: { ...mockState.parts[0], Stock_Qty: 8 },
      previousPart: { ...mockState.parts[0], Stock_Qty: 10 },
      expectedStock: 10,
      nextStock: 8,
      txnApplied: true,
      replayed: true,
    })

    render(<StockMovement />)
    fireEvent.click(await screen.findByTitle('บันทึกเคลื่อนไหว'))
    fireEvent.change(document.getElementById('Part_Code'), { target: { value: 'SP-001' } })
    fireEvent.change(document.getElementById('MC'), { target: { value: 'MC-01' } })
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2026-01-02' } })
    fireEvent.change(screen.getByLabelText(/จำนวนที่ทำรายการ/), { target: { value: '2' } })

    mockState.load.mockRejectedValueOnce(new Error('parts reload failed'))
    fireEvent.click(screen.getByText('save').closest('button'))
    await waitFor(() => expect(mockToast.success).toHaveBeenCalled())

    expect(mockToast.error).not.toHaveBeenCalled()
    expect(SparePartAPI.updateStockCas).toHaveBeenCalledTimes(1)
  })
})
