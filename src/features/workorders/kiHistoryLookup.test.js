import { describe, it, expect } from 'vitest'
import {
  normalizeKiKey,
  buildKiHistoryIndex,
  lookupKiHistory,
  evaluateKiIntegrity,
  resolveKiAutofillUpdate,
  findCylinderByMachine,
} from './kiHistoryLookup.js'

describe('normalizeKiKey', () => {
  it('normalizes KI prefixes, casing, and numbers cleanly', () => {
    expect(normalizeKiKey('1819')).toBe('1819')
    expect(normalizeKiKey('KI-1819')).toBe('1819')
    expect(normalizeKiKey(' ki  1819 ')).toBe('1819')
    expect(normalizeKiKey('ki1819')).toBe('1819')
    expect(normalizeKiKey(9012)).toBe('9012')
  })

  it('ignores bare KI prefix or blank input', () => {
    expect(normalizeKiKey('')).toBe('')
    expect(normalizeKiKey('KI')).toBe('')
    expect(normalizeKiKey('KI-')).toBe('')
    expect(normalizeKiKey(null)).toBe('')
  })
})

describe('buildKiHistoryIndex & evaluateKiIntegrity', () => {
  it('indexes both work_orders and repair_requests (including embedded PROD tags) without false conflict when consistent', () => {
    const jobs = [
      {
        Job_ID: 'JOB-101',
        MC: 'DA-306M',
        KI: 'KI-1819',
        Design: 'JACQUARD-A',
        StartTimestamp: '2026-10-01T08:00:00Z',
        IsDeleted: false,
      },
      {
        Job_ID: 'JOB-999',
        MC: 'DA-999M',
        KI: 'KI-1819',
        Design: 'WRONG-DELETED',
        StartTimestamp: '2026-10-05T08:00:00Z',
        IsDeleted: true,
      },
    ]
    const repairs = [
      {
        request_no: 'RR202610-001',
        machine_mc: 'da-306m',
        problem_description: '<!--PROD:{"Design":"JACQUARD-A","KI":"1819"}-->เข็มหัก',
        created_at: '2026-10-02T09:00:00Z',
      },
    ]

    const index = buildKiHistoryIndex(jobs, repairs)
    const entry = lookupKiHistory(index, '1819')

    expect(entry).not.toBeNull()
    expect(entry.hasHistoricalConflict).toBe(false)
    expect(entry.unambiguousMc).toBe('da-306m')
    expect(entry.unambiguousDesign).toBe('JACQUARD-A')

    const cleanCheck = evaluateKiIntegrity({
      index,
      ki: 'KI-1819',
      currentMc: 'DA-306M',
      currentDesign: 'jacquard-a',
    })
    expect(cleanCheck.status).toBe('MATCHED')
    expect(cleanCheck.hasAlert).toBe(false)
  })

  it('returns NEW_KI with no alert when KI has never been used', () => {
    const index = buildKiHistoryIndex([], [])
    const res = evaluateKiIntegrity({
      index,
      ki: '99999',
      currentMc: 'DA-306M',
      currentDesign: 'NEW-PATTERN',
    })
    expect(res.status).toBe('NEW_KI')
    expect(res.hasAlert).toBe(false)
  })

  it('flags historical conflict when same KI has > 1 machine or > 1 design in past records', () => {
    const jobs = [
      { Job_ID: 'JOB-1', MC: 'DA-306M', KI: '24234', Design: 'ลาย A', StartTimestamp: '2026-10-01T08:00:00Z' },
      { Job_ID: 'JOB-2', MC: 'DA-308M', KI: 'KI-24234', Design: 'ลาย A', StartTimestamp: '2026-10-03T08:00:00Z' },
    ]
    const index = buildKiHistoryIndex(jobs, [])
    const entry = lookupKiHistory(index, '24234')

    expect(entry.hasHistoricalConflict).toBe(true)
    expect(entry.unambiguousMc).toBe('')
    expect(entry.unambiguousDesign).toBe('ลาย A')
    expect(entry.variants).toHaveLength(2)

    const evalRes = evaluateKiIntegrity({ index, ki: '24234', currentMc: '', currentDesign: '' })
    expect(evalRes.hasAlert).toBe(true)
    expect(evalRes.hasHistoricalConflict).toBe(true)
    expect(evalRes.alertTitle).toContain('ซ้ำซ้อน')
  })

  it('does not treat partial blank field on a matching record as a 2nd conflicting entry', () => {
    const jobs = [
      { Job_ID: 'JOB-1', MC: 'DA-306M', KI: '5001', Design: 'PLAIN-Z', StartTimestamp: '2026-10-01T08:00:00Z' },
      { Job_ID: 'JOB-2', MC: 'DA-306M', KI: '5001', Design: '', StartTimestamp: '2026-10-02T08:00:00Z' },
    ]
    const index = buildKiHistoryIndex(jobs, [])
    const entry = lookupKiHistory(index, '5001')

    expect(entry.hasHistoricalConflict).toBe(false)
    expect(entry.primary.mc).toBe('DA-306M')
    expect(entry.primary.design).toBe('PLAIN-Z')
  })

  it('raises mismatch alert when user enters wrong Machine or Design for an established KI', () => {
    const jobs = [
      { Job_ID: 'JOB-1', MC: 'DA-306M', KI: '7777', Design: 'STRIPE-01', StartTimestamp: '2026-10-01T08:00:00Z' },
    ]
    const index = buildKiHistoryIndex(jobs, [])

    const mcWrong = evaluateKiIntegrity({
      index,
      ki: '7777',
      currentMc: 'DA-399M',
      currentDesign: 'STRIPE-01',
    })
    expect(mcWrong.hasAlert).toBe(true)
    expect(mcWrong.mcMismatch).toBe(true)
    expect(mcWrong.designMismatch).toBe(false)
    expect(mcWrong.alertTitle).toContain('รหัสเครื่อง (M/C)')

    const bothWrong = evaluateKiIntegrity({
      index,
      ki: '7777',
      currentMc: 'DA-399M',
      currentDesign: 'OTHER-DESIGN',
    })
    expect(bothWrong.hasAlert).toBe(true)
    expect(bothWrong.mcMismatch).toBe(true)
    expect(bothWrong.designMismatch).toBe(true)
    expect(bothWrong.alertTitle).toContain('รหัสเครื่อง (M/C) และ Design')
  })
})

describe('resolveKiAutofillUpdate', () => {
  const index = buildKiHistoryIndex([
    { Job_ID: 'JOB-1', MC: 'DA-306M', KI: '181', Design: 'D-181', StartTimestamp: '2026-10-01T08:00:00Z' },
    { Job_ID: 'JOB-2', MC: 'DA-308M', KI: '1819', Design: 'D-1819', StartTimestamp: '2026-10-02T08:00:00Z' },
  ], [])

  it('fills blank fields on exact KI match and preserves manual user entries', () => {
    // 1. Blank fields -> filled automatically
    const step1 = resolveKiAutofillUpdate({
      index,
      nextKi: '1819',
      currentMc: '',
      currentDesign: '',
    })
    expect(step1.nextMc).toBe('DA-308M')
    expect(step1.nextDesign).toBe('D-1819')
    expect(step1.nextLastAutoMc).toBe('DA-308M')

    // 2. Manual MC entered previously -> preserved (not overwritten silently)
    const stepManual = resolveKiAutofillUpdate({
      index,
      nextKi: '1819',
      currentMc: 'DA-999M',
      currentDesign: '',
    })
    expect(stepManual.nextMc).toBe('DA-999M')
    expect(stepManual.nextDesign).toBe('D-1819')
  })

  it('updates or clears system-filled values cleanly while typing past an intermediate KI match', () => {
    // User passes "181" (auto-fills DA-306M / D-181), then types "9" -> "1819" (switches to DA-308M / D-1819),
    // then types "5" -> "18195" (new unknown KI -> clears auto-filled values back to blank)
    const at181 = resolveKiAutofillUpdate({ index, nextKi: '181', currentMc: '', currentDesign: '' })
    const at1819 = resolveKiAutofillUpdate({
      index,
      nextKi: '1819',
      currentMc: at181.nextMc,
      currentDesign: at181.nextDesign,
      lastAutoMc: at181.nextLastAutoMc,
      lastAutoDesign: at181.nextLastAutoDesign,
    })
    expect(at1819.nextMc).toBe('DA-308M')
    expect(at1819.nextDesign).toBe('D-1819')

    const at18195 = resolveKiAutofillUpdate({
      index,
      nextKi: '18195',
      currentMc: at1819.nextMc,
      currentDesign: at1819.nextDesign,
      lastAutoMc: at1819.nextLastAutoMc,
      lastAutoDesign: at1819.nextLastAutoDesign,
    })
    expect(at18195.nextMc).toBe('')
    expect(at18195.nextDesign).toBe('')
  })
})

describe('findCylinderByMachine', () => {
  it('prefers active in-use cylinder on matching machine code', () => {
    const cylinders = [
      { Serial_NOW: 'CYL-OLD', NewMC: 'DA-306M', Machine_Ref: 'spare' },
      { Serial_NOW: 'CYL-ACTIVE', NewMC: 'da-306m', Machine_Ref: 'in-use (DA-306M)' },
    ]
    expect(findCylinderByMachine(cylinders, 'DA-306M')?.Serial_NOW).toBe('CYL-ACTIVE')
    expect(findCylinderByMachine(cylinders, 'NON-EXISTENT')).toBeNull()
  })
})
