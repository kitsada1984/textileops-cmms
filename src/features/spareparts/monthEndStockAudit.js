import {
  buildStockTxnRecord,
  computeValidatedStockTransition,
  getPartStockStatus,
  toNumber,
} from '../../utils/inventory'
import { appendMCMetaToNote } from '../../utils/stockMovementMC'
import { formatLocalDateYMD } from '../../utils/needleLedger'

export const AUDIT_STRATEGIES = [
  {
    value: 'AUDIT_ADJUST',
    txnType: 'ADJUST',
    label: 'ปรับยอดตรวจนับสิ้นเดือน (AUDIT)',
    reference: 'เช็คสต๊อกสิ้นเดือน',
    referenceType: 'AUDIT',
    directions: ['shortage', 'surplus'],
  },
  {
    value: 'UNRECORDED_ISSUE',
    txnType: 'ISSUE',
    label: 'เบิกใช้แล้วลืมลงบันทึก (ISSUE)',
    reference: 'เบิกตกหล่นสิ้นเดือน',
    referenceType: 'AUDIT',
    directions: ['shortage'],
  },
  {
    value: 'DAMAGED_OR_LOST',
    txnType: 'SCRAP',
    label: 'สูญหาย / ชำรุดตัดทิ้ง (SCRAP)',
    reference: 'ตัดสูญหาย/ชำรุดสิ้นเดือน',
    referenceType: 'AUDIT',
    directions: ['shortage'],
  },
  {
    value: 'UNRECORDED_RECEIVE',
    txnType: 'RECEIVE',
    label: 'รับเข้าคลังแล้วลืมลงบันทึก (RECEIVE)',
    reference: 'รับเข้าตกหล่นสิ้นเดือน',
    referenceType: 'AUDIT',
    directions: ['surplus'],
  },
]

const STRATEGY_MAP = Object.fromEntries(AUDIT_STRATEGIES.map((s) => [s.value, s]))

export function filterStrategiesForDiff(diff = 0) {
  if (diff < 0) return AUDIT_STRATEGIES.filter((s) => s.directions.includes('shortage'))
  if (diff > 0) return AUDIT_STRATEGIES.filter((s) => s.directions.includes('surplus'))
  return []
}

export function resolveEffectiveAuditStrategy(strategyKey, diff) {
  const direction = diff < 0 ? 'shortage' : 'surplus'
  const requested = STRATEGY_MAP[strategyKey]
  if (requested && requested.directions.includes(direction)) {
    return requested
  }
  return STRATEGY_MAP.AUDIT_ADJUST
}

export function summarizeAuditRows(rows = []) {
  const summary = {
    totalItems: rows.length,
    checkedCount: 0,
    matchedCount: 0,
    shortageCount: 0,
    surplusCount: 0,
    discrepantCount: 0,
    totalVarianceValue: 0,
  }

  for (const row of rows) {
    if (row.countedInput === '' || row.countedInput === null || row.countedInput === undefined) {
      continue
    }
    const counted = Math.max(0, toNumber(row.countedInput))
    const system = toNumber(row.systemStock)
    const diff = counted - system
    summary.checkedCount += 1

    if (diff === 0) {
      summary.matchedCount += 1
      continue
    }
    summary.discrepantCount += 1
    if (diff < 0) summary.shortageCount += 1
    if (diff > 0) summary.surplusCount += 1
    summary.totalVarianceValue += diff * toNumber(row.part?.Unit_Price)
  }

  return summary
}

export function buildAuditReconciliationPayloads({
  part,
  countedQty,
  strategy = 'AUDIT_ADJUST',
  note = '',
  mc = '',
  performedBy = 'ผู้ตรวจนับสต๊อก',
  periodLabel = '',
  date = new Date(),
} = {}) {
  if (!part) return null
  const systemStock = toNumber(part.Stock_Qty)
  const counted = Math.max(0, toNumber(countedQty))
  const diff = counted - systemStock
  if (diff === 0) return null

  const { after } = computeValidatedStockTransition({
    before: systemStock,
    delta: diff,
    label: part.Part_Code || '',
  })

  const cfg = resolveEffectiveAuditStrategy(strategy, diff)
  const signedQtyChange = cfg.txnType === 'ADJUST' ? diff : Math.abs(diff)
  const diffTag = diff > 0 ? `+${diff}` : `${diff}`
  const periodPrefix = periodLabel ? `[${periodLabel}] ` : ''
  const reasonText = note && note.trim() ? ` - ${note.trim()}` : ''
  const baseNote = `${periodPrefix}${cfg.label}: ระบบ ${systemStock} นับจริง ${counted} (${diffTag} ${part.Unit || ''})${reasonText}`
  const finalNote = mc && String(mc).trim()
    ? appendMCMetaToNote(baseNote, String(mc).trim(), formatLocalDateYMD(date instanceof Date ? date : new Date()))
    : baseNote

  return {
    partId: part.id || part._id,
    diff,
    strategy: cfg.value,
    partUpdatePayload: {
      ...part,
      Stock_Qty: after,
      Status: getPartStockStatus(after, part.Min_Qty),
    },
    stockTxnPayload: buildStockTxnRecord({
      txnType: cfg.txnType,
      part,
      partId: part.id || part._id || null,
      qtyBefore: systemStock,
      qtyChange: signedQtyChange,
      qtyAfter: after,
      reference: cfg.reference,
      referenceType: cfg.referenceType,
      performedBy: performedBy || 'ผู้ตรวจนับสต๊อก',
      mc: String(mc || '').trim(),
      note: finalNote,
      date,
    }),
  }
}
