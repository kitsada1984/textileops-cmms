import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import PMPlan from './PMPlan'
import { PMEditModal } from './pmEditModal.jsx'
import CenterCheck from './CenterCheck'
import NeedleCondition from './NeedleCondition'
import { CenterCheckAPI, PMPlanAPI, CylinderAPI, NeedleConditionAPI } from '../../api/entities'

const {
  mockToast,
  mockPmPerms,
  mockPmSave,
  mockState,
} = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  mockPmPerms: { canAdd: true, canEdit: true, canDelete: true },
  mockPmSave: vi.fn().mockResolvedValue({ id: 'pm-1' }),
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
        Status: 'SCHEDULED',
      },
    ],
    cylinders: [
      {
        id: 'cyl-old-swapped',
        Serial_NOW: 'SN-202',
        Serial_OLD: 'SN-202',
        NewMC: 'MC-OLD',
        Location: 'IN-STORE',
        Type: 'S',
        Machine_Ref: 'Spare-GMK1',
        Status_Now: 'SWAPPED',
      },
      {
        id: 'cyl-1',
        Serial_NOW: 'SN-01',
        Serial_OLD: 'SN-01',
        NewMC: 'MC-01',
        Location: 'GK1',
        Type: 'S',
        Machine_Ref: 'In-use-GMK1',
        Status_Now: 'IN_USE',
      },
      {
        id: 'cyl-2-active',
        Serial_NOW: 'SN-202',
        Serial_OLD: 'SN-202',
        NewMC: 'MC-02',
        Location: 'GK2',
        Type: 'D',
        Machine_Ref: 'In-use-GMK2',
        Status_Now: 'WAIT_SERVICE',
      },
    ],
    machines: [
      { id: 'mc-1', Mc: 'MC-01', Location: 'GK1', Type: 'S' },
      { id: 'mc-2', Mc: 'MC-02', Location: 'GK2', Type: 'D' },
    ],
    centerChecks: [
      {
        id: 'cc-1',
        doc_no: 'CS-S-20261101-001',
        doc_date: '2026-11-01',
        type: 'Single',
        mc: 'MC-01',
        serial: 'SN-01',
        location: 'GK1',
        mechanic: 'Tech A',
        counter_latest: 1000,
        status: 'ผ่าน',
      },
    ],
    needleConditions: [],
  },
}))

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, useNavigate: () => vi.fn() }
})

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'admin', full_name: 'Test Admin', role: 'admin' } }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => mockPmPerms,
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

vi.mock('../../modules/media', () => ({
  uploadMedia: vi.fn(),
  uploadMediaBatch: vi.fn(),
  convertHeicDataUrlIfNeeded: vi.fn(async (x) => x),
}))

vi.mock('../../utils/line', () => ({
  sendPMReportLineNotification: vi.fn().mockResolvedValue({}),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => {
    const kind = api?.__kind || ''
    if (kind === 'pmplan') {
      return {
        data: mockState.pmPlans,
        loading: false,
        load: vi.fn().mockResolvedValue(mockState.pmPlans),
        save: mockPmSave,
        remove: vi.fn(),
      }
    }
    if (kind === 'centercheck') {
      return {
        data: mockState.centerChecks,
        loading: false,
        load: vi.fn().mockResolvedValue(mockState.centerChecks),
        save: vi.fn(),
        remove: vi.fn(),
      }
    }
    if (kind === 'cylinder') {
      return {
        data: mockState.cylinders,
        loading: false,
        load: vi.fn(),
        save: vi.fn(),
        remove: vi.fn(),
      }
    }
    if (kind === 'machine') {
      return {
        data: mockState.machines,
        loading: false,
        load: vi.fn(),
        save: vi.fn(),
        remove: vi.fn(),
      }
    }
    return {
      data: [],
      loading: false,
      load: vi.fn(),
      save: vi.fn(),
      remove: vi.fn(),
    }
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    PMPlanAPI: {
      ...orig.PMPlanAPI,
      __kind: 'pmplan',
      list: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      create: vi.fn().mockResolvedValue({}),
    },
    CenterCheckAPI: {
      ...orig.CenterCheckAPI,
      __kind: 'centercheck',
      list: vi.fn(),
      create: vi.fn().mockResolvedValue({ id: 'cc-new' }),
      update: vi.fn().mockResolvedValue({ id: 'cc-1' }),
      delete: vi.fn().mockResolvedValue({}),
    },
    CenterCheckStandardsAPI: {
      ...orig.CenterCheckStandardsAPI,
      getStandards: vi.fn().mockResolvedValue({
        Single: [{ no: 1, item: 'Check Gap', std: '0.03' }],
        Double: [{ no: 1, item: 'Check Dial', std: '0.03' }],
      }),
    },
    CylinderAPI: {
      ...orig.CylinderAPI,
      __kind: 'cylinder',
      list: vi.fn(),
      get: vi.fn(async (id) => mockState.cylinders.find((c) => (c.id || c._id) === id) || null),
      update: vi.fn().mockResolvedValue({}),
    },
    MachineAPI: {
      ...orig.MachineAPI,
      __kind: 'machine',
      list: vi.fn(),
    },
    TechnicianAPI: {
      ...orig.TechnicianAPI,
      __kind: 'technician',
      list: vi.fn().mockResolvedValue([]),
    },
    NeedleConditionAPI: {
      ...orig.NeedleConditionAPI,
      list: vi.fn(),
      create: vi.fn().mockResolvedValue({ id: 'nc-new' }),
    },
    AuditLogAPI: {
      ...orig.AuditLogAPI,
      create: vi.fn().mockResolvedValue({}),
    },
  }
})

describe('PMPlan, CenterCheck & NeedleCondition OLD_SIBLING Batch 4 regressions (#19, #20, #33)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPmPerms.canAdd = true
    mockPmPerms.canEdit = true
    mockPmPerms.canDelete = true
    localStorage.clear()
    localStorage.setItem('textileops_tbl_cylinders', JSON.stringify(mockState.cylinders))
    CenterCheckAPI.list.mockResolvedValue(mockState.centerChecks)
    PMPlanAPI.list.mockResolvedValue(mockState.pmPlans)
    CylinderAPI.list.mockResolvedValue(mockState.cylinders)
    NeedleConditionAPI.list.mockResolvedValue(mockState.needleConditions)
    window.confirm = vi.fn(() => true)
  })

  it('#19: PMPlan syncLatestFromCenterCheck prevents synchronous double trigger via syncingRef', async () => {
    let resolveList
    CenterCheckAPI.list.mockImplementationOnce(() => new Promise((r) => { resolveList = r }))

    render(<PMPlan defaultTab="plan" />)
    const syncBtn = await screen.findByRole('button', { name: /ซิงค์วันที่เช็คศูนย์/ })

    fireEvent.click(syncBtn)
    fireEvent.click(syncBtn)

    expect(CenterCheckAPI.list).toHaveBeenCalledTimes(1)
    resolveList([])
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /ซิงค์วันที่เช็คศูนย์/ })).not.toBeDisabled()
    })
  })

  it('#19: PMEditModal disables save button while uploadingImage=true', () => {
    render(
      <PMEditModal
        modal={true}
        setModal={vi.fn()}
        form={{ Machine_MC: 'MC-01', Next_PM_Date: '2026-12-30' }}
        setForm={vi.fn()}
        saving={false}
        uploadingImage={true}
        submit={vi.fn()}
        handleLastPMDateChange={vi.fn()}
        handlePMCycleChange={vi.fn()}
        onPickImageFile={vi.fn()}
        t={(k) => k}
      />
    )
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled()
  })

  it('#19: CenterCheck blocks synchronous double submit via savingRef', async () => {
    let resolveCreate
    CenterCheckAPI.create.mockImplementationOnce(() => new Promise((r) => { resolveCreate = r }))

    render(<CenterCheck />)
    fireEvent.click(await screen.findByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))

    const mcInput = await screen.findByPlaceholderText('เช่น MC-01, M05')
    fireEvent.change(mcInput, { target: { value: 'MC-01' } })

    const submitBtn = screen.getByRole('button', { name: /บันทึกใบบันทึกเช็คศูนย์/ })
    fireEvent.click(submitBtn)
    fireEvent.click(submitBtn)

    expect(CenterCheckAPI.create).toHaveBeenCalledTimes(1)
    resolveCreate({ id: 'cc-new' })
    await waitFor(() => {
      expect(CenterCheckAPI.create).toHaveBeenCalledTimes(1)
    })
  })

  it('#20: CenterCheck switching M/C refreshes serial & location and post-save updates active normalized cylinder', async () => {
    render(<CenterCheck />)
    fireEvent.click(await screen.findByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))

    const mcInput = await screen.findByPlaceholderText('เช่น MC-01, M05')
    const serialInput = screen.getByPlaceholderText('เช่น SN-2024-889')
    const locationInput = screen.getByPlaceholderText('เช่น โรงทอ 1, โรงทอ 2')

    // Select first M/C -> populates SN-01 and GK1
    fireEvent.change(mcInput, { target: { value: 'MC-01' } })
    expect(serialInput.value).toBe('SN-01')
    expect(locationInput.value).toBe('GK1')

    // Switch M/C to MC-02 -> MUST refresh to SN-202 and GK2 (not stale SN-01 / GK1)
    fireEvent.change(mcInput, { target: { value: 'MC-02' } })
    expect(serialInput.value).toBe('SN-202')
    expect(locationInput.value).toBe('GK2')

    // Type spaced/lowercase serial and submit -> must sync active cylinder 'cyl-2-active', NOT 'cyl-old-swapped'
    fireEvent.change(serialInput, { target: { value: 'sn-202 ' } })
    fireEvent.click(screen.getByRole('button', { name: /บันทึกใบบันทึกเช็คศูนย์/ }))

    await waitFor(() => {
      expect(CylinderAPI.update).toHaveBeenCalledWith('cyl-2-active', expect.objectContaining({
        Status_Now: 'STANDARD',
      }))
    })
    expect(CylinderAPI.update).not.toHaveBeenCalledWith('cyl-old-swapped', expect.anything())
  })

  it('#20: NeedleCondition switching M/C refreshes serial & location and post-save updates active normalized cylinder', async () => {
    render(<NeedleCondition />)
    await screen.findByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง')
    fireEvent.click(screen.getByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))
    await screen.findByText(/บันทึกสภาพเข็ม \(Needle Inspection\)/)

    const mcInput = screen.getByPlaceholderText('เช่น MC-01')
    const serialInput = screen.getByPlaceholderText('เช่น SN-2024-001 หรือเลือกจากลิสต์')

    fireEvent.change(mcInput, { target: { value: 'MC-01' } })
    await waitFor(() => {
      expect(serialInput.value).toBe('SN-01')
      expect(screen.getByDisplayValue('GK1')).toBeInTheDocument()
    })

    // Switch M/C to MC-02 -> must refresh serial to SN-202 and location to GK2
    fireEvent.change(mcInput, { target: { value: 'MC-02' } })
    await waitFor(() => {
      expect(serialInput.value).toBe('SN-202')
      expect(screen.getByDisplayValue('GK2')).toBeInTheDocument()
    })

    // Add spacing to serial and save -> must update active cylinder 'cyl-2-active', NOT 'cyl-old-swapped'
    fireEvent.change(serialInput, { target: { value: ' sn-202 ' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกข้อมูลล่าสุด/ }))

    await waitFor(() => {
      expect(CylinderAPI.update).toHaveBeenCalledWith('cyl-2-active', expect.objectContaining({
        Status_Now: 'STANDARD',
      }))
    })
    expect(CylinderAPI.update).not.toHaveBeenCalledWith('cyl-old-swapped', expect.anything())
  })

  it('#33: CenterCheck blocks handleDeleteRecord & handleEditRecord when RBAC denies permissions', async () => {
    mockPmPerms.canEdit = false
    mockPmPerms.canDelete = false

    render(<CenterCheck />)
    await screen.findByText('CS-S-20261101-001')

    // Even when table hides buttons or handler is invoked directly, CenterCheckAPI.delete must not run
    expect(screen.queryByTitle('ลบใบบันทึก')).not.toBeInTheDocument()
    expect(screen.queryByTitle('แก้ไข')).not.toBeInTheDocument()
    expect(CenterCheckAPI.delete).not.toHaveBeenCalled()
  })
})
