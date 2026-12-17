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

  it('A-07 regression: uses row versions captured when values were loaded instead of freshly listed versions', async () => {
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() }
    await saveKpiSettings({
      draftKpi: { REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 },
      expectedVersions: {
        kpi_target_repair: 'V1',
        kpi_target_design: 'V2',
        kpi_target_pm: 'V3',
        kpi_target_setup: 'V4',
      },
      setKpiTargets: vi.fn(),
      setKpiModalOpen: vi.fn(),
      toast,
    })

    expect(mocks.updateCas).toHaveBeenCalledWith(
      'k1',
      { Key: 'kpi_target_repair', Value: '2' },
      expect.objectContaining({ expectedUpdatedAt: 'V1' })
    )
    expect(mocks.updateCas).toHaveBeenCalledWith(
      'k2',
      { Key: 'kpi_target_design', Value: '4' },
      expect.objectContaining({ expectedUpdatedAt: 'V2' })
    )
    expect(mocks.updateCas).toHaveBeenCalledWith(
      'k3',
      { Key: 'kpi_target_pm', Value: '3' },
      expect.objectContaining({ expectedUpdatedAt: 'V3' })
    )
    expect(mocks.updateCas).toHaveBeenCalledWith(
      'k4',
      { Key: 'kpi_target_setup', Value: '2' },
      expect.objectContaining({ expectedUpdatedAt: 'V4' })
    )
  })

  it('A-07 regression: conflicts when KPI rows appear after the loaded snapshot', async () => {
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() }
    await saveKpiSettings({
      draftKpi: { REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 },
      expectedVersions: {},
      setKpiTargets: vi.fn(),
      setKpiModalOpen: vi.fn(),
      toast,
    })

    expect(mocks.updateCas).not.toHaveBeenCalled()
    expect(mocks.create).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(
      'บันทึกเป้าหมาย KPI ไม่สำเร็จ',
      expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น')
    )
  })

  it('A-07 regression: refreshes the version snapshot after a successful save', async () => {
    mocks.updateCas.mockImplementation(async (id, payload) => ({
      id,
      ...payload,
      updated_at: `NEW-${id}`,
    }))
    const setKpiVersions = vi.fn()
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() }

    await saveKpiSettings({
      draftKpi: { REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 },
      expectedVersions: {
        kpi_target_repair: 'V1',
        kpi_target_design: 'V2',
        kpi_target_pm: 'V3',
        kpi_target_setup: 'V4',
      },
      setKpiVersions,
      setKpiTargets: vi.fn(),
      setKpiModalOpen: vi.fn(),
      toast,
    })

    expect(setKpiVersions).toHaveBeenCalledWith({
      kpi_target_repair: 'NEW-k1',
      kpi_target_design: 'NEW-k2',
      kpi_target_pm: 'NEW-k3',
      kpi_target_setup: 'NEW-k4',
    })
  })

  it('A-07 regression: still records successful row versions on partial save failure', async () => {
    mocks.updateCas.mockImplementation(async (id, payload) => {
      if (id === 'k1') {
        throw Object.assign(new Error('เป้าหมาย KPI ถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'KPI_SETTINGS_CONFLICT' })
      }
      return { id, ...payload, updated_at: `NEW-${id}` }
    })
    const setKpiVersions = vi.fn()
    const setKpiTargets = vi.fn()
    const setKpiModalOpen = vi.fn()
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() }

    await saveKpiSettings({
      draftKpi: { REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 },
      expectedVersions: {
        kpi_target_repair: 'V1',
        kpi_target_design: 'V2',
        kpi_target_pm: 'V3',
        kpi_target_setup: 'V4',
      },
      setKpiVersions,
      setKpiTargets,
      setKpiModalOpen,
      toast,
    })

    expect(setKpiVersions).toHaveBeenCalledWith({
      kpi_target_repair: 'V1',
      kpi_target_design: 'NEW-k2',
      kpi_target_pm: 'NEW-k3',
      kpi_target_setup: 'NEW-k4',
    })
    expect(setKpiTargets).not.toHaveBeenCalled()
    expect(setKpiModalOpen).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalled()
  })

  it('A-07 regression: conflicts when KPI rows loaded earlier were deleted', async () => {
    mocks.list.mockResolvedValue([])
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() }
    await saveKpiSettings({
      draftKpi: { REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 },
      expectedVersions: {
        kpi_target_repair: 'V1',
        kpi_target_design: 'V2',
        kpi_target_pm: 'V3',
        kpi_target_setup: 'V4',
      },
      setKpiTargets: vi.fn(),
      setKpiModalOpen: vi.fn(),
      toast,
    })

    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.updateCas).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(
      'บันทึกเป้าหมาย KPI ไม่สำเร็จ',
      expect.stringContaining('ถูกแก้ไขโดยผู้ใช้อื่น')
    )
  })

  it('A-01 regression: upsertBy rejection fails closed without local fallback', async () => {
    localStorage.setItem('txops_kpi_targets', JSON.stringify({ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }))
    mocks.list.mockResolvedValue([
      { Key: 'kpi_target_repair', Value: '1', updated_at: 'U1' },
      { Key: 'kpi_target_design', Value: '3', updated_at: 'U2' },
      { Key: 'kpi_target_pm', Value: '2', updated_at: 'U3' },
      { Key: 'kpi_target_setup', Value: '1', updated_at: 'U4' },
    ])
    mocks.upsertBy.mockRejectedValue(new Error('upsert failed'))
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() }
    const setKpiTargets = vi.fn()
    const setKpiModalOpen = vi.fn()

    await saveKpiSettings({
      draftKpi: { REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 },
      setKpiTargets,
      setKpiModalOpen,
      toast,
    })

    expect(mocks.upsertBy).toHaveBeenCalledTimes(4)
    expect(setKpiTargets).not.toHaveBeenCalled()
    expect(setKpiModalOpen).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('txops_kpi_targets'))).toEqual({ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 })
    expect(toast.error).toHaveBeenCalledWith('บันทึกเป้าหมาย KPI ไม่สำเร็จ', 'upsert failed')
    expect(toast.warning).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('A-01 regression: generic remote failure fails closed without local fallback', async () => {
    localStorage.setItem('txops_kpi_targets', JSON.stringify({ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }))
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

    expect(setKpiTargets).not.toHaveBeenCalled()
    expect(setKpiModalOpen).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('txops_kpi_targets'))).toEqual({ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 })
    expect(toast.error).toHaveBeenCalledWith('บันทึกเป้าหมาย KPI ไม่สำเร็จ', 'network down')
    expect(toast.warning).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('A-01 regression: partial generic failure fails closed while preserving successful row versions', async () => {
    localStorage.setItem('txops_kpi_targets', JSON.stringify({ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }))
    mocks.updateCas.mockImplementation(async (id, payload) => {
      if (id === 'k2') throw new Error('server 500')
      return { id, ...payload, updated_at: `NEW-${id}` }
    })
    const setKpiVersions = vi.fn()
    const setKpiTargets = vi.fn()
    const setKpiModalOpen = vi.fn()
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() }

    await saveKpiSettings({
      draftKpi: { REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 },
      expectedVersions: {
        kpi_target_repair: 'V1',
        kpi_target_design: 'V2',
        kpi_target_pm: 'V3',
        kpi_target_setup: 'V4',
      },
      setKpiVersions,
      setKpiTargets,
      setKpiModalOpen,
      toast,
    })

    expect(setKpiVersions).toHaveBeenCalledWith({
      kpi_target_repair: 'NEW-k1',
      kpi_target_design: 'V2',
      kpi_target_pm: 'NEW-k3',
      kpi_target_setup: 'NEW-k4',
    })
    expect(setKpiTargets).not.toHaveBeenCalled()
    expect(setKpiModalOpen).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('txops_kpi_targets'))).toEqual({ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 })
    expect(toast.error).toHaveBeenCalledWith('บันทึกเป้าหมาย KPI ไม่สำเร็จ', 'server 500')
    expect(toast.warning).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('BN-7 regression: returns the next versions map to callers on partial failure', async () => {
    mocks.updateCas.mockImplementation(async (id, payload) => {
      if (id === 'k2') throw new Error('server 500')
      return { id, ...payload, updated_at: `NEW-${id}` }
    })
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() }

    const result = await saveKpiSettings({
      draftKpi: { REPAIR: 2, DESIGN: 4, PM: 3, SETUP: 2 },
      expectedVersions: {
        kpi_target_repair: 'V1',
        kpi_target_design: 'V2',
        kpi_target_pm: 'V3',
        kpi_target_setup: 'V4',
      },
      setKpiVersions: vi.fn(),
      setKpiTargets: vi.fn(),
      setKpiModalOpen: vi.fn(),
      toast,
    })

    expect(result).toEqual({
      ok: false,
      versions: {
        kpi_target_repair: 'NEW-k1',
        kpi_target_design: 'V2',
        kpi_target_pm: 'NEW-k3',
        kpi_target_setup: 'NEW-k4',
      },
    })
  })
})
