import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { navigateFromDashboardTask } from './WorkOrders.jsx'
import { WorkOrdersDashboard } from './WorkOrdersDashboard.jsx'
import { matchesRepairProblemCause, computeRepairFilterCounts } from './repairRequestFilters.js'

describe('Round-6 Bug-Hunt Regressions (A1, A2, A3)', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  describe('A1: navigateFromDashboardTask resets records year, date, and showDeleted filters', () => {
    it('clears selectedYears, dateFrom, dateTo, and showDeleted when navigating to a WORK_ORDER', () => {
      const setters = {
        setCurrentTab: vi.fn(),
        setTypeFilters: vi.fn(),
        setStatusFilters: vi.fn(),
        setCauseFilters: vi.fn(),
        setCauseFilter: vi.fn(),
        setSelectedYears: vi.fn(),
        setDateFrom: vi.fn(),
        setDateTo: vi.fn(),
        setShowDeleted: vi.fn(),
        setSearch: vi.fn(),
      }

      navigateFromDashboardTask({ source: 'WORK_ORDER', code: 'WO-2026-001' }, setters)

      expect(setters.setSelectedYears).toHaveBeenCalledWith([])
      expect(setters.setDateFrom).toHaveBeenCalledWith('')
      expect(setters.setDateTo).toHaveBeenCalledWith('')
      expect(setters.setShowDeleted).toHaveBeenCalledWith(false)
      expect(setters.setSearch).toHaveBeenCalledWith('WO-2026-001')
      expect(setters.setCurrentTab).toHaveBeenCalledWith('records')
    })

    it('characterization: switches to repair_requests for REPAIR_REQUEST tasks', () => {
      const setters = {
        setCurrentTab: vi.fn(),
        setTypeFilters: vi.fn(),
        setStatusFilters: vi.fn(),
        setCauseFilters: vi.fn(),
        setCauseFilter: vi.fn(),
        setSelectedYears: vi.fn(),
        setDateFrom: vi.fn(),
        setDateTo: vi.fn(),
        setShowDeleted: vi.fn(),
        setSearch: vi.fn(),
      }

      navigateFromDashboardTask({ source: 'REPAIR_REQUEST', code: 'RR-001' }, setters)
      expect(setters.setCurrentTab).toHaveBeenCalledWith('repair_requests')
      expect(setters.setSearch).not.toHaveBeenCalled()
    })
  })

  describe('A2: WorkOrdersDashboard clears selectedMonth on Clear All Filters and date/preset changes', () => {
    const sampleJobs = [
      {
        id: 'w1',
        WO_ID: 'WO-JAN',
        MC: 'MC-01',
        JobType: 'REPAIR',
        Status: 'COMPLETED',
        StartTimestamp: '2026-01-10T08:00:00Z',
        EndTimestamp: '2026-01-10T10:00:00Z',
      },
      {
        id: 'w2',
        WO_ID: 'WO-MAR',
        MC: 'MC-02',
        JobType: 'REPAIR',
        Status: 'COMPLETED',
        StartTimestamp: '2026-03-10T08:00:00Z',
        EndTimestamp: '2026-03-10T10:00:00Z',
      },
    ]

    it('clears selectedMonth when clicking "ล้าง" in the filter box', () => {
      render(
        <WorkOrdersDashboard
          allJobs={sampleJobs}
          repairRequests={[]}
          kpiTargets={{ REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }}
          setKpiModalOpen={vi.fn()}
          handleDrilldownByCause={vi.fn()}
        />,
      )

      // Select January month bar
      fireEvent.click(screen.getByTestId('month-bar-1'))
      expect(screen.getByText('ล้างเดือนที่เลือก ×')).toBeInTheDocument()

      // Expand filter box, activate a filter so Clear All button appears, then click Clear All
      fireEvent.click(screen.getByTitle('คลิกเพื่อขยายตัวกรองและค้นหา'))
      const searchInput = screen.getByPlaceholderText(/ค้นหาตามรหัสงาน/i)
      fireEvent.change(searchInput, { target: { value: 'WO-' } })
      fireEvent.click(screen.getByTitle('ล้างตัวกรองทั้งหมดกลับเป็นค่าเริ่มต้น'))

      expect(screen.queryByText('ล้างเดือนที่เลือก ×')).not.toBeInTheDocument()
    })
  })

  describe('A3: repairRequestFilters buckets non-canonical problem_cause under UNSPECIFIED', () => {
    const records = [
      { id: '1', status: 'PENDING', problem_cause: 'คน' },
      { id: '2', status: 'PENDING', problem_cause: 'อื่นๆ' },
      { id: '3', status: 'PENDING', problem_cause: '-' },
      { id: '4', status: 'PENDING', problem_cause: '' },
    ]

    it('matches and counts non-canonical problem_cause values under UNSPECIFIED', () => {
      expect(matchesRepairProblemCause(records[1], ['UNSPECIFIED'])).toBe(true)
      expect(matchesRepairProblemCause(records[2], ['UNSPECIFIED'])).toBe(true)
      expect(matchesRepairProblemCause(records[0], ['UNSPECIFIED'])).toBe(false)

      const counts = computeRepairFilterCounts(records)
      expect(counts.causes.UNSPECIFIED).toBe(3)
      expect(counts.causes['คน']).toBe(1)
    })

    it('characterization: keeps canonical causes in their own buckets', () => {
      const canonical = [
        { id: '1', status: 'PENDING', problem_cause: 'คน' },
        { id: '2', status: 'PENDING', problem_cause: 'เครื่องจักร' },
        { id: '3', status: 'PENDING', problem_cause: 'วัตถุดิบ' },
      ]
      const counts = computeRepairFilterCounts(canonical)
      expect(counts.causes['คน']).toBe(1)
      expect(counts.causes['เครื่องจักร']).toBe(1)
      expect(counts.causes['วัตถุดิบ']).toBe(1)
      expect(counts.causes.UNSPECIFIED).toBe(0)
    })
  })
})
