import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StockTransactionModal } from './StockTransactionModal'
import { NeedleSetAPI } from '../../api/entities'

// Characterization tests: lock the transaction modal type-specific
// fields before splitting them out of the modal component.

const sets = [
  { id: 's1', setId: 'SET-A-01', grade: 'เกรด A', machineId: 'MC-01', quantity: 10 },
]

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}))

function renderOpen() {
  render(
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
})
