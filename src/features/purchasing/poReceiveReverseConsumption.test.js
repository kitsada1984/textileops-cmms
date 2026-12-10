import { describe, expect, it } from 'vitest'
import {
  buildPOReceiveKey,
  buildPOReverseKey,
  findStockTxnByReceiveKey,
} from './purchaseOrderUtils.jsx'

const PO_ID = 'po-pre-existing-stock'
const APPLY_KEY = 'SP-001::Store'
const RECEIVE_KEY = buildPOReceiveKey({
  poId: PO_ID,
  applyKey: APPLY_KEY,
  prevAppliedQty: 0,
  targetQty: 4,
})

function receiveTxn(overrides = {}) {
  return {
    id: 'txn-receive',
    TXN_Type: 'RECEIVE',
    Part_Code: 'SP-001',
    Qty_Before: 10,
    Qty_Change: 4,
    Qty_After: 14,
    created_at: '2026-12-08T08:00:00.000Z',
    Note: `PO receive\n${RECEIVE_KEY}`,
    ...overrides,
  }
}

function reverseTxn(reverseKey, overrides = {}) {
  return {
    id: 'txn-reverse',
    TXN_Type: 'ADJUST',
    Part_Code: 'SP-001',
    Qty_Before: 14,
    Qty_Change: -4,
    Qty_After: 10,
    created_at: '2026-12-08T09:00:00.000Z',
    Note: `PO rollback\n${reverseKey}`,
    ...overrides,
  }
}

describe('PO receive reverse-consumption detection', () => {
  it('treats a receive as consumed when the part already had stock before the receive', () => {
    // This is exactly what Purchasing.jsx builds on rollback: prevAppliedQty is
    // the applied quantity (4), not the stock after the receipt (14).
    const reverseKey = buildPOReverseKey({
      poId: PO_ID,
      applyKey: APPLY_KEY,
      prevAppliedQty: 4,
    })

    const found = findStockTxnByReceiveKey([receiveTxn(), reverseTxn(reverseKey)], RECEIVE_KEY)

    expect(found).toBeNull()
  })

  it('does not treat a receive as consumed by a reverse for a different applied quantity', () => {
    const reverseKey = buildPOReverseKey({
      poId: PO_ID,
      applyKey: APPLY_KEY,
      prevAppliedQty: 6,
    })

    const found = findStockTxnByReceiveKey([receiveTxn(), reverseTxn(reverseKey)], RECEIVE_KEY)

    expect(found?.id).toBe('txn-receive')
  })

  it('still resolves a reverse key to its own transaction', () => {
    const reverseKey = buildPOReverseKey({
      poId: PO_ID,
      applyKey: APPLY_KEY,
      prevAppliedQty: 4,
      targetQty: 0,
    })
    const reverse = reverseTxn(reverseKey)

    expect(findStockTxnByReceiveKey([receiveTxn(), reverse], reverseKey)?.id).toBe('txn-reverse')
  })
})
