import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import SpareParts from './SpareParts'
import { SparePartAPI, StockTxnAPI } from '../../api/entities'

// Characterization tests: lock SpareParts stats behavior before
// splitting presentational blocks out of the main component.

const seedParts = [
  { id: 'p1', Part_Code: 'SP-001', Part_Name_EN: 'Needle S-01', Part_Name: 'เข็ม S-01', Stock_Qty: 10, Min_Qty: 2, Unit_Price: 100 },
  { id: 'p2', Part_Code: 'SP-002', Part_Name_EN: 'Needle D-01', Part_Name: 'เข็ม D-01', Stock_Qty: 0, Min_Qty: 5, Unit_Price: 200 },
  { id: 'p3', Part_Code: 'SP-003', Part_Name_EN: 'Belt X-01', Part_Name: 'สายพาน X-01', Stock_Qty: 3, Min_Qty: 1, Unit_Price: 5500, ImageUrl: 'https://drive.google.com/file/d/abc', Remark: 'ของแท้ เบิกศูนย์\nImageUrl: https://drive.google.com/file/d/abc' },
]

const { saveMock, toastWarningMock, toastErrorMock, perms } = vi.hoisted(() => ({
  saveMock: vi.fn(),
  toastWarningMock: vi.fn(),
  toastErrorMock: vi.fn(),
  perms: { canAdd: true, canEdit: true, canDelete: true },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    SparePartAPI: {
      ...(actual.SparePartAPI || {}),
      get: vi.fn(),
    },
    StockTxnAPI: {
      create: vi.fn().mockResolvedValue({ id: 'txn-auto' }),
    },
  }
})

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, useNavigate: () => vi.fn() }
})

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', full_name: 'Test Admin' }, refreshUser: vi.fn() }),
  canAccess: () => true,
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: toastErrorMock,
    warning: toastWarningMock,
    info: vi.fn(),
  }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ ...perms }),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: () => ({
    data: seedParts,
    loading: false,
    load: vi.fn().mockResolvedValue([]),
    save: saveMock,
    remove: vi.fn(),
  }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

describe('SpareParts characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    toastErrorMock.mockReset()
    SparePartAPI.get.mockResolvedValue(seedParts[0])
    if (!vi.isMockFunction(SparePartAPI.updateStockCas)) {
      vi.spyOn(SparePartAPI, 'updateStockCas')
    }
    SparePartAPI.updateStockCas.mockResolvedValue({
      data: { ...seedParts[0], Stock_Qty: 15 },
      previousPart: { ...seedParts[0], Stock_Qty: 10 },
      expectedStock: 10,
      nextStock: 15,
      txnApplied: true,
      txnId: 'txn-atomic',
    })
    window.print = vi.fn()
    perms.canAdd = true
    perms.canEdit = true
    perms.canDelete = true
  })

  it('shows stats summary computed from seeded parts', async () => {
    render(<SpareParts />)

    expect(await screen.findAllByText('รายการอะไหล่ทั้งหมด')).not.toHaveLength(0)
    expect(screen.getAllByText('มูลค่าสต๊อกรวม').length).toBeGreaterThan(0)
  })

  it('opens the add/edit modal from the add button', async () => {
    render(<SpareParts />)
    await screen.findAllByText('รายการอะไหล่ทั้งหมด')

    fireEvent.click(screen.getByText('sp_add'))

    expect(await screen.findAllByText(/เพิ่มข้อมูลอะไหล่ใหม่/)).not.toHaveLength(0)
  })

  it('opens the category modal from the toolbar button', async () => {
    render(<SpareParts />)
    await screen.findAllByText('รายการอะไหล่ทั้งหมด')

    fireEvent.click(screen.getByText('จัดการหมวดหมู่'))

    expect(await screen.findAllByText(/จัดการหมวดหมู่อะไหล่/)).not.toHaveLength(0)
  })

  it('shows the data table with manage column', async () => {
    render(<SpareParts />)
    await screen.findAllByText('รายการอะไหล่ทั้งหมด')

    expect(screen.getAllByText('จัดการ').length).toBeGreaterThan(0)
  })

  it('shows a clean remark without the image URL when editing', async () => {
    render(<SpareParts />)
    await screen.findAllByText('Belt X-01')

    const editButtons = screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')
    fireEvent.click(editButtons[editButtons.length - 1])

    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)
    const remarkInput = screen.getByLabelText('remark')
    expect(remarkInput.value).toBe('ของแท้ เบิกศูนย์')
    expect(remarkInput.value).not.toContain('ImageUrl:')

    fireEvent.change(remarkInput, { target: { value: 'ของแท้ เบิกศูนย์ เพิ่มเติม' } })
    expect(remarkInput.value).toBe('ของแท้ เบิกศูนย์ เพิ่มเติม')
    expect(remarkInput.value).not.toContain('ImageUrl:')
  })

  it('opens the detail drawer on row click', async () => {
    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    fireEvent.click(screen.getAllByText('Needle S-01')[0])

    expect(await screen.findAllByText('dr_general_info')).not.toHaveLength(0)
  })

  it('writes an ADJUST stock ledger entry when Stock_Qty is modified during edit', async () => {
    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    const editButtons = screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')
    fireEvent.click(editButtons[0])

    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)
    const stockInput = screen.getByLabelText('sp_th_stock')
    fireEvent.change(stockInput, { target: { value: '15' } })

    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'p1',
          expectedStock: 10,
          nextStock: 15,
          txn: expect.objectContaining({
            TXN_Type: 'ADJUST',
            TXN_ID: expect.any(String),
            Reference_Type: 'MANUAL',
          }),
        })
      )
    })
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
  })

  it('uses the atomic CAS so a stock failure never writes a separate ledger row', async () => {
    const casSpy = vi.spyOn(SparePartAPI, 'updateStockCas').mockRejectedValueOnce(new Error('ledger down'))
    SparePartAPI.get.mockResolvedValueOnce({ ...seedParts[0], Stock_Qty: 10 })

    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')[0])
    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)
    fireEvent.change(screen.getByLabelText('sp_th_stock'), { target: { value: '15' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(casSpy).toHaveBeenCalledWith(expect.objectContaining({
        id: 'p1',
        expectedStock: 10,
        nextStock: 15,
        txn: expect.objectContaining({ TXN_Type: 'ADJUST' }),
      }))
      expect(toastErrorMock).toHaveBeenCalled()
    })
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    casSpy.mockRestore()
  })

  it('surfaces an atomic stock failure without claiming a rollback', async () => {
    SparePartAPI.updateStockCas.mockRejectedValueOnce(new Error('ledger down'))

    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')[0])
    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)
    fireEvent.change(screen.getByLabelText('sp_th_stock'), { target: { value: '15' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalled()
    })
    expect(toastErrorMock.mock.calls.flat().join(' ')).not.toContain('คืนยอดเดิมแล้ว')
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
  })

  it('preserves live stock and logs no ADJUST when only name/remark changed', async () => {
    SparePartAPI.get.mockResolvedValueOnce({
      ...seedParts[0],
      Stock_Qty: 4,
      Status: 'IN_STOCK',
    })

    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')[0])
    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)

    fireEvent.change(screen.getByLabelText(/sp_th_name_en/), {
      target: { value: 'Needle S-01 updated' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(saveMock).toHaveBeenCalled()
    })
    const payload = saveMock.mock.calls[0][0]
    expect(payload.Part_Name_EN).toBe('Needle S-01 updated')
    // Live stock (4) wins over the stale form value (10); no phantom ADJUST.
    expect(payload.Stock_Qty).toBe(4)
    expect(payload.Status).toBe('IN_STOCK')
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
  })

  it('metadata-only edit with live updated_at passes options object to updateCas (B-01)', async () => {
    const casSpy = vi.spyOn(SparePartAPI, 'updateCas').mockImplementation(async (id, payload, options) => {
      if (!options || typeof options !== 'object' || !options.expectedUpdatedAt) {
        throw Object.assign(new Error('missing version'), { code: 'RECORD_VERSION_MISSING' })
      }
      return { ...seedParts[0], ...payload, id, updated_at: 'U2' }
    })
    SparePartAPI.get.mockResolvedValueOnce({
      ...seedParts[0],
      Stock_Qty: 4,
      Status: 'IN_STOCK',
      updated_at: 'U1',
    })

    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')[0])
    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)
    fireEvent.change(screen.getByLabelText(/sp_th_name_en/), {
      target: { value: 'Needle S-01 cas' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(casSpy).toHaveBeenCalledWith(
        'p1',
        expect.objectContaining({ Part_Name_EN: 'Needle S-01 cas' }),
        { expectedUpdatedAt: 'U1' }
      )
    })
    expect(saveMock).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    casSpy.mockRestore()
  })

  it('stock-quantity edit with live updated_at writes through updateCas instead of an absolute update (A-06)', async () => {
    const casSpy = vi.spyOn(SparePartAPI, 'updateCas').mockImplementation(async (id, payload, options) => {
      if (!options || typeof options !== 'object' || !options.expectedUpdatedAt) {
        throw Object.assign(new Error('missing version'), { code: 'RECORD_VERSION_MISSING' })
      }
      return { ...seedParts[0], ...payload, id, updated_at: 'U2' }
    })
    SparePartAPI.get.mockResolvedValueOnce({
      ...seedParts[0],
      Stock_Qty: 10,
      updated_at: 'U1',
    })

    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')[0])
    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)
    fireEvent.change(screen.getByLabelText('sp_th_stock'), { target: { value: '15' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(casSpy).not.toHaveBeenCalled()
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'p1',
          expectedStock: 10,
          nextStock: 15,
          txn: expect.objectContaining({ TXN_Type: 'ADJUST' }),
        })
      )
    })
    expect(saveMock).not.toHaveBeenCalled()
    casSpy.mockRestore()
  })

  it('stock-quantity edit conflict aborts without writing stock or ledger (A-06)', async () => {
    const casSpy = vi.spyOn(SparePartAPI, 'updateStockCas').mockRejectedValueOnce(
      Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })
    )
    SparePartAPI.get.mockResolvedValueOnce({
      ...seedParts[0],
      Stock_Qty: 10,
      updated_at: 'U1',
    })

    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')[0])
    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)
    fireEvent.change(screen.getByLabelText('sp_th_stock'), { target: { value: '15' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(casSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'p1', expectedStock: 10, nextStock: 15 })
      )
      expect(toastWarningMock).toHaveBeenCalledWith(
        'ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น',
        expect.stringContaining('โหลดเวอร์ชันล่าสุด')
      )
    })
    expect(saveMock).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    casSpy.mockRestore()
  })

  it('rejects a cleared Stock_Qty instead of silently saving it as 0', async () => {
    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')[0])
    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)

    const stockInput = screen.getByLabelText('sp_th_stock')
    fireEvent.change(stockInput, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(toastWarningMock).toHaveBeenCalled()
    })
    expect(saveMock).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
  })

  it('B-1: creates a new part and opening stock in one atomic batch', async () => {
    const createdPart = {
      id: 'p-new',
      Part_Code: 'SP-NEW',
      Part_Name_EN: 'New Part',
      Stock_Qty: 5,
      Min_Qty: 0,
      Status: 'IN_STOCK',
      Location_Store: 'Store',
      Unit: 'ตัว',
      Unit_Price: 10,
    }
    SparePartAPI.get.mockResolvedValue({ ...createdPart })
    const openSpy = vi.spyOn(SparePartAPI, 'createStockPartWithOpening').mockResolvedValueOnce({
      data: createdPart,
      txnId: 'txn-new',
    })
    const createSpy = vi.spyOn(SparePartAPI, 'create')

    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    fireEvent.click(screen.getByText('sp_add'))
    await screen.findAllByText(/เพิ่มข้อมูลอะไหล่ใหม่/)
    fireEvent.change(screen.getByLabelText(/sp_th_code/), { target: { value: 'SP-NEW' } })
    fireEvent.change(screen.getByLabelText(/sp_th_name_en/), { target: { value: 'New Part' } })
    fireEvent.change(screen.getByLabelText('sp_th_stock'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(expect.objectContaining({
        part: expect.objectContaining({ Part_Code: 'SP-NEW' }),
        nextStock: 5,
        txn: expect.objectContaining({ TXN_Type: 'RECEIVE' }),
      }))
    })
    expect(createSpy).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
    createSpy.mockRestore()
    openSpy.mockRestore()
  })

  it('surfaces an atomic new-part failure without creating a separate part', async () => {
    const createdPart = {
      id: 'p-new-fail',
      Part_Code: 'SP-NEW-FAIL',
      Part_Name_EN: 'New Fail',
      Stock_Qty: 5,
      Min_Qty: 0,
      Status: 'IN_STOCK',
      Location_Store: 'Store',
      Unit: 'ตัว',
      Unit_Price: 10,
    }
    SparePartAPI.get.mockResolvedValue({ ...createdPart })
    const openSpy = vi.spyOn(SparePartAPI, 'createStockPartWithOpening')
      .mockRejectedValueOnce(Object.assign(new Error('invalid'), { status: 400 }))
    const createSpy = vi.spyOn(SparePartAPI, 'create')

    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')
    fireEvent.click(screen.getByText('sp_add'))
    await screen.findAllByText(/เพิ่มข้อมูลอะไหล่ใหม่/)
    fireEvent.change(screen.getByLabelText(/sp_th_code/), { target: { value: 'SP-NEW-FAIL' } })
    fireEvent.change(screen.getByLabelText(/sp_th_name_en/), { target: { value: 'New Fail' } })
    fireEvent.change(screen.getByLabelText('sp_th_stock'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => expect(toastErrorMock).toHaveBeenCalled())
    expect(createSpy).not.toHaveBeenCalled()
    expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
    createSpy.mockRestore()
    openSpy.mockRestore()
  })

  it('falls back to create-at-zero when the atomic create endpoint is unsupported', async () => {
    const createdPart = {
      id: 'p-new-fallback',
      Part_Code: 'SP-NEW-FB',
      Part_Name_EN: 'New Fallback',
      Stock_Qty: 0,
      Min_Qty: 0,
      Status: 'OUT_OF_STOCK',
      Location_Store: 'Store',
      Unit: 'ตัว',
      Unit_Price: 10,
    }
    SparePartAPI.get.mockResolvedValue({ ...createdPart })
    const openSpy = vi.spyOn(SparePartAPI, 'createStockPartWithOpening')
      .mockRejectedValueOnce(Object.assign(new Error('Atomic part creation requires D1'), { code: 'ATOMIC_UNSUPPORTED' }))
    const createSpy = vi.spyOn(SparePartAPI, 'create').mockResolvedValueOnce({ ...createdPart })
    const casSpy = vi.spyOn(SparePartAPI, 'updateStockCas').mockResolvedValueOnce({
      data: { ...createdPart, Stock_Qty: 5, Status: 'IN_STOCK' },
      previousPart: { ...createdPart },
      expectedStock: 0,
      nextStock: 5,
      txnApplied: true,
    })

    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')
    fireEvent.click(screen.getByText('sp_add'))
    await screen.findAllByText(/เพิ่มข้อมูลอะไหล่ใหม่/)
    fireEvent.change(screen.getByLabelText(/sp_th_code/), { target: { value: 'SP-NEW-FB' } })
    fireEvent.change(screen.getByLabelText(/sp_th_name_en/), { target: { value: 'New Fallback' } })
    fireEvent.change(screen.getByLabelText('sp_th_stock'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => expect(casSpy).toHaveBeenCalledWith(expect.objectContaining({
      id: 'p-new-fallback',
      expectedStock: 0,
      nextStock: 5,
    })))
    expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({ Stock_Qty: 0 }))
    openSpy.mockRestore()
    createSpy.mockRestore()
    casSpy.mockRestore()
  })

  it('still accepts an explicitly entered 0 Stock_Qty', async () => {
    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')[0])
    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)

    fireEvent.change(screen.getByLabelText('sp_th_stock'), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'p1',
          expectedStock: 10,
          nextStock: 0,
          txn: expect.objectContaining({ TXN_Type: 'ADJUST' }),
        })
      )
    })
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
  })

  it('D4: omits unchanged Compatible_Machines and serializes changed Compatible_Machines as a primitive string for stock-cas', async () => {
    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    // Case 1: change Stock_Qty only -> Compatible_Machines must not be sent as an array
    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')[0])
    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)
    fireEvent.change(screen.getByLabelText('sp_th_stock'), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => expect(SparePartAPI.updateStockCas).toHaveBeenCalled())
    const firstCall = SparePartAPI.updateStockCas.mock.calls.at(-1)[0]
    expect(firstCall.fields).not.toHaveProperty('Compatible_Machines')

    // Case 2: change Stock_Qty AND Compatible_Machines -> sent as string, never array
    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')[0])
    await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)
    fireEvent.change(screen.getByLabelText('sp_th_stock'), { target: { value: '15' } })
    fireEvent.change(screen.getByLabelText(/เครื่องที่ใช้ได้/), { target: { value: 'SA-301M, SA-302M' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => expect(SparePartAPI.updateStockCas).toHaveBeenCalledTimes(2))
    const secondCall = SparePartAPI.updateStockCas.mock.calls.at(-1)[0]
    expect(Array.isArray(secondCall.fields?.Compatible_Machines)).toBe(false)
    expect(secondCall.fields?.Compatible_Machines).toBe('SA-301M, SA-302M')
  })

  it('places the 4 utility buttons (ค้นหาด้วยรูป, อัปเดต Sheet, พิมพ์รายงาน A4, จัดการหมวดหมู่) in a single-row slide strip directly under sub-menu and above stats', async () => {
    render(<SpareParts />)
    const statsLabel = (await screen.findAllByText('รายการอะไหล่ทั้งหมด'))[0]

    const actionRow = screen.getByTestId('spare-action-buttons-row')
    expect(actionRow).toBeInTheDocument()
    expect(actionRow.className).toContain('flex-nowrap')
    expect(actionRow.className).toContain('overflow-x-auto')
    expect(actionRow.className).toContain('no-scrollbar')

    // All 4 utility buttons exist inside the single-row strip
    expect(within(actionRow).getByRole('button', { name: /ค้นหาอะไหล่ด้วยภาพถ่าย/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /อัปเดต Sheet/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /พิมพ์รายงาน A4/i })).toBeInTheDocument()
    expect(within(actionRow).getByRole('button', { name: /จัดการหมวดหมู่/i })).toBeInTheDocument()

    // Action row must appear BEFORE KPI stats in DOM order (directly under sub-menu tabs)
    const position = actionRow.compareDocumentPosition(statsLabel)
    expect(Boolean(position & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
  })

  it('places the 4 workflow action buttons (เบิกอะไหล่, คืนอะไหล่, สั่งซื้อ, เช็คสต๊อก) in row 2 slide strip directly under row 1 and above stats', async () => {
    render(<SpareParts />)
    const statsLabel = (await screen.findAllByText('รายการอะไหล่ทั้งหมด'))[0]

    const actionRow = screen.getByTestId('spare-action-buttons-row')
    const quickActionRow = screen.getByTestId('spare-quick-action-bar-row')
    expect(quickActionRow).toBeInTheDocument()
    expect(quickActionRow.className).toContain('flex-nowrap')
    expect(quickActionRow.className).toContain('overflow-x-auto')
    expect(quickActionRow.className).toContain('no-scrollbar')

    // All 4 workflow action buttons exist inside the single-row slide strip
    expect(within(quickActionRow).getByRole('button', { name: 'เบิกอะไหล่' })).toBeInTheDocument()
    expect(within(quickActionRow).getByRole('button', { name: 'คืนอะไหล่' })).toBeInTheDocument()
    expect(within(quickActionRow).getByRole('button', { name: /สั่งซื้อ/ })).toBeInTheDocument()
    expect(within(quickActionRow).getByRole('button', { name: 'เช็คสต๊อกสิ้นเดือน' })).toBeInTheDocument()

    // Row 1 precedes Row 2 in DOM order
    const rowPosition = actionRow.compareDocumentPosition(quickActionRow)
    expect(Boolean(rowPosition & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)

    // Row 2 precedes KPI stats in DOM order
    const statsPosition = quickActionRow.compareDocumentPosition(statsLabel)
    expect(Boolean(statsPosition & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
  })

  it('renders unified collapsible filter box and toggles horizontal slide pill filter cards', async () => {
    render(<SpareParts />)
    await screen.findAllByText('Needle S-01')

    const filterBox = screen.getByTestId('spare-parts-unified-filter-box')
    expect(filterBox).toBeInTheDocument()

    // Initially open (default)
    expect(screen.getByTestId('spare-parts-filter-content')).toBeInTheDocument()
    expect(screen.getByTestId('spare-sort-pill-row')).toBeInTheDocument()
    expect(screen.getByTestId('spare-status-pill-row')).toBeInTheDocument()
    expect(screen.getByTestId('spare-category-pill-row')).toBeInTheDocument()

    // Click accordion header to collapse
    const toggleBtn = screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ })
    fireEvent.click(toggleBtn)
    expect(screen.queryByTestId('spare-parts-filter-content')).not.toBeInTheDocument()

    // Click again to re-expand
    fireEvent.click(toggleBtn)
    expect(screen.getByTestId('spare-parts-filter-content')).toBeInTheDocument()

    // Filter by clicking 'มีของ' (In Stock) status pill
    const inStockPill = screen.getByRole('button', { name: /มีของ/ })
    fireEvent.click(inStockPill)

    // Header badge shows filtering and quick clear button appears
    expect(screen.getByText(/กำลังกรอง/)).toBeInTheDocument()
    const clearBtn = screen.getByRole('button', { name: 'ล้างตัวกรองทั้งหมด' })
    expect(clearBtn).toBeInTheDocument()

    // Click clear button to reset
    fireEvent.click(clearBtn)
    expect(screen.queryByRole('button', { name: 'ล้างตัวกรองทั้งหมด' })).not.toBeInTheDocument()
  })

  it('OLD-5: handleCopyBasePartInfo keeps Remark free of raw ImageUrl/ImageEmbedding lines and preserves image metadata on copy', async () => {
    render(<SpareParts />)
    await screen.findAllByText('Belt X-01')

    fireEvent.click(screen.getByText('sp_add'))
    await screen.findAllByText(/เพิ่มข้อมูลอะไหล่ใหม่/)

    // Type Part_Code SP-003 (which exists in seedParts with ImageUrl in Remark)
    const codeInput = screen.getByLabelText(/sp_th_code/)
    fireEvent.change(codeInput, { target: { value: 'SP-003' } })

    const copyBtn = await screen.findByRole('button', { name: /คัดลอกข้อมูลอะไหล่/ })
    fireEvent.click(copyBtn)

    const remarkInput = screen.getByLabelText('remark')
    expect(remarkInput.value).not.toContain('ImageUrl:')
    expect(remarkInput.value).not.toContain('ImageEmbedding:')
    expect(remarkInput.value).not.toContain('ImageFingerprint:')
  })

  it('B-1: spareparts add-only user without edit cannot add a category', async () => {
    perms.canAdd = true
    perms.canEdit = false
    perms.canDelete = false
    render(<SpareParts />)
    await screen.findAllByText('รายการอะไหล่ทั้งหมด')

    fireEvent.click(screen.getByText('จัดการหมวดหมู่'))
    await screen.findByText(/จัดการหมวดหมู่อะไหล่/)

    expect(screen.queryByText('เพิ่มหมวดหมู่ใหม่')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^เพิ่ม$/ })).not.toBeInTheDocument()
  })
})
