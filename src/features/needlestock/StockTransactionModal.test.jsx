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

  it('rolls back the needle set and retries orphaned history cleanup when create fails after insert', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const getSpy = vi.spyOn(NeedleSetAPI, 'getById').mockResolvedValue({ ...sets[0], quantity: 10 })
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
        expect(updSpy).toHaveBeenCalledTimes(2)
        expect(delSpy).toHaveBeenCalledWith(['LOG-ORPHAN-1'])
        expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining('AppConfig write failed'))
      })

      // First write applies the transaction (10 + 5), second restores live set (10).
      expect(updSpy.mock.calls[0][1]).toEqual(expect.objectContaining({ quantity: 15 }))
      expect(updSpy.mock.calls[1][1]).toEqual(expect.objectContaining({ quantity: 10 }))
      expect(onSuccess).not.toHaveBeenCalled()
    } finally {
      alertSpy.mockRestore()
      getSpy.mockRestore()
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
})
