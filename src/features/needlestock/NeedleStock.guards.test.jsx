import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import NeedleStock from './NeedleStock'
import { NeedleSetAPI, NeedleHistoryAPI, SpareNeedleRequestAPI } from '../../api/entities'

const mocks = vi.hoisted(() => ({
  perms: { canAdd: true, canEdit: true, canDelete: true },
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  sets: [
    { id: 's1', setId: 'SET-A-01', grade: 'เกรด A', machineId: 'MC-01', quantity: 100 },
    { id: 's2', setId: 'SET-B-01', grade: 'เกรด B', machineId: 'MC-02', quantity: 50 },
  ],
  initialLogs: [
    { id: 'l1', logId: 'LOG-1', actionType: 'รับเข้า (Stock In)', setId: 'SET-B-01', quantity: 50, qtyChange: 20, technician: 'ช่างA' },
  ],
  liveLogs: [],
  spareReqs: [
    {
      id: 'req-del-1',
      request_no: 'SNR-DEL-1',
      machine_mc: 'MC-02',
      gauge: '18G',
      technician_name: 'ช่างเอก',
      shift: 'กะเช้า',
      status: 'PREPARED',
      issued_items: [{ setId: 's2', quantity: 10, inSystem: true }],
      tracks_requested: { dial: { t1: 10 }, cylinder: {} },
      created_at: '2026-12-01T08:00:00Z',
    },
  ],
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', full_name: 'Test Admin' } }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mocks.toast,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ ...mocks.perms }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    NeedleSetAPI: {
      ...orig.NeedleSetAPI,
      list: vi.fn(async () => mocks.sets),
      getById: vi.fn(async (id) => mocks.sets.find((s) => s.id === id || s.setId === id) || null),
      update: vi.fn(async (id, payload) => ({ id, ...payload })),
      updateStockCas: vi.fn(async ({ id, fields }) => ({ id, ...fields })),
    },
    NeedleHistoryAPI: {
      ...orig.NeedleHistoryAPI,
      list: vi.fn(),
      create: vi.fn(async (payload) => payload),
      deleteManyByIds: vi.fn(async () => ({ ok: true })),
    },
    SpareNeedleRequestAPI: {
      ...orig.SpareNeedleRequestAPI,
      list: vi.fn(async () => mocks.spareReqs),
      getById: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(async () => ({ ok: true })),
    },
  }
})

describe('NeedleStock concurrent deletion and void guards', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.perms = { canAdd: true, canEdit: true, canDelete: true }
    mocks.liveLogs = [...mocks.initialLogs]
    NeedleHistoryAPI.list.mockImplementation(async () => mocks.liveLogs)
    SpareNeedleRequestAPI.getById.mockResolvedValue(null)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('aborts spare-request delete and stock refund when SpareNeedleRequestAPI.getById sees concurrent deletion', async () => {
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('ขอเบิกเข็ม')[0])
    await screen.findAllByText('SNR-DEL-1')

    fireEvent.click(screen.getByTitle('ลบใบเบิกและคืนเข็มเข้าคลังสต็อกอัตโนมัติ'))
    const confirmBtn = await screen.findByRole('button', { name: /ยืนยันลบ/ })
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(SpareNeedleRequestAPI.getById).toHaveBeenCalledWith('req-del-1', { withMeta: true })
    })
    expect(SpareNeedleRequestAPI.delete).not.toHaveBeenCalled()
    expect(NeedleSetAPI.updateStockCas).not.toHaveBeenCalled()
    expect(NeedleSetAPI.update).not.toHaveBeenCalled()
  })

  it('re-checks live NeedleHistoryAPI.list during void so a concurrent void cannot double-reverse stock', async () => {
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('บันทึกสต็อก')[0])
    const voidBtn = await screen.findByTitle('ยกเลิกรายการนี้ และคืนยอดกลับเข้าชุดเข็ม')
    fireEvent.click(voidBtn)

    // Another tab voids LOG-1 while our confirmation dialog is open
    mocks.liveLogs = [
      ...mocks.initialLogs,
      {
        id: 'l-void-other',
        actionType: 'ยกเลิกรายการ (Void)',
        setId: 'SET-B-01',
        remarks: '[อ้างอิง LOG-1] ยกเลิกโดยแท็บอื่น',
      },
    ]

    fireEvent.change(screen.getByPlaceholderText(/เช่น บันทึกจำนวนผิด/), { target: { value: 'บันทึกผิด' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันยกเลิก & คืนยอด/ }))

    await waitFor(() => {
      expect(mocks.toast.warning).toHaveBeenCalledWith('รายการนี้ถูกยกเลิกไปแล้ว', expect.any(String))
    })
    expect(NeedleSetAPI.updateStockCas).not.toHaveBeenCalled()
    expect(NeedleSetAPI.update).not.toHaveBeenCalled()
    expect(NeedleHistoryAPI.create).not.toHaveBeenCalled()
  })

  it('creates the void marker before reversing stock', async () => {
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('บันทึกสต็อก')[0])
    fireEvent.click(await screen.findByTitle('ยกเลิกรายการนี้ และคืนยอดกลับเข้าชุดเข็ม'))
    fireEvent.change(screen.getByPlaceholderText(/เช่น บันทึกจำนวนผิด/), { target: { value: 'บันทึกผิด' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันยกเลิก & คืนยอด/ }))

    await waitFor(() => expect(NeedleSetAPI.updateStockCas).toHaveBeenCalled())
    const markerOrder = NeedleHistoryAPI.create.mock.invocationCallOrder[0]
    const casOrder = NeedleSetAPI.updateStockCas.mock.invocationCallOrder[0]
    expect(markerOrder).toBeLessThan(casOrder)
    expect(NeedleHistoryAPI.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'LOG-VOID-LOG-1' })
    )
    expect(NeedleHistoryAPI.deleteManyByIds).not.toHaveBeenCalled()
  })

  it('aborts before the stock CAS when another tab already created the void marker', async () => {
    NeedleHistoryAPI.create.mockImplementationOnce(async () => {
      mocks.liveLogs = [
        ...mocks.initialLogs,
        { id: 'LOG-VOID-LOG-1', actionType: 'ยกเลิกรายการ (Void)', setId: 'SET-B-01', remarks: '[อ้างอิง LOG-1]' },
      ]
      const e = new Error('UNIQUE constraint failed: needle_history_logs.id')
      e.code = 'SQLITE_CONSTRAINT'
      throw e
    })

    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('บันทึกสต็อก')[0])
    fireEvent.click(await screen.findByTitle('ยกเลิกรายการนี้ และคืนยอดกลับเข้าชุดเข็ม'))
    fireEvent.change(screen.getByPlaceholderText(/เช่น บันทึกจำนวนผิด/), { target: { value: 'บันทึกผิด' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันยกเลิก & คืนยอด/ }))

    await waitFor(() => {
      expect(mocks.toast.warning).toHaveBeenCalledWith('รายการนี้ถูกยกเลิกไปแล้ว', 'ไม่สามารถยกเลิกซ้ำได้')
    })
    expect(NeedleSetAPI.updateStockCas).not.toHaveBeenCalled()
  })

  it('removes the void marker when the stock CAS loses', async () => {
    NeedleSetAPI.updateStockCas.mockRejectedValueOnce(
      Object.assign(new Error('conflict'), { code: 'NEEDLE_STOCK_CONFLICT' })
    )

    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('บันทึกสต็อก')[0])
    fireEvent.click(await screen.findByTitle('ยกเลิกรายการนี้ และคืนยอดกลับเข้าชุดเข็ม'))
    fireEvent.change(screen.getByPlaceholderText(/เช่น บันทึกจำนวนผิด/), { target: { value: 'บันทึกผิด' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันยกเลิก & คืนยอด/ }))

    await waitFor(() => {
      expect(NeedleHistoryAPI.deleteManyByIds).toHaveBeenCalledWith(['LOG-VOID-LOG-1'])
    })
    expect(mocks.toast.error).toHaveBeenCalled()
    expect(mocks.toast.success).not.toHaveBeenCalledWith('ยกเลิกรายการสำเร็จ', expect.any(String))
  })

  it('keeps the void marker when a generic CAS error is ambiguous and the live quantity changed', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let reads = 0
    NeedleSetAPI.getById.mockImplementation(async (id) => {
      const base = mocks.sets.find((s) => s.id === id || s.setId === id)
      if (!base) return null
      reads += 1
      // First read is the pre-void balance; the post-error re-read shows the
      // reversal already committed (the CAS response was lost).
      return { ...base, quantity: reads === 1 ? 50 : 70 }
    })
    NeedleSetAPI.updateStockCas.mockRejectedValueOnce(new Error('network timeout'))

    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('บันทึกสต็อก')[0])
    fireEvent.click(await screen.findByTitle('ยกเลิกรายการนี้ และคืนยอดกลับเข้าชุดเข็ม'))
    fireEvent.change(screen.getByPlaceholderText(/เช่น บันทึกจำนวนผิด/), { target: { value: 'บันทึกผิด' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันยกเลิก & คืนยอด/ }))

    await waitFor(() => {
      expect(mocks.toast.error).toHaveBeenCalledWith('ยกเลิกรายการไม่สำเร็จ', expect.any(String))
    })
    expect(NeedleHistoryAPI.deleteManyByIds).not.toHaveBeenCalled()
    expect(mocks.toast.success).not.toHaveBeenCalledWith('ยกเลิกรายการสำเร็จ', expect.any(String))
    expect(
      errorSpy.mock.calls.some((args) => args.some((arg) => typeof arg === 'string' && arg.includes('LOG-VOID-LOG-1')))
    ).toBe(true)
  })

  it('removes the void marker when a generic CAS error did not apply', async () => {
    NeedleSetAPI.getById.mockImplementation(async (id) => mocks.sets.find((s) => s.id === id || s.setId === id) || null)
    NeedleSetAPI.updateStockCas.mockRejectedValueOnce(new Error('network down'))

    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('บันทึกสต็อก')[0])
    fireEvent.click(await screen.findByTitle('ยกเลิกรายการนี้ และคืนยอดกลับเข้าชุดเข็ม'))
    fireEvent.change(screen.getByPlaceholderText(/เช่น บันทึกจำนวนผิด/), { target: { value: 'บันทึกผิด' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันยกเลิก & คืนยอด/ }))

    await waitFor(() => {
      expect(NeedleHistoryAPI.deleteManyByIds).toHaveBeenCalledWith(['LOG-VOID-LOG-1'])
    })
    expect(mocks.toast.error).toHaveBeenCalled()
    expect(mocks.toast.success).not.toHaveBeenCalledWith('ยกเลิกรายการสำเร็จ', expect.any(String))
  })

  it('#6: handleConfirmVoidLedger aborts without updating deleted set when NeedleSetAPI.getById returns null', async () => {
    NeedleSetAPI.getById.mockResolvedValue(null)
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('บันทึกสต็อก')[0])
    fireEvent.click(await screen.findByTitle('ยกเลิกรายการนี้ และคืนยอดกลับเข้าชุดเข็ม'))
    fireEvent.change(screen.getByPlaceholderText(/เช่น บันทึกจำนวนผิด/), { target: { value: 'ชุดเข็มถูกลบ' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันยกเลิก & คืนยอด/ }))

    await waitFor(() => {
      expect(NeedleSetAPI.getById).toHaveBeenCalledWith('SET-B-01')
    })
    expect(NeedleSetAPI.updateStockCas).not.toHaveBeenCalled()
    expect(NeedleSetAPI.update).not.toHaveBeenCalled()
    expect(mocks.toast.error).toHaveBeenCalled()
  })

  it('#7: refunds stock before deleting SpareNeedleRequest so request stays intact when stock refund fails', async () => {
    SpareNeedleRequestAPI.getById.mockResolvedValue({ ...mocks.spareReqs[0] })
    NeedleSetAPI.updateStockCas.mockRejectedValueOnce(new Error('set update failed'))

    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('ขอเบิกเข็ม')[0])
    await screen.findAllByText('SNR-DEL-1')

    fireEvent.click(screen.getByTitle('ลบใบเบิกและคืนเข็มเข้าคลังสต็อกอัตโนมัติ'))
    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันลบ/ }))

    await waitFor(() => {
      expect(NeedleSetAPI.updateStockCas).toHaveBeenCalled()
    })
    expect(NeedleSetAPI.update).not.toHaveBeenCalled()
    expect(SpareNeedleRequestAPI.delete).not.toHaveBeenCalled()
    expect(mocks.toast.error).toHaveBeenCalled()
  })

  it('rolls the refund back through the CAS when the request delete fails', async () => {
    SpareNeedleRequestAPI.getById.mockResolvedValue({ ...mocks.spareReqs[0] })
    NeedleSetAPI.updateStockCas.mockResolvedValue({})
    SpareNeedleRequestAPI.delete.mockRejectedValueOnce(new Error('delete failed'))

    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')
    fireEvent.click(screen.getAllByText('ขอเบิกเข็ม')[0])
    await screen.findAllByText('SNR-DEL-1')
    fireEvent.click(screen.getByTitle('ลบใบเบิกและคืนเข็มเข้าคลังสต็อกอัตโนมัติ'))
    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันลบ/ }))

    await waitFor(() => expect(SpareNeedleRequestAPI.delete).toHaveBeenCalled())
    expect(NeedleSetAPI.updateStockCas).toHaveBeenCalledTimes(2)               // refund + rollback
    expect(NeedleSetAPI.updateStockCas.mock.calls[1][0]).toEqual(expect.objectContaining({ expectedQty: 60, nextQty: 50 }))
    // A successful rollback removes the marker so a retry refunds again.
    const deleted = NeedleHistoryAPI.deleteManyByIds.mock.calls.flatMap(([ids]) => ids || [])
    expect(deleted.some((id) => String(id).startsWith('LOG-RETURN-SPARE'))).toBe(true)
  })

  it('keeps the RETURN_SPARE marker when the refund rollback fails', async () => {
    SpareNeedleRequestAPI.getById.mockResolvedValue({ ...mocks.spareReqs[0] })
    NeedleSetAPI.updateStockCas
      .mockResolvedValueOnce({}) // refund applied
      .mockRejectedValueOnce(new Error('rollback conflict'))
    SpareNeedleRequestAPI.delete.mockRejectedValueOnce(new Error('delete failed'))

    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')
    fireEvent.click(screen.getAllByText('ขอเบิกเข็ม')[0])
    await screen.findAllByText('SNR-DEL-1')
    fireEvent.click(screen.getByTitle('ลบใบเบิกและคืนเข็มเข้าคลังสต็อกอัตโนมัติ'))
    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันลบ/ }))

    await waitFor(() => {
      expect(mocks.toast.warning).toHaveBeenCalledWith(
        'คืนยอดสต็อกอัตโนมัติไม่สำเร็จ',
        expect.stringContaining('เก็บประวัติการคืน')
      )
    })
    const deletedIds = NeedleHistoryAPI.deleteManyByIds.mock.calls.flatMap(([ids]) => ids || [])
    expect(deletedIds.some((id) => String(id).startsWith('LOG-RETURN-SPARE'))).toBe(false)
  })

  it('OS-5: does NOT resurrect initialNeedleSetsData when NeedleSetAPI.list() and NeedleHistoryAPI.list() return empty in a fresh browser', async () => {
    localStorage.clear()
    NeedleSetAPI.list.mockResolvedValueOnce([])
    mocks.liveLogs = []

    render(<NeedleStock />)
    await waitFor(() => {
      expect(NeedleSetAPI.list).toHaveBeenCalled()
    })

    // Bundled initialNeedleSetsData starts with NS-0001 / DG-341M; list must remain empty instead of resurrecting samples
    expect(screen.queryByText('NS-0001')).not.toBeInTheDocument()
  })
})

describe('NeedleStock spare-request atomic claim on delete', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.perms = { canAdd: true, canEdit: true, canDelete: true }
    mocks.liveLogs = [...mocks.initialLogs]
    NeedleHistoryAPI.list.mockImplementation(async () => mocks.liveLogs)
    SpareNeedleRequestAPI.getById.mockResolvedValue(null)
    delete mocks.spareReqs[0].updated_at
  })

  const openDeleteConfirm = async () => {
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')
    fireEvent.click(screen.getAllByText('ขอเบิกเข็ม')[0])
    await screen.findAllByText('SNR-DEL-1')
    fireEvent.click(screen.getByTitle('ลบใบเบิกและคืนเข็มเข้าคลังสต็อกอัตโนมัติ'))
    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันลบ/ }))
  }

  it('claims the spare request with its live version before refunding stock', async () => {
    mocks.spareReqs[0].updated_at = 'V1'
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0] },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], updated_at: 'V2' })

    await openDeleteConfirm()

    await waitFor(() => expect(SpareNeedleRequestAPI.delete).toHaveBeenCalledWith('req-del-1'))
    expect(SpareNeedleRequestAPI.update).toHaveBeenCalledWith(
      'req-del-1',
      expect.objectContaining({ expectedUpdatedAt: 'V1' })
    )
    const claimOrder = SpareNeedleRequestAPI.update.mock.invocationCallOrder[0]
    const stockOrder = NeedleSetAPI.updateStockCas.mock.invocationCallOrder[0]
    expect(claimOrder).toBeLessThan(stockOrder)
    expect(NeedleSetAPI.updateStockCas).toHaveBeenCalledWith(
      expect.objectContaining({ expectedQty: 50, nextQty: 60 })
    )
  })

  it('aborts without refunding when another tab already claimed the deletion', async () => {
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0], updated_at: 'V1' },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockRejectedValueOnce(
      Object.assign(new Error('ใบเบิกนี้ถูกแก้ไขหรือลบโดยผู้ใช้อื่น'), {
        code: 'SPARE_REQUEST_CLAIM_CONFLICT',
      })
    )

    await openDeleteConfirm()

    await waitFor(() => {
      expect(mocks.toast.warning).toHaveBeenCalledWith(
        expect.stringContaining('กำลังถูกลบ'),
        expect.any(String)
      )
    })
    expect(NeedleSetAPI.updateStockCas).not.toHaveBeenCalled()
    expect(NeedleHistoryAPI.create).not.toHaveBeenCalled()
    expect(SpareNeedleRequestAPI.delete).not.toHaveBeenCalled()
  })

  it('writes the deterministic RETURN log after the refund and rolls the refund back when the log write fails', async () => {
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0], updated_at: 'V1' },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], updated_at: 'V2' })
    NeedleSetAPI.updateStockCas.mockResolvedValue({})
    NeedleHistoryAPI.create.mockRejectedValueOnce(new Error('mirror down'))

    await openDeleteConfirm()

    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled())
    const stockOrder = NeedleSetAPI.updateStockCas.mock.invocationCallOrder[0]
    const logOrder = NeedleHistoryAPI.create.mock.invocationCallOrder[0]
    expect(stockOrder).toBeLessThan(logOrder)
    expect(NeedleHistoryAPI.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'LOG-RETURN-SPARE-req-del-1-s2' })
    )
    expect(NeedleSetAPI.updateStockCas).toHaveBeenCalledTimes(2)
    expect(NeedleSetAPI.updateStockCas.mock.calls[1][0]).toEqual(
      expect.objectContaining({ expectedQty: 60, nextQty: 50 })
    )
    expect(SpareNeedleRequestAPI.delete).not.toHaveBeenCalled()
  })

  it('skips the refund when the deterministic return log already exists', async () => {
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0], updated_at: 'V1' },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], updated_at: 'V2' })
    mocks.liveLogs = [
      ...mocks.initialLogs,
      {
        id: 'LOG-RETURN-SPARE-req-del-1-s2',
        actionType: 'RETURN_SPARE',
        requestId: 'req-del-1',
        setId: 's2',
        quantity: 10,
        qtyChange: '+10',
        balanceAfter: 60,
      },
    ]

    await openDeleteConfirm()

    await waitFor(() => expect(SpareNeedleRequestAPI.delete).toHaveBeenCalledWith('req-del-1'))
    expect(NeedleSetAPI.updateStockCas).not.toHaveBeenCalled()
    expect(NeedleHistoryAPI.create).not.toHaveBeenCalled()
  })


  it('aborts when the live request is already claimed as DELETING by another tab (A-02)', async () => {
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0], status: 'DELETING', updated_at: 'V2' },
      storedUpdatedAt: 'V2',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], status: 'DELETING', updated_at: 'V3' })

    await openDeleteConfirm()

    await waitFor(() => {
      expect(mocks.toast.warning).toHaveBeenCalledWith(
        expect.stringContaining('กำลังถูกลบ'),
        expect.any(String)
      )
    })
    expect(SpareNeedleRequestAPI.update).not.toHaveBeenCalled()
    expect(NeedleSetAPI.updateStockCas).not.toHaveBeenCalled()
    expect(SpareNeedleRequestAPI.delete).not.toHaveBeenCalled()
  })

  it('marks the request DELETING as part of the exclusive claim (A-02)', async () => {
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0], updated_at: 'V1' },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({
      ...mocks.spareReqs[0],
      status: 'DELETING',
      updated_at: 'V2',
    })

    await openDeleteConfirm()

    await waitFor(() => expect(SpareNeedleRequestAPI.delete).toHaveBeenCalledWith('req-del-1'))
    expect(SpareNeedleRequestAPI.update).toHaveBeenCalledWith(
      'req-del-1',
      expect.objectContaining({ status: 'DELETING', expectedUpdatedAt: 'V1' })
    )
  })

  it('restores the original status when the delete fails after claiming (A-02)', async () => {
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0], updated_at: 'V1' },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({
      ...mocks.spareReqs[0],
      status: 'DELETING',
      updated_at: 'V2',
    })
    SpareNeedleRequestAPI.delete.mockRejectedValueOnce(new Error('delete failed'))

    await openDeleteConfirm()

    await waitFor(() => {
      expect(SpareNeedleRequestAPI.delete).toHaveBeenCalledWith('req-del-1')
    })
    await waitFor(() => {
      expect(SpareNeedleRequestAPI.update).toHaveBeenCalledWith(
        'req-del-1',
        expect.objectContaining({ status: 'PREPARED', expectedStatus: 'DELETING', expectedUpdatedAt: 'V2' })
      )
    })
  })

  it('reclaims a stale DELETING claim older than 2 minutes (B-05)', async () => {
    const oldIso = new Date(Date.now() - 3 * 60 * 1000).toISOString()
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0], status: 'DELETING', updated_at: oldIso, prepared_at: oldIso },
      storedUpdatedAt: oldIso,
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({
      ...mocks.spareReqs[0],
      status: 'DELETING',
      updated_at: new Date().toISOString(),
    })

    await openDeleteConfirm()

    await waitFor(() => expect(SpareNeedleRequestAPI.delete).toHaveBeenCalledWith('req-del-1'))
    expect(SpareNeedleRequestAPI.update).toHaveBeenCalledWith(
      'req-del-1',
      expect.objectContaining({ status: 'DELETING', expectedUpdatedAt: oldIso })
    )
    expect(NeedleSetAPI.updateStockCas).toHaveBeenCalled()
  })

  it('restores non-stock history logs when deleting the request fails (A-13)', async () => {
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0], issued_items: [], updated_at: 'V1' },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], updated_at: 'V2' })
    SpareNeedleRequestAPI.delete.mockRejectedValueOnce(new Error('delete failed'))
    const nonStockLog = {
      id: 'log-nonstock-1',
      requestId: 'req-del-1',
      setId: 'TRACK_AUTO',
      actionType: 'ISSUE_SPARE',
      quantity: 2,
      remarks: 'record',
    }
    mocks.liveLogs = [...mocks.initialLogs, nonStockLog]
    NeedleHistoryAPI.create.mockClear()
    NeedleHistoryAPI.deleteManyByIds.mockClear()

    await openDeleteConfirm()

    await waitFor(() => expect(NeedleHistoryAPI.deleteManyByIds).toHaveBeenCalledWith(['log-nonstock-1']))
    await waitFor(() => {
      expect(NeedleHistoryAPI.create).toHaveBeenCalledWith(expect.objectContaining({
        id: 'log-nonstock-1',
        requestId: 'req-del-1',
        setId: 'TRACK_AUTO',
      }))
    })
  })

  it('skips the atomic claim for a legacy versionless row and still refunds', async () => {
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0], updated_at: null },
      storedUpdatedAt: null,
    })

    await openDeleteConfirm()

    await waitFor(() => expect(SpareNeedleRequestAPI.delete).toHaveBeenCalledWith('req-del-1'))
    expect(SpareNeedleRequestAPI.update).not.toHaveBeenCalled()
    expect(NeedleSetAPI.updateStockCas).toHaveBeenCalledWith(
      expect.objectContaining({ expectedQty: 50, nextQty: 60 })
    )
    expect(NeedleHistoryAPI.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'LOG-RETURN-SPARE-req-del-1-s2' })
    )
  })

  it('B7: stale DELETING request that was COMPLETED shows the return-confirmation checkbox and can be deleted', async () => {
    const oldIso = new Date(Date.now() - 3 * 60 * 1000).toISOString()
    mocks.spareReqs[0] = {
      ...mocks.spareReqs[0],
      status: 'DELETING',
      acknowledged_at: oldIso,
      prepared_at: oldIso,
      updated_at: oldIso,
      issued_items: [{ setId: 's2', quantity: 10, inSystem: true }],
    }
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0] },
      storedUpdatedAt: oldIso,
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], status: 'DELETING', updated_at: new Date().toISOString() })

    await openDeleteConfirm()
    const checkbox = await screen.findByRole('checkbox')
    fireEvent.click(checkbox)
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันลบ/ }))

    await waitFor(() => expect(SpareNeedleRequestAPI.delete).toHaveBeenCalledWith('req-del-1'))
    mocks.spareReqs[0] = { ...mocks.spareReqs[0], status: 'PREPARED', acknowledged_at: null, prepared_at: null }
  })

  it('C6: versionless legacy DELETING claim uses prepared_at/created_at as stale timeout fallback', async () => {
    const oldIso = new Date(Date.now() - 3 * 60 * 1000).toISOString()
    mocks.spareReqs[0] = {
      ...mocks.spareReqs[0],
      status: 'DELETING',
      updated_at: null,
      prepared_at: oldIso,
      created_at: oldIso,
    }
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0] },
      storedUpdatedAt: null,
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], status: 'DELETING', updated_at: new Date().toISOString() })

    await openDeleteConfirm()
    await waitFor(() => expect(SpareNeedleRequestAPI.delete).toHaveBeenCalledWith('req-del-1'))
    expect(SpareNeedleRequestAPI.update).not.toHaveBeenCalled()
    mocks.spareReqs[0] = { ...mocks.spareReqs[0], status: 'PREPARED', prepared_at: oldIso }
  })

  it('B-2: clears the pending-return marker when the refund CAS loses, so retry is not blocked', async () => {
    localStorage.removeItem('txops_spare_return_pending:req-del-1:s2')
    mocks.spareReqs[0].updated_at = 'V1'
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0] },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], status: 'DELETING', updated_at: 'V2' })
    const conflict = Object.assign(new Error('stock changed'), { code: 'NEEDLE_STOCK_CONFLICT', status: 409 })
    NeedleSetAPI.updateStockCas.mockRejectedValueOnce(conflict)

    await openDeleteConfirm()

    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled())
    expect(localStorage.getItem('txops_spare_return_pending:req-del-1:s2')).toBeNull()
    expect(SpareNeedleRequestAPI.delete).not.toHaveBeenCalled()

    // Live stock moved to 55 while the first CAS failed; retry must refund 55 -> 65.
    NeedleSetAPI.getById.mockImplementation(async (id) => (
      id === 's2' || id === 'SET-B-01'
        ? { ...mocks.sets[1], quantity: 55 }
        : mocks.sets.find((s) => s.id === id || s.setId === id) || null
    ))
    mocks.toast.error.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันลบ/ }))

    await waitFor(() => expect(SpareNeedleRequestAPI.delete).toHaveBeenCalledWith('req-del-1'))
    expect(NeedleSetAPI.updateStockCas).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedQty: 55, nextQty: 65 })
    )
    expect(NeedleHistoryAPI.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'LOG-RETURN-SPARE-req-del-1-s2', balanceAfter: 65 })
    )
    expect(localStorage.getItem('txops_spare_return_pending:req-del-1:s2')).toBeNull()
  })

  it('A-02: resumes safely on another device via the shared server marker after a refund CAS landed but log creation crashed', async () => {
    const oldIso = new Date(Date.now() - 3 * 60 * 1000).toISOString()
    const serverMarkerComment = `__SPARE_RETURN_PENDING__:${JSON.stringify({
      original: '',
      pending: { s2: { prevBal: 50, nextBal: 60 } },
    })}`
    mocks.spareReqs[0] = {
      ...mocks.spareReqs[0],
      status: 'DELETING',
      updated_at: oldIso,
      prepared_at: oldIso,
      issued_items: [{ setId: 's2', quantity: 10, inSystem: true }],
      issuer_comment: serverMarkerComment,
    }
    localStorage.removeItem('txops_spare_return_pending:req-del-1:s2')
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0] },
      storedUpdatedAt: oldIso,
    })
    SpareNeedleRequestAPI.update.mockImplementation(async (_id, patch) => ({
      ...mocks.spareReqs[0],
      ...patch,
      updated_at: new Date().toISOString(),
    }))
    NeedleSetAPI.getById.mockImplementation(async (id) => (
      id === 's2' || id === 'SET-B-01'
        ? { ...mocks.sets[1], quantity: 60 }
        : mocks.sets.find((s) => s.id === id || s.setId === id) || null
    ))

    await openDeleteConfirm()

    await waitFor(() => expect(SpareNeedleRequestAPI.delete).toHaveBeenCalledWith('req-del-1'))
    expect(NeedleSetAPI.updateStockCas).not.toHaveBeenCalled()
    expect(NeedleHistoryAPI.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'LOG-RETURN-SPARE-req-del-1-s2', balanceAfter: 60 })
    )
    mocks.spareReqs[0] = { ...mocks.spareReqs[0], status: 'PREPARED', prepared_at: null, issuer_comment: '' }
  })

  it('B3: resumes safely after a refund CAS landed but RETURN_SPARE log creation crashed', async () => {
    const oldIso = new Date(Date.now() - 3 * 60 * 1000).toISOString()
    mocks.spareReqs[0] = {
      ...mocks.spareReqs[0],
      status: 'DELETING',
      updated_at: oldIso,
      prepared_at: oldIso,
      issued_items: [{ setId: 's2', quantity: 10, inSystem: true }],
    }
    localStorage.setItem('txops_spare_return_pending:req-del-1:s2', JSON.stringify({ prevBal: 50, nextBal: 60 }))
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0] },
      storedUpdatedAt: oldIso,
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], status: 'DELETING', updated_at: new Date().toISOString() })
    NeedleSetAPI.getById.mockImplementation(async (id) => (
      id === 's2' || id === 'SET-B-01'
        ? { ...mocks.sets[1], quantity: 60 }
        : mocks.sets.find((s) => s.id === id || s.setId === id) || null
    ))

    await openDeleteConfirm()

    await waitFor(() => expect(SpareNeedleRequestAPI.delete).toHaveBeenCalledWith('req-del-1'))
    expect(NeedleSetAPI.updateStockCas).not.toHaveBeenCalled()
    expect(NeedleHistoryAPI.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'LOG-RETURN-SPARE-req-del-1-s2', balanceAfter: 60 })
    )
    expect(localStorage.getItem('txops_spare_return_pending:req-del-1:s2')).toBeNull()
    mocks.spareReqs[0] = { ...mocks.spareReqs[0], status: 'PREPARED', prepared_at: null }
  })

  it('B-10: definite refund CAS failure clears the shared server pending-return marker', async () => {
    const serverMarkerComment = `__SPARE_RETURN_PENDING__:${JSON.stringify({
      original: '',
      pending: { s2: { prevBal: 50, nextBal: 60 } },
    })}`
    mocks.spareReqs[0] = {
      ...mocks.spareReqs[0],
      status: 'PREPARED',
      updated_at: 'V1',
      prepared_at: '2026-12-01T08:00:00Z',
      issued_items: [{ setId: 's2', quantity: 10, inSystem: true }],
      issuer_comment: serverMarkerComment,
    }
    localStorage.removeItem('txops_spare_return_pending:req-del-1:s2')
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0] },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], status: 'DELETING', updated_at: 'V2' })
    NeedleSetAPI.getById.mockImplementation(async (id) => (
      id === 's2' || id === 'SET-B-01'
        ? { ...mocks.sets[1], quantity: 50 }
        : mocks.sets.find((s) => s.id === id || s.setId === id) || null
    ))
    NeedleSetAPI.updateStockCas.mockRejectedValueOnce(
      Object.assign(new Error('stock changed'), { code: 'NEEDLE_STOCK_CONFLICT', status: 409 })
    )

    await openDeleteConfirm()
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled())
    expect(SpareNeedleRequestAPI.delete).not.toHaveBeenCalled()

    // Restore call carries a comment without the failed set's marker.
    const restoreCall = SpareNeedleRequestAPI.update.mock.calls
      .map((c) => c[1])
      .find((payload) => payload?.status === 'PREPARED')
    expect(restoreCall).toBeTruthy()
    expect(String(restoreCall.issuer_comment || '')).not.toContain('__SPARE_RETURN_PENDING__')
    mocks.spareReqs[0] = { ...mocks.spareReqs[0], issuer_comment: '' }
  })

  it('A9: aborts spare-request delete without deleting request when NeedleSetAPI.getById fails transiently or set is missing', async () => {
    mocks.spareReqs[0] = {
      ...mocks.spareReqs[0],
      status: 'PREPARED',
      updated_at: 'V1',
      prepared_at: '2026-12-01T08:00:00Z',
      issued_items: [{ setId: 'SET-MISSING-999', quantity: 5, inSystem: true }],
      issuer_comment: '',
    }
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0] },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], status: 'DELETING', updated_at: 'V2' })
    NeedleSetAPI.getById.mockRejectedValueOnce(new Error('network timeout'))

    await openDeleteConfirm()
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled())
    expect(SpareNeedleRequestAPI.delete).not.toHaveBeenCalled()
    expect(NeedleSetAPI.updateStockCas).not.toHaveBeenCalled()
  })

  it('C7/D5: warns and retains marker when deleting RETURN_SPARE log fails during rollback', async () => {
    mocks.spareReqs[0] = {
      ...mocks.spareReqs[0],
      status: 'PREPARED',
      updated_at: 'V1',
      prepared_at: '2026-12-01T08:00:00Z',
      issued_items: [
        { setId: 's2', quantity: 5, inSystem: true },
        { setId: 'SET-MISSING-999', quantity: 3, inSystem: true },
      ],
      issuer_comment: '',
    }
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0] },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], status: 'DELETING', updated_at: 'V2' })
    NeedleSetAPI.getById.mockImplementation(async (id) => (
      id === 's2' || id === 'SET-B-01' ? { ...mocks.sets[1], quantity: 50 } : null
    ))
    NeedleSetAPI.updateStockCas.mockResolvedValue({ ...mocks.sets[1], quantity: 55, updated_at: 'SV2' })
    NeedleHistoryAPI.create.mockResolvedValueOnce({ id: 'LOG-RETURN-SPARE-req-del-1-s2' })
    NeedleHistoryAPI.deleteManyByIds.mockRejectedValueOnce(new Error('log delete failed'))

    await openDeleteConfirm()
    await waitFor(() => expect(mocks.toast.warning).toHaveBeenCalledWith(
      'ลบประวัติการคืนสต็อกย้อนหลังไม่สำเร็จ',
      expect.stringContaining('LOG-RETURN-SPARE-req-del-1-s2')
    ))
    expect(SpareNeedleRequestAPI.delete).not.toHaveBeenCalled()
  })

  it('C7 round5: retry with retained marker and orphan RETURN_SPARE log aborts instead of skipping refund', async () => {
    localStorage.setItem(
      'txops_spare_return_pending:req-del-1:s2',
      JSON.stringify({ prevBal: 50, nextBal: 55 })
    )
    mocks.spareReqs[0] = {
      ...mocks.spareReqs[0],
      status: 'PREPARED',
      updated_at: 'V1',
      prepared_at: '2026-12-01T08:00:00Z',
      issued_items: [{ setId: 's2', quantity: 5, inSystem: true }],
      issuer_comment: '',
    }
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      record: { ...mocks.spareReqs[0] },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mocks.spareReqs[0], status: 'DELETING', updated_at: 'V2' })
    NeedleHistoryAPI.list.mockResolvedValue([
      { id: 'LOG-RETURN-SPARE-req-del-1-s2', action: 'RETURN_SPARE', setId: 's2', refNo: 'SNR-DEL-1' },
    ])
    // Stock was rolled back to prevBal (50), not nextBal (55).
    NeedleSetAPI.getById.mockResolvedValue({ ...mocks.sets[1], quantity: 50 })

    await openDeleteConfirm()
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled())
    expect(SpareNeedleRequestAPI.delete).not.toHaveBeenCalled()
    expect(localStorage.getItem('txops_spare_return_pending:req-del-1:s2')).not.toBeNull()
    localStorage.removeItem('txops_spare_return_pending:req-del-1:s2')
  })

  it('B-1: delete-only needlestock user cannot delete a spare request without edit', async () => {
    mocks.perms = { canAdd: false, canEdit: false, canDelete: true }
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('ขอเบิกเข็ม')[0])
    await screen.findAllByText('SNR-DEL-1')

    expect(screen.queryByTitle('ลบใบเบิกและคืนเข็มเข้าคลังสต็อกอัตโนมัติ')).not.toBeInTheDocument()
    expect(SpareNeedleRequestAPI.delete).not.toHaveBeenCalled()
  })

  it('BUG-029: add-only needlestock user cannot open stock transactions that require edit', async () => {
    mocks.perms = { canAdd: true, canEdit: false, canDelete: false }
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    // Stock transaction entry points (header/card/table/FAB) require edit.
    expect(screen.queryAllByTitle(/ทำรายการสต็อก/)).toHaveLength(0)
    expect(screen.queryAllByRole('button', { name: /ทำรายการสต็อก/ })).toHaveLength(0)
    // Add-new-set remains available for add-only users (backend insert allows add).
    expect(screen.getByText('เพิ่มชุดเข็มใหม่')).toBeInTheDocument()
  })

  it('AO-4: read-only needlestock user cannot open update-grade from the image gallery', async () => {
    mocks.perms = { canAdd: false, canEdit: false, canDelete: false }
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('คลิกเพื่อดู/เพิ่มรูปภาพ')[0])

    expect(await screen.findByText('ยังไม่มีรูปภาพสำหรับชุดเข็มนี้')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /ถ่ายภาพ/ })).not.toBeInTheDocument()
  })
})
