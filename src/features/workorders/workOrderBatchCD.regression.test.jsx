import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react'
import { computeStatusDurations } from '../../modules/repair/statusHistory.js'
import { normalizeRepairRecord, encodeRepairProblemDescription } from '../../modules/repair/repairNormalizer.js'
import { calculateRepairDaysDuration } from './RepairRequests.jsx'
import { DASHBOARD_FILTER_STATUS_OPTIONS } from './WorkOrdersDashboardFilterCards.jsx'
import { getJobYear, filterWorkOrderJobs } from './workOrderFilters.js'
import { calcJobTypeKpi, computeCauseCounts } from './workOrderStats.js'
import { filterMonthlyScheduleTasks } from './workOrdersMonthlyTimeline.js'
import { computeScheduleCounts } from './useWorkOrdersMonthlyScheduleFilters.js'
import { matchesWorkOrderProblemCauseFilter } from './WorkOrders.jsx'
import { WorkOrdersKpiModal } from './WorkOrdersKpiModal.jsx'
import { useWorkOrdersDashboardFilters } from './useWorkOrdersDashboardFilters.js'
import { MonthlyTaskDetailModal } from './MonthlyTaskDetailModal.jsx'
import { WorkOrdersMonthlyProgress } from './WorkOrdersMonthlyProgress.jsx'
import { filterTrackingRows } from './workOrderDashboardStats.js'

describe('Batch C & D — RepairRequests, StatusHistory, Dashboard & Monthly Schedule Regression Guards', () => {
  it('C1: computeStatusDurations stops the clock for legacy CANCELLED/REJECTED records using updated_at instead of nowIso', () => {
    const durations = computeStatusDurations(
      {
        status: 'CANCELLED',
        created_at: '2026-01-01T08:00:00.000Z',
        updated_at: '2026-01-01T09:00:00.000Z',
      },
      {
        currentStatus: 'CANCELLED',
        fallbackStartIso: '2026-01-01T08:00:00.000Z',
        nowIso: '2026-02-01T08:00:00.000Z',
      }
    )
    expect(durations).toHaveLength(1)
    expect(durations[0].ms).toBe(60 * 60 * 1000) // 1 hour, NOT 31 days
  })

  it('C2: calculateRepairDaysDuration returns "0 วัน" on unparseable legacy dates instead of "NaN วัน"', () => {
    expect(calculateRepairDaysDuration({ created_at: '15/09/2569', status: 'IN_PROGRESS' })).toBe('0 วัน')
    expect(calculateRepairDaysDuration({ created_at: '2026-01-01', completed_at: '-', status: 'COMPLETED' })).toBe('0 วัน')
  })

  it('C3: normalizeRepairRecord preserves raw_problem_description across double-normalization when plain text is empty', () => {
    const encoded = encodeRepairProblemDescription('', { Design: 'D-99', KI: '1234', repair_type: 'COMPLEX' })
    const first = normalizeRepairRecord({ id: 'r1', problem_description: encoded })
    expect(first.problem_description).toBe('')
    expect(first.raw_problem_description).toContain('<!--PROD:')

    const second = normalizeRepairRecord(first)
    expect(second.raw_problem_description).toContain('<!--PROD:')
  })

  it('D1 & D2: DASHBOARD_FILTER_STATUS_OPTIONS includes WAITING_SUMMARY & WAITING_DYE_TEST and WorkOrdersMonthlyProgress highlights multi-select types', () => {
    const statusVals = DASHBOARD_FILTER_STATUS_OPTIONS.map((o) => o.value)
    expect(statusVals).toContain('WAITING_SUMMARY')
    expect(statusVals).toContain('WAITING_DYE_TEST')

    const onSelectType = vi.fn()
    render(
      <WorkOrdersMonthlyProgress
        monthlyProgress={[]}
        displayYear={2026}
        selectedMonth={null}
        onSelectMonth={vi.fn()}
        summary={{ total: 2, completed: 0, inProgress: 2, byType: { REPAIR: { total: 1, completed: 0 }, PM: { total: 1, completed: 0 } } }}
        selectedType={['REPAIR', 'PM']}
        onSelectType={onSelectType}
      />
    )
    const repairBtn = screen.getByRole('button', { name: /แจ้งซ่อม/ })
    const pmBtn = screen.getByRole('button', { name: /บำรุงรักษา/ })
    expect(repairBtn.className).toContain('ring-2')
    expect(pmBtn.className).toContain('ring-2')

    const rows = [
      { key: '1', status: 'IN_PROGRESS', isActive: true, sla: {} },
      { key: '2', status: 'WAITING_PARTS', isActive: true, sla: {} },
      { key: '3', status: 'COMPLETED', isCompleted: true, sla: {} },
    ]
    expect(filterTrackingRows(rows, { statusFilter: [] })).toHaveLength(3)
    expect(filterTrackingRows(rows, { statusFilter: ['IN_PROGRESS', 'WAITING_PARTS'] })).toHaveLength(2)
  })

  it('D3: getJobYear handles Buddhist Era & UTC-to-local year boundary, and search filters trim whitespace', () => {
    expect(getJobYear({ StartDate: '15/04/2569' })).toBe('2026')
    const localNewYear = new Date(2026, 0, 1, 1, 0, 0) // Jan 1 2026 01:00 local (in UTC+7 -> 2025-12-31T18:00:00.000Z)
    expect(getJobYear({ created_at: localNewYear.toISOString() })).toBe('2026')

    const jobs = [{ id: '1', Job_ID: 'JOB-1', MC: 'GK1-02', Status: 'IN_PROGRESS', JobType: 'REPAIR' }]
    expect(filterWorkOrderJobs(jobs, { search: 'GK1-02 ' })).toHaveLength(1)

    const tasks = [{ key: 't1', code: 'WO-1', mc: 'SC-368M', startDate: '2026-11-05', endDate: '2026-11-06', isCompleted: true }]
    expect(filterMonthlyScheduleTasks(tasks, { year: 2026, month: 11, searchQuery: 'SC-368M ' })).toHaveLength(1)
    expect(filterMonthlyScheduleTasks(tasks, { year: 2026, month: 11, searchQuery: '   ' })).toHaveLength(1)
  })

  it('D4: calcJobTypeKpi normalizes lowercase/unknown JobType and computeCauseCounts is immune to ALL/prototype keys', () => {
    const jobs = [
      { id: '1', JobType: 'repair', Status: 'COMPLETED', WorkingHoursDecimal: 2 },
      { id: '2', JobType: 'OTHER', Status: 'COMPLETED', WorkingHoursDecimal: 2 },
    ]
    const kpi = calcJobTypeKpi(jobs, 'REPAIR', { REPAIR: 1 })
    expect(kpi.total).toBe(2)

    const counts = computeCauseCounts([
      { id: '1', ProblemCause: 'ALL' },
      { id: '2', ProblemCause: 'toString' },
      { id: '3', ProblemCause: 'คน' },
    ], false)
    expect(counts.ALL).toBe(3)
    expect(counts.คน).toBe(1)
    expect(counts.UNSPECIFIED).toBe(2)
  })

  it('D5: Monthly Schedule OVERDUE excludes completed tasks and UNSPECIFIED cause filter matches custom causes counted in badge', () => {
    const tasks = [
      { key: '1', code: 'WO-1', startDate: '2026-11-01', endDate: '2026-11-05', isCompleted: true, isCancelled: false, sla: { isOverdue: true }, problemCause: 'ไฟฟ้า' },
      { key: '2', code: 'WO-2', startDate: '2026-11-02', endDate: '', isCompleted: false, isCancelled: false, sla: { isOverdue: true }, problemCause: '' },
    ]
    const counts = computeScheduleCounts(tasks, 2026, 11)
    expect(counts.statuses.OVERDUE).toBe(1)
    expect(counts.causes.UNSPECIFIED).toBe(2)

    const overdueFiltered = filterMonthlyScheduleTasks(tasks, { year: 2026, month: 11, statusFilter: 'OVERDUE' })
    expect(overdueFiltered.map((t) => t.code)).toEqual(['WO-2'])

    const unspecifiedFiltered = filterMonthlyScheduleTasks(tasks, { year: 2026, month: 11, causeFilter: 'UNSPECIFIED' })
    expect(unspecifiedFiltered).toHaveLength(2)

    expect(matchesWorkOrderProblemCauseFilter('ไฟฟ้า', 'UNSPECIFIED')).toBe(true)
  })

  it('D6: WorkOrdersKpiModal reverts draft on cancel, dashboard filter resets preset on empty years/dates, and MonthlyTaskDetailModal shows ยกเลิก for cancelled end date', () => {
    // 1. KPI Modal cancel restores snapshot
    let draft = { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }
    const setDraftKpi = vi.fn((next) => { draft = next })
    const setKpiModalOpen = vi.fn()
    const { rerender } = render(
      <WorkOrdersKpiModal
        kpiModalOpen={true}
        draftKpi={draft}
        setDraftKpi={setDraftKpi}
        setKpiModalOpen={setKpiModalOpen}
        handleSaveKpiSettings={vi.fn()}
      />
    )
    const inputs = screen.getAllByRole('spinbutton')
    fireEvent.change(inputs[0], { target: { value: '5' } })
    rerender(
      <WorkOrdersKpiModal
        kpiModalOpen={true}
        draftKpi={draft}
        setDraftKpi={setDraftKpi}
        setKpiModalOpen={setKpiModalOpen}
        handleSaveKpiSettings={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }))
    expect(draft.REPAIR).toBe(1)

    // 2. toggleYearFilter toggling off last year resets preset to ALL_TIME
    const { result } = renderHook(() => useWorkOrdersDashboardFilters([], 2026))
    act(() => { result.current.toggleYearFilter('2026') })
    expect(result.current.preset).toBe('CUSTOM')
    act(() => { result.current.toggleYearFilter('2026') })
    expect(result.current.selectedYears).toEqual([])
    expect(result.current.preset).toBe('ALL_TIME')

    // 3. MonthlyTaskDetailModal labels cancelled endDate as ยกเลิก instead of กำลังทำ
    render(
      <MonthlyTaskDetailModal
        task={{
          code: 'WO-CAN',
          mc: 'MC-1',
          jobType: 'REPAIR',
          startDate: '2026-11-05',
          endDate: '',
          isCancelled: true,
          isCompleted: false,
          statusMeta: { label: 'ยกเลิก', badgeClass: 'badge-gray' },
        }}
        onClose={vi.fn()}
      />
    )
    expect(screen.queryByText('กำลังทำ')).not.toBeInTheDocument()
  })
})
