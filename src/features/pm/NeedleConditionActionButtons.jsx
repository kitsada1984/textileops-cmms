// src/features/pm/NeedleConditionActionButtons.jsx
// Compact Utility Action Buttons for Needle Condition
// Sized ~28px height matching CylinderActionButtons & PMPlanActionButtons for clean, single-row mobile ergonomics.

import { QrCode, Plus, RefreshCw } from 'lucide-react'
import GoogleSheetSyncButton from '../../components/ui/GoogleSheetSyncButton'

export default function NeedleConditionActionButtons({
  canAdd = false,
  openQrScanner,
  onOpenCreateForm,
  cols = [],
  displayRows = [],
  loadData,
  loading = false,
}) {
  return (
    <div
      data-testid="needle-condition-action-buttons-row"
      className="flex items-center gap-1.5 flex-nowrap overflow-x-auto no-scrollbar py-0.5 select-none"
    >
      {/* 1. ปุ่มสแกน QR บันทึกสภาพเข็ม */}
      {canAdd && openQrScanner && (
        <button
          type="button"
          onClick={openQrScanner}
          className="btn-primary text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs shadow-blue-500/20 active:scale-95 transition-all cursor-pointer"
          title="เปิดกล้องสแกน QR Code ตัวกระบอก/เครื่องจักร"
        >
          <QrCode size={12} />
          <span>สแกน QR บันทึกสภาพเข็ม</span>
        </button>
      )}

      {/* 2. ปุ่มเพิ่มข้อมูล */}
      {canAdd && onOpenCreateForm && (
        <button
          type="button"
          onClick={onOpenCreateForm}
          className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-2xs active:scale-95 transition-all cursor-pointer"
          title="กรอกบันทึกสภาพเข็มด้วยตัวเอง"
        >
          <Plus size={12} />
          <span>เพิ่มข้อมูล</span>
        </button>
      )}

      {/* 3. ปุ่มอัปเดต Sheet */}
      <GoogleSheetSyncButton
        sheetName="สภาพเข็ม"
        columns={cols}
        rows={displayRows}
        valueGetters={{
          images: (r) => (Array.isArray(r.images) ? r.images.join(', ') : r.images || ''),
        }}
        className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-95 transition-all cursor-pointer"
      />

      {/* 4. ปุ่มรีเฟรชข้อมูล */}
      {loadData && (
        <button
          type="button"
          onClick={() => loadData()}
          disabled={loading}
          className="btn-outline text-[11px] p-1 w-7 h-7 min-h-[28px] flex items-center justify-center rounded-xl shrink-0 text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 border-slate-200 dark:border-slate-800 shadow-2xs active:scale-95 transition-all cursor-pointer disabled:opacity-50"
          title="รีเฟรชข้อมูล"
          aria-label="รีเฟรชข้อมูล"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin text-blue-500' : ''} />
        </button>
      )}
    </div>
  )
}
