import { describe, expect, it } from 'vitest'
import { SHEET_EXPORTS } from './sheetExportConfigs'

const purchaseOrders = SHEET_EXPORTS.find((config) => config.key === 'purchaseorders')
const stockTransactions = SHEET_EXPORTS.find((config) => config.key === 'stocktransactions')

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

  it('strips stock MC and Date meta lines from the exported note', () => {
    const note = ['เบิกใช้งาน', 'MC: DA-301M', 'Machine_MC: DA-301M', 'Date: 2026-12-10'].join('\n')

    expect(stockTransactions.valueGetters.Note({ Note: note })).toBe('เบิกใช้งาน')
  })
})
