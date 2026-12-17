import { useState } from 'react'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { WorkOrdersSettings } from './WorkOrdersSettings'

// Characterization: lock the settings tab exactly as WorkOrders rendered it.
function renderTab(over = {}) {
  const handlers = {
    draftKpi: { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 },
    setDraftKpi: vi.fn(), handleSaveKpiSettings: vi.fn(), user: { username: 'admin' }, ...over,
  }
  render(<WorkOrdersSettings {...handlers} />)
  return handlers
}

describe('WorkOrdersSettings characterization', () => {
  it('shows the KPI target card', () => {
    renderTab()

    expect(screen.getByText('ตั้งค่าเป้าหมาย KPI (SLA Target Days)')).toBeInTheDocument()
  })

  it('edits the repair target', () => {
    const h = renderTab()
    const inputs = screen.getAllByRole('spinbutton')

    fireEvent.change(inputs[0], { target: { value: '2' } })
    expect(h.setDraftKpi).toHaveBeenCalled()
  })

  it('routes the save action', () => {
    const h = renderTab()

    fireEvent.click(screen.getByText('บันทึกเป้าหมาย KPI ทั้งหมด'))
    expect(h.handleSaveKpiSettings).toHaveBeenCalled()
  })

  it('A-07 regression: saves with the KPI row versions captured when the settings draft opened', () => {
    const handleSaveKpiSettings = vi.fn()
    const baseProps = {
      draftKpi: { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 },
      setDraftKpi: vi.fn(),
      handleSaveKpiSettings,
      user: { username: 'admin' },
      kpiVersions: { kpi_target_repair: 'V1', kpi_target_design: 'V2' },
    }
    const { rerender } = render(<WorkOrdersSettings {...baseProps} />)

    rerender(
      <WorkOrdersSettings
        {...baseProps}
        kpiVersions={{ kpi_target_repair: 'V9', kpi_target_design: 'V9' }}
      />
    )
    fireEvent.click(screen.getByText('บันทึกเป้าหมาย KPI ทั้งหมด'))

    expect(handleSaveKpiSettings).toHaveBeenCalledWith({
      kpi_target_repair: 'V1',
      kpi_target_design: 'V2',
    })
  })

  it('B-01 regression: uses refreshed versions for a second save after the draft reloads', async () => {
    const handleSaveKpiSettings = vi.fn()
    function StatefulSettings() {
      const [draftKpi, setDraftKpi] = useState({ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 })
      const [kpiVersions, setKpiVersions] = useState({ kpi_target_repair: 'V1' })
      const onSave = (versions) => {
        handleSaveKpiSettings(versions)
        setKpiVersions({ kpi_target_repair: 'V2' })
        setDraftKpi((prev) => ({ ...prev, REPAIR: 2 }))
      }
      return (
        <WorkOrdersSettings
          draftKpi={draftKpi}
          setDraftKpi={setDraftKpi}
          handleSaveKpiSettings={onSave}
          user={{ username: 'admin' }}
          kpiVersions={kpiVersions}
        />
      )
    }

    render(<StatefulSettings />)
    fireEvent.click(screen.getByText('บันทึกเป้าหมาย KPI ทั้งหมด'))
    await waitFor(() => expect(handleSaveKpiSettings).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByText('บันทึกเป้าหมาย KPI ทั้งหมด'))
    await waitFor(() => expect(handleSaveKpiSettings).toHaveBeenCalledTimes(2))

    expect(handleSaveKpiSettings.mock.calls[0][0]).toEqual({ kpi_target_repair: 'V1' })
    expect(handleSaveKpiSettings.mock.calls[1][0]).toEqual({ kpi_target_repair: 'V2' })
  })

  it('B-01 regression: adopts versions that finish loading after the settings tab mounted', () => {
    const handleSaveKpiSettings = vi.fn()
    const baseProps = {
      draftKpi: { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 },
      setDraftKpi: vi.fn(),
      handleSaveKpiSettings,
      user: { username: 'admin' },
    }
    const { rerender } = render(
      <WorkOrdersSettings {...baseProps} kpiVersions={null} />
    )

    rerender(
      <WorkOrdersSettings
        {...baseProps}
        kpiVersions={{ kpi_target_repair: 'V2' }}
      />
    )
    fireEvent.click(screen.getByText('บันทึกเป้าหมาย KPI ทั้งหมด'))

    expect(handleSaveKpiSettings).toHaveBeenCalledWith({ kpi_target_repair: 'V2' })
  })

  it('B-01 characterization: local typing does not rebase the open draft onto drifted prop versions', () => {
    const handleSaveKpiSettings = vi.fn()
    let setVersionsExternal
    function DriftTypingHarness() {
      const [draftKpi, setDraftKpi] = useState({ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 })
      const [kpiVersions, setKpiVersions] = useState({ kpi_target_repair: 'V1' })
      setVersionsExternal = setKpiVersions
      return (
        <WorkOrdersSettings
          draftKpi={draftKpi}
          setDraftKpi={setDraftKpi}
          handleSaveKpiSettings={handleSaveKpiSettings}
          user={{ username: 'admin' }}
          kpiVersions={kpiVersions}
        />
      )
    }

    render(<DriftTypingHarness />)
    act(() => setVersionsExternal({ kpi_target_repair: 'V9' }))
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '2' } })
    fireEvent.click(screen.getByText('บันทึกเป้าหมาย KPI ทั้งหมด'))

    expect(handleSaveKpiSettings).toHaveBeenCalledWith({ kpi_target_repair: 'V1' })
  })
})
