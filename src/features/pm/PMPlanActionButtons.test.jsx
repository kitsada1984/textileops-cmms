import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import PMPlanActionButtons from './PMPlanActionButtons'

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}))

vi.mock('../../utils/googleSheetsSync', () => ({
  syncRowsToGoogleSheet: vi.fn().mockResolvedValue({ sheetName: 'แผน PM', rowCount: 1 }),
}))

describe('PMPlanActionButtons component', () => {
  const defaultProps = {
    cols: [{ key: 'Machine', label: 'Machine' }],
    displayRows: [{ Machine: 'MC-01', Type: 'S', Next_PM_Date: '2026-12-30', Remark: 'Test' }],
    totalCount: 10,
    syncLatestFromCenterCheck: vi.fn(),
    syncingPM: false,
    getPMCylinderType: vi.fn((r) => r.Type || 'S'),
  }

  it('renders the action buttons row with compact ergonomics (h-7, min-h-[28px], text-[11px])', () => {
    render(<PMPlanActionButtons {...defaultProps} />)

    const row = screen.getByTestId('pm-plan-action-buttons-row')
    expect(row).toBeInTheDocument()
    expect(row.className).toContain('flex items-center gap-1.5 flex-nowrap overflow-x-auto')

    const syncCenterCheckBtn = screen.getByRole('button', { name: /ซิงค์วันที่เช็คศูนย์/ })
    expect(syncCenterCheckBtn).toBeInTheDocument()
    expect(syncCenterCheckBtn.className).toContain('h-7')
    expect(syncCenterCheckBtn.className).toContain('min-h-[28px]')
    expect(syncCenterCheckBtn.className).toContain('text-[11px]')
    expect(syncCenterCheckBtn.className).toContain('rounded-xl')

    const sheetSyncBtn = screen.getByRole('button', { name: /อัปเดต Sheet/ })
    expect(sheetSyncBtn).toBeInTheDocument()
    expect(sheetSyncBtn.className).toContain('h-7')
    expect(sheetSyncBtn.className).toContain('min-h-[28px]')
    expect(sheetSyncBtn.className).toContain('text-[11px]')
    expect(sheetSyncBtn.className).toContain('rounded-xl')
  })

  it('calls syncLatestFromCenterCheck when clicked', () => {
    const syncLatestFromCenterCheck = vi.fn()
    render(<PMPlanActionButtons {...defaultProps} syncLatestFromCenterCheck={syncLatestFromCenterCheck} />)

    const syncCenterCheckBtn = screen.getByRole('button', { name: /ซิงค์วันที่เช็คศูนย์/ })
    fireEvent.click(syncCenterCheckBtn)
    expect(syncLatestFromCenterCheck).toHaveBeenCalledTimes(1)
  })

  it('shows loading state and disables button when syncingPM is true', () => {
    render(<PMPlanActionButtons {...defaultProps} syncingPM={true} />)

    const syncingBtn = screen.getByRole('button', { name: /กำลังซิงค์.../ })
    expect(syncingBtn).toBeInTheDocument()
    expect(syncingBtn).toBeDisabled()
  })
})
