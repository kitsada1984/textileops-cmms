import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import {
  FormPhotoCard,
  normalizeSerial,
  normalizeMachine,
  NEEDLE_IMAGE_FOLDER,
  parseNeedleImages,
  resolveNeedleCounterDiff,
} from './needleConditionParts.jsx'

// Characterization tests (plan Task 7): lock the extracted parts exactly
// as the in-component versions behaved.

describe('needle condition parts', () => {
  it('keeps the drive folder constant', () => {
    expect(NEEDLE_IMAGE_FOLDER).toBe('สภาพเข็ม')
  })

  it('normalizes serials and machine codes', () => {
    expect(normalizeSerial(' ab 123 ')).toBe('AB123')
    expect(normalizeMachine('da-301m')).toBe('DA301M')
  })

  it('renders the photo with indexed alt text', () => {
    render(
      <FormPhotoCard
        url="https://example.com/needle.jpg"
        onRemove={() => {}}
        onPreview={() => {}}
        index={2}
      />
    )

    expect(screen.getByAltText('Needle condition 2')).toBeInTheDocument()
  })

  it('calls onRemove from the delete button', () => {
    const onRemove = vi.fn()
    render(
      <FormPhotoCard
        url="https://example.com/needle.jpg"
        onRemove={onRemove}
        onPreview={() => {}}
        index={0}
      />
    )

    fireEvent.click(screen.getByTitle('ลบรูปนี้'))
    expect(onRemove).toHaveBeenCalledTimes(1)
  })

  it('shows the placeholder when there is no usable url', () => {
    render(
      <FormPhotoCard url="" onRemove={() => {}} onPreview={() => {}} index={0} />
    )

    expect(screen.getByText('คลิกดูรูป')).toBeInTheDocument()
  })

  it('parses D1 serialized JSON array images and handles string/object/empty inputs uniformly', () => {
    expect(parseNeedleImages('["https://a.jpg","https://b.jpg"]')).toEqual(['https://a.jpg', 'https://b.jpg'])
    expect(parseNeedleImages(['https://a.jpg'])).toEqual(['https://a.jpg'])
    expect(parseNeedleImages('https://solo.jpg')).toEqual(['https://solo.jpg'])
    expect(parseNeedleImages('')).toEqual([])
  })

  it('prefers counter_diff over legacy counter_total when computing cycle difference', () => {
    expect(resolveNeedleCounterDiff({ counter: 2000, counter_prev: 1500, counter_diff: 500, counter_total: 0 })).toBe(500)
    expect(resolveNeedleCounterDiff({ counter: 2000, counter_prev: 1500 })).toBe(500)
    expect(resolveNeedleCounterDiff({ counter: 500, counter_total: 500 })).toBe(500)
  })
})
