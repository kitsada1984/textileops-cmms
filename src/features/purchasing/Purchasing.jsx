import { useMemo, useState, useEffect, useRef } from 'react'
import { useSearchParams, useLocation } from 'react-router-dom'
import {
  Plus,
  Pencil,
  Trash2,
  RefreshCw,
  ShoppingCart,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  ExternalLink,
  Upload,
  Check,
  X,
  Layers,
  Sparkles,
  Tag,
  Package,
  PackageCheck,
  Phone,
  Mail,
  User,
  Building,
  FileText,
  Ban,
  AlertTriangle,
  Filter,
} from 'lucide-react'
import { format } from 'date-fns'
import useEntity from '../../hooks/useEntity'
import { PurchaseOrderAPI, PO_STATUS, SparePartAPI, StockTxnAPI } from '../../api/entities'
import useWebBuilderMenu from '../../hooks/useWebBuilderMenu'
import Modal from '../../components/ui/Modal'
import SearchInput from '../../components/ui/SearchInput'
import { useT } from '../../contexts/LanguageContext'
import usePagePerms from '../../hooks/usePagePerms'
import DetailDrawer from '../../components/ui/DetailDrawer'
import { useToast } from '../../components/ui/Toast'
import F from '../../components/ui/FormField'
import SearchableDropdown from '../../components/ui/SearchableDropdown'
import FilterSortPanel, { INIT_FS } from '../../components/ui/FilterSortPanel'
import GoogleSheetSyncButton from '../../components/ui/GoogleSheetSyncButton'
import { uploadMedia } from '../../modules/media'
import {
  buildStockTxnRecord,
  computeValidatedStockTransition,
  generateNextUniquePartCode,
  resolvePartCodeForNameChange,
  getPartStockStatus,
  isMissingRowErrorStrict,
  rollbackInventoryOperations,
  generateStockTxnId,
  toNumber,
} from '../../utils/inventory'
import { WAREHOUSE_OPTIONS } from '../stock/stockMovementHelpers.jsx'
import { findExistingSparePart } from '../stock/stockMovementPayload.js'
import { appendSparePartImageMeta, preserveRemarkWithSparePartImageMeta, getSparePartImageUrl } from '../../utils/sparePartImage'
import { useSparePartCategories, DEFAULT_SPARE_PART_CATEGORIES } from '../../modules/sparePart'
import {
  buildStockMovementPartCodeOptions,
  buildStockMovementPartNameOptions,
  findMatchingSparePart,
} from '../../utils/stockMovementMC'
import { applyFilterSort, buildFilterSortColumns } from '../../utils/filterSort'
import PdfPreviewModal from '../../components/ui/PdfPreviewModal'
import { generatePurchasingPdfProps } from '../../utils/pdfDocGenerators'
import ImagePreviewModal from '../../components/ui/ImagePreviewModal'
import ImageThumbnail from '../../components/ui/ImageThumbnail'

export * from './purchaseOrderUtils.jsx'
import { PurchasingStats } from './purchasingStats.jsx'
import {
  PURCHASING_STATUS_OPTIONS,
  matchesPOStatusFilter,
  createEmptyPOItem,
  parsePOItems,
  calculatePOTotals,
  resolvePOColumns,
  getPOAppliedItems,
  getPOItemApplyKey,
  parsePOAppliedKey,
  getItemAppliedInfo,
  resolvePOAppliedKeyReconciliation,
  doesPOItemMatchSelectedCode,
  buildPOReceiveKey,
  buildPOReverseKey,
  resolvePOReverseCycleId,
  appendPOReceiveKeyToNote,
  extractPOReceiveKey,
  parsePOReceiveKey,
  findStockTxnByReceiveKey,
  resolvePOReceiveReplay,
  buildPOReceiveConflictMessage,
  buildPurchasePayload,
  buildQuickReceivePayload,
  buildPOReceiveSelectionPlan,
  aggregatePOItemsByKey,
  buildCancelPOPayload,
  computeReceiveDelta,
  PURCHASE_IMAGE_FOLDER,
  EMPTY,
  StatusPill,
  getColumnWidthStyle,
  extractHiddenNoteValue,
  stripHiddenNoteMeta,
  appendPOMetaToNote,
  getPOImageUrl,
  getPOCategory,
  getPOPartCode,
  getPOPartName,
  getPOAppliedQty,
  getPOAppliedPartCode,
  omitKeys,
  getMissingPurchaseOrderColumn,
  shouldRollbackPOInventory,
  isNewCatalogPOItem,
  ensureMissingSparePartsForPO,
  APPLIED_ITEMS_NOTE_PREFIX,
} from './purchaseOrderUtils.jsx'


export default function Purchasing({ initialLocationState, onConsumeInitialState, onPartsMutated } = {}) {
  const { t } = useT()
  const { canAdd, canEdit, canDelete } = usePagePerms('purchasing')
  const toast = useToast()
  const { data, loading, load, save, remove } = useEntity(PurchaseOrderAPI)
  const { data: parts, load: loadParts } = useEntity(SparePartAPI)
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const formTotals = useMemo(() => calculatePOTotals(form.Items), [form.Items])
  const [saving, setSaving] = useState(false)
  const [uploadingImage, setUploadingImage] = useState(false)
  const uploadGenRef = useRef(0)
  // Set when the receive-claim heartbeat reports the lock was lost (TTL passed
  // or another user claimed the PO); the receive must abort before the save.
  const claimLostRef = useRef(false)
  useEffect(() => {
    uploadGenRef.current += 1
    setUploadingImage(false)
  }, [modal, form?.id, form?._id])
  const [filterSort, setFilterSort] = useState(INIT_FS)
  const [detailRec, setDetailRec] = useState(null)
  const [pdfItem, setPdfItem] = useState(null)
  const [previewImageModal, setPreviewImageModal] = useState(null)
  const [receiveItem, setReceiveItem] = useState(null)
  const [selectedReceiveLineIds, setSelectedReceiveLineIds] = useState([])
  const [receiveDate, setReceiveDate] = useState('')
  const [receiveNote, setReceiveNote] = useState('')
  const [receiving, setReceiving] = useState(false)
  const [cancelPOItem, setCancelPOItem] = useState(null)
  const [cancelReason, setCancelReason] = useState('')
  const [cancellingPO, setCancellingPO] = useState(false)

  const [deletingId, setDeletingId] = useState(null)

  // Status Multi-Select Filter State
  const [statusFilters, setStatusFilters] = useState([]) // [] = ALL

  const toggleStatusFilter = (statusVal) => {
    setStatusFilters((prev) =>
      prev.includes(statusVal) ? prev.filter((s) => s !== statusVal) : [...prev, statusVal]
    )
  }

  // Live counts for status filter cards
  const statusCounts = useMemo(() => {
    const counts = { ALL: data.length, ORDERED: 0, RECEIVED: 0, CANCELLED: 0 }
    data.forEach((p) => {
      const s = String(p.Status || 'ORDERED').toUpperCase().trim()
      if (s === 'CANCELLED' || s === 'ยกเลิก') counts.CANCELLED += 1
      else if (s === 'RECEIVED' || s === 'ได้รับของแล้ว' || s === 'รับของแล้ว') counts.RECEIVED += 1
      else counts.ORDERED += 1
    })
    return counts
  }, [data])

  // Summary statistics
  const stats = useMemo(() => {
    const total = data.length
    const ordered = statusCounts.ORDERED
    const received = statusCounts.RECEIVED
    const cancelled = statusCounts.CANCELLED
    const totalAmount = data.reduce((acc, p) => acc + (Number(p.Total_Amount) || 0), 0)
    return { total, ordered, received, cancelled, totalAmount }
  }, [data, statusCounts])

  const baseRows = useMemo(() => {
    return data.filter((p) => {
      // 1. Status Filter (Multi-select)
      if (!matchesPOStatusFilter(p.Status, statusFilters)) return false

      // 2. Search Filter
      const items = parsePOItems(p)
      const itemTexts = items.map((it) => `${it.Part_Code} ${it.Part_Name_EN} ${it.Category} ${it.Detail}`).join(' ')
      return [
        p.PO_Number,
        p.Supplier,
        getPOPartCode(p),
        getPOPartName(p),
        getPOCategory(p),
        p.Detail,
        stripHiddenNoteMeta(p.Note),
        itemTexts,
      ].some((v) =>
        String(v || '').toLowerCase().includes(search.toLowerCase())
      )
    })
  }, [data, search, statusFilters])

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
        const cat = getPOCategory ? getPOCategory(row) : (row?.Category || '')
        if (cat && cat !== '—') set.add(cat.trim())
      })
    }
    return Array.from(set).sort((a, b) =>
      a.localeCompare(b, 'th', { numeric: true, sensitivity: 'base' })
    )
  }, [sparePartCategories, parts, data])

  const partCodeOptions = useMemo(
    () => buildStockMovementPartCodeOptions(parts, data),
    [parts, data]
  )

  const partNameOptions = useMemo(
    () => buildStockMovementPartNameOptions(parts, data),
    [parts, data]
  )

  const wbCols = useWebBuilderMenu('/purchasing')
  const cols = useMemo(() => resolvePOColumns(wbCols, categoryOptions), [wbCols, categoryOptions])
  const FS_COLS = useMemo(() => buildFilterSortColumns(cols, {
    selectOptions: { Status: PO_STATUS, Category: categoryOptions },
    valueGetters: {
      Part_Code: getPOPartCode,
      Part_Name_EN: getPOPartName,
      Category: getPOCategory,
      ImageUrl: getPOImageUrl,
      ImagePreview: getPOImageUrl,
      Note: (row) => stripHiddenNoteMeta(row.Note),
    },
  }), [cols, categoryOptions])

  const displayRows = useMemo(() => applyFilterSort(baseRows, FS_COLS, filterSort), [baseRows, FS_COLS, filterSort])

  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()

  // 1-Click Purchase Request from SpareParts
  useEffect(() => {
    const stateSource = initialLocationState || location?.state
    const autoOpen = searchParams.get('autoOpen') === 'true' || stateSource?.autoOpen
    const partCode = searchParams.get('partCode') || stateSource?.partCode
    const partName = searchParams.get('partName') || stateSource?.partName
    const qty = searchParams.get('qty') || stateSource?.qty
    const price = searchParams.get('price') || stateSource?.price
    const supplier = searchParams.get('supplier') || stateSource?.supplier
    const category = searchParams.get('category') || stateSource?.category
    const locationStore = searchParams.get('locationStore') || stateSource?.locationStore || ''

    if (autoOpen && (partCode || partName)) {
      if (!canAdd) {
        toast.warning('ไม่มีสิทธิ์', 'คุณไม่มีสิทธิ์สร้างใบสั่งซื้อใหม่')
        if (searchParams.get('autoOpen')) {
          setSearchParams({}, { replace: true })
        }
        if (initialLocationState?.autoOpen) {
          onConsumeInitialState?.()
        }
        return
      }
      const qtyNum = parseFloat(qty) || 1
      const priceNum = parseFloat(price) || 0
      const initialItem = createEmptyPOItem({
        Part_Code: partCode || '',
        Part_Name_EN: partName || '',
        Detail: partName || partCode || '',
        Qty: qtyNum,
        UnitPrice: priceNum || '',
        Total_Amount: qtyNum * priceNum,
        Category: category || 'อะไหล่',
        Location_Store: locationStore || '',
      })
      setForm({
        ...EMPTY,
        PO_Number: `PO-${Date.now().toString().slice(-6)}`,
        Order_Date: format(new Date(), 'yyyy-MM-dd'),
        Part_Code: partCode || '',
        Part_Name_EN: partName || '',
        Detail: partName || partCode || '',
        Qty: qtyNum,
        UnitPrice: priceNum || '',
        Total_Amount: qtyNum * priceNum,
        Supplier: supplier || '',
        Category: category || 'อะไหล่',
        ...(locationStore ? { Location_Store: locationStore } : {}),
        Items: [initialItem],
      })
      setModal(true)
      if (searchParams.get('autoOpen')) {
        setSearchParams({}, { replace: true })
      }
      if (initialLocationState?.autoOpen) {
        onConsumeInitialState?.()
      }
    }
  }, [searchParams, location.state, initialLocationState, onConsumeInitialState, canAdd])

  const openNew = () => {
    setForm({
      ...EMPTY,
      PO_Number: `PO-${Date.now().toString().slice(-6)}`,
      Order_Date: format(new Date(), 'yyyy-MM-dd'),
      Items: [createEmptyPOItem()],
    })
    setModal(true)
  }

  const openEdit = (p) => {
    const items = parsePOItems(p)
    const { totalQty, totalAmount } = calculatePOTotals(items)
    const appliedItems = getPOAppliedItems(p)
    setForm({
      ...p,
      Note: stripHiddenNoteMeta(p.Note),
      _appliedItemsMeta: Object.keys(appliedItems).length > 0 ? JSON.stringify(appliedItems) : '',
      ImageUrl: getPOImageUrl(p),
      Category: getPOCategory(p),
      Part_Code: getPOPartCode(p),
      Part_Name_EN: getPOPartName(p),
      Items: items.length > 0 ? items : [createEmptyPOItem()],
      Qty: totalQty || p.Qty || '',
      Total_Amount: totalAmount || p.Total_Amount || '',
    })
    setModal(true)
    setDetailRec(null)
  }

  const handleAddItem = () => {
    setForm((prev) => {
      const currentItems = Array.isArray(prev.Items) ? [...prev.Items] : []
      const newItem = createEmptyPOItem({
        Category: prev.Category || 'อะไหล่',
      })
      const nextItems = [...currentItems, newItem]
      const { totalQty, totalAmount } = calculatePOTotals(nextItems)
      return {
        ...prev,
        Items: nextItems,
        Qty: totalQty,
        Total_Amount: totalAmount,
      }
    })
  }

  const handleRemoveItem = (index) => {
    setForm((prev) => {
      const currentItems = Array.isArray(prev.Items) ? [...prev.Items] : []
      if (currentItems.length <= 1) return prev
      currentItems.splice(index, 1)
      const { totalQty, totalAmount } = calculatePOTotals(currentItems)
      return {
        ...prev,
        Items: currentItems,
        Qty: totalQty,
        Total_Amount: totalAmount,
        Part_Code: currentItems[0]?.Part_Code || '',
        Part_Name_EN: currentItems[0]?.Part_Name_EN || '',
      }
    })
  }

  const handleItemFieldChange = (index, field, value) => {
    setForm((prev) => {
      const currentItems = Array.isArray(prev.Items) ? [...prev.Items] : []
      if (!currentItems[index]) return prev
      const updatedItem = { ...currentItems[index], [field]: value }
      if (field === 'Qty' || field === 'UnitPrice') {
        const q = field === 'Qty' ? toNumber(value) : toNumber(updatedItem.Qty)
        const p = field === 'UnitPrice' ? toNumber(value) : toNumber(updatedItem.UnitPrice)
        updatedItem.Total_Amount = q * p
      }
      currentItems[index] = updatedItem
      const { totalQty, totalAmount } = calculatePOTotals(currentItems)
      return {
        ...prev,
        Items: currentItems,
        Qty: totalQty,
        Total_Amount: totalAmount,
      }
    })
  }

  const handleItemPartCodeChange = (index, partCode) => {
    const code = String(partCode || '').trim()

    setForm((prev) => {
      const currentItems = Array.isArray(prev.Items) ? [...prev.Items] : []
      if (!currentItems[index]) return prev
      const current = currentItems[index]
      const lineLoc = String(current.Location_Store || prev.Location_Store || '').trim()
      const part = code ? findMatchingSparePart(parts, code, lineLoc) : null
      const nextUnitPrice = part?.Unit_Price !== undefined && part?.Unit_Price !== null ? toNumber(part.Unit_Price) : current.UnitPrice
      const nextQty = toNumber(current.Qty) || 1
      const updatedItem = {
        ...current,
        Part_Code: code,
        Part_Name_EN: part ? (part.Part_Name_EN || part.Part_Name_TH || current.Part_Name_EN) : current.Part_Name_EN,
        Category: part?.Category || current.Category,
        Unit: part?.Unit || current.Unit || '',
        Location_Store: current.Location_Store || part?.Location_Store || prev.Location_Store || '',
        UnitPrice: nextUnitPrice,
        Total_Amount: (part && part.Unit_Price !== undefined && part.Unit_Price !== null)
          ? toNumber(nextUnitPrice) * nextQty
          : ((toNumber(nextUnitPrice) * nextQty) || current.Total_Amount),
        Detail: current.Detail || (part ? (part.Part_Name_EN || part.Part_Name_TH || '') : ''),
      }
      currentItems[index] = updatedItem
      const { totalQty, totalAmount } = calculatePOTotals(currentItems)
      return {
        ...prev,
        Items: currentItems,
        Supplier: prev.Supplier || part?.Supplier || '',
        Qty: totalQty,
        Total_Amount: totalAmount,
        Part_Code: currentItems[0]?.Part_Code || '',
        Part_Name_EN: currentItems[0]?.Part_Name_EN || '',
      }
    })
  }

  const handleItemPartNameChange = (index, partName) => {
    const name = String(partName || '').trim()

    setForm((prev) => {
      const currentItems = Array.isArray(prev.Items) ? [...prev.Items] : []
      if (!currentItems[index]) return prev
      const current = currentItems[index]
      const lineLoc = String(current.Location_Store || prev.Location_Store || '').trim()
      const part = name ? findMatchingSparePart(parts, name, lineLoc) : null
      const code = resolvePartCodeForNameChange({
        matchedPart: part,
        name,
        existingParts: parts,
        draftItems: currentItems,
        excludeIndex: index,
      })
      const nextUnitPrice = part?.Unit_Price !== undefined && part?.Unit_Price !== null ? toNumber(part.Unit_Price) : current.UnitPrice
      const nextQty = toNumber(current.Qty) || 1
      const updatedItem = {
        ...current,
        Part_Name_EN: name,
        Part_Code: code,
        Category: part?.Category || current.Category,
        Unit: part?.Unit || current.Unit || '',
        Location_Store: current.Location_Store || part?.Location_Store || prev.Location_Store || '',
        UnitPrice: nextUnitPrice,
        Total_Amount: (part && part.Unit_Price !== undefined && part.Unit_Price !== null)
          ? toNumber(nextUnitPrice) * nextQty
          : ((toNumber(nextUnitPrice) * nextQty) || current.Total_Amount),
        Detail: current.Detail || name,
      }
      currentItems[index] = updatedItem
      const { totalQty, totalAmount } = calculatePOTotals(currentItems)
      return {
        ...prev,
        Items: currentItems,
        Supplier: prev.Supplier || part?.Supplier || '',
        Qty: totalQty,
        Total_Amount: totalAmount,
        Part_Code: currentItems[0]?.Part_Code || '',
        Part_Name_EN: currentItems[0]?.Part_Name_EN || '',
      }
    })
  }

  const handleGenerateItemCode = (index) => {
    let generatedCode = ''
    setForm((prev) => {
      const currentItems = Array.isArray(prev.Items) ? [...prev.Items] : []
      if (!currentItems[index]) return prev
      generatedCode = generateNextUniquePartCode(parts, currentItems, index)
      currentItems[index] = { ...currentItems[index], Part_Code: generatedCode }
      return {
        ...prev,
        Items: currentItems,
        Part_Code: currentItems[0]?.Part_Code || '',
      }
    })
    if (generatedCode) {
      toast.success('สร้างรหัสอะไหล่ใหม่', `กำหนดรหัส ${generatedCode} สำหรับแถวที่ ${index + 1}`)
    }
  }

  const applyPartToForm = (partCode) => {
    handleItemPartCodeChange(0, partCode)
  }

  const applyPartNameToForm = (partName) => {
    handleItemPartNameChange(0, partName)
  }

  const handleGenerateNextPartCode = () => {
    handleGenerateItemCode(0)
  }

  const onPickImageFile = async (file) => {
    if (!file) return
    const activeGen = uploadGenRef.current
    setUploadingImage(true)
    try {
      const { imageUrl } = await uploadMedia(file, { folderName: PURCHASE_IMAGE_FOLDER })
      if (uploadGenRef.current !== activeGen) return
      setForm((prev) => ({
        ...prev,
        ImageUrl: imageUrl,
      }))
      toast.success('อัปโหลดรูปสำเร็จ', `บันทึกไว้ในโฟลเดอร์ ${PURCHASE_IMAGE_FOLDER}`)
    } catch (e) {
      if (uploadGenRef.current === activeGen) {
        toast.error('อัปโหลดรูปไม่สำเร็จ', e?.message || String(e || ''))
      }
    } finally {
      if (uploadGenRef.current === activeGen) {
        setUploadingImage(false)
      }
    }
  }

  const saveWithColumnFallback = async (payload, options = {}) => {
    let nextPayload = { ...payload }
    const removedColumns = []

    while (true) {
      try {
        const saved = Object.keys(options).length > 0
          ? await save(nextPayload, options)
          : await save(nextPayload)
        return { removedColumns, saved }
      } catch (error) {
        const missingColumn = getMissingPurchaseOrderColumn(error)
        if (missingColumn === 'ImageUrl') {
          removedColumns.push(missingColumn)
          nextPayload = {
            ...omitKeys(nextPayload, ['ImageUrl']),
            Note: appendPOMetaToNote(nextPayload.Note, { imageUrl: nextPayload.ImageUrl }),
          }
          continue
        }
        if (missingColumn === 'Category' && nextPayload.Category) {
          removedColumns.push(missingColumn)
          nextPayload = omitKeys(nextPayload, ['Category'])
          continue
        }
        if (!missingColumn || removedColumns.includes(missingColumn)) {
          throw error
        }
        removedColumns.push(missingColumn)
        nextPayload = omitKeys(nextPayload, [missingColumn])
      }
    }
  }

  const findPendingReverseTxn = (txns, parsed, liveStock = 0) => {
    const list = Array.isArray(txns) ? txns : []
    const timeOf = (txn) => {
      const raw = txn?.created_at || txn?.created_date || txn?.updated_at || 0
      const t = new Date(raw).getTime()
      return Number.isFinite(t) ? t : 0
    }
    const candidates = []
    for (const txn of list) {
      const rawKey = extractPOReceiveKey(txn?.Note)
      const candidate = parsePOReceiveKey(rawKey)
      if (!candidate?.isReverse) continue
      if (candidate.poId !== parsed.poId || candidate.applyKey !== parsed.applyKey) continue
      if (toNumber(candidate.prevAppliedQty) !== toNumber(parsed.prevAppliedQty)) continue
      if (!rawKey.includes('#')) {
        // Legacy markers had no cycle discriminator; only treat one as pending
        // when its recorded stock transition still matches live stock.
        const replay = resolvePOReceiveReplay({ txn, liveStock })
        if (replay.action === 'conflict') continue
      }
      candidates.push({ txn, time: timeOf(txn) })
    }
    if (candidates.length === 0) return null
    const newest = candidates.sort((a, b) => b.time - a.time)[0]
    // A later receive transaction means this reverse belonged to an older
    // cycle and was already followed by a fresh receipt.
    const followedByReceive = list.some((txn) => {
      const rawKey = extractPOReceiveKey(txn?.Note)
      const candidate = parsePOReceiveKey(rawKey)
      if (!candidate || candidate.isReverse) return false
      if (candidate.poId !== parsed.poId || candidate.applyKey !== parsed.applyKey) return false
      return timeOf(txn) > newest.time
    })
    return followedByReceive ? null : newest.txn
  }

  const findExistingReceiveTxn = async (receiveKey, { allowPendingFallback = false, partCode = '', liveStock = 0 } = {}) => {
    if (!receiveKey || typeof StockTxnAPI?.list !== 'function') return null
    try {
      const txns = await StockTxnAPI.list()
      const exact = findStockTxnByReceiveKey(txns, receiveKey)
      if (exact) return exact
      const parsed = parsePOReceiveKey(receiveKey)
      if (!parsed) return null
      if (parsed.isReverse) {
        const pendingReverse = findPendingReverseTxn(txns, parsed, liveStock)
        if (pendingReverse) return pendingReverse
      }
      if (!allowPendingFallback) return null
      const fallback = (Array.isArray(txns) ? txns : []).find((txn) => {
        const candidateKey = extractPOReceiveKey(txn?.Note)
        const candidate = parsePOReceiveKey(candidateKey)
        if (!candidate || candidate.isReverse) return false
        if (candidate.poId !== parsed.poId) return false
        if (String(txn?.Part_Code || '').trim() !== String(partCode || '').trim()) return false
        if (candidate.applyKey && parsed.applyKey && candidate.applyKey !== parsed.applyKey) return false
        // Ignore a receive that was already reversed.
        return Boolean(findStockTxnByReceiveKey(txns, candidateKey))
      })
      return fallback || null
    } catch (err) {
      // A ledger read failure must not block a legitimate stock write; the
      // caller still has the CAS/claim guard. Retry/conflict handling resumes
      // when the ledger is readable again.
      console.warn('[Purchasing] StockTxn replay lookup failed:', err?.message || err)
      return null
    }
  }

  // Every PO write that can change stock must use the same cross-device claim
  // as quick receive; otherwise an edit-modal save or cancel can race a
  // quick receive and apply the same quantity twice.
  const claimPOForWrite = async (poId) => {
    const id = String(poId || '').trim()
    if (!id || typeof PurchaseOrderAPI?.claimReceive !== 'function') return false
    const claim = await PurchaseOrderAPI.claimReceive(id)
    return Boolean(claim?.claimed)
  }

  const releasePOClaim = async (poId) => {
    const id = String(poId || '').trim()
    if (!id || typeof PurchaseOrderAPI?.releaseReceive !== 'function') return
    await PurchaseOrderAPI.releaseReceive(id).catch(() => {})
  }

  // A receive txn is created before an auto-created spare part exists, so its
  // Part_ID starts null. Backfill it after the part is created/found; a crash
  // before this write is repaired on the next replay (Part_Code is still set).
  const backfillReceiveTxnPartId = async (txn, partId) => {
    if (!txn || !partId || txn.Part_ID) return txn
    const txnId = txn.id || txn._id
    if (!txnId || typeof StockTxnAPI?.update !== 'function') return txn
    try {
      await StockTxnAPI.update(txnId, { Part_ID: partId })
      return { ...txn, Part_ID: partId }
    } catch {
      return txn
    }
  }

  const updateSparePartStock = async (partCode, delta, po, itemMeta = {}, operations = null, options = {}) => {
    const receiveKey = String(options?.receiveKey || '').trim()
    const allParts = await SparePartAPI.list()
    const targetLoc = String(
      itemMeta?.Location_Store || itemMeta?.Warehouse || po?.Location_Store || po?.Warehouse || ''
    ).trim()
    const existing = findExistingSparePart(allParts, partCode, targetLoc, {
      strictLocation: Boolean(targetLoc),
    })

    const partName = itemMeta.Part_Name_EN || itemMeta.Detail || getPOPartName(po)
    const poImageUrl = itemMeta.ImageUrl || getPOImageUrl(po)
    const category = itemMeta.Category || getPOCategory(po) || existing?.Category || 'อะไหล่'
    const unitPrice = itemMeta.UnitPrice !== undefined && itemMeta.UnitPrice !== null && itemMeta.UnitPrice !== ''
      ? toNumber(itemMeta.UnitPrice)
      : toNumber(po.UnitPrice)
    if (!existing && delta < 0) {
      throw new Error(`ไม่พบอะไหล่ ${partCode}${targetLoc ? ` ในคลัง "${targetLoc}"` : ''} ในเมนูอะไหล่`)
    }
    const transition = computeValidatedStockTransition({
      before: existing?.Stock_Qty,
      delta,
      label: partCode,
    })
    let before = transition.before
    let after = transition.after

    // A retried receive can find a StockTxn left by a crashed attempt before
    // stock was written, or after stock was written but before the PO save.
    // Resolve it against the live stock before mutating anything.
    let existingReceiveTxn = null
    if (receiveKey) {
      const parsedReceiveKey = parsePOReceiveKey(receiveKey)
      const liveStockForReplay = existing ? toNumber(existing.Stock_Qty) : 0
      existingReceiveTxn = await findExistingReceiveTxn(receiveKey, {
        allowPendingFallback: Boolean(options?.allowPendingFallback),
        partCode,
        liveStock: liveStockForReplay,
      })
      if (existingReceiveTxn) {
        const liveStock = liveStockForReplay
        const existingParsed = parsePOReceiveKey(extractPOReceiveKey(existingReceiveTxn?.Note))
        if (
          parsedReceiveKey?.isReverse
          && existingParsed
          && toNumber(existingParsed.targetQty) !== toNumber(parsedReceiveKey.targetQty)
        ) {
          throw new Error(
            `พบรายการย้อนสต็อกที่ค้างอยู่ของ PO ${parsedReceiveKey.poId} แต่จำนวนเป้าหมายเปลี่ยนจาก ${existingParsed.targetQty} เป็น ${parsedReceiveKey.targetQty} กรุณาตรวจสอบสต็อกและยืนยันรายการเดิมก่อน`
          )
        }
        const replay = resolvePOReceiveReplay({ txn: existingReceiveTxn, liveStock })
        const existingKey = extractPOReceiveKey(existingReceiveTxn?.Note)
        const isFallbackLookup = existingKey !== receiveKey
        if (
          !parsedReceiveKey?.isReverse &&
          isFallbackLookup &&
          (replay.action === 'skip' || replay.action === 'apply') &&
          toNumber(existingReceiveTxn.Qty_Change) !==
            (toNumber(options?.targetQty) - toNumber(parsedReceiveKey?.prevAppliedQty))
        ) {
          // The PO qty was edited after a crash; never guess how to reconcile
          // an already-applied or pending receipt with a different target.
          throw new Error(buildPOReceiveConflictMessage({
            partCode,
            liveStock,
            qtyBefore: replay.qtyBefore,
            qtyAfter: replay.qtyAfter,
          }))
        }
        if (replay.action === 'skip') {
          // Stock already matches this txn: crash happened before the PO save.
          const repairedTxn = await backfillReceiveTxnPartId(
            existingReceiveTxn,
            existing?.id || existing?._id
          )
          return { skipped: true, txn: repairedTxn }
        }
        if (replay.action === 'conflict') {
          throw new Error(buildPOReceiveConflictMessage({
            partCode,
            liveStock: replay.liveStock,
            qtyBefore: replay.qtyBefore,
            qtyAfter: replay.qtyAfter,
          }))
        }
        // `apply`: txn exists but its stock transition never landed. Use the
        // snapshots recorded on the txn so the retry remains deterministic.
        before = replay.qtyBefore
        after = replay.qtyAfter
      }
    }

    const partPayload = existing
      ? {
          ...existing,
          Part_Name_EN: existing.Part_Name_EN || partName,
          Category: existing.Category || category,
          Supplier: existing.Supplier || po.Supplier || '',
          Unit_Price: existing.Unit_Price || unitPrice,
          Stock_Qty: after,
          Status: getPartStockStatus(after, existing.Min_Qty),
          Remark: preserveRemarkWithSparePartImageMeta(existing.Remark, {
            ...existing,
            ImageUrl: getSparePartImageUrl(existing) || poImageUrl,
          }),
        }
      : {
          Part_Code: partCode,
          Part_Name_TH: '',
          Part_Name_EN: partName,
          Category: category,
          Unit: itemMeta.Unit || '',
          Stock_Qty: after,
          Min_Qty: 0,
          Location_Store: targetLoc || '',
          Supplier: po.Supplier || '',
          Unit_Price: unitPrice,
          Compatible_Machines: [],
          Status: getPartStockStatus(after, 0),
          Remark: appendSparePartImageMeta('สร้างอัตโนมัติจากเมนูจัดซื้อ', {
            imageUrl: poImageUrl,
          }),
        }

    const partSnapshot = {
      ...(existing || {}),
      Part_Code: partCode,
      Part_Name_EN: existing?.Part_Name_EN || partName,
      Category: existing?.Category || category,
      Unit: existing?.Unit || itemMeta.Unit || '',
      Unit_Price: existing?.Unit_Price || unitPrice,
      Location_Store: targetLoc || existing?.Location_Store || '',
    }

    const legacyTxnDate = new Date()
    let atomicTxnRowId = null
    const legacyAtomicTxn = !receiveKey
      ? {
          TXN_ID: generateStockTxnId(legacyTxnDate),
          TXN_Type: delta >= 0 ? 'RECEIVE' : 'ADJUST',
          Reference: po.PO_Number || po.id || '',
          Reference_Type: 'PO',
          Note: `อัปเดตสต๊อกจากใบสั่งซื้อ ${po.PO_Number || ''} (${delta >= 0 ? '+' : ''}${delta})`,
          Performed_By: 'System (PO)',
          created_at: legacyTxnDate.toISOString(),
        }
      : null

    const buildTxnPayload = (savedPart = null) => buildStockTxnRecord({
      txnType: delta >= 0 ? 'RECEIVE' : 'ADJUST',
      part: {
        ...partSnapshot,
        ...(savedPart || {}),
        Unit: savedPart?.Unit || partSnapshot.Unit || itemMeta.Unit || '',
        Unit_Price: savedPart?.Unit_Price || partSnapshot.Unit_Price || unitPrice,
      },
      partId: savedPart?.id || savedPart?._id || existing?.id || existing?._id || null,
      partCode,
      partName: savedPart?.Part_Name_EN || partName,
      qtyBefore: before,
      qtyChange: delta >= 0 ? Math.abs(delta) : delta,
      qtyAfter: after,
      reference: po.PO_Number || po.id || '',
      referenceType: 'PO',
      performedBy: 'System (PO)',
      note: appendPOReceiveKeyToNote(
        `อัปเดตสต๊อกจากใบสั่งซื้อ ${po.PO_Number || ''} (${delta >= 0 ? '+' : ''}${delta})`,
        receiveKey
      ),
      date: new Date(),
    })

    const attachReceiveMarkerToCreatePartOp = (partId, txnId) => {
      if (!Array.isArray(operations) || !partId || !txnId) return
      const createPartOp = operations.find(
        (op) => op?.kind === 'createPart' && String(op.id) === String(partId)
      )
      if (createPartOp) createPartOp.releaseTxnId = txnId
    }

    const writePartStock = async (atomicTxn = null) => {
      const existingId = existing?.id || existing?._id
      let savedPart
      if (existing && typeof SparePartAPI.updateStockCas === 'function') {
        const casFields = {}
        for (const key of ['Part_Name_TH', 'Part_Name_EN', 'Category', 'Unit', 'Unit_Price', 'Location_Store', 'Min_Qty', 'Supplier', 'Remark']) {
          if (
            Object.prototype.hasOwnProperty.call(partPayload, key)
            && partPayload[key] !== existing[key]
          ) {
            casFields[key] = partPayload[key]
          }
        }
        const cas = await SparePartAPI.updateStockCas({
          id: existingId,
          part: existing,
          expectedStock: before,
          nextStock: after,
          status: partPayload.Status,
          fields: casFields,
          ...(existing?.updated_at ? { expectedUpdatedAt: existing.updated_at } : {}),
          ...(atomicTxn ? { txn: atomicTxn } : {}),
        })
        savedPart = cas.data
        atomicTxnRowId = cas.txnId || null
        if (Array.isArray(operations)) {
          operations.push({ kind: 'updatePart', id: existingId, previousPart: cas.previousPart || { ...existing }, appliedQty: cas.nextStock })
        }
      } else if (existing) {
        savedPart = await SparePartAPI.update(existingId, partPayload)
        if (Array.isArray(operations)) {
          operations.push({ kind: 'updatePart', id: existingId, previousPart: { ...existing }, appliedQty: after })
        }
      } else if (atomicTxn && typeof SparePartAPI.updateStockCas === 'function') {
        let createdAtomically = false
        if (typeof SparePartAPI.createStockPartWithOpening === 'function') {
          try {
            // Insert the part and its opening ledger row in one D1 batch. A
            // crash between two client requests can no longer leave a zero
            // part behind.
            const created = await SparePartAPI.createStockPartWithOpening({
              part: partPayload,
              nextStock: after,
              status: partPayload.Status || getPartStockStatus(after, partPayload.Min_Qty),
              txn: atomicTxn,
            })
            savedPart = created.data
            atomicTxnRowId = created.txnId || null
            createdAtomically = true
            if (Array.isArray(operations)) {
              operations.push({
                kind: 'createPart',
                id: savedPart?.id || savedPart?._id,
                stockQty: 0,
                ...(atomicTxnRowId ? { releaseTxnId: atomicTxnRowId } : {}),
              })
            }
          } catch (createErr) {
            // Supabase (development fallback) has no atomic batch endpoint.
            if (createErr?.code !== 'ATOMIC_UNSUPPORTED') throw createErr
          }
        }
        if (!createdAtomically) {
          // Fallback: create at zero, then let the atomic CAS+ledger endpoint
          // apply the opening stock.
          const zeroStatus = getPartStockStatus(0, partPayload.Min_Qty)
          const created = await SparePartAPI.create({ ...partPayload, Stock_Qty: 0, Status: zeroStatus })
          const createdId = created?.id || created?._id
          if (!createdId) throw new Error('สร้างอะไหล่ใหม่ไม่สำเร็จ')
          const cas = await SparePartAPI.updateStockCas({
            id: createdId,
            part: { ...created, ...partPayload, id: createdId, Stock_Qty: 0, Status: zeroStatus },
            expectedStock: 0,
            nextStock: after,
            status: partPayload.Status,
            fields: {},
            txn: atomicTxn,
          })
          savedPart = cas.data || { ...created, ...partPayload, id: createdId }
          atomicTxnRowId = cas.txnId || null
          if (Array.isArray(operations)) {
            operations.push({ kind: 'createPart', id: createdId, stockQty: 0 })
            operations.push({ kind: 'updatePart', id: createdId, previousPart: { ...created, id: createdId, Stock_Qty: 0 }, appliedQty: after })
          }
        }
      } else {
        savedPart = await SparePartAPI.create(partPayload)
        if (Array.isArray(operations) && (savedPart?.id || savedPart?._id)) {
          operations.push({ kind: 'createPart', id: savedPart.id || savedPart._id, stockQty: after })
        }
      }
      return savedPart
    }

    // Legacy / non-receive path (manual stock changes or callers that did not
    // supply an idempotency key): keep the historical stock-then-txn order.
    if (!receiveKey) {
      const savedPart = await writePartStock(legacyAtomicTxn)
      if (legacyAtomicTxn && typeof SparePartAPI.updateStockCas === 'function') {
        if (Array.isArray(operations) && atomicTxnRowId) {
          operations.push({ kind: 'createTxn', id: atomicTxnRowId })
        }
        return { savedPart, txn: { id: atomicTxnRowId || legacyAtomicTxn.TXN_ID } }
      }
      const createdTxn = await StockTxnAPI.create(buildTxnPayload(savedPart))
      const createdTxnId = createdTxn?.id || createdTxn?._id
      if (Array.isArray(operations) && createdTxnId) {
        operations.push({ kind: 'createTxn', id: createdTxnId })
      }
      return { savedPart, txn: createdTxn }
    }

    // Recovering a txn created by a previous crashed attempt: only stock is missing.
    if (existingReceiveTxn) {
      const markerTxnId = existingReceiveTxn?.id || existingReceiveTxn?._id || null
      const existingPartId = existing?.id || existing?._id || null
      // Parts pre-created by ensureMissingSparePartsForPO (stock 0) already have
      // a createPart rollback op; attach before writePartStock so a stock-write
      // failure cannot skip marker cleanup.
      attachReceiveMarkerToCreatePartOp(existingPartId, markerTxnId)
      const savedPart = await writePartStock()
      const savedPartId = savedPart?.id || savedPart?._id || existingPartId
      const repairedTxn = await backfillReceiveTxnPartId(existingReceiveTxn, savedPartId)
      attachReceiveMarkerToCreatePartOp(savedPartId, markerTxnId)
      return { savedPart, txn: repairedTxn }
    }

    // New receive line: create the txn FIRST so a crash between the stock write
    // and the PO save can be replayed safely instead of double-applying stock.
    // The txn is the recovery marker: never delete it here (the stock write may
    // have committed even when its HTTP response was lost), and do not add it
    // to the rollback journal. If the PO save later fails, rollback restores the
    // stock but leaves the marker so a retry can apply it again deterministically.
    const pendingTxn = await StockTxnAPI.create(buildTxnPayload())
    const pendingTxnId = pendingTxn?.id || pendingTxn?._id
    if (pendingTxnId && Array.isArray(options?.pendingTxnIds)) {
      options.pendingTxnIds.push(pendingTxnId)
    }
    const existingPartId = existing?.id || existing?._id || null
    // Same pre-created-part case as the recovery branch above.
    attachReceiveMarkerToCreatePartOp(existingPartId, pendingTxnId)
    let savedPart
    try {
      savedPart = await writePartStock()
    } catch (writeErr) {
      if (writeErr?.code === 'STOCK_CAS_CONFLICT' || writeErr?.status === 409) {
        if (pendingTxnId && typeof StockTxnAPI.delete === 'function') {
          await StockTxnAPI.delete(pendingTxnId).catch(() => {})
        }
      }
      throw writeErr
    }
    const savedPartId = savedPart?.id || savedPart?._id || existingPartId
    const repairedTxn = await backfillReceiveTxnPartId(pendingTxn, savedPartId)
    attachReceiveMarkerToCreatePartOp(savedPartId, pendingTxnId)
    return { savedPart, txn: repairedTxn }
  }

  const resolvePORollbackPlan = (po) => {
    const appliedItems = getPOAppliedItems(po)
    const entries = Object.entries(appliedItems).filter(([, qty]) => toNumber(qty) > 0)
    const poItems = parsePOItems(po)
    return entries.map(([appliedKey, prevQty]) => {
      const { partCode, locationStore } = parsePOAppliedKey(appliedKey)
      const exactMatch = poItems.find((it) => {
        const c = String(it?.Part_Code || '').trim()
        const l = String(it?.Location_Store || '').trim()
        return c === partCode && l === locationStore
      })
      const sameCodeItems = poItems.filter((it) => String(it?.Part_Code || '').trim() === partCode)
      const matchedItem = exactMatch || (!locationStore && sameCodeItems.length === 1 ? sameCodeItems[0] : null)
      const targetLoc = locationStore || (matchedItem ? String(matchedItem.Location_Store || '').trim() : (exactMatch ? '' : (po?.Location_Store || po?.Warehouse || '')))
      return { appliedKey, partCode, prevQty: toNumber(prevQty), matchedItem, targetLoc }
    })
  }

  const validatePORollback = async (po) => {
    const plan = resolvePORollbackPlan(po)
    if (plan.length === 0) return false
    const allParts = await SparePartAPI.list()
    for (const step of plan) {
      const existing = findExistingSparePart(allParts, step.partCode, step.targetLoc, {
        strictLocation: Boolean(step.targetLoc),
      })
      if (!existing) {
        throw new Error(`ไม่พบอะไหล่ ${step.partCode}${step.targetLoc ? ` ในคลัง "${step.targetLoc}"` : ''} ในเมนูอะไหล่`)
      }
      computeValidatedStockTransition({
        before: existing?.Stock_Qty,
        delta: -step.prevQty,
        label: step.partCode,
      })
    }
    return true
  }

  const rollbackPOAppliedItems = async (po, operations = null, options = {}) => {
    const plan = resolvePORollbackPlan(po)
    if (plan.length === 0) return false
    const cycleId = options.cycleId || resolvePOReverseCycleId(po)

    for (const step of plan) {
      await updateSparePartStock(step.partCode, -step.prevQty, po, {
        ...(step.matchedItem || {}),
        Part_Code: step.partCode,
        Location_Store: step.targetLoc,
      }, operations, {
        receiveKey: buildPOReverseKey({
          poId: po?.id || po?._id || '',
          applyKey: step.appliedKey,
          prevAppliedQty: step.prevQty,
          cycleId,
        }),
      })
    }
    await loadParts()
    return true
  }

  const syncInventoryOnStatusChange = async (nextForm, currentRecord, selectedCodes = null, operations = null, options = {}) => {
    const nextStatus = nextForm.Status
    const previousStatus = currentRecord?.Status || 'ORDERED'
    const reverseCycleId = resolvePOReverseCycleId(currentRecord || nextForm)
    const items = parsePOItems(nextForm)
    if (!items || items.length === 0) return nextForm

    const previousAppliedItems = getPOAppliedItems(currentRecord)
    let nextAppliedItems = {}
    const receivePoId = nextForm?.id || nextForm?._id || currentRecord?.id || currentRecord?._id || ''
    const buildReceiveKeyFor = (applyKey, prevQty, targetQty) => buildPOReceiveKey({
      poId: receivePoId,
      applyKey,
      prevAppliedQty: prevQty,
      targetQty,
    })

    if (options?.quickReceivePlan) {
      // Quick receive selects per PO line id. Apply each selected line's
      // remaining qty, but persist the aggregate applied qty under the apply
      // key so duplicate lines keep one stock entry (no new metadata shape).
      const plan = options.quickReceivePlan
      nextAppliedItems = { ...previousAppliedItems }
      for (const target of plan.targets) {
        const prevEntry = getItemAppliedInfo(previousAppliedItems, target.item, currentRecord || nextForm)
        if (prevEntry.key !== target.applyKey && prevEntry.key in nextAppliedItems) {
          delete nextAppliedItems[prevEntry.key]
        }
        const delta = computeReceiveDelta(target.targetQty, prevEntry.qty)
        if (delta !== 0) {
          await updateSparePartStock(target.code, delta, nextForm, target.item, operations, {
            receiveKey: delta > 0 ? buildReceiveKeyFor(target.applyKey, prevEntry.qty, target.targetQty) : '',
            allowPendingFallback: delta > 0 && toNumber(prevEntry.qty) === 0,
            targetQty: target.targetQty,
            pendingTxnIds: options?.pendingTxnIds,
          })
        }
        nextAppliedItems[target.applyKey] = target.targetQty
      }
      await loadParts()
    } else if (Array.isArray(selectedCodes)) {
      const selectedSet = new Set(selectedCodes.map((c) => String(c).trim()).filter(Boolean))
      const itemEntries = items
        .map((item) => ({
          item,
          code: String(item.Part_Code || '').trim(),
          applyKey: getPOItemApplyKey(item, nextForm),
        }))
        .filter((entry) => Boolean(entry.applyKey))
      const selectedItems = itemEntries
        .filter((entry) => doesPOItemMatchSelectedCode(entry, itemEntries, selectedSet))
        .map((entry) => entry.item)
      const grouped = aggregatePOItemsByKey(selectedItems, nextForm)
      nextAppliedItems = { ...previousAppliedItems }
      for (const [applyKey, group] of grouped.entries()) {
        const prevEntry = getItemAppliedInfo(previousAppliedItems, group.item, currentRecord || nextForm)
        const delta = computeReceiveDelta(group.totalQty, prevEntry.qty)
        if (prevEntry.key !== applyKey && prevEntry.key in nextAppliedItems) {
          delete nextAppliedItems[prevEntry.key]
        }
        if (delta !== 0) {
          await updateSparePartStock(group.code, delta, nextForm, group.item, operations, {
            receiveKey: delta > 0 ? buildReceiveKeyFor(applyKey, prevEntry.qty, group.totalQty) : '',
            allowPendingFallback: delta > 0 && toNumber(prevEntry.qty) === 0,
            targetQty: group.totalQty,
            pendingTxnIds: options?.pendingTxnIds,
          })
        }
        nextAppliedItems[applyKey] = group.totalQty
      }
      await loadParts()
    } else if (nextStatus === 'RECEIVED') {
      const grouped = aggregatePOItemsByKey(items, nextForm)
      for (const [applyKey, group] of grouped.entries()) {
        const prevEntry = getItemAppliedInfo(previousAppliedItems, group.item, currentRecord || nextForm)
        const delta = computeReceiveDelta(group.totalQty, prevEntry.qty)
        if (delta !== 0) {
          await updateSparePartStock(group.code, delta, nextForm, group.item, operations, {
            receiveKey: delta > 0 ? buildReceiveKeyFor(applyKey, prevEntry.qty, group.totalQty) : '',
            allowPendingFallback: delta > 0 && toNumber(prevEntry.qty) === 0,
            targetQty: group.totalQty,
            pendingTxnIds: options?.pendingTxnIds,
          })
        }
        nextAppliedItems[applyKey] = group.totalQty
      }

      // Rollback any items removed from the PO
      const prevItems = currentRecord ? parsePOItems(currentRecord) : []
      for (const [prevKey, prevQty] of Object.entries(previousAppliedItems)) {
        const { partCode, locationStore } = parsePOAppliedKey(prevKey)
        const hadPrevBareItem = !locationStore && prevItems.some((it) => getPOItemApplyKey(it, currentRecord) === partCode)
        const matchingNextKeys = Object.keys(nextAppliedItems).filter((k) => parsePOAppliedKey(k).partCode === partCode)
        const stillApplied =
          Boolean(nextAppliedItems[prevKey]) ||
          (!locationStore && !hadPrevBareItem && !grouped.has(partCode) && matchingNextKeys.length === 1)
        if (!stillApplied && toNumber(prevQty) > 0) {
          await updateSparePartStock(partCode, -toNumber(prevQty), nextForm, {
            Part_Code: partCode,
            Location_Store: locationStore,
          }, operations, {
            receiveKey: buildPOReverseKey({
              poId: currentRecord?.id || currentRecord?._id || nextForm?.id || '',
              applyKey: prevKey,
              prevAppliedQty: toNumber(prevQty),
              cycleId: reverseCycleId,
            }),
          })
        }
      }

      await loadParts()
    } else if (shouldRollbackPOInventory({ nextStatus, previousStatus, previousAppliedItems })) {
      await rollbackPOAppliedItems(
        { ...currentRecord, ...nextForm, Items: currentRecord?.Items ?? nextForm.Items, Note: currentRecord?.Note || nextForm.Note },
        operations,
        { cycleId: reverseCycleId }
      )
      nextAppliedItems = {}
    } else {
      nextAppliedItems = { ...previousAppliedItems }
      const groupedCurrent = aggregatePOItemsByKey(items, nextForm)
      const prevItems = parsePOItems(currentRecord || nextForm)
      // A warehouse-only edit keeps the same received stock but changes the
      // applied key (`Part_Code::Location_Store`). Re-key the metadata instead
      // of letting the loop below treat the old key as a deleted line, and
      // refuse identity/ambiguous edits before any stock write.
      const { blocked, rekeys } = resolvePOAppliedKeyReconciliation({
        appliedItems: previousAppliedItems,
        prevItems,
        prevPo: currentRecord || nextForm,
        nextItems: items,
        nextPo: nextForm,
      })
      if (blocked) {
        const err = new Error(blocked.message)
        err.code = blocked.code
        throw err
      }
      const rekeyByPrevKey = new Map(rekeys.map((r) => [r.prevKey, r]))
      let modifiedAny = false
      for (const [prevKey, rawPrevQty] of Object.entries(previousAppliedItems)) {
        const prevQty = toNumber(rawPrevQty)
        const { partCode, locationStore } = parsePOAppliedKey(prevKey)
        let matchedKey = groupedCurrent.has(prevKey) ? prevKey : ''
        const rekey = rekeyByPrevKey.get(prevKey)
        if (!matchedKey && rekey) matchedKey = rekey.targetKey
        if (!matchedKey && !locationStore) {
          const hadPrevBareItem = prevItems.some((it) => getPOItemApplyKey(it, currentRecord) === partCode)
          const sameCodeKeys = Array.from(groupedCurrent.keys()).filter((k) => parsePOAppliedKey(k).partCode === partCode)
          if (!hadPrevBareItem && sameCodeKeys.length === 1) {
            matchedKey = sameCodeKeys[0]
          }
        }
        const matchedGroup = matchedKey ? groupedCurrent.get(matchedKey) : null
        if (rekey && matchedGroup) {
          delete nextAppliedItems[prevKey]
          nextAppliedItems[matchedKey] = (toNumber(nextAppliedItems[matchedKey]) || 0) + prevQty
          continue // metadata only: no stock movement, no loadParts
        }
        if (!matchedGroup && prevQty > 0) {
          await updateSparePartStock(partCode, -prevQty, nextForm, {
            Part_Code: partCode,
            Location_Store: locationStore,
          }, operations, {
            receiveKey: buildPOReverseKey({
              poId: nextForm?.id || nextForm?._id || currentRecord?.id || currentRecord?._id || '',
              applyKey: prevKey,
              prevAppliedQty: prevQty,
              targetQty: 0,
              cycleId: reverseCycleId,
            }),
          })
          delete nextAppliedItems[prevKey]
          modifiedAny = true
        } else if (matchedGroup && prevQty > matchedGroup.totalQty) {
          const delta = computeReceiveDelta(matchedGroup.totalQty, prevQty)
          if (delta !== 0) {
            await updateSparePartStock(partCode, delta, nextForm, matchedGroup.item, operations, {
              receiveKey: buildPOReverseKey({
                poId: nextForm?.id || nextForm?._id || currentRecord?.id || currentRecord?._id || '',
                applyKey: prevKey,
                prevAppliedQty: prevQty,
                targetQty: matchedGroup.totalQty,
                cycleId: reverseCycleId,
              }),
            })
          }
          if (matchedKey !== prevKey) {
            delete nextAppliedItems[prevKey]
          }
          nextAppliedItems[matchedKey] = matchedGroup.totalQty
          modifiedAny = true
        }
      }
      if (modifiedAny) await loadParts()
    }

    const appliedItemsText = Object.keys(nextAppliedItems).length > 0 ? JSON.stringify(nextAppliedItems) : ''
    const totalAppliedQty = Object.values(nextAppliedItems).reduce((sum, q) => sum + (toNumber(q) || 0), 0)
    const primaryAppliedPartCode = items[0]?.Part_Code || ''

    return {
      ...nextForm,
      _appliedItemsMeta: appliedItemsText,
      Note: appendPOMetaToNote(nextForm.Note, {
        imageUrl: getPOImageUrl(nextForm),
        category: getPOCategory(nextForm),
        partCode: getPOPartCode(nextForm),
        partName: getPOPartName(nextForm),
        appliedQty: totalAppliedQty,
        appliedPartCode: primaryAppliedPartCode,
        appliedItems: appliedItemsText,
      }),
    }
  }

  const resolveLivePO = async (id, fallback) => {
    if (!id || typeof PurchaseOrderAPI?.get !== 'function') return fallback
    try {
      const live = await PurchaseOrderAPI.get(id)
      return live || null
    } catch (err) {
      if (isMissingRowErrorStrict(err)) {
        return null
      }
      return fallback
    }
  }

  // A metadata-only edit (same status, same lines/quantities) applies no stock,
  // so a stale receive claim must not block it; the save is CAS-guarded below.
  const isStockNeutralPOEdit = (nextForm, liveRecord) => {
    if (!liveRecord) return false
    const nextStatus = String(nextForm?.Status || '')
    const liveStatus = String(liveRecord?.Status || '')
    if (nextStatus !== liveStatus) return false
    // A legacy RECEIVED row without applied meta would be re-applied in full by
    // the receive branch (delta = Qty), so it is never a neutral edit.
    if (liveStatus.toUpperCase() === 'RECEIVED') {
      const applied = getPOAppliedItems(liveRecord)
      if (!applied || Object.keys(applied).length === 0) return false
    }
    const nextItems = parsePOItems(nextForm)
    const liveItems = parsePOItems(liveRecord)
    if (nextItems.length !== liveItems.length) return false
    return nextItems.every((item, idx) => {
      const live = liveItems[idx] || {}
      // The warehouse is part of the apply key: moving a line to another store
      // applies stock at the new location.
      return getPOItemApplyKey(item, nextForm) === getPOItemApplyKey(live, liveRecord) &&
        toNumber(item?.Qty) === toNumber(live?.Qty)
    })
  }

  const submit = async () => {
    if (saving || uploadingImage) return
    const editId = form._id || form.id
    const isEdit = Boolean(editId)
    if (isEdit ? !canEdit : !canAdd) {
      toast.warning('ไม่มีสิทธิ์', 'คุณไม่มีสิทธิ์บันทึกใบสั่งซื้อ')
      return
    }
    if (!form.PO_Number) {
      toast.warning('กรุณากรอกข้อมูล', 'เลข PO จำเป็นต้องกรอก')
      return
    }

    const items = Array.isArray(form.Items) && form.Items.length > 0 ? form.Items : parsePOItems(form)
    if (!items || items.length === 0) {
      toast.warning('กรุณากรอกข้อมูล', 'ต้องมีรายการอะไหล่อย่างน้อย 1 รายการ')
      return
    }
    const hasInvalidItem = items.some((it) => {
      const qty = Number(it?.Qty)
      const price = toNumber(it?.UnitPrice, 0)
      return !Number.isFinite(qty) || qty <= 0 || price < 0
    })
    if (hasInvalidItem) {
      toast.warning('ข้อมูลรายการไม่ถูกต้อง', 'จำนวน (Qty) ต้องมากกว่า 0 และราคาต่อหน่วยต้องไม่ติดลบ')
      return
    }

    setSaving(true)
    const rollbackOps = []
    const pendingTxnIds = []
    let claimHeld = false
    // When a stale claim forces the metadata-only path, the row read for that
    // decision is the one the save must use: re-reading would allow the status
    // to flip to RECEIVED between the check and the save.
    let claimConflictLive = null
    let draftPoId = null
    try {
      // Claim before reading: the live row is only trustworthy once no other
      // tab/device can mutate this PO. A stale claim (a crashed receive holds it
      // for up to 5 minutes) only blocks edits that actually apply stock.
      if (isEdit) {
        try {
          claimHeld = await claimPOForWrite(editId)
        } catch (claimErr) {
          if (!claimErr?.claimConflict) throw claimErr
          claimConflictLive = await resolveLivePO(editId, null)
          if (!claimConflictLive || !isStockNeutralPOEdit(form, claimConflictLive)) throw claimErr
          claimHeld = false
        }
      }
      const currentRecord = isEdit
        ? (claimConflictLive || await resolveLivePO(editId, data.find((item) => (item.id || item._id) === editId)))
        : null
      if (isEdit && !currentRecord) {
        toast.warning('ไม่พบใบสั่งซื้อ', 'รายการนี้อาจถูกลบไปแล้ว')
        await load()
        setModal(false)
        return
      }
      const allParts = await SparePartAPI.list()
      const { updatedItems, createdCount } = await ensureMissingSparePartsForPO({
        items,
        form,
        sparePartApi: SparePartAPI,
        existingParts: allParts,
        poImageUrl: getPOImageUrl(form),
        operations: rollbackOps,
        // A RECEIVED save lets updateSparePartStock create each missing part
        // with its opening stock. Pre-creating at zero would be a crash window.
        createMissing: String(form.Status || '').toUpperCase() !== 'RECEIVED',
      })

      await loadParts()

      const formWithUpdatedItems = {
        ...form,
        Items: updatedItems,
        Part_Code: updatedItems[0]?.Part_Code || form.Part_Code || '',
        Part_Name_EN: updatedItems[0]?.Part_Name_EN || form.Part_Name_EN || '',
        Category: updatedItems[0]?.Category || form.Category || '',
      }

      // New PO created directly as RECEIVED: persist an ORDERED draft first so
      // a crash after the stock write still has a stable PO id for the receive
      // key. The same row is then advanced to RECEIVED after inventory sync.
      let workingForm = formWithUpdatedItems
      const isNewReceived = !isEdit && String(form.Status || '').toUpperCase() === 'RECEIVED'
      if (isNewReceived) {
        const draftRes = await saveWithColumnFallback(buildPurchasePayload({
          ...workingForm,
          Status: 'ORDERED',
          LastUpdated: format(new Date(), 'yyyy-MM-dd'),
        }))
        const draftId = draftRes.saved?.id || draftRes.saved?._id
        if (!draftId) throw new Error('ไม่สามารถสร้างใบสั่งซื้อฉบับร่างเพื่อรับของได้')
        draftPoId = draftId
        workingForm = { ...workingForm, id: draftId }
      }

      const syncedForm = await syncInventoryOnStatusChange(workingForm, currentRecord, null, rollbackOps, { pendingTxnIds })
      const payload = buildPurchasePayload({
        ...syncedForm,
        LastUpdated: format(new Date(), 'yyyy-MM-dd'),
      })
      const { removedColumns } = await saveWithColumnFallback(
        payload,
        // CAS against the post-claim live version so a mutation that slipped
        // past the claim cannot be overwritten by this modal snapshot.
        currentRecord?.updated_at ? { expectedUpdatedAt: currentRecord.updated_at } : {}
      )
      draftPoId = null
      if (createdCount > 0 || form.Status === 'RECEIVED') {
        onPartsMutated?.()
      }
      if (removedColumns.length > 0) {
        toast.warning(
          isEdit ? 'แก้ไขใบสั่งซื้อสำเร็จ (บางคอลัมน์บันทึกลงหมายเหตุ)' : 'เพิ่มใบสั่งซื้อสำเร็จ (บางคอลัมน์บันทึกลงหมายเหตุ)',
          `คอลัมน์ที่ฐานข้อมูลยังไม่มี: ${removedColumns.join(', ')}`
        )
      } else {
        const createdNote = createdCount > 0 ? ` + เพิ่มอะไหล่ใหม่ ${createdCount} รายการ` : ''
        toast.success(
          isEdit ? 'แก้ไขใบสั่งซื้อสำเร็จ' : 'เพิ่มใบสั่งซื้อสำเร็จ',
          `PO: ${form.PO_Number} (${updatedItems.length} รายการ${createdNote})`
        )
      }
      setModal(false)
      await load()
    } catch (e) {
      let rollbackOk = true
      if (rollbackOps.length > 0) {
        const rollbackRes = await rollbackInventoryOperations({
          sparePartApi: SparePartAPI,
          stockTxnApi: StockTxnAPI,
          operations: rollbackOps,
        })
        rollbackOk = rollbackRes?.ok !== false
        await loadParts().catch(() => {})
      }
      if (draftPoId) {
        let pendingTxnCleanupOk = true
        if (rollbackOk) {
          for (const txnId of pendingTxnIds) {
            if (!txnId || typeof StockTxnAPI?.delete !== 'function') {
              pendingTxnCleanupOk = false
              continue
            }
            try {
              await StockTxnAPI.delete(txnId)
            } catch (cleanupErr) {
              pendingTxnCleanupOk = false
              console.warn('[Purchasing] Failed to clean pending receive txn for deleted draft:', cleanupErr)
            }
          }
        }
        if (rollbackOk && pendingTxnCleanupOk) {
          // New PO created directly as RECEIVED: the ORDERED draft must not
          // survive a failed receive as an orphan row once its pending marker
          // has been cleaned up too.
          try {
            await remove(draftPoId)
          } catch {
            try { await PurchaseOrderAPI.delete(draftPoId) } catch {}
          }
        }
      }
      const suffix = rollbackOk ? '' : ' — คืนสต็อกไม่สำเร็จ กรุณาตรวจสอบข้อมูล'
      toast.error('เกิดข้อผิดพลาด', `${e.message || e}${suffix}`)
    } finally {
      if (claimHeld) await releasePOClaim(editId)
      setSaving(false)
    }
  }

  const del = async (id) => {
    if (deletingId) return false
    if (!canDelete) {
      toast.warning('ไม่มีสิทธิ์', 'คุณไม่มีสิทธิ์ลบใบสั่งซื้อ')
      return false
    }
    if (!confirm('ยืนยันการลบใบสั่งซื้อนี้?')) return false
    setDeletingId(id)
    const rollbackOps = []
    let claimHeld = false
    try {
      claimHeld = await claimPOForWrite(id)
      const targetPO = await resolveLivePO(id, data.find((item) => (item.id || item._id) === id))
      if (!targetPO) {
        toast.warning('ไม่พบใบสั่งซื้อ', 'รายการนี้อาจถูกลบไปแล้ว')
        await load()
        return false
      }
      await validatePORollback(targetPO)
      await rollbackPOAppliedItems(targetPO, rollbackOps)
      await remove(id)
      toast.success('ลบใบสั่งซื้อสำเร็จ')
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
      if (claimHeld) await releasePOClaim(id)
      setDeletingId(null)
    }
  }

  const openQuickReceive = (po) => {
    if (!po) return
    const st = String(po.Status || '').toUpperCase().trim()
    if (st === 'CANCELLED' || st === 'ยกเลิก' || st === 'RECEIVED' || st === 'รับของแล้ว' || st === 'ได้รับของแล้ว') {
      return
    }
    const plan = buildPOReceiveSelectionPlan({ po, selectedLineIds: null })

    setReceiveItem(po)
    setSelectedReceiveLineIds(plan.selectableEntries.map((entry) => entry.selectionKey))
    setReceiveDate(format(new Date(), 'yyyy-MM-dd'))
    setReceiveNote('')
  }

  const confirmQuickReceive = async () => {
    if (receiving || !receiveItem) return
    if (!receiveDate) {
      toast.warning('กรุณากรอกข้อมูล', 'กรุณาระบุวันที่รับสินค้า')
      return
    }

    if (!selectedReceiveLineIds || selectedReceiveLineIds.length === 0) {
      toast.warning('กรุณาเลือกรายการ', 'กรุณาติ๊กเลือกรายการอะไหล่ที่ต้องการรับอย่างน้อย 1 รายการ')
      return
    }

    setReceiving(true)
    const rollbackOps = []
    const poId = receiveItem.id || receiveItem._id
    let claimHeld = false
    let renewTimer = null
    claimLostRef.current = false
    try {
      // Claim the PO before reading/applying anything: a second tab/device must
      // not be able to apply stock for the same PO concurrently.
      if (poId && typeof PurchaseOrderAPI?.claimReceive === 'function') {
        const claim = await PurchaseOrderAPI.claimReceive(poId)
        claimHeld = Boolean(claim?.claimed)
        if (claimHeld && typeof PurchaseOrderAPI?.renewReceive === 'function') {
          renewTimer = setInterval(() => {
            PurchaseOrderAPI.renewReceive(poId)
              .then((renewed) => {
                if (renewed && renewed.renewed === false) claimLostRef.current = true
              })
              .catch(() => {})
          }, 2 * 60 * 1000)
        }
      }

      const livePO = await resolveLivePO(poId, receiveItem)
      if (!livePO) {
        toast.warning('ไม่พบใบสั่งซื้อ', 'รายการนี้อาจถูกลบไปแล้ว')
        setReceiveItem(null)
        await load()
        return
      }
      const currentStatusNorm = String(livePO.Status || '').toUpperCase().trim()
      if (currentStatusNorm === 'CANCELLED' || currentStatusNorm === 'ยกเลิก') {
        toast.warning('ไม่สามารถรับสินค้าได้', 'ใบสั่งซื้อนี้ถูกยกเลิกแล้ว')
        setReceiveItem(null)
        await load()
        return
      }
      if (!livePO.updated_at && !claimHeld) {
        toast.warning(
          'ไม่พบเวอร์ชันของใบสั่งซื้อ',
          'ไม่สามารถตรวจสอบการแก้ไขพร้อมกันได้ และไม่ได้ล็อกการรับสินค้า กรุณาโหลดใหม่แล้วทำรายการอีกครั้ง'
        )
        return
      }
      const items = parsePOItems(livePO)
      const plan = buildPOReceiveSelectionPlan({
        po: livePO,
        selectedLineIds: selectedReceiveLineIds,
      })
      if (plan.targets.length === 0) {
        toast.warning(
          'ไม่สามารถรับสินค้าได้',
          plan.selectableEntries.length > 0
            ? 'ไม่พบรายการที่เลือก กรุณาโหลดใหม่แล้วลองอีกครั้ง'
            : 'กรุณาระบุรหัสอะไหล่ (Part Code) ก่อนรับเข้าสต็อก'
        )
        return
      }
      const formToSync = buildQuickReceivePayload({
        po: livePO,
        receivedDate: receiveDate,
        note: receiveNote,
        selectedLineIds: selectedReceiveLineIds,
      })

      // Sync inventory for the selected PO lines
      const syncedForm = await syncInventoryOnStatusChange(formToSync, livePO, null, rollbackOps, {
        quickReceivePlan: plan,
      })
      const payload = buildPurchasePayload({
        ...syncedForm,
        LastUpdated: format(new Date(), 'yyyy-MM-dd'),
      })

      if (claimLostRef.current) {
        throw Object.assign(
          new Error('การล็อกใบสั่งซื้อหมดอายุระหว่างรับสินค้า กรุณาโหลดใหม่แล้วทำรายการอีกครั้ง'),
          { code: 'PO_CLAIM_LOST' }
        )
      }
      // The claim prevents other claim-holders, but the Batch-8 metadata-only
      // bypass can still move the version; CAS so it is never overwritten.
      await saveWithColumnFallback(
        payload,
        livePO.updated_at ? { expectedUpdatedAt: livePO.updated_at } : {}
      )

      const isComplete = syncedForm.Status === 'RECEIVED'
      toast.success(
        isComplete ? 'รับสินค้าเข้าสต็อกครบทุกรายการแล้ว' : 'รับสินค้าเข้าสต็อกบางส่วนแล้ว',
        `PO: ${livePO.PO_Number} (รับ ${plan.selectedCount} จาก ${items.length} รายการ, วันที่รับ: ${receiveDate})`
      )

      if (detailRec && (detailRec.id || detailRec._id) === poId) {
        setDetailRec({
          ...detailRec,
          ...syncedForm,
          Status: syncedForm.Status,
          Received_Date: receiveDate,
          Note: syncedForm.Note,
        })
      }

      setReceiveItem(null)
      await load()
    } catch (e) {
      // The stock CAS throws `status: 409, stale: true` but never `claimConflict`;
      // only the claim endpoint sets `claimConflict = true` (src/api/entities.js:985-991).
      if (e?.claimConflict === true) {
        toast.warning(
          'ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น',
          'มีผู้ใช้อีกคนกำลังรับสินค้าใบสั่งซื้อนี้อยู่ กรุณารอสักครู่ (ไม่เกิน 5 นาที) แล้วโหลดใหม่เพื่อลองอีกครั้ง'
        )
        await load().catch(() => {})
        return
      }
      let rollbackResult = { ok: true, failures: [] }
      if (rollbackOps.length > 0) {
        rollbackResult = await rollbackInventoryOperations({
          sparePartApi: SparePartAPI,
          stockTxnApi: StockTxnAPI,
          operations: rollbackOps,
        })
        await loadParts().catch(() => {})
      }
      if (e?.code === 'RECORD_CONFLICT') {
        toast.warning(
          'ใบสั่งซื้อถูกแก้ไขระหว่างรับสินค้า',
          rollbackResult?.ok === false
            ? 'คืนยอดสต็อกอัตโนมัติไม่สำเร็จ กรุณาตรวจสอบยอดคงเหลือของอะไหล่ก่อนทำรายการใหม่'
            : 'ยอดสต็อกที่รับไปแล้วถูกคืนกลับ กรุณาโหลดใหม่แล้วทำรายการอีกครั้ง'
        )
        await load().catch(() => {})
        return
      }
      toast.error('เกิดข้อผิดพลาดในการรับสินค้า', e.message)
    } finally {
      if (renewTimer) clearInterval(renewTimer)
      if (claimHeld && poId && typeof PurchaseOrderAPI?.releaseReceive === 'function') {
        await PurchaseOrderAPI.releaseReceive(poId).catch(() => {})
      }
      setReceiving(false)
    }
  }

  const openCancelPOConfirm = (po) => {
    if (!po) return
    setCancelPOItem(po)
    setCancelReason('')
  }

  const handleConfirmCancelPO = async () => {
    if (cancellingPO || !cancelPOItem) return
    setCancellingPO(true)
    const rollbackOps = []
    let claimHeld = false
    try {
      const cancelId = cancelPOItem.id || cancelPOItem._id
      // Claim before reading: a receipt landing between the read and the save
      // would be invisible to the reversal computed from the stale row.
      if (canEdit) claimHeld = await claimPOForWrite(cancelId)
      const liveCancelPO = await resolveLivePO(cancelId, cancelPOItem)
      if (!liveCancelPO) {
        toast.warning('ไม่พบใบสั่งซื้อ', 'รายการนี้อาจถูกลบไปแล้ว')
        setCancelPOItem(null)
        await load()
        return
      }
      const liveNorm = String(liveCancelPO.Status || '').toUpperCase().trim()
      if (liveNorm === 'CANCELLED' || liveNorm === 'ยกเลิก') {
        toast.info('ใบสั่งซื้อถูกยกเลิกอยู่แล้ว')
        setCancelPOItem(null)
        await load()
        return
      }
      if (!liveCancelPO.updated_at && !claimHeld) {
        toast.warning(
          'ไม่พบเวอร์ชันของใบสั่งซื้อ',
          'ไม่สามารถตรวจสอบการแก้ไขพร้อมกันได้ และไม่ได้ล็อกการรับสินค้า กรุณาโหลดใหม่แล้วลองอีกครั้ง'
        )
        return
      }
      const todayStr = format(new Date(), 'yyyy-MM-dd')
      const cancelPayloadBase = buildCancelPOPayload({
        po: liveCancelPO,
        cancelDate: todayStr,
        reason: cancelReason,
      })
      const syncedCancelForm = await syncInventoryOnStatusChange(cancelPayloadBase, liveCancelPO, null, rollbackOps)
      const payload = buildPurchasePayload(syncedCancelForm)

      await saveWithColumnFallback(
        payload,
        liveCancelPO.updated_at ? { expectedUpdatedAt: liveCancelPO.updated_at } : {}
      )

      toast.success(
        'ยกเลิกใบสั่งซื้อสำเร็จ',
        `PO: ${liveCancelPO.PO_Number} สถานะเปลี่ยนเป็นยกเลิก (CANCELLED)`
      )

      if (detailRec && (detailRec.id || detailRec._id) === cancelId) {
        setDetailRec({
          ...detailRec,
          Status: 'CANCELLED',
          Note: payload.Note,
        })
      }

      setCancelPOItem(null)
      setReceiveItem(null)
      await load()
    } catch (e) {
      let rollbackResult = { ok: true, failures: [] }
      if (rollbackOps.length > 0) {
        rollbackResult = await rollbackInventoryOperations({
          sparePartApi: SparePartAPI,
          stockTxnApi: StockTxnAPI,
          operations: rollbackOps,
        })
        await loadParts().catch(() => {})
      }
      if (e?.claimConflict === true) {
        toast.warning(
          'ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น',
          'มีผู้ใช้อีกคนกำลังรับสินค้าใบสั่งซื้อนี้อยู่ กรุณารอสักครู่ (ไม่เกิน 5 นาที) แล้วโหลดใหม่เพื่อลองอีกครั้ง'
        )
        await load().catch(() => {})
        return
      }
      if (e?.code === 'RECORD_CONFLICT') {
        toast.warning(
          'ใบสั่งซื้อถูกแก้ไขระหว่างยกเลิก',
          rollbackResult?.ok === false
            ? 'คืนยอดสต็อกอัตโนมัติไม่สำเร็จ กรุณาตรวจสอบยอดคงเหลือของอะไหล่ก่อนทำรายการใหม่'
            : 'ยอดที่ตัดไปแล้วถูกคืนกลับ กรุณาโหลดใหม่แล้วลองอีกครั้ง'
        )
        await load().catch(() => {})
        return
      }
      toast.error('เกิดข้อผิดพลาดในการยกเลิกใบสั่งซื้อ', e.message)
    } finally {
      if (claimHeld) await releasePOClaim(cancelPOItem?.id || cancelPOItem?._id)
      setCancellingPO(false)
    }
  }

  const renderCellContent = (row, col) => {
    const val = col.field === 'ImageUrl' || col.field === 'ImagePreview'
      ? getPOImageUrl(row)
      : col.field === 'Part_Code'
        ? getPOPartCode(row)
        : col.field === 'Part_Name_EN'
          ? getPOPartName(row)
          : col.field === 'Category'
            ? getPOCategory(row)
            : row[col.field]

    if (val === null || val === undefined || val === '') {
      return <span className="text-slate-300 dark:text-slate-700 font-mono text-center block">—</span>
    }

    if (col.field === 'PO_Number') {
      return (
        <span className="font-mono font-black text-blue-600 dark:text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded-md">
          {String(val)}
        </span>
      )
    }

    if (col.field === 'Status') {
      return <StatusPill value={val} row={row} />
    }

    if (col.field === 'Part_Code') {
      const items = parsePOItems(row)
      const primaryCode = String(val)
      const extraCount = items.length > 1 ? items.length - 1 : 0
      return (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">{primaryCode || '—'}</span>
          {extraCount > 0 && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
              +{extraCount} รายการ
            </span>
          )}
        </div>
      )
    }

    if (col.field === 'Part_Name_EN') {
      const items = parsePOItems(row)
      if (items.length > 1) {
        return (
          <div className="max-w-[200px] truncate" title={items.map((it) => it.Part_Name_EN || it.Part_Code).join(', ')}>
            <span className="font-bold text-slate-800 dark:text-slate-100">{String(val)}</span>
            <span className="text-[10px] text-slate-400 ml-1 font-normal">และอื่นๆ</span>
          </div>
        )
      }
      return <span className="font-bold text-slate-800 dark:text-slate-100">{String(val)}</span>
    }

    if (col.field === 'Total_Amount' || col.field === 'UnitPrice') {
      return <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 text-xs">฿{Number(val).toLocaleString()}</span>
    }

    if (col.field === 'Qty') {
      return <span className="font-mono font-bold text-slate-800 dark:text-slate-100">{Number(val).toLocaleString()}</span>
    }

    if (col.type === 'date' || col.field.includes('Date') || col.field === 'LastUpdated') {
      try {
        return <span className="font-mono text-slate-500 text-[11px]">{format(new Date(val), 'dd/MM/yy')}</span>
      } catch {
        return <span className="font-mono text-slate-500 text-[11px]">{String(val)}</span>
      }
    }

    if (col.field === 'ImageUrl') {
      return (
        <a
          href={String(val)}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-blue-600 hover:text-blue-800 dark:text-blue-400 font-mono text-[11px] flex items-center gap-1 hover:underline max-w-[200px] truncate"
        >
          <span className="truncate">{String(val)}</span>
          <ExternalLink size={11} className="flex-shrink-0 opacity-70" />
        </a>
      )
    }

    if (col.field === 'ImagePreview') {
      const imgUrl = String(val)
      return (
        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <ImageThumbnail
            url={imgUrl}
            alt={`PO: ${row.PO_Number}`}
            onClick={() => setPreviewImageModal({ url: imgUrl, title: `PO: ${row.PO_Number}` })}
          />
        </div>
      )
    }

    if (col.field === 'Note') {
      return <span className="text-slate-500 truncate max-w-[200px] block">{stripHiddenNoteMeta(val)}</span>
    }

    return <span className="text-slate-700 dark:text-slate-300 text-xs">{String(val)}</span>
  }

  return (
    <div className="space-y-5">
      {/* ── SUMMARY STATS CARDS ──────────────────────────────── */}
      <PurchasingStats stats={stats} />


      {/* ── TOOLBAR ───────────────────────────────────────────── */}
      <div className="space-y-2">
        {/* Tier 1: Search & Desktop Actions */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex-1">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="ค้นหา เลข PO / รหัสอะไหล่ / ชื่ออะไหล่ / ผู้จัดจำหน่าย..."
              className="w-full"
            />
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={load}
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
                <span>สร้างใบสั่งซื้อ</span>
              </button>
            )}
          </div>
        </div>

        {/* Tier 2: Horizontal Utility Scroll Strip */}
        <div className="toolbar-scroll-strip text-xs">
          <FilterSortPanel cols={FS_COLS} value={filterSort} onChange={setFilterSort} />
          <GoogleSheetSyncButton
            sheetName="จัดซื้อ"
            columns={cols}
            rows={displayRows}
            totalCount={data.length}
            valueGetters={{
              Part_Code: (row) => {
                const items = parsePOItems(row)
                return items.map((it) => it.Part_Code).filter(Boolean).join(', ') || getPOPartCode(row)
              },
              Part_Name_EN: (row) => {
                const items = parsePOItems(row)
                return items.map((it) => it.Part_Name_EN || it.Detail).filter(Boolean).join(', ') || getPOPartName(row)
              },
              Category: getPOCategory,
              ImageUrl: getPOImageUrl,
              ImagePreview: getPOImageUrl,
              Note: (row) => stripHiddenNoteMeta(row.Note),
            }}
          />
        </div>
      </div>

      {/* ── STATUS FILTER CARDS (MULTI-SELECT) ──────────────── */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        <span className="text-xs font-bold text-slate-500 flex items-center gap-1 mr-1">
          <Filter size={13} />
          <span>สถานะ:</span>
        </span>

        {/* All Statuses Card */}
        <button
          type="button"
          onClick={() => setStatusFilters([])}
          className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 border text-xs min-h-[44px] cursor-pointer active:scale-[0.98] ${
            statusFilters.length === 0
              ? 'bg-slate-800 dark:bg-slate-100 text-white dark:text-slate-900 border-transparent shadow-xs'
              : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <span>ทั้งหมด</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
              statusFilters.length === 0
                ? 'bg-slate-700 dark:bg-slate-200 text-white dark:text-slate-900'
                : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
            }`}
          >
            {statusCounts.ALL}
          </span>
        </button>

        {/* Individual Status Cards */}
        {PURCHASING_STATUS_OPTIONS.map((opt) => {
          const isSelected = statusFilters.includes(opt.value)
          const count = statusCounts[opt.value] || 0
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => toggleStatusFilter(opt.value)}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 border text-xs min-h-[44px] cursor-pointer active:scale-[0.98] ${
                isSelected
                  ? opt.activeClass
                  : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
              title="คลิกเพื่อเลือกหรือยกเลิก (เลือกได้มากกว่า 1 สถานะ)"
            >
              {isSelected && <Check size={12} strokeWidth={3} />}
              <span>{opt.icon}</span>
              <span>{opt.label}</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                  isSelected
                    ? 'bg-white/25 text-white'
                    : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {/* ── DATA TABLE ────────────────────────────────────────── */}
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
              {!loading && displayRows.map((p, i) => (
                <tr
                  key={p._id || p.id || i}
                  onClick={() => setDetailRec(p)}
                  className="hover:bg-blue-50/40 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                >
                  {cols.map((c) => (
                    <td key={c.field} style={getColumnWidthStyle(c)} className="py-2.5 px-3 whitespace-nowrap">
                      {renderCellContent(p, c)}
                    </td>
                  ))}
                  <td onClick={(e) => e.stopPropagation()} className="py-2.5 px-3 text-center whitespace-nowrap">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPdfItem(p)}
                        className="p-1.5 rounded-lg text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 dark:text-rose-400 transition-all border border-rose-200 dark:border-rose-800/60"
                        title="ดูเอกสาร PDF และพิมพ์"
                      >
                        <FileText size={13} />
                      </button>
                      {!['RECEIVED', 'รับของแล้ว', 'ได้รับของแล้ว', 'CANCELLED', 'ยกเลิก'].includes(String(p.Status || '').toUpperCase().trim()) && canEdit && (
                        <button
                          type="button"
                          onClick={() => openQuickReceive(p)}
                          className="p-1.5 rounded-lg text-emerald-600 hover:text-emerald-700 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 dark:text-emerald-400 transition-all border border-emerald-200 dark:border-emerald-800/60"
                          title="รับของเข้าสต็อก (ใส่วันที่รับวันนี้อัตโนมัติ)"
                        >
                          <PackageCheck size={13} />
                        </button>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
                          title="แก้ไขใบสั่งซื้อ"
                        >
                          <Pencil size={13} />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          disabled={!!deletingId}
                          onClick={() => del(p._id || p.id)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors disabled:opacity-40"
                          title="ลบใบสั่งซื้อ"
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
                    <ShoppingCart size={32} className="mx-auto mb-2 opacity-40 text-slate-400" />
                    <p className="font-semibold text-slate-600 dark:text-slate-400">{t('no_data')}</p>
                    <p className="text-[11px] mt-0.5 text-slate-400">
                      {statusFilters.length > 0
                        ? 'ไม่พบใบสั่งซื้อตามสถานะที่เลือก ลองเลือกสถานะอื่น หรือกดปุ่ม "ทั้งหมด"'
                        : 'กดปุ่ม "+ สร้างใบสั่งซื้อ" เพื่อเริ่มต้นบันทึก'}
                    </p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── DETAIL DRAWER ─────────────────────────────────────── */}
      <DetailDrawer
        open={!!detailRec}
        onClose={() => setDetailRec(null)}
        title={detailRec?.PO_Number}
        subtitle={detailRec ? `${getPOPartCode(detailRec)} · ${getPOPartName(detailRec)}` : ''}
        icon={ShoppingCart}
        accentColor="#2563eb"
        badge={detailRec && <StatusPill value={detailRec.Status} row={detailRec} />}
        canEdit={canEdit}
        canDelete={canDelete}
        extraActions={
          detailRec && !['RECEIVED', 'รับของแล้ว', 'ได้รับของแล้ว', 'CANCELLED', 'ยกเลิก'].includes(String(detailRec.Status || '').toUpperCase().trim()) && canEdit && (
            <button
              type="button"
              onClick={() => openQuickReceive(detailRec)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm flex items-center gap-1.5 transition-colors cursor-pointer"
              title="รับของเข้าสต็อกทันที (ใส่วันที่รับวันนี้อัตโนมัติ)"
            >
              <PackageCheck size={14} />
              <span>รับของเข้าสต็อก</span>
            </button>
          )
        }
        onPdf={() => setPdfItem(detailRec)}
        onEdit={() => openEdit(detailRec)}
        onDelete={async () => {
          const ok = await del(detailRec._id || detailRec.id)
          if (ok !== false) setDetailRec(null)
        }}
        groups={detailRec ? [
          {
            label: 'ข้อมูลใบสั่งซื้อ',
            fields: [
              { label: 'เลข PO', value: detailRec.PO_Number, mono: true },
              { label: 'วันที่สั่ง', value: detailRec.Order_Date },
              { label: 'วันที่รับ', value: detailRec.Received_Date },
              { label: 'ผู้จัดจำหน่าย', value: detailRec.Supplier },
              { label: 'รายละเอียด', value: detailRec.Detail },
              ...(getPOImageUrl(detailRec) ? [{
                label: 'รูปถ่ายใบสั่งซื้อ / อะไหล่',
                full: true,
                node: (
                  <div className="pt-1">
                    <ImageThumbnail
                      url={getPOImageUrl(detailRec)}
                      alt={`PO: ${detailRec.PO_Number}`}
                      size={48}
                      onClick={() => setPreviewImageModal({ url: getPOImageUrl(detailRec), title: `PO: ${detailRec.PO_Number}` })}
                    />
                  </div>
                ),
              }] : []),
            ].filter((f) => f && (f.node || f.value)),
          },
          {
            label: `รายการอะไหล่ในใบสั่งซื้อ (${parsePOItems(detailRec).length} รายการ)`,
            single: true,
            fields: [
              {
                label: 'รายการอะไหล่ทั้งหมด',
                full: true,
                node: (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto shadow-2xs mt-1">
                    <table className="w-full text-left text-xs border-collapse min-w-[500px]">
                      <thead>
                        <tr className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-[11px]">
                          <th className="py-2 px-2.5">ลำดับ</th>
                          <th className="py-2 px-2.5">รหัสอะไหล่</th>
                          <th className="py-2 px-2.5">ชื่ออะไหล่</th>
                          <th className="py-2 px-2.5">หมวดหมู่</th>
                          <th className="py-2 px-2.5 text-right">จำนวน</th>
                          <th className="py-2 px-2.5 text-right">ราคา/หน่วย</th>
                          <th className="py-2 px-2.5 text-right">ราคารวม</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 text-[11px]">
                        {parsePOItems(detailRec).map((item, idx) => {
                          const q = Number(item.Qty) || 0
                          const p = Number(item.UnitPrice) || 0
                          const tot = item.Total_Amount !== undefined && item.Total_Amount !== null && item.Total_Amount !== ''
                            ? Number(item.Total_Amount)
                            : (q * p)
                          return (
                            <tr key={item.id || idx} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                              <td className="py-2 px-2.5 font-mono text-slate-400">{idx + 1}</td>
                              <td className="py-2 px-2.5 font-mono font-semibold text-blue-600 dark:text-blue-400">{item.Part_Code || '—'}</td>
                              <td className="py-2 px-2.5 font-medium text-slate-800 dark:text-slate-200">{item.Part_Name_EN || item.Detail || '—'}</td>
                              <td className="py-2 px-2.5 text-slate-500">{item.Category || '—'}</td>
                              <td className="py-2 px-2.5 text-right font-mono font-semibold">{q.toLocaleString()}</td>
                              <td className="py-2 px-2.5 text-right font-mono text-slate-600 dark:text-slate-400">{p ? `฿${p.toLocaleString()}` : '—'}</td>
                              <td className="py-2 px-2.5 text-right font-mono font-bold text-slate-800 dark:text-slate-100">{tot ? `฿${tot.toLocaleString()}` : '—'}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-50 dark:bg-slate-800/60 font-bold border-t border-slate-200 dark:border-slate-700 text-[11px]">
                          <td colSpan={4} className="py-2 px-2.5 text-right text-slate-500">รวมทั้งหมด:</td>
                          <td className="py-2 px-2.5 text-right font-mono text-blue-600 dark:text-blue-400">
                            {calculatePOTotals(parsePOItems(detailRec)).totalQty.toLocaleString()} ชิ้น
                          </td>
                          <td className="py-2 px-2.5"></td>
                          <td className="py-2 px-2.5 text-right font-mono text-emerald-600 dark:text-emerald-400">
                            ฿{calculatePOTotals(parsePOItems(detailRec)).totalAmount.toLocaleString()}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                ),
              },
            ],
          },
          {
            label: 'ผู้จัดจำหน่าย & ติดต่อ',
            fields: [
              { label: 'แหล่งที่มา/ผู้จัดจำหน่าย', value: detailRec.Supplier },
              { label: 'โทรศัพท์', value: detailRec.Phone },
              { label: 'อีเมล', value: detailRec.Email },
              { label: 'LINE', value: detailRec.Line },
            ].filter((f) => f.value),
          },
          {
            label: 'หมายเหตุ',
            single: true,
            fields: [
              { label: 'หมายเหตุ', value: stripHiddenNoteMeta(detailRec.Note), full: true },
            ].filter((f) => f.value),
          },
        ].filter((g) => g.fields.length > 0) : []}
      />

      {/* ── ADD / EDIT MODAL ──────────────────────────────────── */}
      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title={form._id || form.id ? '✏️ แก้ไขข้อมูลใบสั่งซื้อ' : '➕ สร้างใบสั่งซื้อใหม่'}
        size="lg"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <button type="button" className="btn-outline px-4" onClick={() => setModal(false)}>
              {t('cancel')}
            </button>
            <button type="button" className="btn-primary px-5" onClick={submit} disabled={saving || uploadingImage}>
              {saving ? (
                <>
                  <RefreshCw size={14} className="animate-spin" />
                  <span>กำลังบันทึก...</span>
                </>
              ) : (
                <>
                  <Check size={14} />
                  <span>{t('save')}</span>
                </>
              )}
            </button>
          </div>
        }
      >
        <div className="space-y-5 text-xs">
          {/* Section 1: PO Header */}
          <div className="space-y-2">
            <div className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 text-xs pb-1 border-b border-slate-200 dark:border-slate-800">
              <ShoppingCart size={14} className="text-blue-500" />
              <span>ข้อมูลใบสั่งซื้อและสถานะ</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <F form={form} setForm={setForm} label="เลข PO *" id="PO_Number" placeholder="เช่น PO-2026-001" />
              <F form={form} setForm={setForm} label="สถานะ" id="Status" opts={PO_STATUS} />
              <F form={form} setForm={setForm} label="วันที่สั่ง" id="Order_Date" type="date" />
              <F form={form} setForm={setForm} label="วันที่รับ" id="Received_Date" type="date" />
            </div>
          </div>

          {/* Section 2: Dynamic Items Table */}
          <div className="space-y-3">
            <div className="font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between text-xs pb-1 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-1.5">
                <Layers size={14} className="text-blue-500" />
                <span>รายการอะไหล่และสินค้าในใบสั่งซื้อ ({(form.Items || []).length} รายการ)</span>
              </div>
              <button
                type="button"
                onClick={handleAddItem}
                className="btn-primary text-xs py-1 px-2.5 flex items-center gap-1 shadow-xs"
              >
                <Plus size={13} />
                <span>เพิ่มรายการ</span>
              </button>
            </div>

            <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
              {(form.Items || []).map((item, idx) => {
                const itemQty = Number(item.Qty) || 0
                const itemPrice = Number(item.UnitPrice) || 0
                const itemTotal = item.Total_Amount !== undefined && item.Total_Amount !== null && item.Total_Amount !== ''
                  ? Number(item.Total_Amount)
                  : (itemQty * itemPrice)

                const isNewPart = isNewCatalogPOItem(item, parts)

                return (
                  <div
                    key={item.id || idx}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-2.5 transition-all hover:border-blue-300 dark:hover:border-blue-800"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-blue-100 dark:bg-blue-950/70 text-blue-600 dark:text-blue-400 font-bold text-[11px] flex items-center justify-center">
                          {idx + 1}
                        </span>
                        <span className="font-semibold text-slate-700 dark:text-slate-300 text-xs">
                          รายการที่ {idx + 1}
                        </span>
                        {item.Part_Code && (
                          <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400 font-bold bg-blue-50 dark:bg-blue-950/40 px-1.5 py-0.5 rounded border border-blue-200 dark:border-blue-900">
                            {item.Part_Code}
                          </span>
                        )}
                        {isNewPart && (
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
                            อะไหล่ใหม่
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="text-right">
                          <span className="text-[10px] text-slate-400">ราคารวมแถวนี้: </span>
                          <span className="font-mono font-bold text-slate-800 dark:text-slate-200 text-xs">
                            ฿{itemTotal.toLocaleString()}
                          </span>
                        </div>
                        {(form.Items || []).length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="p-1 rounded-md text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors"
                            title="ลบรายการนี้"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
                      {/* Part Code */}
                      <div className="lg:col-span-3">
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1">
                            <Tag size={11} className="text-blue-500" />
                            <span>รหัสอะไหล่</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => handleGenerateItemCode(idx)}
                            className="text-[10px] font-medium text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                            title="สร้างรหัสอะไหล่ใหม่ถัดไปอัตโนมัติ"
                          >
                            <Sparkles size={10} className="text-amber-500" />
                            <span>รหัสอัตโนมัติ</span>
                          </button>
                        </div>
                        <SearchableDropdown
                          id={`item-code-${item.id || idx}`}
                          value={item.Part_Code || ''}
                          onChange={(val) => handleItemPartCodeChange(idx, val)}
                          options={partCodeOptions}
                          placeholder="เช่น SP-001..."
                          inputClassName="font-mono font-bold text-blue-600 dark:text-blue-400 text-xs"
                          helperText="เลือกจากอะไหล่เดิม หรือพิมพ์ใหม่"
                        />
                      </div>

                      {/* Part Name */}
                      <div className="lg:col-span-4">
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1">
                            <Package size={11} className="text-indigo-500" />
                            <span>ชื่ออะไหล่</span>
                          </label>
                        </div>
                        <SearchableDropdown
                          id={`item-name-${item.id || idx}`}
                          value={item.Part_Name_EN || ''}
                          onChange={(val) => handleItemPartNameChange(idx, val)}
                          options={partNameOptions}
                          placeholder="ชื่ออะไหล่ หรือเลือกจากดรอปดาวน์..."
                          inputClassName="text-xs"
                          helperText="เลือกจากอะไหล่เดิม หรือพิมพ์ใหม่"
                        />
                      </div>

                      {/* Category */}
                      <div className="lg:col-span-2">
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block mb-1">
                          หมวดหมู่
                        </label>
                        <select
                          className="select text-xs py-1.5 px-2 w-full"
                          value={item.Category || ''}
                          onChange={(e) => handleItemFieldChange(idx, 'Category', e.target.value)}
                        >
                          <option value="">— เลือก —</option>
                          {categoryOptions.map((cat) => (
                            <option key={cat} value={cat}>{cat}</option>
                          ))}
                        </select>
                      </div>

                      {/* Qty */}
                      <div className="lg:col-span-1">
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block mb-1">
                          จำนวน
                        </label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          className="input text-xs py-1.5 px-2 w-full font-mono text-center font-bold"
                          value={item.Qty !== undefined ? item.Qty : ''}
                          onChange={(e) => handleItemFieldChange(idx, 'Qty', e.target.value)}
                          placeholder="1"
                        />
                      </div>

                      {/* Unit Price */}
                      <div className="lg:col-span-2">
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block mb-1">
                          ราคา/หน่วย
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          className="input text-xs py-1.5 px-2 w-full font-mono text-right"
                          value={item.UnitPrice !== undefined ? item.UnitPrice : ''}
                          onChange={(e) => handleItemFieldChange(idx, 'UnitPrice', e.target.value)}
                          placeholder="0.00"
                        />
                      </div>

                      {/* Unit & Warehouse */}
                      <div className="lg:col-span-6">
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block mb-1">
                          หน่วยนับ
                        </label>
                        <input
                          type="text"
                          className="input text-xs py-1.5 px-2.5 w-full"
                          value={item.Unit || ''}
                          onChange={(e) => handleItemFieldChange(idx, 'Unit', e.target.value)}
                          placeholder="เช่น ชิ้น, ตัว, เส้น"
                        />
                      </div>
                      <div className="lg:col-span-6">
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block mb-1">
                          คลังปลายทาง
                        </label>
                        <select
                          aria-label="คลังปลายทาง"
                          className="select text-xs py-1.5 px-2.5 w-full"
                          value={item.Location_Store || ''}
                          onChange={(e) => handleItemFieldChange(idx, 'Location_Store', e.target.value)}
                        >
                          <option value="">— คลังหลัก / ไม่ระบุ —</option>
                          {WAREHOUSE_OPTIONS.map((wh) => (
                            <option key={wh} value={wh}>{wh}</option>
                          ))}
                        </select>
                      </div>

                      {/* Row Detail */}
                      <div className="lg:col-span-12">
                        <input
                          type="text"
                          className="input text-[11px] py-1 px-2.5 w-full text-slate-600 dark:text-slate-400 bg-white/60 dark:bg-slate-900/60"
                          value={item.Detail || ''}
                          onChange={(e) => handleItemFieldChange(idx, 'Detail', e.target.value)}
                          placeholder="รายละเอียด/สเปกเฉพาะของรายการนี้ (ถ้ามี)"
                        />
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Items Table Footer Summary */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={handleAddItem}
                className="btn-outline text-xs py-1.5 px-3 flex items-center gap-1.5 text-blue-600 dark:text-blue-400 border-blue-300 dark:border-blue-800 hover:bg-blue-50 dark:hover:bg-blue-950/40"
              >
                <Plus size={13} />
                <span>+ เพิ่มรายการอะไหล่</span>
              </button>

              <div className="flex items-center gap-4">
                <div className="text-right">
                  <span className="text-[10px] text-slate-500 uppercase tracking-wider block">จำนวนชิ้นรวม</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-200 text-xs">
                    {formTotals.totalQty.toLocaleString()} ชิ้น
                  </span>
                </div>
                <div className="w-[1px] h-6 bg-slate-300 dark:bg-slate-600" />
                <div className="text-right">
                  <span className="text-[10px] text-slate-500 uppercase tracking-wider block">มูลค่ารวมทั้งใบ PO</span>
                  <span className="font-mono font-black text-blue-600 dark:text-blue-400 text-sm">
                    ฿{formTotals.totalAmount.toLocaleString()}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Supplier */}
          <div className="space-y-2">
            <div className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 text-xs pb-1 border-b border-slate-200 dark:border-slate-800">
              <Building size={14} className="text-emerald-500" />
              <span>ผู้จัดจำหน่ายและช่องทางติดต่อ</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <F form={form} setForm={setForm} label="ผู้จัดจำหน่าย/แหล่งที่มา" id="Supplier" placeholder="ชื่อบริษัทหรือร้านค้า" />
              <F form={form} setForm={setForm} label="เบอร์โทรศัพท์" id="Phone" placeholder="02-xxx-xxxx" />
              <F form={form} setForm={setForm} label="อีเมล" id="Email" placeholder="supplier@example.com" />
              <F form={form} setForm={setForm} label="LINE ID" id="Line" placeholder="LINE ID" />
            </div>
          </div>

          {/* Section 4: Photo & Note */}
          <div className="space-y-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
            <div className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 text-xs">
              <ImageIcon size={14} className="text-indigo-500" />
              <span>รูปถ่ายบิล/เอกสาร & หมายเหตุ</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label font-bold">อัปโหลดรูปเอกสาร PO เข้า Cloud Storage</label>
                <div className="flex items-center gap-2">
                  <label className="btn-primary text-xs py-2 px-3 cursor-pointer flex items-center gap-1.5 flex-1 justify-center">
                    {uploadingImage ? (
                      <>
                        <RefreshCw size={13} className="animate-spin" />
                        <span>กำลังอัปโหลด...</span>
                      </>
                    ) : (
                      <>
                        <Upload size={13} />
                        <span>เลือกไฟล์รูปถ่าย</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingImage}
                      onChange={(e) => {
                        const picked = e.target.files?.[0]
                        e.target.value = ''
                        if (picked) onPickImageFile(picked)
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div>
                <F form={form} setForm={setForm} label="หรือวางลิงก์รูป (URL)" id="ImageUrl" useBuilder={false} placeholder="https://..." />
              </div>

              {form.ImageUrl && (
                <div className="col-span-1 sm:col-span-2 p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <ImageIcon size={16} className="text-blue-600 flex-shrink-0" />
                    <span className="font-mono text-blue-700 dark:text-blue-300 truncate">{form.ImageUrl}</span>
                  </div>
                  <a
                    href={form.ImageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-outline text-[11px] py-1 px-2 flex-shrink-0 flex items-center gap-1"
                  >
                    <span>ดูรูป</span>
                    <ExternalLink size={10} />
                  </a>
                </div>
              )}

              <div className="col-span-1 sm:col-span-2">
                <F
                  form={form}
                  setForm={setForm}
                  label="หมายเหตุ (Note)"
                  id="Note"
                  placeholder="ข้อคิดเห็น หรือบันทึกเพิ่มเติม"
                  onChange={(value) => setForm((p) => ({
                    ...p,
                    Note: value,
                  }))}
                />
              </div>
            </div>
          </div>
        </div>
      </Modal>

      {/* ── QUICK RECEIVE MODAL ───────────────────────────────── */}
      <Modal
        open={!!receiveItem}
        onClose={() => !receiving && setReceiveItem(null)}
        title="📦 รับสินค้าเข้าสต็อก (Quick Receive)"
        size="md"
        footer={
          <div className="flex items-center gap-1.5 sm:gap-2 w-full">
            <button
              type="button"
              className="btn-outline px-2.5 sm:px-3.5 py-2 text-xs shrink-0 font-medium"
              onClick={() => setReceiveItem(null)}
              disabled={receiving || cancellingPO}
            >
              ปิด
            </button>
            {canEdit && (
              <button
                type="button"
                className="px-2.5 sm:px-3 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60 transition-colors flex items-center justify-center gap-1 shrink-0 whitespace-nowrap cursor-pointer"
                onClick={() => openCancelPOConfirm(receiveItem)}
                disabled={receiving || cancellingPO}
                title="ยกเลิกใบสั่งซื้อนี้ (มีป๊อปอัปยืนยัน)"
              >
                <Ban size={13} className="shrink-0" />
                <span>ยกเลิกใบสั่งซื้อ</span>
              </button>
            )}
            <button
              type="button"
              className="btn-primary flex-1 sm:flex-initial sm:ml-auto px-2.5 sm:px-5 py-2 text-xs bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap"
              onClick={confirmQuickReceive}
              disabled={receiving || cancellingPO || selectedReceiveLineIds.length === 0}
            >
              {receiving ? (
                <>
                  <RefreshCw size={13} className="animate-spin shrink-0" />
                  <span className="hidden sm:inline">กำลังบันทึกรับของ...</span>
                  <span className="sm:hidden">กำลังบันทึก...</span>
                </>
              ) : (
                <>
                  <Check size={14} className="shrink-0" />
                  <span className="hidden sm:inline">
                    ยืนยันรับของเข้าสต็อก{selectedReceiveLineIds.length > 0 ? ` (${selectedReceiveLineIds.length} รายการ)` : ''}
                  </span>
                  <span className="sm:hidden">
                    ยืนยันรับของ{selectedReceiveLineIds.length > 0 ? ` (${selectedReceiveLineIds.length})` : ''}
                  </span>
                </>
              )}
            </button>
          </div>
        }
      >
        {receiveItem && (() => {
          const items = parsePOItems(receiveItem)
          const totals = calculatePOTotals(items)
          const { entries, selectableEntries } = buildPOReceiveSelectionPlan({
            po: receiveItem,
            selectedLineIds: null,
          })

          const selectedEntries = entries.filter(
            (entry) => entry.applyKey && entry.remainingQty > 0 && selectedReceiveLineIds.includes(entry.selectionKey)
          )
          const selectedTotalQty = selectedEntries.reduce((sum, entry) => sum + entry.remainingQty, 0)

          return (
            <div className="space-y-4 text-xs">
              {/* Header Card */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-slate-500 font-medium">เลขที่ใบสั่งซื้อ</div>
                  <div className="font-mono font-bold text-sm text-blue-600 dark:text-blue-400 mt-0.5">
                    {receiveItem.PO_Number}
                  </div>
                </div>
                {receiveItem.Supplier && (
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500 font-medium">ผู้จัดจำหน่าย</div>
                    <div className="font-semibold text-slate-700 dark:text-slate-300 mt-0.5">
                      {receiveItem.Supplier}
                    </div>
                  </div>
                )}
              </div>

              {/* Items checklist */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-400">
                  <div className="flex items-center gap-1.5">
                    <span>เลือกรายการที่จะรับเข้าสต็อก</span>
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-blue-50 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300 font-mono">
                      {selectedReceiveLineIds.length} / {selectableEntries.length} รายการ
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-slate-400 dark:text-slate-500 hidden sm:inline">
                      ↔ เลื่อนซ้าย-ขวาได้
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedReceiveLineIds(selectableEntries.map((entry) => entry.selectionKey))}
                      className="text-[10px] text-blue-600 hover:text-blue-700 dark:text-blue-400 font-semibold underline cursor-pointer"
                    >
                      เลือกทั้งหมด
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedReceiveLineIds([])}
                      className="text-[10px] text-slate-500 hover:text-slate-700 dark:text-slate-400 font-semibold underline cursor-pointer"
                    >
                      ล้างการเลือก
                    </button>
                  </div>
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto overflow-y-auto max-h-56 shadow-2xs">
                  <table className="w-full text-left text-xs border-collapse min-w-[480px]">
                    <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-[10.5px] uppercase font-bold z-10">
                      <tr>
                        <th className="py-2 px-2.5 w-10 text-center">
                          <input
                            type="checkbox"
                            checked={
                              selectableEntries.length > 0 &&
                              selectableEntries.every((entry) => selectedReceiveLineIds.includes(entry.selectionKey))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedReceiveLineIds(selectableEntries.map((entry) => entry.selectionKey))
                              } else {
                                setSelectedReceiveLineIds([])
                              }
                            }}
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                            title="เลือก/ยกเลิกทั้งหมด"
                          />
                        </th>
                        <th className="py-2 px-2">ลำดับ</th>
                        <th className="py-2 px-2.5">รหัสอะไหล่</th>
                        <th className="py-2 px-2.5">ชื่ออะไหล่</th>
                        <th className="py-2 px-2.5 text-center">สถานะ</th>
                        <th className="py-2 px-2.5 text-right">จำนวน</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 text-[11px]">
                      {entries.map((entry, idx) => {
                        const { item: it } = entry
                        const isAlreadyApplied = entry.fullyApplied
                        const isSelected =
                          Boolean(entry.applyKey) &&
                          entry.remainingQty > 0 &&
                          selectedReceiveLineIds.includes(entry.selectionKey)
                        const qty = toNumber(it.Qty ?? 1)
                        const rowSelectionLabel = `เลือกรับรายการที่ ${idx + 1}`

                        return (
                          <tr
                            key={entry.selectionKey}
                            className={`transition-colors ${
                              isAlreadyApplied
                                ? 'bg-slate-50/50 dark:bg-slate-900/30 opacity-70'
                                : isSelected
                                ? 'bg-emerald-50/50 dark:bg-emerald-950/20 hover:bg-emerald-50/70'
                                : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <td className="py-1.5 px-2.5 text-center">
                              {!entry.applyKey ? (
                                <input
                                  type="checkbox"
                                  checked={false}
                                  disabled
                                  aria-label={rowSelectionLabel}
                                  className="rounded border-slate-300 text-slate-400 opacity-60 cursor-not-allowed"
                                  title="ต้องระบุรหัสอะไหล่ก่อนรับเข้าสต็อก"
                                />
                              ) : isAlreadyApplied ? (
                                <input
                                  type="checkbox"
                                  checked
                                  disabled
                                  aria-label={rowSelectionLabel}
                                  className="rounded border-slate-300 text-slate-400 opacity-60 cursor-not-allowed"
                                  title="รับเข้าสต็อกไปแล้ว"
                                />
                              ) : (
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  disabled={entry.remainingQty <= 0}
                                  aria-label={rowSelectionLabel}
                                  title={entry.remainingQty <= 0 ? 'ไม่มีจำนวนคงเหลือให้รับ' : undefined}
                                  onChange={() => {
                                    if (isSelected) {
                                      setSelectedReceiveLineIds(
                                        selectedReceiveLineIds.filter((id) => id !== entry.selectionKey)
                                      )
                                    } else {
                                      setSelectedReceiveLineIds([...selectedReceiveLineIds, entry.selectionKey])
                                    }
                                  }}
                                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                                />
                              )}
                            </td>
                            <td className="py-1.5 px-2 font-mono text-slate-400">{idx + 1}</td>
                            <td className="py-1.5 px-2.5 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                              {it.Part_Code || '—'}
                            </td>
                            <td className="py-1.5 px-2.5 font-medium text-slate-800 dark:text-slate-200 truncate max-w-[180px]">
                              {it.Part_Name_EN || it.Detail || '—'}
                            </td>
                            <td className="py-1.5 px-2.5 text-center whitespace-nowrap">
                              {isAlreadyApplied ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">
                                  ✓ รับแล้ว
                                </span>
                              ) : isSelected ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                  จะรับเข้า
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400 border border-amber-200 dark:border-amber-800">
                                  รอของ
                                </span>
                              )}
                            </td>
                            <td className="py-1.5 px-2.5 text-right font-mono font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                              {qty.toLocaleString()}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between text-[10px] text-slate-400 px-1">
                  <span>💡 ปัดซ้าย-ขวาบนตารางเพื่อดูข้อมูลเพิ่มเติม</span>
                  <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                    เลือกรับ {selectedTotalQty.toLocaleString()} จาก {totals.totalQty.toLocaleString()} ชิ้น
                  </span>
                </div>
              </div>

              {/* Date Input */}
              <div className="space-y-1">
                <label className="label font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Clock size={13} className="text-emerald-500" />
                  <span>วันที่รับสินค้า (Received Date) *</span>
                </label>
                <input
                  type="date"
                  className="input text-xs py-2 px-3 w-full font-mono font-bold text-emerald-600 dark:text-emerald-400"
                  value={receiveDate}
                  onChange={(e) => setReceiveDate(e.target.value)}
                  required
                />
                <span className="text-[10px] text-slate-400">
                  ระบบใส่วันที่ปัจจุบัน (วันนี้) ให้อัตโนมัติ สามารถเปลี่ยนวันที่ได้หากเป็นการรับย้อนหลัง
                </span>
              </div>

              {/* Optional Receiving Note */}
              <div className="space-y-1">
                <label className="label font-bold text-slate-700 dark:text-slate-300">
                  บันทึกเพิ่มเติมตอนรับของ (Optional)
                </label>
                <input
                  type="text"
                  className="input text-xs py-1.5 px-3 w-full"
                  value={receiveNote}
                  onChange={(e) => setReceiveNote(e.target.value)}
                  placeholder="เช่น ตรวจรับครบถ้วน, บิลเลขที่ 12345"
                />
              </div>

              {/* Informational Notice */}
              <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-300 text-[11px] flex items-start gap-2">
                <CheckCircle2 size={15} className="text-emerald-600 flex-shrink-0 mt-0.5" />
                <div>
                  {selectedReceiveLineIds.length === selectableEntries.length && selectableEntries.length > 0 ? (
                    <span>
                      เมื่อกดยืนยัน ระบบจะปรับสถานะใบสั่งซื้อเป็น <strong>"รับสินค้าแล้ว" (RECEIVED)</strong> และเพิ่มจำนวนสต็อกเข้าคลังอะไหล่ ({selectedReceiveLineIds.length} รายการ) ทันที
                    </span>
                  ) : selectedReceiveLineIds.length > 0 ? (
                    <span>
                      เมื่อกดยืนยัน ระบบจะเพิ่มสต็อกเฉพาะ <strong>{selectedReceiveLineIds.length} รายการที่เลือก</strong> และคงสถานะใบสั่งซื้อเป็น <strong>"รอของ (รับบางส่วน)"</strong> จนกว่าจะรับครบ
                    </span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-400">
                      กรุณาเลือกรายการที่ต้องการรับเข้าสต็อกอย่างน้อย 1 รายการ
                    </span>
                  )}
                </div>
              </div>
            </div>
          )
        })()}
      </Modal>

      {/* ── CANCEL PO CONFIRMATION MODAL (2-STEP) ──────────────── */}
      <Modal
        open={!!cancelPOItem}
        onClose={() => !cancellingPO && setCancelPOItem(null)}
        title="⚠️ ยืนยันการยกเลิกใบสั่งซื้อ"
        size="sm"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <button
              type="button"
              className="btn-outline px-4 text-xs"
              onClick={() => setCancelPOItem(null)}
              disabled={cancellingPO}
            >
              กลับ
            </button>
            <button
              type="button"
              className="btn-primary px-4 text-xs bg-rose-600 hover:bg-rose-700 text-white flex items-center gap-1.5"
              onClick={handleConfirmCancelPO}
              disabled={cancellingPO}
            >
              {cancellingPO ? (
                <>
                  <RefreshCw size={13} className="animate-spin" />
                  <span>กำลังยกเลิก PO...</span>
                </>
              ) : (
                <>
                  <Ban size={14} />
                  <span>ยืนยันยกเลิกใบสั่งซื้อนี้</span>
                </>
              )}
            </button>
          </div>
        }
      >
        {cancelPOItem && (
          <div className="space-y-3.5 text-xs">
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 flex items-start gap-3 text-rose-900 dark:text-rose-200">
              <AlertTriangle size={20} className="text-rose-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-sm">ต้องการยกเลิกใบสั่งซื้อ {cancelPOItem.PO_Number}?</p>
                <p className="text-[11px] text-rose-700 dark:text-rose-300 mt-1 leading-relaxed">
                  เมื่อยืนยัน สถานะของใบสั่งซื้อนี้จะเปลี่ยนเป็น <strong>"ยกเลิก" (CANCELLED)</strong> ปุ่มรับของจะปิดการทำงาน และหากเคยรับของเข้าสต็อกแล้วระบบจะคืนยอดออกจากคลังอัตโนมัติ
                </p>
              </div>
            </div>

            <div className="space-y-1">
              <label className="label font-bold text-slate-700 dark:text-slate-300">
                เหตุผลในการยกเลิก (Optional)
              </label>
              <input
                type="text"
                className="input text-xs py-1.5 px-3 w-full"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="เช่น สินค้าหมดสต็อก, ซัพพลายเออร์ยกเลิกคำสั่งซื้อ"
                autoFocus
              />
            </div>
          </div>
        )}
      </Modal>

      {/* ── IMAGE PREVIEW MODAL ───────────────────────────────── */}
      <ImagePreviewModal
        open={!!previewImageModal}
        onClose={() => setPreviewImageModal(null)}
        url={previewImageModal?.url}
        title={previewImageModal?.title}
      />

      {/* ── PDF PREVIEW & PRINT MODAL ───────────────────────── */}
      {pdfItem && (
        <PdfPreviewModal
          open={!!pdfItem}
          onClose={() => setPdfItem(null)}
          {...generatePurchasingPdfProps(pdfItem)}
        />
      )}

      {/* Mobile Floating Action Button (FAB) for Creating PO */}
      {canAdd && (
        <button
          type="button"
          onClick={openNew}
          className="btn-fab"
          title="สร้างใบสั่งซื้อ"
          aria-label="สร้างใบสั่งซื้อ"
        >
          <Plus size={26} strokeWidth={2.5} />
        </button>
      )}
    </div>
  )
}
