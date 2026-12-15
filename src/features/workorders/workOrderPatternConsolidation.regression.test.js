import { describe, it, expect, vi } from 'vitest'
import * as normalizeModule from './workOrderNormalize.js'
import * as workOrdersModule from './WorkOrders.jsx'
import { computeCauseCounts } from './workOrderStats.js'
import { computeDashboardSummary } from './workOrderDashboardStats.js'
import { matchesProblemCauses, computeDashboardFilterCounts } from './workOrderDashboardFilters.js'
import { matchesRepairProblemCause, computeRepairFilterCounts } from './repairRequestFilters.js'

describe('Shared Pattern Consolidation: ProblemCause & Records Filter Reset', () => {
  describe('Shared KNOWN_PROBLEM_CAUSES & isKnownProblemCause in workOrderNormalize.js', () => {
    it('exports KNOWN_PROBLEM_CAUSES and isKnownProblemCause', () => {
      expect(normalizeModule.KNOWN_PROBLEM_CAUSES).toBeInstanceOf(Set)
      expect([...normalizeModule.KNOWN_PROBLEM_CAUSES]).toEqual(['คน', 'เครื่องจักร', 'วัตถุดิบ'])
      expect(typeof normalizeModule.isKnownProblemCause).toBe('function')

      expect(normalizeModule.isKnownProblemCause('คน')).toBe(true)
      expect(normalizeModule.isKnownProblemCause(' เครื่องจักร ')).toBe(true)
      expect(normalizeModule.isKnownProblemCause('วัตถุดิบ')).toBe(true)
      expect(normalizeModule.isKnownProblemCause('')).toBe(false)
      expect(normalizeModule.isKnownProblemCause(null)).toBe(false)
      expect(normalizeModule.isKnownProblemCause(undefined)).toBe(false)
      expect(normalizeModule.isKnownProblemCause('-')).toBe(false)
      expect(normalizeModule.isKnownProblemCause('อื่นๆ')).toBe(false)
    })

    it('characterization: all cause consumers agree on canonical vs UNSPECIFIED', () => {
      const woJobs = [
        { id: '1', Status: 'COMPLETED', ProblemCause: 'คน' },
        { id: '2', Status: 'COMPLETED', ProblemCause: 'เครื่องจักร' },
        { id: '3', Status: 'COMPLETED', ProblemCause: 'วัตถุดิบ' },
        { id: '4', Status: 'COMPLETED', ProblemCause: '-' },
        { id: '5', Status: 'COMPLETED', ProblemCause: '' },
      ]
      const woCounts = computeCauseCounts(woJobs, false)
      expect(woCounts).toEqual({ ALL: 5, คน: 1, เครื่องจักร: 1, วัตถุดิบ: 1, UNSPECIFIED: 2 })

      const woKpi = workOrdersModule.calculateProblemCauseStats(woJobs)
      expect(woKpi.unspecified.total).toBe(2)

      const dashTasks = woJobs.map((j) => ({
        key: `WO:${j.id}`,
        jobType: 'REPAIR',
        status: 'COMPLETED',
        problemCause: j.ProblemCause,
        sla: { isOverdue: false, isOnTime: true, netHoursDecimal: 1 },
      }))
      const dashSummary = computeDashboardSummary(dashTasks)
      expect(dashSummary.causeStats.unspecified.total).toBe(2)
      expect(computeDashboardFilterCounts(dashTasks).causes.UNSPECIFIED).toBe(2)
      expect(matchesProblemCauses(dashTasks[3], ['UNSPECIFIED'])).toBe(true)
      expect(matchesProblemCauses(dashTasks[0], ['UNSPECIFIED'])).toBe(false)

      const rrList = woJobs.map((j) => ({ id: j.id, status: 'PENDING', problem_cause: j.ProblemCause }))
      expect(computeRepairFilterCounts(rrList).causes.UNSPECIFIED).toBe(2)
      expect(matchesRepairProblemCause(rrList[3], ['UNSPECIFIED'])).toBe(true)
      expect(matchesRepairProblemCause(rrList[0], ['UNSPECIFIED'])).toBe(false)
    })
  })

  describe('Shared resetRecordsFiltersAndOpen in WorkOrders.jsx', () => {
    it('exports resetRecordsFiltersAndOpen and resets all records filters uniformly', () => {
      expect(typeof workOrdersModule.resetRecordsFiltersAndOpen).toBe('function')
      const setters = {
        setTypeFilters: vi.fn(),
        setStatusFilters: vi.fn(),
        setSelectedYears: vi.fn(),
        setDateFrom: vi.fn(),
        setDateTo: vi.fn(),
        setSearch: vi.fn(),
        setShowDeleted: vi.fn(),
        setCauseFilters: vi.fn(),
        setCauseFilter: vi.fn(),
        setCurrentTab: vi.fn(),
      }

      workOrdersModule.resetRecordsFiltersAndOpen(setters, { causeFilters: ['คน'] })
      expect(setters.setSelectedYears).toHaveBeenCalledWith([])
      expect(setters.setDateFrom).toHaveBeenCalledWith('')
      expect(setters.setDateTo).toHaveBeenCalledWith('')
      expect(setters.setSearch).toHaveBeenCalledWith('')
      expect(setters.setShowDeleted).toHaveBeenCalledWith(false)
      expect(setters.setCauseFilters).toHaveBeenCalledWith(['คน'])
      expect(setters.setCauseFilter).toHaveBeenCalledWith('')
      expect(setters.setCurrentTab).toHaveBeenCalledWith('records')
    })
  })
})
