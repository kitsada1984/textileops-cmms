import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildStockPayload } from '../stock/stockMovementHelpers'
import { normalizeNeedleLog, AppConfigAPI, WorkOrderAPI, SparePartAPI } from '../../api/entities'
import {
  isQrSpareLedgerAction,
  matchSpareRequestForLedgerLog,
  formatSpareTracksList,
} from '../../utils/needleLedger'
import PMPlanActionButtons from './PMPlanActionButtons'
import CenterCheckActionButtons from './CenterCheckActionButtons'
import PMMonthlyViewControls from '../../components/pm/PMMonthlyViewControls'
import PMMonthlyScheduleView from '../../components/pm/PMMonthlyScheduleView'
import CenterCheck from './CenterCheck'
import NeedleCondition from './NeedleCondition'
import SpareParts from '../spareparts/SpareParts'
import DesignBom from '../designbom/DesignBom'
import { uploadMedia } from '../../modules/media'

const {
  mockPerms,
  mockToast,
  mockSaveFn,
  mockEntityState,
} = vi.hoisted(() => ({
  mockPerms: { canAdd: true, canEdit: true, canDelete: true },
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  mockSaveFn: vi.fn().mockResolvedValue({ id: 'saved-1' }),
  mockEntityState: {
    machines: [],
    cylinders: [],
    centerChecks: [],
    spareParts: [],
    designBoms: [{ id: 'db-1', MC: 'MC-01', Design: 'D-01' }],
  },
}))

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, useNavigate: () => vi.fn() }
})

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'viewer', full_name: 'Viewer User' }, refreshUser: vi.fn() }),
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

vi.mock('../../utils/googleSheetsSync', () => ({
  syncRowsToGoogleSheet: vi.fn().mockResolvedValue({ sheetName: 'Sheet1', rowCount: 1 }),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => {
    const name = api?.__kind || ''
    let data = []
    if (name === 'centercheck') data = mockEntityState.centerChecks
    else if (name === 'machine') data = mockEntityState.machines
    else if (name === 'cylinder') data = mockEntityState.cylinders
    else if (name === 'sparepart') data = mockEntityState.spareParts
    else if (name === 'designbom') data = mockEntityState.designBoms
    return {
      data,
      loading: false,
      load: vi.fn(),
      save: mockSaveFn,
      remove: vi.fn(),
    }
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    CenterCheckAPI: { ...(orig.CenterCheckAPI || {}), __kind: 'centercheck', getStandards: async () => null },
    MachineAPI: { ...(orig.MachineAPI || {}), __kind: 'machine', list: vi.fn(async () => mockEntityState.machines) },
    CylinderAPI: { ...(orig.CylinderAPI || {}), __kind: 'cylinder', list: vi.fn(async () => mockEntityState.cylinders) },
    SparePartAPI: { ...(orig.SparePartAPI || {}), __kind: 'sparepart' },
    DesignBomAPI: { ...(orig.DesignBomAPI || {}), __kind: 'designbom' },
    TechnicianAPI: { ...(orig.TechnicianAPI || {}), __kind: 'tech', list: vi.fn(async () => []) },
    NeedleConditionAPI: { ...(orig.NeedleConditionAPI || {}), list: vi.fn(async () => []) },
    StockTxnAPI: { ...(orig.StockTxnAPI || {}), create: vi.fn().mockResolvedValue({ id: 'txn-1' }) },
    PMPlanAPI: { ...(orig.PMPlanAPI || {}), __kind: 'pmplan', list: vi.fn(async () => []) },
    WorkOrderAPI: { ...(orig.WorkOrderAPI || {}), list: vi.fn(async () => []) },
    AppConfigAPI: {
      ...(orig.AppConfigAPI || {}),
      list: vi.fn(async () => []),
      create: vi.fn(async () => ({ id: 'cfg-1' })),
      update: vi.fn(async () => ({ id: 'cfg-1' })),
    },
  }
})

describe('Audit Fix Batch 3 Regression Tests (#12-#20, #23)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockPerms.canAdd = true
    mockPerms.canEdit = true
    mockPerms.canDelete = true
    mockEntityState.machines = []
    mockEntityState.cylinders = []
    mockEntityState.centerChecks = []
    mockEntityState.spareParts = []
    mockEntityState.designBoms = [{ id: 'db-1', MC: 'MC-01', Design: 'D-01' }]
    window.print = vi.fn()
  })

  describe('#12 SpareParts FilterSort fallback for empty Location_Store / Category', () => {
    it('filters rows with empty Location_Store/Category under คลังหลัก / ไม่ระบุหมวด via FilterCards', async () => {
      mockEntityState.spareParts = [
        { id: 'sp-1', Part_Code: 'SP-EMPTY', Part_Name_EN: 'Empty Loc Part', Location_Store: '', Category: '', Stock_Qty: 5, Min_Qty: 1 },
        { id: 'sp-2', Part_Code: 'SP-GMK2', Part_Name_EN: 'GMK2 Part', Location_Store: 'GMK2', Category: 'Electrical', Stock_Qty: 5, Min_Qty: 1 },
      ]
      render(<SpareParts />)
      await screen.findAllByText('SP-EMPTY')

      const mainWhButtons = screen.getAllByText('คลังหลัก')
      fireEvent.click(mainWhButtons[0])

      await waitFor(() => {
        expect(screen.getAllByText('SP-EMPTY').length).toBeGreaterThan(0)
        expect(screen.queryByText('SP-GMK2')).not.toBeInTheDocument()
      })
    })
  })

  describe('#13 Numeric payload coercion in buildStockPayload and SpareParts save', () => {
    it('coerces Unit_Price strings and invalid values to numbers in buildStockPayload', () => {
      const valid = buildStockPayload({
        Part_Code: 'SP-1',
        TXN_Type: 'IN',
        Qty_Change: 2,
        Unit_Price: '125.5',
        created_date: '2026-10-01',
      })
      expect(typeof valid.Unit_Price).toBe('number')
      expect(valid.Unit_Price).toBe(125.5)

      const invalid = buildStockPayload({
        Part_Code: 'SP-1',
        TXN_Type: 'IN',
        Qty_Change: 2,
        Unit_Price: 'abc',
        created_date: '2026-10-01',
      })
      expect(invalid.Unit_Price).toBe(0)
    })

    it('coerces Stock_Qty, Min_Qty, and Unit_Price to numbers when saving in SpareParts', async () => {
      mockEntityState.spareParts = [
        { id: 'sp-1', Part_Code: 'SP-1', Part_Name_EN: 'Sensor Test', Stock_Qty: 10, Min_Qty: 2, Unit_Price: 100 },
      ]
      render(<SpareParts />)
      await screen.findAllByText('Sensor Test')

      const editButtons = screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')
      fireEvent.click(editButtons[0])
      await screen.findAllByText(/แก้ไขข้อมูลอะไหล่/)

      const casSpy = vi.spyOn(SparePartAPI, 'updateStockCas').mockResolvedValue({
        data: { ...mockEntityState.spareParts[0], Stock_Qty: 15 },
        previousPart: { ...mockEntityState.spareParts[0] },
        expectedStock: 10,
        nextStock: 15,
        txnApplied: true,
      })
      fireEvent.change(screen.getByLabelText('sp_th_stock'), { target: { value: '15' } })
      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      await waitFor(() => expect(casSpy).toHaveBeenCalled())
      const casArgs = casSpy.mock.calls[0][0]
      expect(typeof casArgs.expectedStock).toBe('number')
      expect(typeof casArgs.nextStock).toBe('number')
      expect(typeof casArgs.part.Unit_Price).toBe('number')
      expect(casArgs.nextStock).toBe(15)
      casSpy.mockRestore()
    })
  })

  describe('#14 PascalCase support in normalizeNeedleLog and needleLedger helpers', () => {
    it('normalizes PascalCase spare needle fields in normalizeNeedleLog', () => {
      const log = normalizeNeedleLog({
        Log_ID: 'LOG-1',
        Request_ID: 'REQ-99',
        Request_No: 'SNR-099',
        Shift: 'A',
        Issuer_Name: 'Somchai',
        Tracks_Requested: '{"dial":{"t1":4},"cylinder":{"t2":2}}',
      })
      expect(log.requestId).toBe('REQ-99')
      expect(log.requestNo).toBe('SNR-099')
      expect(log.shift).toBe('A')
      expect(log.issuerName).toBe('Somchai')
      expect(log.tracksRequested).toEqual({ dial: { t1: 4 }, cylinder: { t2: 2 } })
    })

    it('recognizes PascalCase spare ledger logs and parses JSON string tracks', () => {
      expect(isQrSpareLedgerAction({ Request_No: 'SNR-099' })).toBe(true)
      expect(isQrSpareLedgerAction({ Request_ID: 'REQ-99' })).toBe(true)
      expect(isQrSpareLedgerAction({ Stock_Detail: 'SPARE' })).toBe(true)

      const requests = [{ id: 'REQ-99', request_no: 'SNR-099' }]
      expect(matchSpareRequestForLedgerLog({ Request_ID: 'REQ-99' }, requests)).toEqual(requests[0])
      expect(matchSpareRequestForLedgerLog({ Request_No: 'SNR-099' }, requests)).toEqual(requests[0])

      const tracks = formatSpareTracksList('{"dial":{"t1":4}}')
      expect(tracks).toHaveLength(1)
      expect(tracks[0]).toMatchObject({ key: 'dial_t1', quantity: 4 })
    })
  })

  describe('#15 & #16 RBAC guards on PMPlanActionButtons & CenterCheckActionButtons', () => {
    it('hides sync CenterCheck button when both canAdd and canEdit are false in PMPlanActionButtons', () => {
      const { rerender } = render(
        <PMPlanActionButtons
          cols={[]}
          displayRows={[]}
          totalCount={0}
          syncLatestFromCenterCheck={vi.fn()}
          syncingPM={false}
          getPMCylinderType={() => 'S'}
          canAdd={false}
          canEdit={false}
        />
      )
      expect(screen.queryByRole('button', { name: /ซิงค์วันที่เช็คศูนย์/ })).not.toBeInTheDocument()

      rerender(
        <PMPlanActionButtons
          cols={[]}
          displayRows={[]}
          totalCount={0}
          syncLatestFromCenterCheck={vi.fn()}
          syncingPM={false}
          getPMCylinderType={() => 'S'}
          canAdd={false}
          canEdit={true}
        />
      )
      expect(screen.getByRole('button', { name: /ซิงค์วันที่เช็คศูนย์/ })).toBeInTheDocument()
    })

    it('hides ตั้งค่ามาตรฐาน button when both canAdd and canEdit are false in CenterCheckActionButtons', () => {
      const { rerender } = render(
        <CenterCheckActionButtons
          canAdd={false}
          canEdit={false}
          onBackToPMPlan={vi.fn()}
          initNewForm={vi.fn()}
          sheetColumns={[]}
          filteredRecords={[]}
          loadRecords={vi.fn()}
          recordsLoading={false}
          onOpenStandards={vi.fn()}
          onOpenSql={vi.fn()}
        />
      )
      expect(screen.queryByRole('button', { name: /ตั้งค่ามาตรฐาน/ })).not.toBeInTheDocument()

      rerender(
        <CenterCheckActionButtons
          canAdd={false}
          canEdit={true}
          onBackToPMPlan={vi.fn()}
          initNewForm={vi.fn()}
          sheetColumns={[]}
          filteredRecords={[]}
          loadRecords={vi.fn()}
          recordsLoading={false}
          onOpenStandards={vi.fn()}
          onOpenSql={vi.fn()}
        />
      )
      expect(screen.getByRole('button', { name: /ตั้งค่ามาตรฐาน/ })).toBeInTheDocument()
    })
  })

  describe('#17 & #19 CenterCheck Mc location resolution and Machine_Ref in-use cylinder priority', () => {
    it('resolves location using m.Mc and prioritizes cylinder with Machine_Ref starting with in-use', { timeout: 15000 }, async () => {
      mockEntityState.machines = [{ id: 'm1', Mc: 'MC-88', Location: 'GMK4' }]
      mockEntityState.cylinders = [
        { id: 'c1', Serial_NOW: 'CYL-SPARE', NewMC: 'MC-88', Machine_Ref: 'Spare' },
        { id: 'c2', Serial_NOW: 'CYL-INUSE', NewMC: 'MC-88', Machine_Ref: 'In-use-GMK3' },
      ]
      render(<CenterCheck onBackToPMPlan={vi.fn()} />)

      fireEvent.click(screen.getByRole('button', { name: /เช็คศูนย์ Single Jersey/ }))
      const mcInput = await screen.findByPlaceholderText(/MC-01/i)
      fireEvent.change(mcInput, { target: { value: 'MC-88' } })

      await waitFor(() => {
        expect(screen.getByDisplayValue('CYL-INUSE')).toBeInTheDocument()
        expect(screen.getByDisplayValue('GMK4')).toBeInTheDocument()
      })
    })
  })

  describe('#18 NeedleCondition active cylinder prioritization using Machine_Ref', () => {
    it('prioritizes cylinders with Machine_Ref starting with in-use when entering M/C', async () => {
      mockEntityState.cylinders = [
        { id: 'c1', Serial_NOW: 'NC-SPARE', NewMC: 'MC-55', Machine_Ref: 'Spare', Type: 'S' },
        { id: 'c2', Serial_NOW: 'NC-ACTIVE', NewMC: 'MC-55', Machine_Ref: 'In-use-GMK2', Type: 'S' },
      ]
      render(<NeedleCondition />)
      const addBtn = await screen.findByRole('button', { name: /บันทึกผลตรวจ|เพิ่ม/ })
      fireEvent.click(addBtn)

      const mcInput = await screen.findByPlaceholderText(/MC-01|รหัสเครื่อง/i)
      fireEvent.change(mcInput, { target: { value: 'MC-55' } })

      await waitFor(() => {
        expect(screen.getByDisplayValue('NC-ACTIVE')).toBeInTheDocument()
      })
    })
  })

  describe('#20 PMMonthlyViewControls and PMMonthlyScheduleView RBAC write guards', () => {
    it('hides sync PM work orders button when both canAdd and canEdit are false in PMMonthlyViewControls', () => {
      const { rerender } = render(
        <PMMonthlyViewControls
          scheduleDisplayMode="timeline"
          setScheduleDisplayMode={vi.fn()}
          timelineBarFilter="both"
          setTimelineBarFilter={vi.fn()}
          canAdd={false}
          canEdit={false}
          onOpenAddModal={vi.fn()}
          onSyncWorkOrders={vi.fn()}
          syncingWO={false}
        />
      )
      expect(screen.queryByRole('button', { name: /ซิงค์ใบสั่งงาน PM/ })).not.toBeInTheDocument()

      rerender(
        <PMMonthlyViewControls
          scheduleDisplayMode="timeline"
          setScheduleDisplayMode={vi.fn()}
          timelineBarFilter="both"
          setTimelineBarFilter={vi.fn()}
          canAdd={false}
          canEdit={true}
          onOpenAddModal={vi.fn()}
          onSyncWorkOrders={vi.fn()}
          syncingWO={false}
        />
      )
      expect(screen.getByRole('button', { name: /ซิงค์ใบสั่งงาน PM/ })).toBeInTheDocument()
    })

    it('blocks AppConfigAPI writes during sync/auto-heal when both canAdd and canEdit are false', async () => {
      const now = new Date()
      const ymKey = `pm_monthly_schedule_${now.getFullYear()}_${String(now.getMonth() + 1).padStart(2, '0')}`
      const staleSchedule = [
        { id: 's1', mc: 'MC-01', ki: 'OLD-KI', location: 'GMK1', plannedDays: [10], status: 'PLANNED' },
      ]
      AppConfigAPI.list.mockResolvedValue([{ id: 'cfg-1', key: ymKey, value: JSON.stringify(staleSchedule) }])
      WorkOrderAPI.list.mockResolvedValue([
        { id: 'wo-1', job_type: 'PM', machine_mc: 'MC-01', status: 'COMPLETED', start_date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-10` },
      ])

      render(
        <PMMonthlyScheduleView
          machinesList={[{ Mc: 'MC-01', Serial_NOW: 'NEW-KI', Location: 'GMK2', Type: 'S', Machine_Ref: 'In-use-GMK2' }]}
          pmPlansList={[]}
          onBackToPlan={vi.fn()}
          canEdit={false}
          canAdd={false}
          canDelete={false}
        />
      )

      await waitFor(() => {
        expect(AppConfigAPI.list).toHaveBeenCalled()
      })
      // Allow syncWithWorkOrders / auto-heal effects to settle
      await new Promise((r) => setTimeout(r, 80))
      expect(AppConfigAPI.update).not.toHaveBeenCalled()
      expect(AppConfigAPI.create).not.toHaveBeenCalled()
    })
  })

  describe('#23 DesignBom upload spinner reset and stale error suppression on modal close', () => {
    it('resets spinner when modal closes mid-upload and suppresses stale upload error toast', async () => {
      let rejectUpload
      uploadMedia.mockImplementation(
        () => new Promise((_, reject) => { rejectUpload = reject })
      )

      render(<DesignBom />)
      const addBtns = await screen.findAllByText('เพิ่ม Design/BOM')
      fireEvent.click(addBtns[0])

      const fileInputs = document.querySelectorAll('input[type="file"]')
      expect(fileInputs.length).toBeGreaterThan(0)
      const file = new File(['abc'], 'cover.png', { type: 'image/png' })
      fireEvent.change(fileInputs[0], { target: { files: [file] } })

      // Spinner active while upload pending
      await waitFor(() => {
        expect(screen.getAllByText(/กำลังอัปโหลด/i).length).toBeGreaterThan(0)
      })

      // Close modal via Cancel button before promise rejects
      fireEvent.click(screen.getByRole('button', { name: 'cancel' }))

      // Reopen modal immediately — spinner should be reset cleanly
      fireEvent.click(screen.getAllByText('เพิ่ม Design/BOM')[0])
      expect(screen.queryByText(/กำลังอัปโหลด/i)).not.toBeInTheDocument()

      // Reject stale upload — should NOT emit error toast
      rejectUpload(new Error('network fail'))
      await waitFor(() => {
        expect(mockToast.error).not.toHaveBeenCalled()
      })
    })
  })
})
