import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { extractSingleWorkOrderPending, extractPendingTasks } from './workOrderPendingMachines.js'
import { sortWorkOrderJobs } from './workOrderFilters.js'
import { WorkOrdersEditModal } from './WorkOrdersEditModal.jsx'

describe('WorkOrders Bug-Hunt Round 3: Characterization & Regression Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // Characterization: normal extractSingleWorkOrderPending and extractPendingTasks
  it('Characterization: extractSingleWorkOrderPending and extractPendingTasks handle normal and empty inputs', () => {
    expect(extractSingleWorkOrderPending(null)).toBeNull()
    expect(extractPendingTasks({ workOrders: [], repairRequests: [] })).toEqual([])
    const item = extractSingleWorkOrderPending({
      id: 'wo-1',
      Job_ID: 'JOB-1',
      MC: 'MC-01',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างA',
    })
    expect(item?.technicians).toBe('ช่างA')
  })

  // A2: extractSingleWorkOrderPending reads legacy wo.Tech
  it('A2: extractSingleWorkOrderPending reads legacy wo.Tech when Technicians is absent', () => {
    const item = extractSingleWorkOrderPending({
      id: 'wo-legacy-tech',
      Job_ID: 'JOB-LEGACY',
      MC: 'MC-02',
      Status: 'IN_PROGRESS',
      Tech: 'ช่างB',
    })
    expect(item?.technicians).toBe('ช่างB')
  })

  // A3: WorkOrdersEditModal preserves RollNo === 0
  it('A3: WorkOrdersEditModal displays RollNo when value is numeric 0', () => {
    render(
      <WorkOrdersEditModal
        editModalOpen={true}
        editJob={{ id: 'wo-r0', Job_ID: 'JOB-R0', Status: 'IN_PROGRESS', RollNo: 0 }}
        editTechs={[]}
        editSubmitting={false}
        setEditJob={vi.fn()}
        setEditModalOpen={vi.fn()}
        handleEditJob={vi.fn()}
        toggleEditTechSelection={vi.fn()}
        technicians={[]}
        inUseMachines={[]}
        matchedEditActiveMachine={null}
        canEditDate={false}
        user={{ role: 'user' }}
        techAvailabilityMap={{}}
      />
    )
    const rollInput = screen.getByRole('spinbutton')
    expect(rollInput).toHaveValue(0)
  })

  // A4: WorkOrdersEditModal hides transfer notice when Status is COMPLETED/CANCELLED/WAITING_TECH
  it('A4: WorkOrdersEditModal hides edit-transfer-notice when status is COMPLETED or WAITING_TECH', () => {
    const baseProps = {
      editModalOpen: true,
      editTechs: ['ช่างB'],
      editSubmitting: false,
      setEditJob: vi.fn(),
      setEditModalOpen: vi.fn(),
      handleEditJob: vi.fn(),
      toggleEditTechSelection: vi.fn(),
      technicians: [{ Name: 'ช่างB' }],
      inUseMachines: [],
      matchedEditActiveMachine: null,
      canEditDate: false,
      user: { role: 'user' },
      techAvailabilityMap: {
        'ช่างB': { isBusy: true, source: 'WORK_ORDER', jobId: 'wo-other', machineMc: 'MC-99' },
      },
    }

    const { rerender } = render(
      <WorkOrdersEditModal
        {...baseProps}
        editJob={{ id: 'wo-a4', Job_ID: 'JOB-A4', Status: 'COMPLETED' }}
      />
    )
    expect(screen.queryByTestId('edit-transfer-notice')).not.toBeInTheDocument()

    rerender(
      <WorkOrdersEditModal
        {...baseProps}
        editJob={{ id: 'wo-a4', Job_ID: 'JOB-A4', Status: 'WAITING_TECH' }}
      />
    )
    expect(screen.queryByTestId('edit-transfer-notice')).not.toBeInTheDocument()
  })

  // C3: sortWorkOrderJobs tie-breaks same-day timestamps by epoch ms across timezone offsets
  it('C3: sortWorkOrderJobs compares same-day timestamps by instant even with mixed timezone offsets', () => {
    const earlierInstant = {
      id: 'earlier-utc03',
      StartDate: '2026-12-15',
      StartTimestamp: '2026-12-15T10:00:00+07:00', // 03:00Z
    }
    const laterInstant = {
      id: 'later-utc08',
      StartDate: '2026-12-15',
      StartTimestamp: '2026-12-15T08:00:00.000Z', // 08:00Z
    }
    const sorted = sortWorkOrderJobs([earlierInstant, laterInstant], { key: 'Date', dir: 'desc' })
    expect(sorted.map((j) => j.id)).toEqual(['later-utc08', 'earlier-utc03'])
  })

  // C4: extractPendingTasks handles malformed createdAt without NaN sort instability
  it('C4: extractPendingTasks keeps valid newer tasks first even when a task has malformed createdAt', () => {
    const tasks = extractPendingTasks({
      workOrders: [
        { id: 'old', Job_ID: 'J-OLD', MC: 'MC-1', Status: 'IN_PROGRESS', created_at: '2026-12-01T08:00:00Z' },
        { id: 'bad', Job_ID: 'J-BAD', MC: 'MC-2', Status: 'IN_PROGRESS', created_at: 'not-a-date' },
        { id: 'new', Job_ID: 'J-NEW', MC: 'MC-3', Status: 'IN_PROGRESS', created_at: '2026-12-15T08:00:00Z' },
      ],
      repairRequests: [],
    })
    expect(tasks.map((t) => t.refId)).toEqual(['J-NEW', 'J-OLD', 'J-BAD'])
  })
})
