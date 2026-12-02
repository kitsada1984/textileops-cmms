import { describe, it, expect } from 'vitest'
import {
  getTaskDayRange,
  filterMonthlyScheduleTasks,
  computeMonthlyKpiStats,
  toggleMultiFilter,
} from './workOrdersMonthlyTimeline.js'

describe('workOrdersMonthlyTimeline helpers', () => {
  describe('getTaskDayRange', () => {
    it('returns null when task or parameters are missing or invalid', () => {
      expect(getTaskDayRange(null, 2026, 11, 30)).toBeNull()
      expect(getTaskDayRange({}, 2026, 11, 30)).toBeNull()
      expect(getTaskDayRange({ startDate: 'invalid' }, 2026, 11, 30)).toBeNull()
    })

    it('calculates range for completed task entirely inside target month', () => {
      const task = {
        startDate: '2026-11-05',
        endDate: '2026-11-12',
        isCompleted: true,
      }
      const range = getTaskDayRange(task, 2026, 11, 30)
      expect(range).toEqual({
        startDay: 5,
        endDay: 12,
        span: 8,
      })
    })

    it('clamps range when task starts before target month and ends inside it', () => {
      const task = {
        startDate: '2026-10-25',
        endDate: '2026-11-04',
        isCompleted: true,
      }
      const range = getTaskDayRange(task, 2026, 11, 30)
      expect(range).toEqual({
        startDay: 1,
        endDay: 4,
        span: 4,
      })
    })

    it('clamps range when task starts inside target month and ends after it', () => {
      const task = {
        startDate: '2026-11-20',
        endDate: '2026-12-05',
        isCompleted: true,
      }
      const range = getTaskDayRange(task, 2026, 11, 30)
      expect(range).toEqual({
        startDay: 20,
        endDay: 30,
        span: 11,
      })
    })

    it('returns null when task is outside target month', () => {
      const pastTask = { startDate: '2026-09-01', endDate: '2026-09-10', isCompleted: true }
      expect(getTaskDayRange(pastTask, 2026, 11, 30)).toBeNull()

      const futureTask = { startDate: '2026-12-01', endDate: '2026-12-05', isCompleted: true }
      expect(getTaskDayRange(futureTask, 2026, 11, 30)).toBeNull()
    })

    it('spans active task in current month up to today', () => {
      const mockNow = new Date(2026, 10, 15) // 2026-11-15 (month index 10 = Nov)
      const activeTask = {
        startDate: '2026-11-10',
        endDate: '',
        isCompleted: false,
      }
      const range = getTaskDayRange(activeTask, 2026, 11, 30, mockNow)
      expect(range).toEqual({
        startDay: 10,
        endDay: 15,
        span: 6,
      })
    })
  })

  describe('filterMonthlyScheduleTasks', () => {
    const sampleTasks = [
      {
        id: 1,
        code: 'WO-001',
        mc: 'SC-368M',
        design: 'SINGLE JERSEY',
        ki: '10459',
        jobType: 'REPAIR',
        status: 'COMPLETED',
        isCompleted: true,
        startDate: '2026-11-02',
        endDate: '2026-11-04',
        sla: { isOverdue: false },
      },
      {
        id: 2,
        code: 'WO-002',
        mc: 'LA341M',
        design: 'RIB 1x1',
        ki: '10512',
        jobType: 'DESIGN',
        status: 'IN_PROGRESS',
        isCompleted: false,
        startDate: '2026-11-10',
        endDate: '',
        sla: { isOverdue: true },
      },
      {
        id: 3,
        code: 'WO-003',
        mc: 'GK1',
        design: 'INTERLOCK',
        ki: '10600',
        jobType: 'PM',
        status: 'COMPLETED',
        isCompleted: true,
        startDate: '2026-10-15',
        endDate: '2026-10-18',
        sla: { isOverdue: false },
      },
    ]

    it('filters tasks intersecting the selected month', () => {
      const filtered = filterMonthlyScheduleTasks(sampleTasks, { year: 2026, month: 11 })
      expect(filtered.map((t) => t.code)).toEqual(['WO-001', 'WO-002'])
    })

    it('filters by search query matching MC, design or KI', () => {
      const byMc = filterMonthlyScheduleTasks(sampleTasks, {
        year: 2026,
        month: 11,
        searchQuery: 'SC-368',
      })
      expect(byMc.map((t) => t.code)).toEqual(['WO-001'])

      const byDesign = filterMonthlyScheduleTasks(sampleTasks, {
        year: 2026,
        month: 11,
        searchQuery: 'RIB',
      })
      expect(byDesign.map((t) => t.code)).toEqual(['WO-002'])
    })

    it('filters by job type', () => {
      const designOnly = filterMonthlyScheduleTasks(sampleTasks, {
        year: 2026,
        month: 11,
        jobType: 'DESIGN',
      })
      expect(designOnly.map((t) => t.code)).toEqual(['WO-002'])
    })

    it('filters by status filter', () => {
      const completed = filterMonthlyScheduleTasks(sampleTasks, {
        year: 2026,
        month: 11,
        statusFilter: 'COMPLETED',
      })
      expect(completed.map((t) => t.code)).toEqual(['WO-001'])

      const overdue = filterMonthlyScheduleTasks(sampleTasks, {
        year: 2026,
        month: 11,
        statusFilter: 'OVERDUE',
      })
      expect(overdue.map((t) => t.code)).toEqual(['WO-002'])
    })

    it('supports multi-select job types (array)', () => {
      const multiTypes = filterMonthlyScheduleTasks(sampleTasks, {
        year: 2026,
        month: 11,
        jobType: ['REPAIR', 'DESIGN'],
      })
      expect(multiTypes.map((t) => t.code)).toEqual(['WO-001', 'WO-002'])

      const allTypes = filterMonthlyScheduleTasks(sampleTasks, {
        year: 2026,
        month: 11,
        jobType: ['ALL'],
      })
      expect(allTypes.map((t) => t.code)).toEqual(['WO-001', 'WO-002'])
    })

    it('supports multi-select status filters (array)', () => {
      const multiStatuses = filterMonthlyScheduleTasks(sampleTasks, {
        year: 2026,
        month: 11,
        statusFilter: ['COMPLETED', 'OVERDUE'],
      })
      expect(multiStatuses.map((t) => t.code)).toEqual(['WO-001', 'WO-002'])

      const singleStatusInArray = filterMonthlyScheduleTasks(sampleTasks, {
        year: 2026,
        month: 11,
        statusFilter: ['COMPLETED'],
      })
      expect(singleStatusInArray.map((t) => t.code)).toEqual(['WO-001'])
    })
  })

  describe('toggleMultiFilter', () => {
    const allKeys = ['REPAIR', 'DESIGN', 'PM', 'SETUP']

    it('returns [key] when toggling from ALL', () => {
      expect(toggleMultiFilter(['ALL'], 'REPAIR', allKeys)).toEqual(['REPAIR'])
      expect(toggleMultiFilter([], 'REPAIR', allKeys)).toEqual(['REPAIR'])
    })

    it('adds key when not in current list', () => {
      expect(toggleMultiFilter(['REPAIR'], 'DESIGN', allKeys)).toEqual(['REPAIR', 'DESIGN'])
    })

    it('removes key when already in current list', () => {
      expect(toggleMultiFilter(['REPAIR', 'DESIGN'], 'REPAIR', allKeys)).toEqual(['DESIGN'])
    })

    it('falls back to ALL when removing the last key', () => {
      expect(toggleMultiFilter(['REPAIR'], 'REPAIR', allKeys)).toEqual(['ALL'])
    })

    it('resets to ALL when clicking ALL', () => {
      expect(toggleMultiFilter(['REPAIR', 'DESIGN'], 'ALL', allKeys)).toEqual(['ALL'])
    })

    it('normalizes to ALL when all available keys are selected', () => {
      expect(toggleMultiFilter(['REPAIR', 'DESIGN', 'PM'], 'SETUP', allKeys)).toEqual(['ALL'])
    })
  })

  describe('computeMonthlyKpiStats', () => {
    it('calculates total, completed, inProgress, overdue and rates correctly', () => {
      const tasks = [
        { startDate: '2026-11-01', endDate: '2026-11-02', isCompleted: true, sla: { isOverdue: false } },
        { startDate: '2026-11-05', endDate: '2026-11-06', isCompleted: true, sla: { isOverdue: true } },
        { startDate: '2026-11-10', endDate: '', isCompleted: false, sla: { isOverdue: true } },
        { startDate: '2026-11-12', endDate: '', isCompleted: false, isCancelled: true },
      ]
      const stats = computeMonthlyKpiStats(tasks, 2026, 11)
      expect(stats.total).toBe(4)
      expect(stats.completed).toBe(2)
      expect(stats.inProgress).toBe(1)
      expect(stats.overdue).toBe(1)
      expect(stats.cancelled).toBe(1)
      expect(stats.completionRate).toBe(50) // 2 / 4 = 50%
      expect(stats.onTimeRate).toBe(50) // 1 on-time out of 2 completed = 50%
    })

    it('keeps cancelled tasks without endDate scoped to their start month instead of spanning future months', () => {
      const cancelledTask = { startDate: '2026-01-05', endDate: '', isCompleted: false, isCancelled: true }
      expect(getTaskDayRange(cancelledTask, 2026, 1, 31, new Date('2026-12-01'))).toEqual({
        startDay: 5,
        endDay: 5,
        span: 1,
      })
      expect(getTaskDayRange(cancelledTask, 2026, 12, 31, new Date('2026-12-01'))).toBeNull()
    })
  })
})
