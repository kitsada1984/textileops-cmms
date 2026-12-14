import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import PMPlan from './PMPlan'
import CenterCheck from './CenterCheck'
import NeedleCondition from './NeedleCondition'
import { PMPlanAPI, CylinderAPI, CenterCheckAPI, NeedleConditionAPI, MachineAPI, AuditLogAPI } from '../../api/entities'

const { mockToast, mockState, emptyList } = vi.hoisted(() => ({
  emptyList: [],
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  mockState: {
    pmPlans: [
      {
        id: 'pm-1',
        Machine_MC: 'MC-01',
        Machine_KI: 'SN-01',
        Location: 'GK1',
        Frequency_Type: 'CALENDAR',
        Frequency_Value: 90,
        Last_PM_Date: '2026-10-01',
        Next_PM_Date: '2026-12-30',
        Assigned_Tech: 'ช่างเดิม',
        ImageUrl: 'https://example.com/old.jpg',
        Remark: 'เช็คศูนย์ล่าสุด: CS-001\nImageUrl: https://example.com/old.jpg',
        Status: 'SCHEDULED',
      },
    ],
    cylinders: [
      {
        id: 'cyl-1',
        Serial_OLD: 'SN-01',
        Serial_NOW: 'SN-01',
        NewMC: 'MC-01',
        Location: 'GK1',
        Type: 'S',
        Machine_Ref: 'In-use-GMK1',
      },
    ],
    loadPlans: vi.fn().mockResolvedValue([]),
  },
}))

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, useNavigate: () => vi.fn() }
})

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'admin', full_name: 'Admin', role: 'admin' } }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (r, f, fb) => fb,
}))

vi.mock('../../modules/media', () => ({
  uploadMedia: vi.fn(),
  uploadMediaBatch: vi.fn(),
  convertHeicDataUrlIfNeeded: vi.fn(async (x) => x),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => {
    const kind = api?.__kind || ''
    if (kind === 'pmplan') {
      return { data: mockState.pmPlans, loading: false, load: mockState.loadPlans, save: vi.fn(), remove: vi.fn() }
    }
    if (kind === 'cylinder') {
      return { data: mockState.cylinders, loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }
    }
    return { data: emptyList, loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    PMPlanAPI: {
      ...orig.PMPlanAPI,
      __kind: 'pmplan',
      update: vi.fn(),
      create: vi.fn().mockResolvedValue({}),
    },
    CylinderAPI: {
      ...orig.CylinderAPI,
      __kind: 'cylinder',
      list: vi.fn(),
    },
    CenterCheckAPI: {
      ...orig.CenterCheckAPI,
      __kind: 'centercheck',
      list: vi.fn().mockResolvedValue([]),
    },
    CenterCheckStandardsAPI: {
      ...orig.CenterCheckStandardsAPI,
      getStandards: vi.fn().mockResolvedValue({ Single: [{ no: 1, item: 'Gap', std: '0.03' }], Double: [] }),
    },
    MachineAPI: { ...orig.MachineAPI, __kind: 'machine', list: vi.fn().mockResolvedValue([]) },
    TechnicianAPI: { ...orig.TechnicianAPI, __kind: 'technician', list: vi.fn().mockResolvedValue([]) },
    NeedleConditionAPI: { ...orig.NeedleConditionAPI, list: vi.fn().mockResolvedValue([]) },
    AuditLogAPI: { ...orig.AuditLogAPI, create: vi.fn().mockResolvedValue({}) },
  }
})

describe('PMPlan, CenterCheck & NeedleCondition OLD bugs (#8, #21, #22)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    localStorage.setItem('textileops_tbl_cylinders', JSON.stringify(mockState.cylinders))
    CylinderAPI.list.mockResolvedValue(mockState.cylinders)
    PMPlanAPI.update.mockResolvedValue({})
  })

  it('#8: PMPlan updatePMPlansFromCylinders preserves existing Assigned_Tech/ImageUrl/Remark when syncForm leaves them blank and handles missing ImageUrl column', async () => {
    PMPlanAPI.update
      .mockRejectedValueOnce(new Error("Could not find the 'ImageUrl' column of 'pmplans'"))
      .mockResolvedValueOnce({})

    render(<PMPlan defaultTab="plan" />)
    fireEvent.click(await screen.findByRole('button', { name: /อัพเดตแผน PM/ }))

    const confirmBtn = await screen.findByRole('button', { name: /ยืนยันอัพเดต \+ เพิ่ม Log PM/ })
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(PMPlanAPI.update).toHaveBeenCalledTimes(2)
    })
    const secondCallPayload = PMPlanAPI.update.mock.calls[1][1]
    expect(secondCallPayload.Assigned_Tech).toBe('ช่างเดิม')
    expect(secondCallPayload.Remark).toContain('เช็คศูนย์ล่าสุด: CS-001')
    expect(secondCallPayload.Remark).toContain('ImageUrl: https://example.com/old.jpg')
    expect(secondCallPayload.ImageUrl).toBeUndefined()
  })

  it('bulk sync CASes each existing plan and skips a concurrently edited row', async () => {
    mockState.pmPlans[0].updated_at = 'V1'
    PMPlanAPI.updateCas = vi.fn().mockRejectedValueOnce(
      Object.assign(new Error('แผน PM ถูกแก้ไขโดยผู้ใช้อื่น'), { code: 'PM_PLAN_CONFLICT' })
    )

    render(<PMPlan defaultTab="plan" />)
    fireEvent.click(await screen.findByRole('button', { name: /อัพเดตแผน PM/ }))
    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันอัพเดต \+ เพิ่ม Log PM/ }))

    await waitFor(() => {
      expect(PMPlanAPI.updateCas).toHaveBeenCalledWith(
        'pm-1',
        expect.any(Object),
        expect.objectContaining({ expectedUpdatedAt: 'V1' })
      )
    })
    expect(mockToast.success).toHaveBeenCalledWith(
      'อัพเดตแผน PM สำเร็จ',
      expect.stringContaining('ข้ามรายการที่ถูกแก้ไขพร้อมกัน 1')
    )
    delete mockState.pmPlans[0].updated_at
  })

  it('#21: CenterCheck clamps NaN days_since_last to 0 when initialPreset.prev_doc_date is invalid', async () => {
    render(
      <CenterCheck
        initialPreset={{ type: 'Single', mc: 'MC-01', serial: 'SN-01', prev_doc_date: 'not-a-date' }}
        onClearPreset={vi.fn()}
      />
    )
    expect(await screen.findByDisplayValue('MC-01')).toBeInTheDocument()
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument()
    const daysInputs = document.querySelectorAll('input[type="number"]')
    for (const inp of daysInputs) {
      expect(Number.isNaN(Number(inp.value))).toBe(false)
    }
  })

  it('#22: NeedleCondition stops superseded camera MediaStream cleanly when toggleCameraFacing races with getUserMedia', async () => {
    let resolveFirstStream
    let resolveSecondStream
    const track1Stop = vi.fn()
    const track2Stop = vi.fn()
    const stream1 = { getTracks: () => [{ stop: track1Stop }] }
    const stream2 = { getTracks: () => [{ stop: track2Stop }] }

    const getUserMediaMock = vi.fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveFirstStream = r }))
      .mockImplementationOnce(() => new Promise((r) => { resolveSecondStream = r }))

    HTMLMediaElement.prototype.play = vi.fn()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    })

    render(<NeedleCondition />)
    fireEvent.click(await screen.findByRole('button', { name: /สแกน QR บันทึกสภาพเข็ม/ }))
    await waitFor(() => {
      expect(getUserMediaMock).toHaveBeenCalledTimes(1)
    })
    fireEvent.click(await screen.findByTitle('สลับกล้องหน้า/หลัง'))
    await waitFor(() => {
      expect(getUserMediaMock).toHaveBeenCalledTimes(2)
    })

    // Resolve the second (latest) stream FIRST, then let the superseded first stream resolve LATE
    resolveSecondStream(stream2)
    resolveFirstStream(stream1)
    await waitFor(() => {
      expect(track1Stop).toHaveBeenCalledTimes(1)
    })
  })
})
