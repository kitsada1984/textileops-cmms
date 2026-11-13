import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { StepReportProblem } from './stepReportProblem'

describe('StepReportProblem component', () => {
  const defaultProps = {
    problem: '',
    setProblem: vi.fn(),
    urgency: 'ปกติ',
    setUrgency: vi.fn(),
    error: '',
    saving: false,
    submit: vi.fn(),
    repairType: 'EASY',
    inputStyle: {},
  }

  it('renders priority buttons and directly displays EASY chips when repairType is EASY', () => {
    render(<StepReportProblem {...defaultProps} />)

    expect(screen.getByText('🟢 ปกติ')).toBeInTheDocument()
    expect(screen.getByText('🟡 ด่วน')).toBeInTheDocument()
    expect(screen.getByText('🔴 ด่วนที่สุด')).toBeInTheDocument()

    // Directly shows Easy category header without redundant tab buttons
    expect(screen.getByText(/ตัวเลือกอาการเสียด่วน \(งานทั่วไป\)/)).toBeInTheDocument()
    // Should display easy items
    expect(screen.getByText('เข็มหัก')).toBeInTheDocument()
    expect(screen.getByText('ผ้าร่วง')).toBeInTheDocument()
    expect(screen.getByText('น้ำมันหมด')).toBeInTheDocument()
    // Should NOT display complex items in EASY mode
    expect(screen.queryByText('เครื่องมีเสียงดังผิดปกติ')).not.toBeInTheDocument()
  })

  it('renders directly COMPLEX chips when repairType is COMPLEX', () => {
    render(<StepReportProblem {...defaultProps} repairType="COMPLEX" />)

    expect(screen.getByText(/ตัวเลือกอาการเสียด่วน \(งานยาก \/ ซ่อมใหญ่\)/)).toBeInTheDocument()
    expect(screen.getByText('เครื่องมีเสียงดังผิดปกติ')).toBeInTheDocument()
    expect(screen.getByText('รอบกระบอกสะดุด / ติดขัด')).toBeInTheDocument()
    // Should NOT display easy items in COMPLEX mode
    expect(screen.queryByText('ผ้าร่วง')).not.toBeInTheDocument()
  })

  it('toggles chip into problem text when clicked', () => {
    let currentProblem = ''
    const setProblemMock = vi.fn((updater) => {
      currentProblem = typeof updater === 'function' ? updater(currentProblem) : updater
    })

    const { rerender } = render(
      <StepReportProblem {...defaultProps} problem={currentProblem} setProblem={setProblemMock} />
    )

    const needleChip = screen.getByText('เข็มหัก')
    fireEvent.click(needleChip)

    expect(setProblemMock).toHaveBeenCalled()
    // Rerender with updated problem string
    rerender(
      <StepReportProblem {...defaultProps} problem="เข็มหัก" setProblem={setProblemMock} />
    )

    // Should now show checked count in clear button
    expect(screen.getByText(/ล้างที่เลือก \(1\)/)).toBeInTheDocument()
  })

  it('strictly separates easy and complex options according to repairType without redundant tabs', () => {
    const { rerender } = render(<StepReportProblem {...defaultProps} repairType="EASY" />)

    // Verify no redundant segmented tabs exist
    expect(screen.queryByRole('button', { name: /⚡ งานทั่วไป/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /🛡️ งานยาก/ })).not.toBeInTheDocument()
    expect(screen.queryByText('ทั้งหมด')).not.toBeInTheDocument()

    // Easy chips are present
    expect(screen.getByText('เข็มหัก')).toBeInTheDocument()
    expect(screen.queryByText('เครื่องมีเสียงดังผิดปกติ')).not.toBeInTheDocument()

    // Rerender as COMPLEX
    rerender(<StepReportProblem {...defaultProps} repairType="COMPLEX" />)
    expect(screen.queryByText('เข็มหัก')).not.toBeInTheDocument()
    expect(screen.getByText('เครื่องมีเสียงดังผิดปกติ')).toBeInTheDocument()
  })

  it('allows clearing selected chips with the clear button', () => {
    const setProblemMock = vi.fn()
    render(
      <StepReportProblem
        {...defaultProps}
        problem="เข็มหัก, เส้นเข็ม (ข้อความที่พิมพ์เอง)"
        setProblem={setProblemMock}
      />
    )

    const clearButton = screen.getByRole('button', { name: /ล้างที่เลือก/ })
    expect(clearButton).toBeInTheDocument()

    fireEvent.click(clearButton)
    expect(setProblemMock).toHaveBeenCalled()
  })
})
