import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Purchasing from './Purchasing'
import { SparePartAPI, StockTxnAPI } from '../../api/entities'
import {
  appendPOReceiveKeyToNote,
  buildPOReceiveKey,
  buildPOReverseKey,
  findStockTxnByReceiveKey,
  resolvePOReceiveReplay,
} from './purchaseOrderUtils.jsx'

// Regression: PO quick receive must be recoverable after a browser crash.
// A retry must never apply the same receive line twice. Recovery is driven by
// the stable PO_RECEIVE:<poId>:<applyKey>:<prev>:<target> key stored on the
// StockTxn Note.

const RECEIVE_KEY = 'PO_RECEIVE:po-a1:SP-001::Store:0:4'

const { seedOrders, mockState, mockToast } = vi.hoisted(() => ({
  seedOrders: [
    {
      id: 'po-a1',
      PO_Number: 'PO-2026-A1',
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
      get: vi.fn().mockImplementation((id) =>
        (mockState.orders ?? seedOrders).find((o) => (o.id || o._id) === id) || null
      ),
      claimReceive: (...args) => mockState.claimReceive(...args),
      releaseReceive: (...args) => mockState.releaseReceive(...args),
    },
    SparePartAPI: {
      list: vi.fn().mockImplementation(() => Promise.resolve(mockState.parts)),
      update: vi.fn().mockImplementation((id, payload) => {
        mockState.parts = mockState.parts.map((part) =>
          (part.id || part._id) === id ? { ...part, ...payload } : part
        )
        return Promise.resolve({ id, ...payload })
      }),
      create: vi.fn().mockImplementation((payload) => {
        const created = { id: 'sp-new', ...payload }
        mockState.parts = [...mockState.parts, created]
        return Promise.resolve(created)
      }),
    },
    StockTxnAPI: {
      list: vi.fn().mockImplementation(() => Promise.resolve(mockState.txns)),
      create: vi.fn().mockImplementation((payload) => {
        const created = { id: `txn-${mockState.txns.length + 1}`, ...payload }
        mockState.txns = [...mockState.txns, created]
        return Promise.resolve(created)
      }),
      delete: vi.fn().mockImplementation((id) => {
        mockState.txns = mockState.txns.filter((txn) => (txn.id || txn._id) !== id)
        return Promise.resolve({})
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

function pendingReceiveTxn(overrides = {}) {
  return {
    id: 'txn-pending',
    TXN_ID: 'SM-20261208-000001',
    TXN_Type: 'RECEIVE',
    Part_Code: 'SP-001',
    Part_Name_EN: 'Bearing 6204',
    Qty_Before: 10,
    Qty_Change: 4,
    Qty_After: 14,
    Note: `อัปเดตสต๊อกจากใบสั่งซื้อ PO-2026-A1 (+4)\n${RECEIVE_KEY}`,
    created_at: '2026-12-08T09:00:00.000Z',
    ...overrides,
  }
}

describe('PO quick receive idempotency', () => {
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
    mockState.txns = []
    mockState.claimReceive.mockResolvedValue({ claimed: true, supported: true })
    mockState.releaseReceive.mockResolvedValue({ released: true, supported: true })
    window.print = vi.fn()
    window.confirm = vi.fn().mockReturnValue(true)
  })

  it('normal first receive creates the StockTxn before updating stock and saves the PO once', async () => {
    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-1',
        expect.objectContaining({ Stock_Qty: 14 })
      )
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po-a1', Status: 'RECEIVED' })
      )
    })

    expect(StockTxnAPI.create).toHaveBeenCalledTimes(1)
    const txnPayload = StockTxnAPI.create.mock.calls[0][0]
    expect(txnPayload).toEqual(expect.objectContaining({
      Qty_Before: 10,
      Qty_Change: 4,
      Qty_After: 14,
      Reference_Type: 'PO',
    }))
    expect(txnPayload.Note).toContain(RECEIVE_KEY)
    expect(mockState.txns).toHaveLength(1)

    const txnOrder = StockTxnAPI.create.mock.invocationCallOrder[0]
    const stockOrder = SparePartAPI.update.mock.invocationCallOrder[0]
    expect(txnOrder).toBeLessThan(stockOrder)
  })

  it('crash after txn creation but before stock write: retry applies the pending txn exactly once', async () => {
    mockState.txns = [pendingReceiveTxn()]

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-1',
        expect.objectContaining({ Stock_Qty: 14 })
      )
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po-a1', Status: 'RECEIVED' })
      )
    })

    // The pending txn is reused, not re-created, and only one stock write happens.
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    expect(SparePartAPI.update).toHaveBeenCalledTimes(1)
    expect(mockState.txns).toHaveLength(1)
    expect(mockState.parts[0].Stock_Qty).toBe(14)
  })

  it('does not lose the receive marker when the stock write commits but its response rejects', async () => {
    SparePartAPI.update.mockImplementationOnce(async (id, payload) => {
      mockState.parts = mockState.parts.map((part) =>
        (part.id || part._id) === id ? { ...part, ...payload } : part
      )
      throw new Error('stock write response lost')
    })

    await openQuickReceiveAndConfirm()
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled())

    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันรับของ/ }))

    await waitFor(() => {
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po-a1', Status: 'RECEIVED' })
      )
    })
    expect(mockState.parts[0].Stock_Qty).toBe(14)
    expect(mockState.txns).toHaveLength(1)
    expect(StockTxnAPI.create).toHaveBeenCalledTimes(1)
  })

  it('blocks a retry after the PO qty was edited instead of applying stock twice', async () => {
    mockState.txns = [pendingReceiveTxn()]
    mockState.parts = [{ ...mockState.parts[0], Stock_Qty: 14 }]
    mockState.orders = [{ ...seedOrders[0], Qty: 5 }]

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        'เกิดข้อผิดพลาดในการรับสินค้า',
        expect.stringContaining('ไม่ตรงกับรายการรับของที่ค้างอยู่')
      )
    })
    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(mockState.save).not.toHaveBeenCalled()
  })

  it('crash after stock write but before PO save: retry skips stock and only saves the PO', async () => {
    mockState.txns = [pendingReceiveTxn()]
    mockState.parts = [{ ...mockState.parts[0], Stock_Qty: 14 }]

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po-a1', Status: 'RECEIVED' })
      )
    })

    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(SparePartAPI.create).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    expect(mockState.parts[0].Stock_Qty).toBe(14)
  })

  it('aborts with a clear conflict when live stock matches neither txn snapshot', async () => {
    mockState.txns = [pendingReceiveTxn()]
    mockState.parts = [{ ...mockState.parts[0], Stock_Qty: 12 }]

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        'เกิดข้อผิดพลาดในการรับสินค้า',
        expect.stringContaining('ไม่ตรงกับรายการรับของที่ค้างอยู่')
      )
    })

    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    expect(mockState.save).not.toHaveBeenCalled()
    expect(mockState.parts[0].Stock_Qty).toBe(12)
  })

  it('does not treat a later receive (Qty increased after a completed receive) as a retry', async () => {
    mockState.orders = [{
      ...seedOrders[0],
      Qty: 8,
      Note: 'InventoryAppliedItems: {"SP-001::Store":4}',
    }]
    mockState.parts = [{ ...mockState.parts[0], Stock_Qty: 14 }]
    mockState.txns = [pendingReceiveTxn()]

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-1',
        expect.objectContaining({ Stock_Qty: 18 })
      )
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po-a1', Status: 'RECEIVED' })
      )
    })

    expect(StockTxnAPI.create).toHaveBeenCalledTimes(1)
    const txnPayload = StockTxnAPI.create.mock.calls[0][0]
    expect(txnPayload).toEqual(expect.objectContaining({
      Qty_Before: 14,
      Qty_Change: 4,
      Qty_After: 18,
    }))
    expect(txnPayload.Note).toContain('PO_RECEIVE:po-a1:SP-001::Store:4:8')
  })
})

describe('PO receive key helpers', () => {
  it('keeps the same key across retries and changes it for a later quantity increase', () => {
    const retryKey = buildPOReceiveKey({
      poId: 'po-a1',
      applyKey: 'SP-001::Store',
      prevAppliedQty: 0,
      targetQty: 4,
    })
    const laterKey = buildPOReceiveKey({
      poId: 'po-a1',
      applyKey: 'SP-001::Store',
      prevAppliedQty: 4,
      targetQty: 8,
    })
    expect(retryKey).toBe(RECEIVE_KEY)
    expect(laterKey).not.toBe(retryKey)
  })

  it('appends the key once and finds the newest matching txn', () => {
    const note = appendPOReceiveKeyToNote('original note', RECEIVE_KEY)
    expect(appendPOReceiveKeyToNote(note, RECEIVE_KEY)).toBe(note)
    expect(note.split('\n').filter((line) => line === RECEIVE_KEY)).toHaveLength(1)

    const older = pendingReceiveTxn({ id: 'txn-old', created_at: '2026-12-08T08:00:00.000Z' })
    const newer = pendingReceiveTxn({ id: 'txn-new', created_at: '2026-12-08T10:00:00.000Z' })
    expect(findStockTxnByReceiveKey([older, newer], RECEIVE_KEY).id).toBe('txn-new')
    expect(findStockTxnByReceiveKey([older], 'PO_RECEIVE:other')).toBeNull()
  })

  it('classifies replay states against live stock', () => {
    const txn = pendingReceiveTxn()
    expect(resolvePOReceiveReplay({ txn: null, liveStock: 10 }).action).toBe('create')
    expect(resolvePOReceiveReplay({ txn, liveStock: 10 }).action).toBe('apply')
    expect(resolvePOReceiveReplay({ txn, liveStock: 14 }).action).toBe('skip')
    expect(resolvePOReceiveReplay({ txn, liveStock: 12 }).action).toBe('conflict')
  })

  it('builds a stable reverse key and classifies a crash during rollback', () => {
    const reverseKey = buildPOReverseKey({
      poId: 'po-a1',
      applyKey: 'SP-001::Store',
      prevAppliedQty: 14,
      targetQty: 10,
    })
    expect(reverseKey).toBe('PO_RECEIVE:po-a1:REVERSE:SP-001::Store:14:10')

    const reverseTxn = pendingReceiveTxn({
      Qty_Before: 14,
      Qty_Change: -4,
      Qty_After: 10,
      Note: `rollback\n${reverseKey}`,
    })
    expect(findStockTxnByReceiveKey([reverseTxn], reverseKey)?.id).toBe(reverseTxn.id)
    expect(resolvePOReceiveReplay({ txn: reverseTxn, liveStock: 14 }).action).toBe('apply')
    expect(resolvePOReceiveReplay({ txn: reverseTxn, liveStock: 10 }).action).toBe('skip')
    expect(resolvePOReceiveReplay({ txn: reverseTxn, liveStock: 12 }).action).toBe('conflict')
  })

  it('treats an already-reversed receive as consumed, but not a newer re-receive', () => {
    const original = pendingReceiveTxn({ id: 'txn-original', created_at: '2026-12-08T08:00:00.000Z' })
    const reverse = pendingReceiveTxn({
      id: 'txn-reverse',
      Qty_Before: 14,
      Qty_Change: -4,
      Qty_After: 10,
      created_at: '2026-12-08T09:00:00.000Z',
      Note: `rollback\n${buildPOReverseKey({ poId: 'po-a1', applyKey: 'SP-001::Store', prevAppliedQty: 14 })}`,
    })

    expect(findStockTxnByReceiveKey([original, reverse], RECEIVE_KEY)).toBeNull()

    const reReceive = pendingReceiveTxn({ id: 'txn-new', created_at: '2026-12-08T10:00:00.000Z' })
    expect(findStockTxnByReceiveKey([original, reverse, reReceive], RECEIVE_KEY)?.id).toBe('txn-new')
  })
})
