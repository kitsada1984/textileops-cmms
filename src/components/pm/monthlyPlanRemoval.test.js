import { describe, it, expect, vi } from 'vitest'
import { matchMonthlyItem } from './monthlyPlanRemoval'
import { removePMWorkOrderFromMonthlyPlan } from './PMMonthlyScheduleView.jsx'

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

describe('removePMWorkOrderFromMonthlyPlan duplicate blocks (B20)', () => {
  function duplicateBlocks() {
    return [
      {
        id: 'PMSCH-202611-01',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        status: 'IN_PROGRESS',
        actualTech: 'A',
        isUnplanned: false,
      },
      {
        id: 'PMSCH-202611-02',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-05',
        plannedEndDate: '2026-11-07',
        status: 'COMPLETED',
        actualTech: 'B',
        workOrderId: 'WO-2',
        isUnplanned: false,
      },
    ]
  }

  it('resets only the block linked to the deleted work order', () => {
    const items = duplicateBlocks()

    const result = removePMWorkOrderFromMonthlyPlan(
      items,
      { Job_ID: 'WO-2', MC: 'M1', KI: 'K1', StartDate: '2026-11-05' },
      [],
      [],
      2026,
      11
    )

    expect(result).toHaveLength(2)
    expect(result[1].status).toBe('SCHEDULED')
    expect(result[1].workOrderId).toBeNull()
    expect(result[0].status).toBe('IN_PROGRESS')
    expect(result[0].actualTech).toBe('A')
  })

  it('uses the deleted work order start date when no block is linked', () => {
    const items = duplicateBlocks()
    delete items[1].workOrderId

    const result = removePMWorkOrderFromMonthlyPlan(
      items,
      { Job_ID: 'WO-2', MC: 'M1', KI: 'K1', StartDate: '2026-11-05' },
      [],
      [],
      2026,
      11
    )

    expect(result).toHaveLength(2)
    expect(result[0].status).toBe('IN_PROGRESS')
    expect(result[0].actualTech).toBe('A')
    expect(result[1].status).toBe('SCHEDULED')
    expect(result[1].workOrderId).toBeNull()
  })

  it('leaves duplicate unlinked blocks untouched when the date is outside every window', () => {
    const items = duplicateBlocks()
    delete items[0].workOrderId
    delete items[1].workOrderId
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const result = removePMWorkOrderFromMonthlyPlan(
      items,
      { Job_ID: 'WO-2', MC: 'M1', KI: 'K1', StartDate: '2026-11-20' },
      [],
      [],
      2026,
      11
    )

    expect(result).toHaveLength(2)
    expect(result[0]).toEqual(items[0])
    expect(result[1]).toEqual(items[1])
    expect(warnSpy).toHaveBeenCalledTimes(1)

    warnSpy.mockRestore()
  })

  it('removal: prefers an unlinked window match over a block linked to another work order', () => {
    const items = [
      {
        id: 'PMSCH-202611-01',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-05',
        status: 'IN_PROGRESS',
        actualTech: 'A',
        workOrderId: 'WO-OTHER',
        isUnplanned: false,
      },
      {
        id: 'PMSCH-202611-02',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        status: 'IN_PROGRESS',
        actualTech: 'B',
        isUnplanned: false,
      },
    ]
    const original = items.map((item) => ({ ...item }))

    const result = removePMWorkOrderFromMonthlyPlan(
      items,
      { Job_ID: 'WO-X', MC: 'M1', KI: 'K1', StartDate: '2026-11-02' },
      [],
      [],
      2026,
      11
    )

    expect(result).toHaveLength(2)
    expect(result[0]).toEqual(original[0])
    expect(result[1].status).toBe('SCHEDULED')
    expect(result[1].workOrderId).toBeNull()
  })

  it('removal: changes nothing when the only window match is linked and two free blocks remain', () => {
    const items = [
      {
        id: 'PMSCH-202611-01',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        status: 'IN_PROGRESS',
        actualTech: 'A',
        workOrderId: 'WO-OTHER',
        isUnplanned: false,
      },
      {
        id: 'PMSCH-202611-02',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-05',
        plannedEndDate: '2026-11-07',
        status: 'SCHEDULED',
        actualTech: '',
        isUnplanned: false,
      },
      {
        id: 'PMSCH-202611-03',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-09',
        plannedEndDate: '2026-11-11',
        status: 'SCHEDULED',
        actualTech: '',
        isUnplanned: false,
      },
    ]
    const original = items.map((item) => ({ ...item }))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const result = removePMWorkOrderFromMonthlyPlan(
      items,
      { Job_ID: 'WO-X', MC: 'M1', KI: 'K1', StartDate: '2026-11-02' },
      [],
      [],
      2026,
      11
    )

    expect(result).toHaveLength(3)
    expect(result[0]).toEqual(original[0])
    expect(result[1]).toEqual(original[1])
    expect(result[2]).toEqual(original[2])
    expect(warnSpy).toHaveBeenCalledTimes(1)

    warnSpy.mockRestore()
  })

  it('removal: changes nothing when the only block of the machine is linked to another work order', () => {
    const items = [
      {
        id: 'PMSCH-202611-01',
        mc: 'M1',
        ki: 'K1',
        plannedStartDate: '2026-11-01',
        plannedEndDate: '2026-11-03',
        status: 'IN_PROGRESS',
        actualTech: 'A',
        workOrderId: 'WO-OTHER',
        isUnplanned: false,
      },
    ]
    const original = items.map((item) => ({ ...item }))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const result = removePMWorkOrderFromMonthlyPlan(
      items,
      { Job_ID: 'WO-X', MC: 'M1', KI: 'K1', StartDate: '2026-11-02' },
      [],
      [],
      2026,
      11
    )

    expect(result).toHaveLength(1)
    expect(result[0]).toEqual(original[0])
    expect(warnSpy).toHaveBeenCalledTimes(1)

    warnSpy.mockRestore()
  })
})
