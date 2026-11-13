import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  extractCurrentDocumentStyles,
  buildDesktopViewerHtml,
  openInDesktopPrintWindow,
} from './pdfDesktopViewer'

describe('pdfDesktopViewer module', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('builds full Desktop View HTML with viewport meta and paper sheet wrapper', () => {
    const html = buildDesktopViewerHtml({
      title: 'รายงานเครื่องจักร MC-01',
      contentHtml: '<div id="test-report">เนื้อหารายงาน</div>',
      orientation: 'portrait',
      docNo: 'MC-2026-001',
      pageSize: 'A4',
    })

    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('name="viewport" content="width=1200')
    expect(html).toContain('รายงานเครื่องจักร MC-01')
    expect(html).toContain('MC-2026-001')
    expect(html).toContain('<div id="test-report">เนื้อหารายงาน</div>')
    expect(html).toContain('desktop-paper-sheet')
    expect(html).toContain('width: 210mm;')
  })

  it('sets landscape dimensions when orientation is landscape', () => {
    const html = buildDesktopViewerHtml({
      title: 'รายงานรายเดือน',
      contentHtml: '<div>ตารางไทม์ไลน์</div>',
      orientation: 'landscape',
    })

    expect(html).toContain('width: 297mm;')
    expect(html).toContain('min-height: 210mm;')
  })

  it('handles empty content gracefully in openInDesktopPrintWindow', () => {
    const res = openInDesktopPrintWindow('')
    expect(res).toBeNull()
  })

  it('opens new window and writes HTML content when valid target provided', () => {
    const mockDocument = {
      open: vi.fn(),
      write: vi.fn(),
      close: vi.fn(),
    }
    const mockWindow = {
      document: mockDocument,
    }
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(mockWindow)

    const dummyEl = document.createElement('div')
    dummyEl.innerHTML = '<h1>ใบสั่งงาน</h1>'

    const opened = openInDesktopPrintWindow(dummyEl, {
      title: 'ใบสั่งงาน WO-101',
      docNo: 'WO-101',
    })

    expect(openSpy).toHaveBeenCalledWith(
      '',
      '_blank',
      expect.stringContaining('width=1280')
    )
    expect(mockDocument.open).toHaveBeenCalled()
    expect(mockDocument.write).toHaveBeenCalledWith(expect.stringContaining('ใบสั่งงาน WO-101'))
    expect(mockDocument.close).toHaveBeenCalled()
    expect(opened).toBe(mockWindow)
  })

  it('extractCurrentDocumentStyles handles sheet read errors gracefully', () => {
    const css = extractCurrentDocumentStyles()
    expect(typeof css).toBe('string')
  })

  it('includes Section Picker, Section Reorder, and Page Layout modals & toolbar buttons', () => {
    const html = buildDesktopViewerHtml({
      title: 'ใบรายงานผลตรวจเช็คศูนย์เข็ม',
      contentHtml: '<div data-pdf-section="sec-0" data-section-title="ข้อมูลทั่วไป">เนื้อหา 1</div><div data-pdf-section="sec-1" data-section-title="รายการตรวจเช็ค">เนื้อหา 2</div>',
      docNo: 'CS-001',
      orientation: 'portrait',
    })

    // Toolbar buttons
    expect(html).toContain('id="btn-open-picker"')
    expect(html).toContain('📋 เลือกหัวข้อ')
    expect(html).toContain('id="btn-open-reorder"')
    expect(html).toContain('⚙️ จัดลำดับหัวข้อ')
    expect(html).toContain('id="btn-open-layout"')
    expect(html).toContain('📄 จัดการหน้ากระดาษ')

    // Modals
    expect(html).toContain('id="modal-section-picker"')
    expect(html).toContain('id="modal-section-reorder"')
    expect(html).toContain('id="modal-page-layout"')

    // Page layout controls
    expect(html).toContain('id="btn-orient-portrait"')
    expect(html).toContain('id="btn-orient-landscape"')
    expect(html).toContain('id="chk-page-guides"')
    expect(html).toContain('id="page-breaks-container"')

    // JavaScript logic
    expect(html).toContain('function initSections')
    expect(html).toContain('function moveSection')
    expect(html).toContain('function setOrientation')
    expect(html).toContain('function togglePageGuides')
  })
})
