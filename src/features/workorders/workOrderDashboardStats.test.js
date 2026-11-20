import { describe, it, expect } from 'vitest'
import {
  DEFAULT_KPI_TARGETS,
  buildDashboardTasks,
  computeDashboardSummary,
  computeMonthlyProgress,
  filterDashboardTasks,
  filterTrackingRows,
  getAvailableYears,
  normalizeDashboardStatus,
  parseDateKey,
} from './workOrderDashboardStats.js'
import { buildEditJobPayload } from './workOrderEdit.js'

const makeJob = (over = {}) => ({
  id: 1,
  Job_ID: 'WO-001',
  WO_ID: 'WO-001',
  MC: 'DA-301',
  JobType: 'REPAIR',
  Status: 'COMPLETED',
  StartDate: '2026-03-10',
  EndDate: '2026-03-10',
  StartTimestamp: '2026-03-10T08:00:00',
  EndTimestamp: '2026-03-10T11:00:00',
  WorkingHoursDecimal: 3,
  Technicians: 'ช่างเอ',
  ProblemCause: 'เครื่องจักร',
  Details: 'เปลี่ยนเข็มถัก',
  ...over,
})

const makeRepair = (over = {}) => ({
  id: 500,
  request_no: 'RR-202603-010',
  machine_mc: 'DB-344',
  status: 'PENDING',
  problem_description: 'ด้ายขาดบ่อย',
  technician_name: '',
  created_at: '2026-03-12T09:00:00',
  ...over,
})

describe('parseDateKey', () => {
  it('normalizes CE, BE, slash DD/MM/YYYY, and UTC ISO timestamps cleanly', () => {
    expect(parseDateKey('2026-03-15')).toBe('2026-03-15')
    expect(parseDateKey('2569-04-10')).toBe('2026-04-10')
    expect(parseDateKey('15/05/2569')).toBe('2026-05-15')
    // Valid ISO timestamp produces a YYYY-MM-DD local date string
    expect(parseDateKey('2026-03-01T18:00:00Z')).toMatch(/^2026-03-0[12]$/)
    expect(parseDateKey('')).toBe('')
  })
})

describe('normalizeDashboardStatus', () => {
  it('maps APPROVED based on technician assignment and maps CANCELLED/REJECTED to cancelled', () => {
    expect(normalizeDashboardStatus('APPROVED', { hasTech: false }).value).toBe('WAITING_TECH')
    expect(normalizeDashboardStatus('APPROVED', { hasTech: true }).value).toBe('IN_PROGRESS')
    expect(normalizeDashboardStatus('WAIT_PARTS').value).toBe('WAITING_PARTS')

    const cancelled = normalizeDashboardStatus('CANCELLED')
    expect(cancelled.value).toBe('CANCELLED')
    expect(cancelled.isCancelled).toBe(true)

    const rejected = normalizeDashboardStatus('REJECTED')
    expect(rejected.value).toBe('CANCELLED')
    expect(rejected.isCancelled).toBe(true)
    expect(rejected.isRejected).toBe(true)
  })
})

describe('buildDashboardTasks deduplication & completeness', () => {
  it('unifies 4 work order types + repair requests across COMPLETED and CANCELLED without double counting', () => {
    const allJobs = [
      makeJob({ id: 1, Job_ID: 'WO-001', WO_ID: 'WO-001', JobType: 'REPAIR', Status: 'COMPLETED', StartDate: '2026-01-10', EndDate: '2026-01-10' }),
      makeJob({ id: 2, Job_ID: 'WO-002', WO_ID: 'WO-002', JobType: 'DESIGN', Status: 'IN_PROGRESS', StartDate: '2026-02-05', EndDate: '' }),
      makeJob({ id: 3, Job_ID: 'WO-003', WO_ID: 'WO-003', JobType: 'PM', Status: 'CANCELLED', StartDate: '2026-03-01', EndDate: '' }),
      makeJob({ id: 4, Job_ID: 'WO-004', WO_ID: 'WO-004', JobType: 'SETUP', Status: 'COMPLETED', StartDate: '2026-03-04', EndDate: '2026-03-04' }),
      // Synced RepairRequest via WO-RR prefix
      makeJob({
        id: 5,
        Job_ID: 'WO-RR-202603-001',
        WO_ID: 'WO-RR-202603-001',
        JobType: 'REPAIR',
        Status: 'COMPLETED',
        StartDate: '2026-03-08',
        EndDate: '2026-03-08',
        Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR-202603-001', req_id: 501, details: 'ซ่อมลูกเบี้ยว' }),
      }),
      // System & deleted records should be skipped
      makeJob({ id: 6, Job_ID: 'SYS_TECH_99', WO_ID: 'SYS_TECH_99' }),
      makeJob({ id: 7, Job_ID: 'WO-DEL', WO_ID: 'WO-DEL', IsDeleted: true }),
    ]

    const repairRequests = [
      // Duplicate of WO-RR-202603-001 -> must be deduplicated
      makeRepair({ id: 501, request_no: 'RR-202603-001', status: 'COMPLETED', created_at: '2026-03-07T08:00:00' }),
      // Un-synced PENDING repair -> must appear
      makeRepair({ id: 502, request_no: 'RR-202603-002', status: 'PENDING', created_at: '2026-03-11T09:00:00' }),
      // Historical REJECTED repair -> must appear and NOT be overdue
      makeRepair({ id: 503, request_no: 'RR-202602-003', status: 'REJECTED', created_at: '2025-02-01T09:00:00' }),
    ]

    const tasks = buildDashboardTasks({ allJobs, repairRequests, kpiTargets: DEFAULT_KPI_TARGETS })
    expect(tasks).toHaveLength(7)

    const syncedRow = tasks.find((t) => t.code === 'WO-RR-202603-001')
    expect(syncedRow).toBeTruthy()
    expect(syncedRow.isFromRepair).toBe(true)
    expect(syncedRow.sourceLabel).toBe('แจ้งซ่อม → ใบสั่งงาน')
    expect(syncedRow.startDate).toBe('2026-03-08')

    // Un-synced repair request kept
    expect(tasks.some((t) => t.code === 'RR-202603-002' && t.status === 'PENDING')).toBe(true)

    // Cancelled & Rejected never flagged as SLA overdue even from 2025
    const cancelledWo = tasks.find((t) => t.code === 'WO-003')
    const rejectedRr = tasks.find((t) => t.code === 'RR-202602-003')
    expect(cancelledWo.sla.isOverdue).toBe(false)
    expect(cancelledWo.sla.isEvaluated).toBe(false)
    expect(rejectedRr.isCancelled).toBe(true)
    expect(rejectedRr.sla.isOverdue).toBe(false)

    const years = getAvailableYears(tasks, 2026)
    expect(years).toEqual([2026, 2025])
  })

  it('recalculates KPIs and monthly progress bars dynamically when filtered by date range', () => {
    const tasks = buildDashboardTasks({
      allJobs: [
        makeJob({ id: 1, Job_ID: 'WO-JAN', WO_ID: 'WO-JAN', Status: 'COMPLETED', StartDate: '2026-01-15', EndDate: '2026-01-15' }),
        makeJob({ id: 2, Job_ID: 'WO-MAR-1', WO_ID: 'WO-MAR-1', Status: 'COMPLETED', StartDate: '2026-03-05', EndDate: '2026-03-05' }),
        makeJob({ id: 3, Job_ID: 'WO-MAR-2', WO_ID: 'WO-MAR-2', Status: 'CANCELLED', StartDate: '2026-03-20', EndDate: '' }),
      ],
      repairRequests: [
        makeRepair({ id: 10, request_no: 'RR-202603-010', status: 'PENDING', created_at: '2026-03-10T08:00:00' }),
      ],
    })

    const marchOnly = filterDashboardTasks(tasks, { startDate: '2026-03-01', endDate: '2026-03-15' })
    expect(marchOnly).toHaveLength(2)

    const summary = computeDashboardSummary(marchOnly)
    expect(summary.total).toBe(2)
    expect(summary.completed).toBe(1)
    expect(summary.statusCounts.PENDING).toBe(1)

    const monthly = computeMonthlyProgress(marchOnly, 2026, { startDate: '2026-03-01', endDate: '2026-03-15' })
    expect(monthly).toHaveLength(12)
    expect(monthly[0].inRange).toBe(false)
    expect(monthly[0].total).toBe(0)
    expect(monthly[2].inRange).toBe(true)
    expect(monthly[2].total).toBe(2)
    expect(monthly[2].completed).toBe(1)
    expect(monthly[2].completionPct).toBe(50)
  })

  it('moves a job to the newly edited month when Admin edits DateStart via buildEditJobPayload', () => {
    const original = {
      id: 99,
      Job_ID: 'WO-EDIT-1',
      WO_ID: 'WO-EDIT-1',
      MC: 'DA-301M',
      JobType: 'REPAIR',
      Status: 'COMPLETED',
      StartDate: '2026-02-10',
      EndDate: '2026-02-10',
      DateStart: '2026-04-12',
      StartTime: '09:00',
      EndTime: '12:00',
      StartTimestamp: '2026-02-10T09:00:00',
      EndTimestamp: '2026-02-10T12:00:00',
      ProblemCause: 'เครื่องจักร',
      Details: 'ปรับจังหวะเข็ม',
    }
    // EndDate updated to April too
    const payload = buildEditJobPayload({ ...original, EndDate: '2026-04-12' }, ['ช่างบี'])
    const tasks = buildDashboardTasks({ allJobs: [{ ...original, ...payload }] })
    expect(tasks[0].month).toBe(4)

    const monthly = computeMonthlyProgress(tasks, 2026, { startDate: '2026-01-01', endDate: '2026-12-31' })
    expect(monthly[1].total).toBe(0) // Feb now 0
    expect(monthly[3].total).toBe(1) // Apr now 1
    expect(monthly[3].completed).toBe(1)
  })

  it('filters tracking rows by month, status chip, and quick chips', () => {
    const tasks = buildDashboardTasks({
      allJobs: [
        makeJob({ id: 1, Job_ID: 'WO-A', WO_ID: 'WO-A', Status: 'COMPLETED', StartDate: '2026-03-01', EndDate: '2026-03-01' }),
        makeJob({ id: 2, Job_ID: 'WO-B', WO_ID: 'WO-B', Status: 'CANCELLED', StartDate: '2026-03-02', EndDate: '' }),
      ],
      repairRequests: [
        makeRepair({ id: 99, request_no: 'RR-202603-099', status: 'PENDING', created_at: '2026-03-05T08:00:00' }),
      ],
    })

    expect(filterTrackingRows(tasks, { selectedMonth: 3, displayYear: 2026, quickChip: 'COMPLETED' })).toHaveLength(1)
    expect(filterTrackingRows(tasks, { selectedMonth: 3, displayYear: 2026, quickChip: 'CANCELLED' })).toHaveLength(1)
    expect(filterTrackingRows(tasks, { selectedMonth: 3, displayYear: 2026, quickChip: 'REPAIR_REQUEST' })).toHaveLength(1)
    expect(filterTrackingRows(tasks, { selectedMonth: 3, displayYear: 2026, statusFilter: 'PENDING' })).toHaveLength(1)
    expect(filterTrackingRows(tasks, { selectedMonth: 4, displayYear: 2026, quickChip: 'ALL' })).toHaveLength(0)
  })

  it('preserves user-assigned status for unassigned work orders while SLA indicates waiting tech', () => {
    const tasks = buildDashboardTasks({
      allJobs: [
        makeJob({ id: 10, Job_ID: 'WO-NO-TECH', WO_ID: 'WO-NO-TECH', Status: 'IN_PROGRESS', Technicians: '-', StartDate: '2026-03-01' }),
      ],
      repairRequests: [],
    })
    expect(tasks).toHaveLength(1)
    expect(tasks[0].status).toBe('IN_PROGRESS')
    expect(tasks[0].sla.isWaitingTech).toBe(true)
    expect(tasks[0].sla.label).toBe('รอช่าง')
  })

  it('drops deleted repair requests and excludes orphaned repair-synced work orders from dashboard tasks', () => {
    const allJobs = [
      makeJob({ id: 1, Job_ID: 'WO-MANUAL', WO_ID: 'WO-MANUAL', Status: 'IN_PROGRESS' }),
      // Synced from repair RR-999 which was later deleted from repair_requests
      makeJob({
        id: 2,
        Job_ID: 'WO-RR-999',
        WO_ID: 'WO-RR-999',
        JobType: 'REPAIR',
        Status: 'COMPLETED',
        Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR-999', req_id: 999 }),
      }),
      // Synced from active repair RR-888 which still exists
      makeJob({
        id: 3,
        Job_ID: 'WO-RR-888',
        WO_ID: 'WO-RR-888',
        JobType: 'REPAIR',
        Status: 'COMPLETED',
        Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR-888', req_id: 888 }),
      }),
    ]

    const repairRequests = [
      makeRepair({ id: 888, request_no: 'RR-888', status: 'COMPLETED' }),
      // Soft-deleted repair request
      makeRepair({ id: 777, request_no: 'RR-777', status: 'PENDING', is_deleted: true }),
    ]

    const tasks = buildDashboardTasks({ allJobs, repairRequests })

    // 1. Regular manual work order is kept
    expect(tasks.some((t) => t.code === 'WO-MANUAL')).toBe(true)

    // 2. Synced work order for active repair RR-888 is kept
    expect(tasks.some((t) => t.code === 'WO-RR-888')).toBe(true)

    // 3. Synced work order for deleted repair RR-999 is EXCLUDED from dashboard
    expect(tasks.some((t) => t.code === 'WO-RR-999')).toBe(false)

    // 4. Soft-deleted repair request RR-777 is EXCLUDED from dashboard
    expect(tasks.some((t) => t.code === 'RR-777')).toBe(false)
  })

  it('evaluates active assigned repair requests against SLA targets rather than locking them as waiting-tech', () => {
    const tasks = buildDashboardTasks({
      allJobs: [],
      repairRequests: [
        // Assigned tech & open for many days -> must evaluate real SLA (overdue), not 'รอช่าง'
        makeRepair({
          id: 901,
          request_no: 'RR-ASSIGNED',
          status: 'APPROVED',
          technician_name: 'ช่างสมชาย',
          approved_at: '2026-01-01T08:00:00.000Z',
          completed_at: '2026-01-01T10:00:00.000Z', // stale timestamp from earlier edit
        }),
        // Unassigned -> still 'รอช่าง' (onTime: true)
        makeRepair({
          id: 902,
          request_no: 'RR-UNASSIGNED',
          status: 'PENDING',
          technician_name: '',
          created_at: '2026-01-01T08:00:00.000Z',
        }),
      ],
      kpiTargets: { REPAIR: 1.0, DESIGN: 3.0, PM: 2.0, SETUP: 1.0 },
    })

    const assigned = tasks.find((t) => t.code === 'RR-ASSIGNED')
    expect(assigned.status).toBe('IN_PROGRESS')
    expect(assigned.sla.isWaitingTech).toBeUndefined()
    expect(assigned.sla.isOverdue).toBe(true)
    expect(assigned.endDate).toBe('')

    const unassigned = tasks.find((t) => t.code === 'RR-UNASSIGNED')
    expect(unassigned.sla.isWaitingTech).toBe(true)
    expect(unassigned.sla.isOverdue).toBe(false)
    expect(unassigned.sla.label).toBe('รอช่าง')
  })

  it('excludes orphaned repair-synced work orders even after the last repair request is deleted (repairsLoaded: true, empty [])', () => {
    const tasks = buildDashboardTasks({
      allJobs: [
        makeJob({ id: 1, Job_ID: 'WO-MANUAL', WO_ID: 'WO-MANUAL', Status: 'IN_PROGRESS' }),
        makeJob({
          id: 2,
          Job_ID: 'WO-RR-ONLY',
          WO_ID: 'WO-RR-ONLY',
          JobType: 'REPAIR',
          Status: 'COMPLETED',
          Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR-ONLY', req_id: 404 }),
        }),
        makeJob({ id: 3, Job_ID: 'WO-SOFT-DEL', WO_ID: 'WO-SOFT-DEL', is_deleted: 1 }),
      ],
      repairRequests: [],
      repairsLoaded: true,
    })

    expect(tasks.map((t) => t.code)).toEqual(['WO-MANUAL'])
  })
})
