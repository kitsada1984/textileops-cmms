import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import QuickSparePartStockModal from './QuickSparePartStockModal'

describe('QuickSparePartStockModal', () => {
  const currentPart = {
    id: 'sp-1',
    Part_Code: 'SP-201',
    Part_Name_EN: 'Oil Filter OF-01',
    Stock_Qty: 5,
    Min_Qty: 10,
    Unit: 'ลูก',
    Unit_Price: 320,
    Location_Store: 'คลังหลัก A',
    Category: 'ฟิลเตอร์',
    Compatible_Machines: ['LA341M', 'DG-343W'],
  }

  const allParts = [
    currentPart,
    {
      id: 'sp-2',
      Part_Code: 'SP-201',
      Part_Name_EN: 'Oil Filter OF-01',
      Stock_Qty: 8,
      Min_Qty: 10,
      Unit: 'ลูก',
      Location_Store: 'คลังย่อยช่าง',
    },
  ]

  it('renders multi-warehouse stock calculation and health gauge', () => {
    render(
      <QuickSparePartStockModal
        open={true}
        onClose={vi.fn()}
        part={currentPart}
        allPartsData={allParts}
      />
    )

    expect(screen.getByText('เช็คสต็อกและตำแหน่งจัดเก็บ (Stock Overview)')).toBeInTheDocument()
    expect(screen.getByText('SP-201')).toBeInTheDocument()
    expect(screen.getByText('Oil Filter OF-01')).toBeInTheDocument()
    // Total across both warehouses (5 + 8 = 13)
    expect(screen.getByText('13')).toBeInTheDocument()
    // Warehouse breakdown
    expect(screen.getByText('คลังหลัก A')).toBeInTheDocument()
    expect(screen.getByText('คลังย่อยช่าง')).toBeInTheDocument()
  })

  it('navigates to Issue, Return, and Reorder actions from shortcuts', () => {
    const onIssue = vi.fn()
    const onReturn = vi.fn()
    const onReorder = vi.fn()
    const onClose = vi.fn()

    render(
      <QuickSparePartStockModal
        open={true}
        onClose={onClose}
        part={currentPart}
        allPartsData={allParts}
        onNavigateIssue={onIssue}
        onNavigateReturn={onReturn}
        onNavigateReorder={onReorder}
      />
    )

    const issueBtn = screen.getByRole('button', { name: /⚡ เบิก/ })
    fireEvent.click(issueBtn)
    expect(onIssue).toHaveBeenCalledWith(currentPart)
    expect(onClose).toHaveBeenCalled()

    const returnBtn = screen.getByRole('button', { name: /↩️ คืน/ })
    fireEvent.click(returnBtn)
    expect(onReturn).toHaveBeenCalledWith(currentPart)

    const reorderBtn = screen.getByRole('button', { name: /🛒 ขอซื้อ/ })
    fireEvent.click(reorderBtn)
    expect(onReorder).toHaveBeenCalledWith(currentPart)
  })
})
