import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Purchasing from './Purchasing'
import {
  buildQuickReceivePayload,
  appendPOMetaToNote,
  getPOAppliedItems,
  getItemAppliedInfo,
  isPOItemFullyApplied,
} from './purchaseOrderUtils.jsx'
import { SparePartAPI } from '../../api/entities'

const { mockState, mockToast } = vi.hoisted(() => ({
  mockState: {
    orders: [],
    parts: [],
    perms: { canAdd: true, canEdit: true, canDelete: true },
    user: { role: 'admin', full_name: 'Admin' },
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
      get: vi.fn(async (id) => mockState.orders.find((o) => (o.id || o._id) === id) || null),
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

describe('Purchasing OLD bugs #15 & #16 regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockState.perms = { canAdd: true, canEdit: true, canDelete: true }
    mockState.user = { role: 'admin', full_name: 'Admin' }
    mockState.parts = [
      {
        id: 'sp-1',
        Part_Code: 'SP-01',
        Part_Name_EN: 'Valve',
        Location_Store: 'GMK1',
        Stock_Qty: 20,
        Min_Qty: 2,
      },
    ]
    mockState.orders = [
      {
        id: 'po-15',
        PO_Number: 'PO-015',
        Status: 'ORDERED',
        Location_Store: 'GMK1',
        Items: JSON.stringify([
          { Part_Code: 'SP-01', Part_Name_EN: 'Valve', Location_Store: 'GMK1', Qty: 10, UnitPrice: 100 },
        ]),
        Note: appendPOMetaToNote('', {
          appliedItems: JSON.stringify({ 'SP-01::GMK1': 10 }),
        }),
      },
    ]
  })

  it('#15: editing ORDERED PO to reduce Qty below already-applied stock rolls back excess stock & updates appliedItems', async () => {
    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไขใบสั่งซื้อ'))[0])
    const qtyInput = (await screen.findAllByDisplayValue('10'))[0]
    fireEvent.change(qtyInput, { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-1',
        expect.objectContaining({ Stock_Qty: 14 })
      )
    })
    const savedPayload = mockState.save.mock.calls.at(-1)[0]
    expect(getPOAppliedItems({ Note: savedPayload.Note })).toEqual({ 'SP-01::GMK1': 4 })
  })

  it('#16a: buildQuickReceivePayload does not cross-match bare Part_Code key against a different warehouse key', () => {
    const po = {
      id: 'po-dup',
      PO_Number: 'PO-DUP',
      Status: 'ORDERED',
      Location_Store: '',
      Items: JSON.stringify([
        { Part_Code: 'BOLT-10', Location_Store: '', Qty: 5 },
        { Part_Code: 'BOLT-10', Location_Store: 'GMK1', Qty: 3 },
      ]),
      Note: '',
    }
    const nextPo = buildQuickReceivePayload({
      po,
      receivedDate: '2026-12-07',
      selectedItemCodes: ['BOLT-10'],
    })
    expect(nextPo.Status).toBe('ORDERED')
    expect(nextPo.Note).toContain('(1/2 รายการ)')
  })

  it('OS-2a: getItemAppliedInfo and isPOItemFullyApplied do not cross-match bare Part_Code key against warehouse-located items', () => {
    const po = {
      id: 'po-dup2',
      Status: 'ORDERED',
      Location_Store: '',
      Items: JSON.stringify([
        { Part_Code: 'BOLT-10', Location_Store: '', Qty: 5 },
        { Part_Code: 'BOLT-10', Location_Store: 'GMK1', Qty: 3 },
      ]),
    }
    const appliedItems = { 'BOLT-10': 5 }
    const gmk1Item = { Part_Code: 'BOLT-10', Location_Store: 'GMK1', Qty: 3 }

    expect(getItemAppliedInfo(appliedItems, gmk1Item, po)).toEqual({ key: 'BOLT-10::GMK1', qty: 0 })
    expect(isPOItemFullyApplied(appliedItems, gmk1Item, po)).toBe(false)
  })

  it('OS-2b: editing ORDERED PO to delete bare item does not cross-rollback located sibling warehouse, and delete resolves bare targetLoc first', async () => {
    mockState.parts = [
      { id: 'sp-unloc', Part_Code: 'BOLT-10', Location_Store: '', Stock_Qty: 20, Min_Qty: 1 },
      { id: 'sp-gmk1', Part_Code: 'BOLT-10', Location_Store: 'GMK1', Stock_Qty: 50, Min_Qty: 1 },
    ]
    const poMixed = {
      id: 'po-mix',
      PO_Number: 'PO-MIX',
      Status: 'ORDERED',
      Location_Store: '',
      Items: JSON.stringify([
        { Part_Code: 'BOLT-10', Part_Name_EN: 'Bolt', Location_Store: 'GMK1', Qty: 3, UnitPrice: 10 },
        { Part_Code: 'BOLT-10', Part_Name_EN: 'Bolt', Location_Store: '', Qty: 5, UnitPrice: 10 },
      ]),
      Note: appendPOMetaToNote('', { appliedItems: JSON.stringify({ 'BOLT-10': 5 }) }),
    }
    mockState.orders = [poMixed]

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    // Delete/Cancel PO -> resolvePORollbackPlan must target unlocated sp-unloc (-5), NOT sp-gmk1 (even though GMK1 item is index 0)
    const delBtn = (await screen.findAllByTitle('ลบใบสั่งซื้อ'))[0]
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    fireEvent.click(delBtn)

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-unloc',
        expect.objectContaining({ Stock_Qty: 15 })
      )
    })
    expect(SparePartAPI.update).not.toHaveBeenCalledWith('sp-gmk1', expect.anything())
  })

  it('OS-2c: editing ORDERED PO removing unlocated item while keeping located sibling rolls back unlocated warehouse instead of adjusting located warehouse', async () => {
    mockState.parts = [
      { id: 'sp-unloc', Part_Code: 'BOLT-10', Location_Store: '', Stock_Qty: 20, Min_Qty: 1 },
      { id: 'sp-gmk1', Part_Code: 'BOLT-10', Location_Store: 'GMK1', Stock_Qty: 50, Min_Qty: 1 },
    ]
    const poMixed = {
      id: 'po-mix-edit',
      PO_Number: 'PO-MIX-EDIT',
      Status: 'ORDERED',
      Location_Store: '',
      Items: JSON.stringify([
        { Part_Code: 'BOLT-10', Part_Name_EN: 'Bolt', Location_Store: '', Qty: 5, UnitPrice: 10 },
        { Part_Code: 'BOLT-10', Part_Name_EN: 'Bolt', Location_Store: 'GMK1', Qty: 3, UnitPrice: 10 },
      ]),
      Note: appendPOMetaToNote('', { appliedItems: JSON.stringify({ 'BOLT-10': 5 }) }),
    }
    mockState.orders = [poMixed]

    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไขใบสั่งซื้อ'))[0])
    const removeItemBtns = await screen.findAllByTitle('ลบรายการนี้')
    fireEvent.click(removeItemBtns[0])
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-unloc',
        expect.objectContaining({ Stock_Qty: 15 })
      )
    })
    expect(SparePartAPI.update).not.toHaveBeenCalledWith('sp-gmk1', expect.anything())
  })

  it('A-27: a delete-permitted user without edit permission can still delete a PO', async () => {
    mockState.perms = { canAdd: false, canEdit: false, canDelete: true }
    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    const delBtn = (await screen.findAllByTitle('ลบใบสั่งซื้อ'))[0]
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    fireEvent.click(delBtn)

    await waitFor(() => {
      expect(mockState.remove).toHaveBeenCalledWith('po-15')
    })
    expect(mockToast.success).toHaveBeenCalledWith('ลบใบสั่งซื้อสำเร็จ')
  })

  it('A-28: changing a PO line part code resolves the part from the same warehouse, not another warehouse', async () => {
    mockState.parts = [
      { id: 'sp-store', Part_Code: 'SP-WH', Part_Name_EN: 'Store Part', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 1, Unit_Price: 100 },
      { id: 'sp-gmk', Part_Code: 'SP-WH', Part_Name_EN: 'GMK Part', Location_Store: 'GMK1', Stock_Qty: 10, Min_Qty: 1, Unit_Price: 250 },
    ]
    mockState.orders = [{
      id: 'po-loc',
      PO_Number: 'PO-LOC-1',
      Status: 'ORDERED',
      Location_Store: 'GMK1',
      Items: JSON.stringify([
        { Part_Code: 'SP-OLD', Part_Name_EN: 'Old', Location_Store: 'GMK1', Qty: 2, UnitPrice: 10 },
      ]),
    }]
    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไขใบสั่งซื้อ'))[0])
    const partCodeInput = await screen.findByDisplayValue('SP-OLD')
    fireEvent.change(partCodeInput, { target: { value: 'SP-WH' } })
    await waitFor(() => {
      expect(screen.getByDisplayValue('250')).toBeInTheDocument()
    })
    expect(screen.getAllByDisplayValue('GMK1').length).toBeGreaterThan(0)
  })

  it('OLD-2: Purchasing.updateSparePartStock preserves ImageFingerprint and ImageEmbedding inside SparePart.Remark', async () => {
    mockState.parts = [
      {
        id: 'sp-emb',
        Part_Code: 'SP-01',
        Part_Name_EN: 'Valve',
        Location_Store: 'GMK1',
        Stock_Qty: 20,
        Min_Qty: 2,
        Remark: 'อะไหล่แท้\nImageUrl: https://img.test/a.jpg\nImageFingerprint: fp-123\nImageEmbedding: [0.1,0.2,0.3]',
      },
    ]
    render(
      <MemoryRouter>
        <Purchasing />
      </MemoryRouter>
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไขใบสั่งซื้อ'))[0])
    const qtyInput = (await screen.findAllByDisplayValue('10'))[0]
    fireEvent.change(qtyInput, { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-emb',
        expect.objectContaining({
          Remark: expect.stringContaining('ImageFingerprint: fp-123'),
        })
      )
    })
    const updatedRemark = SparePartAPI.update.mock.calls[0][1].Remark
    expect(updatedRemark).toContain('ImageEmbedding: [0.1,0.2,0.3]')
  })

  it('OLD-1: Purchasing blocks autoOpen Create modal when canAdd is false', () => {
    mockState.perms = { canAdd: false, canEdit: false, canDelete: false }
    mockState.user = { role: 'user', full_name: 'Viewer-like Buyer' }

    render(
      <MemoryRouter>
        <Purchasing
          initialLocationState={{ autoOpen: true, partCode: 'SP-01', partName: 'Valve', qty: 2 }}
          onConsumeInitialState={vi.fn()}
        />
      </MemoryRouter>
    )

    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument()
  })
})
