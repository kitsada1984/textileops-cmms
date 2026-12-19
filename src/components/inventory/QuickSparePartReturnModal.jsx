import { useState, useEffect, useMemo, useRef } from 'react'
import { Check, RotateCcw, RefreshCw, Cpu, Tag, User, FileText, AlertCircle, Building2, PackageCheck } from 'lucide-react'
import Modal from '../ui/Modal'
import { MachineAPI, SparePartAPI, StockTxnAPI } from '../../api/entities'
import {
  buildStockTxnRecord,
  getPartStockStatus,
  resolveLatestPartRecord,
  rollbackSparePartMutation,
  generateStockTxnId,
  toNumber,
} from '../../utils/inventory'
import { appendMCMetaToNote } from '../../utils/stockMovementMC'
import { useToast } from '../ui/Toast'
import { useAuth } from '../../contexts/AuthContext'
import ImageThumbnail from '../ui/ImageThumbnail'
import { getSparePartImageUrl } from '../../utils/sparePartImage'
import { formatLocalDateYMD } from '../../utils/needleLedger'

const RETURN_REASON_PRESETS = [
  'อะไหล่เหลือจากการซ่อม',
  'เบิกเกินจำนวนที่ใช้จริง',
  'ถอดสับเปลี่ยนคืนคลัง',
  'ยกเลิกการซ่อม/ส่งคืน',
]

export default function QuickSparePartReturnModal({
  open,
  onClose,
  part,
  onSuccess,
  machineList: propMachineList,
}) {
  const { user } = useAuth()
  const toast = useToast()
  const [machines, setMachines] = useState([])
  const [qty, setQty] = useState(1)
  const [mc, setMc] = useState('')
  const [reference, setReference] = useState('')
  const [performedBy, setPerformedBy] = useState('')
  const [note, setNote] = useState('อะไหล่เหลือจากการซ่อม')
  const [submitting, setSubmitting] = useState(false)
  const submitTxnIdRef = useRef(null)

  // Load machine list if not passed from parent
  useEffect(() => {
    if (propMachineList && propMachineList.length > 0) {
      setMachines(propMachineList)
      return
    }
    if (open) {
      MachineAPI.list()
        .then((res) => {
          const list = Array.isArray(res) ? res : res?.data || []
          setMachines(list)
        })
        .catch(() => {})
    }
  }, [open, propMachineList])

  // Reset form when part changes or modal opens
  const partIdentifier = part?.id || part?._id || part?.Part_Code || ''
  const userName = user?.name || user?.username || ''
  useEffect(() => {
    submitTxnIdRef.current = null
    if (open && part) {
      setQty(1)
      const defaultMc = Array.isArray(part.Compatible_Machines) && part.Compatible_Machines.length === 1
        ? part.Compatible_Machines[0]
        : ''
      setMc(defaultMc)
      setReference('คืนอะไหล่')
      setPerformedBy(userName)
      setNote('อะไหล่เหลือจากการซ่อม')
      setSubmitting(false)
    }
  }, [open, partIdentifier, userName])

  const machineOptions = useMemo(() => {
    const set = new Set()
    machines.forEach((m) => {
      const val = String(m.MC || m.Mc || m.Machine_MC || m.Machine_ID || m.name || '').trim()
      if (val) set.add(val)
    })
    if (Array.isArray(part?.Compatible_Machines)) {
      part.Compatible_Machines.forEach((m) => {
        const val = String(m || '').trim()
        if (val) set.add(val)
      })
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th', { numeric: true, sensitivity: 'base' }))
  }, [machines, part])

  const currentStock = toNumber(part?.Stock_Qty)
  const returnQty = toNumber(qty)
  const nextStock = currentStock + returnQty
  const isInvalidQty = returnQty <= 0

  const handleReturnSubmit = async (e) => {
    e?.preventDefault?.()
    if (submitting) return
    if (!part) return
    if (isInvalidQty) {
      toast.warning('จำนวนคืนไม่ถูกต้อง', 'กรุณาระบุจำนวนคืนที่มากกว่า 0')
      return
    }

    setSubmitting(true)
    let updatedPartSnapshot = null
    let appliedStock = null
    try {
      const latestPart = await resolveLatestPartRecord(part, SparePartAPI)
      if (!latestPart) {
        throw new Error(`ไม่พบข้อมูลอะไหล่ ${part.Part_Code || ''} ในระบบ (อาจถูกลบไปแล้ว)`)
      }
      const targetPartId = latestPart?.id || latestPart?._id || part.id || part._id
      const latestStock = toNumber(latestPart?.Stock_Qty)
      const latestNextStock = latestStock + returnQty
      const nextStatus = getPartStockStatus(latestNextStock, latestPart?.Min_Qty ?? part.Min_Qty)
      const dateObj = new Date()
      const performedByValue = performedBy.trim() || user?.name || user?.username || 'ผู้คืน'
      const requestTxnId = submitTxnIdRef.current || generateStockTxnId(dateObj)
      submitTxnIdRef.current = requestTxnId
      const txnNote = appendMCMetaToNote(note.trim() || 'คืนอะไหล่เข้าสต็อก', mc.trim(), formatLocalDateYMD(dateObj))

      // 1. Atomic conditional stock update + ledger row in the same D1 batch.
      const cas = await SparePartAPI.updateStockCas({
        id: targetPartId,
        part: latestPart,
        expectedStock: latestStock,
        nextStock: latestNextStock,
        status: nextStatus,
        txn: {
          TXN_ID: requestTxnId,
          TXN_Type: 'RETURN',
          Reference: reference.trim() || 'คืนอะไหล่',
          Reference_Type: 'MANUAL',
          Note: txnNote,
          Performed_By: performedByValue,
        },
        recompute: (livePart) => {
          const retryExpected = toNumber(livePart?.Stock_Qty)
          const retryNext = retryExpected + returnQty
          return {
            expectedStock: retryExpected,
            nextStock: retryNext,
            status: getPartStockStatus(retryNext, livePart?.Min_Qty ?? part.Min_Qty),
          }
        },
      })
      updatedPartSnapshot = { ...cas.previousPart, id: targetPartId }
      appliedStock = cas.nextStock
      const partForTxn = cas.data || latestPart

      // 2. Build callback payload; create separately only for non-atomic fallback.
      const txnPayload = buildStockTxnRecord({
        txnType: 'RETURN',
        part: partForTxn,
        partId: targetPartId,
        qtyBefore: cas.expectedStock,
        qtyChange: returnQty,
        qtyAfter: cas.nextStock,
        reference: reference.trim() || 'คืนอะไหล่',
        referenceType: 'MANUAL',
        performedBy: performedByValue,
        note: txnNote,
        date: dateObj,
      })

      if (!cas.txnApplied) await StockTxnAPI.create(txnPayload)

      submitTxnIdRef.current = null
      toast.success(
        'คืนอะไหล่สำเร็จ',
        `คืน ${part.Part_Code} จำนวน ${returnQty} ${part.Unit || ''} เข้าคลัง ${part.Location_Store || 'หลัก'} ยอดใหม่: ${cas.nextStock}`
      )
      onSuccess?.({ partId: targetPartId, nextStock: cas.nextStock, txn: txnPayload })
      onClose()
    } catch (err) {
      if (updatedPartSnapshot) {
        await rollbackSparePartMutation({
          sparePartApi: SparePartAPI,
          stockTxnApi: StockTxnAPI,
          previousPart: updatedPartSnapshot,
          appliedQty: appliedStock,
        })
      }
      toast.error('คืนอะไหล่ไม่สำเร็จ', err.message || 'เกิดข้อผิดพลาดในการบันทึกข้อมูล')
    } finally {
      setSubmitting(false)
    }
  }

  if (!open || !part) return null

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="คืนอะไหล่เข้าสต็อก (Quick Return)"
      subtitle={`${part.Part_Code} · ${part.Part_Name_EN || part.Part_Name_TH || 'อะไหล่'}`}
      icon={RotateCcw}
      accentColor="#059669"
      maxWidth="max-w-lg"
    >
      <form onSubmit={handleReturnSubmit} className="space-y-4">
        {/* Part Info Preview Card */}
        <div className="p-3.5 rounded-xl border border-emerald-100 dark:border-emerald-950/60 bg-emerald-50/40 dark:bg-emerald-950/20 flex items-center gap-3">
          {getSparePartImageUrl(part) ? (
            <div className="shrink-0">
              <ImageThumbnail
                url={getSparePartImageUrl(part)}
                alt={part.Part_Code}
                size={44}
              />
            </div>
          ) : (
            <div className="w-11 h-11 rounded-lg bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 flex items-center justify-center font-bold text-xs shrink-0">
              <RotateCcw size={20} />
            </div>
          )}

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-mono font-bold text-emerald-800 dark:text-emerald-300 text-xs">
                {part.Part_Code}
              </span>
              {part.Category && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-200/60 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 font-medium">
                  {part.Category}
                </span>
              )}
            </div>
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate mt-0.5">
              {part.Part_Name_EN || part.Part_Name_TH || '—'}
            </div>
            <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
              <span>คลัง: <strong>{part.Location_Store || 'ไม่ระบุ'}</strong></span>
              <span>•</span>
              <span>สต็อกปัจจุบัน: <strong className="font-mono text-slate-700 dark:text-slate-300">{currentStock} {part.Unit || ''}</strong></span>
            </div>
          </div>
        </div>

        {/* Stock Projection Summary */}
        <div className="grid grid-cols-2 gap-2 text-center p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
          <div>
            <div className="text-[11px] text-slate-400">สต็อกปัจจุบัน</div>
            <div className="font-mono font-bold text-slate-600 dark:text-slate-300 text-sm mt-0.5">
              {currentStock} {part.Unit || ''}
            </div>
          </div>
          <div className="border-l border-slate-200 dark:border-slate-800">
            <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center justify-center gap-1">
              <PackageCheck size={12} /> ยอดหลังคืนเข้าสต็อก
            </div>
            <div className="font-mono font-black text-emerald-600 dark:text-emerald-400 text-base mt-0.5">
              +{returnQty} ➔ {nextStock} {part.Unit || ''}
            </div>
          </div>
        </div>

        {/* Return Quantity Stepper */}
        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
            จำนวนที่ต้องการคืน ({part.Unit || 'ชิ้น'}) <span className="text-red-500">*</span>
          </label>
          <div className="flex items-center gap-2">
            <div className="flex items-center border border-slate-300 dark:border-slate-700 rounded-xl overflow-hidden bg-white dark:bg-slate-900 shadow-sm">
              <button
                type="button"
                onClick={() => setQty((prev) => Math.max(1, toNumber(prev) - 1))}
                disabled={returnQty <= 1}
                className="px-3 py-2 text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed font-bold text-base transition-colors"
                title="ลด 1"
              >
                -
              </button>
              <input
                type="number"
                min="1"
                step="1"
                value={qty}
                onChange={(e) => setQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                className="w-20 text-center font-mono font-bold text-slate-900 dark:text-slate-100 border-x border-slate-200 dark:border-slate-700 py-2 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setQty((prev) => toNumber(prev) + 1)}
                className="px-3 py-2 text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 font-bold text-base transition-colors"
                title="เพิ่ม 1"
              >
                +
              </button>
            </div>

            {/* Quick Presets */}
            <div className="flex items-center gap-1 flex-wrap">
              {[1, 2, 5, 10].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setQty(preset)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all border ${
                    returnQty === preset
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200'
                  }`}
                >
                  +{preset}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Machine Returned From */}
        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
            <Cpu size={14} className="text-slate-400" />
            คืนจากเครื่องจักร (M/C)
            <span className="text-[10px] font-normal text-slate-400">(ระบุหรือไม่ระบุก็ได้)</span>
          </label>
          <div className="relative">
            <input
              type="text"
              list="return-machine-list"
              value={mc}
              onChange={(e) => setMc(e.target.value)}
              placeholder="เช่น LA341M, GK1, คืนจากส่วนกลาง..."
              className="input w-full text-xs"
            />
            <datalist id="return-machine-list">
              {machineOptions.map((opt) => (
                <option key={opt} value={opt} />
              ))}
            </datalist>
          </div>
        </div>

        {/* Reason Presets */}
        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
            <FileText size={14} className="text-slate-400" />
            เหตุผลในการคืน
          </label>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {RETURN_REASON_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setNote(preset)}
                className={`text-[11px] px-2.5 py-1 rounded-lg border transition-all ${
                  note === preset
                    ? 'bg-emerald-100 dark:bg-emerald-950/60 border-emerald-400 text-emerald-800 dark:text-emerald-300 font-semibold'
                    : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100'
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
            placeholder="ระบุเหตุผลในการคืน..."
            className="input w-full text-xs"
          />
        </div>

        {/* Performed By & Warehouse info */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
              <User size={13} className="text-slate-400" /> ผู้คืนอะไหล่
            </label>
            <input
              type="text"
              value={performedBy}
              onChange={(e) => setPerformedBy(e.target.value)}
              placeholder="ชื่อช่าง / ผู้คืน"
              className="input w-full text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
              <Building2 size={13} className="text-slate-400" /> คลังที่รับคืน
            </label>
            <input
              type="text"
              value={part.Location_Store || 'คลังหลัก'}
              disabled
              className="input w-full text-xs bg-slate-100 dark:bg-slate-800 text-slate-500 cursor-not-allowed"
            />
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={submitting || isInvalidQty}
            className="px-5 py-2 rounded-xl text-xs font-bold text-white transition-all shadow-md flex items-center gap-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submitting ? (
              <>
                <RefreshCw size={14} className="animate-spin" />
                กำลังบันทึกคืนสต็อก...
              </>
            ) : (
              <>
                <Check size={15} />
                ยืนยันคืนเข้าสต็อก (+{returnQty})
              </>
            )}
          </button>
        </div>
      </form>
    </Modal>
  )
}
