import { describe, expect, it } from 'vitest'
import { SHEET_EXPORTS } from './sheetExportConfigs'
import { appendPOMetaToNote } from '../features/purchasing/purchaseOrderUtils.jsx'

const purchaseOrders = SHEET_EXPORTS.find((config) => config.key === 'purchaseorders')
const stockTransactions = SHEET_EXPORTS.find((config) => config.key === 'stocktransactions')
const machines = SHEET_EXPORTS.find((config) => config.key === 'machines')
const spareParts = SHEET_EXPORTS.find((config) => config.key === 'spareparts')

describe('sheet export hidden metadata', () => {
  it('strips the current PO inventory-applied meta lines from the exported note', () => {
    const note = [
      'ผู้ขายส่งของครบ',
      'InventoryAppliedQty: 4',
      'InventoryAppliedPartCode: SP-001',
      'InventoryAppliedItems: {"SP-001::Store":4}',
      'Category: อะไหล่',
    ].join('\n')

    expect(purchaseOrders.valueGetters.Note({ Note: note })).toBe('ผู้ขายส่งของครบ')
  })

  it('reads PO image/category/part fallbacks from the JSON marker, not just legacy lines', () => {
    const row = {
      Note: appendPOMetaToNote('ผู้ขายส่งของครบ', {
        imageUrl: 'https://img.test/a.jpg',
        category: 'สายพาน',
        partCode: 'SP-001',
        partName: 'Timing Belt 5M',
      }),
    }

    expect(purchaseOrders.valueGetters.ImageUrl(row)).toBe('https://img.test/a.jpg')
    expect(purchaseOrders.valueGetters.Category(row)).toBe('สายพาน')
    expect(purchaseOrders.valueGetters.Part_Code(row)).toBe('SP-001')
    expect(purchaseOrders.valueGetters.Part_Name_EN(row)).toBe('Timing Belt 5M')
    expect(purchaseOrders.valueGetters.Note(row)).toBe('ผู้ขายส่งของครบ')
  })

  it('exports Qty_Change with a consistent sign for both atomic and legacy ISSUE rows', () => {
    const getter = stockTransactions.valueGetters.Qty_Change

    // atomic ledger rows store ISSUE as a negative number
    expect(getter({ TXN_Type: 'ISSUE', Qty_Change: -5, Qty_Before: 10 })).toBe(-5)
    // legacy / month-end audit rows stored the same issue as a positive number
    expect(getter({ TXN_Type: 'ISSUE', Qty_Change: 5, Qty_Before: 10 })).toBe(-5)
    // receipts stay positive and adjustments keep their own sign
    expect(getter({ TXN_Type: 'RECEIVE', Qty_Change: 5 })).toBe(5)
    expect(getter({ TXN_Type: 'ADJUST', Qty_Change: -3 })).toBe(-3)
    expect(getter({ TXN_Type: 'ADJUST', Qty_Change: 3 })).toBe(3)
  })

  it('strips stock MC and Date meta lines from the exported note', () => {
    const note = ['เบิกใช้งาน', 'MC: DA-301M', 'Machine_MC: DA-301M', 'Date: 2026-12-10'].join('\n')

    expect(stockTransactions.valueGetters.Note({ Note: note })).toBe('เบิกใช้งาน')
  })

  it('A-21 regression: exports Tape5 from Tape5: meta and strips it from machine Remark', () => {
    const row = {
      Remark: 'บันทึกเครื่อง\nImageUrl: https://img.test/m.jpg\nTape5: 12200',
    }

    expect(machines.valueGetters.Tape5_No(row)).toBe('12200')
    expect(machines.valueGetters.ImageUrl(row)).toBe('https://img.test/m.jpg')
    expect(machines.valueGetters.Remark(row)).toBe('บันทึกเครื่อง')
  })

  it('A-21 regression: strips spare-part ImageFingerprint and ImageEmbedding meta from Remark', () => {
    const remark = [
      'ของแท้',
      'ImageUrl: https://img.test/p.jpg',
      'ImageFingerprint: fp-123',
      'ImageEmbedding: [0.1,0.2,0.3]',
    ].join('\n')

    expect(spareParts.valueGetters.ImageUrl({ Remark: remark })).toBe('https://img.test/p.jpg')
    expect(spareParts.valueGetters.Remark({ Remark: remark })).toBe('ของแท้')
  })

  it('A-21 regression: strips PO_RECEIVE idempotency key from exported stock note', () => {
    const note = 'เบิกใช้งาน\nPO_RECEIVE:po-1:SP-001::Store:0:4'

    expect(stockTransactions.valueGetters.Note({ Note: note })).toBe('เบิกใช้งาน')
  })
})
