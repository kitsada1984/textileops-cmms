import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Purchasing from './Purchasing'
import { SparePartAPI, StockTxnAPI, PurchaseOrderAPI } from '../../api/entities'
import { buildPOReceiveKey } from './purchaseOrderUtils.jsx'

// Regression for B-1 sibling: when a PO receive creates a brand-new spare part
// and the PO save fails, the receive marker (stocktransactions row) references
// the new part's id. Rolling back the part must detach that marker first or the
// server delete guard rejects the delete because ledger history still links it.

const seedOrders = [
  {
    id: 'po-newpart',
    PO_Number: 'PO-2026-NP',
    Part_Code: 'SP-NEW',
    Part_Name_EN: 'New Bearing',
    Qty: 4,
    Status: 'ORDERED',
    Location_Store: 'Store',
    Unit_Price: 100,
    Total_Amount: 400,
  },
]

const { mockState, mockToast } = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  mockState: {
    orders: null,
    parts: [],
    txns: [],
    trace: [],
    seq: 0,
    save: vi.fn(),
    remove: vi.fn(),
    load: vi.fn(),
    claimReceive: vi.fn(),
    releaseReceive: vi.fn(),
  },
}))

function guardError(message) {
  return Object.assign(new Error(message), { status: 409 })
}

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    PurchaseOrderAPI: {
      ...(actual.PurchaseOrderAPI || {}),
      get: vi.fn().mockImplementation(async (id) =>
        (mockState.orders ?? seedOrders).find((o) => (o.id || o._id) === id) || null
      ),
      claimReceive: (...args) => mockState.claimReceive(...args),
      releaseReceive: (...args) => mockState.releaseReceive(...args),
    },
    SparePartAPI: {
      ...(actual.SparePartAPI || {}),
      list: vi.fn().mockImplementation(async () => mockState.parts),
      get: vi.fn().mockImplementation(async (id) =>
        mockState.parts.find((p) => (p.id || p._id) === id) || null
      ),
      create: vi.fn().mockImplementation(async (payload) => {
        mockState.seq += 1
        const created = { id: `sp-${mockState.seq}`, ...payload }
        mockState.parts = [...mockState.parts, created]
        mockState.trace.push(`createPart:${created.id}`)
        return created
      }),
      update: vi.fn().mockImplementation(async (id, payload) => {
        mockState.parts = mockState.parts.map((p) =>
          (p.id || p._id) === id ? { ...p, ...payload } : p
        )
        return { id, ...payload }
      }),
      updateStockCas: vi.fn().mockImplementation(async ({ id, expectedStock, nextStock, status }) => {
        const part = mockState.parts.find((p) => (p.id || p._id) === id)
        if (!part) {
          throw Object.assign(new Error(`ไม่พบอะไหล่รหัส ${id} ในระบบ (อาจถูกลบไปแล้ว)`), { status: 404 })
        }
        const previousPart = { ...part, Stock_Qty: expectedStock }
        mockState.trace.push(`casPart:${id}:${expectedStock}->${nextStock}`)
        mockState.parts = mockState.parts.map((p) =>
          (p.id || p._id) === id ? { ...p, Stock_Qty: nextStock, Status: status } : p
        )
        return {
          data: { ...part, Stock_Qty: nextStock, Status: status },
          previousPart,
          expectedStock,
          nextStock,
        }
      }),
      delete: vi.fn().mockImplementation(async (id) => {
        const part = mockState.parts.find((p) => (p.id || p._id) === id)
        if (!part) {
          throw Object.assign(new Error(`ไม่พบอะไหล่รหัส ${id} ในระบบ (อาจถูกลบไปแล้ว)`), { status: 404 })
        }
        if (Number(part.Stock_Qty ?? 0) !== 0) {
          mockState.trace.push(`deleteRejectedStock:${id}`)
          throw guardError(`ไม่สามารถลบอะไหล่ ${part.Part_Code || id} ที่ยังมีสต็อกคงเหลือได้`)
        }
        const linked = mockState.txns.some((t) => String(t.Part_ID || '') === String(id))
        if (linked) {
          mockState.trace.push(`deleteRejectedLedger:${id}`)
          throw guardError(`ไม่สามารถลบอะไหล่ ${part.Part_Code || id} ที่มีประวัติการเคลื่อนไหวสต็อกได้`)
        }
        mockState.trace.push(`deletePart:${id}`)
        mockState.parts = mockState.parts.filter((p) => (p.id || p._id) !== id)
        return {}
      }),
    },
    StockTxnAPI: {
      ...(actual.StockTxnAPI || {}),
      list: vi.fn().mockImplementation(async () => mockState.txns),
      get: vi.fn().mockImplementation(async (id) =>
        mockState.txns.find((t) => (t.id || t._id) === id) || null
      ),
      create: vi.fn().mockImplementation(async (payload) => {
        mockState.seq += 1
        const created = { id: `txn-${mockState.seq}`, ...payload }
        mockState.txns = [...mockState.txns, created]
        mockState.trace.push(`createTxn:${created.id}`)
        return created
      }),
      update: vi.fn().mockImplementation(async (id, patch) => {
        const existing = mockState.txns.find((t) => (t.id || t._id) === id)
        if (!existing) {
          throw Object.assign(new Error(`ไม่พบข้อมูล ${id} ในระบบ (อาจถูกลบไปแล้ว)`), { status: 404 })
        }
        const updated = { ...existing, ...patch, id }
        mockState.txns = mockState.txns.map((t) => ((t.id || t._id) === id ? updated : t))
        mockState.trace.push(`updateTxn:${id}:Part_ID=${updated.Part_ID ?? 'null'}`)
        return updated
      }),
      delete: vi.fn().mockImplementation(async (id) => {
        mockState.txns = mockState.txns.filter((t) => (t.id || t._id) !== id)
        mockState.trace.push(`deleteTxn:${id}`)
        return {}
      }),
    },
  }
})

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', full_name: 'Test Admin' }, refreshUser: vi.fn() }),
  canAccess: () => true,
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

function pendingNewPartMarker(overrides = {}) {
  return {
    id: 'txn-pending',
    TXN_ID: 'SM-20261218-000001',
    TXN_Type: 'RECEIVE',
    Part_ID: null,
    Part_Code: 'SP-NEW',
    Part_Name_EN: 'New Bearing',
    Qty_Before: 0,
    Qty_Change: 4,
    Qty_After: 4,
    Location_Store: 'Store',
    Note: `อัปเดตสต๊อกจากใบสั่งซื้อ PO-2026-NP (+4)\n${buildPOReceiveKey({
      poId: 'po-newpart',
      applyKey: 'SP-NEW::Store',
      prevAppliedQty: 0,
      targetQty: 4,
    })}`,
    created_at: '2026-12-18T09:00:00.000Z',
    ...overrides,
  }
}

async function submitNewReceivedPO(poNumber) {
  render(
    <MemoryRouter>
      <Purchasing />
    </MemoryRouter>
  )

  fireEvent.click((await screen.findAllByText('สร้างใบสั่งซื้อ'))[0])
  const poInput = await screen.findByDisplayValue(/^PO-/)
  fireEvent.change(poInput, { target: { value: poNumber } })
  const statusSelect = Array.from(document.querySelectorAll('select'))
    .find((s) => Array.from(s.options).some((o) => o.value === 'RECEIVED'))
  fireEvent.change(statusSelect, { target: { value: 'RECEIVED' } })
  const codeInput = screen.getByPlaceholderText('เช่น SP-001...')
  fireEvent.change(codeInput, { target: { value: 'SP-NEW' } })
  const qtyInput = screen.getAllByPlaceholderText('1')[0]
  fireEvent.change(qtyInput, { target: { value: '2' } })
  const priceInput = screen.getAllByPlaceholderText('0.00')[0]
  fireEvent.change(priceInput, { target: { value: '10' } })

  fireEvent.click(screen.getByRole('button', { name: /save/i }))
}

describe('B-1 sibling: PO receive new-part rollback with receive marker', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockState.orders = null
    mockState.parts = []
    mockState.txns = []
    mockState.trace = []
    mockState.seq = 0
    mockState.save.mockReset()
    mockState.remove.mockReset().mockResolvedValue({})
    mockState.load.mockReset().mockResolvedValue([])
    mockState.claimReceive.mockReset().mockResolvedValue({ claimed: true, supported: true })
    mockState.releaseReceive.mockReset().mockResolvedValue({ released: true, supported: true })
    mockToast.success.mockReset()
    mockToast.error.mockReset()
    mockToast.warning.mockReset()
    mockToast.info.mockReset()
    window.print = vi.fn()
    window.confirm = vi.fn().mockReturnValue(true)
  })

  it('quick receive conflict detaches the marker and deletes the new part, then retry recovers once', async () => {
    mockState.save.mockRejectedValueOnce(
      Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'RECORD_CONFLICT' })
    )

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith(
        'ใบสั่งซื้อถูกแก้ไขระหว่างรับสินค้า',
        expect.stringContaining('ยอดสต็อกที่รับไปแล้วถูกคืนกลับ')
      )
    })
    expect(mockState.parts).toEqual([])
    expect(mockState.txns).toHaveLength(1)
    expect(mockState.txns[0].Part_ID ?? null).toBeNull()

    const detachIndex = mockState.trace.findIndex(
      (line) => line.startsWith('updateTxn:') && line.endsWith('Part_ID=null')
    )
    const deleteIndex = mockState.trace.findIndex((line) => line.startsWith('deletePart:'))
    expect(detachIndex).toBeGreaterThanOrEqual(0)
    expect(deleteIndex).toBeGreaterThan(detachIndex)

    // Retry after the rollback must find the detached marker, recreate the part
    // once, reuse the same ledger row, and save the PO.
    mockState.save.mockResolvedValue({ id: 'po-newpart', Status: 'RECEIVED' })
    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันรับของ/ }))

    await waitFor(() => {
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po-newpart', Status: 'RECEIVED' })
      )
    })
    expect(mockState.parts).toHaveLength(1)
    expect(mockState.parts[0].Stock_Qty).toBe(4)
    expect(mockState.txns).toHaveLength(1)
    expect(mockState.txns[0].Part_ID).toBe(mockState.parts[0].id)
    expect(StockTxnAPI.create).toHaveBeenCalledTimes(1)
  })

  it('quick receive conflict on the recovery path deletes the recreated part after detaching marker', async () => {
    mockState.txns = [pendingNewPartMarker()]
    mockState.save.mockRejectedValueOnce(
      Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'RECORD_CONFLICT' })
    )

    await openQuickReceiveAndConfirm()

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith(
        'ใบสั่งซื้อถูกแก้ไขระหว่างรับสินค้า',
        expect.stringContaining('ยอดสต็อกที่รับไปแล้วถูกคืนกลับ')
      )
    })
    expect(mockState.parts).toEqual([])
    expect(mockState.txns).toHaveLength(1)
    expect(mockState.txns[0].Part_ID ?? null).toBeNull()
  })

  it('creates a new part with its opening stock in one receive write for a new RECEIVED PO', async () => {
    mockState.orders = []
    mockState.save.mockResolvedValue({ id: 'po-rec-atomic', Status: 'RECEIVED' })

    await submitNewReceivedPO('PO-REC-ATOMIC')

    await waitFor(() => {
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ Status: 'RECEIVED' })
      )
    })
    expect(SparePartAPI.create).toHaveBeenCalledTimes(1)
    expect(SparePartAPI.create).toHaveBeenCalledWith(
      expect.objectContaining({ Part_Code: 'SP-NEW', Stock_Qty: 2 })
    )
    expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
    expect(mockState.parts).toHaveLength(1)
    expect(mockState.parts[0].Stock_Qty).toBe(2)
  })

  it('failed new RECEIVED PO removes the draft, new part, and pending marker', async () => {
    mockState.orders = []
    mockState.save
      .mockResolvedValueOnce({ id: 'po-draft-np' })
      .mockRejectedValueOnce(new Error('receive save failed'))

    await submitNewReceivedPO('PO-REC-NEW-PART')

    await waitFor(() => {
      expect(mockState.remove).toHaveBeenCalledWith('po-draft-np')
    })
    expect(mockState.parts).toEqual([])
    expect(mockState.txns).toEqual([])
    expect(StockTxnAPI.delete).toHaveBeenCalled()
    expect(mockToast.error).toHaveBeenCalledWith('เกิดข้อผิดพลาด', 'receive save failed')
  })

  it('failed new RECEIVED PO cleans up the draft and pending marker when part creation fails', async () => {
    mockState.orders = []
    mockState.save.mockResolvedValueOnce({ id: 'po-draft-stockfail' })
    SparePartAPI.create.mockRejectedValueOnce(new Error('stock write failed'))

    await submitNewReceivedPO('PO-REC-STOCK-FAIL')

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
    })
    const errorText = mockToast.error.mock.calls.flat().join(' ')
    expect(errorText).toContain('stock write failed')
    expect(errorText).not.toContain('คืนสต็อกไม่สำเร็จ')
    expect(mockState.remove).toHaveBeenCalledWith('po-draft-stockfail')
    expect(mockState.parts).toEqual([])
    expect(mockState.txns).toEqual([])
  })
})
