import { describe, it, expect } from 'vitest'
import {
  appendPOMetaToNote,
  buildPOReceiveLineEntries,
  buildPOReceiveSelectionPlan,
} from './purchaseOrderUtils.jsx'

// Regression: two PO lines with the same Part_Code + Location_Store share one
// applied-quantity key. Quick receive must still allow selecting one line at a
// time without changing the aggregate `Part_Code::Location_Store` metadata.

const DUPLICATE_PO = {
  id: 'po-dup',
  PO_Number: 'PO-DUP',
  Status: 'ORDERED',
  Location_Store: 'Store',
  Items: JSON.stringify([
    { id: 'line-1', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 5, UnitPrice: 10 },
    { id: 'line-2', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 5, UnitPrice: 10 },
  ]),
}

function withAppliedQty(po, appliedItems) {
  return {
    ...po,
    Note: appendPOMetaToNote('', { appliedItems: JSON.stringify(appliedItems) }),
  }
}

describe('buildPOReceiveLineEntries', () => {
  it('allocates the aggregate applied qty across duplicate lines in order', () => {
    const po = withAppliedQty(DUPLICATE_PO, { 'SP-001::Store': 5 })

    const entries = buildPOReceiveLineEntries(po)

    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({
      selectionKey: 'line-1',
      applyKey: 'SP-001::Store',
      code: 'SP-001',
      qty: 5,
      allocatedQty: 5,
      remainingQty: 0,
      fullyApplied: true,
    })
    expect(entries[1]).toMatchObject({
      selectionKey: 'line-2',
      applyKey: 'SP-001::Store',
      code: 'SP-001',
      qty: 5,
      allocatedQty: 0,
      remainingQty: 5,
      fullyApplied: false,
    })
    // `appliedQty` is the key-level aggregate, identical for both rows.
    expect(entries[0].appliedQty).toBe(5)
    expect(entries[1].appliedQty).toBe(5)
  })
})

describe('buildPOReceiveSelectionPlan', () => {
  it('targets only the selected duplicate line', () => {
    const plan = buildPOReceiveSelectionPlan({
      po: DUPLICATE_PO,
      selectedLineIds: ['line-1'],
    })

    expect(plan.targets).toEqual([
      {
        applyKey: 'SP-001::Store',
        item: expect.objectContaining({ id: 'line-1' }),
        code: 'SP-001',
        prevKey: 'SP-001::Store',
        prevQty: 0,
        targetQty: 5,
      },
    ])
    expect(plan.isAllReceived).toBe(false)
    expect(plan.selectedCount).toBe(1)
    expect(plan.selectableCount).toBe(2)
  })

  it('marks the PO received when the last outstanding duplicate line is selected', () => {
    const po = withAppliedQty(DUPLICATE_PO, { 'SP-001::Store': 5 })

    const plan = buildPOReceiveSelectionPlan({
      po,
      selectedLineIds: ['line-2'],
    })

    expect(plan.targets).toEqual([
      {
        applyKey: 'SP-001::Store',
        item: expect.objectContaining({ id: 'line-2' }),
        code: 'SP-001',
        prevKey: 'SP-001::Store',
        prevQty: 5,
        targetQty: 10,
      },
    ])
    expect(plan.isAllReceived).toBe(true)
  })

  it('keeps stable selection keys for a legacy PO without item ids', () => {
    const legacyPo = {
      id: 'po-legacy',
      PO_Number: 'PO-LEGACY',
      Status: 'ORDERED',
      Location_Store: 'Store',
      Items: [
        { Part_Code: 'SP-001', Location_Store: 'Store', Qty: 5 },
        { Part_Code: 'SP-001', Location_Store: 'Store', Qty: 5 },
      ],
    }

    const entries = buildPOReceiveLineEntries(legacyPo)
    const selectionKeys = entries.map((entry) => entry.selectionKey)

    expect(selectionKeys).toEqual(['item-0', 'item-1'])
    expect(new Set(selectionKeys).size).toBe(2)
    expect(selectionKeys).not.toContain('SP-001::Store')
  })

  it('offers only the remaining qty after a line qty increase', () => {
    const po = withAppliedQty(
      {
        id: 'po-increased',
        PO_Number: 'PO-INCREASED',
        Status: 'ORDERED',
        Location_Store: 'Store',
        Items: JSON.stringify([
          { id: 'line-1', Part_Code: 'SP-001', Location_Store: 'Store', Qty: 8, UnitPrice: 10 },
        ]),
      },
      { 'SP-001::Store': 5 }
    )

    const entries = buildPOReceiveLineEntries(po)
    expect(entries[0].remainingQty).toBe(3)

    const plan = buildPOReceiveSelectionPlan({ po, selectedLineIds: ['line-1'] })
    expect(plan.targets).toHaveLength(1)
    expect(plan.targets[0].targetQty).toBe(8)
  })
})
