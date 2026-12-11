import { describe, it, expect } from 'vitest'
import { parsePOItems, calculatePOTotals } from './purchaseOrderUtils.jsx'

describe('PO zero-quantity lines', () => {
  it('keeps an explicit zero quantity through parse and totals', () => {
    const items = parsePOItems([
      { Part_Code: 'SP-001', Qty: 0, UnitPrice: 10 },
      { Part_Code: 'SP-002', Qty: 2, UnitPrice: 10 },
    ])
    expect(items[0].Qty).toBe(0)
    expect(calculatePOTotals(items).totalQty).toBe(2)
    expect(calculatePOTotals(items).totalAmount).toBe(20)
  })

  it('still defaults a genuinely missing or non-numeric quantity to 1', () => {
    const items = parsePOItems([
      { Part_Code: 'SP-003' },
      { Part_Code: 'SP-004', Qty: '' },
      { Part_Code: 'SP-005', Qty: 'abc' },
      { Part_Code: 'SP-006', Qty: '4' },
    ])
    expect(items[0].Qty).toBe(1)
    expect(items[1].Qty).toBe(1)
    expect(items[2].Qty).toBe(1)
    expect(items[3].Qty).toBe(4)
  })

  it('keeps an explicit zero quantity on the legacy single-item row', () => {
    const items = parsePOItems({ PO_Number: 'PO-1', Qty: 0, UnitPrice: 10 })
    expect(items).toHaveLength(1)
    expect(items[0].Qty).toBe(0)
    expect(calculatePOTotals(items).totalQty).toBe(0)
  })
})
