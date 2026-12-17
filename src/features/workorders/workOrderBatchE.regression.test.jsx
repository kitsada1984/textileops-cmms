import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { deleteDailyLog } from './workOrderDailyLogHandlers.js'
import { buildEditJobPayload } from './workOrderEdit.js'
import { WorkOrdersTechnicians } from './WorkOrdersTechnicians.jsx'
import { WorkOrdersEditModal } from './WorkOrdersEditModal.jsx'
import { WorkOrdersRecords } from './WorkOrdersRecords.jsx'
import RepairRequests from './RepairRequests.jsx'
import { updateRepairRequest } from '../../modules/repair'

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

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', full_name: 'Test Admin' }, refreshUser: vi.fn() }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: () => ({ data: [], loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

vi.mock('../../modules/repair', async (importOriginal) => {
  const mod = await importOriginal()
  return {
    ...mod,
    updateRepairRequest: vi.fn(async (id, payload) => ({ ok: true, data: { id, ...payload } })),
    dispatchTechnicianAssignedNotification: vi.fn(async () => {}),
  }
})

describe('Batch E — Post-27-Fix WorkOrders Regression Guards', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('E1: RepairRequests recognizes its own linked Work Order via { reqNo, reqId } so own technician is not falsely blocked as busy', async () => {
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 10,
            request_no: 'RR202609-0001',
            status: 'WAITING_PARTS',
            repair_type: 'COMPLEX',
            cylinder_serial: 'CYL-10',
            machine_mc: 'MC-10',
            technician_name: 'ช่างสมชาย',
            created_at: '2026-09-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[{ Name: 'ช่างสมชาย', Status: 'ACTIVE' }]}
        passedJobs={[
          {
            id: 55,
            WO_ID: 'WO-RR202609-0001',
            MC: 'MC-10',
            Status: 'IN_PROGRESS',
            Tech: 'ช่างสมชาย',
            Technicians: 'ช่างสมชาย',
          },
        ]}
      />
    )

    // 1. Edit modal should show ช่างสมชาย as (ว่าง), NOT [ไม่ว่าง]
    const editBtns = await screen.findAllByTitle('แก้ไข')
    fireEvent.click(editBtns[0])
    const opt = screen.getByRole('option', { name: /ช่างสมชาย \(ว่าง\)/ })
    expect(opt).not.toBeDisabled()

    // Close modal, then resume via quick dropdown in drawer -> must succeed
    fireEvent.click(screen.getByText('cancel'))
    const rows = await screen.findAllByText('RR202609-0001')
    fireEvent.click(rows[0])
    fireEvent.change(await screen.findByLabelText('เปลี่ยนสถานะใบแจ้งซ่อม'), { target: { value: 'IN_PROGRESS' } })

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        10,
        expect.objectContaining({ status: 'IN_PROGRESS' }),
        { expectedStatus: 'WAITING_PARTS' }
      )
    })
  })

  it('E2: deleteDailyLog locks per job so concurrent deletes on different log entries do not race and resurrect logs', async () => {
    let resolveFirstSave
    const saveJob = vi.fn().mockImplementationOnce(
      () => new Promise((resolve) => { resolveFirstSave = resolve })
    )
    const job = {
      id: 'wo-daily-1',
      Job_ID: 'JOB-D1',
      Status: 'IN_PROGRESS',
      DailyLogs: JSON.stringify([
        { id: 'log-1', date: '2026-11-01', details: 'Log 1', hours: 1 },
        { id: 'log-2', date: '2026-11-02', details: 'Log 2', hours: 2 },
      ]),
    }

    const p1 = deleteDailyLog({
      dailyLogJob: job,
      canDelete: true,
      allJobs: [job],
      logId: 'log-1',
      saveJob,
      setDailyLogJob: vi.fn(),
      toast: { success: vi.fn(), error: vi.fn() },
      user: { username: 'admin' },
    })

    const p2 = deleteDailyLog({
      dailyLogJob: job,
      canDelete: true,
      allJobs: [job],
      logId: 'log-2',
      saveJob,
      setDailyLogJob: vi.fn(),
      toast: { success: vi.fn(), error: vi.fn() },
      user: { username: 'admin' },
    })

    expect(saveJob).toHaveBeenCalledTimes(1)
    resolveFirstSave()
    await Promise.all([p1, p2])
  })

  it('E3: WorkOrdersTechnicians renders unregistered LINE user with empty name fields and no avatar without crashing', () => {
    render(
      <WorkOrdersTechnicians
        technicians={[]}
        unregisteredLineUsers={[
          { id: 'u1', line_user_id: 'U123', full_name: '', line_display_name: null, username: '', line_picture_url: '' },
        ]}
        canAdd={true}
        canEdit={true}
        canDelete={true}
        onAddFromLineUser={vi.fn()}
        onOpenNew={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onSyncLine={vi.fn()}
        syncingLine={false}
      />
    )
    expect(screen.getAllByText('?').length).toBeGreaterThan(0)
  })

  it('E4: WorkOrdersEditModal clears both ProblemCause and problem_cause when selecting empty root cause, and buildEditJobPayload preserves it', () => {
    const setEditJob = vi.fn()
    render(
      <WorkOrdersEditModal
        editJob={{
          id: 'wo-1',
          Job_ID: 'JOB-1',
          MC: 'MC-01',
          Status: 'IN_PROGRESS',
          ProblemCause: 'คน',
          problem_cause: 'คน',
        }}
        setEditJob={setEditJob}
        editModalOpen={true}
        editTechs={[]}
        setEditModalOpen={vi.fn()}
        handleEditJob={vi.fn()}
        toggleEditTechSelection={vi.fn()}
        technicians={[]}
        inUseMachines={[]}
        editSubmitting={false}
      />
    )

    const selects = screen.getAllByRole('combobox')
    const causeSelect = selects.find((el) => Array.from(el.querySelectorAll('option')).some((o) => o.value === 'คน'))
    expect(causeSelect.value).toBe('คน')
    fireEvent.change(causeSelect, { target: { value: '' } })

    expect(setEditJob).toHaveBeenCalledWith(expect.objectContaining({ ProblemCause: '', problem_cause: '' }))

    const payload = buildEditJobPayload({
      editJob: {
        id: 'wo-1',
        Job_ID: 'JOB-1',
        MC: 'MC-01',
        Status: 'IN_PROGRESS',
        ProblemCause: '',
        problem_cause: 'คน',
        Details: 'fix',
      },
      editTechs: [],
      user: { username: 'admin' },
    })
    expect(payload.problem_cause).toBe('')
  })

  it('E5: WorkOrdersRecords shows clear-all button when legacy causeFilter prop is active with default empty causeFilters', () => {
    render(
      <WorkOrdersRecords
        filteredJobs={[]}
        allJobs={[]}
        loading={false}
        showDeleted={false}
        setShowDeleted={vi.fn()}
        search=""
        setSearch={vi.fn()}
        typeFilters={[]}
        typeCounts={{}}
        toggleTypeFilter={vi.fn()}
        clearTypeFilters={vi.fn()}
        statusFilters={['IN_PROGRESS', 'WAITING_PARTS', 'WAITING_TECH', 'WAITING_SUMMARY', 'WAITING_DYE_TEST']}
        statusCounts={{}}
        toggleStatusFilter={vi.fn()}
        clearStatusFilters={vi.fn()}
        causeFilter="คน"
        setCauseFilter={vi.fn()}
        causeCounts={{ ALL: 0, คน: 0, เครื่องจักร: 0, วัตถุดิบ: 0, UNSPECIFIED: 0 }}
        selectedYears={[]}
        availableYears={[]}
        yearCounts={{}}
        toggleYearFilter={vi.fn()}
        clearYearFilter={vi.fn()}
        dateFrom=""
        setDateFrom={vi.fn()}
        dateTo=""
        setDateTo={vi.fn()}
        sort={{ key: '', dir: 'asc' }}
        setSort={vi.fn()}
        onOpenCreate={vi.fn()}
        onOpenDashboard={vi.fn()}
        onRefresh={vi.fn()}
        onEditJob={vi.fn()}
        onDeleteJob={vi.fn()}
        onQuickStatusChange={vi.fn()}
        onOpenDailyLog={vi.fn()}
        onOpenInterruption={vi.fn()}
        onOpenComplete={vi.fn()}
        canAdd={true}
        canEdit={true}
        canDelete={true}
        user={{ role: 'admin' }}
      />
    )
    expect(screen.getByTitle('ล้างตัวกรองทั้งหมด')).toBeInTheDocument()
  })

  it('OS-8: RepairRequests filters out technicians with status: INACTIVE or Active: false from techOptions', async () => {
    render(
      <RepairRequests
        passedRepairRequests={[
          { id: 99, request_no: 'RR202609-0099', status: 'PENDING', repair_type: 'COMPLEX', machine_mc: 'MC-10', created_at: '2026-09-01T10:00:00Z' },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[
          { Name: 'ช่างใช้งาน', Status: 'ACTIVE' },
          { Name: 'ช่างปิดstatus', Status: 'ACTIVE', status: 'INACTIVE' },
          { Name: 'ช่างปิดactive', Status: 'ACTIVE', Active: false },
        ]}
        passedJobs={[]}
      />
    )
    const editBtns = await screen.findAllByTitle('แก้ไข')
    fireEvent.click(editBtns[0])
    expect(screen.getByRole('option', { name: /ช่างใช้งาน/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /ช่างปิดstatus/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /ช่างปิดactive/ })).not.toBeInTheDocument()
  })
})
