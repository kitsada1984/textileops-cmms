import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Purchasing from './Purchasing'
import { buildPurchasePayload } from './purchaseOrderUtils'
import { buildStockPayload } from '../stock/stockMovementHelpers'
import SpareParts from '../spareparts/SpareParts'
import { buildSparePartFilterOptions } from '../spareparts/sparePartHelpers'
import DesignBom from '../designbom/DesignBom'
import { StepComplete } from '../repairflow/repairSteps'
import { normalizeNeedleLog, SparePartAPI, StockTxnAPI, RepairRequestAPI } from '../../api/entities'
import { resolveNeedleLogMeta } from '../../api/needleNormalize'
import {
  resolveSpareLedgerDisplayMeta,
  sumNeedleLedger,
  findVoidEntry,
  buildVoidLedgerEntry,
  matchSpareRequestForLedgerLog,
} from '../../utils/needleLedger'
import { saveTelegramSettings, saveTelegramSettingsDB } from '../../utils/telegram'
import {
  generateMachinePdfProps,
  generateRepairRequestPdfProps,
  generatePMPlanPdfProps,
  generateCenterCheckPdfProps,
  generateNeedleConditionPdfProps,
  generateSparePartPdfProps,
  generatePurchasingPdfProps,
} from '../../modules/document/documentGenerators'
import { uploadMedia } from '../../modules/media'
import { supabase } from '../../supabase'
import { d1 } from '../../api/d1Client'
import { completeRepairRequest } from '../../modules/repair'

const {
  mockToast,
  mockSavePO,
  mockRemovePO,
  mockSaveDesignBom,
  mockSaveSparePart,
  mockState,
} = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  mockSavePO: vi.fn().mockResolvedValue({ id: 'po-saved' }),
  mockRemovePO: vi.fn().mockResolvedValue({ ok: true }),
  mockSaveDesignBom: vi.fn().mockResolvedValue({ id: 'db-saved' }),
  mockSaveSparePart: vi.fn().mockResolvedValue({ id: 'sp-saved' }),
  mockState: {
    orders: [],
    parts: [],
    designBoms: [{ id: 'db-1', MC: 'MC-01', Design: 'D-01' }],
  },
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', full_name: 'Test Admin', name: 'Test Admin' }, refreshUser: vi.fn() }),
  canAccess: () => true,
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
  useFieldOptions: (route, field, fallback) => fallback,
}))

vi.mock('../../modules/media', () => ({
  uploadMedia: vi.fn(),
  uploadMediaBatch: vi.fn(),
  convertHeicDataUrlIfNeeded: vi.fn(async (x) => x),
}))

vi.mock('../../modules/repair', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    completeRepairRequest: vi.fn(async () => ({ data: {} })),
  }
})

vi.mock('../../utils/imageSearch', () => ({
  prewarmSparePartEmbeddings: vi.fn(async () => {}),
  computeImageEmbedding: vi.fn(async () => null),
  setCachedVector: vi.fn(),
  savePersistedVectorCache: vi.fn(),
  parseEmbedding: vi.fn(() => []),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => {
    const kind = api?.__kind || ''
    if (kind === 'po') {
      return { data: mockState.orders, loading: false, load: vi.fn(), save: mockSavePO, remove: mockRemovePO }
    }
    if (kind === 'sparepart') {
      return { data: mockState.parts, loading: false, load: vi.fn().mockResolvedValue(mockState.parts), save: mockSaveSparePart, remove: vi.fn() }
    }
    if (kind === 'designbom') {
      return { data: mockState.designBoms, loading: false, load: vi.fn(), save: mockSaveDesignBom, remove: vi.fn() }
    }
    return { data: [], loading: false, load: vi.fn(), save: vi.fn().mockResolvedValue({}), remove: vi.fn() }
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    PurchaseOrderAPI: {
      ...(actual.PurchaseOrderAPI || {}),
      __kind: 'po',
      get: vi.fn(async (id) => mockState.orders.find((o) => (o.id || o._id) === id) || null),
    },
    SparePartAPI: {
      ...(actual.SparePartAPI || {}),
      __kind: 'sparepart',
      list: vi.fn(async () => mockState.parts),
      get: vi.fn(async (id) => mockState.parts.find((p) => (p.id || p._id) === id) || null),
      update: vi.fn(async (id, payload) => ({ id, ...payload })),
      updateStockCas: vi.fn(async ({ id, expectedStock, nextStock, status, part }) => {
        mockState.parts = mockState.parts.map((p) => ((p.id || p._id) === id ? { ...p, Stock_Qty: nextStock } : p))
        return {
          data: { ...(part || {}), id, Stock_Qty: nextStock, Status: status },
          previousPart: { ...(part || {}), id, Stock_Qty: expectedStock },
          expectedStock,
          nextStock,
        }
      }),
      create: vi.fn(async (payload) => ({ id: 'sp-new', ...payload })),
    },
    StockTxnAPI: {
      ...(actual.StockTxnAPI || {}),
      create: vi.fn(async () => ({ id: 'txn-1' })),
      delete: vi.fn(async () => ({})),
      list: vi.fn(async () => []),
    },
    DesignBomAPI: {
      ...(actual.DesignBomAPI || {}),
      __kind: 'designbom',
    },
    RepairRequestAPI: {
      ...(actual.RepairRequestAPI || {}),
      update: vi.fn(async () => ({})),
    },
    TechnicianAPI: {
      ...(actual.TechnicianAPI || {}),
      list: vi.fn(async () => []),
    },
  }
})

describe('Recurring Bug Fixes Batch A (Items #1, #5, #6, #7, #8, #9, #10)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockState.orders = []
    mockState.parts = []
    mockState.designBoms = [{ id: 'db-1', MC: 'MC-01', Design: 'D-01' }]
    window.print = vi.fn()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('Item #1 Purchasing _appliedItemsMeta overwrite & leak prevention', () => {
    it('respects explicit empty _appliedItemsMeta and omits _appliedItemsMeta from persisted payload', () => {
      const payload = buildPurchasePayload({
        PO_Number: 'PO-100',
        Status: 'ORDERED',
        Items: [{ Part_Code: 'SP-001', Part_Name_EN: 'Bearing', Qty: 5, UnitPrice: 100, Total_Amount: 500 }],
        Note: 'Old note\nInventoryAppliedItems: {"SP-001":5}',
        _appliedItemsMeta: '',
      })
      expect(payload).not.toHaveProperty('_appliedItemsMeta')
      expect(payload.Note).not.toContain('InventoryAppliedItems:')
    })

    it('clears InventoryAppliedItems in Note when editing RECEIVED PO -> ORDERED in Purchasing UI', async () => {
      const poRecord = {
        id: 'po-rec-1',
        PO_Number: 'PO-REC-1',
        Status: 'RECEIVED',
        Location_Store: 'Store',
        Items: JSON.stringify([{ Part_Code: 'SP-001', Part_Name_EN: 'Bearing', Qty: 5, UnitPrice: 100, Total_Amount: 500 }]),
        Note: 'Receiving notes\nInventoryAppliedQty: 5\nInventoryAppliedPartCode: SP-001\nInventoryAppliedItems: {"SP-001":5}',
      }
      mockState.orders = [poRecord]
      mockState.parts = [{ id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing', Location_Store: 'Store', Stock_Qty: 15, Min_Qty: 2 }]

      render(
        <MemoryRouter>
          <Purchasing />
        </MemoryRouter>
      )

      const editBtns = await screen.findAllByTitle('แก้ไขใบสั่งซื้อ')
      fireEvent.click(editBtns[0])
      await screen.findByDisplayValue('PO-REC-1')

      // Change Status from RECEIVED to ORDERED
      const orderedOpt = document.querySelector('select option[value="ORDERED"]')
      const statusSelect = orderedOpt?.closest('select')
      expect(statusSelect).toBeTruthy()
      fireEvent.change(statusSelect, { target: { value: 'ORDERED' } })

      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      await waitFor(() => {
        expect(mockSavePO).toHaveBeenCalledTimes(1)
      })
      const savedPayload = mockSavePO.mock.calls[0][0]
      expect(savedPayload).not.toHaveProperty('_appliedItemsMeta')
      expect(savedPayload.Note).not.toContain('InventoryAppliedItems:')
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(expect.objectContaining({ id: 'sp-1', nextStock: 10 }))
    })
  })

  describe('A-20 failed new RECEIVED PO removes the ORDERED draft', () => {
    it('deletes the intermediate ORDERED draft when the receive save fails', async () => {
      mockState.orders = []
      mockState.parts = [
        { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 1 },
      ]
      mockSavePO
        .mockResolvedValueOnce({ id: 'po-draft-orphan' })
        .mockRejectedValueOnce(new Error('receive save failed'))

      render(
        <MemoryRouter>
          <Purchasing />
        </MemoryRouter>
      )

      fireEvent.click((await screen.findAllByText('สร้างใบสั่งซื้อ'))[0])
      const poInput = await screen.findByDisplayValue(/^PO-/)
      fireEvent.change(poInput, { target: { value: 'PO-REC-NEW' } })
      const statusSelect = Array.from(document.querySelectorAll('select'))
        .find((s) => Array.from(s.options).some((o) => o.value === 'RECEIVED'))
      fireEvent.change(statusSelect, { target: { value: 'RECEIVED' } })
      const codeInput = screen.getByPlaceholderText('เช่น SP-001...')
      fireEvent.change(codeInput, { target: { value: 'SP-001' } })
      const qtyInput = screen.getAllByPlaceholderText('1')[0]
      fireEvent.change(qtyInput, { target: { value: '2' } })
      const priceInput = screen.getAllByPlaceholderText('0.00')[0]
      fireEvent.change(priceInput, { target: { value: '10' } })

      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      await waitFor(() => {
        expect(mockRemovePO).toHaveBeenCalledWith('po-draft-orphan')
      })
      // B-12: the pending receive marker is cleaned before the draft is deleted.
      expect(StockTxnAPI.delete).toHaveBeenCalledWith('txn-1')
      expect(mockToast.error).toHaveBeenCalledWith('เกิดข้อผิดพลาด', 'receive save failed')
    })

    it('B-12: keeps the draft and pending marker when the stock rollback itself fails', async () => {
      mockState.orders = []
      mockState.parts = [
        { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 1 },
      ]
      mockSavePO
        .mockResolvedValueOnce({ id: 'po-draft-rollback' })
        .mockRejectedValueOnce(new Error('receive save failed'))
      SparePartAPI.updateStockCas.mockClear()
      SparePartAPI.updateStockCas
        .mockImplementationOnce(async ({ part }) => ({
          data: { ...(part || {}), Stock_Qty: 12 },
          previousPart: { ...(part || {}), Stock_Qty: 10 },
          expectedStock: 10,
          nextStock: 12,
        }))
        .mockRejectedValueOnce(new Error('rollback stock failed'))

      render(
        <MemoryRouter>
          <Purchasing />
        </MemoryRouter>
      )

      fireEvent.click((await screen.findAllByText('สร้างใบสั่งซื้อ'))[0])
      const poInput = await screen.findByDisplayValue(/^PO-/)
      fireEvent.change(poInput, { target: { value: 'PO-REC-ROLLBACK' } })
      const statusSelect = Array.from(document.querySelectorAll('select'))
        .find((s) => Array.from(s.options).some((o) => o.value === 'RECEIVED'))
      fireEvent.change(statusSelect, { target: { value: 'RECEIVED' } })
      const codeInput = screen.getByPlaceholderText('เช่น SP-001...')
      fireEvent.change(codeInput, { target: { value: 'SP-001' } })
      const qtyInput = screen.getAllByPlaceholderText('1')[0]
      fireEvent.change(qtyInput, { target: { value: '2' } })
      const priceInput = screen.getAllByPlaceholderText('0.00')[0]
      fireEvent.change(priceInput, { target: { value: '10' } })

      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalledWith(
          'เกิดข้อผิดพลาด',
          expect.stringContaining('คืนสต็อกไม่สำเร็จ')
        )
      })
      expect(mockRemovePO).not.toHaveBeenCalled()
      expect(StockTxnAPI.delete).not.toHaveBeenCalled()
    })
  })

  describe('Item #5 telegram.js localStorage.setItem quota/private-mode guard', () => {
    it('does not throw from saveTelegramSettings or saveTelegramSettingsDB when localStorage.setItem throws', async () => {
      const upsertMock = vi.fn().mockResolvedValue({ data: null, error: null })
      const fromMock = vi.fn(() => ({
        upsert: upsertMock,
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      }))
      vi.spyOn(supabase, 'from').mockImplementation(fromMock)
      vi.spyOn(d1, 'from').mockImplementation(fromMock)
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('QuotaExceededError')
      })

      expect(() => saveTelegramSettings({ botToken: 'tok', enabled: true })).not.toThrow()
      await expect(saveTelegramSettingsDB({ botToken: 'tok', enabled: true })).resolves.toBeUndefined()
    })
  })

  describe('Item #6 try/finally async locks and uploadGenRef cross-record safety', () => {
    it('DesignBom.submit resets saving when save rejects with null', async () => {
      mockSaveDesignBom.mockRejectedValueOnce(null)
      render(<DesignBom />)
      const addBtns = await screen.findAllByText('เพิ่ม Design/BOM')
      fireEvent.click(addBtns[0])

      const mcInput = await screen.findByPlaceholderText('เช่น 344244')
      fireEvent.change(mcInput, { target: { value: 'MC-77' } })

      const saveBtn = screen.getByRole('button', { name: 'save' })
      fireEvent.click(saveBtn)

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalled()
      })
      expect(screen.getByRole('button', { name: 'save' })).not.toBeDisabled()
    })

    it('SpareParts.submit resets saving on null rejection and onPickImageFile drops stale upload on record switch', async () => {
      mockState.parts = [
        { id: 'sp-1', Part_Code: 'SP-A', Part_Name_EN: 'Part A', Stock_Qty: 5, Min_Qty: 1, Unit_Price: 10 },
        { id: 'sp-2', Part_Code: 'SP-B', Part_Name_EN: 'Part B', Stock_Qty: 8, Min_Qty: 1, Unit_Price: 20 },
      ]
      let resolveUpload
      uploadMedia.mockImplementationOnce(() => new Promise((r) => { resolveUpload = r }))

      render(
        <MemoryRouter>
          <SpareParts />
        </MemoryRouter>
      )
      await screen.findAllByText('Part A')

      // Open Part A and start upload
      fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')[0])
      await screen.findByDisplayValue('Part A')
      const fileInput = document.querySelector('input[type="file"]')
      fireEvent.change(fileInput, { target: { files: [new File(['img'], 'a.png', { type: 'image/png' })] } })
      await waitFor(() => expect(uploadMedia).toHaveBeenCalledTimes(1))

      // Close Part A modal and open Part B before upload resolves
      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
      fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลอะไหล่')[1])
      await screen.findByDisplayValue('Part B')

      // Part B upload input must NOT stay disabled, and resolving A upload must NOT corrupt Part B's ImageUrl
      expect(document.querySelector('input[type="file"]')).not.toBeDisabled()
      resolveUpload({ imageUrl: 'https://cdn.example.com/part-a.png' })
      await waitFor(() => {
        expect(mockToast.success).not.toHaveBeenCalled()
      })

      // Also verify submit null rejection unlocks Save button
      mockSaveSparePart.mockRejectedValueOnce(null)
      fireEvent.click(screen.getByRole('button', { name: /save/i }))
      await waitFor(() => expect(mockToast.error).toHaveBeenCalled())
      expect(screen.getByRole('button', { name: /save/i })).not.toBeDisabled()
    })

    it('StepComplete.submit resets saving when completeRepairRequest rejects with null', async () => {
      completeRepairRequest.mockRejectedValueOnce(null)
      const onUpdated = vi.fn()
      render(
        <StepComplete
          request={{
            id: 'rr-1',
            request_no: 'RR-001',
            status: 'IN_PROGRESS',
            machine_mc: 'MC-01',
            technician_name: 'Test Admin',
            job_start_time: '2026-12-06T08:00:00Z',
          }}
          onUpdated={onUpdated}
          currentUser={{ role: 'admin', full_name: 'Test Admin', name: 'Test Admin' }}
        />
      )

      const detailsBox = screen.getByPlaceholderText(/ระบุรายละเอียด|วิธีแก้ไข/i)
      fireEvent.change(detailsBox, { target: { value: 'ซ่อมแล้ว' } })

      const submitBtn = screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ })
      fireEvent.click(submitBtn)

      await waitFor(() => {
        expect(completeRepairRequest).toHaveBeenCalled()
      })
      expect(screen.getByRole('button', { name: /ยืนยันบันทึกปิดงานซ่อม/ })).not.toBeDisabled()
    })
  })

  describe('Item #7 documentGenerators.js sibling fixes', () => {
    it('prefers active NewMC/Serial_NOW in RepairRequest & PMPlan and ignores undefined keys', () => {
      const rrPdf = generateRepairRequestPdfProps(
        { id: 'r1', machine_mc: 'MC-01' },
        {
          cylinders: [
            { Serial_NOW: 'SN-OLD', OLDMC: 'MC-01', NewMC: 'MC-99', Location: 'OLD-LOC' },
            { Serial_NOW: 'SN-NEW', OLDMC: 'MC-05', NewMC: 'MC-01', Location: 'ACTIVE-LOC' },
          ],
          machines: [],
        }
      )
      const locField = rrPdf.sections.flatMap((s) => s.fields).find((f) => f.label.includes('Location') || f.label.includes('ตำแหน่ง'))
      expect(locField.value).toBe('ACTIVE-LOC')

      const pmPdf = generatePMPlanPdfProps(
        { id: 'pm1', Machine_MC: 'MC-10' },
        {
          machines: [
            { Mc: 'MC-OTHER', Location: 'WRONG' },
            { Mc: 'MC-10', Serial_OLD: 'S-10', Location: 'RIGHT' },
          ],
        }
      )
      const pmLoc = pmPdf.sections.flatMap((s) => s.fields).find((f) => f.label.includes('Location'))
      expect(pmLoc.value).toBe('RIGHT')
    })

    it('never produces NaN on comma numbers or text across CenterCheck, NeedleCondition, SparePart, and Purchasing PDFs', () => {
      const ccPdf = generateCenterCheckPdfProps({
        id: 'c1',
        mc: 'MC-01',
        counter_latest: '150,000',
        counter_prev: '140,000',
        counter_total: 'bad',
      })
      const ccText = JSON.stringify(ccPdf)
      expect(ccText).not.toContain('NaN')
      expect(ccText).toContain('150,000')

      const ndPdf = generateNeedleConditionPdfProps(
        { id: 'n1', serial: 'S1', counter: '12,000', counter_prev: '10,000' },
        [{ doc_date: '2026-12-01', counter: 'bad' }]
      )
      const ndText = JSON.stringify(ndPdf)
      expect(ndText).not.toContain('NaN')
      expect(ndText).toContain('12,000')

      const spPdf = generateSparePartPdfProps({
        id: 'sp1',
        Part_Code: 'SP-1',
        Stock_Qty: 'bad',
        Min_Qty: '5',
        Unit_Price: '1,200',
      })
      expect(JSON.stringify(spPdf)).not.toContain('NaN')
      expect(spPdf.status).toContain('หมดสต็อก')

      const poPdf = generatePurchasingPdfProps({
        id: 'po1',
        PO_Number: 'PO-1',
        Items: [{ Part_Code: 'SP-1', Qty: '2', UnitPrice: '1,500', Total_Amount: '3,000' }, { Part_Code: 'SP-2', Qty: '1', UnitPrice: '500', Total_Amount: '500' }],
        Total_Amount: '3,500',
      })
      expect(JSON.stringify(poPdf)).not.toContain('NaN')
      expect(JSON.stringify(poPdf)).toContain('3,500')
    })

    it('strips Tape5 from Machine PDF remarks and extracts ImageUrl / strips hidden meta from Purchasing PDF Note', () => {
      const mcPdf = generateMachinePdfProps({
        id: 'm1',
        Mc: 'MC-01',
        Remark: 'เช็คประจำเดือน\nTape5: 120cm\nImageUrl: https://example.com/m.jpg',
      })
      expect(mcPdf.remarks).toBe('เช็คประจำเดือน')
      expect(mcPdf.remarks).not.toContain('Tape5:')

      const poPdf = generatePurchasingPdfProps({
        id: 'po1',
        PO_Number: 'PO-009',
        Note: 'หมายเหตุจัดซื้อ\nImageUrl: https://example.com/po.jpg\nInventoryAppliedItems: {"SP-1":2}',
      })
      expect(poPdf.images).toHaveLength(1)
      expect(poPdf.images[0].url).toBe('https://example.com/po.jpg')
      expect(poPdf.remarks).toBe('หมายเหตุจัดซื้อ')
      expect(poPdf.remarks).not.toContain('InventoryAppliedItems')
    })
  })

  describe('Item #8 entities, needleNormalize, and needleLedger completeness', () => {
    it('preserves numeric 0 for Qty_Change and falls back to matchedReq when Tracks_Requested is empty/null/[]', () => {
      expect(resolveNeedleLogMeta({ Qty_Change: 0 }).qtyChange).toBe(0)

      for (const badTrack of ['', 'null', '[]', 'invalid-json']) {
        const normalized = normalizeNeedleLog({
          Log_ID: 'L1',
          Request_No: 'SNR-1',
          Tracks_Requested: badTrack,
          Quantity: '',
          quantity: 5,
          Balance_After: '',
          balanceAfter: 20,
        })
        expect(normalized.quantity).toBe(5)
        expect(normalized.balanceAfter).toBe(20)

        const meta = resolveSpareLedgerDisplayMeta(normalized, { tracks_requested: { dial: { single: 2 } } })
        expect(meta.tracksSource).toEqual({ dial: { single: 2 } })
      }
    })

    it('supports PascalCase across matchSpareRequestForLedgerLog, sumNeedleLedger, findVoidEntry, and buildVoidLedgerEntry', () => {
      const reqs = [{ id: 'r1', request_no: 'SNR-1', machine_mc: 'MC-10', technician_name: 'Tuk', prepared_at: '2026-12-01T08:00:00Z' }]
      expect(matchSpareRequestForLedgerLog({
        Action_Type: 'ISSUE_SPARE',
        Target_Machine: 'MC-10',
        Technician: 'Tuk',
        Date_Action: '2026-12-01',
      }, reqs)).toEqual(reqs[0])

      const summary = sumNeedleLedger([
        { Action_Type: 'รับเข้า (Stock In)', Qty_Change: 10 },
        { Action_Type: 'เบิกออก (Stock Out)', Qty_Change: -4 },
      ])
      expect(summary).toEqual({ received: 10, issued: 4, scrapped: 0, returned: 0 })

      const voided = findVoidEntry([{ Action_Type: 'ยกเลิกรายการ (Void)', Remarks: 'เหตุผล [อ้างอิง LOG-99]' }], 'LOG-99')
      expect(voided).toBeTruthy()

      const voidEntry = buildVoidLedgerEntry({
        log: { Log_ID: 'LOG-99', Set_ID: 'SET-1', Action_Type: 'รับเข้า (Stock In)', Qty_Change: 3, Stock_Detail: 'PM', Target_Machine: 'MC-1' },
        set: { Quantity: 5, Grade: 'เกรด A', Condition_Detail: 'ปกติ' },
        technician: 'Admin',
        reason: 'คีย์ผิด',
      })
      expect(voidEntry.setId).toBe('SET-1')
      expect(voidEntry.qtyChange).toBe(-3)
      expect(voidEntry.balanceAfter).toBe(2)
      expect(voidEntry.targetMachine).toBe('MC-1')
    })
  })

  describe('Item #9 buildStockPayload numeric coercion across all quantity/price fields', () => {
    it('coerces Qty_Before, Qty_Change, Qty_After, and Unit_Price to finite numbers', () => {
      const payload = buildStockPayload({
        Part_Code: 'SP-1',
        TXN_Type: 'OUT',
        Qty_Before: '10',
        Qty_Change: '-3',
        Qty_After: '7',
        Unit_Price: '250.5',
        created_date: '2026-12-01',
      })
      expect(payload.Qty_Before).toBe(10)
      expect(payload.Qty_Change).toBe(-3)
      expect(payload.Qty_After).toBe(7)
      expect(payload.Unit_Price).toBe(250.5)
    })
  })

  describe('Item #10 SpareParts FilterSort dropdown fallback options', () => {
    it('includes emptyFallback in buildSparePartFilterOptions when matching empty rows exist', () => {
      const opts = buildSparePartFilterOptions(
        [{ Location_Store: '' }, { Location_Store: 'GMK1' }],
        'Location_Store',
        ['GMK1', 'GMK3'],
        { emptyFallback: 'คลังหลัก' }
      )
      expect(opts.some((o) => o.value === 'คลังหลัก')).toBe(true)
    })

    it('shows คลังหลัก in FilterSortPanel Location_Store dropdown when SpareParts has rows with empty Location_Store', async () => {
      mockState.parts = [{ id: 'sp-1', Part_Code: 'SP-EMPTY', Part_Name_EN: 'No Loc Part', Location_Store: '', Category: '' }]
      render(
        <MemoryRouter>
          <SpareParts />
        </MemoryRouter>
      )
      await screen.findAllByText('SP-EMPTY')

      const fsTrigger = await screen.findByText('ตัวกรอง')
      fireEvent.click(fsTrigger)

      await waitFor(() => {
        const optionTexts = [
          ...Array.from(document.querySelectorAll('option')).map((o) => o.value),
          ...Array.from(document.querySelectorAll('[aria-label^="ตัวเลือก "]')).map((b) => b.getAttribute('aria-label').replace('ตัวเลือก ', '')),
        ]
        expect(optionTexts).toContain('คลังหลัก')
        expect(optionTexts).toContain('ไม่ระบุหมวด')
      })
    })
  })

  describe('Atomic Purchasing.del order (stock reversal before remove)', () => {
    it('reverses spare part stock BEFORE remove(id), aborts remove on stock error, and restores stock if remove rejects', async () => {
      const poRecord = {
        id: 'po-del-atomic',
        PO_Number: 'PO-DEL-1',
        Status: 'RECEIVED',
        Location_Store: 'Store',
        Items: JSON.stringify([{ Part_Code: 'SP-001', Part_Name_EN: 'Bearing', Qty: 5, UnitPrice: 100, Total_Amount: 500 }]),
        Note: 'InventoryAppliedQty: 5\nInventoryAppliedPartCode: SP-001\nInventoryAppliedItems: {"SP-001":5}',
      }
      const basePart = { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Bearing', Location_Store: 'Store', Stock_Qty: 15, Min_Qty: 2 }
      window.confirm = vi.fn().mockReturnValue(true)

      // Case A: stock rollback executes BEFORE remove(id)
      mockState.orders = [poRecord]
      mockState.parts = [{ ...basePart }]
      const callOrder = []
      SparePartAPI.updateStockCas.mockImplementationOnce(async ({ id, expectedStock, nextStock, status, part }) => {
        callOrder.push('spareUpdate')
        return {
          data: { ...(part || {}), id, Stock_Qty: nextStock, Status: status },
          previousPart: { ...(part || {}), id, Stock_Qty: expectedStock },
          expectedStock,
          nextStock,
        }
      })
      mockRemovePO.mockImplementationOnce(async () => {
        callOrder.push('removePO')
        return { ok: true }
      })

      const { unmount } = render(
        <MemoryRouter>
          <Purchasing />
        </MemoryRouter>
      )
      fireEvent.click(await screen.findByTitle('ลบใบสั่งซื้อ'))

      await waitFor(() => {
        expect(mockRemovePO).toHaveBeenCalledWith('po-del-atomic')
      })
      expect(callOrder).toEqual(['spareUpdate', 'removePO'])
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(expect.objectContaining({ id: 'sp-1', nextStock: 10 }))
      unmount()

      // Case B: stock rollback fails -> remove(id) must NOT run
      vi.clearAllMocks()
      window.confirm = vi.fn().mockReturnValue(true)
      mockState.orders = [poRecord]
      mockState.parts = [{ ...basePart }]
      SparePartAPI.updateStockCas.mockRejectedValueOnce(new Error('stock update boom'))

      const { unmount: unmountB } = render(
        <MemoryRouter>
          <Purchasing />
        </MemoryRouter>
      )
      fireEvent.click(await screen.findByTitle('ลบใบสั่งซื้อ'))

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalled()
      })
      expect(mockRemovePO).not.toHaveBeenCalled()
      unmountB()

      // Case C: stock rollback succeeds (15 -> 10) then remove(id) rejects -> rollback restores Stock_Qty: 15
      vi.clearAllMocks()
      window.confirm = vi.fn().mockReturnValue(true)
      mockState.orders = [poRecord]
      mockState.parts = [{ ...basePart }]
      SparePartAPI.updateStockCas.mockImplementationOnce(async ({ id, expectedStock, nextStock, status, part }) => {
        mockState.parts = mockState.parts.map((p) => ((p.id || p._id) === id ? { ...p, Stock_Qty: nextStock } : p))
        return {
          data: { ...(part || {}), id, Stock_Qty: nextStock, Status: status },
          previousPart: { ...(part || {}), id, Stock_Qty: expectedStock },
          expectedStock,
          nextStock,
        }
      })
      mockRemovePO.mockRejectedValueOnce(new Error('delete po failed'))

      render(
        <MemoryRouter>
          <Purchasing />
        </MemoryRouter>
      )
      fireEvent.click(await screen.findByTitle('ลบใบสั่งซื้อ'))

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalled()
      })
      // Forward reversal (15 -> 10), then the failed delete rolls it back
      // with the inverse delta against the live row (10 -> 15).
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledTimes(2)
      expect(SparePartAPI.updateStockCas.mock.calls[0][0].nextStock).toBe(10)
      expect(SparePartAPI.updateStockCas.mock.calls[1][0]).toMatchObject({
        id: 'sp-1',
        expectedStock: 10,
        nextStock: 15,
      })
      expect(SparePartAPI.update).not.toHaveBeenCalled()
    })
  })
})
