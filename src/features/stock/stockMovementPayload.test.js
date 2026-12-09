import { describe, it, expect } from 'vitest'
import {
  findExistingSparePart,
  buildSparePartPayloadFromMovement,
  resolveStockTxnTargetPart,
  planStockTxnEditReconciliation,
  planStockTxnDeleteReversal,
  isTxnReversalAmbiguous,
  isTxnDeleteBalanceAmbiguous,
} from './stockMovementPayload'
import { buildStockPayload } from './stockMovementHelpers.jsx'
import { getStockTxnDate, toInputDateValue } from '../../utils/stockMovementMC'

// Characterization: lock spare-part matching + payload shaping before
// extracting them out of the movement arrow (no logic change).

const parts = [
  { id: 'a', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 5, Min_Qty: 2 },
  { id: 'b', Part_Code: 'SP-001', Location_Store: 'GMK-1', Stock_Qty: 7, Min_Qty: 2 },
]

describe('stockMovementPayload characterization', () => {
  it('matches warehouse first, then falls back to code-only', () => {
    expect(findExistingSparePart(parts, 'SP-001', 'gmk-1').id).toBe('b')
    expect(findExistingSparePart(parts, 'SP-001', '').id).toBe('a')
    expect(findExistingSparePart(parts, 'SP-001', 'NoWhere').id).toBe('a')
    expect(findExistingSparePart(parts, 'SP-999', '')).toBeUndefined()
  })

  it('builds update payload preserving existing master data', () => {
    const p = buildSparePartPayloadFromMovement(
      parts[0],
      { Part_Name_EN: 'N', Category: 'C', Unit: 'U', Unit_Price: 9, Location_Store: 'Store' },
      8,
      (after) => 'OK'
    )

    expect(p.Stock_Qty).toBe(8)
    expect(p.Status).toBe('OK')
    expect(p.Location_Store).toBe('Store')
  })

  it('builds create payload with auto-remark', () => {
    const p = buildSparePartPayloadFromMovement(
      undefined,
      { Part_Code: 'SP-9', Part_Name_EN: 'N9', Category: '', Unit: '', Unit_Price: 3, Location_Store: 'S' },
      4,
      () => 'OK'
    )

    expect(p.Part_Code).toBe('SP-9')
    expect(p.Stock_Qty).toBe(4)
    expect(p.Remark).toBe('สร้างอัตโนมัติจากเมนูเคลื่อนไหวสต๊อก')
  })

  it('prevents cross-warehouse fallback when strictLocation is enabled', () => {
    expect(findExistingSparePart(parts, 'SP-001', 'NoWhere', { strictLocation: true })).toBeUndefined()
    expect(findExistingSparePart(parts, 'SP-001', '', { strictLocation: true }).id).toBe('a')
    expect(findExistingSparePart(parts, 'SP-001', 'gmk-1', { strictLocation: true }).id).toBe('b')
  })

  it('clones base master metadata when opening a new warehouse copy via movement', () => {
    const baseList = [
      {
        id: 'a',
        Part_Code: 'SP-001',
        Part_Name_TH: 'ตลับลูกปืน',
        Part_Name_EN: 'Bearing 6204',
        Category: 'ลูกปืน',
        Unit: 'ตลับ',
        Unit_Price: 250,
        Min_Qty: 3,
        Supplier: 'SKF',
        Location_Store: 'Store',
        Compatible_Machines: ['DA-301'],
      },
    ]

    const p = buildSparePartPayloadFromMovement(
      undefined,
      { Part_Code: 'SP-001', Location_Store: 'GMK3' },
      5,
      () => 'IN_STOCK',
      { allParts: baseList }
    )

    expect(p.Location_Store).toBe('GMK3')
    expect(p.Part_Name_EN).toBe('Bearing 6204')
    expect(p.Part_Name_TH).toBe('ตลับลูกปืน')
    expect(p.Category).toBe('ลูกปืน')
    expect(p.Unit).toBe('ตลับ')
    expect(p.Unit_Price).toBe(250)
    expect(p.Min_Qty).toBe(3)
    expect(p.Supplier).toBe('SKF')
  })

  it('reconciles same-part edit delta without double counting and blocks negative stock', () => {
    const originalTxn = {
      id: 't1',
      Part_ID: 'a',
      Part_Code: 'SP-001',
      Location_Store: 'Store',
      TXN_Type: 'RECEIVE',
      Qty_Change: 3,
    }
    const statusFn = (qty) => (qty <= 0 ? 'OUT_OF_STOCK' : 'IN_STOCK')

    // Editing qty from +3 to +5 increases stock (5) by net +2 -> 7, while Qty_Before stays 2
    const plan = planStockTxnEditReconciliation({
      originalTxn,
      nextForm: { ...originalTxn, Qty_Change: 5 },
      allParts: parts,
      getStatus: statusFn,
    })
    expect(plan.before).toBe(2)
    expect(plan.after).toBe(7)
    expect(plan.partUpdates).toHaveLength(1)
    expect(plan.partUpdates[0].payload.Stock_Qty).toBe(7)

    // Metadata-only edit (netDelta = 0) leaves SparePart untouched
    const metaOnly = planStockTxnEditReconciliation({
      originalTxn,
      nextForm: { ...originalTxn, Note: 'updated text' },
      allParts: parts,
      getStatus: statusFn,
    })
    expect(metaOnly.partUpdates).toHaveLength(0)

    // Editing to deduct more than current stock throws
    expect(() =>
      planStockTxnEditReconciliation({
        originalTxn,
        nextForm: { ...originalTxn, TXN_Type: 'ISSUE', Qty_Change: 10 },
        allParts: parts,
        getStatus: statusFn,
      })
    ).toThrow(/สต๊อกไม่เพียงพอ/)
  })

  it('reverses old warehouse and applies to new warehouse when Location_Store changes on edit', () => {
    const originalTxn = {
      id: 't1',
      Part_ID: 'a',
      Part_Code: 'SP-001',
      Location_Store: 'Store',
      TXN_Type: 'RECEIVE',
      Qty_Change: 2,
    }
    const statusFn = (qty) => (qty <= 0 ? 'OUT_OF_STOCK' : 'IN_STOCK')

    const plan = planStockTxnEditReconciliation({
      originalTxn,
      nextForm: { ...originalTxn, Location_Store: 'GMK-1', Qty_Change: 2 },
      allParts: parts,
      getStatus: statusFn,
    })

    expect(plan.partUpdates).toHaveLength(2)
    const storeUpd = plan.partUpdates.find((u) => u.id === 'a')
    const gmkUpd = plan.partUpdates.find((u) => u.id === 'b')
    expect(storeUpd.payload.Stock_Qty).toBe(3) // 5 - 2
    expect(gmkUpd.payload.Stock_Qty).toBe(9) // 7 + 2
    expect(resolveStockTxnTargetPart(parts, { Part_ID: 'b', Part_Code: 'SP-001', Location_Store: 'GMK-1' }, { strictLocation: true }).id).toBe('b')
  })

  it('updates created_at in buildStockPayload so edited transaction dates persist when D1 drops created_date/Date', () => {
    const payload = buildStockPayload({
      id: 'tx-1',
      created_at: '2026-12-01T08:00:00.000Z',
      Date: '2026-12-05',
      MC: 'DA-301M',
      Note: 'ทดสอบแก้ันที่',
    })

    expect(payload.created_at).toBeTruthy()
    // Simulate D1 persistence stripping non-schema created_date and Date
    const d1Reloaded = { id: 'tx-1', created_at: payload.created_at, Note: payload.Note }
    expect(toInputDateValue(getStockTxnDate(d1Reloaded))).toBe('2026-12-05')
  })

  describe('part moved warehouse after the ledger row was written', () => {
    const movedParts = [
      { id: 'a', Part_Code: 'SP-001', Location_Store: 'GMK-1', Stock_Qty: 7, Min_Qty: 2 },
    ]
    const statusFn = (qty) => (qty <= 0 ? 'OUT_OF_STOCK' : 'IN_STOCK')
    const originalTxn = {
      id: 't-moved',
      Part_ID: 'a',
      Part_Code: 'SP-001',
      Location_Store: 'Store',
      TXN_Type: 'RECEIVE',
      Qty_Change: 3,
    }

    it('trusts a live Part_ID match regardless of the recorded Location_Store', () => {
      expect(
        resolveStockTxnTargetPart(
          movedParts,
          { Part_ID: 'a', Part_Code: 'SP-001', Location_Store: 'Store' },
          { strictLocation: true }
        ).id
      ).toBe('a')

      // Fallback still happens when no Part_ID match exists.
      expect(
        resolveStockTxnTargetPart(
          movedParts,
          { Part_ID: 'deleted', Part_Code: 'SP-001', Location_Store: 'GMK-1' },
          { strictLocation: true }
        ).id
      ).toBe('a')
    })

    it('edits the moved part instead of creating a duplicate warehouse copy', () => {
      const plan = planStockTxnEditReconciliation({
        originalTxn,
        nextForm: { ...originalTxn, Qty_Change: 5 },
        allParts: movedParts,
        getStatus: statusFn,
      })

      expect(plan.partCreate).toBeNull()
      expect(plan.partUpdates).toHaveLength(1)
      expect(plan.partUpdates[0].id).toBe('a')
      // Live stock is 7; removing the old +3 and applying the new +5 nets +2.
      expect(plan.partUpdates[0].payload.Stock_Qty).toBe(9)
    })

    it('metadata-only edit does not create or update any part', () => {
      const plan = planStockTxnEditReconciliation({
        originalTxn,
        nextForm: { ...originalTxn, Note: 'updated text' },
        allParts: movedParts,
        getStatus: statusFn,
      })

      expect(plan.partCreate).toBeNull()
      expect(plan.partUpdates).toHaveLength(0)
    })

    it('plans delete reversal against the live moved part', () => {
      const plan = planStockTxnDeleteReversal({
        txn: originalTxn,
        allParts: movedParts,
        getStatus: statusFn,
      })

      expect(plan.partId).toBe('a')
      expect(plan.payload.Stock_Qty).toBe(4) // 7 - 3
      expect(plan.after).toBe(4)
    })

    it('refuses to plan delete reversal when no live part matches', () => {
      expect(() =>
        planStockTxnDeleteReversal({
          txn: { ...originalTxn, Part_ID: 'gone' },
          allParts: [],
          getStatus: statusFn,
        })
      ).toThrow(/ไม่สามารถย้อนสต๊อกได้/)
    })

    it('does not throw for zero-delta rows (nothing to reverse)', () => {
      expect(
        planStockTxnDeleteReversal({
          txn: { ...originalTxn, TXN_Type: 'ADJUST', Qty_Change: 0 },
          allParts: [],
          getStatus: statusFn,
        })
      ).toBeNull()
    })
  })
})


describe('isTxnReversalAmbiguous', () => {
  const receive = {
    id: 'tx-receive',
    Part_ID: 'sp-1',
    TXN_Type: 'RECEIVE',
    Qty_Before: 13,
    Qty_After: 18,
    Qty_Change: 5,
  }

  it('flags live stock equal to Qty_Before as ambiguous', () => {
    expect(isTxnReversalAmbiguous({ txn: receive, liveStock: 13 })).toBe(true)
  })

  it('returns false when the row effect is still applied (live == Qty_After)', () => {
    expect(isTxnReversalAmbiguous({ txn: receive, liveStock: 18 })).toBe(false)
  })

  it('returns false for unrelated balances', () => {
    expect(isTxnReversalAmbiguous({ txn: receive, liveStock: 12 })).toBe(false)
  })

  it('returns false when the row lacks before/after balances', () => {
    expect(isTxnReversalAmbiguous({ txn: { id: 'tx-x' }, liveStock: 13 })).toBe(false)
    expect(isTxnReversalAmbiguous({ txn: { Qty_Before: null, Qty_After: 10 }, liveStock: 0 })).toBe(false)
    expect(isTxnReversalAmbiguous({ txn: { Qty_Before: 0, Qty_After: '' }, liveStock: 0 })).toBe(false)
  })
})

describe('isTxnDeleteBalanceAmbiguous', () => {
  const txn = { Qty_Before: 13, Qty_After: 18 }

  it('is not ambiguous when live stock matches Qty_After', () => {
    expect(isTxnDeleteBalanceAmbiguous({ txn, liveStock: 18 })).toBe(false)
  })

  it('is ambiguous when later movements changed the balance', () => {
    expect(isTxnDeleteBalanceAmbiguous({ txn, liveStock: 12 })).toBe(true)
  })

  it('is ambiguous when the row may already be reversed', () => {
    expect(isTxnDeleteBalanceAmbiguous({ txn, liveStock: 13 })).toBe(true)
  })

  it('is not ambiguous when Qty_After is missing or empty', () => {
    expect(isTxnDeleteBalanceAmbiguous({ txn: { Qty_Before: 13 }, liveStock: 13 })).toBe(false)
    expect(isTxnDeleteBalanceAmbiguous({ txn: { Qty_After: null }, liveStock: 13 })).toBe(false)
    expect(isTxnDeleteBalanceAmbiguous({ txn: { Qty_After: '' }, liveStock: 13 })).toBe(false)
  })
})
