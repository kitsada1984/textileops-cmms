import { describe, it, expect } from 'vitest'
import {
  getUnlinkedMachines,
  resolveMachineRefFromLocation,
  mapMachineToCylinderForm,
  buildCylinderPayloadFromMachine,
  analyzeMachinesForCylinderImport,
  formatMachineOptionLabel,
  normalizeMcKey,
  normalizeSerialKey,
} from './cylinderMachineImport'

describe('cylinderMachineImport utility', () => {
  describe('normalization helpers', () => {
    it('normalizes Mc codes ignoring hyphens, spaces, and case', () => {
      expect(normalizeMcKey('SA-302M')).toBe('sa302m')
      expect(normalizeMcKey('SA 302-M')).toBe('sa302m')
      expect(normalizeMcKey('KD341-B')).toBe('kd341b')
    })

    it('normalizes serial keys with trim and lowercasing', () => {
      expect(normalizeSerialKey('  64264  ')).toBe('64264')
      expect(normalizeSerialKey('A1100552')).toBe('a1100552')
    })
  })

  describe('getUnlinkedMachines', () => {
    it('returns empty array if machines or cylinders is null/empty', () => {
      expect(getUnlinkedMachines(null, [])).toEqual([])
      expect(getUnlinkedMachines([], [])).toEqual([])
    })

    it('filters out machines that do not have Serial_OLD', () => {
      const machines = [
        { Mc: 'MC-01', Serial_OLD: '' },
        { Mc: 'MC-02', Serial_OLD: '   ' },
        { Mc: 'MC-03', Serial_OLD: null },
        { Mc: 'MC-04', Serial_OLD: 'SN-04' },
      ]
      const cylinders = []
      const result = getUnlinkedMachines(machines, cylinders)
      expect(result).toHaveLength(1)
      expect(result[0].Mc).toBe('MC-04')
    })

    it('filters out machines whose Serial_OLD already exists in cylinders (case-insensitive)', () => {
      const machines = [
        { Mc: 'MC-01', Serial_OLD: 'SN-001' },
        { Mc: 'MC-02', Serial_OLD: 'SN-002' },
        { Mc: 'MC-03', Serial_OLD: 'sn-003' },
      ]
      const cylinders = [
        { Serial_OLD: 'SN-001', Serial_NOW: 'CYL-NOW-1' },
        { Serial_OLD: 'SN-003', Serial_NOW: 'CYL-NOW-3' },
      ]
      const result = getUnlinkedMachines(machines, cylinders)
      expect(result).toHaveLength(1)
      expect(result[0].Mc).toBe('MC-02')
      expect(result[0].Serial_OLD).toBe('SN-002')
    })
  })

  describe('resolveMachineRefFromLocation', () => {
    it('returns In-use-GMK3 for locations containing GMK3, 3, GK4, or 4', () => {
      expect(resolveMachineRefFromLocation('โรงทอ 3')).toBe('In-use-GMK3')
      expect(resolveMachineRefFromLocation('GMK3 Section')).toBe('In-use-GMK3')
      expect(resolveMachineRefFromLocation('GK4')).toBe('In-use-GMK3')
    })

    it('returns In-use-GMK1 for locations containing GMK1 or 1', () => {
      expect(resolveMachineRefFromLocation('โรงทอ 1')).toBe('In-use-GMK1')
      expect(resolveMachineRefFromLocation('GMK1-A')).toBe('In-use-GMK1')
    })

    it('falls back to In-use-GMK1 for unspecified locations', () => {
      expect(resolveMachineRefFromLocation('')).toBe('In-use-GMK1')
    })
  })

  describe('mapMachineToCylinderForm', () => {
    it('maps machine specs to cylinder form and leaves Serial_NOW empty', () => {
      const machine = {
        Mc: 'MC-10',
        Serial_OLD: 'OLD-999',
        Serial_NEW: 'NEW-888',
        Standard: 'Standard 28G',
        Location: 'โรงทอ GMK3',
        Type: 'Single Jersey',
        Manufacturer: 'Mayer',
        Diameter: 30,
        Gauge: 28,
        Needle: 2640,
        Feeder: 96,
      }
      const initialForm = {
        ITEM: '1',
        Comment: 'Existing comment',
      }

      const mapped = mapMachineToCylinderForm(machine, initialForm)

      expect(mapped.Serial_OLD).toBe('OLD-999')
      expect(mapped.Serial_NOW).toBe('') // Must be empty per user requirement
      expect(mapped.NewMC).toBe('MC-10')
      expect(mapped.Standard).toBe('Standard 28G')
      expect(mapped.Location).toBe('โรงทอ GMK3')
      expect(mapped.Type).toBe('Single Jersey')
      expect(mapped.Manufacturer).toBe('Mayer')
      expect(mapped.Diameter).toBe('30')
      expect(mapped.Gauge).toBe('28')
      expect(mapped.Needle).toBe('2640')
      expect(mapped.Feeder).toBe('96')
      expect(mapped.Status_Now).toBe('STANDARD')
      expect(mapped.Machine_Ref).toBe('In-use-GMK3')
      // Preserves unmapped fields
      expect(mapped.ITEM).toBe('1')
      expect(mapped.Comment).toBe('Existing comment')
    })
  })

  describe('buildCylinderPayloadFromMachine', () => {
    it('sets Serial_NOW = Serial_OLD by default for standard cylinders', () => {
      const machine = {
        Mc: 'SA307-W',
        Serial_OLD: '13407',
        Location: 'GK1',
        Manufacturer: 'Wellknit',
        Type: 'S',
        Diameter: '30',
        Gauge: '28',
        Needle: '2640',
        Feeder: '90',
      }

      const payload = buildCylinderPayloadFromMachine(machine)

      expect(payload.Serial_OLD).toBe('13407')
      expect(payload.Serial_NOW).toBe('13407') // Equal to Serial_OLD
      expect(payload.Standard).toBe('SA307-W')
      expect(payload.NewMC).toBe('SA307-W')
      expect(payload.Status_Now).toBe('STANDARD')
      expect(payload.Manufacturer).toBe('Wellknit')
      expect(payload.Machine_Ref).toBe('In-use-GMK1')
    })

    it('merges with existing cylinder when updating', () => {
      const machine = {
        Mc: 'DB3015-M',
        Serial_OLD: '82504',
        Location: 'GK4',
        Manufacturer: 'Mayer',
        Diameter: '30',
        Gauge: '32',
      }
      const existing = {
        id: 'cyl-123',
        ITEM: 96,
        Standard: 'DB-3015M',
        NewMC: 'DB-3015M',
        Serial_OLD: null,
        Serial_NOW: null,
      }

      const payload = buildCylinderPayloadFromMachine(machine, existing)

      expect(payload.id).toBe('cyl-123')
      expect(payload.ITEM).toBe(96)
      expect(payload.Serial_OLD).toBe('82504')
      expect(payload.Serial_NOW).toBe('82504')
      expect(payload.Location).toBe('GK4')
      expect(payload.Machine_Ref).toBe('In-use-GMK3')
    })
  })

  describe('analyzeMachinesForCylinderImport', () => {
    it('categorizes machines into toInsert, toUpdate, and alreadyLinked', () => {
      const machines = [
        { id: 'm1', Mc: 'SA301-M', Serial_OLD: '63076' }, // already in cyl
        { id: 'm2', Mc: 'SA307-W', Serial_OLD: '13407' }, // completely new
        { id: 'm3', Mc: 'KD341-B', Serial_OLD: '24360' }, // mc matches KD341B, but serial was 24306
      ]
      const cylinders = [
        { id: 'c1', Standard: 'SA301-M', Serial_OLD: '63076' },
        { id: 'c2', Standard: 'KD341B', Serial_OLD: '24306' },
      ]

      const analysis = analyzeMachinesForCylinderImport(machines, cylinders)

      expect(analysis.alreadyLinked).toHaveLength(1)
      expect(analysis.alreadyLinked[0].machine.Mc).toBe('SA301-M')

      expect(analysis.toInsert).toHaveLength(1)
      expect(analysis.toInsert[0].machine.Mc).toBe('SA307-W')
      expect(analysis.toInsert[0].payload.Serial_NOW).toBe('13407')

      expect(analysis.toUpdate).toHaveLength(1)
      expect(analysis.toUpdate[0].machine.Mc).toBe('KD341-B')
      expect(analysis.toUpdate[0].existingCylinder.id).toBe('c2')
      expect(analysis.toUpdate[0].payload.Serial_OLD).toBe('24360')

      expect(analysis.totalCandidates).toBe(2)
    })

    it('does not hijack swapped cylinders matched only by temporary NewMC', () => {
      const machines = [{ id: 'm1', Mc: 'MC-TARGET', Serial_OLD: '99999' }]
      const cylinders = [
        { id: 'c-swapped', Standard: 'MC-ORIG', NewMC: 'MC-TARGET', Status_Now: 'SWAPPED', Serial_OLD: '11111' },
      ]
      const analysis = analyzeMachinesForCylinderImport(machines, cylinders)
      expect(analysis.toUpdate).toHaveLength(0)
      expect(analysis.toInsert).toHaveLength(1)
      expect(analysis.toInsert[0].payload.Serial_OLD).toBe('99999')
    })

    it('returns empty analysis for invalid inputs', () => {
      expect(analyzeMachinesForCylinderImport(null, null)).toEqual({
        toInsert: [],
        toUpdate: [],
        alreadyLinked: [],
        totalCandidates: 0,
      })
    })
  })

  describe('formatMachineOptionLabel', () => {
    it('formats option label with machine code, serial, and specs', () => {
      const machine = {
        Mc: 'MC-05',
        Serial_OLD: 'SN-555',
        Type: 'Single',
        Diameter: '30',
        Gauge: '28',
        Location: 'GMK1',
      }
      const label = formatMachineOptionLabel(machine)
      expect(label).toContain('MC-05')
      expect(label).toContain('ซีเรียลเดิม: SN-555')
      expect(label).toContain('Single')
      expect(label).toContain('30"')
      expect(label).toContain('28G')
      expect(label).toContain('GMK1')
    })
  })
})
