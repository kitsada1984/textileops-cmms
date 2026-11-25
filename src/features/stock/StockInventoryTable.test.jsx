import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { StockInventoryTable } from './StockInventoryTable'

describe('StockInventoryTable', () => {
  const mockParts = [
    {
      id: 'sp-1',
      Part_Code: 'SP-076',
      Part_Name_EN: 'มู่เล่(mayerแท้)',
      Category: 'อะไหล่',
      Location_Store: 'GMK3',
      Stock_Qty: 1,
      Unit: 'Pcs',
    },
    {
      id: 'sp-2',
      Part_Code: 'SP-015',
      Part_Name_EN: 'สายพาน 8000',
      Category: 'สายพาน',
      Location_Store: 'Store',
      Stock_Qty: 0,
      Unit: 'Pcs',
    },
  ]

  it('renders all parts with their stock and warehouse', () => {
    render(<StockInventoryTable parts={mockParts} search="" loading={false} />)

    expect(screen.getByText('SP-076')).toBeInTheDocument()
    expect(screen.getByText('มู่เล่(mayerแท้)')).toBeInTheDocument()
    expect(screen.getByText('GMK3')).toBeInTheDocument()
    expect(screen.getByText('SP-015')).toBeInTheDocument()
    expect(screen.getByText('Store')).toBeInTheDocument()
  })

  it('calls onQuickIssue when clicking issue button on an in-stock part', () => {
    const handleIssue = vi.fn()
    render(
      <StockInventoryTable
        parts={mockParts}
        search=""
        loading={false}
        onQuickIssue={handleIssue}
      />
    )

    const issueButtons = screen.getAllByRole('button', { name: /เบิก/i })
    expect(issueButtons[0]).not.toBeDisabled()
    fireEvent.click(issueButtons[0])
    expect(handleIssue).toHaveBeenCalledWith(mockParts[0])

    // Out of stock button is disabled
    const outOfStockBtn = screen.getByRole('button', { name: /ของหมด/i })
    expect(outOfStockBtn).toBeDisabled()
  })

  it('filters parts by search text', () => {
    render(<StockInventoryTable parts={mockParts} search="mayer" loading={false} />)

    expect(screen.getByText('SP-076')).toBeInTheDocument()
    expect(screen.queryByText('SP-015')).not.toBeInTheDocument()
  })

  it('disables quick issue button when canMutate is false', () => {
    const handleIssue = vi.fn()
    render(
      <StockInventoryTable
        parts={mockParts}
        search=""
        loading={false}
        onQuickIssue={handleIssue}
        canMutate={false}
      />
    )

    const issueButtons = screen.getAllByRole('button', { name: /เบิก/i })
    expect(issueButtons[0]).toBeDisabled()
    fireEvent.click(issueButtons[0])
    expect(handleIssue).not.toHaveBeenCalled()
  })
})
