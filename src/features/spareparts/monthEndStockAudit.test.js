import { describe, it, expect, vi } from 'vitest'
import {
  filterStrategiesForDiff,
  summarizeAuditRows,
  buildAuditReconciliationPayloads,
} from './monthEndStockAudit'

describe('monthEndStockAudit pure logic', () => {
  const samplePart = {
    id: 'sp-1',
    Part_Code: 'SP-001',
    Part_Name_EN: 'Timing Belt 5M',
    Unit: 'เส้น',
    Unit_Price: 250,
    Stock_Qty: 10,
    Min_Qty: 3,
    Location_Store: 'Store',
  }

  it('filters resolution strategies strictly matching variance direction', () => {
    const shortageOpts = filterStrategiesForDiff(-3).map((s) => s.value)
    expect(shortageOpts).toEqual(['AUDIT_ADJUST', 'UNRECORDED_ISSUE', 'DAMAGED_OR_LOST'])

    const surplusOpts = filterStrategiesForDiff(4).map((s) => s.value)
    expect(surplusOpts).toEqual(['AUDIT_ADJUST', 'UNRECORDED_RECEIVE'])

    expect(filterStrategiesForDiff(0)).toEqual([])
  })

  it('summarizes checked, matched, shortage, surplus, and net variance value', () => {
    const rows = [
      { part: samplePart, systemStock: 10, countedInput: '10' },
      { part: { ...samplePart, Unit_Price: 100 }, systemStock: 10, countedInput: '7' }, // -3 -> -300
      { part: { ...samplePart, Unit_Price: 50 }, systemStock: 5, countedInput: '9' }, // +4 -> +200
      { part: samplePart, systemStock: 8, countedInput: '' }, // pending
    ]

    const summary = summarizeAuditRows(rows)
    expect(summary.totalItems).toBe(4)
    expect(summary.checkedCount).toBe(3)
    expect(summary.matchedCount).toBe(1)
    expect(summary.shortageCount).toBe(1)
    expect(summary.surplusCount).toBe(1)
    expect(summary.discrepantCount).toBe(2)
    expect(summary.totalVarianceValue).toBe(-100)
  })

  it('AO-13 regression: clamps negative counted input like the modal and commit path', () => {
    const rows = [
      { part: { ...samplePart, Unit_Price: 100 }, systemStock: 10, countedInput: '-5' },
    ]

    const summary = summarizeAuditRows(rows)
    expect(summary.checkedCount).toBe(1)
    expect(summary.shortageCount).toBe(1)
    expect(summary.discrepantCount).toBe(1)
    expect(summary.totalVarianceValue).toBe(-1000)

    const plan = buildAuditReconciliationPayloads({ part: samplePart, countedQty: '-5' })
    expect(plan.partUpdatePayload.Stock_Qty).toBe(0)
    expect(plan.stockTxnPayload.Qty_Change).toBe(-10)
  })

  it('builds UNRECORDED_ISSUE (ISSUE) payload with machine metadata when stock is short', () => {
    const plan = buildAuditReconciliationPayloads({
      part: samplePart,
      countedQty: 7,
      strategy: 'UNRECORDED_ISSUE',
      mc: 'DA-301M',
      note: 'ช่างเบิกซ่อมรอบดึก',
      performedBy: 'Admin',
      periodLabel: '11/2026',
      date: new Date('2026-11-30T10:00:00Z'),
    })

    expect(plan.partUpdatePayload.Stock_Qty).toBe(7)
    expect(plan.stockTxnPayload.TXN_Type).toBe('ISSUE')
    expect(plan.stockTxnPayload.Qty_Before).toBe(10)
    expect(plan.stockTxnPayload.Qty_Change).toBe(3)
    expect(plan.stockTxnPayload.Qty_After).toBe(7)
    expect(plan.stockTxnPayload.MC).toBe('DA-301M')
    expect(plan.stockTxnPayload.Reference_Type).toBe('AUDIT')
  })

  it('dates the machine metadata note with the local day during the night shift', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-30T18:30:00Z')) // 01:30 Asia/Bangkok on 12-01
    try {
      const plan = buildAuditReconciliationPayloads({
        part: samplePart,
        countedQty: 7,
        strategy: 'UNRECORDED_ISSUE',
        mc: 'DA-301M',
        note: 'รอบดึก',
      })

      expect(plan.stockTxnPayload.Note).toContain('Date: 2026-12-01')
      expect(plan.stockTxnPayload.Note).not.toContain('Date: 2026-11-30')
    } finally {
      vi.useRealTimers()
    }
  })

  it('builds UNRECORDED_RECEIVE (RECEIVE) payload when counted exceeds system stock', () => {
    const plan = buildAuditReconciliationPayloads({
      part: samplePart,
      countedQty: 14,
      strategy: 'UNRECORDED_RECEIVE',
      note: 'พบบนชั้น B2',
    })

    expect(plan.partUpdatePayload.Stock_Qty).toBe(14)
    expect(plan.stockTxnPayload.TXN_Type).toBe('RECEIVE')
    expect(plan.stockTxnPayload.Qty_Before).toBe(10)
    expect(plan.stockTxnPayload.Qty_Change).toBe(4)
    expect(plan.stockTxnPayload.Qty_After).toBe(14)
  })

  it('falls back safely to AUDIT_ADJUST with signed negative delta if invalid strategy direction is supplied', () => {
    const plan = buildAuditReconciliationPayloads({
      part: samplePart,
      countedQty: 6,
      strategy: 'UNRECORDED_RECEIVE', // mismatched direction for shortage
    })

    expect(plan.strategy).toBe('AUDIT_ADJUST')
    expect(plan.stockTxnPayload.TXN_Type).toBe('ADJUST')
    expect(plan.stockTxnPayload.Qty_Change).toBe(-4)
    expect(plan.stockTxnPayload.Qty_After).toBe(6)
  })

  it('returns null when counted matches system stock', () => {
    expect(buildAuditReconciliationPayloads({ part: samplePart, countedQty: 10 })).toBeNull()
  })
})
