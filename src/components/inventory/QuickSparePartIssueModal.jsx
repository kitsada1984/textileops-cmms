import { useState, useEffect, useMemo, useRef } from 'react'
import { Check, PackageMinus, RefreshCw, Cpu, Tag, User, FileText, AlertCircle } from 'lucide-react'
import Modal from '../ui/Modal'
import { MachineAPI, SparePartAPI, StockTxnAPI } from '../../api/entities'
import {
  buildStockTxnRecord,
  computeValidatedStockTransition,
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

export default function QuickSparePartIssueModal({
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
  const [note, setNote] = useState('')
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
  useEffect(() => {
    submitTxnIdRef.current = null
    if (open && part) {
      const currentStock = toNumber(part.Stock_Qty)
      setQty(currentStock > 0 ? 1 : 0)
      const defaultMc = Array.isArray(part.Compatible_Machines) && part.Compatible_Machines.length === 1
        ? part.Compatible_Machines[0]
        : ''
      setMc(defaultMc)
      setReference('')
      setPerformedBy(user?.name || user?.username || '')
      setNote('')
      setSubmitting(false)
    }
  }, [open, partIdentifier])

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
  const issueQty = toNumber(qty)
  const remainingAfter = currentStock - issueQty
  const isOutOfStock = currentStock <= 0
  const isOverWithdraw = issueQty > currentStock
  const isInvalidQty = issueQty <= 0 || isOverWithdraw

  const handleIssueSubmit = async (e) => {
    e?.preventDefault?.()
    if (submitting) return
    if (!part) return
    if (isInvalidQty) {
      toast.warning('จำนวนเบิกไม่ถูกต้อง', isOverWithdraw ? `เบิกได้สูงสุด ${currentStock} ${part.Unit || ''}` : 'กรุณาระบุจำนวนเบิกที่มากกว่า 0')
      return
    }
    if (!String(mc || '').trim()) {
      toast.warning('กรุณาระบุเครื่องจักร', 'รายการเบิกอะไหล่จำเป็นต้องระบุเครื่องจักร (M/C)')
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
      const { before: latestStock, after: nextStock } = computeValidatedStockTransition({
        before: latestPart?.Stock_Qty,
        delta: -issueQty,
        label: latestPart?.Part_Code || part.Part_Code,
      })
      const nextStatus = getPartStockStatus(nextStock, latestPart?.Min_Qty ?? part.Min_Qty)
      const dateObj = new Date()
      const performedByValue = performedBy.trim() || user?.name || user?.username || 'ผู้เบิก'
      const requestTxnId = submitTxnIdRef.current || generateStockTxnId(dateObj)
      submitTxnIdRef.current = requestTxnId
      const txnNote = appendMCMetaToNote(note.trim(), mc.trim(), formatLocalDateYMD(dateObj))

      // 1. Atomic conditional stock update + ledger row in the same D1 batch.
      const cas = await SparePartAPI.updateStockCas({
        id: targetPartId,
        part: latestPart,
        expectedStock: latestStock,
        nextStock,
        status: nextStatus,
        txn: {
          TXN_ID: requestTxnId,
          TXN_Type: 'ISSUE',
          Reference: reference.trim(),
          Reference_Type: 'MANUAL',
          Note: txnNote,
          Performed_By: performedByValue,
        },
        recompute: (livePart) => {
          const { after: retryNext } = computeValidatedStockTransition({
            before: livePart?.Stock_Qty,
            delta: -issueQty,
            label: livePart?.Part_Code || part.Part_Code,
          })
          return {
            expectedStock: toNumber(livePart?.Stock_Qty),
            nextStock: retryNext,
            status: getPartStockStatus(retryNext, livePart?.Min_Qty ?? part.Min_Qty),
          }
        },
      })
      updatedPartSnapshot = { ...cas.previousPart, id: targetPartId }
      appliedStock = cas.nextStock
      const partForTxn = cas.data || latestPart

      // 2. Build the callback payload; only create it separately when the
      // backend could not apply the txn atomically (Supabase dev fallback).
      const txnPayload = buildStockTxnRecord({
        txnType: 'ISSUE',
        part: partForTxn,
        partId: targetPartId,
        qtyBefore: cas.expectedStock,
        qtyChange: issueQty,
        qtyAfter: cas.nextStock,
        reference: reference.trim(),
        referenceType: 'MANUAL',
        performedBy: performedByValue,
        note: txnNote,
        date: dateObj,
      })

      if (!cas.txnApplied) await StockTxnAPI.create(txnPayload)

      submitTxnIdRef.current = null
      toast.success(
        'เบิกอะไหล่สำเร็จ',
        `เบิก ${part.Part_Code} (${part.Part_Name_EN || ''}) จำนวน ${issueQty} ${part.Unit || ''} ให้เครื่อง ${mc}`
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
      toast.error('เบิกอะไหล่ไม่สำเร็จ', err.message || 'เกิดข้อผิดพลาดในการบันทึกข้อมูล')
    } finally {
      setSubmitting(false)
    }
  }

  if (!open || !part) return null

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="⚡ เบิกอะไหล่ (Quick Issue)"
      size="md"
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <button type="button" className="btn-outline px-4 text-xs" onClick={onClose} disabled={submitting}>
            ยกเลิก
          </button>
          <button
            type="button"
            className="btn-primary px-5 text-xs bg-blue-600 hover:bg-blue-700 text-white font-bold flex items-center gap-1.5 shadow-md shadow-blue-500/20 disabled:opacity-50"
            onClick={handleIssueSubmit}
            disabled={submitting || isInvalidQty || !String(mc || '').trim() || isOutOfStock}
          >
            {submitting ? (
              <>
                <RefreshCw size={14} className="animate-spin" />
                <span>กำลังบันทึก...</span>
              </>
            ) : (
              <>
                <Check size={14} />
                <span>ยืนยันการเบิกอะไหล่</span>
              </>
            )}
          </button>
        </div>
      }
    >
      <form onSubmit={handleIssueSubmit} className="space-y-4 text-xs">
        {/* Part Summary Box */}
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 flex items-start gap-3">
          {getSparePartImageUrl(part) ? (
            <div className="w-12 h-12 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 flex-shrink-0 bg-white dark:bg-slate-800">
              <ImageThumbnail url={getSparePartImageUrl(part)} alt={part.Part_Code} size={48} />
            </div>
          ) : (
            <div className="w-12 h-12 rounded-lg bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center flex-shrink-0 font-bold font-mono text-sm border border-blue-200 dark:border-blue-800">
              <PackageMinus size={22} />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono font-bold text-sm text-blue-600 dark:text-blue-400">
                {part.Part_Code}
              </span>
              {part.Location_Store && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  คลัง: {part.Location_Store}
                </span>
              )}
              {part.Category && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-300 border border-blue-100 dark:border-blue-800/40">
                  {part.Category}
                </span>
              )}
            </div>
            <div className="text-slate-800 dark:text-slate-200 font-medium truncate mt-0.5 text-xs">
              {part.Part_Name_EN || part.Part_Name_TH || '—'}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 flex items-center gap-1.5">
              <span>คงเหลือปัจจุบัน:</span>
              <span className={`font-mono font-bold ${currentStock <= 0 ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
                {currentStock.toLocaleString()} {part.Unit || ''}
              </span>
            </div>
          </div>
        </div>

        {isOutOfStock && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertCircle size={16} className="flex-shrink-0 text-rose-500" />
            <span>อะไหล่นี้ไม่มีสินค้าคงเหลือในคลัง ไม่สามารถทำรายการเบิกได้</span>
          </div>
        )}

        {/* Quantities & Balance */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-blue-50/50 dark:bg-blue-950/20 border border-blue-100 dark:border-blue-900/40">
          <div>
            <label className="label font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1 mb-1">
              <PackageMinus size={13} className="text-blue-500" />
              <span>จำนวนที่ต้องการเบิก *</span>
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min="0.01"
                max={currentStock}
                step="any"
                disabled={isOutOfStock}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                required
                className={`input text-sm font-bold font-mono w-full ${isOverWithdraw ? 'border-red-500 text-red-600' : ''}`}
                placeholder="ระบุจำนวน"
              />
              <span className="text-xs font-semibold text-slate-500 min-w-[32px]">{part.Unit || 'ชิ้น'}</span>
            </div>
            {isOverWithdraw && (
              <span className="text-[11px] text-red-500 font-medium block mt-1">
                ระบุเกินจำนวนคงเหลือ (สูงสุด {currentStock})
              </span>
            )}
          </div>

          <div>
            <label className="label font-bold text-slate-500 mb-1">ยอดคงเหลือหลังเบิก (คำนวณอัตโนมัติ)</label>
            <div className="h-[38px] flex items-center px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <span className={`font-mono font-black text-sm ${remainingAfter < 0 ? 'text-red-500' : 'text-blue-600 dark:text-blue-400'}`}>
                {remainingAfter.toLocaleString()}
              </span>
              <span className="text-xs text-slate-400 ml-1.5">{part.Unit || ''}</span>
            </div>
          </div>
        </div>

        {/* Target Machine & Performed By */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="label font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1 mb-1">
              <Cpu size={13} className="text-blue-500" />
              <span>เครื่องจักรที่นำไปใช้ (M/C) *</span>
            </label>
            <div className="space-y-1">
              <input
                type="text"
                list="quick-issue-machines-list"
                value={mc}
                onChange={(e) => setMc(e.target.value)}
                placeholder="เลือกหรือพิมพ์ เช่น DA-301M..."
                required
                className="input font-mono font-bold text-xs w-full"
              />
              <datalist id="quick-issue-machines-list">
                {machineOptions.map((opt) => (
                  <option key={opt} value={opt} />
                ))}
              </datalist>
            </div>
            <span className="text-[10px] text-slate-400">เลือกจากรายการหรือพิมพ์เลขเครื่อง</span>
          </div>

          <div>
            <label className="label font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1 mb-1">
              <User size={13} className="text-slate-400" />
              <span>ผู้ขอเบิก / ผู้ทำรายการ</span>
            </label>
            <input
              type="text"
              value={performedBy}
              onChange={(e) => setPerformedBy(e.target.value)}
              placeholder="ชื่อผู้เบิก เช่น ช่างหนึ่ง"
              className="input text-xs w-full"
            />
          </div>
        </div>

        {/* Reference & Note */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="label font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1 mb-1">
              <FileText size={13} className="text-slate-400" />
              <span>เอกสารอ้างอิง / เลขที่งาน</span>
            </label>
            <input
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="เช่น WO-202611... (ถ้ามี)"
              className="input text-xs w-full font-mono"
            />
          </div>

          <div>
            <label className="label font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1 mb-1">
              <Tag size={13} className="text-slate-400" />
              <span>หมายเหตุ (Note)</span>
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="เช่น เปลี่ยนมู่เล่เนื่องจากแตก"
              className="input text-xs w-full"
            />
          </div>
        </div>
      </form>
    </Modal>
  )
}
