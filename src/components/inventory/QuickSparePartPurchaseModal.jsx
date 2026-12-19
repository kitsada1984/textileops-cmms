import { useState, useEffect, useMemo, useRef } from 'react'
import { format } from 'date-fns'
import {
  ShoppingCart,
  Sparkles,
  RefreshCw,
  ArrowUpRight,
  PackageCheck,
  Building2,
} from 'lucide-react'
import Modal from '../ui/Modal'
import SearchableDropdown from '../ui/SearchableDropdown'
import { PurchaseOrderAPI, SparePartAPI, StockTxnAPI } from '../../api/entities'
import {
  buildStockTxnRecord,
  generateNextUniquePartCode,
  resolvePartCodeForNameChange,
  getPartStockStatus,
  resolveLatestPartRecord,
  rollbackInventoryOperations,
  generateStockTxnId,
  toNumber,
} from '../../utils/inventory'
import {
  appendPOMetaToNote,
  buildPurchasePayload,
  createEmptyPOItem,
  ensureMissingSparePartsForPO,
  getPOItemApplyKey,
  isNewCatalogPOItem,
} from '../../features/purchasing/purchaseOrderUtils.jsx'
import { WAREHOUSE_OPTIONS } from '../../features/stock/stockMovementHelpers.jsx'
import { DEFAULT_SPARE_PART_CATEGORIES } from '../../modules/sparePart'
import { findMatchingSparePart } from '../../utils/stockMovementMC'
import { findExistingSparePart } from '../../features/stock/stockMovementPayload.js'
import { useToast } from '../ui/Toast'
import { useAuth } from '../../contexts/AuthContext'

function computeRecommendedOrderQty(part) {
  if (!part) return 1
  const current = toNumber(part.Stock_Qty)
  const min = toNumber(part.Min_Qty)
  return Math.max(1, min * 2 - current)
}

function buildInitialQuickPOState(part) {
  return {
    poNumber: `PO-${Date.now().toString().slice(-6)}`,
    partCode: part?.Part_Code || '',
    partName: part?.Part_Name_EN || part?.Part_Name_TH || '',
    category: part?.Category || 'อะไหล่',
    unit: part?.Unit || '',
    locationStore: part?.Location_Store || '',
    qty: computeRecommendedOrderQty(part),
    unitPrice: part?.Unit_Price ? String(part.Unit_Price) : '',
    supplier: part?.Supplier || '',
    status: 'ORDERED',
    note: '',
  }
}

async function applyImmediateReceiptToSparePart({
  item,
  poNumber,
  supplier,
  catalogList,
  performedBy,
  operations = null,
  txnId = '',
}) {
  const targetLoc = String(item?.Location_Store || '').trim()
  const matched =
    findExistingSparePart(catalogList, item.Part_Code, targetLoc, {
      strictLocation: Boolean(targetLoc),
    }) ||
    catalogList.find(
      (p) => String(p?.Part_Code || '').trim().toLowerCase() === String(item.Part_Code || '').trim().toLowerCase()
    )
  const latestPart = await resolveLatestPartRecord(matched, SparePartAPI)
  const targetId = latestPart?.id || latestPart?._id
  if (!targetId) {
    throw new Error(`ไม่พบรายการอะไหล่ ${item?.Part_Code || ''} สำหรับรับเข้าสต็อกทันที กรุณาลองใหม่อีกครั้ง`)
  }

  const before = toNumber(latestPart.Stock_Qty)
  const qtyDelta = toNumber(item.Qty)
  const after = before + qtyDelta
  const nextStatus = getPartStockStatus(after, latestPart.Min_Qty)
  const dateObj = new Date()
  const txnNote = `รับเข้าทันทีจากใบสั่งซื้อด่วน ${poNumber} (+${qtyDelta})`
  const requestTxnId = txnId || generateStockTxnId(dateObj)
  const atomicTxn = {
    TXN_ID: requestTxnId,
    TXN_Type: 'RECEIVE',
    Reference: poNumber,
    Reference_Type: 'PO',
    Note: txnNote,
    Performed_By: performedBy,
    created_at: dateObj.toISOString(),
  }

  let previousPart = latestPart
  let txnApplied = false
  let atomicTxnId = null
  if (typeof SparePartAPI.updateStockCas === 'function') {
    const cas = await SparePartAPI.updateStockCas({
      id: targetId,
      part: latestPart,
      expectedStock: before,
      nextStock: after,
      status: nextStatus,
      fields: {
        Supplier: latestPart.Supplier || supplier || '',
      },
      txn: atomicTxn,
    })
    previousPart = cas.previousPart || latestPart
    txnApplied = Boolean(cas.txnApplied)
    atomicTxnId = cas.txnId || null
  } else {
    await SparePartAPI.update(targetId, {
      ...latestPart,
      Supplier: latestPart.Supplier || supplier || '',
      Stock_Qty: after,
      Status: nextStatus,
    })
  }
  if (Array.isArray(operations)) {
    operations.push({ kind: 'updatePart', id: targetId, previousPart: { ...previousPart, id: targetId }, appliedQty: after })
  }

  if (!txnApplied) {
    const createdTxn = await StockTxnAPI.create(
      buildStockTxnRecord({
        txnType: 'RECEIVE',
        part: latestPart,
        partId: targetId,
        qtyBefore: before,
        qtyChange: qtyDelta,
        qtyAfter: after,
        reference: poNumber,
        referenceType: 'PO',
        performedBy,
        note: txnNote,
        date: dateObj,
      })
    )
    atomicTxnId = createdTxn?.id || createdTxn?._id || null
  }
  if (Array.isArray(operations) && atomicTxnId) {
    operations.push({ kind: 'createTxn', id: atomicTxnId })
  }
}

export async function persistQuickPurchaseOrder({
  formState,
  existingParts,
  totalAmount,
  performedBy,
  txnId = '',
}) {
  const trimmedName = String(formState.partName || '').trim()
  const qtyNum = toNumber(formState.qty)
  const todayStr = format(new Date(), 'yyyy-MM-dd')
  const liveParts = typeof SparePartAPI?.list === 'function' ? await SparePartAPI.list() : existingParts

  const poItem = createEmptyPOItem({
    Part_Code: String(formState.partCode || '').trim(),
    Part_Name_EN: trimmedName,
    Category: formState.category || 'อะไหล่',
    Unit: String(formState.unit || '').trim(),
    Location_Store: String(formState.locationStore || '').trim(),
    Qty: qtyNum,
    UnitPrice: toNumber(formState.unitPrice),
    Total_Amount: totalAmount,
    Detail: trimmedName,
  })

  const poFormMeta = {
    PO_Number: formState.poNumber.trim() || `PO-${Date.now().toString().slice(-6)}`,
    Supplier: formState.supplier.trim(),
    Location_Store: String(formState.locationStore || '').trim(),
    Category: formState.category || 'อะไหล่',
  }

  const rollbackOps = []
  try {
    const { updatedItems, createdCount, catalogList } = await ensureMissingSparePartsForPO({
      items: [poItem],
      form: poFormMeta,
      sparePartApi: SparePartAPI,
      existingParts: liveParts,
      operations: rollbackOps,
    })

    const finalItem = updatedItems[0]
    const isImmediateReceive = formState.status === 'RECEIVED'

    if (isImmediateReceive) {
      await applyImmediateReceiptToSparePart({
        item: finalItem,
        poNumber: poFormMeta.PO_Number,
        supplier: poFormMeta.Supplier,
        catalogList,
        performedBy,
        operations: rollbackOps,
        txnId,
      })
    }

    const poPayload = buildPurchasePayload({
      PO_Number: poFormMeta.PO_Number,
      Status: isImmediateReceive ? 'RECEIVED' : 'ORDERED',
      Order_Date: todayStr,
      Received_Date: isImmediateReceive ? todayStr : '',
      LastUpdated: todayStr,
      Supplier: poFormMeta.Supplier,
      Category: finalItem.Category,
      Part_Code: finalItem.Part_Code,
      Part_Name_EN: finalItem.Part_Name_EN,
      Items: [finalItem],
      Note: appendPOMetaToNote(formState.note.trim(), {
        category: finalItem.Category,
        partCode: finalItem.Part_Code,
        partName: finalItem.Part_Name_EN,
        appliedQty: isImmediateReceive ? qtyNum : 0,
        appliedPartCode: isImmediateReceive ? finalItem.Part_Code : '',
        appliedItems: isImmediateReceive
          ? JSON.stringify({ [getPOItemApplyKey(finalItem, poFormMeta) || finalItem.Part_Code]: qtyNum })
          : '',
      }),
    })

    const savedPO = await PurchaseOrderAPI.create(poPayload)
    return { savedPO, finalItem, poNumber: poFormMeta.PO_Number, qtyNum, createdCount, isImmediateReceive }
  } catch (err) {
    await rollbackInventoryOperations({
      sparePartApi: SparePartAPI,
      stockTxnApi: StockTxnAPI,
      operations: rollbackOps,
    })
    throw err
  }
}

export default function QuickSparePartPurchaseModal({
  open,
  onClose,
  initialPart = null,
  existingParts = [],
  categories = DEFAULT_SPARE_PART_CATEGORIES,
  onSuccess,
  onOpenFullPurchasing,
}) {
  const { user } = useAuth()
  const toast = useToast()
  const [formState, setFormState] = useState(() => buildInitialQuickPOState(initialPart))
  const [submitting, setSubmitting] = useState(false)
  const submitTxnIdRef = useRef(null)
  useEffect(() => { if (!open) submitTxnIdRef.current = null }, [open])

  const canCreatePO = useMemo(() => {
    if (!user) return false
    if (user.role === 'admin') return true
    if (user.role === 'viewer') return false
    if (user.permissions !== undefined) {
      let parsed = user.permissions
      if (typeof parsed === 'string') {
        try { parsed = JSON.parse(parsed) } catch { parsed = {} }
      }
      const list = parsed?.purchasing
      return Array.isArray(list) && list.includes('add')
    }
    return !user.role
  }, [user])

  useEffect(() => {
    if (open) {
      setFormState(buildInitialQuickPOState(initialPart))
    }
  }, [open, initialPart])

  const partOptions = useMemo(() => {
    return (Array.isArray(existingParts) ? existingParts : []).map((p) => {
      const code = p.Part_Code || ''
      const name = p.Part_Name_EN || p.Part_Name_TH || ''
      const rawLoc = String(p.Location_Store || '').trim()
      const loc = rawLoc ? ` [${rawLoc}]` : ''
      return {
        value: code ? `${code}::${rawLoc}` : (name || ''),
        label: `${code} · ${name}${loc} (เหลือ ${toNumber(p.Stock_Qty)} ${p.Unit || ''})`,
      }
    })
  }, [existingParts])

  const isNewPart = useMemo(
    () =>
      isNewCatalogPOItem(
        {
          Part_Code: formState.partCode,
          Part_Name_EN: formState.partName,
          Location_Store: formState.locationStore,
        },
        existingParts
      ),
    [formState.partCode, formState.partName, formState.locationStore, existingParts]
  )

  const totalAmount = toNumber(formState.qty) * toNumber(formState.unitPrice)

  const handleSelectOrTypePartName = (rawName) => {
    const rawStr = String(rawName || '').trim()
    let matched = null
    let displayName = rawStr
    if (rawStr.includes('::')) {
      const sep = rawStr.indexOf('::')
      const selCode = rawStr.slice(0, sep).trim().toLowerCase()
      const selLoc = rawStr.slice(sep + 2).trim().toLowerCase()
      matched = (Array.isArray(existingParts) ? existingParts : []).find(
        (p) =>
          String(p.Part_Code || '').trim().toLowerCase() === selCode &&
          String(p.Location_Store || '').trim().toLowerCase() === selLoc
      ) || null
      if (matched) {
        displayName = matched.Part_Name_EN || matched.Part_Name_TH || matched.Part_Code || rawStr
      }
    } else if (rawStr) {
      matched = findMatchingSparePart(existingParts, rawStr, formState.locationStore)
    }
    if (matched) {
      setFormState((prev) => ({
        ...prev,
        partName: matched.Part_Name_EN || matched.Part_Name_TH || displayName,
        partCode: resolvePartCodeForNameChange({
          matchedPart: matched,
          name: rawStr,
          existingParts,
          fallbackCode: prev.partCode,
        }),
        category: matched.Category || prev.category,
        unit: matched.Unit || prev.unit,
        locationStore: matched.Location_Store || prev.locationStore,
        unitPrice: matched.Unit_Price ? String(matched.Unit_Price) : prev.unitPrice,
        supplier: prev.supplier || matched.Supplier || '',
      }))
      return
    }

    setFormState((prev) => ({
      ...prev,
      partName: rawName,
      partCode: resolvePartCodeForNameChange({
        name: rawStr,
        existingParts,
      }),
    }))
  }

  const handleSubmit = async (e) => {
    e?.preventDefault?.()
    if (submitting) return
    if (!canCreatePO) {
      toast.warning('ไม่มีสิทธิ์สั่งซื้อ', 'คุณไม่มีสิทธิ์สร้างใบสั่งซื้อ')
      return
    }
    const trimmedName = String(formState.partName || '').trim()
    const qtyNum = toNumber(formState.qty)
    if (!trimmedName) {
      toast.warning('กรุณากรอกข้อมูล', 'กรุณาระบุชื่ออะไหล่ หรือเลือกรายการที่ต้องการสั่งซื้อ')
      return
    }
    if (qtyNum <= 0) {
      toast.warning('จำนวนไม่ถูกต้อง', 'กรุณาระบุจำนวนสั่งซื้อมากกว่า 0')
      return
    }

    setSubmitting(true)
    try {
      const {
        savedPO,
        finalItem,
        poNumber,
        qtyNum,
        createdCount,
        isImmediateReceive,
      } = await persistQuickPurchaseOrder({
        formState,
        existingParts,
        totalAmount,
        performedBy: user?.name || user?.username || 'ผู้สั่งซื้อ',
        txnId: (() => {
          if (!submitTxnIdRef.current) submitTxnIdRef.current = generateStockTxnId(new Date())
          return submitTxnIdRef.current
        })(),
      })

      const createdNote = createdCount > 0 ? ' + เพิ่มรายการใหม่เข้าทะเบียนอะไหล่อัตโนมัติแล้ว' : ''
      const receiveNote = isImmediateReceive ? ' และรับเข้าสต๊อกทันที' : ''
      submitTxnIdRef.current = null
      toast.success(
        'เปิดใบสั่งซื้อสำเร็จ',
        `PO: ${poNumber} · ${finalItem.Part_Code} (${qtyNum} ${finalItem.Unit || 'หน่วย'})${receiveNote}${createdNote}`
      )
      onSuccess?.({ po: savedPO, item: finalItem, createdCount, received: isImmediateReceive })
      onClose()
    } catch (err) {
      toast.error('เปิดใบสั่งซื้อไม่สำเร็จ', err.message || 'เกิดข้อผิดพลาดในการบันทึก')
    } finally {
      setSubmitting(false)
    }
  }

  if (!open) return null

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="🛒 เปิดใบสั่งซื้อด่วน (จากหน้าอะไหล่)"
      subtitle={
        isNewPart
          ? 'พิมพ์ชื่อรายการใหม่ที่ไม่พบในระบบ → ระบบจะสร้างรหัสและเพิ่มเข้าทะเบียนอะไหล่ให้อัตโนมัติ'
          : 'เลือกอะไหล่เดิม หรือพิมพ์ชื่อใหม่เพื่อเปิดใบสั่งซื้อทันที'
      }
      icon={ShoppingCart}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        {isNewPart && (
          <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 flex items-center gap-2 font-semibold">
            <Sparkles size={15} className="text-emerald-600 shrink-0" />
            <span>ยังไม่พบรายการนี้ในทะเบียน — เมื่อกดบันทึก ระบบจะสร้างอะไหล่รหัส {formState.partCode || 'อัตโนมัติ'} เข้าหน้าแรกให้อัตโนมัติ</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              ชื่ออะไหล่ (เลือกจากรายการเดิม หรือพิมพ์ชื่ออะไหล่ใหม่) *
            </label>
            <SearchableDropdown
              id="quick-po-part-name"
              value={formState.partName}
              onChange={handleSelectOrTypePartName}
              options={partOptions}
              placeholder="พิมพ์ชื่ออะไหล่ เช่น ตลับลูกปืน 6204..."
              allowCustom={true}
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                รหัสอะไหล่
              </label>
              <button
                type="button"
                onClick={() =>
                  setFormState((prev) => ({
                    ...prev,
                    partCode: generateNextUniquePartCode(existingParts, []),
                  }))
                }
                className="text-[10px] font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-0.5"
              >
                <Sparkles size={10} /> รหัสอัตโนมัติ
              </button>
            </div>
            <input
              type="text"
              value={formState.partCode}
              onChange={(e) => setFormState((prev) => ({ ...prev, partCode: e.target.value }))}
              placeholder="ระบบสร้างอัตโนมัติเมื่อเว้นว่าง"
              className="input text-xs py-1.5 px-2.5 w-full font-mono font-bold text-blue-600 dark:text-blue-400"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              เลขใบสั่งซื้อ (PO No.)
            </label>
            <input
              type="text"
              value={formState.poNumber}
              onChange={(e) => setFormState((prev) => ({ ...prev, poNumber: e.target.value }))}
              className="input text-xs py-1.5 px-2.5 w-full font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              หมวดหมู่
            </label>
            <select
              value={formState.category}
              onChange={(e) => setFormState((prev) => ({ ...prev, category: e.target.value }))}
              className="select text-xs py-1.5 px-2.5 w-full"
            >
              {(categories || DEFAULT_SPARE_PART_CATEGORIES).map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                หน่วยนับ
              </label>
              <input
                type="text"
                value={formState.unit}
                onChange={(e) => setFormState((prev) => ({ ...prev, unit: e.target.value }))}
                placeholder="ชิ้น, ตัว"
                className="input text-xs py-1.5 px-2.5 w-full"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1">
                <Building2 size={11} /> คลังปลายทาง
              </label>
              <select
                value={formState.locationStore}
                onChange={(e) => setFormState((prev) => ({ ...prev, locationStore: e.target.value }))}
                className="select text-xs py-1.5 px-2.5 w-full"
              >
                <option value="">คลังหลัก</option>
                {WAREHOUSE_OPTIONS.map((wh) => (
                  <option key={wh} value={wh}>{wh}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                จำนวนสั่งซื้อ *
              </label>
              <input
                type="number"
                min="1"
                value={formState.qty}
                onChange={(e) => setFormState((prev) => ({ ...prev, qty: e.target.value }))}
                className="input text-xs py-1.5 px-2.5 w-full font-mono font-bold text-center"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                ราคา/หน่วย (บาท)
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={formState.unitPrice}
                onChange={(e) => setFormState((prev) => ({ ...prev, unitPrice: e.target.value }))}
                placeholder="0.00"
                className="input text-xs py-1.5 px-2.5 w-full font-mono text-right"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              ผู้จัดจำหน่าย (Supplier)
            </label>
            <input
              type="text"
              value={formState.supplier}
              onChange={(e) => setFormState((prev) => ({ ...prev, supplier: e.target.value }))}
              placeholder="ชื่อร้านหรือบริษัทที่สั่งซื้อ"
              className="input text-xs py-1.5 px-2.5 w-full"
            />
          </div>
        </div>

        {/* Execution mode: Order pending vs Receive immediately */}
        <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setFormState((prev) => ({ ...prev, status: 'ORDERED' }))}
            className={`p-2 rounded-lg border text-left transition-all ${
              formState.status === 'ORDERED'
                ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-400 text-blue-700 dark:text-blue-200 font-bold shadow-xs'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600'
            }`}
          >
            <div className="text-xs">📝 เปิดใบสั่งซื้อ (รอรับของ)</div>
            <div className="text-[10px] opacity-75">สร้างรายการอะไหล่รอรับเข้าคลัง</div>
          </button>
          <button
            type="button"
            onClick={() => setFormState((prev) => ({ ...prev, status: 'RECEIVED' }))}
            className={`p-2 rounded-lg border text-left transition-all ${
              formState.status === 'RECEIVED'
                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-400 text-emerald-700 dark:text-emerald-200 font-bold shadow-xs'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600'
            }`}
          >
            <div className="text-xs flex items-center gap-1">
              <PackageCheck size={13} /> ซื้อแล้วรับเข้าสต๊อกทันที
            </div>
            <div className="text-[10px] opacity-75">บวกยอดสต๊อกพร้อมลงประวัติรับเข้า</div>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
            รวมเป็นเงิน: <span className="font-mono text-blue-600 dark:text-blue-400">฿{totalAmount.toLocaleString()}</span>
          </div>
          <div className="flex items-center gap-2">
            {onOpenFullPurchasing && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onOpenFullPurchasing(initialPart)
                }}
                className="btn-outline text-[11px] px-2.5 py-1.5 flex items-center gap-1"
              >
                <span>ไปแท็บจัดซื้อเต็มรูปแบบ</span>
                <ArrowUpRight size={12} />
              </button>
            )}
            <button type="button" onClick={onClose} className="btn-outline px-3 py-1.5 text-xs">
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn-primary px-4 py-1.5 text-xs flex items-center gap-1.5"
            >
              {submitting ? <RefreshCw size={13} className="animate-spin" /> : <ShoppingCart size={13} />}
              <span>{formState.status === 'RECEIVED' ? 'บันทึกสั่งซื้อ & รับเข้าสต๊อก' : 'ยืนยันเปิดใบสั่งซื้อ'}</span>
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
