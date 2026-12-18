import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import RepairRequests, { calculateRepairDaysDuration } from './RepairRequests'
import {
  updateRepairRequest,
  createRepairRequest,
  dispatchTechnicianAssignedNotification,
  encodeRepairProblemDescription,
  syncRepairWorkOrderRecord,
} from '../../modules/repair'
import { useAuth } from '../../contexts/AuthContext'
import {
  claimTechnicianLocks,
  commitTechnicianLocks,
  releaseTechnicianLocks,
} from '../../api/techLockClient'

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

// Characterization tests: lock RepairRequests stats behavior before
// splitting presentational blocks out of the main component.

const seedRequests = [
  { id: 'r1', request_no: 'REQ-001', status: 'PENDING' },
  { id: 'r2', request_no: 'REQ-002', status: 'COMPLETED' },
]

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: vi.fn(() => ({ user: { role: 'admin', full_name: 'Test Admin' }, refreshUser: vi.fn() })),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

const { toastSpies } = vi.hoisted(() => ({
  toastSpies: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => toastSpies,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: () => ({
    data: seedRequests,
    loading: false,
    load: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  }),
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
    createRepairRequest: vi.fn(async (payload) => ({ ok: true, data: { id: 'new-1', ...payload } })),
    dispatchTechnicianAssignedNotification: vi.fn(async () => {}),
    syncRepairWorkOrderRecord: vi.fn(async () => ({ action: 'none', workOrder: null })),
  }
})

describe('RepairRequests characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.print = vi.fn()
    try {
      localStorage.clear()
    } catch {}
  })

  it('shows status summary computed from seeded requests', async () => {
    render(<RepairRequests />)
    await screen.findAllByText('รอแก้ไข')

    expect(screen.getAllByText('รอแก้ไข').length).toBeGreaterThan(0)
  })

  it('changes status from the drawer quick dropdown via resolveAutoWaitingStatus (auto WAITING_TECH when unassigned)', async () => {
    render(<RepairRequests />)
    await screen.findAllByText('รอแก้ไข')

    fireEvent.click(screen.getAllByText('REQ-001')[0])
    const quickSelect = await screen.findByTitle('เปลี่ยนสถานะใบแจ้งซ่อมด่วน')
    expect(quickSelect).toHaveAttribute('aria-label', 'เปลี่ยนสถานะใบแจ้งซ่อม')

    fireEvent.change(quickSelect, { target: { value: 'IN_PROGRESS' } })

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        'r1',
        expect.objectContaining({
          status: 'WAITING_TECH',
          approved_by: 'Test Admin',
          approved_at: expect.any(String),
          problem_description: expect.stringContaining('status_history'),
        }),
        { expectedStatus: 'PENDING' },
      )
    })
  })

  it('A1: warns and forwards the error when quick-status linked-WO sync fails', async () => {
    syncRepairWorkOrderRecord.mockResolvedValueOnce({
      action: 'failed',
      workOrder: null,
      error: new Error('linked WO down'),
    })
    const onRepairChanged = vi.fn()
    render(<RepairRequests onRepairChanged={onRepairChanged} />)
    await screen.findAllByText('รอแก้ไข')

    fireEvent.click(screen.getAllByText('REQ-001')[0])
    const quickSelect = await screen.findByTitle('เปลี่ยนสถานะใบแจ้งซ่อมด่วน')
    fireEvent.change(quickSelect, { target: { value: 'WAITING_TECH' } })

    await waitFor(() => {
      expect(toastSpies.warning).toHaveBeenCalledWith(
        'ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ',
        expect.stringContaining('linked WO down')
      )
      expect(onRepairChanged).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'update',
          woSyncAction: 'failed',
          woSyncWarningHandled: true,
          error: expect.any(Error),
        })
      )
    })
  })

  it('A1: warns and forwards the error when edit-modal linked-WO sync fails', async () => {
    syncRepairWorkOrderRecord.mockResolvedValueOnce({
      action: 'failed',
      workOrder: null,
      error: new Error('edit linked WO down'),
    })
    const onRepairChanged = vi.fn()
    render(
      <RepairRequests
        onRepairChanged={onRepairChanged}
        passedRepairRequests={[
          {
            id: 'r-edit-a1',
            request_no: 'REQ-EDIT-A1',
            status: 'IN_PROGRESS',
            repair_type: 'COMPLEX',
            cylinder_serial: 'CYL-A1',
            machine_mc: 'MC-05',
            technician_name: 'ช่างว่าง',
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[{ Name: 'ช่างว่าง', Status: 'ACTIVE' }]}
      />
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไข'))[0])
    fireEvent.click(await screen.findByText('save'))

    await waitFor(() => {
      expect(toastSpies.warning).toHaveBeenCalledWith(
        'ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ',
        expect.stringContaining('edit linked WO down')
      )
      expect(onRepairChanged).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'update',
          woSyncAction: 'failed',
          woSyncWarningHandled: true,
          error: expect.any(Error),
        })
      )
    })
  })

  it('keeps IN_PROGRESS in drawer quick dropdown when a technician is assigned and preserves explicit WAITING_TECH', async () => {
    const seedAssigned = {
      id: 'r-assigned',
      request_no: 'REQ-ASSIGNED',
      status: 'APPROVED',
      repair_type: 'COMPLEX',
      cylinder_serial: 'CYL-A1',
      machine_mc: 'MC-05',
      technician_name: 'ช่างทดสอบ',
      updated_at: 'U1',
      created_at: '2026-06-01T10:00:00Z',
    }
    const renderTree = (records) => (
      <RepairRequests
        passedRepairRequests={records}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[{ Name: 'ช่างทดสอบ', Status: 'ACTIVE' }]}
        passedJobs={[]}
      />
    )
    const { rerender } = render(renderTree([seedAssigned]))

    fireEvent.click((await screen.findAllByText('REQ-ASSIGNED'))[0])
    const quickSelect = await screen.findByTitle('เปลี่ยนสถานะใบแจ้งซ่อมด่วน')

    fireEvent.change(quickSelect, { target: { value: 'IN_PROGRESS' } })
    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        'r-assigned',
        expect.objectContaining({
          status: 'IN_PROGRESS',
          problem_description: expect.stringContaining('status_history'),
        }),
        { expectedStatus: 'APPROVED', expectedUpdatedAt: 'U1' }
      )
    })

    // The successful save reloads the list; the drawer now shows IN_PROGRESS
    // and the next quick status must CAS on that displayed status.
    updateRepairRequest.mockClear()
    rerender(renderTree([{ ...seedAssigned, status: 'IN_PROGRESS' }]))
    await waitFor(() => {
      expect(screen.getByTitle('เปลี่ยนสถานะใบแจ้งซ่อมด่วน')).toHaveValue('IN_PROGRESS')
    })
    fireEvent.change(screen.getByTitle('เปลี่ยนสถานะใบแจ้งซ่อมด่วน'), { target: { value: 'WAITING_TECH' } })
    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        'r-assigned',
        expect.objectContaining({
          status: 'WAITING_TECH',
          problem_description: expect.stringContaining('status_history'),
        }),
        { expectedStatus: 'IN_PROGRESS', expectedUpdatedAt: 'U1' }
      )
    })
  })

  it('offers the WorkOrders status set in the edit form dropdown', async () => {
    render(<RepairRequests />)
    await screen.findAllByText('รอแก้ไข')

    fireEvent.click(screen.getAllByTitle('แก้ไข')[0])

    const names = screen.getAllByRole('option').map((o) => o.textContent).join(' ')
    for (const label of ['กำลังทำ', 'รอช่าง', 'รออะไหล่', 'รอสรุป', 'รอเทส-ย้อม', 'เสร็จสิ้น', 'ยกเลิก', 'อนุมัติแล้ว']) {
      expect(names).toContain(label)
    }
  })

  it('offers the WorkOrders status set in the drawer quick dropdown', async () => {
    render(<RepairRequests />)
    await screen.findAllByText('รอแก้ไข')

    fireEvent.click(screen.getAllByText('REQ-001')[0])
    const quickSelect = await screen.findByTitle('เปลี่ยนสถานะใบแจ้งซ่อมด่วน')
    expect(quickSelect).toHaveAttribute('aria-label', 'เปลี่ยนสถานะใบแจ้งซ่อม')
    const names = Array.from(quickSelect.querySelectorAll('option')).map((o) => o.textContent).join(' ')
    for (const label of ['กำลังทำ', 'รอช่าง', 'รออะไหล่', 'รอสรุป', 'รอเทส-ย้อม', 'เสร็จสิ้น', 'ยกเลิก']) {
      expect(names).toContain(label)
    }
  })

  it('locks approved_at and hides completed_at for non-admin', async () => {
    useAuth.mockReturnValue({ user: { role: 'technician', full_name: 'Tech' }, refreshUser: vi.fn() })
    const { rerender } = render(<RepairRequests />)
    await screen.findAllByText('รอแก้ไข')

    fireEvent.click(screen.getAllByTitle('แก้ไข')[0])

    expect(screen.getByLabelText('rr_field_approved_at')).toBeDisabled()
    expect(screen.queryByLabelText('rr_field_completed_at')).toBeNull()

    useAuth.mockReturnValue({ user: { role: 'admin', full_name: 'Test Admin' }, refreshUser: vi.fn() })
    rerender(<RepairRequests />)
    expect(screen.getByLabelText('rr_field_completed_at')).not.toBeDisabled()
  })

  it('hides completed repairs by default and shows them when requested', async () => {
    render(<RepairRequests />)
    await screen.findAllByText('รอแก้ไข')

    expect(screen.getAllByText('REQ-001').length).toBeGreaterThan(0)
    expect(screen.queryByText('REQ-002')).not.toBeInTheDocument()

    // Expand filter box to access checkbox
    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))

    fireEvent.click(screen.getByRole('checkbox', { name: /งานที่เสร็จแล้ว/ }))

    expect(screen.getAllByText('REQ-002').length).toBeGreaterThan(0)
  })

  it('calculateRepairDaysDuration counts < 24h as 0 วัน and >= 24h as 1 วัน', () => {
    // 1. Same-day job < 24h -> 0 วัน
    const sameDay = { created_at: '2026-11-10T08:00:00Z', completed_at: '2026-11-10T16:00:00Z', status: 'COMPLETED' }
    expect(calculateRepairDaysDuration(sameDay)).toBe('0 วัน')

    // 2. Overnight job exactly 24h -> 1 วัน
    const oneDay = { created_at: '2026-11-10T08:00:00Z', completed_at: '2026-11-11T08:00:00Z', status: 'COMPLETED' }
    expect(calculateRepairDaysDuration(oneDay)).toBe('1 วัน')

    // 3. Multi-day job 50h -> 2 วัน
    const twoDays = { created_at: '2026-11-10T08:00:00Z', completed_at: '2026-11-12T10:00:00Z', status: 'COMPLETED' }
    expect(calculateRepairDaysDuration(twoDays)).toBe('2 วัน')

    // 4. Missing inputs
    expect(calculateRepairDaysDuration(null)).toBe('0 วัน')
    expect(calculateRepairDaysDuration({})).toBe('0 วัน')
  })

  it('auto-fills machine_mc, Design, and shows KI mismatch alert on new RepairRequest create modal', async () => {
    const passedJobs = [
      { Job_ID: 'JOB-88', MC: 'DA-308M', KI: '8888', Design: 'PATTERN-X', StartTimestamp: '2026-11-01T08:00:00Z' },
    ]
    render(<RepairRequests passedJobs={passedJobs} />)
    await screen.findAllByText('รอแก้ไข')

    fireEvent.click(screen.getByText('แจ้งซ่อมใหม่'))
    expect(await screen.findByText('สร้างใบแจ้งซ่อมใหม่')).toBeInTheDocument()

    // Enter matching KI -> fills machine_mc and Design automatically without alert
    fireEvent.change(screen.getByLabelText('🧾 KI'), { target: { value: '8888' } })
    expect(screen.getByLabelText('เครื่องปัจจุบัน')).toHaveValue('DA-308M')
    expect(screen.getByLabelText('🎨 Design (ลายผ้า)')).toHaveValue('PATTERN-X')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    // Change machine_mc manually to something else -> raises KI integrity alert
    fireEvent.change(screen.getByLabelText('เครื่องปัจจุบัน'), { target: { value: 'DA-999M' } })
    expect(screen.getByRole('alert')).toHaveTextContent(/รหัสเครื่อง \(M\/C\) ไม่ตรงกับประวัติของ KI 8888/)

    // Click recovery button -> snaps back to KI record
    fireEvent.click(screen.getByText(/ใช้ค่าหลักตาม KI/))
    expect(screen.getByLabelText('เครื่องปัจจุบัน')).toHaveValue('DA-308M')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('prompts confirmation and triggers deletion when user clicks delete button', async () => {
    const handleRepairDeleted = vi.fn()
    window.confirm = vi.fn(() => true)

    render(<RepairRequests onRepairDeleted={handleRepairDeleted} />)
    await screen.findAllByText('รอแก้ไข')

    const deleteButtons = screen.getAllByTitle('ลบ')
    expect(deleteButtons.length).toBeGreaterThan(0)
    fireEvent.click(deleteButtons[0])

    expect(window.confirm).toHaveBeenCalledWith('ยืนยันการลบรายการนี้?')
  })

  it('renders action buttons row with แจ้งซ่อมใหม่ and GoogleSheetSyncButton at the top', async () => {
    render(<RepairRequests />)
    await screen.findAllByText('รอแก้ไข')

    const actionRow = screen.getByTestId('repair-requests-action-buttons-row')
    expect(actionRow).toBeInTheDocument()
    expect(actionRow).toHaveClass('overflow-x-auto')

    const addBtn = screen.getByText('แจ้งซ่อมใหม่')
    expect(actionRow).toContainElement(addBtn)

    const syncBtn = screen.getByText('อัปเดต Sheet')
    expect(actionRow).toContainElement(syncBtn)
  })

  it('renders Unified Collapsible Filter Box with search input, refresh button, and all 5 filter categories', async () => {
    render(<RepairRequests />)
    await screen.findAllByText('รอแก้ไข')

    // 1. Accordion header
    const accordionToggle = screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ })
    expect(accordionToggle).toBeInTheDocument()

    // Expand accordion
    fireEvent.click(accordionToggle)

    // 2. Filter content
    const filterBox = screen.getByTestId('repair-requests-filter-box-content')
    expect(filterBox).toBeInTheDocument()

    // 3. Search and refresh in Row 1
    expect(screen.getByPlaceholderText('rr_search')).toBeInTheDocument()
    expect(screen.getByTitle('refresh')).toBeInTheDocument()

    // 4. All 5 Filter Categories
    expect(screen.getByTestId('repair-requests-date-container')).toBeInTheDocument()
    expect(screen.getByTestId('repair-requests-sort-container')).toBeInTheDocument()
    expect(screen.getByTestId('repair-requests-type-filter-container')).toBeInTheDocument()
    expect(screen.getByTestId('repair-requests-status-filter-container')).toBeInTheDocument()
    expect(screen.getByTestId('repair-requests-cause-filter-container')).toBeInTheDocument()
  })

  it('toggles accordion open and closed', async () => {
    render(<RepairRequests />)
    await screen.findAllByText('รอแก้ไข')

    const accordionToggle = screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ })
    expect(screen.queryByTestId('repair-requests-filter-box-content')).not.toBeInTheDocument()

    fireEvent.click(accordionToggle)
    expect(screen.getByTestId('repair-requests-filter-box-content')).toBeInTheDocument()

    fireEvent.click(accordionToggle)
    expect(screen.queryByTestId('repair-requests-filter-box-content')).not.toBeInTheDocument()
  })

  it('counts WAITING_PARTS under WAIT_PARTS summary pill and syncs drawer dropdown value', async () => {
    render(
      <RepairRequests
        passedRepairRequests={[
          { id: 'r-wp', request_no: 'REQ-WP', status: 'WAITING_PARTS', cylinder_serial: 'CYL-1', created_at: '2026-06-01T10:00:00Z' },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
      />
    )
    expect(screen.getAllByText('รออะไหล่').length).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByText('REQ-WP')[0])
    const select = await screen.findByLabelText('เปลี่ยนสถานะใบแจ้งซ่อม')
    expect(select.value).toBe('WAITING_PARTS')
  })

  it('updates _id-only records on submit without creating duplicates, clears completed_by on reopen, and dispatches technician notify on pending assignment', async () => {
    const mockReload = vi.fn()
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            _id: 'mongo-only-1',
            request_no: 'REQ-M1',
            status: 'PENDING',
            cylinder_serial: 'CYL-M1',
            technician_name: 'ช่างทดสอบ',
            created_at: '2026-06-01T10:00:00Z',
          },
          {
            id: 'r-done-1',
            request_no: 'REQ-DONE1',
            status: 'COMPLETED',
            cylinder_serial: 'CYL-D1',
            technician_name: 'ช่างทดสอบ',
            completed_by: 'ช่างทดสอบ',
            completed_at: '2026-06-01T12:00:00Z',
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={mockReload}
      />
    )

    // 1. Edit _id-only record
    const editButtons = await screen.findAllByTitle('แก้ไข')
    fireEvent.click(editButtons[0])
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'IN_PROGRESS' } })
    fireEvent.click(screen.getByText('save'))

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith('mongo-only-1', expect.objectContaining({ status: 'IN_PROGRESS' }))
      expect(createRepairRequest).not.toHaveBeenCalled()
      expect(dispatchTechnicianAssignedNotification).toHaveBeenCalled()
    })

    // 2. Quick status reopen clears completed_by
    updateRepairRequest.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /งานที่เสร็จแล้ว/ }))
    const doneRows = await screen.findAllByText('REQ-DONE1')
    fireEvent.click(doneRows[0])
    fireEvent.change(await screen.findByLabelText('เปลี่ยนสถานะใบแจ้งซ่อม'), { target: { value: 'IN_PROGRESS' } })

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        'r-done-1',
        expect.objectContaining({ status: 'IN_PROGRESS', completed_by: null, completed_at: null }),
        { expectedStatus: 'COMPLETED' }
      )
    })
  })

  it('save: sends the modal-open updated_at as the CAS guard', async () => {
    const mockReload = vi.fn()
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-cas',
            request_no: 'REQ-CAS',
            status: 'APPROVED',
            cylinder_serial: 'CYL-CAS',
            technician_name: 'ช่างทดสอบ',
            updated_at: 'U1',
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={mockReload}
      />
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไข'))[0])
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'IN_PROGRESS' } })
    fireEvent.click(screen.getByText('save'))

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        'r-cas',
        expect.objectContaining({ status: 'IN_PROGRESS' }),
        { expectedUpdatedAt: 'U1' }
      )
    })
  })

  it('save: reports a stale repair edit as a conflict, reloads, and closes the stale form', async () => {
    const mockReload = vi.fn()
    updateRepairRequest.mockRejectedValueOnce(
      Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'RECORD_CONFLICT' })
    )
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-cas',
            request_no: 'REQ-CAS',
            status: 'APPROVED',
            cylinder_serial: 'CYL-CAS',
            technician_name: 'ช่างทดสอบ',
            updated_at: 'U1',
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={mockReload}
      />
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไข'))[0])
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'IN_PROGRESS' } })
    fireEvent.click(screen.getByText('save'))

    await waitFor(() => {
      expect(toastSpies.error).toHaveBeenCalledWith(
        'ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น',
        'กรุณาโหลดข้อมูลล่าสุดแล้วลองอีกครั้ง'
      )
    })
    expect(mockReload).toHaveBeenCalled()
    expect(toastSpies.success).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByLabelText('สถานะ')).toBeNull())
    expect(screen.queryByText('save')).toBeNull()
  })

  it('save: closes the stale form even when the conflict reload rejects', async () => {
    const mockReload = vi.fn().mockRejectedValueOnce(new Error('reload failed'))
    updateRepairRequest.mockRejectedValueOnce(
      Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'RECORD_CONFLICT' })
    )
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-cas',
            request_no: 'REQ-CAS',
            status: 'APPROVED',
            cylinder_serial: 'CYL-CAS',
            technician_name: 'ช่างทดสอบ',
            updated_at: 'U1',
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={mockReload}
      />
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไข'))[0])
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'IN_PROGRESS' } })
    fireEvent.click(screen.getByText('save'))

    await waitFor(() => expect(screen.queryByLabelText('สถานะ')).toBeNull())
    expect(screen.queryByText('save')).toBeNull()
    expect(toastSpies.error).toHaveBeenCalledWith(
      'ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น',
      'กรุณาโหลดข้อมูลล่าสุดแล้วลองอีกครั้ง'
    )
    expect(mockReload).toHaveBeenCalled()
  })

  it('quick status: a stale status shows a conflict, reloads, and reports no success', async () => {
    const mockReload = vi.fn()
    updateRepairRequest.mockRejectedValueOnce({
      code: 'RECORD_CONFLICT',
      message: 'ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น',
    })
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-stale',
            request_no: 'REQ-STALE',
            status: 'APPROVED',
            cylinder_serial: 'CYL-S',
            technician_name: 'ช่างทดสอบ',
            updated_at: 'U1',
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={mockReload}
      />
    )

    fireEvent.click((await screen.findAllByText('REQ-STALE'))[0])
    const quickSelect = await screen.findByTitle('เปลี่ยนสถานะใบแจ้งซ่อมด่วน')
    fireEvent.change(quickSelect, { target: { value: 'IN_PROGRESS' } })

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        'r-stale',
        expect.objectContaining({
          status: 'IN_PROGRESS',
          problem_description: expect.stringContaining('status_history'),
        }),
        { expectedStatus: 'APPROVED', expectedUpdatedAt: 'U1' }
      )
    })
    await waitFor(() => {
      expect(toastSpies.error).toHaveBeenCalledWith(
        'ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น',
        'กรุณาโหลดข้อมูลล่าสุดแล้วลองอีกครั้ง'
      )
    })
    expect(mockReload).toHaveBeenCalled()
    expect(toastSpies.success).not.toHaveBeenCalled()
  })

  it('keeps multi-tech self options enabled when editing own COMPLEX repair and blocks saving busy tech toggled from EASY to COMPLEX', async () => {
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-multi',
            request_no: 'REQ-MULTI',
            status: 'IN_PROGRESS',
            repair_type: 'COMPLEX',
            cylinder_serial: 'CYL-1',
            machine_mc: 'MC-01',
            technician_name: 'ช่างหนึ่ง, ช่างสอง',
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[
          { Name: 'ช่างหนึ่ง', Status: 'ACTIVE' },
          { Name: 'ช่างสอง', Status: 'ACTIVE' },
          { Name: 'ช่างไม่ว่าง', Status: 'ACTIVE' },
        ]}
        passedJobs={[
          { id: 'w-busy', Job_ID: 'JOB-BUSY', MC: 'MC-99', Status: 'IN_PROGRESS', Technicians: 'ช่างไม่ว่าง' },
        ]}
      />
    )

    // Editing own multi-tech COMPLEX repair preserves both techs as selectable (not locked as busy)
    const editButtons = await screen.findAllByTitle('แก้ไข')
    fireEvent.click(editButtons[0])
    const opt1 = screen.getByRole('option', { name: /ช่างหนึ่ง \(ว่าง\)/ })
    const opt2 = screen.getByRole('option', { name: /ช่างสอง \(ว่าง\)/ })
    const optBusy = screen.getByRole('option', { name: /ช่างไม่ว่าง.*\[ไม่ว่าง\]/ })
    expect(opt1).not.toBeDisabled()
    expect(opt2).not.toBeDisabled()
    expect(optBusy).toBeDisabled()

    // Close edit modal, then test EASY -> pick busy tech -> switch to COMPLEX -> save blocked
    fireEvent.click(screen.getByText('cancel'))
    fireEvent.click(screen.getByText('แจ้งซ่อมใหม่'))
    fireEvent.change(screen.getByPlaceholderText('เลือกหรือพิมพ์ซีเรียล...'), { target: { value: 'CYL-NEW' } })
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'IN_PROGRESS' } })
    // Switch to EASY, select busy technician, then switch back to COMPLEX
    const typeSelect = screen.getByLabelText('ประเภทงาน')
    fireEvent.change(typeSelect, { target: { value: 'EASY' } })
    const techSelect = screen.getByLabelText('wo_th_tech')
    fireEvent.change(techSelect, { target: { value: 'ช่างไม่ว่าง' } })
    fireEvent.change(typeSelect, { target: { value: 'COMPLEX' } })

    fireEvent.click(screen.getByText('save'))
    await waitFor(() => {
      expect(createRepairRequest).not.toHaveBeenCalled()
    })
  })

  it('C4 & C5: clears stale completion duration hours on reopen and blocks resuming a paused COMPLEX repair when its tech is busy on another machine', async () => {
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-paused',
            request_no: 'REQ-PAUSED',
            status: 'WAITING_PARTS',
            repair_type: 'COMPLEX',
            cylinder_serial: 'CYL-P1',
            machine_mc: 'MC-01',
            technician_name: 'ช่างไม่ว่าง',
            created_at: '2026-06-01T10:00:00Z',
          },
          {
            id: 'r-reopen',
            request_no: 'REQ-REOPEN',
            status: 'COMPLETED',
            repair_type: 'COMPLEX',
            cylinder_serial: 'CYL-R1',
            machine_mc: 'MC-02',
            technician_name: 'ช่างว่าง',
            completed_at: '2026-06-02T12:00:00Z',
            completed_by: 'ช่างว่าง',
            gross_duration_hours: 12,
            sunday_duration_hours: 2,
            lost_duration_hours: 1,
            net_working_hours: 9,
            problem_description: encodeRepairProblemDescription('เข็มหัก', {
              Design: 'D1',
              interruption_logs: [{ id: 'I1', duration_hours: 1 }],
              gross_duration_hours: 12,
              sunday_duration_hours: 2,
              lost_duration_hours: 1,
              net_working_hours: 9,
            }),
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[
          { Name: 'ช่างไม่ว่าง', Status: 'ACTIVE' },
          { Name: 'ช่างว่าง', Status: 'ACTIVE' },
        ]}
        passedJobs={[
          { id: 'w-other', Job_ID: 'JOB-OTHER', MC: 'MC-99', Status: 'IN_PROGRESS', Technicians: 'ช่างไม่ว่าง' },
        ]}
      />
    )

    // 1. Resuming paused COMPLEX repair via quick dropdown is blocked when tech is busy elsewhere
    const pausedRows = await screen.findAllByText('REQ-PAUSED')
    fireEvent.click(pausedRows[0])
    fireEvent.change(await screen.findByLabelText('เปลี่ยนสถานะใบแจ้งซ่อม'), { target: { value: 'IN_PROGRESS' } })
    expect(updateRepairRequest).not.toHaveBeenCalled()

    // 2. Reopening COMPLETED repair clears stale duration metrics alongside completed_at/completed_by
    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /งานที่เสร็จแล้ว/ }))
    const reopenRows = await screen.findAllByText('REQ-REOPEN')
    fireEvent.click(reopenRows[0])
    fireEvent.change(await screen.findByLabelText('เปลี่ยนสถานะใบแจ้งซ่อม'), { target: { value: 'IN_PROGRESS' } })

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        'r-reopen',
        expect.objectContaining({
          status: 'IN_PROGRESS',
          completed_at: null,
          completed_by: null,
        }),
        { expectedStatus: 'COMPLETED' }
      )
    })
    // The duration columns do not exist: the clear must land in the PROD meta.
    const reopenPayload = updateRepairRequest.mock.calls.at(-1)[1]
    expect(reopenPayload).not.toHaveProperty('net_working_hours')
    const reopenMeta = JSON.parse(
      reopenPayload.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1]
    )
    expect(reopenMeta.net_working_hours).toBeUndefined()
    expect(reopenMeta.gross_duration_hours).toBeUndefined()
    expect(reopenMeta.sunday_duration_hours).toBeUndefined()
    expect(reopenMeta.lost_duration_hours).toBeUndefined()
    expect(reopenMeta.interruption_logs).toBeUndefined()
  })

  it('edit-modal save preserves completion meta, and an edit-modal reopen clears it', async () => {
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-edit',
            request_no: 'REQ-EDIT',
            status: 'COMPLETED',
            repair_type: 'COMPLEX',
            cylinder_serial: 'CYL-E1',
            machine_mc: 'MC-05',
            technician_name: 'ช่างว่าง',
            completed_at: '2026-06-02T12:00:00Z',
            completed_by: 'ช่างว่าง',
            problem_description: encodeRepairProblemDescription('เข็มหัก', {
              Design: 'D1',
              interruption_logs: [{ id: 'I1', duration_hours: 0.5 }],
              gross_duration_hours: 3,
              sunday_duration_hours: 0,
              lost_duration_hours: 0.5,
              net_working_hours: 2.5,
            }),
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[{ Name: 'ช่างว่าง', Status: 'ACTIVE' }]}
      />
    )

    const readMeta = (callIndex) => {
      const payload = updateRepairRequest.mock.calls[callIndex][1]
      return JSON.parse(payload.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
    }

    // Completed rows are hidden by the default filter.
    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /งานที่เสร็จแล้ว/ }))

    // 1. A typo-style save keeps the completion meta.
    fireEvent.click((await screen.findAllByTitle('แก้ไข'))[0])
    fireEvent.click(await screen.findByText('save'))
    await waitFor(() => expect(updateRepairRequest).toHaveBeenCalledTimes(1))
    const preserved = readMeta(0)
    expect(preserved.net_working_hours).toBe(2.5)
    expect(preserved.gross_duration_hours).toBe(3)
    expect(preserved.sunday_duration_hours).toBe(0)
    expect(preserved.lost_duration_hours).toBe(0.5)
    expect(preserved.interruption_logs).toEqual([{ id: 'I1', duration_hours: 0.5 }])

    // 2. Reopening the same repair clears them.
    fireEvent.click((await screen.findAllByTitle('แก้ไข'))[0])
    fireEvent.change(await screen.findByLabelText('สถานะ'), { target: { value: 'IN_PROGRESS' } })
    fireEvent.click(screen.getByText('save'))
    await waitFor(() => expect(updateRepairRequest).toHaveBeenCalledTimes(2))
    const cleared = readMeta(1)
    expect(cleared.net_working_hours).toBeUndefined()
    expect(cleared.gross_duration_hours).toBeUndefined()
    expect(cleared.sunday_duration_hours).toBeUndefined()
    expect(cleared.lost_duration_hours).toBeUndefined()
    expect(cleared.interruption_logs).toBeUndefined()
  })

  it('blocks a duplicate request_no on edit instead of cross-linking two repairs', async () => {
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-a', request_no: 'REQ-A', status: 'IN_PROGRESS', repair_type: 'COMPLEX',
            cylinder_serial: 'CYL-A', machine_mc: 'MC-01', technician_name: 'ช่างว่าง',
            created_at: '2026-06-01T10:00:00Z',
          },
          {
            id: 'r-b', request_no: 'REQ-B', status: 'IN_PROGRESS', repair_type: 'COMPLEX',
            cylinder_serial: 'CYL-B', machine_mc: 'MC-02', technician_name: 'ช่างว่าง',
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[{ Name: 'ช่างว่าง', Status: 'ACTIVE' }]}
      />
    )

    fireEvent.click((await screen.findAllByTitle('แก้ไข'))[0])
    const noInput = await screen.findByLabelText('เลขที่ใบแจ้งซ่อม')
    fireEvent.change(noInput, { target: { value: 'REQ-B' } })
    fireEvent.click(screen.getByText('save'))

    await waitFor(() => {
      expect(toastSpies.error).toHaveBeenCalledWith(
        'เลขที่ใบแจ้งซ่อมซ้ำ',
        expect.stringContaining('REQ-B')
      )
    })
    expect(updateRepairRequest).not.toHaveBeenCalled()
  })

  it('keeps completion meta on a quick-status transition that does not reopen', async () => {
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-active',
            request_no: 'REQ-ACTIVE',
            status: 'IN_PROGRESS',
            repair_type: 'COMPLEX',
            cylinder_serial: 'CYL-A1',
            machine_mc: 'MC-04',
            technician_name: 'ช่างว่าง',
            problem_description: encodeRepairProblemDescription('เข็มหัก', {
              Design: 'D1',
              interruption_logs: [{ id: 'I1', duration_hours: 0.5 }],
              gross_duration_hours: 3,
              sunday_duration_hours: 0,
              lost_duration_hours: 0.5,
              net_working_hours: 2.5,
            }),
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[{ Name: 'ช่างว่าง', Status: 'ACTIVE' }]}
      />
    )

    fireEvent.click((await screen.findAllByText('REQ-ACTIVE'))[0])
    fireEvent.change(await screen.findByLabelText('เปลี่ยนสถานะใบแจ้งซ่อม'), { target: { value: 'WAITING_PARTS' } })

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalled()
    })
    const payload = updateRepairRequest.mock.calls.at(-1)[1]
    const meta = JSON.parse(payload.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
    expect(meta.net_working_hours).toBe(2.5)
    expect(meta.gross_duration_hours).toBe(3)
    expect(meta.sunday_duration_hours).toBe(0)
    expect(meta.lost_duration_hours).toBe(0.5)
    expect(meta.interruption_logs).toEqual([{ id: 'I1', duration_hours: 0.5 }])
  })

  it('A-18 regression: edit modal reopening CANCELLED-after-COMPLETED repair clears stale completion metrics', async () => {
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-cancel-reopen',
            request_no: 'REQ-CANCEL-REOPEN',
            status: 'CANCELLED',
            repair_type: 'COMPLEX',
            cylinder_serial: 'CYL-CR1',
            machine_mc: 'MC-06',
            technician_name: 'ช่างว่าง',
            completed_at: '2026-06-02T12:00:00Z',
            completed_by: 'ช่างว่าง',
            problem_description: encodeRepairProblemDescription('เข็มหัก', {
              Design: 'D2',
              interruption_logs: [{ id: 'I2', duration_hours: 1 }],
              gross_duration_hours: 12,
              sunday_duration_hours: 2,
              lost_duration_hours: 1,
              net_working_hours: 9,
            }),
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[{ Name: 'ช่างว่าง', Status: 'ACTIVE' }]}
        passedJobs={[]}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /งานที่เสร็จแล้ว/ }))
    const rows = await screen.findAllByText('REQ-CANCEL-REOPEN')
    expect(rows.length).toBeGreaterThan(0)
    fireEvent.click((await screen.findAllByTitle('แก้ไข'))[0])
    fireEvent.change(await screen.findByLabelText('สถานะ'), { target: { value: 'IN_PROGRESS' } })
    fireEvent.click(screen.getByText('save'))

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        'r-cancel-reopen',
        expect.objectContaining({
          status: 'IN_PROGRESS',
          completed_at: null,
          completed_by: null,
        })
      )
    })
    const payload = updateRepairRequest.mock.calls.at(-1)[1]
    const meta = JSON.parse(payload.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
    expect(meta.net_working_hours).toBeUndefined()
    expect(meta.gross_duration_hours).toBeUndefined()
    expect(meta.sunday_duration_hours).toBeUndefined()
    expect(meta.lost_duration_hours).toBeUndefined()
    expect(meta.interruption_logs).toBeUndefined()
  })

  it('A-18 regression: quick status reopening CANCELLED-after-COMPLETED repair clears stale completion metrics', async () => {
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-cancel-quick',
            request_no: 'REQ-CANCEL-QUICK',
            status: 'CANCELLED',
            repair_type: 'COMPLEX',
            cylinder_serial: 'CYL-CQ1',
            machine_mc: 'MC-07',
            technician_name: 'ช่างว่าง',
            completed_at: '2026-06-02T12:00:00Z',
            completed_by: 'ช่างว่าง',
            problem_description: encodeRepairProblemDescription('เข็มหัก', {
              Design: 'D3',
              interruption_logs: [{ id: 'I3', duration_hours: 1 }],
              gross_duration_hours: 12,
              sunday_duration_hours: 2,
              lost_duration_hours: 1,
              net_working_hours: 9,
            }),
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[{ Name: 'ช่างว่าง', Status: 'ACTIVE' }]}
        passedJobs={[]}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /งานที่เสร็จแล้ว/ }))
    const rows = await screen.findAllByText('REQ-CANCEL-QUICK')
    fireEvent.click(rows[0])
    fireEvent.change(await screen.findByLabelText('เปลี่ยนสถานะใบแจ้งซ่อม'), { target: { value: 'IN_PROGRESS' } })

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        'r-cancel-quick',
        expect.objectContaining({
          status: 'IN_PROGRESS',
          completed_at: null,
          completed_by: null,
        }),
        { expectedStatus: 'CANCELLED' }
      )
    })
    const payload = updateRepairRequest.mock.calls.at(-1)[1]
    const meta = JSON.parse(payload.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
    expect(meta.net_working_hours).toBeUndefined()
    expect(meta.gross_duration_hours).toBeUndefined()
    expect(meta.sunday_duration_hours).toBeUndefined()
    expect(meta.lost_duration_hours).toBeUndefined()
    expect(meta.interruption_logs).toBeUndefined()
  })

  it('A-18 characterization: reopening CANCELLED repair that never completed keeps existing interruption meta', async () => {
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-cancel-never-done',
            request_no: 'REQ-CANCEL-OPEN',
            status: 'CANCELLED',
            repair_type: 'COMPLEX',
            cylinder_serial: 'CYL-CO1',
            machine_mc: 'MC-08',
            technician_name: 'ช่างว่าง',
            problem_description: encodeRepairProblemDescription('เข็มหัก', {
              Design: 'D4',
              interruption_logs: [{ id: 'I4', duration_hours: 0.5 }],
            }),
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[{ Name: 'ช่างว่าง', Status: 'ACTIVE' }]}
        passedJobs={[]}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /งานที่เสร็จแล้ว/ }))
    const rows = await screen.findAllByText('REQ-CANCEL-OPEN')
    fireEvent.click(rows[0])
    fireEvent.change(await screen.findByLabelText('เปลี่ยนสถานะใบแจ้งซ่อม'), { target: { value: 'IN_PROGRESS' } })

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalled()
    })
    const payload = updateRepairRequest.mock.calls.at(-1)[1]
    expect(payload).not.toHaveProperty('completed_at')
    expect(payload).not.toHaveProperty('completed_by')
    const meta = JSON.parse(payload.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
    expect(meta.interruption_logs).toEqual([{ id: 'I4', duration_hours: 0.5 }])
  })
})

describe('A-03 direct RepairRequests technician locks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    claimTechnicianLocks.mockReset().mockResolvedValue({
      ok: true,
      claimed: [],
      newlyClaimed: [],
      alreadyOwned: [],
      leaseId: 'lease-test',
      expiresAt: null,
    })
    commitTechnicianLocks.mockReset().mockResolvedValue({ ok: true, committed: [] })
    releaseTechnicianLocks.mockReset().mockResolvedValue({ ok: true, released: 0 })
    updateRepairRequest.mockReset().mockImplementation(async (id, payload) => ({
      ok: true,
      data: { id, ...payload },
    }))
    createRepairRequest.mockReset().mockImplementation(async (payload) => ({
      ok: true,
      data: { id: 'new-1', ...payload },
    }))
    window.confirm = vi.fn(() => true)
  })

  const renderAssigned = (record) => render(
    <RepairRequests
      passedRepairRequests={[record]}
      passedRepairsLoading={false}
      passedReloadRepairs={vi.fn()}
      passedTechnicians={[{ Name: 'ช่างทดสอบ', Status: 'ACTIVE' }]}
      passedJobs={[]}
    />
  )

  it('quick status claims a REPAIR lock before the active update and commits after', async () => {
    renderAssigned({
      id: 'r-lock-quick',
      request_no: 'REQ-LOCK-Q',
      status: 'APPROVED',
      repair_type: 'COMPLEX',
      technician_name: 'ช่างทดสอบ',
      machine_mc: 'MC-10',
      updated_at: 'U1',
    })

    fireEvent.click((await screen.findAllByText('REQ-LOCK-Q'))[0])
    const select = await screen.findByTitle('เปลี่ยนสถานะใบแจ้งซ่อมด่วน')
    fireEvent.change(select, { target: { value: 'IN_PROGRESS' } })

    await waitFor(() => {
      expect(commitTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
        holderType: 'REPAIR',
        holderId: 'r-lock-quick',
        leaseId: 'lease-test',
        techs: ['ช่างทดสอบ'],
      }))
    })
    expect(claimTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'REPAIR',
      holderId: 'r-lock-quick',
      techs: ['ช่างทดสอบ'],
    }))
    expect(claimTechnicianLocks.mock.invocationCallOrder[0]).toBeLessThan(
      updateRepairRequest.mock.invocationCallOrder[0]
    )
    expect(updateRepairRequest.mock.invocationCallOrder[0]).toBeLessThan(
      commitTechnicianLocks.mock.invocationCallOrder[0]
    )
    expect(releaseTechnicianLocks).not.toHaveBeenCalled()
  })

  it('quick status leaving an active repair releases committed REPAIR locks after the update', async () => {
    renderAssigned({
      id: 'r-lock-done',
      request_no: 'REQ-LOCK-D',
      status: 'IN_PROGRESS',
      repair_type: 'COMPLEX',
      technician_name: 'ช่างทดสอบ',
      machine_mc: 'MC-11',
      updated_at: 'U2',
    })

    fireEvent.click((await screen.findAllByText('REQ-LOCK-D'))[0])
    const select = await screen.findByTitle('เปลี่ยนสถานะใบแจ้งซ่อมด่วน')
    fireEvent.change(select, { target: { value: 'COMPLETED' } })

    await waitFor(() => {
      expect(releaseTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
        holderType: 'REPAIR',
        holderId: 'r-lock-done',
        leaseId: null,
      }))
    })
    expect(updateRepairRequest).toHaveBeenCalled()
    expect(updateRepairRequest.mock.invocationCallOrder[0]).toBeLessThan(
      releaseTechnicianLocks.mock.invocationCallOrder[0]
    )
    expect(claimTechnicianLocks).not.toHaveBeenCalled()
    expect(commitTechnicianLocks).not.toHaveBeenCalled()
  })

  it('edit save claims a REPAIR lock before the active update and commits after it loads', async () => {
    renderAssigned({
      id: 'r-lock-submit',
      request_no: 'REQ-LOCK-S',
      status: 'APPROVED',
      repair_type: 'COMPLEX',
      technician_name: 'ช่างทดสอบ',
      cylinder_serial: 'CYL-LOCK-S',
      machine_mc: 'MC-12',
      updated_at: 'U3',
    })

    const editButtons = await screen.findAllByTitle('แก้ไข')
    fireEvent.click(editButtons[0])
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'IN_PROGRESS' } })
    fireEvent.click(screen.getByText('save'))

    await waitFor(() => {
      expect(commitTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
        holderType: 'REPAIR',
        holderId: 'r-lock-submit',
        leaseId: 'lease-test',
        techs: ['ช่างทดสอบ'],
      }))
    })
    expect(claimTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'REPAIR',
      holderId: 'r-lock-submit',
      techs: ['ช่างทดสอบ'],
    }))
    expect(claimTechnicianLocks.mock.invocationCallOrder[0]).toBeLessThan(
      updateRepairRequest.mock.invocationCallOrder[0]
    )
    expect(updateRepairRequest.mock.invocationCallOrder[0]).toBeLessThan(
      commitTechnicianLocks.mock.invocationCallOrder[0]
    )
  })

  it('create renumbers request_no: releases the old lease and claims/commits the saved row', async () => {
    claimTechnicianLocks
      .mockResolvedValueOnce({ ok: true, claimed: [], newlyClaimed: [], alreadyOwned: [], leaseId: 'lease-old', expiresAt: null })
      .mockResolvedValueOnce({ ok: true, claimed: [], newlyClaimed: [], alreadyOwned: [], leaseId: 'lease-new', expiresAt: null })
    createRepairRequest.mockResolvedValueOnce({
      ok: true,
      data: {
        id: 'new-renum',
        request_no: 'REQ-NEW-R',
        status: 'IN_PROGRESS',
        repair_type: 'COMPLEX',
        technician_name: 'ช่างทดสอบ',
        updated_at: 'U1',
      },
      requestNoReplaced: true,
      requestedRequestNo: 'REQ-OLD-R',
    })
    render(
      <RepairRequests
        passedRepairRequests={[]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[{ Name: 'ช่างทดสอบ', Status: 'ACTIVE' }]}
        passedJobs={[]}
      />
    )

    fireEvent.click(await screen.findByText('แจ้งซ่อมใหม่'))
    fireEvent.change(screen.getByPlaceholderText('เลือกหรือพิมพ์ซีเรียล...'), { target: { value: 'CYL-R' } })
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'IN_PROGRESS' } })
    fireEvent.change(screen.getByLabelText('เลขที่ใบแจ้งซ่อม'), { target: { value: 'REQ-OLD-R' } })
    fireEvent.change(screen.getByLabelText('wo_th_tech'), { target: { value: 'ช่างทดสอบ' } })
    fireEvent.click(screen.getByText('save'))

    await waitFor(() => {
      expect(commitTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
        holderType: 'REPAIR',
        holderId: 'new-renum',
        leaseId: 'lease-new',
        techs: ['ช่างทดสอบ'],
      }))
    })
    expect(releaseTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
      holderType: 'REPAIR',
      holderId: 'REQ-OLD-R',
      leaseId: 'lease-old',
      techs: ['ช่างทดสอบ'],
    }))
    expect(claimTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(claimTechnicianLocks.mock.calls[0][0]).toMatchObject({
      holderType: 'REPAIR',
      holderId: 'REQ-OLD-R',
      techs: ['ช่างทดสอบ'],
    })
    expect(claimTechnicianLocks.mock.calls[1][0]).toMatchObject({
      holderType: 'REPAIR',
      holderId: 'new-renum',
      techs: ['ช่างทดสอบ'],
    })
  })

  it('create commit failure rolls back the created repair and reports an error', async () => {
    commitTechnicianLocks.mockResolvedValue({ ok: false, unavailable: true, error: 'offline' })
    createRepairRequest.mockResolvedValueOnce({
      ok: true,
      data: {
        id: 'new-fail',
        request_no: 'REQ-NEW-F',
        status: 'IN_PROGRESS',
        repair_type: 'COMPLEX',
        technician_name: 'ช่างทดสอบ',
        updated_at: 'U1',
      },
      requestNoReplaced: false,
    })
    render(
      <RepairRequests
        passedRepairRequests={[]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[{ Name: 'ช่างทดสอบ', Status: 'ACTIVE' }]}
        passedJobs={[]}
      />
    )

    fireEvent.click(await screen.findByText('แจ้งซ่อมใหม่'))
    fireEvent.change(screen.getByPlaceholderText('เลือกหรือพิมพ์ซีเรียล...'), { target: { value: 'CYL-F' } })
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'IN_PROGRESS' } })
    fireEvent.change(screen.getByLabelText('wo_th_tech'), { target: { value: 'ช่างทดสอบ' } })
    fireEvent.click(screen.getByText('save'))

    await waitFor(() => {
      expect(toastSpies.error).toHaveBeenCalledWith(
        'ยืนยันการล็อกช่างไม่สำเร็จ',
        expect.any(String)
      )
    })
    expect(commitTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(toastSpies.success).not.toHaveBeenCalled()
  })

  it('BN-6 regression: create commit unavailable releases the pending lease after rollback succeeds', async () => {
    commitTechnicianLocks.mockResolvedValue({ ok: false, unavailable: true, error: 'offline' })
    createRepairRequest.mockResolvedValueOnce({
      ok: true,
      data: {
        id: 'new-unavailable',
        request_no: 'REQ-NEW-U',
        status: 'IN_PROGRESS',
        repair_type: 'COMPLEX',
        technician_name: 'ช่างทดสอบ',
        updated_at: 'U1',
      },
      requestNoReplaced: false,
    })
    render(
      <RepairRequests
        passedRepairRequests={[]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
        passedTechnicians={[{ Name: 'ช่างทดสอบ', Status: 'ACTIVE' }]}
        passedJobs={[]}
      />
    )

    fireEvent.click(await screen.findByText('แจ้งซ่อมใหม่'))
    fireEvent.change(screen.getByPlaceholderText('เลือกหรือพิมพ์ซีเรียล...'), { target: { value: 'CYL-U' } })
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'IN_PROGRESS' } })
    fireEvent.change(screen.getByLabelText('wo_th_tech'), { target: { value: 'ช่างทดสอบ' } })
    fireEvent.click(screen.getByText('save'))

    await waitFor(() => {
      expect(releaseTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
        holderType: 'REPAIR',
        holderId: 'new-unavailable',
        techs: ['ช่างทดสอบ'],
        leaseId: 'lease-test',
      }))
    })
    expect(commitTechnicianLocks).toHaveBeenCalledTimes(2)
    expect(toastSpies.error).toHaveBeenCalledWith('ยืนยันการล็อกช่างไม่สำเร็จ', expect.any(String))
    expect(toastSpies.success).not.toHaveBeenCalled()
  })

  it('delete releases committed REPAIR locks after the cascade delete succeeds', async () => {
    renderAssigned({
      id: 'r-lock-del',
      request_no: 'REQ-LOCK-X',
      status: 'IN_PROGRESS',
      repair_type: 'COMPLEX',
      technician_name: 'ช่างทดสอบ',
      updated_at: 'U4',
    })

    const deleteButtons = await screen.findAllByTitle('ลบ')
    fireEvent.click(deleteButtons[0])

    await waitFor(() => {
      expect(releaseTechnicianLocks).toHaveBeenCalledWith(expect.objectContaining({
        holderType: 'REPAIR',
        holderId: 'r-lock-del',
        leaseId: null,
      }))
    })
  })
})

describe('RepairRequests quickRepairStatus CAS version (A-09)', () => {
  it('passes the live updated_at as a CAS guard on a quick status change', async () => {
    render(
      <RepairRequests
        passedRepairRequests={[
          {
            id: 'r-quick-cas',
            request_no: 'REQ-Q-CAS',
            status: 'PENDING',
            machine_mc: 'MC-09',
            problem_description: 'เข็มหัก',
            updated_at: 'U1',
            created_at: '2026-06-01T10:00:00Z',
          },
        ]}
        passedRepairsLoading={false}
        passedReloadRepairs={vi.fn()}
      />
    )

    fireEvent.click((await screen.findAllByText('REQ-Q-CAS'))[0])
    const quickSelect = await screen.findByTitle('เปลี่ยนสถานะใบแจ้งซ่อมด่วน')
    fireEvent.change(quickSelect, { target: { value: 'IN_PROGRESS' } })

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        'r-quick-cas',
        expect.objectContaining({ status: 'WAITING_TECH' }),
        { expectedStatus: 'PENDING', expectedUpdatedAt: 'U1' }
      )
    })
  })
})
