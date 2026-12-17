import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { SparePartsTable } from './sparePartsTable.jsx'

describe('SparePartsTable Quick Issue Action', () => {
  const mockRows = [
    {
      id: 'sp-1',
      Part_Code: 'SP-076',
      Part_Name_EN: 'มู่เล่(mayerแท้)',
      Stock_Qty: 1,
      Unit: 'Pcs',
      Location_Store: 'GMK3',
    },
    {
      id: 'sp-2',
      Part_Code: 'SP-077',
      Part_Name_EN: 'น็อตยึด',
      Stock_Qty: 0,
      Unit: 'Pcs',
      Location_Store: 'Store',
    },
  ]

  const mockCols = [
    { field: 'Part_Code', label: 'รหัส' },
    { field: 'Part_Name_EN', label: 'ชื่อ' },
    { field: 'Stock_Qty', label: 'คงเหลือ' },
  ]

  it('renders quick issue button enabled when stock > 0, disabled when stock is 0', () => {
    const handleQuickIssue = vi.fn()

    render(
      <MemoryRouter>
        <SparePartsTable
          displayRows={mockRows}
          cols={mockCols}
          loading={false}
          canEdit={true}
          canDelete={true}
          setDetailRec={vi.fn()}
          handle1ClickPR={vi.fn()}
          onQuickIssue={handleQuickIssue}
          setPdfItem={vi.fn()}
          openEdit={vi.fn()}
          del={vi.fn()}
          renderCellContent={(row, col) => <span>{row[col.field]}</span>}
          t={(k) => k}
        />
      </MemoryRouter>
    )

    const issueButtons = screen.getAllByLabelText('เบิกอะไหล่นี้ (Quick Issue)')
    expect(issueButtons).toHaveLength(2)

    // First button (Stock_Qty = 1) is enabled
    expect(issueButtons[0]).not.toBeDisabled()
    fireEvent.click(issueButtons[0])
    expect(handleQuickIssue).toHaveBeenCalledWith(mockRows[0])

    // Second button (Stock_Qty = 0) is disabled
    expect(issueButtons[1]).toBeDisabled()
  })

  it('disables table quick action buttons when canMutate is false', () => {
    const handleQuickIssue = vi.fn()
    render(
      <MemoryRouter>
        <SparePartsTable
          displayRows={mockRows}
          cols={mockCols}
          loading={false}
          canEdit={false}
          canDelete={false}
          canMutate={false}
          setDetailRec={vi.fn()}
          handle1ClickPR={vi.fn()}
          onQuickIssue={handleQuickIssue}
          onQuickReturn={vi.fn()}
          onQuickStockCheck={vi.fn()}
          setPdfItem={vi.fn()}
          openEdit={vi.fn()}
          del={vi.fn()}
          renderCellContent={(row, col) => <span>{row[col.field]}</span>}
          t={(k) => k}
        />
      </MemoryRouter>
    )

    const issueButtons = screen.getAllByLabelText('เบิกอะไหล่นี้ (Quick Issue)')
    expect(issueButtons[0]).toBeDisabled()
    fireEvent.click(issueButtons[0])
    expect(handleQuickIssue).not.toHaveBeenCalled()
  })

  it('A-12 regression: 1-Click PR button is disabled and safe when handler is null', () => {
    render(
      <MemoryRouter>
        <SparePartsTable
          displayRows={mockRows}
          cols={mockCols}
          loading={false}
          canEdit={true}
          canDelete={true}
          canMutate={true}
          setDetailRec={vi.fn()}
          handle1ClickPR={null}
          setPdfItem={vi.fn()}
          openEdit={vi.fn()}
          del={vi.fn()}
          renderCellContent={(row, col) => <span>{row[col.field]}</span>}
          t={(k) => k}
        />
      </MemoryRouter>
    )

    const prButtons = screen.getAllByLabelText('เปิดใบขอซื้ออะไหล่นี้ทันที (1-Click PR)')
    expect(prButtons[0]).toBeDisabled()
    expect(() => fireEvent.click(prButtons[0])).not.toThrow()
  })
})
