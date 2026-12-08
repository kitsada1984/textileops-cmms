import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { MonthlyGenerateModal } from './MonthlyGenerateModal'

const baseProps = {
  generateModalOpen: true,
  setGenerateModalOpen: vi.fn(),
  genDaysPerMachine: 2,
  setGenDaysPerMachine: vi.fn(),
  selectedGenLocations: ['ALL'],
  setSelectedGenLocations: vi.fn(),
  selectedMonth: 1,
  selectedYear: 2026,
  effectiveMachines: [],
  currentItems: [],
  handleConfirmGenerate: vi.fn(),
}

describe('MonthlyGenerateModal block count', () => {
  it('uses ceil so the summary matches buildDayBlocks for a partial last block', () => {
    render(<MonthlyGenerateModal {...baseProps} />)

    // January 2026 has 31 days - 4 Sundays = 27 working days.
    // 27 / 2 = 13.5 -> buildDayBlocks creates 14 blocks (13 full + 1 partial).
    expect(screen.getByText('14 บล็อก (2 วัน/บล็อก)')).toBeInTheDocument()
  })

  it('still reports an exact block count when the division is even', () => {
    render(<MonthlyGenerateModal {...baseProps} genDaysPerMachine={3} />)

    // 27 / 3 = 9 exact blocks.
    expect(screen.getByText('9 บล็อก (3 วัน/บล็อก)')).toBeInTheDocument()
  })
})
