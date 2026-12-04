import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { WorkOrdersPrintModal } from './WorkOrdersPrintModal'

// Characterization: lock the print-modal gate exactly as WorkOrders rendered it
// (inner PdfPreviewModal returns null unless open — covered by its own module).
const printJob = { Job_ID: 'JOB-001', JobType: 'REPAIR', MC: 'GK1-01' }

describe('WorkOrdersPrintModal characterization', () => {
  it('renders nothing when closed', () => {
    const { container } = render(
      <WorkOrdersPrintModal printModalOpen={false} printJob={printJob} setPrintModalOpen={vi.fn()} />
    )

    expect(container.textContent).toBe('')
  })

  it('renders nothing without a job', () => {
    const { container } = render(
      <WorkOrdersPrintModal printModalOpen printJob={null} setPrintModalOpen={vi.fn()} />
    )

    expect(container.textContent).toBe('')
  })

  it('sanitizes JSON metadata Comment when printing repair-synced WO-RR* jobs', () => {
    const repairWo = {
      Job_ID: 'WO-RR202612-0001',
      JobType: 'REPAIR',
      MC: 'GK1-01',
      Problem: 'เข็มหัก',
      Detail: 'เปลี่ยนเข็มใหม่แล้ว',
      Comment: '{"synced_from_repair":true,"request_no":"RR202612-0001"}',
    }
    render(
      <WorkOrdersPrintModal printModalOpen printJob={repairWo} setPrintModalOpen={vi.fn()} />
    )

    expect(document.body.textContent).not.toContain('"synced_from_repair"')
    expect(document.body.textContent).toContain('เข็มหัก')
  })
})
