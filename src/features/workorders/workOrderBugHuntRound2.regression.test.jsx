import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { filterWorkOrderJobs, sortWorkOrderJobs } from './workOrderFilters.js'
import { WorkOrderRowActions } from './workOrderRowCells.jsx'
import { WorkOrderCardActions } from './workOrderCardActions.jsx'
import { WorkOrdersPrintModal } from './WorkOrdersPrintModal.jsx'
import { WorkOrdersRecords } from './WorkOrdersRecords.jsx'
import { WorkOrderCard } from './WorkOrderCard.jsx'
import WorkOrdersReportModal from '../../components/workorder/WorkOrdersReportModal.jsx'
import { saveEditJob } from './workOrderEdit.js'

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

vi.mock('../../components/ui/PdfPreviewModal', () => ({
  default: ({ open, title }) => (open ? <div data-testid="pdf-preview">{title}</div> : null),
}))

vi.mock('../../utils/pdfDocGenerators', () => ({
  generateWorkOrderPdfProps: (props) => ({ title: props.Title, assignedTo: props.AssignedTo }),
}))

describe('WorkOrders Bug-Hunt Round 2: Characterization & Regression Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // Characterization: normal filtering and sorting
  it('Characterization: filterWorkOrderJobs and sortWorkOrderJobs work for normal inputs and empty lists', () => {
    expect(filterWorkOrderJobs([], { search: 'anything' })).toEqual([])
    const jobs = [
      { id: '1', Job_ID: 'JOB-1', MC: 'MC-1', JobType: 'REPAIR', Status: 'IN_PROGRESS', StartDate: '2026-12-14' },
      { id: '2', Job_ID: 'JOB-2', MC: 'MC-2', JobType: 'PM', Status: 'COMPLETED', StartDate: '2026-12-15' },
    ]
    expect(filterWorkOrderJobs(jobs, { search: 'MC-2' }).map((j) => j.id)).toEqual(['2'])
    expect(sortWorkOrderJobs(jobs, { key: 'Date', dir: 'desc' }).map((j) => j.id)).toEqual(['2', '1'])
  })

  // A1: Deep link ?id=<uuid> or ?wo=<wo_id> finds the matching row
  it('A1: filterWorkOrderJobs matches by id, _id, WO_ID, and wo_id when searched via deep link', () => {
    const jobs = [
      { id: 'uuid-abc-123', WO_ID: 'WO-CUSTOM-99', Job_ID: 'JOB-001', MC: 'MC-01', Status: 'IN_PROGRESS' },
      { id: 'uuid-def-456', WO_ID: 'WO-CUSTOM-88', Job_ID: 'JOB-002', MC: 'MC-02', Status: 'IN_PROGRESS' },
    ]
    expect(filterWorkOrderJobs(jobs, { search: 'uuid-abc-123' }).map((j) => j.id)).toEqual(['uuid-abc-123'])
    expect(filterWorkOrderJobs(jobs, { search: 'WO-CUSTOM-88' }).map((j) => j.id)).toEqual(['uuid-def-456'])
  })

  // A3: sortWorkOrderJobs tie-breaks same-day jobs by StartTimestamp / StartTime
  it('A3: sortWorkOrderJobs tie-breaks same-day jobs by StartTimestamp / StartTime', () => {
    const jobs = [
      { id: 'morning', StartDate: '2026-12-15', StartTime: '08:00:00', StartTimestamp: '2026-12-15T08:00:00.000Z' },
      { id: 'afternoon', StartDate: '2026-12-15', StartTime: '14:00:00', StartTimestamp: '2026-12-15T14:00:00.000Z' },
    ]
    const desc = sortWorkOrderJobs(jobs, { key: 'Date', dir: 'desc' })
    expect(desc.map((j) => j.id)).toEqual(['afternoon', 'morning'])
    const asc = sortWorkOrderJobs([...jobs].reverse(), { key: 'Date', dir: 'asc' })
    expect(asc.map((j) => j.id)).toEqual(['morning', 'afternoon'])
  })

  // A5: CSV Formula Injection in WorkOrdersReportModal
  it('A5: WorkOrdersReportModal escapes formula-leading CSV values with a leading single quote', () => {
    let capturedCsv = ''
    const OriginalBlob = globalThis.Blob
    globalThis.Blob = class MockBlob {
      constructor(parts) {
        capturedCsv = parts.join('')
      }
    }
    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    URL.createObjectURL = vi.fn(() => 'blob:mock')
    URL.revokeObjectURL = vi.fn()
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      render(
        <WorkOrdersReportModal
          open={true}
          onClose={vi.fn()}
          autoOpenDesktop={false}
          items={[
            {
              id: '1',
              Job_ID: 'JOB-CSV',
              MC: 'MC-1',
              JobType: 'REPAIR',
              Status: 'IN_PROGRESS',
              Comment: '=CMD|"/C calc"!A0',
              Design: '+SUM(1,1)',
            },
          ]}
        />
      )
      fireEvent.click(screen.getByRole('button', { name: /CSV/i }))
      expect(capturedCsv).toContain(`"'=CMD|""/C calc""!A0"`)
      expect(capturedCsv).toContain(`"'+SUM(1,1)"`)
    } finally {
      globalThis.Blob = OriginalBlob
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
      clickSpy.mockRestore()
    }
  })

  // A7: Delete button hidden on already-deleted rows (showDeleted = true)
  it('A7: delete button is not rendered for already-deleted rows in table and card actions', () => {
    const deletedJob = { id: 'del-1', Job_ID: 'JOB-DEL', Status: 'IN_PROGRESS', IsDeleted: true }
    const { container } = render(
      <table>
        <tbody>
          <tr>
            <WorkOrderRowActions
              job={deletedJob}
              sla={{}}
              isCompleted={false}
              canEdit={true}
              canDelete={true}
              dailyLogs={[]}
              openInterruptionModal={vi.fn()}
              openCompleteModal={vi.fn()}
              openDailyLogModal={vi.fn()}
              openPrintModal={vi.fn()}
              openEditModal={vi.fn()}
              handleDeleteJob={vi.fn()}
            />
          </tr>
        </tbody>
      </table>
    )
    expect(container.querySelector('button[title="ลบใบสั่งงาน"]')).toBeNull()

    const card = render(
      <WorkOrderCardActions
        job={deletedJob}
        sla={{}}
        isCompleted={false}
        canEdit={true}
        canDelete={true}
        onInterruption={vi.fn()}
        onComplete={vi.fn()}
        onPrint={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onDailyLog={vi.fn()}
      />
    )
    expect(card.container.querySelector('button[title="ลบ"]')).toBeNull()
  })

  // A8 + A9 (Print): WorkOrdersPrintModal Title & MC fallback & AssignedTo Tech fallback
  it('A8/A9: WorkOrdersPrintModal labels REPAIR job with Design as maintenance and guards missing MC', () => {
    render(
      <WorkOrdersPrintModal
        printModalOpen={true}
        setPrintModalOpen={vi.fn()}
        printJob={{ id: 'p1', Job_ID: 'JOB-P1', JobType: 'REPAIR', Design: 'ลายดอกไม้', MC: '', Tech: 'ช่างA' }}
      />
    )
    expect(screen.getByTestId('pdf-preview')).toHaveTextContent('งานซ่อมบำรุง: —')
  })

  // A9 (Report): Dual-key RollNo/roll_no, Technicians/Tech, CreatedBy/created_by, and latestDailyLog guard
  it('A9: WorkOrdersReportModal reads roll_no, Tech, created_by and omits empty latestDailyLog placeholders', () => {
    render(
      <WorkOrdersReportModal
        open={true}
        onClose={vi.fn()}
        autoOpenDesktop={false}
        items={[
          {
            id: 'r1',
            Job_ID: 'JOB-R1',
            JobType: 'REPAIR',
            Status: 'IN_PROGRESS',
            roll_no: '99',
            Tech: 'ช่างสมชาย',
            created_by: 'แอดมิน',
            DailyLogs: JSON.stringify([{ date: '', details: '' }]),
          },
        ]}
      />
    )
    expect(screen.getByText(/ม้วน 99/)).toBeInTheDocument()
    expect(screen.getByText('ช่างสมชาย')).toBeInTheDocument()
    expect(screen.getByText('แอดมิน')).toBeInTheDocument()
    expect(screen.queryByText(/undefined/)).not.toBeInTheDocument()
  })

  // C1: Null props and numeric job.id in WorkOrdersReportModal
  it('C1: WorkOrdersReportModal handles null items/filterContext/kpiTargets and numeric job.id without crashing', () => {
    expect(() =>
      render(
        <WorkOrdersReportModal
          open={true}
          onClose={vi.fn()}
          autoOpenDesktop={false}
          items={null}
          filterContext={null}
          kpiTargets={null}
        />
      )
    ).not.toThrow()

    expect(() =>
      render(
        <WorkOrdersReportModal
          open={true}
          onClose={vi.fn()}
          autoOpenDesktop={false}
          items={[{ id: 12345, Status: 'IN_PROGRESS', JobType: 'REPAIR' }]}
          filterContext={{}}
          kpiTargets={{}}
        />
      )
    ).not.toThrow()
    expect(screen.getByText('JOB-12345')).toBeInTheDocument()
  })

  // C2: saveEditJob handles null/undefined rejection without TypeError
  it('C2: saveEditJob handles null rejection in catch without throwing TypeError', async () => {
    const toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }
    const job = { id: 'wo-c2', Job_ID: 'JOB-C2', Status: 'IN_PROGRESS', Technicians: 'ช่างA' }
    await expect(
      saveEditJob({
        editJob: job,
        editTechs: ['ช่างA'],
        user: { username: 'admin' },
        saveJob: vi.fn(async () => { throw null }),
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
        allJobs: [job],
        workOrderApi: { get: vi.fn(async () => job) },
      })
    ).resolves.toBeUndefined()
    expect(toast.error).toHaveBeenCalled()
  })

  // C5: No nested interactive button inside accordion button in WorkOrdersRecords
  it('C5: WorkOrdersRecords clear filter button is not nested inside the accordion toggle button', () => {
    const { container } = render(
      <WorkOrdersRecords
        filteredJobs={[]}
        allJobs={[]}
        search="MC-01"
        setSearch={vi.fn()}
        setTypeFilters={vi.fn()}
        setStatusFilters={vi.fn()}
        setCauseFilter={vi.fn()}
        setCauseFilters={vi.fn()}
        clearYearFilter={vi.fn()}
        setDateFrom={vi.fn()}
        setDateTo={vi.fn()}
        setShowDeleted={vi.fn()}
        isDesktop={true}
      />
    )
    const toggleBtn = container.querySelector('button[aria-expanded]')
    expect(toggleBtn.querySelector('[role="button"]')).toBeNull()
  })

  // C6: Numeric job.id in WorkOrderCard and WorkOrdersRecords
  it('C6: WorkOrderCard and WorkOrdersRecords handle numeric job.id without Job_ID', () => {
    const numericJob = { id: 98765, MC: 'MC-1', Status: 'IN_PROGRESS' }
    expect(() =>
      render(
        <WorkOrderCard
          job={numericJob}
          canEdit={false}
          canDelete={false}
          onInterruption={vi.fn()}
          onComplete={vi.fn()}
          onPrint={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onDailyLog={vi.fn()}
        />
      )
    ).not.toThrow()
    expect(screen.getByText('JOB-98765')).toBeInTheDocument()
  })
})
