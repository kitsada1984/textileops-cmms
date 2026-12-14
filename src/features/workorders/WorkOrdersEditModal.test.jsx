import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { WorkOrdersEditModal } from './WorkOrdersEditModal'

// Characterization: lock the edit-job modal exactly as WorkOrders rendered it.
const editJob = { Job_ID: 'JOB-001', MC: 'GK1-01', KI: 'KI-1', Status: 'IN_PROGRESS', JobType: 'REPAIR' }

function renderModal(over = {}) {
  const handlers = {
    editModalOpen: true, editJob, editTechs: [], editSubmitting: false,
    setEditJob: vi.fn(), setEditModalOpen: vi.fn(), handleEditJob: vi.fn(),
    toggleEditTechSelection: vi.fn(), technicians: [], inUseMachines: [], matchedEditActiveMachine: null, ...over,
  }
  render(<WorkOrdersEditModal {...handlers} />)
  return handlers
}

describe('WorkOrdersEditModal characterization', () => {
  it('shows the edit title with job id', () => {
    renderModal()

    expect(screen.getByText('แก้ไขใบสั่งงาน JOB-001')).toBeInTheDocument()
  })

  it('edits the MC field', () => {
    const h = renderModal()
    const mc = screen.getByDisplayValue('GK1-01')

    fireEvent.change(mc, { target: { value: 'GK1-02' } })
    expect(h.setEditJob).toHaveBeenCalled()
  })

  it('routes the save action', () => {
    const h = renderModal()

    fireEvent.click(screen.getByText('บันทึกการแก้ไข'))
    expect(h.handleEditJob).toHaveBeenCalled()
  })

  it('renders nothing when closed', () => {
    renderModal({ editModalOpen: false, editJob: null })

    expect(screen.queryByText(/แก้ไขใบสั่งงาน/)).not.toBeInTheDocument()
  })

  it('closes through the modal X button', () => {
    const h = renderModal()

    fireEvent.click(screen.getByTitle('ปิดหน้าต่าง'))
    expect(h.setEditModalOpen).toHaveBeenCalledWith(false)
  })

  it('BUG-019: an active row keeps CANCELLED out of the edit status select', () => {
    renderModal()

    expect(screen.queryByRole('option', { name: /ยกเลิก/ })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: /กำลังทำ/ })).toBeInTheDocument()
  })

  it('BUG-019: a CANCELLED row keeps its current value visible but not re-selectable', () => {
    renderModal({ editJob: { ...editJob, Status: 'CANCELLED' } })

    const selects = screen.getAllByRole('combobox')
    expect(selects[selects.length - 1].value).toBe('CANCELLED')
    expect(screen.getByRole('option', { name: /ยกเลิก/ })).toHaveAttribute('disabled')
    expect(screen.getByRole('option', { name: /กำลังทำ/ })).toBeInTheDocument()
  })

  it('allows selecting a busy technician for transfer and displays transfer preview notice', () => {
    const toggleEditTechSelection = vi.fn()
    renderModal({
      editTechs: ['ช่างบี'],
      toggleEditTechSelection,
      technicians: [{ Name: 'ช่างเอ' }, { Name: 'ช่างบี' }],
      techAvailabilityMap: {
        ช่างเอ: { isBusy: false, machineMc: null },
        ช่างบี: { isBusy: true, machineMc: 'SA-301', source: 'WORK_ORDER', jobId: 'wo-1' },
      },
    })

    const busyBtn = screen.getByText('ช่างบี').closest('button')
    expect(busyBtn).not.toBeDisabled()
    expect(screen.getByTestId('edit-transfer-notice')).toHaveTextContent('ช่างบี (SA-301)')

    fireEvent.click(busyBtn)
    expect(toggleEditTechSelection).toHaveBeenCalledWith('ช่างบี')
  })

  it('BUG-018: an assigned technician whose registry name has a trailing space renders checked and unassigns', () => {
    const toggleEditTechSelection = vi.fn()
    renderModal({
      // `parseAssignedTechList` stores the trimmed name; the registry row keeps
      // the trailing space from the seed data.
      editTechs: ['ช.ต๋อง'],
      toggleEditTechSelection,
      technicians: [{ Name: 'ช.ต๋อง ', Status: 'ACTIVE' }],
    })

    const btn = screen.getByText('ช.ต๋อง').closest('button')
    expect(btn).not.toBeDisabled()
    // Checked styling, i.e. the assigned tech is not rendered as unselected.
    expect(btn.className).toContain('border-blue-500')

    fireEvent.click(btn)
    expect(toggleEditTechSelection).toHaveBeenCalledWith('ช.ต๋อง')
  })

  it('routes status dropdown changes through onEditStatusChange when provided', () => {
    const onEditStatusChange = vi.fn()
    const h = renderModal({ onEditStatusChange })
    const selects = screen.getAllByRole('combobox')
    const statusSelect = selects[selects.length - 1]

    fireEvent.change(statusSelect, { target: { value: 'WAITING_TECH' } })
    expect(onEditStatusChange).toHaveBeenCalledWith('WAITING_TECH')
    expect(h.setEditJob).not.toHaveBeenCalled()
  })

  it('marks statusTouched when the status select changes through the fallback setter', () => {
    const h = renderModal()
    const selects = screen.getAllByRole('combobox')
    const statusSelect = selects[selects.length - 1]

    fireEvent.change(statusSelect, { target: { value: 'WAITING_TECH' } })
    expect(h.setEditJob).toHaveBeenCalledWith(
      expect.objectContaining({ statusTouched: true, Status: 'WAITING_TECH' })
    )
  })

  it('auto-defaults empty DateEnd when admin edits EndTime first', () => {
    const h = renderModal({
      editJob: {
        Job_ID: 'WO-TIME-1',
        MC: 'MC-01',
        Status: 'IN_PROGRESS',
        DateStart: '2026-11-10',
        EndDate: '',
        EndTime: '',
      },
      canEditDate: true,
    })
    const endTimeInput = screen.getByLabelText('เวลาจบงาน')
    fireEvent.change(endTimeInput, { target: { value: '14:30' } })
    expect(h.setEditJob).toHaveBeenCalledWith(
      expect.objectContaining({
        EndDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        EndTime: expect.stringContaining('T'),
      })
    )
  })
})

describe('BUG-048: CANCELLED row cannot select COMPLETED', () => {
  it('offers no COMPLETED option on a cancelled row', () => {
    renderModal({ editJob: { ...editJob, Status: 'CANCELLED' } })

    expect(screen.queryByRole('option', { name: /เสร็จสิ้น/ })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: /ยกเลิก/ })).toHaveAttribute('disabled')
    expect(screen.getByRole('option', { name: /กำลังทำ/ })).toBeInTheDocument()
  })
})
