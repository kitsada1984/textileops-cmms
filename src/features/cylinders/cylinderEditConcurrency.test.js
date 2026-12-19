import { describe, it, expect } from 'vitest'
import { buildCylinderEditPayload, CYLINDER_CONCURRENT_GUARD_FIELDS } from './cylinderParts.jsx'

const liveCylinder = () => ({
  id: 'cyl-1',
  Serial_NOW: 'SN-LIVE',
  Serial_OLD: 'SN-01',
  NewMC: 'MC-LIVE',
  Location: 'GK3',
  Status_Now: 'WAIT_SERVICE',
  Last_Check_Date: '2026-12-01',
  Last_Check_At: '2026-12-01T09:30:00.000Z',
  Machine_Ref: 'In-use-GMK3',
  Standard: 'STD-1',
  Feeder: 'F1',
  Comment: 'live note',
})

const openedSnapshot = () => ({
  id: 'cyl-1',
  Serial_NOW: 'SN-01',
  Serial_OLD: 'SN-01',
  NewMC: 'MC-01',
  Location: 'GK1',
  Status_Now: 'STANDARD',
  Last_Check_Date: '2026-09-01',
  Last_Check_At: '2026-09-01T08:00:00.000Z',
  Machine_Ref: 'In-use-GMK1',
  Standard: 'STD-1',
  Feeder: 'F1',
  Comment: 'live note',
})

describe('buildCylinderEditPayload concurrency guard', () => {
  it('preserves live swap/inspection fields when the user did not edit them', () => {
    const payload = buildCylinderEditPayload(liveCylinder(), openedSnapshot(), openedSnapshot())

    expect(payload.Last_Check_Date).toBe('2026-12-01')
    expect(payload.Last_Check_At).toBe('2026-12-01T09:30:00.000Z')
    expect(payload.Status_Now).toBe('WAIT_SERVICE')
    expect(payload.NewMC).toBe('MC-LIVE')
    expect(payload.Location).toBe('GK3')
    expect(payload.Serial_NOW).toBe('SN-LIVE')
    expect(payload.Machine_Ref).toBe('In-use-GMK3')
  })

  it('writes a guard field only when the user actually changed it', () => {
    const edited = { ...openedSnapshot(), Location: 'GK4' }
    const payload = buildCylinderEditPayload(liveCylinder(), edited, openedSnapshot())

    expect(payload.Location).toBe('GK4')
    expect(payload.Status_Now).toBe('WAIT_SERVICE')
    expect(payload.Last_Check_Date).toBe('2026-12-01')
    expect(payload.Serial_NOW).toBe('SN-LIVE')
  })

  it('writes normal editable fields when changed and keeps untouched live values', () => {
    const edited = { ...openedSnapshot(), Feeder: 'F9' }
    const payload = buildCylinderEditPayload(liveCylinder(), edited, openedSnapshot())

    expect(payload.Feeder).toBe('F9')
    expect(payload.Standard).toBe('STD-1')
    expect(payload.Comment).toBe('live note')
  })

  it('falls back to live guard values when the modal snapshot lacks the field', () => {
    const partialInitial = { id: 'cyl-1' }
    const payload = buildCylinderEditPayload(liveCylinder(), openedSnapshot(), partialInitial)

    for (const field of CYLINDER_CONCURRENT_GUARD_FIELDS) {
      expect(payload[field]).toBe(liveCylinder()[field])
    }
  })

  it('keeps live columns that the edit form does not render', () => {
    const live = { ...liveCylinder(), Hidden_Column: 'keep-me' }
    const payload = buildCylinderEditPayload(live, openedSnapshot(), openedSnapshot())

    expect(payload.Hidden_Column).toBe('keep-me')
    expect(payload.id).toBe('cyl-1')
  })

  it('A16: preserves concurrently updated ImageUrl stored inside Comment when D1 live row lacks ImageUrl column', () => {
    const live = {
      ...liveCylinder(),
      Comment: 'live note\nImageUrl: https://example.com/new.jpg',
    }
    delete live.ImageUrl
    const initial = { ...openedSnapshot(), ImageUrl: 'https://example.com/old.jpg' }
    const form = { ...initial, Feeder: 'F9' }
    const payload = buildCylinderEditPayload(live, form, initial)

    expect(payload.Feeder).toBe('F9')
    expect(payload.ImageUrl).toBe('https://example.com/new.jpg')
  })
})
