import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { WorkOrdersKpiModal } from './WorkOrdersKpiModal'
import { WorkOrdersSettings } from './WorkOrdersSettings'

const initialVersions = {
  kpi_target_repair: 'V1',
  kpi_target_design: 'V2',
  kpi_target_pm: 'V3',
  kpi_target_setup: 'V4',
}
const nextVersions = {
  kpi_target_repair: 'NEW-k1',
  kpi_target_design: 'V2',
  kpi_target_pm: 'NEW-k3',
  kpi_target_setup: 'NEW-k4',
}

describe('BN-7: partial KPI save refreshes the component version snapshot for retry', () => {
  it('KPI modal uses refreshed versions from a partial failure on the next save', async () => {
    const handleSaveKpiSettings = vi.fn()
      .mockResolvedValueOnce({ ok: false, versions: nextVersions })
      .mockResolvedValueOnce({ ok: true, versions: nextVersions })
    const saveButton = () => screen.getByRole('button', { name: /บันทึกเป้าหมาย/ })

    render(
      <WorkOrdersKpiModal
        kpiModalOpen={true}
        draftKpi={{ REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 }}
        setDraftKpi={vi.fn()}
        setKpiModalOpen={vi.fn()}
        handleSaveKpiSettings={handleSaveKpiSettings}
        kpiVersions={initialVersions}
      />
    )

    fireEvent.click(saveButton())
    await waitFor(() => expect(handleSaveKpiSettings).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(saveButton()).not.toBeDisabled())
    fireEvent.click(saveButton())
    await waitFor(() => expect(handleSaveKpiSettings).toHaveBeenCalledTimes(2))

    expect(handleSaveKpiSettings.mock.calls[0][0]).toEqual(initialVersions)
    expect(handleSaveKpiSettings.mock.calls[1][0]).toEqual(nextVersions)
  })

  it('KPI Settings tab uses refreshed versions from a partial failure on the next save', async () => {
    const handleSaveKpiSettings = vi.fn()
      .mockResolvedValueOnce({ ok: false, versions: nextVersions })
      .mockResolvedValueOnce({ ok: true, versions: nextVersions })
    const saveButton = () => screen.getByRole('button', { name: /บันทึกเป้าหมาย KPI ทั้งหมด/ })

    render(
      <WorkOrdersSettings
        draftKpi={{ REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 }}
        setDraftKpi={vi.fn()}
        handleSaveKpiSettings={handleSaveKpiSettings}
        user={{ username: 'admin' }}
        kpiVersions={initialVersions}
      />
    )

    fireEvent.click(saveButton())
    await waitFor(() => expect(handleSaveKpiSettings).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(saveButton()).not.toBeDisabled())
    fireEvent.click(saveButton())
    await waitFor(() => expect(handleSaveKpiSettings).toHaveBeenCalledTimes(2))

    expect(handleSaveKpiSettings.mock.calls[0][0]).toEqual(initialVersions)
    expect(handleSaveKpiSettings.mock.calls[1][0]).toEqual(nextVersions)
  })
})
