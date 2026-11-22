// src/features/pm/centerCheckTabs.jsx
// Compact sub-tab switcher for Center Check (History vs Form)

import { FileText, Pencil } from 'lucide-react'

export function CenterCheckTabs({ activeSubTab, setActiveSubTab, editingId, formType, count }) {
  return (
    <div className="flex items-center gap-1.5 p-0.5 rounded-xl bg-slate-100/90 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800/80 w-fit overflow-x-auto no-scrollbar flex-nowrap select-none">
      <button
        type="button"
        onClick={() => setActiveSubTab('history')}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all min-h-[28px] h-7 flex-shrink-0 whitespace-nowrap active:scale-95 cursor-pointer ${
          activeSubTab === 'history'
            ? 'bg-blue-600 text-white shadow-2xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-slate-800/80'
        }`}
      >
        <FileText size={12} />
        <span>ประวัติการตรวจ (History Log)</span>
        <span
          className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] ${
            activeSubTab === 'history'
              ? 'bg-white/20 text-white'
              : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          {count}
        </span>
      </button>

      {(activeSubTab === 'single_form' || activeSubTab === 'double_form') && (
        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-white dark:bg-slate-800 rounded-lg text-[11px] font-bold text-blue-600 border border-slate-200/90 dark:border-slate-700/80 min-h-[28px] h-7 flex-shrink-0 whitespace-nowrap">
          <Pencil size={11} />
          <span>{editingId ? 'แก้ไขใบบันทึก' : 'ฟอร์มบันทึกใหม่'} ({formType} Jersey)</span>
        </div>
      )}
    </div>
  )
}
