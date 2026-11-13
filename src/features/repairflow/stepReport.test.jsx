import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { StepReport } from './repairSteps'

// Characterization tests: lock the StepReport problem-column behavior
// before splitting it out of the step component.

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    TechnicianAPI: { ...(orig.TechnicianAPI || {}), list: async () => [] },
    RepairRequestAPI: { ...(orig.RepairRequestAPI || {}), list: async () => [] },
    WorkOrderAPI: {
      ...(orig.WorkOrderAPI || {}),
      list: async () => [
        { Job_ID: 'JOB-55', MC: 'DA-308M', KI: '7777', Design: 'JACQUARD-Z', StartTimestamp: '2026-10-01T08:00:00Z' },
      ],
    },
  }
})

vi.mock('../../utils/telegram', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, loadTelegramSettingsDB: async () => ({}) }
})

vi.mock('../../modules/repair', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, createRepairRequest: vi.fn() }
})

import { createRepairRequest } from '../../modules/repair'

function renderStep() {
  render(
    <StepReport
      serial="SN-001"
      cylinder={{ Design: 'DSG-A' }}
      onSubmitted={() => {}}
      onBack={() => {}}
    />
  )
}

describe('StepReport characterization', () => {
  beforeEach(() => {
    createRepairRequest.mockReset()
  })

  it('shows the problem column with priority and chips', async () => {
    renderStep()

    expect(await screen.findAllByText(/ระดับความเร่งด่วน/)).not.toHaveLength(0)
    expect(screen.getAllByText('เข็มหัก').length).toBeGreaterThan(0)
    expect(screen.getByText('ยืนยันส่งใบแจ้งซ่อม')).toBeInTheDocument()
  })

  it('toggles urgency when a priority option is clicked', async () => {
    renderStep()
    await screen.findAllByText(/ระดับความเร่งด่วน/)

    fireEvent.click(screen.getByText('🔴 ด่วนที่สุด'))

    expect(screen.getByText('🔴 ด่วนที่สุด')).toBeInTheDocument()
  })

  it('shows technician selector only for EASY workflow', async () => {
    renderStep()
    await screen.findAllByText(/ขั้นตอนการแจ้งซ่อม/)

    expect(screen.getByText(/เลือกช่างผู้รับผิดชอบงานนี้/)).toBeInTheDocument()

    fireEvent.click(screen.getByText(/งานยาก \/ งานซ่อมใหญ่/))

    expect(screen.queryByText(/เลือกช่างผู้รับผิดชอบงานนี้/)).toBeNull()
  })

  it('shows a cooldown message and disables submit after a 429', async () => {
    createRepairRequest.mockRejectedValueOnce({
      message: 'ส่งคำขอถี่เกินไป กรุณารอ 1 วินาทีแล้วลองใหม่',
      status: 429,
      retryAfter: 1,
    })
    renderStep()
    await screen.findAllByText(/ระดับความเร่งด่วน/)

    fireEvent.change(screen.getByPlaceholderText(/อธิบายรายละเอียดอาการเสีย/), {
      target: { value: 'เข็มหัก' },
    })
    fireEvent.change(screen.getByPlaceholderText(/พิมพ์ชื่อ-นามสกุล หรือชื่อเล่นผู้แจ้ง/), {
      target: { value: 'ช่างทดสอบ' },
    })
    fireEvent.change(screen.getByPlaceholderText('พิมพ์ชื่อช่างผู้รับผิดชอบ...'), {
      target: { value: 'ช.หนึ่ง' },
    })
    fireEvent.click(screen.getByText('ยืนยันส่งใบแจ้งซ่อม'))

    expect(await screen.findByText(/ส่งคำขอถี่เกินไป/)).toBeInTheDocument()
    const disabledButton = screen.getByRole('button', { name: /รออีก 1 วินาที/ })
    expect(disabledButton).toBeDisabled()

    await waitFor(
      () => expect(screen.getByRole('button', { name: /ยืนยันส่งใบแจ้งซ่อม/ })).not.toBeDisabled(),
      { timeout: 3000 }
    )
  })

  it('auto-fills Design and machine on blank QR report when typing a historical KI', async () => {
    render(
      <StepReport
        serial="UNKNOWN-QR"
        cylinder={null}
        machine={null}
        onSubmitted={() => {}}
        onBack={() => {}}
      />
    )
    await screen.findAllByText(/ระดับความเร่งด่วน/)
    // Wait for WorkOrderAPI.list() history load to settle before typing KI
    await waitFor(() => {
      fireEvent.change(screen.getByPlaceholderText('เช่น 12345'), { target: { value: '7777' } })
      expect(screen.getByPlaceholderText(/กรอกชื่อลายผ้า/)).toHaveValue('JACQUARD-Z')
    })

    expect(screen.getByText('DA-308M')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('alerts on QR machine mismatch, confirms before submit, and allows applying KI machine & design', async () => {
    createRepairRequest.mockResolvedValue({ data: { id: 'rr-new' } })
    render(
      <StepReport
        serial="SN-QR"
        cylinder={{ NewMC: 'DA-306M', Design: 'DSG-OLD' }}
        onSubmitted={() => {}}
        onBack={() => {}}
      />
    )
    await screen.findAllByText(/ระดับความเร่งด่วน/)

    await waitFor(() => {
      fireEvent.change(screen.getByPlaceholderText('เช่น 12345'), { target: { value: '7777' } })
      expect(screen.getByRole('alert')).toBeInTheDocument()
    })
    expect(screen.getByRole('alert')).toHaveTextContent(/รหัสเครื่อง \(M\/C\) และ Design ไม่ตรงกับประวัติของ KI 7777/)

    // Fill required fields and try to submit -> confirm prompt intercepts first
    fireEvent.change(screen.getByPlaceholderText(/อธิบายรายละเอียดอาการเสีย/), { target: { value: 'เข็มหัก' } })
    fireEvent.change(screen.getByPlaceholderText(/พิมพ์ชื่อ-นามสกุล หรือชื่อเล่นผู้แจ้ง/), { target: { value: 'สมชาย' } })
    fireEvent.change(screen.getByPlaceholderText('พิมพ์ชื่อช่างผู้รับผิดชอบ...'), { target: { value: 'ช.หนึ่ง' } })
    fireEvent.click(screen.getByText('ยืนยันส่งใบแจ้งซ่อม'))

    expect(createRepairRequest).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()

    // Apply KI machine & Design -> clears alert, updates Target Asset M/C, submits cleanly
    fireEvent.click(screen.getByText(/ใช้เครื่อง & Design ตาม KI/))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('DA-308M')).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/กรอกชื่อลายผ้า/)).toHaveValue('JACQUARD-Z')

    fireEvent.click(screen.getByText('ยืนยันส่งใบแจ้งซ่อม'))
    await waitFor(() => expect(createRepairRequest).toHaveBeenCalledTimes(1))
    expect(createRepairRequest.mock.calls[0][0].machine_mc).toBe('DA-308M')
  })
})
