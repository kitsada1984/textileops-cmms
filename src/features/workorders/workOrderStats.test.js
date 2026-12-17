import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  normalizeAllJobs,
  computeTypeCounts,
  computeStatusCounts,
  computeCauseCounts,
  calcJobTypeKpi,
  computeKpiStats,
  saveKpiSettings,
} from './workOrderStats'

const kpiMocks = vi.hoisted(() => ({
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
      list: kpiMocks.list,
      updateCas: kpiMocks.updateCas,
      update: kpiMocks.update,
      create: kpiMocks.create,
      upsertBy: kpiMocks.upsertBy,
    },
  }
})

// Characterization: lock the moved stats computations exactly as the
// WorkOrders memo bodies behaved (moved verbatim, params only).
const jobs = [
  { id: '1', JobType: 'REPAIR', Status: 'IN_PROGRESS', IsDeleted: false, CreatedBy: 'ช่างA' },
  { id: '2', JobType: 'DESIGN', Status: 'COMPLETED', IsDeleted: false, CreatedBy: 'ช่างB' },
  { id: '3', JobType: 'REPAIR', Status: 'CANCELLED', IsDeleted: false, CreatedBy: 'ช่างA' },
  { id: '4', JobType: 'PM', Status: 'IN_PROGRESS', IsDeleted: true, CreatedBy: 'ช่างC' },
]

describe('workOrderStats characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    kpiMocks.list.mockResolvedValue([
      { id: 'k1', Key: 'kpi_target_repair', Value: '1', updated_at: 'U1' },
      { id: 'k2', Key: 'kpi_target_design', Value: '3', updated_at: 'U2' },
      { id: 'k3', Key: 'kpi_target_pm', Value: '2', updated_at: 'U3' },
      { id: 'k4', Key: 'kpi_target_setup', Value: '1', updated_at: 'U4' },
    ])
    kpiMocks.updateCas.mockImplementation(async (id, payload) => ({
      id,
      ...payload,
      updated_at: 'NEW-V',
    }))
    kpiMocks.update.mockResolvedValue({})
    kpiMocks.create.mockResolvedValue({})
    kpiMocks.upsertBy.mockResolvedValue({})
  })

  it('normalizes non-array input to []', () => {
    expect(normalizeAllJobs(null)).toEqual([])
    expect(normalizeAllJobs(undefined)).toEqual([])
  })

  it('counts job types excluding deleted', () => {
    const counts = computeTypeCounts(jobs, false)

    expect(counts.ALL).toBe(3)
    expect(counts.REPAIR).toBe(2)
    expect(counts.DESIGN).toBe(1)
  })

  it('counts an unknown job type as REPAIR', () => {
    const counts = computeTypeCounts([{ JobType: 'WEIRD' }], false)

    expect(counts.REPAIR).toBe(1)
  })

  it('counts statuses and causes', () => {
    const statuses = computeStatusCounts(jobs, false)
    const causes = computeCauseCounts(
      [{ ProblemCause: 'คน' }, { ProblemCause: '' }, { problem_cause: 'bogus' }], false
    )

    expect(statuses.ALL).toBe(3)
    expect(causes['คน']).toBe(1)
    expect(causes.UNSPECIFIED).toBe(2)
  })

  it('computes KPI totals, user metrics, and recent jobs', () => {
    const stats = computeKpiStats(jobs, { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 })

    expect(stats.total).toBe(3)
    expect(stats.completed).toBe(1)
    expect(stats.cancelled).toBe(1)
    expect(stats.active).toBe(1)
    expect(stats.repair.total).toBe(2)
    expect(stats.userMetrics).toContainEqual({ name: 'ช่างA', count: 2 })
    expect(stats.recentJobs.length).toBeLessThanOrEqual(5)
  })

  it('returns zeroed KPI for an empty type', () => {
    const kpi = calcJobTypeKpi([], 'SETUP', { SETUP: 1 })

    expect(kpi.total).toBe(0)
    expect(kpi.rate).toBe(0)
    expect(kpi.avgDurationText).toBe('—')
  })

  it('saveKpiSettings: persists remotely on success, updates local targets, and closes modal', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
    const draftKpi = { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }
    const setKpiTargets = vi.fn()
    const setKpiModalOpen = vi.fn()

    await saveKpiSettings({ draftKpi, setKpiTargets, setKpiModalOpen, toast })
    expect(kpiMocks.updateCas).toHaveBeenCalledTimes(4)
    expect(setKpiTargets).toHaveBeenCalledWith(draftKpi)
    expect(setKpiModalOpen).toHaveBeenCalledWith(false)
    expect(JSON.parse(localStorage.getItem('txops_kpi_targets'))).toEqual(draftKpi)
    expect(toast.success).toHaveBeenCalled()
  })

  it('saveKpiSettings: rejects negative and zero KPI targets by falling back to positive defaults', async () => {
    const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
    const setKpiTargets = vi.fn()
    const setKpiModalOpen = vi.fn()
    await saveKpiSettings({
      draftKpi: { REPAIR: '-2', DESIGN: '0', PM: '0.5', SETUP: '-1' },
      setKpiTargets,
      setKpiModalOpen,
      toast,
    })
    expect(setKpiTargets).toHaveBeenCalledWith({
      REPAIR: 1.0,
      DESIGN: 3.0,
      PM: 0.5,
      SETUP: 1.0,
    })
  })

  it('calcJobTypeKpi & computeKpiStats exclude CANCELLED jobs from SLA onTime/rate denominators', () => {
    const kpiJobs = [
      {
        id: 'k1',
        JobType: 'REPAIR',
        Status: 'COMPLETED',
        WorkingHoursDecimal: 4,
        StartTimestamp: '2026-06-01T08:00:00.000Z',
        EndTimestamp: '2026-06-01T12:00:00.000Z',
      },
      {
        id: 'k2',
        JobType: 'REPAIR',
        Status: 'COMPLETED',
        WorkingHoursDecimal: 48,
        StartTimestamp: '2026-06-01T08:00:00.000Z',
        EndTimestamp: '2026-06-03T08:00:00.000Z',
      },
      {
        id: 'k3',
        JobType: 'REPAIR',
        Status: 'CANCELLED',
        WorkingHoursDecimal: 0,
        StartTimestamp: '2026-06-01T08:00:00.000Z',
        EndTimestamp: '2026-06-01T09:00:00.000Z',
      },
    ]

    const repairKpi = calcJobTypeKpi(kpiJobs, 'REPAIR', { REPAIR: 1 })
    expect(repairKpi.total).toBe(3)
    expect(repairKpi.onTime).toBe(1)
    expect(repairKpi.overdue).toBe(1)
    expect(repairKpi.rate).toBe(50)

    const summary = computeKpiStats(kpiJobs, { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 })
    expect(summary.total).toBe(3)
    expect(summary.repair.onTime).toBe(1)
    expect(summary.cancelled).toBe(1)
    expect(summary.overallRate).toBe(50)
  })
})
