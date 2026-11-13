import { useMemo } from 'react'
import { Boxes, Building2, Cpu, PackageCheck, PackageMinus, RotateCcw, ShoppingCart, Tag, AlertTriangle, ShieldCheck, ShieldAlert } from 'lucide-react'
import Modal from '../ui/Modal'
import { getTotalStockAcrossWarehouses, toNumber } from '../../utils/inventory'
import { getSparePartImageUrl, stripSparePartImageMeta } from '../../utils/sparePartImage'
import ImageThumbnail from '../ui/ImageThumbnail'

export default function QuickSparePartStockModal({
  open,
  onClose,
  part,
  allPartsData = [],
  onNavigateIssue,
  onNavigateReturn,
  onNavigateReorder,
}) {
  const currentStock = toNumber(part?.Stock_Qty)
  const minStock = toNumber(part?.Min_Qty)
  const unitPrice = toNumber(part?.Unit_Price)

  const multiWarehouseInfo = useMemo(() => {
    if (!part?.Part_Code) return { locations: [], totalStock: currentStock, warehouseCount: 1 }
    return getTotalStockAcrossWarehouses(allPartsData, part.Part_Code)
  }, [allPartsData, part?.Part_Code, currentStock])

  // Calculate Stock Safety Level
  const healthInfo = useMemo(() => {
    if (currentStock <= 0) {
      return {
        label: 'สินค้าหมด (Out of Stock)',
        color: 'text-red-600 dark:text-red-400',
        bg: 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900',
        barColor: 'bg-red-500',
        pct: 0,
        icon: AlertTriangle,
      }
    }
    if (currentStock <= minStock) {
      const pct = Math.min(100, Math.round((currentStock / (minStock || 1)) * 50))
      return {
        label: 'สต็อกใกล้หมด (Low Stock)',
        color: 'text-amber-600 dark:text-amber-400',
        bg: 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900',
        barColor: 'bg-amber-500',
        pct,
        icon: ShieldAlert,
      }
    }
    const targetStock = (minStock * 2) || 10
    const pct = Math.min(100, Math.round((currentStock / targetStock) * 100))
    return {
      label: 'สต็อกพร้อมใช้ (In Stock)',
      color: 'text-emerald-600 dark:text-emerald-400',
      bg: 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900',
      barColor: 'bg-emerald-500',
      pct,
      icon: ShieldCheck,
    }
  }, [currentStock, minStock])

  if (!open || !part) return null

  const HealthIcon = healthInfo.icon

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="เช็คสต็อกและตำแหน่งจัดเก็บ (Stock Overview)"
      subtitle={`${part.Part_Code} · ${part.Part_Name_EN || part.Part_Name_TH || 'อะไหล่'}`}
      icon={Boxes}
      accentColor="#6366f1"
      maxWidth="max-w-lg"
    >
      <div className="space-y-4">
        {/* Part Identification Header */}
        <div className="p-3.5 rounded-xl border border-indigo-100 dark:border-indigo-950/60 bg-indigo-50/40 dark:bg-indigo-950/20 flex items-center gap-3">
          {getSparePartImageUrl(part) ? (
            <div className="shrink-0">
              <ImageThumbnail
                url={getSparePartImageUrl(part)}
                alt={part.Part_Code}
                size={48}
              />
            </div>
          ) : (
            <div className="w-12 h-12 rounded-xl bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 flex items-center justify-center font-bold text-xs shrink-0">
              <Boxes size={22} />
            </div>
          )}

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-mono font-bold text-indigo-900 dark:text-indigo-300 text-xs">
                {part.Part_Code}
              </span>
              {part.Category && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-200/60 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-300 font-medium">
                  {part.Category}
                </span>
              )}
            </div>
            <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate mt-0.5">
              {part.Part_Name_EN || part.Part_Name_TH || '—'}
            </div>
            <div className="text-[11px] text-slate-500 truncate mt-0.5">
              ผู้ขาย: <strong>{part.Supplier || 'ไม่ระบุ'}</strong>
            </div>
          </div>
        </div>

        {/* KPI Cards: Current vs Total */}
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] text-slate-400">คลังนี้ ({part.Location_Store || 'หลัก'})</div>
            <div className="font-mono font-black text-slate-800 dark:text-slate-100 text-base mt-0.5">
              {currentStock.toLocaleString()} <span className="text-[11px] font-normal text-slate-400">{part.Unit || ''}</span>
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200/80 dark:border-indigo-900/60">
            <div className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold">รวมทุกคลัง ({multiWarehouseInfo.warehouseCount} คลัง)</div>
            <div className="font-mono font-black text-indigo-700 dark:text-indigo-300 text-base mt-0.5">
              {multiWarehouseInfo.totalStock.toLocaleString()} <span className="text-[11px] font-normal text-indigo-400">{part.Unit || ''}</span>
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] text-slate-400">เกณฑ์ขั้นต่ำ (Min)</div>
            <div className="font-mono font-semibold text-slate-600 dark:text-slate-300 text-base mt-0.5">
              {minStock.toLocaleString()} <span className="text-[11px] font-normal text-slate-400">{part.Unit || ''}</span>
            </div>
          </div>
        </div>

        {/* Stock Health Bar */}
        <div className={`p-3 rounded-xl border ${healthInfo.bg}`}>
          <div className="flex items-center justify-between text-xs font-bold mb-1.5">
            <span className={`flex items-center gap-1.5 ${healthInfo.color}`}>
              <HealthIcon size={14} /> {healthInfo.label}
            </span>
            <span className="font-mono text-slate-500 text-[11px]">
              ฿{unitPrice.toLocaleString()} / {part.Unit || 'หน่วย'}
            </span>
          </div>
          <div className="w-full bg-slate-200 dark:bg-slate-700 rounded-full h-2 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${healthInfo.barColor}`}
              style={{ width: `${healthInfo.pct}%` }}
            />
          </div>
        </div>

        {/* Multi-Warehouse Distribution Breakdown */}
        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
            <Building2 size={13} className="text-slate-400" />
            การกระจายสต็อกตามคลัง ({multiWarehouseInfo.warehouseCount} ตำแหน่ง)
          </label>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {multiWarehouseInfo.locations.map((loc, idx) => {
              const isCurrent = loc.id === (part.id || part._id)
              return (
                <div
                  key={loc.id || idx}
                  className={`flex items-center justify-between p-2 rounded-lg text-xs border ${
                    isCurrent
                      ? 'bg-indigo-50/40 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-800 font-semibold'
                      : 'bg-white dark:bg-slate-900 border-slate-100 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-1.5 truncate">
                    <span className="text-slate-700 dark:text-slate-200">{loc.location}</span>
                    {isCurrent && (
                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300">
                        รายการนี้
                      </span>
                    )}
                  </div>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                    {loc.stock.toLocaleString()} {loc.unit || part.Unit || ''}
                  </span>
                </div>
              )
            })}
          </div>
        </div>

        {/* Compatible Machines */}
        {part.Compatible_Machines && (
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
              <Cpu size={13} className="text-slate-400" /> เครื่องจักรที่รองรับ
            </label>
            <div className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-800">
              {Array.isArray(part.Compatible_Machines) ? part.Compatible_Machines.join(', ') : String(part.Compatible_Machines)}
            </div>
          </div>
        )}

        {/* 1-Click Action Shortcuts */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            {onNavigateIssue && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onNavigateIssue(part)
                }}
                disabled={currentStock <= 0}
                className="px-3 py-1.5 rounded-lg text-xs font-bold text-blue-700 dark:text-blue-300 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                title="เบิกอะไหล่นี้"
              >
                <PackageMinus size={13} /> ⚡ เบิก
              </button>
            )}

            {onNavigateReturn && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onNavigateReturn(part)
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center gap-1 transition-colors"
                title="คืนอะไหล่เข้าคลังนี้"
              >
                <RotateCcw size={13} /> ↩️ คืน
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {onNavigateReorder && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onNavigateReorder(part)
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 flex items-center gap-1 transition-colors"
                title="เปิดขอซื้ออะไหล่นี้"
              >
                <ShoppingCart size={13} /> 🛒 ขอซื้อ (PR)
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              ปิด
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
