import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Purchasing from './Purchasing'
import {
  appendPOMetaToNote,
  allocatePOAppliedQtyByKey,
  isSamePOPartIdentity,
  resolvePOAppliedKeyReconciliation,
} from './purchaseOrderUtils.jsx'
import { SparePartAPI, StockTxnAPI } from '../../api/entities'

// Regression (Batch 2 / B2): the applied quantity of a partially received PO
// line is keyed by `Part_Code::Location_Store`. Moving only the warehouse used
// to make the old key look like a deleted line, so the edit reversed received
// stock and erased the applied metadata. A warehouse-only change must re-key
// the metadata, while a real part-identity change must be refused before any
// stock write.

const { mockState, mockToast } = vi.hoisted(() => ({
  mockState: {
    orders: [],
    parts: [],
    perms: { canAdd: true, canEdit: true, canDelete: true },
    user: { role: 'admin', full_name: 'Admin' },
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
      update: vi.fn(async (id, payload) => ({ id, ...payload })),
      create: vi.fn(async (payload) => ({ id: 'sp-new', ...payload })),
    },
    StockTxnAPI: {
      create: vi.fn(async (p) => ({ id: 'txn-new', ...p })),
    },
  }
})

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockState.user, refreshUser: vi.fn() }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => mockState.perms,
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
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

const prevPo = { id: 'po-rekey', PO_Number: 'PO-REKEY', Status: 'ORDERED', Location_Store: 'Store' }

describe('PO partial receive re-key on warehouse change', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockState.perms = { canAdd: true, canEdit: true, canDelete: true }
    mockState.user = { role: 'admin', full_name: 'Admin' }
    mockState.claimReceive.mockResolvedValue({ claimed: true, supported: true })
    mockState.releaseReceive.mockResolvedValue({})
    mockState.parts = [
      { id: 'sp-store', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 6 },
      { id: 'sp-gmk3', Part_Code: 'SP-001', Location_Store: 'GMK3', Stock_Qty: 0 },
    ]
    mockState.orders = [
      {
        id: 'po-rekey',
        PO_Number: 'PO-REKEY',
        Status: 'ORDERED',
        Location_Store: 'Store',
        Items: JSON.stringify([
          { id: 'line-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing', Location_Store: 'Store', Qty: 10, UnitPrice: 100 },
        ]),
        Note: appendPOMetaToNote('', { appliedItems: JSON.stringify({ 'SP-001::Store': 4 }) }),
      },
    ]
  })

  it('re-keys the applied entry when only the warehouse changes on a partially received line', async () => {
    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไขใบสั่งซื้อ'))[0])
    fireEvent.change(await screen.findByLabelText('คลังปลายทาง'), { target: { value: 'GMK3' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(mockState.save).toHaveBeenCalled()
    })
    // Metadata-only: no stock write, no ledger row.
    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    const payload = mockState.save.mock.calls[0][0]
    expect(payload).toEqual(expect.objectContaining({ Status: 'ORDERED' }))
    expect(payload.Note).toContain('"SP-001::GMK3":4')
    expect(payload.Note).not.toContain('"SP-001::Store"')
    expect(mockToast.success).toHaveBeenCalled()
  })

  it('refuses to change the part identity of a line that has applied stock', () => {
    const { blocked, rekeys } = resolvePOAppliedKeyReconciliation({
      appliedItems: { 'SP-001::Store': 4 },
      prevItems: [{ id: 'line-1', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 10 }],
      prevPo,
      nextItems: [{ id: 'line-1', Part_Code: 'SP-002', Location_Store: 'Store', Qty: 10 }],
      nextPo: prevPo,
    })

    expect(blocked?.code).toBe('PO_APPLIED_PART_CHANGED')
    expect(rekeys).toEqual([])
  })

  it('blocks an ambiguous move when duplicate lines share the old key and only one moves', () => {
    const { blocked } = resolvePOAppliedKeyReconciliation({
      appliedItems: { 'SP-001::Store': 4 },
      prevItems: [
        { id: 'line-1', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 10 },
        { id: 'line-2', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 10 },
      ],
      prevPo,
      nextItems: [
        { id: 'line-1', Part_Code: 'SP-001', Location_Store: 'GMK3', Qty: 10 },
        { id: 'line-2', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 10 },
      ],
      nextPo: prevPo,
    })

    expect(blocked?.code).toBe('PO_APPLIED_KEY_AMBIGUOUS')
  })

  it('blocks a warehouse move that also reduces qty below the applied qty', () => {
    const { blocked } = resolvePOAppliedKeyReconciliation({
      appliedItems: { 'SP-001::Store': 10 },
      prevItems: [{ id: 'line-1', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 10 }],
      prevPo,
      nextItems: [{ id: 'line-1', Part_Code: 'SP-001', Location_Store: 'GMK3', Qty: 4 }],
      nextPo: prevPo,
    })

    expect(blocked?.code).toBe('PO_APPLIED_QTY_REDUCED')
  })

  it('re-keys a legacy bare applied key when its only line moves warehouse', () => {
    const { blocked, rekeys } = resolvePOAppliedKeyReconciliation({
      appliedItems: { 'SP-001': 4 },
      prevItems: [{ id: 'line-1', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 10 }],
      prevPo,
      nextItems: [{ id: 'line-1', Part_Code: 'SP-001', Location_Store: 'GMK3', Qty: 10 }],
      nextPo: prevPo,
    })

    expect(blocked).toBeNull()
    expect(rekeys).toEqual([
      { prevKey: 'SP-001', targetKey: 'SP-001::GMK3', appliedQty: 4, partCode: 'SP-001' },
    ])
  })

  it('does not re-key a legacy bare applied key when the line did not change', () => {
    const { blocked, rekeys } = resolvePOAppliedKeyReconciliation({
      appliedItems: { 'SP-001': 4 },
      prevItems: [{ id: 'line-1', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 10 }],
      prevPo,
      nextItems: [{ id: 'line-1', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 10 }],
      nextPo: prevPo,
    })

    expect(blocked).toBeNull()
    expect(rekeys).toEqual([])
  })

  it('isSamePOPartIdentity compares trimmed, case-insensitive part codes', () => {
    expect(isSamePOPartIdentity(' sp-001 ', 'SP-001')).toBe(true)
    expect(isSamePOPartIdentity('SP-001', 'SP-002')).toBe(false)
  })

  it('allocatePOAppliedQtyByKey allocates greedily in line order', () => {
    const items = [{ id: 'line-1', Qty: 3 }, { id: 'line-2', Qty: 5 }]
    expect(allocatePOAppliedQtyByKey(items, 6)).toEqual([
      { item: items[0], allocated: 3, remaining: 0 },
      { item: items[1], allocated: 3, remaining: 2 },
    ])
  })
})
