import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { applySyncWoToItem } from './monthlySyncItem.js'
import { resolveScheduleTargetMonth, resolveScheduleTargetMonths, createKeyedTaskQueue, loadScheduleSnapshot, loadSyncWorkOrders, persistScheduleItems, saveScheduleItems, mergeExplicitScheduleSave } from './monthlyScheduleSync.js'
import { syncPMWorkOrderToMonthlySchedule, syncWorkOrdersToMonthlyPlan } from './PMMonthlyScheduleView.jsx'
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

  it('surfaces a read failure instead of reporting a false conflict', async () => {
    const readErr = Object.assign(new Error('network down'), { code: 'SYSTEM_CONFIG_CLOUD_ERROR' })
    vi.spyOn(AppConfigAPI, 'list').mockRejectedValue(readErr)
    const createSpy = vi.spyOn(AppConfigAPI, 'create')

    await expect(
      persistScheduleItems('pm_monthly_schedule_2026-11', [{ id: 'nov-1' }])
    ).rejects.toThrow('network down')

    expect(createSpy).not.toHaveBeenCalled()
  })

  it('aborts the PM sync when the work-order read fails transiently', async () => {
    vi.spyOn(WorkOrderAPI, 'list').mockRejectedValue(new Error('network down'))
    localStorage.setItem('textileops_tbl_workorders', JSON.stringify([{ Job_ID: 'WO-STALE', Status: 'IN_PROGRESS' }]))

    await expect(loadSyncWorkOrders({ Job_ID: 'WO-X', Status: 'COMPLETED' }))
      .rejects.toMatchObject({ code: 'PM_SCHEDULE_READ_FAILED' })
  })

  it('falls back to the cached work orders only when the table is genuinely missing', async () => {
    const missing = Object.assign(new Error('no such table: workorders'), { code: 'PGRST205' })
    vi.spyOn(WorkOrderAPI, 'list').mockRejectedValue(missing)
    localStorage.setItem('textileops_tbl_workorders', JSON.stringify([{ Job_ID: 'WO-STALE', Status: 'IN_PROGRESS' }]))

    const wos = await loadSyncWorkOrders({ Job_ID: 'WO-X', Status: 'COMPLETED' })

    expect(wos.some((w) => w.Job_ID === 'WO-STALE')).toBe(true)
    expect(wos.some((w) => w.Job_ID === 'WO-X')).toBe(true)
  })

  it('A-11: does not resurrect stale cached work orders when the cloud list succeeds empty', async () => {
    vi.spyOn(WorkOrderAPI, 'list').mockResolvedValue([])
    localStorage.setItem('textileops_tbl_workorders', JSON.stringify([{ Job_ID: 'WO-STALE', Status: 'IN_PROGRESS' }]))

    const wos = await loadSyncWorkOrders({ Job_ID: 'WO-NEW', Status: 'COMPLETED' })

    expect(wos.some((w) => w.Job_ID === 'WO-STALE')).toBe(false)
    expect(wos.map((w) => w.Job_ID)).toEqual(['WO-NEW'])
  })

  it('guards the monthly schedule write with updated_at and surfaces a conflict instead of overwriting', async () => {
    vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([
      { id: 'cfg-1', key: 'pm_monthly_schedule_2026-11', value: '[]', updated_at: '2026-11-01T00:00:00.000Z' },
    ])
    const casSpy = vi.spyOn(AppConfigAPI, 'updateCas').mockRejectedValue(
      Object.assign(new Error('conflict'), { code: 'PM_SCHEDULE_CONFLICT' })
    )

    await expect(
      persistScheduleItems('pm_monthly_schedule_2026-11', [{ id: 'nov-1', status: 'COMPLETED' }])
    ).rejects.toMatchObject({ code: 'PM_SCHEDULE_CONFLICT' })

    expect(casSpy).toHaveBeenCalledWith(
      'cfg-1',
      { value: JSON.stringify([{ id: 'nov-1', status: 'COMPLETED' }]) },
      expect.objectContaining({ expectedUpdatedAt: '2026-11-01T00:00:00.000Z' })
    )
  })

  it('retries once with freshly loaded items when another device wrote the month first', async () => {
    const wo = {
      Job_ID: 'WO-PM-RETRY',
      JobType: 'PM',
      MC: 'DA-306M',
      KI: '66936',
      StartDate: '2026-11-02',
      EndDate: '2026-11-02',
      Status: 'COMPLETED',
    }
    const seededItems = [{ id: 'nov-1', mc: 'DA-306M', ki: '66936', plannedStartDate: '2026-11-01', plannedEndDate: '2026-11-03', status: 'SCHEDULED' }]
    const otherDeviceItem = { id: 'nov-2', mc: 'OTHER-1', ki: '11111', plannedStartDate: '2026-11-05', plannedEndDate: '2026-11-06', status: 'SCHEDULED' }
    localStorage.setItem('pm_monthly_schedule_2026-11', JSON.stringify(seededItems))

    let listCalls = 0
    vi.spyOn(AppConfigAPI, 'list').mockImplementation(async () => {
      listCalls += 1
      const value = listCalls <= 2 ? seededItems : [...seededItems, otherDeviceItem]
      return [{ id: 'cfg-1', key: 'pm_monthly_schedule_2026-11', value: JSON.stringify(value), updated_at: `2026-11-0${listCalls}` }]
    })
    const casSpy = vi
      .spyOn(AppConfigAPI, 'updateCas')
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'PM_SCHEDULE_CONFLICT' }))
      .mockResolvedValue({})
    vi.spyOn(WorkOrderAPI, 'list').mockResolvedValue([wo])

    await syncPMWorkOrderToMonthlySchedule(wo, [{ NewMC: 'DA-306M', Serial_OLD: '66936', Location: 'GK3', Type: 'D' }])

    expect(casSpy).toHaveBeenCalledTimes(2)
    // The guard must be the version that produced the payload (loaded before
    // computing), not a version re-read at persist time.
    expect(casSpy.mock.calls[0][2]).toEqual(expect.objectContaining({ expectedUpdatedAt: '2026-11-01' }))
    expect(casSpy.mock.calls[1][2]).toEqual(expect.objectContaining({ expectedUpdatedAt: '2026-11-03' }))
    const retriedPayload = JSON.parse(casSpy.mock.calls[1][1].value)
    expect(retriedPayload.map((i) => i.id)).toContain('nov-2')
    expect(retriedPayload.find((i) => i.mc === 'DA-306M').status).toBe('COMPLETED')
  })

  it('refetches work orders on the conflict retry so a concurrent completion is not downgraded', async () => {
    const machines = [{ NewMC: 'DA-306M', Serial_OLD: '66936', Location: 'GK3', Type: 'D' }]
    const woA = {
      Job_ID: 'WO-A', JobType: 'PM', MC: 'DA-306M', KI: '66936',
      StartDate: '2026-11-02', EndDate: '2026-11-02', Status: 'COMPLETED',
    }
    const woBInProgress = {
      Job_ID: 'WO-B', JobType: 'PM', MC: 'OTHER-1', KI: '11111',
      StartDate: '2026-11-05', EndDate: '2026-11-06', Status: 'IN_PROGRESS',
    }
    const woBCompleted = { ...woBInProgress, Status: 'COMPLETED' }
    // This device's month already links the other machine's block to WO-B.
    const seededItems = [{
      id: 'nov-b', mc: 'OTHER-1', ki: '11111',
      plannedStartDate: '2026-11-05', plannedEndDate: '2026-11-06',
      status: 'SCHEDULED', workOrderId: 'WO-B',
    }]
    localStorage.setItem('pm_monthly_schedule_2026-11', JSON.stringify(seededItems))

    let woListCalls = 0
    const woListSpy = vi.spyOn(WorkOrderAPI, 'list').mockImplementation(async () => {
      woListCalls += 1
      // The other device completes WO-B after this device's first read.
      return woListCalls === 1 ? [woA, woBInProgress] : [woA, woBCompleted]
    })

    vi.spyOn(AppConfigAPI, 'list').mockImplementation(async () => {
      return [{
        id: 'cfg-1',
        key: 'pm_monthly_schedule_2026-11',
        value: JSON.stringify(seededItems),
        updated_at: 'U1',
      }]
    })
    const casSpy = vi
      .spyOn(AppConfigAPI, 'updateCas')
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'PM_SCHEDULE_CONFLICT' }))
      .mockResolvedValue({})

    await syncPMWorkOrderToMonthlySchedule(woA, machines)

    expect(woListSpy).toHaveBeenCalledTimes(2)
    expect(casSpy).toHaveBeenCalledTimes(2)
    const firstPayload = JSON.parse(casSpy.mock.calls[0][1].value)
    const retriedPayload = JSON.parse(casSpy.mock.calls[1][1].value)
    expect(firstPayload.find((i) => i.workOrderId === 'WO-B').status).toBe('IN_PROGRESS')
    // The retry must reflect WO-B's current status instead of the stale read.
    expect(retriedPayload.find((i) => i.workOrderId === 'WO-B').status).toBe('COMPLETED')
  })

  it('reports an unreadable month snapshot as a read failure, not a cross-device conflict', async () => {
    const configKey = 'pm_monthly_schedule_2026-11'
    localStorage.setItem(configKey, JSON.stringify([{ id: 'old' }]))
    vi.spyOn(AppConfigAPI, 'list').mockRejectedValue(new Error('network down'))
    const casSpy = vi.spyOn(AppConfigAPI, 'updateCas')

    const savePromise = saveScheduleItems({
      configKey,
      mutate: (items) => [...items, { id: 'local-1' }],
    })

    await expect(savePromise).rejects.toMatchObject({ code: 'PM_SCHEDULE_READ_FAILED' })
    const err = await savePromise.catch((e) => e)
    expect(err.message).toContain('อ่าน')
    expect(err.message).not.toContain('ถูกแก้ไขโดยผู้ใช้อื่น')
    expect(casSpy).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem(configKey))).toEqual([{ id: 'old' }])
  })

  it('reports a failed snapshot read instead of pretending the month had no version', async () => {
    vi.spyOn(AppConfigAPI, 'list').mockRejectedValueOnce(new Error('network down'))
    localStorage.setItem('pm_monthly_schedule_2026-11', JSON.stringify([{ id: 'nov-a' }]))

    const snapshot = await loadScheduleSnapshot('pm_monthly_schedule_2026-11')

    expect(snapshot.readFailed).toBe(true)
    expect(snapshot.updatedAt).toBeNull()
    expect(snapshot.items).toEqual([{ id: 'nov-a' }])
  })

  it('A-11: drops stale localStorage items when the cloud confirms the month has no config row', async () => {
    vi.spyOn(AppConfigAPI, 'list').mockResolvedValueOnce([])
    localStorage.setItem('pm_monthly_schedule_2026-11', JSON.stringify([{ id: 'stale-month-item' }]))

    const snapshot = await loadScheduleSnapshot('pm_monthly_schedule_2026-11')

    expect(snapshot.readFailed).toBe(false)
    expect(snapshot.items).toEqual([])
    expect(localStorage.getItem('pm_monthly_schedule_2026-11')).toBeNull()
  })

  it('conflicts instead of writing unguarded when the loaded version is unknown', async () => {
    vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([
      { id: 'cfg-1', key: 'pm_monthly_schedule_2026-11', value: '[]', updated_at: 'U2' },
    ])
    const casSpy = vi.spyOn(AppConfigAPI, 'updateCas')
    const updSpy = vi.spyOn(AppConfigAPI, 'update').mockResolvedValue({})

    await expect(
      persistScheduleItems('pm_monthly_schedule_2026-11', [{ id: 'nov-a' }], { expectedUpdatedAt: null })
    ).rejects.toMatchObject({ code: 'PM_SCHEDULE_CONFLICT' })
    expect(casSpy).not.toHaveBeenCalled()
    expect(updSpy).not.toHaveBeenCalled()
  })

  it('surfaces a conflict instead of silently dropping the write when another device created the month first', async () => {
    vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([])            // no row yet
    vi.spyOn(AppConfigAPI, 'create').mockRejectedValue(new Error('UNIQUE constraint failed: appconfigs.key'))

    await expect(
      persistScheduleItems('pm_monthly_schedule_2026-11', [{ id: 'nov-a', status: 'COMPLETED' }])
    ).rejects.toMatchObject({ code: 'PM_SCHEDULE_CONFLICT' })
  })

  it('retries the sync once when the first snapshot read fails, then merges the other device item', async () => {
    const otherDevice = [{ id: 'nov-b', mc: 'OTHER', status: 'SCHEDULED' }]
    let listCalls = 0
    vi.spyOn(AppConfigAPI, 'list').mockImplementation(async () => {
      listCalls += 1
      if (listCalls === 1) throw new Error('network down')
      return [{
        id: 'cfg-1',
        key: 'pm_monthly_schedule_2026-11',
        value: JSON.stringify(otherDevice),
        updated_at: `U${listCalls}`,
      }]
    })
    const casSpy = vi.spyOn(AppConfigAPI, 'updateCas').mockResolvedValue({})
    const wo = {
      Job_ID: 'WO-PM-READ-RETRY', JobType: 'PM', MC: 'DA-306M', KI: '66936',
      StartDate: '2026-11-02', EndDate: '2026-11-02', Status: 'COMPLETED',
    }
    vi.spyOn(WorkOrderAPI, 'list').mockResolvedValue([wo])

    await syncPMWorkOrderToMonthlySchedule(wo, [{ NewMC: 'DA-306M', Serial_OLD: '66936', Location: 'GK3', Type: 'D' }])

    expect(casSpy).toHaveBeenCalledTimes(1)
    const written = JSON.parse(casSpy.mock.calls[0][1].value)
    expect(written.map((i) => i.id)).toContain('nov-b')
  })

  it('retries a UI schedule save once against the freshly loaded month', async () => {
    const key = 'pm_monthly_schedule_2026-11'
    const otherDeviceItems = [{ id: 'other-1', mc: 'OTHER-1', status: 'SCHEDULED' }]
    let listCalls = 0
    vi.spyOn(AppConfigAPI, 'list').mockImplementation(async () => {
      listCalls += 1
      // First snapshot: the version this device loaded. Everything after the
      // other device's write must carry their items and their version.
      const value = listCalls === 1 ? [] : otherDeviceItems
      return [{
        id: 'cfg-1',
        key,
        value: JSON.stringify(value),
        updated_at: listCalls === 1 ? 'U1' : 'U2',
      }]
    })
    const casSpy = vi
      .spyOn(AppConfigAPI, 'updateCas')
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'PM_SCHEDULE_CONFLICT' }))
      .mockResolvedValue({})

    const saved = await saveScheduleItems({
      configKey: key,
      mutate: (items) => [...items, { id: 'local-1' }],
    })

    expect(casSpy).toHaveBeenCalledTimes(2)
    expect(casSpy.mock.calls[0][2]).toEqual(expect.objectContaining({ expectedUpdatedAt: 'U1' }))
    expect(casSpy.mock.calls[1][2]).toEqual(expect.objectContaining({ expectedUpdatedAt: 'U2' }))
    const retriedPayload = JSON.parse(casSpy.mock.calls[1][1].value)
    expect(retriedPayload.map((i) => i.id)).toContain('other-1')
    expect(retriedPayload.map((i) => i.id)).toContain('local-1')
    expect(saved.map((i) => i.id)).toEqual(['other-1', 'local-1'])
  })

  it('does not report success or touch localStorage when the cloud save fails', async () => {
    const key = 'pm_monthly_schedule_2026-11'
    localStorage.setItem(key, JSON.stringify([{ id: 'old' }]))
    vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([
      { id: 'cfg-1', key, value: JSON.stringify([{ id: 'old' }]), updated_at: 'U1' },
    ])
    vi.spyOn(AppConfigAPI, 'updateCas').mockRejectedValue(new Error('network down'))

    await expect(
      saveScheduleItems({ configKey: key, mutate: (items) => [...items, { id: 'local-1' }] })
    ).rejects.toThrow('network down')

    expect(JSON.parse(localStorage.getItem(key))).toEqual([{ id: 'old' }])
  })

  it('fails closed when the month version cannot be read', async () => {
    const key = 'pm_monthly_schedule_2026-11'
    localStorage.setItem(key, JSON.stringify([{ id: 'old' }]))
    vi.spyOn(AppConfigAPI, 'list').mockRejectedValue(new Error('network down'))
    const casSpy = vi.spyOn(AppConfigAPI, 'updateCas')

    const savePromise = saveScheduleItems({ configKey: key, mutate: (items) => [...items, { id: 'local-1' }] })

    // An unreadable month is a read/connectivity failure, not "another user
    // edited the month".
    await expect(savePromise).rejects.toMatchObject({ code: 'PM_SCHEDULE_READ_FAILED' })
    const err = await savePromise.catch((e) => e)
    expect(err.message).toContain('อ่าน')
    expect(err.message).not.toContain('ถูกแก้ไขโดยผู้ใช้อื่น')

    expect(casSpy).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem(key))).toEqual([{ id: 'old' }])
  })

  it('rejects instead of reporting success when the cloud write fails for a non-conflict reason', async () => {
    vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([
      { id: 'cfg-1', key: 'pm_monthly_schedule_2026-11', value: '[]', updated_at: 'U1' },
    ])
    vi.spyOn(AppConfigAPI, 'updateCas').mockRejectedValue(new Error('network down'))

    await expect(
      persistScheduleItems('pm_monthly_schedule_2026-11', [{ id: 'nov-a' }], { expectedUpdatedAt: 'U1' })
    ).rejects.toThrow('network down')
  })

  it('awaits an async mutation so a conflict retry can refetch work orders', async () => {
    const key = 'pm_monthly_schedule_2026-11'
    const otherDeviceItems = [{ id: 'other-1' }]
    let listCalls = 0
    vi.spyOn(AppConfigAPI, 'list').mockImplementation(async () => {
      listCalls += 1
      const value = listCalls === 1 ? [] : otherDeviceItems
      return [{
        id: 'cfg-1',
        key,
        value: JSON.stringify(value),
        updated_at: listCalls === 1 ? 'U1' : 'U2',
      }]
    })
    const casSpy = vi
      .spyOn(AppConfigAPI, 'updateCas')
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'PM_SCHEDULE_CONFLICT' }))
      .mockResolvedValue({})

    const seen = []
    const saved = await saveScheduleItems({
      configKey: key,
      mutate: async (items, { attempt }) => {
        seen.push(attempt)
        return [...items, { id: `local-${attempt}` }]
      },
    })

    expect(seen).toEqual([0, 1])
    expect(saved.map((i) => i.id)).toEqual(['other-1', 'local-1'])
    expect(casSpy).toHaveBeenCalledTimes(2)
  })

  it('rejects a non-array result from an async mutation', async () => {
    const key = 'pm_monthly_schedule_2026-11'
    vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([
      { id: 'cfg-1', key, value: '[]', updated_at: 'U1' },
    ])
    const casSpy = vi.spyOn(AppConfigAPI, 'updateCas')

    await expect(
      saveScheduleItems({ configKey: key, mutate: async () => ({ nope: true }) })
    ).rejects.toThrow('PM schedule mutation must return an array of items')
    expect(casSpy).not.toHaveBeenCalled()
  })
})

describe('syncWorkOrdersToMonthlyPlan duplicate blocks (B20)', () => {
  function duplicateBlocks() {
    return [
      {
        id: 'PMSCH-202611-01',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        status: 'SCHEDULED',
      },
      {
        id: 'PMSCH-202611-02',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-05',
        plannedEndDate: '2026-11-07',
        status: 'SCHEDULED',
      },
    ]
  }

  it('sync: updates the block whose window contains the WO start date, not the first block of that machine', () => {
    const wo = {
      Job_ID: 'WO-B20',
      JobType: 'PM',
      MC: 'M1',
      KI: 'K1',
      StartDate: '2026-11-05',
      Status: 'COMPLETED',
    }

    const synced = syncWorkOrdersToMonthlyPlan(duplicateBlocks(), [wo], [], 2026, 11)

    expect(synced).toHaveLength(2)
    expect(synced[0].status).toBe('SCHEDULED')
    expect(synced[0].workOrderId).toBeUndefined()
    expect(synced[1].status).toBe('COMPLETED')
    expect(synced[1].workOrderId).toBe('WO-B20')
  })

  it('sync: appends an unplanned item instead of guessing between duplicate unlinked blocks', () => {
    const wo = {
      Job_ID: 'WO-B20',
      JobType: 'PM',
      MC: 'M1',
      KI: 'K1',
      StartDate: '2026-11-20',
      Status: 'COMPLETED',
    }

    const synced = syncWorkOrdersToMonthlyPlan(duplicateBlocks(), [wo], [], 2026, 11)

    expect(synced).toHaveLength(3)
    expect(synced[0].status).toBe('SCHEDULED')
    expect(synced[1].status).toBe('SCHEDULED')
    expect(synced[2].isUnplanned).toBe(true)
    expect(synced[2].workOrderId).toBe('WO-B20')
  })

  it('sync: uses the only unlinked duplicate block when every other block is already linked', () => {
    const items = duplicateBlocks()
    items[0].status = 'IN_PROGRESS'
    items[0].workOrderId = 'WO-OTHER'

    const wo = {
      Job_ID: 'WO-B20',
      JobType: 'PM',
      MC: 'M1',
      KI: 'K1',
      StartDate: '2026-11-20',
      Status: 'COMPLETED',
    }

    const synced = syncWorkOrdersToMonthlyPlan(items, [wo], [], 2026, 11)

    expect(synced).toHaveLength(2)
    expect(synced[0].status).toBe('IN_PROGRESS')
    expect(synced[0].workOrderId).toBe('WO-OTHER')
    expect(synced[1].status).toBe('COMPLETED')
    expect(synced[1].workOrderId).toBe('WO-B20')
  })

  it('sync: does not claim a block linked to another work order even when its window matches', () => {
    const items = [
      {
        id: 'PMSCH-202611-01',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        status: 'IN_PROGRESS',
        workOrderId: 'WO-OTHER',
        actualTech: 'A',
      },
      {
        id: 'PMSCH-202611-02',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-05',
        plannedEndDate: '2026-11-07',
        status: 'SCHEDULED',
      },
    ]

    const original = items.map((item) => ({ ...item }))

    const wo = {
      Job_ID: 'WO-B20',
      JobType: 'PM',
      MC: 'M1',
      KI: 'K1',
      StartDate: '2026-11-02',
      Status: 'COMPLETED',
    }

    const synced = syncWorkOrdersToMonthlyPlan(items, [wo], [], 2026, 11)

    expect(synced).toHaveLength(2)
    expect(synced[0]).toEqual(original[0])
    expect(synced[1].status).toBe('COMPLETED')
    expect(synced[1].workOrderId).toBe('WO-B20')
  })

  it('sync: prefers an unlinked window match over a linked work order block', () => {
    const items = [
      {
        id: 'PMSCH-202611-01',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-05',
        status: 'IN_PROGRESS',
        workOrderId: 'WO-OTHER',
        actualTech: 'A',
      },
      {
        id: 'PMSCH-202611-02',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        status: 'SCHEDULED',
      },
    ]
    const original = items.map((item) => ({ ...item }))

    const wo = {
      Job_ID: 'WO-B20',
      JobType: 'PM',
      MC: 'M1',
      KI: 'K1',
      StartDate: '2026-11-02',
      Status: 'COMPLETED',
    }

    const synced = syncWorkOrdersToMonthlyPlan(items, [wo], [], 2026, 11)

    expect(synced).toHaveLength(2)
    expect(synced[0]).toEqual(original[0])
    expect(synced[1].status).toBe('COMPLETED')
    expect(synced[1].workOrderId).toBe('WO-B20')
  })

  it('sync: appends an unplanned item when the only window match is linked and two free blocks remain', () => {
    const items = [
      {
        id: 'PMSCH-202611-01',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        status: 'IN_PROGRESS',
        workOrderId: 'WO-OTHER',
        actualTech: 'A',
      },
      {
        id: 'PMSCH-202611-02',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-05',
        plannedEndDate: '2026-11-07',
        status: 'SCHEDULED',
      },
      {
        id: 'PMSCH-202611-03',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-09',
        plannedEndDate: '2026-11-11',
        status: 'SCHEDULED',
      },
    ]
    const original = items.map((item) => ({ ...item }))

    const wo = {
      Job_ID: 'WO-B20',
      JobType: 'PM',
      MC: 'M1',
      KI: 'K1',
      StartDate: '2026-11-02',
      Status: 'COMPLETED',
    }

    const synced = syncWorkOrdersToMonthlyPlan(items, [wo], [], 2026, 11)

    expect(synced).toHaveLength(4)
    expect(synced[0]).toEqual(original[0])
    expect(synced[1]).toEqual(original[1])
    expect(synced[2]).toEqual(original[2])
    expect(synced[3].isUnplanned).toBe(true)
    expect(synced[3].workOrderId).toBe('WO-B20')
    expect(synced[3].id.endsWith('-UNPLANNED-WO-B20')).toBe(true)
  })

  it('sync: keeps a block linked to the same work order when a free window match also exists', () => {
    const items = [
      {
        id: 'PMSCH-202611-01',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-05',
        status: 'IN_PROGRESS',
        workOrderId: 'WO-B20',
        actualTech: 'A',
      },
      {
        id: 'PMSCH-202611-02',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        status: 'SCHEDULED',
      },
    ]
    const original = items.map((item) => ({ ...item }))

    const wo = {
      Job_ID: 'WO-B20',
      JobType: 'PM',
      MC: 'M1',
      KI: 'K1',
      StartDate: '2026-11-02',
      Status: 'COMPLETED',
    }

    const synced = syncWorkOrdersToMonthlyPlan(items, [wo], [], 2026, 11)

    expect(synced).toHaveLength(2)
    expect(synced[0].status).toBe('COMPLETED')
    expect(synced[0].workOrderId).toBe('WO-B20')
    expect(synced[1]).toEqual(original[1])
  })

  it('sync: appends an unplanned item when the only block of the machine is linked to another work order', () => {
    const items = [
      {
        id: 'PMSCH-202611-01',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        status: 'IN_PROGRESS',
        workOrderId: 'WO-OTHER',
        actualTech: 'A',
      },
    ]
    const original = items.map((item) => ({ ...item }))

    const wo = {
      Job_ID: 'WO-B20',
      JobType: 'PM',
      MC: 'M1',
      KI: 'K1',
      StartDate: '2026-11-02',
      Status: 'COMPLETED',
    }

    const synced = syncWorkOrdersToMonthlyPlan(items, [wo], [], 2026, 11)

    expect(synced).toHaveLength(2)
    expect(synced[0]).toEqual(original[0])
    expect(synced[1].isUnplanned).toBe(true)
    expect(synced[1].workOrderId).toBe('WO-B20')
    expect(synced[1].id.endsWith('-UNPLANNED-WO-B20')).toBe(true)
  })
})

describe('mergeExplicitScheduleSave (explicit Save Plan must not be last-writer-wins)', () => {
  it('keeps a concurrent live item, applies local edits and does not resurrect a remote delete', () => {
    const live = [
      { id: 'other-1', mc: 'OTHER-1', status: 'SCHEDULED' },
      { id: 'old', mc: 'DA-306M', status: 'SCHEDULED', notes: 'stale-server' },
    ]
    const snapshot = [
      { id: 'old', mc: 'DA-306M', status: 'SCHEDULED', notes: 'edited-locally' },
      { id: 'deleted-2', mc: 'SC-368M', status: 'SCHEDULED' },
    ]

    const merged = mergeExplicitScheduleSave(live, snapshot)

    expect(merged.map((i) => i.id)).toEqual(['other-1', 'old'])
    expect(merged.find((i) => i.id === 'other-1')).toEqual(live[0])
    // The local edit wins over the live row for the same id.
    expect(merged.find((i) => i.id === 'old').notes).toBe('edited-locally')
    // A row deleted remotely must not come back from the local snapshot.
    expect(merged.some((i) => i.id === 'deleted-2')).toBe(false)
  })

  it('passes malformed input through without throwing', () => {
    expect(mergeExplicitScheduleSave(null, undefined)).toEqual([])
    expect(mergeExplicitScheduleSave([{ id: 'a' }, null], [{ id: 'a', notes: 'x' }, null])).toEqual([
      { id: 'a', notes: 'x' },
      null,
    ])
  })

  it('A-8: checks readFailed before invoking the mutation callback', async () => {
    const listSpy = vi.spyOn(AppConfigAPI, 'list').mockRejectedValue(new Error('D1 down'))
    const applySpy = vi.fn((items) => items)
    localStorage.setItem('pm_monthly_schedule_2026-11', JSON.stringify([]))
    try {
      await expect(saveScheduleItems({
        configKey: 'pm_monthly_schedule_2026-11',
        mutate: applySpy,
        attempts: 1,
      })).rejects.toThrow(/อ่านข้อมูลแผน|โหลด|read/i)
      expect(applySpy).not.toHaveBeenCalled()
    } finally {
      listSpy.mockRestore()
    }
  })
})
