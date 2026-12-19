import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { format } from 'date-fns'
import PMPlan from './PMPlan'
import CenterCheck from './CenterCheck'
import NeedleCondition from './NeedleCondition'
import { PMPlanAPI, CenterCheckAPI, CylinderAPI, NeedleConditionAPI } from '../../api/entities'

const {
  mockToast,
  mockPerms,
  mockState,
  mockSavePMPlan,
} = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  mockPerms: { canAdd: true, canEdit: true, canDelete: true },
  mockSavePMPlan: vi.fn().mockResolvedValue({ id: 'pm-1' }),
  mockState: {
    pmPlans: [],
    livePlan: null,
    cylinders: [],
    liveCylinder: null,
    centerChecks: [],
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
  default: () => mockPerms,
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
  triggerLocalTableChange: () => {},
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
        save: mockSavePMPlan,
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
      return { data: [], loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }
    }
    if (kind === 'technician') {
      return { data: [], loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }
    }
    if (kind === 'auditlog') {
      return { data: [], loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }
    }
    return { data: [], loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    PMPlanAPI: {
      ...orig.PMPlanAPI,
      __kind: 'pmplan',
      list: vi.fn(async () => mockState.pmPlans),
      get: vi.fn(async () => mockState.livePlan),
      update: vi.fn(async () => ({})),
      create: vi.fn(async (payload) => ({ id: 'pm-created', ...payload })),
    },
    CenterCheckAPI: {
      ...orig.CenterCheckAPI,
      __kind: 'centercheck',
      list: vi.fn(async () => mockState.centerChecks),
      create: vi.fn(async (payload) => ({ id: 'cc-new', ...payload })),
      update: vi.fn(async (id, payload) => ({ id, ...payload })),
    },
    CenterCheckStandardsAPI: {
      ...orig.CenterCheckStandardsAPI,
      getStandards: vi.fn().mockResolvedValue({ Single: [], Double: [] }),
    },
    CylinderAPI: {
      ...orig.CylinderAPI,
      __kind: 'cylinder',
      list: vi.fn(async () => mockState.cylinders),
      get: vi.fn(async () => mockState.liveCylinder),
      update: vi.fn(async () => ({})),
      updateCas: vi.fn(async (_id, _fields, options) => {
        if (!options || typeof options !== 'object' || !options.expectedUpdatedAt) {
          throw Object.assign(new Error('missing version'), { code: 'RECORD_VERSION_MISSING' })
        }
        return {}
      }),
    },
    MachineAPI: { ...orig.MachineAPI, __kind: 'machine', list: vi.fn(async () => []) },
    TechnicianAPI: { ...orig.TechnicianAPI, __kind: 'technician', list: vi.fn(async () => []) },
    NeedleConditionAPI: {
      ...orig.NeedleConditionAPI,
      __kind: 'needlecondition',
      list: vi.fn(async () => []),
      create: vi.fn(async (payload) => ({ id: 'nc-new', ...payload })),
      update: vi.fn(async (id, payload) => ({ id, ...payload })),
      delete: vi.fn(async () => ({ ok: true })),
    },
    AuditLogAPI: { ...orig.AuditLogAPI, create: vi.fn(async () => ({})) },
  }
})

const basePlan = () => ({
  id: 'pm-1',
  Machine_MC: 'MC-01',
  Machine_KI: 'SN-01',
  Location: 'GK1',
  Type: 'S',
  Frequency_Type: 'CALENDAR',
  Frequency_Value: 90,
  Last_PM_Date: '2026-10-01',
  Next_PM_Date: '2026-12-30',
  Status: 'SCHEDULED',
  Assigned_Tech: 'ช่างเดิม',
})

const baseCylinder = () => ({
  id: 'cyl-1',
  Serial_NOW: 'SN-01',
  Serial_OLD: 'SN-01',
  NewMC: 'MC-01',
  Location: 'GK1',
  Type: 'S',
  Machine_Ref: 'In-use-GMK1',
  Status_Now: 'STANDARD',
  Last_Check_Date: '2026-09-01',
})

const todayStr = () => format(new Date(), 'yyyy-MM-dd')

beforeEach(() => {
  vi.clearAllMocks()
  mockPerms.canAdd = true
  mockPerms.canEdit = true
  mockPerms.canDelete = true
  mockState.pmPlans = [basePlan()]
  mockState.livePlan = {
    ...basePlan(),
    Last_PM_Date: '2026-12-05',
    Next_PM_Date: '2027-03-05',
    Status: 'COMPLETED',
  }
  mockState.cylinders = [baseCylinder()]
  mockState.liveCylinder = { ...baseCylinder() }
  mockState.centerChecks = []
  localStorage.clear()
  localStorage.setItem('textileops_tbl_cylinders', JSON.stringify(mockState.cylinders))

  CenterCheckAPI.list.mockImplementation(async () => mockState.centerChecks)
  CenterCheckAPI.create.mockImplementation(async (payload) => ({ id: 'cc-new', ...payload }))
  PMPlanAPI.list.mockImplementation(async () => mockState.pmPlans)
  PMPlanAPI.get.mockImplementation(async () => mockState.livePlan)
  CylinderAPI.list.mockImplementation(async () => mockState.cylinders)
  CylinderAPI.get.mockImplementation(async () => mockState.liveCylinder)
  NeedleConditionAPI.create.mockImplementation(async (payload) => ({ id: 'nc-new', ...payload }))
})

describe('PMPlan live-read guards', () => {
  it('backfill refuses to move Last_PM_Date backwards when the live plan is newer than the snapshot', async () => {
    mockState.centerChecks = [{
      doc_no: 'CS-S-20261101-001',
      doc_date: '2026-11-01',
      type: 'Single',
      mc: 'MC-01',
      serial: 'SN-01',
      location: 'GK1',
      mechanic: 'Tech A',
      status: 'ผ่าน',
    }]

    render(<PMPlan defaultTab="plan" />)
    fireEvent.click(await screen.findByRole('button', { name: /ซิงค์วันที่เช็คศูนย์/ }))

    await waitFor(() => expect(PMPlanAPI.get).toHaveBeenCalledWith('pm-1'))
    await waitFor(() => expect(mockToast.success).toHaveBeenCalled())
    expect(PMPlanAPI.update).not.toHaveBeenCalled()
  })

  it('photo/date edit save preserves live Last/Next PM dates and status when the user did not change them', async () => {
    render(<PMPlan defaultTab="plan" />)
    await screen.findAllByText('MC-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลแผน PM')[0])
    fireEvent.click(await screen.findByRole('button', { name: 'save' }))

    await waitFor(() => expect(mockSavePMPlan).toHaveBeenCalled())
    const payload = mockSavePMPlan.mock.calls[0][0]
    expect(payload.Last_PM_Date).toBe('2026-12-05')
    expect(payload.Next_PM_Date).toBe('2027-03-05')
    expect(payload.Status).toBe('COMPLETED')
  })

  it('A8: edit save preserves concurrently updated non-date fields (Remark, Assigned_Tech, Priority, ImageUrl) when unchanged', async () => {
    mockState.livePlan = {
      ...basePlan(),
      Last_PM_Date: '2026-12-05',
      Next_PM_Date: '2027-03-05',
      Status: 'COMPLETED',
      Assigned_Tech: 'ช่างใหม่',
      Priority: 'HIGH',
      Remark: 'แก้พร้อมกันจากอีกเครื่อง\nImageUrl: https://example.com/new.jpg',
      ImageUrl: 'https://example.com/new.jpg',
    }
    render(<PMPlan defaultTab="plan" />)
    await screen.findAllByText('MC-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลแผน PM')[0])
    const lastDateInput = screen.getByDisplayValue('2026-10-01')
    fireEvent.change(lastDateInput, { target: { value: '2026-12-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'save' }))

    await waitFor(() => expect(mockSavePMPlan).toHaveBeenCalled())
    const payload = mockSavePMPlan.mock.calls[0][0]
    expect(payload.Last_PM_Date).toBe('2026-12-01')
    expect(payload.Assigned_Tech).toBe('ช่างใหม่')
    expect(payload.Priority).toBe('HIGH')
    expect(payload.Remark).toContain('แก้พร้อมกันจากอีกเครื่อง')
    expect(payload.ImageUrl).toBe('https://example.com/new.jpg')
  })

  it('edit save still writes a date the user explicitly changed', async () => {
    render(<PMPlan defaultTab="plan" />)
    await screen.findAllByText('MC-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลแผน PM')[0])
    const lastDateInput = screen.getByDisplayValue('2026-10-01')
    fireEvent.change(lastDateInput, { target: { value: '2026-12-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'save' }))

    await waitFor(() => expect(mockSavePMPlan).toHaveBeenCalled())
    const payload = mockSavePMPlan.mock.calls[0][0]
    expect(payload.Last_PM_Date).toBe('2026-12-01')
    expect(payload.Next_PM_Date).toBe('2027-03-01')
  })

  it('quick-cycle save replays live dates instead of the stale table snapshot', async () => {
    const { container } = render(<PMPlan defaultTab="plan" />)
    await screen.findAllByText('MC-01')

    const cycleSelect = container.querySelector('tbody select')
    expect(cycleSelect).not.toBeNull()
    fireEvent.change(cycleSelect, { target: { value: '30' } })

    await waitFor(() => expect(mockSavePMPlan).toHaveBeenCalled())
    const payload = mockSavePMPlan.mock.calls[0][0]
    expect(payload.Frequency_Value).toBe(30)
    expect(payload.Last_PM_Date).toBe('2026-12-05')
    expect(payload.Next_PM_Date).toBe('2027-01-04')
    expect(payload.Status).toBe('COMPLETED')
  })

  it('A-05 regression: edit save fails closed when live PM plan read fails transiently', async () => {
    PMPlanAPI.get.mockRejectedValueOnce(new Error('network timeout'))
    render(<PMPlan defaultTab="plan" />)
    await screen.findAllByText('MC-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลแผน PM')[0])
    fireEvent.click(await screen.findByRole('button', { name: 'save' }))

    await waitFor(() => expect(PMPlanAPI.get).toHaveBeenCalledWith('pm-1'))
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled())
    expect(mockSavePMPlan).not.toHaveBeenCalled()
  })
})

describe('PMPlan effective status display', () => {
  it('renders a past-due SCHEDULED plan as OVERDUE while saving the stored status unchanged', async () => {
    const pastDue = { ...basePlan(), Status: 'SCHEDULED', Next_PM_Date: '2020-01-01' }
    mockState.pmPlans = [pastDue]
    mockState.livePlan = pastDue

    render(<PMPlan defaultTab="plan" />)
    await screen.findAllByText('MC-01')

    // The stored Status stays SCHEDULED, but the rendered due-date cell must
    // use the derived OVERDUE state (red/bold) for past-due plans.
    const dueCell = screen.getByText('01/01/2020')
    expect(dueCell.className).toContain('text-red-500')
    expect(dueCell.className).toContain('font-bold')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลแผน PM')[0])
    fireEvent.click(await screen.findByRole('button', { name: 'save' }))

    await waitFor(() => expect(mockSavePMPlan).toHaveBeenCalled())
    const payload = mockSavePMPlan.mock.calls[0][0]
    expect(payload.Status).toBe('SCHEDULED')
    expect(payload).not.toHaveProperty('__effectiveStatus')
  }, 20000)
})

describe('inspection → cylinder live-read guards', () => {
  it('CenterCheck does not overwrite a cylinder whose live Last_Check_Date is newer than the inspection', async () => {
    mockState.liveCylinder = { ...baseCylinder(), Last_Check_Date: '2099-01-01' }

    render(<CenterCheck />)
    fireEvent.click(await screen.findByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))
    fireEvent.change(await screen.findByPlaceholderText('เช่น MC-01, M05'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /บันทึกใบบันทึกเช็คศูนย์/ }))

    await waitFor(() => expect(CylinderAPI.get).toHaveBeenCalledWith('cyl-1'))
    expect(CylinderAPI.update).not.toHaveBeenCalled()
  }, 20000)

  it('CenterCheck updates the cylinder when the live Last_Check_Date is not newer', async () => {
    mockState.liveCylinder = { ...baseCylinder(), Last_Check_Date: '2026-01-01' }

    render(<CenterCheck />)
    fireEvent.click(await screen.findByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))
    fireEvent.change(await screen.findByPlaceholderText('เช่น MC-01, M05'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /บันทึกใบบันทึกเช็คศูนย์/ }))

    await waitFor(() => {
      expect(CylinderAPI.update).toHaveBeenCalledWith('cyl-1', expect.objectContaining({
        Last_Check_Date: todayStr(),
      }))
    })
  }, 20000)

  it('CenterCheck refuses an older same-day inspection when the cylinder has a newer Last_Check_At', async () => {
    mockState.liveCylinder = {
      ...baseCylinder(),
      Last_Check_Date: todayStr(),
      Last_Check_At: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    }

    render(<CenterCheck />)
    fireEvent.click(await screen.findByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))
    fireEvent.change(await screen.findByPlaceholderText('เช่น MC-01, M05'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /บันทึกใบบันทึกเช็คศูนย์/ }))

    await waitFor(() => expect(CylinderAPI.get).toHaveBeenCalledWith('cyl-1'))
    expect(CylinderAPI.update).not.toHaveBeenCalled()
  }, 20000)

  it('CenterCheck accepts a newer same-day inspection and stamps Last_Check_At', async () => {
    mockState.liveCylinder = {
      ...baseCylinder(),
      Last_Check_Date: todayStr(),
      Last_Check_At: '2020-01-01T00:00:00.000Z',
    }

    render(<CenterCheck />)
    fireEvent.click(await screen.findByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))
    fireEvent.change(await screen.findByPlaceholderText('เช่น MC-01, M05'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /บันทึกใบบันทึกเช็คศูนย์/ }))

    await waitFor(() => {
      expect(CylinderAPI.update).toHaveBeenCalledWith('cyl-1', expect.objectContaining({
        Last_Check_Date: todayStr(),
        Last_Check_At: expect.any(String),
      }))
    })
    expect(CenterCheckAPI.create).toHaveBeenCalledWith(expect.objectContaining({
      created_at: expect.any(String),
    }))
  }, 20000)

  it('A-02 regression: CenterCheck falls back to snapshot cylinder when live read is a transport 404', async () => {
    CylinderAPI.get.mockRejectedValueOnce(Object.assign(new Error('404 Not Found'), { status: 404 }))

    render(<CenterCheck />)
    fireEvent.click(await screen.findByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))
    fireEvent.change(await screen.findByPlaceholderText('เช่น MC-01, M05'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /บันทึกใบบันทึกเช็คศูนย์/ }))

    await waitFor(() => {
      expect(CylinderAPI.update).toHaveBeenCalledWith('cyl-1', expect.objectContaining({
        Last_Check_Date: todayStr(),
      }))
    })
  }, 20000)

  it('CenterCheck syncs the plan with the exact Machine_KI when two plans share Machine_MC', async () => {
    mockState.pmPlans = [
      { ...basePlan(), id: 'pm-by-mc', Machine_KI: 'SN-OTHER' },
      { ...basePlan(), id: 'pm-by-serial', Machine_KI: 'SN-01' },
    ]

    render(<CenterCheck />)
    fireEvent.click(await screen.findByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))
    fireEvent.change(await screen.findByPlaceholderText('เช่น MC-01, M05'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /บันทึกใบบันทึกเช็คศูนย์/ }))

    await waitFor(() => {
      expect(PMPlanAPI.update).toHaveBeenCalledWith('pm-by-serial', expect.objectContaining({
        Last_PM_Date: todayStr(),
      }))
    })
    expect(PMPlanAPI.update).not.toHaveBeenCalledWith('pm-by-mc', expect.anything())
  }, 20000)

  it('CenterCheck passes { expectedUpdatedAt } to CylinderAPI.updateCas when live cylinder has updated_at (B-01)', async () => {
    mockState.liveCylinder = {
      ...baseCylinder(),
      Last_Check_Date: '2026-01-01',
      updated_at: 'CYL-U1',
    }

    render(<CenterCheck />)
    fireEvent.click(await screen.findByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))
    fireEvent.change(await screen.findByPlaceholderText('เช่น MC-01, M05'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /บันทึกใบบันทึกเช็คศูนย์/ }))

    await waitFor(() => {
      expect(CylinderAPI.updateCas).toHaveBeenCalledWith(
        'cyl-1',
        expect.objectContaining({ Last_Check_Date: todayStr() }),
        { expectedUpdatedAt: 'CYL-U1' }
      )
    })
    expect(CylinderAPI.update).not.toHaveBeenCalled()
  }, 20000)

  it('NeedleCondition passes { expectedUpdatedAt } to CylinderAPI.updateCas when live cylinder has updated_at (B-01)', async () => {
    mockState.liveCylinder = {
      ...baseCylinder(),
      Last_Check_Date: '2026-01-01',
      updated_at: 'CYL-U1',
    }

    render(<NeedleCondition />)
    fireEvent.click(await screen.findByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))
    await screen.findByText(/บันทึกสภาพเข็ม \(Needle Inspection\)/)
    fireEvent.change(screen.getByPlaceholderText('เช่น MC-01'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกข้อมูลล่าสุด/ }))

    await waitFor(() => {
      expect(CylinderAPI.updateCas).toHaveBeenCalledWith(
        'cyl-1',
        expect.objectContaining({ Last_Check_Date: todayStr() }),
        { expectedUpdatedAt: 'CYL-U1' }
      )
    })
    expect(CylinderAPI.update).not.toHaveBeenCalled()
  })

  it('NeedleCondition does not overwrite a cylinder whose live Last_Check_Date is newer', async () => {
    mockState.liveCylinder = { ...baseCylinder(), Last_Check_Date: '2099-01-01' }

    render(<NeedleCondition />)
    fireEvent.click(await screen.findByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))
    await screen.findByText(/บันทึกสภาพเข็ม \(Needle Inspection\)/)
    fireEvent.change(screen.getByPlaceholderText('เช่น MC-01'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกข้อมูลล่าสุด/ }))

    await waitFor(() => expect(CylinderAPI.get).toHaveBeenCalledWith('cyl-1'))
    expect(CylinderAPI.update).not.toHaveBeenCalled()
  })

  it('NeedleCondition refuses an older same-day inspection when the cylinder has a newer Last_Check_At', async () => {
    mockState.liveCylinder = {
      ...baseCylinder(),
      Last_Check_Date: todayStr(),
      Last_Check_At: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    }

    render(<NeedleCondition />)
    fireEvent.click(await screen.findByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))
    await screen.findByText(/บันทึกสภาพเข็ม \(Needle Inspection\)/)
    fireEvent.change(screen.getByPlaceholderText('เช่น MC-01'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกข้อมูลล่าสุด/ }))

    await waitFor(() => expect(CylinderAPI.get).toHaveBeenCalledWith('cyl-1'))
    expect(CylinderAPI.update).not.toHaveBeenCalled()
  })

  it('NeedleCondition accepts a newer same-day inspection and stamps Last_Check_At', async () => {
    mockState.liveCylinder = {
      ...baseCylinder(),
      Last_Check_Date: todayStr(),
      Last_Check_At: '2020-01-01T00:00:00.000Z',
    }

    render(<NeedleCondition />)
    fireEvent.click(await screen.findByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))
    await screen.findByText(/บันทึกสภาพเข็ม \(Needle Inspection\)/)
    fireEvent.change(screen.getByPlaceholderText('เช่น MC-01'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกข้อมูลล่าสุด/ }))

    await waitFor(() => {
      expect(CylinderAPI.update).toHaveBeenCalledWith('cyl-1', expect.objectContaining({
        Last_Check_Date: todayStr(),
        Last_Check_At: expect.any(String),
      }))
    })
  })

  it('A-02 regression: NeedleCondition falls back to snapshot cylinder when live read is a transport 404', async () => {
    CylinderAPI.get.mockRejectedValueOnce(Object.assign(new Error('404 Not Found'), { status: 404 }))

    render(<NeedleCondition />)
    fireEvent.click(await screen.findByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))
    await screen.findByText(/บันทึกสภาพเข็ม \(Needle Inspection\)/)
    fireEvent.change(screen.getByPlaceholderText('เช่น MC-01'), { target: { value: 'MC-01' } })
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึกข้อมูลล่าสุด/ }))

    await waitFor(() => {
      expect(CylinderAPI.update).toHaveBeenCalledWith('cyl-1', expect.objectContaining({
        Last_Check_Date: todayStr(),
      }))
    })
  })
})
