import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import CenterCheckActionButtons from './CenterCheckActionButtons'

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}))

vi.mock('../../utils/googleSheetsSync', () => ({
  syncRowsToGoogleSheet: vi.fn().mockResolvedValue({ sheetName: 'ประวัติการเช็คศูนย์', rowCount: 2 }),
}))

describe('CenterCheckActionButtons component', () => {
  const defaultProps = {
    canAdd: true,
    onBackToPMPlan: vi.fn(),
    initNewForm: vi.fn(),
    sheetColumns: [{ key: 'doc_no', label: 'เลขที่เอกสาร' }],
    filteredRecords: [{ id: 'cc-1', doc_no: 'CS-S-001', mc: 'MC-01' }],
    loadRecords: vi.fn(),
    recordsLoading: false,
    onOpenStandards: vi.fn(),
    onOpenSql: vi.fn(),
  }

  it('renders all action buttons with compact ergonomics (h-7, min-h-[28px], text-[11px], rounded-xl)', () => {
    render(<CenterCheckActionButtons {...defaultProps} count={5} activeSubTab="history" />)

    const row = screen.getByTestId('center-check-action-buttons-row')
    expect(row).toBeInTheDocument()
    expect(row.className).toContain('flex items-center gap-1.5 flex-nowrap overflow-x-auto')

    const historyBtn = screen.getByRole('button', { name: /ประวัติการตรวจ/ })
    expect(historyBtn).toBeInTheDocument()
    expect(historyBtn.className).toContain('h-7')
    expect(historyBtn.className).toContain('min-h-[28px]')
    expect(historyBtn.className).toContain('text-[11px]')
    expect(historyBtn.className).toContain('rounded-xl')
    expect(historyBtn.className).toContain('bg-blue-600')
    expect(screen.getByText('5')).toBeInTheDocument()

    const backBtn = screen.getByRole('button', { name: /กลับไปแผน PM/ })
    expect(backBtn).toBeInTheDocument()
    expect(backBtn.className).toContain('h-7')
    expect(backBtn.className).toContain('min-h-[28px]')
    expect(backBtn.className).toContain('text-[11px]')
    expect(backBtn.className).toContain('rounded-xl')

    const singleBtn = screen.getByRole('button', { name: /เช็คศูนย์ Single Jersey/ })
    expect(singleBtn).toBeInTheDocument()
    expect(singleBtn.className).toContain('h-7')
    expect(singleBtn.className).toContain('min-h-[28px]')

    const doubleBtn = screen.getByRole('button', { name: /เช็คศูนย์ Double Jersey/ })
    expect(doubleBtn).toBeInTheDocument()
    expect(doubleBtn.className).toContain('h-7')
    expect(doubleBtn.className).toContain('min-h-[28px]')

    const sheetBtn = screen.getByRole('button', { name: /อัปเดต Sheet/ })
    expect(sheetBtn).toBeInTheDocument()
    expect(sheetBtn.className).toContain('h-7')

    const standardsBtn = screen.getByRole('button', { name: /ตั้งค่ามาตรฐาน/ })
    expect(standardsBtn).toBeInTheDocument()
    expect(standardsBtn.className).toContain('h-7')

    const sqlBtn = screen.getByRole('button', { name: /SQL Schema/ })
    expect(sqlBtn).toBeInTheDocument()
    expect(sqlBtn.className).toContain('h-7')

    const refreshBtn = screen.getByRole('button', { name: /รีเฟรชข้อมูล/ })
    expect(refreshBtn).toBeInTheDocument()
    expect(refreshBtn.className).toContain('h-7')
  })

  it('triggers callbacks when action buttons are clicked', () => {
    const onBackToPMPlan = vi.fn()
    const initNewForm = vi.fn()
    const onOpenStandards = vi.fn()
    const onOpenSql = vi.fn()
    const loadRecords = vi.fn()

    render(
      <CenterCheckActionButtons
        {...defaultProps}
        onBackToPMPlan={onBackToPMPlan}
        initNewForm={initNewForm}
        onOpenStandards={onOpenStandards}
        onOpenSql={onOpenSql}
        loadRecords={loadRecords}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /กลับไปแผน PM/ }))
    expect(onBackToPMPlan).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))
    expect(initNewForm).toHaveBeenCalledWith('Single')

    fireEvent.click(screen.getByRole('button', { name: /เช็คศูนย์ Double Jersey/ }))
    expect(initNewForm).toHaveBeenCalledWith('Double')

    fireEvent.click(screen.getByRole('button', { name: /ตั้งค่ามาตรฐาน/ }))
    expect(onOpenStandards).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /SQL Schema/ }))
    expect(onOpenSql).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /รีเฟรชข้อมูล/ }))
    expect(loadRecords).toHaveBeenCalledTimes(1)
  })

  it('triggers setActiveSubTab when clicking ประวัติการตรวจ button', () => {
    const setActiveSubTab = vi.fn()
    render(
      <CenterCheckActionButtons
        {...defaultProps}
        activeSubTab="single_form"
        setActiveSubTab={setActiveSubTab}
        count={3}
      />
    )

    const historyBtn = screen.getByRole('button', { name: /ประวัติการตรวจ/ })
    fireEvent.click(historyBtn)
    expect(setActiveSubTab).toHaveBeenCalledWith('history')
  })

  it('renders active form badge when in form sub-tab', () => {
    render(
      <CenterCheckActionButtons
        {...defaultProps}
        activeSubTab="single_form"
        formType="Single"
        count={3}
      />
    )

    expect(screen.getByText(/ฟอร์มบันทึกใหม่ \(Single Jersey\)/)).toBeInTheDocument()
  })

  it('A-22: requires edit permission (not add) for the standards settings button', () => {
    const { rerender } = render(<CenterCheckActionButtons {...defaultProps} canAdd={true} canEdit={false} />)
    expect(screen.queryByRole('button', { name: /ตั้งค่ามาตรฐาน/ })).not.toBeInTheDocument()
    rerender(<CenterCheckActionButtons {...defaultProps} canAdd={false} canEdit={true} />)
    expect(screen.getByRole('button', { name: /ตั้งค่ามาตรฐาน/ })).toBeInTheDocument()
  })

  it('handles loading state for refresh button', () => {
    render(<CenterCheckActionButtons {...defaultProps} recordsLoading={true} />)

    const refreshBtn = screen.getByRole('button', { name: /รีเฟรชข้อมูล/ })
    expect(refreshBtn).toBeDisabled()
  })
})
