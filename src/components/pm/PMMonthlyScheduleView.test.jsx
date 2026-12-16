import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import PMMonthlyScheduleView, {
  getMonthlyWorkingDays,
  buildThreeDayBlocks,
  buildDayBlocks,
  autoGenerateMonthlySchedule,
  calculateMonthlyStats,
  getItemDayRange,
  getStatusMeta,
  resolveItemMachine,
  getStoredInUseMachinesFallback,
  syncWorkOrdersToMonthlyPlan,
  syncPMWorkOrderToMonthlySchedule,
  removePMWorkOrderFromMonthlyPlan,
  removePMWorkOrderFromMonthlySchedule,
  AVAILABLE_LOCATIONS,
  matchesLocation,
  getPMCountdown,
  augmentMachineWithPMPlan,
  sortMachinesByCountdownPriority,
  THAI_MONTHS,
  SHORT_THAI_MONTHS,
} from './PMMonthlyScheduleView'
import { AppConfigAPI, WorkOrderAPI } from '../../api/entities'

// Mock AppConfigAPI & WorkOrderAPI
vi.mock('../../api/entities', () => ({
  AppConfigAPI: {
    list: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockResolvedValue({ ok: true }),
    update: vi.fn().mockResolvedValue({ ok: true }),
    updateCas: vi.fn().mockResolvedValue({ ok: true }),
  },
  WorkOrderAPI: {
    list: vi.fn().mockResolvedValue([]),
  },
  PMPlanAPI: {
    list: vi.fn().mockResolvedValue([]),
  },
  CylinderAPI: {
    list: vi.fn().mockResolvedValue([]),
  },
  countWorkingDaysExcludingSundays: (startDate, targetDate) => {
    if (!startDate || !targetDate) return 0
    const start = new Date(startDate)
    const end = new Date(targetDate)
    start.setHours(0, 0, 0, 0)
    end.setHours(0, 0, 0, 0)
    if (start.getTime() === end.getTime()) return 0
    const isFuture = end > start
    let current = isFuture ? new Date(start) : new Date(end)
    const stop = isFuture ? new Date(end) : new Date(start)
    let workingDays = 0
    while (current < stop) {
      current.setDate(current.getDate() + 1)
      if (current.getDay() !== 0) workingDays++
    }
    return isFuture ? workingDays : -workingDays
  },
  isSystemWorkOrder: vi.fn().mockReturnValue(false),
}))

// Mock useToast (hoisted spies so save-failure assertions can inspect them)
const toastSpies = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}))

vi.mock('../ui/Toast', () => ({
  useToast: () => ({
    success: toastSpies.success,
    error: toastSpies.error,
    info: toastSpies.info,
  }),
}))

describe('PMMonthlyScheduleView - 3 Days/Machine Schedule Algorithm & Math', () => {
  it('getMonthlyWorkingDays correctly excludes Sundays (Day 0) for any month', () => {
    // October 2026: 31 days, Sundays are Oct 4, 11, 18, 25 (4 Sundays)
    const octWorkingDays = getMonthlyWorkingDays(2026, 10)
    expect(octWorkingDays).toHaveLength(27) // 31 - 4 = 27

    // Verify no Sunday (dayOfWeek === 0) is included
    const hasSunday = octWorkingDays.some(d => d.dayOfWeek === 0)
    expect(hasSunday).toBe(false)

    // Check first day is Oct 1, 2026 (Thursday)
    expect(octWorkingDays[0].dateStr).toBe('2026-10-01')
    expect(octWorkingDays[0].dayOfWeek).toBe(4) // Thursday
  })

  it('buildThreeDayBlocks groups working days into consecutive 3-working-day blocks', () => {
    const octWorkingDays = getMonthlyWorkingDays(2026, 10) // 27 working days
    const blocks = buildThreeDayBlocks(octWorkingDays)

    // 27 working days / 3 days per machine = exactly 9 blocks
    expect(blocks).toHaveLength(9)

    // Block 1: Oct 1 (Thu), Oct 2 (Fri), Oct 3 (Sat)
    expect(blocks[0].startDate).toBe('2026-10-01')
    expect(blocks[0].endDate).toBe('2026-10-03')
    expect(blocks[0].workingDaysCount).toBe(3)

    // Block 2 skips Sunday Oct 4: Oct 5 (Mon), Oct 6 (Tue), Oct 7 (Wed)
    expect(blocks[1].startDate).toBe('2026-10-05')
    expect(blocks[1].endDate).toBe('2026-10-07')
    expect(blocks[1].workingDaysCount).toBe(3)
  })

  it('getItemDayRange calculates startDay, endDay and span for timeline grid', () => {
    const item = {
      plannedStartDate: '2026-10-01',
      plannedEndDate: '2026-10-03',
    }
    const range = getItemDayRange(item, 2026, 10, 31)
    expect(range).not.toBeNull()
    expect(range.startDay).toBe(1)
    expect(range.endDay).toBe(3)
    expect(range.span).toBe(3)

    const middleItem = {
      plannedStartDate: '2026-10-15',
      plannedEndDate: '2026-10-17',
    }
    const middleRange = getItemDayRange(middleItem, 2026, 10, 31)
    expect(middleRange.startDay).toBe(15)
    expect(middleRange.endDay).toBe(17)
    expect(middleRange.span).toBe(3)
  })

  it('autoGenerateMonthlySchedule extracts real active machine codes correctly', () => {
    // Current machines from in-use cylinders
    const mockInUseMachines = [
      { mc: 'DB-3014M', ki: '81798', location: 'GMK1', type: 'Double' },
      { mc: 'MC-02', ki: '81144', location: 'GMK1', type: 'Single' },
      { mc: 'MC-10', ki: '55201', location: 'GMK3', type: 'Double' },
    ]

    const schedule = autoGenerateMonthlySchedule(2026, 10, mockInUseMachines)
    expect(schedule).toHaveLength(9)

    expect(schedule[0].mc).toBe('DB-3014M')
    expect(schedule[0].ki).toBe('81798')
    expect(schedule[0].plannedStartDate).toBe('2026-10-01')
    expect(schedule[0].plannedEndDate).toBe('2026-10-03')
    expect(schedule[0].status).toBe('SCHEDULED')
    expect(schedule[0].workingDays).toBe(3)

    expect(schedule[1].mc).toBe('MC-02')
    expect(schedule[1].ki).toBe('81144')
    expect(schedule[1].plannedStartDate).toBe('2026-10-05')
    expect(schedule[1].plannedEndDate).toBe('2026-10-07')

    expect(schedule[2].mc).toBe('MC-10')
    expect(schedule[3].mc).toBe('DB-3014M') // wraps around
  })

  it('calculateMonthlyStats calculates completion rate and SLA on-time metrics', () => {
    const mockItems = [
      { id: '1', status: 'COMPLETED', isOnTime: true, plannedEndDate: '2026-10-03' },
      { id: '2', status: 'COMPLETED', isOnTime: true, plannedEndDate: '2026-10-07' },
      { id: '3', status: 'COMPLETED', isOnTime: false, plannedEndDate: '2026-10-10' }, // Overdue
      { id: '4', status: 'IN_PROGRESS', plannedEndDate: '2026-10-14' },
      { id: '5', status: 'SCHEDULED', plannedEndDate: '2026-10-17' },
      { id: '6', status: 'POSTPONED', plannedEndDate: '2026-10-21' },
    ]

    const stats = calculateMonthlyStats(mockItems)
    expect(stats.total).toBe(6)
    expect(stats.completed).toBe(3)
    expect(stats.inProgress).toBe(1)
    expect(stats.postponed).toBe(1)
    expect(stats.completionRate).toBe(50) // 3/6 = 50%
    expect(stats.onTimeCount).toBe(2)
    expect(stats.onTimeRate).toBe(67) // 2/3 = 66.6% -> 67%
  })

  it('getStatusMeta returns proper badge class and labels', () => {
    expect(getStatusMeta('COMPLETED').label).toBe('เสร็จสิ้น')
    expect(getStatusMeta('IN_PROGRESS').label).toBe('กำลังทำ')
    expect(getStatusMeta('DELAYED').label).toBe('ล่าช้า')
    expect(getStatusMeta('UNKNOWN').label).toBe('ตามแผน') // default fallback
  })
})

describe('resolveItemMachine & In-use Cylinder Machine Resolution', () => {
  const mockCylinders = [
    { NewMC: 'DA-306M', Serial_OLD: '66936', Location: 'GK3', Type: 'D', Machine_Ref: 'In-use-GMK3' },
    { NewMC: 'SC-368M', Serial_OLD: '62407', Location: 'GK1', Type: 'S', Machine_Ref: 'In-use-GMK1' },
    { NewMC: 'SB-363P', Serial_OLD: 'A1100551', Location: 'GK1', Type: 'S', Machine_Ref: 'In-use-GMK1' },
  ]

  it('resolves generic MC-01 with Serial_OLD 66936 to real current machine DA-306M', () => {
    const rawItem = {
      id: 'PMSCH-202610-01',
      mc: 'MC-01',
      ki: '66936',
      location: 'GK3',
      type: 'D',
    }

    const resolved = resolveItemMachine(rawItem, mockCylinders)
    expect(resolved.mc).toBe('DA-306M')
    expect(resolved.ki).toBe('66936')
    expect(resolved.location).toBe('GK3')
    expect(resolved.type).toBe('D')
  })

  it('resolves generic MC-02 with Serial_OLD 62407 to real current machine SC-368M', () => {
    const rawItem = {
      id: 'PMSCH-202610-02',
      mc: 'MC-02',
      ki: '62407',
      location: 'GK1',
      type: 'S',
    }

    const resolved = resolveItemMachine(rawItem, mockCylinders)
    expect(resolved.mc).toBe('SC-368M')
    expect(resolved.ki).toBe('62407')
  })

  it('resolves generic MC-03 with Serial_OLD A1100551 to real current machine SB-363P', () => {
    const rawItem = {
      id: 'PMSCH-202610-03',
      mc: 'MC-03',
      ki: 'A1100551',
      location: 'GK1',
      type: 'S',
    }

    const resolved = resolveItemMachine(rawItem, mockCylinders)
    expect(resolved.mc).toBe('SB-363P')
  })

  it('preserves existing real machine code if already resolved', () => {
    const rawItem = {
      id: 'PMSCH-202610-01',
      mc: 'DA-306M',
      ki: '66936',
      location: 'GK3',
      type: 'D',
    }

    const resolved = resolveItemMachine(rawItem, mockCylinders)
    expect(resolved.mc).toBe('DA-306M')
  })

  it('resolves from localStorage fallback when cylindersOrMachines is empty', () => {
    localStorage.setItem('textileops_tbl_cylinders', JSON.stringify(mockCylinders))

    const rawItem = {
      id: 'PMSCH-202610-01',
      mc: 'MC-01',
      ki: '66936',
      location: 'GK3',
      type: 'D',
    }

    const resolved = resolveItemMachine(rawItem, [])
    expect(resolved.mc).toBe('DA-306M')
  })

  it('returns blank fields for null item', () => {
    expect(resolveItemMachine(null, mockCylinders)).toEqual({ mc: '', ki: '', location: '', type: '' })
    expect(resolveItemMachine(undefined, mockCylinders)).toEqual({ mc: '', ki: '', location: '', type: '' })
  })

  it('matches generic MC slot by index when KI is missing', () => {
    const resolved = resolveItemMachine({ id: 'X', mc: 'MC-02', ki: '', location: '', type: '' }, mockCylinders)

    expect(resolved.mc).toBe('SC-368M')
    expect(resolved.ki).toBe('62407')
  })
})

describe('PMMonthlyScheduleView UI Component', () => {
  const mockMachines = [
    { mc: 'DB-3014M', ki: '81798', location: 'GMK1', type: 'Double' },
    { mc: 'MC-02', ki: '81144', location: 'GMK3', type: 'Single' },
  ]

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('pm_monthly_schedule_filter_open', 'true')
    localStorage.setItem('pm_monthly_schedule_header_open', 'true')
    vi.clearAllMocks()
    window.confirm = vi.fn().mockReturnValue(true)
  })

  it('renders title, month selection buttons and KPI summary cards', async () => {
    render(<PMMonthlyScheduleView machinesList={mockMachines} />)

    expect(screen.getByText(/จัดทำแผน PM รายเดือน/)).toBeInTheDocument()
    expect(screen.getByText('แผนรายเดือน')).toBeInTheDocument()
    expect(screen.getByText('สรุปภาพรวมทั้งปี (12 เดือน)')).toBeInTheDocument()

    // 12 month buttons are rendered
    SHORT_THAI_MONTHS.forEach(name => {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    })

    // KPI cards are present
    expect(screen.getByText('ทั้งหมดในแผน')).toBeInTheDocument()
    expect(screen.getByText('เสร็จสมบูรณ์')).toBeInTheDocument()
    expect(screen.getByText('กำลังทำ')).toBeInTheDocument()
    expect(screen.getByText('ล่าช้ากว่าแผน')).toBeInTheDocument()
    expect(screen.getByText('อัตราความสำเร็จ')).toBeInTheDocument()
  }, 15000)

  it('renders Timeline Gantt view by default with legend and supports switching to List view', async () => {
    render(<PMMonthlyScheduleView machinesList={mockMachines} />)

    // Check View Mode Switcher buttons
    const timelineBtn = screen.getByRole('button', { name: /แถบเวลา \(Timeline\)/ })
    const listBtn = screen.getByRole('button', { name: /ตารางรายการ/ })
    expect(timelineBtn).toBeInTheDocument()
    expect(listBtn).toBeInTheDocument()

    // Check Timeline Legend
    expect(screen.getByText(/วันอาทิตย์ \(วันหยุด ไม่นับวันทำงาน\)/)).toBeInTheDocument()

    // Generate schedule
    const autoGenBtn = screen.getByRole('button', { name: /สร้างแผนอัตโนมัติ/ })
    fireEvent.click(autoGenBtn)

    expect(screen.getByText('ทุกโรงงาน (ทั้งหมด)')).toBeInTheDocument()

    const confirmBtn = screen.getByRole('button', { name: /ยืนยันสร้างแผนงาน/ })
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(screen.getAllByText('DB-3014M').length).toBeGreaterThan(0)
    })

    // Switch to List view
    fireEvent.click(listBtn)
    expect(screen.getByText('กำหนดตามแผน (3 วันทำการ)')).toBeInTheDocument()

    // Switch back to Timeline view
    fireEvent.click(timelineBtn)
    expect(screen.getByText(/สัญลักษณ์แถบสี:/)).toBeInTheDocument()
  })

  it('auto-heals existing saved schedule containing MC-01 (66936) to DA-306M on display', async () => {
    const mockInUse = [
      { mc: 'DA-306M', ki: '66936', location: 'GK3', type: 'D' },
      { mc: 'SC-368M', ki: '62407', location: 'GK1', type: 'S' },
    ]

    // Pre-populate localStorage with legacy schedule saved as MC-01
    const legacySchedule = [
      {
        id: 'PMSCH-202610-01',
        mc: 'MC-01',
        ki: '66936',
        location: 'GK3',
        type: 'D',
        plannedStartDate: '2026-10-01',
        plannedEndDate: '2026-10-03',
        status: 'SCHEDULED',
      },
    ]

    const now = new Date()
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    localStorage.setItem(`pm_monthly_schedule_${monthKey}`, JSON.stringify(legacySchedule))

    render(<PMMonthlyScheduleView machinesList={mockInUse} />)

    // Should display DA-306M instead of MC-01
    await waitFor(() => {
      expect(screen.getAllByText('DA-306M').length).toBeGreaterThan(0)
      expect(screen.queryByText('MC-01')).not.toBeInTheDocument()
    })
  })

  it('allows switching to Annual 12-Month Summary view', async () => {
    render(<PMMonthlyScheduleView machinesList={mockMachines} />)

    const annualTabBtn = screen.getByRole('button', { name: /สรุปภาพรวมทั้งปี/ })
    fireEvent.click(annualTabBtn)

    // Annual view headers are displayed
    expect(screen.getByText(/แผน PM รวมทั้งปี/)).toBeInTheDocument()
    expect(screen.getByText(/เสร็จสมบูรณ์ทั้งปี/)).toBeInTheDocument()
    expect(screen.getByText(/ตารางสรุปแผน PM 12 เดือน/)).toBeInTheDocument()

    // 12 months rows are listed in the table
    THAI_MONTHS.forEach(name => {
      expect(screen.getAllByText(new RegExp(name)).length).toBeGreaterThan(0)
    })
  })

  it('manual add stores the configured daysPerMachine instead of hard-coded 3', async () => {
    localStorage.setItem('pm_monthly_days_per_machine', '2')
    render(<PMMonthlyScheduleView machinesList={mockMachines} />)

    fireEvent.click(await screen.findByRole('button', { name: /เพิ่มเครื่องในแผน/ }))
    const mcInput = await screen.findByPlaceholderText('เช่น MC-01')
    fireEvent.change(mcInput, { target: { value: 'MC-02' } })
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/ }))

    const now = new Date()
    const monthKeyNow = `pm_monthly_schedule_${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(monthKeyNow) || '[]')
      const added = saved.find((item) => item.mc === 'MC-02')
      expect(added?.workingDays).toBe(2)
    })
  }, 20000)
})

describe('syncWorkOrdersToMonthlyPlan - PM Work Order Auto-Sync', () => {
  const inUseMachines = [
    { NewMC: 'DA-306M', Serial_OLD: '66936', Location: 'GK3', Type: 'D' },
    { NewMC: 'SC-368M', Serial_OLD: '62407', Location: 'GK1', Type: 'S' },
  ]

  const initialPlan = [
    {
      id: 'PMSCH-202610-01',
      mc: 'DA-306M',
      ki: '66936',
      plannedStartDate: '2026-10-01',
      plannedEndDate: '2026-10-03',
      status: 'SCHEDULED',
    },
    {
      id: 'PMSCH-202610-02',
      mc: 'SC-368M',
      ki: '62407',
      plannedStartDate: '2026-10-05',
      plannedEndDate: '2026-10-07',
      status: 'SCHEDULED',
    },
  ]

  it('updates in-plan machine with actual dates, tech, status and workOrderId from PM work order', () => {
    const mockWOs = [
      {
        Job_ID: 'WO-202610-001',
        JobType: 'PM',
        MC: 'DA-306M',
        KI: '66936',
        StartDate: '2026-10-01',
        EndDate: '2026-10-03',
        Technicians: 'ช่างหนึ่ง',
        Status: 'COMPLETED',
        Comment: 'ล้างเครื่องเรียบร้อย',
      },
    ]

    const synced = syncWorkOrdersToMonthlyPlan(initialPlan, mockWOs, inUseMachines, 2026, 10)
    expect(synced).toHaveLength(2)

    const da = synced[0]
    expect(da.mc).toBe('DA-306M')
    expect(da.status).toBe('COMPLETED')
    expect(da.actualStartDate).toBe('2026-10-01')
    expect(da.actualEndDate).toBe('2026-10-03')
    expect(da.actualTech).toBe('ช่างหนึ่ง')
    expect(da.workOrderId).toBe('WO-202610-001')
    expect(da.isOnTime).toBe(true)
  })

  it('appends unplanned PM work order for machine not in initial plan with isUnplanned: true', () => {
    const mockWOs = [
      {
        Job_ID: 'WO-202610-999',
        JobType: 'PM',
        MC: 'SB-363P',
        KI: 'A1100551',
        StartDate: '2026-10-15',
        EndDate: '2026-10-16',
        Technicians: 'ช่างดล',
        Status: 'IN_PROGRESS',
        Comment: 'ล้างด่วนนอกแผน',
      },
    ]

    const synced = syncWorkOrdersToMonthlyPlan(initialPlan, mockWOs, inUseMachines, 2026, 10)
    expect(synced).toHaveLength(3) // 2 planned + 1 unplanned

    const unplanned = synced[2]
    expect(unplanned.mc).toBe('SB-363P')
    expect(unplanned.isUnplanned).toBe(true)
    expect(unplanned.workOrderId).toBe('WO-202610-999')
    expect(unplanned.status).toBe('IN_PROGRESS')
    expect(unplanned.actualStartDate).toBe('2026-10-15')
  })

  it('maps OPEN work order to IN_PROGRESS status with actualStartDate starting on open date', () => {
    const mockWOs = [
      {
        Job_ID: 'WO-202610-OPEN-01',
        JobType: 'PM',
        MC: 'DA-306M',
        KI: '66936',
        StartDate: '2026-10-02',
        Technicians: 'ช่างทดสอบ',
        Status: 'OPEN',
        Comment: 'เปิดงานบำรุงรักษา',
      },
    ]

    const synced = syncWorkOrdersToMonthlyPlan(initialPlan, mockWOs, inUseMachines, 2026, 10)
    const item = synced.find(i => i.mc === 'DA-306M')
    expect(item).toBeDefined()
    expect(item.status).toBe('IN_PROGRESS')
    expect(item.actualStartDate).toBe('2026-10-02')
    expect(item.actualTech).toBe('ช่างทดสอบ')
    expect(item.workOrderId).toBe('WO-202610-OPEN-01')
  })

  it('ignores non-PM and out-of-month work orders', () => {
    const mockWOs = [
      { Job_ID: 'WO-REPAIR', JobType: 'REPAIR', MC: 'DA-306M', KI: '66936', StartDate: '2026-10-02', Status: 'OPEN' },
      { Job_ID: 'WO-SEPT', JobType: 'PM', MC: 'DA-306M', KI: '66936', StartDate: '2026-09-02', Status: 'COMPLETED' },
      null,
    ]

    const synced = syncWorkOrdersToMonthlyPlan(initialPlan, mockWOs, inUseMachines, 2026, 10)

    expect(synced).toHaveLength(2)
    expect(synced[0].workOrderId).toBeUndefined()
    expect(synced[0].status).toBe('SCHEDULED')
  })

  it('maps CANCELLED work order to CANCELLED status on the linked item', () => {
    const mockWOs = [
      {
        Job_ID: 'WO-202610-CANCEL-01',
        JobType: 'PM',
        MC: 'DA-306M',
        KI: '66936',
        StartDate: '2026-10-02',
        Status: 'CANCELLED',
      },
    ]

    const synced = syncWorkOrdersToMonthlyPlan(initialPlan, mockWOs, inUseMachines, 2026, 10)
    const item = synced.find(i => i.mc === 'DA-306M')

    expect(item).toBeDefined()
    expect(item.status).toBe('CANCELLED')
    expect(item.workOrderId).toBe('WO-202610-CANCEL-01')
  })

  it('updates completed PM work order to span full duration from StartDate to EndDate with COMPLETED status', () => {
    const mockWOs = [
      {
        Job_ID: 'WO-202610-COMP-02',
        JobType: 'PM',
        MC: 'SC-368M',
        KI: '62407',
        StartDate: '2026-10-05',
        EndDate: '2026-10-08',
        Technicians: 'ช่างสอง',
        Status: 'COMPLETED',
        Comment: 'บำรุงรักษาเสร็จสิ้นตามระยะ',
      },
    ]

    const synced = syncWorkOrdersToMonthlyPlan(initialPlan, mockWOs, inUseMachines, 2026, 10)
    const item = synced.find(i => i.mc === 'SC-368M')
    expect(item).toBeDefined()
    expect(item.status).toBe('COMPLETED')
    expect(item.actualStartDate).toBe('2026-10-05')
    expect(item.actualEndDate).toBe('2026-10-08')
    expect(item.actualTech).toBe('ช่างสอง')
    expect(item.workOrderId).toBe('WO-202610-COMP-02')
    // Planned end was 2026-10-07, actual was 2026-10-08 -> delayed
    expect(item.isOnTime).toBe(false)
  })

  it('syncPMWorkOrderToMonthlySchedule persists schedule and dispatches textileops_pm_schedule_updated event', async () => {
    localStorage.clear()
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent')

    const newPMWO = {
      Job_ID: 'WO-202610-REALTIME-01',
      JobType: 'PM',
      MC: 'DA-306M',
      KI: '66936',
      StartDate: '2026-10-04',
      Technicians: 'ช่างเรียลไทม์',
      Status: 'IN_PROGRESS',
    }

    // Seed initial schedule in localStorage
    localStorage.setItem('pm_monthly_schedule_2026-10', JSON.stringify(initialPlan))

    const updated = await syncPMWorkOrderToMonthlySchedule(newPMWO, inUseMachines)
    expect(updated).toBeDefined()
    expect(Array.isArray(updated)).toBe(true)

    const da = updated.find(i => i.mc === 'DA-306M')
    expect(da.status).toBe('IN_PROGRESS')
    expect(da.actualStartDate).toBe('2026-10-04')
    expect(da.actualTech).toBe('ช่างเรียลไทม์')

    // Verify localStorage updated
    const savedLocal = JSON.parse(localStorage.getItem('pm_monthly_schedule_2026-10') || '[]')
    expect(savedLocal.find(i => i.mc === 'DA-306M').status).toBe('IN_PROGRESS')

    // Verify CustomEvent was dispatched
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'textileops_pm_schedule_updated',
      })
    )

    dispatchSpy.mockRestore()
  })

  it('syncPMWorkOrderToMonthlySchedule returns null for missing or non-PM orders', async () => {
    expect(await syncPMWorkOrderToMonthlySchedule(null, [])).toBeNull()
    expect(await syncPMWorkOrderToMonthlySchedule({ Job_ID: 'X', JobType: 'REPAIR' }, [])).toBeNull()
    expect(await syncPMWorkOrderToMonthlySchedule({ Job_ID: 'X', JobType: 'PM', StartDate: 'bad-date' }, [])).toBeNull()
  })
})

describe('Dual Timeline View & 3-Mode Filter Controls', () => {
  const mockMachines = [
    { mc: 'DA-306M', ki: '66936', location: 'GK3', type: 'D' },
  ]

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('pm_monthly_schedule_filter_open', 'true')
    localStorage.setItem('pm_monthly_schedule_header_open', 'true')
    const now = new Date()
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const monthKey = `${y}-${m}`
    const mockScheduleWithActual = [
      {
        id: `PMSCH-${y}${m}-01`,
        mc: 'DA-306M',
        ki: '66936',
        plannedStartDate: `${y}-${m}-01`,
        plannedEndDate: `${y}-${m}-03`,
        actualStartDate: `${y}-${m}-01`,
        actualEndDate: `${y}-${m}-03`,
        actualTech: 'ช่างหนึ่ง',
        status: 'COMPLETED',
        workOrderId: `WO-${y}${m}-001`,
      },
    ]
    localStorage.setItem(`pm_monthly_schedule_${monthKey}`, JSON.stringify(mockScheduleWithActual))
  })

  it('renders Dual Timeline view with both Planned and Actual bars by default', async () => {
    render(<PMMonthlyScheduleView machinesList={mockMachines} />)

    // Check Dual View filter buttons
    expect(screen.getByRole('button', { name: /ดูคู่กัน/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /เฉพาะแผน/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /เฉพาะทำจริง/ })).toBeInTheDocument()

    // Both planned and actual bars are rendered
    await waitFor(() => {
      expect(screen.getByText(/แผน: DA-306M/)).toBeInTheDocument()
      expect(screen.getByText(/จริง: ช่างหนึ่ง/)).toBeInTheDocument()
    })
  })

  it('switches to planned-only and actual-only views when filter buttons clicked', async () => {
    render(<PMMonthlyScheduleView machinesList={mockMachines} />)

    const plannedOnlyBtn = screen.getByRole('button', { name: /เฉพาะแผน/ })
    const actualOnlyBtn = screen.getByRole('button', { name: /เฉพาะทำจริง/ })

    // Click Planned Only
    fireEvent.click(plannedOnlyBtn)
    await waitFor(() => {
      expect(screen.getByText(/แผน: DA-306M/)).toBeInTheDocument()
      expect(screen.queryByText(/จริง: ช่างหนึ่ง/)).not.toBeInTheDocument()
    })

    // Click Actual Only
    fireEvent.click(actualOnlyBtn)
    await waitFor(() => {
      expect(screen.queryByText(/แผน: DA-306M/)).not.toBeInTheDocument()
      expect(screen.getByText(/จริง: ช่างหนึ่ง/)).toBeInTheDocument()
    })
  })
})

describe('matchesLocation & Location Multi-Selection Logic', () => {
  it('returns true when selectedLocations is empty or includes ALL', () => {
    expect(matchesLocation('GK1', [])).toBe(true)
    expect(matchesLocation('GK1', ['ALL'])).toBe(true)
    expect(matchesLocation('GK3', ['ALL'])).toBe(true)
    expect(matchesLocation('', ['ALL'])).toBe(true)
  })

  it('correctly maps GMK1 <-> GK1, GMK3 <-> GK3, GMK4 <-> GK4', () => {
    expect(matchesLocation('GK1', ['GMK1'])).toBe(true)
    expect(matchesLocation('GK3', ['GMK3'])).toBe(true)
    expect(matchesLocation('GK4', ['GMK4'])).toBe(true)
    expect(matchesLocation('GMK1', ['GMK1'])).toBe(true)
    expect(matchesLocation('GK1', ['GMK3'])).toBe(false)
    expect(matchesLocation('GK3', ['GMK1'])).toBe(false)
  })

  it('supports multi-selection of locations (e.g. GMK1 and GMK3)', () => {
    const selected = ['GMK1', 'GMK3']
    expect(matchesLocation('GK1', selected)).toBe(true)
    expect(matchesLocation('GK3', selected)).toBe(true)
    expect(matchesLocation('GK4', selected)).toBe(false)
  })

  it('autoGenerateMonthlySchedule filters machines by selectedLocations', () => {
    const testMachines = [
      { mc: 'MC-GK1-A', location: 'GK1', ki: '111', type: 'S' },
      { mc: 'MC-GK1-B', location: 'GK1', ki: '222', type: 'S' },
      { mc: 'MC-GK3-A', location: 'GK3', ki: '333', type: 'D' },
      { mc: 'MC-GK4-A', location: 'GK4', ki: '444', type: 'D' },
    ]

    // Only GMK1
    const gmk1Sched = autoGenerateMonthlySchedule(2026, 10, testMachines, ['GMK1'])
    expect(gmk1Sched.every(item => item.location === 'GK1')).toBe(true)
    expect(gmk1Sched.some(item => item.mc === 'MC-GK1-A')).toBe(true)
    expect(gmk1Sched.some(item => item.mc === 'MC-GK3-A')).toBe(false)

    // GMK1 + GMK3
    const multiSched = autoGenerateMonthlySchedule(2026, 10, testMachines, ['GMK1', 'GMK3'])
    expect(multiSched.every(item => item.location === 'GK1' || item.location === 'GK3')).toBe(true)
    expect(multiSched.some(item => item.mc === 'MC-GK4-A')).toBe(false)
  })
})

describe('Location Toolbar Filter & Modal UI Interaction', () => {
  const multiLocMachines = [
    { mc: 'DA-306M', ki: '66936', location: 'GK3', type: 'D' },
    { mc: 'SC-368M', ki: '62407', location: 'GK1', type: 'S' },
    { mc: 'KB-400M', ki: '99999', location: 'GK4', type: 'S' },
  ]

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('pm_monthly_schedule_filter_open', 'true')
    localStorage.setItem('pm_monthly_schedule_header_open', 'true')
    const now = new Date()
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const monthKey = `${y}-${m}`
    const schedule = [
      {
        id: 'PMSCH-01',
        mc: 'DA-306M',
        location: 'GK3',
        plannedStartDate: `${y}-${m}-01`,
        plannedEndDate: `${y}-${m}-03`,
        status: 'SCHEDULED',
      },
      {
        id: 'PMSCH-02',
        mc: 'SC-368M',
        location: 'GK1',
        plannedStartDate: `${y}-${m}-05`,
        plannedEndDate: `${y}-${m}-07`,
        status: 'SCHEDULED',
      },
    ]
    localStorage.setItem(`pm_monthly_schedule_${monthKey}`, JSON.stringify(schedule))
  })

  it('renders location filter chips on toolbar and filters items when clicked', async () => {
    render(<PMMonthlyScheduleView machinesList={multiLocMachines} />)

    // Check location chips
    expect(screen.getByRole('button', { name: /^ทั้งหมด$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /GMK1/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /GMK3/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /GMK4/ })).toBeInTheDocument()

    // Initially both GMK3 (DA-306M) and GMK1 (SC-368M) are shown
    await waitFor(() => {
      expect(screen.getAllByText(/DA-306M/).length).toBeGreaterThan(0)
      expect(screen.getAllByText(/SC-368M/).length).toBeGreaterThan(0)
    })

    // Filter by GMK1
    const gmk1Chip = screen.getByRole('button', { name: /GMK1/ })
    fireEvent.click(gmk1Chip)

    await waitFor(() => {
      expect(screen.getAllByText(/SC-368M/).length).toBeGreaterThan(0)
      expect(screen.queryAllByText(/DA-306M/).length).toBe(0)
    })

    // Click 'ทั้งหมด' to reset
    const allChip = screen.getByRole('button', { name: /^ทั้งหมด$/ })
    fireEvent.click(allChip)

    await waitFor(() => {
      expect(screen.getAllByText(/DA-306M/).length).toBeGreaterThan(0)
      expect(screen.getAllByText(/SC-368M/).length).toBeGreaterThan(0)
    })
  })

  it('opens Location Selection Modal with machine counts when auto-generate button is clicked', async () => {
    render(<PMMonthlyScheduleView machinesList={multiLocMachines} />)

    const autoGenBtn = screen.getByRole('button', { name: /สร้างแผนอัตโนมัติ/ })
    fireEvent.click(autoGenBtn)

    // Modal title
    expect(screen.getByText('จัดทำแผน PM รายเดือนอัตโนมัติ (3 วัน/เครื่อง)')).toBeInTheDocument()
    expect(screen.getByText(/เลือกสถานที่ \/ โรงงาน/)).toBeInTheDocument()

    // Confirm button shows total machines
    const confirmBtn = screen.getByRole('button', { name: /ยืนยันสร้างแผนงาน/ })
    expect(confirmBtn).toBeInTheDocument()
  })
})

describe('Countdown Priority & Most Overdue First Scheduling Logic', () => {
  it('getPMCountdown calculates overdue, today, and future working days accurately', () => {
    // Empty or invalid date
    expect(getPMCountdown(null)).toEqual({ days: null, label: '—', color: 'gray' })
    expect(getPMCountdown('')).toEqual({ days: null, label: '—', color: 'gray' })

    // Date in the past (overdue): e.g. 100 days ago
    const pastDate = new Date()
    pastDate.setDate(pastDate.getDate() - 150)
    const overdueRes = getPMCountdown(pastDate.toISOString().slice(0, 10))
    expect(overdueRes.color).toBe('red')
    expect(overdueRes.days).toBeLessThan(0)
    expect(overdueRes.label).toMatch(/^เกิน \d+ วัน$/)

    // Date today (local calendar day — toISOString is UTC and flakes near midnight +07:00)
    const now = new Date()
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const todayRes = getPMCountdown(todayStr)
    expect(todayRes.color).toBe('yellow')
    expect(todayRes.days).toBe(0)
    expect(todayRes.label).toBe('ครบกำหนดวันนี้')

    // Date in the future (remaining)
    const futureDate = new Date()
    futureDate.setDate(futureDate.getDate() + 30)
    const futureRes = getPMCountdown(futureDate.toISOString().slice(0, 10))
    expect(futureRes.color).toBe('green')
    expect(futureRes.days).toBeGreaterThan(0)
    expect(futureRes.label).toMatch(/^เหลือ \d+ วัน$/)
  })

  it('sortMachinesByCountdownPriority places most overdue machines first (-100 > -98 > 0 > +5 > null)', () => {
    const rawList = [
      { mc: 'MC-FUTURE', countdownDays: 10, countdownLabel: 'เหลือ 10 วัน' },
      { mc: 'MC-NO-DATE', countdownDays: null, countdownLabel: '—' },
      { mc: 'MC-OVERDUE-98', countdownDays: -98, countdownLabel: 'เกิน 98 วัน' },
      { mc: 'MC-TODAY', countdownDays: 0, countdownLabel: 'ครบกำหนดวันนี้' },
      { mc: 'MC-OVERDUE-100', countdownDays: -100, countdownLabel: 'เกิน 100 วัน' },
    ]

    const sorted = sortMachinesByCountdownPriority(rawList)
    const names = sorted.map(m => m.mc)

    expect(names).toEqual([
      'MC-OVERDUE-100',
      'MC-OVERDUE-98',
      'MC-TODAY',
      'MC-FUTURE',
      'MC-NO-DATE',
    ])
  })

  it('augmentMachineWithPMPlan matches machine by KI or MC and attaches countdown info', () => {
    const pmPlans = [
      { Machine_KI: 'KI-66936', Machine_MC: 'DA-306M', Next_PM_Date: '2026-06-15', Last_PM_Date: '2026-05-15' },
    ]

    const machine = { mc: 'DA-306M', ki: 'KI-66936', location: 'GK3', type: 'D' }
    const augmented = augmentMachineWithPMPlan(machine, pmPlans)

    expect(augmented.nextPmDate).toBe('2026-06-15')
    expect(augmented.lastPmDate).toBe('2026-05-15')
    expect(augmented.countdownDays).toBeLessThan(0)
    expect(augmented.countdownLabel).toMatch(/^เกิน \d+ วัน$/)
    expect(augmented.countdownColor).toBe('red')
  })

  it('augmentMachineWithPMPlan passes null through and matches by MC alone', () => {
    expect(augmentMachineWithPMPlan(null, [])).toBeNull()

    const pmPlans = [
      { Machine_MC: 'DA-306M', Next_PM_Date: '2026-06-15', Last_PM_Date: '2026-05-15' },
    ]
    const augmented = augmentMachineWithPMPlan({ mc: 'DA-306M', ki: '', location: 'GK3' }, pmPlans)

    expect(augmented.nextPmDate).toBe('2026-06-15')
    expect(augmented.lastPmDate).toBe('2026-05-15')
  })

  it('autoGenerateMonthlySchedule places the most overdue machine in the very first block', () => {
    const machines = [
      { mc: 'MC-NORMAL', ki: '001', location: 'GK1', countdownDays: 5, countdownLabel: 'เหลือ 5 วัน' },
      { mc: 'MC-OVERDUE-100', ki: '002', location: 'GK3', countdownDays: -100, countdownLabel: 'เกิน 100 วัน' },
      { mc: 'MC-OVERDUE-98', ki: '003', location: 'GK1', countdownDays: -98, countdownLabel: 'เกิน 98 วัน' },
    ]

    const sched = autoGenerateMonthlySchedule(2026, 10, machines, ['ALL'])
    expect(sched.length).toBeGreaterThanOrEqual(3)

    // Block 1 (Day 1-3) MUST have the most overdue machine (MC-OVERDUE-100)
    expect(sched[0].mc).toBe('MC-OVERDUE-100')
    expect(sched[0].plannedStartDate).toBe('2026-10-01')
    expect(sched[0].plannedEndDate).toBe('2026-10-03')
    expect(sched[0].countdownLabel).toBe('เกิน 100 วัน')

    // Block 2 (Day 5-7, skipping Sunday Oct 4) MUST have the second most overdue machine (MC-OVERDUE-98)
    expect(sched[1].mc).toBe('MC-OVERDUE-98')
    expect(sched[1].plannedStartDate).toBe('2026-10-05')
    expect(sched[1].plannedEndDate).toBe('2026-10-07')
    expect(sched[1].countdownLabel).toBe('เกิน 98 วัน')

    // Block 3 MUST have MC-NORMAL
    expect(sched[2].mc).toBe('MC-NORMAL')
  })

  it('autoGenerateMonthlySchedule falls back to MC-XX codes when no machines exist', () => {
    localStorage.clear()

    const sched = autoGenerateMonthlySchedule(2026, 10, [], ['ALL'], [], 3)

    expect(sched.length).toBeGreaterThan(0)
    expect(sched[0].mc).toBe('MC-01')
    expect(sched[0].status).toBe('SCHEDULED')
  })
})

describe('Configurable Days Per Machine (1, 2, 3, 4, 5 days/machine)', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('pm_monthly_schedule_filter_open', 'true')
    localStorage.setItem('pm_monthly_schedule_header_open', 'true')
    vi.clearAllMocks()
  })

  it('buildDayBlocks chunks working days into specified days per machine and skips Sundays', () => {
    const octWorkingDays = getMonthlyWorkingDays(2026, 10) // 27 working days in Oct 2026

    // 1 Day per machine -> 27 blocks of 1 day each
    const blocks1 = buildDayBlocks(octWorkingDays, 1)
    expect(blocks1).toHaveLength(27)
    expect(blocks1[0].startDate).toBe('2026-10-01')
    expect(blocks1[0].endDate).toBe('2026-10-01')
    expect(blocks1[0].workingDaysCount).toBe(1)

    // 2 Days per machine -> 14 blocks (13 blocks of 2 days + 1 block of 1 day = 27 days)
    const blocks2 = buildDayBlocks(octWorkingDays, 2)
    expect(blocks2).toHaveLength(14)
    // Block 1: Oct 1-2
    expect(blocks2[0].startDate).toBe('2026-10-01')
    expect(blocks2[0].endDate).toBe('2026-10-02')
    expect(blocks2[0].workingDaysCount).toBe(2)
    // Block 2: Oct 3 and Oct 5 (skipping Sunday Oct 4)
    expect(blocks2[1].startDate).toBe('2026-10-03')
    expect(blocks2[1].endDate).toBe('2026-10-05')
    expect(blocks2[1].workingDaysCount).toBe(2)

    // 3 Days per machine -> matches buildThreeDayBlocks exactly
    const blocks3 = buildDayBlocks(octWorkingDays, 3)
    const blocks3Legacy = buildThreeDayBlocks(octWorkingDays)
    expect(blocks3).toEqual(blocks3Legacy)
    expect(blocks3).toHaveLength(9)

    // 4 Days per machine -> 7 blocks (6 blocks of 4 days + 1 block of 3 days = 27 days)
    const blocks4 = buildDayBlocks(octWorkingDays, 4)
    expect(blocks4).toHaveLength(7)
  })

  it('autoGenerateMonthlySchedule respects custom daysPerMachine parameter', () => {
    const machines = [
      { mc: 'MC-OVERDUE-100', countdownDays: -100, countdownLabel: 'เกิน 100 วัน' },
      { mc: 'MC-OVERDUE-50', countdownDays: -50, countdownLabel: 'เกิน 50 วัน' },
    ]

    // Generate with 2 days per machine
    const sched2Days = autoGenerateMonthlySchedule(2026, 10, machines, ['ALL'], [], 2)
    expect(sched2Days).toHaveLength(14)
    expect(sched2Days[0].workingDays).toBe(2)
    expect(sched2Days[0].plannedStartDate).toBe('2026-10-01')
    expect(sched2Days[0].plannedEndDate).toBe('2026-10-02')

    // Generate with default (3 days per machine)
    const schedDefault = autoGenerateMonthlySchedule(2026, 10, machines, ['ALL'])
    expect(schedDefault).toHaveLength(9)
    expect(schedDefault[0].workingDays).toBe(3)
    expect(schedDefault[0].plannedStartDate).toBe('2026-10-01')
    expect(schedDefault[0].plannedEndDate).toBe('2026-10-03')
  })

  it('Modal renders Days Per Machine selector chips and calculates blocks dynamically', async () => {
    const mockMachines = [
      { mc: 'DA-306M', ki: '66936', location: 'GK3', type: 'D' },
    ]

    render(<PMMonthlyScheduleView machinesList={mockMachines} />)

    // Click Auto-Generate to open modal
    const autoGenBtn = screen.getByRole('button', { name: /สร้างแผนอัตโนมัติ/ })
    fireEvent.click(autoGenBtn)

    // Check Days Per Machine options
    expect(screen.getByText('กำหนดจำนวนวันทำการต่อเครื่อง:')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^1 วัน/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^2 วัน/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^3 วัน/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^4 วัน/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^5 วัน/ })).toBeInTheDocument()

    // Click 2 วัน button
    const twoDaysBtn = screen.getByRole('button', { name: /^2 วัน$/ })
    fireEvent.click(twoDaysBtn)

    // Verify dynamic block calculation in summary box (matches buildDayBlocks:
    // a partial trailing block still counts as a block).
    const now = new Date()
    const workingDays = getMonthlyWorkingDays(now.getFullYear(), now.getMonth() + 1)
    const expectedBlocks = Math.ceil(workingDays.length / 2)
    expect(screen.getByText(new RegExp(`${expectedBlocks} บล็อก`))).toBeInTheDocument()

    // Confirm button
    const confirmBtn = screen.getByRole('button', { name: /ยืนยันสร้างแผนงาน/ })
    expect(confirmBtn).toBeInTheDocument()
    fireEvent.click(confirmBtn)
  })
})

describe('Save Plan, Delete Month Plan, and Item Actions (Edit/Delete)', () => {
  const testMachines = [
    { mc: 'DA-306M', ki: '66936', location: 'GK3', type: 'D' },
    { mc: 'SC-368M', ki: '62407', location: 'GK1', type: 'S' },
  ]

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('pm_monthly_schedule_filter_open', 'true')
    localStorage.setItem('pm_monthly_schedule_header_open', 'true')
    const now = new Date()
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const monthKey = `${y}-${m}`
    const schedule = [
      {
        id: 'PMSCH-01',
        mc: 'DA-306M',
        location: 'GK3',
        plannedStartDate: `${y}-${m}-01`,
        plannedEndDate: `${y}-${m}-03`,
        status: 'SCHEDULED',
      },
    ]
    localStorage.setItem(`pm_monthly_schedule_${monthKey}`, JSON.stringify(schedule))
  })

  it('renders Explicit Save Plan button and Delete Month Plan button when items exist', async () => {
    render(<PMMonthlyScheduleView machinesList={testMachines} />)

    // Save Plan button
    const saveBtn = screen.getByRole('button', { name: /บันทึกแผน/ })
    expect(saveBtn).toBeInTheDocument()

    // Delete Month Plan button
    const deleteMonthBtn = screen.getByRole('button', { name: /ลบแผนเดือนนี้/ })
    expect(deleteMonthBtn).toBeInTheDocument()

    // Clicking Save Plan triggers save
    fireEvent.click(saveBtn)
  })

  it('opens Delete Month Plan confirmation modal and clears schedule on confirm', async () => {
    render(<PMMonthlyScheduleView machinesList={testMachines} />)

    const deleteMonthBtn = screen.getByRole('button', { name: /ลบแผนเดือนนี้/ })
    fireEvent.click(deleteMonthBtn)

    // Modal title & content
    expect(screen.getByText(/ยืนยันลบแผนงานประจำเดือน/)).toBeInTheDocument()
    expect(screen.getByText(/คุณแน่ใจหรือไม่ที่จะลบแผนงานทั้งหมด/)).toBeInTheDocument()

    // Confirm delete button inside modal
    const confirmDelBtn = screen.getByRole('button', { name: /ยืนยันลบแผนงาน/ })
    expect(confirmDelBtn).toBeInTheDocument()
    fireEvent.click(confirmDelBtn)

    // Schedule is now cleared (0 items)
    await waitFor(() => {
      expect(screen.getByText(/ยังไม่มีรายการแผน PM สำหรับเดือน/)).toBeInTheDocument()
    })
  })

  it('renders Edit and Delete action buttons on Timeline Gantt rows', async () => {
    render(<PMMonthlyScheduleView machinesList={testMachines} />)

    // In timeline view, check for edit and delete buttons
    const editBtn = screen.getByTitle(/แก้ไขแผน: DA-306M/)
    expect(editBtn).toBeInTheDocument()

    const deleteBtn = screen.getByTitle(/ลบ DA-306M ออกจากแผน/)
    expect(deleteBtn).toBeInTheDocument()

    // Clicking edit button opens AddEdit modal
    fireEvent.click(editBtn)
    expect(screen.getByText(/แก้ไขแผน: DA-306M/)).toBeInTheDocument()
  })

  it('renders planned and actual timeline bars for scheduled items', async () => {
    render(<PMMonthlyScheduleView machinesList={testMachines} />)

    expect(screen.getByText('แผน: DA-306M')).toBeInTheDocument()
    expect(screen.getAllByText(/จริง:/).length).toBeGreaterThan(0)
  })

  it('renders the monthly header with auto-generate action', async () => {
    render(<PMMonthlyScheduleView machinesList={testMachines} />)

    expect(screen.getByText('จัดทำแผน PM รายเดือน')).toBeInTheDocument()
    expect(screen.getByTitle(/สร้างตารางแผน PM/)).toBeInTheDocument()
  })

  it('opens the update-actual modal from the planned bar', async () => {
    render(<PMMonthlyScheduleView machinesList={testMachines} />)

    fireEvent.click(screen.getByText('แผน: DA-306M'))

    expect(screen.getByText('บันทึกผลงานจริง')).toBeInTheDocument()
  })

  it('switches to the annual summary hub', async () => {
    render(<PMMonthlyScheduleView machinesList={testMachines} />)

    fireEvent.click(screen.getByText('สรุปภาพรวมทั้งปี (12 เดือน)'))

    expect(screen.getByText(/แผน PM รวมทั้งปี/)).toBeInTheDocument()
  })

  it('renders status and location filter chips', async () => {
    render(<PMMonthlyScheduleView machinesList={testMachines} />)

    expect(screen.getByText(/ทั้งหมด \(/)).toBeInTheDocument()
    expect(screen.getByText('โรงงาน:')).toBeInTheDocument()
  })

  it('renders machine code (MC) and countdown badge, but hides serial (KI) and location text from inline view while keeping them in tooltip', () => {
    const customMachines = [
      { mc: 'DA-306M', ki: '66936', location: 'GK3', type: 'D', countdownDays: -83, countdownLabel: 'เกิน 83 วัน', countdownColor: 'red' }
    ]
    const now = new Date()
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const currentMonthKey = `pm_monthly_schedule_${y}-${m}`
    localStorage.setItem(currentMonthKey, JSON.stringify([
      {
        id: 'pm-da306m',
        mc: 'DA-306M',
        ki: '66936',
        location: 'GK3',
        type: 'D',
        plannedStartDate: `${y}-${m}-01`,
        plannedEndDate: `${y}-${m}-03`,
        startDay: 1,
        endDay: 3,
        workingDays: 3,
        status: 'PENDING',
        countdownDays: -83,
        countdownLabel: 'เกิน 83 วัน',
        countdownColor: 'red',
        isUnplanned: true
      }
    ]))

    render(<PMMonthlyScheduleView machinesList={customMachines} />)

    // Machine code and countdown are visible
    expect(screen.getByText('DA-306M')).toBeInTheDocument()
    expect(screen.getByText('เกิน 83 วัน')).toBeInTheDocument()
    expect(screen.getByText('นอกแผน')).toBeInTheDocument()

    // Serial (66936) and Location (· GK3) are NOT rendered as inline text
    expect(screen.queryByText('(66936)')).not.toBeInTheDocument()
    expect(screen.queryByText('· GK3')).not.toBeInTheDocument()

    // But they are preserved in the title attribute for hover discovery
    const cellWithTitle = screen.getByTitle(/DA-306M \(66936\) \| โรงงาน: GK3/)
    expect(cellWithTitle).toBeInTheDocument()
  })
})

describe('PM Work Order Deletion Sync (removePMWorkOrderFromMonthlyPlan & removePMWorkOrderFromMonthlySchedule)', () => {
  const mockMachines = [
    { NewMC: 'DA-306M', Serial_OLD: '66936', Location: 'GK3', Type: 'D' },
    { NewMC: 'DP-341M', Serial_OLD: '74753', Location: 'GK4', Type: 'D' }
  ]

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('pm_monthly_schedule_filter_open', 'true')
    localStorage.setItem('pm_monthly_schedule_header_open', 'true')
    vi.clearAllMocks()
  })

  it('completely removes unplanned item (isUnplanned: true) from monthly schedule when its PM work order is deleted', () => {
    const monthlyItems = [
      {
        id: 'PMSCH-202611-01',
        mc: 'DP-341M',
        ki: '74753',
        status: 'SCHEDULED',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        isUnplanned: false,
      },
      {
        id: 'PMSCH-202611-UNPLANNED-JOB-DEL-001',
        mc: 'DA-306M',
        ki: '66936',
        workOrderId: 'JOB-DEL-001',
        status: 'IN_PROGRESS',
        actualStartDate: '2026-11-02',
        actualEndDate: '2026-11-02',
        isUnplanned: true,
      }
    ]

    const deletedWO = {
      Job_ID: 'JOB-DEL-001',
      JobType: 'PM',
      MC: 'DA-306M',
      KI: '66936',
      StartDate: '2026-11-02',
    }

    const result = removePMWorkOrderFromMonthlyPlan(monthlyItems, deletedWO, [], mockMachines, 2026, 11)

    // The unplanned item is completely removed!
    expect(result).toHaveLength(1)
    expect(result[0].mc).toBe('DP-341M')
    expect(result.some(item => item.mc === 'DA-306M')).toBe(false)
  })

  it('resets in-plan machine actual execution progress back to SCHEDULED when its PM work order is deleted', () => {
    const monthlyItems = [
      {
        id: 'PMSCH-202611-01',
        mc: 'DP-341M',
        ki: '74753',
        status: 'COMPLETED',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        actualStartDate: '2026-11-02',
        actualEndDate: '2026-11-03',
        actualTech: 'Somchai',
        workOrderId: 'JOB-DEL-002',
        isUnplanned: false,
      }
    ]

    const deletedWO = {
      Job_ID: 'JOB-DEL-002',
      JobType: 'PM',
      MC: 'DP-341M',
      KI: '74753',
      StartDate: '2026-11-02',
      EndDate: '2026-11-03',
      Status: 'COMPLETED',
    }

    const result = removePMWorkOrderFromMonthlyPlan(monthlyItems, deletedWO, [], mockMachines, 2026, 11)

    // The in-plan item is retained, but its actual execution progress is reset!
    expect(result).toHaveLength(1)
    expect(result[0].mc).toBe('DP-341M')
    expect(result[0].status).toBe('SCHEDULED')
    expect(result[0].actualStartDate).toBeNull()
    expect(result[0].actualEndDate).toBeNull()
    expect(result[0].actualTech).toBe('')
    expect(result[0].workOrderId).toBeNull()
    expect(result[0].isOnTime).toBeNull()
  })

  it('re-links to an alternative active PM work order if one exists for the same machine', () => {
    const monthlyItems = [
      {
        id: 'PMSCH-202611-01',
        mc: 'DP-341M',
        ki: '74753',
        status: 'COMPLETED',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        workOrderId: 'JOB-DEL-OLD',
        isUnplanned: false,
      }
    ]

    const deletedWO = {
      Job_ID: 'JOB-DEL-OLD',
      JobType: 'PM',
      MC: 'DP-341M',
      KI: '74753',
      StartDate: '2026-11-02',
    }

    const remainingWos = [
      {
        Job_ID: 'JOB-REMAIN-001',
        JobType: 'PM',
        MC: 'DP-341M',
        KI: '74753',
        StartDate: '2026-11-05',
        EndDate: '2026-11-06',
        Status: 'COMPLETED',
        Technicians: 'Wichai',
      }
    ]

    const result = removePMWorkOrderFromMonthlyPlan(monthlyItems, deletedWO, remainingWos, mockMachines, 2026, 11)

    expect(result).toHaveLength(1)
    expect(result[0].workOrderId).toBe('JOB-REMAIN-001')
    expect(result[0].status).toBe('COMPLETED')
    expect(result[0].actualStartDate).toBe('2026-11-05')
    expect(result[0].actualEndDate).toBe('2026-11-06')
    expect(result[0].actualTech).toBe('Wichai')
  })

  it('returns the same array when deleted work order is missing', () => {
    const monthlyItems = [{ id: 'A', mc: 'MC-1' }]

    expect(removePMWorkOrderFromMonthlyPlan(monthlyItems, null, [], [], 2026, 11)).toBe(monthlyItems)
    expect(removePMWorkOrderFromMonthlyPlan(monthlyItems, undefined, [], [], 2026, 11)).toBe(monthlyItems)
  })

  it('re-links unplanned item with PM fallback note when alternative has no comment', () => {
    const monthlyItems = [
      {
        id: 'PMSCH-202611-UNPLANNED-JOB-DEL-009',
        mc: 'DA-306M',
        ki: '66936',
        workOrderId: 'JOB-DEL-009',
        status: 'IN_PROGRESS',
        isUnplanned: true,
      },
    ]
    const deletedWO = { Job_ID: 'JOB-DEL-009', JobType: 'PM', MC: 'DA-306M', KI: '66936' }
    const remainingWos = [
      { Job_ID: 'JOB-REMAIN-009', JobType: 'PM', MC: 'DA-306M', KI: '66936', StartDate: '2026-11-07', Status: 'SCHEDULED' },
    ]

    const result = removePMWorkOrderFromMonthlyPlan(monthlyItems, deletedWO, remainingWos, mockMachines, 2026, 11)

    expect(result).toHaveLength(1)
    expect(result[0].workOrderId).toBe('JOB-REMAIN-009')
    expect(result[0].status).toBe('SCHEDULED')
    expect(result[0].notes).toBe('ใบสั่งงาน PM นอกแผน')
    expect(result[0].updatedAt).toBeDefined()
  })

  it('removePMWorkOrderFromMonthlySchedule removes item from localStorage and dispatches CustomEvent', async () => {
    const now = new Date()
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const key = `pm_monthly_schedule_${y}-${m}`

    const testSchedule = [
      {
        id: `PMSCH-${y}${m}-UNPLANNED-JOB-ASYNC-01`,
        mc: 'DA-306M',
        ki: '66936',
        workOrderId: 'JOB-ASYNC-01',
        status: 'IN_PROGRESS',
        isUnplanned: true,
      }
    ]
    localStorage.setItem(key, JSON.stringify(testSchedule))

    const eventSpy = vi.fn()
    window.addEventListener('textileops_pm_schedule_updated', eventSpy)

    const woToDelete = {
      Job_ID: 'JOB-ASYNC-01',
      JobType: 'PM',
      MC: 'DA-306M',
      KI: '66936',
      StartDate: `${y}-${m}-05`,
    }

    const updated = await removePMWorkOrderFromMonthlySchedule(woToDelete, mockMachines)

    expect(updated).toHaveLength(0)
    const stored = JSON.parse(localStorage.getItem(key))
    expect(stored).toHaveLength(0)

    expect(eventSpy).toHaveBeenCalledTimes(1)
    expect(eventSpy.mock.calls[0][0].detail.key).toBe(key)

    window.removeEventListener('textileops_pm_schedule_updated', eventSpy)
  })

  it('removePMWorkOrderFromMonthlySchedule returns null for missing or non-PM orders', async () => {
    expect(await removePMWorkOrderFromMonthlySchedule(null, [])).toBeNull()
    expect(await removePMWorkOrderFromMonthlySchedule({ Job_ID: 'X', JobType: 'REPAIR' }, [])).toBeNull()
  })

  it('removes unplanned item when deleted work order has matching ID or machine', () => {
    const monthlyItems = [
      {
        id: 'PMSCH-202611-01',
        mc: 'DP-341M',
        ki: '74753',
        status: 'SCHEDULED',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        isUnplanned: false,
      },
      {
        id: 'PMSCH-202611-UNPLANNED-JOB-ORPHAN',
        mc: 'DA-306M',
        ki: '66936',
        workOrderId: 'JOB-ORPHAN',
        status: 'IN_PROGRESS',
        isUnplanned: true,
      }
    ]

    const deletedWO = {
      Job_ID: 'JOB-ORPHAN',
      JobType: 'PM',
      MC: 'DA-306M',
      KI: '66936',
      StartDate: '2026-11-02',
    }

    const result = removePMWorkOrderFromMonthlyPlan(monthlyItems, deletedWO, [], mockMachines, 2026, 11)

    // Orphaned unplanned item is cleanly removed!
    expect(result).toHaveLength(1)
    expect(result[0].mc).toBe('DP-341M')
  })

  it('renders View, Print, and Download PDF buttons on toolbar and opens print modal when clicked', async () => {
    render(<PMMonthlyScheduleView machinesList={mockMachines} />)

    // Check buttons are present on toolbar
    const viewBtn = screen.getByRole('button', { name: /ดูแผน/ })
    const printBtn = screen.getByRole('button', { name: /^พิมพ์$/ })
    const downloadBtn = screen.getByRole('button', { name: /ดาวน์โหลด PDF/ })

    expect(viewBtn).toBeInTheDocument()
    expect(printBtn).toBeInTheDocument()
    expect(downloadBtn).toBeInTheDocument()

    // Clicking "ดูแผน" opens PMMonthlyPrintModal
    fireEvent.click(viewBtn)

    expect(screen.getByText(/พรีวิวแผนงานบำรุงรักษาเชิงป้องกันประจำเดือน/)).toBeInTheDocument()
    expect(screen.getByText(/บริษัท เจมม่านิต จำกัด/)).toBeInTheDocument()
  })

  it('renders Unified Collapsible Filter Box and toggles accordion', async () => {
    localStorage.clear()
    render(<PMMonthlyScheduleView machinesList={mockMachines} />)

    const filterBox = screen.getByTestId('pm-monthly-unified-filter-box')
    expect(filterBox).toBeInTheDocument()
    expect(screen.getByText('ค้นหา & ตัวกรอง')).toBeInTheDocument()
    expect(screen.queryByTestId('pm-monthly-filter-box-content')).not.toBeInTheDocument()

    // Clicking header toggles accordion
    const toggleBtn = screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ })
    fireEvent.click(toggleBtn)

    expect(screen.getByTestId('pm-monthly-filter-box-content')).toBeInTheDocument()

    // Clicking again collapses it
    fireEvent.click(toggleBtn)
    expect(screen.queryByTestId('pm-monthly-filter-box-content')).not.toBeInTheDocument()
  })
})

describe('PM monthly schedule save failure — honest failure (versioned UI save)', () => {
  const testMachines = [
    { mc: 'DA-306M', ki: '66936', location: 'GK3', type: 'D' },
    { mc: 'SC-368M', ki: '62407', location: 'GK1', type: 'S' },
  ]

  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const monthConfigKey = `pm_monthly_schedule_${year}-${month}`
  const existingSchedule = [
    {
      id: 'PMSCH-01',
      mc: 'DA-306M',
      location: 'GK3',
      plannedStartDate: `${year}-${month}-01`,
      plannedEndDate: `${year}-${month}-03`,
      status: 'SCHEDULED',
    },
  ]

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('pm_monthly_schedule_filter_open', 'true')
    localStorage.setItem('pm_monthly_schedule_header_open', 'true')
    vi.clearAllMocks()
    window.confirm = vi.fn().mockReturnValue(true)
  })

  afterEach(() => {
    // Restore the module-mock defaults so the rejected implementations cannot
    // leak into the other describes in this file.
    AppConfigAPI.list.mockReset().mockResolvedValue([])
    AppConfigAPI.create.mockReset().mockResolvedValue({ ok: true })
    AppConfigAPI.update.mockReset().mockResolvedValue({ ok: true })
    AppConfigAPI.updateCas.mockReset().mockResolvedValue({ ok: true })
  })

  it('shows no success toast when the schedule save is rejected', async () => {
    localStorage.setItem(monthConfigKey, JSON.stringify(existingSchedule))
    AppConfigAPI.list.mockResolvedValue([
      { id: 'cfg-1', key: monthConfigKey, value: JSON.stringify(existingSchedule), updated_at: 'U1' },
    ])
    AppConfigAPI.updateCas.mockRejectedValue(new Error('network down'))
    AppConfigAPI.create.mockRejectedValue(new Error('network down'))

    render(<PMMonthlyScheduleView machinesList={testMachines} />)

    fireEvent.click(await screen.findByRole('button', { name: /เพิ่มเครื่องในแผน/ }))
    const mcInput = await screen.findByPlaceholderText('เช่น MC-01')
    fireEvent.change(mcInput, { target: { value: 'SC-368M' } })
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/ }))

    await waitFor(() => {
      expect(toastSpies.error).toHaveBeenCalledWith('บันทึกไม่สำเร็จ', expect.any(String))
    })
    expect(toastSpies.success).not.toHaveBeenCalled()
    expect(screen.queryByText(/บันทึก.*สำเร็จ|เพิ่ม.*สำเร็จ/)).not.toBeInTheDocument()

    const saved = JSON.parse(localStorage.getItem(monthConfigKey) || '[]')
    expect(saved.map((item) => item.mc)).toEqual(['DA-306M'])
  })
})

describe('PM monthly load failure and missing-row save guards (A-11, A-17)', () => {
  const testMachines = [{ mc: 'DA-306M', ki: '66936', location: 'GK3', type: 'D' }]
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const monthConfigKey = `pm_monthly_schedule_${year}-${month}`
  const item = {
    id: 'PMSCH-A17',
    mc: 'DA-306M',
    ki: '66936',
    location: 'GK3',
    plannedStartDate: `${year}-${month}-01`,
    plannedEndDate: `${year}-${month}-03`,
    status: 'SCHEDULED',
  }

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('pm_monthly_schedule_filter_open', 'true')
    localStorage.setItem('pm_monthly_schedule_header_open', 'true')
    vi.clearAllMocks()
    window.confirm = vi.fn().mockReturnValue(true)
  })

  afterEach(() => {
    AppConfigAPI.list.mockReset().mockResolvedValue([])
    AppConfigAPI.create.mockReset().mockResolvedValue({ ok: true })
    AppConfigAPI.update.mockReset().mockResolvedValue({ ok: true })
    AppConfigAPI.updateCas.mockReset().mockResolvedValue({ ok: true })
    WorkOrderAPI.list.mockReset().mockResolvedValue([])
    localStorage.clear()
  })

  it('A-11: surfaces a load error instead of rendering an empty schedule when loading fails', async () => {
    AppConfigAPI.list.mockRejectedValue(new Error('network down'))

    render(<PMMonthlyScheduleView machinesList={testMachines} />)

    expect(await screen.findByText(/โหลดแผน PM ไม่สำเร็จ/)).toBeInTheDocument()
    expect(toastSpies.error).toHaveBeenCalledWith('โหลดแผน PM ไม่สำเร็จ', expect.any(String))
    expect(screen.queryByText(/ยังไม่มีรายการแผน PM/)).not.toBeInTheDocument()
    expect(WorkOrderAPI.list).not.toHaveBeenCalled()
  })

  it('A-17: saving actual progress for a row deleted remotely fails instead of reporting success', async () => {
    localStorage.setItem(monthConfigKey, JSON.stringify([item]))
    AppConfigAPI.list.mockResolvedValue([{
      id: 'cfg-1', key: monthConfigKey, value: JSON.stringify([item]), updated_at: 'U1',
    }])

    render(<PMMonthlyScheduleView machinesList={testMachines} />)
    const statusBtn = await screen.findByTitle(/คลิกเพื่อดูหรืออัปเดตงานจริง/)
    fireEvent.click(statusBtn)
    await screen.findByRole('button', { name: /บันทึกผลงานจริง/ })

    // Another device deletes the row before this save reaches the live read
    // (and the device has no stale local cache to replay it from).
    localStorage.removeItem(monthConfigKey)
    AppConfigAPI.list.mockResolvedValue([])
    fireEvent.click(screen.getByRole('button', { name: /บันทึกผลงานจริง/ }))

    await waitFor(() => expect(toastSpies.error).toHaveBeenCalledWith(
      'บันทึกไม่สำเร็จ',
      expect.stringMatching(/ไม่พบรายการแผน PM/)
    ))
    expect(AppConfigAPI.updateCas).not.toHaveBeenCalled()
    expect(toastSpies.success).not.toHaveBeenCalled()
  })
})

describe('Explicit Save Plan preserves concurrent live items (no last-writer-wins)', () => {
  const testMachines = [
    { mc: 'DA-306M', ki: '66936', location: 'GK3', type: 'D' },
    { mc: 'SC-368M', ki: '62407', location: 'GK1', type: 'S' },
  ]

  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const monthConfigKey = `pm_monthly_schedule_${year}-${month}`
  const range = { plannedStartDate: `${year}-${month}-01`, plannedEndDate: `${year}-${month}-03` }
  const localEdit = { id: 'old', mc: 'DA-306M', ki: '66936', location: 'GK3', ...range, status: 'SCHEDULED', notes: 'edited-locally' }
  const staleServerCopy = { ...localEdit, notes: 'stale-server' }
  const concurrentItem = { id: 'other-1', mc: 'SC-368M', ki: '62407', location: 'GK1', ...range, status: 'SCHEDULED' }

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('pm_monthly_schedule_filter_open', 'true')
    localStorage.setItem('pm_monthly_schedule_header_open', 'true')
    vi.clearAllMocks()
  })

  afterEach(() => {
    AppConfigAPI.list.mockReset().mockResolvedValue([])
    AppConfigAPI.create.mockReset().mockResolvedValue({ ok: true })
    AppConfigAPI.update.mockReset().mockResolvedValue({ ok: true })
    AppConfigAPI.updateCas.mockReset().mockResolvedValue({ ok: true })
    localStorage.clear()
  })

  function mountWithConcurrentWrite() {
    localStorage.setItem(monthConfigKey, JSON.stringify([localEdit]))
    const state = { concurrent: false }
    AppConfigAPI.list.mockImplementation(async () => [{
      id: 'cfg-1',
      key: monthConfigKey,
      value: JSON.stringify(state.concurrent ? [concurrentItem, staleServerCopy] : [localEdit]),
      updated_at: state.concurrent ? 'U2' : 'U1',
    }])
    render(<PMMonthlyScheduleView machinesList={testMachines} />)
    return state
  }

  it('keeps a concurrent live item and the local edit when the versioned save lands', async () => {
    const state = mountWithConcurrentWrite()
    const saveBtn = await screen.findByRole('button', { name: /บันทึกแผน/ })
    await waitFor(() => expect(AppConfigAPI.list).toHaveBeenCalled())

    // Another device adds an item and re-saves right before this device saves.
    state.concurrent = true
    fireEvent.click(saveBtn)

    await waitFor(() => expect(AppConfigAPI.updateCas).toHaveBeenCalled())
    const payload = JSON.parse(AppConfigAPI.updateCas.mock.calls[0][1].value)
    expect(payload.map((i) => i.id)).toEqual(['other-1', 'old'])
    expect(payload.find((i) => i.id === 'old').notes).toBe('edited-locally')
    expect(payload.find((i) => i.id === 'other-1')).toEqual(concurrentItem)
    await waitFor(() => expect(toastSpies.success).toHaveBeenCalled())
  })

  it('does not report success for a rejected explicit save even after the merge', async () => {
    const state = mountWithConcurrentWrite()
    AppConfigAPI.updateCas.mockRejectedValue(new Error('network down'))
    const saveBtn = await screen.findByRole('button', { name: /บันทึกแผน/ })
    await waitFor(() => expect(AppConfigAPI.list).toHaveBeenCalled())

    state.concurrent = true
    fireEvent.click(saveBtn)

    await waitFor(() => expect(toastSpies.error).toHaveBeenCalledWith('บันทึกไม่สำเร็จ', expect.any(String)))
    expect(toastSpies.success).not.toHaveBeenCalled()
    const payload = JSON.parse(AppConfigAPI.updateCas.mock.calls[0][1].value)
    expect(payload.map((i) => i.id)).toEqual(['other-1', 'old'])
    expect(payload.find((i) => i.id === 'old').notes).toBe('edited-locally')
  })
})

describe('Annual PM summary — prefetch the twelve month rows', () => {
  const testMachines = [
    { mc: 'DA-306M', ki: '66936', location: 'GK3', type: 'D' },
  ]
  const year = new Date().getFullYear()

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('pm_monthly_schedule_filter_open', 'true')
    localStorage.setItem('pm_monthly_schedule_header_open', 'true')
    vi.clearAllMocks()
  })

  afterEach(() => {
    // Restore the module-mock defaults so the January/February rows cannot leak
    // into any later describe in this file.
    AppConfigAPI.list.mockReset().mockResolvedValue([])
    AppConfigAPI.create.mockReset().mockResolvedValue({ ok: true })
    AppConfigAPI.update.mockReset().mockResolvedValue({ ok: true })
    AppConfigAPI.updateCas.mockReset().mockResolvedValue({ ok: true })
    WorkOrderAPI.list.mockReset().mockResolvedValue([])
  })

  it('prefetches all twelve months for the annual summary without visiting them', async () => {
    AppConfigAPI.list.mockResolvedValue([
      {
        id: 'cfg-jan',
        key: `pm_monthly_schedule_${year}-01`,
        value: JSON.stringify([{ id: 'jan-1' }, { id: 'jan-2' }]),
        updated_at: 'J1',
      },
      {
        id: 'cfg-feb',
        key: `pm_monthly_schedule_${year}-02`,
        value: JSON.stringify([{ id: 'feb-1' }]),
        updated_at: 'F1',
      },
    ])

    render(<PMMonthlyScheduleView machinesList={testMachines} />)
    fireEvent.click(screen.getByRole('button', { name: /สรุปภาพรวมทั้งปี/ }))

    await waitFor(() => {
      const janRow = screen.getByText('มกราคม').closest('tr')
      // cells: [0] month number, [1] month name, [2] "แผนทั้งหมด (เครื่อง)"
      expect(within(janRow).getAllByRole('cell')[2]).toHaveTextContent(/^2$/)
    })

    const febRow = screen.getByText('กุมภาพันธ์').closest('tr')
    expect(within(febRow).getAllByRole('cell')[2]).toHaveTextContent(/^1$/)
  })

  it('warns instead of presenting unread months as zero when the prefetch fails', async () => {
    AppConfigAPI.list.mockRejectedValue(new Error('network down'))

    render(<PMMonthlyScheduleView machinesList={testMachines} />)
    fireEvent.click(screen.getByRole('button', { name: /สรุปภาพรวมทั้งปี/ }))

    expect(
      await screen.findByText(/โหลดข้อมูลแผน PM ทั้งปีไม่สำเร็จ/)
    ).toBeInTheDocument()

    // The retry re-runs the prefetch and clears the warning once it succeeds.
    AppConfigAPI.list.mockResolvedValue([])
    fireEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }))
    await waitFor(() =>
      expect(screen.queryByText(/โหลดข้อมูลแผน PM ทั้งปีไม่สำเร็จ/)).not.toBeInTheDocument()
    )
  })
})

describe('UI auto-sync refetches work orders on the conflict retry', () => {
  const year = new Date().getFullYear()
  const month = String(new Date().getMonth() + 1).padStart(2, '0')
  const key = `pm_monthly_schedule_${year}-${month}`
  const seededItems = [{
    id: 'blk-b',
    mc: 'OTHER-1',
    ki: '11111',
    plannedStartDate: `${year}-${month}-05`,
    plannedEndDate: `${year}-${month}-07`,
    status: 'SCHEDULED',
    workOrderId: 'WO-B',
  }]

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('pm_monthly_schedule_filter_open', 'true')
    localStorage.setItem('pm_monthly_schedule_header_open', 'true')
    vi.clearAllMocks()
  })

  afterEach(() => {
    // Restore the module-mock defaults so these implementations cannot leak
    // into the other describes in this file.
    AppConfigAPI.list.mockReset().mockResolvedValue([])
    AppConfigAPI.create.mockReset().mockResolvedValue({ ok: true })
    AppConfigAPI.update.mockReset().mockResolvedValue({ ok: true })
    AppConfigAPI.updateCas.mockReset().mockResolvedValue({ ok: true })
    WorkOrderAPI.list.mockReset().mockResolvedValue([])
    localStorage.clear()
  })

  it('keeps a concurrent completion when the UI save retries after a conflict', async () => {
    localStorage.setItem(key, JSON.stringify(seededItems))
    AppConfigAPI.list.mockResolvedValue([
      { id: 'cfg-1', key, value: JSON.stringify(seededItems), updated_at: 'U1' },
    ])
    AppConfigAPI.updateCas
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'PM_SCHEDULE_CONFLICT' }))
      .mockResolvedValue({})
    // Another device completes WO-B while this device's first save is in flight.
    WorkOrderAPI.list.mockImplementation(async () => [{
      Job_ID: 'WO-B',
      JobType: 'PM',
      MC: 'OTHER-1',
      KI: '11111',
      StartDate: `${year}-${month}-05`,
      EndDate: `${year}-${month}-06`,
      Status: AppConfigAPI.updateCas.mock.calls.length > 0 ? 'COMPLETED' : 'IN_PROGRESS',
    }])

    render(<PMMonthlyScheduleView machinesList={[]} />)

    await waitFor(
      () => expect(AppConfigAPI.updateCas.mock.calls.length).toBeGreaterThanOrEqual(2),
      { timeout: 5000 }
    )

    const payloadStatuses = AppConfigAPI.updateCas.mock.calls.map((call) => {
      const payload = JSON.parse(call[1].value)
      const block = payload.find((item) => item.workOrderId === 'WO-B')
      return block?.status
    })
    expect(payloadStatuses).toContain('COMPLETED')
  })

  it('A-17: renders CANCELLED status as cancelled and does not count it as planned/scheduled', () => {
    expect(getStatusMeta('CANCELLED').label).not.toBe('ตามแผน')
    expect(getStatusMeta('CANCELLED').label).toMatch(/ยกเลิก/)
    const stats = calculateMonthlyStats([
      { id: '1', status: 'CANCELLED' },
      { id: '2', status: 'SCHEDULED' },
    ])
    expect(stats.cancelled).toBe(1)
    expect(stats.scheduled).toBe(1)
    expect(stats.total).toBe(1)
  })

  it('A-12: calculateMonthlyStats tolerates non-array input instead of throwing', () => {
    expect(calculateMonthlyStats({ bad: true })).toMatchObject({
      total: 0,
      completed: 0,
      scheduled: 0,
      completionRate: 0,
    })
  })

  it('B-1: add/delete actions are hidden without edit permission', async () => {
    const { container } = render(
      <PMMonthlyScheduleView
        machinesList={[{ mc: 'DB-3014M', ki: '81798', location: 'GMK1', type: 'Double' }]}
        canAdd={true}
        canEdit={false}
        canDelete={true}
      />
    )
    await waitFor(() => expect(screen.getByText(/จัดทำแผน PM รายเดือน/)).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /เพิ่มเครื่องในแผน/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /สร้างแผนอัตโนมัติ/ })).not.toBeInTheDocument()
    expect(container).toBeTruthy()
  }, 15000)
})
