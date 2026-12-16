import { useState, useEffect, useMemo } from 'react'
import {
  Boxes,
  Building2,
  Cpu,
  PackageMinus,
  RotateCcw,
  ShoppingCart,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  Check,
  RefreshCw,
  Scale,
} from 'lucide-react'
import Modal from '../ui/Modal'
import { SparePartAPI, StockTxnAPI } from '../../api/entities'
import {
  buildStockTxnRecord,
  getTotalStockAcrossWarehouses,
  resolveLatestPartRecord,
  rollbackSparePartMutation,
  toNumber,
  getPartStockStatus,
} from '../../utils/inventory'
import { getSparePartImageUrl } from '../../utils/sparePartImage'
import ImageThumbnail from '../ui/ImageThumbnail'
import { useToast } from '../ui/Toast'
import { useAuth } from '../../contexts/AuthContext'

const AUDIT_REASON_PRESETS = [
  'นับสต๊อกจริงประจำงวด',
  'ปรับยอดสูญหาย/หาไม่พบ',
  'พบของค้างสต็อกไม่ได้ลงระบบ',
  'ปรับยอดนับจริง',
]

export default function QuickSparePartStockModal({
  open,
  onClose,
  part,
  allPartsData = [],
  canMutate = true,
  onNavigateIssue,
  onNavigateReturn,
  onNavigateReorder,
  onSuccess,
}) {
  const { user } = useAuth()
  const toast = useToast()

  const currentStock = toNumber(part?.Stock_Qty)
  const minStock = toNumber(part?.Min_Qty)
  const unitPrice = toNumber(part?.Unit_Price)

  const [countedStock, setCountedStock] = useState(currentStock)
  const [countTouched, setCountTouched] = useState(false)
  const [note, setNote] = useState('นับสต๊อกจริงประจำงวด')
  const [performedBy, setPerformedBy] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const partIdentifier = part?.id || part?._id || part?.Part_Code || ''
  const userName = user?.name || user?.username || ''

  useEffect(() => {
    if (open && part) {
      setCountedStock(toNumber(part.Stock_Qty))
      setCountTouched(false)
      setNote('นับสต๊อกจริงประจำงวด')
      setPerformedBy(userName)
      setSubmitting(false)
    }
  }, [open, partIdentifier, userName])

  // Follow live stock updates while the user has not entered their own count,
  // so a concurrent stock change is not overwritten by the opening snapshot.
  useEffect(() => {
    if (open && !countTouched) {
      setCountedStock(currentStock)
    }
  }, [open, currentStock, countTouched])

  const diff = countedStock - currentStock
  const isDiscrepant = diff !== 0

  const handleCountChange = (val) => {
    const num = Math.max(0, toNumber(val))
    setCountTouched(true)
    setCountedStock(num)
  }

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

  const handleAdjustSubmit = async (e) => {
    e?.preventDefault?.()
    if (!canMutate) return
    if (submitting) return
    if (!part) return

    if (countedStock < 0) {
      toast.warning('ยอดสต็อกไม่ถูกต้อง', 'ยอดสต็อกต้องไม่ติดลบ')
      return
    }

    setSubmitting(true)
    try {
      const latestPart = await resolveLatestPartRecord(part, SparePartAPI)
      if (!latestPart) {
        throw new Error(`ไม่พบข้อมูลอะไหล่ ${part.Part_Code || ''} ในระบบ (อาจถูกลบไปแล้ว)`)
      }
      const targetPartId = latestPart?.id || latestPart?._id || part.id || part._id
      const latestStock = toNumber(latestPart?.Stock_Qty)
      const latestDiff = countedStock - latestStock
      if (latestDiff === 0) {
        toast.info('ยอดสต็อกถูกต้อง', `${part.Part_Code} ยอดในระบบตรงกับสต็อกจริง (${latestStock} ${part.Unit || ''})`)
        onClose()
        return
      }

      const nextStatus = getPartStockStatus(countedStock, latestPart?.Min_Qty ?? part.Min_Qty)
      const performedByValue = performedBy.trim() || userName || 'ผู้ตรวจนับ'

      // 1. Atomic conditional stock update + ledger row in the same D1 batch.
      const cas = await SparePartAPI.updateStockCas({
        id: targetPartId,
        part: latestPart,
        expectedStock: latestStock,
        nextStock: countedStock,
        status: nextStatus,
        txn: {
          TXN_Type: 'ADJUST',
          Reference: 'เช็คสต๊อก',
          Reference_Type: 'AUDIT',
          Note: `เช็คสต๊อกจริง: นับได้ ${countedStock} - ${note.trim()}`,
          Performed_By: performedByValue,
        },
        recompute: (livePart) => ({
          expectedStock: toNumber(livePart?.Stock_Qty),
          nextStock: countedStock,
          status: getPartStockStatus(countedStock, livePart?.Min_Qty ?? part.Min_Qty),
        }),
      })
      const appliedDiff = cas.nextStock - cas.expectedStock
      if (appliedDiff === 0) {
        toast.info('ยอดสต็อกถูกต้อง', `${part.Part_Code} ยอดในระบบตรงกับสต็อกจริง (${cas.nextStock} ${part.Unit || ''})`)
        onClose()
        return
      }
      const partForTxn = cas.data || latestPart

      // 2. Build callback payload; create separately only for non-atomic fallback.
      const dateObj = new Date()
      const diffFormatted = appliedDiff > 0 ? `+${appliedDiff}` : `${appliedDiff}`
      const txnPayload = buildStockTxnRecord({
        txnType: 'ADJUST',
        part: partForTxn,
        partId: targetPartId,
        qtyBefore: cas.expectedStock,
        qtyChange: appliedDiff,
        qtyAfter: cas.nextStock,
        reference: 'เช็คสต๊อก',
        referenceType: 'AUDIT',
        performedBy: performedByValue,
        note: `เช็คสต๊อกจริง: เดิม ${cas.expectedStock} นับได้ ${cas.nextStock} (${diffFormatted} ${part.Unit || ''}) - ${note.trim()}`,
        date: dateObj,
      })

      if (!cas.txnApplied) {
        try {
          await StockTxnAPI.create(txnPayload)
        } catch (txnErr) {
          await rollbackSparePartMutation({
            sparePartApi: SparePartAPI,
            stockTxnApi: StockTxnAPI,
            previousPart: cas.previousPart,
            appliedQty: cas.nextStock,
          }).catch(() => {})
          throw txnErr
        }
      }

      toast.success(
        'ปรับยอดสต็อกสำเร็จ',
        `อัปเดต ${part.Part_Code} เป็น ${cas.nextStock} ${part.Unit || ''} (บันทึก: เช็คสต๊อก ${diffFormatted})`
      )
      onSuccess?.({ partId: targetPartId, nextStock: cas.nextStock, txn: txnPayload })
      onClose()
    } catch (err) {
      toast.error('ปรับยอดสต็อกไม่สำเร็จ', err.message || 'เกิดข้อผิดพลาดในการบันทึก')
    } finally {
      setSubmitting(false)
    }
  }

  if (!open || !part) return null

  const HealthIcon = healthInfo.icon

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="เช็คสต็อกและตรวจนับจริง (Stock Audit)"
      subtitle={`${part.Part_Code} · ${part.Part_Name_EN || part.Part_Name_TH || 'อะไหล่'}`}
      icon={Boxes}
      accentColor="#6366f1"
      maxWidth="max-w-lg"
    >
      <div className="space-y-4">
        {/* Part Identification Header */}
        <div className="p-3 rounded-xl border border-indigo-100 dark:border-indigo-950/60 bg-indigo-50/40 dark:bg-indigo-950/20 flex items-center gap-3">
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
              ผู้ขาย: <strong>{part.Supplier || 'ไม่ระบุ'}</strong> · ที่เก็บ: <strong>{part.Location_Store || 'คลังหลัก'}</strong>
            </div>
          </div>
        </div>

        {/* ── PHYSICAL COUNT & AUDIT CARD ────────────────────────── */}
        <div className="p-3.5 rounded-xl border-2 border-indigo-200 dark:border-indigo-800/80 bg-gradient-to-b from-indigo-50/30 to-white dark:from-indigo-950/20 dark:to-slate-900 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-900 dark:text-indigo-300">
              <Scale size={14} className="text-indigo-600 dark:text-indigo-400" />
              <span>ตรวจนับสต็อกจริง (Physical Stock Audit)</span>
            </div>
            <span className="text-[11px] text-slate-500">
              คลัง: <strong className="text-slate-700 dark:text-slate-300">{part.Location_Store || 'หลัก'}</strong>
            </span>
          </div>

          {/* Comparison Grid: System vs Counted */}
          <div className={`grid ${canMutate ? 'grid-cols-2' : 'grid-cols-1'} gap-2.5`}>
            {/* System Stock */}
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-center">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                ยอดในระบบ (System)
              </div>
              <div className="font-mono font-black text-slate-800 dark:text-slate-100 text-2xl mt-0.5">
                {currentStock.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-400">{part.Unit || 'หน่วย'}</div>
            </div>

            {canMutate && (
              /* Physical Count Stepper & Input */
              <div className="p-2.5 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/40 border border-indigo-300 dark:border-indigo-800 text-center">
                <div className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                  ยอดนับได้จริง (Counted)
                </div>
                <div className="flex items-center justify-center gap-1 mt-1">
                  <button
                    type="button"
                    onClick={() => handleCountChange(countedStock - 1)}
                    disabled={countedStock <= 0}
                    className="btn-stepper"
                    aria-label="ลดจำนวนนับ"
                  >
                    -
                  </button>
                  <input
                    type="number"
                    min="0"
                    value={countedStock}
                    onChange={(e) => handleCountChange(e.target.value)}
                    aria-label="ยอดตรวจนับได้จริง"
                    className="w-16 text-center font-mono font-black text-xl bg-white dark:bg-slate-900 border border-indigo-300 dark:border-indigo-700 rounded-lg py-0.5 text-indigo-900 dark:text-indigo-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => handleCountChange(countedStock + 1)}
                    className="btn-stepper"
                    aria-label="เพิ่มจำนวนนับ"
                  >
                    +
                  </button>
                </div>
                <div className="text-[10px] text-indigo-500 dark:text-indigo-400 mt-0.5">{part.Unit || 'หน่วย'}</div>
              </div>
            )}
          </div>

          {canMutate && (
            <>
              {/* Quick Preset Buttons */}
              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                <span className="text-[10px] text-slate-400">ปุ่มลัด:</span>
                <button
                  type="button"
                  onClick={() => setCountedStock(currentStock)}
                  className="text-[10px] px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-300 hover:text-indigo-600 transition-colors font-medium"
                >
                  = ในระบบ ({currentStock})
                </button>
                <button
                  type="button"
                  onClick={() => handleCountChange(countedStock + 1)}
                  className="text-[10px] px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-300 hover:text-indigo-600 transition-colors font-medium"
                >
                  +1
                </button>
                <button
                  type="button"
                  onClick={() => handleCountChange(countedStock - 1)}
                  className="text-[10px] px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-300 hover:text-indigo-600 transition-colors font-medium"
                >
                  -1
                </button>
                <button
                  type="button"
                  onClick={() => setCountedStock(0)}
                  className="text-[10px] px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-300 hover:text-indigo-600 transition-colors font-medium"
                >
                  0 หมด
                </button>
              </div>

              {/* Discrepancy Status Banner */}
              {!isDiscrepant ? (
                <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 flex items-center gap-2 text-xs font-semibold">
                  <Check size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>✅ ยอดตรวจนับตรงกับระบบ ({currentStock} {part.Unit || 'หน่วย'}) — สต็อกถูกต้อง</span>
                </div>
              ) : diff < 0 ? (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 flex items-start gap-2 text-xs">
                  <AlertTriangle size={16} className="text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <div className="font-bold">
                      ⚠️ ยอดตรวจนับขาดไป {Math.abs(diff)} {part.Unit || 'หน่วย'} (-{Math.abs(diff)})
                    </div>
                    <div className="text-[11px] text-rose-600 dark:text-rose-300 mt-0.5">
                      ในระบบมี {currentStock} แต่นับจริงได้ {countedStock} ต้องปรับยอดยกออก ({diff} {part.Unit || ''})
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200 flex items-start gap-2 text-xs">
                  <Boxes size={16} className="text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <div className="font-bold">
                      ℹ️ ยอดตรวจนับเกินมา {diff} {part.Unit || 'หน่วย'} (+{diff})
                    </div>
                    <div className="text-[11px] text-blue-600 dark:text-blue-300 mt-0.5">
                      ในระบบมี {currentStock} แต่นับจริงได้ {countedStock} ต้องปรับยอดเพิ่มเข้า (+{diff} {part.Unit || ''})
                    </div>
                  </div>
                </div>
              )}

              {/* Reason & Auditor Fields (When Discrepant) */}
              {isDiscrepant && (
                <div className="space-y-2 pt-2 border-t border-indigo-100 dark:border-indigo-950/80">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    สาเหตุการปรับยอด / บันทึกการตรวจนับ
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {AUDIT_REASON_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setNote(preset)}
                        className={`text-[10px] px-2 py-0.5 rounded-full border transition-colors ${
                          note === preset
                            ? 'bg-indigo-600 text-white border-indigo-600 font-bold'
                            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="ระบุเหตุผลการปรับยอด หรือผลตรวจนับ..."
                    className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-500 shrink-0">ผู้ตรวจนับ:</span>
                    <input
                      type="text"
                      value={performedBy}
                      onChange={(e) => setPerformedBy(e.target.value)}
                      placeholder="ชื่อผู้ตรวจนับ..."
                      className="flex-1 text-xs px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              )}

              {/* Audit Submit Button */}
              <div>
                {!isDiscrepant ? (
                  <button
                    type="button"
                    onClick={handleAdjustSubmit}
                    className="w-full py-2 px-3 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center gap-1.5 transition-colors shadow-xs"
                  >
                    <Check size={14} /> ยืนยันยอดสต็อกถูกต้อง (ตรงกับระบบ)
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleAdjustSubmit}
                    disabled={submitting}
                    className={`w-full py-2 px-3 rounded-lg text-xs font-bold text-white flex items-center justify-center gap-1.5 transition-colors shadow-xs ${
                      diff < 0
                        ? 'bg-rose-600 hover:bg-rose-700 disabled:bg-rose-400'
                        : 'bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400'
                    }`}
                  >
                    {submitting ? (
                      <RefreshCw size={14} className="animate-spin" />
                    ) : (
                      <Scale size={14} />
                    )}
                    💾 บันทึกปรับยอดตามสต็อกจริง ({diff > 0 ? `+${diff}` : diff} {part.Unit || ''})
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* KPI Cards: Current vs Total */}
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[10px] text-slate-400">คลังนี้ ({part.Location_Store || 'หลัก'})</div>
            <div className="font-mono font-black text-slate-800 dark:text-slate-100 text-sm mt-0.5">
              {currentStock.toLocaleString()} <span className="text-[10px] font-normal text-slate-400">{part.Unit || ''}</span>
            </div>
          </div>

          <div className="p-2 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200/80 dark:border-indigo-900/60">
            <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold">รวมทุกคลัง ({multiWarehouseInfo.warehouseCount} คลัง)</div>
            <div className="font-mono font-black text-indigo-700 dark:text-indigo-300 text-sm mt-0.5">
              {multiWarehouseInfo.totalStock.toLocaleString()} <span className="text-[10px] font-normal text-indigo-400">{part.Unit || ''}</span>
            </div>
          </div>

          <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[10px] text-slate-400">เกณฑ์ขั้นต่ำ (Min)</div>
            <div className="font-mono font-semibold text-slate-600 dark:text-slate-300 text-sm mt-0.5">
              {minStock.toLocaleString()} <span className="text-[10px] font-normal text-slate-400">{part.Unit || ''}</span>
            </div>
          </div>
        </div>

        {/* Stock Health Bar */}
        <div className={`p-2.5 rounded-xl border ${healthInfo.bg}`}>
          <div className="flex items-center justify-between text-xs font-bold mb-1">
            <span className={`flex items-center gap-1.5 ${healthInfo.color}`}>
              <HealthIcon size={13} /> {healthInfo.label}
            </span>
            <span className="font-mono text-slate-500 text-[10px]">
              ฿{unitPrice.toLocaleString()} / {part.Unit || 'หน่วย'}
            </span>
          </div>
          <div className="w-full bg-slate-200 dark:bg-slate-700 rounded-full h-1.5 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${healthInfo.barColor}`}
              style={{ width: `${healthInfo.pct}%` }}
            />
          </div>
        </div>

        {/* Multi-Warehouse Distribution Breakdown */}
        {multiWarehouseInfo.warehouseCount > 1 && (
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
              <Building2 size={13} className="text-slate-400" />
              การกระจายสต็อกตามคลัง ({multiWarehouseInfo.warehouseCount} ตำแหน่ง)
            </label>
            <div className="space-y-1 max-h-32 overflow-y-auto">
              {multiWarehouseInfo.locations.map((loc, idx) => {
                const isCurrent = loc.id === (part.id || part._id)
                return (
                  <div
                    key={loc.id || idx}
                    className={`flex items-center justify-between p-1.5 rounded-lg text-xs border ${
                      isCurrent
                        ? 'bg-indigo-50/40 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-800 font-semibold'
                        : 'bg-white dark:bg-slate-900 border-slate-100 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 truncate">
                      <span className="text-slate-700 dark:text-slate-200">{loc.location}</span>
                      {isCurrent && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300">
                          รายการนี้
                        </span>
                      )}
                    </div>
                    <span className="font-mono font-bold text-slate-800 dark:text-slate-100 text-xs">
                      {loc.stock.toLocaleString()} {loc.unit || part.Unit || ''}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        )}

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
            {canMutate && onNavigateIssue && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onNavigateIssue(part)
                }}
                disabled={currentStock <= 0}
                className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-blue-700 dark:text-blue-300 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                title="เบิกอะไหล่นี้"
              >
                <PackageMinus size={13} /> ⚡ เบิก
              </button>
            )}

            {canMutate && onNavigateReturn && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onNavigateReturn(part)
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center gap-1 transition-colors"
                title="คืนอะไหล่เข้าคลังนี้"
              >
                <RotateCcw size={13} /> ↩️ คืน
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {canMutate && onNavigateReorder && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onNavigateReorder(part)
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 flex items-center gap-1 transition-colors"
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
