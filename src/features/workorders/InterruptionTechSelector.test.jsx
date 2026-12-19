import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { InterruptionTechSelector } from './InterruptionTechSelector'

describe('InterruptionTechSelector', () => {
  it('renders assigned technicians and allows toggling them', () => {
    const onChangeSelectedTechs = vi.fn()
    render(
      <InterruptionTechSelector
        assignedTechs={['ช่างสมชาย', 'ช่างวิชัย']}
        selectedTechs={['ช่างสมชาย']}
        onChangeSelectedTechs={onChangeSelectedTechs}
        noTechRemaining={false}
      />
    )

    expect(screen.getByText('ช่างสมชาย')).toBeInTheDocument()
    expect(screen.getByText('ช่างวิชัย')).toBeInTheDocument()

    // Clicking unselected technician
    fireEvent.click(screen.getByText('ช่างวิชัย'))
    expect(onChangeSelectedTechs).toHaveBeenCalledWith(['ช่างสมชาย', 'ช่างวิชัย'])
  })

  it('shows no-tech-remaining warning when all technicians are pulled', () => {
    render(
      <InterruptionTechSelector
        assignedTechs={['ช่างสมชาย']}
        selectedTechs={['ช่างสมชาย']}
        onChangeSelectedTechs={vi.fn()}
        noTechRemaining={true}
      />
    )

    expect(screen.getByText(/ไม่มีช่างอยู่ประจำเครื่องนี้แล้ว/i)).toBeInTheDocument()
    expect(screen.getByText(/ระบบจะหยุดนับเวลาทำงานชั่วคราว/i)).toBeInTheDocument()
  })

  it('shows remaining technicians when only a subset is pulled', () => {
    render(
      <InterruptionTechSelector
        assignedTechs={['ช่างสมชาย', 'ช่างวิชัย']}
        selectedTechs={['ช่างสมชาย']}
        onChangeSelectedTechs={vi.fn()}
        noTechRemaining={false}
      />
    )

    expect(screen.getByText(/ยังมีช่างประจำเครื่องทำงานอยู่ 1 ท่าน/i)).toBeInTheDocument()
    expect(screen.getByText('(ช่างวิชัย)')).toBeInTheDocument()
  })
})

describe('InterruptionTechSelector Round 4 fixes (BUG-033, BUG-040)', () => {
  it('BUG-033: trims assigned technician names before storing the selection', () => {
    const onChangeSelectedTechs = vi.fn()
    render(
      <InterruptionTechSelector
        assignedTechs={['ช่างสมชาย ']}
        selectedTechs={[]}
        onChangeSelectedTechs={onChangeSelectedTechs}
        noTechRemaining={false}
      />
    )

    fireEvent.click(screen.getByText('ช่างสมชาย'))
    expect(onChangeSelectedTechs).toHaveBeenCalledWith(['ช่างสมชาย'])
  })

  it('BUG-033: trims fallback technician names before storing the selection', () => {
    const onChangeSelectedTechs = vi.fn()
    render(
      <InterruptionTechSelector
        assignedTechs={[]}
        availableTechs={[{ Name: 'ช่างสมชาย ' }]}
        selectedTechs={[]}
        onChangeSelectedTechs={onChangeSelectedTechs}
        noTechRemaining={false}
      />
    )

    fireEvent.click(screen.getByText('ช่างสมชาย'))
    expect(onChangeSelectedTechs).toHaveBeenCalledWith(['ช่างสมชาย'])
  })

  it('BUG-040: disables a busy fallback technician and lets a free technician proceed', () => {
    const onChangeSelectedTechs = vi.fn()
    render(
      <InterruptionTechSelector
        assignedTechs={[]}
        availableTechs={[{ Name: 'ช่างว่าง' }, { Name: 'ช่างไม่ว่าง' }]}
        selectedTechs={[]}
        onChangeSelectedTechs={onChangeSelectedTechs}
        noTechRemaining={false}
        techAvailabilityMap={{ 'ช่างไม่ว่าง': { isBusy: true, machineMc: 'MC-09' } }}
      />
    )

    const busyBtn = screen.getByText('ช่างไม่ว่าง').closest('button')
    expect(busyBtn).toBeDisabled()
    fireEvent.click(busyBtn)
    expect(onChangeSelectedTechs).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('ช่างว่าง'))
    expect(onChangeSelectedTechs).toHaveBeenCalledWith(['ช่างว่าง'])
  })
})

describe('InterruptionTechSelector fallback list', () => {
  it('renders and selects the 11th available technician', () => {
    const onChangeSelectedTechs = vi.fn()
    const availableTechs = Array.from({ length: 11 }, (_, index) => ({ Name: `ช่าง${index + 1}` }))
    render(
      <InterruptionTechSelector
        assignedTechs={[]}
        availableTechs={availableTechs}
        selectedTechs={[]}
        onChangeSelectedTechs={onChangeSelectedTechs}
        noTechRemaining={false}
      />
    )

    fireEvent.click(screen.getByText('ช่าง11'))
    expect(onChangeSelectedTechs).toHaveBeenCalledWith(['ช่าง11'])
  })
})
