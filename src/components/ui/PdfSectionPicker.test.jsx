import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { PdfSectionPicker } from './PdfSectionPicker'

describe('PdfSectionPicker component', () => {
  const selectableItems = [
    { key: 'sec-0', label: 'ข้อมูลทั่วไป' },
    { key: 'sec-1', label: 'รายละเอียดงาน' },
    { key: 'table', label: 'รายการอะไหล่' },
    { key: 'remarks', label: 'หมายเหตุ' },
  ]

  it('renders all section chips and select all button', () => {
    const onSelectAll = vi.fn()
    const onToggle = vi.fn()

    render(
      <PdfSectionPicker
        selectableItems={selectableItems}
        excludedKeys={null}
        selectAllSections={onSelectAll}
        toggleSectionKey={onToggle}
        isExcluded={() => false}
      />
    )

    expect(screen.getByText('พิมพ์ทั้งหมด')).toBeInTheDocument()
    expect(screen.getByText(/ข้อมูลทั่วไป/)).toBeInTheDocument()
    expect(screen.getByText(/รายละเอียดงาน/)).toBeInTheDocument()
    expect(screen.getByText(/รายการอะไหล่/)).toBeInTheDocument()
    expect(screen.getByText(/หมายเหตุ/)).toBeInTheDocument()

    fireEvent.click(screen.getByText('พิมพ์ทั้งหมด'))
    expect(onSelectAll).toHaveBeenCalled()
  })

  it('toggles section when a chip is clicked', () => {
    const onToggle = vi.fn()

    render(
      <PdfSectionPicker
        selectableItems={selectableItems}
        excludedKeys={new Set(['sec-1'])}
        selectAllSections={() => {}}
        toggleSectionKey={onToggle}
        isExcluded={(key) => key === 'sec-1'}
      />
    )

    const chip = screen.getByText('รายละเอียดงาน')
    fireEvent.click(chip)
    expect(onToggle).toHaveBeenCalledWith('sec-1')
  })

  it('opens reorder drawer and allows moving sections up and down', () => {
    const onMove = vi.fn()
    const onReset = vi.fn()

    render(
      <PdfSectionPicker
        selectableItems={selectableItems}
        excludedKeys={null}
        orderedKeys={['sec-0', 'sec-1', 'table', 'remarks']}
        moveSection={onMove}
        resetOrder={onReset}
        isExcluded={() => false}
      />
    )

    // Open reorder drawer
    const reorderBtn = screen.getByText(/จัดลำดับหัวข้อ/)
    fireEvent.click(reorderBtn)

    // Drawer should show
    expect(screen.getByText('จัดลำดับและเลือกหัวข้อการพิมพ์')).toBeInTheDocument()
    expect(screen.getByText('รีเซ็ตลำดับเดิม')).toBeInTheDocument()

    // Click Move Up on sec-1
    const moveUpBtns = screen.getAllByTitle('เลื่อนหัวข้อขึ้น (Move Up)')
    // First item's move up is disabled; second item's is enabled
    fireEvent.click(moveUpBtns[1])
    expect(onMove).toHaveBeenCalledWith('sec-1', 'up')

    // Click Reset
    fireEvent.click(screen.getByText('รีเซ็ตลำดับเดิม'))
    expect(onReset).toHaveBeenCalled()
  })
})
