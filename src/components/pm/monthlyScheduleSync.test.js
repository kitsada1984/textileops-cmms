import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { applySyncWoToItem } from './monthlySyncItem.js'
import { resolveScheduleTargetMonth, resolveScheduleTargetMonths, createKeyedTaskQueue } from './monthlyScheduleSync.js'
import { syncPMWorkOrderToMonthlySchedule } from './PMMonthlyScheduleView.jsx'
import { AppConfigAPI, WorkOrderAPI } from '../../api/entities'

describe('monthlySyncItem & monthlyScheduleSync guards', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('preserves admin manualOverrideEndDate on IN_PROGRESS items instead of overwriting actualEndDate', () => {
    const item = {
      id: 'PMSCH-202611-01',
      mc: 'MC-01',
      status: 'IN_PROGRESS',
      actualStartDate: '2026-11-01',
      actualEndDate: '2026-11-04',
      manualOverrideEndDate: true,
      actualTech: 'ช่างเอก',
      notes: 'PM note',
      workOrderId: 'WO-01',
      progressDate: '2026-11-08',
      latestDailyLog: null,
      updatedAt: '2026-11-04T08:00:00.000Z',
    }

    const updated = applySyncWoToItem(item, {
      sDate: '2026-11-01',
      eDate: '2026-11-08',
      rawEndDate: '',
      mappedStatus: 'IN_PROGRESS',
      techName: 'ช่างเอก',
      woNotes: 'PM note',
      woId: 'WO-01',
      progressDate: '2026-11-08',
      latestLog: null,
    })

    expect(updated.actualEndDate).toBe('2026-11-04')
    expect(updated.manualOverrideEndDate).toBe(true)
  })

  it('preserves POSTPONED and DELAYED statuses until the work order completes or is cancelled', () => {
    const baseFields = {
      sDate: '2026-11-01',
      eDate: '2026-11-05',
      rawEndDate: '',
      mappedStatus: 'IN_PROGRESS',
      techName: 'ช่างเอก',
      woNotes: 'note',
      woId: 'WO-01',
      progressDate: '2026-11-05',
      latestLog: null,
    }

    const postponed = applySyncWoToItem({ id: '1', status: 'POSTPONED', plannedEndDate: '2026-11-03' }, baseFields)
    expect(postponed.status).toBe('POSTPONED')

    const delayed = applySyncWoToItem({ id: '2', status: 'DELAYED', plannedEndDate: '2026-11-03' }, baseFields)
    expect(delayed.status).toBe('DELAYED')

    const completed = applySyncWoToItem(postponed, { ...baseFields, mappedStatus: 'COMPLETED', rawEndDate: '2026-11-05' })
    expect(completed.status).toBe('COMPLETED')
  })

  it('does not bump updatedAt on a no-op sync when all synced fields match', () => {
    const fixedUpdatedAt = '2026-11-04T08:00:00.000Z'
    const item = {
      id: 'PMSCH-202611-01',
      mc: 'MC-01',
      plannedEndDate: '2026-11-05',
      actualStartDate: '2026-11-02',
      actualEndDate: '2026-11-04',
      actualTech: 'ช่างเอก',
      status: 'COMPLETED',
      notes: 'done',
      workOrderId: 'WO-01',
      isOnTime: true,
      progressDate: '2026-11-04',
      latestDailyLog: { date: '2026-11-04', details: 'ok', status: 'COMPLETED', hours: 2, techs: [] },
      updatedAt: fixedUpdatedAt,
    }

    const result = applySyncWoToItem(item, {
      sDate: '2026-11-02',
      eDate: '2026-11-04',
      rawEndDate: '2026-11-04',
      mappedStatus: 'COMPLETED',
      techName: 'ช่างเอก',
      woNotes: 'done',
      woId: 'WO-01',
      progressDate: '2026-11-04',
      latestLog: { date: '2026-11-04', details: 'ok', status: 'COMPLETED', hours: 2, technicians: [] },
    })

    expect(result.updatedAt).toBe(fixedUpdatedAt)
  })

  it('resolves target month from UTC ISO timestamp using local calendar month instead of raw UTC slice', () => {
    // Local Dec 1 00:30 AM (in UTC+7 this ISO string is 2026-11-30T17:30:00.000Z)
    const localStartOfMonth = new Date(2026, 11, 1, 0, 30, 0)
    const target = resolveScheduleTargetMonth({
      JobType: 'PM',
      StartDate: localStartOfMonth.toISOString(),
    })

    expect(target).toEqual({
      targetYear: 2026,
      targetMonth: 12,
      configKey: 'pm_monthly_schedule_2026-12',
    })
  })

  it('resolves and syncs multi-month PM work orders across both start and end months', async () => {
    const wo = {
      Job_ID: 'WO-PM-SPAN',
      JobType: 'PM',
      MC: 'DA-306M',
      KI: '66936',
      StartDate: '2026-10-30',
      EndDate: '2026-11-02',
      Status: 'COMPLETED',
    }

    const targets = resolveScheduleTargetMonths(wo)
    expect(targets.map((t) => t.configKey)).toEqual([
      'pm_monthly_schedule_2026-10',
      'pm_monthly_schedule_2026-11',
    ])

    vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([])
    vi.spyOn(AppConfigAPI, 'create').mockResolvedValue({})
    vi.spyOn(WorkOrderAPI, 'list').mockResolvedValue([wo])

    localStorage.setItem(
      'pm_monthly_schedule_2026-10',
      JSON.stringify([{ id: 'oct-1', mc: 'DA-306M', ki: '66936', plannedStartDate: '2026-10-29', plannedEndDate: '2026-10-31', status: 'SCHEDULED' }])
    )
    localStorage.setItem(
      'pm_monthly_schedule_2026-11',
      JSON.stringify([{ id: 'nov-1', mc: 'DA-306M', ki: '66936', plannedStartDate: '2026-11-01', plannedEndDate: '2026-11-03', status: 'SCHEDULED' }])
    )

    await syncPMWorkOrderToMonthlySchedule(wo, [{ NewMC: 'DA-306M', Serial_OLD: '66936', Location: 'GK3', Type: 'D' }])

    const octSaved = JSON.parse(localStorage.getItem('pm_monthly_schedule_2026-10') || '[]')
    const novSaved = JSON.parse(localStorage.getItem('pm_monthly_schedule_2026-11') || '[]')
    expect(octSaved[0].status).toBe('COMPLETED')
    expect(novSaved[0].status).toBe('COMPLETED')
  })

  it('serializes schedule syncs per month and keeps working after a failed task', async () => {
    const enqueue = createKeyedTaskQueue()
    const events = []
    let release
    const gate = new Promise((resolve) => { release = resolve })

    const first = enqueue('k', async () => {
      events.push('a-start')
      await gate
      events.push('a-end')
    })
    const second = enqueue('k', async () => {
      events.push('b-start')
      events.push('b-end')
    })
    const other = enqueue('other', async () => {
      events.push('c')
    })

    await other
    expect(events).toContain('c')
    expect(events).not.toContain('b-start')

    release()
    await Promise.all([first, second])
    expect(events).toEqual(['a-start', 'c', 'a-end', 'b-start', 'b-end'])

    await expect(enqueue('k', async () => { throw new Error('boom') })).rejects.toThrow('boom')
    await expect(enqueue('k', async () => 'ok')).resolves.toBe('ok')
  })
})
