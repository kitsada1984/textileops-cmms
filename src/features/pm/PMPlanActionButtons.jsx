// src/features/pm/PMPlanActionButtons.jsx
// Compact Utility Action Buttons for PM Plan (Update PM Plan, Sync Center Check Date, Google Sheet Sync)
// Sized 40% smaller (~28px height) matching CylinderActionButtons for clean, single-row mobile ergonomics.

import { RefreshCw, Zap } from 'lucide-react'
import GoogleSheetSyncButton from '../../components/ui/GoogleSheetSyncButton'
import { formatPMCycle, getPMCountdown, getPMImageUrl, stripImageUrlMeta } from './pmHelpers.jsx'

export default function PMPlanActionButtons({
  cols,
  displayRows,
  totalCount,
  syncLatestFromCenterCheck,
  syncingPM,
  getPMCylinderType,
  canAdd = true,
  canEdit = true,
  openSyncPMModal,
  cylinderPMSource = [],
}) {
  return (
    <div
      data-testid="pm-plan-action-buttons-row"
      className="flex items-center gap-1.5 flex-nowrap overflow-x-auto no-scrollbar py-0.5 select-none"
    >
      {/* 1. ปุ่มอัพเดตแผน PM (ปุ่มหลักสไตล์กระบอก/ใบสั่งงาน: h-7 min-h-[28px], text-[11px], px-2.5 py-1) */}
      {(canAdd || canEdit) && openSyncPMModal && (
        <button
          type="button"
          onClick={openSyncPMModal}
          disabled={syncingPM || !cylinderPMSource?.length}
          className="btn-primary text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs shadow-blue-500/20 active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
          title="อัพเดตแผน PM จากเมนูกระบอก"
        >
          <RefreshCw size={12} className={syncingPM ? 'animate-spin' : ''} />
          <span>{syncingPM ? 'กำลังอัพเดต...' : 'อัพเดตแผน PM'}</span>
        </button>
      )}

      {/* 2. ปุ่มซิงค์วันที่เช็คศูนย์ (ขนาดเล็กลงเท่ากระบอก: h-7 min-h-[28px], text-[11px], px-2.5 py-1) */}
      {canEdit && syncLatestFromCenterCheck && (
        <button
          type="button"
          onClick={syncLatestFromCenterCheck}
          disabled={syncingPM}
          title="ดึงวันที่เช็คศูนย์ล่าสุดของแต่ละเครื่องมาอัปเดตแผน PM อัตโนมัติ"
          className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 shadow-2xs active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
        >
          <Zap size={12} className={syncingPM ? 'animate-bounce text-amber-500' : 'text-amber-500'} />
          <span>{syncingPM ? 'กำลังซิงค์...' : '⚡ ซิงค์วันที่เช็คศูนย์'}</span>
        </button>
      )}

      {/* 3. ปุ่มอัปเดต Sheet (ขนาดเล็กลงเท่ากระบอก: h-7 min-h-[28px], text-[11px], px-2.5 py-1) */}
      <GoogleSheetSyncButton
        sheetName="แผน PM"
        columns={cols}
        rows={displayRows}
        totalCount={totalCount}
        valueGetters={{
          Type: (row) => row?.Type || (getPMCylinderType ? getPMCylinderType(row) : row?.Type),
          Status: (row) => row?.__effectiveStatus || row?.Status,
          PM_Type: formatPMCycle,
          Countdown_Days: (row) => getPMCountdown(row?.Next_PM_Date).label,
          ImageUrl: getPMImageUrl,
          ImagePreview: getPMImageUrl,
          Remark: (row) => stripImageUrlMeta(row?.Remark),
        }}
        className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-95 transition-all cursor-pointer"
      />
    </div>
  )
}
