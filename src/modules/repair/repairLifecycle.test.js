import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  normalizeRepairRecord,
  encodeRepairProblemDescription,
  buildRepairProblemDescriptionMeta,
} from './repairNormalizer'
import {
  createRepairRequest,
  approveRepairRequest,
  completeRepairRequest,
  updateRepairRequest,
  deleteRepairRequestCascade,
  isWorkOrderLinkedToRepair,
  mapRepairStatusToWorkOrderStatus,
  syncRepairWorkOrderRecord,
  isRepairWorkOrderSyncFailure,
  mapWorkOrderStatusToRepairStatus,
  syncWorkOrderToRepairRequest,
  sanitizeRepairRequestPayload,
  REPAIR_REQUEST_COLUMNS,
} from './repairLifecycle'
import { supabase } from '../../supabase'
import * as telegramUtils from '../../utils/telegram'
import * as lineUtils from '../../utils/line'
import * as realtimeSync from '../../api/realtimeSync'

vi.mock('../../supabase', () => ({
  supabase: {
    from: vi.fn(),
  },
}))

vi.mock('../../utils/telegram', () => ({
  notifySupervisor: vi.fn().mockResolvedValue({ ok: true }),
  notifyTechnician: vi.fn().mockResolvedValue({ ok: true }),
  notifyCompleted: vi.fn().mockResolvedValue({ ok: true }),
}))

vi.mock('../../utils/line', () => ({
  notifyLineNewRepair: vi.fn().mockResolvedValue({ ok: true }),
  notifyLineTechnician: vi.fn().mockResolvedValue({ ok: true }),
  notifyLineCompleted: vi.fn().mockResolvedValue({ ok: true }),
}))

describe('Repair Normalizer', () => {
  it('A1: identifies both failed actions and attached sync errors as failures', () => {
    expect(isRepairWorkOrderSyncFailure({ action: 'failed' })).toBe(true)
    expect(isRepairWorkOrderSyncFailure({ action: 'none', error: new Error('read failed') })).toBe(true)
    expect(isRepairWorkOrderSyncFailure({ action: 'none' })).toBe(false)
    expect(isRepairWorkOrderSyncFailure(null)).toBe(false)
  })

  it('normalizes standard row with basic fields', () => {
    const raw = {
      id: 101,
      Design: 'DG-001',
      KI: 'KI-889',
      roll_no: '12',
      problem_description: 'เข็มหัก',
      status: 'PENDING',
    }
    const res = normalizeRepairRecord(raw)
    expect(res.Design).toBe('DG-001')
    expect(res.KI).toBe('KI-889')
    expect(res.roll_no).toBe('12')
    expect(res.repair_type).toBe('COMPLEX')
    expect(res.problem_description).toBe('เข็มหัก')
  })

  it('extracts metadata from embedded JSON comment', () => {
    const raw = {
      id: 102,
      problem_description: '<!--PROD:{"Design":"STRIPE-20","KI":"KI-999","roll_no":"45","repair_type":"EASY"}-->\n\nเส้นด้ายขาด',
      status: 'APPROVED',
      technician_name: 'สมชาย',
    }
    const res = normalizeRepairRecord(raw)
    expect(res.Design).toBe('STRIPE-20')
    expect(res.KI).toBe('KI-999')
    expect(res.roll_no).toBe('45')
    expect(res.repair_type).toBe('EASY')
    expect(res.problem_description).toBe('เส้นด้ายขาด')
  })

  it('round-trips completion durations and interruptions through the PROD meta', () => {
    const encoded = encodeRepairProblemDescription('เข็มหัก', {
      Design: 'D1',
      KI: 'K1',
      roll_no: '7',
      repair_type: 'COMPLEX',
      interruption_logs: [{ id: 'I1', duration_hours: 0.5 }],
      gross_duration_hours: 3.5,
      sunday_duration_hours: 0,
      lost_duration_hours: 0.5,
      net_working_hours: 3,
    })

    const res = normalizeRepairRecord({ id: 104, problem_description: encoded })

    expect(res.problem_description).toBe('เข็มหัก')
    expect(res.net_working_hours).toBe(3)
    expect(res.gross_duration_hours).toBe(3.5)
    // Zero is a real value (same-day work), not "absent".
    expect(res.sunday_duration_hours).toBe(0)
    expect(res.lost_duration_hours).toBe(0.5)
    expect(res.interruption_logs).toEqual([{ id: 'I1', duration_hours: 0.5 }])
  })

  it('preserves completion meta when another writer re-encodes the description', () => {
    const completed = normalizeRepairRecord({
      id: 105,
      problem_description: encodeRepairProblemDescription('เข็มหัก', {
        Design: 'D1',
        KI: 'K1',
        roll_no: '7',
        repair_type: 'COMPLEX',
        interruption_logs: [{ id: 'I1', duration_hours: 0.5 }],
        gross_duration_hours: 3,
        sunday_duration_hours: 0,
        lost_duration_hours: 0.5,
        net_working_hours: 2.5,
        status_history: [{ status: 'COMPLETED' }],
      }),
    })

    // The edit modal / quick-status path rebuilds the tag with the row fields
    // plus a new history entry; the completion meta must survive the re-encode.
    const reEncoded = encodeRepairProblemDescription(completed.problem_description, {
      ...buildRepairProblemDescriptionMeta(completed),
      status_history: [{ status: 'COMPLETED', note: 'typo fix' }],
    })
    const again = normalizeRepairRecord({ problem_description: reEncoded })

    expect(again.problem_description).toBe('เข็มหัก')
    expect(again.net_working_hours).toBe(2.5)
    expect(again.gross_duration_hours).toBe(3)
    expect(again.sunday_duration_hours).toBe(0)
    expect(again.lost_duration_hours).toBe(0.5)
    expect(again.interruption_logs).toEqual([{ id: 'I1', duration_hours: 0.5 }])
  })

  it('clears completion meta when a reopen re-encodes with explicit nulls', () => {
    const completed = normalizeRepairRecord({
      id: 106,
      problem_description: encodeRepairProblemDescription('เข็มหัก', {
        Design: 'D1',
        interruption_logs: [{ id: 'I1' }],
        gross_duration_hours: 3,
        sunday_duration_hours: 1,
        lost_duration_hours: 0.5,
        net_working_hours: 2,
      }),
    })

    const reopened = encodeRepairProblemDescription(completed.problem_description, {
      ...buildRepairProblemDescriptionMeta(completed),
      interruption_logs: [],
      gross_duration_hours: null,
      sunday_duration_hours: null,
      lost_duration_hours: null,
      net_working_hours: null,
    })
    const again = normalizeRepairRecord({ problem_description: reopened })

    expect(again.net_working_hours).toBeUndefined()
    expect(again.gross_duration_hours).toBeUndefined()
    expect(again.sunday_duration_hours).toBeUndefined()
    expect(again.lost_duration_hours).toBeUndefined()
    expect(again.interruption_logs).toBeUndefined()
  })

  it('extracts metadata from text banner fallback', () => {    const raw = {
      id: 103,
      problem_description: '[ข้อมูลผลิต | Design: MESH-01 | KI: KI-123 | เลขม้วน: 88]\n\nเสียงดังผิดปกติ',
    }
    const res = normalizeRepairRecord(raw)
    expect(res.Design).toBe('MESH-01')
    expect(res.KI).toBe('KI-123')
    expect(res.roll_no).toBe('88')
    expect(res.problem_description).toBe('เสียงดังผิดปกติ')
  })

  it('encodes problem description with clean formatting', () => {
    const encoded = encodeRepairProblemDescription('มอเตอร์ไม่หมุน', {
      Design: 'D-99',
      KI: 'K-88',
      roll_no: '05',
      priority: 'ด่วน',
      repair_type: 'EASY',
    })
    expect(encoded).toContain('<!--PROD:{"Design":"D-99","KI":"K-88","roll_no":"05","priority":"ด่วน","repair_type":"EASY"}-->')
    expect(encoded).toContain('[ข้อมูลผลิต | Design: D-99 | KI: K-88 | เลขม้วน: 05]')
    expect(encoded).toContain('มอเตอร์ไม่หมุน')
  })
})

describe('Repair Lifecycle DB Operations & Schema Resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Pin the db proxy to the supabase adapter so the supabase mocks below apply
    localStorage.setItem('textileops_db_provider', 'supabase')
    sessionStorage.setItem('textileops_db_provider', 'supabase')
  })

  it('reports a server-side request_no renumber instead of hiding it', async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: {
        id: 301,
        request_no: 'RR202612-0002',
        problem_description: 'เข็มหัก',
        status: 'PENDING',
      },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
    supabase.from.mockReturnValue({ insert: mockInsert })

    const res = await createRepairRequest(
      {
        request_no: 'RR202612-0001',
        problem_description: 'เข็มหัก',
        repair_type: 'COMPLEX',
      },
      { skipNotification: true }
    )

    expect(res.requestNoReplaced).toBe(true)
    expect(res.requestedRequestNo).toBe('RR202612-0001')
    expect(res.data.request_no).toBe('RR202612-0002')
  })

  it('does not report a renumber when the server kept the requested number', async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: { id: 302, request_no: 'RR202612-0003', problem_description: 'เข็มหัก', status: 'PENDING' },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
    supabase.from.mockReturnValue({ insert: mockInsert })

    const res = await createRepairRequest(
      {
        request_no: 'RR202612-0003',
        problem_description: 'เข็มหัก',
        repair_type: 'COMPLEX',
      },
      { skipNotification: true }
    )

    expect(res.requestNoReplaced).toBe(false)
  })

  it('createRepairRequest handles missing column retry successfully', async () => {
    let callCount = 0
    const mockSingle = vi.fn().mockImplementation(() => {
      callCount++
      if (callCount === 1) {
        return Promise.resolve({
          data: null,
          error: { message: "Could not find the 'Design' column of 'repair_requests'" },
        })
      }
      return Promise.resolve({
        data: { id: 201, problem_description: 'เข็มหัก', status: 'PENDING' },
        error: null,
      })
    })

    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
    supabase.from.mockReturnValue({ insert: mockInsert })

    const payload = {
      Design: 'TEST-DESIGN',
      problem_description: 'เข็มหัก',
      repair_type: 'COMPLEX',
    }

    const res = await createRepairRequest(payload, { skipNotification: true })
    expect(res.ok).toBe(true)
    expect(res.data.id).toBe(201)
    expect(callCount).toBe(2)
    // Design was stripped in second call
    expect(mockInsert).toHaveBeenLastCalledWith({
      problem_description: 'เข็มหัก',
      repair_type: 'COMPLEX',
      // Every insert carries a version token for the reverse-sync CAS.
      updated_at: expect.any(String),
    })
  })

  it('createRepairRequest strips unknown columns for D1 error format too', async () => {
    let callCount = 0
    const mockSingle = vi.fn().mockImplementation(() => {
      callCount++
      if (callCount === 1) {
        return Promise.resolve({
          data: null,
          error: { message: 'D1_ERROR: table repair_requests has no column named Design: SQLITE_ERROR' },
        })
      }
      return Promise.resolve({
        data: { id: 203, problem_description: 'ผ้าแตก', status: 'PENDING' },
        error: null,
      })
    })

    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
    supabase.from.mockReturnValue({ insert: mockInsert })

    const res = await createRepairRequest(
      { Design: 'SAP-654AA', problem_description: 'ผ้าแตก', repair_type: 'COMPLEX' },
      { skipNotification: true }
    )
    expect(res.ok).toBe(true)
    expect(callCount).toBe(2)
    expect(mockInsert).toHaveBeenLastCalledWith({
      problem_description: 'ผ้าแตก',
      repair_type: 'COMPLEX',
      updated_at: expect.any(String),
    })
  })

  it('createRepairRequest triggers non-blocking notifications and survives notification error', async () => {
    telegramUtils.notifySupervisor.mockRejectedValueOnce(new Error('Network offline'))
    lineUtils.notifyLineNewRepair.mockRejectedValueOnce(new Error('LINE timeout'))

    const mockSingle = vi.fn().mockResolvedValue({
      data: { id: 202, problem_description: 'ทดสอบ', status: 'PENDING' },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
    supabase.from.mockReturnValue({ insert: mockInsert })

    // Mutation should still succeed without throwing
    const res = await createRepairRequest({ problem_description: 'ทดสอบ' })
    expect(res.ok).toBe(true)
    expect(res.data.id).toBe(202)
    expect(telegramUtils.notifySupervisor).toHaveBeenCalled()
    expect(lineUtils.notifyLineNewRepair).toHaveBeenCalled()
  })

  it('approveRepairRequest updates status and triggers technician notifications', async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: { id: 301, status: 'APPROVED', technician_name: 'ช่างหนึ่ง' },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
    const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
    supabase.from.mockReturnValue({ update: mockUpdate })

    const res = await approveRepairRequest(301, {
      status: 'APPROVED',
      technician_name: 'ช่างหนึ่ง',
      approval_notes: 'ดำเนินการได้เลย',
    })

    expect(res.ok).toBe(true)
    expect(res.data.status).toBe('APPROVED')
    expect(telegramUtils.notifyTechnician).toHaveBeenCalled()
    expect(lineUtils.notifyLineTechnician).toHaveBeenCalled()
  })

  it('completeRepairRequest updates completion details and triggers complete notifications', async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: {
        id: 401,
        status: 'COMPLETED',
        repair_details: 'เปลี่ยนลูกปืนใหม่',
        completed_by: 'ช่างหนึ่ง',
      },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
    const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
    supabase.from.mockReturnValue({ update: mockUpdate })

    const res = await completeRepairRequest(401, {
      repair_details: 'เปลี่ยนลูกปืนใหม่',
      completed_by: 'ช่างหนึ่ง',
      gross_duration_hours: 1.5,
      net_working_hours: 1.5,
    })

    expect(res.ok).toBe(true)
    expect(res.data.status).toBe('COMPLETED')
    expect(telegramUtils.notifyCompleted).toHaveBeenCalled()
    expect(lineUtils.notifyLineCompleted).toHaveBeenCalled()
  })
  it('persists completion durations in the PROD meta instead of unsupported columns', async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: { id: 402, status: 'COMPLETED', problem_description: '' },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle, maybeSingle: mockSingle })
    const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
    const updateSpy = vi.fn().mockReturnValue({ eq: mockEq })
    supabase.from.mockReturnValue({ update: updateSpy })

    const res = await completeRepairRequest(402, {
      repair_details: 'เปลี่ยนเข็ม',
      completed_by: 'ช่างหนึ่ง',
      problem_description: encodeRepairProblemDescription('เข็มหัก', {
        Design: 'D1',
        KI: 'K1',
        roll_no: '1',
        repair_type: 'COMPLEX',
      }),
      interruption_logs: [{ id: 'I1', duration_hours: 0.5 }],
      gross_duration_hours: 2,
      sunday_duration_hours: 0,
      lost_duration_hours: 0.5,
      net_working_hours: 1.5,
    })

    const payload = updateSpy.mock.calls[0][0]
    // D1 has no columns for these: sending them burned one 500 per field.
    expect(payload).not.toHaveProperty('interruption_logs')
    expect(payload).not.toHaveProperty('gross_duration_hours')
    expect(payload).not.toHaveProperty('sunday_duration_hours')
    expect(payload).not.toHaveProperty('lost_duration_hours')
    expect(payload).not.toHaveProperty('net_working_hours')

    const meta = JSON.parse(payload.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
    expect(meta.net_working_hours).toBe(1.5)
    expect(meta.gross_duration_hours).toBe(2)
    expect(meta.sunday_duration_hours).toBe(0)
    expect(meta.lost_duration_hours).toBe(0.5)
    expect(meta.interruption_logs).toEqual([{ id: 'I1', duration_hours: 0.5 }])
    // The in-session record keeps the values too, so the drawer does not need a reload.
    expect(res.data.net_working_hours).toBe(1.5)
    expect(res.data.interruption_logs).toEqual([{ id: 'I1', duration_hours: 0.5 }])
  })

  it('completeRepairRequest refuses to overwrite a repair whose status changed', async () => {
    const mockSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    const statusEq = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({ single: mockSingle, maybeSingle: mockSingle }),
    })
    const idEq = vi.fn().mockReturnValue({
      eq: statusEq,
      select: vi.fn().mockReturnValue({ single: mockSingle, maybeSingle: mockSingle }),
    })
    supabase.from.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: idEq }) })

    await expect(
      completeRepairRequest(401, { status: 'COMPLETED', repair_details: 'done' }, { expectedStatus: 'APPROVED' })
    ).rejects.toThrow('สถานะใบแจ้งซ่อมเปลี่ยนไปแล้ว')
    expect(statusEq).toHaveBeenCalledWith('status', 'APPROVED')
  })

  it('approveRepairRequest bumps updated_at so CAS readers can see the write', async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: { id: 901, request_no: 'RR1', status: 'APPROVED', technician_name: 'ช่างA' },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockSingle, single: mockSingle })
    const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
    const updateSpy = vi.fn().mockReturnValue({ eq: mockEq })
    supabase.from.mockReturnValue({ update: updateSpy })

    await approveRepairRequest('RR1', { status: 'APPROVED', technician_name: 'ช่างA' })
    const payload = updateSpy.mock.calls[0][0]
    expect(payload.updated_at).toEqual(expect.any(String))
  })

  it('approveRepairRequest refuses to approve a request that is no longer PENDING when expectedStatus is given', async () => {
    const mockSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    const statusEq = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({ single: mockSingle, maybeSingle: mockSingle }),
    })
    const idEq = vi.fn().mockReturnValue({
      eq: statusEq,
      select: vi.fn().mockReturnValue({ single: mockSingle, maybeSingle: mockSingle }),
    })
    supabase.from.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: idEq }) })

    await expect(
      approveRepairRequest(
        'RR9',
        { status: 'APPROVED', technician_name: 'ช่างA' },
        { expectedStatus: 'PENDING' }
      )
    ).rejects.toMatchObject({ code: 'RECORD_CONFLICT' })
    expect(statusEq).toHaveBeenCalledWith('status', 'PENDING')
  })

  it('completeRepairRequest bumps updated_at even when closing', async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: { id: 902, request_no: 'RR1', status: 'COMPLETED' },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockSingle, single: mockSingle })
    const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
    const updateSpy = vi.fn().mockReturnValue({ eq: mockEq })
    supabase.from.mockReturnValue({ update: updateSpy })

    await completeRepairRequest('RR1', { status: 'COMPLETED' })
    const payload = updateSpy.mock.calls[0][0]
    expect(payload.updated_at).toEqual(expect.any(String))
  })

  it('persistEncodedStatusHistory stamps a fresh version and CASes on the first write', async () => {
    const businessTimestamp = '2026-01-01T00:00:00.000Z'
    const filters = []
    // The first update returns a row *with* a problem_description and a version
    // so persistEncodedStatusHistory proceeds to its second (encoded history) write.
    const mockSingle = vi.fn()
      .mockResolvedValueOnce({
        data: {
          id: 903,
          request_no: 'RR3',
          status: 'APPROVED',
          technician_name: 'ช่างA',
          problem_description: 'เข็มหัก',
          updated_at: 'V1',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { id: 903, status: 'APPROVED', updated_at: 'V2' },
        error: null,
      })
    const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockSingle, single: mockSingle })
    const mockEq = vi.fn((column, value) => {
      filters.push([column, value])
      return { eq: mockEq, select: mockSelect }
    })
    const updateSpy = vi.fn().mockReturnValue({ eq: mockEq })
    supabase.from.mockReturnValue({ update: updateSpy })

    const res = await approveRepairRequest('RR3', {
      status: 'APPROVED',
      technician_name: 'ช่างA',
      approved_at: businessTimestamp,
    })

    // Call 0 = approve payload; call 1 = the encoded status-history write.
    expect(updateSpy).toHaveBeenCalledTimes(2)
    const historyPayload = updateSpy.mock.calls[1][0]
    expect(historyPayload.problem_description).toEqual(expect.any(String))
    // The history write must not move the version back to the business time.
    expect(historyPayload.updated_at).not.toBe(businessTimestamp)
    expect(filters).toContainEqual(['updated_at', 'V1'])
    expect(res.statusHistoryPersisted).toBe(true)
    // The returned record carries the version the history write produced.
    expect(res.data.updated_at).toBe('V2')
  })

  it('retries the status-history write from the live row after a conflict', async () => {
    const liveAfterConflict = {
      id: 906,
      request_no: 'RR202612-0906',
      status: 'APPROVED',
      technician_name: 'ช่างA',
      problem_description: 'เข็มหัก',
      updated_at: 'V3',
    }
    const updateResults = [
      { data: { ...liveAfterConflict, updated_at: 'V2' }, error: null },
      { data: null, error: null }, // first history write loses the CAS
      { data: { ...liveAfterConflict, updated_at: 'V4' }, error: null },
    ]
    const mockMaybeSingle = vi.fn(async () => updateResults.shift() || { data: null, error: null })
    const mockSelect = vi.fn(() => ({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle }))
    const mockEq = vi.fn(() => ({ eq: mockEq, select: mockSelect }))
    const updateSpy = vi.fn(() => ({ eq: mockEq }))
    const readSelect = vi.fn(() => ({
      eq: () => ({ maybeSingle: async () => ({ data: liveAfterConflict, error: null }) }),
    }))
    supabase.from.mockImplementation(() => ({ update: updateSpy, select: readSelect }))

    const res = await approveRepairRequest('RR202612-0906', {
      status: 'APPROVED',
      technician_name: 'ช่างA',
    })

    expect(readSelect).toHaveBeenCalledTimes(1)
    expect(updateSpy).toHaveBeenCalledTimes(3)
    expect(res.statusHistoryPersisted).toBe(true)
    expect(res.data.updated_at).toBe('V4')
    // The retried history payload is built from the live description.
    const retryPayload = updateSpy.mock.calls[2][0]
    expect(retryPayload.problem_description).toContain('<!--PROD:')
  })

  it('approveRepairRequest keeps the status change but reports a failed status-history write', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mockMaybeSingle = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          id: 903,
          request_no: 'RR3',
          status: 'APPROVED',
          technician_name: 'ช่างA',
          problem_description: 'เข็มหัก',
        },
        error: null,
      })
      .mockRejectedValueOnce(new Error('history write failed'))
    const mockEq = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle }),
    })
    supabase.from.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: mockEq }) })

    const res = await approveRepairRequest('RR3', { status: 'APPROVED', technician_name: 'ช่างA' })

    expect(res.ok).toBe(true)
    expect(res.data.status).toBe('APPROVED')
    expect(res.statusHistoryPersisted).toBe(false)
    expect(res.data.raw_problem_description).toBe('เข็มหัก')
    expect(
      (res.data.status_history || []).some((entry) => entry.status === 'APPROVED')
    ).toBe(false)
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Status history write failed'),
      expect.anything()
    )
    warnSpy.mockRestore()
  })

  it('completeRepairRequest keeps the completion but reports a failed status-history write', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mockMaybeSingle = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          id: 904,
          status: 'COMPLETED',
          problem_description: 'เข็มหัก',
          completed_at: '2026-12-12T09:00:00.000Z',
        },
        error: null,
      })
      .mockRejectedValueOnce(new Error('history write failed'))
    const mockEq = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle }),
    })
    supabase.from.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: mockEq }) })

    const res = await completeRepairRequest(904, {
      status: 'COMPLETED',
      completed_by: 'ช่างA',
      net_working_hours: 1,
    })

    expect(res.ok).toBe(true)
    expect(res.data.status).toBe('COMPLETED')
    expect(res.data.completed_at).toBeTruthy()
    expect(res.statusHistoryPersisted).toBe(false)
    expect(
      (res.data.status_history || []).some((entry) => entry.status === 'COMPLETED')
    ).toBe(false)
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Status history write failed'),
      expect.anything()
    )
    warnSpy.mockRestore()
  })

  it('approveRepairRequest marks the history as unpersisted when the history update matches no row', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mockMaybeSingle = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          id: 903,
          request_no: 'RR3',
          status: 'APPROVED',
          technician_name: 'ช่างA',
          problem_description: 'เข็มหัก',
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null })
    const mockEq = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle }),
    })
    supabase.from.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: mockEq }) })

    const res = await approveRepairRequest('RR3', { status: 'APPROVED', technician_name: 'ช่างA' })

    expect(res.ok).toBe(true)
    expect(res.statusHistoryPersisted).toBe(false)
    expect(
      (res.data.status_history || []).some((entry) => entry.status === 'APPROVED')
    ).toBe(false)
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Status history write failed'),
      expect.anything()
    )
    warnSpy.mockRestore()
  })

  it('sanitizeRepairRequestPayload strips raw_problem_description and in-memory UI fields', () => {
    const dirty = {
      id: 'RR001',
      request_no: 'RR202610-0001',
      cylinder_serial: 'CYL-101',
      problem_description: 'เข็มหัก',
      raw_problem_description: 'เข็มหัก raw',
      Design: 'D-01',
      design: 'D-01',
      KI: 5,
      ki: 5,
      roll_no: 12,
      RollNo: 12,
      problem_cause: 'เครื่องจักร',
      ProblemCause: 'เครื่องจักร',
      repair_type: 'EASY',
      _id: 'mongo-id',
      random_field: 'should-be-removed',
    }

    const clean = sanitizeRepairRequestPayload(dirty)
    expect(clean.raw_problem_description).toBeUndefined()
    expect(clean.design).toBeUndefined()
    expect(clean.ki).toBeUndefined()
    expect(clean.RollNo).toBeUndefined()
    expect(clean.ProblemCause).toBeUndefined()
    expect(clean._id).toBeUndefined()
    expect(clean.random_field).toBeUndefined()

    expect(clean.id).toBe('RR001')
    expect(clean.request_no).toBe('RR202610-0001')
    expect(clean.cylinder_serial).toBe('CYL-101')
    expect(clean.problem_description).toBe('เข็มหัก')
    expect(clean.problem_cause).toBe('เครื่องจักร')
    expect(clean.Design).toBe('D-01')
    expect(clean.KI).toBe(5)
    expect(clean.roll_no).toBe(12)
    expect(clean.repair_type).toBe('EASY')
  })

  it('updateRepairRequest automatically sanitizes payload and removes raw_problem_description before calling DB', async () => {
    let capturedPayload = null
    const mockSingle = vi.fn().mockImplementation(() => {
      return Promise.resolve({
        data: { id: 'RR001', problem_description: 'เข็มหัก', status: 'IN_PROGRESS' },
        error: null,
      })
    })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
    const mockUpdate = vi.fn().mockImplementation((payload) => {
      capturedPayload = payload
      return { eq: mockEq }
    })
    supabase.from.mockReturnValue({ update: mockUpdate })

    const res = await updateRepairRequest('RR001', {
      id: 'RR001',
      problem_description: 'เข็มหัก',
      raw_problem_description: 'เข็มหัก raw',
      problem_cause: 'เครื่องจักร',
      ProblemCause: 'เครื่องจักร',
      Design: 'D-99',
      design: 'D-99',
    })

    expect(res.ok).toBe(true)
    expect(capturedPayload).not.toBeNull()
    expect(capturedPayload.raw_problem_description).toBeUndefined()
    expect(capturedPayload.ProblemCause).toBeUndefined()
    expect(capturedPayload.design).toBeUndefined()
    expect(capturedPayload.id).toBeUndefined() // Primary key removed from update body
    expect(capturedPayload.problem_description).toBe('เข็มหัก')
    expect(capturedPayload.problem_cause).toBe('เครื่องจักร')
  })

  describe('deleteRepairRequestCascade and isWorkOrderLinkedToRepair', () => {
    it('isWorkOrderLinkedToRepair correctly matches work orders linked to a repair request', () => {
      // 1. By WO_ID with WO- prefix
      expect(isWorkOrderLinkedToRepair({ WO_ID: 'WO-RR202611-0001' }, { reqNo: 'RR202611-0001' })).toBe(true)
      expect(isWorkOrderLinkedToRepair({ Job_ID: 'WO-701' }, { reqId: '701' })).toBe(true)

      // 2. By Comment metadata JSON
      const woWithComment = {
        id: 'WO-1',
        Job_ID: 'JOB-20261118-0001',
        Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202611-0002', req_id: 802 }),
      }
      expect(isWorkOrderLinkedToRepair(woWithComment, { reqNo: 'RR202611-0002' })).toBe(true)
      expect(isWorkOrderLinkedToRepair(woWithComment, { reqId: 802 })).toBe(true)

      // 3. Unrelated work order
      const unrelatedWo = {
        id: 'WO-2',
        Job_ID: 'JOB-20261118-0002',
        Comment: 'Regular manual work order',
      }
      expect(isWorkOrderLinkedToRepair(unrelatedWo, { reqNo: 'RR202611-0002' })).toBe(false)
      expect(isWorkOrderLinkedToRepair(unrelatedWo, { reqId: 802 })).toBe(false)
    })

    it('deleteRepairRequestCascade deletes both synced work orders and repair request record', async () => {
      const mockWorkOrders = [
        { id: 'wo-1', WO_ID: 'WO-RR202611-0050', JobType: 'REPAIR' },
        { id: 'wo-2', WO_ID: 'WO-REGULAR', JobType: 'PM' },
        { id: 'wo-3', Job_ID: 'WO-999', Comment: JSON.stringify({ synced_from_repair: true, req_id: 999 }) },
      ]

      const deletedWoIds = []
      const mockWorkOrderApi = {
        list: vi.fn().mockResolvedValue(mockWorkOrders),
        delete: vi.fn().mockImplementation((id) => {
          deletedWoIds.push(id)
          return Promise.resolve()
        }),
      }

      let deletedRepairId = null
      const mockRepairRequestApi = {
        delete: vi.fn().mockImplementation((id) => {
          deletedRepairId = id
          return Promise.resolve()
        }),
      }

      const targetRecord = {
        id: 999,
        request_no: 'RR202611-0050',
        status: 'COMPLETED',
      }

      const res = await deleteRepairRequestCascade(999, {
        targetRecord,
        workOrderApi: mockWorkOrderApi,
        repairRequestApi: mockRepairRequestApi,
      })

      expect(res.ok).toBe(true)
      expect(res.deletedRepairId).toBe(999)
      expect(res.deletedRequestNo).toBe('RR202611-0050')
      // Both wo-1 (matched by WO_ID) and wo-3 (matched by req_id in Comment) are deleted
      expect(deletedWoIds).toContain('wo-1')
      expect(deletedWoIds).toContain('wo-3')
      expect(deletedWoIds).not.toContain('wo-2')
      expect(deletedRepairId).toBe(999)
    })

    it('deleteRepairRequestCascade reports a failed linked work-order delete instead of a clean success', async () => {
      const mockWorkOrderApi = {
        list: vi.fn().mockResolvedValue([
          { id: 'wo-bad', WO_ID: 'WO-RR202611-0060', JobType: 'REPAIR' },
        ]),
        delete: vi.fn().mockRejectedValue(new Error('workorder delete failed')),
      }
      const mockRepairRequestApi = { delete: vi.fn().mockResolvedValue() }

      const res = await deleteRepairRequestCascade(1000, {
        targetRecord: { id: 1000, request_no: 'RR202611-0060', status: 'IN_PROGRESS' },
        workOrderApi: mockWorkOrderApi,
        repairRequestApi: mockRepairRequestApi,
      })

      expect(res.ok).toBe(true)
      expect(res.deletedWorkOrderIds).toEqual([])
      expect(res.workOrderCascadeFailed).toBe(true)
      expect(res.workOrderCascadeErrors).toHaveLength(1)
      expect(res.workOrderCascadeErrors[0]).toMatchObject({ id: 'wo-bad' })
    })

    it('deleteRepairRequestCascade works smoothly when repair request has no synced work orders', async () => {
      const mockWorkOrderApi = {
        list: vi.fn().mockResolvedValue([]),
        delete: vi.fn(),
      }
      let deletedRepairId = null
      const mockRepairRequestApi = {
        delete: vi.fn().mockImplementation((id) => {
          deletedRepairId = id
          return Promise.resolve()
        }),
      }

      const res = await deleteRepairRequestCascade(101, {
        targetRecord: { id: 101, request_no: 'RR-NEW-01', status: 'PENDING' },
        workOrderApi: mockWorkOrderApi,
        repairRequestApi: mockRepairRequestApi,
      })

      expect(res.ok).toBe(true)
      expect(res.deletedRepairId).toBe(101)
      expect(res.deletedWorkOrderIds).toEqual([])
      expect(deletedRepairId).toBe(101)
      expect(mockWorkOrderApi.delete).not.toHaveBeenCalled()
    })
  })

  describe('syncRepairWorkOrderRecord & local realtime triggers', () => {
    it('mapRepairStatusToWorkOrderStatus converts repair statuses cleanly', () => {
      expect(mapRepairStatusToWorkOrderStatus('COMPLETED')).toBe('COMPLETED')
      expect(mapRepairStatusToWorkOrderStatus('WAIT_PARTS')).toBe('WAITING_PARTS')
      expect(mapRepairStatusToWorkOrderStatus('REJECTED')).toBe('CANCELLED')
      expect(mapRepairStatusToWorkOrderStatus('APPROVED', 'ช่างเอ')).toBe('IN_PROGRESS')
      expect(mapRepairStatusToWorkOrderStatus('PENDING', '')).toBe('WAITING_TECH')
      expect(mapRepairStatusToWorkOrderStatus('PENDING', 'ช่างเอ')).toBe('WAITING_TECH')
      expect(mapRepairStatusToWorkOrderStatus('รออนุมัติ', 'ช่างเอ')).toBe('WAITING_TECH')
    })

    it('creates synced work order on first completion and updates existing synced work order when edited or reopened', async () => {
      const createdPayloads = []
      const updatedCalls = []
      const baseRecord = {
        id: 501,
        request_no: 'RR202611-0009',
        machine_mc: 'DA-301M',
        KI: '261382',
        Design: 'RAY-051',
        problem_description: 'เข็มหัก',
        problem_cause: 'เครื่องจักร',
        technician_name: 'ช่างสมชาย',
        status: 'COMPLETED',
        approved_at: '2026-11-18T01:00:00.000Z',
        completed_at: '2026-11-18T05:00:00.000Z',
        net_working_hours: 4,
        repair_details: 'เปลี่ยนเข็มเรียบร้อย',
      }

      // 1. Not yet synced -> creates
      const woApiNew = {
        list: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockImplementation((p) => {
          createdPayloads.push(p)
          return Promise.resolve({ id: 'wo-new', ...p })
        }),
        update: vi.fn(),
      }
      const resCreate = await syncRepairWorkOrderRecord(baseRecord, { workOrderApi: woApiNew })
      expect(resCreate.action).toBe('created')
      expect(createdPayloads).toHaveLength(1)
      expect(createdPayloads[0].WO_ID).toBe('WO-RR202611-0009')
      expect(createdPayloads[0].Tech).toBe('ช่างสมชาย')
      expect(createdPayloads[0].Status).toBe('COMPLETED')

      // 2. Non-completed repair with no synced WO does not spam workorders table
      const resSkip = await syncRepairWorkOrderRecord(
        { ...baseRecord, status: 'IN_PROGRESS' },
        { workOrderApi: woApiNew }
      )
      expect(resSkip.action).toBe('none')

      // 3. Already synced -> editing fields updates existing WO instead of ignoring
      const existingWo = {
        id: 'wo-501',
        WO_ID: 'WO-RR202611-0009',
        Status: 'COMPLETED',
        Tech: 'ช่างเก่า',
        Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202611-0009', req_id: 501 }),
      }
      const woApiExisting = {
        list: vi.fn().mockResolvedValue([existingWo]),
        create: vi.fn(),
        update: vi.fn().mockImplementation((id, patch) => {
          updatedCalls.push({ id, patch })
          return Promise.resolve({ id, ...patch })
        }),
      }
      const resUpdate = await syncRepairWorkOrderRecord(
        { ...baseRecord, technician_name: 'ช่างใหม่', problem_cause: 'คน' },
        { workOrderApi: woApiExisting }
      )
      expect(resUpdate.action).toBe('updated')
      expect(updatedCalls[0].id).toBe('wo-501')
      expect(updatedCalls[0].patch.Tech).toBe('ช่างใหม่')
      expect(updatedCalls[0].patch.ProblemCause).toBe('คน')
      expect(woApiExisting.create).not.toHaveBeenCalled()

      // 4. Reopening completed repair away from COMPLETED updates synced WO to active and clears end timestamps
      const resReopen = await syncRepairWorkOrderRecord(
        { ...baseRecord, status: 'WAIT_PARTS', technician_name: 'ช่างใหม่' },
        { workOrderApi: woApiExisting }
      )
      expect(resReopen.action).toBe('updated')
      expect(updatedCalls[1].patch.Status).toBe('WAITING_PARTS')
      expect(updatedCalls[1].patch.EndTime).toBe('')
      expect(updatedCalls[1].patch.DateEnd).toBe('')
    })

    it('syncRepairWorkOrderRecord merges the live Comment and CASes with the live version', async () => {
      const existingWo = {
        id: 'wo-501',
        WO_ID: 'WO-RR202611-0009',
        Status: 'IN_PROGRESS',
        updated_at: 'U1',
        Comment: JSON.stringify({
          synced_from_repair: true,
          request_no: 'RR202611-0009',
          req_id: 501,
          daily_logs: [{ id: 'D1' }],
          interruption_logs: [{ id: 'I1' }],
        }),
      }
      const liveWo = {
        ...existingWo,
        updated_at: 'U2',
        Comment: JSON.stringify({
          synced_from_repair: true,
          request_no: 'RR202611-0009',
          req_id: 501,
          daily_logs: [{ id: 'D1' }, { id: 'D2' }],
          interruption_logs: [{ id: 'I1' }],
          custom_tag: 'keep',
        }),
      }
      const api = {
        list: vi.fn().mockResolvedValue([existingWo]),
        get: vi.fn().mockResolvedValue(liveWo),
        updateCas: vi.fn(async (id, patch) => ({ ...patch, updated_at: 'U3' })),
        update: vi.fn(),
        create: vi.fn(),
      }
      const record = {
        id: 501,
        request_no: 'RR202611-0009',
        machine_mc: 'DA-301M',
        KI: '261382',
        Design: 'RAY-051',
        problem_description: 'เข็มหัก',
        problem_cause: 'เครื่องจักร',
        technician_name: 'ช่างสมชาย',
        status: 'COMPLETED',
        approved_at: '2026-11-18T01:00:00.000Z',
        completed_at: '2026-11-18T05:00:00.000Z',
        net_working_hours: 4,
        repair_details: 'เปลี่ยนเข็มเรียบร้อย',
      }

      const res = await syncRepairWorkOrderRecord(record, { workOrderApi: api })

      expect(res.action).toBe('updated')
      expect(api.get).toHaveBeenCalledWith('wo-501')
      expect(api.updateCas).toHaveBeenCalledWith('wo-501', expect.any(Object), { expectedUpdatedAt: 'U2' })
      const patch = api.updateCas.mock.calls[0][1]
      const meta = JSON.parse(patch.Comment)
      expect(meta.daily_logs).toEqual([{ id: 'D1' }, { id: 'D2' }])
      expect(meta.custom_tag).toBe('keep')
      expect(api.update).not.toHaveBeenCalled()
    })

    it('A4 follow-up: closes active interruption logs when the linked repair is terminal', async () => {
      const existingWo = {
        id: 'wo-active-int',
        WO_ID: 'WO-RR202611-0009',
        Status: 'IN_PROGRESS',
        updated_at: 'U1',
        Comment: JSON.stringify({
          synced_from_repair: true,
          request_no: 'RR202611-0009',
          req_id: 501,
          interruption_logs: [{
            id: 'INT-ACTIVE',
            is_active: true,
            pulled_techs: ['ช่างสมชาย'],
            start_time: '2026-11-18T01:00:00.000Z',
          }, {
            // Legacy active shape: no is_active/end_time fields.
            id: 'INT-LEGACY-ACTIVE',
            pulled_techs: ['ช่างสมชาย'],
          }],
        }),
      }
      const liveWo = { ...existingWo, updated_at: 'U2' }
      const api = {
        list: vi.fn().mockResolvedValue([existingWo]),
        get: vi.fn().mockResolvedValue(liveWo),
        updateCas: vi.fn(async (id, patch) => ({ ...patch, updated_at: 'U3' })),
        update: vi.fn(),
        create: vi.fn(),
      }
      const record = {
        id: 501,
        request_no: 'RR202611-0009',
        machine_mc: 'DA-301M',
        technician_name: 'ช่างสมชาย',
        status: 'COMPLETED',
        approved_at: '2026-11-18T01:00:00.000Z',
        completed_at: '2026-11-18T05:00:00.000Z',
        net_working_hours: 4,
        repair_details: 'เปลี่ยนเข็มเรียบร้อย',
      }

      const res = await syncRepairWorkOrderRecord(record, { workOrderApi: api })

      expect(res.action).toBe('updated')
      const meta = JSON.parse(api.updateCas.mock.calls[0][1].Comment)
      expect(meta.interruption_logs).toHaveLength(2)
      expect(meta.interruption_logs[0]).toMatchObject({
        id: 'INT-ACTIVE',
        is_active: false,
        end_time: '2026-11-18T05:00:00.000Z',
        duration_minutes: 240,
      })
      expect(meta.interruption_logs[1]).toMatchObject({
        id: 'INT-LEGACY-ACTIVE',
        is_active: false,
        end_time: '2026-11-18T05:00:00.000Z',
      })
    })

    it('A4 follow-up: a legacy non-ISO end value never becomes the closed-log end_time', async () => {
      const existingWo = {
        id: 'wo-legacy-end',
        WO_ID: 'WO-RR202611-0009',
        Status: 'IN_PROGRESS',
        updated_at: 'U1',
        EndTimestamp: '18/11/2569 14:30',
        Comment: JSON.stringify({
          synced_from_repair: true,
          request_no: 'RR202611-0009',
          req_id: 501,
          interruption_logs: [{
            id: 'INT-LEGACY-END',
            is_active: true,
            pulled_techs: ['ช่างสมชาย'],
            start_time: '2026-11-18T01:00:00.000Z',
          }],
        }),
      }
      const liveWo = { ...existingWo, updated_at: 'U2' }
      const api = {
        list: vi.fn().mockResolvedValue([existingWo]),
        get: vi.fn().mockResolvedValue(liveWo),
        updateCas: vi.fn(async (id, patch) => ({ ...patch, updated_at: 'U3' })),
        update: vi.fn(),
        create: vi.fn(),
      }
      const record = {
        id: 501,
        request_no: 'RR202611-0009',
        machine_mc: 'DA-301M',
        technician_name: 'ช่างสมชาย',
        status: 'COMPLETED',
        approved_at: '2026-11-18T01:00:00.000Z',
        net_working_hours: 4,
        repair_details: 'เปลี่ยนเข็มเรียบร้อย',
      }

      const res = await syncRepairWorkOrderRecord(record, { workOrderApi: api })

      expect(res.action).toBe('updated')
      const meta = JSON.parse(api.updateCas.mock.calls[0][1].Comment)
      expect(meta.interruption_logs[0]).toMatchObject({
        id: 'INT-LEGACY-END',
        is_active: false,
      })
      expect(meta.interruption_logs[0].end_time).not.toBe('18/11/2569 14:30')
      expect(Number.isNaN(Date.parse(meta.interruption_logs[0].end_time))).toBe(false)
      expect(Number.isFinite(meta.interruption_logs[0].duration_minutes)).toBe(true)
    })

    it('A4 follow-up: non-terminal sync preserves active interruption logs', async () => {
      const activeLog = {
        id: 'INT-ACTIVE',
        is_active: true,
        pulled_techs: ['ช่างสมชาย'],
        start_time: '2026-11-18T01:00:00.000Z',
      }
      const existingWo = {
        id: 'wo-active-int-2',
        WO_ID: 'WO-RR202611-0009',
        Status: 'IN_PROGRESS',
        updated_at: 'U1',
        Comment: JSON.stringify({
          synced_from_repair: true,
          request_no: 'RR202611-0009',
          req_id: 501,
          interruption_logs: [activeLog],
        }),
      }
      const liveWo = { ...existingWo, updated_at: 'U2' }
      const api = {
        list: vi.fn().mockResolvedValue([existingWo]),
        get: vi.fn().mockResolvedValue(liveWo),
        updateCas: vi.fn(async (id, patch) => ({ ...patch, updated_at: 'U3' })),
        update: vi.fn(),
        create: vi.fn(),
      }
      const record = {
        id: 501,
        request_no: 'RR202611-0009',
        machine_mc: 'DA-301M',
        technician_name: 'ช่างสมชาย',
        status: 'IN_PROGRESS',
        approved_at: '2026-11-18T01:00:00.000Z',
      }

      const res = await syncRepairWorkOrderRecord(record, { workOrderApi: api })

      expect(res.action).toBe('updated')
      const meta = JSON.parse(api.updateCas.mock.calls[0][1].Comment)
      expect(meta.interruption_logs).toEqual([activeLog])
    })

    it('keeps decoded DailyLogs JSON strings and live interruption logs on a legacy WO', async () => {
      const existingWo = {
        id: 'wo-legacy',
        WO_ID: 'WO-RR202611-0009',
        Status: 'IN_PROGRESS',
        updated_at: 'U1',
        Comment: 'งานซ่อมเดิม',
      }
      // `get()` decodes a tag-encoded daily log into a JSON string and returns
      // interruption logs as an array; the JSON comment meta has no keys.
      const liveWo = {
        ...existingWo,
        updated_at: 'U2',
        DailyLogs: JSON.stringify([{ id: 'D-LEGACY' }]),
        Interruption_Logs: [{
          id: 'I-LEGACY',
          is_active: false,
          end_time: '2026-11-18T05:00:00.000Z',
        }],
      }
      const api = {
        list: vi.fn().mockResolvedValue([existingWo]),
        get: vi.fn().mockResolvedValue(liveWo),
        updateCas: vi.fn(async (id, patch) => ({ ...patch, updated_at: 'U3' })),
        update: vi.fn(),
        create: vi.fn(),
      }
      const record = {
        id: 501,
        request_no: 'RR202611-0009',
        machine_mc: 'DA-301M',
        technician_name: 'ช่างสมชาย',
        status: 'COMPLETED',
        approved_at: '2026-11-18T01:00:00.000Z',
        completed_at: '2026-11-18T05:00:00.000Z',
        net_working_hours: 4,
        repair_details: 'เปลี่ยนเข็มเรียบร้อย',
      }

      const res = await syncRepairWorkOrderRecord(record, { workOrderApi: api })

      expect(res.action).toBe('updated')
      const meta = JSON.parse(api.updateCas.mock.calls[0][1].Comment)
      expect(meta.daily_logs).toEqual([{ id: 'D-LEGACY' }])
      expect(meta.interruption_logs).toEqual([{
        id: 'I-LEGACY',
        is_active: false,
        end_time: '2026-11-18T05:00:00.000Z',
      }])
    })

    it('syncRepairWorkOrderRecord retries once from a fresh live row on a sync conflict', async () => {
      const existingWo = {
        id: 'wo-501',
        WO_ID: 'WO-RR202611-0009',
        Status: 'IN_PROGRESS',
        updated_at: 'U1',
        Comment: JSON.stringify({
          synced_from_repair: true,
          request_no: 'RR202611-0009',
          req_id: 501,
          daily_logs: [{ id: 'D1' }],
          interruption_logs: [{ id: 'I1' }],
        }),
      }
      const liveWoU2 = {
        ...existingWo,
        updated_at: 'U2',
        Comment: JSON.stringify({
          synced_from_repair: true,
          request_no: 'RR202611-0009',
          req_id: 501,
          daily_logs: [{ id: 'D1' }, { id: 'D2' }],
          interruption_logs: [{ id: 'I1' }],
        }),
      }
      const liveWoU3 = {
        ...existingWo,
        updated_at: 'U3',
        Comment: JSON.stringify({
          synced_from_repair: true,
          request_no: 'RR202611-0009',
          req_id: 501,
          daily_logs: [{ id: 'D1' }, { id: 'D2' }, { id: 'D3' }],
          interruption_logs: [{ id: 'I1' }],
        }),
      }
      const api = {
        list: vi.fn().mockResolvedValue([existingWo]),
        get: vi.fn().mockResolvedValueOnce(liveWoU2).mockResolvedValueOnce(liveWoU3),
        updateCas: vi
          .fn()
          .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
          .mockImplementation(async (id, patch) => ({ ...patch, updated_at: 'U4' })),
        update: vi.fn(),
        create: vi.fn(),
      }
      const record = {
        id: 501,
        request_no: 'RR202611-0009',
        machine_mc: 'DA-301M',
        KI: '261382',
        Design: 'RAY-051',
        problem_description: 'เข็มหัก',
        problem_cause: 'เครื่องจักร',
        technician_name: 'ช่างสมชาย',
        status: 'COMPLETED',
        approved_at: '2026-11-18T01:00:00.000Z',
        completed_at: '2026-11-18T05:00:00.000Z',
        net_working_hours: 4,
        repair_details: 'เปลี่ยนเข็มเรียบร้อย',
      }

      const res = await syncRepairWorkOrderRecord(record, { workOrderApi: api })

      expect(res.action).toBe('updated')
      expect(api.updateCas).toHaveBeenCalledTimes(2)
      expect(api.updateCas.mock.calls[0][2]).toEqual({ expectedUpdatedAt: 'U2' })
      expect(api.updateCas.mock.calls[1][2]).toEqual({ expectedUpdatedAt: 'U3' })
      expect(JSON.parse(api.updateCas.mock.calls[1][1].Comment).daily_logs).toEqual([
        { id: 'D1' },
        { id: 'D2' },
        { id: 'D3' },
      ])
    })

    it('syncRepairWorkOrderRecord writes nothing when the live row cannot be read', async () => {
      const existingWo = {
        id: 'wo-501',
        WO_ID: 'WO-RR202611-0009',
        Status: 'IN_PROGRESS',
        updated_at: 'U1',
        Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202611-0009', req_id: 501 }),
      }
      const api = {
        list: vi.fn().mockResolvedValue([existingWo]),
        get: vi.fn().mockRejectedValue(Object.assign(new Error('missing'), { code: 'PGRST116', status: 404 })),
        updateCas: vi.fn(),
        update: vi.fn(),
        create: vi.fn(),
      }
      const record = {
        id: 501,
        request_no: 'RR202611-0009',
        machine_mc: 'DA-301M',
        status: 'COMPLETED',
        approved_at: '2026-11-18T01:00:00.000Z',
        completed_at: '2026-11-18T05:00:00.000Z',
        net_working_hours: 4,
      }

      const res = await syncRepairWorkOrderRecord(record, { workOrderApi: api })

      expect(res.action).not.toBe('updated')
      expect(api.updateCas).not.toHaveBeenCalled()
      expect(api.update).not.toHaveBeenCalled()
      expect(api.create).not.toHaveBeenCalled()
    })

    it('syncRepairWorkOrderRecord treats a transient live-row read failure as a skipped sync', async () => {
      const existingWo = {
        id: 'wo-601',
        WO_ID: 'WO-RR202612-0601',
        Status: 'IN_PROGRESS',
        updated_at: 'U1',
        Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202612-0601', req_id: 601 }),
      }
      const api = {
        list: vi.fn().mockResolvedValue([existingWo]),
        get: vi.fn().mockRejectedValue(Object.assign(new Error('read failed'), { status: 503 })),
        updateCas: vi.fn(),
        update: vi.fn(),
        create: vi.fn(),
      }
      const record = {
        id: 601,
        request_no: 'RR202612-0601',
        machine_mc: 'DA-301M',
        status: 'COMPLETED',
        approved_at: '2026-12-12T01:00:00.000Z',
        completed_at: '2026-12-12T05:00:00.000Z',
        net_working_hours: 4,
      }
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

      const res = await syncRepairWorkOrderRecord(record, { workOrderApi: api })

      expect(res.action).toBe('none')
      expect(api.updateCas).not.toHaveBeenCalled()
      expect(api.update).not.toHaveBeenCalled()
      expect(api.create).not.toHaveBeenCalled()
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Live work-order read failed'), expect.anything())
      warnSpy.mockRestore()
    })

    it('emits triggerLocalTableChange on updateRepairRequest and deleteRepairRequestCascade', async () => {
      const spy = vi.spyOn(realtimeSync, 'triggerLocalTableChange')
      const mockSingle = vi.fn().mockResolvedValue({ data: { id: 'RR-EMIT', status: 'IN_PROGRESS' }, error: null })
      const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
      const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
      supabase.from.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: mockEq }) })

      await updateRepairRequest('RR-EMIT', { status: 'IN_PROGRESS' })
      expect(spy).toHaveBeenCalledWith('repair_requests', expect.objectContaining({ eventType: 'UPDATE' }))

      await deleteRepairRequestCascade('RR-EMIT', {
        targetRecord: { id: 'RR-EMIT', request_no: 'RR-E' },
        workOrderApi: { list: vi.fn().mockResolvedValue([]) },
        repairRequestApi: { delete: vi.fn().mockResolvedValue() },
      })
      expect(spy).toHaveBeenCalledWith('repair_requests', expect.objectContaining({ eventType: 'DELETE' }))
      spy.mockRestore()
    })

    it('syncWorkOrderToRepairRequest updates linked repair request and respects loop guard', async () => {
      const mockSingle = vi.fn().mockResolvedValue({ data: { id: 101, status: 'WAIT_PARTS', technician_name: 'ช่างหนึ่ง' }, error: null })
      const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
      const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
      supabase.from.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: mockEq }) })

      const existingRepair = {
        id: 101,
        request_no: 'RR202611-0001',
        status: 'IN_PROGRESS',
        technician_name: 'ช่างตั้ม',
      }
      const wo = {
        WO_ID: 'WO-RR202611-0001',
        Status: 'WAITING_PARTS',
        Technicians: 'ช่างหนึ่ง',
        Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202611-0001', req_id: 101 }),
      }

      const onRepairChanged = vi.fn()
      const res = await syncWorkOrderToRepairRequest(wo, {
        repairRequests: [existingRepair],
        onRepairChanged,
      })

      expect(res.action).toBe('updated')
      expect(onRepairChanged).toHaveBeenCalledWith(expect.objectContaining({
        type: 'update',
        record: expect.objectContaining({ status: 'WAIT_PARTS' }),
      }))

      // Second run with matching status: loop guard activates (noop)
      const res2 = await syncWorkOrderToRepairRequest(wo, {
        repairRequests: [{ ...existingRepair, status: 'WAIT_PARTS', technician_name: 'ช่างหนึ่ง' }],
        onRepairChanged,
      })
      expect(res2.action).toBe('noop')

      // Unlinked work order returns none without fetching repairRequests when loaded
      const mockList = vi.fn()
      const resUnlinked = await syncWorkOrderToRepairRequest({ WO_ID: 'WO-999', Status: 'IN_PROGRESS' }, {
        repairRequests: [existingRepair],
        repairsLoaded: true,
        repairRequestApi: { list: mockList },
      })
      expect(resUnlinked.action).toBe('none')
      expect(mockList).not.toHaveBeenCalled()
    })

    it('A-23 regression: explicit empty ProblemCause clears linked repair cause and PROD meta without status change', async () => {
      const existingRepair = {
        id: 1101,
        request_no: 'RR202612-1101',
        status: 'IN_PROGRESS',
        technician_name: 'ช่างเอ',
        problem_cause: 'คน',
        problem_description: encodeRepairProblemDescription('เข็มหัก', {
          Design: 'D-1',
          KI: 'KI-1',
          roll_no: '7',
          priority: 'ปกติ',
          repair_type: 'COMPLEX',
          problem_cause: 'คน',
          interruption_logs: [{ id: 'I1', duration_hours: 1 }],
          gross_duration_hours: 2,
          sunday_duration_hours: 0,
          lost_duration_hours: 1,
          net_working_hours: 1,
        }),
        updated_at: 'R1',
      }
      const mockMaybeSingle = vi.fn().mockResolvedValue({
        data: { ...existingRepair, problem_cause: '' },
        error: null,
      })
      const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
      let mockEq
      mockEq = vi.fn(() => ({ eq: mockEq, select: mockSelect }))
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
      supabase.from.mockReturnValue({ update: mockUpdate })
      const repairRequestApi = {
        get: vi.fn().mockResolvedValue(existingRepair),
        update: vi.fn(),
        list: vi.fn(),
      }

      const res = await syncWorkOrderToRepairRequest(
        {
          WO_ID: 'WO-RR202612-1101',
          Status: 'IN_PROGRESS',
          Technicians: 'ช่างเอ',
          ProblemCause: '',
          problem_cause: '',
          updated_at: 'W2',
          Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202612-1101', req_id: 1101 }),
        },
        { repairRequests: [existingRepair], repairRequestApi }
      )

      expect(res.action).toBe('updated')
      expect(mockUpdate).toHaveBeenCalledTimes(1)
      const patch = mockUpdate.mock.calls[0][0]
      expect(patch.problem_cause).toBe('')
      const meta = JSON.parse(patch.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
      expect(meta.problem_cause).toBeUndefined()
      expect(meta.Design).toBe('D-1')
      expect(meta.KI).toBe('KI-1')
      expect(meta.roll_no).toBe('7')
      expect(meta.interruption_logs).toEqual([{ id: 'I1', duration_hours: 1 }])
      expect(meta.net_working_hours).toBe(1)
      expect(res.record?.problem_description).toBe('เข็มหัก')
    })

    it('A-23 regression: explicit empty ProblemCause clears PROD meta when status also changes', async () => {
      const existingRepair = {
        id: 1102,
        request_no: 'RR202612-1102',
        status: 'IN_PROGRESS',
        technician_name: 'ช่างเอ',
        problem_cause: 'คน',
        problem_description: encodeRepairProblemDescription('เข็มหัก', {
          Design: 'D-2',
          KI: 'KI-2',
          roll_no: '8',
          priority: 'ปกติ',
          repair_type: 'COMPLEX',
          problem_cause: 'คน',
        }),
        updated_at: 'R1',
      }
      const mockMaybeSingle = vi.fn().mockResolvedValue({
        data: { ...existingRepair, status: 'WAIT_PARTS', problem_cause: '' },
        error: null,
      })
      const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
      let mockEq
      mockEq = vi.fn(() => ({ eq: mockEq, select: mockSelect }))
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
      supabase.from.mockReturnValue({ update: mockUpdate })
      const repairRequestApi = {
        get: vi.fn().mockResolvedValue(existingRepair),
        update: vi.fn(),
        list: vi.fn(),
      }

      const res = await syncWorkOrderToRepairRequest(
        {
          WO_ID: 'WO-RR202612-1102',
          Status: 'WAITING_PARTS',
          Technicians: 'ช่างเอ',
          ProblemCause: '',
          problem_cause: '',
          updated_at: 'W2',
          Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202612-1102', req_id: 1102 }),
        },
        { repairRequests: [existingRepair], repairRequestApi }
      )

      expect(res.action).toBe('updated')
      const patch = mockUpdate.mock.calls[0][0]
      expect(patch.status).toBe('WAIT_PARTS')
      expect(patch.problem_cause).toBe('')
      const meta = JSON.parse(patch.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
      expect(meta.problem_cause).toBeUndefined()
    })

    it('A-23 regression: explicit new ProblemCause updates both top-level cause and PROD meta', async () => {
      const existingRepair = {
        id: 1103,
        request_no: 'RR202612-1103',
        status: 'IN_PROGRESS',
        technician_name: 'ช่างเอ',
        problem_cause: 'คน',
        problem_description: encodeRepairProblemDescription('เข็มหัก', {
          Design: 'D-3',
          KI: 'KI-3',
          roll_no: '9',
          priority: 'ปกติ',
          repair_type: 'COMPLEX',
          problem_cause: 'คน',
        }),
        updated_at: 'R1',
      }
      const mockMaybeSingle = vi.fn().mockResolvedValue({
        data: { ...existingRepair, problem_cause: 'เครื่องจักร' },
        error: null,
      })
      const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
      let mockEq
      mockEq = vi.fn(() => ({ eq: mockEq, select: mockSelect }))
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
      supabase.from.mockReturnValue({ update: mockUpdate })
      const repairRequestApi = {
        get: vi.fn().mockResolvedValue(existingRepair),
        update: vi.fn(),
        list: vi.fn(),
      }

      const res = await syncWorkOrderToRepairRequest(
        {
          WO_ID: 'WO-RR202612-1103',
          Status: 'IN_PROGRESS',
          Technicians: 'ช่างเอ',
          ProblemCause: 'เครื่องจักร',
          problem_cause: 'เครื่องจักร',
          updated_at: 'W2',
          Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202612-1103', req_id: 1103 }),
        },
        { repairRequests: [existingRepair], repairRequestApi }
      )

      expect(res.action).toBe('updated')
      const patch = mockUpdate.mock.calls[0][0]
      expect(patch.problem_cause).toBe('เครื่องจักร')
      const meta = JSON.parse(patch.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
      expect(meta.problem_cause).toBe('เครื่องจักร')
    })

    it('A-23 regression: legacy PROD-meta-only cause is cleared by explicit empty ProblemCause', async () => {
      const existingRepair = {
        id: 1105,
        request_no: 'RR202612-1105',
        status: 'IN_PROGRESS',
        technician_name: 'ช่างเอ',
        problem_cause: '',
        problem_description: encodeRepairProblemDescription('เข็มหัก', {
          Design: 'D-5',
          KI: 'KI-5',
          roll_no: '11',
          priority: 'ปกติ',
          repair_type: 'COMPLEX',
          problem_cause: 'คน',
        }),
        updated_at: 'R1',
      }
      const mockMaybeSingle = vi.fn().mockResolvedValue({
        data: { ...existingRepair },
        error: null,
      })
      const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
      let mockEq
      mockEq = vi.fn(() => ({ eq: mockEq, select: mockSelect }))
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
      supabase.from.mockReturnValue({ update: mockUpdate })
      const repairRequestApi = {
        get: vi.fn().mockResolvedValue(existingRepair),
        update: vi.fn(),
        list: vi.fn(),
      }

      const res = await syncWorkOrderToRepairRequest(
        {
          WO_ID: 'WO-RR202612-1105',
          Status: 'IN_PROGRESS',
          Technicians: 'ช่างเอ',
          ProblemCause: '',
          problem_cause: '',
          updated_at: 'W2',
          Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202612-1105', req_id: 1105 }),
        },
        { repairRequests: [existingRepair], repairRequestApi }
      )

      expect(res.action).toBe('updated')
      const patch = mockUpdate.mock.calls[0][0]
      expect(patch.problem_cause).toBe('')
      const meta = JSON.parse(patch.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
      expect(meta.problem_cause).toBeUndefined()
    })

    it('A-23 regression: snake_case-only ProblemCause updates both stored keys', async () => {
      const existingRepair = {
        id: 1106,
        request_no: 'RR202612-1106',
        status: 'IN_PROGRESS',
        technician_name: 'ช่างเอ',
        problem_cause: 'คน',
        problem_description: encodeRepairProblemDescription('เข็มหัก', {
          Design: 'D-6',
          KI: 'KI-6',
          roll_no: '12',
          priority: 'ปกติ',
          repair_type: 'COMPLEX',
          problem_cause: 'คน',
        }),
        updated_at: 'R1',
      }
      const mockMaybeSingle = vi.fn().mockResolvedValue({
        data: { ...existingRepair, problem_cause: 'เครื่องจักร' },
        error: null,
      })
      const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
      let mockEq
      mockEq = vi.fn(() => ({ eq: mockEq, select: mockSelect }))
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
      supabase.from.mockReturnValue({ update: mockUpdate })
      const repairRequestApi = {
        get: vi.fn().mockResolvedValue(existingRepair),
        update: vi.fn(),
        list: vi.fn(),
      }

      const res = await syncWorkOrderToRepairRequest(
        {
          WO_ID: 'WO-RR202612-1106',
          Status: 'IN_PROGRESS',
          Technicians: 'ช่างเอ',
          problem_cause: 'เครื่องจักร',
          updated_at: 'W2',
          Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202612-1106', req_id: 1106 }),
        },
        { repairRequests: [existingRepair], repairRequestApi }
      )

      expect(res.action).toBe('updated')
      const patch = mockUpdate.mock.calls[0][0]
      expect(patch.problem_cause).toBe('เครื่องจักร')
      const meta = JSON.parse(patch.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
      expect(meta.problem_cause).toBe('เครื่องจักร')
    })

    it('A-23 regression: explicit cause equal to top-level repairs drifted PROD meta cause', async () => {
      const existingRepair = {
        id: 1107,
        request_no: 'RR202612-1107',
        status: 'IN_PROGRESS',
        technician_name: 'ช่างเอ',
        problem_cause: 'เครื่องจักร',
        problem_description: encodeRepairProblemDescription('เข็มหัก', {
          Design: 'D-7',
          KI: 'KI-7',
          roll_no: '13',
          priority: 'ปกติ',
          repair_type: 'COMPLEX',
          problem_cause: 'คน',
        }),
        updated_at: 'R1',
      }
      const mockMaybeSingle = vi.fn().mockResolvedValue({
        data: { ...existingRepair, problem_cause: 'เครื่องจักร' },
        error: null,
      })
      const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
      let mockEq
      mockEq = vi.fn(() => ({ eq: mockEq, select: mockSelect }))
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
      supabase.from.mockReturnValue({ update: mockUpdate })
      const repairRequestApi = {
        get: vi.fn().mockResolvedValue(existingRepair),
        update: vi.fn(),
        list: vi.fn(),
      }

      const res = await syncWorkOrderToRepairRequest(
        {
          WO_ID: 'WO-RR202612-1107',
          Status: 'IN_PROGRESS',
          Technicians: 'ช่างเอ',
          ProblemCause: 'เครื่องจักร',
          problem_cause: 'เครื่องจักร',
          updated_at: 'W2',
          Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202612-1107', req_id: 1107 }),
        },
        { repairRequests: [existingRepair], repairRequestApi }
      )

      expect(res.action).toBe('updated')
      const patch = mockUpdate.mock.calls[0][0]
      expect(patch.problem_cause).toBe('เครื่องจักร')
      const meta = JSON.parse(patch.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
      expect(meta.problem_cause).toBe('เครื่องจักร')
    })

    it('A-23 characterization: omitting cause fields preserves the linked repair cause', async () => {
      const existingRepair = {
        id: 1104,
        request_no: 'RR202612-1104',
        status: 'IN_PROGRESS',
        technician_name: 'ช่างเอ',
        problem_cause: 'คน',
        problem_description: encodeRepairProblemDescription('เข็มหัก', {
          Design: 'D-4',
          KI: 'KI-4',
          roll_no: '10',
          priority: 'ปกติ',
          repair_type: 'COMPLEX',
          problem_cause: 'คน',
        }),
        updated_at: 'R1',
      }
      const mockMaybeSingle = vi.fn().mockResolvedValue({
        data: { ...existingRepair, status: 'WAIT_PARTS' },
        error: null,
      })
      const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
      let mockEq
      mockEq = vi.fn(() => ({ eq: mockEq, select: mockSelect }))
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
      supabase.from.mockReturnValue({ update: mockUpdate })
      const repairRequestApi = {
        get: vi.fn().mockResolvedValue(existingRepair),
        update: vi.fn(),
        list: vi.fn(),
      }

      const res = await syncWorkOrderToRepairRequest(
        {
          WO_ID: 'WO-RR202612-1104',
          Status: 'WAITING_PARTS',
          Technicians: 'ช่างเอ',
          updated_at: 'W2',
          Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202612-1104', req_id: 1104 }),
        },
        { repairRequests: [existingRepair], repairRequestApi }
      )

      expect(res.action).toBe('updated')
      const patch = mockUpdate.mock.calls[0][0]
      expect(patch.status).toBe('WAIT_PARTS')
      expect(patch).not.toHaveProperty('problem_cause')
      const meta = JSON.parse(patch.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
      expect(meta.problem_cause).toBe('คน')
    })

    it('uses the computed start-to-end duration instead of a stale WO comment value', async () => {
      const existingWo = {
        id: 'wo-stale-duration',
        WO_ID: 'WO-RR202612-0100',
        Status: 'IN_PROGRESS',
        updated_at: 'U1',
        Comment: JSON.stringify({
          synced_from_repair: true,
          request_no: 'RR202612-0100',
          req_id: 600,
          net_working_hours: 99,
        }),
      }
      const api = {
        list: vi.fn().mockResolvedValue([existingWo]),
        get: vi.fn().mockResolvedValue({ ...existingWo, updated_at: 'U2' }),
        updateCas: vi.fn(async (id, patch) => ({ ...patch, updated_at: 'U3' })),
        update: vi.fn(),
        create: vi.fn(),
      }
      const record = {
        id: 600,
        request_no: 'RR202612-0100',
        status: 'COMPLETED',
        approved_at: '2026-12-01T01:00:00.000Z',
        completed_at: '2026-12-01T05:00:00.000Z',
        repair_details: 'done',
      }

      await syncRepairWorkOrderRecord(record, { workOrderApi: api })

      const patch = api.updateCas.mock.calls[0][1]
      // 4 real hours, not the stale 99 stored in the WO comment.
      expect(patch.Duration).toBe(4)
    })

    it('completeRepairRequest honors non-completed status (keeps completed_at null and skips completion notification)', async () => {
      telegramUtils.notifyCompleted.mockClear()
      const mockSingle = vi.fn().mockResolvedValue({ data: { id: 601, status: 'WAITING_DYE_TEST' }, error: null })
      const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
      const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
      supabase.from.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: mockEq }) })

      const res = await completeRepairRequest(601, {
        status: 'WAITING_DYE_TEST',
        repair_details: 'รอเทสย้อมสี',
        completed_by: 'ช่างหนึ่ง',
      })
      expect(res.data.status).toBe('WAITING_DYE_TEST')
      expect(res.data.completed_at).toBeNull()
      expect(telegramUtils.notifyCompleted).not.toHaveBeenCalled()
    })

    it('syncWorkOrderToRepairRequest preserves WAITING_TECH round-trip, protects PENDING gate, clears completed_at on reopen, and emits sync_error on DB failure', async () => {
      const mockSingle = vi.fn().mockResolvedValue({ data: { id: 701, status: 'WAITING_TECH', completed_at: null }, error: null })
      const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
      const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
      supabase.from.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: mockEq }) })

      // 1. Reopen completed RR + flip WO -> WAITING_TECH
      const completedRepair = { id: 701, request_no: 'RR202611-0071', status: 'COMPLETED', completed_at: '2026-11-20T08:00:00Z' }
      const woWaiting = { WO_ID: 'WO-RR202611-0071', Status: 'WAITING_TECH', Technicians: '' }
      const resWait = await syncWorkOrderToRepairRequest(woWaiting, { repairRequests: [completedRepair] })
      expect(resWait.action).toBe('updated')
      expect(resWait.record.status).toBe('WAITING_TECH')
      expect(resWait.record.completed_at).toBeNull()

      // 2. PENDING repair gate is protected
      const pendingRepair = { id: 702, request_no: 'RR202611-0072', status: 'PENDING', technician_name: '' }
      const woInProg = { WO_ID: 'WO-RR202611-0072', Status: 'IN_PROGRESS', Technicians: '' }
      const resLocked = await syncWorkOrderToRepairRequest(woInProg, { repairRequests: [pendingRepair] })
      expect(resLocked.action).toBe('noop')

      // 3. DB error notifies sync_error without returning a fabricated record
      const mockErrSingle = vi.fn().mockResolvedValue({ data: null, error: { message: 'DB failure' } })
      supabase.from.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: mockErrSingle }) }) }) })
      const onRepairChanged = vi.fn()
      const fallbackUpdate = vi.fn().mockRejectedValue(new Error('DB failure'))
      const resFail = await syncWorkOrderToRepairRequest(
        { WO_ID: 'WO-RR202611-0071', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ' },
        { repairRequests: [completedRepair], repairRequestApi: { update: fallbackUpdate }, onRepairChanged }
      )
      expect(resFail.action).toBe('failed')
      expect(resFail.record).toBeNull()
      // No absolute fallback write: the stale snapshot may not overwrite the row.
      expect(fallbackUpdate).not.toHaveBeenCalled()
      expect(onRepairChanged).toHaveBeenCalledWith(expect.objectContaining({ type: 'sync_error' }))
    })

    it('does not resurrect a repair cancelled on another device', async () => {
      const updateSpy = vi.fn()
      supabase.from.mockReturnValue({ update: updateSpy })
      const repairRequestApi = {
        get: vi.fn().mockResolvedValue({
          id: 903,
          request_no: 'RR202612-0903',
          status: 'CANCELLED',
          updated_at: 'R2',
        }),
        update: vi.fn(),
        list: vi.fn(),
      }

      const res = await syncWorkOrderToRepairRequest(
        { WO_ID: 'WO-RR202612-0903', Status: 'COMPLETED', Technicians: 'ช่างเอ', WorkingHoursDecimal: 2 },
        {
          // The caller's list still says IN_PROGRESS: a stale snapshot.
          repairRequests: [{ id: 903, request_no: 'RR202612-0903', status: 'IN_PROGRESS', updated_at: 'R1' }],
          repairRequestApi,
        }
      )

      expect(res.action).toBe('noop')
      expect(repairRequestApi.get).toHaveBeenCalledWith(903)
      expect(repairRequestApi.update).not.toHaveBeenCalled()
      expect(updateSpy).not.toHaveBeenCalled()
    })

    it('CASes the reverse sync on the live repair version and retries once from a fresh row', async () => {
      const filters = []
      const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
      const mockEq = vi.fn((column, value) => {
        filters.push([column, value])
        return { eq: mockEq, select: mockSelect }
      })
      const updateSpy = vi.fn().mockReturnValue({ eq: mockEq })
      supabase.from.mockReturnValue({ update: updateSpy })

      const repairRequestApi = {
        get: vi.fn()
          .mockResolvedValueOnce({ id: 904, request_no: 'RR202612-0904', status: 'IN_PROGRESS', updated_at: 'R1' })
          // The retry sees a supervisor reset the approval gate.
          .mockResolvedValueOnce({ id: 904, request_no: 'RR202612-0904', status: 'PENDING', updated_at: 'R2' }),
        update: vi.fn(),
        list: vi.fn(),
      }

      const res = await syncWorkOrderToRepairRequest(
        { WO_ID: 'WO-RR202612-0904', Status: 'COMPLETED', Technicians: 'ช่างเอ', WorkingHoursDecimal: 2 },
        {
          repairRequests: [{ id: 904, request_no: 'RR202612-0904', status: 'IN_PROGRESS', updated_at: 'R1' }],
          repairRequestApi,
        }
      )

      expect(repairRequestApi.get).toHaveBeenCalledTimes(2)
      // The first write is guarded by the live version.
      expect(filters).toContainEqual(['updated_at', 'R1'])
      expect(updateSpy).toHaveBeenCalledTimes(1)
      // The retry rebuilds from the fresh row and stops at the PENDING gate.
      expect(res.action).toBe('noop')
      expect(repairRequestApi.update).not.toHaveBeenCalled()
    })

    it('does not write unguarded when the live repair has no version token', async () => {
      const updateSpy = vi.fn()
      supabase.from.mockReturnValue({ update: updateSpy })
      const onRepairChanged = vi.fn()
      const repairRequestApi = {
        get: vi.fn().mockResolvedValue({ id: 905, request_no: 'RR202612-0905', status: 'IN_PROGRESS' }),
        update: vi.fn(),
        list: vi.fn(),
      }

      const res = await syncWorkOrderToRepairRequest(
        { WO_ID: 'WO-RR202612-0905', Status: 'COMPLETED', Technicians: 'ช่างเอ', WorkingHoursDecimal: 2 },
        {
          repairRequests: [{ id: 905, request_no: 'RR202612-0905', status: 'IN_PROGRESS' }],
          repairRequestApi,
          onRepairChanged,
        }
      )

      expect(res.action).toBe('failed')
      expect(res.error).toMatchObject({ code: 'RECORD_VERSION_MISSING' })
      expect(updateSpy).not.toHaveBeenCalled()
      expect(repairRequestApi.update).not.toHaveBeenCalled()
      expect(onRepairChanged).toHaveBeenCalledWith(expect.objectContaining({ type: 'sync_error' }))
    })

    it('rejects 0-row DB updates instead of fabricating ok:true responses', async () => {
      const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
      const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
      supabase.from.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: mockEq }) })

      await expect(approveRepairRequest('missing-id', { technician_name: 'ช่างเอ' })).rejects.toThrow(/ไม่พบข้อมูล/)
      await expect(updateRepairRequest('missing-id', { status: 'IN_PROGRESS' })).rejects.toThrow(/ไม่พบข้อมูล/)
    })

    it('preserves explicit machine_mc over cylinder.NewMC and keeps numeric roll_no=0', async () => {
      const mockSingle = vi.fn().mockResolvedValue({
        data: { id: 801, request_no: 'RR202612-0801', machine_mc: 'DA-308M', status: 'PENDING' },
        error: null,
      })
      const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
      supabase.from.mockReturnValue({ insert: vi.fn().mockReturnValue({ select: mockSelect }) })

      const res = await createRepairRequest(
        {
          cylinder_serial: 'CYL-001',
          machine_mc: 'DA-308M',
          KI: 0,
          roll_no: 0,
          problem_description: encodeRepairProblemDescription('อาการทดสอบ', { Design: '', KI: 0, roll_no: 0 }),
          reported_by: 'OP',
        },
        { cylinder: { Serial_NOW: 'CYL-001', NewMC: 'DA-306M' }, skipNotification: true }
      )

      expect(res.data.machine_mc).toBe('DA-308M')
      expect(res.data.KI).toBe(0)
      expect(res.data.roll_no).toBe(0)
    })

    it('clears net_working_hours on reopen and forwards skipNotification on updateRepairRequest', async () => {
      const mockUpdate = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: { id: 802, status: 'IN_PROGRESS', net_working_hours: null }, error: null }),
            single: vi.fn().mockResolvedValue({ data: { id: 802, status: 'IN_PROGRESS', net_working_hours: null }, error: null }),
          }),
        }),
      })
      supabase.from.mockReturnValue({ update: mockUpdate })

      await updateRepairRequest(802, { status: 'IN_PROGRESS' }, { skipNotification: true })
      expect(mockUpdate).toHaveBeenCalledWith(expect.any(Object), { skipNotification: true })

      const res = await syncWorkOrderToRepairRequest(
        { WO_ID: 'WO-RR202612-0802', Status: 'IN_PROGRESS', Technicians: 'ช่างเอ' },
        { repairRequests: [{ id: 802, request_no: 'RR202612-0802', status: 'COMPLETED', completed_at: '2026-12-02T08:00:00Z', completed_by: 'ช่างเอ', net_working_hours: 2.5 }] }
      )
      expect(res.action).toBe('updated')
      const reopenPatch = mockUpdate.mock.calls[1][0]
      expect(reopenPatch).toMatchObject({
        completed_at: null,
        completed_by: null,
      })
      // Durations live in the PROD meta, so clearing them must rewrite it.
      expect(reopenPatch).not.toHaveProperty('net_working_hours')
      expect(reopenPatch).not.toHaveProperty('gross_duration_hours')
      const reopenMeta = JSON.parse(reopenPatch.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
      expect(reopenMeta.net_working_hours).toBeUndefined()
      expect(reopenMeta.gross_duration_hours).toBeUndefined()
      expect(reopenMeta.sunday_duration_hours).toBeUndefined()
      expect(reopenMeta.lost_duration_hours).toBeUndefined()
    })

    it('syncWorkOrderToRepairRequest stores the completed net hours in the PROD meta', async () => {
      const mockSingle = vi.fn().mockResolvedValue({
        data: { id: 803, request_no: 'RR202612-0803', status: 'COMPLETED' },
        error: null,
      })
      const mockSelect = vi.fn().mockReturnValue({ single: mockSingle, maybeSingle: mockSingle })
      const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
      supabase.from.mockReturnValue({ update: mockUpdate })

      const res = await syncWorkOrderToRepairRequest(
        {
          WO_ID: 'WO-RR202612-0803',
          Status: 'COMPLETED',
          Technicians: 'ช่างเอ',
          WorkingHoursDecimal: 4.5,
          CompletedBy: 'ช่างเอ',
        },
        { repairRequests: [{ id: 803, request_no: 'RR202612-0803', status: 'IN_PROGRESS', problem_description: 'เข็มหัก' }] }
      )

      expect(res.action).toBe('updated')
      const patch = mockUpdate.mock.calls[0][0]
      expect(patch).not.toHaveProperty('net_working_hours')
      const meta = JSON.parse(patch.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
      expect(meta.net_working_hours).toBe(4.5)
    })
  })
});

describe('updateRepairRequest optimistic concurrency (expectedUpdatedAt)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.setItem('textileops_db_provider', 'supabase')
    sessionStorage.setItem('textileops_db_provider', 'supabase')
  })

  it('adds an updated_at filter when expectedUpdatedAt is supplied', async () => {
    const mockMaybeSingle = vi.fn().mockResolvedValue({ data: { id: 802, status: 'IN_PROGRESS' }, error: null })
    const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
    const mockUpdatedAtEq = vi.fn().mockReturnValue({ select: mockSelect })
    const mockIdEq = vi.fn().mockReturnValue({ eq: mockUpdatedAtEq })
    const mockUpdate = vi.fn().mockReturnValue({ eq: mockIdEq })
    supabase.from.mockReturnValue({ update: mockUpdate })

    await updateRepairRequest(802, { status: 'IN_PROGRESS' }, { expectedUpdatedAt: 'V1' })

    expect(mockUpdate).toHaveBeenCalled()
    expect(mockIdEq).toHaveBeenCalledWith('id', 802)
    expect(mockUpdatedAtEq).toHaveBeenCalledWith('updated_at', 'V1')
  })

  it('stamps a fresh updated_at and discards the caller snapshot version', async () => {
    const mockMaybeSingle = vi.fn().mockResolvedValue({
      data: { id: 802, status: 'APPROVED', updated_at: 'NEW' },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
    const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
    const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
    supabase.from.mockReturnValue({ update: mockUpdate })

    const before = Date.now()
    const res = await updateRepairRequest(802, { status: 'APPROVED', updated_at: 'OLD-SNAPSHOT' })

    const payload = mockUpdate.mock.calls[0][0]
    expect(payload.updated_at).not.toBe('OLD-SNAPSHOT')
    expect(Number.isFinite(Date.parse(payload.updated_at))).toBe(true)
    expect(Date.parse(payload.updated_at)).toBeGreaterThanOrEqual(before - 1000)
    expect(res.data.updated_at).toBe('NEW')
  })

  it('throws RECORD_CONFLICT when a status-only CAS matches 0 rows', async () => {
    const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
    const mockStatusEq = vi.fn().mockReturnValue({ select: mockSelect })
    const mockIdEq = vi.fn().mockReturnValue({ eq: mockStatusEq })
    const mockUpdate = vi.fn().mockReturnValue({ eq: mockIdEq })
    supabase.from.mockReturnValue({ update: mockUpdate })

    await expect(
      updateRepairRequest(802, { status: 'IN_PROGRESS' }, { expectedStatus: 'APPROVED' })
    ).rejects.toMatchObject({
      code: 'RECORD_CONFLICT',
      message: 'ใบแจ้งซ่อมนี้ถูกแก้ไขหรือลบโดยผู้ใช้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง',
    })
    expect(mockStatusEq).toHaveBeenCalledWith('status', 'APPROVED')
  })

  it('keeps the not-found error when 0 rows match and no CAS token is supplied', async () => {
    const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
    const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
    const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
    supabase.from.mockReturnValue({ update: mockUpdate })

    await expect(updateRepairRequest(802, { status: 'IN_PROGRESS' })).rejects.toThrow(
      'ไม่พบข้อมูลใบแจ้งซ่อมในระบบ (อาจถูกลบแล้ว)'
    )
  })

  it('throws a RECORD_CONFLICT error when expectedUpdatedAt is supplied and 0 rows match', async () => {
    const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
    const mockUpdatedAtEq = vi.fn().mockReturnValue({ select: mockSelect })
    const mockIdEq = vi.fn().mockReturnValue({ eq: mockUpdatedAtEq })
    const mockUpdate = vi.fn().mockReturnValue({ eq: mockIdEq })
    supabase.from.mockReturnValue({ update: mockUpdate })

    await expect(
      updateRepairRequest(802, { status: 'IN_PROGRESS' }, { expectedUpdatedAt: 'V1' })
    ).rejects.toMatchObject({ code: 'RECORD_CONFLICT' })
  })
});

// BUG-022: the reverse sync is fire-and-forget, so overlapping syncs for the
// same work order could apply their patches in reverse order and let an older
// COMPLETED snapshot revert a newer reopen. These tests pin the serialization.
describe('BUG-022: reverse syncs are serialized per work order', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.setItem('textileops_db_provider', 'supabase')
    sessionStorage.setItem('textileops_db_provider', 'supabase')
  })

  const repairComment = (requestNo, reqId) => JSON.stringify({
    synced_from_repair: true,
    request_no: requestNo,
    req_id: reqId,
  })

  // Minimal in-memory repair_requests table: applies the update payload when
  // the id and the optional CAS version match, exactly like the DB adapter.
  function createLiveRepairStore(rows) {
    const store = new Map(rows.map((row) => [String(row.id), { ...row }]))
    const updates = []
    supabase.from.mockImplementation(() => ({
      update: (patch) => {
        let targetId = null
        let versionMatches = true
        const chain = {
          eq: (column, value) => {
            if (column === 'id' || column === 'request_no') targetId = String(value)
            if (column === 'updated_at') versionMatches = store.get(targetId)?.updated_at === value
            return chain
          },
          select: () => ({
            maybeSingle: async () => {
              const current = store.get(targetId)
              if (!current || !versionMatches) return { data: null, error: null }
              const next = { ...current, ...patch }
              store.set(targetId, next)
              updates.push({ id: targetId, patch: { ...patch } })
              return { data: { ...next }, error: null }
            },
          }),
        }
        return chain
      },
    }))
    return {
      get: (id) => ({ ...store.get(String(id)) }),
      updates,
    }
  }

  function createDeferred() {
    let resolve
    const promise = new Promise((res) => { resolve = res })
    return { promise, resolve }
  }

  const completionWo = (requestNo, reqId) => ({
    id: `wo-${reqId}`,
    Job_ID: `JOB-${reqId}`,
    WO_ID: `WO-${requestNo}`,
    Status: 'COMPLETED',
    Technicians: 'ช่างเอ',
    CompletedBy: 'ช่างเอ',
    WorkingHoursDecimal: 2,
    Comment: repairComment(requestNo, reqId),
  })

  const reopenWo = (requestNo, reqId) => ({
    ...completionWo(requestNo, reqId),
    Status: 'IN_PROGRESS',
    WorkingHoursDecimal: undefined,
  })

  it('waits for the previous sync of the same work order before starting', async () => {
    const store = createLiveRepairStore([
      { id: 920, request_no: 'RR202612-0920', status: 'IN_PROGRESS', technician_name: 'ช่างเอ', updated_at: 'R1' },
    ])
    const firstRead = createDeferred()
    const repairRequestApi = {
      get: vi.fn()
        .mockImplementationOnce(() => firstRead.promise)
        .mockImplementation(async (id) => store.get(id)),
      list: vi.fn(),
    }
    const snapshot = { id: 920, request_no: 'RR202612-0920', status: 'IN_PROGRESS', technician_name: 'ช่างเอ', updated_at: 'R1' }

    const completion = syncWorkOrderToRepairRequest(
      completionWo('RR202612-0920', 920),
      { repairRequests: [snapshot], repairRequestApi }
    )
    const reopen = syncWorkOrderToRepairRequest(
      reopenWo('RR202612-0920', 920),
      { repairRequests: [snapshot], repairRequestApi }
    )

    // RED before the fix: both calls read the live repair immediately, so the
    // reopen sync can build a no-op/finished patch from the pre-completion row.
    await Promise.resolve()
    expect(repairRequestApi.get).toHaveBeenCalledTimes(1)

    firstRead.resolve(store.get(920))
    const completionRes = await completion
    const reopenRes = await reopen

    expect(completionRes.action).toBe('updated')
    expect(reopenRes.action).toBe('updated')
    // Invocation order is preserved: completion landed first, reopen second.
    expect(store.updates.map((entry) => entry.patch.status)).toEqual(['COMPLETED', 'IN_PROGRESS'])
    expect(store.get(920).status).toBe('IN_PROGRESS')
  })

  it('does not serialize syncs for different work orders', async () => {
    const store = createLiveRepairStore([
      { id: 930, request_no: 'RR202612-0930', status: 'IN_PROGRESS', technician_name: 'ช่างเอ', updated_at: 'A1' },
      { id: 931, request_no: 'RR202612-0931', status: 'IN_PROGRESS', technician_name: 'ช่างบี', updated_at: 'B1' },
    ])
    const firstRead = createDeferred()
    const repairRequestApi = {
      get: vi.fn((id) => (String(id) === '930' ? firstRead.promise : Promise.resolve(store.get(id)))),
      list: vi.fn(),
    }
    const snapshotA = { id: 930, request_no: 'RR202612-0930', status: 'IN_PROGRESS', technician_name: 'ช่างเอ', updated_at: 'A1' }
    const snapshotB = { id: 931, request_no: 'RR202612-0931', status: 'IN_PROGRESS', technician_name: 'ช่างบี', updated_at: 'B1' }

    const pendingA = syncWorkOrderToRepairRequest(
      completionWo('RR202612-0930', 930),
      { repairRequests: [snapshotA], repairRequestApi }
    )
    const pendingB = syncWorkOrderToRepairRequest(
      {
        ...completionWo('RR202612-0931', 931),
        Technicians: 'ช่างบี',
        CompletedBy: 'ช่างบี',
      },
      { repairRequests: [snapshotB], repairRequestApi }
    )

    await Promise.resolve()
    // Work order B is not blocked by the pending read of work order A.
    expect(repairRequestApi.get).toHaveBeenCalledTimes(2)

    firstRead.resolve(store.get(930))
    await Promise.all([pendingA, pendingB])
    expect(store.get(931).status).toBe('COMPLETED')
  })

  it('keeps the queue moving after a rejected sync', async () => {
    const store = createLiveRepairStore([
      { id: 940, request_no: 'RR202612-0940', status: 'IN_PROGRESS', technician_name: 'ช่างเอ', updated_at: 'Q1' },
    ])
    const repairRequestApi = {
      get: vi.fn(async (id) => store.get(id)),
      list: vi.fn(),
    }
    const snapshot = { id: 940, request_no: 'RR202612-0940', status: 'IN_PROGRESS', technician_name: 'ช่างเอ', updated_at: 'Q1' }
    // The first sync's caller callback throws after the repair write landed.
    const onRepairChanged = vi.fn(() => { throw new Error('listener boom') })

    const failed = syncWorkOrderToRepairRequest(
      completionWo('RR202612-0940', 940),
      { repairRequests: [snapshot], repairRequestApi, onRepairChanged }
    )
    const next = syncWorkOrderToRepairRequest(
      reopenWo('RR202612-0940', 940),
      { repairRequests: [snapshot], repairRequestApi }
    )

    const [failure] = await Promise.all([failed.catch((err) => err), next])

    expect(failure).toBeInstanceOf(Error)
    expect(failure.message).toBe('listener boom')
    // The next sync still ran and reopened the repair.
    expect(store.get(940).status).toBe('IN_PROGRESS')
    expect(store.updates.map((entry) => entry.patch.status)).toEqual(['COMPLETED', 'IN_PROGRESS'])
  })
});

describe('Round 5 shared repair sync fixes (BUG-065, BUG-079, BUG-080)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.setItem('textileops_db_provider', 'supabase')
    sessionStorage.setItem('textileops_db_provider', 'supabase')
  })

  const repairComment = (requestNo, reqId) => JSON.stringify({
    synced_from_repair: true,
    request_no: requestNo,
    req_id: reqId,
  })

  it('BUG-065: cancelling a completed linked WO clears RR completion metrics', async () => {
    const completedRepair = {
      id: 1101,
      request_no: 'RR202612-1101',
      status: 'COMPLETED',
      completed_at: '2026-12-01T08:00:00.000Z',
      completed_by: 'ช่างเอ',
      updated_at: 'R1',
      problem_description: encodeRepairProblemDescription('ซ่อมเสร็จ', {
        net_working_hours: 2.5,
        gross_duration_hours: 3,
        sunday_duration_hours: 0.5,
        lost_duration_hours: 0.25,
      }),
    }
    const mockMaybeSingle = vi.fn().mockResolvedValue({
      data: { id: 1101, request_no: 'RR202612-1101', status: 'CANCELLED', completed_at: null, completed_by: null, updated_at: 'R2' },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle, single: mockMaybeSingle })
    const chain = { eq: vi.fn(() => chain), select: mockSelect }
    const mockUpdate = vi.fn().mockReturnValue(chain)
    supabase.from.mockReturnValue({ update: mockUpdate })

    const res = await syncWorkOrderToRepairRequest(
      { WO_ID: 'WO-RR202612-1101', Status: 'CANCELLED', Technicians: 'ช่างเอ', Comment: repairComment('RR202612-1101', 1101) },
      { repairRequests: [completedRepair] }
    )

    expect(res.action).toBe('updated')
    const patch = mockUpdate.mock.calls[0][0]
    expect(patch).toMatchObject({ status: 'CANCELLED', completed_at: null, completed_by: null })
    const meta = JSON.parse(patch.problem_description.match(/<!--PROD:(\{.*?\})-->/)[1])
    expect(meta.net_working_hours).toBeUndefined()
    expect(meta.gross_duration_hours).toBeUndefined()
    expect(meta.sunday_duration_hours).toBeUndefined()
    expect(meta.lost_duration_hours).toBeUndefined()
  })

  it('BUG-079: a stale WO completion snapshot with a newer live repair fails closed on conflict retry', async () => {
    let updateCalls = 0
    const successRow = {
      id: 1200, request_no: 'RR202612-1200', status: 'COMPLETED',
      completed_at: '2026-12-15T10:00:00.000Z', updated_at: 'R9',
    }
    const mockUpdate = vi.fn(() => {
      updateCalls += 1
      const result = updateCalls === 1 ? { data: null, error: null } : { data: successRow, error: null }
      const chain = {
        eq: vi.fn(() => chain),
        select: vi.fn(() => ({
          maybeSingle: vi.fn().mockResolvedValue(result),
          single: vi.fn().mockResolvedValue(result),
        })),
      }
      return chain
    })
    supabase.from.mockReturnValue({ update: mockUpdate })

    const repairRequestApi = {
      get: vi.fn()
        .mockResolvedValueOnce({
          id: 1200, request_no: 'RR202612-1200', status: 'IN_PROGRESS',
          technician_name: 'ช่างเอ', updated_at: '2026-12-15T11:00:00.000Z',
        })
        .mockResolvedValueOnce({
          id: 1200, request_no: 'RR202612-1200', status: 'IN_PROGRESS',
          technician_name: 'ช่างเอ', updated_at: '2026-12-15T12:00:00.000Z',
        }),
      update: vi.fn(),
      list: vi.fn(),
    }
    const onRepairChanged = vi.fn()
    const workOrder = {
      id: 'wo-a', WO_ID: 'WO-RR202612-1200', Status: 'COMPLETED',
      Technicians: 'ช่างเอ', CompletedBy: 'ช่างเอ', WorkingHoursDecimal: 2,
      updated_at: '2026-12-15T10:00:00.000Z',
      Comment: repairComment('RR202612-1200', 1200),
    }

    const res = await syncWorkOrderToRepairRequest(workOrder, {
      repairRequests: [{ id: 1200, request_no: 'RR202612-1200', status: 'IN_PROGRESS', updated_at: '2026-12-15T09:00:00.000Z' }],
      repairRequestApi,
      onRepairChanged,
    })

    expect(repairRequestApi.get).toHaveBeenCalledTimes(2)
    expect(updateCalls).toBe(1)
    expect(repairRequestApi.update).not.toHaveBeenCalled()
    expect(res.action).not.toBe('updated')
    expect(res.record).toBeNull()
    expect(onRepairChanged).toHaveBeenCalledWith(expect.objectContaining({ type: 'sync_error' }))
  })

  it('BUG-079: a normal concurrent repair edit with the WO still newer retries as before', async () => {
    let updateCalls = 0
    const updatedRow = {
      id: 1201, request_no: 'RR202612-1201', status: 'COMPLETED',
      completed_at: '2026-12-15T12:00:00.000Z', updated_at: 'R3',
    }
    const mockUpdate = vi.fn(() => {
      updateCalls += 1
      const result = updateCalls === 1 ? { data: null, error: null } : { data: updatedRow, error: null }
      const chain = {
        eq: vi.fn(() => chain),
        select: vi.fn(() => ({
          maybeSingle: vi.fn().mockResolvedValue(result),
          single: vi.fn().mockResolvedValue(result),
        })),
      }
      return chain
    })
    supabase.from.mockReturnValue({ update: mockUpdate })

    const repairRequestApi = {
      get: vi.fn()
        .mockResolvedValueOnce({
          id: 1201, request_no: 'RR202612-1201', status: 'IN_PROGRESS',
          technician_name: 'ช่างเอ', updated_at: '2026-12-15T11:00:00.000Z',
        })
        .mockResolvedValueOnce({
          id: 1201, request_no: 'RR202612-1201', status: 'IN_PROGRESS',
          technician_name: 'ช่างเอ', updated_at: '2026-12-15T11:30:00.000Z',
        }),
      update: vi.fn(),
      list: vi.fn(),
    }
    const workOrder = {
      id: 'wo-b', WO_ID: 'WO-RR202612-1201', Status: 'COMPLETED',
      Technicians: 'ช่างเอ', CompletedBy: 'ช่างเอ', WorkingHoursDecimal: 2,
      updated_at: '2026-12-15T12:00:00.000Z',
      Comment: repairComment('RR202612-1201', 1201),
    }

    const res = await syncWorkOrderToRepairRequest(workOrder, {
      repairRequests: [{ id: 1201, request_no: 'RR202612-1201', status: 'IN_PROGRESS', updated_at: '2026-12-15T09:00:00.000Z' }],
      repairRequestApi,
    })

    expect(repairRequestApi.get).toHaveBeenCalledTimes(2)
    expect(updateCalls).toBe(2)
    expect(res.action).toBe('updated')
  })

  it('BUG-080: reverse sync treats a transport 404 read as transient instead of dropping the sync', async () => {
    const updatedRow = {
      id: 1300, request_no: 'RR202612-1300', status: 'COMPLETED',
      completed_at: '2026-12-15T10:00:00.000Z', updated_at: 'R2',
    }
    const mockUpdate = vi.fn().mockReturnValue({
      eq: vi.fn(() => {
        const chain = {
          eq: vi.fn(() => chain),
          select: vi.fn(() => ({
            maybeSingle: vi.fn().mockResolvedValue({ data: updatedRow, error: null }),
            single: vi.fn().mockResolvedValue({ data: updatedRow, error: null }),
          })),
        }
        return chain
      }),
    })
    supabase.from.mockReturnValue({ update: mockUpdate })
    const repairRequestApi = {
      get: vi.fn().mockRejectedValue(Object.assign(new Error('404 Not Found'), { status: 404 })),
      update: vi.fn(),
      list: vi.fn(),
    }
    const onRepairChanged = vi.fn()

    const res = await syncWorkOrderToRepairRequest(
      {
        id: 'wo-1300', WO_ID: 'WO-RR202612-1300', Status: 'COMPLETED',
        Technicians: 'ช่างเอ', CompletedBy: 'ช่างเอ', WorkingHoursDecimal: 2,
        Comment: repairComment('RR202612-1300', 1300),
      },
      {
        repairRequests: [{ id: 1300, request_no: 'RR202612-1300', status: 'IN_PROGRESS', updated_at: 'R1' }],
        repairRequestApi,
        onRepairChanged,
      }
    )

    expect(mockUpdate).toHaveBeenCalledTimes(1)
    expect(res.action).toBe('updated')
    expect(onRepairChanged).toHaveBeenCalledWith(expect.objectContaining({ type: 'update' }))
  })

  it('BUG-080: reverse sync still treats PGRST116 as a missing row and writes nothing', async () => {
    const mockUpdate = vi.fn()
    supabase.from.mockReturnValue({ update: mockUpdate })
    const repairRequestApi = {
      get: vi.fn().mockRejectedValue(Object.assign(new Error('missing'), { code: 'PGRST116' })),
      update: vi.fn(),
      list: vi.fn(),
    }
    const onRepairChanged = vi.fn()

    const res = await syncWorkOrderToRepairRequest(
      {
        id: 'wo-1301', WO_ID: 'WO-RR202612-1301', Status: 'COMPLETED',
        Technicians: 'ช่างเอ', CompletedBy: 'ช่างเอ', WorkingHoursDecimal: 2,
        Comment: repairComment('RR202612-1301', 1301),
      },
      {
        repairRequests: [{ id: 1301, request_no: 'RR202612-1301', status: 'IN_PROGRESS', updated_at: 'R1' }],
        repairRequestApi,
        onRepairChanged,
      }
    )

    expect(mockUpdate).not.toHaveBeenCalled()
    expect(res.action).toBe('none')
    expect(onRepairChanged).not.toHaveBeenCalled()
  })

  it('BUG-080: repair→WO sync rethrows a transport 404 write failure instead of swallowing it', async () => {
    const existingWo = {
      id: 'wo-1302',
      WO_ID: 'WO-RR202612-1302',
      Status: 'IN_PROGRESS',
      updated_at: 'U1',
      Comment: repairComment('RR202612-1302', 1302),
    }
    const api = {
      list: vi.fn().mockResolvedValue([existingWo]),
      get: vi.fn().mockResolvedValue(existingWo),
      updateCas: vi.fn().mockRejectedValue(Object.assign(new Error('404 Not Found'), { status: 404 })),
      update: vi.fn(),
      create: vi.fn(),
    }
    const record = {
      id: 1302,
      request_no: 'RR202612-1302',
      machine_mc: 'MC-1302',
      status: 'COMPLETED',
      approved_at: '2026-12-15T01:00:00.000Z',
      completed_at: '2026-12-15T05:00:00.000Z',
      net_working_hours: 4,
    }

    await expect(syncRepairWorkOrderRecord(record, { workOrderApi: api })).rejects.toThrow('404 Not Found')
    expect(api.updateCas).toHaveBeenCalledTimes(1)
    expect(api.update).not.toHaveBeenCalled()
  })
});
