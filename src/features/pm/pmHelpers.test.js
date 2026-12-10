import { describe, it, expect } from 'vitest'
import {
  buildCenterCheckLookup,
  resolveCenterCheckForPlan,
  resolvePmEffectiveStatus,
  withPmEffectiveStatus,
  matchesPmStatusFilter,
  pickCenterCheckPMPlan,
  shouldOverrideLastPMWithCenterCheck,
  stripSyntheticPMFields,
  buildPMBySerial,
  selectPMGroupsForSync,
} from './pmHelpers.jsx'

describe('pmHelpers center-check matching & synthetic field sanitization', () => {
  it('matches Single vs Double center checks independently per cylinder type', () => {
    const lookup = buildCenterCheckLookup([
      { mc: 'DB-301M', serial: '70718', type: 'Single', doc_no: 'CS-S-20260901-001', doc_date: '2026-09-01', mechanic: 'ช่างเอ' },
      { mc: 'DB-301M', serial: '70718', type: 'Double', doc_no: 'CS-D-20260910-001', doc_date: '2026-09-10', mechanic: 'ช่างบี' },
    ])

    const singleMatch = resolveCenterCheckForPlan({ serial: '70718', machine: 'DB-301M', type: 'Single', lookup })
    const doubleMatch = resolveCenterCheckForPlan({ serial: '70718', machine: 'DB-301M', type: 'Double', lookup })

    expect(singleMatch?.doc_no).toBe('CS-S-20260901-001')
    expect(doubleMatch?.doc_no).toBe('CS-D-20260910-001')
  })

  it('selects duplicate groups only for serials covered by the filtered sync', () => {
    const bySerial = buildPMBySerial([
      { Machine_KI: 'A1', Last_PM_Date: '2026-01-01' },
      { Machine_KI: 'A1', Last_PM_Date: '2026-02-01' },
      { Machine_KI: 'B2', Last_PM_Date: '2026-01-01' },
      { Machine_KI: 'B2', Last_PM_Date: '2026-02-01' },
    ])

    const groups = selectPMGroupsForSync(bySerial, [{ Serial_OLD: 'a1' }])

    expect(groups).toHaveLength(1)
    expect(groups[0].duplicates).toHaveLength(1)
  })

  it('picks the newest same-day center check by its save time', () => {
    const lookup = buildCenterCheckLookup([
      {
        mc: 'DB-301M',
        serial: '70718',
        type: 'Single',
        doc_no: 'CS-S-20261210-001',
        doc_date: '2026-12-10',
        created_at: '2026-12-10T02:00:00.000Z',
      },
      {
        mc: 'DB-301M',
        serial: '70718',
        type: 'Single',
        doc_no: 'CS-S-20261210-002',
        doc_date: '2026-12-10',
        created_at: '2026-12-10T07:00:00.000Z',
      },
    ])

    const match = resolveCenterCheckForPlan({ serial: '70718', machine: 'DB-301M', type: 'Single', lookup })
    expect(match?.doc_no).toBe('CS-S-20261210-002')
  })

  it('never allows an older center check to overwrite a newer Last_PM_Date backwards', () => {
    expect(shouldOverrideLastPMWithCenterCheck('2026-11-20', '2026-10-01')).toBe(false)
    expect(shouldOverrideLastPMWithCenterCheck('2026-11-20', '2026-11-20')).toBe(false)
    expect(shouldOverrideLastPMWithCenterCheck('2026-11-20', '2026-12-01')).toBe(true)
    expect(shouldOverrideLastPMWithCenterCheck('', '2026-10-01')).toBe(true)
  })

  it('strips UI-only synthetic PM fields while preserving real DB columns', () => {
    const cleaned = stripSyntheticPMFields({
      id: 'pm-1',
      Machine_MC: 'DB-301M',
      Machine_KI: '70718',
      Location: 'GMK1',
      Last_PM_Date: '2026-11-20',
      Next_PM_Date: '2027-02-18',
      ImageUrl: 'https://example.com/pm.jpg',
      __hasPMPlan: true,
      __latestCenterCheck: { doc_no: 'CS-D-1' },
      Countdown_Days: 14,
      PM_Type_DB: 'RUNTIME',
      PM_Cycle_Select: '90',
      Custom_PM_Days: '',
      Type: 'Double',
      Center_Check: 'CS-D-1',
    })

    expect(cleaned).toEqual({
      id: 'pm-1',
      Machine_MC: 'DB-301M',
      Machine_KI: '70718',
      Location: 'GMK1',
      Last_PM_Date: '2026-11-20',
      Next_PM_Date: '2027-02-18',
      ImageUrl: 'https://example.com/pm.jpg',
      Type: 'Double',
    })
  })

  it('resolves overdue PM status dynamically for past-due SCHEDULED plans', () => {
    expect(resolvePmEffectiveStatus({ Status: 'SCHEDULED', Next_PM_Date: '2026-11-01' }, '2026-12-04')).toBe('OVERDUE')
    expect(resolvePmEffectiveStatus({ Status: 'SCHEDULED', Next_PM_Date: '2026-12-20' }, '2026-12-04')).toBe('SCHEDULED')
    expect(resolvePmEffectiveStatus({ Status: 'COMPLETED', Next_PM_Date: '2026-11-01' }, '2026-12-04')).toBe('COMPLETED')
  })

  it('adds the effective status for display without mutating stored rows or persisting it', () => {
    const rows = [
      { id: 'pm-1', Status: 'SCHEDULED', Next_PM_Date: '2026-11-01' },
      { id: 'pm-2', Status: 'COMPLETED', Next_PM_Date: '2026-11-01' },
    ]
    const out = withPmEffectiveStatus(rows, '2026-12-04')

    expect(out[0].Status).toBe('SCHEDULED')
    expect(out[0].__effectiveStatus).toBe('OVERDUE')
    expect(out[1].__effectiveStatus).toBe('COMPLETED')
    expect(rows[0]).not.toHaveProperty('__effectiveStatus')
    expect(stripSyntheticPMFields(out[0])).not.toHaveProperty('__effectiveStatus')
    expect(stripSyntheticPMFields(out[0]).Status).toBe('SCHEDULED')
  })

  it('filters by the effective status, including OVERDUE for past-due SCHEDULED plans', () => {
    const [row] = withPmEffectiveStatus(
      [{ id: 'pm-1', Status: 'SCHEDULED', Next_PM_Date: '2026-11-01' }],
      '2026-12-04'
    )

    expect(matchesPmStatusFilter(row, 'OVERDUE')).toBe(true)
    expect(matchesPmStatusFilter(row, ['OVERDUE'])).toBe(true)
    expect(matchesPmStatusFilter(row, 'SCHEDULED')).toBe(false)
    expect(matchesPmStatusFilter(row, 'ALL')).toBe(true)
    expect(matchesPmStatusFilter(row, [])).toBe(true)
  })

  it('prefers an exact Machine_KI match over a Machine_MC match when plans share the MC', () => {
    const plans = [
      { id: 'by-mc', Machine_MC: 'MC-01', Machine_KI: 'SN-AAA', Type: 'Single' },
      { id: 'by-serial', Machine_MC: 'MC-01', Machine_KI: 'SN-01', Type: 'Single' },
    ]

    const picked = pickCenterCheckPMPlan(plans, { mc: 'MC-01', serial: 'SN-01', machineType: 'Single' })
    expect(picked?.id).toBe('by-serial')
  })

  it('falls back to Machine_MC only when no plan matches the serial', () => {
    const plans = [
      { id: 'by-mc', Machine_MC: 'MC-01', Machine_KI: 'SN-AAA', Type: 'Single' },
      { id: 'by-serial', Machine_MC: 'MC-02', Machine_KI: 'SN-01', Type: 'Single' },
    ]

    expect(pickCenterCheckPMPlan(plans, { mc: 'MC-01', serial: 'SN-999', machineType: 'Single' })?.id).toBe('by-mc')
  })

  it('keeps the machine-type filter when falling back to Machine_MC', () => {
    const plans = [
      { id: 'wrong-type', Machine_MC: 'MC-01', Machine_KI: 'SN-AAA', Type: 'Double' },
      { id: 'right-type', Machine_MC: 'MC-01', Machine_KI: 'SN-BBB', Type: 'Single' },
    ]

    expect(pickCenterCheckPMPlan(plans, { mc: 'MC-01', serial: 'SN-999', machineType: 'Single' })?.id).toBe('right-type')
  })
})
