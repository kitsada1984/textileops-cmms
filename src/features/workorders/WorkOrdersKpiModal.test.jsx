import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { WorkOrdersKpiModal } from './WorkOrdersKpiModal'

// Characterization: lock the quick KPI modal exactly as WorkOrders rendered it.
function renderModal(over = {}) {
  const handlers = {
    kpiModalOpen: true, draftKpi: { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 },
    setDraftKpi: vi.fn(), setKpiModalOpen: vi.fn(), handleSaveKpiSettings: vi.fn(), ...over,
  }
  render(<WorkOrdersKpiModal {...handlers} />)
  return handlers
}

describe('WorkOrdersKpiModal characterization', () => {
  it('shows the KPI title', () => {
    renderModal()

    expect(screen.getByText('ปรับแต่งเป้าหมาย KPI SLA แต่ละประเภทงาน')).toBeInTheDocument()
  })

  it('edits the repair target and saves', () => {
    const h = renderModal()

    fireEvent.change(screen.getAllByDisplayValue('1')[0], { target: { value: '2' } })
    expect(h.setDraftKpi).toHaveBeenCalled()
    fireEvent.click(screen.getByText('บันทึกเป้าหมาย'))
    expect(h.handleSaveKpiSettings).toHaveBeenCalled()
  })

  it('renders nothing when closed', () => {
    renderModal({ kpiModalOpen: false })

    expect(screen.queryByText('ปรับแต่งเป้าหมาย KPI SLA แต่ละประเภทงาน')).not.toBeInTheDocument()
  })

  it('closes through the modal X button', () => {
    const h = renderModal()

    fireEvent.click(screen.getByTitle('ปิดหน้าต่าง'))
    expect(h.setKpiModalOpen).toHaveBeenCalledWith(false)
  })

  it('allows typing sub-day fractional values (< 1.0) onChange and clamps negative values onBlur', () => {
    const h = renderModal()
    const repairInput = screen.getAllByDisplayValue('1')[0]

    fireEvent.change(repairInput, { target: { value: '0.5' } })
    expect(h.setDraftKpi).toHaveBeenCalledWith(expect.objectContaining({ REPAIR: '0.5' }))

    fireEvent.blur(repairInput, { target: { value: '-2' } })
    expect(h.setDraftKpi).toHaveBeenLastCalledWith(expect.objectContaining({ REPAIR: 1.0 }))
  })

  it('A-07 regression: saves with the KPI row versions captured when the modal opened', () => {
    const setDraftKpi = vi.fn()
    const setKpiModalOpen = vi.fn()
    const handleSaveKpiSettings = vi.fn()
    const baseProps = {
      kpiModalOpen: true,
      draftKpi: { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 },
      setDraftKpi,
      setKpiModalOpen,
      handleSaveKpiSettings,
      kpiVersions: { kpi_target_repair: 'V1', kpi_target_design: 'V2' },
    }
    const { rerender } = render(<WorkOrdersKpiModal {...baseProps} />)

    rerender(
      <WorkOrdersKpiModal
        {...baseProps}
        kpiVersions={{ kpi_target_repair: 'V9', kpi_target_design: 'V9' }}
      />
    )
    fireEvent.click(screen.getByText('บันทึกเป้าหมาย'))

    expect(handleSaveKpiSettings).toHaveBeenCalledWith({
      kpi_target_repair: 'V1',
      kpi_target_design: 'V2',
    })
  })

  it('AO-10 regression: adopts KPI versions that finish loading while the modal is open', () => {
    const handleSaveKpiSettings = vi.fn()
    const baseProps = {
      kpiModalOpen: true,
      draftKpi: { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 },
      setDraftKpi: vi.fn(),
      setKpiModalOpen: vi.fn(),
      handleSaveKpiSettings,
      kpiVersions: null,
    }
    const { rerender } = render(<WorkOrdersKpiModal {...baseProps} />)

    rerender(
      <WorkOrdersKpiModal
        {...baseProps}
        kpiVersions={{ kpi_target_repair: 'V2', kpi_target_design: 'V3' }}
      />
    )
    fireEvent.click(screen.getByText('บันทึกเป้าหมาย'))

    expect(handleSaveKpiSettings).toHaveBeenCalledWith({
      kpi_target_repair: 'V2',
      kpi_target_design: 'V3',
    })
  })
})
