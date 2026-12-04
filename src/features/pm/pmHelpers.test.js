import { describe, it, expect } from 'vitest'
import {
  buildCenterCheckLookup,
  resolveCenterCheckForPlan,
  resolvePmEffectiveStatus,
  shouldOverrideLastPMWithCenterCheck,
  stripSyntheticPMFields,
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
})
