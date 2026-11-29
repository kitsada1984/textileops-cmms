import { createPortal } from 'react-dom'
import { X, BookOpen } from 'lucide-react'
import GrozNeedlesView from '../../pages/machines/GrozNeedlesView'

export default function GrozNeedleReferenceModal({ isOpen, onClose, machines = [] }) {
  if (!isOpen) return null

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-slate-50 dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 max-w-7xl w-full max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        data-testid="groz-needle-reference-modal"
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-gradient-to-r from-indigo-700 via-blue-700 to-slate-800 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black tracking-tight">
                ตารางอ้างอิงรหัสเข็ม & ซิงเกอร์ Groz-Beckert (แยกตามผู้ผลิต · รุ่น · ประเภท · เกจ)
              </h3>
              <p className="text-[11px] text-blue-100">
                ข้อมูลมาตรฐานเครื่องจักร 100 เครื่องในระบบ (Mayer & Cie, Wellknit, Pailung, Day Fuh, Terrot, BIAODA, SANTONI, TIEN YANG)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
            title="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-3.5 sm:p-5 overflow-y-auto flex-1">
          <GrozNeedlesView machines={machines} />
        </div>
      </div>
    </div>,
    document.body
  )
}
