import { createPortal } from 'react-dom'
import { RotateCcw } from 'lucide-react'

export function VoidConfirmModal({ voidTarget, setVoidTarget, voidReason, setVoidReason, voidSaving, handleConfirmVoidLedger, needleActionLabel, formatSignedQty, needleSets }) {
  return (
    <>
      {voidTarget && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
          onClick={() => !voidSaving && setVoidTarget(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl max-w-md w-full p-6 animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <RotateCcw className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">ยกเลิกรายการสต็อก &amp; คืนยอด</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">{voidTarget.setId} · {voidTarget.logId || voidTarget.id}</p>
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/70 rounded-xl p-3.5 border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs text-slate-700 dark:text-slate-200 mb-4">
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">ประเภทรายการ:</span>
                <span className="font-bold">{needleActionLabel(voidTarget.actionType)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">จำนวนที่เปลี่ยน:</span>
                <span className={`font-bold ${(parseInt(voidTarget.qtyChange, 10) || 0) > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {formatSignedQty(voidTarget.qtyChange)} เล่ม
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">ผู้ทำรายการ:</span>
                <span className="font-semibold">{voidTarget.technician || '—'}</span>
              </div>
              <div className="flex justify-between border-t border-slate-200 dark:border-slate-700 pt-1.5 mt-1.5">
                <span className="text-slate-500 dark:text-slate-400">ยอดคงเหลือหลังคืน:</span>
                <span className="font-bold text-amber-700 dark:text-amber-400">
                  {Math.max(0, (parseInt(needleSets.find((x) => x.id === voidTarget.setId || x.setId === voidTarget.setId)?.quantity, 10) || 0) - (parseInt(voidTarget.qtyChange, 10) || 0)).toLocaleString()} เล่ม
                </span>
              </div>
            </div>

            <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-xl p-3.5 text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed mb-4">
              ระบบจะ <strong>คืนยอดกลับเข้าชุดเข็ม</strong> และบันทึกประวัติการยกเลิกรายการใหม่ (รายการเดิมยังอยู่เพื่อตรวจสอบย้อนหลัง)
            </div>

            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">เหตุผลในการยกเลิก *</label>
            <input
              className="input w-full mb-5"
              placeholder="เช่น บันทึกจำนวนผิด, เบิกซ้ำ"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
            />

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={voidSaving}
                onClick={() => setVoidTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={voidSaving || !voidReason.trim()}
                onClick={handleConfirmVoidLedger}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white shadow-xs transition cursor-pointer flex items-center gap-1.5"
              >
                {voidSaving ? (
                  <span>กำลังคืนยอด...</span>
                ) : (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>ยืนยันยกเลิก &amp; คืนยอด</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
