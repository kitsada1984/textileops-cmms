import { useMemo, useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Plus,
  Pencil,
  Trash2,
  RefreshCw,
  Check,
  X,
  FileText,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
} from 'lucide-react'
import useEntity from '../../hooks/useEntity'
import { SparePartAPI, PART_STATUS, StockTxnAPI } from '../../api/entities'
import { useAuth, canAccess } from '../../contexts/AuthContext'
import useWebBuilderMenu, { useFieldOptions } from '../../hooks/useWebBuilderMenu'
import Modal from '../../components/ui/Modal'
import SearchInput from '../../components/ui/SearchInput'
import { useT } from '../../contexts/LanguageContext'
import usePagePerms from '../../hooks/usePagePerms'
import { useToast } from '../../components/ui/Toast'
import F from '../../components/ui/FormField'
import { useSparePartCategories, DEFAULT_SPARE_PART_CATEGORIES } from '../../modules/sparePart'
import { conflictVersionOf, loadConflictLiveRow } from '../../utils/conflictVersion'
import FilterSortPanel, { INIT_FS } from '../../components/ui/FilterSortPanel'
import { SpareActionButtons } from './SpareActionButtons'
import SparePartsFilterCards from './SparePartsFilterCards'
import {
  buildStockTxnRecord,
  generatePartCode,
  getPartStockStatus,
  generateStockTxnId,
  findDuplicatePartInWarehouse,
  getOtherWarehousesForPart,
  findBasePartInfo,
  getTotalStockAcrossWarehouses,
  resolveLatestPartRecord,
  rollbackSparePartMutation,
  toNumber,
  isMissingRowErrorStrict,
} from '../../utils/inventory'
import { uploadMedia } from '../../modules/media'
import { applyFilterSort, buildFilterSortColumns } from '../../utils/filterSort'
import PdfPreviewModal from '../../components/ui/PdfPreviewModal'
import SparePartsReportModal from '../../components/inventory/SparePartsReportModal'
import VisualSparePartSearchModal from '../../components/inventory/VisualSparePartSearchModal'
import {
  prewarmSparePartEmbeddings,
  computeImageEmbedding,
  setCachedVector,
  savePersistedVectorCache,
  parseEmbedding,
} from '../../utils/imageSearch'
import { generateSparePartPdfProps } from '../../utils/pdfDocGenerators'
import ImagePreviewModal from '../../components/ui/ImagePreviewModal'
import {
  buildSparePartImagePayload,
  getSparePartImageEmbedding,
  getSparePartImageFingerprint,
  getSparePartImageUrl,
  preserveRemarkWithSparePartImageMeta,
  stripSparePartImageMeta,
} from '../../utils/sparePartImage'

export * from './sparePartHelpers.jsx'
import { SparePartsStats } from './sparePartsStats.jsx'
import { SpareEditModal } from './spareEditModal.jsx'
import { SpareCategoryModal } from './spareCategoryModal.jsx'
import { SparePartsTable } from './sparePartsTable.jsx'
import { resolveSpareCellValue, renderSpareCodeCell, renderSpareLocationCell, renderSpareImageUrlCell, renderSpareImagePreviewCell, renderSpareStatusCell } from './spareCellRender.jsx'
import { SpareDetailDrawer } from './spareDetailDrawer.jsx'
import QuickSparePartIssueModal from '../../components/inventory/QuickSparePartIssueModal'
import QuickSparePartReturnModal from '../../components/inventory/QuickSparePartReturnModal'
import QuickSparePartStockModal from '../../components/inventory/QuickSparePartStockModal'
import QuickSparePartPurchaseModal from '../../components/inventory/QuickSparePartPurchaseModal'
import MonthEndStockAuditModal from '../../components/inventory/MonthEndStockAuditModal'
import { SpareQuickActionBar } from './SpareQuickActionBar'
import { SparePartsTabNav } from './SparePartsTabNav'
import Purchasing from '../purchasing/Purchasing'
import StockMovement from '../stock/StockMovement'
import {
  SPARE_PART_IMAGE_FOLDER,
  WAREHOUSE_OPTIONS,
  SP_FILTER_KEYS,
  SP_SORT_ONLY_KEYS,
  SP_INIT_FS,
  buildSparePartFilterOptions,
  resolveSPColumns,
  getColumnWidthStyle,
  getSparePartName,
  getSparePartStatus,
  EMPTY,
  omitKeys,
  getMissingSparePartColumn,
} from './sparePartHelpers.jsx'

export default function SpareParts({ defaultTab = 'parts' }) {
  const { t } = useT()
  const navigate = useNavigate()
  const { canAdd, canEdit, canDelete } = usePagePerms('spareparts')
  const { canAdd: canAddPurchasing } = usePagePerms('purchasing')
  const { user } = useAuth()
  const toast = useToast()
  const canAccessPurchasing = typeof canAccess === 'function' ? canAccess(user, 'purchasing') : true
  const canCreatePurchaseOrder = Boolean(canAccessPurchasing && canAddPurchasing)

  const resolveValidTab = (targetTab) => {
    const hasPerm = (p) => (typeof canAccess === 'function' ? canAccess(user, p) : true)
    const canParts = hasPerm('spareparts')
    const canPO = hasPerm('purchasing')
    const canStock = hasPerm('stock')

    if (targetTab === 'parts' && canParts) return 'parts'
    if (targetTab === 'purchasing' && canPO) return 'purchasing'
    if (targetTab === 'stock' && canStock) return 'stock'

    if (canParts) return 'parts'
    if (canPO) return 'purchasing'
    if (canStock) return 'stock'
    return 'parts'
  }

  const [activeTab, setActiveTab] = useState(() => resolveValidTab(defaultTab))
  const [purchasingState, setPurchasingState] = useState(null)

  const prevDefaultTabRef = useRef(defaultTab)
  useEffect(() => {
    if (defaultTab !== prevDefaultTabRef.current) {
      prevDefaultTabRef.current = defaultTab
      setActiveTab(resolveValidTab(defaultTab))
    }
  }, [defaultTab])

  const { data, loading, load, save, remove } = useEntity(SparePartAPI)

  const {
    categories: allCategories,
    defaultCategories,
    categoryCounts,
    loading: categoryLoading,
    loadError: categoryLoadError,
    addCategory,
    addCategoryWhenReady,
    editCategory,
    deleteCategory,
    resetToDefaults,
    isDefaultCategory,
  } = useSparePartCategories(data)

  // Idle background pre-warming for Visual Product Search vectors
  useEffect(() => {
    if (data && data.length > 0 && typeof window !== 'undefined') {
      const timer = setTimeout(() => {
        if ('requestIdleCallback' in window) {
          window.requestIdleCallback(() => {
            prewarmSparePartEmbeddings(data, { concurrency: 4 }).catch(() => {})
          }, { timeout: 4000 })
        } else {
          prewarmSparePartEmbeddings(data, { concurrency: 4 }).catch(() => {})
        }
      }, 1500)
      return () => clearTimeout(timer)
    }
  }, [data])

  const [search, setSearch] = useState('')
  const [modal, setModal] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState(null)
  const [uploadingImage, setUploadingImage] = useState(false)
  const uploadGenRef = useRef(0)
  const stockQtyAtOpenRef = useRef(null)
  const submitTxnIdRef = useRef(null)
  useEffect(() => { submitTxnIdRef.current = null }, [modal])
  useEffect(() => {
    uploadGenRef.current += 1
    setUploadingImage(false)
  }, [modal, form?.id, form?._id])
  const [filterSort, setFilterSort] = useState(SP_INIT_FS)
  const [isFilterOpen, setIsFilterOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('spareparts_filter_open')
      return saved !== null ? JSON.parse(saved) : true
    } catch {
      return true
    }
  })

  const toggleFilter = useCallback(() => {
    setIsFilterOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem('spareparts_filter_open', JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }, [])
  const [detailRec, setDetailRec] = useState(null)
  const [issueModalPart, setIssueModalPart] = useState(null)
  const [returnModalPart, setReturnModalPart] = useState(null)
  const [stockCheckPart, setStockCheckPart] = useState(null)
  const [quickPurchaseModal, setQuickPurchaseModal] = useState({ open: false, part: null })
  const [monthEndAuditOpen, setMonthEndAuditOpen] = useState(false)
  const [pdfItem, setPdfItem] = useState(null)
  const [visualSearchOpen, setVisualSearchOpen] = useState(false)
  const [reportModalOpen, setReportModalOpen] = useState(false)
  const [previewImageModal, setPreviewImageModal] = useState(null)
  const [categoryModalOpen, setCategoryModalOpen] = useState(false)
  const [newCategoryInput, setNewCategoryInput] = useState('')
  const [editingCategory, setEditingCategory] = useState(null)
  const [editingCategoryValue, setEditingCategoryValue] = useState('')
  const [categoryActionLoading, setCategoryActionLoading] = useState(false)

  const handleAddCategory = async (e) => {
    e?.preventDefault?.()
    if (!canEdit) {
      toast.error('ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์เพิ่มหมวดหมู่อะไหล่')
      return
    }
    const trimmed = String(newCategoryInput || '').trim()
    if (!trimmed) {
      toast.warning('กรุณากรอกชื่อหมวดหมู่', 'ชื่อหมวดหมู่ต้องไม่เป็นค่าว่าง')
      return
    }
    setCategoryActionLoading(true)
    try {
      const res = await addCategory(trimmed)
      if (res.success) {
        if (res.existed) {
          toast.info('หมวดหมู่นี้มีอยู่ในระบบแล้ว', `หมวดหมู่ "${res.name}" พร้อมใช้งาน`)
        } else {
          toast.success('เพิ่มหมวดหมู่สำเร็จ', `เพิ่มหมวดหมู่ "${res.name}" เรียบร้อยแล้ว`)
        }
        setNewCategoryInput('')
      } else {
        toast.error('ไม่สามารถเพิ่มหมวดหมู่ได้', res.error || '')
      }
    } catch (err) {
      toast.error('เกิดข้อผิดพลาด', err.message)
    } finally {
      setCategoryActionLoading(false)
    }
  }

  const startEditCategory = (cat) => {
    setEditingCategory(cat)
    setEditingCategoryValue(cat)
  }

  const cancelEditCategory = () => {
    setEditingCategory(null)
    setEditingCategoryValue('')
  }

  const handleSaveEditCategory = async (oldName) => {
    if (!canEdit) {
      toast.error('ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขหมวดหมู่อะไหล่')
      return
    }
    const trimmed = String(editingCategoryValue || '').trim()
    if (!trimmed) {
      toast.warning('กรุณากรอกชื่อหมวดหมู่', 'ชื่อหมวดหมู่ต้องไม่เป็นค่าว่าง')
      return
    }
    if (trimmed.toLowerCase() === oldName.trim().toLowerCase()) {
      setEditingCategory(null)
      return
    }

    setCategoryActionLoading(true)
    try {
      const matchingParts = data.filter(
        (p) => (p?.Category || '').trim().toLowerCase() === oldName.trim().toLowerCase()
      )

      let shouldUpdateParts = false
      if (matchingParts.length > 0) {
        shouldUpdateParts = confirm(
          `พบอะไหล่จำนวน ${matchingParts.length} รายการที่กำลังใช้หมวดหมู่ "${oldName}"\nต้องการเปลี่ยนหมวดหมู่ของอะไหล่ทั้งหมดให้เป็น "${trimmed}" ด้วยหรือไม่?`
        )
      }

      const res = await editCategory(oldName, trimmed)
      if (res.success) {
        if (shouldUpdateParts) {
          let updatedCount = 0
          for (const part of matchingParts) {
            try {
              await SparePartAPI.update(part.id || part._id, { Category: trimmed })
              updatedCount++
            } catch (err) {
              console.warn('Failed to update part category:', part, err)
            }
          }
          await load()
          toast.success(
            'แก้ไขหมวดหมู่สำเร็จ',
            `เปลี่ยนเป็น "${trimmed}" และอัปเดตอะไหล่ ${updatedCount} รายการเรียบร้อยแล้ว`
          )
        } else {
          toast.success('แก้ไขหมวดหมู่สำเร็จ', `เปลี่ยนหมวดหมู่เป็น "${trimmed}" เรียบร้อยแล้ว`)
        }

        if (form.Category?.trim().toLowerCase() === oldName.trim().toLowerCase()) {
          setForm((prev) => ({ ...prev, Category: trimmed }))
        }

        setEditingCategory(null)
        setEditingCategoryValue('')
      } else {
        toast.error('ไม่สามารถแก้ไขหมวดหมู่ได้', res.error || '')
      }
    } catch (err) {
      toast.error('เกิดข้อผิดพลาด', err.message)
    } finally {
      setCategoryActionLoading(false)
    }
  }

  const handleDeleteCategory = async (categoryName) => {
    if (!canEdit) return
    const count = categoryCounts[categoryName] || 0
    if (count > 0) {
      if (!confirm(`มีอะไหล่จำนวน ${count} รายการที่กำลังใช้งานหมวดหมู่ "${categoryName}" อยู่\nต้องการลบหมวดหมู่นี้ออกจากตัวเลือกดรอปดาวน์ใช่หรือไม่? (ข้อมูลอะไหล่เดิมจะไม่ถูกลบ)`)) {
        return
      }
    } else {
      if (!confirm(`ต้องการลบหมวดหมู่ "${categoryName}" ออกจากตัวเลือกดรอปดาวน์ใช่หรือไม่?`)) {
        return
      }
    }

    setCategoryActionLoading(true)
    try {
      const res = await deleteCategory(categoryName)
      if (res.success) {
        toast.success('ลบหมวดหมู่สำเร็จ', `ลบหมวดหมู่ "${categoryName}" เรียบร้อยแล้ว`)
        if (form.Category?.trim().toLowerCase() === categoryName.trim().toLowerCase()) {
          setForm((prev) => ({ ...prev, Category: 'อะไหล่' }))
        }
      } else {
        toast.error('ไม่สามารถลบหมวดหมู่ได้', res.error || '')
      }
    } catch (err) {
      toast.error('เกิดข้อผิดพลาด', err.message)
    } finally {
      setCategoryActionLoading(false)
    }
  }

  const handleResetDefaults = async () => {
    if (!canEdit) return
    if (!confirm('ต้องการรีเซ็ตหมวดหมู่อะไหล่กลับเป็นค่าเริ่มต้น (อะไหล่, เครื่องมือช่าง) ใช่หรือไม่?')) {
      return
    }
    setCategoryActionLoading(true)
    try {
      await resetToDefaults()
      toast.success('รีเซ็ตสำเร็จ', 'คืนค่าหมวดหมู่เริ่มต้นเรียบร้อยแล้ว')
    } catch (err) {
      toast.error('เกิดข้อผิดพลาด', err.message)
    } finally {
      setCategoryActionLoading(false)
    }
  }

  // Route to full Purchasing tab (only when user explicitly chooses full tab)
  const openInFullPurchasingTab = (part) => {
    if (!canAccessPurchasing) {
      toast.warning('ไม่มีสิทธิ์', 'คุณไม่มีสิทธิ์เข้าถึงเมนูจัดซื้อ')
      return
    }
    if (!part) {
      setActiveTab('purchasing')
      return
    }
    if (!canAddPurchasing) {
      toast.warning('ไม่มีสิทธิ์', 'คุณไม่มีสิทธิ์สร้างใบสั่งซื้อใหม่')
      return
    }
    const currentStock = Number(part.Stock_Qty || 0)
    const minStock = Number(part.Min_Qty || 0)
    const deficit = Math.max(1, (minStock * 2) - currentStock)
    setPurchasingState({
      autoOpen: true,
      partCode: part.Part_Code || '',
      partName: getSparePartName(part),
      qty: deficit,
      price: Number(part.Unit_Price || 0),
      supplier: part.Supplier || '',
      category: part.Category || 'อะไหล่',
      locationStore: part.Location_Store || '',
    })
    setActiveTab('purchasing')
  }

  // 1-Click Purchase Request directly on the main SpareParts screen
  const handle1ClickPR = (part) => {
    if (!canCreatePurchaseOrder) {
      toast.warning('ไม่มีสิทธิ์', 'คุณไม่มีสิทธิ์สร้างใบสั่งซื้อ')
      return
    }
    setQuickPurchaseModal({ open: true, part: part || null })
  }

  // Summary statistics
  const stats = useMemo(() => {
    const total = data.length
    const inStock = data.filter((p) => getSparePartStatus(p) === 'IN_STOCK').length
    const lowStock = data.filter((p) => getSparePartStatus(p) === 'LOW_STOCK').length
    const totalValue = data.reduce((acc, p) => acc + (Number(p.Stock_Qty) || 0) * (Number(p.Unit_Price) || 0), 0)
    return { total, inStock, lowStock, totalValue }
  }, [data])

  const baseRows = useMemo(() => {
    return data.filter((p) =>
      [p.Part_Code, p.Part_Name_EN, p.Part_Name_TH, p.Category, p.Supplier, p.Location_Store, stripSparePartImageMeta(p.Remark)].some((v) =>
        String(v || '').toLowerCase().includes(search.toLowerCase())
      )
    )
  }, [data, search])

  const wbCols = useWebBuilderMenu('/spareparts')
  const cols = resolveSPColumns(wbCols, t)
  const statusOpts = useFieldOptions('/spareparts', 'Status', PART_STATUS)

  const locationFilterOptions = useMemo(
    () => buildSparePartFilterOptions(data, 'Location_Store', WAREHOUSE_OPTIONS, { emptyFallback: 'คลังหลัก' }),
    [data]
  )
  const categoryFilterOptions = useMemo(
    () => buildSparePartFilterOptions(data, 'Category', allCategories, { emptyFallback: 'ไม่ระบุหมวด' }),
    [data, allCategories]
  )
  const statusFilterOptions = useMemo(
    () => buildSparePartFilterOptions(data, 'Status', statusOpts || PART_STATUS),
    [data, statusOpts]
  )

  const FS_COLS = useMemo(() => buildFilterSortColumns(cols, {
    include: SP_FILTER_KEYS,
    sortOnly: SP_SORT_ONLY_KEYS,
    selectOptions: {
      Location_Store: locationFilterOptions,
      Status: statusFilterOptions,
      Category: categoryFilterOptions,
    },
    valueGetters: {
      Part_Name_EN: getSparePartName,
      ImageUrl: getSparePartImageUrl,
      ImagePreview: getSparePartImageUrl,
      Remark: (row) => stripSparePartImageMeta(row.Remark),
      Status: getSparePartStatus,
      Location_Store: (row) => String(row.Location_Store || '').trim() || 'คลังหลัก',
      Category: (row) => String(row.Category || '').trim() || 'ไม่ระบุหมวด',
    },
  }), [categoryFilterOptions, cols, locationFilterOptions, statusFilterOptions])

  const displayRows = useMemo(() => applyFilterSort(baseRows, FS_COLS, filterSort), [baseRows, FS_COLS, filterSort])

  const reportFilterContext = useMemo(() => {
    const parts = []
    if (search?.trim()) parts.push(`ค้นหา: "${search.trim()}"`)
    if (filterSort?.filters) {
      Object.entries(filterSort.filters).forEach(([key, val]) => {
        if (val) {
          const col = FS_COLS.find((c) => c.key === key)
          const label = col?.label || key
          const valStr = Array.isArray(val) ? val.join(', ') : String(val)
          parts.push(`${label}: ${valStr}`)
        }
      })
    }
    return parts.length ? parts.join(' | ') : ''
  }, [search, filterSort, FS_COLS])

  // Stats & options for SparePartsFilterCards
  const statusStats = useMemo(() => {
    let inStock = 0
    let lowStock = 0
    let outOfStock = 0
    data.forEach((p) => {
      const st = getSparePartStatus(p)
      if (st === 'IN_STOCK') inStock++
      else if (st === 'LOW_STOCK') lowStock++
      else if (st === 'OUT_OF_STOCK') outOfStock++
    })
    return [
      { key: 'IN_STOCK', label: 'มีของ', count: inStock },
      { key: 'LOW_STOCK', label: 'สต็อกต่ำ', count: lowStock },
      { key: 'OUT_OF_STOCK', label: 'หมดสต็อก', count: outOfStock },
    ]
  }, [data])

  const categoryStats = useMemo(() => {
    const counts = {}
    data.forEach((p) => {
      const cat = String(p.Category || '').trim() || 'ไม่ระบุหมวด'
      counts[cat] = (counts[cat] || 0) + 1
    })
    return Object.entries(counts)
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category, 'th'))
  }, [data])

  const locationStats = useMemo(() => {
    const counts = {}
    data.forEach((p) => {
      const loc = String(p.Location_Store || '').trim() || 'คลังหลัก'
      counts[loc] = (counts[loc] || 0) + 1
    })
    return Object.entries(counts)
      .map(([location, count]) => ({ location, count }))
      .sort((a, b) => b.count - a.count || a.location.localeCompare(b.location, 'th'))
  }, [data])

  const sortOptions = useMemo(() => [
    { key: 'Part_Code', label: 'รหัสอะไหล่' },
    { key: 'Part_Name_EN', label: 'ชื่ออะไหล่' },
    { key: 'Stock_Qty', label: 'สต็อกคงเหลือ' },
    { key: 'Unit_Price', label: 'ราคาต่อหน่วย' },
    { key: 'Category', label: 'หมวดหมู่' },
  ], [])

  const activeStatusFilters = useMemo(() => {
    const raw = filterSort.filters?.Status
    if (!raw) return []
    return Array.isArray(raw) ? raw.map((x) => String(x).toLowerCase()) : [String(raw).toLowerCase()]
  }, [filterSort.filters?.Status])

  const activeCategoryFilters = useMemo(() => {
    const raw = filterSort.filters?.Category
    if (!raw) return []
    return Array.isArray(raw) ? raw.map((x) => String(x).toLowerCase()) : [String(raw).toLowerCase()]
  }, [filterSort.filters?.Category])

  const activeLocationFilters = useMemo(() => {
    const raw = filterSort.filters?.Location_Store
    if (!raw) return []
    return Array.isArray(raw) ? raw.map((x) => String(x).toLowerCase()) : [String(raw).toLowerCase()]
  }, [filterSort.filters?.Location_Store])

  const toggleFilterItem = useCallback((field, value) => {
    setFilterSort((prev) => {
      const current = prev.filters?.[field]
      const list = Array.isArray(current) ? [...current] : (current ? [current] : [])
      const idx = list.findIndex((x) => String(x).toLowerCase() === String(value).toLowerCase())
      let nextList
      if (idx >= 0) {
        nextList = list.filter((_, i) => i !== idx)
      } else {
        nextList = [...list, value]
      }
      const nextFilters = { ...prev.filters }
      if (nextList.length === 0) {
        delete nextFilters[field]
      } else {
        nextFilters[field] = nextList
      }
      return { ...prev, filters: nextFilters }
    })
  }, [])

  const toggleStatusFilter = useCallback((val) => toggleFilterItem('Status', val), [toggleFilterItem])
  const toggleCategoryFilter = useCallback((val) => toggleFilterItem('Category', val), [toggleFilterItem])
  const toggleLocationFilter = useCallback((val) => toggleFilterItem('Location_Store', val), [toggleFilterItem])

  const clearCategoryFilter = useCallback((field) => {
    setFilterSort((prev) => {
      const nextFilters = { ...prev.filters }
      delete nextFilters[field]
      return { ...prev, filters: nextFilters }
    })
  }, [])

  const toggleSort = useCallback((key) => {
    setFilterSort((prev) => {
      const currentKey = prev.sort?.key
      const currentDir = prev.sort?.dir || 'asc'
      if (currentKey === key) {
        return {
          ...prev,
          sort: { key, dir: currentDir === 'asc' ? 'desc' : 'asc' },
        }
      }
      return {
        ...prev,
        sort: { key, dir: 'asc' },
      }
    })
  }, [])

  const setSortDir = useCallback((dir) => {
    setFilterSort((prev) => ({
      ...prev,
      sort: { key: prev.sort?.key || 'Part_Code', dir },
    }))
  }, [])

  const clearAllFilters = useCallback(() => {
    setSearch('')
    setFilterSort((prev) => ({
      ...prev,
      filters: {},
    }))
  }, [])

  const hasActiveFilters = useMemo(() => {
    if (search.trim()) return true
    if (!filterSort?.filters) return false
    return Object.values(filterSort.filters).some((val) => {
      if (Array.isArray(val)) return val.length > 0
      return val !== null && val !== undefined && val !== ''
    })
  }, [search, filterSort.filters])

  const openNew = () => {
    stockQtyAtOpenRef.current = null
    setForm({ ...EMPTY, Part_Code: generatePartCode(data) })
    setModal(true)
  }

  const openEdit = (p) => {
    stockQtyAtOpenRef.current = toNumber(p.Stock_Qty)
    setForm({
      ...p,
      Compatible_Machines: Array.isArray(p.Compatible_Machines)
        ? p.Compatible_Machines.join(',') : p.Compatible_Machines || '',
      Status: getSparePartStatus(p),
      ImageUrl: getSparePartImageUrl(p),
      ImageFingerprint: getSparePartImageFingerprint(p),
      ImageEmbedding: getSparePartImageEmbedding(p),
      // Hidden ImageUrl:/fingerprint/embedding lines live in Remark for
      // storage — keep them out of the notes input (save re-appends them).
      Remark: stripSparePartImageMeta(p.Remark),
    })
    setModal(true)
    setDetailRec(null)
  }

  const otherWarehousesForForm = useMemo(() => {
    return getOtherWarehousesForPart(data, form.Part_Code, form.Location_Store, form.id || form._id)
  }, [data, form.Part_Code, form.Location_Store, form.id, form._id])

  const basePartForForm = useMemo(() => {
    return findBasePartInfo(data, form.Part_Code)
  }, [data, form.Part_Code])

  const handleCopyBasePartInfo = () => {
    if (!basePartForForm) return
    setForm((prev) => ({
      ...prev,
      Part_Name_EN: basePartForForm.Part_Name_EN || basePartForForm.Part_Name_TH || prev.Part_Name_EN,
      Category: basePartForForm.Category || prev.Category,
      Unit: basePartForForm.Unit || prev.Unit,
      Unit_Price: basePartForForm.Unit_Price !== undefined ? basePartForForm.Unit_Price : prev.Unit_Price,
      Supplier: basePartForForm.Supplier || prev.Supplier,
      Compatible_Machines: Array.isArray(basePartForForm.Compatible_Machines)
        ? basePartForForm.Compatible_Machines.join(',')
        : basePartForForm.Compatible_Machines || prev.Compatible_Machines,
      ImageUrl: getSparePartImageUrl(basePartForForm) || prev.ImageUrl,
      ImageFingerprint: getSparePartImageFingerprint(basePartForForm) || prev.ImageFingerprint,
      ImageEmbedding: parseEmbedding(getSparePartImageEmbedding(basePartForForm)).length
        ? getSparePartImageEmbedding(basePartForForm)
        : prev.ImageEmbedding,
      Remark: stripSparePartImageMeta(prev.Remark),
    }))
    toast.success(
      'คัดลอกรายละเอียดอะไหล่สำเร็จ',
      `คัดลอกข้อมูลจากรหัส ${form.Part_Code} เรียบร้อยแล้ว`
    )
  }

  const onPickImageFile = async (file) => {
    if (!file) return
    const activeGen = uploadGenRef.current
    const targetPartCode = form.Part_Code
    setUploadingImage(true)
    try {
      // 1. Calculate 128-D vector locally immediately (< 15ms)
      let localVector = null
      try {
        localVector = await computeImageEmbedding(file)
      } catch (embErr) {
        console.warn('Local image embedding computation warning:', embErr)
      }

      // 2. Upload media to cloud
      const { imageUrl } = await uploadMedia(file, { folderName: SPARE_PART_IMAGE_FOLDER })
      if (uploadGenRef.current !== activeGen) return

      // 3. Pre-cache vector locally in memory & localStorage
      if (localVector && targetPartCode) {
        setCachedVector(targetPartCode, imageUrl, localVector)
        savePersistedVectorCache()
      }

      setForm((prev) => ({
        ...prev,
        ImageUrl: imageUrl,
        ImageEmbedding: localVector || prev.ImageEmbedding,
        // Keep the notes input free of hidden meta lines — the URL lives in
        // the ImageUrl field and save re-appends storage meta automatically.
        Remark: stripSparePartImageMeta(prev.Remark),
      }))
      toast.success('อัปโหลดรูปสำเร็จ', `บันทึกไว้ในโฟลเดอร์ ${SPARE_PART_IMAGE_FOLDER}`)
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

  const saveWithColumnFallback = async (payload) => {
    let nextPayload = { ...payload }
    const removedColumns = []

    while (true) {
      try {
        const savedRecord = await save(nextPayload)
        return { removedColumns, savedRecord }
      } catch (error) {
        const missingColumn = getMissingSparePartColumn(error)
        if (missingColumn === 'ImageUrl' || missingColumn === 'ImageEmbedding') {
          removedColumns.push(missingColumn)
          nextPayload = {
            ...omitKeys(nextPayload, [missingColumn]),
            Remark: preserveRemarkWithSparePartImageMeta(nextPayload.Remark, nextPayload),
          }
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

  const submit = async () => {
    if (saving || uploadingImage) return
    if (!form.Part_Code || !form.Part_Name_EN) {
      toast.warning('กรุณากรอกข้อมูล', t('sp_req'))
      return
    }
    const stockInput = form.Stock_Qty
    const stockInputBlank =
      stockInput === null || stockInput === undefined || String(stockInput).trim() === ''
    if (stockInputBlank || !Number.isFinite(Number(stockInput)) || toNumber(stockInput) < 0) {
      toast.warning('ค่าตัวเลขไม่ถูกต้อง', 'กรุณาระบุจำนวนคงเหลือเป็นตัวเลข (หากไม่มีให้กรอก 0)')
      return
    }
    if (toNumber(form.Min_Qty) < 0 || toNumber(form.Unit_Price) < 0) {
      toast.warning('ค่าตัวเลขไม่ถูกต้อง', 'จุดสั่งซื้อขั้นต่ำ และราคาต่อหน่วยต้องไม่ติดลบ')
      return
    }

    // Check if the exact same Part_Code already exists in the same warehouse/location
    const duplicate = findDuplicatePartInWarehouse(
      data,
      form.Part_Code,
      form.Location_Store,
      form.id || form._id
    )
    if (duplicate) {
      toast.warning(
        'รหัสอะไหล่ซ้ำในคลังเดียวกัน',
        `รหัส ${form.Part_Code} มีอยู่ในคลัง "${form.Location_Store || 'ไม่ระบุคลัง'}" แล้ว หากต้องการแยกคลังสินค้า กรุณาเลือกคลังสินค้าอื่น`
      )
      return
    }

    setSaving(true)
    const editId = form._id || form.id
    const isEdit = Boolean(editId)
    try {
      let existingBeforeSave = isEdit
        ? (data.find((p) => (p._id || p.id) === editId) || null)
        : null
      if (isEdit && typeof SparePartAPI?.get === 'function') {
        const snapshot = existingBeforeSave || { id: editId, _id: editId, Part_Code: form.Part_Code }
        const livePart = await resolveLatestPartRecord(snapshot, SparePartAPI)
        if (!livePart) {
          toast.warning('ไม่พบข้อมูลอะไหล่', 'รายการนี้อาจถูกลบไปแล้ว')
          setModal(false)
          await load().catch(() => {})
          return
        }
        existingBeforeSave = livePart
      }

      // A metadata-only edit must not rewind stock changed by another user.
      // Only a stock value the user actually changed in this modal becomes an
      // ADJUST; otherwise keep the live Stock_Qty/Status and log no delta.
      const openedStockQty = stockQtyAtOpenRef.current
      const stockWasEdited =
        !isEdit || openedStockQty === null || openedStockQty === undefined
          ? true
          : toNumber(form.Stock_Qty) !== toNumber(openedStockQty)
      const effectiveStockQty = isEdit && !stockWasEdited
        ? toNumber(existingBeforeSave?.Stock_Qty)
        : toNumber(form.Stock_Qty)
      const nextStatus = getPartStockStatus(effectiveStockQty, form.Min_Qty)
      const payload = buildSparePartImagePayload({
        ...form,
        Stock_Qty: effectiveStockQty,
        Min_Qty: toNumber(form.Min_Qty),
        Unit_Price: toNumber(form.Unit_Price),
        Status: nextStatus,
        Compatible_Machines: form.Compatible_Machines
          ? String(form.Compatible_Machines).split(',').map((s) => s.trim()).filter(Boolean) : [],
      })
      const afterQty = toNumber(payload.Stock_Qty)
      const beforeQty = existingBeforeSave ? toNumber(existingBeforeSave.Stock_Qty) : 0
      const stockDelta = isEdit ? afterQty - beforeQty : afterQty
      const canAtomicStock = stockDelta !== 0 && typeof SparePartAPI.updateStockCas === 'function'
      const dateObj = new Date()
      const requestTxnId = submitTxnIdRef.current || generateStockTxnId(dateObj)
      if (canAtomicStock) submitTxnIdRef.current = requestTxnId
      const txnFields = {
        TXN_ID: requestTxnId,
        TXN_Type: isEdit ? 'ADJUST' : 'RECEIVE',
        Reference: isEdit ? 'ปรับยอดในทะเบียนอะไหล่' : 'ยอดสต็อกเริ่มต้น',
        Reference_Type: 'MANUAL',
        Note: isEdit
          ? `ปรับปรุงยอดสต๊อกจากหน้าทะเบียนอะไหล่ (${beforeQty} -> ${afterQty})`
          : 'บันทึกรับเข้าสต็อกเริ่มต้นจากการเพิ่มอะไหล่ใหม่',
        Performed_By: user?.name || user?.username || 'ผู้ดูแลระบบ',
        created_at: dateObj.toISOString(),
      }
      const normalizeCompatibleMachines = (val) => (
        Array.isArray(val)
          ? val.map((s) => String(s).trim()).filter(Boolean).join(', ')
          : String(val || '').split(',').map((s) => s.trim()).filter(Boolean).join(', ')
      )
      const changedFields = {}
      for (const key of ['Part_Code', 'Part_Name_TH', 'Part_Name_EN', 'Category', 'Unit', 'Unit_Price', 'Location_Store', 'Min_Qty', 'Supplier', 'Remark', 'Compatible_Machines', 'ImageUrl']) {
        if (key === 'Compatible_Machines') {
          const nextMachines = normalizeCompatibleMachines(payload[key])
          const prevMachines = normalizeCompatibleMachines(existingBeforeSave?.[key])
          if (nextMachines !== prevMachines) changedFields[key] = nextMachines
          continue
        }
        if (payload[key] !== existingBeforeSave?.[key]) changedFields[key] = payload[key]
      }

      let savedPart = payload
      let removedColumns = []
      let atomicStockApplied = false
      if (isEdit && existingBeforeSave && canAtomicStock) {
        const cas = await SparePartAPI.updateStockCas({
          id: editId,
          part: existingBeforeSave,
          expectedStock: beforeQty,
          nextStock: afterQty,
          status: nextStatus,
          fields: changedFields,
          txn: txnFields,
        })
        savedPart = cas.data || payload
        atomicStockApplied = true
        if (cas.replayed) {
          const liveQty = toNumber(cas.data?.Stock_Qty)
          if (Number.isFinite(liveQty)) payload.Stock_Qty = liveQty
        }
      } else if (!isEdit && canAtomicStock) {
        let createdAtomically = false
        if (typeof SparePartAPI.createStockPartWithOpening === 'function') {
          try {
            // Create the part and its opening ledger row in one D1 batch. There
            // is no separate create-at-zero step that a crash can leave behind.
            const created = await SparePartAPI.createStockPartWithOpening({
              part: payload,
              nextStock: afterQty,
              status: nextStatus,
              txn: txnFields,
            })
            savedPart = created.data
            atomicStockApplied = true
            createdAtomically = true
          } catch (err) {
            // Supabase (development fallback) has no atomic batch endpoint.
            if (err?.code !== 'ATOMIC_UNSUPPORTED') throw err
          }
        }
        if (!createdAtomically) {
          // Fallback for a deployment without the atomic create endpoint.
          const zeroStatus = getPartStockStatus(0, payload.Min_Qty)
          const created = await SparePartAPI.create({ ...payload, Stock_Qty: 0, Status: zeroStatus })
          const createdId = created?.id || created?._id
          if (!createdId) throw new Error('สร้างอะไหล่ใหม่ไม่สำเร็จ')
          let cas
          try {
            cas = await SparePartAPI.updateStockCas({
              id: createdId,
              part: { ...created, ...payload, id: createdId, Stock_Qty: 0, Status: zeroStatus },
              expectedStock: 0,
              nextStock: afterQty,
              status: nextStatus,
              fields: {},
              txn: txnFields,
            })
          } catch (casErr) {
            if (casErr?.status >= 400 && casErr.status < 500 && casErr.status !== 409) {
              try { await SparePartAPI.delete(createdId) } catch {}
            }
            throw casErr
          }
          savedPart = cas.data || { ...created, ...payload, id: createdId }
          atomicStockApplied = true
        }
      } else {
        const useVersionedSave = isEdit && existingBeforeSave?.updated_at && typeof SparePartAPI?.updateCas === 'function'
        const saveOutcome = useVersionedSave
          ? { removedColumns: [], savedRecord: await SparePartAPI.updateCas(editId, payload, { expectedUpdatedAt: existingBeforeSave.updated_at }) }
          : await saveWithColumnFallback(payload)
        savedPart = saveOutcome?.savedRecord || payload
        removedColumns = saveOutcome?.removedColumns || []
      }

      if (!atomicStockApplied && ((!isEdit && afterQty > 0) || (isEdit && existingBeforeSave && stockDelta !== 0))) {
        try {
          await StockTxnAPI.create(
            buildStockTxnRecord({
              txnType: isEdit ? 'ADJUST' : 'RECEIVE',
              part: savedPart,
              partId: form.id || form._id || savedPart?.id || savedPart?._id || null,
              partCode: payload.Part_Code,
              partName: payload.Part_Name_EN || payload.Part_Name_TH || '',
              qtyBefore: beforeQty,
              qtyChange: isEdit ? stockDelta : afterQty,
              qtyAfter: afterQty,
              reference: isEdit ? 'ปรับยอดในทะเบียนอะไหล่' : 'ยอดสต็อกเริ่มต้น',
              referenceType: 'MANUAL',
              performedBy: user?.name || user?.username || 'ผู้ดูแลระบบ',
              note: isEdit
                ? `ปรับปรุงยอดสต๊อกจากหน้าทะเบียนอะไหล่ (${beforeQty} -> ${afterQty})`
                : 'บันทึกรับเข้าสต็อกเริ่มต้นจากการเพิ่มอะไหล่ใหม่',
              imageUrl: payload.ImageUrl || getSparePartImageUrl(form) || '',
              date: dateObj,
            })
          )
        } catch (txnErr) {
          let rollbackOk = true
          try {
            const rollback = await rollbackSparePartMutation({
              sparePartApi: SparePartAPI,
              stockTxnApi: StockTxnAPI,
              previousPart: isEdit ? existingBeforeSave : null,
              appliedQty: afterQty,
              createdPartId: !isEdit ? (savedPart?.id || savedPart?._id || null) : null,
            })
            rollbackOk = rollback?.ok !== false
          } catch {
            rollbackOk = false
          }
          await load().catch(() => {})
          const message = rollbackOk
            ? `บันทึกประวัติสต็อกไม่สำเร็จ (คืนยอดเดิมแล้ว): ${txnErr?.message || txnErr}`
            : `บันทึกประวัติสต็อกไม่สำเร็จ และคืนยอดอัตโนมัติไม่สำเร็จ กรุณาตรวจสอบยอดคงเหลือของอะไหล่: ${txnErr?.message || txnErr}`
          throw new Error(message, { cause: txnErr })
        }
      }

      // Ensure local vector cache is updated for this spare part
      const finalVector = parseEmbedding(payload.ImageEmbedding || form.ImageEmbedding)
      if (Array.isArray(finalVector) && finalVector.length === 128 && form.Part_Code) {
        setCachedVector(form.Part_Code, form.ImageUrl || getSparePartImageUrl(form), finalVector)
        savePersistedVectorCache()
      }

      if (form.Category) {
        const saveCategory = typeof addCategoryWhenReady === 'function' ? addCategoryWhenReady : addCategory
        try {
          const catRes = await saveCategory(form.Category)
          if (catRes && catRes.success === false) {
            toast.warning(
              'บันทึกอะไหล่แล้ว แต่บันทึกหมวดหมู่ไม่สำเร็จ',
              catRes.error || `ไม่สามารถบันทึกหมวดหมู่ "${form.Category}" ได้`
            )
          }
        } catch (catErr) {
          toast.warning(
            'บันทึกอะไหล่แล้ว แต่บันทึกหมวดหมู่ไม่สำเร็จ',
            catErr?.message || String(catErr || '')
          )
        }
      }
      if (removedColumns.length > 0) {
        toast.warning(
          isEdit ? 'แก้ไขสำเร็จ (บางคอลัมน์บันทึกลงหมายเหตุ)' : 'เพิ่มสำเร็จ (บางคอลัมน์บันทึกลงหมายเหตุ)',
          `คอลัมน์ที่ฐานข้อมูลยังไม่มี: ${removedColumns.join(', ')}`
        )
      } else {
        toast.success(
          isEdit ? t('sp_edit_success') : t('sp_add_success'),
          `${form.Part_Code} - ${getSparePartName(form)} (${form.Location_Store || 'ไม่ระบุคลัง'})`
        )
      }
      submitTxnIdRef.current = null
      setModal(false)
    } catch (e) {
      const live = await loadConflictLiveRow({ api: SparePartAPI, id: form._id || form.id, error: e })
      if (live) {
        const version = conflictVersionOf(live)
        setForm((prev) => ({ ...prev, updated_at: version, Updated_At: version }))
        toast.warning('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น', 'โหลดเวอร์ชันล่าสุดแล้ว กรุณาตรวจสอบและกดบันทึกอีกครั้ง')
        return
      }
      if (String(e?.message || '').includes('spareparts_Part_Code_key')) {
        toast.error(
          'รหัสอะไหล่ซ้ำในฐานข้อมูล',
          'ฐานข้อมูล Supabase ยังมี constraint ห้ามรหัสซ้ำ กรุณารันคำสั่ง SQL ใน Supabase SQL Editor เพื่อปลดล็อคให้รหัสเดียวกันอยู่คนละคลังได้'
        )
      } else {
        toast.error('เกิดข้อผิดพลาด', e?.message || String(e || ''))
      }
    } finally {
      setSaving(false)
    }
  }

  const del = async (id) => {
    if (deletingId || !canDelete) return false
    setDeletingId(id)
    try {
      let livePart = data.find((p) => p && (p.id === id || p._id === id)) || null
      if (typeof SparePartAPI?.get === 'function') {
        try {
          const fetched = await SparePartAPI.get(id)
          if (fetched) {
            livePart = fetched
          } else if (livePart) {
            toast.warning('ไม่พบข้อมูลอะไหล่', 'รายการนี้อาจถูกลบไปแล้ว')
            await load().catch(() => {})
            return false
          }
        } catch (getErr) {
          if (isMissingRowErrorStrict(getErr)) {
            toast.warning('ไม่พบข้อมูลอะไหล่', 'รายการนี้อาจถูกลบไปแล้ว')
            await load().catch(() => {})
            return false
          }
          console.warn('[SpareParts] Live part read before delete failed:', getErr)
        }
      }
      if (livePart && toNumber(livePart.Stock_Qty) > 0) {
        toast.warning(
          'ไม่สามารถลบอะไหล่ได้',
          'อะไหล่นี้ยังมีสต็อกคงเหลือ กรุณาปรับยอดสต็อกให้เป็น 0 ก่อนลบ'
        )
        return false
      }
      if (typeof StockTxnAPI?.list === 'function') {
        let linkedTxns = []
        try {
          const rows = await StockTxnAPI.list()
          const identityIds = new Set(
            [id, livePart?.id, livePart?._id].filter(Boolean).map(String)
          )
          linkedTxns = (Array.isArray(rows) ? rows : []).filter((tx) => {
            if (!tx || tx.Part_ID === undefined || tx.Part_ID === null) return false
            return identityIds.has(String(tx.Part_ID))
          })
        } catch (txnErr) {
          console.warn('[SpareParts] Stock history read before delete failed:', txnErr)
          toast.error('ลบไม่สำเร็จ', 'ไม่สามารถตรวจสอบประวัติการเคลื่อนไหวสต็อกได้ กรุณาลองใหม่อีกครั้ง')
          return false
        }
        if (linkedTxns.length > 0) {
          toast.warning(
            'ไม่สามารถลบอะไหล่ได้',
            `อะไหล่นี้มีประวัติการเคลื่อนไหวสต็อก ${linkedTxns.length} รายการ ไม่สามารถลบเพื่อป้องกันข้อมูลกำพร้าได้`
          )
          return false
        }
      }
      if (!confirm(t('sp_del_confirm'))) return false
      await remove(id)
      toast.success('ลบข้อมูลสำเร็จ')
      return true
    } catch (e) {
      toast.error('เกิดข้อผิดพลาด', e?.message || String(e || ''))
      return false
    } finally {
      setDeletingId(null)
    }
  }

  const renderCellContent = (row, col) => {
    const val = resolveSpareCellValue(row, col, { getSparePartImageUrl, getSparePartName, getSparePartStatus })

    if (val === null || val === undefined || val === '') {
      return <span className="text-slate-300 dark:text-slate-700 font-mono text-center block">—</span>
    }

    if (col.field === 'Part_Code') {
      return renderSpareCodeCell(val, data)
    }

    if (col.field === 'Category') {
      const isTool = String(val).includes('เครื่องมือ')
      return (
        <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
          isTool
            ? 'bg-purple-500/10 text-purple-700 dark:text-purple-300 border border-purple-500/20'
            : 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20'
        }`}>
          {String(val)}
        </span>
      )
    }

    if (col.field === 'Part_Name_EN') {
      return <span className="font-bold text-slate-800 dark:text-slate-100">{String(val)}</span>
    }

    if (col.field === 'Status') {
      return renderSpareStatusCell(val)
    }

    if (col.field === 'Stock_Qty') {
      const isLow = Number(val) <= (Number(row.Min_Qty) || 0)
      return (
        <span className={`font-mono font-black text-xs ${isLow ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
          {Number(val).toLocaleString()}
        </span>
      )
    }

    if (col.field === 'Min_Qty') {
      return <span className="font-mono text-slate-500 text-xs">{Number(val).toLocaleString()}</span>
    }

    if (col.field === 'Unit_Price') {
      return <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 text-xs">฿{Number(val).toLocaleString()}</span>
    }

    if (col.field === 'Location_Store') {
      return renderSpareLocationCell(val)
    }

    if (col.field === 'ImageUrl') {
      return renderSpareImageUrlCell(val, (e) => e.stopPropagation())
    }

    if (col.field === 'ImagePreview') {
      return renderSpareImagePreviewCell(val, row, { setPreviewImageModal, getSparePartName, onStop: (e) => e.stopPropagation() })
    }

    if (col.field === 'Compatible_Machines') {
      const text = Array.isArray(val) ? val.join(', ') : String(val)
      return <span className="text-slate-600 dark:text-slate-400 truncate max-w-[160px] block">{text}</span>
    }

    if (col.field === 'Remark') {
      return <span className="text-slate-500 truncate max-w-[200px] block">{stripSparePartImageMeta(val)}</span>
    }

    return <span className="text-slate-700 dark:text-slate-300 text-xs">{String(val)}</span>
  }

  return (
    <div className="space-y-4">
      {/* ── UNIFIED INVENTORY TAB STRIP ─────────────────────── */}
      <SparePartsTabNav
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        partsCount={data?.length}
        user={user}
      />

      {activeTab === 'purchasing' && canAccessPurchasing && (
        <Purchasing
          initialLocationState={purchasingState}
          onConsumeInitialState={() => setPurchasingState(null)}
          onPartsMutated={() => load({ silent: true })}
        />
      )}

      {activeTab === 'stock' && (
        <StockMovement />
      )}

      {activeTab === 'parts' && (
        <div className="space-y-4">
          {/* ── TOP UTILITY & WORKFLOW ACTION BARS (2 Compact Sliding Rows directly under sub-menu) ── */}
          <div className="space-y-1.5">
            {/* แถวที่ 1: ค้นหารูป, อัปเดต Sheet, พิมพ์รายงาน A4, จัดการหมวดหมู่ */}
            <SpareActionButtons
              onOpenVisualSearch={() => setVisualSearchOpen(true)}
              onOpenReport={() => setReportModalOpen(true)}
              onOpenCategories={() => setCategoryModalOpen(true)}
              categoriesCount={allCategories.length}
              cols={cols}
              displayRows={displayRows}
              totalCount={data.length}
              sheetValueGetters={{
                Part_Name_EN: getSparePartName,
                ImageUrl: getSparePartImageUrl,
                ImagePreview: getSparePartImageUrl,
                Remark: (row) => stripSparePartImageMeta(row.Remark),
                Status: getSparePartStatus,
              }}
            />

            {/* แถวที่ 2: เบิกอะไหล่, คืนอะไหล่, สั่งซื้อ, เช็คสต๊อก */}
            <SpareQuickActionBar
              parts={data}
              canMutate={canAdd || canEdit}
              onSelectIssuePart={setIssueModalPart}
              onSelectReturnPart={setReturnModalPart}
              onOpenQuickPurchase={canCreatePurchaseOrder ? (p) => setQuickPurchaseModal({ open: true, part: p || null }) : null}
              onOpenMonthEndAudit={() => setMonthEndAuditOpen(true)}
            />
          </div>

          {/* ── SUMMARY STATS CARDS ──────────────────────────────── */}
          <SparePartsStats stats={stats} />


          {/* ── UNIFIED COLLAPSIBLE FILTER BOX (ADR-0002 / ADR-0017) ── */}
          <div
            data-testid="spare-parts-unified-filter-box"
            className="rounded-2xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800/90 shadow-2xs overflow-hidden transition-all"
          >
            {/* Accordion Header */}
            <div className="flex items-center justify-between px-3.5 py-2.5 select-none bg-slate-50/50 dark:bg-slate-800/40">
              <button
                type="button"
                onClick={toggleFilter}
                className="flex items-center gap-2 text-left cursor-pointer group select-none flex-1 min-w-0"
                title={isFilterOpen ? 'คลิกเพื่อพับเก็บ' : 'คลิกเพื่อขยายตัวกรองและค้นหา'}
                aria-expanded={isFilterOpen}
              >
                <SlidersHorizontal size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="font-bold text-xs text-slate-800 dark:text-slate-100 truncate">
                  ค้นหา & ตัวกรอง
                </span>
                {displayRows.length < data.length ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shrink-0">
                    กำลังกรอง ({displayRows.length}/{data.length})
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono text-slate-500 bg-slate-100 dark:bg-slate-800 shrink-0">
                    {data.length} รายการ
                  </span>
                )}
              </button>

              <div className="flex items-center gap-1.5 shrink-0 pl-2">
                {(hasActiveFilters || displayRows.length < data.length) && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 flex items-center gap-1 transition-colors px-2 py-0.5 rounded-md hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                    title="ล้างตัวกรองทั้งหมด"
                    aria-label="ล้างตัวกรองทั้งหมด"
                  >
                    <X size={11} />
                    <span>ล้าง</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleFilter}
                  className="text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors p-1 cursor-pointer"
                  aria-label={isFilterOpen ? 'พับเก็บตัวกรอง' : 'ขยายตัวกรอง'}
                >
                  {isFilterOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>
              </div>
            </div>

            {/* Collapsible Content */}
            {isFilterOpen && (
              <div
                data-testid="spare-parts-filter-content"
                className="p-3.5 pt-3 border-t border-slate-200/60 dark:border-slate-800/60 space-y-3 animate-fadeIn"
              >
                {/* Search, Filter/Sort & Primary Actions */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex-1">
                    <SearchInput
                      value={search}
                      onChange={setSearch}
                      placeholder={t('sp_search')}
                      className="w-full"
                    />
                  </div>

                  <div className="flex items-center gap-2 flex-shrink-0">
                    <FilterSortPanel cols={FS_COLS} value={filterSort} onChange={setFilterSort} />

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
                        <span>{t('sp_add')}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Horizontal Slide Pill Filter Cards */}
                <SparePartsFilterCards
                  totalCount={data.length}
                  sortOptions={sortOptions}
                  activeSortKey={filterSort.sort?.key || ''}
                  activeSortDir={filterSort.sort?.dir || 'asc'}
                  onToggleSort={toggleSort}
                  onSetSortDir={setSortDir}
                  statusStats={statusStats}
                  categoryStats={categoryStats}
                  locationStats={locationStats}
                  activeStatusFilters={activeStatusFilters}
                  activeCategoryFilters={activeCategoryFilters}
                  activeLocationFilters={activeLocationFilters}
                  toggleStatusFilter={toggleStatusFilter}
                  toggleCategoryFilter={toggleCategoryFilter}
                  toggleLocationFilter={toggleLocationFilter}
                  clearCategoryFilter={clearCategoryFilter}
                />
              </div>
            )}
          </div>

      {/* ── DATA TABLE ────────────────────────────────────────── */}
      <SparePartsTable
        displayRows={displayRows}
        cols={cols}
        loading={loading}
        canEdit={canEdit}
        canDelete={canDelete}
        canMutate={canAdd || canEdit}
        setDetailRec={setDetailRec}
        handle1ClickPR={canCreatePurchaseOrder ? handle1ClickPR : null}
        onQuickIssue={setIssueModalPart}
        onQuickReturn={setReturnModalPart}
        onQuickStockCheck={setStockCheckPart}
        setPdfItem={setPdfItem}
        openEdit={openEdit}
        del={del}
        renderCellContent={renderCellContent}
        t={t}
      />

      {/* ── DETAIL DRAWER ─────────────────────────────────────── */}
      <SpareDetailDrawer
        detailRec={detailRec}
        setDetailRec={setDetailRec}
        canAdd={canAdd}
        canEdit={canEdit}
        canDelete={canDelete}
        openEdit={openEdit}
        del={del}
        setPdfItem={setPdfItem}
        getSparePartImageUrl={getSparePartImageUrl}
        setPreviewImageModal={setPreviewImageModal}
        getSparePartName={getSparePartName}
        getSparePartStatus={getSparePartStatus}
        handle1ClickPR={canCreatePurchaseOrder ? handle1ClickPR : null}
        onQuickIssue={setIssueModalPart}
        onQuickReturn={setReturnModalPart}
        onQuickStockCheck={setStockCheckPart}
        data={data}
        t={t}
      />

      {/* ── QUICK ISSUE MODAL ─────────────────────────────────── */}
      <QuickSparePartIssueModal
        open={!!issueModalPart}
        onClose={() => setIssueModalPart(null)}
        part={issueModalPart}
        onSuccess={() => load({ silent: true })}
      />

      {/* ── QUICK RETURN MODAL ────────────────────────────────── */}
      <QuickSparePartReturnModal
        open={!!returnModalPart}
        onClose={() => setReturnModalPart(null)}
        part={returnModalPart}
        onSuccess={() => load({ silent: true })}
      />

      {/* ── QUICK STOCK CHECK MODAL ───────────────────────────── */}
      <QuickSparePartStockModal
        open={!!stockCheckPart}
        onClose={() => setStockCheckPart(null)}
        part={stockCheckPart}
        allPartsData={data}
        canMutate={canAdd || canEdit}
        onNavigateIssue={(p) => setIssueModalPart(p)}
        onNavigateReturn={(p) => setReturnModalPart(p)}
        onNavigateReorder={(p) => handle1ClickPR(p)}
        onSuccess={({ partId, nextStock }) => {
          load({ silent: true })
          if (detailRec && (detailRec.id === partId || detailRec._id === partId)) {
            setDetailRec((prev) => prev ? { ...prev, Stock_Qty: nextStock } : prev)
          }
        }}
      />

      {/* ── QUICK PURCHASE MODAL (ON-SCREEN PO + AUTO-CREATE NEW ITEM) */}
      <QuickSparePartPurchaseModal
        open={quickPurchaseModal.open}
        onClose={() => setQuickPurchaseModal({ open: false, part: null })}
        initialPart={quickPurchaseModal.part}
        existingParts={data}
        categories={allCategories}
        onSuccess={() => load({ silent: true })}
        onOpenFullPurchasing={canCreatePurchaseOrder ? openInFullPurchasingTab : null}
      />

      {/* ── MONTH-END PHYSICAL STOCK AUDIT & VARIANCE MODAL ─────── */}
      <MonthEndStockAuditModal
        open={monthEndAuditOpen}
        onClose={() => setMonthEndAuditOpen(false)}
        parts={data}
        onSuccess={() => load({ silent: true })}
      />


      {/* ── ADD / EDIT MODAL ──────────────────────────────────── */}
      <SpareEditModal modal={modal} setModal={setModal} form={form} setForm={setForm} saving={saving} uploadingImage={uploadingImage} submit={submit} handleCopyBasePartInfo={handleCopyBasePartInfo} onPickImageFile={onPickImageFile} t={t} otherWarehousesForForm={otherWarehousesForForm} setCategoryModalOpen={setCategoryModalOpen} allCategories={allCategories} />


      <SpareCategoryModal categoryModalOpen={categoryModalOpen} setCategoryModalOpen={setCategoryModalOpen} canEdit={canEdit} canAdd={canAdd && canEdit} loading={Boolean(categoryLoading)} loadError={Boolean(categoryLoadError)} newCategoryInput={newCategoryInput} setNewCategoryInput={setNewCategoryInput} editingCategory={editingCategory} editingCategoryValue={editingCategoryValue} setEditingCategoryValue={setEditingCategoryValue} categoryActionLoading={categoryActionLoading} handleAddCategory={handleAddCategory} startEditCategory={startEditCategory} cancelEditCategory={cancelEditCategory} handleSaveEditCategory={handleSaveEditCategory} handleDeleteCategory={handleDeleteCategory} handleResetDefaults={handleResetDefaults} allCategories={allCategories} isDefaultCategory={isDefaultCategory} categoryCounts={categoryCounts} t={t} />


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
          {...generateSparePartPdfProps(pdfItem)}
        />
      )}

      {/* ── SPARE PARTS TABLE REPORT MODAL (A4 PORTRAIT) ──────── */}
      {reportModalOpen && (
        <SparePartsReportModal
          open={reportModalOpen}
          onClose={() => setReportModalOpen(false)}
          items={displayRows}
          filterContext={reportFilterContext}
          currentUserName={user?.name || user?.username || ''}
        />
      )}

      {/* ── VISUAL PRODUCT SEARCH (REVERSE IMAGE & VECTOR SEARCH) ── */}
      {visualSearchOpen && (
        <VisualSparePartSearchModal
          isOpen={visualSearchOpen}
          onClose={() => setVisualSearchOpen(false)}
          spareParts={data}
          onSelectPart={(part) => {
            setSearch(part?.Part_Code || '')
            setVisualSearchOpen(false)
            toast.info('กรองข้อมูลอะไหล่สำเร็จ', `แสดงเฉพาะ ${part?.Part_Code} - ${getSparePartName(part)}`)
          }}
          onViewDetail={(part) => {
            setVisualSearchOpen(false)
            setDetailRec(part)
          }}
          onOrderPart={canCreatePurchaseOrder && (canAdd || canEdit) ? (part) => {
            setVisualSearchOpen(false)
            handle1ClickPR(part)
          } : undefined}
        />
      )}

      {/* Mobile Floating Action Button (FAB) for Adding Spare Part */}
      {canAdd && (
        <button
          type="button"
          onClick={openNew}
          className="btn-fab"
          title={t('sp_add')}
          aria-label={t('sp_add')}
        >
          <Plus size={26} strokeWidth={2.5} />
        </button>
      )}
        </div>
      )}
    </div>
  )
}
