import { describe, it, expect } from 'vitest'
import {
  filterWorkOrderJobs,
  toggleMultiFilterValue,
  nextMultiFilter,
  nextCauseFilter,
  togglePersistedOpen,
  getJobYear,
  getJobDate,
  sortWorkOrderJobs,
} from './workOrderFilters'

// Characterization tests: lock the job-list filtering exactly as the
// in-component version behaved (moved verbatim, params only).

const jobs = [
  { id: 'a', Job_ID: 'JOB-A', Status: 'OPEN', JobType: 'REPAIR', ProblemCause: 'คน', Technicians: 'ช่างหนึ่ง', StartDate: '2025-05-10', MC: 'GK1-02', Design: 'Rib 1x1' },
  { id: 'b', Job_ID: 'JOB-B', Status: 'COMPLETED', JobType: 'PM', ProblemCause: 'เครื่องจักร', IsDeleted: true, StartDate: '2026-01-15', MC: 'GK1-01', Design: 'Single Jersey' },
  { id: 'c', Job_ID: 'JOB-C', Status: 'COMPLETED', JobType: 'PM', ProblemCause: 'คน', StartDate: '2026-03-20', MC: 'GK1-10', Design: 'Interlock' },
  { id: 'd', Job_ID: 'JOB-D', Status: 'CANCELLED', JobType: 'REPAIR', ProblemCause: 'คน', StartDate: '2024-12-01', MC: 'GK1-05', Design: 'Fleece' },
]

const baseFilters = {
  showDeleted: false,
  typeFilters: 'ALL',
  statusFilters: 'ALL',
  causeFilter: 'ALL',
  search: '',
}

describe('filterWorkOrderJobs', () => {
  it('hides deleted jobs by default and shows them when requested', () => {
    expect(filterWorkOrderJobs(jobs, baseFilters).map((j) => j.id)).toEqual(['a', 'c', 'd'])
    expect(
      filterWorkOrderJobs(jobs, { ...baseFilters, showDeleted: true }).map((j) => j.id)
    ).toEqual(['b'])
  })

  it('filters by an explicit pre-ticked pending selection', () => {
    const pendingOnly = ['IN_PROGRESS', 'WAITING_TECH', 'WAITING_PARTS', 'WAITING_SUMMARY', 'WAITING_DYE_TEST']
    expect(
      filterWorkOrderJobs(jobs, { ...baseFilters, statusFilters: pendingOnly }).map((j) => j.id)
    ).toEqual(['a'])
    expect(
      filterWorkOrderJobs(
        [{ id: 'e', Job_ID: 'JOB-E', Status: 'WAITING_DYE_TEST', JobType: 'REPAIR', ProblemCause: 'คน' }],
        { ...baseFilters, statusFilters: pendingOnly }
      ).map((j) => j.id)
    ).toEqual(['e'])
  })

  it('matches search text across job fields', () => {
    const out = filterWorkOrderJobs(jobs, { ...baseFilters, search: 'ช่างหนึ่ง' })
    expect(out.map((j) => j.id)).toEqual(['a'])

    const none = filterWorkOrderJobs(jobs, { ...baseFilters, search: 'ไม่มีคำนี้' })
    expect(none).toHaveLength(0)
  })

  it('filters by selectedYears', () => {
    const res2026 = filterWorkOrderJobs(jobs, { ...baseFilters, selectedYears: ['2026'] })
    expect(res2026.map((j) => j.id)).toEqual(['c'])

    const resMulti = filterWorkOrderJobs(jobs, { ...baseFilters, selectedYears: ['2025', '2026'] })
    expect(resMulti.map((j) => j.id)).toEqual(['a', 'c'])
  })

  it('filters by dateFrom and dateTo range', () => {
    const res = filterWorkOrderJobs(jobs, { ...baseFilters, dateFrom: '2025-01-01', dateTo: '2025-12-31' })
    expect(res.map((j) => j.id)).toEqual(['a'])
  })

  it('filters by multi-select problem causes (array)', () => {
    const res = filterWorkOrderJobs(jobs, { ...baseFilters, causeFilter: ['คน'] })
    expect(res.map((j) => j.id)).toEqual(['a', 'c', 'd'])

    const resEmpty = filterWorkOrderJobs(jobs, { ...baseFilters, causeFilter: ['วัตถุดิบ'] })
    expect(resEmpty).toHaveLength(0)
  })

  it('sorts jobs by MC natural alphanumeric order', () => {
    const sortedAsc = filterWorkOrderJobs(jobs, { ...baseFilters, sort: { key: 'MC', dir: 'asc' } })
    expect(sortedAsc.map((j) => j.MC)).toEqual(['GK1-02', 'GK1-05', 'GK1-10'])

    const sortedDesc = filterWorkOrderJobs(jobs, { ...baseFilters, sort: { key: 'MC', dir: 'desc' } })
    expect(sortedDesc.map((j) => j.MC)).toEqual(['GK1-10', 'GK1-05', 'GK1-02'])
  })
})

describe('work order date & sort helpers', () => {
  it('extracts year and date accurately', () => {
    expect(getJobYear({ StartDate: '2026-03-25' })).toBe('2026')
    expect(getJobDate({ StartDate: '2026-03-25' })).toBe('2026-03-25')
    expect(getJobYear({ date: '25/03/2026' })).toBe('2026')
  })

  it('sorts jobs by Design in asc and desc', () => {
    const sorted = sortWorkOrderJobs([jobs[0], jobs[2], jobs[3]], { key: 'Design', dir: 'asc' })
    expect(sorted.map((j) => j.Design)).toEqual(['Fleece', 'Interlock', 'Rib 1x1'])
  })
})

describe('filter toggle cores', () => {
  it('toggles a value in and out', () => {
    expect(toggleMultiFilterValue([], 'REPAIR')).toEqual(['REPAIR'])
    expect(toggleMultiFilterValue(['REPAIR', 'PM'], 'REPAIR')).toEqual(['PM'])
  })

  it('resets to [] on ALL', () => {
    expect(nextMultiFilter(['REPAIR'], 'ALL')).toEqual([])
    expect(nextMultiFilter([], 'PM')).toEqual(['PM'])
  })

  it('resets the cause filter on ALL or re-click', () => {
    expect(nextCauseFilter('คน', 'ALL')).toBe('')
    expect(nextCauseFilter('คน', 'คน')).toBe('')
    expect(nextCauseFilter('คน', 'เครื่องจักร')).toBe('เครื่องจักร')
  })

  it('flips the persisted open flag', () => {
    expect(togglePersistedOpen(true, 'test-key')).toBe(false)
    expect(togglePersistedOpen(false, 'test-key')).toBe(true)
  })
})
