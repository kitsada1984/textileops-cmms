import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { StepApprove } from './RepairPage'
import { AuthProvider } from '../../contexts/AuthContext'
import { WorkOrderAPI, TechnicianAPI, RepairRequestAPI } from '../../api/entities'
import { approveRepairRequest, updateRepairRequest, syncWorkOrderToRepairRequest, syncRepairWorkOrderRecord } from '../../modules/repair'
import { notifyLineInterruptionAssigned } from '../../utils/line'
import { loadTelegramSettingsDB } from '../../utils/telegram'

const { listJob } = vi.hoisted(() => ({
  listJob: {
    id: 'job-101',
    Job_ID: 'JOB-20261110-001',
    MC: 'DB-3013M',
    Technicians: 'ช่างทดสอบ',
    Status: 'IN_PROGRESS',
    Interruption_Logs: [],
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    TechnicianAPI: {
      list: vi.fn(async () => [{ Name: 'ช่างทดสอบ' }, { Name: 'ช่างสมชาย' }]),
    },
    WorkOrderAPI: {
      list: vi.fn(async () => [{ ...listJob }]),
      get: vi.fn(async () => ({ ...listJob, updated_at: 'L1' })),
      update: vi.fn(async (id, job) => job),
      updateCas: vi.fn(async (id, job) => ({ ...job, updated_at: 'L2' })),
      save: vi.fn(async (job) => job),
    },
    RepairRequestAPI: {
      list: vi.fn(async () => []),
      get: vi.fn(async () => null),
    },
  }
})

vi.mock('../../api/techLockClient', async (importOriginal) => {
  const mod = await importOriginal()
  return {
    ...mod,
    claimTechnicianLocks: vi.fn(async () => ({ ok: true, leaseId: 'lease-rr-1' })),
    commitTechnicianLocks: vi.fn(async () => ({ ok: true })),
    releaseTechnicianLocks: vi.fn(async () => ({ ok: true, released: 1 })),
  }
})

vi.mock('../../modules/repair', async (importOriginal) => {
  const mod = await importOriginal()
  return {
    ...mod,
    approveRepairRequest: vi.fn(async (id, payload, opts) => ({
      ok: true,
      data: { id, status: 'APPROVED', ...payload },
    })),
    updateRepairRequest: vi.fn(async (id, payload) => ({ ok: true, data: { id, ...payload } })),
    syncWorkOrderToRepairRequest: vi.fn(async () => ({ action: 'none', record: null })),
    syncRepairWorkOrderRecord: vi.fn(mod.syncRepairWorkOrderRecord),
  }
})

vi.mock('../../utils/line', () => ({
  notifyLineInterruptionAssigned: vi.fn(async () => ({ ok: true })),
}))

vi.mock('../../utils/telegram', () => ({
  loadTelegramSettingsDB: vi.fn(async () => ({ technicians: [] })),
}))

const baseRequest = {
  id: 'rr-35',
  request_no: 'RR202611-0035',
  machine_mc: 'ID-341D',
  cylinder_serial: '970317',
  status: 'PENDING',
  problem_description: '<!--PROD:{"Design":"Ruhddh","KI":"554525","roll_no":"2"}-->\nผ้าลายเพี้ยน',
  reported_by: 'Operator 1',
  created_at: new Date().toISOString(),
}

const busyRepairSource = {
  id: 'rr-source',
  request_no: 'RR202611-0010',
  machine_mc: 'MC-SOURCE',
  repair_type: 'COMPLEX',
  status: 'APPROVED',
  technician_name: 'ช่างสมชาย',
  created_at: new Date().toISOString(),
  updated_at: 'R1',
}

describe('StepApprove One-Stop Interruption Flow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    // A1 tests queue one-off work-order responses; restore the file defaults so
    // one test's reproduction data cannot leak into the next caller.
    WorkOrderAPI.list.mockReset().mockResolvedValue([{ ...listJob }])
    WorkOrderAPI.get.mockReset().mockResolvedValue({ ...listJob, updated_at: 'L1' })
    RepairRequestAPI.list.mockReset().mockResolvedValue([])
    RepairRequestAPI.get.mockReset().mockResolvedValue(null)
    updateRepairRequest.mockReset().mockImplementation(async (id, payload) => ({ ok: true, data: { id, ...payload } }))
    syncWorkOrderToRepairRequest.mockReset().mockResolvedValue({ action: 'none', record: null })
  })

  it('renders free tech in dropdown and busy tech in dedicated interruption card with machine', async () => {
    render(<StepApprove request={baseRequest} onUpdated={vi.fn()} />)

    // Wait for data to populate
    await waitFor(() => {
      // Free tech in dropdown
      expect(screen.getByText(/ช่างสมชาย \(ว่าง\)/)).toBeInTheDocument()
      // Busy tech in card
      expect(screen.getByText(/กำลังปฏิบัติงานที่เครื่อง:/)).toBeInTheDocument()
      expect(screen.getByText(/DB-3013M/)).toBeInTheDocument()
      expect(screen.getByText(/เลือกแทรกงาน/)).toBeInTheDocument()
    })

    // Initially standard button
    expect(screen.getByText(/ยืนยันอนุมัติและมอบหมาย/)).toBeInTheDocument()
    expect(screen.queryByText(/ดึงตัวแทรกงานด่วน \(One-Stop Interruption\)/)).not.toBeInTheDocument()

    // Select busy technician via card button
    const selectCardBtn = screen.getByText(/เลือกแทรกงาน/)
    fireEvent.click(selectCardBtn)

    // Orange banner appears
    await waitFor(() => {
      expect(screen.getByText(/ดึงตัวแทรกงานด่วน \(One-Stop Interruption\)/)).toBeInTheDocument()
      expect(screen.getByText(/กำลังติดงานอยู่ที่เครื่อง/)).toBeInTheDocument()
      expect(screen.getByText(/เลือกดึงคนนี้/)).toBeInTheDocument()
    })

    // Button updates to orange interruption button
    expect(
      screen.getByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/)
    ).toBeInTheDocument()
  })

  it('approves against the live source work order with its version instead of the list snapshot', async () => {
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    await waitFor(() => {
      expect(screen.getByText(/เลือกแทรกงาน/)).toBeInTheDocument()
    })

    const selectCardBtn = screen.getByText(/เลือกแทรกงาน/)
    fireEvent.click(selectCardBtn)

    const approveBtn = await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/)
    fireEvent.click(approveBtn)

    await waitFor(() => {
      // 1. The live row is re-read and the release is CAS-guarded with its version
      expect(WorkOrderAPI.update).not.toHaveBeenCalled()
      expect(WorkOrderAPI.get).toHaveBeenCalledWith('job-101')
      expect(WorkOrderAPI.updateCas).toHaveBeenCalledWith(
        'job-101',
        expect.objectContaining({ Status: 'WAITING_TECH', Technicians: '' }),
        { expectedUpdatedAt: 'L1' }
      )
      const savedJob = WorkOrderAPI.updateCas.mock.calls[0][1]
      expect(savedJob.Interruption_Logs).toHaveLength(1)
      expect(savedJob.Interruption_Logs[0].is_active).toBe(true)
      expect(savedJob.Interruption_Logs[0].status).toBe('PENDING_ACCEPT')
      expect(savedJob.Interruption_Logs[0].pulled_techs).toEqual(['ช่างทดสอบ'])

      // 2. LINE notification was dispatched with the live source row, not the
      // stale list snapshot (only the live read carries updated_at 'L1').
      expect(notifyLineInterruptionAssigned).toHaveBeenCalledWith(
        expect.objectContaining({
          pulledTechs: ['ช่างทดสอบ'],
        })
      )
      const linePayload = notifyLineInterruptionAssigned.mock.calls[0][0]
      expect(linePayload.job.updated_at).toBe('L1')

      // 3. Current repair request was approved with skipNotification: true and the PENDING guard
      expect(approveRepairRequest).toHaveBeenCalledWith(
        'rr-35',
        expect.objectContaining({
          status: 'APPROVED',
          technician_name: 'ช่างทดสอบ',
        }),
        expect.objectContaining({ skipNotification: true, expectedStatus: 'PENDING' })
      )

      // 4. Callback invoked
      expect(onUpdated).toHaveBeenCalled()
    })
  })

  it('A1: aborts one-stop interruption when the linked repair sync fails', async () => {
    WorkOrderAPI.list.mockResolvedValueOnce([])
    RepairRequestAPI.list.mockResolvedValueOnce([{ ...busyRepairSource }])
    RepairRequestAPI.get.mockResolvedValueOnce({
      ...busyRepairSource,
      updated_at: 'R1',
    })
    updateRepairRequest.mockResolvedValueOnce({
      ok: true,
      data: {
        ...busyRepairSource,
        status: 'WAITING_TECH',
        technician_name: '',
        updated_at: 'R2',
      },
    })
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    fireEvent.click(await screen.findByText(/เลือกแทรกงาน/))
    WorkOrderAPI.list.mockResolvedValueOnce([
      {
        id: 'wo-linked-a1',
        WO_ID: 'WO-RR202611-0010',
        JobType: 'REPAIR',
        updated_at: 'W1',
        Comment: JSON.stringify({ request_no: busyRepairSource.request_no, req_id: busyRepairSource.id }),
      },
    ])
    WorkOrderAPI.get.mockRejectedValueOnce(new Error('live WO read down'))
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(
        screen.getByText(/ซิงค์ใบสั่งงานที่เชื่อมโยงกับใบแจ้งซ่อมต้นทางไม่สำเร็จ/)
      ).toBeInTheDocument()
    })
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('A1: aborts one-stop interruption when the busy-WO linked repair sync fails', async () => {
    syncWorkOrderToRepairRequest.mockResolvedValueOnce({
      action: 'failed',
      error: new Error('linked repair sync down'),
    })
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    fireEvent.click(await screen.findByText(/เลือกแทรกงาน/))
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(
        screen.getByText(/ซิงค์ใบแจ้งซ่อมที่เชื่อมโยงกับงานต้นทางไม่สำเร็จ/)
      ).toBeInTheDocument()
    })
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
    // The release is rolled back and reverse-synced back to the linked repair.
    expect(WorkOrderAPI.updateCas).toHaveBeenCalled()
    expect(syncWorkOrderToRepairRequest).toHaveBeenCalledTimes(2)
  })

  it('aborts the interruption when the live source was completed by another device', async () => {
    WorkOrderAPI.get.mockResolvedValueOnce({ ...listJob, Status: 'COMPLETED', updated_at: 'L9' })
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    const selectCardBtn = await screen.findByText(/เลือกแทรกงาน/)
    fireEvent.click(selectCardBtn)
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(screen.getByText(/งานต้นทางถูกปิดงานไปแล้ว กรุณาตรวจสอบข้อมูลล่าสุด/)).toBeInTheDocument()
    })
    expect(WorkOrderAPI.updateCas).not.toHaveBeenCalled()
    expect(WorkOrderAPI.update).not.toHaveBeenCalled()
    expect(WorkOrderAPI.save).not.toHaveBeenCalled()
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(notifyLineInterruptionAssigned).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('aborts the interruption when the live source was soft-deleted by another device', async () => {
    WorkOrderAPI.get.mockResolvedValueOnce({ ...listJob, is_deleted: true, updated_at: 'L9' })
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    const selectCardBtn = await screen.findByText(/เลือกแทรกงาน/)
    fireEvent.click(selectCardBtn)
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(screen.getByText(/งานต้นทางถูกปิดงานไปแล้ว กรุณาตรวจสอบข้อมูลล่าสุด/)).toBeInTheDocument()
    })
    expect(WorkOrderAPI.updateCas).not.toHaveBeenCalled()
    expect(WorkOrderAPI.update).not.toHaveBeenCalled()
    expect(WorkOrderAPI.save).not.toHaveBeenCalled()
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(notifyLineInterruptionAssigned).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('aborts the interruption when the live source no longer lists that technician', async () => {
    WorkOrderAPI.get.mockResolvedValueOnce({ ...listJob, Technicians: 'ช่างคนอื่น', updated_at: 'L1' })
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    const selectCardBtn = await screen.findByText(/เลือกแทรกงาน/)
    fireEvent.click(selectCardBtn)
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(
        screen.getByText(/ช่างคนนี้ถูกย้ายออกจากงานต้นทางแล้ว กรุณาตรวจสอบข้อมูลล่าสุด/)
      ).toBeInTheDocument()
    })
    expect(WorkOrderAPI.updateCas).not.toHaveBeenCalled()
    expect(WorkOrderAPI.update).not.toHaveBeenCalled()
    expect(WorkOrderAPI.save).not.toHaveBeenCalled()
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('aborts the interruption when the live source read throws', async () => {
    WorkOrderAPI.get.mockRejectedValueOnce(new Error('network down'))
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    const selectCardBtn = await screen.findByText(/เลือกแทรกงาน/)
    fireEvent.click(selectCardBtn)
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(
        screen.getByText(/ไม่สามารถตรวจสอบสถานะล่าสุดของใบสั่งงานต้นทางได้ กรุณาลองใหม่/)
      ).toBeInTheDocument()
    })
    expect(WorkOrderAPI.updateCas).not.toHaveBeenCalled()
    expect(WorkOrderAPI.update).not.toHaveBeenCalled()
    expect(WorkOrderAPI.save).not.toHaveBeenCalled()
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(notifyLineInterruptionAssigned).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('aborts the interruption when the live source row is missing', async () => {
    WorkOrderAPI.get.mockResolvedValueOnce(null)
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    const selectCardBtn = await screen.findByText(/เลือกแทรกงาน/)
    fireEvent.click(selectCardBtn)
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(
        screen.getByText(/ไม่สามารถตรวจสอบสถานะล่าสุดของใบสั่งงานต้นทางได้ กรุณาลองใหม่/)
      ).toBeInTheDocument()
    })
    expect(WorkOrderAPI.updateCas).not.toHaveBeenCalled()
    expect(WorkOrderAPI.update).not.toHaveBeenCalled()
    expect(WorkOrderAPI.save).not.toHaveBeenCalled()
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('aborts the interruption when the live source carries no version to compare', async () => {
    WorkOrderAPI.get.mockResolvedValueOnce({ ...listJob })
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    const selectCardBtn = await screen.findByText(/เลือกแทรกงาน/)
    fireEvent.click(selectCardBtn)
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(
        screen.getByText(/ไม่สามารถตรวจสอบสถานะล่าสุดของใบสั่งงานต้นทางได้ กรุณาลองใหม่/)
      ).toBeInTheDocument()
    })
    expect(WorkOrderAPI.updateCas).not.toHaveBeenCalled()
    expect(WorkOrderAPI.update).not.toHaveBeenCalled()
    expect(WorkOrderAPI.save).not.toHaveBeenCalled()
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('aborts the interruption when the live source was edited between the read and the release', async () => {
    WorkOrderAPI.updateCas.mockRejectedValueOnce(
      Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก'), { code: 'RECORD_CONFLICT' })
    )
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    const selectCardBtn = await screen.findByText(/เลือกแทรกงาน/)
    fireEvent.click(selectCardBtn)
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(
        screen.getByText(/งานต้นทางถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่/)
      ).toBeInTheDocument()
    })
    expect(WorkOrderAPI.updateCas).toHaveBeenCalledTimes(1)
    expect(WorkOrderAPI.update).not.toHaveBeenCalled()
    expect(WorkOrderAPI.save).not.toHaveBeenCalled()
    // The conflict aborts before approving and before any rollback over an untouched row.
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(notifyLineInterruptionAssigned).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('blocks non-privileged user from approving a repair request', () => {
    render(<StepApprove request={baseRequest} onUpdated={vi.fn()} currentUser={{ role: 'technician', full_name: 'ช่างทั่วไป' }} />)
    expect(screen.getByText(/ไม่มีสิทธิ์อนุมัติใบแจ้งซ่อม/)).toBeInTheDocument()
  })

  it('clicking standard button for free technician sends standard notification without pulling', async () => {
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    await waitFor(() => {
      expect(screen.getByText(/ช่างสมชาย \(ว่าง\)/)).toBeInTheDocument()
    })

    const select = screen.getByRole('combobox')
    fireEvent.change(select, { target: { value: 'ช่างสมชาย' } })

    const approveBtn = screen.getByText(/ยืนยันอนุมัติและมอบหมาย/)
    fireEvent.click(approveBtn)

    await waitFor(() => {
      // Old jobs NOT touched
      expect(WorkOrderAPI.save).not.toHaveBeenCalled()
      expect(notifyLineInterruptionAssigned).not.toHaveBeenCalled()

      // Approved with skipNotification: false
      expect(approveRepairRequest).toHaveBeenCalledWith(
        'rr-35',
        expect.objectContaining({
          status: 'APPROVED',
          technician_name: 'ช่างสมชาย',
        }),
        { skipNotification: false, expectedStatus: 'PENDING' }
      )
      expect(onUpdated).toHaveBeenCalled()
    })
  })

  it('reject sends expectedStatus PENDING so a concurrent decision is not overwritten', async () => {
    syncRepairWorkOrderRecord.mockResolvedValueOnce({ action: 'none', workOrder: null })
    render(<StepApprove request={baseRequest} onUpdated={vi.fn()} />)

    await waitFor(() => {
      expect(screen.getByText('ไม่อนุมัติ')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByText('ไม่อนุมัติ'))

    await waitFor(() => {
      expect(approveRepairRequest).toHaveBeenCalledWith(
        'rr-35',
        expect.objectContaining({ status: 'REJECTED' }),
        { expectedStatus: 'PENDING' }
      )
      expect(syncRepairWorkOrderRecord).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'REJECTED' }),
        { createIfMissing: false }
      )
    })
  })

  it('B1 regression: reject passes the repair record (not the linked work order) to onUpdated', async () => {
    const onUpdated = vi.fn()
    approveRepairRequest.mockResolvedValueOnce({
      data: { id: 'rr-35', request_no: 'RR-35', status: 'REJECTED' },
    })
    syncRepairWorkOrderRecord.mockResolvedValueOnce({
      action: 'updated',
      workOrder: { id: 'wo-999', WO_ID: 'WO-RR-35', Status: 'CANCELLED' },
    })
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    fireEvent.click(await screen.findByText('ไม่อนุมัติ'))

    await waitFor(() => {
      expect(onUpdated).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'rr-35', request_no: 'RR-35', status: 'REJECTED' })
      )
      expect(onUpdated.mock.calls[0][0].WO_ID).toBeUndefined()
    })
  })

  it('B1 regression: reject surfaces linked-WO sync failure instead of swallowing it', async () => {
    const onUpdated = vi.fn()
    approveRepairRequest.mockResolvedValueOnce({
      data: { id: 'rr-35', request_no: 'RR-35', status: 'REJECTED' },
    })
    syncRepairWorkOrderRecord.mockResolvedValueOnce({
      action: 'error',
      error: new Error('sync boom'),
    })
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    fireEvent.click(await screen.findByText('ไม่อนุมัติ'))

    await waitFor(() => {
      expect(screen.getByText(/ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ/)).toBeInTheDocument()
      // B6: repair rejection already landed in DB, so onUpdated still advances
      // the UI out of PENDING while surfacing the linked-WO sync error.
      expect(onUpdated).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'rr-35', request_no: 'RR-35', status: 'REJECTED' }),
        expect.stringContaining('ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ')
      )
    })
  })

  it('fails closed when mounted inside AuthProvider with unauthenticated user (user: null)', () => {
    try { localStorage.clear() } catch {}
    render(
      <AuthProvider>
        <StepApprove request={baseRequest} onUpdated={vi.fn()} />
      </AuthProvider>
    )
    expect(screen.getByText(/ไม่มีสิทธิ์อนุมัติใบแจ้งซ่อม/)).toBeInTheDocument()
  })

  it('rolls back the live pre-release row through the release version when approval fails', async () => {
    approveRepairRequest.mockRejectedValueOnce(new Error('DB write error'))
    render(<StepApprove request={baseRequest} onUpdated={vi.fn()} />)

    const selectCardBtn = await screen.findByText(/เลือกแทรกงาน/)
    fireEvent.click(selectCardBtn)

    const approveBtn = await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/)
    fireEvent.click(approveBtn)

    await waitFor(() => {
      // Called twice: 1st to interrupt (CAS on L1), 2nd to roll back (CAS on L2)
      expect(WorkOrderAPI.updateCas).toHaveBeenCalledTimes(2)
      expect(WorkOrderAPI.updateCas.mock.calls[1][0]).toBe('job-101')
      expect(WorkOrderAPI.updateCas.mock.calls[1][1]).toEqual(
        expect.objectContaining({
          Status: 'IN_PROGRESS',
          Technicians: 'ช่างทดสอบ',
          Interruption_Logs: [],
        })
      )
      expect(WorkOrderAPI.updateCas.mock.calls[1][2]).toEqual({ expectedUpdatedAt: 'L2' })
      expect(screen.getByText(/DB write error/)).toBeInTheDocument()
    })
  })

  it('busy-repair: aborts when the live source repair was completed by another device', async () => {
    WorkOrderAPI.list.mockResolvedValueOnce([])
    RepairRequestAPI.list.mockResolvedValueOnce([{ ...busyRepairSource }])
    RepairRequestAPI.get.mockResolvedValueOnce({ ...busyRepairSource, status: 'COMPLETED', updated_at: 'R1' })
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    fireEvent.click(await screen.findByText(/เลือกแทรกงาน/))
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(screen.getByText(/ใบแจ้งซ่อมต้นทางถูกปิดงานไปแล้ว/)).toBeInTheDocument()
    })
    expect(updateRepairRequest).not.toHaveBeenCalled()
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(notifyLineInterruptionAssigned).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('busy-repair: aborts when the live source no longer lists the technician', async () => {
    WorkOrderAPI.list.mockResolvedValueOnce([])
    RepairRequestAPI.list.mockResolvedValueOnce([{ ...busyRepairSource }])
    RepairRequestAPI.get.mockResolvedValueOnce({
      ...busyRepairSource,
      technician_name: 'ช่างคนอื่น',
      updated_at: 'R1',
    })
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    fireEvent.click(await screen.findByText(/เลือกแทรกงาน/))
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(
        screen.getByText(/ช่างคนนี้ถูกย้ายออกจากใบแจ้งซ่อมต้นทางแล้ว กรุณาตรวจสอบข้อมูลล่าสุด/)
      ).toBeInTheDocument()
    })
    expect(updateRepairRequest).not.toHaveBeenCalled()
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(notifyLineInterruptionAssigned).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('busy-repair: uses a repair-specific cannot-verify message when the live read fails', async () => {
    WorkOrderAPI.list.mockResolvedValueOnce([])
    RepairRequestAPI.list.mockResolvedValueOnce([{ ...busyRepairSource }])
    RepairRequestAPI.get.mockRejectedValueOnce(Object.assign(new Error('read failed'), { status: 500 }))
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    fireEvent.click(await screen.findByText(/เลือกแทรกงาน/))
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(
        screen.getByText(/ไม่สามารถตรวจสอบสถานะล่าสุดของใบแจ้งซ่อมต้นทางได้ กรุณาลองใหม่/)
      ).toBeInTheDocument()
    })
    // The banner is repair-specific, never the work-order copy.
    expect(
      screen.getByText(/ไม่สามารถตรวจสอบสถานะล่าสุดของใบแจ้งซ่อมต้นทางได้ กรุณาลองใหม่/).textContent
    ).not.toMatch(/ใบสั่งงาน/)
    expect(updateRepairRequest).not.toHaveBeenCalled()
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(notifyLineInterruptionAssigned).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('aborts the busy-repair interruption when the source repair request has no version', async () => {
    const versionlessSource = {
      id: 'rr-source-noversion',
      request_no: 'RR202611-0011',
      machine_mc: 'MC-SOURCE',
      repair_type: 'COMPLEX',
      status: 'APPROVED',
      technician_name: 'ช่างสมชาย',
      created_at: new Date().toISOString(),
    }
    WorkOrderAPI.list.mockResolvedValueOnce([])
    RepairRequestAPI.list.mockResolvedValueOnce([versionlessSource])
    RepairRequestAPI.get.mockResolvedValueOnce({ ...versionlessSource })
    const onUpdated = vi.fn()
    render(<StepApprove request={baseRequest} onUpdated={onUpdated} />)

    fireEvent.click(await screen.findByText(/เลือกแทรกงาน/))
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(
        screen.getByText(/ไม่สามารถตรวจสอบสถานะล่าสุดของใบแจ้งซ่อมต้นทางได้ กรุณาลองใหม่/)
      ).toBeInTheDocument()
    })
    expect(updateRepairRequest).not.toHaveBeenCalled()
    expect(approveRepairRequest).not.toHaveBeenCalled()
    expect(notifyLineInterruptionAssigned).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('H5: sets source APPROVED Complex repair with single tech to WAITING_TECH when that tech is pulled via StepApprove interruption', async () => {
    const source = {
      id: 'rr-source-approved',
      request_no: 'RR202611-0010',
      machine_mc: 'MC-SOURCE',
      repair_type: 'COMPLEX',
      status: 'APPROVED',
      technician_name: 'ช่างสมชาย',
      created_at: new Date().toISOString(),
      updated_at: 'R1',
    }
    WorkOrderAPI.list.mockResolvedValueOnce([])
    RepairRequestAPI.list.mockResolvedValueOnce([source])
    RepairRequestAPI.get.mockResolvedValueOnce({ ...source })

    render(<StepApprove request={baseRequest} onUpdated={vi.fn()} />)

    const pullBtn = await screen.findByText(/เลือกแทรกงาน/)
    fireEvent.click(pullBtn)
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        'rr-source-approved',
        expect.objectContaining({
          status: 'WAITING_TECH',
          technician_name: '',
        }),
        expect.objectContaining({ expectedUpdatedAt: 'R1' })
      )
    })
  })

  it('busy-repair: rolls the detached repair back through the release version when approval fails', async () => {
    WorkOrderAPI.list.mockResolvedValueOnce([])
    RepairRequestAPI.list.mockResolvedValueOnce([{ ...busyRepairSource }])
    RepairRequestAPI.get.mockResolvedValueOnce({
      id: 'rr-source',
      status: 'APPROVED',
      technician_name: 'ช่างสมชาย',
      updated_at: 'R1',
    })
    updateRepairRequest.mockResolvedValueOnce({
      ok: true,
      data: { id: 'rr-source', updated_at: 'R2' },
    })
    approveRepairRequest.mockRejectedValueOnce(new Error('DB write error'))
    render(<StepApprove request={baseRequest} onUpdated={vi.fn()} />)

    const selectCardBtn = await screen.findByText(/เลือกแทรกงาน/)
    fireEvent.click(selectCardBtn)
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledTimes(2)
      expect(updateRepairRequest).toHaveBeenNthCalledWith(
        2,
        'rr-source',
        expect.objectContaining({
          status: 'APPROVED',
          technician_name: 'ช่างสมชาย',
        }),
        { expectedUpdatedAt: 'R2' }
      )
      expect(screen.getByText(/DB write error/)).toBeInTheDocument()
    })
  })

  it('busy-repair: falls back to the legacy rollback when the release returns no version', async () => {
    WorkOrderAPI.list.mockResolvedValueOnce([])
    RepairRequestAPI.list.mockResolvedValueOnce([{ ...busyRepairSource }])
    RepairRequestAPI.get.mockResolvedValueOnce({ ...busyRepairSource })
    updateRepairRequest.mockResolvedValueOnce({ ok: true, data: { id: 'rr-source' } })
    approveRepairRequest.mockRejectedValueOnce(new Error('DB write error'))
    render(<StepApprove request={baseRequest} onUpdated={vi.fn()} />)

    fireEvent.click(await screen.findByText(/เลือกแทรกงาน/))
    fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledTimes(2)
    })
    expect(updateRepairRequest.mock.calls[1][0]).toBe('rr-source')
    expect(updateRepairRequest.mock.calls[1][2]).toEqual({})
  })

  it('busy-repair: warns instead of throwing when the rollback loses its CAS', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      WorkOrderAPI.list.mockResolvedValueOnce([])
      RepairRequestAPI.list.mockResolvedValueOnce([{ ...busyRepairSource }])
      RepairRequestAPI.get.mockResolvedValueOnce({ ...busyRepairSource })
      updateRepairRequest
        .mockResolvedValueOnce({ ok: true, data: { id: 'rr-source', updated_at: 'R2' } })
        .mockRejectedValueOnce(
          Object.assign(new Error('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'RECORD_CONFLICT' })
        )
      approveRepairRequest.mockRejectedValueOnce(new Error('DB write error'))
      render(<StepApprove request={baseRequest} onUpdated={vi.fn()} />)

      fireEvent.click(await screen.findByText(/เลือกแทรกงาน/))
      fireEvent.click(await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/))

      await waitFor(() => {
        expect(updateRepairRequest).toHaveBeenCalledTimes(2)
        expect(screen.getByText(/DB write error/)).toBeInTheDocument()
        expect(screen.getByText(/คืนสถานะ.*ไม่สำเร็จ|ตรวจสอบข้อมูลต้นทาง/)).toBeInTheDocument()
      })
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Rollback detached repair failed'),
        expect.objectContaining({ code: 'RECORD_CONFLICT' })
      )
    } finally {
      warnSpy.mockRestore()
    }
  })
})
