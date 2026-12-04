import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { SpareDetailDrawer } from './spareDetailDrawer'

describe('SpareDetailDrawer 4-Action Cluster', () => {
  const dummyT = (k) => k
  const samplePart = {
    id: 'sp-1',
    Part_Code: 'SP-301',
    Part_Name_EN: 'Bearing B-01',
    Category: 'ลูกปืน',
    Stock_Qty: 5,
    Min_Qty: 2,
    Unit: 'ตลับ',
    Unit_Price: 150,
    Location_Store: 'คลังใหญ่ A',
  }

  it('renders all 4 action buttons: Issue, Return, Stock Check, and Reorder inside the popup', () => {
    const onIssue = vi.fn()
    const onReturn = vi.fn()
    const onStockCheck = vi.fn()
    const onReorder = vi.fn()

    render(
      <SpareDetailDrawer
        detailRec={samplePart}
        setDetailRec={vi.fn()}
        canEdit={true}
        canDelete={true}
        openEdit={vi.fn()}
        del={vi.fn()}
        setPdfItem={vi.fn()}
        getSparePartImageUrl={vi.fn()}
        setPreviewImageModal={vi.fn()}
        getSparePartName={() => 'Bearing B-01'}
        getSparePartStatus={() => 'IN_STOCK'}
        handle1ClickPR={onReorder}
        onQuickIssue={onIssue}
        onQuickReturn={onReturn}
        onQuickStockCheck={onStockCheck}
        data={[samplePart]}
        t={dummyT}
      />
    )

    // Check all 4 buttons exist
    const issueBtn = screen.getByRole('button', { name: /⚡ เบิก/ })
    const returnBtn = screen.getByRole('button', { name: /↩️ คืน/ })
    const stockBtn = screen.getByRole('button', { name: /สต็อก|สต๊อก/ })
    const reorderBtn = screen.getByRole('button', { name: /🛒 สั่งซื้อ/ })

    expect(issueBtn).toBeInTheDocument()
    expect(returnBtn).toBeInTheDocument()
    expect(stockBtn).toBeInTheDocument()
    expect(reorderBtn).toBeInTheDocument()

    // Test clicking Issue
    fireEvent.click(issueBtn)
    expect(onIssue).toHaveBeenCalledWith(samplePart)

    // Test clicking Return
    fireEvent.click(returnBtn)
    expect(onReturn).toHaveBeenCalledWith(samplePart)

    // Test clicking Stock Check
    fireEvent.click(stockBtn)
    expect(onStockCheck).toHaveBeenCalledWith(samplePart)

    // Test clicking Reorder
    fireEvent.click(reorderBtn)
    expect(onReorder).toHaveBeenCalledWith(samplePart)
  })

  it('disables issue button when stock is 0', () => {
    const outOfStockPart = { ...samplePart, Stock_Qty: 0 }
    render(
      <SpareDetailDrawer
        detailRec={outOfStockPart}
        setDetailRec={vi.fn()}
        canEdit={true}
        canDelete={true}
        openEdit={vi.fn()}
        del={vi.fn()}
        setPdfItem={vi.fn()}
        getSparePartImageUrl={vi.fn()}
        setPreviewImageModal={vi.fn()}
        getSparePartName={() => 'Bearing B-01'}
        getSparePartStatus={() => 'OUT_OF_STOCK'}
        handle1ClickPR={vi.fn()}
        onQuickIssue={vi.fn()}
        onQuickReturn={vi.fn()}
        onQuickStockCheck={vi.fn()}
        data={[outOfStockPart]}
        t={dummyT}
      />
    )

    const issueBtn = screen.getByRole('button', { name: /⚡ เบิก/ })
    expect(issueBtn).toBeDisabled()
  })

  it('hides quick mutation buttons when user lacks edit/add permissions', () => {
    render(
      <SpareDetailDrawer
        detailRec={samplePart}
        setDetailRec={vi.fn()}
        canAdd={false}
        canEdit={false}
        canDelete={false}
        openEdit={vi.fn()}
        del={vi.fn()}
        setPdfItem={vi.fn()}
        getSparePartImageUrl={vi.fn()}
        setPreviewImageModal={vi.fn()}
        getSparePartName={() => 'Bearing B-01'}
        getSparePartStatus={() => 'IN_STOCK'}
        handle1ClickPR={vi.fn()}
        onQuickIssue={vi.fn()}
        onQuickReturn={vi.fn()}
        onQuickStockCheck={vi.fn()}
        data={[samplePart]}
        t={dummyT}
      />
    )
    expect(screen.queryByRole('button', { name: /⚡ เบิก/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /↩️ คืน/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /🛒 สั่งซื้อ/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /สต็อก|สต๊อก/ })).toBeInTheDocument()
  })
})
