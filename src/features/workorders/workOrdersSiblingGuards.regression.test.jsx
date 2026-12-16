import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { WorkOrdersEditModal } from './WorkOrdersEditModal'
import TrackNeedleConfigModal from '../../components/repair/TrackNeedleConfigModal'
import { confirmCancelJob } from './workOrderDailyLogHandlers'
import * as trackCfg from '../../utils/trackNeedleConfig'

describe('WorkOrders & RepairFlow OLD_SIBLING guards (#24, #31, #32)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('#24: WorkOrdersEditModal excludes INACTIVE unassigned technicians while preserving assigned historical ones', () => {
    render(
      <WorkOrdersEditModal
        editModalOpen
        setEditModalOpen={vi.fn()}
        editJob={{ Job_ID: 'JOB-1', MC: 'MC-01', Technicians: 'ช่างเก่าออกแล้ว', Status: 'IN_PROGRESS' }}
        setEditJob={vi.fn()}
        handleEditJob={vi.fn()}
        editSubmitting={false}
        editTechs={['ช่างเก่าออกแล้ว']}
        toggleEditTechSelection={vi.fn()}
        technicians={[
          { Name: 'ช่างยังทำงาน', Status: 'ACTIVE' },
          { Name: 'ช่างออกใหม่', Status: 'INACTIVE' },
          { Name: 'ช่างเก่าออกแล้ว', Status: 'INACTIVE' },
        ]}
        inUseMachines={[]}
        matchedEditActiveMachine={null}
        techAvailabilityMap={{}}
        user={{ role: 'admin' }}
        canEditDate
      />
    )

    expect(screen.getByText('ช่างยังทำงาน')).toBeInTheDocument()
    expect(screen.queryByText('ช่างออกใหม่')).toBeNull()
    expect(screen.getByText('ช่างเก่าออกแล้ว')).toBeInTheDocument()
  })

  it('#31: TrackNeedleConfigModal prevents double-save, disables close button while saving, and cancels auto-close timer on close/unmount', async () => {
    vi.spyOn(trackCfg, 'loadTrackNeedleConfigDB').mockResolvedValue([])
    let resolveSave
    const saveSpy = vi.spyOn(trackCfg, 'saveTrackNeedleConfigDB').mockImplementation(
      () => new Promise((r) => { resolveSave = r })
    )
    const onClose = vi.fn()

    const { unmount } = render(
      <TrackNeedleConfigModal isOpen onClose={onClose} onSaved={vi.fn()} />
    )

    const saveBtn = await screen.findByRole('button', { name: /บันทึกการตั้งค่ารหัสเข็ม/ })
    fireEvent.click(saveBtn)
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(1)
      expect(saveSpy.mock.calls[0][1]).toEqual({ replaceAll: true, expectedUpdatedAt: null })
    })

    // Header X button should be disabled while saving
    const allBtns = screen.getAllByRole('button')
    const headerCloseBtn = allBtns[0]
    expect(headerCloseBtn).toBeDisabled()

    resolveSave([])
    await waitFor(() => {
      expect(screen.getByText(/บันทึกตารางรหัสเข็มประจำ Track เรียบร้อยแล้ว/)).toBeInTheDocument()
    })

    // Unmount immediately before 600ms timer fires -> onClose must NOT fire after unmount
    unmount()
    await new Promise((r) => setTimeout(r, 650))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('#32: confirmCancelJob aborts when cancellingJobSubmitting is true or canEdit is false', async () => {
    const saveJob = vi.fn().mockResolvedValue({})
    const toast = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }

    await confirmCancelJob({
      dailyLogJob: { id: 'j1', Job_ID: 'JOB-1', MC: 'MC-1' },
      cancelJobReason: 'ยกเลิกทดสอบ',
      allJobs: [],
      user: { full_name: 'Tech' },
      saveJob,
      cancellingJobSubmitting: true,
      canEdit: true,
      setCancellingJobSubmitting: vi.fn(),
      setCancelJobModalOpen: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      toast,
    })
    expect(saveJob).not.toHaveBeenCalled()

    await confirmCancelJob({
      dailyLogJob: { id: 'j1', Job_ID: 'JOB-1', MC: 'MC-1' },
      cancelJobReason: 'ยกเลิกทดสอบ',
      allJobs: [],
      user: { full_name: 'Viewer' },
      saveJob,
      cancellingJobSubmitting: false,
      canEdit: false,
      setCancellingJobSubmitting: vi.fn(),
      setCancelJobModalOpen: vi.fn(),
      setDailyLogModalOpen: vi.fn(),
      setDailyLogJob: vi.fn(),
      toast,
    })
    expect(saveJob).not.toHaveBeenCalled()
  })
})
