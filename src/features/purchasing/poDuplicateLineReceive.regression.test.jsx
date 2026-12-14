import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Purchasing from './Purchasing'
import { SparePartAPI } from '../../api/entities'
import { appendPOMetaToNote, getPOAppliedItems } from './purchaseOrderUtils.jsx'

// Regression (B12): two PO lines with the same Part_Code + Location_Store share
// one applied-quantity key. The quick-receive table must keep one checkbox per
// PO line so a single duplicate line can be received on its own, while the
// stored applied map stays keyed by `Part_Code::Location_Store`.

const DUPLICATE_PO = {
  id: 'po-dup',
  PO_Number: 'PO-DUP',
  Status: 'ORDERED',
  Location_Store: 'Store',
  Items: JSON.stringify([
    { id: 'line-1', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 5, UnitPrice: 10 },
    { id: 'line-2', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 5, UnitPrice: 10 },
  ]),
}

const { seedOrders, mockState, mockToast } = vi.hoisted(() => ({
  seedOrders: [],
  mockState: {
    orders: null,
    parts: [],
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

async function openQuickReceive() {
  render(
    <MemoryRouter>
      <Purchasing />
    </MemoryRouter>
  )
  const quickReceiveBtn = await screen.findByTitle('รับของเข้าสต็อก (ใส่วันที่รับวันนี้อัตโนมัติ)')
  fireEvent.click(quickReceiveBtn)
}

function savedNoteFromLastSave() {
  const calls = mockState.save.mock.calls
  expect(calls.length).toBeGreaterThan(0)
  return String(calls[calls.length - 1][0]?.Note || '')
}

describe('PO duplicate line quick receive', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    SparePartAPI.update.mockImplementation((id, payload) => Promise.resolve({ id, ...payload }))
    mockState.orders = [DUPLICATE_PO]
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

  it('receives only the selected duplicate line', async () => {
    await openQuickReceive()

    fireEvent.click(await screen.findByLabelText('เลือกรับรายการที่ 2'))
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันรับของ/ }))

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-1',
        expect.objectContaining({ Stock_Qty: 15 })
      )
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ Status: 'ORDERED' })
      )
      expect(getPOAppliedItems({ Note: savedNoteFromLastSave() })).toEqual({ 'SP-001::Store': 5 })
    })
    expect(mockToast.success).toHaveBeenCalledWith(
      'รับสินค้าเข้าสต็อกบางส่วนแล้ว',
      expect.any(String)
    )
  })

  it('receives the last outstanding duplicate line and marks the PO received', async () => {
    mockState.orders = [
      {
        ...DUPLICATE_PO,
        Note: appendPOMetaToNote('', {
          appliedItems: JSON.stringify({ 'SP-001::Store': 5 }),
        }),
      },
    ]
    mockState.parts = [{ ...mockState.parts[0], Stock_Qty: 15 }]

    await openQuickReceive()

    expect(await screen.findByLabelText('เลือกรับรายการที่ 1')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันรับของ/ }))

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-1',
        expect.objectContaining({ Stock_Qty: 20 })
      )
      expect(mockState.save).toHaveBeenCalledWith(
        expect.objectContaining({ Status: 'RECEIVED' })
      )
      expect(getPOAppliedItems({ Note: savedNoteFromLastSave() })).toEqual({ 'SP-001::Store': 10 })
    })
  })
})
