// src/features/pm/CenterCheckFilterCards.test.jsx

import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import CenterCheckFilterCards from './CenterCheckFilterCards'

const mockMcStats = [
  { key: 'MC-01', label: 'MC-01', count: 3 },
  { key: 'MC-02', label: 'MC-02', count: 1 },
]

const mockTypeStats = [
  { key: 'Single', label: 'Single Jersey', count: 2 },
  { key: 'Double', label: 'Double Jersey', count: 2 },
]

const mockStatusStats = [
  { key: 'ผ่าน', label: 'ผ่านเกณฑ์', count: 3 },
  { key: 'ไม่ผ่าน', label: 'ไม่ผ่านเกณฑ์', count: 1 },
]

describe('CenterCheckFilterCards', () => {
  it('renders all 4 rows with labels and pill options', () => {
    render(
      <CenterCheckFilterCards
        totalCount={4}
        activeSortKey=""
        activeSortDir="asc"
        mcStats={mockMcStats}
        selectedMcs={['ALL']}
        typeStats={mockTypeStats}
        selectedTypes={['ALL']}
        statusStats={mockStatusStats}
        selectedStatuses={['ALL']}
      />
    )

    expect(screen.getByTestId('center-check-sort-container')).toBeInTheDocument()
    expect(screen.getByTestId('center-check-mc-filter-row')).toBeInTheDocument()
    expect(screen.getByTestId('center-check-type-filter-row')).toBeInTheDocument()
    expect(screen.getByTestId('center-check-status-filter-row')).toBeInTheDocument()

    expect(screen.getByText('จัดเรียง:')).toBeInTheDocument()
    expect(screen.getByText('เครื่อง M/C:')).toBeInTheDocument()
    expect(screen.getByText('ประเภท:')).toBeInTheDocument()
    expect(screen.getByText('ผลการตรวจ:')).toBeInTheDocument()

    expect(screen.getByText('เครื่อง (M/C)')).toBeInTheDocument()
    expect(screen.getByText('MC-01')).toBeInTheDocument()
    expect(screen.getByText('MC-02')).toBeInTheDocument()
    expect(screen.getByText('Single Jersey')).toBeInTheDocument()
    expect(screen.getByText('Double Jersey')).toBeInTheDocument()
    expect(screen.getByText('✅ ผ่านเกณฑ์')).toBeInTheDocument()
    expect(screen.getByText('❌ ไม่ผ่านเกณฑ์')).toBeInTheDocument()
  })

  it('triggers onToggleSort and onSetSortDir when clicking sort controls', () => {
    const onToggleSort = vi.fn()
    const onSetSortDir = vi.fn()

    const { rerender } = render(
      <CenterCheckFilterCards
        totalCount={4}
        activeSortKey=""
        activeSortDir="asc"
        onToggleSort={onToggleSort}
        onSetSortDir={onSetSortDir}
        mcStats={mockMcStats}
        typeStats={mockTypeStats}
        statusStats={mockStatusStats}
      />
    )

    fireEvent.click(screen.getByText('เครื่อง (M/C)'))
    expect(onToggleSort).toHaveBeenCalledWith('mc')

    // Rerender with active sort key
    rerender(
      <CenterCheckFilterCards
        totalCount={4}
        activeSortKey="mc"
        activeSortDir="asc"
        onToggleSort={onToggleSort}
        onSetSortDir={onSetSortDir}
        mcStats={mockMcStats}
        typeStats={mockTypeStats}
        statusStats={mockStatusStats}
      />
    )

    fireEvent.click(screen.getByTitle('เรียงจากน้อยไปมาก (คลิกเพื่อสลับ)'))
    expect(onSetSortDir).toHaveBeenCalledWith('desc')
  })

  it('triggers onToggleMc and onClearMcs', () => {
    const onToggleMc = vi.fn()
    const onClearMcs = vi.fn()

    render(
      <CenterCheckFilterCards
        totalCount={4}
        selectedMcs={['MC-01']}
        onToggleMc={onToggleMc}
        onClearMcs={onClearMcs}
        mcStats={mockMcStats}
        typeStats={mockTypeStats}
        statusStats={mockStatusStats}
      />
    )

    fireEvent.click(screen.getByText('MC-02'))
    expect(onToggleMc).toHaveBeenCalledWith('MC-02')

    // The first "ทั้งหมด" pill in MC row
    const allPills = screen.getAllByText('ทั้งหมด')
    fireEvent.click(allPills[0])
    expect(onClearMcs).toHaveBeenCalled()
  })

  it('triggers onToggleType and onToggleStatus', () => {
    const onToggleType = vi.fn()
    const onToggleStatus = vi.fn()

    render(
      <CenterCheckFilterCards
        totalCount={4}
        onToggleType={onToggleType}
        onToggleStatus={onToggleStatus}
        mcStats={mockMcStats}
        typeStats={mockTypeStats}
        statusStats={mockStatusStats}
      />
    )

    fireEvent.click(screen.getByText('Single Jersey'))
    expect(onToggleType).toHaveBeenCalledWith('Single')

    fireEvent.click(screen.getByText('✅ ผ่านเกณฑ์'))
    expect(onToggleStatus).toHaveBeenCalledWith('ผ่าน')
  })
})
