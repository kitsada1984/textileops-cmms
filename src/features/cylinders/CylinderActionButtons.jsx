// src/features/cylinders/CylinderActionButtons.jsx
// Compact Utility Action Buttons for Cylinders (Add Cylinder, Machine Import, Google Sheet Sync, Batch QR, Swap Cylinder)
// Sized 40% smaller (~28px height) for clean, single-row mobile ergonomics.

import React from 'react'
import { Plus, Download, QrCode, ArrowLeftRight, Settings2, RefreshCw } from 'lucide-react'
import { useT } from '../../contexts/LanguageContext'
import GoogleSheetSyncButton from '../../components/ui/GoogleSheetSyncButton'
import { getCylinderImageUrl, stripCylinderImageMeta } from '../../utils/cylinderImage'

export default function CylinderActionButtons({
  cols,
  displayRows,
  totalCount,
  onOpenBatchQr,
  canAdd,
  onOpenNew,
  canEdit,
  onOpenSwap,
  onOpenSwapCfg,
  openingSwap,
  loading,
  onOpenMachineImport,
  unlinkedCount = 0,
}) {
  const { t } = useT()

  return (
    <div
      data-testid="cylinder-action-buttons-row"
      className="flex items-center gap-1.5 flex-nowrap overflow-x-auto no-scrollbar py-0.5 select-none"
    >
      {/* 0. ปุ่มเพิ่ม Cylinder (ขนาดเล็กลง 40%: h-7, text-[11px], px-2.5 py-1 หน้าปุ่มอัปเดต Sheet) */}
      {canAdd && (
        <button
          type="button"
          onClick={onOpenNew}
          className="btn-primary text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs shadow-blue-500/20 active:scale-95 transition-all cursor-pointer"
          title={t('cyl_add')}
        >
          <Plus size={12} />
          <span>{t('cyl_add')}</span>
        </button>
      )}

      {/* 0.5 ปุ่มดึงข้อมูลจากเครื่องจักร (ขนาดกะทัดรัด h-7, text-[11px], px-2.5 py-1) */}
      {canAdd && onOpenMachineImport && (
        <button
          type="button"
          onClick={onOpenMachineImport}
          className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1.5 rounded-xl shrink-0 font-medium shadow-2xs border-blue-200 dark:border-blue-900/60 bg-blue-50/60 hover:bg-blue-100/70 dark:bg-blue-950/30 dark:hover:bg-blue-900/50 text-blue-700 dark:text-blue-300 active:scale-95 transition-all cursor-pointer"
          title="ดึงข้อมูลจากเครื่องจักรที่ยังไม่มีในกระบอก"
        >
          <Download size={12} className="text-blue-600 dark:text-blue-400" />
          <span>ดึงจากเครื่องจักร</span>
          {typeof unlinkedCount === 'number' && unlinkedCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-blue-600 text-white dark:bg-blue-500">
              {unlinkedCount}
            </span>
          )}
        </button>
      )}

      {/* 1. ปุ่มอัปเดต Sheet (ขนาดเล็กลง 40%: h-7, text-[11px], px-2.5 py-1) */}
      <GoogleSheetSyncButton
        sheetName="กระบอก"
        columns={cols}
        rows={displayRows}
        totalCount={totalCount}
        valueGetters={{
          ImageUrl: getCylinderImageUrl,
          ImagePreview: getCylinderImageUrl,
          Comment: (row) => stripCylinderImageMeta(row.Comment),
        }}
        className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-95 transition-all"
      />

      {/* 2. ปุ่ม QR ทั้งหมด (ขนาดเล็กลง 40%: h-7, text-[11px], px-2.5 py-1) */}
      <button
        type="button"
        onClick={onOpenBatchQr}
        className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs hover:border-purple-500 hover:text-purple-600 dark:hover:text-purple-400 active:scale-95 transition-all"
        title="ดาวน์โหลด QR ทั้งหมด"
      >
        <QrCode size={12} />
        <span>QR ทั้งหมด</span>
      </button>

      {/* 3. ปุ่มสลับกระบอก + ตั้งค่า (ขนาดเล็กลง 40%: h-7, text-[11px], px-2 py-1) */}
      {canEdit && (
        <div className="flex items-center rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-2xs shrink-0 min-h-[28px] h-7 bg-white dark:bg-slate-900">
          <button
            type="button"
            onClick={onOpenSwap}
            disabled={openingSwap || loading}
            className="btn text-[11px] px-2 py-1 min-h-[28px] h-7 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center gap-1 border-r border-slate-200 dark:border-slate-800 font-medium active:scale-95 transition-all"
          >
            {openingSwap ? <RefreshCw size={11} className="animate-spin" /> : <ArrowLeftRight size={11} />}
            <span>{openingSwap ? 'โหลด...' : 'สลับกระบอก'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenSwapCfg}
            title="ตั้งค่าสลับกระบอก"
            className="p-1 min-h-[28px] h-7 w-7 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 flex items-center justify-center active:scale-95 transition-all"
          >
            <Settings2 size={12} />
          </button>
        </div>
      )}
    </div>
  )
}
