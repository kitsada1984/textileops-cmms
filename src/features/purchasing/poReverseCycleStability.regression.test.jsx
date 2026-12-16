import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Purchasing from './Purchasing'
import { SparePartAPI, StockTxnAPI } from '../../api/entities'

const { mockState, mockToast } = vi.hoisted(() => ({
  mockState: {
    orders: [],
    parts: [],
    txns: [],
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
      get: vi.fn(async (id) => mockState.orders.find((o) => (o.id || o._id) === id) || null),
      claimReceive: (...args) => mockState.claimReceive(...args),
      releaseReceive: (...args) => mockState.releaseReceive(...args),
    },
    SparePartAPI: {
      list: vi.fn(async () => mockState.parts),
      get: vi.fn(async (id) => mockState.parts.find((p) => (p.id || p._id) === id) || null),
      update: vi.fn(async (id, payload) => {
        mockState.parts = mockState.parts.map((part) =>
          (part.id || part._id) === id ? { ...part, ...payload } : part
        )
        return { id, ...payload }
      }),
      create: vi.fn(async (payload) => {
        const created = { id: 'sp-new', ...payload }
        mockState.parts = [...mockState.parts, created]
        return created
      }),
    },
    StockTxnAPI: {
      list: vi.fn(async () => mockState.txns),
      create: vi.fn(async (payload) => {
        const created = { id: `txn-${mockState.txns.length + 1}`, ...payload }
        mockState.txns = [...mockState.txns, created]
        return created
      }),
      update: vi.fn(async (id, payload) => {
        mockState.txns = mockState.txns.map((txn) =>
          (txn.id || txn._id) === id ? { ...txn, ...payload } : txn
        )
        return { id, ...payload }
      }),
      delete: vi.fn(async (id) => {
        mockState.txns = mockState.txns.filter((txn) => (txn.id || txn._id) !== id)
        return {}
      }),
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
      data: mockState.orders,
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

const receivedOrder = (overrides = {}) => ({
  id: 'po-rev-1',
  PO_Number: 'PO-REV-1',
  Status: 'RECEIVED',
  Location_Store: 'Store',
  updated_at: 'PO-V1',
  Items: JSON.stringify([
    { id: 'item-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Qty: 5, UnitPrice: 100, Total_Amount: 500 },
  ]),
  Note: 'InventoryAppliedItems: {"SP-001":5}',
  ...overrides,
})

const partWithStock = (stock = 15) => ({
  id: 'sp-1',
  Part_Code: 'SP-001',
  Part_Name_EN: 'Bearing 6204',
  Location_Store: 'Store',
  Stock_Qty: stock,
  Min_Qty: 2,
})

describe('PO reverse cycle key stability and coverage (B-03, A-03)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    delete SparePartAPI.updateStockCas
    mockState.orders = [receivedOrder()]
    mockState.parts = [partWithStock(15)]
    mockState.txns = []
    mockState.claimReceive.mockResolvedValue({ claimed: true, supported: true })
    mockState.releaseReceive.mockResolvedValue({ released: true, supported: true })
    mockState.save.mockResolvedValue({})
    mockState.remove.mockResolvedValue({})
    SparePartAPI.update.mockImplementation(async (id, payload) => {
      mockState.parts = mockState.parts.map((part) =>
        (part.id || part._id) === id ? { ...part, ...payload } : part
      )
      return { id, ...payload }
    })
    StockTxnAPI.create.mockImplementation(async (payload) => {
      const created = { id: `txn-${mockState.txns.length + 1}`, ...payload }
      mockState.txns = [...mockState.txns, created]
      return created
    })
    window.confirm = vi.fn().mockReturnValue(true)
  })

  it('B-03: retry after a reverse stock-write response loss reuses the same key and does not double-deduct stock', async () => {
    let loseResponse = true
    SparePartAPI.update.mockImplementation(async (id, payload) => {
      mockState.parts = mockState.parts.map((part) =>
        (part.id || part._id) === id ? { ...part, ...payload } : part
      )
      if (loseResponse) {
        loseResponse = false
        throw new Error('stock write response lost')
      }
      return { id, ...payload }
    })

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click(await screen.findByTitle('แก้ไขใบสั่งซื้อ'))
    await screen.findByDisplayValue('PO-REV-1')
    const orderedOpt = document.querySelector('select option[value="ORDERED"]')
    fireEvent.change(orderedOpt.closest('select'), { target: { value: 'ORDERED' } })

    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1000)
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled())
    nowSpy.mockReturnValue(2000)

    expect(mockState.parts[0].Stock_Qty).toBe(10)
    expect(mockState.txns).toHaveLength(1)
    const firstKey = StockTxnAPI.create.mock.calls[0][0].Note
      .split('\n')
      .find((line) => line.startsWith('PO_RECEIVE:'))
    expect(firstKey).toContain('REVERSE:SP-001#PO-V1:5:0')

    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(mockState.save).toHaveBeenCalledTimes(1))

    expect(mockState.parts[0].Stock_Qty).toBe(10)
    expect(mockState.txns).toHaveLength(1)
    expect(StockTxnAPI.create).toHaveBeenCalledTimes(1)
    nowSpy.mockRestore()
  })

  it('A-03: PO delete rollback uses a fresh cycle key instead of colliding with an older reverse txn', async () => {
    mockState.orders = [receivedOrder({ id: 'po-del-rev', updated_at: 'PO-V2' })]
    mockState.txns = [
      {
        id: 'txn-old-reverse',
        TXN_Type: 'ADJUST',
        Part_Code: 'SP-001',
        Qty_Before: 99,
        Qty_After: 99,
        Note: 'old rollback\nPO_RECEIVE:po-del-rev:REVERSE:SP-001:5:0',
        created_at: '2026-12-08T00:00:00.000Z',
      },
    ]

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click(await screen.findByTitle('ลบใบสั่งซื้อ'))

    await waitFor(() => expect(mockState.remove).toHaveBeenCalledWith('po-del-rev'))
    expect(mockState.parts[0].Stock_Qty).toBe(10)
    expect(StockTxnAPI.create).toHaveBeenCalledTimes(1)
    const createdNote = StockTxnAPI.create.mock.calls[0][0].Note
    expect(createdNote).toContain('PO_RECEIVE:po-del-rev:REVERSE:SP-001#PO-V2:5:0')
  })

  it('B-7: recognizes a legacy no-# pending reverse marker when live stock matches its recorded post-reverse balance', async () => {
    mockState.orders = [receivedOrder({ id: 'po-legacy-rev', updated_at: 'PO-V1' })]
    mockState.parts = [partWithStock(10)]
    mockState.txns = [{
      id: 'txn-legacy-pending',
      TXN_Type: 'ADJUST',
      Part_ID: 'sp-1',
      Part_Code: 'SP-001',
      Part_Name_EN: 'Bearing 6204',
      Qty_Before: 15,
      Qty_Change: -5,
      Qty_After: 10,
      Note: 'legacy reverse\nPO_RECEIVE:po-legacy-rev:REVERSE:SP-001:5:0',
      created_at: '2026-12-15T10:00:00.000Z',
    }]

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click(await screen.findByTitle('แก้ไขใบสั่งซื้อ'))
    await screen.findByDisplayValue('PO-REV-1')
    const orderedOpt = document.querySelector('select option[value="ORDERED"]')
    fireEvent.change(orderedOpt.closest('select'), { target: { value: 'ORDERED' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => expect(mockState.save).toHaveBeenCalled())
    expect(mockState.parts[0].Stock_Qty).toBe(10)
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    expect(mockState.txns).toHaveLength(1)
  })

  it('B-7: recognizes a legacy no-# pending reverse marker created before stock write and applies stock once', async () => {
    mockState.orders = [receivedOrder({ id: 'po-legacy-rev2', updated_at: 'PO-V1' })]
    mockState.parts = [partWithStock(15)]
    mockState.txns = [{
      id: 'txn-legacy-pending-2',
      TXN_Type: 'ADJUST',
      Part_ID: 'sp-1',
      Part_Code: 'SP-001',
      Part_Name_EN: 'Bearing 6204',
      Qty_Before: 15,
      Qty_Change: -5,
      Qty_After: 10,
      Note: 'legacy reverse\nPO_RECEIVE:po-legacy-rev2:REVERSE:SP-001:5:0',
      created_at: '2026-12-15T10:00:00.000Z',
    }]

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click(await screen.findByTitle('แก้ไขใบสั่งซื้อ'))
    await screen.findByDisplayValue('PO-REV-1')
    const orderedOpt = document.querySelector('select option[value="ORDERED"]')
    fireEvent.change(orderedOpt.closest('select'), { target: { value: 'ORDERED' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => expect(mockState.save).toHaveBeenCalled())
    expect(mockState.parts[0].Stock_Qty).toBe(10)
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    expect(mockState.txns).toHaveLength(1)
  })

  it('A-07: PO stock write passes the live row updated_at to updateStockCas', async () => {
    mockState.orders = [receivedOrder({ id: 'po-a07', updated_at: 'PO-V1' })]
    mockState.parts = [{ ...partWithStock(15), updated_at: 'SP-V1' }]
    SparePartAPI.updateStockCas = vi.fn(async ({ id, expectedStock, nextStock, status, part }) => ({
      data: { ...(part || {}), id, Stock_Qty: nextStock, Status: status },
      previousPart: { ...(part || {}), id, Stock_Qty: expectedStock },
      expectedStock,
      nextStock,
    }))

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )
    fireEvent.click(await screen.findByTitle('แก้ไขใบสั่งซื้อ'))
    await screen.findByDisplayValue('PO-REV-1')
    const orderedOpt = document.querySelector('select option[value="ORDERED"]')
    fireEvent.change(orderedOpt.closest('select'), { target: { value: 'ORDERED' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => expect(mockState.save).toHaveBeenCalled())
    expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(expect.objectContaining({
      id: 'sp-1',
      expectedUpdatedAt: 'SP-V1',
    }))
  })

  it('B-03: retry after metadata edit replay pending reverse without double-deducting stock', async () => {
    let loseResponse = true
    SparePartAPI.update.mockImplementation(async (id, payload) => {
      mockState.parts = mockState.parts.map((part) =>
        (part.id || part._id) === id ? { ...part, ...payload } : part
      )
      if (loseResponse) {
        loseResponse = false
        throw new Error('stock write response lost')
      }
      return { id, ...payload }
    })

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click(await screen.findByTitle('แก้ไขใบสั่งซื้อ'))
    await screen.findByDisplayValue('PO-REV-1')
    const orderedOpt = document.querySelector('select option[value="ORDERED"]')
    fireEvent.change(orderedOpt.closest('select'), { target: { value: 'ORDERED' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled())
    expect(mockState.parts[0].Stock_Qty).toBe(10)
    expect(mockState.txns).toHaveLength(1)

    // Another metadata-only edit bumps the PO row version before retry.
    mockState.orders[0] = { ...mockState.orders[0], updated_at: 'PO-V2-META' }

    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(mockState.save).toHaveBeenCalledTimes(1))
    expect(mockState.parts[0].Stock_Qty).toBe(10)
    expect(mockState.txns).toHaveLength(1)
    expect(StockTxnAPI.create).toHaveBeenCalledTimes(1)
  })
})
