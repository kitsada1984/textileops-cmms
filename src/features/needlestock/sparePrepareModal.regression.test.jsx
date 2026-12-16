import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('../../components/repair/SpareNeedleFlow', () => ({
  StepPrepareSpareNeedle: () => <div data-testid="step-prepare">prepare</div>,
  StepAcknowledgeSpareNeedle: () => <div data-testid="step-ack">ack</div>,
}))

import { SparePrepareModal } from './sparePrepareModal'

const pendingReq = {
  id: 'req-1',
  status: 'PENDING',
  machine_mc: 'MC-1',
  gauge: '28G',
  cylinder_serial: 'SER-1',
}

describe('B-13: SparePrepareModal PENDING branch respects canEdit', () => {
  it('hides the prepare workflow for a view-only needlestock user', () => {
    render(
      <SparePrepareModal
        prepareModalOpen={true}
        setPrepareModalOpen={() => {}}
        selectedSpareReq={pendingReq}
        setSpareRequests={() => {}}
        loadData={() => {}}
        toast={{ success: () => {} }}
        canEdit={false}
      />
    )
    expect(screen.queryByTestId('step-prepare')).toBeNull()
    expect(screen.getByText(/ไม่มีสิทธิ์จัดเตรียมเข็ม/)).toBeInTheDocument()
  })

  it('shows the prepare workflow when the user can edit', () => {
    render(
      <SparePrepareModal
        prepareModalOpen={true}
        setPrepareModalOpen={() => {}}
        selectedSpareReq={pendingReq}
        setSpareRequests={() => {}}
        loadData={() => {}}
        toast={{ success: () => {} }}
        canEdit={true}
      />
    )
    expect(screen.getByTestId('step-prepare')).toBeInTheDocument()
  })
})
