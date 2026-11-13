import { AlertTriangle, CheckCircle2, ArrowRightLeft } from 'lucide-react'

/**
 * Shared datalist of previously seen KI codes for autocomplete suggestions.
 */
export function KiSuggestionDatalist({ id, suggestions = [] }) {
  if (!Array.isArray(suggestions) || suggestions.length === 0) return null
  return (
    <datalist id={id}>
      {suggestions.map((s) => (
        <option key={s.kiKey} value={s.kiKey}>
          {s.mc ? `เครื่อง ${s.mc}` : ''}
          {s.mc && s.design ? ' · ' : ''}
          {s.design || ''}
        </option>
      ))}
    </datalist>
  )
}

/**
 * Shared Tailwind Alert & Recovery Banner enforcing the "1 KI = 1 (Machine, Design)" invariant.
 * Used across WorkOrdersCreateModal and RepairRequests creation modal.
 */
export function KiIntegrityAlert({ integrity, onSelectPair }) {
  if (!integrity || integrity.status === 'NEW_KI') return null

  if (!integrity.hasAlert && integrity.status === 'MATCHED') {
    const mcText = integrity.primaryMc ? `เครื่อง ${integrity.primaryMc}` : ''
    const designText = integrity.primaryDesign ? `Design ${integrity.primaryDesign}` : ''
    const summary = [mcText, designText].filter(Boolean).join(' · ')
    return (
      <div
        role="status"
        className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
      >
        <CheckCircle2 size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span>
          พบข้อมูลหลักของ KI {integrity.matched?.kiKey}
          {summary ? `: ${summary}` : ''}
        </span>
      </div>
    )
  }

  if (!integrity.hasAlert) return null

  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50/90 dark:bg-rose-950/40 p-3 space-y-2 text-xs text-rose-800 dark:text-rose-200"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
        <div className="space-y-0.5 flex-1">
          <div className="font-bold text-rose-900 dark:text-rose-100">{integrity.alertTitle}</div>
          <div className="text-[11px] leading-relaxed">{integrity.alertDetails}</div>
          <div className="text-[11px] text-rose-700/90 dark:text-rose-300/90">{integrity.possibleCauses}</div>
        </div>
      </div>

      {integrity.hasHistoricalConflict && Array.isArray(integrity.variants) && integrity.variants.length > 0 ? (
        <div className="pt-1 space-y-1.5">
          <div className="text-[11px] font-bold text-rose-900 dark:text-rose-100">
            เลือกรายการที่ถูกต้องเพื่อดึงลงฟอร์ม:
          </div>
          <div className="flex flex-wrap gap-1.5">
            {integrity.variants.map((v, idx) => (
              <button
                key={`${v.normMc}-${v.normDesign}-${idx}`}
                type="button"
                onClick={() => onSelectPair?.({ mc: v.mc, design: v.design })}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/40 text-[11px] font-semibold cursor-pointer transition-colors"
              >
                <ArrowRightLeft size={12} />
                <span>
                  {v.mc || '-'} · {v.design || '-'} ({v.sourceLabel}
                  {v.refId ? ` ${v.refId}` : ''}
                  {v.dateLabel ? `, ${v.dateLabel}` : ''})
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        (integrity.primaryMc || integrity.primaryDesign) && (
          <div className="pt-0.5">
            <button
              type="button"
              onClick={() => onSelectPair?.({ mc: integrity.primaryMc, design: integrity.primaryDesign })}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/40 text-[11px] font-bold cursor-pointer transition-colors"
            >
              <ArrowRightLeft size={12} />
              <span>
                ใช้ค่าหลักตาม KI ({integrity.primaryMc || '-'} · {integrity.primaryDesign || '-'})
              </span>
            </button>
          </div>
        )
      )}
    </div>
  )
}

/**
 * Inline 2-step confirmation box displayed before submitting when a KI integrity alert is unresolved.
 */
export function KiSubmitConfirmBox({ kiKey, onCancel, onConfirm, submitting = false }) {
  return (
    <div
      role="alertdialog"
      aria-label="ยืนยันการบันทึกข้อมูล KI ที่มีความขัดแย้ง"
      className="rounded-xl border-2 border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
    >
      <div className="flex items-start gap-2 text-amber-900 dark:text-amber-100">
        <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        <div>
          <div className="font-bold">พบข้อมูลเครื่องหรือ Design ขัดแย้งกับประวัติ KI {kiKey}</div>
          <div className="text-[11px] text-amber-800 dark:text-amber-200">
            กรุณาตรวจสอบว่าไม่ได้ใส่เลข KI, เครื่อง หรือ Design ผิดก่อนยืนยันบันทึก
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0 justify-end">
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="btn-outline px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
        >
          กลับไปแก้ไข
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={submitting}
          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer"
        >
          {submitting ? 'กำลังบันทึก...' : 'ยืนยันบันทึกต่อ'}
        </button>
      </div>
    </div>
  )
}
