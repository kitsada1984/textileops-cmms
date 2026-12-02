// src/features/workorders/workOrderDashboardFilters.test.js
import { describe, it, expect } from 'vitest'
import {
  matchDashboardSearch,
  matchesJobTypes,
  matchesJobStatuses,
  matchesProblemCauses,
  matchesSource,
  sortDashboardTasks,
  filterDashboardTasksAdvanced,
  computeDashboardFilterCounts,
  nextMultiFilter,
} from './workOrderDashboardFilters'

const mockTasks = [
  {
    key: 'WO:1',
    code: 'WO-001',
    mc: 'DA-301M',
    design: 'Single Jersey',
    jobType: 'REPAIR',
    status: 'COMPLETED',
    problemCause: 'เครื่องจักร',
    technicians: 'ช่างเอ',
    year: 2026,
    dateKey: '2026-01-12',
    source: 'WORK_ORDER',
  },
  {
    key: 'WO:2',
    code: 'WO-002',
    mc: 'DB-344M',
    design: 'Rib 1x1',
    jobType: 'PM',
    status: 'CANCELLED',
    problemCause: 'คน',
    technicians: 'ช่างบี',
    year: 2026,
    dateKey: '2026-03-08',
    source: 'WORK_ORDER',
  },
  {
    key: 'RR:701',
    code: 'RR-202511-001',
    mc: 'DC-102',
    design: 'Interlock',
    jobType: 'REPAIR',
    status: 'IN_PROGRESS',
    problemCause: '',
    technicians: 'ช่างซี',
    year: 2025,
    dateKey: '2025-11-20',
    source: 'REPAIR_REQUEST',
    isFromRepair: true,
  },
  {
    key: 'WO:4',
    code: 'WO-004',
    mc: 'DA-302',
    design: 'Fleece',
    jobType: 'DESIGN',
    status: 'PENDING',
    problemCause: 'วัตถุดิบ',
    technicians: 'ช่างดี',
    year: 2026,
    dateKey: '2026-04-05',
    source: 'WORK_ORDER',
  },
]

describe('workOrderDashboardFilters helpers', () => {
  it('searches across code, mc, design, technician, and cause', () => {
    expect(matchDashboardSearch(mockTasks[0], 'WO-001')).toBe(true)
    expect(matchDashboardSearch(mockTasks[0], 'DA-301M')).toBe(true)
    expect(matchDashboardSearch(mockTasks[0], 'Jersey')).toBe(true)
    expect(matchDashboardSearch(mockTasks[0], 'ช่างเอ')).toBe(true)
    expect(matchDashboardSearch(mockTasks[0], 'เครื่องจักร')).toBe(true)
    expect(matchDashboardSearch(mockTasks[0], 'ไม่มีในระบบ')).toBe(false)
  })

  it('matches multi-select job types', () => {
    expect(matchesJobTypes(mockTasks[0], [])).toBe(true)
    expect(matchesJobTypes(mockTasks[0], ['ALL'])).toBe(true)
    expect(matchesJobTypes(mockTasks[0], ['REPAIR', 'PM'])).toBe(true)
    expect(matchesJobTypes(mockTasks[0], ['DESIGN'])).toBe(false)
    expect(matchesJobTypes(mockTasks[3], ['DESIGN'])).toBe(true)
  })

  it('matches multi-select statuses with alias support', () => {
    expect(matchesJobStatuses(mockTasks[0], [])).toBe(true)
    expect(matchesJobStatuses(mockTasks[0], ['COMPLETED'])).toBe(true)
    expect(matchesJobStatuses(mockTasks[0], ['PENDING'])).toBe(false)
    expect(matchesJobStatuses(mockTasks[2], ['IN_PROGRESS'])).toBe(true)

    // Alias WAITING_PARTS matches WAIT_PARTS
    expect(matchesJobStatuses({ status: 'WAIT_PARTS' }, ['WAITING_PARTS'])).toBe(true)
  })

  it('matches problem causes including unspecified', () => {
    expect(matchesProblemCauses(mockTasks[0], ['เครื่องจักร'])).toBe(true)
    expect(matchesProblemCauses(mockTasks[0], ['คน'])).toBe(false)
    expect(matchesProblemCauses(mockTasks[2], ['UNSPECIFIED'])).toBe(true)
    expect(matchesProblemCauses(mockTasks[1], ['UNSPECIFIED'])).toBe(false)
    expect(matchesProblemCauses(mockTasks[0], ['ALL'])).toBe(true)
  })

  it('matches sources', () => {
    expect(matchesSource(mockTasks[0], 'ALL')).toBe(true)
    expect(matchesSource(mockTasks[0], 'WORK_ORDER')).toBe(true)
    expect(matchesSource(mockTasks[0], 'REPAIR_REQUEST')).toBe(false)
    expect(matchesSource(mockTasks[2], 'REPAIR_REQUEST')).toBe(true)
  })

  it('sorts tasks by mc, design, dateKey, and code', () => {
    const sortedMcAsc = sortDashboardTasks(mockTasks, { key: 'mc', dir: 'asc' })
    expect(sortedMcAsc[0].mc).toBe('DA-301M')

    const sortedDateDesc = sortDashboardTasks(mockTasks, { key: 'dateKey', dir: 'desc' })
    expect(sortedDateDesc[0].dateKey).toBe('2026-04-05')
  })

  it('filters advanced combining search, types, and date range', () => {
    const res = filterDashboardTasksAdvanced(mockTasks, {
      search: 'DA',
      typeFilters: ['REPAIR'],
      startDate: '2026-01-01',
      endDate: '2026-01-31',
    })
    expect(res).toHaveLength(1)
    expect(res[0].code).toBe('WO-001')
  })

  it('computes filter counts correctly across all categories', () => {
    const counts = computeDashboardFilterCounts(mockTasks)
    expect(counts.total).toBe(4)
    expect(counts.years['2026']).toBe(3)
    expect(counts.years['2025']).toBe(1)
    expect(counts.types.REPAIR).toBe(2)
    expect(counts.types.PM).toBe(1)
    expect(counts.types.DESIGN).toBe(1)
    expect(counts.statuses.COMPLETED).toBe(1)
    expect(counts.statuses.CANCELLED).toBe(1)
    expect(counts.statuses.IN_PROGRESS).toBe(1)
    expect(counts.statuses.PENDING).toBe(1)
    expect(counts.causes.เครื่องจักร).toBe(1)
    expect(counts.causes.คน).toBe(1)
    expect(counts.causes.วัตถุดิบ).toBe(1)
    expect(counts.causes.UNSPECIFIED).toBe(1)
    expect(counts.sources.WORK_ORDER).toBe(3)
    expect(counts.sources.REPAIR_REQUEST).toBe(1)
  })

  it('toggles multi-filter correctly', () => {
    expect(nextMultiFilter([], 'REPAIR')).toEqual(['REPAIR'])
    expect(nextMultiFilter(['REPAIR'], 'REPAIR')).toEqual([])
    expect(nextMultiFilter(['REPAIR'], 'PM')).toEqual(['REPAIR', 'PM'])
    expect(nextMultiFilter(['REPAIR', 'PM'], 'ALL')).toEqual([])
    expect(nextMultiFilter(['IN_PROGRESS'], '')).toEqual(['IN_PROGRESS'])
  })
})
