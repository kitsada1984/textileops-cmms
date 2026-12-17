import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { WorkOrdersInterruptionModal } from './WorkOrdersInterruptionModal'
import * as repairLifecycle from '../../modules/repair/repairLifecycle'

vi.mock('../../modules/repair/repairLifecycle', async (importOriginal) => {
  const mod = await importOriginal()
  return {
    ...mod,
    approveRepairRequest: vi.fn(mod.approveRepairRequest),
    syncRepairWorkOrderRecord: vi.fn(mod.syncRepairWorkOrderRecord),
  }
})

// Characterization: lock the interruption modal exactly as WorkOrders rendered it.
const interruptionJob = {
  id: 'job-1',
  Job_ID: 'JOB-001',
  Status: 'IN_PROGRESS',
  MC: 'MC-01',
  Technicians: 'ช่างสมชาย, ช่างวิชัย',
}

function renderModal(over = {}) {
  const handlers = {
    interruptionModalOpen: true,
    interruptionJob,
    setInterruptionModalOpen: vi.fn(),
    interruptionTaskName: 'ไปขึ้นด้าย',
    setInterruptionTaskName: vi.fn(),
    interruptionManualMins: '',
    setInterruptionManualMins: vi.fn(),
    interruptionManualNotes: '',
    setInterruptionManualNotes: vi.fn(),
    showManualAdd: false,
    setShowManualAdd: vi.fn(),
    handleAddManualInterruption: vi.fn(),
    handleDeleteInterruption: vi.fn(),
    handleStartInterruption: vi.fn(),
    handleStopInterruption: vi.fn(),
    getJobInterruptions: () => [],
    QUICK_INTERRUPTION_PRESETS: [{ value: 'รอวัตถุดิบ', label: 'รอวัตถุดิบ' }],
    allJobs: [],
    technicians: [{ Name: 'ช่างสมชาย' }, { Name: 'ช่างวิชัย' }, { Name: 'ช่างทดสอบ' }],
    onOpenCreateWorkOrder: vi.fn(),
    ...over,
  }
  const view = render(<WorkOrdersInterruptionModal {...handlers} />)
  return {
    ...handlers,
    rerender: (nextOver = {}) => view.rerender(<WorkOrdersInterruptionModal {...handlers} {...nextOver} />),
  }
}

describe('WorkOrdersInterruptionModal characterization & technician pulling', () => {
  it('shows the interruption title and assigned technicians', () => {
    renderModal()
    expect(screen.getByText('⏸️ บันทึกงานแทรก & เวลาที่สูญเสียไป (Interruption Tracking)')).toBeInTheDocument()
    expect(screen.getAllByText('ช่างสมชาย, ช่างวิชัย').length).toBeGreaterThan(0)
  })

  it('routes the live-start action in presets tab with selected technicians and noTechRemaining flag', () => {
    const h = renderModal()
    fireEvent.click(screen.getByText('⏸️ เริ่มจับเวลางานแทรกทันที (Auto Timestamp)'))
    expect(h.handleStartInterruption).toHaveBeenCalledWith(
      'ไปขึ้นด้าย',
      expect.objectContaining({
        selectedTechs: ['ช่างสมชาย', 'ช่างวิชัย'],
        noTechRemaining: true,
      })
    )
  })

  it('renders nothing when closed', () => {
    renderModal({ interruptionModalOpen: false, interruptionJob: null })
    expect(screen.queryByText('⏸️ บันทึกงานแทรก & เวลาที่สูญเสียไป (Interruption Tracking)')).not.toBeInTheDocument()
  })

  it('closes through the modal X button', () => {
    const h = renderModal()
    fireEvent.click(screen.getByTitle('ปิดหน้าต่าง'))
    expect(h.setInterruptionModalOpen).toHaveBeenCalledWith(false)
  })

  it('switches to create new work order tab and triggers onOpenCreateWorkOrder & timer start', () => {
    const h = renderModal()

    // Switch to create_new tab
    const createTabBtn = screen.getByRole('button', { name: /งานใหม่/i })
    fireEvent.click(createTabBtn)

    expect(screen.getByText('เปิดใบสั่งงานใหม่สำหรับงานแทรกนี้')).toBeInTheDocument()

    // Fill in target machine and details
    const mcInput = screen.getByPlaceholderText(/เช่น DP-341M/i)
    const detailInput = screen.getByPlaceholderText(/เช่น เส้นด้ายติดขัด/i)

    fireEvent.change(mcInput, { target: { value: 'MC-99' } })
    fireEvent.change(detailInput, { target: { value: 'ลูกปืนแตก' } })

    // Click 'เริ่มจับเวลางานแทรก & เปิดใบงานใหม่'
    const submitBtn = screen.getByRole('button', { name: /เริ่มจับเวลางานแทรก & เปิดใบงานใหม่/i })
    fireEvent.click(submitBtn)

    expect(h.handleStartInterruption).toHaveBeenCalledWith(
      expect.stringContaining('[งานแทรกเปิดใบงานใหม่] เครื่อง MC-99: ลูกปืนแตก'),
      expect.objectContaining({
        selectedTechs: ['ช่างสมชาย', 'ช่างวิชัย'],
        noTechRemaining: true,
      })
    )
    expect(h.onOpenCreateWorkOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        mc: 'MC-99',
        comment: expect.stringContaining('งานแทรกระหว่างทำใบงาน JOB-001'),
        selectedTechs: ['ช่างสมชาย', 'ช่างวิชัย'],
      })
    )
  })

  it('supports opening create work order form without starting timer', () => {
    const h = renderModal()

    // Switch to create_new tab
    fireEvent.click(screen.getByRole('button', { name: /งานใหม่/i }))

    const openOnlyBtn = screen.getByRole('button', { name: /เปิดฟอร์มสร้างใบงานโดยไม่จับเวลา/i })
    fireEvent.click(openOnlyBtn)

    expect(h.handleStartInterruption).not.toHaveBeenCalled()
    expect(h.onOpenCreateWorkOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        mc: '',
        comment: 'งานแทรกระหว่างทำใบงาน JOB-001',
        selectedTechs: ['ช่างสมชาย', 'ช่างวิชัย'],
      })
    )
  })

  it('renders mode tabs "งานค้าง", "งานใหม่", and "งานด่วน" with equal height (40px) and 3-column equal grid', () => {
    renderModal()

    const pendingBtn = screen.getByRole('button', { name: 'งานค้าง' })
    const createNewBtn = screen.getByRole('button', { name: 'งานใหม่' })
    const presetsBtn = screen.getByRole('button', { name: 'งานด่วน' })

    expect(pendingBtn).toBeInTheDocument()
    expect(createNewBtn).toBeInTheDocument()
    expect(presetsBtn).toBeInTheDocument()

    // Equal height contract: 40px
    expect(pendingBtn.style.height).toBe('40px')
    expect(createNewBtn.style.height).toBe('40px')
    expect(presetsBtn.style.height).toBe('40px')

    // Equal width contract: 3-column grid container
    const container = pendingBtn.parentElement
    expect(container.className).toContain('grid-cols-3')

    // Equal font size and single-row nowrap contract
    expect(pendingBtn.className).toContain('text-[11px]')
    expect(createNewBtn.className).toContain('text-[11px]')
    expect(presetsBtn.className).toContain('text-[11px]')
    expect(pendingBtn.className).toContain('whitespace-nowrap')
    expect(createNewBtn.className).toContain('whitespace-nowrap')
    expect(presetsBtn.className).toContain('whitespace-nowrap')
  })

  it('displays pending machine tasks from other jobs and allows one-click immediate timer start', () => {
    const sampleJobs = [
      { id: 'job-1', Job_ID: 'JOB-001', Status: 'IN_PROGRESS', MC: 'MC-01', Technicians: 'ช่างสมชาย' }, // current job (excluded)
      { id: 'job-2', Job_ID: 'JOB-002', Status: 'IN_PROGRESS', MC: 'MC-02', ProblemCause: 'เข็มหัก', JobType: 'REPAIR' },
      { id: 'job-3', Job_ID: 'JOB-003', Status: 'WAITING', MC: 'MC-03', ProblemCause: 'PM ประจำเดือน', JobType: 'PM' },
    ]

    const h = renderModal({ allJobs: sampleJobs })

    // When pending tasks exist, it auto-defaults to pending tab
    expect(screen.getByText(/เลือกจากเครื่องที่มีงานค้างในระบบทุกประเภท/i)).toBeInTheDocument()
    expect(screen.getByText('MC-02')).toBeInTheDocument()
    expect(screen.getByText('MC-03')).toBeInTheDocument()

    // Click 'เริ่มจับเวลาทันที' on MC-02 task
    const startImmediateBtns = screen.getAllByRole('button', { name: /เริ่มจับเวลาทันที/i })
    expect(startImmediateBtns.length).toBeGreaterThan(0)
    fireEvent.click(startImmediateBtns[0])

    expect(h.handleStartInterruption).toHaveBeenCalledWith(
      '[งานแทรก] MC-02: ใบงาน JOB-002 (เข็มหัก)',
      expect.objectContaining({
        selectedTechs: ['ช่างสมชาย', 'ช่างวิชัย'],
        noTechRemaining: true,
        targetTask: expect.objectContaining({ mc: 'MC-02' }),
      })
    )
  })

  it('renders active running interruption with details, technician list, and resume or return to pool buttons', () => {
    const activeInt = {
      id: 'INT-ACTIVE-1',
      task_name: 'ไปช่วยงานด่วนเครื่อง 102',
      technicians: ['ช่างสมชาย', 'ช่างวิชัย'],
      no_tech_remaining: true,
      start_time: new Date(Date.now() - 30 * 60000).toISOString(),
      is_active: true,
    }

    const h = renderModal({
      getJobInterruptions: () => [activeInt],
    })

    // Active interruption banner
    expect(screen.getByText(/กำลังทำงานแทรก: “ไปช่วยงานด่วนเครื่อง 102”/i)).toBeInTheDocument()
    expect(screen.getAllByText('ช่างสมชาย, ช่างวิชัย').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText(/ไม่มีช่างอยู่ \(หยุดนับเวลาทำงานสุทธิ\)/i)).toBeInTheDocument()
    expect(screen.getByText(/สถานะ: ช่างยังไม่กลับมา/i)).toBeInTheDocument()

    // Resume button (return to job)
    const returnToJobBtn = screen.getByRole('button', { name: /(คืนช่างเข้างานเดิม|ช่างกลับมาทำงานเดิม)/i })
    fireEvent.click(returnToJobBtn)
    expect(h.handleStopInterruption).toHaveBeenCalledWith('INT-ACTIVE-1', { returnTechsToJob: true })

    // Return to central pool button
    const returnToPoolBtn = screen.getByRole('button', { name: /ส่งช่างคืนส่วนกลาง/i })
    fireEvent.click(returnToPoolBtn)
    expect(h.handleStopInterruption).toHaveBeenCalledWith('INT-ACTIVE-1', { returnTechsToJob: false })
  })

  it('passes selected jobType (PM / DESIGN / SETUP) from create_new card and presets tab', () => {
    const h = renderModal()

    // Presets tab: pick PM target pill
    fireEvent.click(screen.getByRole('button', { name: /🧹 PM/i }))
    fireEvent.click(screen.getByText('⏸️ เริ่มจับเวลางานแทรกทันที (Auto Timestamp)'))
    expect(h.handleStartInterruption).toHaveBeenCalledWith(
      'ไปขึ้นด้าย',
      expect.objectContaining({
        targetJobType: 'PM',
      })
    )

    // Switch to create_new tab and pick SETUP
    fireEvent.click(screen.getByRole('button', { name: /งานใหม่/i }))
    fireEvent.click(screen.getByRole('button', { name: /⚙️ เตรียมเครื่อง/i }))
    fireEvent.change(screen.getByPlaceholderText(/เช่น DP-341M/i), { target: { value: 'MC-88' } })
    fireEvent.click(screen.getByRole('button', { name: /เริ่มจับเวลางานแทรก & เปิดใบงานใหม่/i }))

    expect(h.handleStartInterruption).toHaveBeenLastCalledWith(
      expect.stringContaining('MC-88'),
      expect.objectContaining({
        targetJobType: 'SETUP',
      })
    )
    expect(h.onOpenCreateWorkOrder).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mc: 'MC-88',
        jobType: 'SETUP',
      })
    )
  })

  it('hides row delete button on active interruptions and keeps it only on completed interruptions (Option A)', () => {
    renderModal({
      canDelete: true,
      getJobInterruptions: () => [
        {
          id: 'INT-ACTIVE',
          task_name: 'งานแทรกกำลังทำ',
          technicians: ['ช่างสมชาย'],
          start_time: new Date(Date.now() - 10 * 60000).toISOString(),
          is_active: true,
        },
        {
          id: 'INT-DONE',
          task_name: 'งานแทรกที่จบแล้ว',
          technicians: ['ช่างวิชัย'],
          start_time: new Date(Date.now() - 40 * 60000).toISOString(),
          end_time: new Date(Date.now() - 20 * 60000).toISOString(),
          duration_minutes: 20,
          is_active: false,
        },
      ],
    })

    expect(screen.getByText('ใช้ปุ่มคืนช่างด้านบน')).toBeInTheDocument()
    expect(screen.getAllByTitle('ลบรายการนี้')).toHaveLength(1)
  })

  it('waits for async handleStartInterruption in create_new and aborts opening Create modal if it resolves falsy', async () => {
    const failingStart = vi.fn().mockResolvedValue(undefined)
    const h = renderModal({ handleStartInterruption: failingStart })

    fireEvent.click(screen.getByRole('button', { name: /งานใหม่/i }))
    fireEvent.change(screen.getByPlaceholderText(/เช่น DP-341M/i), { target: { value: 'MC-55' } })
    fireEvent.click(screen.getByRole('button', { name: /เริ่มจับเวลางานแทรก & เปิดใบงานใหม่/i }))

    await waitFor(() => {
      expect(failingStart).toHaveBeenCalledTimes(1)
    })
    expect(h.onOpenCreateWorkOrder).not.toHaveBeenCalled()

    cleanup()
    const okStart = vi.fn().mockResolvedValue('INT-OK-1')
    const h2 = renderModal({ handleStartInterruption: okStart })
    fireEvent.click(screen.getByRole('button', { name: /งานใหม่/i }))
    fireEvent.change(screen.getByPlaceholderText(/เช่น DP-341M/i), { target: { value: 'MC-66' } })
    fireEvent.click(screen.getByRole('button', { name: /เริ่มจับเวลางานแทรก & เปิดใบงานใหม่/i }))

    await waitFor(() => {
      expect(h2.onOpenCreateWorkOrder).toHaveBeenCalledWith(expect.objectContaining({ mc: 'MC-66' }))
    })
  })

  // BUG-007: the approve action may only target the log's own explicit
  // `target_req_id`; a machine match is display-only (routing-module rule).
  it('does not offer approve for a machine-matched PENDING repair without target_req_id', () => {
    renderModal({
      getJobInterruptions: () => [
        {
          id: 'INT-MACHINE-MATCH',
          task_name: 'ไปช่วยเครื่อง MC-01',
          technicians: ['ช่างสมชาย'],
          start_time: new Date(Date.now() - 10 * 60000).toISOString(),
          end_time: new Date(Date.now() - 5 * 60000).toISOString(),
          is_active: false,
        },
      ],
      repairRequests: [{ id: 'rr-1', request_no: 'RR-1', machine_mc: 'MC-01', status: 'PENDING' }],
    })

    expect(screen.getByText('⚠️ รออนุมัติงานซ่อม')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /กดอนุมัติงานแทรกทันที/i })).toBeNull()
  })

  it('approves the repair request named by an explicit target_req_id', async () => {
    vi.mocked(repairLifecycle.approveRepairRequest).mockClear()
    vi.mocked(repairLifecycle.approveRepairRequest).mockResolvedValueOnce({
      data: { id: 'rr-2', request_no: 'RR-2', machine_mc: 'MC-99', status: 'APPROVED', technician_name: 'ช่างสมชาย' },
    })
    vi.mocked(repairLifecycle.syncRepairWorkOrderRecord).mockResolvedValueOnce({ action: 'none' })

    renderModal({
      getJobInterruptions: () => [
        {
          id: 'INT-EXPLICIT-REQ',
          task_name: 'ซ่อม RR-2',
          technicians: ['ช่างสมชาย'],
          target_req_id: 'rr-2',
          start_time: new Date(Date.now() - 10 * 60000).toISOString(),
          end_time: new Date(Date.now() - 5 * 60000).toISOString(),
          is_active: false,
        },
      ],
      repairRequests: [{ id: 'rr-2', request_no: 'RR-2', machine_mc: 'MC-99', status: 'PENDING' }],
    })

    fireEvent.click(screen.getByRole('button', { name: /กดอนุมัติงานแทรกทันที/i }))

    await waitFor(() => {
      expect(repairLifecycle.approveRepairRequest).toHaveBeenCalledWith(
        'rr-2',
        expect.objectContaining({ status: 'APPROVED', technician_name: 'ช่างสมชาย' }),
        { expectedStatus: 'PENDING' }
      )
    })
  })

  it('residual: manual approve reports linked-WO sync failure instead of swallowing it as none', async () => {
    vi.mocked(repairLifecycle.approveRepairRequest).mockClear()
    vi.mocked(repairLifecycle.approveRepairRequest).mockResolvedValueOnce({
      data: { id: 'rr-sync-fail', request_no: 'RR-SYNC', machine_mc: 'MC-99', status: 'APPROVED', technician_name: 'ช่างสมชาย' },
    })
    vi.mocked(repairLifecycle.syncRepairWorkOrderRecord).mockReset()
      .mockRejectedValueOnce(new Error('linked WO down'))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const onRepairChanged = vi.fn()

    try {
      renderModal({
        getJobInterruptions: () => [
          {
            id: 'INT-SYNC-FAIL',
            task_name: 'ซ่อม RR-SYNC',
            technicians: ['ช่างสมชาย'],
            target_req_id: 'rr-sync-fail',
            start_time: new Date(Date.now() - 10 * 60000).toISOString(),
            end_time: new Date(Date.now() - 5 * 60000).toISOString(),
            is_active: false,
          },
        ],
        repairRequests: [{ id: 'rr-sync-fail', request_no: 'RR-SYNC', machine_mc: 'MC-99', status: 'PENDING' }],
        onRepairChanged,
      })

      fireEvent.click(screen.getByRole('button', { name: /กดอนุมัติงานแทรกทันที/i }))

      await waitFor(() => {
        expect(onRepairChanged).toHaveBeenCalledWith(expect.objectContaining({
          type: 'update',
          woSyncAction: 'failed',
          error: expect.any(Error),
        }))
      })
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Repair target WO sync failed'),
        expect.any(Error)
      )
    } finally {
      warnSpy.mockRestore()
    }
  })

  // BUG-032: a realtime technician-list update must not wipe the supervisor's
  // unsaved ticks while the modal is open.
  it('keeps the user technician selection when the live technician list changes while open', () => {
    const h = renderModal()

    // Deselect one assigned technician (the user's unsaved choice).
    fireEvent.click(screen.getByText('ช่างวิชัย'))

    h.rerender({
      interruptionJob: {
        ...interruptionJob,
        Technicians: 'ช่างสมชาย, ช่างวิชัย, ช่างทดสอบ',
        updated_at: '2026-12-14T00:00:00.000Z',
      },
    })

    fireEvent.click(screen.getByText('⏸️ เริ่มจับเวลางานแทรกทันที (Auto Timestamp)'))

    expect(h.handleStartInterruption).toHaveBeenCalledWith(
      'ไปขึ้นด้าย',
      expect.objectContaining({ selectedTechs: ['ช่างสมชาย'] })
    )
  })
})

describe('WorkOrdersInterruptionModal Round 4 fixes (BUG-040)', () => {
  it('passes the availability map to the fallback selector and disables a busy technician', () => {
    renderModal({
      interruptionJob: { ...interruptionJob, Technicians: '' },
      techAvailabilityMap: { 'ช่างทดสอบ': { isBusy: true, machineMc: 'MC-77' } },
    })

    const busyBtn = screen.getByText('ช่างทดสอบ').closest('button')
    expect(busyBtn).toBeDisabled()
    expect(screen.getByText('ช่างสมชาย').closest('button')).not.toBeDisabled()
  })
})
