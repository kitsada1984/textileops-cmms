import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { WorkOrdersEditModal } from './WorkOrdersEditModal'
import { recomputeDurationForEdit } from './workOrderEdit.js'

// TDD: separate "recalculate Duration" action in the edit modal.
// Must reuse the complete-flow formula exactly (computeCompleteDuration).

const baseJob = {
  Job_ID: 'JOB-001', MC: 'GK1-01', KI: 'KI-1', Status: 'IN_PROGRESS', JobType: 'REPAIR',
  StartDate: '2026-11-06', StartTime: '08:00:00', Interruption_Logs: [],
  EndDate: '2026-11-06', EndTime: '16:00:00',
}

function renderModal(over = {}) {
  const handlers = {
    editModalOpen: true, editJob: baseJob, editTechs: [], editSubmitting: false,
    canEditDate: true,
    setEditJob: vi.fn(), setEditModalOpen: vi.fn(), handleEditJob: vi.fn(),
    toggleEditTechSelection: vi.fn(), technicians: [], inUseMachines: [], matchedEditActiveMachine: null, ...over,
  }
  render(<WorkOrdersEditModal {...handlers} />)
  return handlers
}

describe('recomputeDurationForEdit helper', () => {
  it('reuses the complete-flow formula (same numbers, no new logic)', async () => {
    const { computeCompleteDuration } = await import('./workOrderInterruptions.js')
    const expected = computeCompleteDuration(baseJob, '2026-11-06', '16:00')
    const actual = recomputeDurationForEdit(baseJob)
    expect(actual).toEqual(expected)
    expect(actual.netHoursDecimal).toBeGreaterThan(0)
  })

  it('returns null when dates are incomplete', () => {
    expect(recomputeDurationForEdit({ ...baseJob, EndDate: '' })).toBeNull()
    expect(recomputeDurationForEdit({ ...baseJob, EndTime: '' })).toBeNull()
    expect(recomputeDurationForEdit(null)).toBeNull()
  })
})

describe('edit-modal recalculate button', () => {
  it('shows the recalculate button for admin', () => {
    renderModal()
    expect(screen.getByRole('button', { name: /คำนวณ Duration ใหม่/ })).toBeInTheDocument()
  })

  it('hides the button from non-admin', () => {
    renderModal({ canEditDate: false })
    expect(screen.queryByRole('button', { name: /คำนวณ Duration ใหม่/ })).not.toBeInTheDocument()
  })

  it('previews the recomputed result without saving', () => {
    const h = renderModal()
    fireEvent.click(screen.getByRole('button', { name: /คำนวณ Duration ใหม่/ }))
    // preview appears, but save is a separate explicit action
    expect(screen.getByTestId('duration-preview')).toBeInTheDocument()
    expect(h.handleEditJob).not.toHaveBeenCalled()
  })
})
