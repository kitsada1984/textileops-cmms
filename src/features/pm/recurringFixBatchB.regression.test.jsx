import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import NeedleCondition from './NeedleCondition'
import CenterCheck from './CenterCheck'
import PMPlan from './PMPlan'
import PMMonthlyScheduleView from '../../components/pm/PMMonthlyScheduleView'
import NeedleStock from '../needlestock/NeedleStock'
import { PMPlanAPI, AppConfigAPI, WorkOrderAPI, NeedleConditionAPI } from '../../api/entities'
import { uploadMedia, uploadMediaBatch } from '../../modules/media'
import * as pmHelpers from './pmHelpers.jsx'

const {
  mockPerms,
  mockToast,
  mockSavePMPlan,
  mockRemovePMPlan,
  mockState,
} = vi.hoisted(() => ({
  mockPerms: { canAdd: true, canEdit: true, canDelete: true },
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  mockSavePMPlan: vi.fn().mockResolvedValue({ id: 'pm-saved' }),
  mockRemovePMPlan: vi.fn().mockResolvedValue({ ok: true }),
  mockState: {
    cylinders: [],
    machines: [],
    pmPlans: [],
    centerChecks: [],
    needleLogs: [],
    spareRequests: [],
  },
}))

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, useNavigate: () => vi.fn() }
})

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'custom', full_name: 'Custom User' }, refreshUser: vi.fn() }),
  canAccess: () => true,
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

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => {
    const kind = api?.__kind || ''
    if (kind === 'pmplan') return { data: mockState.pmPlans, loading: false, load: vi.fn(), save: mockSavePMPlan, remove: mockRemovePMPlan }
    if (kind === 'centercheck') return { data: mockState.centerChecks, loading: false, load: vi.fn(), save: vi.fn().mockResolvedValue({ id: 'cc-new' }), remove: vi.fn() }
    if (kind === 'cylinder') return { data: mockState.cylinders, loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }
    if (kind === 'machine') return { data: mockState.machines, loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }
    return { data: [], loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    PMPlanAPI: {
      ...(actual.PMPlanAPI || {}),
      __kind: 'pmplan',
      list: vi.fn(async () => mockState.pmPlans),
      create: vi.fn(async (payload) => ({ id: 'pm-created', ...payload })),
      update: vi.fn(async (id, payload) => ({ id, ...payload })),
      delete: vi.fn(async () => ({ ok: true })),
    },
    CenterCheckAPI: {
      ...(actual.CenterCheckAPI || {}),
      __kind: 'centercheck',
      list: vi.fn(async () => mockState.centerChecks),
      getStandards: async () => null,
    },
    CylinderAPI: {
      ...(actual.CylinderAPI || {}),
      __kind: 'cylinder',
      list: vi.fn(async () => mockState.cylinders),
    },
    MachineAPI: {
      ...(actual.MachineAPI || {}),
      __kind: 'machine',
      list: vi.fn(async () => mockState.machines),
    },
    TechnicianAPI: { ...(actual.TechnicianAPI || {}), list: vi.fn(async () => []) },
    NeedleConditionAPI: {
      ...(actual.NeedleConditionAPI || {}),
      list: vi.fn(async () => []),
      create: vi.fn(async (p) => ({ id: 'nc-created', ...p })),
      update: vi.fn(async (id, p) => ({ id, ...p })),
      delete: vi.fn(async () => ({ ok: true })),
    },
    NeedleSetAPI: { ...(actual.NeedleSetAPI || {}), list: vi.fn(async () => []) },
    NeedleHistoryAPI: { ...(actual.NeedleHistoryAPI || {}), list: vi.fn(async () => mockState.needleLogs) },
    SpareNeedleRequestAPI: { ...(actual.SpareNeedleRequestAPI || {}), list: vi.fn(async () => mockState.spareRequests) },
    AuditLogAPI: { ...(actual.AuditLogAPI || {}), create: vi.fn(async () => ({})) },
    AppConfigAPI: {
      ...(actual.AppConfigAPI || {}),
      list: vi.fn(async () => []),
      create: vi.fn(async () => ({ id: 'cfg-1' })),
      update: vi.fn(async () => ({ id: 'cfg-1' })),
    },
    WorkOrderAPI: {
      ...(actual.WorkOrderAPI || {}),
      list: vi.fn(async () => []),
    },
  }
})

describe('Recurring Bug Fixes Batch B (Items #2, #3, #4, #6-PM, #8-NeedleSearch, #11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockPerms.canAdd = true
    mockPerms.canEdit = true
    mockPerms.canDelete = true
    mockState.cylinders = []
    mockState.machines = []
    mockState.pmPlans = []
    mockState.centerChecks = []
    mockState.needleLogs = []
    mockState.spareRequests = []
    window.confirm = vi.fn(() => true)
    window.print = vi.fn()
  })

  describe('Item #2 NeedleCondition checks Status_Now !== SWAPPED', () => {
    it('deprioritizes cylinders with Status_Now = SWAPPED behind STANDARD cylinders', async () => {
      mockState.cylinders = [
        { id: 'c1', Serial_NOW: '55555', Serial_OLD: '55555', NewMC: 'MC-55', Machine_Ref: '', Status_Now: 'SWAPPED', Type: 'S' },
        { id: 'c2', Serial_NOW: '66936', Serial_OLD: '66936', NewMC: 'MC-55', Machine_Ref: '', Status_Now: 'STANDARD', Type: 'S' },
      ]
      render(<NeedleCondition />)
      fireEvent.click(await screen.findByRole('button', { name: /บันทึกผลตรวจ|เพิ่ม/ }))

      const mcInput = await screen.findByPlaceholderText(/MC-01|รหัสเครื่อง/i)
      fireEvent.change(mcInput, { target: { value: 'MC-55' } })

      await waitFor(() => {
        expect(screen.getByDisplayValue('66936')).toBeInTheDocument()
      })
    })
  })

  describe('Item #3 CenterCheck autoLoc ordering + 90-day new PMPlan fallback', () => {
    it('resolves location from the active In-use cylinder rather than earlier Spare cylinder when entering M/C', { timeout: 15000 }, async () => {
      mockState.cylinders = [
        { id: 'c1', Serial_NOW: 'CYL-SPARE', NewMC: 'MC-88', Machine_Ref: 'Spare', Status_Now: 'SPARE', Location: 'In-store' },
        { id: 'c2', Serial_NOW: 'CYL-INUSE', NewMC: 'MC-88', Machine_Ref: 'In-use-GMK3', Status_Now: 'STANDARD', Location: 'GMK3' },
      ]
      render(<CenterCheck onBackToPMPlan={vi.fn()} />)
      fireEvent.click(screen.getByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))

      const mcInput = await screen.findByPlaceholderText(/MC-01/i)
      fireEvent.change(mcInput, { target: { value: 'MC-88' } })

      await waitFor(() => {
        expect(screen.getByDisplayValue('CYL-INUSE')).toBeInTheDocument()
        expect(screen.getByDisplayValue('GMK3')).toBeInTheDocument()
      })
    })

    it('auto-creates a new PMPlan with 90-day cycle instead of 30 when no matching plan exists', { timeout: 15000 }, async () => {
      mockState.cylinders = [{ id: 'c1', Serial_NOW: 'S-90', Serial_OLD: 'S-90', NewMC: 'MC-90', Machine_Ref: 'In-use-GMK1', Location: 'GMK1', Type: 'S' }]
      mockState.pmPlans = []
      render(<CenterCheck onBackToPMPlan={vi.fn()} />)

      fireEvent.click(screen.getByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))
      fireEvent.change(await screen.findByPlaceholderText(/MC-01/i), { target: { value: 'MC-90' } })
      fireEvent.click(screen.getByRole('button', { name: /บันทึก|save/i }))

      await waitFor(() => {
        expect(PMPlanAPI.create).toHaveBeenCalledTimes(1)
      })
      expect(PMPlanAPI.create.mock.calls[0][0].Frequency_Value).toBe(90)
    })
  })

  describe('Item #4 & #11 PMMonthlyScheduleView canDelete permission & RBAC guards', () => {
    it('B-1: delete-only users without edit cannot delete a scheduled item (backend appconfig update requires edit)', async () => {
      const now = new Date()
      const ymKey = `pm_monthly_schedule_${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
      const items = [
        { id: 'sch-1', mc: 'MC-01', ki: 'K1', location: 'GMK1', type: 'D', plannedStartDate: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-05`, plannedEndDate: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-07`, workingDays: 3, status: 'SCHEDULED' },
      ]
      AppConfigAPI.list.mockResolvedValue([{ id: 'cfg-1', key: ymKey, value: JSON.stringify(items) }])
      WorkOrderAPI.list.mockResolvedValue([])

      render(
        <PMMonthlyScheduleView
          machinesList={[{ Mc: 'MC-01', Serial_OLD: 'K1', Location: 'GMK1', Type: 'D' }]}
          pmPlansList={[]}
          onBackToPlan={vi.fn()}
          canAdd={false}
          canEdit={false}
          canDelete={true}
        />
      )

      await screen.findByText(/จัดทำแผน PM รายเดือน/)
      expect(screen.queryByTitle(/ลบ MC-01 ออกจากแผน|ลบออกจากแผน/)).not.toBeInTheDocument()
      expect(AppConfigAPI.update).not.toHaveBeenCalled()
    })

    it('allows users with canEdit+canDelete to delete a scheduled item and persist to AppConfigAPI', async () => {
      const now = new Date()
      const ymKey = `pm_monthly_schedule_${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
      const items = [
        { id: 'sch-1', mc: 'MC-01', ki: 'K1', location: 'GMK1', type: 'D', plannedStartDate: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-05`, plannedEndDate: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-07`, workingDays: 3, status: 'SCHEDULED' },
      ]
      AppConfigAPI.list.mockResolvedValue([{ id: 'cfg-1', key: ymKey, value: JSON.stringify(items) }])
      WorkOrderAPI.list.mockResolvedValue([])

      render(
        <PMMonthlyScheduleView
          machinesList={[{ Mc: 'MC-01', Serial_OLD: 'K1', Location: 'GMK1', Type: 'D' }]}
          pmPlansList={[]}
          onBackToPlan={vi.fn()}
          canAdd={false}
          canEdit={true}
          canDelete={true}
        />
      )

      const delBtn = await screen.findByTitle(/ลบ MC-01 ออกจากแผน|ลบออกจากแผน/)
      fireEvent.click(delBtn)

      await waitFor(() => {
        expect(AppConfigAPI.update).toHaveBeenCalledWith('cfg-1', { value: '[]' })
      })
    })
  })

  describe('Item #6-PM PMPlan try/finally lock safety & uploadGenRef', () => {
    it('unlocks Save button on null rejection and drops stale upload on modal close/reopen', async () => {
      localStorage.setItem('textileops_tbl_cylinders', JSON.stringify([
        { id: 'c1', Serial_NOW: 'S-1', Serial_OLD: 'OLD-1', NewMC: 'MC-01', Location: 'GMK1', Type: 'S', Machine_Ref: 'In-use-GMK1' },
      ]))
      mockState.pmPlans = [
        { id: 'p1', Machine_MC: 'MC-01', Machine_KI: 'OLD-1', Frequency_Value: 90, Next_PM_Date: '2026-12-30', Status: 'SCHEDULED' },
      ]

      let resolveUpload
      uploadMedia.mockImplementationOnce(() => new Promise((r) => { resolveUpload = r }))

      render(<PMPlan />)
      await screen.findAllByText('MC-01')

      // Open edit modal & upload image
      fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลแผน PM')[0])
      const fileInput = document.querySelector('input[type="file"]')
      fireEvent.change(fileInput, { target: { files: [new File(['a'], 'pm.png', { type: 'image/png' })] } })
      await waitFor(() => expect(uploadMedia).toHaveBeenCalledTimes(1))

      // Close modal mid-upload and reopen — spinner must reset & stale upload must not mutate
      fireEvent.click(screen.getByRole('button', { name: 'cancel' }))
      fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลแผน PM')[0])
      expect(document.querySelector('input[type="file"]')).not.toBeDisabled()
      resolveUpload({ imageUrl: 'https://example.com/stale-pm.png' })
      await waitFor(() => {
        expect(mockToast.success).not.toHaveBeenCalled()
      })

      // Null rejection on submit must reset saving
      mockSavePMPlan.mockRejectedValueOnce(null)
      fireEvent.click(screen.getByRole('button', { name: 'save' }))
      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalled()
      })
      expect(screen.getByRole('button', { name: 'save' })).not.toBeDisabled()
    })
  })

  describe('Item #8 NeedleStock ledger search matches targetMc fallback from matchedReq', () => {
    it('finds QR spare ledger rows by matchedReq.machine_mc when log.targetMachine is blank', async () => {
      mockState.needleLogs = [
        {
          id: 'log-1',
          logId: 'log-1',
          actionType: 'ISSUE_SPARE',
          setId: 'SET-01',
          quantity: 5,
          qtyChange: -5,
          balanceAfter: 10,
          targetMachine: '',
          requestId: 'req-target-1',
          requestNo: 'SNR-TARGET-1',
          stockDetail: 'SPARE',
          remarks: 'Spare issue',
        },
      ]
      mockState.spareRequests = [
        { id: 'req-target-1', request_no: 'SNR-TARGET-1', machine_mc: 'DG-999Z', tracks_requested: { dial: { t1: 5 } }, status: 'PREPARED' },
      ]

      render(<NeedleStock />)
      // Switch to Ledger tab
      const ledgerTab = await screen.findByText('บันทึกสต็อก')
      fireEvent.click(ledgerTab)
      await screen.findByText('SNR-TARGET-1')

      const searchInput = screen.getByPlaceholderText('ค้นหา: เลขใบเบิก QR, รหัสชุด, เครื่อง, ช่าง')
      fireEvent.change(searchInput, { target: { value: 'DG-999Z' } })

      await waitFor(() => {
        expect(screen.getByText('SNR-TARGET-1')).toBeInTheDocument()
      })
    })
  })

  describe('Sub-items #3 & #6 pmHelpers 120-day/MONTHLY cycle resolution & CenterCheck/NeedleCondition uploadGenRef', () => {
    it('supports 120-day standard cycles, resolves MONTHLY/QUARTERLY consistently, and defaults EMPTY to 90 days', () => {
      expect(typeof pmHelpers.resolvePMCycleDays).toBe('function')
      expect(pmHelpers.resolvePMCycleDays({ PM_Type: 'MONTHLY' })).toBe(30)
      expect(pmHelpers.resolvePMCycleDays({ PM_Type: 'QUARTERLY' })).toBe(90)
      expect(pmHelpers.resolvePMCycleDays({ Frequency_Value: 120 })).toBe(120)
      expect(pmHelpers.resolvePMCycleDays({ PM_Type: '120' })).toBe(120)
      expect(pmHelpers.resolvePMCycleDays({})).toBe(90)

      expect(pmHelpers.getPMCycleValue({ Frequency_Value: 120, PM_Type: 'RUNTIME' })).toBe('120')
      expect(pmHelpers.getPMCycleValue({ PM_Type: '120' })).toBe('120')
      expect(pmHelpers.formatPMCycle({ PM_Type: '120' })).toBe('120 วัน')
      expect(pmHelpers.EMPTY.PM_Cycle_Select).toBe('90')
      expect(pmHelpers.EMPTY.Frequency_Value).toBe(90)
    })

    it('uses resolvePMCycleDays when CenterCheck updates a legacy MONTHLY PM plan (+30 days, not +90)', { timeout: 15000 }, async () => {
      mockState.cylinders = [{ id: 'c1', Serial_NOW: 'S-MON', Serial_OLD: 'S-MON', NewMC: 'MC-MON', Machine_Ref: 'In-use-GMK1', Location: 'GMK1', Type: 'S' }]
      mockState.pmPlans = [{ id: 'pm-mon', Machine_MC: 'MC-MON', Machine_KI: 'S-MON', PM_Type: 'MONTHLY', Last_PM_Date: '2026-10-01', Next_PM_Date: '2026-11-01', Status: 'SCHEDULED' }]
      render(<CenterCheck onBackToPMPlan={vi.fn()} />)

      fireEvent.click(screen.getByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))
      fireEvent.change(await screen.findByPlaceholderText(/MC-01/i), { target: { value: 'MC-MON' } })
      fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2026-12-01' } })
      fireEvent.click(screen.getByRole('button', { name: /บันทึก|save/i }))

      await waitFor(() => {
        expect(PMPlanAPI.update).toHaveBeenCalledTimes(1)
      })
      expect(PMPlanAPI.update.mock.calls[0][1].Next_PM_Date).toBe('2026-12-31')
    })

    it('drops stale uploadMediaBatch result and resets upload spinner when switching CenterCheck sub-tab/form', { timeout: 15000 }, async () => {
      let resolveBatch
      uploadMediaBatch.mockImplementationOnce(() => new Promise((r) => { resolveBatch = r }))

      render(<CenterCheck onBackToPMPlan={vi.fn()} />)
      fireEvent.click(screen.getByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))

      const fileInput = document.querySelector('input[type="file"]')
      expect(fileInput).toBeTruthy()
      fireEvent.change(fileInput, { target: { files: [new File(['a'], 'cc.png', { type: 'image/png' })] } })
      await waitFor(() => expect(uploadMediaBatch).toHaveBeenCalledTimes(1))

      // Switch to Double Jersey form mid-upload
      fireEvent.click(screen.getByRole('button', { name: /เช็คศูนย์ Double Jersey/ }))

      // Spinner/input must reset cleanly on form switch, and stale resolve must not toast/mutate
      await waitFor(() => {
        const nextFileInput = document.querySelector('input[type="file"]')
        expect(nextFileInput).not.toBeDisabled()
      })
      resolveBatch([{ imageUrl: 'https://example.com/stale-cc.png' }])
      await new Promise((r) => setTimeout(r, 30))
      expect(mockToast.success).not.toHaveBeenCalledWith('อัปโหลดรูปสำเร็จ', expect.anything())
    })

    it('drops stale uploadMediaBatch result and resets upload spinner when closing/reopening NeedleCondition modal', async () => {
      let resolveBatch
      uploadMediaBatch.mockImplementationOnce(() => new Promise((r) => { resolveBatch = r }))

      render(<NeedleCondition />)
      fireEvent.click(await screen.findByRole('button', { name: /บันทึกผลตรวจ|เพิ่ม/ }))

      const fileInput = document.querySelector('input[type="file"]')
      expect(fileInput).toBeTruthy()
      fireEvent.change(fileInput, { target: { files: [new File(['a'], 'nc.png', { type: 'image/png' })] } })
      await waitFor(() => expect(uploadMediaBatch).toHaveBeenCalledTimes(1))

      // Close modal mid-upload and reopen
      fireEvent.click(screen.getByRole('button', { name: /cancel|ยกเลิก/i }))
      fireEvent.click(await screen.findByRole('button', { name: /บันทึกผลตรวจ|เพิ่ม/ }))

      const freshInput = document.querySelector('input[type="file"]')
      expect(freshInput).not.toBeDisabled()

      resolveBatch([{ imageUrl: 'https://example.com/stale-nc.png' }])
      await new Promise((r) => setTimeout(r, 30))
      expect(mockToast.success).not.toHaveBeenCalledWith('อัปโหลดรูปสำเร็จ', expect.anything())
    })
  })

  describe('NeedleCondition double-submit lock & RBAC handler guards', () => {
    it('prevents duplicate NeedleConditionAPI.create calls on rapid double form submit while saving', async () => {
      let resolveCreate
      NeedleConditionAPI.create.mockImplementationOnce(
        () => new Promise((r) => { resolveCreate = r })
      )

      render(<NeedleCondition />)
      fireEvent.click(await screen.findByRole('button', { name: /บันทึกผลตรวจ|เพิ่ม/ }))

      const serialInput = screen.getByPlaceholderText('เช่น SN-2024-001 หรือเลือกจากลิสต์')
      fireEvent.change(serialInput, { target: { value: 'SN-DOUBLE-01' } })

      const form = serialInput.closest('form')
      expect(form).toBeTruthy()
      fireEvent.submit(form)
      fireEvent.submit(form)

      await waitFor(() => {
        expect(NeedleConditionAPI.create).toHaveBeenCalledTimes(1)
      })
      resolveCreate({ id: 'nc-double-1' })
      await waitFor(() => {
        expect(mockToast.success).toHaveBeenCalled()
      })
    })

    it('blocks handleSubmitForm when canAdd (for new record) or canEdit (for existing record) is false', async () => {
      // 1) New record when canAdd flips false
      mockPerms.canAdd = true
      const { rerender, unmount } = render(<NeedleCondition />)
      fireEvent.click(await screen.findByRole('button', { name: /บันทึกผลตรวจ|เพิ่ม/ }))

      const serialInput = screen.getByPlaceholderText('เช่น SN-2024-001 หรือเลือกจากลิสต์')
      fireEvent.change(serialInput, { target: { value: 'SN-RBAC-ADD' } })

      mockPerms.canAdd = false
      rerender(<NeedleCondition />)

      fireEvent.submit(serialInput.closest('form'))
      await new Promise((r) => setTimeout(r, 20))
      expect(NeedleConditionAPI.create).not.toHaveBeenCalled()
      unmount()

      // 2) Existing record when canEdit flips false
      vi.clearAllMocks()
      mockPerms.canEdit = true
      mockPerms.canDelete = false
      NeedleConditionAPI.list.mockResolvedValueOnce([
        { id: 'nc-1', serial: 'SN-EDIT-1', machine_mc: 'MC-01', doc_date: '2026-12-06', status: 'สึกเล็กน้อย', counter: 10 },
      ])
      const { rerender: rerenderEdit } = render(<NeedleCondition />)
      const editBtn = await screen.findByTitle('แก้ไขข้อมูลสภาพเข็ม')
      expect(screen.queryByTitle('ลบข้อมูลสภาพเข็ม')).toBeNull()
      fireEvent.click(editBtn)

      const editSerialInput = await screen.findByPlaceholderText('เช่น SN-2024-001 หรือเลือกจากลิสต์')
      mockPerms.canEdit = false
      rerenderEdit(<NeedleCondition />)
      expect(screen.queryByTitle('แก้ไขข้อมูลสภาพเข็ม')).toBeNull()

      fireEvent.submit(editSerialInput.closest('form'))
      await new Promise((r) => setTimeout(r, 20))
      expect(NeedleConditionAPI.update).not.toHaveBeenCalled()
    })
  })
})
