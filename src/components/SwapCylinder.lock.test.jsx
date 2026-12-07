import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import SwapCylinderModal from './SwapCylinder'

vi.mock('../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

describe('SwapCylinderModal saving lock safety (Rule #8)', () => {
  const sampleData = [
    { id: 'c1', Serial_NOW: 'SN-101', NewMC: 'MC-01', Location: 'GK1', Standard: 'STD-1' },
    { id: 'c2', Serial_NOW: 'SN-102', NewMC: 'MC-02', Location: 'GK1', Standard: 'STD-2' },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    window.alert = vi.fn()
  })

  it('resets saving lock cleanly in finally when onSwap rejects with null', async () => {
    const onSwap = vi.fn().mockRejectedValueOnce(null)
    render(<SwapCylinderModal open data={sampleData} onClose={vi.fn()} onSwap={onSwap} />)

    fireEvent.click(screen.getAllByText('SN-101')[0])
    fireEvent.click(screen.getAllByText('SN-102')[1])
    fireEvent.click(screen.getByRole('button', { name: /ถัดไป/ }))
    fireEvent.click(screen.getByRole('button', { name: /สลับกระบอก/ }))

    const confirmBtn = screen.getByRole('button', { name: /ยืนยันสลับกระบอก/ })
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(onSwap).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /ยืนยันสลับกระบอก/ })).not.toBeDisabled()
    })
  })

  it('guards against synchronous double-click on confirm with savingRef (#19)', async () => {
    let resolveSwap
    const onSwap = vi.fn(() => new Promise((resolve) => { resolveSwap = resolve }))
    render(<SwapCylinderModal open data={sampleData} onClose={vi.fn()} onSwap={onSwap} />)

    fireEvent.click(screen.getAllByText('SN-101')[0])
    fireEvent.click(screen.getAllByText('SN-102')[1])
    fireEvent.click(screen.getByRole('button', { name: /ถัดไป/ }))
    fireEvent.click(screen.getByRole('button', { name: /สลับกระบอก/ }))

    const confirmBtn = screen.getByRole('button', { name: /ยืนยันสลับกระบอก/ })
    fireEvent.click(confirmBtn)
    fireEvent.click(confirmBtn)

    expect(onSwap).toHaveBeenCalledTimes(1)
    resolveSwap()
    await waitFor(() => {
      expect(onSwap).toHaveBeenCalledTimes(1)
    })
  })
})
