import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildEditModalState } from './workOrderModalOpeners.js'
import { buildEditJobPayload, saveEditJob } from './workOrderEdit.js'
import { startJob, completeJob, quickStatusChange } from './workOrderSubmitHandlers.js'
import { saveDailyLog, deleteDailyLog } from './workOrderDailyLogHandlers.js'
import { deleteInterruption } from './workOrderInterruptionHandlers.js'
import { WorkOrdersEditModal } from './WorkOrdersEditModal.jsx'
import { WorkOrdersDailyLogModal } from './WorkOrdersDailyLogModal.jsx'
import { WorkOrdersInterruptionModal } from './WorkOrdersInterruptionModal.jsx'

// Default tech-lock client: no-op/ok for tests that do not exercise locks.
vi.mock('../../api/techLockClient', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    claimTechnicianLocks: vi.fn(async () => ({
      ok: true,
      claimed: [],
      newlyClaimed: [],
      alreadyOwned: [],
      leaseId: 'lease-test',
      expiresAt: null,
    })),
    commitTechnicianLocks: vi.fn(async () => ({ ok: true, committed: [] })),
    releaseTechnicianLocks: vi.fn(async () => ({ ok: true, released: 0 })),
  }
})

function createToastSpy() {
  return {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }
}

describe('WorkOrders Bug-Hunt Regression Suite (17 confirmed bugs)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // Bug 1: datesChanged compares already-mutated editJob against itself
  it('Bug 1: editing EndTime on a COMPLETED job via WorkOrdersEditModal triggers duration recalc and rejects EndTime < StartTime', async () => {
    const initialJob = {
      id: 'wo-b1',
      Job_ID: 'JOB-B1',
      MC: 'MC-01',
      KI: 'KI-01',
      Status: 'COMPLETED',
      StartDate: '2026-12-10',
      StartTime: '08:00:00',
      StartTimestamp: new Date(2026, 11, 10, 8, 0, 0).toISOString(),
      DateStart: new Date(2026, 11, 10, 8, 0, 0).toISOString(),
      EndDate: '2026-12-10',
      EndTime: '17:00:00',
      EndTimestamp: new Date(2026, 11, 10, 17, 0, 0).toISOString(),
      DateEnd: new Date(2026, 11, 10, 17, 0, 0).toISOString(),
      Duration: 9,
      WorkingHoursDecimal: 9,
      Technicians: 'ช่างA',
      updated_at: '2026-12-10T17:00:00.000Z',
    }
    let state = buildEditModalState(initialJob)
    const setEditJob = vi.fn((next) => {
      state = { ...state, editJob: typeof next === 'function' ? next(state.editJob) : next }
    })

    const { rerender } = render(
      <WorkOrdersEditModal
        editModalOpen={true}
        editJob={state.editJob}
        editTechs={state.editTechs}
        editSubmitting={false}
        setEditJob={setEditJob}
        setEditModalOpen={vi.fn()}
        handleEditJob={vi.fn()}
        toggleEditTechSelection={vi.fn()}
        technicians={[{ Name: 'ช่างA' }]}
        inUseMachines={[]}
        matchedEditActiveMachine={null}
        canEditDate={true}
        user={{ role: 'admin', username: 'admin' }}
        techAvailabilityMap={{}}
        onEditStatusChange={vi.fn()}
      />
    )

    // Admin changes EndTime from 17:00 to 12:00 (still valid, should recompute duration from 9h -> 4h)
    const endTimeInput = screen.getByLabelText('เวลาจบงาน')
    fireEvent.change(endTimeInput, { target: { value: '12:00' } })
    const validPayload = buildEditJobPayload(state.editJob, state.editTechs, { role: 'admin', username: 'admin' })
    expect(validPayload.WorkingHoursDecimal).not.toBe(9)
    expect(validPayload._initialStartValue).toBeUndefined()
    expect(validPayload._initialEndValue).toBeUndefined()

    // Admin changes EndTime to 07:00 (before StartTime 08:00) -> saveEditJob must reject
    rerender(
      <WorkOrdersEditModal
        editModalOpen={true}
        editJob={state.editJob}
        editTechs={state.editTechs}
        editSubmitting={false}
        setEditJob={setEditJob}
        setEditModalOpen={vi.fn()}
        handleEditJob={vi.fn()}
        toggleEditTechSelection={vi.fn()}
        technicians={[{ Name: 'ช่างA' }]}
        inUseMachines={[]}
        matchedEditActiveMachine={null}
        canEditDate={true}
        user={{ role: 'admin', username: 'admin' }}
        techAvailabilityMap={{}}
        onEditStatusChange={vi.fn()}
      />
    )
    fireEvent.change(screen.getByLabelText('เวลาจบงาน'), { target: { value: '07:00' } })

    const saveJob = vi.fn()
    const toast = createToastSpy()
    await saveEditJob({
      editJob: state.editJob,
      editTechs: state.editTechs,
      user: { role: 'admin', username: 'admin' },
      saveJob,
      setEditSubmitting: vi.fn(),
      setEditModalOpen: vi.fn(),
      setEditJob: vi.fn(),
      technicians: [{ Name: 'ช่างA' }],
      systemUsers: [],
      notifyFn: vi.fn(),
      cylinders: [],
      toast,
      editSubmitting: false,
      repairRequests: [],
      repairsLoaded: true,
      techAvailabilityMap: {},
      allJobs: [initialJob],
      workOrderApi: { get: vi.fn(async () => initialJob) },
    })

    expect(toast.error).toHaveBeenCalledWith('เวลาจบงานไม่ถูกต้อง', expect.any(String))
    expect(saveJob).not.toHaveBeenCalled()
  })

  // Bug 2: releaseTransferredSources erases technicians from a concurrently finished source work order
  it('Bug 2: saveEditJob skips releasing busy technicians from a source work order that is already COMPLETED/CANCELLED', async () => {
    const targetSnapshot = {
      id: 'wo-tgt-2',
      Job_ID: 'JOB-TGT-2',
      MC: 'MC-01',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      updated_at: 'v1',
    }
    const state = buildEditModalState(targetSnapshot)
    const sourceSnapshot = { id: 'wo-src', Job_ID: 'JOB-SRC', MC: 'MC-02', Status: 'IN_PROGRESS', Technicians: 'ช่างB', Tech: 'ช่างB' }
    const liveCompletedSource = { ...sourceSnapshot, Status: 'COMPLETED', updated_at: '2026-12-10T12:00:00.000Z' }
    const saveJob = vi.fn(async (p) => p)

    await saveEditJob({
      editJob: state.editJob,
      editTechs: ['ช่างA', 'ช่างB'],
      user: { role: 'admin', username: 'admin' },
      saveJob,
      setEditSubmitting: vi.fn(),
      setEditModalOpen: vi.fn(),
      setEditJob: vi.fn(),
      technicians: [{ Name: 'ช่างA' }, { Name: 'ช่างB' }],
      systemUsers: [],
      notifyFn: vi.fn(async () => ({ ok: true, skipped: true })),
      cylinders: [],
      toast: createToastSpy(),
      editSubmitting: false,
      repairRequests: [],
      repairsLoaded: true,
      techAvailabilityMap: {
        'ช่างB': { isBusy: true, source: 'WORK_ORDER', jobId: 'wo-src', machineMc: 'MC-02', jobRecord: sourceSnapshot },
      },
      allJobs: [targetSnapshot, sourceSnapshot],
      workOrderApi: {
        get: vi.fn(async (id) => (id === 'wo-src' ? liveCompletedSource : targetSnapshot)),
      },
    })

    const savedIds = saveJob.mock.calls.map(([arg]) => arg.id)
    expect(savedIds).not.toContain('wo-src')
    expect(savedIds).toContain('wo-tgt-2')
  })

  // Bug 3: saveEditJob plans busy-technician transfers using stale payload.Status instead of finalStatus
  it('Bug 3: saveEditJob does not transfer busy technicians when live row was concurrently COMPLETED', async () => {
    const snapshot = {
      id: 'wo-target',
      Job_ID: 'JOB-TARGET',
      MC: 'MC-01',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      updated_at: '2026-12-10T09:00:00.000Z',
    }
    const state = buildEditModalState(snapshot)
    const liveCompleted = {
      ...snapshot,
      Status: 'COMPLETED',
      EndDate: '2026-12-10',
      EndTime: '11:00:00',
      EndTimestamp: '2026-12-10T11:00:00.000Z',
      updated_at: '2026-12-10T11:00:00.000Z',
    }
    const busySource = {
      id: 'wo-busy',
      Job_ID: 'JOB-BUSY',
      MC: 'MC-02',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างB',
      updated_at: '2026-12-10T10:00:00.000Z',
    }
    const saveJob = vi.fn(async (p) => p)

    await saveEditJob({
      editJob: state.editJob,
      editTechs: ['ช่างA', 'ช่างB'],
      user: { role: 'admin', username: 'admin' },
      saveJob,
      setEditSubmitting: vi.fn(),
      setEditModalOpen: vi.fn(),
      setEditJob: vi.fn(),
      technicians: [{ Name: 'ช่างA' }, { Name: 'ช่างB' }],
      systemUsers: [],
      notifyFn: vi.fn(async () => ({ ok: true, skipped: true })),
      cylinders: [],
      toast: createToastSpy(),
      editSubmitting: false,
      repairRequests: [],
      repairsLoaded: true,
      techAvailabilityMap: {
        'ช่างB': { isBusy: true, source: 'WORK_ORDER', jobId: 'wo-busy', machineMc: 'MC-02', jobRecord: busySource },
      },
      allJobs: [liveCompleted, busySource],
      workOrderApi: {
        get: vi.fn(async (id) => (id === 'wo-target' ? liveCompleted : busySource)),
      },
    })

    // Must NOT touch wo-busy since wo-target's finalStatus is COMPLETED
    const savedIds = saveJob.mock.calls.map(([arg]) => arg.id)
    expect(savedIds).not.toContain('wo-busy')
  })

  // Bug 4: startJob lacks a synchronous in-flight lock
  it('Bug 4: rapid double-invocation of startJob creates only one work order', async () => {
    let resolveSave
    const saveJob = vi.fn(
      () => new Promise((resolve) => {
        resolveSave = () => resolve({ id: 'wo-new-1', Job_ID: 'JOB-20261215-0001' })
      })
    )
    const deps = {
      e: { preventDefault: vi.fn() },
      submittingStart: false,
      mc: 'MC-01',
      ki: 'KI-01',
      selectedTechs: ['ช่างA'],
      status: 'IN_PROGRESS',
      comment: 'test',
      design: '',
      rollNo: '',
      jobType: 'REPAIR',
      problemCause: '',
      allJobs: [],
      user: { username: 'admin' },
      saveJob,
      setSubmittingStart: vi.fn(),
      technicians: [{ Name: 'ช่างA' }],
      systemUsers: [],
      cylinders: [],
      setMc: vi.fn(),
      setKi: vi.fn(),
      setDesign: vi.fn(),
      setRollNo: vi.fn(),
      setJobType: vi.fn(),
      setProblemCause: vi.fn(),
      setSelectedTechs: vi.fn(),
      setComment: vi.fn(),
      setStatus: vi.fn(),
      setCreateModalOpen: vi.fn(),
      toast: createToastSpy(),
      isWaitingTech: false,
      repairsLoaded: true,
      repairRequests: [],
    }

    const p1 = startJob(deps)
    const p2 = startJob(deps)
    await waitFor(() => expect(saveJob).toHaveBeenCalled())
    resolveSave()
    await Promise.all([p1, p2])

    expect(saveJob).toHaveBeenCalledTimes(1)
  })

  // Bug 5: saveDailyLog lacks a synchronous in-flight lock
  it('Bug 5: rapid double-invocation of saveDailyLog on the same job saves only once', async () => {
    const job = { id: 'wo-dl-1', Job_ID: 'JOB-DL-1', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'v1' }
    let resolveGet
    const workOrderApi = {
      get: vi.fn(() => new Promise((resolve) => {
        resolveGet = resolve
      })),
    }
    const saveJob = vi.fn(async (p) => ({ ...p, updated_at: 'v2' }))
    const deps = {
      dailyLogJob: job,
      dailyLogDetails: 'ทำงานคืบหน้า',
      dailyLogDate: '2026-12-15',
      dailyLogStatus: 'IN_PROGRESS',
      dailyLogHours: '2',
      dailyLogTechs: ['ช่างA'],
      allJobs: [job],
      saveJob,
      setDailyLogSubmitting: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      toast: createToastSpy(),
      user: { username: 'admin' },
      cylinders: [],
      dailyLogSubmitting: false,
      canEdit: true,
      repairRequests: [],
      repairsLoaded: true,
      technicians: [{ Name: 'ช่างA' }],
      workOrderApi,
    }

    const p1 = saveDailyLog(deps)
    const p2 = saveDailyLog(deps)
    await waitFor(() => expect(workOrderApi.get).toHaveBeenCalledTimes(1))
    resolveGet(job)
    await Promise.all([p1, p2])

    expect(saveJob).toHaveBeenCalledTimes(1)
  })

  // Bug 6: completeJobUnlocked reuses stale compCalcDuration if start time was concurrently edited
  it('Bug 6: completeJobUnlocked recomputes duration when live StartTimestamp differs from snapshot', async () => {
    const snapshotJob = {
      id: 'wo-comp-1',
      Job_ID: 'JOB-COMP-1',
      Status: 'IN_PROGRESS',
      StartDate: '2026-12-15',
      StartTime: '08:00:00',
      StartTimestamp: '2026-12-15T08:00:00',
      Technicians: 'ช่างA',
      updated_at: 'v1',
    }
    const liveEditedStartJob = {
      ...snapshotJob,
      StartTime: '10:00:00',
      StartTimestamp: '2026-12-15T10:00:00',
      DateStart: '2026-12-15T10:00:00',
      updated_at: 'v2',
    }
    const staleCalcDuration = {
      netHoursDecimal: 4,
      grossHoursDecimal: 4,
      grossDurationText: '4 ชม.',
      offShiftHoursDecimal: 0,
      offShiftDurationText: '0 นาที',
      sundayHoursDecimal: 0,
      sundayDurationText: '0 นาที',
      lostHoursDecimal: 0,
      lostDurationText: '0 นาที',
      daysText: '0 วัน',
    }
    const saveJob = vi.fn(async (p) => p)

    await completeJob({
      compSubmitting: false,
      compJob: snapshotJob,
      compEndDate: '2026-12-15',
      compEndTime: '12:00',
      compCalcDuration: staleCalcDuration,
      saveJob,
      setCompSubmitting: vi.fn(),
      setCompleteModalOpen: vi.fn(),
      setCompJob: vi.fn(),
      toast: createToastSpy(),
      user: { role: 'admin', username: 'admin' },
      cylinders: [],
      allJobs: [snapshotJob],
      repairRequests: [],
      repairsLoaded: true,
      workOrderApi: { get: vi.fn(async () => liveEditedStartJob) },
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const savedPayload = saveJob.mock.calls[0][0]
    expect(savedPayload.WorkingHoursDecimal).toBe(2)
  })

  // Bug 7: saveEditJob recomputes duration from liveJob instead of payload when concurrent interruption logs land
  it('Bug 7: saveEditJob recomputes duration from edited payload start time when live Interruption_Logs changed', async () => {
    const initialJob = {
      id: 'wo-b7',
      Job_ID: 'JOB-B7',
      MC: 'MC-01',
      Status: 'COMPLETED',
      StartDate: '2026-12-15',
      StartTime: '08:00:00',
      StartTimestamp: '2026-12-15T08:00:00',
      DateStart: '2026-12-15T08:00:00',
      EndDate: '2026-12-15',
      EndTime: '12:00:00',
      EndTimestamp: '2026-12-15T12:00:00',
      DateEnd: '2026-12-15T12:00:00',
      Technicians: 'ช่างA',
      Interruption_Logs: [],
      updated_at: 'v1',
    }
    const liveWithInterruption = {
      ...initialJob,
      Interruption_Logs: [
        { id: 'INT-1', task_name: 'พักงาน', duration_minutes: 60, is_active: false, start_time: '2026-12-15T10:00:00', end_time: '2026-12-15T11:00:00' },
      ],
      updated_at: 'v2',
    }
    const state = buildEditModalState(initialJob)
    // Simulate admin editing StartTime to 09:00
    state.editJob = {
      ...state.editJob,
      StartTime: '2026-12-15T09:00:00',
      StartTimestamp: '2026-12-15T09:00:00',
    }
    const saveJob = vi.fn(async (p) => p)

    await saveEditJob({
      editJob: state.editJob,
      editTechs: ['ช่างA'],
      user: { role: 'admin', username: 'admin' },
      saveJob,
      setEditSubmitting: vi.fn(),
      setEditModalOpen: vi.fn(),
      setEditJob: vi.fn(),
      technicians: [{ Name: 'ช่างA' }],
      systemUsers: [],
      notifyFn: vi.fn(),
      cylinders: [],
      toast: createToastSpy(),
      editSubmitting: false,
      repairRequests: [],
      repairsLoaded: true,
      techAvailabilityMap: {},
      allJobs: [initialJob],
      workOrderApi: { get: vi.fn(async () => liveWithInterruption) },
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    const saved = saveJob.mock.calls[0][0]
    // 09:00 -> 12:00 = 3h gross, minus 1h interruption = 2h net (NOT 4h - 1h = 3h from liveJob's 08:00)
    expect(saved.GrossDurationHours).toBe(3)
    expect(saved.WorkingHoursDecimal).toBe(2)
  })

  // Bug 8: quickStatusChange takes inFlightQuickStatus lock after await readLiveSourceJobResult
  it('Bug 8: concurrent quickStatusChange calls on the same job before live read resolves are serialized/locked', async () => {
    const job = { id: 'wo-qs-1', Job_ID: 'JOB-QS-1', Status: 'IN_PROGRESS', Technicians: 'ช่างA', updated_at: 'v1' }
    let resolveGet
    const workOrderApi = {
      get: vi.fn(() => new Promise((resolve) => {
        resolveGet = resolve
      })),
    }
    const saveJob = vi.fn(async (p) => p)
    const deps = {
      job,
      nextStatusCode: 'WAITING_PARTS',
      canEdit: true,
      openCompleteModal: vi.fn(),
      openCancelModal: vi.fn(),
      saveJob,
      toast: createToastSpy(),
      user: { username: 'admin' },
      cylinders: [],
      allJobs: [job],
      repairRequests: [],
      repairsLoaded: true,
      workOrderApi,
    }

    const p1 = quickStatusChange(deps)
    const p2 = quickStatusChange({ ...deps, nextStatusCode: 'WAITING_SUMMARY' })
    await waitFor(() => expect(workOrderApi.get).toHaveBeenCalledTimes(1))
    resolveGet(job)
    await Promise.all([p1, p2])

    expect(workOrderApi.get).toHaveBeenCalledTimes(1)
    expect(saveJob).toHaveBeenCalledTimes(1)
  })

  // Bug 9: WorkOrdersInterruptionModal footer close button skips onCloseModal?.()
  it('Bug 9: clicking footer ปิดหน้าต่าง button calls onCloseModal', () => {
    const onCloseModal = vi.fn()
    const setInterruptionModalOpen = vi.fn()
    render(
      <WorkOrdersInterruptionModal
        interruptionModalOpen={true}
        interruptionJob={{ id: 'wo-1', Job_ID: 'JOB-1', Status: 'IN_PROGRESS', MC: 'MC-1', Technicians: 'ช่างA' }}
        setInterruptionModalOpen={setInterruptionModalOpen}
        onCloseModal={onCloseModal}
        interruptionTaskName=""
        setInterruptionTaskName={vi.fn()}
        interruptionManualMins=""
        setInterruptionManualMins={vi.fn()}
        interruptionManualNotes=""
        setInterruptionManualNotes={vi.fn()}
        showManualAdd={false}
        setShowManualAdd={vi.fn()}
        handleAddManualInterruption={vi.fn()}
        handleDeleteInterruption={vi.fn()}
        handleStartInterruption={vi.fn()}
        handleStopInterruption={vi.fn()}
        getJobInterruptions={() => []}
        QUICK_INTERRUPTION_PRESETS={[]}
        allJobs={[]}
        technicians={[]}
      />
    )

    fireEvent.click(screen.getByText('ปิดหน้าต่าง'))
    expect(setInterruptionModalOpen).toHaveBeenCalledWith(false)
    expect(onCloseModal).toHaveBeenCalledTimes(1)
  })

  // Bug 10: deleteInterruption skips target release on legacy open logs and misreports tech return on stopped logs
  it('Bug 10: deleteInterruption does not claim tech return when deleting an already-stopped log', async () => {
    const stoppedLog = {
      id: 'INT-STOPPED',
      task_name: 'งานแทรกเดิม',
      is_active: false,
      start_time: '2026-12-15T08:00:00.000Z',
      end_time: '2026-12-15T09:00:00.000Z',
      duration_minutes: 60,
      pulled_techs: ['ช่างA'],
    }
    const job = {
      id: 'wo-int-10',
      Job_ID: 'JOB-INT-10',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      Interruption_Logs: [stoppedLog],
      updated_at: 'v1',
    }
    const toast = createToastSpy()
    await deleteInterruption({
      interruptionJob: job,
      canDelete: true,
      logId: 'INT-STOPPED',
      allJobs: [job],
      saveJob: vi.fn(async (p) => p),
      setInterruptionJob: vi.fn(),
      toast,
      workOrderApi: { get: vi.fn(async () => job) },
    })

    expect(toast.success).toHaveBeenCalledWith('ลบรายการงานแทรกแล้ว', 'เปลี่ยนแผน/ยกเลิกงานแทรก')
  })

  // Bug 11: isLatestEntry fails for legacy logs without id when Comment has [DAILY_LOGS] tag
  it('Bug 11: deleteDailyLog reverts Status when deleting the latest legacy log (no id) stored in [DAILY_LOGS] tag', async () => {
    const legacyLogs = [
      { date: '2026-12-14', timestamp: '2026-12-14T10:00:00.000Z', status: 'IN_PROGRESS', details: 'เริ่มงาน' },
      { date: '2026-12-15', timestamp: '2026-12-15T10:00:00.000Z', status: 'WAITING_PARTS', previousStatus: 'IN_PROGRESS', details: 'รออะไหล่' },
    ]
    const job = {
      id: 'wo-dl-11',
      Job_ID: 'JOB-DL-11',
      Status: 'WAITING_PARTS',
      Technicians: 'ช่างA',
      Comment: `ซ่อมเครื่อง\n<!--DAILY_LOGS:${JSON.stringify(legacyLogs)}-->`,
      updated_at: 'v1',
    }
    const saveJob = vi.fn(async (p) => p)

    await deleteDailyLog({
      dailyLogJob: job,
      canDelete: true,
      allJobs: [job],
      logId: '2026-12-15T10:00:00.000Z',
      saveJob,
      setDailyLogJob: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      toast: createToastSpy(),
      user: { username: 'admin' },
      cylinders: [],
      workOrderApi: { get: vi.fn(async () => job) },
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0].Status).toBe('IN_PROGRESS')
  })

  // Bug 12: Unguarded new Date(...) passed to date-fns format() in WorkOrdersInterruptionModal
  it('Bug 12: WorkOrdersInterruptionModal does not crash when Interruption_Logs contains malformed date strings', () => {
    const badLogs = [
      {
        id: 'INT-BAD-ACTIVE',
        task_name: 'งานแทรกวันที่เสีย',
        is_active: true,
        start_time: 'not-a-date',
        accepted_at: 'N/A',
        pulled_techs: ['ช่างA'],
      },
      {
        id: 'INT-BAD-HIST',
        task_name: 'ประวัติวันที่เสีย',
        is_active: false,
        start_time: '-',
        end_time: 'invalid',
        duration_minutes: 10,
      },
    ]
    const job = {
      id: 'wo-bad-date',
      Job_ID: 'JOB-BAD-DATE',
      Status: 'IN_PROGRESS',
      MC: 'MC-01',
      Technicians: 'ช่างA',
      Interruption_Logs: badLogs,
    }

    expect(() =>
      render(
        <WorkOrdersInterruptionModal
          interruptionModalOpen={true}
          interruptionJob={job}
          setInterruptionModalOpen={vi.fn()}
          interruptionTaskName=""
          setInterruptionTaskName={vi.fn()}
          interruptionManualMins=""
          setInterruptionManualMins={vi.fn()}
          interruptionManualNotes=""
          setInterruptionManualNotes={vi.fn()}
          showManualAdd={false}
          setShowManualAdd={vi.fn()}
          handleAddManualInterruption={vi.fn()}
          handleDeleteInterruption={vi.fn()}
          handleStartInterruption={vi.fn()}
          handleStopInterruption={vi.fn()}
          getJobInterruptions={(j) => j.Interruption_Logs || []}
          QUICK_INTERRUPTION_PRESETS={[]}
          allJobs={[job]}
          technicians={[]}
        />
      )
    ).not.toThrow()
  })

  // Bug 14: Delete daily log button is not disabled during dailyLogSubmitting / cancellingJobSubmitting
  it('Bug 14: daily log delete button is disabled while dailyLogSubmitting is true', () => {
    const jobWithLogs = {
      id: 'wo-dl-14',
      Job_ID: 'JOB-DL-14',
      Status: 'IN_PROGRESS',
      DailyLogs: JSON.stringify([{ id: 'D1', date: '2026-12-15', status: 'IN_PROGRESS', details: 'log 1' }]),
    }
    render(
      <WorkOrdersDailyLogModal
        dailyLogModalOpen={true}
        dailyLogJob={jobWithLogs}
        setDailyLogModalOpen={vi.fn()}
        dailyLogDate="2026-12-15"
        setDailyLogDate={vi.fn()}
        dailyLogDetails="test"
        setDailyLogDetails={vi.fn()}
        dailyLogHours=""
        setDailyLogHours={vi.fn()}
        dailyLogStatus="IN_PROGRESS"
        setDailyLogStatus={vi.fn()}
        dailyLogTechs={[]}
        setDailyLogTechs={vi.fn()}
        dailyLogSubmitting={true}
        cancellingJobSubmitting={false}
        handleSaveDailyLog={vi.fn()}
        handleDeleteDailyLog={vi.fn()}
        openCancelJobConfirm={vi.fn()}
        technicians={[]}
        allJobs={[jobWithLogs]}
        canEdit={true}
        canDelete={true}
      />
    )

    expect(screen.getByTitle('ลบรายการนี้')).toBeDisabled()
  })

  // Bug 15: Literal "0" rendered when entry.hours === 0
  it('Bug 15: WorkOrdersDailyLogModal does not render stray "0" text when entry.hours is 0', () => {
    const jobWithZeroHourLog = {
      id: 'wo-dl-15',
      Job_ID: 'JOB-DL-15',
      Status: 'IN_PROGRESS',
      DailyLogs: JSON.stringify([{ id: 'D15', date: '2026-12-15', status: 'IN_PROGRESS', details: 'ตรวจเช็ก', hours: 0 }]),
    }
    render(
      <WorkOrdersDailyLogModal
        dailyLogModalOpen={true}
        dailyLogJob={jobWithZeroHourLog}
        setDailyLogModalOpen={vi.fn()}
        dailyLogDate="2026-12-15"
        setDailyLogDate={vi.fn()}
        dailyLogDetails=""
        setDailyLogDetails={vi.fn()}
        dailyLogHours=""
        setDailyLogHours={vi.fn()}
        dailyLogStatus="IN_PROGRESS"
        setDailyLogStatus={vi.fn()}
        dailyLogTechs={[]}
        setDailyLogTechs={vi.fn()}
        dailyLogSubmitting={false}
        cancellingJobSubmitting={false}
        handleSaveDailyLog={vi.fn()}
        handleDeleteDailyLog={vi.fn()}
        openCancelJobConfirm={vi.fn()}
        technicians={[]}
        allJobs={[jobWithZeroHourLog]}
        canEdit={true}
        canDelete={false}
      />
    )

    expect(screen.queryByText('0')).not.toBeInTheDocument()
  })

  // Bug 16: Missing currentJob.status fallback in reconcileStatusAfterLogDelete
  it('Bug 16: deleteDailyLog reverts status when live row uses lowercase status key only', async () => {
    const logs = [
      { id: 'D1', date: '2026-12-14', timestamp: '2026-12-14T10:00:00.000Z', status: 'IN_PROGRESS', details: 'start' },
      { id: 'D2', date: '2026-12-15', timestamp: '2026-12-15T10:00:00.000Z', status: 'WAITING_PARTS', previousStatus: 'IN_PROGRESS', details: 'wait' },
    ]
    const liveLowercaseJob = {
      id: 'wo-dl-16',
      Job_ID: 'JOB-DL-16',
      status: 'WAITING_PARTS',
      Technicians: 'ช่างA',
      DailyLogs: JSON.stringify(logs),
      updated_at: 'v1',
    }
    const saveJob = vi.fn(async (p) => p)

    await deleteDailyLog({
      dailyLogJob: liveLowercaseJob,
      canDelete: true,
      allJobs: [liveLowercaseJob],
      logId: 'D2',
      saveJob,
      setDailyLogJob: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      toast: createToastSpy(),
      user: { username: 'admin' },
      cylinders: [],
      workOrderApi: { get: vi.fn(async () => liveLowercaseJob) },
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    expect(saveJob.mock.calls[0][0].Status).toBe('IN_PROGRESS')
  })

  // Bug 17: Unguarded err.message in saveDailyLog and deleteDailyLog catch blocks
  it('Bug 17: saveDailyLog and deleteDailyLog handle null/undefined rejection without throwing TypeError', async () => {
    const job = {
      id: 'wo-dl-17',
      Job_ID: 'JOB-DL-17',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
      DailyLogs: JSON.stringify([{ id: 'D1', date: '2026-12-15', status: 'IN_PROGRESS', details: 'x' }]),
    }
    const toast1 = createToastSpy()
    await expect(
      saveDailyLog({
        dailyLogJob: job,
        dailyLogDetails: 'ทำงาน',
        dailyLogDate: '2026-12-15',
        dailyLogStatus: 'IN_PROGRESS',
        dailyLogHours: '',
        dailyLogTechs: ['ช่างA'],
        allJobs: [job],
        saveJob: vi.fn(async () => { throw null }),
        setDailyLogSubmitting: vi.fn(),
        setDailyLogModalOpen: vi.fn(),
        setDailyLogJob: vi.fn(),
        toast: toast1,
        user: { username: 'admin' },
        cylinders: [],
        dailyLogSubmitting: false,
        canEdit: true,
        repairRequests: [],
        repairsLoaded: true,
        technicians: [{ Name: 'ช่างA' }],
      })
    ).resolves.toBeUndefined()
    expect(toast1.error).toHaveBeenCalled()

    const toast2 = createToastSpy()
    await expect(
      deleteDailyLog({
        dailyLogJob: job,
        canDelete: true,
        allJobs: [job],
        logId: 'D1',
        saveJob: vi.fn(async () => { throw undefined }),
        setDailyLogJob: vi.fn(),
        setDailyLogModalOpen: vi.fn(),
        toast: toast2,
        user: { username: 'admin' },
        cylinders: [],
      })
    ).resolves.toBeUndefined()
    expect(toast2.error).toHaveBeenCalled()
  })
})
