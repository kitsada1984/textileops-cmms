import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { buildQuickReceivePayload, appendPOMetaToNote } from './purchaseOrderUtils.jsx'
import { shouldOverrideLastPMWithCenterCheck } from '../pm/pmHelpers.jsx'

describe('Batch 2 — Purchasing, PM, Reports & WebBuilder Regression Guards', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('1. buildQuickReceivePayload does not mark partially-received item whose Qty was increased from 5 to 8 as fully received', () => {
    const po = {
      id: 'po-1',
      PO_Number: 'PO-2026-01',
      Status: 'ORDERED',
      Location_Store: 'GMK1',
      Items: [
        { Part_Code: 'SP-001', Qty: 8, Unit_Price: 100 },
        { Part_Code: 'SP-002', Qty: 3, Unit_Price: 50 },
      ],
      Note: appendPOMetaToNote('', {
        appliedItems: JSON.stringify({ 'SP-001::GMK1': 5 }),
      }),
    }

    // Only SP-002 is selected; SP-001 only received 5 of 8 so PO must remain ORDERED
    const res = buildQuickReceivePayload({
      po,
      receivedDate: '2026-12-06',
      note: '',
      selectedItemCodes: ['SP-002::GMK1'],
    })
    expect(res.Status).toBe('ORDERED')

    // Auto-selecting unapplied items (selectedItemCodes = null) must include SP-001 (5 < 8)
    const resAuto = buildQuickReceivePayload({
      po,
      receivedDate: '2026-12-06',
      note: '',
      selectedItemCodes: null,
    })
    expect(resAuto.Status).toBe('RECEIVED')
  })

  it('2. shouldOverrideLastPMWithCenterCheck prevents historical inspection dates from overwriting newer dates', () => {
    expect(shouldOverrideLastPMWithCenterCheck('2026-11-15', '2026-05-10')).toBe(false)
    expect(shouldOverrideLastPMWithCenterCheck('2026-11-15', '2026-11-20')).toBe(true)
    expect(shouldOverrideLastPMWithCenterCheck('', '2026-05-10')).toBe(true)
  })
})
