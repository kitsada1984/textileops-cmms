import { describe, expect, it } from 'vitest'
import {
  buildCylinderInspectionSync,
  shouldApplyCylinderInspectionSync,
  sortInspectionsNewestFirst,
  resolveInspectionOrderTimestamp,
  CYLINDER_NEEDS_SERVICE,
  CYLINDER_STANDARD,
  WORN_NEEDLE_STATUSES,
  normalizeCylinderType,
  getCylinderTypeOptions,
  STANDARD_CYLINDER_TYPES,
  normalizeNeedleStatusForFilter,
} from './needleConditionSync'

describe('buildCylinderInspectionSync', () => {
  it('always writes the inspection date', () => {
    expect(buildCylinderInspectionSync({ docDate: '2026-09-29', inspectionStatus: 'สึกเล็กน้อย' }))
      .toEqual({ Last_Check_Date: '2026-09-29' })
  })

  it('flags the cylinder when the needle is worn', () => {
    for (const status of WORN_NEEDLE_STATUSES) {
      expect(buildCylinderInspectionSync({ docDate: '2026-09-29', inspectionStatus: status }))
        .toEqual({ Last_Check_Date: '2026-09-29', Status_Now: CYLINDER_NEEDS_SERVICE })
    }
  })

  it('A-06: treats legacy WORN alias as worn and does not release WAIT_SERVICE', () => {
    expect(buildCylinderInspectionSync({ docDate: '2026-09-29', inspectionStatus: 'WORN' }))
      .toEqual({ Last_Check_Date: '2026-09-29', Status_Now: CYLINDER_NEEDS_SERVICE })
    expect(buildCylinderInspectionSync({
      docDate: '2026-10-01',
      inspectionStatus: 'WORN',
      currentStatus: CYLINDER_NEEDS_SERVICE,
    })).toEqual({ Last_Check_Date: '2026-10-01', Status_Now: CYLINDER_NEEDS_SERVICE })
  })

  it('honours an explicit worn decision (checklist FAILED)', () => {
    expect(buildCylinderInspectionSync({
      docDate: '2026-09-29',
      inspectionStatus: 'สึกเล็กน้อย',
      forceWorn: true,
    })).toEqual({ Last_Check_Date: '2026-09-29', Status_Now: CYLINDER_NEEDS_SERVICE })
  })

  it('releases the cylinder once a healthy inspection follows a worn one', () => {
    expect(buildCylinderInspectionSync({
      docDate: '2026-10-01',
      inspectionStatus: 'สึกเล็กน้อย',
      currentStatus: CYLINDER_NEEDS_SERVICE,
    })).toEqual({ Last_Check_Date: '2026-10-01', Status_Now: CYLINDER_STANDARD })
  })

  it('does not touch other cylinder statuses (spare / scrap / repair)', () => {
    for (const current of ['SPARE', 'SCRAP', 'REPAIR', 'SWAPPED', 'STANDARD', '']) {
      const fields = buildCylinderInspectionSync({
        docDate: '2026-10-01',
        inspectionStatus: 'สึกปานกลาง',
        currentStatus: current,
      })
      expect(fields).toEqual({ Last_Check_Date: '2026-10-01' })
    }
  })

  it('writes the inspection timestamp so same-day syncs stay ordered', () => {
    expect(buildCylinderInspectionSync({
      docDate: '2026-09-29',
      checkAt: '2026-09-29T08:15:00.000Z',
      inspectionStatus: 'สึกเล็กน้อย',
    })).toEqual({
      Last_Check_Date: '2026-09-29',
      Last_Check_At: '2026-09-29T08:15:00.000Z',
    })
  })

  it('normalizes a D1 UTC timestamp to ISO before writing it', () => {
    expect(buildCylinderInspectionSync({
      docDate: '2026-09-29',
      checkAt: '2026-09-29 08:15:00',
      inspectionStatus: 'สึกเล็กน้อย',
    })).toEqual({
      Last_Check_Date: '2026-09-29',
      Last_Check_At: '2026-09-29T08:15:00.000Z',
    })
  })

  it('ignores an invalid inspection timestamp instead of writing garbage', () => {
    expect(buildCylinderInspectionSync({
      docDate: '2026-09-29',
      checkAt: 'not-a-timestamp',
      inspectionStatus: 'สึกเล็กน้อย',
    })).toEqual({ Last_Check_Date: '2026-09-29' })
  })

  it('ignores a missing date but still applies the status rule', () => {
    expect(buildCylinderInspectionSync({ inspectionStatus: 'สึกมาก(ควรเปลี่ยน)' }))
      .toEqual({ Status_Now: CYLINDER_NEEDS_SERVICE })
  })
})

describe('shouldApplyCylinderInspectionSync', () => {
  it('accepts a newer or same-day inspection', () => {
    expect(shouldApplyCylinderInspectionSync('2026-09-01', '2026-09-29')).toBe(true)
    expect(shouldApplyCylinderInspectionSync('2026-09-29', '2026-09-29')).toBe(true)
  })

  it('refuses an older inspection so a stale form cannot move the date backwards', () => {
    expect(shouldApplyCylinderInspectionSync('2026-12-01', '2026-11-30')).toBe(false)
    expect(shouldApplyCylinderInspectionSync('2099-01-01', '2026-12-08')).toBe(false)
  })

  it('accepts any valid date when the live cylinder has none', () => {
    expect(shouldApplyCylinderInspectionSync('', '2026-09-01')).toBe(true)
    expect(shouldApplyCylinderInspectionSync(null, '2026-09-01')).toBe(true)
  })

  it('rejects a missing or invalid incoming date', () => {
    expect(shouldApplyCylinderInspectionSync('2026-09-01', '')).toBe(false)
    expect(shouldApplyCylinderInspectionSync('2026-09-01', null)).toBe(false)
    expect(shouldApplyCylinderInspectionSync('2026-09-01', 'not-a-date')).toBe(false)
  })

  it('refuses an older same-day inspection once the cylinder has a timestamp', () => {
    expect(shouldApplyCylinderInspectionSync(
      '2026-09-29',
      '2026-09-29',
      '2026-09-29T10:30:00.000Z',
      '2026-09-29T10:15:00.000Z',
    )).toBe(false)
  })

  it('accepts a newer same-day inspection', () => {
    expect(shouldApplyCylinderInspectionSync(
      '2026-09-29',
      '2026-09-29',
      '2026-09-29T10:15:00.000Z',
      '2026-09-29T10:30:00.000Z',
    )).toBe(true)
  })

  it('accepts the same inspection being saved again (equal timestamp)', () => {
    expect(shouldApplyCylinderInspectionSync(
      '2026-09-29',
      '2026-09-29',
      '2026-09-29T10:15:00.000Z',
      '2026-09-29T10:15:00.000Z',
    )).toBe(true)
  })

  it('still refuses an older date even when its timestamp is newer', () => {
    expect(shouldApplyCylinderInspectionSync(
      '2026-12-01',
      '2026-11-30',
      '2026-11-01T08:00:00.000Z',
      '2026-12-01T08:00:00.000Z',
    )).toBe(false)
  })

  it('keeps date-only behaviour for legacy cylinders without Last_Check_At', () => {
    expect(shouldApplyCylinderInspectionSync(
      '2026-09-29',
      '2026-09-29',
      null,
      '2026-09-29T10:15:00.000Z',
    )).toBe(true)
    expect(shouldApplyCylinderInspectionSync('2026-09-29', '2026-09-29')).toBe(true)
  })

  it('compares D1 "YYYY-MM-DD HH:MM:SS" timestamps as UTC', () => {
    expect(shouldApplyCylinderInspectionSync(
      '2026-09-29',
      '2026-09-29',
      '2026-09-29 10:30:00',
      '2026-09-29T10:15:00.000Z',
    )).toBe(false)
    expect(shouldApplyCylinderInspectionSync(
      '2026-09-29',
      '2026-09-29',
      '2026-09-29 10:15:00',
      '2026-09-29T10:30:00.000Z',
    )).toBe(true)
  })
})

describe('sortInspectionsNewestFirst', () => {
  it('puts the newest inspection of the same day first (save-time tiebreak)', () => {
    const rows = [
      { id: 'a', doc_date: '2026-09-29', created_at: '2026-09-29T14:16:04.414Z', status: 'สึกมาก(ควรเปลี่ยน)' },
      { id: 'b', doc_date: '2026-09-29', created_at: '2026-09-29T14:16:29.445Z', status: 'สึกเล็กน้อย' },
    ]
    expect(sortInspectionsNewestFirst(rows).map((r) => r.id)).toEqual(['b', 'a'])
  })

  it('orders D1 space-format timestamps as UTC against ISO timestamps', () => {
    const rows = [
      { id: 'iso', doc_date: '2026-09-29', created_at: '2026-09-29T14:00:00.000Z' },
      { id: 'd1', doc_date: '2026-09-29', created_at: '2026-09-29 14:30:00' },
    ]
    expect(sortInspectionsNewestFirst(rows).map((r) => r.id)).toEqual(['d1', 'iso'])
  })

  it('sorts by inspection date first, then by time', () => {
    const rows = [
      { id: 'old', doc_date: '2026-09-01', created_at: '2026-09-28T10:00:00Z' },
      { id: 'new', doc_date: '2026-09-20', created_at: '2026-09-20T01:00:00Z' },
      { id: 'mid', doc_date: '2026-09-10', created_at: '2026-09-11T10:00:00Z' },
    ]
    expect(sortInspectionsNewestFirst(rows).map((r) => r.id)).toEqual(['new', 'mid', 'old'])
  })

  it('handles missing or invalid dates without throwing', () => {
    const rows = [{ id: 'x' }, { id: 'y', doc_date: 'not-a-date' }, { id: 'z', doc_date: '2026-09-29' }]
    const out = sortInspectionsNewestFirst(rows).map((r) => r.id)
    expect(out[0]).toBe('z')
    expect(out).toHaveLength(3)
    expect(sortInspectionsNewestFirst(undefined)).toEqual([])
  })
})

describe('normalizeCylinderType', () => {
  it('normalizes single jersey abbreviations to Single Jersey', () => {
    expect(normalizeCylinderType('S')).toBe('Single Jersey')
    expect(normalizeCylinderType('s')).toBe('Single Jersey')
    expect(normalizeCylinderType('Single')).toBe('Single Jersey')
    expect(normalizeCylinderType('single')).toBe('Single Jersey')
    expect(normalizeCylinderType('Single Jersey')).toBe('Single Jersey')
    expect(normalizeCylinderType('  Single Jersey 4 Track  ')).toBe('Single Jersey')
  })

  it('normalizes double jersey abbreviations to Double Jersey', () => {
    expect(normalizeCylinderType('D')).toBe('Double Jersey')
    expect(normalizeCylinderType('d')).toBe('Double Jersey')
    expect(normalizeCylinderType('Double')).toBe('Double Jersey')
    expect(normalizeCylinderType('double')).toBe('Double Jersey')
    expect(normalizeCylinderType('Double Jersey')).toBe('Double Jersey')
  })

  it('normalizes jacquard abbreviations to Jacquard', () => {
    expect(normalizeCylinderType('Jac.')).toBe('Jacquard')
    expect(normalizeCylinderType('jac.')).toBe('Jacquard')
    expect(normalizeCylinderType('Jac')).toBe('Jacquard')
    expect(normalizeCylinderType('jac')).toBe('Jacquard')
    expect(normalizeCylinderType('Jacquard')).toBe('Jacquard')
  })

  it('preserves known knitting types like Interlock and Rib', () => {
    expect(normalizeCylinderType('Interlock')).toBe('Interlock')
    expect(normalizeCylinderType('interlock')).toBe('Interlock')
    expect(normalizeCylinderType('Rib')).toBe('Rib')
    expect(normalizeCylinderType('rib')).toBe('Rib')
  })

  it('preserves custom types entered in the cylinders menu', () => {
    expect(normalizeCylinderType('Terry')).toBe('Terry')
    expect(normalizeCylinderType('Fleece')).toBe('Fleece')
  })

  it('falls back to Single Jersey on empty or null values', () => {
    expect(normalizeCylinderType('')).toBe('Single Jersey')
    expect(normalizeCylinderType(null)).toBe('Single Jersey')
    expect(normalizeCylinderType(undefined)).toBe('Single Jersey')
    expect(normalizeCylinderType('   ')).toBe('Single Jersey')
  })
})

describe('getCylinderTypeOptions', () => {
  it('includes all standard types by default', () => {
    const opts = getCylinderTypeOptions([])
    for (const st of STANDARD_CYLINDER_TYPES) {
      expect(opts).toContain(st)
    }
  })

  it('extracts and normalizes unique types from cylinder list', () => {
    const cyls = [
      { Type: 'S' },
      { Type: 'D' },
      { Type: 'Jac.' },
      { Type: 'Terry' },
      { Type: 'Rib' },
      { Type: '' },
      { Type: null },
    ]
    const opts = getCylinderTypeOptions(cyls)
    expect(opts).toContain('Single Jersey')
    expect(opts).toContain('Double Jersey')
    expect(opts).toContain('Jacquard')
    expect(opts).toContain('Terry')
    expect(opts).toContain('Rib')
    // No duplicate or raw 'S'/'D'
    expect(opts).not.toContain('S')
    expect(opts).not.toContain('D')
    expect(opts).not.toContain('Jac.')
  })

  it('handles invalid cylinders input safely', () => {
    expect(getCylinderTypeOptions(null)).toEqual(STANDARD_CYLINDER_TYPES)
    expect(getCylinderTypeOptions(undefined)).toEqual(STANDARD_CYLINDER_TYPES)
  })
})

describe('resolveInspectionOrderTimestamp', () => {
  it('uses the original timestamp when D1 created_at is NULL on an edit', () => {
    const incoming = resolveInspectionOrderTimestamp({
      existingCheck: { created_at: null, timestamp: '2026-12-08T08:00:00.000Z' },
      savedCheck: { created_at: null, timestamp: '2026-12-08T08:00:00.000Z' },
      fallback: '2026-12-08T11:00:00.000Z',
    })

    expect(incoming).toBe('2026-12-08T08:00:00.000Z')
    expect(shouldApplyCylinderInspectionSync(
      '2026-12-08',
      '2026-12-08',
      '2026-12-08T10:00:00.000Z',
      incoming
    )).toBe(false)
  })

  it('uses created_at when present and falls back to now only for a brand-new row', () => {
    expect(resolveInspectionOrderTimestamp({
      existingCheck: { created_at: '2026-12-08T09:00:00.000Z' },
      fallback: '2026-12-08T11:00:00.000Z',
    })).toBe('2026-12-08T09:00:00.000Z')

    expect(resolveInspectionOrderTimestamp({
      savedCheck: { created_at: null, timestamp: null },
      fallback: '2026-12-08T11:00:00.000Z',
    })).toBe('2026-12-08T11:00:00.000Z')
  })

  it('classifies Jacquard variants before the Jersey checks', () => {
    expect(normalizeCylinderType('Single Jacquard')).toBe('Jacquard')
    expect(normalizeCylinderType('Double Jacquard')).toBe('Jacquard')
    expect(normalizeCylinderType('Jacquard')).toBe('Jacquard')
    expect(normalizeCylinderType('Single Jersey')).toBe('Single Jersey')
    expect(normalizeCylinderType('Double Jersey')).toBe('Double Jersey')
  })

  it('normalizes standard, legacy and custom statuses for filtering', () => {
    expect(normalizeNeedleStatusForFilter('NORMAL')).toBe('สึกเล็กน้อย')
    expect(normalizeNeedleStatusForFilter('WATCH')).toBe('สึกปานกลาง')
    expect(normalizeNeedleStatusForFilter('WORN')).toBe('สึกมาก')
    expect(normalizeNeedleStatusForFilter('BROKEN')).toBe('สึกมาก(ควรเปลี่ยน)')
    expect(normalizeNeedleStatusForFilter('สึกมาก')).toBe('สึกมาก')
    expect(normalizeNeedleStatusForFilter('ระบุเอง')).toBe('ระบุเอง')
    expect(normalizeNeedleStatusForFilter('เข็มสนิม')).toBe('ระบุเอง')
    expect(normalizeNeedleStatusForFilter('')).toBe('')
  })
})
