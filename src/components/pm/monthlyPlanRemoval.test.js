import { describe, it, expect } from 'vitest'
import { matchMonthlyItem } from './monthlyPlanRemoval'

describe('monthlyPlanRemoval exact matching (#3)', () => {
  it('does not false-match planned item IDs like PMSCH-202612-01 when delWoId is a substring like "1"', () => {
    const res = matchMonthlyItem(
      { id: 'PMSCH-202612-01', workOrderId: 'WO-99', mc: 'MC-99', ki: 'KI-99' },
      { delWoId: '1', effectiveMC: 'MC-05', effectiveKI: 'KI-05' }
    )
    expect(res.isMatch).toBe(false)
  })

  it('matches UNPLANNED item IDs with exact -UNPLANNED-<delWoId> suffix or exact workOrderId/id', () => {
    expect(
      matchMonthlyItem(
        { id: 'PMSCH-202612-UNPLANNED-1', mc: 'MC-99', ki: 'KI-99' },
        { delWoId: '1', effectiveMC: 'MC-05', effectiveKI: 'KI-05' }
      ).isMatch
    ).toBe(true)

    expect(
      matchMonthlyItem(
        { id: '1', mc: 'MC-99', ki: 'KI-99' },
        { delWoId: '1', effectiveMC: 'MC-05', effectiveKI: 'KI-05' }
      ).isMatch
    ).toBe(true)

    expect(
      matchMonthlyItem(
        { id: 'PMSCH-202612-01', workOrderId: '1', mc: 'MC-99', ki: 'KI-99' },
        { delWoId: '1', effectiveMC: 'MC-05', effectiveKI: 'KI-05' }
      ).isMatch
    ).toBe(true)
  })
})
