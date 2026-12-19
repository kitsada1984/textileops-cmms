import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { StepComplete } from './repairSteps'
import { AuthProvider } from '../../contexts/AuthContext'
import { WorkOrderAPI, SparePartAPI, StockTxnAPI } from '../../api/entities'
import { approveRepairRequest, completeRepairRequest, updateRepairRequest, syncRepairWorkOrderRecord } from '../../modules/repair'

// Characterization: lock StepComplete status-gate behavior before
// splitting the gates out (no logic change).

const workOrderApiMocks = vi.hoisted(() => {
  const list = vi.fn(async () => [])
  return {
    list,
    get: vi.fn(async (id) => {
      const rows = await list()
      return (Array.isArray(rows) ? rows : []).find((row) => (row.id || row._id || row.WO_ID) === id) || null
    }),
    update: vi.fn(async () => ({})),
    updateCas: vi.fn(async (id, patch) => ({ ...patch, id })),
    create: vi.fn(async () => ({})),
  }
})

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    SparePartAPI: {
      ...(orig.SparePartAPI || {}),
      list: vi.fn(async () => [{ id: 'p1', Part_Code: 'NDL-01', Part_Name_EN: 'เข็ม', Unit: 'ชิ้น', Unit_Price: 10, Stock_Qty: 5 }]),
      update: vi.fn(async () => ({})),
    },
    StockTxnAPI: { ...(orig.StockTxnAPI || {}), create: vi.fn(async () => ({})) },
    WorkOrderAPI: { ...(orig.WorkOrderAPI || {}), ...workOrderApiMocks },
  }
})

vi.mock('../../modules/repair', async (importOriginal) => {
  const mod = await importOriginal()
  return {
    ...mod,
    approveRepairRequest: vi.fn(async () => ({ ok: true, data: { id: 'r1', status: 'APPROVED' } })),
    completeRepairRequest: vi.fn(async () => ({ ok: true, data: { id: 'r1', status: 'COMPLETED' } })),
    updateRepairRequest: vi.fn(async (id, payload) => ({ ok: true, data: { id, ...payload } })),
    syncRepairWorkOrderRecord: vi.fn(async () => ({ action: 'none' })),
  }
})

const base = {
  repair_details: '',
  technician_name: '',
  parts_used: '',
  approved_at: new Date().toISOString(),
}

describe('StepComplete characterization', () => {
  // Every test relies on the hoisted factory defaults. Restore them after each
  // test so a previous test's implementations (list/get/update/updateCas/create,
  // repair writes, spare-part mocks) cannot mask a failure by test order.
  afterEach(() => {
    workOrderApiMocks.list.mockReset().mockResolvedValue([])
    workOrderApiMocks.get.mockReset().mockImplementation(async (id) => {
      const rows = await workOrderApiMocks.list()
      return (Array.isArray(rows) ? rows : []).find((row) => (row.id || row._id || row.WO_ID) === id) || null
    })
    workOrderApiMocks.update.mockReset().mockResolvedValue({})
    workOrderApiMocks.updateCas.mockReset().mockImplementation(async (id, patch) => ({ ...patch, id }))
    workOrderApiMocks.create.mockReset().mockResolvedValue({})
    completeRepairRequest.mockReset().mockResolvedValue({ ok: true, data: { id: 'r1', status: 'COMPLETED' } })
    updateRepairRequest.mockReset().mockImplementation(async (id, payload) => ({ ok: true, data: { id, ...payload } }))
    syncRepairWorkOrderRecord.mockReset().mockResolvedValue({ action: 'none' })
    SparePartAPI.list.mockReset().mockResolvedValue([{ id: 'p1', Part_Code: 'NDL-01', Part_Name_EN: 'เข็ม', Unit: 'ชิ้น', Unit_Price: 10, Stock_Qty: 5 }])
    SparePartAPI.update.mockReset().mockResolvedValue({})
    StockTxnAPI.create.mockReset().mockResolvedValue({})
  })

  it('gates PENDING requests with approval message', async () => {
    render(<StepComplete request={{ ...base, status: 'PENDING' }} onUpdated={() => {}} />)

    expect(await screen.findAllByText('ไม่สามารถปิดงานได้')).not.toHaveLength(0)
  })

  it('gates REJECTED requests', async () => {
    render(<StepComplete request={{ ...base, status: 'REJECTED' }} onUpdated={() => {}} />)

    expect(await screen.findAllByText('งานถูกปฏิเสธแล้ว')).not.toHaveLength(0)
  })

  it('gates COMPLETED requests', async () => {
    render(<StepComplete request={{ ...base, status: 'COMPLETED' }} onUpdated={() => {}} />)

    expect(await screen.findAllByText('ปิดงานซ่อมเสร็จสมบูรณ์')).not.toHaveLength(0)
  })

  it('shows the spare-parts picker for approved requests', async () => {
    render(<StepComplete request={{ ...base, status: 'APPROVED' }} onUpdated={() => {}} />)

    expect(await screen.findAllByText(/อะไหล่ที่เบิกใช้/)).not.toHaveLength(0)
  })

  it('shows the duration summary and interruption toggle', async () => {
    render(<StepComplete request={{ ...base, status: 'APPROVED' }} onUpdated={() => {}} />)

    expect(await screen.findAllByText(/สรุปเวลาปฏิบัติงาน/)).not.toHaveLength(0)
  })

  it('offers the closing-status dropdown before confirming', async () => {
    render(<StepComplete request={{ ...base, status: 'APPROVED' }} onUpdated={() => {}} />)

    const select = await screen.findByTitle('สถานะหลังบันทึกปิดงาน')
    expect(select.value).toBe('COMPLETED')
    const names = Array.from(select.querySelectorAll('option')).map((o) => o.textContent).join(' ')
    for (const label of ['กำลังทำ', 'รอช่าง', 'รออะไหล่', 'รอสรุป', 'รอเทส-ย้อม', 'เสร็จสิ้น', 'ยกเลิก']) {
      expect(names).toContain(label)
    }
  })

  it('syncs the work order as WAITING_DYE_TEST when the tech chooses it', async () => {
    const onUpdated = vi.fn()
    render(<StepComplete request={{ ...base, status: 'APPROVED', id: 'r1', request_no: 'RR-1' }} onUpdated={onUpdated} />)

    fireEvent.change(screen.getByPlaceholderText('ชื่อช่างผู้ปฏิบัติงาน'), { target: { value: 'ช่างหนึ่ง' } })
    fireEvent.change(screen.getByPlaceholderText(/อธิบายวิธีแก้ไข/), { target: { value: 'เปลี่ยนเข็มใหม่' } })
    fireEvent.change(await screen.findByTitle('สถานะหลังบันทึกปิดงาน'), { target: { value: 'WAITING_DYE_TEST' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ }))

    await waitFor(() => {
      expect(WorkOrderAPI.create).toHaveBeenCalledWith(expect.objectContaining({ Status: 'WAITING_DYE_TEST' }))
    })
    // A pause state must not publish a completion duration into the WO comment;
    // the later completion would otherwise reuse it as the final duration.
    const createdWo = WorkOrderAPI.create.mock.calls[0][0]
    const meta = JSON.parse(createdWo.Comment)
    expect(meta).not.toHaveProperty('net_working_hours')
    expect(onUpdated).toHaveBeenCalled()
  })

  it('A4 follow-up: terminal StepComplete closes a live active interruption log before syncing the WO', async () => {
    const activeLog = {
      id: 'INT-LIVE',
      is_active: true,
      pulled_techs: ['ช่างสมชาย'],
      start_time: '2026-11-18T01:00:00.000Z',
    }
    const liveWo = {
      id: 'wo-step',
      WO_ID: 'WO-RR-STEP',
      Status: 'IN_PROGRESS',
      updated_at: 'U1',
      Comment: JSON.stringify({
        synced_from_repair: true,
        request_no: 'RR-STEP',
        req_id: 'r-step',
        interruption_logs: [activeLog],
      }),
    }

    render(
      <StepComplete
        request={{
          ...base,
          id: 'r-step',
          request_no: 'RR-STEP',
          status: 'IN_PROGRESS',
          technician_name: 'ช่างสมชาย',
        }}
        onUpdated={() => {}}
        currentUser={{ role: 'technician', full_name: 'ช่างสมชาย' }}
      />
    )

    await waitFor(() => expect(workOrderApiMocks.list).toHaveBeenCalled())
    // Simulate a log appended by another device after this form's initial
    // hydrated snapshot: the submit path must still close it.
    workOrderApiMocks.list.mockResolvedValue([liveWo])
    fireEvent.change(screen.getByPlaceholderText(/อธิบายวิธีแก้ไข/), {
      target: { value: 'ซ่อมเสร็จแล้ว' },
    })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ }))

    await waitFor(() => expect(workOrderApiMocks.updateCas).toHaveBeenCalled())
    const interruptionPatch = workOrderApiMocks.updateCas.mock.calls
      .map(([, patch]) => patch)
      .find((patch) => String(patch?.Comment || '').includes('INT-LIVE'))
    expect(interruptionPatch).toBeTruthy()
    const meta = JSON.parse(interruptionPatch.Comment)
    expect(meta.interruption_logs).toHaveLength(1)
    expect(meta.interruption_logs[0]).toMatchObject({
      id: 'INT-LIVE',
      is_active: false,
      end_time: expect.any(String),
    })
  })

  it('records used parts as a note without deducting stock', async () => {
    const onUpdated = vi.fn()
    render(<StepComplete request={{ ...base, status: 'APPROVED', id: 'r1', request_no: 'RR-1' }} onUpdated={onUpdated} />)

    const picker = (await screen.findAllByRole('combobox'))[0]
    fireEvent.change(picker, { target: { value: 'p1' } })
    fireEvent.click(screen.getAllByRole('button', { name: /\+ เพิ่ม/ })[0])
    fireEvent.change(screen.getByPlaceholderText('ชื่อช่างผู้ปฏิบัติงาน'), { target: { value: 'ช่างหนึ่ง' } })
    fireEvent.change(screen.getByPlaceholderText(/อธิบายวิธีแก้ไข/), { target: { value: 'เปลี่ยนเข็มใหม่' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ }))

    await waitFor(() => {
      expect(onUpdated).toHaveBeenCalled()
    })
    expect(completeRepairRequest).toHaveBeenCalledWith(
      'r1',
      expect.objectContaining({ parts_used: expect.stringContaining('เข็ม') }),
      { expectedStatus: 'APPROVED' }
    )
    expect(SparePartAPI.update).not.toHaveBeenCalled()
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
  })

  it('A1: surfaces linked-WO sync failure on manual completion and still completes the repair', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const onUpdated = vi.fn()

    render(
      <StepComplete
        request={{
          ...base,
          id: 'r-a1',
          request_no: 'RR-A1',
          status: 'IN_PROGRESS',
          technician_name: 'ช่างสมชาย',
        }}
        onUpdated={onUpdated}
        currentUser={{ role: 'technician', full_name: 'ช่างสมชาย' }}
      />
    )

    try {
      await waitFor(() => expect(workOrderApiMocks.list).toHaveBeenCalled())
      workOrderApiMocks.list.mockRejectedValue(new Error('WO list down'))
      fireEvent.change(screen.getByPlaceholderText(/อธิบายวิธีแก้ไข/), {
        target: { value: 'ซ่อมเสร็จแล้ว' },
      })
      fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ }))

      await waitFor(() => {
        expect(completeRepairRequest).toHaveBeenCalledWith(
          'r-a1',
          expect.objectContaining({ status: 'COMPLETED' }),
          { expectedStatus: 'IN_PROGRESS' }
        )
      })
      await waitFor(() => {
        expect(screen.getByText(/ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ/)).toBeInTheDocument()
      })
      expect(onUpdated).toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('blocks unauthorized user with lock notice and disables confirmation button', async () => {
    const unauthTech = { role: 'technician', full_name: 'ช่างวิชัย' }
    const assignedReq = { ...base, status: 'APPROVED', technician_name: 'ช่างสมชาย' }

    render(<StepComplete request={assignedReq} onUpdated={() => {}} currentUser={unauthTech} />)

    expect(screen.getByText(/เฉพาะช่างที่ได้รับมอบหมาย/)).toBeInTheDocument()
    const btn = screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ })
    expect(btn).toBeDisabled()
  })

  it('hides quick-approve bypass button on PENDING from regular technicians and shows only to supervisor/admin', () => {
    const { rerender } = render(
      <StepComplete request={{ ...base, status: 'PENDING' }} onUpdated={() => {}} currentUser={{ role: 'technician', full_name: 'ช่างเอ' }} />
    )
    expect(screen.queryByRole('button', { name: /อนุมัติและบันทึกผลซ่อมทันที/ })).toBeNull()

    rerender(
      <StepComplete request={{ ...base, status: 'PENDING' }} onUpdated={() => {}} currentUser={{ role: 'supervisor', full_name: 'หัวหน้า' }} />
    )
    expect(screen.getByRole('button', { name: /อนุมัติและบันทึกผลซ่อมทันที/ })).toBeInTheDocument()
  })

  it('quick approve sends expectedStatus PENDING so a concurrent decision is not overwritten', async () => {
    render(
      <StepComplete
        request={{ ...base, status: 'PENDING', id: 'r-quick' }}
        onUpdated={vi.fn()}
        currentUser={{ role: 'supervisor', full_name: 'หัวหน้า' }}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: /อนุมัติและบันทึกผลซ่อมทันที/ }))

    await waitFor(() => {
      expect(approveRepairRequest).toHaveBeenCalledWith(
        'r-quick',
        expect.objectContaining({ status: 'APPROVED' }),
        { skipNotification: true, expectedStatus: 'PENDING' }
      )
    })
  })

  it('passes closingStatus WAITING_DYE_TEST into completeRepairRequest so RR stays pending', async () => {
    const onUpdated = vi.fn()
    render(<StepComplete request={{ ...base, status: 'APPROVED', id: 'r-dye', request_no: 'RR-DYE' }} onUpdated={onUpdated} />)

    fireEvent.change(screen.getByPlaceholderText('ชื่อช่างผู้ปฏิบัติงาน'), { target: { value: 'ช่างหนึ่ง' } })
    fireEvent.change(screen.getByPlaceholderText(/อธิบายวิธีแก้ไข/), { target: { value: 'ลองเดินเครื่องแล้วรอเทสย้อม' } })
    fireEvent.change(await screen.findByTitle('สถานะหลังบันทึกปิดงาน'), { target: { value: 'WAITING_DYE_TEST' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ }))

    await waitFor(() => {
      expect(completeRepairRequest).toHaveBeenCalledWith(
        'r-dye',
        expect.objectContaining({ status: 'WAITING_DYE_TEST' }),
        { expectedStatus: 'APPROVED' }
      )
    })
  })

  it('auto-accepts APPROVED request into IN_PROGRESS immediately on view without a manual accept button, and skips WAITING_DYE_TEST or unauthorized viewers', async () => {
    updateRepairRequest.mockClear()
    const onRequestChange = vi.fn()
    render(
      <StepComplete
        request={{ ...base, id: 'r-auto', request_no: 'RR-AUTO', status: 'APPROVED', technician_name: 'kitsada' }}
        onUpdated={() => {}}
        onRequestChange={onRequestChange}
        currentUser={{ role: 'technician', full_name: 'kitsada' }}
      />
    )

    expect(screen.queryByRole('button', { name: /กดรับงาน/ })).toBeNull()

    await waitFor(() => {
      expect(updateRepairRequest).toHaveBeenCalledWith(
        'r-auto',
        expect.objectContaining({ status: 'IN_PROGRESS', technician_name: 'kitsada' })
      )
      expect(onRequestChange).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'r-auto', status: 'IN_PROGRESS' })
      )
    })

    // Non-APPROVED status (WAITING_DYE_TEST) and unauthorized users must NOT auto-accept
    updateRepairRequest.mockClear()
    render(
      <StepComplete
        request={{ ...base, id: 'r-dye-view', status: 'WAITING_DYE_TEST', technician_name: 'kitsada' }}
        onUpdated={() => {}}
        currentUser={{ role: 'technician', full_name: 'kitsada' }}
      />
    )
    render(
      <StepComplete
        request={{ ...base, id: 'r-unauth', status: 'APPROVED', technician_name: 'ช่างอื่น' }}
        onUpdated={() => {}}
        currentUser={{ role: 'technician', full_name: 'kitsada' }}
      />
    )
    expect(updateRepairRequest).not.toHaveBeenCalled()
  })

  it('residual A-5: warns the user and logs when auto-accept linked-WO sync fails', async () => {
    syncRepairWorkOrderRecord.mockRejectedValueOnce(new Error('linked WO down'))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const onRequestChange = vi.fn()
    render(
      <StepComplete
        request={{ ...base, id: 'r-auto-sync', request_no: 'RR-AUTO-SYNC', status: 'APPROVED', technician_name: 'kitsada' }}
        onUpdated={() => {}}
        onRequestChange={onRequestChange}
        currentUser={{ role: 'technician', full_name: 'kitsada' }}
      />
    )

    try {
      await waitFor(() => expect(syncRepairWorkOrderRecord).toHaveBeenCalled())
      await waitFor(() => {
        expect(screen.getByText(/ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ/)).toBeInTheDocument()
      })
      expect(onRequestChange).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'r-auto-sync', status: 'IN_PROGRESS' })
      )
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Auto-accept sync warning'),
        expect.any(Error)
      )
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('fails closed when mounted inside AuthProvider with unauthenticated user (user: null)', () => {
    try { localStorage.clear() } catch {}
    render(
      <AuthProvider>
        <StepComplete request={{ ...base, id: 'r-anon', status: 'APPROVED', technician_name: 'ช่างสมชาย' }} onUpdated={() => {}} />
      </AuthProvider>
    )
    expect(screen.getByText(/เฉพาะช่างที่ได้รับมอบหมาย/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ })).toBeDisabled()
  })

  it('matches numeric spare-part IDs and closes active interruptions while preserving WO Comment metadata', async () => {
    SparePartAPI.list.mockResolvedValueOnce([
      { id: 7, Part_Code: 'BLT-07', Part_Name_EN: 'สายพาน', Unit: 'เส้น', Unit_Price: 120, Stock_Qty: 3 },
    ])
    WorkOrderAPI.list.mockResolvedValue([
      {
        id: 'wo-77',
        WO_ID: 'WO-RR-77',
        JobType: 'REPAIR',
        Comment: JSON.stringify({ request_no: 'RR-77', custom_tag: 'keep-me', daily_logs: [{ day: 1 }] }),
        Interruption_Logs: [{ id: 'int-1', task_name: 'งานด่วน', is_active: true, start_time: '2026-06-01T08:00:00Z' }],
      },
    ])
    completeRepairRequest.mockClear()
    const onUpdated = vi.fn()

    render(
      <StepComplete
        request={{
          ...base,
          id: 'r-num-int',
          request_no: 'RR-77',
          status: 'IN_PROGRESS',
          technician_name: 'ช่างสมชาย',
        }}
        onUpdated={onUpdated}
        currentUser={{ role: 'technician', full_name: 'ช่างสมชาย' }}
      />
    )

    // Pick numeric catalog part id=7 and add it
    const partSelect = (await screen.findAllByRole('combobox')).find((el) =>
      Array.from(el.options).some((opt) => opt.value === '7')
    )
    expect(partSelect).toBeTruthy()
    fireEvent.change(partSelect, { target: { value: '7' } })
    fireEvent.click(screen.getAllByRole('button', { name: /\+ เพิ่ม/ })[0])

    fireEvent.change(screen.getByPlaceholderText(/อธิบายวิธีแก้ไข/), { target: { value: 'เปลี่ยนสายพานสำเร็จ' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ }))

    await waitFor(() => {
      expect(completeRepairRequest).toHaveBeenCalledWith(
        'r-num-int',
        expect.objectContaining({
          parts_used: expect.stringContaining('BLT-07'),
          interruption_logs: [expect.objectContaining({ id: 'int-1', is_active: false })],
        }),
        { expectedStatus: 'IN_PROGRESS' }
      )
      expect(WorkOrderAPI.update).toHaveBeenCalledWith(
        'wo-77',
        expect.objectContaining({
          Comment: expect.stringContaining('"custom_tag":"keep-me"'),
        })
      )
    })
  })

  it('merges a daily log added to the live work order before the completion sync', async () => {
    const listRow = {
      id: 'wo-88',
      WO_ID: 'WO-RR-88',
      JobType: 'REPAIR',
      updated_at: 'U1',
      Comment: JSON.stringify({ request_no: 'RR-88', daily_logs: [{ id: 'D1' }] }),
    }
    const liveRow = {
      ...listRow,
      updated_at: 'U2',
      Comment: JSON.stringify({ request_no: 'RR-88', daily_logs: [{ id: 'D1' }, { id: 'D2' }] }),
    }
    WorkOrderAPI.list.mockResolvedValue([listRow])
    WorkOrderAPI.get.mockResolvedValue(liveRow)
    WorkOrderAPI.update.mockClear()
    WorkOrderAPI.updateCas.mockClear()
    WorkOrderAPI.updateCas.mockResolvedValue({ ...liveRow, updated_at: 'U3' })
    const onUpdated = vi.fn()

    render(
      <StepComplete
        request={{
          ...base,
          id: 'r-merge',
          request_no: 'RR-88',
          status: 'IN_PROGRESS',
          technician_name: 'ช่างสมชาย',
        }}
        onUpdated={onUpdated}
        currentUser={{ role: 'technician', full_name: 'ช่างสมชาย' }}
      />
    )

    fireEvent.change(screen.getByPlaceholderText(/อธิบายวิธีแก้ไข/), { target: { value: 'เปลี่ยนสายพานสำเร็จ' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ }))

    await waitFor(() => {
      expect(WorkOrderAPI.updateCas).toHaveBeenCalledWith('wo-88', expect.any(Object), { expectedUpdatedAt: 'U2' })
    })
    const patch = WorkOrderAPI.updateCas.mock.calls[0][1]
    expect(JSON.parse(patch.Comment).daily_logs).toEqual(expect.arrayContaining([{ id: 'D2' }]))
    expect(WorkOrderAPI.update).not.toHaveBeenCalled()
    expect(onUpdated).toHaveBeenCalled()
  })

  it('preserves decoded daily/interruption logs on a legacy work order without JSON comment meta', async () => {
    const listRow = {
      id: 'wo-legacy',
      WO_ID: 'WO-RR-LEGACY',
      JobType: 'REPAIR',
      updated_at: 'U1',
      Comment: 'งานซ่อมเดิม',
    }
    // `get()` decodes the tag-encoded daily log into a JSON string and returns
    // interruption logs as an array; the comment itself carries no JSON meta.
    const liveRow = {
      ...listRow,
      updated_at: 'U2',
      DailyLogs: JSON.stringify([{ id: 'D-LEGACY' }]),
      Interruption_Logs: [{
        id: 'I-LEGACY',
        is_active: false,
        end_time: '2026-11-18T05:00:00.000Z',
      }],
    }
    WorkOrderAPI.list.mockResolvedValue([listRow])
    WorkOrderAPI.get.mockResolvedValue(liveRow)
    WorkOrderAPI.update.mockClear()
    WorkOrderAPI.updateCas.mockClear()
    WorkOrderAPI.updateCas.mockResolvedValue({ ...liveRow, updated_at: 'U3' })
    const onUpdated = vi.fn()

    render(
      <StepComplete
        request={{
          ...base,
          id: 'r-legacy',
          request_no: 'RR-LEGACY',
          status: 'IN_PROGRESS',
          technician_name: 'ช่างสมชาย',
        }}
        onUpdated={onUpdated}
        currentUser={{ role: 'technician', full_name: 'ช่างสมชาย' }}
      />
    )

    fireEvent.change(screen.getByPlaceholderText(/อธิบายวิธีแก้ไข/), { target: { value: 'เปลี่ยนสายพานสำเร็จ' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ }))

    await waitFor(() => {
      expect(WorkOrderAPI.updateCas).toHaveBeenCalledWith('wo-legacy', expect.any(Object), { expectedUpdatedAt: 'U2' })
    })
    const patch = WorkOrderAPI.updateCas.mock.calls[0][1]
    const meta = JSON.parse(patch.Comment)
    expect(meta.daily_logs).toEqual([{ id: 'D-LEGACY' }])
    expect(meta.interruption_logs).toEqual([{
      id: 'I-LEGACY',
      is_active: false,
      end_time: '2026-11-18T05:00:00.000Z',
    }])
    expect(onUpdated).toHaveBeenCalled()
  })

  it('keeps the earlier live stop time for the same interruption id', async () => {
    const log = {
      id: 'int-same',
      task_name: 'งานแทรก',
      start_time: '2026-06-01T08:00:00Z',
      is_active: true,
    }
    const liveStopped = {
      ...log,
      is_active: false,
      end_time: '2026-06-01T08:30:00Z',
      resumed_at: '2026-06-01T08:30:00Z',
    }
    const listRow = {
      id: 'wo-same',
      WO_ID: 'WO-RR-SAME',
      JobType: 'REPAIR',
      updated_at: 'U1',
      Comment: 'งานซ่อมเดิม',
      Interruption_Logs: [log],
    }
    const liveRow = { ...listRow, updated_at: 'U2', Interruption_Logs: [liveStopped] }
    WorkOrderAPI.list.mockResolvedValue([listRow])
    WorkOrderAPI.get.mockResolvedValue(liveRow)
    WorkOrderAPI.updateCas.mockClear()
    WorkOrderAPI.updateCas.mockResolvedValue({ ...liveRow, updated_at: 'U3' })

    render(
      <StepComplete
        request={{ ...base, id: 'r-same', request_no: 'RR-SAME', status: 'IN_PROGRESS', technician_name: 'ช่างสมชาย', interruption_logs: [log] }}
        onUpdated={vi.fn()}
        currentUser={{ role: 'technician', full_name: 'ช่างสมชาย' }}
      />
    )

    fireEvent.change(screen.getByPlaceholderText(/อธิบายวิธีแก้ไข/), { target: { value: 'ซ่อมเสร็จ' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ }))

    await waitFor(() => expect(WorkOrderAPI.updateCas).toHaveBeenCalled())
    const meta = JSON.parse(WorkOrderAPI.updateCas.mock.calls[0][1].Comment)
    expect(meta.interruption_logs).toHaveLength(1)
    expect(meta.interruption_logs[0].end_time).toBe('2026-06-01T08:30:00Z')
    expect(meta.interruption_logs[0].is_active).toBe(false)
  })

  it('A-17 regression: merges local closed interruptions with concurrent live WO interruption logs', async () => {
    const localLog = {
      id: 'int-local-a17',
      task_name: 'งานในมือ',
      is_active: true,
      start_time: '2026-06-01T08:00:00Z',
    }
    const liveConcurrentLog = {
      id: 'int-live-a17',
      task_name: 'งานแทรกจากอีกอุปกรณ์',
      is_active: false,
      start_time: '2026-06-01T08:15:00Z',
      end_time: '2026-06-01T08:30:00Z',
    }
    const listRow = {
      id: 'wo-a17',
      WO_ID: 'WO-RR-A17',
      JobType: 'REPAIR',
      updated_at: 'U1',
      Comment: 'งานซ่อมเดิม',
      Interruption_Logs: [localLog],
    }
    const liveRow = {
      ...listRow,
      updated_at: 'U2',
      Interruption_Logs: [localLog, liveConcurrentLog],
    }
    WorkOrderAPI.list.mockResolvedValue([listRow])
    WorkOrderAPI.get.mockResolvedValue(liveRow)
    WorkOrderAPI.update.mockClear()
    WorkOrderAPI.updateCas.mockClear()
    WorkOrderAPI.updateCas.mockResolvedValue({ ...liveRow, updated_at: 'U3' })

    render(
      <StepComplete
        request={{
          ...base,
          id: 'r-a17',
          request_no: 'RR-A17',
          status: 'IN_PROGRESS',
          technician_name: 'ช่างสมชาย',
          interruption_logs: [localLog],
        }}
        onUpdated={vi.fn()}
        currentUser={{ role: 'technician', full_name: 'ช่างสมชาย' }}
      />
    )

    fireEvent.change(screen.getByPlaceholderText(/อธิบายวิธีแก้ไข/), { target: { value: 'ซ่อมเสร็จ' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ }))

    await waitFor(() => {
      expect(WorkOrderAPI.updateCas).toHaveBeenCalledWith('wo-a17', expect.any(Object), { expectedUpdatedAt: 'U2' })
    })
    const patch = WorkOrderAPI.updateCas.mock.calls[0][1]
    const meta = JSON.parse(patch.Comment)
    const ids = meta.interruption_logs.map((log) => log.id)
    expect(ids).toEqual(expect.arrayContaining(['int-local-a17', 'int-live-a17']))
    expect(meta.interruption_logs.find((log) => log.id === 'int-local-a17').is_active).toBe(false)
  })
})

describe('StepComplete cancel permission helper parity (B-05)', () => {
  it('allows a privileged role alias (head_tech) to cancel a repair request', async () => {
    completeRepairRequest.mockClear()
    render(
      <StepComplete
        request={{ ...base, status: 'APPROVED', id: 'r-headtech', request_no: 'RR-HT' }}
        onUpdated={vi.fn()}
        currentUser={{ role: 'head_tech', full_name: 'หัวหน้าช่าง' }}
      />
    )

    fireEvent.change(screen.getByPlaceholderText('ชื่อช่างผู้ปฏิบัติงาน'), { target: { value: 'ช่างหนึ่ง' } })
    fireEvent.change(screen.getByPlaceholderText(/อธิบายวิธีแก้ไข/), { target: { value: 'ยกเลิกงานซ่อม' } })
    fireEvent.change(await screen.findByTitle('สถานะหลังบันทึกปิดงาน'), { target: { value: 'CANCELLED' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ }))

    await waitFor(() => {
      expect(completeRepairRequest).toHaveBeenCalledWith(
        'r-headtech',
        expect.objectContaining({ status: 'CANCELLED' }),
        { expectedStatus: 'APPROVED' }
      )
    })
  })
})
