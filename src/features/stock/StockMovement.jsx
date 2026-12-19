import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Plus,
  RefreshCw,
  ArrowLeftRight,
  Pencil,
  Trash2,
  Package,
  Image as ImageIcon,
  Upload,
  X,
  Layers,
  Sparkles,
  User,
  Cpu,
} from 'lucide-react'
import { format } from 'date-fns'
import useEntity from '../../hooks/useEntity'
import { useRealtimeTables } from '../../api/realtimeSync'
import { StockTxnAPI, SparePartAPI, MachineAPI } from '../../api/entities'
import useWebBuilderMenu, { useFieldOptions } from '../../hooks/useWebBuilderMenu'
import StatusBadge from '../../components/ui/StatusBadge'
import SearchInput from '../../components/ui/SearchInput'
import { useT } from '../../contexts/LanguageContext'
import usePagePerms from '../../hooks/usePagePerms'
import DetailDrawer from '../../components/ui/DetailDrawer'
import { useToast } from '../../components/ui/Toast'
import F from '../../components/ui/FormField'
import FilterSortPanel, { INIT_FS } from '../../components/ui/FilterSortPanel'
import GoogleSheetSyncButton from '../../components/ui/GoogleSheetSyncButton'
import {
  computeValidatedStockTransition,
  generateStockTxnId,
  getPartStockStatus,
  getSignedStockDelta,
  isMissingRowErrorStrict,
  rollbackInventoryOperations,
  toNumber,
} from '../../utils/inventory'
import { getSparePartImageUrl } from '../../utils/sparePartImage'
import { applyFilterSort, buildFilterSortColumns } from '../../utils/filterSort'
import ImagePreviewModal from '../../components/ui/ImagePreviewModal'
import MachinePartsHistoryModal from '../../components/inventory/MachinePartsHistoryModal'
import { useSparePartCategories, DEFAULT_SPARE_PART_CATEGORIES } from '../../modules/sparePart'
import {
  getMovementMC,
  appendMCMetaToNote,
  stripMCMetaFromNote,
  MC_NOTE_PREFIX,
  MACHINE_MC_NOTE_PREFIX,
  getStockTxnDate,
  toInputDateValue,
  formatStockTxnDate,
  DATE_NOTE_PREFIX,
  NO_MC_VALUE,
  SM_TXN_TYPE_OPTIONS,
  buildStockMovementMCOptions,
  matchStockMovementMC,
  matchStockMovementType,
  buildStockMovementPartCodeOptions,
  buildStockMovementWarehousePartOptions,
  buildStockMovementPartNameOptions,
  matchStockMovementPartCode,
  matchStockMovementPartName,
  findMatchingSparePart,
} from '../../utils/stockMovementMC'

export * from './stockMovementHelpers.jsx'
import { StockMovementStats } from './stockMovementStats.jsx'
import { StockEditModal } from './stockEditModal.jsx'
import {
  SM_FILTER_KEYS,
  WAREHOUSE_OPTIONS,
  EMPTY,
  resolveSMColumns,
  getColumnWidthStyle,
  stripImageUrlFromNote,
  parseStockDateInput,
  getHiddenStockCategory,
  buildStockPayload,
  appendStockMetaToNote,
  omitKeys,
  getMissingStockColumn,
} from './stockMovementHelpers.jsx'
import {
  findExistingSparePart,
  buildSparePartPayloadFromMovement,
  planStockTxnEditReconciliation,
  planStockTxnDeleteReversal,
  isTxnReversalAmbiguous,
  isTxnDeleteBalanceAmbiguous,
} from './stockMovementPayload.js'
import {
  resolveStockCellValue,
  renderStockMCButton,
  renderStockTxnTypeCell,
  renderStockQtyChangeCell,
  renderStockImageUrlCell,
  renderStockImagePreviewCell,
  getStockTxnTypeLabel,
} from './stockCellRender.jsx'
import { StockInventoryTable } from './StockInventoryTable.jsx'
import QuickSparePartIssueModal from '../../components/inventory/QuickSparePartIssueModal'

const STOCK_CAS_METADATA_KEYS = [
  'Part_Name_TH',
  'Part_Name_EN',
  'Category',
  'Unit',
  'Unit_Price',
  'Location_Store',
  'Min_Qty',
  'Supplier',
  'Remark',
]

// Ledger columns sent to the atomic D1 edit endpoint. The endpoint drops the
// Supabase-era `created_date` when the live D1 schema does not have it.
const ATOMIC_TXN_FIELDS = [
  'TXN_Type',
  'Part_Code',
  'Part_Name_EN',
  'Unit',
  'Unit_Price',
  'Reference',
  'Reference_Type',
  'Location_Store',
  'Performed_By',
  'Qty_Before',
  'Qty_Change',
  'Qty_After',
  'Note',
  'created_at',
  'created_date',
]

function buildChangedMetadataFields(next, previous) {
  const fields = {}
  for (const key of STOCK_CAS_METADATA_KEYS) {
    if (next?.[key] === undefined) continue
    if (next[key] !== previous?.[key]) fields[key] = next[key]
  }
  return fields
}


export default function StockMovement() {
  const { t } = useT()
  const { canAdd, canEdit, canDelete } = usePagePerms('stock')
  const toast = useToast()
  const { data, loading, load, save, remove } = useEntity(StockTxnAPI)
  const { data: parts, load: loadParts } = useEntity(SparePartAPI)
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const submitTxnIdRef = useRef(null)
  // A stable TXN_ID belongs to one logical submission. It is reset only when a
  // new movement is opened or the current one succeeds, so a retry after a lost
  // response cannot be mistaken for a second movement.
  const [filterSort, setFilterSort] = useState(() => ({
    ...INIT_FS,
    sort: { key: 'created_date', dir: 'desc' },
  }))
  const [activeTab, setActiveTab] = useState('transactions')
  const [quickIssuePart, setQuickIssuePart] = useState(null)
  const [detailRec, setDetailRec] = useState(null)
  const [previewImageModal, setPreviewImageModal] = useState(null)
  const [selectedMachineForHistory, setSelectedMachineForHistory] = useState(null)
  const [machineList, setMachineList] = useState([])

  useEffect(() => {
    MachineAPI.list()
      .then((res) => {
        const rows = res?.data || res || []
        setMachineList(rows)
      })
      .catch(() => {})
  }, [])

  useRealtimeTables(['machines'], () => {
    MachineAPI.list()
      .then((res) => {
        const rows = res?.data || res || []
        setMachineList(rows)
      })
      .catch(() => {})
  })

  const mcOptions = useMemo(() => {
    const fromData = data.map((tx) => getMovementMC(tx)).filter(Boolean)
    const fromMachines = machineList.map((m) => String(m.MC || m.Mc || m.Machine_MC || m.Machine_ID || m.name || '').trim()).filter(Boolean)
    const values = Array.from(new Set([...fromData, ...fromMachines])).sort()
    return values.map((v) => ({ value: v, label: v }))
  }, [data, machineList])

  const mcFilterOptions = useMemo(() => buildStockMovementMCOptions(mcOptions), [mcOptions])

  const partCodeOptions = useMemo(
    () => buildStockMovementPartCodeOptions(parts, data),
    [parts, data]
  )

  const partNameOptions = useMemo(
    () => buildStockMovementPartNameOptions(parts, data),
    [parts, data]
  )

  const warehousePartOptions = useMemo(
    () => buildStockMovementWarehousePartOptions(parts),
    [parts]
  )

  // Summary statistics
  const stats = useMemo(() => {
    const total = data.length
    const receive = data.filter((tx) => tx.TXN_Type === 'RECEIVE').length
    const issue = data.filter((tx) => tx.TXN_Type === 'ISSUE').length
    const adjust = data.filter((tx) => tx.TXN_Type === 'ADJUST').length
    return { total, receive, issue, adjust }
  }, [data])

  const findPartForStockRow = (row = {}) => {
    if (row.Part_ID) {
      const byId = parts.find((part) => String(part.id || part._id) === String(row.Part_ID))
      if (byId) return byId
    }
    const rowCode = String(row.Part_Code || '').trim().toLowerCase()
    const rowLoc = String(row.Location_Store || '').trim().toLowerCase()
    if (rowCode && rowLoc) {
      const exactLoc = parts.find((part) =>
        String(part.Part_Code || '').trim().toLowerCase() === rowCode &&
        String(part.Location_Store || '').trim().toLowerCase() === rowLoc
      )
      if (exactLoc) return exactLoc
    }
    return parts.find((part) => rowCode && String(part.Part_Code || '').trim().toLowerCase() === rowCode)
  }

  const getStockPartImageUrl = (row = {}) => {
    const part = findPartForStockRow(row)
    return getSparePartImageUrl(part || row)
  }

  const getStockCategory = (row = {}) => {
    const part = findPartForStockRow(row)
    return getHiddenStockCategory(row) || part?.Category || ''
  }

  const baseRows = useMemo(() => {
    return data.filter((tx) =>
      [
        tx.TXN_ID,
        tx.Part_Code,
        tx.Part_Name_EN,
        tx.TXN_Type,
        tx.TXN_Type === 'RECEIVE'
          ? 'รับเข้า'
          : tx.TXN_Type === 'RETURN'
            ? 'รับคืน คืนเข้า'
            : tx.TXN_Type === 'ISSUE'
              ? 'เบิกจ่าย'
              : tx.TXN_Type === 'ADJUST'
                ? 'ปรับสต๊อก'
                : '',
        getStockCategory(tx),
        getMovementMC(tx),
        formatStockTxnDate(getStockTxnDate(tx)),
        tx.Reference,
        tx.Performed_By,
        stripImageUrlFromNote(tx.Note),
      ]
        .some((v) => String(v || '').toLowerCase().includes(search.toLowerCase()))
    )
  }, [data, parts, search])

  const { categories: sparePartCategories } = useSparePartCategories(parts)

  const categoryOptions = useMemo(() => {
    const set = new Set(sparePartCategories || DEFAULT_SPARE_PART_CATEGORIES)
    if (Array.isArray(parts)) {
      parts.forEach((p) => {
        if (p?.Category && typeof p.Category === 'string' && p.Category.trim()) {
          set.add(p.Category.trim())
        }
      })
    }
    if (Array.isArray(data)) {
      data.forEach((row) => {
        const cat = getStockCategory ? getStockCategory(row) : (row?.Category || '')
        if (cat && cat !== '—') set.add(cat.trim())
      })
    }
    return Array.from(set).sort((a, b) =>
      a.localeCompare(b, 'th', { numeric: true, sensitivity: 'base' })
    )
  }, [sparePartCategories, parts, data])

  const wbCols = useWebBuilderMenu('/stock-movement')
  const cols = useMemo(() => resolveSMColumns(wbCols, t, categoryOptions), [wbCols, t, categoryOptions])

  const FS_COLS = useMemo(() => buildFilterSortColumns(cols, {
    include: SM_FILTER_KEYS,
    selectOptions: {
      TXN_Type: SM_TXN_TYPE_OPTIONS,
      Category: categoryOptions,
      MC: mcFilterOptions,
      Part_Code: partCodeOptions,
      Part_Name_EN: partNameOptions,
    },
    matchers: {
      TXN_Type: matchStockMovementType,
      MC: matchStockMovementMC,
      Part_Code: matchStockMovementPartCode,
      Part_Name_EN: matchStockMovementPartName,
    },
    valueGetters: {
      created_date: (row) => getStockTxnDate(row),
      Category: getStockCategory,
      MC: getMovementMC,
      Part_Code: (row) => row.Part_Code,
      Part_Name_EN: (row) => row.Part_Name_EN || row.Part_Name_TH,
    },
  }), [cols, categoryOptions, mcFilterOptions, partCodeOptions, partNameOptions])

  const displayRows = useMemo(() => applyFilterSort(baseRows, FS_COLS, filterSort), [baseRows, FS_COLS, filterSort])

  const openNew = () => {
    submitTxnIdRef.current = null
    setForm({
      ...EMPTY,
      created_date: toInputDateValue(new Date()),
    })
    setModal(true)
  }

  const openEdit = (tx) => {
    submitTxnIdRef.current = null
    if (String(tx?.Reference_Type || '').trim().toUpperCase() === 'PO') {
      toast.warning(
        'ไม่สามารถแก้ไขรายการนี้ได้',
        'รายการนี้มาจากใบสั่งซื้อ (PO) กรุณาจัดการผ่านใบสั่งซื้อ เพื่อให้ย้อนสต๊อกได้ถูกต้อง'
      )
      return
    }
    setForm({
      ...EMPTY,
      ...tx,
      // Atomic DB writes store signed Qty_Change for ISSUE/SCRAP; the form and
      // its validator expect a positive magnitude for every non-ADJUST type.
      Qty_Change: String(tx.TXN_Type || '').toUpperCase() === 'ADJUST'
        ? tx.Qty_Change
        : Math.abs(toNumber(tx.Qty_Change)),
      created_date: toInputDateValue(getStockTxnDate(tx)),
      MC: getMovementMC(tx),
      Note: stripImageUrlFromNote(tx.Note),
      Category: getStockCategory(tx),
      ImageUrl: getStockPartImageUrl(tx),
    })
    setModal(true)
    setDetailRec(null)
  }

  useEffect(() => {
    const code = String(form.Part_Code || '').trim()
    const loc = String(form.Location_Store || '').trim()
    const partById = form.Part_ID ? parts.find((p) => (p.id || p._id) === form.Part_ID) : null
    const part = partById || (code
      ? findExistingSparePart(parts, code, loc.toLowerCase(), { strictLocation: Boolean(loc) })
      : null)
    if (!part) {
      const nextAfter = getSignedStockDelta(form.TXN_Type, form.Qty_Change)
      if (toNumber(form.Qty_Before) !== 0 || toNumber(form.Qty_After) !== nextAfter) {
        setForm((prev) => ({ ...prev, Qty_Before: 0, Qty_After: getSignedStockDelta(prev.TXN_Type, prev.Qty_Change) }))
      }
      return
    }

    const editId = form.id || form._id
    const originalTxn = editId ? data.find((tx) => (tx.id || tx._id) === editId) : null
    const sameTargetAsOriginal =
      originalTxn &&
      String(originalTxn.Part_Code || '').trim().toLowerCase() === code.toLowerCase() &&
      String(originalTxn.Location_Store || '').trim().toLowerCase() === loc.toLowerCase()
    const prevDelta = sameTargetAsOriginal
      ? getSignedStockDelta(originalTxn.TXN_Type, originalTxn.Qty_Change)
      : 0

    const before = toNumber(part.Stock_Qty) - prevDelta
    const after = before + getSignedStockDelta(form.TXN_Type, form.Qty_Change)
    if (toNumber(form.Qty_Before) !== before || toNumber(form.Qty_After) !== after) {
      setForm((prev) => ({ ...prev, Qty_Before: before, Qty_After: after }))
    }
  }, [form.id, form._id, form.Part_Code, form.Location_Store, form.Qty_Change, form.TXN_Type, parts, data])

  const applyPartToForm = (partCode, targetLocation = '') => {
    const code = String(partCode || '').trim()
    const loc = String(targetLocation || form.Location_Store || '').trim()
    const part = findMatchingSparePart(parts, code, loc) || parts.find((item) => String(item.Part_Code || '').toLowerCase() === code.toLowerCase())
    setForm((prev) => ({
      ...prev,
      Part_ID: part ? (part.id || part._id || '') : '',
      Part_Code: partCode,
      Part_Name_EN: part ? (part.Part_Name_EN || part.Part_Name_TH || prev.Part_Name_EN) : prev.Part_Name_EN,
      Category: part?.Category || prev.Category,
      Qty_Before: part ? toNumber(part.Stock_Qty) : prev.Qty_Before,
      Qty_After: part ? toNumber(part.Stock_Qty) + getSignedStockDelta(prev.TXN_Type, prev.Qty_Change) : prev.Qty_After,
      Unit: part?.Unit || prev.Unit,
      Unit_Price: part?.Unit_Price !== undefined && part?.Unit_Price !== null ? toNumber(part.Unit_Price) : prev.Unit_Price,
      Location_Store: targetLocation || part?.Location_Store || prev.Location_Store,
    }))
  }

  const applyPartNameToForm = (partName) => {
    const name = String(partName || '').trim()
    const part = findMatchingSparePart(parts, name, form.Location_Store)
    setForm((prev) => ({
      ...prev,
      Part_ID: part ? (part.id || part._id || '') : '',
      Part_Name_EN: partName,
      Part_Code: part?.Part_Code || prev.Part_Code,
      Category: part?.Category || prev.Category,
      Qty_Before: part ? toNumber(part.Stock_Qty) : prev.Qty_Before,
      Qty_After: part ? toNumber(part.Stock_Qty) + getSignedStockDelta(prev.TXN_Type, prev.Qty_Change) : prev.Qty_After,
      Unit: part?.Unit || prev.Unit,
      Unit_Price: part?.Unit_Price !== undefined && part?.Unit_Price !== null ? toNumber(part.Unit_Price) : prev.Unit_Price,
      Location_Store: part?.Location_Store || prev.Location_Store,
    }))
  }

  const applyMovementToSparePart = async (payload, operations = null, txnFields = null) => {
    const partCode = String(payload.Part_Code || '').trim()
    if (!partCode) throw new Error('กรุณากรอกรหัสอะไหล่')

    const targetLoc = String(payload.Location_Store || '').trim().toLowerCase()
    const allParts = await SparePartAPI.list()
    const existing = findExistingSparePart(allParts, partCode, targetLoc, {
      strictLocation: Boolean(targetLoc),
    })

    const delta = getSignedStockDelta(payload.TXN_Type, payload.Qty_Change)
    if (!existing && delta < 0) {
      throw new Error(`ไม่พบอะไหล่ ${partCode}${payload.Location_Store ? ` ในคลัง "${payload.Location_Store}"` : ''} ในระบบ`)
    }

    const { before: initialBefore, after: initialAfter } = computeValidatedStockTransition({
      before: existing?.Stock_Qty,
      delta,
      label: partCode,
    })
    let before = initialBefore
    let after = initialAfter
    const partPayload = buildSparePartPayloadFromMovement(existing, payload, after, getPartStockStatus, {
      allParts,
    })

    let saved
    let txnApplied = false
    if (existing) {
      const existingId = existing.id || existing._id
      const cas = await SparePartAPI.updateStockCas({
        id: existingId,
        part: existing,
        expectedStock: toNumber(existing.Stock_Qty),
        nextStock: after,
        status: partPayload.Status,
        fields: buildChangedMetadataFields(partPayload, existing),
        ...(txnFields ? { txn: txnFields } : {}),
        recompute: (livePart) => {
          const { after: retryAfter } = computeValidatedStockTransition({
            before: livePart?.Stock_Qty,
            delta,
            label: livePart?.Part_Code || partCode,
          })
          return {
            expectedStock: toNumber(livePart?.Stock_Qty),
            nextStock: retryAfter,
            status: getPartStockStatus(retryAfter, livePart?.Min_Qty),
          }
        },
      })
      before = cas.expectedStock
      after = cas.nextStock
      if (cas.replayed) {
        // The original attempt already committed this movement; keep the UI
        // values on the live row and skip any second ledger write.
        const liveQty = toNumber(cas.data?.Stock_Qty)
        if (Number.isFinite(liveQty)) {
          before = liveQty
          after = liveQty
        }
      }
      saved = cas.data
      txnApplied = Boolean(cas.txnApplied)
      // The atomic endpoint already committed stock + ledger. Do not queue a
      // compensating stock write for a later UI reload failure.

    } else if (txnFields && typeof SparePartAPI.updateStockCas === 'function') {
      let createdAtomically = false
      if (typeof SparePartAPI.createStockPartWithOpening === 'function') {
        try {
          // Insert the part and its opening ledger row in one D1 batch. A crash
          // between two client requests can no longer leave a zero part behind.
          const created = await SparePartAPI.createStockPartWithOpening({
            part: partPayload,
            nextStock: after,
            status: partPayload.Status || getPartStockStatus(after, partPayload.Min_Qty),
            txn: txnFields,
          })
          saved = created.data
          txnApplied = true
          createdAtomically = true
          if (created.replayed) {
            // The original attempt already committed this movement; keep the
            // UI values on the live row and skip any second ledger write.
            const liveQty = toNumber(created.data?.Stock_Qty)
            if (Number.isFinite(liveQty)) {
              before = liveQty
              after = liveQty
            }
          } else {
            before = 0
            after = toNumber(created.data?.Stock_Qty ?? after)
          }
        } catch (err) {
          // Supabase (development fallback) has no atomic batch endpoint.
          if (err?.code !== 'ATOMIC_UNSUPPORTED') throw err
        }
      }
      if (!createdAtomically) {
        // Fallback: create at zero, then let the atomic CAS+ledger endpoint
        // apply the movement. A retry reuses the same TXN_ID so the CAS either
        // applies once or replays the committed row.
        const zeroStatus = getPartStockStatus(0, partPayload.Min_Qty)
        const created = await SparePartAPI.create({
          ...partPayload,
          Stock_Qty: 0,
          Status: zeroStatus,
        })
        const createdId = created?.id || created?._id
        if (!createdId) throw new Error('สร้างอะไหล่ใหม่ไม่สำเร็จ')
        const cas = await SparePartAPI.updateStockCas({
          id: createdId,
          part: { ...created, ...partPayload, id: createdId, Stock_Qty: 0, Status: zeroStatus },
          expectedStock: 0,
          nextStock: after,
          status: partPayload.Status,
          txn: txnFields,
          recompute: (livePart) => {
            const { after: retryAfter } = computeValidatedStockTransition({
              before: livePart?.Stock_Qty,
              delta,
              label: livePart?.Part_Code || partCode,
            })
            return {
              expectedStock: toNumber(livePart?.Stock_Qty),
              nextStock: retryAfter,
              status: getPartStockStatus(retryAfter, livePart?.Min_Qty),
            }
          },
        })
        before = cas.replayed ? toNumber(cas.data?.Stock_Qty) : 0
        after = cas.replayed ? toNumber(cas.data?.Stock_Qty) : cas.nextStock
        saved = cas.data
        txnApplied = Boolean(cas.txnApplied)
        // Atomic commit: never compensate it from a later UI reload failure.
      }

    } else {
      saved = await SparePartAPI.create(partPayload)
      if (Array.isArray(operations) && (saved?.id || saved?._id)) {
        operations.push({ kind: 'createPart', id: saved.id || saved._id, stockQty: after })
      }
    }

    await loadParts().catch(() => {})
    return { before, after, partId: saved?.id || saved?._id || existing?.id || null, txnApplied }
  }

  const commitStockEditToSpareParts = async (originalTxn, nextForm, operations = null) => {
    const allParts = await SparePartAPI.list()
    const originalPart = allParts.find(
      (p) => String(p.id || p._id) === String(originalTxn?.Part_ID || '')
    )
    const plan = planStockTxnEditReconciliation({
      originalTxn,
      nextForm,
      allParts,
      getStatus: getPartStockStatus,
    })

    let appliedBefore = plan.before
    let appliedAfter = plan.after
    let atomicApplied = false
    let atomicEligible = false
    let atomicUnavailable = false

    const txnRowId = originalTxn?.id || originalTxn?._id
    // Metadata-only edits (Note/date/reference) have no part delta. On D1 the
    // generic ledger update is blocked, so route them through the atomic
    // endpoint with a zero stock transition instead of the legacy save path.
    if (
      plan.partUpdates.length === 0
      && txnRowId
      && originalTxn?.Part_ID
      && originalPart
      && typeof SparePartAPI.updateStockTxnAtomic === 'function'
    ) {
      const liveStock = toNumber(originalPart.Stock_Qty)
      const fullTxn = buildStockPayload({
        ...nextForm,
        Qty_Before: liveStock,
        Qty_After: liveStock,
        Date: nextForm?.created_date || nextForm?.Date,
      })
      const txnPatch = {}
      for (const key of ATOMIC_TXN_FIELDS) {
        if (fullTxn[key] !== undefined) txnPatch[key] = fullTxn[key]
      }
      // B1: metadata-only edit has zero stock delta — never overwrite the
      // historical ledger quantities with the current live stock balance.
      delete txnPatch.Qty_Before
      delete txnPatch.Qty_Change
      delete txnPatch.Qty_After
      let res = null
      try {
        res = await SparePartAPI.updateStockTxnAtomic({
          txnId: String(txnRowId),
          part: {
            id: originalTxn.Part_ID,
            expectedStock: liveStock,
            nextStock: liveStock,
            status: String(originalPart?.Status || '').trim() || getPartStockStatus(liveStock, originalPart?.Min_Qty),
            fields: {},
          },
          txn: txnPatch,
        })
      } catch (err) {
        // Supabase (development fallback) has no atomic batch endpoint.
        if (err?.code !== 'ATOMIC_UNSUPPORTED') throw err
        atomicUnavailable = true
      }
      if (!atomicUnavailable) {
        await loadParts()
        return {
          before: liveStock,
          after: liveStock,
          partId: originalTxn.Part_ID,
          atomicApplied: Boolean(res),
        }
      }
    }
    if (
      plan.partCreate
      && plan.partUpdates.length > 0
      && txnRowId
      && typeof SparePartAPI.updateStockTxnAtomicMulti === 'function'
    ) {
      const createPayload = plan.partCreate
      const fullTxn = buildStockPayload({
        ...nextForm,
        Qty_Before: plan.before,
        Qty_After: plan.after,
        Date: nextForm?.created_date || nextForm?.Date,
      })
      const txnPatch = {}
      for (const key of ATOMIC_TXN_FIELDS) {
        if (fullTxn[key] !== undefined) txnPatch[key] = fullTxn[key]
      }
      const parts = plan.partUpdates.map((upd) => {
        const prevPart = allParts.find((p) => (p.id || p._id) === upd.id)
        return {
          id: upd.id,
          expectedStock: upd.expectedStock !== undefined
            ? toNumber(upd.expectedStock)
            : toNumber(prevPart?.Stock_Qty),
          nextStock: toNumber(upd.payload?.Stock_Qty),
          status: upd.payload?.Status || getPartStockStatus(upd.payload?.Stock_Qty, prevPart?.Min_Qty),
          fields: buildChangedMetadataFields(upd.payload, prevPart),
        }
      })
      let res = null
      try {
        res = await SparePartAPI.updateStockTxnAtomicMulti({
          txnId: String(txnRowId),
          parts,
          createPart: {
            part: createPayload,
            nextStock: toNumber(createPayload?.Stock_Qty),
            status: createPayload?.Status || getPartStockStatus(createPayload?.Stock_Qty, createPayload?.Min_Qty),
          },
          txn: txnPatch,
        })
      } catch (err) {
        // Supabase (development fallback) has no atomic batch endpoint.
        if (err?.code !== 'ATOMIC_UNSUPPORTED') throw err
        atomicUnavailable = true
      }
      if (res) {
        atomicApplied = true
        await loadParts().catch(() => {})
        return {
          before: plan.before,
          after: plan.after,
          partId: res.createdPart?.id || null,
          atomicApplied,
        }
      }
    }
    if (
      plan.partUpdates.length > 1
      && !plan.partCreate
      && txnRowId
      && typeof SparePartAPI.updateStockTxnAtomicMulti === 'function'
    ) {
      const fullTxn = buildStockPayload({
        ...nextForm,
        Qty_Before: plan.before,
        Qty_After: plan.after,
        Date: nextForm?.created_date || nextForm?.Date,
      })
      const txnPatch = {}
      for (const key of ATOMIC_TXN_FIELDS) {
        if (fullTxn[key] !== undefined) txnPatch[key] = fullTxn[key]
      }
      if (plan.partId) txnPatch.Part_ID = String(plan.partId)
      const parts = plan.partUpdates.map((upd) => {
        const prevPart = allParts.find((p) => (p.id || p._id) === upd.id)
        return {
          id: upd.id,
          expectedStock: upd.expectedStock !== undefined
            ? toNumber(upd.expectedStock)
            : toNumber(prevPart?.Stock_Qty),
          nextStock: toNumber(upd.payload?.Stock_Qty),
          status: upd.payload?.Status || getPartStockStatus(upd.payload?.Stock_Qty, prevPart?.Min_Qty),
          fields: buildChangedMetadataFields(upd.payload, prevPart),
        }
      })
      let res = null
      try {
        res = await SparePartAPI.updateStockTxnAtomicMulti({
          txnId: String(txnRowId),
          parts,
          txn: txnPatch,
        })
      } catch (err) {
        // Supabase (development fallback) has no atomic batch endpoint.
        if (err?.code !== 'ATOMIC_UNSUPPORTED') throw err
        atomicUnavailable = true
      }
      if (res) {
        atomicApplied = true
        // Atomic commit: reload failures must not reverse the committed stock.
        await loadParts().catch(() => {})
        return {
          before: plan.before,
          after: plan.after,
          partId: plan.partId,
          atomicApplied,
        }
      }
    }
    if (
      plan.partUpdates.length === 1 &&
      !plan.partCreate &&
      txnRowId &&
      String(plan.partUpdates[0]?.id) === String(originalTxn?.Part_ID) &&
      typeof SparePartAPI.updateStockTxnAtomic === 'function'
    ) {
      atomicEligible = true
      const upd = plan.partUpdates[0]
      const prevPart = allParts.find((p) => (p.id || p._id) === upd.id)
      const expectedStock = upd.expectedStock !== undefined
        ? toNumber(upd.expectedStock)
        : toNumber(prevPart?.Stock_Qty)
      const nextStock = toNumber(upd.payload?.Stock_Qty)
      const fullTxn = buildStockPayload({
        ...nextForm,
        Qty_Before: plan.before,
        Qty_After: plan.after,
        Date: nextForm?.created_date || nextForm?.Date,
      })
      const txnPatch = {}
      for (const key of ATOMIC_TXN_FIELDS) {
        if (fullTxn[key] !== undefined) txnPatch[key] = fullTxn[key]
      }
      let res = null
      try {
        res = await SparePartAPI.updateStockTxnAtomic({
          txnId: String(txnRowId),
          part: {
            id: upd.id,
            expectedStock,
            nextStock,
            status: upd.payload?.Status || getPartStockStatus(nextStock, prevPart?.Min_Qty),
            fields: buildChangedMetadataFields(upd.payload, prevPart),
          },
          txn: txnPatch,
        })
      } catch (err) {
        // Supabase (development fallback) has no atomic batch endpoint.
        if (err?.code !== 'ATOMIC_UNSUPPORTED') throw err
        atomicUnavailable = true
      }
      if (res) {
        atomicApplied = true
        // Atomic commit: reload failures must not reverse the committed stock.
        await loadParts().catch(() => {})
        return {
          before: plan.before,
          after: plan.after,
          partId: plan.partId,
          atomicApplied,
        }
      }
    }

    // The D1 endpoint refuses orphaned rows itself using real insert order.
    // The legacy CAS path has no such check, so refuse to guess there.
    if (
      (!atomicEligible || atomicUnavailable) &&
      plan.partUpdates.length > 0 &&
      isTxnReversalAmbiguous({ txn: originalTxn, liveStock: originalPart?.Stock_Qty })
    ) {
      throw new Error(
        'สต็อกปัจจุบันเท่ากับยอดก่อนทำรายการนี้ จึงยืนยันไม่ได้ว่ารายการนี้ถูกย้อนไปแล้ว ' +
        'กรุณาตรวจสอบและปรับยอดในทะเบียนอะไหล่ก่อนแก้ไข'
      )
    }

    for (const upd of plan.partUpdates) {
      const prevPart = allParts.find((p) => (p.id || p._id) === upd.id)
      const expectedStock = upd.expectedStock !== undefined
        ? toNumber(upd.expectedStock)
        : toNumber(prevPart?.Stock_Qty)
      const nextStock = toNumber(upd.payload?.Stock_Qty)
      const delta = nextStock - expectedStock
      const cas = await SparePartAPI.updateStockCas({
        id: upd.id,
        part: prevPart || upd.payload,
        expectedStock,
        nextStock,
        status: upd.payload?.Status || getPartStockStatus(nextStock, prevPart?.Min_Qty),
        fields: buildChangedMetadataFields(upd.payload, prevPart),
        recompute: (livePart) => {
          const { after: retryAfter } = computeValidatedStockTransition({
            before: livePart?.Stock_Qty,
            delta,
            label: livePart?.Part_Code || upd.payload?.Part_Code,
          })
          return {
            expectedStock: toNumber(livePart?.Stock_Qty),
            nextStock: retryAfter,
            status: getPartStockStatus(retryAfter, livePart?.Min_Qty),
          }
        },
      })
      if (String(upd.id) === String(plan.partId)) {
        appliedBefore = cas.expectedStock
        appliedAfter = cas.nextStock
      }
      if (Array.isArray(operations)) {
        operations.push({ kind: 'updatePart', id: upd.id, previousPart: { ...cas.previousPart }, appliedQty: cas.nextStock })
      }
    }

    let resolvedPartId = plan.partId
    if (plan.partCreate) {
      const created = await SparePartAPI.create(plan.partCreate)
      resolvedPartId = created?.id || created?._id || resolvedPartId
      if (Array.isArray(operations) && (created?.id || created?._id)) {
        operations.push({
          kind: 'createPart',
          id: created.id || created._id,
          stockQty: toNumber(created?.Stock_Qty ?? plan.partCreate?.Stock_Qty),
        })
      }
    }

    if (plan.partUpdates.length > 0 || plan.partCreate) {
      await loadParts()
    }

    return {
      before: appliedBefore,
      after: appliedAfter,
      partId: resolvedPartId ?? originalTxn.Part_ID ?? null,
      atomicApplied: false,
    }
  }

  const reverseDeletedStockTxn = async (targetTxn, operations = null) => {
    const allParts = await SparePartAPI.list()
    const txnRowId = targetTxn?.id || targetTxn?._id
    const signedDelta = getSignedStockDelta(targetTxn?.TXN_Type, targetTxn?.Qty_Change)
    if (signedDelta === 0) return { atomicApplied: false }

    // Atomic path: let the server decide orphan vs reversal. Do NOT pre-validate
    // the negative transition here, or an orphan whose reversal would go below
    // zero could never be cleaned up.
    const atomicPart = txnRowId && targetTxn?.Part_ID
      ? allParts.find((p) => String(p.id || p._id) === String(targetTxn.Part_ID))
      : null
    if (atomicPart && typeof SparePartAPI.updateStockTxnAtomicDelete === 'function') {
      const liveStock = toNumber(atomicPart.Stock_Qty)
      const rawNextStock = liveStock - signedDelta
      // Ambiguous legacy state: live stock equals the row's pre-transaction
      // balance, so it could already be reversed or later movements could have
      // returned the balance. Never guess silently; ask the user which action
      // they intend. The server enforces the same rule for direct API calls.
      let mode
      if (isTxnDeleteBalanceAmbiguous({ txn: targetTxn, liveStock })) {
        if (confirm('สต็อกปัจจุบันไม่ตรงกับยอดหลังทำรายการนี้\n\nต้องการ "ย้อนสต็อกและลบ" หรือไม่?')) {
          mode = 'reverse'
        } else if (confirm('ต้องการ "ลบเฉพาะรายการ โดยไม่ปรับสต็อก" หรือไม่?')) {
          mode = 'skip'
        } else {
          return { canceled: true }
        }
      }
      let res = null
      let atomicUnavailable = false
      try {
        res = await SparePartAPI.updateStockTxnAtomicDelete({
          txnId: String(txnRowId),
          ...(mode ? { mode } : {}),
          part: {
            id: atomicPart.id || atomicPart._id,
            expectedStock: liveStock,
            nextStock: rawNextStock,
            status: getPartStockStatus(rawNextStock, atomicPart.Min_Qty),
            fields: {},
          },
        })
      } catch (err) {
        // Supabase (development fallback) has no atomic batch endpoint.
        if (err?.code !== 'ATOMIC_UNSUPPORTED') throw err
        atomicUnavailable = true
      }
      if (res) {
        const stockApplied = res.stockApplied !== false
        if (stockApplied && Array.isArray(operations)) {
          operations.push({
            kind: 'updatePart',
            id: atomicPart.id || atomicPart._id,
            previousPart: { ...(res.previousPart || atomicPart) },
            appliedQty: rawNextStock,
          })
        }
        if (stockApplied) await loadParts()
        return { atomicApplied: true, stockApplied }
      }
      if (!atomicUnavailable) {
        throw new Error('ไม่สามารถลบรายการเคลื่อนไหวแบบ atomic ได้ กรุณาลองใหม่')
      }
    }

    // Legacy CAS path: it has no server-side orphan check, so refuse to guess
    // when the live balance matches the row's pre-transaction balance.
    const plan = planStockTxnDeleteReversal({
      txn: targetTxn,
      allParts,
      getStatus: getPartStockStatus,
    })
    if (!plan) return { atomicApplied: false }
    if (isTxnReversalAmbiguous({ txn: targetTxn, liveStock: plan.previousPart?.Stock_Qty })) {
      throw new Error(
        'สต็อกปัจจุบันเท่ากับยอดก่อนทำรายการนี้ จึงยืนยันไม่ได้ว่ารายการนี้ถูกย้อนไปแล้ว ' +
        'กรุณาตรวจสอบและปรับยอดในทะเบียนอะไหล่ก่อนลบ'
      )
    }

    const expectedStock = toNumber(plan.previousPart?.Stock_Qty)
    const nextStock = toNumber(plan.payload?.Stock_Qty)
    const casFields = {}
    for (const key of ['Part_Name_TH', 'Part_Name_EN', 'Category', 'Unit', 'Unit_Price', 'Location_Store', 'Min_Qty', 'Supplier', 'Remark']) {
      if (Object.prototype.hasOwnProperty.call(plan.payload || {}, key)) casFields[key] = plan.payload[key]
    }

    let previousPart = plan.previousPart
    if (typeof SparePartAPI.updateStockCas === 'function') {
      const cas = await SparePartAPI.updateStockCas({
        id: plan.partId,
        part: plan.previousPart,
        expectedStock,
        nextStock,
        status: plan.payload?.Status,
        fields: casFields,
      })
      previousPart = cas.previousPart || plan.previousPart
    } else {
      await SparePartAPI.update(plan.partId, plan.payload)
    }
    if (Array.isArray(operations)) {
      operations.push({ kind: 'updatePart', id: plan.partId, previousPart, appliedQty: nextStock })
    }
    await loadParts()
    return { atomicApplied: false, stockApplied: true }
  }

  const saveStockTxnWithFallback = async (payload) => {
    let toSave = { ...payload }
    while (true) {
      try {
        await save(toSave)
        return
      } catch (error) {
        const missingColumn = getMissingStockColumn(error)
        if (missingColumn && ['MC', 'Machine_MC', 'Category', 'ImageUrl', 'created_date', 'Date'].includes(missingColumn)) {
          toSave = omitKeys(toSave, [missingColumn])
          continue
        }
        throw error
      }
    }
  }

  const submit = async () => {
    if (saving) return
    if (!form.Part_Code) {
      toast.warning('กรุณากรอกข้อมูล', 'รหัสอะไหล่จำเป็นต้องกรอก')
      return
    }
    if (!form.created_date) {
      toast.warning('กรุณาระบุวันที่', 'กรุณาเลือกวันที่ทำรายการ')
      return
    }
    const qtyNum = Number(form.Qty_Change)
    if (!Number.isFinite(qtyNum) || (form.TXN_Type === 'ADJUST' ? qtyNum === 0 : qtyNum <= 0)) {
      toast.warning('จำนวนไม่ถูกต้อง', 'กรุณาระบุจำนวนที่เปลี่ยนแปลงให้มากกว่า 0')
      return
    }
    if (form.TXN_Type === 'ISSUE' && !String(form.MC || '').trim()) {
      toast.warning('กรุณาระบุเลขเครื่องจักร', 'รายการเบิกจ่าย (ISSUE) จำเป็นต้องระบุเครื่องจักร (M/C)')
      return
    }
    setSaving(true)
    const isEdit = !!(form._id || form.id)
    const rollbackOps = []
    try {
      let finalPayload = { ...form, Date: form.created_date }
      const dateObj = parseStockDateInput(form.created_date)
      let stockTxnApplied = false
      if (!isEdit) {
        const requestTxnId = submitTxnIdRef.current || generateStockTxnId(dateObj)
        submitTxnIdRef.current = requestTxnId
        const txnFields = {
          TXN_ID: requestTxnId,
          TXN_Type: form.TXN_Type,
          Reference: form.Reference || '',
          Reference_Type: form.Reference_Type || 'MANUAL',
          Note: appendStockMetaToNote(form.Note, {
            category: getHiddenStockCategory(form),
            mc: form.MC || '',
            date: form.created_date,
          }),
          Performed_By: form.Performed_By || '',
          created_at: dateObj.toISOString(),
        }
        const { before, after, partId, txnApplied } = await applyMovementToSparePart(form, rollbackOps, txnFields)
        stockTxnApplied = Boolean(txnApplied)
        finalPayload = {
          ...finalPayload,
          TXN_ID: requestTxnId,
          Part_ID: partId,
          Qty_Before: before,
          Qty_After: after,
          created_date: dateObj.toISOString(),
        }
      } else {
        const editId = form._id || form.id
        const snapshotTxn = data.find((tx) => (tx.id || tx._id) === editId) || null
        let originalTxn = snapshotTxn
        if (editId && typeof StockTxnAPI?.get === 'function') {
          try {
            const live = await StockTxnAPI.get(editId)
            originalTxn = live || null
          } catch (getErr) {
            if (isMissingRowErrorStrict(getErr)) {
              originalTxn = null
            }
          }
        }
        if (!originalTxn) {
          toast.warning('ไม่พบรายการ', 'รายการนี้อาจถูกลบไปแล้ว')
          setModal(false)
          await load()
          return
        }
        const { before, after, partId, atomicApplied } = await commitStockEditToSpareParts(originalTxn, form, rollbackOps)
        stockTxnApplied = Boolean(atomicApplied)
        finalPayload = {
          ...finalPayload,
          Part_ID: partId,
          Qty_Before: before,
          Qty_After: after,
          created_date: dateObj.toISOString(),
        }
      }

      if (!stockTxnApplied) {
        await saveStockTxnWithFallback(buildStockPayload(finalPayload))
      }
      toast.success(
        isEdit ? 'แก้ไขรายการเคลื่อนไหวสำเร็จ' : 'บันทึกเคลื่อนไหวสต๊อกสำเร็จ',
        `${finalPayload.Part_Code} (${finalPayload.TXN_Type})`
      )
      submitTxnIdRef.current = null
      setModal(false)
      try {
        await load()
      } catch (loadErr) {
        // The stock+ledger write already committed; a stale list is not a
        // reason to report failure or let the operator retry the movement.
        toast.warning('บันทึกสำเร็จ แต่โหลดรายการใหม่ไม่สำเร็จ', loadErr?.message || 'กรุณารีเฟรชหน้าจอ')
      }
    } catch (e) {
      if (rollbackOps.length > 0) {
        await rollbackInventoryOperations({
          sparePartApi: SparePartAPI,
          stockTxnApi: StockTxnAPI,
          operations: rollbackOps,
        })
        await loadParts().catch(() => {})
      }
      toast.error('เกิดข้อผิดพลาด', e.message)
    } finally {
      setSaving(false)
    }
  }

  const [deletingTxnId, setDeletingTxnId] = useState(null)

  const del = async (id) => {
    if (deletingTxnId) return false
    if (!confirm('ยืนยันการลบรายการเคลื่อนไหวสต๊อกนี้?')) return false
    setDeletingTxnId(id)
    const rollbackOps = []
    try {
      const snapshotTxn = data.find((tx) => (tx.id || tx._id) === id) || null
      let targetTxn = snapshotTxn
      if (typeof StockTxnAPI?.get === 'function') {
        try {
          const live = await StockTxnAPI.get(id)
          targetTxn = live || null
        } catch (getErr) {
          if (isMissingRowErrorStrict(getErr)) {
            targetTxn = null
          }
        }
      }
      if (!targetTxn) {
        toast.warning('ไม่พบรายการ', 'รายการนี้อาจถูกลบไปแล้ว')
        await load()
        return false
      }
      if (String(targetTxn.Reference_Type || '').trim().toUpperCase() === 'PO') {
        toast.warning(
          'ไม่สามารถลบรายการนี้ได้',
          'รายการนี้มาจากใบสั่งซื้อ (PO) กรุณายกเลิกใบสั่งซื้อแทน เพื่อให้ย้อนสต๊อกได้อย่างถูกต้อง'
        )
        return false
      }
      const result = await reverseDeletedStockTxn(targetTxn, rollbackOps)
      if (result?.canceled) return false
      const { atomicApplied } = result
      // The atomic endpoint deletes the ledger row in the same batch as the
      // stock reversal; a second client-side delete would 404/miss. Reload the
      // ledger so the removed row disappears from this tab immediately.
      if (atomicApplied) await load()
      else await remove(id)
      toast.success('ลบรายการสำเร็จ')
      return true
    } catch (e) {
      if (rollbackOps.length > 0) {
        await rollbackInventoryOperations({
          sparePartApi: SparePartAPI,
          stockTxnApi: StockTxnAPI,
          operations: rollbackOps,
        }).catch(() => {})
        await loadParts().catch(() => {})
      }
      toast.error('เกิดข้อผิดพลาด', e?.message || String(e || ''))
      return false
    } finally {
      setDeletingTxnId(null)
    }
  }

  const renderCellContent = (row, col) => {
    const val = resolveStockCellValue(row, col, { getStockPartImageUrl, getStockCategory, getMovementMC, getStockTxnDate })

    if (val === null || val === undefined || val === '') {
      return <span className="text-slate-300 dark:text-slate-700 font-mono text-center block">—</span>
    }

    if (col.field === 'MC') {
      return renderStockMCButton(val, setSelectedMachineForHistory)
    }

    if (col.field === 'TXN_ID') {
      return (
        <span className="font-mono font-bold text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md text-[11px]">
          {String(val)}
        </span>
      )
    }

    if (col.field === 'TXN_Type') {
      return renderStockTxnTypeCell(val)
    }

    if (col.field === 'Part_Code') {
      return <span className="font-mono font-black text-blue-600 dark:text-blue-400">{String(val)}</span>
    }

    if (col.field === 'Part_Name_EN') {
      return <span className="font-bold text-slate-800 dark:text-slate-100">{String(val)}</span>
    }

    if (col.field === 'Qty_Change') {
      return renderStockQtyChangeCell(val, row)
    }

    if (col.field === 'Qty_Before' || col.field === 'Qty_After') {
      return <span className="font-mono text-slate-600 dark:text-slate-400 text-xs">{Number(val).toLocaleString()}</span>
    }

    if (col.field === 'Unit_Price') {
      return <span className="font-mono text-slate-600 dark:text-slate-400 text-xs">฿{Number(val).toLocaleString()}</span>
    }

    if (col.type === 'datetime' || col.field === 'created_date') {
      return <span className="font-mono text-slate-500 text-[11px]">{formatStockTxnDate(val)}</span>
    }

    if (col.field === 'ImageUrl') {
      return renderStockImageUrlCell(val, (e) => e.stopPropagation())
    }

    if (col.field === 'ImagePreview') {
      return renderStockImagePreviewCell(val, row, { setPreviewImageModal, onStop: (e) => e.stopPropagation() })
    }

    if (col.field === 'Note') {
      return <span className="text-slate-500 truncate max-w-[200px] block">{stripImageUrlFromNote(val)}</span>
    }

    return <span className="text-slate-700 dark:text-slate-300 text-xs">{String(val)}</span>
  }

  const handleRefresh = async () => {
    await Promise.all([load(), loadParts()])
  }

  return (
    <div className="space-y-5">
      {/* ── SUMMARY STATS CARDS ──────────────────────────────── */}
      <StockMovementStats stats={stats} />

      {/* ── VIEW SWITCH (Ledger vs Stock Inventory) ─────────── */}
      <div
        className="tab-strip mb-4 pb-2 sm:pb-1.5 flex-nowrap"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <button
          type="button"
          onClick={() => setActiveTab('transactions')}
          className={`tab-pill flex-1 min-w-[170px] sm:min-w-[200px] h-11 justify-center whitespace-nowrap text-center ${
            activeTab === 'transactions' ? 'tab-pill-active' : ''
          }`}
        >
          <ArrowLeftRight size={16} className="shrink-0" />
          <span className="whitespace-nowrap">ประวัติเคลื่อนไหว</span>
          <span className={`tab-pill-badge shrink-0 ${activeTab === 'transactions' ? 'bg-white/20 text-white' : ''}`}>
            {data.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('inventory')
            loadParts()
          }}
          className={`tab-pill flex-1 min-w-[170px] sm:min-w-[200px] h-11 justify-center whitespace-nowrap text-center ${
            activeTab === 'inventory' ? 'tab-pill-active' : ''
          }`}
        >
          <Package size={16} className="shrink-0" />
          <span className="whitespace-nowrap">สต๊อกพร้อมเบิก</span>
          <span className={`tab-pill-badge shrink-0 ${activeTab === 'inventory' ? 'bg-white/20 text-white' : ''}`}>
            {parts.length}
          </span>
        </button>
      </div>

      {/* ── TOOLBAR ───────────────────────────────────────────── */}
      <div className="space-y-2">
        {/* Tier 1: Search & Desktop Actions */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex-1">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder={
                activeTab === 'transactions'
                  ? 'ค้นหา เลขรายการ / รหัสอะไหล่ / ชื่ออะไหล่ / M/C / ผู้ดำเนินการ...'
                  : 'ค้นหา อะไหล่ในคลัง / รหัส / ชื่อ / คลัง / เครื่องที่ใช้ได้...'
              }
              className="w-full"
            />
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              className="btn-outline text-xs px-3 py-2 min-h-[44px] flex items-center gap-1.5"
              title={t('refresh')}
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">{t('refresh')}</span>
            </button>

            {canAdd && (
              <button
                type="button"
                onClick={openNew}
                className="btn-primary text-xs px-3.5 sm:px-4 py-2 min-h-[44px] hidden sm:flex items-center gap-1.5 shadow-md shadow-blue-500/20"
              >
                <Plus size={15} />
                <span>บันทึกเคลื่อนไหว</span>
              </button>
            )}
          </div>
        </div>

        {/* Tier 2: Horizontal Utility Scroll Strip (Only for transactions view) */}
        {activeTab === 'transactions' && (
          <div className="toolbar-scroll-strip text-xs">
            <FilterSortPanel cols={FS_COLS} value={filterSort} onChange={setFilterSort} />
            <GoogleSheetSyncButton
              sheetName="เคลื่อนไหวสต๊อก"
              columns={cols}
              rows={displayRows}
              totalCount={data.length}
              valueGetters={{
                created_date: (row) => formatStockTxnDate(getStockTxnDate(row)),
                Category: getStockCategory,
                MC: getMovementMC,
                ImageUrl: getStockPartImageUrl,
                ImagePreview: getStockPartImageUrl,
                Note: (row) => stripImageUrlFromNote(row.Note),
              }}
            />
          </div>
        )}
      </div>

      {/* ── MAIN CONTENT (CONDITIONAL VIEW) ────────────────────── */}
      {activeTab === 'inventory' ? (
        <StockInventoryTable
          parts={parts}
          search={search}
          loading={loading}
          onQuickIssue={setQuickIssuePart}
          canMutate={canAdd || canEdit}
          t={t}
        />
      ) : (
        <div className="card overflow-hidden border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="overflow-x-auto">
            <table className="table w-full text-xs">
              <thead>
                <tr className="bg-slate-50/90 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-bold uppercase tracking-wider text-[11px]">
                  {cols.map((c) => (
                    <th key={c.field} style={getColumnWidthStyle(c)} className="py-3 px-3 text-left whitespace-nowrap">
                      {c.label}
                    </th>
                  ))}
                  <th className="py-3 px-3 text-center w-24">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {loading && (
                  <tr>
                    <td colSpan={cols.length + 1} className="text-center py-12 text-slate-400">
                      <RefreshCw size={24} className="animate-spin mx-auto mb-2 opacity-50" />
                      <span>{t('loading')}</span>
                    </td>
                  </tr>
                )}
                {!loading && displayRows.map((tx, i) => (
                  <tr
                    key={tx._id || tx.id || i}
                    onClick={() => setDetailRec(tx)}
                    className="hover:bg-blue-50/40 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    {cols.map((c) => (
                      <td key={c.field} style={getColumnWidthStyle(c)} className="py-2.5 px-3 whitespace-nowrap">
                        {renderCellContent(tx, c)}
                      </td>
                    ))}
                    <td onClick={(e) => e.stopPropagation()} className="py-2.5 px-3 text-center whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEdit(tx)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
                            title="แก้ไขรายการเคลื่อนไหว"
                          >
                            <Pencil size={13} />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            disabled={!!deletingTxnId}
                            onClick={() => del(tx._id || tx.id)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors disabled:opacity-40"
                            title="ลบรายการ"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {!loading && !displayRows.length && (
                  <tr>
                    <td colSpan={cols.length + 1} className="text-center py-12 text-slate-400">
                      <ArrowLeftRight size={32} className="mx-auto mb-2 opacity-40 text-slate-400" />
                      <p className="font-semibold text-slate-600 dark:text-slate-400">{t('no_data')}</p>
                      <p className="text-[11px] mt-0.5 text-slate-400">กดปุ่ม "+ บันทึกเคลื่อนไหว" เพื่อเริ่มต้นทำรายการ</p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── DETAIL DRAWER ─────────────────────────────────────── */}
      <DetailDrawer
        open={!!detailRec}
        onClose={() => setDetailRec(null)}
        title={detailRec?.TXN_ID}
        subtitle={detailRec ? `${detailRec.Part_Code} · ${detailRec.Part_Name_EN || ''}` : ''}
        icon={ArrowLeftRight}
        accentColor="#2563eb"
        canEdit={canEdit}
        canDelete={canDelete}
        onEdit={() => openEdit(detailRec)}
        onDelete={async () => {
          const ok = await del(detailRec._id || detailRec.id)
          if (ok !== false) setDetailRec(null)
        }}
        groups={detailRec ? [
          {
            label: 'ข้อมูลรายการเคลื่อนไหว',
            fields: [
              { label: 'เลขรายการ', value: detailRec.TXN_ID, mono: true },
              { label: 'ประเภทรายการ', value: getStockTxnTypeLabel(detailRec.TXN_Type) },
              { label: 'วันที่ทำรายการ', value: formatStockTxnDate(getStockTxnDate(detailRec)) || null },
              { label: 'รหัสอะไหล่', value: detailRec.Part_Code, mono: true },
              { label: 'ชื่ออะไหล่', value: detailRec.Part_Name_EN },
              { label: 'หมวดหมู่', value: getStockCategory(detailRec) },
              { label: 'ลิงก์รูปภาพ', value: getStockPartImageUrl(detailRec), full: true },
            ].filter((f) => f.value),
          },
          {
            label: 'การเปลี่ยนแปลงสต๊อก',
            fields: [
              { label: 'จำนวนก่อนทำ', value: `${detailRec.Qty_Before} ${detailRec.Unit || ''}` },
              { label: 'จำนวนที่เปลี่ยนแปลง', value: `${getSignedStockDelta(detailRec.TXN_Type, detailRec.Qty_Change) > 0 ? '+' : ''}${getSignedStockDelta(detailRec.TXN_Type, detailRec.Qty_Change)} ${detailRec.Unit || ''}` },
              { label: 'จำนวนคงเหลือหลังทำ', value: `${detailRec.Qty_After} ${detailRec.Unit || ''}` },
              { label: 'คลัง/สถานที่เก็บ', value: detailRec.Location_Store },
            ].filter((f) => f.value),
          },
          {
            label: 'อ้างอิงและผู้ดำเนินการ',
            fields: [
              ...(getMovementMC(detailRec) ? [{
                label: 'เครื่องจักร (M/C)',
                mono: true,
                node: (
                  <button
                    type="button"
                    onClick={() => setSelectedMachineForHistory(getMovementMC(detailRec))}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:hover:bg-blue-900/50 dark:text-blue-300 border border-blue-200 dark:border-blue-800 transition-colors shadow-xs"
                    title={`ดูประวัติอะไหล่เครื่อง ${getMovementMC(detailRec)}`}
                  >
                    <Cpu size={13} className="text-blue-500" />
                    <span>{getMovementMC(detailRec)}</span>
                    <span className="text-[10px] font-normal text-blue-500 underline ml-1">ดูประวัติเครื่อง</span>
                  </button>
                ),
              }] : []),
              { label: 'เอกสารอ้างอิง', value: detailRec.Reference },
              { label: 'ประเภทอ้างอิง', value: detailRec.Reference_Type },
              { label: 'ผู้ทำรายการ', value: detailRec.Performed_By },
              { label: 'หมายเหตุ', value: stripImageUrlFromNote(detailRec.Note), full: true },
            ].filter((f) => f && (f.node || f.value)),
          },
        ].filter((g) => g.fields.length > 0) : []}
      />

      {/* ── ADD / EDIT MODAL ──────────────────────────────────── */}
      <StockEditModal modal={modal} setModal={setModal} form={form} setForm={setForm} saving={saving} submit={submit} parts={parts} t={t} applyPartNameToForm={applyPartNameToForm} applyPartToForm={applyPartToForm} categoryOptions={categoryOptions} mcOptions={mcOptions} partCodeOptions={partCodeOptions} partNameOptions={partNameOptions} warehousePartOptions={warehousePartOptions} />


      {/* ── IMAGE PREVIEW MODAL ───────────────────────────────── */}
      <ImagePreviewModal
        open={!!previewImageModal}
        onClose={() => setPreviewImageModal(null)}
        url={previewImageModal?.url}
        title={previewImageModal?.title}
      />

      {/* ── MACHINE PARTS HISTORY MODAL ───────────────────────── */}
      <MachinePartsHistoryModal
        open={!!selectedMachineForHistory}
        onClose={() => setSelectedMachineForHistory(null)}
        machineCode={selectedMachineForHistory}
        transactions={data}
        onSelectTxn={(tx) => {
          setSelectedMachineForHistory(null)
          setDetailRec(tx)
        }}
      />

      {/* ── QUICK ISSUE MODAL ─────────────────────────────────── */}
      <QuickSparePartIssueModal
        open={!!quickIssuePart}
        onClose={() => setQuickIssuePart(null)}
        part={quickIssuePart}
        machineList={machineList}
        onSuccess={handleRefresh}
      />

      {/* Mobile Floating Action Button (FAB) for Stock Movement */}
      {canAdd && (
        <button
          type="button"
          onClick={openNew}
          className="btn-fab"
          title="บันทึกเคลื่อนไหว"
          aria-label="บันทึกเคลื่อนไหว"
        >
          <Plus size={26} strokeWidth={2.5} />
        </button>
      )}
    </div>
  )
}
