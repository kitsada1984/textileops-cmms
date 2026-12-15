import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { WorkOrdersSettings } from './WorkOrdersSettings.jsx'

describe('Round-7 Bug-Hunt Regressions: WorkOrdersSettings (C1, C2)', () => {
  it('C1: prevents duplicate handleSaveKpiSettings calls while save is in flight and sets type="button"', async () => {
    let resolveSave
    const handleSaveKpiSettings = vi.fn(() => new Promise((r) => { resolveSave = r }))

    render(
      <WorkOrdersSettings
        draftKpi={{ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }}
        setDraftKpi={vi.fn()}
        handleSaveKpiSettings={handleSaveKpiSettings}
        user={{ username: 'admin' }}
        canEdit={true}
      />,
    )

    const saveBtn = screen.getByRole('button', { name: /บันทึกเป้าหมาย KPI ทั้งหมด/i })
    expect(saveBtn).toHaveAttribute('type', 'button')

    fireEvent.click(saveBtn)
    fireEvent.click(saveBtn)

    expect(saveBtn).toBeDisabled()
    expect(handleSaveKpiSettings).toHaveBeenCalledTimes(1)

    resolveSave()
    await waitFor(() => {
      expect(saveBtn).not.toBeDisabled()
    })
  })

  it('C2: renders safely when draftKpi is omitted', () => {
    render(
      <WorkOrdersSettings
        setDraftKpi={vi.fn()}
        handleSaveKpiSettings={vi.fn()}
        user={{ username: 'admin' }}
        canEdit={true}
      />,
    )
    const inputs = screen.getAllByRole('spinbutton')
    expect(inputs).toHaveLength(4)
  })

  it('characterization: updates draftKpi on input change and normalizes on blur', () => {
    const setDraftKpi = vi.fn()
    render(
      <WorkOrdersSettings
        draftKpi={{ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }}
        setDraftKpi={setDraftKpi}
        handleSaveKpiSettings={vi.fn()}
        user={{ username: 'admin' }}
        canEdit={true}
      />,
    )

    const inputs = screen.getAllByRole('spinbutton')
    fireEvent.change(inputs[0], { target: { value: '2.5' } })
    expect(setDraftKpi).toHaveBeenCalledWith({ REPAIR: '2.5', DESIGN: 3, PM: 2, SETUP: 1 })

    fireEvent.blur(inputs[0], { target: { value: '-1' } })
    expect(setDraftKpi).toHaveBeenCalledWith({ REPAIR: 1.0, DESIGN: 3, PM: 2, SETUP: 1 })
  })
})
