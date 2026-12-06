// src/features/pm/CenterCheckActionButtons.jsx
// Compact Utility Action Buttons for Center Check (History)
// Sized ~28px height matching CylinderActionButtons for clean, single-row mobile ergonomics.

import {
  FileText,
  Pencil,
  ArrowLeft,
  Plus,
  Sliders,
  RefreshCw,
  Database,
} from 'lucide-react'
import GoogleSheetSyncButton from '../../components/ui/GoogleSheetSyncButton'

export default function CenterCheckActionButtons({
  activeSubTab = 'history',
  setActiveSubTab,
  count = 0,
  editingId,
  formType = 'Single',
  canAdd = false,
  canEdit = true,
  onBackToPMPlan,
  initNewForm,
  sheetColumns = [],
  filteredRecords = [],
  loadRecords,
  recordsLoading = false,
  onOpenStandards,
  onOpenSql,
}) {
  return (
    <div
      data-testid="center-check-action-buttons-row"
      className="flex items-center gap-1.5 flex-nowrap overflow-x-auto no-scrollbar py-0.5 select-none"
    >
      {/* 0. เมนูย่อย: ประวัติการตรวจ (History Log) - ย้ายขึ้นมาไว้ด้านบน ขนาด h-7 min-h-[28px] text-[11px] */}
      <button
        type="button"
        onClick={() => setActiveSubTab?.('history')}
        className={`min-h-[28px] h-7 text-[11px] px-2.5 py-1 rounded-xl flex items-center justify-center gap-1.5 shrink-0 font-bold shadow-2xs active:scale-95 transition-all cursor-pointer ${
          activeSubTab === 'history'
            ? 'bg-blue-600 text-white shadow-blue-500/20'
            : 'btn-outline text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
        }`}
        title="ดูประวัติการตรวจเช็คศูนย์ (History Log)"
      >
        <FileText size={12} />
        <span>ประวัติการตรวจ</span>
        <span
          className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] ${
            activeSubTab === 'history'
              ? 'bg-white/20 text-white'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          {count}
        </span>
      </button>

      {/* ถ้าอยู่ในโหมดฟอร์ม แสดงสถานะฟอร์มปัจจุบัน */}
      {(activeSubTab === 'single_form' || activeSubTab === 'double_form') && (
        <div className="min-h-[28px] h-7 text-[11px] px-2.5 py-1 rounded-xl flex items-center justify-center gap-1 shrink-0 font-bold bg-white dark:bg-slate-800 text-blue-600 border border-slate-200 dark:border-slate-700 shadow-2xs whitespace-nowrap">
          <Pencil size={11} />
          <span>{editingId ? 'แก้ไขใบบันทึก' : 'ฟอร์มบันทึกใหม่'} ({formType} Jersey)</span>
        </div>
      )}

      {/* 1. กลับไปแผน PM (ถ้ามี onBackToPMPlan) */}
      {onBackToPMPlan && (
        <button
          type="button"
          onClick={onBackToPMPlan}
          className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-2xs active:scale-95 transition-all cursor-pointer"
          title="กลับไปยังหน้าแผน PM"
        >
          <ArrowLeft size={12} />
          <span>กลับไปแผน PM</span>
        </button>
      )}

      {/* 2. เช็คศูนย์ Single Jersey */}
      {canAdd && (
        <button
          type="button"
          onClick={() => initNewForm?.('Single')}
          className="btn-primary text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs shadow-blue-500/20 active:scale-95 transition-all cursor-pointer"
          title="เปิดฟอร์มเช็คศูนย์ Single Jersey"
        >
          <Plus size={12} />
          <span>เช็คศูนย์ Single Jersey</span>
        </button>
      )}

      {/* 3. เช็คศูนย์ Double Jersey */}
      {canAdd && (
        <button
          type="button"
          onClick={() => initNewForm?.('Double')}
          className="text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-500/20 active:scale-95 transition-all cursor-pointer"
          title="เปิดฟอร์มเช็คศูนย์ Double Jersey"
        >
          <Plus size={12} />
          <span>เช็คศูนย์ Double Jersey</span>
        </button>
      )}

      {/* 4. อัปเดต Sheet */}
      <GoogleSheetSyncButton
        sheetName="ประวัติการเช็คศูนย์"
        columns={sheetColumns}
        rows={filteredRecords}
        className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-95 transition-all cursor-pointer"
      />

      {/* 5. ตั้งค่ามาตรฐาน */}
      {(canEdit || canAdd) && (
        <button
          type="button"
          onClick={onOpenStandards}
          className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-2xs active:scale-95 transition-all cursor-pointer"
          title="ตั้งค่ามาตรฐานเริ่มต้น (Center Check Standards)"
        >
          <Sliders size={12} />
          <span>ตั้งค่ามาตรฐาน</span>
        </button>
      )}

      {/* 6. SQL Schema */}
      <button
        type="button"
        onClick={onOpenSql}
        className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-2xs active:scale-95 transition-all cursor-pointer"
        title="ดูคำสั่ง SQL สำหรับสร้างตารางบน Supabase"
      >
        <Database size={12} />
        <span>SQL Schema</span>
      </button>

      {/* 7. รีเฟรชข้อมูล */}
      <button
        type="button"
        onClick={loadRecords}
        disabled={recordsLoading}
        className="btn-outline text-[11px] p-1 w-7 h-7 min-h-[28px] flex items-center justify-center rounded-xl shrink-0 text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 border-slate-200 dark:border-slate-800 shadow-2xs active:scale-95 transition-all cursor-pointer disabled:opacity-50"
        title="รีเฟรชข้อมูล"
        aria-label="รีเฟรชข้อมูล"
      >
        <RefreshCw size={12} className={recordsLoading ? 'animate-spin text-blue-500' : ''} />
      </button>
    </div>
  )
}
