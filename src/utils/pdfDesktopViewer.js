/**
 * Utility for opening printable PDF report elements in a dedicated Desktop View window.
 *
 * Forces desktop viewport (<meta name="viewport" content="width=1200, ...">) so mobile,
 * tablet, and desktop browsers render the document in exact desktop proportions with
 * high-resolution font rendering, zero column crushing, and instant print capability.
 */

import { buildReportFilename } from '../components/ui/reportTheme'

/**
 * Extracts all CSS rules from the current document to ensure 100% style fidelity.
 * @returns {string} Combined CSS string
 */
export function extractCurrentDocumentStyleParts() {
  if (typeof document === 'undefined') return { importsCss: '', rulesCss: '' }
  let importsCss = ''
  let rulesCss = ''

  try {
    const sheets = Array.from(document.styleSheets || [])
    for (const sheet of sheets) {
      try {
        if (sheet.cssRules) {
          for (const rule of Array.from(sheet.cssRules)) {
            const text = String(rule.cssText || '')
            if (text.trimStart().startsWith('@import')) {
              importsCss += text + '\n'
            } else {
              rulesCss += text + '\n'
            }
          }
        }
      } catch {
        // Cross-origin stylesheet access restriction - fallback to @import
        if (sheet.href) {
          importsCss += `@import url("${sheet.href}");\n`
        }
      }
    }
  } catch (err) {
    console.warn('[pdfDesktopViewer] Style extraction warning:', err)
  }

  return { importsCss, rulesCss }
}

export function extractCurrentDocumentStyles() {
  const { importsCss, rulesCss } = extractCurrentDocumentStyleParts()
  return `${importsCss}${rulesCss}`
}

/**
 * Builds a standalone Desktop View HTML document for previewing and printing.
 *
 * @param {object} params
 * @param {string} params.title - Document title (e.g. 'รายงานสรุปผลการดำเนินงาน')
 * @param {string} params.contentHtml - The HTML content of the printable document
 * @param {string} [params.orientation='portrait'] - 'portrait' | 'landscape'
 * @param {string} [params.docNo=''] - Document/Reference number
 * @param {string} [params.pageSize='A4'] - 'A4' | 'Letter'
 * @param {string} [params.customCss=''] - Additional custom CSS
 * @returns {string} Full HTML document string
 */
function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function buildDesktopViewerHtml({
  title = 'รายงานระบบ CMMS',
  contentHtml = '',
  orientation = 'portrait',
  docNo = '',
  pageSize = 'A4',
  customCss = '',
}) {
  const isLandscape = orientation === 'landscape'
  const safeOrientation = isLandscape ? 'landscape' : 'portrait'
  const safePageSize = pageSize === 'Letter' ? 'Letter' : 'A4'
  const safeTitle = escapeHtml(title)
  const safeDocNo = escapeHtml(docNo)
  const targetWidth = isLandscape ? '297mm' : '210mm'
  const targetMinHeight = isLandscape ? '210mm' : '297mm'
  const { importsCss, rulesCss } = extractCurrentDocumentStyleParts()

  return `<!DOCTYPE html>
<html lang="th" class="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=1200, initial-scale=0.85, maximum-scale=3.0, user-scalable=yes">
  <title>${safeTitle}${safeDocNo ? ` [${safeDocNo}]` : ''} - TextileOps CMMS</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@300;400;500;600;700;800;900&family=Noto+Sans+Thai:wght@400;600;700;800;900&display=swap" rel="stylesheet">
  <style>
    ${importsCss}
    /* ── BASE SYSTEM & RESET ── */
    *, *::before, *::after {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      background-color: #0f172a;
      color: #0f172a;
      font-family: 'Sarabun', 'Noto Sans Thai', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }

    /* ── EXTRACTED APPLICATION STYLES (Tailwind, Utilities, Theme) ── */
    ${rulesCss}

    /* ── ADDITIONAL CUSTOM STYLES ── */
    ${customCss}

    /* ── DESKTOP TOOLBAR (Screen Only) ── */
    #desktop-viewer-toolbar {
      position: sticky;
      top: 0;
      left: 0;
      right: 0;
      z-index: 9999;
      background: rgba(15, 23, 42, 0.95);
      border-bottom: 1px solid rgba(51, 65, 85, 0.8);
      backdrop-filter: blur(12px);
      padding: 10px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
      color: #ffffff;
      min-width: 1000px;
      overflow-x: auto;
    }
    .toolbar-brand {
      display: flex;
      align-items: center;
      gap: 10px;
      shrink: 0;
    }
    .toolbar-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      background: rgba(37, 99, 235, 0.2);
      border: 1px solid rgba(59, 130, 246, 0.4);
      color: #93c5fd;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 800;
      white-space: nowrap;
    }
    .toolbar-title {
      font-size: 14px;
      font-weight: 800;
      color: #ffffff;
      margin: 0;
      white-space: nowrap;
    }
    .doc-badge {
      font-family: monospace;
      font-size: 11px;
      color: #94a3b8;
      background: #1e293b;
      padding: 2px 8px;
      border-radius: 6px;
      border: 1px solid #334155;
      white-space: nowrap;
    }
    .toolbar-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      shrink: 0;
    }
    .toolbar-divider {
      width: 1px;
      height: 24px;
      background: rgba(71, 85, 105, 0.6);
      margin: 0 4px;
    }
    .btn-action {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 7px 13px;
      border-radius: 9px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      border: none;
      transition: all 0.15s ease;
      text-decoration: none;
      white-space: nowrap;
      user-select: none;
    }
    .btn-action:hover {
      transform: translateY(-1px);
    }
    .btn-action:active {
      transform: translateY(0);
    }
    .btn-print {
      background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
      color: #ffffff;
      box-shadow: 0 4px 12px rgba(37, 99, 235, 0.35);
    }
    .btn-print:hover {
      background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%);
    }
    .btn-secondary {
      background: #1e293b;
      color: #cbd5e1;
      border: 1px solid #334155;
    }
    .btn-secondary:hover {
      background: #334155;
      color: #ffffff;
    }
    .btn-tool {
      background: rgba(30, 41, 59, 0.9);
      color: #e2e8f0;
      border: 1px solid #475569;
    }
    .btn-tool:hover {
      background: #334155;
      border-color: #60a5fa;
      color: #ffffff;
    }
    .btn-tool .badge-count {
      padding: 1px 6px;
      border-radius: 9999px;
      font-size: 11px;
      background: rgba(59, 130, 246, 0.25);
      color: #93c5fd;
      border: 1px solid rgba(96, 165, 250, 0.4);
      font-weight: 800;
    }
    .btn-close {
      background: #ef4444;
      color: #ffffff;
    }
    .btn-close:hover {
      background: #dc2626;
    }

    /* ── MODALS & DRAWERS (Screen Only) ── */
    #desktop-modal-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.75);
      backdrop-filter: blur(8px);
      z-index: 10000;
      align-items: center;
      justify-content: center;
      padding: 20px;
      box-sizing: border-box;
    }
    #desktop-modal-backdrop.active {
      display: flex;
    }
    .desktop-modal {
      display: none;
      background: #1e293b;
      color: #f8fafc;
      border: 1px solid #334155;
      border-radius: 18px;
      width: 100%;
      max-width: 580px;
      max-height: 85vh;
      box-shadow: 0 25px 60px -15px rgba(0, 0, 0, 0.7);
      flex-direction: column;
      overflow: hidden;
      animation: modalFadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .desktop-modal.active {
      display: flex;
    }
    @keyframes modalFadeIn {
      from { opacity: 0; transform: scale(0.96) translateY(10px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }
    .desktop-modal-header {
      padding: 16px 20px;
      border-bottom: 1px solid #334155;
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: #0f172a;
    }
    .modal-title-wrap {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .modal-icon {
      font-size: 24px;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 40px;
      background: rgba(30, 41, 59, 0.8);
      border: 1px solid #334155;
      border-radius: 12px;
    }
    .modal-title {
      font-size: 15px;
      font-weight: 800;
      color: #ffffff;
      margin: 0;
    }
    .modal-subtitle {
      font-size: 11px;
      color: #94a3b8;
      margin: 2px 0 0;
    }
    .modal-close-btn {
      background: transparent;
      border: none;
      color: #94a3b8;
      font-size: 18px;
      cursor: pointer;
      padding: 6px;
      border-radius: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s;
    }
    .modal-close-btn:hover {
      background: #334155;
      color: #ffffff;
    }
    .modal-quick-bar {
      padding: 10px 20px;
      background: #172236;
      border-bottom: 1px solid #334155;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 12px;
    }
    .quick-btn {
      background: #0f172a;
      border: 1px solid #334155;
      color: #cbd5e1;
      padding: 4px 10px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.15s;
    }
    .quick-btn:hover {
      background: #334155;
      color: #ffffff;
      border-color: #475569;
    }
    .quick-summary {
      color: #94a3b8;
      font-size: 11px;
      font-weight: 600;
    }
    .quick-hint {
      color: #94a3b8;
      font-size: 11px;
    }
    .desktop-modal-body {
      padding: 16px 20px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 12px;
      flex: 1;
    }
    .desktop-modal-footer {
      padding: 12px 20px;
      border-top: 1px solid #334155;
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 10px;
      background: #0f172a;
    }

    /* Modal List Items */
    .section-item-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 14px;
      background: #0f172a;
      border: 1px solid #334155;
      border-radius: 10px;
      transition: all 0.15s;
    }
    .section-item-row:hover {
      border-color: #475569;
      background: #131d31;
    }
    .section-item-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1;
    }
    .section-idx-badge {
      font-size: 10px;
      font-weight: 800;
      color: #64748b;
      background: #1e293b;
      padding: 2px 6px;
      border-radius: 6px;
      border: 1px solid #334155;
      min-width: 22px;
      text-align: center;
    }
    .section-item-title {
      font-size: 12.5px;
      font-weight: 700;
      color: #f1f5f9;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .section-checkbox {
      width: 17px;
      height: 17px;
      cursor: pointer;
      accent-color: #3b82f6;
    }
    .reorder-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .btn-move {
      width: 28px;
      height: 28px;
      padding: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #1e293b;
      border: 1px solid #334155;
      color: #94a3b8;
      border-radius: 6px;
      cursor: pointer;
      font-size: 12px;
      transition: all 0.15s;
    }
    .btn-move:hover:not(:disabled) {
      background: #2563eb;
      color: #ffffff;
      border-color: #3b82f6;
    }
    .btn-move:disabled {
      opacity: 0.3;
      cursor: not-allowed;
    }

    /* Page Layout Modal Controls */
    .setting-group {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 12px;
      background: #0f172a;
      border: 1px solid #334155;
      border-radius: 12px;
    }
    .setting-label {
      font-size: 12px;
      font-weight: 800;
      color: #93c5fd;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .setting-desc {
      font-size: 11px;
      color: #94a3b8;
      margin: 0;
    }
    .btn-group-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .margin-row {
      grid-template-columns: 1fr 1fr 1fr;
    }
    .layout-toggle-btn {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 10px;
      background: #1e293b;
      border: 1px solid #334155;
      border-radius: 8px;
      color: #cbd5e1;
      cursor: pointer;
      font-size: 12px;
      font-weight: 700;
      transition: all 0.15s;
      gap: 2px;
    }
    .layout-toggle-btn:hover {
      border-color: #60a5fa;
      color: #ffffff;
    }
    .layout-toggle-btn.active {
      background: rgba(37, 99, 235, 0.25);
      border-color: #3b82f6;
      color: #93c5fd;
    }
    .layout-toggle-btn .sub-label {
      font-size: 10px;
      font-weight: 500;
      color: #64748b;
    }
    .layout-toggle-btn.active .sub-label {
      color: #60a5fa;
    }
    .toggle-checkbox-row {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      cursor: pointer;
    }
    .toggle-checkbox-row input {
      margin-top: 3px;
      accent-color: #3b82f6;
      width: 16px;
      height: 16px;
    }
    .toggle-main-text {
      font-size: 12px;
      font-weight: 700;
      color: #f1f5f9;
    }
    .toggle-sub-text {
      font-size: 11px;
      color: #94a3b8;
      margin: 2px 0 0;
    }
    .break-items-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-height: 160px;
      overflow-y: auto;
      padding-right: 4px;
    }
    .break-item-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 10px;
      background: #1e293b;
      border-radius: 6px;
      font-size: 11.5px;
    }

    /* Page Break Guides */
    .page-break-before {
      break-before: page !important;
      page-break-before: always !important;
    }
    .page-break-guide {
      position: absolute;
      left: 0;
      right: 0;
      border-top: 2px dashed #0284c7;
      z-index: 40;
      pointer-events: none;
    }
    .page-break-guide-label {
      position: absolute;
      right: 12px;
      top: -11px;
      background: #0284c7;
      color: #ffffff;
      font-size: 9.5px;
      font-weight: 800;
      padding: 1px 8px;
      border-radius: 9999px;
      letter-spacing: 0.5px;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
    }

    /* ── CANVAS & PAPER PRESENTATION ── */
    #desktop-viewer-canvas {
      padding: 32px 20px 60px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      min-width: 1200px;
      min-height: calc(100vh - 60px);
      box-sizing: border-box;
      background: #0f172a;
    }
    .desktop-paper-sheet {
      width: ${targetWidth};
      min-width: ${targetWidth};
      max-width: ${targetWidth};
      min-height: ${targetMinHeight};
      background: #ffffff;
      color: #0f172a;
      box-shadow: 0 25px 60px -15px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.05);
      border-radius: 4px;
      position: relative;
      overflow: visible;
      transform-origin: top center;
      transition: transform 0.2s ease;
    }

    /* ── PRINT MEDIA RULES ── */
    @media print {
      html, body {
        background: #ffffff !important;
        color: #000000 !important;
        margin: 0 !important;
        padding: 0 !important;
        overflow: visible !important;
        font-family: 'Sarabun', 'Noto Sans Thai', sans-serif !important;
      }
      body * {
        visibility: hidden !important;
      }
      #desktop-viewer-canvas,
      #desktop-viewer-canvas * {
        visibility: visible !important;
      }
      #desktop-viewer-toolbar {
        display: none !important;
      }
      #desktop-viewer-canvas {
        display: block !important;
        padding: 0 !important;
        margin: 0 !important;
        min-width: 0 !important;
        min-height: 0 !important;
        background: #ffffff !important;
      }
      .desktop-paper-sheet {
        position: static !important;
        display: block !important;
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        min-height: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        box-shadow: none !important;
        border: none !important;
        border-radius: 0 !important;
        background: #ffffff !important;
        color: #000000 !important;
        transform: none !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      table {
        page-break-inside: auto;
      }
      tr {
        page-break-inside: avoid;
        page-break-after: auto;
      }
      thead {
        display: table-header-group;
      }
      @page {
        size: ${safePageSize} ${safeOrientation};
        margin: 12mm 10mm;
      }
    }
  </style>
</head>
<body>
  <!-- ── FLOATING TOP ACTION BAR ── -->
  <header id="desktop-viewer-toolbar">
    <div class="toolbar-brand">
      <span class="toolbar-badge">🖥️ Desktop Layout</span>
      <h1 class="toolbar-title">${safeTitle}</h1>
      ${safeDocNo ? `<span class="doc-badge">${safeDocNo}</span>` : ''}
    </div>

    <div class="toolbar-actions">
      <button type="button" class="btn-action btn-secondary" onclick="toggleZoom(0.85)">🔍 85%</button>
      <button type="button" class="btn-action btn-secondary" onclick="toggleZoom(1.0)">🔍 100%</button>
      <button type="button" class="btn-action btn-secondary" onclick="toggleZoom(1.15)">🔍 115%</button>

      <div class="toolbar-divider"></div>

      <!-- 1) เลือกหัวข้อการพิมพ์ -->
      <button type="button" class="btn-action btn-tool" id="btn-open-picker" onclick="openModal('section-picker')" title="เลือกหัวข้อที่ต้องการให้ออกในรายงาน หรือซ่อนหัวข้อที่ไม่ต้องการ">
        <span>📋 เลือกหัวข้อ</span>
        <span class="badge-count" id="toolbar-section-count">(...)</span>
      </button>

      <!-- 2) จัดลำดับหัวข้อการพิมพ์ -->
      <button type="button" class="btn-action btn-tool" id="btn-open-reorder" onclick="openModal('section-reorder')" title="สลับลำดับการแสดงผลของหัวข้อในเอกสาร">
        <span>⚙️ จัดลำดับหัวข้อ</span>
      </button>

      <!-- 3) จัดการหน้ากระดาษ -->
      <button type="button" class="btn-action btn-tool" id="btn-open-layout" onclick="openModal('page-layout')" title="ตั้งค่าแนวตั้ง/แนวนอน ระยะขอบ และการแบ่งหน้า">
        <span>📄 จัดการหน้ากระดาษ</span>
      </button>

      <div class="toolbar-divider"></div>

      <button type="button" class="btn-action btn-print" onclick="window.print()">
        🖨️ พิมพ์เอกสาร / บันทึก PDF (<span id="toolbar-page-size">${safePageSize}</span>)
      </button>
      <button type="button" class="btn-action btn-close" onclick="window.close()">
        ✕ ปิดหน้าต่าง
      </button>
    </div>
  </header>

  <!-- ── MODAL CONTAINER (Backdrop) ── -->
  <div id="desktop-modal-backdrop" onclick="handleBackdropClick(event)">
    <!-- ── 1. MODAL: เลือกหัวข้อการพิมพ์ ── -->
    <div id="modal-section-picker" class="desktop-modal" role="dialog" aria-modal="true">
      <div class="desktop-modal-header">
        <div class="modal-title-wrap">
          <span class="modal-icon">📋</span>
          <div>
            <h3 class="modal-title">เลือกหัวข้อการพิมพ์</h3>
            <p class="modal-subtitle">ติ๊กเลือกหัวข้อที่ต้องการให้ออกในรายงาน หรือซ่อนหัวข้อที่ไม่ต้องการ</p>
          </div>
        </div>
        <button type="button" class="modal-close-btn" onclick="closeModal()">✕</button>
      </div>

      <div class="modal-quick-bar">
        <div style="display: flex; gap: 8px;">
          <button type="button" class="quick-btn" onclick="selectAllSections(true)">☑ พิมพ์ทั้งหมด</button>
          <button type="button" class="quick-btn" onclick="selectAllSections(false)">☐ ซ่อนทั้งหมด</button>
        </div>
        <span class="quick-summary" id="picker-summary-text">เลือก 0 จาก 0 หัวข้อ</span>
      </div>

      <div class="desktop-modal-body" id="picker-items-container">
        <!-- Rendered by JS -->
      </div>

      <div class="desktop-modal-footer">
        <button type="button" class="btn-action btn-print" onclick="closeModal()">ตกลง / พร้อมพิมพ์</button>
      </div>
    </div>

    <!-- ── 2. MODAL: จัดลำดับหัวข้อการพิมพ์ ── -->
    <div id="modal-section-reorder" class="desktop-modal" role="dialog" aria-modal="true">
      <div class="desktop-modal-header">
        <div class="modal-title-wrap">
          <span class="modal-icon">⚙️</span>
          <div>
            <h3 class="modal-title">จัดลำดับหัวข้อการพิมพ์</h3>
            <p class="modal-subtitle">ปรับเลื่อนลำดับหัวข้อขึ้น-ลง เพื่อให้เอกสารเรียงตามลำดับที่ต้องการ</p>
          </div>
        </div>
        <button type="button" class="modal-close-btn" onclick="closeModal()">✕</button>
      </div>

      <div class="modal-quick-bar">
        <button type="button" class="quick-btn" onclick="resetSectionOrder()">↺ รีเซ็ตลำดับเดิม</button>
        <span class="quick-hint">กดปุ่ม ▲ เลื่อนขึ้น หรือ ▼ เลื่อนลง</span>
      </div>

      <div class="desktop-modal-body" id="reorder-items-container">
        <!-- Rendered by JS -->
      </div>

      <div class="desktop-modal-footer">
        <button type="button" class="btn-action btn-print" onclick="closeModal()">เสร็จสิ้น</button>
      </div>
    </div>

    <!-- ── 3. MODAL: จัดการหน้ากระดาษ ── -->
    <div id="modal-page-layout" class="desktop-modal" role="dialog" aria-modal="true">
      <div class="desktop-modal-header">
        <div class="modal-title-wrap">
          <span class="modal-icon">📄</span>
          <div>
            <h3 class="modal-title">จัดการหน้ากระดาษ (Page Layout)</h3>
            <p class="modal-subtitle">ตั้งค่าทิศทาง ระยะขอบ และกำหนดจุดขึ้นหน้าใหม่เพื่อความสวยงาม</p>
          </div>
        </div>
        <button type="button" class="modal-close-btn" onclick="closeModal()">✕</button>
      </div>

      <div class="desktop-modal-body">
        <!-- ทิศทางกระดาษ -->
        <div class="setting-group">
          <label class="setting-label">📐 ทิศทางหน้ากระดาษ (Orientation)</label>
          <div class="btn-group-row">
            <button type="button" class="layout-toggle-btn ${!isLandscape ? 'active' : ''}" id="btn-orient-portrait" onclick="setOrientation('portrait')">
              <span>📄 แนวตั้ง (Portrait)</span>
              <span class="sub-label">210 × 297 mm</span>
            </button>
            <button type="button" class="layout-toggle-btn ${isLandscape ? 'active' : ''}" id="btn-orient-landscape" onclick="setOrientation('landscape')">
              <span>📑 แนวนอน (Landscape)</span>
              <span class="sub-label">297 × 210 mm</span>
            </button>
          </div>
        </div>

        <!-- ระยะขอบกระดาษ -->
        <div class="setting-group">
          <label class="setting-label">📏 ระยะขอบกระดาษ (Margins)</label>
          <div class="btn-group-row margin-row">
            <button type="button" class="layout-toggle-btn" id="btn-margin-compact" onclick="setMargin('compact')">
              <span>กระชับ</span>
              <span class="sub-label">6 mm</span>
            </button>
            <button type="button" class="layout-toggle-btn active" id="btn-margin-normal" onclick="setMargin('normal')">
              <span>ปกติ (แนะนำ)</span>
              <span class="sub-label">12 mm</span>
            </button>
            <button type="button" class="layout-toggle-btn" id="btn-margin-wide" onclick="setMargin('wide')">
              <span>กว้าง</span>
              <span class="sub-label">20 mm</span>
            </button>
          </div>
        </div>

        <!-- เส้นไกด์แบ่งหน้า -->
        <div class="setting-group">
          <label class="setting-label">✂️ เส้นบอกระยะแบ่งหน้า A4</label>
          <label class="toggle-checkbox-row">
            <input type="checkbox" id="chk-page-guides" onchange="togglePageGuides(this.checked)">
            <div>
              <span class="toggle-main-text">แสดงเส้นกะระยะแบ่งหน้ากระดาษ A4 บนหน้าจอ</span>
              <p class="toggle-sub-text">ช่วยให้มองเห็นล่วงหน้าทันทีว่าจุดตัดหน้ากระดาษแต่ละหน้าจะตกอยู่ที่ใด</p>
            </div>
          </label>
        </div>

        <!-- บังคับขึ้นหน้าใหม่ก่อนหัวข้อนี้ -->
        <div class="setting-group">
          <label class="setting-label">📑 บังคับขึ้นหน้าใหม่ (Page Break Before)</label>
          <p class="setting-desc">เลือกหัวข้อที่ต้องการให้ขึ้นหน้าใหม่เสมอ เพื่อไม่ให้ตารางหรือรูปถูกตัดแบ่งครึ่งหน้า</p>
          <div class="break-items-list" id="page-breaks-container">
            <!-- Rendered by JS -->
          </div>
        </div>
      </div>

      <div class="desktop-modal-footer">
        <button type="button" class="btn-action btn-print" onclick="closeModal()">บันทึกการตั้งค่า</button>
      </div>
    </div>
  </div>

  <!-- ── DESKTOP PROPORTIONAL PAPER CANVAS ── -->
  <main id="desktop-viewer-canvas">
    <div id="paper-root" class="desktop-paper-sheet">
      ${contentHtml}
    </div>
  </main>

  <script>
    var currentOrientation = '${safeOrientation}';
    var currentMargin = 'normal';
    var currentScale = 1.0;
    var showGuides = false;
    var currentSections = [];
    var originalOrderElements = [];

    function toggleZoom(scale) {
      currentScale = scale;
      var paper = document.getElementById('paper-root');
      if (paper) {
        paper.style.transform = 'scale(' + scale + ')';
      }
    }

    function openModal(modalId) {
      var backdrop = document.getElementById('desktop-modal-backdrop');
      if (!backdrop) return;
      var modals = backdrop.querySelectorAll('.desktop-modal');
      modals.forEach(function(m) { m.classList.remove('active'); });

      var target = document.getElementById('modal-' + modalId);
      if (target) {
        target.classList.add('active');
        backdrop.classList.add('active');
      }

      if (modalId === 'section-picker') renderPickerList();
      if (modalId === 'section-reorder') renderReorderList();
      if (modalId === 'page-layout') renderPageBreaksList();
    }

    function closeModal() {
      var backdrop = document.getElementById('desktop-modal-backdrop');
      if (backdrop) {
        backdrop.classList.remove('active');
        var modals = backdrop.querySelectorAll('.desktop-modal');
        modals.forEach(function(m) { m.classList.remove('active'); });
      }
    }

    function handleBackdropClick(event) {
      if (event.target && event.target.id === 'desktop-modal-backdrop') {
        closeModal();
      }
    }

    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') closeModal();
    });

    function getElementTitle(el, idx) {
      var heading = el.querySelector('h2, h3, h4, [class*="PdfSectionHeading"], [class*="font-bold"]');
      if (heading && heading.innerText && heading.innerText.trim()) {
        var text = heading.innerText.trim().replace(/[\\r\\n\\t]+/g, ' ');
        if (text.length > 50) text = text.slice(0, 50) + '...';
        return text;
      }
      return 'หัวข้อส่วนที่ ' + (idx + 1);
    }

    function initSections() {
      var paper = document.getElementById('paper-root');
      if (!paper) return;

      var explicit = Array.from(paper.querySelectorAll('[data-pdf-section]'));
      if (explicit.length > 0) {
        currentSections = explicit.map(function(el, idx) {
          var key = el.getAttribute('data-pdf-section') || ('sec-' + idx);
          var title = el.getAttribute('data-section-title') || getElementTitle(el, idx);
          var isVisible = el.style.display !== 'none' && !el.classList.contains('hidden');
          return {
            el: el,
            key: key,
            title: title,
            visible: isVisible,
            breakBefore: el.classList.contains('page-break-before')
          };
        });
      } else {
        var container = paper.querySelector('.space-y-3') || paper;
        var candidates = Array.from(container.children).filter(function(child) {
          return !child.classList.contains('absolute') && child.id !== 'pdf-decorative-line';
        });
        currentSections = candidates.map(function(el, idx) {
          var key = 'auto-sec-' + idx;
          var title = getElementTitle(el, idx);
          el.setAttribute('data-pdf-section', key);
          el.setAttribute('data-section-title', title);
          var isVisible = el.style.display !== 'none' && !el.classList.contains('hidden');
          return {
            el: el,
            key: key,
            title: title,
            visible: isVisible,
            breakBefore: false
          };
        });
      }

      originalOrderElements = currentSections.map(function(s) { return s.el; });
      updateToolbarCounter();
    }

    function updateToolbarCounter() {
      var total = currentSections.length;
      var active = currentSections.filter(function(s) { return s.visible; }).length;
      var badge = document.getElementById('toolbar-section-count');
      if (badge) {
        badge.innerText = '(' + active + '/' + total + ')';
      }
      var sumText = document.getElementById('picker-summary-text');
      if (sumText) {
        sumText.innerText = 'เลือก ' + active + ' จาก ' + total + ' หัวข้อ';
      }
    }

    function renderPickerList() {
      var container = document.getElementById('picker-items-container');
      if (!container) return;
      container.innerHTML = '';

      currentSections.forEach(function(item, idx) {
        var row = document.createElement('div');
        row.className = 'section-item-row';

        var left = document.createElement('div');
        left.className = 'section-item-left';

        var badge = document.createElement('span');
        badge.className = 'section-idx-badge';
        badge.innerText = '#' + (idx + 1);

        var title = document.createElement('span');
        title.className = 'section-item-title';
        title.innerText = item.title;

        left.appendChild(badge);
        left.appendChild(title);

        var chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.className = 'section-checkbox';
        chk.checked = item.visible;
        chk.onchange = function() {
          toggleSection(idx, chk.checked);
        };

        row.appendChild(left);
        row.appendChild(chk);
        container.appendChild(row);
      });
      updateToolbarCounter();
    }

    function toggleSection(idx, visible) {
      if (!currentSections[idx]) return;
      currentSections[idx].visible = visible;
      var el = currentSections[idx].el;
      if (visible) {
        el.style.display = '';
        el.classList.remove('hidden');
      } else {
        el.style.display = 'none';
      }
      updateToolbarCounter();
      updatePageGuides();
    }

    function selectAllSections(allVisible) {
      currentSections.forEach(function(item, idx) {
        toggleSection(idx, allVisible);
      });
      renderPickerList();
    }

    function renderReorderList() {
      var container = document.getElementById('reorder-items-container');
      if (!container) return;
      container.innerHTML = '';

      currentSections.forEach(function(item, idx) {
        var row = document.createElement('div');
        row.className = 'section-item-row';

        var left = document.createElement('div');
        left.className = 'section-item-left';

        var badge = document.createElement('span');
        badge.className = 'section-idx-badge';
        badge.innerText = '#' + (idx + 1);

        var title = document.createElement('span');
        title.className = 'section-item-title';
        title.innerText = item.title;

        left.appendChild(badge);
        left.appendChild(title);

        var actions = document.createElement('div');
        actions.className = 'reorder-actions';

        var btnUp = document.createElement('button');
        btnUp.type = 'button';
        btnUp.className = 'btn-move';
        btnUp.innerHTML = '▲';
        btnUp.title = 'เลื่อนขึ้น';
        btnUp.disabled = idx === 0;
        btnUp.onclick = function() { moveSection(idx, 'up'); };

        var btnDown = document.createElement('button');
        btnDown.type = 'button';
        btnDown.className = 'btn-move';
        btnDown.innerHTML = '▼';
        btnDown.title = 'เลื่อนลง';
        btnDown.disabled = idx === currentSections.length - 1;
        btnDown.onclick = function() { moveSection(idx, 'down'); };

        actions.appendChild(btnUp);
        actions.appendChild(btnDown);

        row.appendChild(left);
        row.appendChild(actions);
        container.appendChild(row);
      });
    }

    function moveSection(index, direction) {
      var targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= currentSections.length) return;

      var currentItem = currentSections[index];
      var targetItem = currentSections[targetIndex];

      var parent = currentItem.el.parentElement;
      if (parent) {
        if (direction === 'up') {
          parent.insertBefore(currentItem.el, targetItem.el);
        } else {
          parent.insertBefore(currentItem.el, targetItem.el.nextSibling);
        }
      }

      var temp = currentSections[index];
      currentSections[index] = currentSections[targetIndex];
      currentSections[targetIndex] = temp;

      renderReorderList();
      renderPickerList();
      renderPageBreaksList();
      updatePageGuides();
    }

    function resetSectionOrder() {
      if (!originalOrderElements.length) return;
      var parent = originalOrderElements[0].parentElement;
      if (!parent) return;

      originalOrderElements.forEach(function(el) {
        parent.appendChild(el);
      });

      currentSections.sort(function(a, b) {
        return originalOrderElements.indexOf(a.el) - originalOrderElements.indexOf(b.el);
      });

      renderReorderList();
      renderPickerList();
      renderPageBreaksList();
      updatePageGuides();
    }

    function setOrientation(orient) {
      currentOrientation = orient;
      var paper = document.getElementById('paper-root');
      var isLand = orient === 'landscape';

      if (isLand) {
        paper.style.width = '297mm';
        paper.style.minWidth = '297mm';
        paper.style.maxWidth = '297mm';
        paper.style.minHeight = '210mm';
        document.getElementById('btn-orient-landscape').classList.add('active');
        document.getElementById('btn-orient-portrait').classList.remove('active');
      } else {
        paper.style.width = '210mm';
        paper.style.minWidth = '210mm';
        paper.style.maxWidth = '210mm';
        paper.style.minHeight = '297mm';
        document.getElementById('btn-orient-portrait').classList.add('active');
        document.getElementById('btn-orient-landscape').classList.remove('active');
      }

      updatePrintStyle();
      updatePageGuides();
    }

    function setMargin(marginType) {
      currentMargin = marginType;
      var paper = document.getElementById('paper-root');

      ['compact', 'normal', 'wide'].forEach(function(m) {
        var btn = document.getElementById('btn-margin-' + m);
        if (btn) {
          if (m === marginType) btn.classList.add('active');
          else btn.classList.remove('active');
        }
      });

      if (marginType === 'compact') {
        paper.style.padding = '8mm';
      } else if (marginType === 'wide') {
        paper.style.padding = '20mm';
      } else {
        paper.style.padding = '12mm 14mm';
      }

      updatePrintStyle();
      updatePageGuides();
    }

    function renderPageBreaksList() {
      var container = document.getElementById('page-breaks-container');
      if (!container) return;
      container.innerHTML = '';

      currentSections.forEach(function(item, idx) {
        var row = document.createElement('label');
        row.className = 'break-item-row';

        var titleSpan = document.createElement('span');
        titleSpan.innerText = '#' + (idx + 1) + ' ' + item.title;

        var chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = item.breakBefore;
        chk.onchange = function() {
          toggleBreakBefore(idx, chk.checked);
        };

        row.appendChild(titleSpan);
        row.appendChild(chk);
        container.appendChild(row);
      });
    }

    function toggleBreakBefore(idx, checked) {
      if (!currentSections[idx]) return;
      currentSections[idx].breakBefore = checked;
      if (checked) {
        currentSections[idx].el.classList.add('page-break-before');
      } else {
        currentSections[idx].el.classList.remove('page-break-before');
      }
      updatePageGuides();
    }

    function togglePageGuides(checked) {
      showGuides = checked;
      updatePageGuides();
    }

    function updatePageGuides() {
      var paper = document.getElementById('paper-root');
      if (!paper) return;

      var existing = paper.querySelectorAll('.page-break-guide');
      existing.forEach(function(g) { g.remove(); });

      if (!showGuides) return;

      var pageHeightMm = currentOrientation === 'landscape' ? 210 : 297;
      var totalHeight = paper.offsetHeight;
      var pageNum = 2;

      while (true) {
        var guide = document.createElement('div');
        guide.className = 'page-break-guide';
        guide.style.top = 'calc(' + pageHeightMm + 'mm * ' + (pageNum - 1) + ')';
        guide.innerHTML = '<span class="page-break-guide-label">✂️ จุดแบ่งหน้ากระดาษ A4 (หน้าที่ ' + pageNum + ')</span>';
        paper.appendChild(guide);

        if (guide.offsetTop > totalHeight) {
          guide.remove();
          break;
        }
        pageNum++;
        if (pageNum > 20) break;
      }
    }

    function updatePrintStyle() {
      var styleEl = document.getElementById('dynamic-print-style');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'dynamic-print-style';
        document.head.appendChild(styleEl);
      }

      var marginCss = currentMargin === 'compact' ? '6mm 6mm' : currentMargin === 'wide' ? '20mm 15mm' : '12mm 10mm';
      var orientCss = currentOrientation;

      styleEl.innerHTML = '@media print { @page { size: ${safePageSize} ' + orientCss + ' !important; margin: ' + marginCss + ' !important; } }';
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initSections);
    } else {
      initSections();
    }
  </script>
</body>
</html>`
}

/**
 * Opens a DOM element or HTML string in a dedicated Desktop Window with A4/Letter desktop proportions.
 *
 * @param {HTMLElement|string} target - The DOM node or raw HTML string of the printable report
 * @param {object} [options]
 * @param {string} [options.title='รายงานระบบ CMMS']
 * @param {string} [options.orientation='portrait'] - 'portrait' | 'landscape'
 * @param {string} [options.docNo='']
 * @param {string} [options.pageSize='A4']
 * @param {string} [options.customCss='']
 * @returns {Window|null} The opened window instance, or null if blocked
 */
export function openInDesktopPrintWindow(target, options = {}) {
  if (typeof window === 'undefined') return null

  let contentHtml = ''
  if (typeof target === 'string') {
    contentHtml = target
  } else if (target && typeof target.outerHTML === 'string') {
    contentHtml = target.outerHTML
  } else if (target && typeof target.innerHTML === 'string') {
    contentHtml = target.innerHTML
  }

  if (!contentHtml.trim()) {
    console.warn('[pdfDesktopViewer] No content provided to openInDesktopPrintWindow')
    return null
  }

  const {
    title = 'รายงานระบบ CMMS',
    orientation = 'portrait',
    docNo = '',
    pageSize = 'A4',
    customCss = '',
  } = options

  const fullHtml = buildDesktopViewerHtml({
    title,
    contentHtml,
    orientation,
    docNo,
    pageSize,
    customCss,
  })

  // Open popup/new tab with wide desktop viewport window dimensions
  let newWindow = null
  try {
    newWindow = window.open('', '_blank', 'width=1280,height=960,menubar=no,toolbar=no,location=no,status=no')
  } catch (err) {
    console.warn('[pdfDesktopViewer] window.open failed:', err)
  }

  if (!newWindow) {
    console.warn('[pdfDesktopViewer] window.open was blocked or not allowed')
    return null
  }

  newWindow.document.open()
  newWindow.document.write(fullHtml)
  newWindow.document.close()

  return newWindow
}
