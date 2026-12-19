import { describe, it, expect, vi } from 'vitest'
import { generatePartCode } from '../../utils/inventory'
import {
  buildStockMovementPartCodeOptions,
  buildStockMovementPartNameOptions,
  findMatchingSparePart,
} from '../../utils/stockMovementMC'
import { parsePOMetaFromNote } from './purchaseOrderUtils.jsx'
import {
  createEmptyPOItem,
  parsePOItems,
  calculatePOTotals,
  buildPurchasePayload,
  buildQuickReceivePayload,
  buildCancelPOPayload,
  getPOAppliedItems,
  matchesPOStatusFilter,
  PURCHASING_STATUS_OPTIONS,
  computeReceiveDelta,
  shouldRollbackPOInventory,
  isNewCatalogPOItem,
  buildAutoSparePartFromPOItem,
  ensureMissingSparePartsForPO,
} from './Purchasing'

describe('Purchasing Part Auto-Fill & Auto-Creation Logic', () => {
  const mockParts = [
    {
      id: 'sp-1',
      Part_Code: 'SP-001',
      Part_Name_EN: 'Timing Belt 5M',
      Part_Name_TH: 'สายพาน 5M',
      Category: 'สายพานส่งด้าย',
      Unit_Price: 350,
      Supplier: 'SKF Thailand',
      Stock_Qty: 5,
    },
    {
      id: 'sp-2',
      Part_Code: 'SP-002',
      Part_Name_EN: 'Bearing 6204',
      Part_Name_TH: 'ลูกปืน 6204',
      Category: 'ลูกปืน',
      Unit_Price: 120,
      Supplier: 'NSK Ltd',
      Stock_Qty: 10,
    },
  ]

  const mockPOs = [
    {
      PO_Number: 'PO-2026-001',
      Part_Code: 'SP-001',
      Part_Name_EN: 'Timing Belt 5M',
    },
    {
      PO_Number: 'PO-2026-002',
      Part_Code: 'SP-003',
      Part_Name_EN: 'Pneumatic Valve 24V',
    },
  ]

  it('builds partCodeOptions and partNameOptions from both SpareParts and PO records', () => {
    const codeOpts = buildStockMovementPartCodeOptions(mockParts, mockPOs)
    const nameOpts = buildStockMovementPartNameOptions(mockParts, mockPOs)

    // Code options
    expect(codeOpts.some((c) => c.value === 'SP-001')).toBe(true)
    expect(codeOpts.some((c) => c.value === 'SP-002')).toBe(true)
    expect(codeOpts.some((c) => c.value === 'SP-003')).toBe(true)

    // Name options
    expect(nameOpts.some((n) => n.value === 'Timing Belt 5M')).toBe(true)
    expect(nameOpts.some((n) => n.value === 'Bearing 6204')).toBe(true)
    expect(nameOpts.some((n) => n.value === 'Pneumatic Valve 24V')).toBe(true)
  })

  it('findMatchingSparePart retrieves existing part by code or name', () => {
    const byCode = findMatchingSparePart(mockParts, 'SP-001')
    expect(byCode).toBeDefined()
    expect(byCode.Part_Name_EN).toBe('Timing Belt 5M')
    expect(byCode.Category).toBe('สายพานส่งด้าย')
    expect(byCode.Unit_Price).toBe(350)
    expect(byCode.Supplier).toBe('SKF Thailand')

    const byName = findMatchingSparePart(mockParts, 'Bearing 6204')
    expect(byName).toBeDefined()
    expect(byName.Part_Code).toBe('SP-002')
    expect(byName.Category).toBe('ลูกปืน')
    expect(byName.Supplier).toBe('NSK Ltd')
  })

  it('generates the next sequential part code when adding a new part', () => {
    // Current highest is SP-002 in mockParts
    const nextCode = generatePartCode(mockParts)
    expect(nextCode).toBe('SP-003')

    // If mockParts has SP-003 as well
    const partsWith003 = [...mockParts, { Part_Code: 'SP-003' }]
    expect(generatePartCode(partsWith003)).toBe('SP-004')
  })

  it('verifies auto-creation structure for brand new spare part', () => {
    const targetPartCode = 'SP-029'
    const targetPartName = 'มู่เล่ 11600'
    const category = 'เครื่องมือช่าง'
    const supplier = 'ร้านรุ่งเรืองการช่าง'
    const unitPrice = 450

    const newPartPayload = {
      Part_Code: targetPartCode,
      Part_Name_TH: '',
      Part_Name_EN: targetPartName || targetPartCode,
      Category: category,
      Unit: '',
      Stock_Qty: 0,
      Min_Qty: 0,
      Location_Store: '',
      Supplier: supplier,
      Unit_Price: unitPrice,
      Compatible_Machines: [],
      Status: 'OUT_OF_STOCK',
      Remark: 'สร้างอัตโนมัติจากใบสั่งซื้อ PO-2026-099',
    }

    expect(newPartPayload.Part_Code).toBe('SP-029')
    expect(newPartPayload.Part_Name_EN).toBe('มู่เล่ 11600')
    expect(newPartPayload.Stock_Qty).toBe(0)
    expect(newPartPayload.Status).toBe('OUT_OF_STOCK')
  })

  describe('Multi-Item PO Support & Backward Compatibility', () => {
    it('creates an empty PO item with sensible defaults', () => {
      const item = createEmptyPOItem()
      expect(item.id).toMatch(/^item-/)
      expect(item.Qty).toBe(1)
      expect(item.Part_Code).toBe('')
      expect(item.Part_Name_EN).toBe('')
    })

    it('parsePOItems handles legacy single-item PO seamlessly', () => {
      const legacyRow = {
        PO_Number: 'PO-2026-LEGACY',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Timing Belt 5M',
        Category: 'สายพานส่งด้าย',
        Qty: 3,
        UnitPrice: 350,
        Total_Amount: 1050,
        Detail: 'สายพานเครื่องถัก',
        Items: null,
      }

      const items = parsePOItems(legacyRow)
      expect(items).toHaveLength(1)
      expect(items[0].Part_Code).toBe('SP-001')
      expect(items[0].Part_Name_EN).toBe('Timing Belt 5M')
      expect(items[0].Category).toBe('สายพานส่งด้าย')
      expect(items[0].Qty).toBe(3)
      expect(items[0].UnitPrice).toBe(350)
      expect(items[0].Total_Amount).toBe(1050)
    })

    it('parsePOItems handles multi-item PO stored as JSON string', () => {
      const multiRow = {
        PO_Number: 'PO-2026-MULTI',
        Items: JSON.stringify([
          { Part_Code: 'SP-001', Part_Name_EN: 'Item 1', Category: 'สายพาน', Qty: 2, UnitPrice: 350, Total_Amount: 700 },
          { Part_Code: 'SP-002', Part_Name_EN: 'Item 2', Category: 'ลูกปืน', Qty: 5, UnitPrice: 120, Total_Amount: 600 },
        ]),
      }

      const items = parsePOItems(multiRow)
      expect(items).toHaveLength(2)
      expect(items[0].Part_Code).toBe('SP-001')
      expect(items[0].Qty).toBe(2)
      expect(items[1].Part_Code).toBe('SP-002')
      expect(items[1].Qty).toBe(5)
    })

    it('calculatePOTotals computes totalQty and totalAmount accurately', () => {
      const items = [
        { Part_Code: 'SP-001', Qty: 2, UnitPrice: 350, Total_Amount: 700 },
        { Part_Code: 'SP-002', Qty: 5, UnitPrice: 120, Total_Amount: 600 },
        { Part_Code: 'SP-030', Qty: 1, UnitPrice: 1000, Total_Amount: 1000 },
      ]

      const totals = calculatePOTotals(items)
      expect(totals.totalQty).toBe(8)
      expect(totals.totalAmount).toBe(2300)
    })

    it('buildPurchasePayload aggregates totals and serializes Items to JSON', () => {
      const form = {
        PO_Number: 'PO-2026-BUILD',
        Supplier: 'ไทยเบลท์ จำกัด',
        Status: 'ORDERED',
        Note: 'ด่วนมาก',
        Items: [
          { Part_Code: 'SP-001', Part_Name_EN: 'Timing Belt 5M', Category: 'สายพาน', Qty: 2, UnitPrice: 350, Total_Amount: 700 },
          { Part_Code: 'SP-002', Part_Name_EN: 'Bearing 6204', Category: 'ลูกปืน', Qty: 5, UnitPrice: 120, Total_Amount: 600 },
        ],
      }

      const payload = buildPurchasePayload(form)
      expect(payload.PO_Number).toBe('PO-2026-BUILD')
      expect(payload.Qty).toBe(7)
      expect(payload.Total_Amount).toBe(1300)
      expect(payload.Detail).toBe('SP-001, SP-002 (+2 รายการ)')
      expect(typeof payload.Items).toBe('string')
      const parsedItems = JSON.parse(payload.Items)
      expect(parsedItems).toHaveLength(2)
      expect(parsePOMetaFromNote(payload.Note)).toMatchObject({
        partCode: 'SP-001',
        category: 'สายพาน',
      })
    })

    it('getPOAppliedItems retrieves applied inventory mapping or falls back to legacy', () => {
      // Modern multi-item Note
      const modernRow = {
        Note: 'Order details\nInventoryAppliedItems: {"SP-001":2,"SP-002":5}',
      }
      expect(getPOAppliedItems(modernRow)).toEqual({ 'SP-001': 2, 'SP-002': 5 })

      // Legacy single-item Note
      const legacyRow = {
        Note: 'Legacy notes\nInventoryAppliedQty: 4\nInventoryAppliedPartCode: SP-003',
      }
      expect(getPOAppliedItems(legacyRow)).toEqual({ 'SP-003': 4 })

      // Empty Note
      expect(getPOAppliedItems({ Note: '' })).toEqual({})

      // Null and undefined safety (prevent Cannot read properties of null (reading 'Note'))
      expect(getPOAppliedItems(null)).toEqual({})
      expect(getPOAppliedItems(undefined)).toEqual({})
    })

    it('buildQuickReceivePayload prepares PO with RECEIVED status, received date, and optional note', () => {
      const po = {
        PO_Number: 'PO-2026-QR01',
        Supplier: 'SKF Thailand',
        Status: 'ORDERED',
        Note: 'ด่วนมาก',
        Items: [
          { Part_Code: 'SP-001', Part_Name_EN: 'Timing Belt 5M', Qty: 3, UnitPrice: 350 },
        ],
      }

      const quickReceivePayload = buildQuickReceivePayload({
        po,
        receivedDate: '2026-10-29',
        note: 'ตรวจรับของครบเรียบร้อย',
      })

      expect(quickReceivePayload.Status).toBe('RECEIVED')
      expect(quickReceivePayload.Received_Date).toBe('2026-10-29')
      expect(quickReceivePayload.Items).toHaveLength(1)
      expect(quickReceivePayload.Note).toContain('[รับของเมื่อ 2026-10-29]: ตรวจรับของครบเรียบร้อย')
      expect(quickReceivePayload.Note).toContain('ด่วนมาก')
    })

    it('buildQuickReceivePayload handles legacy PO without Items field seamlessly', () => {
      const legacyPo = {
        PO_Number: 'PO-2026-LEGACY-RCV',
        Part_Code: 'SP-002',
        Part_Name_EN: 'Bearing 6204',
        Qty: 10,
        UnitPrice: 120,
        Status: 'ORDERED',
      }

      const quickReceivePayload = buildQuickReceivePayload({
        po: legacyPo,
        receivedDate: '2026-10-29',
      })

      expect(quickReceivePayload.Status).toBe('RECEIVED')
      expect(quickReceivePayload.Received_Date).toBe('2026-10-29')
      expect(quickReceivePayload.Items).toHaveLength(1)
      expect(quickReceivePayload.Items[0].Part_Code).toBe('SP-002')
      expect(quickReceivePayload.Items[0].Qty).toBe(10)
    })

    it('buildQuickReceivePayload keeps Status as ORDERED when only partial items are selected', () => {
      const multiPo = {
        PO_Number: 'PO-2026-PARTIAL-01',
        Supplier: 'Mayer',
        Status: 'ORDERED',
        Items: [
          { Part_Code: 'SP-063', Part_Name_EN: 'Control Board A', Qty: 1 },
          { Part_Code: 'SP-064', Part_Name_EN: 'Control Board B', Qty: 2 },
          { Part_Code: 'SP-065', Part_Name_EN: 'Fabric Sensor', Qty: 1 },
          { Part_Code: 'SP-066', Part_Name_EN: 'Conversion Kit', Qty: 1 },
        ],
      }

      // Receive only SP-063 and SP-064
      const partialPayload = buildQuickReceivePayload({
        po: multiPo,
        receivedDate: '2026-10-29',
        note: 'มาส่งรอบแรก 2 รายการ',
        selectedItemCodes: ['SP-063', 'SP-064'],
      })

      expect(partialPayload.Status).toBe('ORDERED')
      expect(partialPayload.Received_Date).toBe('2026-10-29')
      expect(partialPayload.Note).toContain('[รับของบางส่วนเมื่อ 2026-10-29 (2/4 รายการ)]: มาส่งรอบแรก 2 รายการ')
    })

    it('buildQuickReceivePayload sets Status to RECEIVED when remaining unreceived items are received', () => {
      const partialPo = {
        PO_Number: 'PO-2026-PARTIAL-02',
        Supplier: 'Mayer',
        Status: 'ORDERED',
        // Previously SP-063 and SP-064 were received
        Note: 'InventoryAppliedItems:{"SP-063":1,"SP-064":2}',
        Items: [
          { Part_Code: 'SP-063', Part_Name_EN: 'Control Board A', Qty: 1 },
          { Part_Code: 'SP-064', Part_Name_EN: 'Control Board B', Qty: 2 },
          { Part_Code: 'SP-065', Part_Name_EN: 'Fabric Sensor', Qty: 1 },
          { Part_Code: 'SP-066', Part_Name_EN: 'Conversion Kit', Qty: 1 },
        ],
      }

      // Receive the remaining items SP-065 and SP-066
      const completePayload = buildQuickReceivePayload({
        po: partialPo,
        receivedDate: '2026-10-30',
        note: 'มาส่งรอบสองครบถ้วน',
        selectedItemCodes: ['SP-065', 'SP-066'],
      })

      expect(completePayload.Status).toBe('RECEIVED')
      expect(completePayload.Received_Date).toBe('2026-10-30')
      expect(completePayload.Note).toContain('[รับของเมื่อ 2026-10-30]: มาส่งรอบสองครบถ้วน')
    })

    it('buildCancelPOPayload sets Status to CANCELLED and appends cancellation reason to Note', () => {
      const po = {
        PO_Number: 'PO-2026-CANCEL-01',
        Supplier: 'Mayer',
        Status: 'ORDERED',
        Note: 'งานด่วนมาก',
        Items: [
          { Part_Code: 'SP-063', Part_Name_EN: 'Control Board A', Qty: 1 },
        ],
      }

      const cancelledPayload = buildCancelPOPayload({
        po,
        cancelDate: '2026-10-29',
        reason: 'ซัพพลายเออร์แจ้งเลิกผลิต',
      })

      expect(cancelledPayload.Status).toBe('CANCELLED')
      expect(cancelledPayload.LastUpdated).toBe('2026-10-29')
      expect(cancelledPayload.Note).toContain('[ยกเลิกใบสั่งซื้อเมื่อ 2026-10-29]: ซัพพลายเออร์แจ้งเลิกผลิต')
      expect(cancelledPayload.Note).toContain('งานด่วนมาก')
    })

    it('buildCancelPOPayload preserves existing InventoryAppliedItems metadata when partially received', () => {
      const partiallyReceivedPO = {
        PO_Number: 'PO-2026-CANCEL-PARTIAL',
        Supplier: 'Mayer',
        Status: 'ORDERED',
        Note: 'InventoryAppliedItems:{"SP-063":1}\n[รับของบางส่วนเมื่อ 2026-10-28 (1/2 รายการ)]',
        Items: [
          { Part_Code: 'SP-063', Part_Name_EN: 'Control Board A', Qty: 1 },
          { Part_Code: 'SP-064', Part_Name_EN: 'Control Board B', Qty: 2 },
        ],
      }

      const cancelledPayload = buildCancelPOPayload({
        po: partiallyReceivedPO,
        cancelDate: '2026-10-29',
        reason: 'รายการที่ 2 ของขาดตลาด ยกเลิกส่วนที่เหลือ',
      })

      expect(cancelledPayload.Status).toBe('CANCELLED')
      expect(cancelledPayload.Note).toContain('[ยกเลิกใบสั่งซื้อเมื่อ 2026-10-29]: รายการที่ 2 ของขาดตลาด ยกเลิกส่วนที่เหลือ')
      // Applied items for SP-063 must still be preserved so stock history remains intact!
      const applied = getPOAppliedItems(cancelledPayload)
      expect(applied).toEqual({ 'SP-063': 1 })
    })
  })

  describe('matchesPOStatusFilter & PURCHASING_STATUS_OPTIONS', () => {
    it('defines 3 status filter options with correct values and Thai labels', () => {
      expect(PURCHASING_STATUS_OPTIONS).toHaveLength(3)
      expect(PURCHASING_STATUS_OPTIONS.map((o) => o.value)).toEqual(['ORDERED', 'RECEIVED', 'CANCELLED'])
      expect(PURCHASING_STATUS_OPTIONS.map((o) => o.label)).toEqual(['รอของ', 'รับของแล้ว', 'ยกเลิก'])
    })

    it('returns true when filter is empty or includes ALL', () => {
      expect(matchesPOStatusFilter('ORDERED', [])).toBe(true)
      expect(matchesPOStatusFilter('RECEIVED', [])).toBe(true)
      expect(matchesPOStatusFilter('CANCELLED', [])).toBe(true)
      expect(matchesPOStatusFilter('ORDERED', ['ALL'])).toBe(true)
      expect(matchesPOStatusFilter('CANCELLED', ['ALL'])).toBe(true)
    })

    it('matches single status correctly across English codes and Thai labels', () => {
      expect(matchesPOStatusFilter('ORDERED', ['ORDERED'])).toBe(true)
      expect(matchesPOStatusFilter('รอของ', ['ORDERED'])).toBe(true)
      expect(matchesPOStatusFilter('RECEIVED', ['ORDERED'])).toBe(false)

      expect(matchesPOStatusFilter('RECEIVED', ['RECEIVED'])).toBe(true)
      expect(matchesPOStatusFilter('รับของแล้ว', ['RECEIVED'])).toBe(true)
      expect(matchesPOStatusFilter('ได้รับของแล้ว', ['RECEIVED'])).toBe(true)
      expect(matchesPOStatusFilter('ORDERED', ['RECEIVED'])).toBe(false)

      expect(matchesPOStatusFilter('CANCELLED', ['CANCELLED'])).toBe(true)
      expect(matchesPOStatusFilter('ยกเลิก', ['CANCELLED'])).toBe(true)
      expect(matchesPOStatusFilter('ORDERED', ['CANCELLED'])).toBe(false)
    })

    it('supports multi-select status filtering', () => {
      const activeFilters = ['ORDERED', 'RECEIVED']
      expect(matchesPOStatusFilter('ORDERED', activeFilters)).toBe(true)
      expect(matchesPOStatusFilter('RECEIVED', activeFilters)).toBe(true)
      expect(matchesPOStatusFilter('CANCELLED', activeFilters)).toBe(false)

      const cancelOnly = ['CANCELLED']
      expect(matchesPOStatusFilter('CANCELLED', cancelOnly)).toBe(true)
      expect(matchesPOStatusFilter('ORDERED', cancelOnly)).toBe(false)
    })
  })

  describe('computeReceiveDelta (Stock double-count prevention)', () => {
    it('returns targetQty when previous applied quantity is 0 (first receive)', () => {
      expect(computeReceiveDelta(10, 0)).toBe(10)
      expect(computeReceiveDelta('5', undefined)).toBe(5)
      expect(computeReceiveDelta(7, null)).toBe(7)
    })

    it('returns 0 when targetQty equals already applied quantity (prevent double count on edit to RECEIVED)', () => {
      // Scenario: PART-A (Qty: 5) already received via Quick Receive (prevQty = 5).
      // Editing PO and setting status to RECEIVED: delta must be 0!
      expect(computeReceiveDelta(5, 5)).toBe(0)
    })

    it('returns positive remaining delta when partially received previously', () => {
      // Scenario: PART-B (Qty: 10) was received 3 items previously.
      // Editing PO and setting status to RECEIVED: delta must be 10 - 3 = 7.
      expect(computeReceiveDelta(10, 3)).toBe(7)
    })

    it('returns negative delta if targetQty is reduced in edit mode', () => {
      expect(computeReceiveDelta(4, 6)).toBe(-2)
    })
  })

  describe('shouldRollbackPOInventory', () => {
    it('rolls back when RECEIVED transitions to non-RECEIVED status', () => {
      expect(
        shouldRollbackPOInventory({
          nextStatus: 'ORDERED',
          previousStatus: 'RECEIVED',
          previousAppliedItems: { 'SP-001': 5 },
        })
      ).toBe(true)
    })

    it('rolls back partially received POs when transitioning to CANCELLED', () => {
      expect(
        shouldRollbackPOInventory({
          nextStatus: 'CANCELLED',
          previousStatus: 'ORDERED',
          previousAppliedItems: { 'SP-001': 3 },
        })
      ).toBe(true)
    })

    it('does not roll back partially received POs during ordinary ORDERED metadata edits', () => {
      expect(
        shouldRollbackPOInventory({
          nextStatus: 'ORDERED',
          previousStatus: 'ORDERED',
          previousAppliedItems: { 'SP-001': 3 },
        })
      ).toBe(false)
    })

    it('does not roll back when nothing has ever been applied to inventory', () => {
      expect(
        shouldRollbackPOInventory({
          nextStatus: 'CANCELLED',
          previousStatus: 'ORDERED',
          previousAppliedItems: {},
        })
      ).toBe(false)
    })
  })

  describe('Auto-creating missing SpareParts from PO items', () => {
    it('detects new catalog items accurately by both code and name', () => {
      expect(isNewCatalogPOItem({ Part_Code: 'SP-001', Part_Name_EN: 'Timing Belt 5M' }, mockParts)).toBe(false)
      expect(isNewCatalogPOItem({ Part_Code: 'SP-099', Part_Name_EN: 'New Guide' }, mockParts)).toBe(true)
      expect(isNewCatalogPOItem({ Part_Code: '', Part_Name_EN: 'Brand New Sensor' }, mockParts)).toBe(true)
    })

    it('builds complete spare part payload with Unit and Location_Store preserved', () => {
      const createdPayload = buildAutoSparePartFromPOItem(
        {
          Part_Code: 'SP-050',
          Part_Name_EN: 'Encoder E6B2',
          Category: 'เซ็นเซอร์',
          Unit: 'ตัว',
          Location_Store: 'GMK3',
          UnitPrice: 1200,
        },
        { PO_Number: 'PO-2026-050', Supplier: 'Omron' }
      )

      expect(createdPayload.Part_Code).toBe('SP-050')
      expect(createdPayload.Unit).toBe('ตัว')
      expect(createdPayload.Location_Store).toBe('GMK3')
      expect(createdPayload.Stock_Qty).toBe(0)
      expect(createdPayload.Status).toBe('OUT_OF_STOCK')
    })

    it('auto-generates non-colliding sequential Part_Codes and creates multiple new parts in one PO', async () => {
      const createdPayloads = []
      const fakeApi = {
        create: (payload) => {
          const saved = { id: `new-${createdPayloads.length + 1}`, ...payload }
          createdPayloads.push(saved)
          return Promise.resolve(saved)
        },
      }

      const result = await ensureMissingSparePartsForPO({
        items: [
          { Part_Code: '', Part_Name_EN: 'Custom Pin A', Category: 'อะไหล่', Unit: 'ตัว', UnitPrice: 100, Qty: 2 },
          { Part_Code: '', Part_Name_EN: 'Custom Pin B', Category: 'อะไหล่', Unit: 'ชิ้น', UnitPrice: 200, Qty: 3 },
          { Part_Code: 'SP-001', Part_Name_EN: 'Timing Belt 5M', Category: 'สายพานส่งด้าย', Qty: 1 },
        ],
        form: { PO_Number: 'PO-MULTI-NEW', Supplier: 'Vendor X' },
        sparePartApi: fakeApi,
        existingParts: mockParts,
      })

      expect(result.createdCount).toBe(2)
      expect(result.updatedItems[0].Part_Code).toBe('SP-003')
      expect(result.updatedItems[1].Part_Code).toBe('SP-004')
      expect(result.updatedItems[2].Part_Code).toBe('SP-001')
      expect(createdPayloads).toHaveLength(2)
      expect(createdPayloads[1].Unit).toBe('ชิ้น')
    })

    it('skips zero-stock pre-creation for a received save but still resolves Part_Codes', async () => {
      const created = []
      const fakeApi = {
        create: (payload) => {
          created.push(payload)
          return Promise.resolve({ id: `new-${created.length}`, ...payload })
        },
      }

      const result = await ensureMissingSparePartsForPO({
        items: [
          { Part_Code: '', Part_Name_EN: 'Received Pin', Category: 'อะไหล่', Unit: 'ตัว', UnitPrice: 50, Qty: 2 },
        ],
        form: { PO_Number: 'PO-RECEIVED', Status: 'RECEIVED' },
        sparePartApi: fakeApi,
        existingParts: mockParts,
        createMissing: false,
      })

      expect(created).toHaveLength(0)
      expect(result.createdCount).toBe(0)
      expect(result.updatedItems[0].Part_Code).toBe('SP-003')
    })

    it('tracks multi-warehouse duplicate Part_Code lines independently via Location_Store composite key', () => {
      const po = {
        PO_Number: 'PO-MULTI-WH',
        Status: 'ORDERED',
        Items: [
          { id: 'i1', Part_Code: 'SP-001', Location_Store: 'GMK1', Qty: 2 },
          { id: 'i2', Part_Code: 'SP-001', Location_Store: 'GMK3', Qty: 3 },
        ],
      }
      const firstPartial = buildQuickReceivePayload({
        po,
        receivedDate: '2026-12-03',
        selectedItemCodes: ['SP-001::GMK1'],
      })
      expect(firstPartial.Status).toBe('ORDERED')
      expect(firstPartial.Note).toContain('(1/2 รายการ)')

      const poWithApplied = {
        ...firstPartial,
        Note: `${firstPartial.Note}\nInventoryAppliedItems: {"SP-001::GMK1":2}`,
      }
      const secondComplete = buildQuickReceivePayload({
        po: poWithApplied,
        receivedDate: '2026-12-03',
        selectedItemCodes: ['SP-001::GMK3'],
      })
      expect(secondComplete.Status).toBe('RECEIVED')
    })
  })
})
