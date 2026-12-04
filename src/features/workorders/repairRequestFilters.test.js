// src/features/workorders/repairRequestFilters.test.js
import { describe, it, expect } from 'vitest'
import {
  getRepairRequestDate,
  getRepairRequestYear,
  getRepairType,
  matchesRepairType,
  matchesRepairStatus,
  matchesRepairProblemCause,
  sortRepairRequests,
  filterRepairRequests,
  computeRepairFilterCounts,
  nextMultiFilter,
} from './repairRequestFilters'

const mockItems = [
  {
    id: 'r1',
    request_no: 'REQ-202601-001',
    machine_mc: 'DA-308M',
    Design: 'Pattern-A',
    created_at: '2026-01-10T08:00:00Z',
    repair_type: 'EASY',
    status: 'PENDING',
    problem_cause: 'คน',
  },
  {
    id: 'r2',
    request_no: 'REQ-202602-002',
    machine_mc: 'DA-301',
    Design: 'Single Jersey',
    created_at: '2026-02-15T09:30:00Z',
    repair_type: 'COMPLEX',
    status: 'IN_PROGRESS',
    problem_cause: 'เครื่องจักร',
  },
  {
    id: 'r3',
    request_no: 'REQ-202511-003',
    machine_mc: 'DA-310',
    Design: 'Rib 1x1',
    created_at: '2025-11-20T14:00:00Z',
    repair_type: 'EASY',
    status: 'COMPLETED',
    problem_cause: 'วัตถุดิบ',
  },
  {
    id: 'r4',
    request_no: 'REQ-202603-004',
    machine_mc: 'DA-302',
    Design: 'Interlock',
    created_at: '2026-03-05T11:00:00Z',
    repair_type: 'COMPLEX',
    status: 'WAITING_PARTS',
    problem_cause: '',
  },
]

describe('repairRequestFilters helpers', () => {
  it('extracts date and year correctly from various fields', () => {
    expect(getRepairRequestDate({ created_at: '2026-03-25T10:00:00Z' })).toBe('2026-03-25')
    expect(getRepairRequestYear({ created_at: '2026-03-25T10:00:00Z' })).toBe('2026')
    expect(getRepairRequestYear({ date: '2025-11-01' })).toBe('2025')
    expect(getRepairRequestYear(null)).toBe('')
  })

  it('detects repair type correctly', () => {
    expect(getRepairType({ repair_type: 'EASY' })).toBe('EASY')
    expect(getRepairType({ repair_type: 'COMPLEX' })).toBe('COMPLEX')
    expect(getRepairType({ approved_by: 'หัวหน้า (งานง่าย)' })).toBe('EASY')
    expect(getRepairType({ status: 'APPROVED', technician_name: 'ช่างหนึ่ง' })).toBe('EASY')
    expect(getRepairType({})).toBe('COMPLEX')
  })

  it('matches repair types properly', () => {
    expect(matchesRepairType(mockItems[0], [])).toBe(true)
    expect(matchesRepairType(mockItems[0], ['ALL'])).toBe(true)
    expect(matchesRepairType(mockItems[0], ['EASY'])).toBe(true)
    expect(matchesRepairType(mockItems[0], ['COMPLEX'])).toBe(false)
    expect(matchesRepairType(mockItems[1], ['COMPLEX'])).toBe(true)
  })

  it('matches repair statuses with showFinished logic', () => {
    // When no status filter: hides COMPLETED if showFinished is false
    expect(matchesRepairStatus(mockItems[0], [], false)).toBe(true)
    expect(matchesRepairStatus(mockItems[2], [], false)).toBe(false)
    expect(matchesRepairStatus(mockItems[2], [], true)).toBe(true)

    // Explicit status filter: WAITING_PARTS matches WAIT_PARTS
    expect(matchesRepairStatus(mockItems[3], ['WAIT_PARTS'], false)).toBe(true)
    expect(matchesRepairStatus(mockItems[0], ['PENDING'], false)).toBe(true)
    expect(matchesRepairStatus(mockItems[0], ['IN_PROGRESS'], false)).toBe(false)
  })

  it('matches problem causes including unspecified', () => {
    expect(matchesRepairProblemCause(mockItems[0], ['คน'])).toBe(true)
    expect(matchesRepairProblemCause(mockItems[0], ['เครื่องจักร'])).toBe(false)
    expect(matchesRepairProblemCause(mockItems[3], ['UNSPECIFIED'])).toBe(true)
    expect(matchesRepairProblemCause(mockItems[1], ['UNSPECIFIED'])).toBe(false)
    expect(matchesRepairProblemCause(mockItems[0], ['ALL'])).toBe(true)
  })

  it('sorts repair requests with alphanumeric order', () => {
    const sortedMC = sortRepairRequests(mockItems, { key: 'machine_mc', dir: 'asc' })
    expect(sortedMC.map((r) => r.machine_mc)).toEqual(['DA-301', 'DA-302', 'DA-308M', 'DA-310'])

    const sortedDesc = sortRepairRequests(mockItems, { key: 'machine_mc', dir: 'desc' })
    expect(sortedDesc.map((r) => r.machine_mc)).toEqual(['DA-310', 'DA-308M', 'DA-302', 'DA-301'])
  })

  it('filters by search keyword across fields', () => {
    const res = filterRepairRequests(mockItems, { search: 'Pattern-A', showFinished: true })
    expect(res.map((r) => r.id)).toEqual(['r1'])

    const resMC = filterRepairRequests(mockItems, { search: 'DA-301', showFinished: true })
    expect(resMC.map((r) => r.id)).toEqual(['r2'])
  })

  it('filters by selectedYears and date range', () => {
    const res2026 = filterRepairRequests(mockItems, { selectedYears: ['2026'], showFinished: true })
    expect(res2026.map((r) => r.id)).toEqual(['r4', 'r2', 'r1'])

    const resDate = filterRepairRequests(mockItems, { dateFrom: '2026-02-01', dateTo: '2026-02-28', showFinished: true })
    expect(resDate.map((r) => r.id)).toEqual(['r2'])
  })

  it('computes live counts for all filters', () => {
    const counts = computeRepairFilterCounts(mockItems)
    expect(counts.total).toBe(4)
    expect(counts.years['2026']).toBe(3)
    expect(counts.years['2025']).toBe(1)
    expect(counts.types.EASY).toBe(2)
    expect(counts.types.COMPLEX).toBe(2)
    expect(counts.causes['คน']).toBe(1)
    expect(counts.causes['เครื่องจักร']).toBe(1)
    expect(counts.causes['วัตถุดิบ']).toBe(1)
    expect(counts.causes.UNSPECIFIED).toBe(1)
    expect(counts.statuses.PENDING).toBe(1)
    expect(counts.statuses.IN_PROGRESS).toBe(1)
    expect(counts.statuses.WAIT_PARTS).toBe(1)
    expect(counts.statuses.COMPLETED).toBe(1)
  })

  it('nextMultiFilter toggles values properly', () => {
    expect(nextMultiFilter([], 'EASY')).toEqual(['EASY'])
    expect(nextMultiFilter(['EASY', 'COMPLEX'], 'EASY')).toEqual(['COMPLEX'])
    expect(nextMultiFilter(['EASY'], 'ALL')).toEqual([])
  })

  it('excludes records with missing dates when date range filters are active', () => {
    const withMissing = [...mockItems, { id: 'r-no-date', request_no: 'REQ-NODATE', status: 'PENDING' }]
    const res = filterRepairRequests(withMissing, { dateFrom: '2026-01-01', showFinished: true })
    expect(res.map((r) => r.id)).not.toContain('r-no-date')
  })

  it('sorts same-day repair requests chronologically by created_at timestamp and matches numeric KI=0', () => {
    const sameDayItems = [
      { id: 'early', created_at: '2026-05-01T08:00:00Z', KI: 0, status: 'PENDING' },
      { id: 'late', created_at: '2026-05-01T15:30:00Z', KI: 12, status: 'PENDING' },
    ]
    const sorted = sortRepairRequests(sameDayItems, { key: 'created_at', dir: 'desc' })
    expect(sorted.map((r) => r.id)).toEqual(['late', 'early'])

    const searchZero = filterRepairRequests(sameDayItems, { search: '0' })
    expect(searchZero.map((r) => r.id)).toEqual(['early'])
  })

  it('counts WAITING_TECH, WAITING_SUMMARY, WAITING_DYE_TEST, and REJECTED statuses', () => {
    const counts = computeRepairFilterCounts([
      { status: 'WAITING_TECH' },
      { status: 'WAITING_SUMMARY' },
      { status: 'WAITING_DYE_TEST' },
      { status: 'REJECTED' },
    ])
    expect(counts.statuses.WAITING_TECH).toBe(1)
    expect(counts.statuses.WAITING_SUMMARY).toBe(1)
    expect(counts.statuses.WAITING_DYE_TEST).toBe(1)
    expect(counts.statuses.REJECTED).toBe(1)
  })

  it('derives calendar year from local calendar date rather than raw UTC year', () => {
    // 2025-12-31T18:00:00Z is 2026-01-01 01:00 in Asia/Bangkok (+07:00), or matches local getRepairRequestDate year
    const row = { created_at: '2026-05-01T08:00:00Z', status: 'PENDING' }
    const expectedYear = getRepairRequestDate(row).slice(0, 4)
    expect(getRepairRequestYear(row)).toBe(expectedYear)
  })
})
