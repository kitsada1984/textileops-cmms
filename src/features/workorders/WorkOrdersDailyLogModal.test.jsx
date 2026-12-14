import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { WorkOrdersDailyLogModal } from './WorkOrdersDailyLogModal'

// Characterization: lock the daily-progress modal exactly as WorkOrders rendered it.
const dailyLogJob = { id: 'job-1', Job_ID: 'JOB-001', Status: 'IN_PROGRESS', MC: 'GK1-01' }

function renderModal(over = {}) {
  const handlers = {
    dailyLogModalOpen: true, dailyLogJob, setDailyLogModalOpen: vi.fn(),
    dailyLogDate: '2026-11-06', setDailyLogDate: vi.fn(),
    dailyLogDetails: 'ตรวจสอบเครื่องตามแผน', setDailyLogDetails: vi.fn(),
    dailyLogHours: '', setDailyLogHours: vi.fn(),
    dailyLogStatus: 'IN_PROGRESS', setDailyLogStatus: vi.fn(),
    dailyLogTechs: [], setDailyLogTechs: vi.fn(),
    dailyLogSubmitting: false, cancellingJobSubmitting: false,
    handleSaveDailyLog: vi.fn(), handleDeleteDailyLog: vi.fn(), openCancelJobConfirm: vi.fn(),
    technicians: [], allJobs: [dailyLogJob], canEdit: true, canDelete: true, ...over,
  }
  render(<WorkOrdersDailyLogModal {...handlers} />)
  return handlers
}

describe('WorkOrdersDailyLogModal characterization', () => {
  it('shows the daily title with job id', () => {
    renderModal()

    expect(screen.getByText('อัปเดตความคืบหน้างานประจำวัน • JOB-001')).toBeInTheDocument()
  })

  it('routes the save action', () => {
    const h = renderModal()

    fireEvent.click(screen.getByRole('button', { name: /บันทึก/ }))
    expect(h.handleSaveDailyLog).toHaveBeenCalled()
  })

  it('locks the log date for non-admin', () => {
    renderModal({ canEditDate: false })

    expect(screen.getByDisplayValue('2026-11-06')).toBeDisabled()
  })

  it('frees the log date for admin', () => {
    renderModal({ canEditDate: true })

    expect(screen.getByDisplayValue('2026-11-06')).not.toBeDisabled()
  })

  it('routes the cancel-job shortcut', () => {
    const h = renderModal()

    fireEvent.click(screen.getByRole('button', { name: /ยกเลิก/ }))
    expect(h.openCancelJobConfirm).toHaveBeenCalled()
  })

  it('renders ปิด, ยกเลิก, and บันทึก with equal height (44px) and 3-column equal grid layout', () => {
    renderModal({ canEdit: true })

    const closeBtn = screen.getByRole('button', { name: 'ปิด' })
    const cancelBtn = screen.getByRole('button', { name: 'ยกเลิก' })
    const saveBtn = screen.getByRole('button', { name: 'บันทึก' })

    expect(closeBtn).toBeInTheDocument()
    expect(cancelBtn).toBeInTheDocument()
    expect(saveBtn).toBeInTheDocument()

    // Height contract: all 3 buttons have exact 44px style
    expect(closeBtn.style.height).toBe('44px')
    expect(cancelBtn.style.height).toBe('44px')
    expect(saveBtn.style.height).toBe('44px')

    // Width contract: all 3 buttons are inside grid-cols-3
    const container = closeBtn.parentElement
    expect(container.className).toContain('grid-cols-3')
  })

  it('renders nothing when closed', () => {
    renderModal({ dailyLogModalOpen: false, dailyLogJob: null })

    expect(screen.queryByText(/อัปเดตความคืบหน้างานประจำวัน/)).not.toBeInTheDocument()
  })

  it('closes through the modal X button', () => {
    const h = renderModal()

    fireEvent.click(screen.getByTitle('ปิดหน้าต่าง'))
    expect(h.setDailyLogModalOpen).toHaveBeenCalledWith(false)
  })

  it('BUG-019: an active row does not offer CANCELLED in the log status select', () => {
    renderModal()

    expect(screen.queryByRole('option', { name: /ยกเลิก/ })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: /กำลังทำ/ })).toBeInTheDocument()
  })

  it('BUG-019: a CANCELLED row keeps its current value visible but not re-selectable', () => {
    const cancelledJob = { ...dailyLogJob, Status: 'CANCELLED' }
    renderModal({ dailyLogJob: cancelledJob, allJobs: [cancelledJob], dailyLogStatus: 'CANCELLED' })

    const statusSelect = screen
      .getAllByRole('combobox')
      .find((select) => [...select.options].some((option) => option.value === 'CANCELLED'))
    expect(statusSelect).toBeDefined()
    expect(statusSelect.value).toBe('CANCELLED')
    expect(screen.getByRole('option', { name: /ยกเลิก/ })).toHaveAttribute('disabled')
    expect(screen.getByRole('option', { name: /กำลังทำ/ })).toBeInTheDocument()
  })

  it('BUG-018: an assigned technician whose registry name has a trailing space is selected and unassigns', () => {
    const setDailyLogTechs = vi.fn()
    renderModal({
      dailyLogTechs: ['ช.ต๋อง'],
      setDailyLogTechs,
      technicians: [{ id: 't1', Name: 'ช.ต๋อง ', Status: 'ACTIVE' }],
    })

    const btn = screen.getByText('ช.ต๋อง').closest('button')
    expect(btn).not.toBeDisabled()
    // Selected styling for the trimmed assignment.
    expect(btn.className).toContain('bg-indigo-600')

    fireEvent.click(btn)
    expect(setDailyLogTechs).toHaveBeenCalled()
    // The updater must remove the trimmed name, not append the raw registry name.
    const updater = setDailyLogTechs.mock.calls[0][0]
    expect(updater(['ช.ต๋อง'])).toEqual([])
  })

  it('OS-8: excludes inactive technicians via status/Active flags while keeping assigned ones', () => {
    renderModal({
      dailyLogTechs: [],
      technicians: [
        { id: 't1', Name: 'ช่างปกติ', Status: 'ACTIVE' },
        { id: 't2', Name: 'ช่างปิดstatus', Status: 'ACTIVE', status: 'INACTIVE' },
        { id: 't3', Name: 'ช่างปิดactive', Status: 'ACTIVE', Active: false },
      ],
    })
    expect(screen.getByText('ช่างปกติ')).toBeInTheDocument()
    expect(screen.queryByText('ช่างปิดstatus')).not.toBeInTheDocument()
    expect(screen.queryByText('ช่างปิดactive')).not.toBeInTheDocument()
  })
})

describe('BUG-048: CANCELLED row cannot select COMPLETED', () => {
  it('offers no COMPLETED option on a cancelled row', () => {
    const cancelledJob = { ...dailyLogJob, Status: 'CANCELLED' }
    renderModal({ dailyLogJob: cancelledJob, allJobs: [cancelledJob], dailyLogStatus: 'CANCELLED' })

    expect(screen.queryByRole('option', { name: /เสร็จสิ้น/ })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: /ยกเลิก/ })).toHaveAttribute('disabled')
    expect(screen.getByRole('option', { name: /กำลังทำ/ })).toBeInTheDocument()
  })
})


describe('BUG-072: daily-log modal shows the unknown-repair-list notice', () => {
  it('warns when the repair list failed to load', () => {
    renderModal({ repairsLoaded: false, repairsError: 'network down' })
    expect(screen.getByText(/โหลดรายการใบแจ้งซ่อมไม่ครบ/)).toBeInTheDocument()
  })

  it('does not warn when the repair list loaded', () => {
    renderModal({ repairsLoaded: true, repairsError: null })
    expect(screen.queryByText(/โหลดรายการใบแจ้งซ่อมไม่ครบ/)).not.toBeInTheDocument()
  })
})
