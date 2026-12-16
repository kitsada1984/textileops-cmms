import { describe, expect, it } from 'vitest'
import {
  MC_NOTE_PREFIX,
  extractMovementMC,
  stripMCMetaFromNote,
  appendMCMetaToNote,
  getMovementMC,
  filterTransactionsByMachine,
  summarizeMachineParts,
  extractDateFromTxnId,
  getStockTxnDate,
  toInputDateValue,
  formatStockTxnDate,
  NO_MC_VALUE,
  SM_TXN_TYPE_OPTIONS,
  buildStockMovementMCOptions,
  matchStockMovementMC,
  matchStockMovementType,
  buildStockMovementPartCodeOptions,
  buildStockMovementPartNameOptions,
  matchStockMovementPartCode,
  matchStockMovementPartName,
  findMatchingSparePart,
} from './stockMovementMC'

describe('stockMovementMC utility', () => {
  describe('extractMovementMC', () => {
    it('extracts MC from Note with MC: prefix', () => {
      const note = 'เปลี่ยนสายพาน\nMC: SB-361M\nCategory: อะไหล่'
      expect(extractMovementMC(note)).toBe('SB-361M')
    })

    it('extracts MC from Note with Machine_MC: prefix', () => {
      const note = 'งานแจ้งซ่อม\nMachine_MC: DB-3411T'
      expect(extractMovementMC(note)).toBe('DB-3411T')
    })

    it('returns empty string when no MC prefix is found', () => {
      expect(extractMovementMC('หมายเหตุทั่วไป')).toBe('')
      expect(extractMovementMC('')).toBe('')
      expect(extractMovementMC(null)).toBe('')
    })
  })

  describe('stripMCMetaFromNote', () => {
    it('removes MC and Machine_MC lines from note', () => {
      const note = 'หมายเหตุสำคัญ\nMC: SB-361M\nข้อสังเกตเพิ่มเติม'
      expect(stripMCMetaFromNote(note)).toBe('หมายเหตุสำคัญ\nข้อสังเกตเพิ่มเติม')
    })

    it('returns empty string if note only contained MC prefix', () => {
      expect(stripMCMetaFromNote('MC: SB-361M')).toBe('')
    })
  })

  describe('appendMCMetaToNote', () => {
    it('appends MC prefix cleanly to note', () => {
      expect(appendMCMetaToNote('หมายเหตุ', 'SB-361M')).toBe('หมายเหตุ\nMC: SB-361M')
    })

    it('replaces old MC metadata without duplicating lines', () => {
      const oldNote = 'หมายเหตุเดิม\nMC: OLD-MC'
      expect(appendMCMetaToNote(oldNote, 'NEW-MC')).toBe('หมายเหตุเดิม\nMC: NEW-MC')
    })

    it('returns clean note if mc is empty', () => {
      expect(appendMCMetaToNote('หมายเหตุเดิม\nMC: OLD-MC', '')).toBe('หมายเหตุเดิม')
    })
  })

  describe('getMovementMC', () => {
    it('prioritizes row.MC column over note metadata', () => {
      const row = { MC: 'MC-01', Note: 'MC: MC-02' }
      expect(getMovementMC(row)).toBe('MC-01')
    })

    it('falls back to row.Machine_MC if row.MC is absent', () => {
      const row = { Machine_MC: 'MC-99', Note: 'ข้อความ' }
      expect(getMovementMC(row)).toBe('MC-99')
    })

    it('falls back to Note metadata if direct columns are absent', () => {
      const row = { Note: 'งานซ่อม\nMC: MC-55' }
      expect(getMovementMC(row)).toBe('MC-55')
    })

    it('returns empty string when no MC is present', () => {
      expect(getMovementMC({})).toBe('')
    })
  })

  describe('filterTransactionsByMachine', () => {
    it('filters transactions matching machine code case-insensitively', () => {
      const list = [
        { MC: 'SB-361M', Part_Code: 'SP-001' },
        { MC: 'sb-361m', Part_Code: 'SP-002' },
        { MC: 'DB-3411T', Part_Code: 'SP-003' },
      ]
      const results = filterTransactionsByMachine(list, 'SB-361m')
      expect(results).toHaveLength(2)
      expect(results[0].Part_Code).toBe('SP-001')
      expect(results[1].Part_Code).toBe('SP-002')
    })

    it('returns empty array if machineCode is empty', () => {
      expect(filterTransactionsByMachine([{ MC: 'SB-361M' }], '')).toEqual([])
    })
  })

  describe('summarizeMachineParts', () => {
    it('calculates total quantities, costs, and breakdown by part', () => {
      const txs = [
        {
          Part_Code: 'SP-001',
          Part_Name_EN: 'หลอดไฟ',
          Qty_Change: 2,
          Unit_Price: 30,
          Unit: 'pcs',
          created_date: '2026-06-01T10:00:00Z',
        },
        {
          Part_Code: 'SP-001',
          Part_Name_EN: 'หลอดไฟ',
          Qty_Change: 3,
          Unit_Price: 30,
          Unit: 'pcs',
          created_date: '2026-06-05T10:00:00Z',
        },
        {
          Part_Code: 'SP-020',
          Part_Name_EN: 'ลูกปืน',
          Qty_Change: 1,
          Unit_Price: 150,
          Unit: 'Pcs',
          created_date: '2026-06-12T10:00:00Z',
        },
      ]

      const summary = summarizeMachineParts(txs)
      expect(summary.totalTransactions).toBe(3)
      expect(summary.totalQty).toBe(6)
      expect(summary.totalCost).toBe(2 * 30 + 3 * 30 + 1 * 150) // 60 + 90 + 150 = 300
      expect(summary.uniquePartsCount).toBe(2)
      expect(summary.partBreakdown).toHaveLength(2)
      expect(summary.partBreakdown[0].partCode).toBe('SP-001')
      expect(summary.partBreakdown[0].totalQty).toBe(5)
      expect(summary.partBreakdown[0].lastDate).toBe('2026-06-05T10:00:00Z')
    })

    it('counts only ISSUE and SCRAP as usage, not RETURN/RECEIVE/ADJUST', () => {
      const txs = [
        { TXN_Type: 'ISSUE', Part_Code: 'SP-001', Qty_Change: 2, Unit_Price: 10 },
        { TXN_Type: 'SCRAP', Part_Code: 'SP-001', Qty_Change: 1, Unit_Price: 10 },
        { TXN_Type: 'RETURN', Part_Code: 'SP-002', Qty_Change: 5, Unit_Price: 10 },
        { TXN_Type: 'RECEIVE', Part_Code: 'SP-003', Qty_Change: 4, Unit_Price: 10 },
        { TXN_Type: 'ADJUST', Part_Code: 'SP-004', Qty_Change: 7, Unit_Price: 10 },
        { TXN_Type: 'ADJUST', Part_Code: 'SP-005', Qty_Change: -3, Unit_Price: 10 },
      ]

      const summary = summarizeMachineParts(txs)
      expect(summary.totalTransactions).toBe(6)
      expect(summary.totalQty).toBe(3)
      expect(summary.totalCost).toBe(30)
      expect(summary.uniquePartsCount).toBe(1)
      expect(summary.partBreakdown).toHaveLength(1)
      expect(summary.partBreakdown[0]).toMatchObject({
        partCode: 'SP-001',
        totalQty: 3,
        totalCost: 30,
        count: 2,
      })
    })
  })

  describe('extractDateFromTxnId', () => {
    it('parses YYYY-MM-DD from standard SM-YYYYMMDD-HHmmss... format', () => {
      expect(extractDateFromTxnId('SM-20260601-112142854')).toBe('2026-06-01')
      expect(extractDateFromTxnId('SM-20260602-085412175')).toBe('2026-06-02')
    })

    it('returns empty string if TXN_ID does not match pattern', () => {
      expect(extractDateFromTxnId('TXN-CUSTOM-001')).toBe('')
      expect(extractDateFromTxnId('')).toBe('')
      expect(extractDateFromTxnId(null)).toBe('')
    })
  })

  describe('getStockTxnDate', () => {
    it('prioritizes created_date if present', () => {
      expect(getStockTxnDate({ created_date: '2026-06-15', TXN_ID: 'SM-20260601-112142854' })).toBe('2026-06-15')
    })

    it('falls back to Date column if created_date is absent', () => {
      expect(getStockTxnDate({ Date: '2026-06-10', TXN_ID: 'SM-20260601-112142854' })).toBe('2026-06-10')
    })

    it('falls back to created_at if created_date and Date are absent', () => {
      expect(getStockTxnDate({ created_at: '2026-06-08T00:00:00Z' })).toBe('2026-06-08T00:00:00Z')
    })

    it('falls back to Date metadata in Note if direct columns are absent', () => {
      expect(getStockTxnDate({ Note: 'หมายเหตุ\nDate: 2026-06-05' })).toBe('2026-06-05')
    })

    it('recovers date from TXN_ID for legacy records with no date fields', () => {
      expect(getStockTxnDate({ TXN_ID: 'SM-20260601-112142854' })).toBe('2026-06-01')
    })

    it('returns empty string when no date source exists', () => {
      expect(getStockTxnDate({})).toBe('')
    })
  })

  describe('toInputDateValue', () => {
    it('formats ISO date string to YYYY-MM-DD for date input', () => {
      expect(toInputDateValue('2026-06-01T11:21:42.854Z')).toBe('2026-06-01')
      expect(toInputDateValue('2026-06-15')).toBe('2026-06-15')
    })

    it('returns empty string on invalid or empty input', () => {
      expect(toInputDateValue('')).toBe('')
      expect(toInputDateValue(null)).toBe('')
      expect(toInputDateValue('not-a-date')).toBe('')
    })
  })

  describe('formatStockTxnDate', () => {
    it('formats YYYY-MM-DD or ISO strings to dd/MM/yyyy', () => {
      expect(formatStockTxnDate('2026-06-01')).toBe('01/06/2026')
      expect(formatStockTxnDate('2026-12-25')).toBe('25/12/2026')
    })

    it('returns dash on empty input', () => {
      expect(formatStockTxnDate('')).toBe('—')
      expect(formatStockTxnDate(null)).toBe('—')
    })
  })

  describe('buildStockMovementMCOptions', () => {
    it('prepends "ไม่ระบุเครื่อง" option to machine list', () => {
      const opts = buildStockMovementMCOptions(['SB-361M', 'DB-3411T'])
      expect(opts[0]).toEqual({ value: NO_MC_VALUE, label: 'ไม่ระบุเครื่อง' })
      expect(opts[1]).toEqual({ value: 'SB-361M', label: 'SB-361M' })
      expect(opts[2]).toEqual({ value: 'DB-3411T', label: 'DB-3411T' })
    })

    it('handles object-based options', () => {
      const opts = buildStockMovementMCOptions([
        { value: 'MC-1', label: 'MC-1' },
      ])
      expect(opts[0].value).toBe(NO_MC_VALUE)
      expect(opts[1].value).toBe('MC-1')
    })
  })

  describe('matchStockMovementMC', () => {
    it('returns true when filterValue is empty or undefined', () => {
      expect(matchStockMovementMC({ MC: 'SB-361M' }, '')).toBe(true)
      expect(matchStockMovementMC({ MC: 'SB-361M' }, [])).toBe(true)
      expect(matchStockMovementMC({ MC: 'SB-361M' }, null)).toBe(true)
    })

    it('matches specific machine by array value', () => {
      const row = { MC: 'SB-361M' }
      expect(matchStockMovementMC(row, ['SB-361M'])).toBe(true)
      expect(matchStockMovementMC(row, ['DB-3411T'])).toBe(false)
      expect(matchStockMovementMC(row, ['DB-3411T', 'sb-361m'])).toBe(true)
    })

    it('matches "ไม่ระบุเครื่อง" for rows with no MC', () => {
      const emptyRow = { Note: 'No MC here' }
      const hasMCRow = { Note: 'MC: SB-361M' }
      expect(matchStockMovementMC(emptyRow, [NO_MC_VALUE])).toBe(true)
      expect(matchStockMovementMC(emptyRow, ['ไม่ระบุเครื่อง'])).toBe(true)
      expect(matchStockMovementMC(hasMCRow, [NO_MC_VALUE])).toBe(false)
      expect(matchStockMovementMC(emptyRow, NO_MC_VALUE)).toBe(true)
      expect(matchStockMovementMC(emptyRow, 'ไม่ระบุ')).toBe(true)
    })

    it('matches machine by substring text query', () => {
      const row = { MC: 'SB-361M' }
      expect(matchStockMovementMC(row, '361')).toBe(true)
      expect(matchStockMovementMC(row, 'sb')).toBe(true)
      expect(matchStockMovementMC(row, 'db')).toBe(false)
    })
  })

  describe('matchStockMovementType', () => {
    it('returns true when filterValue is empty', () => {
      expect(matchStockMovementType({ TXN_Type: 'RECEIVE' }, '')).toBe(true)
      expect(matchStockMovementType({ TXN_Type: 'RECEIVE' }, [])).toBe(true)
    })

    it('matches English type by array selection', () => {
      const row = { TXN_Type: 'RECEIVE' }
      expect(matchStockMovementType(row, ['RECEIVE'])).toBe(true)
      expect(matchStockMovementType(row, ['ISSUE'])).toBe(false)
      expect(matchStockMovementType(row, ['ISSUE', 'RECEIVE'])).toBe(true)
    })

    it('matches Thai label by array selection', () => {
      const row = { TXN_Type: 'ISSUE' }
      expect(matchStockMovementType(row, ['เบิกจ่าย'])).toBe(true)
      expect(matchStockMovementType(row, ['รับเข้า'])).toBe(false)
    })

    it('matches text query in English and Thai', () => {
      const row = { TXN_Type: 'ADJUST' }
      expect(matchStockMovementType(row, 'adjust')).toBe(true)
      expect(matchStockMovementType(row, 'ปรับสต๊อก')).toBe(true)
      expect(matchStockMovementType(row, 'ปรับ')).toBe(true)
      expect(matchStockMovementType(row, 'รับเข้า')).toBe(false)
      expect(matchStockMovementType(row, 'issue')).toBe(false)
    })

    it('supports RETURN type with both รับคืน and คืนเข้า labels', () => {
      const returnRow = { TXN_Type: 'RETURN' }
      expect(SM_TXN_TYPE_OPTIONS.some((opt) => opt.value === 'RETURN')).toBe(true)
      expect(matchStockMovementType(returnRow, ['RETURN'])).toBe(true)
      expect(matchStockMovementType(returnRow, ['รับคืน'])).toBe(true)
      expect(matchStockMovementType(returnRow, ['คืนเข้า'])).toBe(true)
      expect(matchStockMovementType(returnRow, 'รับคืน')).toBe(true)
    })
  })

  describe('buildStockMovementPartCodeOptions & buildStockMovementPartNameOptions', () => {
    const parts = [
      { Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Part_Name_TH: 'ลูกปืน 6204' },
      { Part_Code: 'SP-002', Part_Name_EN: 'Timing Belt' },
    ]
    const txns = [
      { Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204' },
      { Part_Code: 'SP-003', Part_Name_EN: 'Needle VO 79.80' },
    ]

    it('combines and deduplicates part codes from parts menu and transactions', () => {
      const opts = buildStockMovementPartCodeOptions(parts, txns)
      expect(opts).toHaveLength(3)
      expect(opts.map((o) => o.value)).toEqual(['SP-001', 'SP-002', 'SP-003'])
      expect(opts[0].label).toContain('SP-001')
      expect(opts[0].label).toContain('Bearing 6204')
    })

    it('combines and deduplicates part names from parts menu and transactions', () => {
      const opts = buildStockMovementPartNameOptions(parts, txns)
      expect(opts).toHaveLength(3)
      expect(opts.map((o) => o.value)).toContain('Bearing 6204')
      expect(opts.map((o) => o.value)).toContain('Timing Belt')
      expect(opts.map((o) => o.value)).toContain('Needle VO 79.80')
    })
  })

  describe('matchStockMovementPartCode', () => {
    const row = { Part_Code: 'SP-001-A' }

    it('matches part code by string query case-insensitively', () => {
      expect(matchStockMovementPartCode(row, 'sp-001')).toBe(true)
      expect(matchStockMovementPartCode(row, 'SP-001-A')).toBe(true)
      expect(matchStockMovementPartCode(row, '001')).toBe(true)
      expect(matchStockMovementPartCode(row, 'SP-002')).toBe(false)
    })

    it('matches part code by array selection', () => {
      expect(matchStockMovementPartCode(row, ['SP-001-A'])).toBe(true)
      expect(matchStockMovementPartCode(row, ['SP-002', 'SP-001'])).toBe(true)
      expect(matchStockMovementPartCode(row, ['SP-002'])).toBe(false)
    })
  })

  describe('matchStockMovementPartName', () => {
    const row = { Part_Name_EN: 'Bearing 6204', Part_Name_TH: 'ลูกปืน 6204' }

    it('matches part name by string query in English or Thai', () => {
      expect(matchStockMovementPartName(row, 'bearing')).toBe(true)
      expect(matchStockMovementPartName(row, 'ลูกปืน')).toBe(true)
      expect(matchStockMovementPartName(row, '6204')).toBe(true)
      expect(matchStockMovementPartName(row, 'timing')).toBe(false)
    })

    it('matches part name by array selection', () => {
      expect(matchStockMovementPartName(row, ['Bearing 6204'])).toBe(true)
      expect(matchStockMovementPartName(row, ['ลูกปืน 6204'])).toBe(true)
      expect(matchStockMovementPartName(row, ['Timing Belt', 'Bearing 6204'])).toBe(true)
      expect(matchStockMovementPartName(row, ['Timing Belt'])).toBe(false)
    })
  })

  describe('findMatchingSparePart', () => {
    const parts = [
      { Part_Code: 'SP-001', Part_Name_EN: 'Bearing 6204', Part_Name_TH: 'ลูกปืน 6204' },
      { Part_Code: 'SP-002', Part_Name_EN: 'Timing Belt', Part_Name_TH: 'สายพาน' },
    ]

    it('finds part by exact code case-insensitively', () => {
      expect(findMatchingSparePart(parts, 'sp-001')?.Part_Code).toBe('SP-001')
      expect(findMatchingSparePart(parts, 'SP-002')?.Part_Name_EN).toBe('Timing Belt')
    })

    it('finds part by name EN or TH', () => {
      expect(findMatchingSparePart(parts, 'Bearing 6204')?.Part_Code).toBe('SP-001')
      expect(findMatchingSparePart(parts, 'สายพาน')?.Part_Code).toBe('SP-002')
    })

    it('finds the correct part matching both code and specific warehouse location', () => {
      const multiWarehouseParts = [
        { id: '1', Part_Code: 'SP-027', Part_Name_EN: 'Sensor Pro', Location_Store: 'Store', Stock_Qty: 1 },
        { id: '2', Part_Code: 'SP-027', Part_Name_EN: 'Sensor Pro', Location_Store: 'GMK', Stock_Qty: 2 },
      ]
      const storePart = findMatchingSparePart(multiWarehouseParts, 'SP-027', 'Store')
      expect(storePart?.id).toBe('1')
      expect(storePart?.Location_Store).toBe('Store')

      const gmkPart = findMatchingSparePart(multiWarehouseParts, 'SP-027', 'GMK')
      expect(gmkPart?.id).toBe('2')
      expect(gmkPart?.Location_Store).toBe('GMK')
    })

    it('returns null for empty or non-matching query', () => {
      expect(findMatchingSparePart(parts, '')).toBeNull()
      expect(findMatchingSparePart(parts, 'UNKNOWN-PART')).toBeNull()
    })

    it('A-28: does not match another warehouse when a specific location is requested', () => {
      const multiWarehouseParts = [
        { id: '1', Part_Code: 'SP-027', Part_Name_EN: 'Sensor Pro', Location_Store: 'Store' },
        { id: '2', Part_Code: 'SP-027', Part_Name_EN: 'Sensor Pro', Location_Store: 'GMK' },
        { id: '3', Part_Code: 'SP-LEGACY', Part_Name_EN: 'Legacy Part', Location_Store: '' },
      ]
      expect(findMatchingSparePart(multiWarehouseParts, 'SP-027', 'GMK3')).toBeNull()
      expect(findMatchingSparePart(multiWarehouseParts, 'SP-LEGACY', 'GMK3')?.id).toBe('3')
    })
  })
})


