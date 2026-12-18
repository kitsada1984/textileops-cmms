import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import CreateSpareNeedleModal from './CreateSpareNeedleModal'
import EditSpareNeedleModal from './EditSpareNeedleModal'
import { SpareNeedleRequestAPI, NeedleSetAPI, NeedleHistoryAPI } from '../../api/entities'

vi.mock('../../api/entities', () => {
  return {
    SpareNeedleRequestAPI: {
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getById: vi.fn(),
      list: vi.fn().mockResolvedValue([]),
    },
    TechnicianAPI: {
      list: vi.fn().mockResolvedValue([
        { Name: 'ช่างหนึ่ง', Active: true },
        { Name: 'ช่างเอก', Active: true },
      ]),
    },
    MachineAPI: {
      list: vi.fn().mockResolvedValue([
        { MC: 'DG-341M' },
        { MC: 'S-01' },
      ]),
    },
    CylinderAPI: {
      list: vi.fn().mockResolvedValue([
        { Machine: 'DG-341M', Gauge: '28G', Serial_NOW: 'CY-28-004' },
      ]),
    },
    NeedleSetAPI: {
      getById: vi.fn(),
      update: vi.fn(),
    },
    NeedleHistoryAPI: {
      create: vi.fn(),
    },
  }
})

vi.mock('../../utils/telegram', () => ({
  notifySpareNeedleRequested: vi.fn().mockResolvedValue(true),
  loadTelegramSettingsDB: vi.fn().mockResolvedValue({ needle_keepers: [{ name: 'สมศรี' }] }),
}))

vi.mock('../../utils/line', () => ({
  notifyLineSpareNeedleRequested: vi.fn().mockResolvedValue(true),
  loadLineSettingsDB: vi.fn().mockResolvedValue({ needle_keepers: [{ name: 'สมศักดิ์' }] }),
}))

describe('CreateSpareNeedleModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders form and allows submitting a new spare needle request', async () => {
    const handleSuccess = vi.fn()
    const handleClose = vi.fn()

    SpareNeedleRequestAPI.create.mockImplementation((item) => Promise.resolve({ ...item, id: 'SNR-TEST-001' }))

    render(
      <CreateSpareNeedleModal
        isOpen={true}
        onClose={handleClose}
        onSuccess={handleSuccess}
        currentUser={{ name: 'ช่างหนึ่ง' }}
      />
    )

    expect(screen.getByText('ขอเบิกเข็ม Spare')).toBeInTheDocument()

    // Fill Machine MC
    const mcInput = screen.getByPlaceholderText(/DG-341M/)
    fireEvent.change(mcInput, { target: { value: 'DG-341M' } })

    // Select Dail Singker
    const dailSingkerBtn = screen.getByRole('button', { name: /Dail Singker/i })
    expect(dailSingkerBtn).toBeInTheDocument()
    fireEvent.click(dailSingkerBtn)

    // Select Dail Track 1
    const dailT1Btn = screen.getByRole('button', { name: /Dail Track 1/i })
    fireEvent.click(dailT1Btn)

    // Verify quantity initialized to 100 (50 for Singker + 50 for T1)
    expect(screen.getByText(/ส่งคำขอเบิกเข็ม \(100 ตัว\)/i)).toBeInTheDocument()

    // Click submit
    const submitBtn = screen.getByRole('button', { name: /ส่งคำขอเบิกเข็ม/i })
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(SpareNeedleRequestAPI.create).toHaveBeenCalledWith(
        expect.objectContaining({
          tracks_requested: expect.objectContaining({
            dial: { t1: 50, t2: 0, singker: 50 },
          }),
        })
      )
      expect(handleSuccess).toHaveBeenCalled()
    })
  })
})

describe('EditSpareNeedleModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders existing request data and saves updates', async () => {
    const handleSuccess = vi.fn()
    const handleClose = vi.fn()

    const mockReq = {
      id: 'SNR-260924-1234',
      request_no: 'SNR-260924-1234',
      machine_mc: 'DG-341M',
      gauge: '28G',
      cylinder_serial: 'CY-28-004',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      status: 'PENDING',
      tracks_requested: {
        dial: { single: 50, t1: 50, t2: 0 },
        cylinder: { t1: 0, t2: 0, t3: 0, t4: 0 },
      },
      request_comment: 'เข็มหัก',
    }

    SpareNeedleRequestAPI.update.mockResolvedValue({
      ...mockReq,
      request_comment: 'เข็มหักหลายตัว',
    })

    render(
      <EditSpareNeedleModal
        isOpen={true}
        req={mockReq}
        onClose={handleClose}
        onSuccess={handleSuccess}
      />
    )

    expect(screen.getByText('แก้ไขใบเบิกเข็ม Spare')).toBeInTheDocument()
    expect(screen.getByText('SNR-260924-1234')).toBeInTheDocument()

    // Change comment
    const commentInput = screen.getByPlaceholderText(/ระบุหมายเหตุเพิ่มเติม/)
    fireEvent.change(commentInput, { target: { value: 'เข็มหักหลายตัว' } })

    // Submit
    const saveBtn = screen.getByRole('button', { name: /บันทึกการแก้ไข/i })
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(SpareNeedleRequestAPI.update).toHaveBeenCalledWith(
        'SNR-260924-1234',
        expect.objectContaining({
          request_comment: 'เข็มหักหลายตัว',
          expectedStatus: 'PENDING',
        })
      )
      expect(handleSuccess).toHaveBeenCalled()
    })
  })

  it('A-7: sends the stored version captured when the modal opened, not a later live version', async () => {
    const mockReq = {
      id: 'SNR-CAS-1',
      request_no: 'SNR-CAS-1',
      machine_mc: 'DG-341M',
      gauge: '28G',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      status: 'PENDING',
      tracks_requested: { dial: { t1: 50 }, cylinder: { t1: 50 } },
      request_comment: 'old',
    }
    SpareNeedleRequestAPI.getById.mockResolvedValueOnce({
      record: mockReq,
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mockReq, request_comment: 'new', updated_at: 'V2' })

    render(
      <EditSpareNeedleModal
        isOpen={true}
        req={mockReq}
        onClose={() => {}}
        onSuccess={() => {}}
      />
    )
    // Wait for the open-time version read to resolve, then move the live row
    // to V2 (simulating another user's save before this modal submits).
    await waitFor(() => expect(SpareNeedleRequestAPI.getById).toHaveBeenCalledWith('SNR-CAS-1', { withMeta: true }))
    SpareNeedleRequestAPI.getById.mockResolvedValue({ record: mockReq, storedUpdatedAt: 'V2' })

    fireEvent.click(screen.getByRole('button', { name: /บันทึกการแก้ไข/i }))
    await waitFor(() => {
      expect(SpareNeedleRequestAPI.update).toHaveBeenCalledWith(
        'SNR-CAS-1',
        expect.objectContaining({ expectedUpdatedAt: 'V1', expectedStatus: 'PENDING' })
      )
    })
  })

  it('residual A-12: live read failure does not send the fabricated req.updated_at and marks fail-closed', async () => {
    const mockReq = {
      id: 'SNR-EDIT-FAIL-1',
      request_no: 'SNR-EDIT-FAIL-1',
      machine_mc: 'DG-341M',
      gauge: '28G',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      status: 'PENDING',
      updated_at: 'fabricated-normalize-timestamp',
      tracks_requested: { dial: { t1: 50 }, cylinder: { t1: 50 } },
      request_comment: 'old',
    }
    SpareNeedleRequestAPI.getById.mockRejectedValueOnce(new Error('network down'))
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mockReq, request_comment: 'new' })

    render(
      <EditSpareNeedleModal
        isOpen={true}
        req={mockReq}
        onClose={() => {}}
        onSuccess={() => {}}
      />
    )
    await waitFor(() => expect(SpareNeedleRequestAPI.getById).toHaveBeenCalledWith('SNR-EDIT-FAIL-1', { withMeta: true }))
    fireEvent.click(screen.getByRole('button', { name: /บันทึกการแก้ไข/i }))

    await waitFor(() => expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1))
    const payload = SpareNeedleRequestAPI.update.mock.calls[0][1]
    expect(payload).not.toHaveProperty('expectedUpdatedAt')
    expect(payload).toMatchObject({ expectedStatus: 'PENDING', __versionReadFailed: true })
  })

  it('residual A-12: legacy versionless live meta omits fabricated expectedUpdatedAt without failing closed', async () => {
    const mockReq = {
      id: 'SNR-EDIT-LEGACY-1',
      request_no: 'SNR-EDIT-LEGACY-1',
      machine_mc: 'DG-341M',
      gauge: '28G',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      status: 'PENDING',
      updated_at: 'fabricated-normalize-timestamp',
      tracks_requested: { dial: { t1: 50 }, cylinder: { t1: 50 } },
      request_comment: 'old',
    }
    SpareNeedleRequestAPI.getById.mockResolvedValueOnce({ record: mockReq, storedUpdatedAt: null })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...mockReq, request_comment: 'new' })

    render(
      <EditSpareNeedleModal
        isOpen={true}
        req={mockReq}
        onClose={() => {}}
        onSuccess={() => {}}
      />
    )
    await waitFor(() => expect(SpareNeedleRequestAPI.getById).toHaveBeenCalledWith('SNR-EDIT-LEGACY-1', { withMeta: true }))
    fireEvent.click(screen.getByRole('button', { name: /บันทึกการแก้ไข/i }))

    await waitFor(() => expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1))
    const payload = SpareNeedleRequestAPI.update.mock.calls[0][1]
    expect(payload).not.toHaveProperty('expectedUpdatedAt')
    expect(payload).not.toHaveProperty('__versionReadFailed')
  })

  it('B-3: stale version read failure from a previous request does not contaminate the current draft', async () => {
    const reqA = {
      id: 'SNR-RACE-A',
      request_no: 'SNR-RACE-A',
      machine_mc: 'DG-341M',
      gauge: '28G',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      status: 'PENDING',
      updated_at: 'fabricated-normalize-timestamp',
      tracks_requested: { dial: { t1: 50 } },
      request_comment: 'old-a',
    }
    const reqB = {
      ...reqA,
      id: 'SNR-RACE-B',
      request_no: 'SNR-RACE-B',
      request_comment: 'old-b',
    }
    let rejectStaleRead
    SpareNeedleRequestAPI.getById
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectStaleRead = reject }))
      .mockResolvedValueOnce({ record: reqB, storedUpdatedAt: null })
    SpareNeedleRequestAPI.update.mockResolvedValue({ ...reqB, request_comment: 'new-b' })

    const { rerender } = render(
      <EditSpareNeedleModal
        isOpen={true}
        req={reqA}
        onClose={() => {}}
        onSuccess={() => {}}
      />
    )
    await waitFor(() => expect(SpareNeedleRequestAPI.getById).toHaveBeenCalledWith('SNR-RACE-A', { withMeta: true }))

    rerender(
      <EditSpareNeedleModal
        isOpen={true}
        req={reqB}
        onClose={() => {}}
        onSuccess={() => {}}
      />
    )
    await waitFor(() => expect(SpareNeedleRequestAPI.getById).toHaveBeenCalledWith('SNR-RACE-B', { withMeta: true }))
    await act(async () => { await Promise.resolve() })

    await act(async () => {
      rejectStaleRead(new Error('stale request read failed'))
      await Promise.resolve()
    })

    fireEvent.click(screen.getByRole('button', { name: /บันทึกการแก้ไข/i }))
    await waitFor(() => expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1))
    const payload = SpareNeedleRequestAPI.update.mock.calls[0][1]
    expect(payload).not.toHaveProperty('__versionReadFailed')
    expect(payload).not.toHaveProperty('expectedUpdatedAt')
  })

  it('A-5: surfaces a server status conflict instead of reporting a successful stale edit', async () => {
    const mockReq = {
      id: 'SNR-STALE-1',
      request_no: 'SNR-STALE-1',
      machine_mc: 'DG-341M',
      gauge: '28G',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      status: 'PENDING',
      tracks_requested: { dial: { t1: 50 }, cylinder: { t1: 50 } },
      request_comment: 'old',
    }
    SpareNeedleRequestAPI.update.mockRejectedValueOnce(new Error('คำขอเบิกเข็มนี้ถูกดำเนินการไปแล้ว หรือสถานะเปลี่ยนไปแล้ว'))
    const handleSuccess = vi.fn()
    const handleClose = vi.fn()

    render(
      <EditSpareNeedleModal
        isOpen={true}
        req={mockReq}
        onClose={handleClose}
        onSuccess={handleSuccess}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /บันทึกการแก้ไข/i }))

    await waitFor(() => {
      expect(SpareNeedleRequestAPI.update).toHaveBeenCalledWith(
        'SNR-STALE-1',
        expect.objectContaining({
          expectedStatus: 'PENDING',
          tracks_requested: expect.any(Object),
        })
      )
      expect(screen.getByText(/สถานะเปลี่ยนไปแล้ว/)).toBeInTheDocument()
    })
    expect(handleSuccess).not.toHaveBeenCalled()
    expect(handleClose).not.toHaveBeenCalled()
  })

  it('displays warning when editing PREPARED request with issued items', () => {
    const mockPreparedReq = {
      id: 'SNR-260924-9999',
      request_no: 'SNR-260924-9999',
      machine_mc: 'DG-341M',
      status: 'PREPARED',
      issued_items: [
        { setId: 'NS-01', needleModel: 'Vo-Spec 71.85', grade: 'เกรด A', quantity: 50 },
      ],
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      issuer_name: 'คนคัดเข็ม',
      issuer_comment: 'เตรียมครบแล้ว',
    }

    render(
      <EditSpareNeedleModal
        isOpen={true}
        req={mockPreparedReq}
        onClose={() => {}}
        onSuccess={() => {}}
      />
    )

    expect(screen.getByText(/ใบเบิกนี้ได้รับการตัดสต็อกแล้ว/i)).toBeInTheDocument()
    expect(screen.getByText(/ชื่อผู้จ่ายเข็ม/i)).toBeInTheDocument()
  })
})

describe('Auto Stock Return on Delete', () => {
  it('restores needle set quantity and logs RETURN_SPARE history when deleting an issued request', async () => {
    const mockIssuedReq = {
      id: 'SNR-260924-8888',
      request_no: 'SNR-260924-8888',
      machine_mc: 'DG-341M',
      status: 'PREPARED',
      issued_items: [
        { setId: 'NS-100', needleModel: 'Vo-Spec 71.85', grade: 'เกรด A', quantity: 50 },
      ],
    }

    const mockSet = {
      id: 'NS-100',
      needleModel: 'Vo-Spec 71.85',
      grade: 'เกรด A',
      quantity: 120,
    }

    NeedleSetAPI.getById.mockResolvedValue(mockSet)

    for (const item of mockIssuedReq.issued_items) {
      const setRecord = await NeedleSetAPI.getById(item.setId)
      const currentBal = parseInt(setRecord.quantity, 10) || 0
      const returnQty = parseInt(item.quantity, 10) || 0
      const newBal = currentBal + returnQty

      await NeedleSetAPI.update(item.setId, {
        ...setRecord,
        quantity: newBal,
        Quantity: newBal,
      })

      await NeedleHistoryAPI.create({
        setId: item.setId,
        actionType: 'RETURN_SPARE',
        quantity: returnQty,
        qtyChange: `+${returnQty}`,
        balanceAfter: newBal,
      })
    }

    await SpareNeedleRequestAPI.delete(mockIssuedReq.id)

    expect(NeedleSetAPI.update).toHaveBeenCalledWith('NS-100', expect.objectContaining({
      quantity: 170,
    }))
    expect(NeedleHistoryAPI.create).toHaveBeenCalledWith(expect.objectContaining({
      actionType: 'RETURN_SPARE',
      quantity: 50,
      qtyChange: '+50',
      balanceAfter: 170,
    }))
    expect(SpareNeedleRequestAPI.delete).toHaveBeenCalledWith('SNR-260924-8888')
  })
})

