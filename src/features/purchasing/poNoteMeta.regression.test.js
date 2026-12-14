import { describe, it, expect } from 'vitest'
import {
  appendPOMetaToNote,
  parsePOMetaFromNote,
  stripHiddenNoteMeta,
  extractHiddenNoteValue,
  getPOImageUrl,
  getPOAppliedItems,
} from './purchaseOrderUtils.jsx'

// Regression (sweep 7 / B12): the note metadata used to be written as
// `Category: ...`-style lines, and every line with one of those prefixes was
// stripped on the next save — so a user note that merely started with a
// reserved label was silently deleted. New writes use one JSON marker line.
describe('PO note metadata marker', () => {
  it('keeps a user note line that starts with a reserved label', () => {
    const note = appendPOMetaToNote(
      'Category: urgent delivery\nPlease call the buyer',
      { category: 'สายพาน', partCode: 'SP-001' }
    )

    expect(note).toContain('Category: urgent delivery')
    expect(note).toContain('Please call the buyer')
    expect(parsePOMetaFromNote(note)).toMatchObject({
      category: 'สายพาน',
      partCode: 'SP-001',
    })
    // The user text stays visible; only the marker is hidden.
    expect(stripHiddenNoteMeta(note)).toBe('Category: urgent delivery\nPlease call the buyer')
  })

  it('migrates legacy metadata lines into the marker without keeping duplicates', () => {
    const legacy = 'Order details\nCategory: สายพาน\nPartCode: SP-001'

    const note = appendPOMetaToNote(legacy, { category: 'สายพาน', partCode: 'SP-001' })

    expect(note).not.toContain('Category: สายพาน')
    expect(note).not.toContain('PartCode: SP-001')
    expect(parsePOMetaFromNote(note)).toMatchObject({ category: 'สายพาน', partCode: 'SP-001' })
    expect(stripHiddenNoteMeta(note)).toBe('Order details')
  })

  it('still reads metadata from a legacy note that has no marker', () => {
    const note = 'Order details\nImageUrl: https://img.test/a.jpg\nInventoryAppliedQty: 4'

    expect(extractHiddenNoteValue(note, 'ImageUrl:')).toBe('https://img.test/a.jpg')
    expect(getPOImageUrl({ Note: note })).toBe('https://img.test/a.jpg')
  })

  it('a legacy line appended after the marker by an older client is newer and wins', () => {
    const withMarker = appendPOMetaToNote('', { appliedItems: '' })
    const mixed = `${withMarker}\nInventoryAppliedItems: {"SP-001":4}`

    expect(getPOAppliedItems({ Note: mixed })).toEqual({ 'SP-001': 4 })
  })

  it('an explicitly cleared field does not fall back to an old note line', () => {
    const legacy = 'Order details\nImageUrl: https://img.test/old.jpg'
    const note = appendPOMetaToNote(legacy, { imageUrl: '' })

    expect(note).not.toContain('https://img.test/old.jpg')
    expect(getPOImageUrl({ Note: note })).toBe('')
  })

  it('hides machine metadata an older client appended after the marker', () => {
    const marker = appendPOMetaToNote('', {
      imageUrl: 'https://img.test/a.jpg',
      category: 'สายพาน',
    })
    const mixed = `${marker}\nImageUrl: https://img.test/a.jpg\nCategory: สายพาน\nInventoryAppliedItems: {"SP-001":4}`

    expect(stripHiddenNoteMeta(mixed)).toBe('')
  })

  it('keeps a user line that looks like a legacy image note when the value differs', () => {
    const note = appendPOMetaToNote('ImageUrl: see the printed label', {
      imageUrl: 'https://img.test/new.jpg',
    })

    expect(note).toContain('ImageUrl: see the printed label')
    expect(getPOImageUrl({ Note: note })).toBe('https://img.test/new.jpg')
  })
})
