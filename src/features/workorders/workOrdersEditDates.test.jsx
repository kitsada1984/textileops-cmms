import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { WorkOrdersEditModal } from './WorkOrdersEditModal'
import { combineDateTimeInput, toDateInputValue, toTimeInputValue } from './workOrderEdit.js'

// TDD: edit modal gains start/end date-time fields (admin-gated like the
// complete & daily-log modals). Helpers mirror the complete-flow convention:
// StartDate/EndDate = yyyy-MM-dd, StartTime/EndTime = ISO timestamp.

const editJob = { Job_ID: 'JOB-001', MC: 'GK1-01', KI: 'KI-1', Status: 'IN_PROGRESS', JobType: 'REPAIR' }

function renderModal(over = {}) {
  const handlers = {
    editModalOpen: true, editJob, editTechs: [], editSubmitting: false,
    canEditDate: true,
    setEditJob: vi.fn(), setEditModalOpen: vi.fn(), handleEditJob: vi.fn(),
    toggleEditTechSelection: vi.fn(), technicians: [], inUseMachines: [], matchedEditActiveMachine: null, ...over,
  }
  render(<WorkOrdersEditModal {...handlers} />)
  return handlers
}

describe('edit-modal date-time fields', () => {
  it('shows start/end date-time inputs', () => {
    renderModal()
    expect(screen.getByLabelText(/วันเริ่มงาน/)).toBeInTheDocument()
    expect(screen.getByLabelText(/วันจบงาน/)).toBeInTheDocument()
  })

  it('disables date inputs for non-admin with the standard hint', () => {
    renderModal({ canEditDate: false })
    expect(screen.getByLabelText(/วันเริ่มงาน/)).toBeDisabled()
    expect(screen.getByLabelText(/วันจบงาน/)).toBeDisabled()
    expect(screen.getAllByText(/เฉพาะ admin แก้ไขได้/).length).toBeGreaterThan(0)
  })

  it('date change sets only the date field (variants untouched — no legacy data rewrite)', () => {
    const h = renderModal({ editJob: { ...editJob, DateStart: '2026-11-07' } })
    fireEvent.change(screen.getByLabelText(/วันจบงาน/), { target: { value: '2026-11-08' } })
    expect(h.setEditJob).toHaveBeenCalled()
    const next = h.setEditJob.mock.calls[0][0]
    expect(next.EndDate).toBe('2026-11-08')
    expect(next).not.toHaveProperty('DateEnd')
  })

  it('time change writes all ISO variants at once', () => {
    const h = renderModal({ editJob: { ...editJob, EndDate: '2026-11-08' } })
    fireEvent.change(screen.getByLabelText(/เวลาจบงาน/), { target: { value: '16:30' } })
    const next = h.setEditJob.mock.calls[0][0]
    expect(next.EndTime).toContain('2026-11-08')
    expect(next.EndTimestamp).toBe(next.EndTime)
    expect(next.DateEnd).toBe(next.EndTime)
  })
})

describe('date-time helpers (complete-flow convention)', () => {
  it('combines date + time into an ISO timestamp', () => {
    expect(combineDateTimeInput('2026-11-08', '16:30')).toContain('2026-11-08')
  })

  it('returns empty string when either part is missing', () => {
    expect(combineDateTimeInput('', '16:30')).toBe('')
    expect(combineDateTimeInput('2026-11-08', '')).toBe('')
  })

  it('extracts date/time parts for input binding', () => {
    expect(toDateInputValue('2026-11-08')).toBe('2026-11-08')
    expect(toDateInputValue('2026-11-08T09:00:00.000Z')).toBe('2026-11-08')
    expect(toTimeInputValue('16:30')).toBe('16:30')
    expect(toTimeInputValue('')).toBe('')
  })
})
