import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { StepReportTypeSelector } from './stepReportTypeSelector'

describe('StepReportTypeSelector characterization & regression', () => {
  const sampleTechs = [{ name: 'ช่างเอ' }, { name: 'ช่างบี' }]
  const inputStyle = { width: '100%' }

  it('hides custom input on initial load when techList has registered technicians and none selected', () => {
    render(
      <StepReportTypeSelector
        repairType="EASY"
        setRepairType={vi.fn()}
        techList={sampleTechs}
        assignedTech=""
        setAssignedTech={vi.fn()}
        inputStyle={inputStyle}
      />
    )

    // The dropdown is rendered
    expect(screen.getByText('- กรุณาเลือกช่างผู้รับผิดชอบ -')).toBeInTheDocument()
    // The custom input MUST NOT be rendered prematurely (avoids layout shift and flicker)
    expect(screen.queryByPlaceholderText('พิมพ์ชื่อช่างผู้รับผิดชอบ...')).toBeNull()
  })

  it('shows custom text input when user chooses custom option (__custom__)', () => {
    const setAssignedTech = vi.fn()
    const { rerender } = render(
      <StepReportTypeSelector
        repairType="EASY"
        setRepairType={vi.fn()}
        techList={sampleTechs}
        assignedTech=""
        setAssignedTech={setAssignedTech}
        inputStyle={inputStyle}
      />
    )

    const select = screen.getByRole('combobox')
    fireEvent.change(select, { target: { value: '__custom__' } })
    expect(setAssignedTech).toHaveBeenCalledWith('__custom__')

    // Rerender with assignedTech = '__custom__'
    rerender(
      <StepReportTypeSelector
        repairType="EASY"
        setRepairType={vi.fn()}
        techList={sampleTechs}
        assignedTech="__custom__"
        setAssignedTech={setAssignedTech}
        inputStyle={inputStyle}
      />
    )

    expect(screen.getByPlaceholderText('พิมพ์ชื่อช่างผู้รับผิดชอบ...')).toBeInTheDocument()
  })

  it('shows custom text input when techList is empty as fallback', () => {
    render(
      <StepReportTypeSelector
        repairType="EASY"
        setRepairType={vi.fn()}
        techList={[]}
        assignedTech=""
        setAssignedTech={vi.fn()}
        inputStyle={inputStyle}
      />
    )

    expect(screen.getByPlaceholderText('พิมพ์ชื่อช่างผู้รับผิดชอบ...')).toBeInTheDocument()
  })

  it('allows selecting any technician in EASY mode, even if they are busy', () => {
    const mixedTechs = [
      { name: 'ช่างว่าง', isBusy: false },
      { name: 'ช่างติดงาน', isBusy: true, machineMc: 'DA-301M' },
    ]
    render(
      <StepReportTypeSelector
        repairType="EASY"
        setRepairType={vi.fn()}
        techList={mixedTechs}
        assignedTech=""
        setAssignedTech={vi.fn()}
        inputStyle={inputStyle}
      />
    )

    const busyOption = screen.getByText('ช่างติดงาน (ติดเครื่อง DA-301M)')
    expect(busyOption).not.toBeDisabled()

    const idleOption = screen.getByText('ช่างว่าง (ว่าง)')
    expect(idleOption).not.toBeDisabled()
  })

  it('hides technician selector and displays supervisor forward notice in COMPLEX mode', () => {
    const mixedTechs = [
      { name: 'ช่างว่าง', isBusy: false },
      { name: 'ช่างติดงาน', isBusy: true, machineMc: 'DA-301M', jobId: 'JOB-001' },
    ]
    render(
      <StepReportTypeSelector
        repairType="COMPLEX"
        setRepairType={vi.fn()}
        techList={mixedTechs}
        assignedTech=""
        setAssignedTech={vi.fn()}
        inputStyle={inputStyle}
        machineMc="MC-105"
      />
    )

    // Technician dropdown is hidden for employees
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByText(/เลือกช่างผู้รับผิดชอบงานนี้/)).toBeNull()

    // Supervisor assignment notice is rendered
    expect(screen.getByText(/การมอบหมายช่างสำหรับงานยาก/)).toBeInTheDocument()
    expect(screen.getByText(/พนักงานผู้แจ้งไม่มีสิทธิ์เลือกช่างในขั้นตอนนี้/)).toBeInTheDocument()
    expect(screen.getByText(/หัวหน้าเป็นผู้มอบหมาย/)).toBeInTheDocument()
  })
})
