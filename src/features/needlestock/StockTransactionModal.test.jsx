import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StockTransactionModal } from './StockTransactionModal'
import { AddNewNeedleSetModal, UpdateGradeModal } from './needleSetModals'
import { NeedleHistoryAPI, NeedleSetAPI } from '../../api/entities'
import * as mediaUploader from '../../modules/media/mediaUploader'

// Characterization tests: lock the transaction modal type-specific
// fields before splitting them out of the modal component.

const { mockToast } = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

const sets = [
  { id: 's1', setId: 'SET-A-01', grade: 'เกรด A', machineId: 'MC-01', quantity: 10 },
]

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

function renderOpen() {
  return render(
    <StockTransactionModal
      isOpen
      onClose={() => {}}
      currentSet={sets[0]}
      needleSets={sets}
      comboboxStore={{}}
      onLearnValues={() => {}}
      onSuccess={() => {}}
    />
  )
}

describe('StockTransactionModal characterization', () => {
  it('defaults the movement date to the local day, not the UTC day', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-10T18:30:00Z')) // 01:30 Asia/Bangkok on 12-11
    try {
      renderOpen()
      const dateInput = document.querySelector('input[type="date"]')
      expect(dateInput.value).toBe('2026-12-11')
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears a typed quantity when the selected needle set changes', () => {
    const twoSets = [
      { id: 's1', setId: 'SET-A-01', grade: 'เกรด A', machineId: 'MC-01', quantity: 10 },
      { id: 's2', setId: 'SET-B-01', grade: 'เกรด B', machineId: 'MC-02', quantity: 5 },
    ]
    render(
      <StockTransactionModal
        isOpen
        onClose={() => {}}
        currentSet={twoSets[0]}
        needleSets={twoSets}
        comboboxStore={{}}
        onLearnValues={() => {}}
        onSuccess={() => {}}
      />
    )

    const qtyInput = document.querySelector('input[type="number"]')
    fireEvent.change(qtyInput, { target: { value: '7' } })
    expect(qtyInput.value).toBe('7')

    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'SET-B-01' } })

    // The quantity was typed for SET-A-01 and must not carry over.
    expect(document.querySelector('input[type="number"]').value).toBe('')
  })

  it('discards an in-flight image upload when the set changes', async () => {
    const twoSets = [
      { id: 's1', setId: 'SET-A-01', grade: 'เกรด A', machineId: 'MC-01', quantity: 10 },
      { id: 's2', setId: 'SET-B-01', grade: 'เกรด B', machineId: 'MC-02', quantity: 5 },
    ]
    const upload = vi.spyOn(mediaUploader, 'uploadMedia').mockImplementation(
      () => new Promise((resolve) => { resolveUpload = resolve })
    )
    let resolveUpload
    try {
      render(
        <StockTransactionModal
          isOpen
          onClose={() => {}}
          currentSet={twoSets[0]}
          needleSets={twoSets}
          comboboxStore={{}}
          onLearnValues={() => {}}
          onSuccess={() => {}}
        />
      )

      fireEvent.change(document.querySelector('input[type="file"]'), {
        target: { files: [new File(['a'], 'a.png', { type: 'image/png' })] },
      })
      await waitFor(() => expect(upload).toHaveBeenCalledTimes(1))

      // Switch sets while the upload is still pending.
      fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'SET-B-01' } })
      resolveUpload({ imageUrl: 'https://example.com/set-a.png' })
      await new Promise((r) => setTimeout(r, 30))

      expect(document.querySelector('img[src*="set-a.png"]')).toBeNull()
    } finally {
      upload.mockRestore()
    }
  })

  it('rejects a zero quantity for IN instead of writing a no-op ledger row', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const casSpy = vi.spyOn(NeedleSetAPI, 'updateStockCas')
    try {
      renderOpen()
      fireEvent.click(screen.getByText('รับเข้า'))
      fireEvent.change(document.querySelector('input[type="number"]'), { target: { value: '0' } })
      fireEvent.submit(document.querySelector('form'))

      await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('จำนวนต้องมากกว่า 0'))
      expect(casSpy).not.toHaveBeenCalled()
    } finally {
      alertSpy.mockRestore()
      casSpy.mockRestore()
    }
  })

  it('shows IN-specific source options when receiving', () => {
    renderOpen()

    fireEvent.click(screen.getByText('รับเข้า'))

    expect(screen.getAllByText('สั่งซื้อของใหม่ (PO)').length).toBeGreaterThan(0)
  })

  it('shows ADJUST-specific reason options on recount', () => {
    renderOpen()

    fireEvent.click(screen.getByText('ตัดยอด'))

    expect(
      screen.getAllByText('ตรวจนับสต็อกประจำเดือน (ยอดจริงไม่ตรง)').length
    ).toBeGreaterThan(0)
  })

  it('rejects concurrent OUT when live DB stock dropped below requested quantity instead of clamping to 0', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const getSpy = vi.spyOn(NeedleSetAPI, 'getById').mockResolvedValueOnce({ ...sets[0], quantity: 3 })
    const updSpy = vi.spyOn(NeedleSetAPI, 'update').mockResolvedValueOnce({})

    try {
      renderOpen()
      fireEvent.click(screen.getByText('เบิกออก'))
      fireEvent.change(screen.getByPlaceholderText('กรอกจำนวน เช่น 100'), { target: { value: '8' } })
      fireEvent.change(screen.getByPlaceholderText(/เลือก 'PM', 'SPARE'/), { target: { value: 'SPARE' } })
      fireEvent.change(screen.getByPlaceholderText('ระบุชื่อช่าง'), { target: { value: 'ช่างหนึ่ง' } })
      fireEvent.click(screen.getByRole('button', { name: /ยืนยันทำรายการ/ }))

      await waitFor(() => {
        expect(getSpy).toHaveBeenCalled()
        expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining('3'))
      })
      expect(updSpy).not.toHaveBeenCalled()
    } finally {
      alertSpy.mockRestore()
      getSpy.mockRestore()
      updSpy.mockRestore()
    }
  })

  it('drops stale uploadMedia result and resets spinner across close/reopen in StockTransactionModal, AddNewNeedleSetModal, and UpdateGradeModal', async () => {
    vi.clearAllMocks()

    // 1. StockTransactionModal
    let resolveTxUpload
    const spyTx = vi.spyOn(mediaUploader, 'uploadMedia').mockImplementationOnce(
      () => new Promise((r) => { resolveTxUpload = r })
    )
    try {
      const txProps = {
        currentSet: sets[0],
        needleSets: sets,
        comboboxStore: {},
        onLearnValues: () => {},
        onSuccess: () => {},
        onClose: () => {},
      }
      const { rerender, unmount } = render(<StockTransactionModal isOpen {...txProps} />)
      const fileInput = document.querySelector('input[type="file"]')
      fireEvent.change(fileInput, { target: { files: [new File(['a'], 'tx.png', { type: 'image/png' })] } })
      await waitFor(() => expect(spyTx).toHaveBeenCalledTimes(1))

      rerender(<StockTransactionModal isOpen={false} {...txProps} />)
      rerender(<StockTransactionModal isOpen {...txProps} />)
      expect(document.querySelector('input[type="file"]')).not.toBeDisabled()

      resolveTxUpload({ imageUrl: 'https://example.com/stale-tx.png' })
      await new Promise((r) => setTimeout(r, 30))
      expect(mockToast.success).not.toHaveBeenCalledWith(expect.stringContaining('อัปโหลด'), expect.anything())
      expect(document.querySelector('img[src*="stale-tx"]')).toBeNull()
      unmount()

      // 2. AddNewNeedleSetModal
      vi.clearAllMocks()
      let resolveAddUpload
      spyTx.mockImplementationOnce(() => new Promise((r) => { resolveAddUpload = r }))
      const addProps = { needleSets: sets, comboboxStore: {}, onLearnValues: () => {}, onSuccess: () => {}, onClose: () => {} }
      const { rerender: rerenderAdd, unmount: unmountAdd } = render(<AddNewNeedleSetModal isOpen {...addProps} />)
      fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File(['b'], 'add.png', { type: 'image/png' })] } })
      await waitFor(() => expect(spyTx).toHaveBeenCalledTimes(1))

      rerenderAdd(<AddNewNeedleSetModal isOpen={false} {...addProps} />)
      rerenderAdd(<AddNewNeedleSetModal isOpen {...addProps} />)
      expect(document.querySelector('input[type="file"]')).not.toBeDisabled()

      resolveAddUpload({ imageUrl: 'https://example.com/stale-add.png' })
      await new Promise((r) => setTimeout(r, 30))
      expect(mockToast.success).not.toHaveBeenCalledWith(expect.stringContaining('อัปโหลด'), expect.anything())
      expect(document.querySelector('img[src*="stale-add"]')).toBeNull()
      unmountAdd()

      // 3. UpdateGradeModal
      vi.clearAllMocks()
      let resolveGradeUpload
      spyTx.mockImplementationOnce(() => new Promise((r) => { resolveGradeUpload = r }))
      const gradeProps = { currentSet: sets[0], comboboxStore: {}, onLearnValues: () => {}, onSuccess: () => {}, onClose: () => {} }
      const { rerender: rerenderGrade } = render(<UpdateGradeModal isOpen {...gradeProps} />)
      fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File(['c'], 'grade.png', { type: 'image/png' })] } })
      await waitFor(() => expect(spyTx).toHaveBeenCalledTimes(1))

      rerenderGrade(<UpdateGradeModal isOpen={false} {...gradeProps} />)
      rerenderGrade(<UpdateGradeModal isOpen {...gradeProps} />)
      expect(document.querySelector('input[type="file"]')).not.toBeDisabled()

      resolveGradeUpload({ imageUrl: 'https://example.com/stale-grade.png' })
      await new Promise((r) => setTimeout(r, 30))
      expect(mockToast.success).not.toHaveBeenCalledWith(expect.stringContaining('อัปโหลด'), expect.anything())
      expect(document.querySelector('img[src*="stale-grade"]')).toBeNull()
    } finally {
      spyTx.mockRestore()
    }
  })

  it('rejects the stock write and surfaces the conflict when another user changed the quantity first', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const getSpy = vi.spyOn(NeedleSetAPI, 'getById').mockResolvedValue({ ...sets[0], quantity: 10 })
    const conflict = Object.assign(new Error('สต็อกชุดเข็มถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก'), { code: 'NEEDLE_STOCK_CONFLICT' })
    const casSpy = vi.spyOn(NeedleSetAPI, 'updateStockCas').mockRejectedValueOnce(conflict)
    const createSpy = vi.spyOn(NeedleHistoryAPI, 'create').mockResolvedValue({})

    try {
      renderOpen()
      fireEvent.click(screen.getByText('รับเข้า'))
      fireEvent.change(screen.getByPlaceholderText('กรอกจำนวน เช่น 100'), { target: { value: '5' } })
      fireEvent.change(screen.getByPlaceholderText('ระบุชื่อช่าง'), { target: { value: 'ช่างหนึ่ง' } })
      fireEvent.click(screen.getByRole('button', { name: /ยืนยันทำรายการ/ }))

      await waitFor(() => {
        expect(casSpy).toHaveBeenCalledWith(expect.objectContaining({ expectedQty: 10, nextQty: 15 }))
        expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น'))
      })
      expect(createSpy).not.toHaveBeenCalled()
    } finally {
      alertSpy.mockRestore()
      getSpy.mockRestore()
      casSpy.mockRestore()
      createSpy.mockRestore()
    }
  })

  it('warns when the stock rollback itself fails instead of claiming a clean revert', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const getSpy = vi.spyOn(NeedleSetAPI, 'getById').mockResolvedValue({ ...sets[0], quantity: 10 })
    const casSpy = vi.spyOn(NeedleSetAPI, 'updateStockCas')
      .mockResolvedValueOnce({}) // forward stock write
      .mockRejectedValueOnce(new Error('conflict')) // compensating write
    const createSpy = vi.spyOn(NeedleHistoryAPI, 'create').mockRejectedValue(new Error('ledger down'))

    try {
      renderOpen()
      fireEvent.click(screen.getByText('รับเข้า'))
      fireEvent.change(screen.getByPlaceholderText('กรอกจำนวน เช่น 100'), { target: { value: '5' } })
      fireEvent.change(screen.getByPlaceholderText('ระบุชื่อช่าง'), { target: { value: 'ช่างหนึ่ง' } })
      fireEvent.click(screen.getByRole('button', { name: /ยืนยันทำรายการ/ }))

      await waitFor(() => {
        expect(casSpy).toHaveBeenCalledTimes(2)
        expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining('คืนยอดอัตโนมัติไม่สำเร็จ'))
      })
    } finally {
      alertSpy.mockRestore()
      getSpy.mockRestore()
      casSpy.mockRestore()
      createSpy.mockRestore()
    }
  })

  it('rolls back the needle set and retries orphaned history cleanup when create fails after insert', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const getSpy = vi.spyOn(NeedleSetAPI, 'getById').mockResolvedValue({ ...sets[0], quantity: 10 })
    // The forward write must be the CAS spy too, otherwise the real
    // updateStockCas falls back to `update` and the test never sees the CAS.
    const casSpy = vi.spyOn(NeedleSetAPI, 'updateStockCas').mockResolvedValue({})
    const updSpy = vi.spyOn(NeedleSetAPI, 'update').mockResolvedValue({})
    const orphanErr = Object.assign(new Error('AppConfig write failed'), {
      orphanHistoryLogId: 'LOG-ORPHAN-1',
    })
    const createSpy = vi.spyOn(NeedleHistoryAPI, 'create').mockRejectedValueOnce(orphanErr)
    const delSpy = vi.spyOn(NeedleHistoryAPI, 'deleteManyByIds').mockResolvedValue(true)

    try {
      const onSuccess = vi.fn()
      render(
        <StockTransactionModal
          isOpen
          onClose={() => {}}
          currentSet={sets[0]}
          needleSets={sets}
          comboboxStore={{}}
          onLearnValues={() => {}}
          onSuccess={onSuccess}
        />
      )

      fireEvent.click(screen.getByText('รับเข้า'))
      fireEvent.change(screen.getByPlaceholderText('กรอกจำนวน เช่น 100'), { target: { value: '5' } })
      fireEvent.change(screen.getByPlaceholderText('ระบุชื่อช่าง'), { target: { value: 'ช่างหนึ่ง' } })
      fireEvent.click(screen.getByRole('button', { name: /ยืนยันทำรายการ/ }))

      await waitFor(() => {
        expect(createSpy).toHaveBeenCalled()
        expect(casSpy).toHaveBeenCalledTimes(2)              // forward write + rollback
        expect(delSpy).toHaveBeenCalledWith(['LOG-ORPHAN-1'])
        expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining('AppConfig write failed'))
      })

      // First write applies the transaction (10 → 15), the second restores the
      // live set (15 → 10) through the same quantity compare-and-set, and the
      // absolute update must never touch the row in a guarded flow.
      expect(casSpy.mock.calls[0][0]).toEqual(expect.objectContaining({ expectedQty: 10, nextQty: 15 }))
      expect(casSpy.mock.calls[1][0]).toEqual(expect.objectContaining({ expectedQty: 15, nextQty: 10 }))
      expect(updSpy).not.toHaveBeenCalled()
      expect(onSuccess).not.toHaveBeenCalled()
    } finally {
      alertSpy.mockRestore()
      getSpy.mockRestore()
      casSpy.mockRestore()
      updSpy.mockRestore()
      createSpy.mockRestore()
      delSpy.mockRestore()
    }
  })

  it('#6 & #19: aborts StockTransactionModal / UpdateGradeModal when getById returns null and blocks rapid double-submit', async () => {    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const getSpy = vi.spyOn(NeedleSetAPI, 'getById').mockResolvedValue(null)
    const updSpy = vi.spyOn(NeedleSetAPI, 'update').mockResolvedValue({})
    try {
      const { unmount } = renderOpen()
      fireEvent.click(screen.getByText('รับเข้า'))
      fireEvent.change(screen.getByPlaceholderText('กรอกจำนวน เช่น 100'), { target: { value: '5' } })
      fireEvent.change(screen.getByPlaceholderText('ระบุชื่อช่าง'), { target: { value: 'ช่างหนึ่ง' } })
      fireEvent.click(screen.getByRole('button', { name: /ยืนยันทำรายการ/ }))

      await waitFor(() => {
        expect(getSpy).toHaveBeenCalled()
        expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining('ไม่พบ'))
      })
      expect(updSpy).not.toHaveBeenCalled()
      unmount()

      // Rapid double submit with synchronous submittingRef lock
      let resolveUpd
      getSpy.mockResolvedValue({ ...sets[0], quantity: 10 })
      updSpy.mockImplementationOnce(() => new Promise((r) => { resolveUpd = r }))
      renderOpen()
      fireEvent.click(screen.getByText('รับเข้า'))
      fireEvent.change(screen.getByPlaceholderText('กรอกจำนวน เช่น 100'), { target: { value: '4' } })
      fireEvent.change(screen.getByPlaceholderText('ระบุชื่อช่าง'), { target: { value: 'ช่างหนึ่ง' } })
      const form = screen.getByRole('button', { name: /ยืนยันทำรายการ/ }).closest('form')
      fireEvent.submit(form)
      fireEvent.submit(form)

      await waitFor(() => {
        expect(updSpy).toHaveBeenCalledTimes(1)
      })
      resolveUpd({})
    } finally {
      alertSpy.mockRestore()
      getSpy.mockRestore()
      updSpy.mockRestore()
    }
  })

  it('A-02 regression: transport 404 on live needle-set read falls back to snapshot instead of aborting as deleted', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const transport404 = Object.assign(new Error('404 Not Found'), { status: 404 })
    const getSpy = vi.spyOn(NeedleSetAPI, 'getById').mockRejectedValue(transport404)
    const casSpy = vi.spyOn(NeedleSetAPI, 'updateStockCas').mockResolvedValue({})
    const historySpy = vi.spyOn(NeedleHistoryAPI, 'create').mockResolvedValue({})

    try {
      const { unmount } = renderOpen()
      fireEvent.click(screen.getByText('รับเข้า'))
      fireEvent.change(screen.getByPlaceholderText('กรอกจำนวน เช่น 100'), { target: { value: '5' } })
      fireEvent.change(screen.getByPlaceholderText('ระบุชื่อช่าง'), { target: { value: 'ช่างหนึ่ง' } })
      fireEvent.click(screen.getByRole('button', { name: /ยืนยันทำรายการ/ }))

      await waitFor(() => expect(casSpy).toHaveBeenCalled())
      expect(alertSpy).not.toHaveBeenCalledWith(expect.stringContaining('ไม่พบชุดเข็ม'))
      unmount()

      casSpy.mockClear()
      const gradeSet = {
        id: 's1',
        setId: 'SET-A-01',
        grade: 'เกรด A',
        conditionDetail: 'ปกติ',
        machineId: 'MC-01',
        quantity: 50,
        location: 'STORE',
      }
      render(
        <UpdateGradeModal
          isOpen
          currentSet={gradeSet}
          comboboxStore={{}}
          onLearnValues={() => {}}
          onSuccess={() => {}}
          onClose={() => {}}
        />
      )
      fireEvent.click(screen.getByRole('button', { name: /บันทึกการเปลี่ยนแปลง/ }))

      await waitFor(() => expect(casSpy).toHaveBeenCalled())
      expect(alertSpy).not.toHaveBeenCalledWith(expect.stringContaining('ไม่พบชุดเข็ม'))
    } finally {
      alertSpy.mockRestore()
      getSpy.mockRestore()
      casSpy.mockRestore()
      historySpy.mockRestore()
    }
  })

  it('keeps the live quantity when only the grade/condition of a needle set is edited', async () => {
    const gradeSet = {
      id: 's1',
      setId: 'SET-A-01',
      grade: 'เกรด A',
      conditionDetail: 'ปกติ',
      machineId: 'MC-01',
      quantity: 50,
      location: 'STORE',
    }
    const getSpy = vi.spyOn(NeedleSetAPI, 'getById').mockResolvedValue({ ...gradeSet, quantity: 40 })
    const updateSpy = vi.spyOn(NeedleSetAPI, 'update').mockResolvedValue({})
    const casSpy = vi.spyOn(NeedleSetAPI, 'updateStockCas').mockResolvedValue({})
    const historySpy = vi.spyOn(NeedleHistoryAPI, 'create').mockResolvedValue({})

    try {
      render(
        <UpdateGradeModal
          isOpen
          currentSet={gradeSet}
          comboboxStore={{}}
          onLearnValues={() => {}}
          onSuccess={() => {}}
          onClose={() => {}}
        />
      )
      fireEvent.click(screen.getByRole('button', { name: /บันทึกการเปลี่ยนแปลง/ }))

      await waitFor(() => expect(casSpy).toHaveBeenCalled())
      // A grade/condition save must not guard (or overwrite) Quantity: a
      // colleague's issue between read and save is not a conflict here.
      expect(casSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: 's1', nextQty: null })
      )
      expect(historySpy).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 40, qtyChange: 0, balanceAfter: 40 })
      )
    } finally {
      getSpy.mockRestore()
      updateSpy.mockRestore()
      casSpy.mockRestore()
      historySpy.mockRestore()
    }
  })

  it('applies an explicitly edited quantity on the grade/condition modal', async () => {
    const gradeSet = {
      id: 's1',
      setId: 'SET-A-01',
      grade: 'เกรด A',
      conditionDetail: 'ปกติ',
      machineId: 'MC-01',
      quantity: 50,
      location: 'STORE',
    }
    const getSpy = vi.spyOn(NeedleSetAPI, 'getById').mockResolvedValue({ ...gradeSet, quantity: 50 })
    const updateSpy = vi.spyOn(NeedleSetAPI, 'update').mockResolvedValue({})
    const casSpy = vi.spyOn(NeedleSetAPI, 'updateStockCas').mockResolvedValue({})
    const historySpy = vi.spyOn(NeedleHistoryAPI, 'create').mockResolvedValue({})

    try {
      render(
        <UpdateGradeModal
          isOpen
          currentSet={gradeSet}
          comboboxStore={{}}
          onLearnValues={() => {}}
          onSuccess={() => {}}
          onClose={() => {}}
        />
      )
      fireEvent.change(screen.getByDisplayValue('50'), { target: { value: '35' } })
      fireEvent.click(screen.getByRole('button', { name: /บันทึกการเปลี่ยนแปลง/ }))

      await waitFor(() => expect(casSpy).toHaveBeenCalled())
      expect(casSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: 's1', expectedQty: 50, nextQty: 35 })
      )
      expect(historySpy).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 35, qtyChange: -15, balanceAfter: 35 })
      )
    } finally {
      getSpy.mockRestore()
      updateSpy.mockRestore()
      casSpy.mockRestore()
      historySpy.mockRestore()
    }
  })

  it('residual A-14: UpdateGradeModal uses one canonical ledger id for both id and logId', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const gradeSet = {
      id: 's1',
      setId: 'SET-A-01',
      grade: 'เกรด A',
      conditionDetail: 'ปกติ',
      machineId: 'MC-01',
      quantity: 50,
      location: 'STORE',
    }
    const getSpy = vi.spyOn(NeedleSetAPI, 'getById').mockResolvedValue({ ...gradeSet, quantity: 50 })
    const updateSpy = vi.spyOn(NeedleSetAPI, 'update').mockResolvedValue({})
    const casSpy = vi.spyOn(NeedleSetAPI, 'updateStockCas').mockResolvedValue({})
    const historySpy = vi.spyOn(NeedleHistoryAPI, 'create').mockResolvedValue({})
    let tick = 1000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => { tick += 1; return tick })
    try {
      render(
        <UpdateGradeModal
          isOpen
          currentSet={gradeSet}
          comboboxStore={{}}
          onLearnValues={() => {}}
          onSuccess={() => {}}
          onClose={() => {}}
        />
      )
      fireEvent.click(screen.getByRole('button', { name: /บันทึกการเปลี่ยนแปลง/ }))

      await waitFor(() => expect(historySpy).toHaveBeenCalled())
      const log = historySpy.mock.calls.at(-1)[0]
      expect(log.id).toBe(log.logId)
      expect(String(log.id)).toMatch(/^LOG-/)
    } finally {
      alertSpy.mockRestore()
      getSpy.mockRestore()
      updateSpy.mockRestore()
      casSpy.mockRestore()
      historySpy.mockRestore()
      nowSpy.mockRestore()
    }
  })

  it('residual: StockTransactionModal uses one canonical ledger id for both id and logId', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const getSpy = vi.spyOn(NeedleSetAPI, 'getById').mockResolvedValue({ ...sets[0], quantity: 10 })
    const casSpy = vi.spyOn(NeedleSetAPI, 'updateStockCas').mockResolvedValue({})
    const createSpy = vi.spyOn(NeedleHistoryAPI, 'create').mockResolvedValue({})
    let tick = 1000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => { tick += 1; return tick })
    try {
      renderOpen()
      fireEvent.click(screen.getByText('รับเข้า'))
      fireEvent.change(screen.getByPlaceholderText('กรอกจำนวน เช่น 100'), { target: { value: '5' } })
      fireEvent.change(screen.getByPlaceholderText('ระบุชื่อช่าง'), { target: { value: 'ช่างหนึ่ง' } })
      fireEvent.click(screen.getByRole('button', { name: /ยืนยันทำรายการ/ }))

      await waitFor(() => expect(createSpy).toHaveBeenCalled())
      const log = createSpy.mock.calls.at(-1)[0]
      expect(log.id).toBe(log.logId)
      expect(String(log.id)).toMatch(/^LOG-/)
    } finally {
      alertSpy.mockRestore()
      getSpy.mockRestore()
      casSpy.mockRestore()
      createSpy.mockRestore()
      nowSpy.mockRestore()
    }
  })
})
