import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Image as ImageIcon,
  ExternalLink,
} from 'lucide-react'
import { getDirectImageUrl, getImageFallbackUrls, getFullResolutionImageUrl } from '../../utils/imageUrlUtils'
import { convertHeicDataUrlIfNeeded } from '../../utils/imageFileProcessor'
import { getStatusStyle, buildSelectableItems, resolvePrintHeader } from './pdfPrintMeta'
import { REPORT_COLORS, buildReportFilename } from './reportTheme'
import { openInDesktopPrintWindow } from '../../utils/pdfDesktopViewer'
import { PdfReportCover } from './PdfReportCover'
import { PdfSummaryCards } from './PdfSummaryCards'
import { PdfReportChart } from './PdfReportChart'
import { PdfTopBar } from './PdfTopBar'
import { PdfSectionPicker } from './PdfSectionPicker'
import { PdfDocHeader } from './PdfDocHeader'
import { PdfSignatures } from './PdfSignatures'
import { PdfDataTable } from './PdfDataTable'
import { PdfSectionHeading } from './PdfSectionHeading'



/* ── ATTACHED PHOTO ITEM COMPONENT ───────────────────────────────────────── */
function PdfAttachedPhotoItem({ item, index, totalCount, docAccent }) {
  const [resolvedSrc, setResolvedSrc] = useState('')
  const [error, setError] = useState(false)
  const [fallbackIdx, setFallbackIdx] = useState(0)

  const rawUrl = typeof item === 'object' && item !== null ? (item.url || item.localUrl || item.src) : item
  const caption = typeof item === 'object' && item !== null && item.caption ? item.caption : `รูปถ่ายชิ้นส่วน #${index + 1}`
  const fallbacks = getImageFallbackUrls(rawUrl)
  const fullResUrl = getFullResolutionImageUrl(rawUrl)

  useEffect(() => {
    let active = true
    setError(false)
    setFallbackIdx(0)
    const baseSrc = getDirectImageUrl(rawUrl, 'w1200')
    if (!baseSrc) {
      setResolvedSrc('')
      return
    }
    if (baseSrc.startsWith('data:image/heic') || baseSrc.startsWith('data:image/heif')) {
      convertHeicDataUrlIfNeeded(baseSrc).then((converted) => {
        if (active) setResolvedSrc(converted)
      })
    } else {
      setResolvedSrc(baseSrc)
    }
    return () => {
      active = false
    }
  }, [rawUrl])

  const handleImgError = () => {
    if (fallbackIdx < fallbacks.length - 1) {
      const next = fallbackIdx + 1
      setFallbackIdx(next)
      setResolvedSrc(fallbacks[next])
    } else {
      setError(true)
    }
  }

  const isSingle = totalCount === 1

  return (
    <div className={`rounded-xl overflow-hidden border border-slate-200 bg-white flex flex-col shadow-xs transition-all ${isSingle ? 'max-w-xl mx-auto' : ''}`}>
      {/* Photo Viewport */}
      <div className={`relative bg-slate-900/5 flex items-center justify-center overflow-hidden group ${isSingle ? 'aspect-[16/10]' : 'aspect-[4/3]'}`}>
        {!error && resolvedSrc ? (
          <>
            <img
              src={resolvedSrc}
              alt={caption}
              className="w-full h-full object-contain bg-slate-950/20"
              crossOrigin="anonymous"
              loading="eager"
              onError={handleImgError}
            />
            {fullResUrl && (
              <a
                href={fullResUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="เปิดดูรูปภาพขนาดเต็ม"
                className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/60 text-white hover:bg-black/80 transition-all opacity-0 group-hover:opacity-100 print:hidden shadow-md backdrop-blur-xs flex items-center gap-1 text-[10px]"
              >
                <ExternalLink size={12} />
                <span>ดูรูปเต็ม</span>
              </a>
            )}
          </>
        ) : (
          <div className="flex flex-col items-center justify-center p-4 text-slate-400 text-center gap-1.5 w-full h-full bg-slate-50">
            <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center text-slate-500">
              <ImageIcon size={20} />
            </div>
            <span className="text-[11px] font-bold text-slate-700">{caption}</span>
            {rawUrl && typeof rawUrl === 'string' && (
              <span className="text-[9px] text-slate-400 font-mono truncate max-w-[200px]">
                {rawUrl.includes('drive.google.com') ? 'Google Drive Asset' : 'Local / Online File'}
              </span>
            )}
          </div>
        )}

        {/* Index Tag Badge */}
        {totalCount > 1 && (
          <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/70 text-white text-[9.5px] font-bold backdrop-blur-xs flex items-center gap-1">
            <span>📷 รูปที่ {index + 1}</span>
          </div>
        )}
      </div>

      {/* Photo Caption Strip */}
      <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs">
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: docAccent }} />
          <span className="font-bold text-slate-800 text-[11px] truncate max-w-[260px]">
            {caption}
          </span>
        </div>
        <span className="text-[9px] text-slate-400 font-mono">ATTACHMENT #{index + 1}</span>
      </div>
    </div>
  )
}

/* ── PHOTO SHOWCASE GALLERY COMPONENT ────────────────────────────────────── */
function PdfPhotoGallery({ images = [], docAccent = '#2563eb' }) {
  if (!images || images.length === 0) return null

  const isSingle = images.length === 1
  const isTwo = images.length === 2

  return (
    <div className="space-y-2 mt-5">
      <div className="text-[11px] font-black uppercase text-slate-800 tracking-wider flex items-center justify-between border-b border-slate-200 pb-1">
        <div className="flex items-center gap-2">
          <span className="w-2 h-3.5 rounded-xs" style={{ backgroundColor: docAccent }} />
          <span>รูปถ่ายตัวอย่างและสภาพชิ้นส่วน (Attached Sample & Inspection Photos)</span>
        </div>
        <span className="text-[10px] text-slate-500 font-semibold lowercase">
          ({images.length} {images.length === 1 ? 'photo' : 'photos'})
        </span>
      </div>

      <div
        className={`p-3 bg-slate-50/80 rounded-xl border border-slate-200 ${
          isSingle ? 'block' : isTwo ? 'grid grid-cols-2 gap-3' : 'grid grid-cols-2 sm:grid-cols-3 gap-3'
        }`}
      >
        {images.map((img, i) => (
          <PdfAttachedPhotoItem
            key={i}
            item={img}
            index={i}
            totalCount={images.length}
            docAccent={docAccent}
          />
        ))}
      </div>
    </div>
  )
}

/* ── MAIN PDF PREVIEW MODAL ──────────────────────────────────────────────── */
export default function PdfPreviewModal({
  open,
  onClose,
  docType = 'general',
  title = 'เอกสารระบบ / System Document',
  docNo = '',
  docDate = '',
  status = '',
  priority = '',
  sections = [],
  tableData = null,
  historyTable = null,
  images = [],
  remarks = '',
  cover = null,
  summary = [],
  chart = null,
  signatories = [
    { title: 'ผู้จัดทำ / ผู้ขอ', name: '', date: '' },
    { title: 'ช่างผู้ปฏิบัติงาน', name: '', date: '' },
    { title: 'หัวหน้างาน / ผู้ตรวจเช็ค', name: '', date: '' },
    { title: 'ผู้อนุมัติ / ผู้จัดการ', name: '', date: '' },
  ],
  autoOpenDesktop = true,
}) {
  const printRef = useRef(null)
  const hasAutoOpenedRef = useRef(false)

  // ── PRINT SECTION SELECTION ──
  // null = print everything (default behavior, unchanged). Otherwise a Set of
  // excluded section keys chosen from the picker bar (screen-only, never printed).
  const [excludedKeys, setExcludedKeys] = useState(null)

  const selectableItems = useMemo(() => {
    return buildSelectableItems(sections, tableData, historyTable, images, remarks, signatories)
  }, [sections, tableData, historyTable, images, remarks, signatories])

  const isExcluded = (key) => excludedKeys instanceof Set && excludedKeys.has(key)
  const toggleSectionKey = (key) =>
    setExcludedKeys((prev) => {
      const next = prev instanceof Set ? new Set(prev) : new Set()
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const selectAllSections = () => setExcludedKeys(null)

  // ── PRINT SECTION REORDERING ──
  const [orderedKeys, setOrderedKeys] = useState([])

  // Reset order and selection whenever a new document is opened
  useEffect(() => {
    if (open) {
      setExcludedKeys(null)
      setOrderedKeys(selectableItems.map((item) => item.key))
    }
  }, [open, docNo, selectableItems.length])

  const moveSection = (key, direction) => {
    setOrderedKeys((prevKeys) => {
      const currentKeys = prevKeys.length ? [...prevKeys] : selectableItems.map((i) => i.key)
      const idx = currentKeys.indexOf(key)
      if (idx === -1) return prevKeys
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1
      if (targetIdx < 0 || targetIdx >= currentKeys.length) return prevKeys
      const temp = currentKeys[idx]
      currentKeys[idx] = currentKeys[targetIdx]
      currentKeys[targetIdx] = temp
      return currentKeys
    })
  }

  const reorderSection = (sourceKey, targetKey) => {
    if (sourceKey === targetKey) return
    setOrderedKeys((prevKeys) => {
      const currentKeys = prevKeys.length ? [...prevKeys] : selectableItems.map((i) => i.key)
      const srcIdx = currentKeys.indexOf(sourceKey)
      const tgtIdx = currentKeys.indexOf(targetKey)
      if (srcIdx === -1 || tgtIdx === -1) return prevKeys
      const result = [...currentKeys]
      const [removed] = result.splice(srcIdx, 1)
      result.splice(tgtIdx, 0, removed)
      return result
    })
  }

  const resetSectionOrder = () => {
    setOrderedKeys(selectableItems.map((i) => i.key))
    setExcludedKeys(null)
  }

  const effectiveKeys = useMemo(() => {
    const baseKeys = orderedKeys.length ? orderedKeys : selectableItems.map((i) => i.key)
    const allKnown = new Set(selectableItems.map((i) => i.key))
    const filtered = baseKeys.filter((k) => allKnown.has(k))
    selectableItems.forEach((item) => {
      if (!filtered.includes(item.key)) filtered.push(item.key)
    })
    return filtered
  }, [orderedKeys, selectableItems])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && open) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : ''
    return () => {
      document.body.style.overflow = ''
    }
  }, [open])

  if (!open) return null

  const [popupBlocked, setPopupBlocked] = useState(false)

  const handlePrint = () => {
    // Spec filename (report_{date}.pdf): browsers suggest document.title.
    const prevTitle = document.title
    document.title = buildReportFilename()
    const restore = () => {
      document.title = prevTitle
    }
    window.addEventListener('afterprint', restore, { once: true })
    window.print()
    setTimeout(restore, 1000)
  }

  const handleOpenDesktopWindow = () => {
    if (!printRef.current) return null
    const win = openInDesktopPrintWindow(printRef.current, {
      title,
      docNo,
      orientation: 'portrait',
      pageSize: 'A4',
    })
    if (win) {
      onClose()
    }
    return win
  }

  // ── AUTO-LAUNCH DIRECT TO DESKTOP VIEW ──
  useEffect(() => {
    if (!open) {
      hasAutoOpenedRef.current = false
      setPopupBlocked(false)
      return
    }

    if (autoOpenDesktop && !hasAutoOpenedRef.current) {
      hasAutoOpenedRef.current = true
      const timer = setTimeout(() => {
        if (printRef.current) {
          const win = handleOpenDesktopWindow()
          if (!win) {
            setPopupBlocked(true)
          }
        }
      }, 50)
      return () => clearTimeout(timer)
    }
  }, [open, autoOpenDesktop])

  const { theme, currentDateStr, formattedDocDate, qrValue } = resolvePrintHeader({ docType, docDate, docNo })
  const statusCfg = getStatusStyle(status)
  const cssText = (value) => String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()

  const renderSectionContent = (key) => {
    if (key.startsWith('sec-')) {
      const idx = parseInt(key.replace('sec-', ''), 10)
      const sec = sections[idx]
      if (!sec) return null

      return (
        <div
          key={key}
          data-pdf-section={key}
          data-section-title={sec.title || `ข้อมูลส่วนที่ ${idx + 1}`}
          className="space-y-2 card"
          style={{ breakInside: 'avoid' }}
        >
          {sec.title && <PdfSectionHeading title={sec.title} />}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {sec.fields?.map((f, fIdx) => (
              <div
                key={fIdx}
                className={`${f.full ? 'col-span-2 sm:col-span-4' : 'col-span-1 sm:col-span-2'} p-2 rounded-lg`}
                style={{ backgroundColor: REPORT_COLORS.zebra }}
              >
                <div className="text-[10px] font-bold uppercase tracking-tight mb-0.5" style={{ color: REPORT_COLORS.muted }}>
                  {f.label}
                </div>

                {f.belts && Array.isArray(f.belts) ? (
                  <div className="grid grid-cols-5 gap-1.5 mt-1">
                    {f.belts.map((b) => (
                      <div
                        key={b.tape}
                        className={`flex items-center justify-center gap-1 py-1 px-1 rounded-md border text-center font-bold text-[10.5px] ${
                          b.checked
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : 'bg-slate-50 text-slate-400 border-slate-200'
                        }`}
                      >
                        <span>เทป {b.tape}:</span>
                        <span>{b.checked ? '☑ ผ่าน' : '☐'}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className={`text-[11px] font-semibold break-words mt-0.5 leading-snug ${f.mono ? 'font-mono' : ''}`} style={{ color: REPORT_COLORS.ink }}>
                    {f.value !== null && f.value !== undefined && f.value !== '' ? String(f.value) : '—'}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )
    }

    if (key === 'table') {
      return (
        <PdfDataTable
          key="table"
          gateKey="table"
          table={tableData}
          themeAccent={REPORT_COLORS.accent}
          isExcluded={isExcluded}
        />
      )
    }

    if (key === 'history') {
      return (
        <PdfDataTable
          key="history"
          gateKey="history"
          table={historyTable}
          themeAccent={REPORT_COLORS.accent}
          isExcluded={isExcluded}
        />
      )
    }

    if (key === 'chart') {
      return (
        <div key="chart" data-pdf-section="chart" data-section-title="กราฟวิเคราะห์">
          <PdfReportChart chart={chart} />
        </div>
      )
    }

    if (key === 'images') {
      if (isExcluded('images')) return null
      return (
        <div key="images" data-pdf-section="images" data-section-title="รูปถ่ายตัวอย่างและชิ้นส่วน">
          <PdfPhotoGallery images={images} docAccent={REPORT_COLORS.accent} />
        </div>
      )
    }

    if (key === 'remarks') {
      if (isExcluded('remarks') || !remarks) return null
      return (
        <div
          key="remarks"
          data-pdf-section="remarks"
          data-section-title="หมายเหตุและบันทึกเพิ่มเติม"
          className="space-y-2 mt-4 card"
          style={{ breakInside: 'avoid' }}
        >
          <PdfSectionHeading title="หมายเหตุและบันทึกเพิ่มเติม" />
          <div
            className="p-4 rounded-xl text-[11px] whitespace-pre-line leading-relaxed"
            style={{ backgroundColor: '#fffaeb', borderLeft: `4px solid ${REPORT_COLORS.accent}`, color: REPORT_COLORS.ink }}
          >
            {remarks}
          </div>
        </div>
      )
    }

    return null
  }

  const printableDocumentNode = (
    <div
      id="printable-pdf-document"
      ref={printRef}
      className="w-[210mm] min-w-[210mm] max-w-[210mm] min-h-[297mm] bg-white text-slate-900 p-8 sm:p-12 shadow-2xl rounded-sm border border-slate-200 flex flex-col justify-between font-report relative overflow-visible shrink-0 mx-auto sm:mx-0"
      style={{ boxSizing: 'border-box', colorScheme: 'light' }}
    >
      {/* Top Decorative Accent Line */}
      <div
        className="absolute top-0 left-0 right-0 h-[3px]"
        style={{ background: REPORT_COLORS.accent }}
      />

      {/* ── COVER PAGE (opt-in) ── */}
      <PdfReportCover cover={cover} currentDateStr={currentDateStr} />

      {/* ── TOP HEADER ── */}
      <PdfDocHeader theme={theme} title={title} docNo={docNo} formattedDocDate={formattedDocDate} status={status} statusCfg={statusCfg} priority={priority} currentDateStr={currentDateStr} />

      {/* ── SUMMARY STAT CARDS (opt-in) ── */}
      <PdfSummaryCards items={summary} />

      {/* ── DYNAMIC REORDERABLE SECTION GROUPS ── */}
      <div className="space-y-3">
        {effectiveKeys.map((key) => {
          if (isExcluded(key)) return null
          return renderSectionContent(key)
        })}

        {/* Untitled sections (fallback for any unkeyed section) */}
        {sections.map((sec, idx) => {
          if (sec?.title) return null
          if (isExcluded(`sec-${idx}`)) return null
          return renderSectionContent(`sec-${idx}`)
        })}

        {/* Chart (opt-in if not keyed) */}
        {!effectiveKeys.includes('chart') && <PdfReportChart chart={chart} />}
      </div>

      {/* ── BOTTOM SECTION: SIGNATURES & VERIFICATION ── */}
      <PdfSignatures signatories={signatories} isExcluded={isExcluded} qrValue={qrValue} docNo={docNo} currentDateStr={currentDateStr} />
    </div>
  )

  if (autoOpenDesktop) {
    return createPortal(
      <div id="pdf-preview-root" className="fixed inset-0 z-[999] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
        {popupBlocked ? (
          <div className="bg-slate-900 border border-slate-700/80 rounded-2xl p-6 max-w-sm w-full shadow-2xl text-center space-y-4 animate-in fade-in zoom-in-95">
            <div className="w-14 h-14 rounded-2xl bg-blue-600/20 text-blue-400 flex items-center justify-center text-2xl mx-auto border border-blue-500/30 shadow-inner">
              🖥️
            </div>
            <div>
              <h3 className="text-white text-base font-extrabold tracking-tight">{title}</h3>
              {docNo && (
                <span className="inline-block px-2.5 py-0.5 mt-1.5 rounded bg-slate-800 text-blue-400 font-mono text-xs font-bold border border-slate-700">
                  {docNo}
                </span>
              )}
              <p className="text-xs text-slate-400 mt-2.5 leading-relaxed">
                เบราว์เซอร์บล็อกการเปิดหน้าต่างใหม่อัตโนมัติ กรุณากดปุ่มด้านล่างเพื่อเปิดดูรายงานในรูปแบบ Desktop View สัดส่วน A4 คมชัด
              </p>
            </div>

            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  handleOpenDesktopWindow()
                }}
                className="w-full py-3 px-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-xl text-xs font-black shadow-lg shadow-blue-600/30 flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-[0.98]"
              >
                <ExternalLink size={15} />
                <span className="line-clamp-2">พิมพ์ / บันทึก PDF</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 px-4 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white rounded-xl text-xs font-semibold cursor-pointer transition-colors border border-slate-700/60"
              >
                ปิด
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3 px-5 py-3.5 bg-slate-900/95 border border-slate-700/80 rounded-2xl shadow-2xl text-slate-200 text-xs font-bold">
            <span className="w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
            <span>กำลังเตรียมพิมพ์เอกสาร / บันทึก PDF ในรูปแบบ Desktop View...</span>
          </div>
        )}

        {/* Hidden offscreen printable DOM so printRef.current has the HTML */}
        <div className="fixed -left-[9999px] top-0 opacity-0 pointer-events-none" aria-hidden="true">
          {printableDocumentNode}
        </div>
      </div>,
      document.body
    )
  }

  return createPortal(
    <div id="pdf-preview-root" className="fixed inset-0 z-[999] flex flex-col bg-slate-900/85 backdrop-blur-md overflow-y-auto">
      {/* ── TOP ACTION BAR (Hidden when printing) ── */}
      <PdfTopBar
        title={title}
        docNo={docNo}
        theme={theme}
        handlePrint={handlePrint}
        onOpenDesktopWindow={handleOpenDesktopWindow}
        onClose={onClose}
      />

      {/* ── AUTO-LAUNCH NOTICE PILL (Screen only) ── */}
      <div className="bg-blue-950/80 border-b border-blue-800/60 px-4 py-2 text-center text-xs text-blue-200 flex items-center justify-center gap-2 print:hidden shadow-inner">
        <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
        <span>ระบบเปิดรายงานในหน้าต่าง <strong>Desktop View</strong> ให้โดยอัตโนมัติ (หากหน้าต่างไม่เปิด กรุณาอนุญาตป๊อปอัป หรือกดปุ่ม <strong>"เปิดดูหน้าใหม่"</strong> ด้านบน)</span>
      </div>

      {/* ── SECTION PICKER & REORDERING BAR (screen-only, never printed) ── */}
      <PdfSectionPicker
        selectableItems={selectableItems}
        excludedKeys={excludedKeys}
        selectAllSections={selectAllSections}
        toggleSectionKey={toggleSectionKey}
        isExcluded={isExcluded}
        orderedKeys={effectiveKeys}
        moveSection={moveSection}
        reorderSection={reorderSection}
        resetOrder={resetSectionOrder}
      />

      {/* ── PRINT STYLES ── */}
      <style>{`
        @media print {
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            overflow: visible !important;
          }
          body * {
            visibility: hidden;
          }
          #printable-pdf-document, #printable-pdf-document * {
            visibility: visible;
          }
          body > #root {
            display: none !important;
          }
          #pdf-preview-root {
            position: static !important;
            display: block !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            background: #ffffff !important;
            backdrop-filter: none !important;
          }
          #pdf-preview-root > :not(#pdf-preview-scroll) {
            display: none !important;
          }
          #pdf-preview-scroll {
            display: block !important;
            padding: 0 !important;
            overflow: visible !important;
          }
          #printable-pdf-document {
            position: static !important;
            display: block !important;
            overflow: visible !important;
            height: auto !important;
            min-height: auto !important;
            width: 100% !important;
            max-width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            box-shadow: none !important;
            border: none !important;
            background: #ffffff !important;
            color: #000000 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          #printable-pdf-document table {
            page-break-inside: auto;
          }
          #printable-pdf-document tr {
            page-break-inside: avoid;
            page-break-after: auto;
          }
          #printable-pdf-document thead {
            display: table-header-group;
          }
          #printable-pdf-document figure,
          #printable-pdf-document .card,
          #printable-pdf-document .chart {
            break-inside: avoid;
          }
          #printable-pdf-document h1,
          #printable-pdf-document h2,
          #printable-pdf-document h3 {
            break-after: avoid;
          }
          #printable-pdf-document p {
            orphans: 3;
            widows: 3;
          }
          @page {
            size: A4 portrait;
            margin: 20mm;
            @top-left {
              content: "${cssText(title)}";
              font-family: 'Sarabun', 'Noto Sans Thai', sans-serif;
              font-size: 8pt;
              color: #64748b;
            }
            @top-right {
              content: "${cssText(docNo || '')}";
              font-family: 'Sarabun', 'Noto Sans Thai', sans-serif;
              font-size: 8pt;
              color: #64748b;
            }
            @bottom-left {
              content: "${cssText(currentDateStr)}";
              font-family: 'Sarabun', 'Noto Sans Thai', sans-serif;
              font-size: 8pt;
              color: #64748b;
            }
            @bottom-center {
              content: "TextileOps CMMS";
              font-family: 'Sarabun', 'Noto Sans Thai', sans-serif;
              font-size: 8pt;
              color: #94a3b8;
            }
            @bottom-right {
              content: "หน้า " counter(page) " / " counter(pages);
              font-family: 'Sarabun', 'Noto Sans Thai', sans-serif;
              font-size: 8pt;
              color: #64748b;
            }
          }
          @page :first {
            @top-left { content: none; }
            @top-right { content: none; }
          }
        }
      `}</style>

      {/* ── PREVIEW WRAPPER (Responsive with smooth horizontal panning on mobile so A4 proportions are never crushed) ── */}
      <div id="pdf-preview-scroll" className="flex-1 p-2 sm:p-8 flex justify-start sm:justify-center items-start overflow-x-auto">
        {printableDocumentNode}
      </div>
    </div>,
    document.body
  )
}

