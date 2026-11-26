// src/features/spareparts/SpareActionButtons.jsx
// Compact single-row horizontal slide action buttons for Spare Parts (Visual Search, Google Sheet Sync, A4 Print, Categories).
// Matches CylinderActionButtons compact ergonomics (h-7 / min-h-[28px]) directly below the sub-menu tabs.

import { Camera, Printer, Layers } from 'lucide-react'
import GoogleSheetSyncButton from '../../components/ui/GoogleSheetSyncButton'

export function SpareActionButtons({
  onOpenVisualSearch,
  onOpenReport,
  onOpenCategories,
  categoriesCount = 0,
  cols,
  displayRows,
  totalCount,
  sheetValueGetters,
}) {
  return (
    <div
      data-testid="spare-action-buttons-row"
      className="flex items-center sm:justify-end gap-1.5 flex-nowrap overflow-x-auto no-scrollbar py-0.5 select-none"
    >
      {/* 1. ค้นหาด้วยรูป */}
      <button
        type="button"
        onClick={onOpenVisualSearch}
        className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium border-blue-200 dark:border-blue-800 hover:border-blue-400 text-blue-700 dark:text-blue-300 bg-blue-50/60 dark:bg-blue-950/30 shadow-2xs active:scale-95 transition-all whitespace-nowrap cursor-pointer"
        title="ค้นหาอะไหล่ด้วยภาพถ่าย (Visual Reverse Image Search)"
        aria-label="ค้นหาอะไหล่ด้วยภาพถ่าย"
      >
        <Camera size={12} className="text-blue-600 dark:text-blue-400 shrink-0" />
        <span>ค้นหาด้วยรูป</span>
      </button>

      {/* 2. อัปเดต Sheet */}
      <GoogleSheetSyncButton
        sheetName="อะไหล่"
        columns={cols}
        rows={displayRows}
        totalCount={totalCount}
        valueGetters={sheetValueGetters}
        className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-95 transition-all whitespace-nowrap cursor-pointer"
      />

      {/* 3. พิมพ์รายงาน A4 */}
      <button
        type="button"
        onClick={onOpenReport}
        className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium border-slate-300 dark:border-slate-700 hover:border-blue-400 text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 shadow-2xs active:scale-95 transition-all whitespace-nowrap cursor-pointer"
        title="พิมพ์รายงานตารางรายการอะไหล่ (A4 Portrait)"
      >
        <Printer size={12} className="text-blue-600 dark:text-blue-400 shrink-0" />
        <span>พิมพ์รายงาน A4</span>
      </button>

      {/* 4. จัดการหมวดหมู่ */}
      <button
        type="button"
        onClick={onOpenCategories}
        className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 bg-blue-50/60 dark:bg-blue-950/30 hover:bg-blue-100 dark:hover:bg-blue-900/50 shadow-2xs active:scale-95 transition-all whitespace-nowrap cursor-pointer"
        title="จัดการหมวดหมู่อะไหล่ (เพิ่ม ลบ แก้ไข)"
      >
        <Layers size={12} className="text-blue-600 dark:text-blue-400 shrink-0" />
        <span>จัดการหมวดหมู่</span>
        <span className="px-1.5 py-0.2 rounded-full bg-blue-200 dark:bg-blue-800 text-blue-800 dark:text-blue-200 text-[10px] font-bold leading-none">
          {categoriesCount}
        </span>
      </button>
    </div>
  )
}
export default SpareActionButtons
