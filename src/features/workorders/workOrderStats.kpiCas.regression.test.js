import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  updateCas: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  upsertBy: vi.fn(),
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    KpiSettingsAPI: {
      ...(actual.KpiSettingsAPI || {}),
      list: mocks.list,
      updateCas: mocks.updateCas,
      update: mocks.update,
      create: mocks.create,
      upsertBy: mocks.upsertBy,
    },
  }
})

import { saveKpiSettings } from './workOrderStats'

const ROWS = [
  { id: 'k1', Key: 'kpi_target_repair', Value: '1', updated_at: 'U1' },
  { id: 'k2', Key: 'kpi_target_design', Value: '3', updated_at: 'U2' },
  { id: 'k3', Key: 'kpi_target_pm', Value: '2', updated_at: 'U3' },
  { id: 'k4', Key: 'kpi_target_setup', Value: '1', updated_at: 'U4' },
]

describe('BUG-031 saveKpiSettings concurrency + failure behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.list.mockResolvedValue(ROWS)
    mocks.updateCas.mockResolvedValue({})
    mocks.update.mockResolvedValue({})
    mocks.create.mockResolvedValue({})
    mocks.upsertBy.mockResolvedValue({})
  })

  it('uses compare-and-set with the loaded version for existing KPI rows', async () => {
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() }
    const setKpiTargets = vi.fn()
    const setKpiModalOpen = vi.fn()

    await saveKpiSettings({
      draftKpi: { REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 },
      setKpiTargets,
      setKpiModalOpen,
      toast,
    })

    expect(mocks.list).toHaveBeenCalledTimes(1)
    expect(mocks.updateCas).toHaveBeenCalledTimes(4)
    expect(mocks.updateCas).toHaveBeenCalledWith(
      'k1',
      { Key: 'kpi_target_repair', Value: '2' },
      expect.objectContaining({ expectedUpdatedAt: 'U1' })
    )
    expect(mocks.upsertBy).not.toHaveBeenCalled()
    expect(setKpiTargets).toHaveBeenCalledWith({ REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 })
    expect(setKpiModalOpen).toHaveBeenCalledWith(false)
  })

  it('creates missing KPI rows instead of blind-upserting', async () => {
    mocks.list.mockResolvedValue([])
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() }

    await saveKpiSettings({
      draftKpi: { REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 },
      setKpiTargets: vi.fn(),
      setKpiModalOpen: vi.fn(),
      toast,
    })

    expect(mocks.create).toHaveBeenCalledTimes(4)
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ Key: 'kpi_target_repair', Value: '2' }))
    expect(mocks.upsertBy).not.toHaveBeenCalled()
  })

  it('does not overwrite local/UI targets or close modal on CAS conflict', async () => {
    localStorage.setItem('txops_kpi_targets', JSON.stringify({ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }))
    mocks.updateCas.mockRejectedValueOnce(
      Object.assign(new Error('เป้าหมาย KPI ถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'KPI_SETTINGS_CONFLICT' })
    )
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() }
    const setKpiTargets = vi.fn()
    const setKpiModalOpen = vi.fn()

    await saveKpiSettings({
      draftKpi: { REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 },
      setKpiTargets,
      setKpiModalOpen,
      toast,
    })

    expect(setKpiTargets).not.toHaveBeenCalled()
    expect(setKpiModalOpen).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('txops_kpi_targets'))).toEqual({ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 })
    expect(toast.error).toHaveBeenCalled()
  })

  it('characterization: generic remote failure still preserves the local offline fallback', async () => {
    mocks.list.mockRejectedValueOnce(new Error('network down'))
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() }
    const setKpiTargets = vi.fn()
    const setKpiModalOpen = vi.fn()

    await saveKpiSettings({
      draftKpi: { REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 },
      setKpiTargets,
      setKpiModalOpen,
      toast,
    })

    expect(setKpiTargets).toHaveBeenCalledWith({ REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 })
    expect(setKpiModalOpen).toHaveBeenCalledWith(false)
    expect(JSON.parse(localStorage.getItem('txops_kpi_targets'))).toEqual({ REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 })
    expect(toast.warning).toHaveBeenCalled()
  })
})
