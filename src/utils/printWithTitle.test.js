import { describe, it, expect, vi, afterEach } from 'vitest'
import { printWithDocumentTitle } from './printWithTitle'

describe('printWithDocumentTitle (REPORTS-2 shared helper)', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('keeps the PDF filename title until afterprint fires, then restores and clears the timer', () => {
    document.title = 'Original Title'
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')

    printWithDocumentTitle('report-2026-12-22')

    expect(printSpy).toHaveBeenCalledTimes(1)
    expect(document.title).toBe('report-2026-12-22')

    window.dispatchEvent(new Event('afterprint'))
    expect(document.title).toBe('Original Title')
    expect(clearTimeoutSpy).toHaveBeenCalled()
  })

  it('restores document.title after 60s fallback when afterprint never fires', () => {
    vi.useFakeTimers()
    document.title = 'Original Title'
    vi.spyOn(window, 'print').mockImplementation(() => {})

    printWithDocumentTitle('report-fallback')

    expect(document.title).toBe('report-fallback')
    vi.advanceTimersByTime(59999)
    expect(document.title).toBe('report-fallback')
    vi.advanceTimersByTime(1)
    expect(document.title).toBe('Original Title')
  })
})
