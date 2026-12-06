import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { StepApprove } from './RepairPage'
import { AuthProvider } from '../../contexts/AuthContext'
import { WorkOrderAPI, TechnicianAPI, RepairRequestAPI } from '../../api/entities'
import { approveRepairRequest, updateRepairRequest } from '../../modules/repair'
import { notifyLineInterruptionAssigned } from '../../utils/line'
import { loadTelegramSettingsDB } from '../../utils/telegram'

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    TechnicianAPI: {
      list: vi.fn(async () => [{ Name: 'ช่างทดสอบ' }, { Name: 'ช่างสมชาย' }]),
    },
    WorkOrderAPI: {
      list: vi.fn(async () => [
        {
          id: 'job-101',
          Job_ID: 'JOB-20261110-001',
          MC: 'DB-3013M',
          Technicians: 'ช่างทดสอบ',
          Status: 'IN_PROGRESS',
          Interruption_Logs: [],
        },
      ]),
      update: vi.fn(async (id, job) => job),
      save: vi.fn(async (job) => job),
    },
    RepairRequestAPI: {
      list: vi.fn(async () => []),
    },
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

describe('StepApprove One-Stop Interruption Flow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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

  it('clicking orange interruption button pauses old job, saves via WorkOrderAPI, dispatches LINE, and approves request', async () => {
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
      // 1. Old job was saved with paused timer
      expect(WorkOrderAPI.update).toHaveBeenCalled()
      const savedJob = WorkOrderAPI.update.mock.calls[0][1]
      expect(savedJob.Technicians).toBe('') // Tech was pulled
      expect(savedJob.Interruption_Logs).toHaveLength(1)
      expect(savedJob.Interruption_Logs[0].is_active).toBe(true)
      expect(savedJob.Interruption_Logs[0].status).toBe('PENDING_ACCEPT')
      expect(savedJob.Interruption_Logs[0].pulled_techs).toEqual(['ช่างทดสอบ'])

      // 2. LINE notification was dispatched
      expect(notifyLineInterruptionAssigned).toHaveBeenCalledWith(
        expect.objectContaining({
          pulledTechs: ['ช่างทดสอบ'],
        })
      )

      // 3. Current repair request was approved with skipNotification: true
      expect(approveRepairRequest).toHaveBeenCalledWith(
        'rr-35',
        expect.objectContaining({
          status: 'APPROVED',
          technician_name: 'ช่างทดสอบ',
        }),
        { skipNotification: true }
      )

      // 4. Old job transitioned automatically to WAITING_TECH and callback invoked
      expect(savedJob.Status).toBe('WAITING_TECH')
      expect(onUpdated).toHaveBeenCalled()
    })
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
        { skipNotification: false }
      )
      expect(onUpdated).toHaveBeenCalled()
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

  it('rolls back busy WorkOrder interruption if approveRepairRequest fails', async () => {
    approveRepairRequest.mockRejectedValueOnce(new Error('DB write error'))
    render(<StepApprove request={baseRequest} onUpdated={vi.fn()} />)

    const selectCardBtn = await screen.findByText(/เลือกแทรกงาน/)
    fireEvent.click(selectCardBtn)

    const approveBtn = await screen.findByText(/⚡ อนุมัติและแทรกงานทันที \(หยุดเวลาเครื่องเดิม\)/)
    fireEvent.click(approveBtn)

    await waitFor(() => {
      // Called twice: 1st to interrupt, 2nd to roll back original job state
      expect(WorkOrderAPI.update).toHaveBeenCalledTimes(2)
      expect(WorkOrderAPI.update.mock.calls[1][0]).toBe('job-101')
      expect(WorkOrderAPI.update.mock.calls[1][1]).toEqual(
        expect.objectContaining({
          id: 'job-101',
          Status: 'IN_PROGRESS',
          Technicians: 'ช่างทดสอบ',
          Interruption_Logs: [],
        })
      )
      expect(screen.getByText(/DB write error/)).toBeInTheDocument()
    })
  })

  it('H5: sets source APPROVED Complex repair with single tech to WAITING_TECH when that tech is pulled via StepApprove interruption', async () => {
    WorkOrderAPI.list.mockResolvedValueOnce([])
    RepairRequestAPI.list.mockResolvedValueOnce([
      {
        id: 'rr-source-approved',
        request_no: 'RR202611-0010',
        machine_mc: 'MC-SOURCE',
        repair_type: 'COMPLEX',
        status: 'APPROVED',
        technician_name: 'ช่างสมชาย',
        created_at: new Date().toISOString(),
      },
    ])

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
        })
      )
    })
  })
})
