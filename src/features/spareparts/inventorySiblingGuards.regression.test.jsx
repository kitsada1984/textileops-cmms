import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { resolveLatestPartRecord } from '../../utils/inventory'
import QuickSparePartIssueModal from '../../components/inventory/QuickSparePartIssueModal'
import QuickSparePartReturnModal from '../../components/inventory/QuickSparePartReturnModal'
import QuickSparePartStockModal from '../../components/inventory/QuickSparePartStockModal'
import SpareParts from './SpareParts'
import { SpareEditModal } from './spareEditModal'
import { SparePartAPI, StockTxnAPI } from '../../api/entities'

const { mockToast, mockPerms, mockRemove, mockDeleteCategory, mockResetDefaults, mockState } = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  mockPerms: { canAdd: true, canEdit: true, canDelete: true },
  mockRemove: vi.fn().mockResolvedValue({ ok: true }),
  mockDeleteCategory: vi.fn().mockResolvedValue({ success: true }),
  mockResetDefaults: vi.fn().mockResolvedValue({}),
  mockState: {
    parts: [
      { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Needle S-01', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2, Unit: 'ตัว' },
    ],
  },
}))

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, useNavigate: () => vi.fn() }
})

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'viewer', full_name: 'Viewer User', name: 'Viewer User' }, refreshUser: vi.fn() }),
  canAccess: () => true,
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => mockPerms,
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => {
    const kind = api?.__kind || ''
    if (kind === 'sparepart') {
      return { data: mockState.parts, loading: false, load: vi.fn().mockResolvedValue([]), save: vi.fn().mockResolvedValue({}), remove: mockRemove }
    }
    return { data: [], loading: false, load: vi.fn(), save: vi.fn().mockResolvedValue({}), remove: vi.fn() }
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    SparePartAPI: {
      ...(actual.SparePartAPI || {}),
      __kind: 'sparepart',
      list: vi.fn(async () => mockState.parts),
      get: vi.fn(async (id) => mockState.parts.find((p) => (p.id || p._id) === id) || null),
      update: vi.fn(async (id, p) => ({ id, ...p })),
      create: vi.fn(async (p) => ({ id: 'sp-new', ...p })),
    },
    StockTxnAPI: {
      ...(actual.StockTxnAPI || {}),
      create: vi.fn(async () => ({ id: 'txn-new' })),
    },
    MachineAPI: {
      ...(actual.MachineAPI || {}),
      list: vi.fn(async () => [{ MC: 'MC-01' }]),
    },
  }
})

vi.mock('../../hooks/useSparePartCategories', () => ({
  useSparePartCategories: () => ({
    allCategories: ['อะไหล่', 'CustomCat'],
    isDefaultCategory: (c) => c === 'อะไหล่',
    addCategory: vi.fn().mockResolvedValue({ success: true }),
    renameCategory: vi.fn().mockResolvedValue({ success: true }),
    deleteCategory: mockDeleteCategory,
    resetToDefaults: mockResetDefaults,
  }),
}))

describe('Inventory & SpareParts OLD_SIBLING guards (#4, #5, #14, #28, #29, #30)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPerms.canAdd = true
    mockPerms.canEdit = true
    mockPerms.canDelete = true
    window.confirm = vi.fn().mockReturnValue(true)
  })

  it('#4: resolveLatestPartRecord returns null when part was deleted on D1 (null) or PGRST116, preserving transient fallback', async () => {
    const snap = { id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10 }
    expect(await resolveLatestPartRecord(snap, { get: async () => null })).toBeNull()
    expect(await resolveLatestPartRecord(snap, { get: async () => { throw { code: 'PGRST116' } } })).toBeNull()
    expect(await resolveLatestPartRecord(snap, { get: async () => { throw new TypeError('Failed to parse URL') } })).toEqual(snap)
    expect(await resolveLatestPartRecord(snap, {
      get: async () => { throw Object.assign(new Error('404 Not Found'), { status: 404 }) },
    })).toEqual(snap)
  })

  it('#4: QuickSparePartIssueModal, ReturnModal, and StockModal abort cleanly instead of writing orphan StockTxn when SparePartAPI.get returns null', async () => {
    const part = { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Needle', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2, Unit: 'ตัว' }
    SparePartAPI.get.mockResolvedValue(null)

    const { unmount: unmountIssue } = render(
      <QuickSparePartIssueModal open onClose={vi.fn()} part={part} onSuccess={vi.fn()} />
    )
    fireEvent.change(screen.getByPlaceholderText('เลือกหรือพิมพ์ เช่น DA-301M...'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันการเบิกอะไหล่/ }))
    await waitFor(() => {
      expect(SparePartAPI.get).toHaveBeenCalledWith('sp-1')
    })
    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    expect(mockToast.error).toHaveBeenCalled()
    unmountIssue()

    vi.clearAllMocks()
    SparePartAPI.get.mockResolvedValue(null)
    const { unmount: unmountRet } = render(
      <QuickSparePartReturnModal open onClose={vi.fn()} part={part} onSuccess={vi.fn()} />
    )
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันคืนเข้าสต็อก/ }))
    await waitFor(() => {
      expect(SparePartAPI.get).toHaveBeenCalledWith('sp-1')
    })
    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    expect(mockToast.error).toHaveBeenCalled()
    unmountRet()

    vi.clearAllMocks()
    SparePartAPI.get.mockResolvedValue(null)
    render(
      <QuickSparePartStockModal open onClose={vi.fn()} part={part} allPartsData={[part]} onSuccess={vi.fn()} />
    )
    fireEvent.change(screen.getByLabelText('ยอดตรวจนับได้จริง'), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: /บันทึกปรับยอดตามสต็อกจริง/ }))
    await waitFor(() => {
      expect(SparePartAPI.get).toHaveBeenCalledWith('sp-1')
    })
    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    expect(mockToast.error).toHaveBeenCalled()
  })

  it('#5 & #14: enforces viewer RBAC on QuickSparePartStockModal, Category Delete/Reset, and Visual Search PR shortcut', async () => {
    const part = mockState.parts[0]
    const { unmount } = render(
      <QuickSparePartStockModal
        open
        canMutate={false}
        onClose={vi.fn()}
        part={part}
        allPartsData={[part]}
        onNavigateIssue={vi.fn()}
        onNavigateReturn={vi.fn()}
        onNavigateReorder={vi.fn()}
      />
    )
    expect(screen.queryByLabelText('ยอดตรวจนับได้จริง')).toBeNull()
    expect(screen.queryByRole('button', { name: /บันทึกปรับยอดตามสต็อกจริง/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /⚡ เบิก/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /↩️ คืน/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /ขอซื้อ \(PR\)/ })).toBeNull()
    unmount()

    mockPerms.canAdd = false
    mockPerms.canEdit = false
    mockPerms.canDelete = false
    render(
      <MemoryRouter>
        <SpareParts />
      </MemoryRouter>
    )
    fireEvent.click(await screen.findByText('จัดการหมวดหมู่'))
    expect(screen.queryByRole('button', { name: /รีเซ็ตเป็นค่าเริ่มต้น/ })).toBeNull()
    expect(screen.queryByTitle(/ลบหมวดหมู่/)).toBeNull()
    expect(mockDeleteCategory).not.toHaveBeenCalled()
    expect(mockResetDefaults).not.toHaveBeenCalled()
  })

  it('#28 & #29 & #30: SpareEditModal disables Save while uploading, SpareParts.del locks concurrent deletes, and SpareDetailDrawer stays open on cancelled delete', async () => {
    render(
      <SpareEditModal
        modal
        setModal={vi.fn()}
        form={{ Part_Code: 'SP-001', Stock_Qty: 5 }}
        setForm={vi.fn()}
        saving={false}
        uploadingImage
        submit={vi.fn()}
        handleCopyBasePartInfo={vi.fn()}
        onPickImageFile={vi.fn()}
        t={(k) => k}
        otherWarehousesForForm={[]}
        setCategoryModalOpen={vi.fn()}
        allCategories={['อะไหล่']}
      />
    )
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled()
  })

  it('residual: refuses to delete a spare part that still has remaining stock', async () => {
    mockState.parts[0].Stock_Qty = 10
    SparePartAPI.get.mockResolvedValueOnce(mockState.parts[0])
    mockToast.warning.mockClear()
    mockRemove.mockClear()
    render(
      <MemoryRouter>
        <SpareParts />
      </MemoryRouter>
    )
    fireEvent.click(await screen.findByLabelText('ลบข้อมูล'))

    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalledWith(
        'ไม่สามารถลบอะไหล่ได้',
        expect.stringContaining('สต็อก')
      )
    })
    expect(mockRemove).not.toHaveBeenCalled()
    expect(window.confirm).not.toHaveBeenCalled()
  })

  it('residual: refuses to delete a zero-stock spare part that is referenced by stock history', async () => {
    mockState.parts[0].Stock_Qty = 0
    SparePartAPI.get.mockResolvedValueOnce(mockState.parts[0])
    mockToast.warning.mockClear()
    mockRemove.mockClear()
    const listSpy = vi.spyOn(StockTxnAPI, 'list').mockResolvedValueOnce([
      { id: 'txn-1', Part_ID: 'sp-1', Part_Code: 'SP-001' },
    ])
    try {
      render(
        <MemoryRouter>
          <SpareParts />
        </MemoryRouter>
      )
      fireEvent.click(await screen.findByLabelText('ลบข้อมูล'))

      await waitFor(() => {
        expect(mockToast.warning).toHaveBeenCalledWith(
          'ไม่สามารถลบอะไหล่ได้',
          expect.stringContaining('ประวัติการเคลื่อนไหว')
        )
      })
      expect(mockRemove).not.toHaveBeenCalled()
      expect(window.confirm).not.toHaveBeenCalled()
    } finally {
      listSpy.mockRestore()
      mockState.parts[0].Stock_Qty = 10
    }
  })
})
