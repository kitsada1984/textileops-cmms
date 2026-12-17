import { useState, useMemo, useEffect, useCallback, useRef } from 'react'
import {
  RefreshCw,
  ArrowLeftRight,
  Settings2,
  Disc,
  QrCode,
  Layers,
  MapPin,
  ExternalLink,
  X,
  SlidersHorizontal,
  Activity,
  ChevronDown,
  ChevronUp,
  History,
  Tag,
} from 'lucide-react'
import useWebBuilderMenu, { useWebBuilderColumn } from '../../hooks/useWebBuilderMenu'
import { format } from 'date-fns'
import { formatSafeDate } from '../../utils/safeDate'
import useEntity from '../../hooks/useEntity'
import { AuditLogAPI, CylinderAPI, MachineAPI, CYL_STATUS } from '../../api/entities'
import StatusBadge from '../../components/ui/StatusBadge'
import SearchInput from '../../components/ui/SearchInput'
import CylinderHistoryModal from '../../components/CylinderHistoryModal'
export * from './cylinderParts.jsx'
import { CylindersTable } from './cylindersTable.jsx'
import { CylinderEditModal } from './cylinderEditModal.jsx'
import { useT } from '../../contexts/LanguageContext'
import SwapCylinderModal, { buildCylinderSwapPayload, SwapSettingsModal } from '../../components/SwapCylinder'
import usePagePerms from '../../hooks/usePagePerms'
import useDeviceView from '../../hooks/useDeviceView'
import { useToast } from '../../components/ui/Toast'
import DetailDrawer from '../../components/ui/DetailDrawer'
import CylinderQRModal from '../../components/CylinderQR'
import BatchQRModal from '../../components/CylinderQRBatch'
import CylindersFilterCards from './CylindersFilterCards'
import CylinderActionButtons from './CylinderActionButtons'
import { applyFilterSort } from '../../utils/filterSort'
import { isMissingRowErrorStrict } from '../../utils/inventory'

const INIT_FS = { sort: { key: '', dir: 'asc' }, filters: {} }
import { uploadMedia } from '../../modules/media'
import PdfPreviewModal from '../../components/ui/PdfPreviewModal'
import { generateCylinderPdfProps } from '../../utils/pdfDocGenerators'
import ImagePreviewModal from '../../components/ui/ImagePreviewModal'
import ImageThumbnail from '../../components/ui/ImageThumbnail'
import CylinderTagView from '../../components/cylinder/CylinderTagView'
import CylinderMachineTagView from '../../components/cylinder/CylinderMachineTagView'
import {
  appendCylinderImageMeta,
  getCylinderImageUrl,
  stripCylinderImageMeta,
} from '../../utils/cylinderImage'
import {
  getUnlinkedMachines,
  mapMachineToCylinderForm,
  formatMachineOptionLabel,
  analyzeMachinesForCylinderImport,
} from '../../utils/cylinderMachineImport'
import { CylinderMachineImportModal } from './CylinderMachineImportModal'

import {
  CYLINDER_IMAGE_FOLDER,
  MACHINE_REF_OPTIONS,
  EMPTY,
  omitKeys,
  getMissingCylinderColumn,
  isCylinderInUse,
  buildCylinderSummary,
  buildMachineRefSummary,
  filterCylindersByMachineRef,
  filterCylindersByGroup,
  CYL_FIELD_KEYS,
  CYLINDER_MULTI_FILTER_KEYS,
  CYLINDER_MULTI_FILTER_SET,
  CYLINDER_FILTER_EXCLUDE_SET,
  cylinderFilterValue,
  buildCylinderFilterOptions,
  normalizeOptions,
  CylinderCard,
  buildSwapAuditEntry,
  buildCylinderEditPayload,
} from './cylinderParts.jsx'
import { CylindersMobileView } from './CylindersMobileView.jsx'


export default function Cylinders() {
  const { t } = useT()
  const { isMobile, isTablet, isDesktop } = useDeviceView()
  const { canAdd, canEdit, canDelete } = usePagePerms('cylinders')
  const toast = useToast()
  const { data, loading, load, save, remove } = useEntity(CylinderAPI)
  const { data: machines } = useEntity(MachineAPI)
  const { data: auditLogs, load: loadAuditLogs } = useEntity(AuditLogAPI)
  const [search, setSearch] = useState('')
  const [filterSort, setFilterSort] = useState(INIT_FS)
  const [modal, setModal] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  // Initial edit-form snapshot so save only writes fields the user touched.
  const editInitialRef = useRef(null)
  const importingBatchRef = useRef(false)
  const swappingRef = useRef(false)
  const [uploadingImage, setUploadingImage] = useState(false)
  const uploadGenRef = useRef(0)

  useEffect(() => {
    uploadGenRef.current += 1
    setUploadingImage(false)
  }, [modal])
  const [swapOpen, setSwapOpen] = useState(false)
  const [swapCfgOpen, setSwapCfgOpen] = useState(false)
  const [openingSwap, setOpeningSwap] = useState(false)
  const [activeTab, setActiveTab] = useState('list') // 'list' | 'print_machine_tag' | 'print_tag'
  const [selectedTagCylinder, setSelectedTagCylinder] = useState(null)
  const [pdfItem, setPdfItem] = useState(null)
  const [previewImageModal, setPreviewImageModal] = useState(null)
  const [selectedImportMcKey, setSelectedImportMcKey] = useState('')
  const [historyTarget, setHistoryTarget] = useState(null)
  const [importModalOpen, setImportModalOpen] = useState(false)
  const [importingBatch, setImportingBatch] = useState(false)

  // Full analysis for batch machine import
  const importAnalysis = useMemo(() => {
    return analyzeMachinesForCylinderImport(machines, data)
  }, [machines, data])

  // Machines eligible for cylinder creation (keyed by Serial_OLD)
  const unlinkedMachines = useMemo(() => {
    return getUnlinkedMachines(machines, data)
  }, [machines, data])

  const machineOptions = useMemo(() => {
    return unlinkedMachines.map((m) => ({
      value: String(m.Serial_OLD).trim(),
      label: formatMachineOptionLabel(m),
    }))
  }, [unlinkedMachines])

  const handleSelectMachineToImport = (serialOld) => {
    if (!serialOld) {
      setSelectedImportMcKey('')
      return
    }
    const matched = unlinkedMachines.find(
      (m) => String(m.Serial_OLD).trim().toLowerCase() === String(serialOld).trim().toLowerCase()
    )
    if (!matched) return

    setSelectedImportMcKey(String(matched.Serial_OLD).trim())
    setForm((prev) => mapMachineToCylinderForm(matched, prev))
    toast.success(
      'ดึงข้อมูลเครื่องจักรสำเร็จ',
      `คัดลอกสเปกจากเครื่อง ${matched.Mc || matched.Serial_OLD} เรียบร้อยแล้ว (กรุณากรอกซีเรียลปัจจุบัน)`
    )
  }

  const renderCylinderImageUrl = (row) => {
    const imageUrl = getCylinderImageUrl(row)
    if (!imageUrl) return <span className="text-slate-300 dark:text-slate-700 font-mono text-center block">—</span>
    return (
      <a
        href={imageUrl}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="text-blue-600 hover:text-blue-800 dark:text-blue-400 font-mono text-[11px] flex items-center gap-1 hover:underline max-w-[200px] truncate"
      >
        <span className="truncate">{imageUrl}</span>
        <ExternalLink size={11} className="flex-shrink-0 opacity-70" />
      </a>
    )
  }

  const renderCylinderImagePreview = (row) => {
    const imageUrl = getCylinderImageUrl(row)
    if (!imageUrl) return <span className="text-slate-300 dark:text-slate-700 font-mono text-center block">—</span>
    return (
      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
        <ImageThumbnail
          url={imageUrl}
          alt={`กระบอก ${row.Serial_NOW || row.Standard || ''}`}
          onClick={() => setPreviewImageModal({ url: imageUrl, title: `กระบอก ${row.Serial_NOW || row.Standard || ''}` })}
        />
      </div>
    )
  }

  const defaultCols = useMemo(() => [
    { key: 'ITEM', label: t('cyl_th_item'), render: (c, i) => <span className="font-mono text-slate-500">{c.ITEM ?? i + 1}</span> },
    { key: 'Location', label: t('cyl_th_loc'), render: (c) => <span className="font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/80 px-2 py-0.5 rounded-md text-[11px]">{c.Location || '—'}</span> },
    { key: 'Standard', label: t('cyl_th_standard'), render: (c) => <span className="font-mono font-bold text-blue-600 dark:text-blue-400">{c.Standard || '—'}</span> },
    { key: 'NewMC', label: t('cyl_th_newmc'), render: (c) => <span className="font-mono text-slate-700 dark:text-slate-300">{c.NewMC || '—'}</span> },
    { key: 'Serial_OLD', label: t('cyl_th_serial_old'), render: (c) => <span className="font-mono text-[11px] text-slate-500">{c.Serial_OLD || '—'}</span> },
    { key: 'Serial_NOW', label: t('cyl_th_serial_now'), render: (c) => <span className="font-mono text-[11px] font-bold text-slate-800 dark:text-slate-100">{c.Serial_NOW || '—'}</span> },
    {
      key: 'Status_Now',
      label: t('cyl_th_status_now'),
      render: (c) => {
        const rawStatus = String(c.Status_Now || '').trim().toUpperCase()
        const display = ['REPAIR', 'WAIT_SERVICE', 'SCRAP', 'RESERVE'].includes(rawStatus)
          ? rawStatus
          : ((c.Serial_OLD && c.Serial_NOW && c.Serial_OLD === c.Serial_NOW)
              ? 'STANDARD'
              : (c.Serial_NOW || rawStatus || '—'))
        const clean = ['STANDARD', 'SCRAP', 'REPAIR', 'WAIT_SERVICE', 'RESERVE'].includes(display)
        return clean
          ? <StatusBadge value={display} />
          : <span className="font-mono text-xs text-slate-500">{display}</span>
      },
    },
    { key: 'Feeder', label: t('cyl_th_feeder'), render: (c) => <span className="font-mono">{c.Feeder || '—'}</span> },
    { key: 'Manufacturer', label: t('cyl_th_mfr'), render: (c) => <span className="font-medium text-slate-800 dark:text-slate-200">{c.Manufacturer || '—'}</span> },
    { key: 'Type', label: t('cyl_th_type'), render: (c) => <span className="font-bold text-slate-700 dark:text-slate-300">{c.Type || '—'}</span> },
    { key: 'Diameter', label: t('cyl_th_dia'), render: (c) => <span className="font-mono">{c.Diameter ? `${c.Diameter}"` : '—'}</span> },
    { key: 'Gauge', label: t('cyl_th_gauge'), render: (c) => <span className="font-mono">{c.Gauge ? `${c.Gauge}G` : '—'}</span> },
    { key: 'Needle', label: t('cyl_th_needle'), render: (c) => <span className="font-mono">{c.Needle || '—'}</span> },
    {
      key: 'Machine_Ref',
      label: t('cyl_th_machine_ref'),
      render: (c) => {
        if (!c.Machine_Ref) return <span className="text-slate-400">—</span>
        const isInUse = String(c.Machine_Ref).startsWith('In-use')
        return (
          <span className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-bold ${
            isInUse
              ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20'
              : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20'
          }`}>
            {c.Machine_Ref}
          </span>
        )
      },
    },
    { key: 'ImageUrl', label: 'URL', render: renderCylinderImageUrl },
    { key: 'ImagePreview', label: 'รูป', render: renderCylinderImagePreview },
    { key: 'Comment', label: t('cyl_th_comment'), render: (c) => <span className="max-w-[130px] truncate block text-slate-500">{stripCylinderImageMeta(c.Comment) || '—'}</span> },
    {
      key: 'updated_at',
      label: t('mc_th_updated'),
      render: (c) => {
        const d = c.updated_at
        if (!d) return <span className="text-slate-400">—</span>
        try {
          const dt = new Date(d)
          return isNaN(dt.getTime()) ? <span className="text-slate-400">—</span> : <span className="font-mono text-[11px] text-slate-400">{format(dt, 'dd/MM/yy HH:mm')}</span>
        } catch {
          return <span className="text-slate-400">—</span>
        }
      },
    },
  ], [t])

  const allCols = defaultCols
  const wbCols = useWebBuilderMenu('/cylinders')
  const normalizedWbCols = useMemo(() => (wbCols?.length
    ? [
        ...wbCols,
        ...[
          { field: 'ImageUrl', label: 'URL', type: 'text', width: '220px' },
          { field: 'ImagePreview', label: 'รูป', type: 'text', width: '110px' },
        ].filter((required) => !wbCols.some((col) => col.field === required.field)),
      ]
    : null), [wbCols])

  const cols = normalizedWbCols?.length
    ? normalizedWbCols.map((wbc) => {
        const label = CYL_FIELD_KEYS[wbc.field] ? t(CYL_FIELD_KEYS[wbc.field]) : wbc.label
        if (wbc.field === 'ImageUrl') return { key: wbc.field, label, render: renderCylinderImageUrl }
        if (wbc.field === 'ImagePreview') return { key: wbc.field, label, render: renderCylinderImagePreview }
        if (wbc.type === 'select') {
          return {
            key: wbc.field,
            label,
            render: (c) => {
              const val = c[wbc.field]
              if (!val) return <span className="text-slate-400">—</span>
              const optColor = wbc.options?.find((o) => o.value === val || o.label === val)?.color
              return <StatusBadge value={val} color={optColor} />
            },
          }
        }
        const known = allCols.find((c) => c.key === wbc.field)
        if (known) return { ...known, label }
        return { key: wbc.field, label, render: (c) => c[wbc.field] ?? '—' }
      })
    : allCols

  const searched = useMemo(() => {
    return data.filter((c) =>
      [c.Serial_NOW, c.Serial_OLD, c.NewMC, c.Location, c.Standard, c.Type, c.Manufacturer, getCylinderImageUrl(c), stripCylinderImageMeta(c.Comment)].some((v) =>
        String(v || '').toLowerCase().includes(search.toLowerCase())
      )
    )
  }, [data, search])

  const sortOptions = useMemo(() => [
    { key: 'Standard', label: t('cyl_th_standard') || 'มาตรฐาน Mc' },
    { key: 'NewMC', label: t('cyl_th_newmc') || 'เครื่องปัจจุบัน' },
    { key: 'Status_Now', label: t('cyl_th_status_now') || 'สถานะ' },
    { key: 'Location', label: t('cyl_th_loc') || 'ตำแหน่ง' },
    { key: 'Type', label: t('cyl_th_type') || 'ประเภท' },
    { key: 'Manufacturer', label: t('cyl_th_mfr') || 'ผู้ผลิต' },
    { key: 'Diameter', label: t('cyl_th_dia') || 'เส้นผ่าศูนย์' },
    { key: 'Gauge', label: t('cyl_th_gauge') || 'เกจ' },
    { key: 'Machine_Ref', label: t('cyl_th_machine_ref') || 'อ้างอิงกระบอก' },
  ], [t])

  const statusStats = useMemo(() => {
    const counts = {}
    data.forEach((c) => {
      const s = String(c.Status_Now || 'STANDARD').trim().toUpperCase()
      counts[s] = (counts[s] || 0) + 1
    })
    const STATUS_LABEL_MAP = {
      STANDARD: 'มาตรฐาน',
      SWAPPED: 'สลับแล้ว',
      SPARE: 'สำรอง',
      REPAIR: 'ซ่อม',
      RESERVE: 'สำรอง',
      WAIT_SERVICE: 'รอซ่อม',
      SCRAP: 'ตัดทิ้ง',
    }
    return Object.entries(counts).map(([key, count]) => ({
      key,
      label: STATUS_LABEL_MAP[key] || key,
      count,
    })).sort((a, b) => b.count - a.count)
  }, [data])

  const locationStats = useMemo(() => {
    const counts = {}
    data.forEach((c) => {
      const loc = String(c.Location || '').trim()
      if (loc) counts[loc] = (counts[loc] || 0) + 1
    })
    return Object.entries(counts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'th', { numeric: true }))
  }, [data])

  const typeStats = useMemo(() => {
    const counts = {}
    data.forEach((c) => {
      const type = String(c.Type || '').trim()
      if (type) counts[type] = (counts[type] || 0) + 1
    })
    const TYPE_NAME_MAP = { S: 'Single', D: 'Double', 'Jac.': 'Jacquard' }
    return Object.entries(counts).map(([type, count]) => ({
      type,
      shortLabel: TYPE_NAME_MAP[type] || type,
      label: TYPE_NAME_MAP[type] ? `${TYPE_NAME_MAP[type]} (${type})` : type,
      count,
    })).sort((a, b) => b.count - a.count)
  }, [data])

  const manufacturerStats = useMemo(() => {
    const counts = {}
    data.forEach((c) => {
      const m = String(c.Manufacturer || '').trim()
      if (m) counts[m] = (counts[m] || 0) + 1
    })
    return Object.entries(counts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
  }, [data])

  const diameterStats = useMemo(() => {
    const counts = {}
    data.forEach((c) => {
      const d = String(c.Diameter || '').trim()
      if (d) counts[d] = (counts[d] || 0) + 1
    })
    return Object.entries(counts)
      .map(([dia, count]) => ({ dia, label: dia.endsWith('"') ? dia : `${dia}"`, count }))
      .sort((a, b) => Number(String(a.dia).replace(/"/g, '')) - Number(String(b.dia).replace(/"/g, '')) || String(a.dia).localeCompare(String(b.dia)))
  }, [data])

  const gaugeStats = useMemo(() => {
    const counts = {}
    data.forEach((c) => {
      const g = String(c.Gauge || '').trim()
      if (g) counts[g] = (counts[g] || 0) + 1
    })
    return Object.entries(counts)
      .map(([gauge, count]) => ({ gauge, label: /g$/i.test(gauge) ? gauge : `${gauge}G`, count }))
      .sort((a, b) => Number(String(a.gauge).replace(/g/i, '')) - Number(String(b.gauge).replace(/g/i, '')) || String(a.gauge).localeCompare(String(b.gauge)))
  }, [data])

  const machineRefStats = useMemo(() => {
    const counts = {}
    data.forEach((c) => {
      const ref = String(c.Machine_Ref || '').trim()
      if (ref) counts[ref] = (counts[ref] || 0) + 1
    })
    return Object.entries(counts)
      .map(([ref, count]) => ({ ref, count }))
      .sort((a, b) => b.count - a.count)
  }, [data])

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

  const toggleStatusFilter = useCallback((val) => toggleFilterItem('Status_Now', val), [toggleFilterItem])
  const toggleLocationFilter = useCallback((val) => toggleFilterItem('Location', val), [toggleFilterItem])
  const toggleTypeFilter = useCallback((val) => toggleFilterItem('Type', val), [toggleFilterItem])
  const toggleManufacturerFilter = useCallback((val) => toggleFilterItem('Manufacturer', val), [toggleFilterItem])
  const toggleDiameterFilter = useCallback((val) => toggleFilterItem('Diameter', val), [toggleFilterItem])
  const toggleGaugeFilter = useCallback((val) => toggleFilterItem('Gauge', val), [toggleFilterItem])
  const toggleMachineRefFilter = useCallback((val) => toggleFilterItem('Machine_Ref', val), [toggleFilterItem])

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
      sort: { key: prev.sort?.key || 'Standard', dir },
    }))
  }, [])

  const activeStatusFilters = useMemo(() => {
    const s = filterSort.filters?.Status_Now
    if (Array.isArray(s)) return s.map((x) => String(x).toLowerCase())
    if (s) return [String(s).toLowerCase()]
    return []
  }, [filterSort.filters?.Status_Now])

  const activeLocationFilters = useMemo(() => {
    const l = filterSort.filters?.Location
    if (Array.isArray(l)) return l.map((x) => String(x).toLowerCase())
    if (l) return [String(l).toLowerCase()]
    return []
  }, [filterSort.filters?.Location])

  const activeTypeFilters = useMemo(() => {
    const t = filterSort.filters?.Type
    if (Array.isArray(t)) return t.map((x) => String(x).toLowerCase())
    if (t) return [String(t).toLowerCase()]
    return []
  }, [filterSort.filters?.Type])

  const activeManufacturerFilters = useMemo(() => {
    const m = filterSort.filters?.Manufacturer
    if (Array.isArray(m)) return m.map((x) => String(x).toLowerCase())
    if (m) return [String(m).toLowerCase()]
    return []
  }, [filterSort.filters?.Manufacturer])

  const activeDiameterFilters = useMemo(() => {
    const d = filterSort.filters?.Diameter
    if (Array.isArray(d)) return d.map((x) => String(x).toLowerCase())
    if (d) return [String(d).toLowerCase()]
    return []
  }, [filterSort.filters?.Diameter])

  const activeGaugeFilters = useMemo(() => {
    const g = filterSort.filters?.Gauge
    if (Array.isArray(g)) return g.map((x) => String(x).toLowerCase())
    if (g) return [String(g).toLowerCase()]
    return []
  }, [filterSort.filters?.Gauge])

  const activeMachineRefFilters = useMemo(() => {
    const r = filterSort.filters?.Machine_Ref
    if (Array.isArray(r)) return r.map((x) => String(x).toLowerCase())
    if (r) return [String(r).toLowerCase()]
    return []
  }, [filterSort.filters?.Machine_Ref])

  const FS_COLS = useMemo(() => {
    const base = [
      {
        key: 'Status_Now',
        label: t('cyl_th_status_now') || 'สถานะ',
        sortable: true,
        filter: { type: 'select', opts: statusStats.map((s) => ({ value: s.key, label: s.label })), multi: true },
        matcher: (row, val) => {
          if (!val || (Array.isArray(val) && val.length === 0)) return true
          const list = Array.isArray(val) ? val : [val]
          const rowVal = String(row.Status_Now || 'STANDARD').trim().toLowerCase()
          return list.some((s) => rowVal === String(s).trim().toLowerCase())
        },
      },
      {
        key: 'Location',
        label: t('cyl_th_loc') || 'ตำแหน่ง',
        sortable: true,
        filter: { type: 'select', opts: locationStats.map((l) => ({ value: l.name, label: l.name })), multi: true },
        matcher: (row, val) => {
          if (!val || (Array.isArray(val) && val.length === 0)) return true
          const list = Array.isArray(val) ? val : [val]
          const rowVal = String(row.Location || '').trim().toLowerCase()
          return list.some((l) => rowVal === String(l).trim().toLowerCase())
        },
      },
      {
        key: 'Type',
        label: t('cyl_th_type') || 'ประเภท',
        sortable: true,
        filter: { type: 'select', opts: typeStats.map((tp) => ({ value: tp.type, label: tp.label })), multi: true },
        matcher: (row, val) => {
          if (!val || (Array.isArray(val) && val.length === 0)) return true
          const list = Array.isArray(val) ? val : [val]
          const rowVal = String(row.Type || '').trim().toLowerCase()
          const TYPE_NAME_MAP = { s: 'single', d: 'double', 'jac.': 'jacquard' }
          return list.some((t) => {
            const target = String(t).trim().toLowerCase()
            return rowVal === target || (TYPE_NAME_MAP[rowVal] && TYPE_NAME_MAP[rowVal] === target)
          })
        },
      },
      {
        key: 'Manufacturer',
        label: t('cyl_th_mfr') || 'ผู้ผลิต',
        sortable: true,
        filter: { type: 'select', opts: manufacturerStats.map((m) => ({ value: m.name, label: m.name })), multi: true },
        matcher: (row, val) => {
          if (!val || (Array.isArray(val) && val.length === 0)) return true
          const list = Array.isArray(val) ? val : [val]
          const rowVal = String(row.Manufacturer || '').trim().toLowerCase()
          return list.some((m) => rowVal === String(m).trim().toLowerCase())
        },
      },
      {
        key: 'Diameter',
        label: t('cyl_th_dia') || 'เส้นผ่าศูนย์',
        sortable: true,
        filter: { type: 'select', opts: diameterStats.map((d) => ({ value: d.dia, label: d.label })), multi: true },
        matcher: (row, val) => {
          if (!val || (Array.isArray(val) && val.length === 0)) return true
          const list = Array.isArray(val) ? val : [val]
          const rowVal = String(row.Diameter || '').trim().toLowerCase()
          return list.some((d) => {
            const cleanD = String(d).replace(/"$/i, '').trim().toLowerCase()
            const cleanR = rowVal.replace(/"$/i, '').trim()
            return rowVal === String(d).trim().toLowerCase() || cleanR === cleanD
          })
        },
      },
      {
        key: 'Gauge',
        label: t('cyl_th_gauge') || 'เกจ',
        sortable: true,
        filter: { type: 'select', opts: gaugeStats.map((g) => ({ value: g.gauge, label: g.label })), multi: true },
        matcher: (row, val) => {
          if (!val || (Array.isArray(val) && val.length === 0)) return true
          const list = Array.isArray(val) ? val : [val]
          const rowVal = String(row.Gauge || '').trim().toLowerCase()
          return list.some((g) => {
            const cleanG = String(g).replace(/g$/i, '').trim().toLowerCase()
            const cleanR = rowVal.replace(/g$/i, '').trim()
            return rowVal === String(g).trim().toLowerCase() || cleanR === cleanG
          })
        },
      },
      {
        key: 'Machine_Ref',
        label: t('cyl_th_machine_ref') || 'อ้างอิงกระบอก',
        sortable: true,
        filter: { type: 'select', opts: machineRefStats.map((r) => ({ value: r.ref, label: r.ref })), multi: true },
        matcher: (row, val) => {
          if (!val || (Array.isArray(val) && val.length === 0)) return true
          const list = Array.isArray(val) ? val : [val]
          const rowVal = String(row.Machine_Ref || '').trim().toLowerCase()
          return list.some((r) => rowVal === String(r).trim().toLowerCase())
        },
      },
      {
        key: 'Standard',
        label: t('cyl_th_standard') || 'มาตรฐาน Mc',
        sortable: true,
      },
      {
        key: 'NewMC',
        label: t('cyl_th_newmc') || 'เครื่องปัจจุบัน',
        sortable: true,
      },
      {
        key: 'updated_at',
        label: t('mc_th_updated') || 'อัปเดตล่าสุด',
        sortable: true,
        filter: { type: 'date' },
      },
    ]

    if (normalizedWbCols?.length) {
      const knownKeys = new Set(base.map((c) => c.key))
      normalizedWbCols.forEach((wb) => {
        const key = wb.field || wb.key
        if (!key || knownKeys.has(key)) return
        base.push({
          key,
          label: CYL_FIELD_KEYS[key] ? t(CYL_FIELD_KEYS[key]) : (wb.label || key),
          sortable: true,
          filter: wb.type === 'select' ? { type: 'select', opts: wb.options || [] } : { type: 'text' },
        })
      })
    }

    return base
  }, [diameterStats, gaugeStats, locationStats, machineRefStats, manufacturerStats, normalizedWbCols, statusStats, t, typeStats])

  useEffect(() => {
    const valid = new Set(FS_COLS.map((c) => c.key))
    setFilterSort((p) => {
      const stale = Object.keys(p.filters).filter((k) => !valid.has(k) && (Array.isArray(p.filters[k]) ? p.filters[k].length > 0 : !!p.filters[k]))
      const staleSort = p.sort.key && !valid.has(p.sort.key)
      if (!stale.length && !staleSort) return p
      const newFilters = { ...p.filters }
      stale.forEach((k) => delete newFilters[k])
      return { sort: staleSort ? { key: '', dir: 'asc' } : p.sort, filters: newFilters }
    })
  }, [FS_COLS])

  const [selectedMachineRef, setSelectedMachineRef] = useState('')
  const [selectedGroup, setSelectedGroup] = useState('')

  const handleToggleMachineRef = (val) => {
    setSelectedMachineRef((prev) => (prev === val ? '' : val))
  }

  const handleToggleGroup = (groupKey) => {
    setSelectedGroup((prev) => (prev === groupKey ? '' : groupKey))
  }

  const [specOnlyInUse, setSpecOnlyInUse] = useState(true)
  const inUseCount = useMemo(() => data.filter(isCylinderInUse).length, [data])

  const machineRefFiltered = useMemo(() => filterCylindersByMachineRef(searched, selectedMachineRef), [searched, selectedMachineRef])
  const groupFiltered = useMemo(() => filterCylindersByGroup(machineRefFiltered, selectedGroup, { onlyInUse: specOnlyInUse }), [machineRefFiltered, selectedGroup, specOnlyInUse])
  const displayRows = useMemo(() => applyFilterSort(groupFiltered, FS_COLS, filterSort), [groupFiltered, FS_COLS, filterSort])

  const clearAllFilters = useCallback(() => {
    setSearch('')
    setSelectedMachineRef('')
    setSelectedGroup('')
    setFilterSort(INIT_FS)
  }, [])

  const hasActiveFilters = useMemo(() => {
    const hasSearch = !!search?.trim()
    const hasMachineRef = !!selectedMachineRef
    const hasGroup = !!selectedGroup
    const hasSort = !!filterSort.sort?.key
    const hasFilters = Object.values(filterSort.filters || {}).some((v) =>
      Array.isArray(v) ? v.length > 0 : !!v
    )
    return hasSearch || hasMachineRef || hasGroup || hasSort || hasFilters
  }, [search, selectedMachineRef, selectedGroup, filterSort])

  const [detailRec, setDetailRec] = useState(null)
  const [qrRec, setQrRec] = useState(null)
  const [batchQrOpen, setBatchQrOpen] = useState(false)
  const [showUnifiedSummary, setShowUnifiedSummary] = useState(false)
  const [isFilterOpen, setIsFilterOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('cylinders_filter_open')
      return saved !== null ? JSON.parse(saved) : false
    } catch {
      return false
    }
  })

  const toggleFilter = useCallback(() => {
    setIsFilterOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem('cylinders_filter_open', JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }, [])

  const summary = useMemo(() => buildCylinderSummary(data, { onlyInUse: specOnlyInUse }), [data, specOnlyInUse])
  const machineRefSummary = useMemo(() => buildMachineRefSummary(data), [data])

  const openNew = () => {
    setSelectedImportMcKey('')
    setForm(EMPTY)
    setModal(true)
  }

  const openEdit = (c) => {
    setSelectedImportMcKey('')
    const nextForm = { ...c, ImageUrl: getCylinderImageUrl(c), Comment: stripCylinderImageMeta(c.Comment) }
    editInitialRef.current = { ...nextForm }
    setForm(nextForm)
    setModal(true)
    setDetailRec(null)
  }

  const openQR = (c, e) => {
    e?.stopPropagation()
    setQrRec(c)
  }

  const onPickImageFile = async (file) => {
    if (!file) return
    const activeGen = uploadGenRef.current
    setUploadingImage(true)
    try {
      const { imageUrl } = await uploadMedia(file, { folderName: CYLINDER_IMAGE_FOLDER })
      if (uploadGenRef.current !== activeGen) return
      setForm((prev) => ({
        ...prev,
        ImageUrl: imageUrl,
        Comment: stripCylinderImageMeta(prev.Comment),
      }))
      toast.success('อัปโหลดรูปสำเร็จ', `บันทึกไว้ในโฟลเดอร์ ${CYLINDER_IMAGE_FOLDER}`)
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

  const saveWithImageFallback = async (payload) => {
    try {
      await save(payload)
    } catch (error) {
      if (getMissingCylinderColumn(error) === 'ImageUrl') {
        await save({
          ...omitKeys(payload, ['ImageUrl']),
          Comment: appendCylinderImageMeta(payload.Comment, payload.ImageUrl),
        })
        if (payload.ImageUrl) toast.success('บันทึกลิงก์รูปในหมายเหตุแล้ว', 'ฐานข้อมูลยังไม่มีคอลัมน์ ImageUrl ของกระบอก')
        return
      }
      throw error
    }
  }

  const updateCylinderWithImageFallback = async (id, payload, options = {}) => {
    const runUpdate = async (nextPayload) => {
      if (options?.expectedUpdatedAt && typeof CylinderAPI.updateCas === 'function') {
        const res = await CylinderAPI.updateCas(id, nextPayload, {
          expectedUpdatedAt: options.expectedUpdatedAt,
        })
        if (res?.error) throw new Error(res.error?.message || String(res.error))
        return res
      }
      const res = await CylinderAPI.update(id, nextPayload)
      if (res?.error) throw new Error(res.error?.message || String(res.error))
      return res
    }
    try {
      return await runUpdate(payload)
    } catch (error) {
      if (getMissingCylinderColumn(error) === 'ImageUrl') {
        const resFallback = await runUpdate({
          ...omitKeys(payload, ['ImageUrl']),
          Comment: appendCylinderImageMeta(payload.Comment, payload.ImageUrl),
        })
        if (resFallback?.error) {
          throw new Error(resFallback.error?.message || String(resFallback.error), { cause: error })
        }
        return resFallback
      }
      throw error
    }
  }

  const saveCylinderUpdateWithVersion = async (id, payload, expectedUpdatedAt) => {
    if (expectedUpdatedAt) {
      return updateCylinderWithImageFallback(id, payload, { expectedUpdatedAt })
    }
    return saveWithImageFallback(payload)
  }

  const handleBatchImportCylinders = async (selectedCandidates = []) => {
    if (!canAdd && !canEdit) return
    if (!selectedCandidates.length || importingBatchRef.current || importingBatch) return
    importingBatchRef.current = true
    setImportingBatch(true)

    try {
      let successCount = 0
      let errorCount = 0
      let currentMaxItem = data.reduce((max, c) => {
        const n = Number(c.ITEM)
        return Number.isFinite(n) && n > max ? n : max
      }, 0)

      for (const item of selectedCandidates) {
        try {
          if (item.action === 'INSERT') {
            if (!canAdd) continue
            currentMaxItem += 1
            const payload = {
              ...item.payload,
              ITEM: currentMaxItem,
            }
            await saveWithImageFallback(payload)
            successCount++
          } else if (item.action === 'UPDATE' && item.existingCylinder) {
            if (!canEdit) continue
            const editId = item.existingCylinder._id || item.existingCylinder.id
            const payload = {
              ...item.payload,
              id: editId,
            }
            await saveCylinderUpdateWithVersion(editId, payload, item.existingCylinder.updated_at || null)
            successCount++
          }
        } catch (err) {
          console.error('Failed to import machine into cylinder:', item, err)
          errorCount++
        }
      }

      await load()
      setImportModalOpen(false)

      if (errorCount === 0) {
        toast.success(
          'ดึงข้อมูลเครื่องจักรสำเร็จ',
          `นำเข้า/อัปเดตข้อมูลกระบอกเรียบร้อยแล้ว ${successCount} รายการ`
        )
      } else {
        toast.warning(
          'นำเข้าข้อมูลบางส่วนสำเร็จ',
          `สำเร็จ ${successCount} รายการ, ผิดพลาด ${errorCount} รายการ`
        )
      }
    } catch (err) {
      toast.error('นำเข้าข้อมูลไม่สำเร็จ', err?.message || String(err || ''))
    } finally {
      importingBatchRef.current = false
      setImportingBatch(false)
    }
  }

  const submit = async () => {
    const isEdit = !!(form._id || form.id)
    if (isEdit ? !canEdit : !canAdd) return
    if (savingRef.current || saving || uploadingImage) return
    if (!form.Serial_NOW) {
      toast.warning('กรุณากรอกข้อมูล', t('cyl_req'))
      return
    }
    savingRef.current = true
    setSaving(true)
    const editId = form._id || form.id
    let origCyl = isEdit ? data.find((c) => (c._id || c.id) === editId) : null

    try {
      let formToSave = form
      if (isEdit) {
        // Re-read the live row: the list snapshot may predate a concurrent
        // swap/inspection. Only fields the user actually edited are replayed.
        let liveCyl = null
        try {
          if (typeof CylinderAPI.get === 'function') liveCyl = await CylinderAPI.get(editId)
        } catch {
          // Missing or unreadable live row: keep the form values as the
          // fallback and let the update report any real persistence error.
          liveCyl = null
        }
        if (liveCyl) {
          origCyl = liveCyl
          formToSave = buildCylinderEditPayload(liveCyl, form, editInitialRef.current || {})
        }
      }

      const editPayload = {
        ...formToSave,
        Comment: appendCylinderImageMeta(formToSave.Comment, formToSave.ImageUrl),
      }
      const editVersion = origCyl?.updated_at || null
      await saveCylinderUpdateWithVersion(editId, editPayload, isEdit ? editVersion : null)

      if (isEdit && origCyl) {
        const mcChanged = (origCyl.NewMC || '') !== (formToSave.NewMC || '')
        const locChanged = (origCyl.Location || '') !== (formToSave.Location || '')
        const serialChanged = (origCyl.Serial_NOW || '') !== (formToSave.Serial_NOW || '')

        if (mcChanged || locChanged || serialChanged) {
          try {
            await AuditLogAPI.create({
              Module: 'CYLINDERS',
              ActionType: 'UPDATE',
              RecordID: formToSave.Serial_NOW || editId,
              FieldName: mcChanged ? 'MachineChange' : 'CylinderUpdate',
              OldValue: JSON.stringify({
                Location: origCyl.Location || '',
                NewMC: origCyl.NewMC || '',
                Standard: origCyl.Standard || '',
                Serial_NOW: origCyl.Serial_NOW || '',
                Serial_OLD: origCyl.Serial_OLD || '',
                Feeder: origCyl.Feeder || '',
                Type: origCyl.Type || '',
                Diameter: origCyl.Diameter || '',
                Gauge: origCyl.Gauge || '',
                Needle: origCyl.Needle || '',
                Manufacturer: origCyl.Manufacturer || '',
                Machine_Ref: origCyl.Machine_Ref || '',
                Comment: stripCylinderImageMeta(origCyl.Comment || ''),
                mc: origCyl.NewMC || '',
                loc: origCyl.Location || '',
                serial: origCyl.Serial_NOW || '',
                standard: origCyl.Standard || '',
              }),
              NewValue: JSON.stringify({
                Location: formToSave.Location || '',
                NewMC: formToSave.NewMC || '',
                Standard: formToSave.Standard || '',
                Serial_NOW: formToSave.Serial_NOW || '',
                Serial_OLD: formToSave.Serial_OLD || '',
                Feeder: formToSave.Feeder || '',
                Type: formToSave.Type || '',
                Diameter: formToSave.Diameter || '',
                Gauge: formToSave.Gauge || '',
                Needle: formToSave.Needle || '',
                Manufacturer: formToSave.Manufacturer || '',
                Machine_Ref: formToSave.Machine_Ref || '',
                Comment: stripCylinderImageMeta(formToSave.Comment || ''),
                mc: formToSave.NewMC || '',
                loc: formToSave.Location || '',
                serial: formToSave.Serial_NOW || '',
                standard: formToSave.Standard || '',
              }),
              Comment: mcChanged
                ? `เปลี่ยนเครื่องจักรสำหรับกระบอก ${formToSave.Serial_NOW}: จาก ${origCyl.NewMC || '—'} ➔ ${formToSave.NewMC || '—'}`
                : `อัปเดตข้อมูลกระบอก ${formToSave.Serial_NOW} (ตำแหน่ง: ${origCyl.Location || '—'} ➔ ${formToSave.Location || '—'})`,
            })
            loadAuditLogs?.()
          } catch {}
        }
      }

      toast.success(
        isEdit ? 'แก้ไขข้อมูลสำเร็จ' : 'เพิ่มข้อมูลสำเร็จ',
        `กระบอก ${form.Serial_NOW}`
      )
      setModal(false)
    } catch (e) {
      toast.error('เกิดข้อผิดพลาด', e?.message || String(e || ''))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const del = async (id) => {
    if (!canDelete) return false
    if (!confirm(t('cyl_del_confirm'))) return false
    try {
      await remove(id)
      toast.success('ลบข้อมูลสำเร็จ')
      return true
    } catch (e) {
      toast.error('เกิดข้อผิดพลาด', e.message)
      return false
    }
  }

  const openSwapWithLatestData = async () => {
    setOpeningSwap(true)
    try {
      await load()
      setSwapOpen(true)
    } finally {
      setOpeningSwap(false)
    }
  }

  const handleSwap = async (newIn, newOut, meta = {}) => {
    if (!canEdit) throw new Error('ไม่มีสิทธิ์สลับกระบอก')
    if (swappingRef.current) return
    swappingRef.current = true
    try {
      let payload = { newIn, newOut }
      let origIn = null, origOut = null
      if (meta.inId && meta.outId && meta.swapCols) {
        const [latestIn, latestOut] = await Promise.all([
          CylinderAPI.get(meta.inId).catch((err) => {
            if (isMissingRowErrorStrict(err)) return null
            throw err
          }),
          CylinderAPI.get(meta.outId).catch((err) => {
            if (isMissingRowErrorStrict(err)) return null
            throw err
          }),
        ])
        if (!latestIn || !latestOut) {
          throw new Error('ไม่พบข้อมูลกระบอกล่าสุดในระบบ (อาจถูกลบไปแล้ว) กรุณารีเฟรชและลองใหม่')
        }
        if (
          (meta.inUpdatedAt && latestIn.updated_at && meta.inUpdatedAt !== latestIn.updated_at) ||
          (meta.outUpdatedAt && latestOut.updated_at && meta.outUpdatedAt !== latestOut.updated_at)
        ) {
          throw new Error('ข้อมูลกระบอกถูกแก้ไขโดยผู้ใช้อื่นระหว่างกำลังสลับ กรุณาเปิดสลับกระบอกใหม่')
        }
        origIn = latestIn
        origOut = latestOut
        payload = buildCylinderSwapPayload(latestIn, latestOut, meta.swapCols) || payload
      }

      const inId = payload.newIn.id || payload.newIn._id
      const outId = payload.newOut.id || payload.newOut._id

      const inCasOptions = origIn?.updated_at ? { expectedUpdatedAt: origIn.updated_at } : {}
      const outCasOptions = origOut?.updated_at ? { expectedUpdatedAt: origOut.updated_at } : {}
      const savedIn = await updateCylinderWithImageFallback(inId, payload.newIn, inCasOptions)
      try {
        await updateCylinderWithImageFallback(outId, payload.newOut, outCasOptions)
      } catch (err) {
        if (origIn) {
          try {
            const rollbackOptions = (savedIn?.updated_at || origIn.updated_at)
              ? { expectedUpdatedAt: savedIn?.updated_at || origIn.updated_at }
              : {}
            await updateCylinderWithImageFallback(inId, origIn, rollbackOptions)
          } catch (rollbackErr) {
            console.error('[handleSwap] Rollback of cylIn failed:', rollbackErr)
            toast.error('สลับกระบอกล้มเหลว (กรุณาตรวจสอบข้อมูลกระบอก)', `คืนค่ากระบอก ${origIn.Serial_NOW || inId} ไม่สำเร็จ: ${rollbackErr.message}`)
            throw rollbackErr
          }
        }
        throw err
      }


      const sourceIn = origIn || payload.newIn
      const sourceOut = origOut || payload.newOut

      try {
        await AuditLogAPI.create(buildSwapAuditEntry({ payload, sourceIn, sourceOut, meta, inId, outId }))
        loadAuditLogs?.()
      } catch {}

      await load()
      toast.success('สลับกระบอกสำเร็จ', `${payload.newIn.Serial_NOW} ↔ ${payload.newOut.Serial_NOW}`)
    } finally {
      swappingRef.current = false
    }
  }

  const handleFieldChange = (id, value) => setForm((p) => ({ ...p, [id]: value }))

  return (
    <div className="space-y-5">
      {/* ── SUB-TAB NAVIGATION: 1. รายการกระบอก | 2. พิมพ์ Tack | 3. พิมพ์ Tack Spare ── */}
      <div
        className="tab-strip mb-4 pb-2 sm:pb-1.5 flex-nowrap"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <button
          type="button"
          onClick={() => setActiveTab('list')}
          className={`tab-pill flex-1 min-w-[170px] sm:min-w-[200px] h-11 justify-center whitespace-nowrap text-center ${activeTab === 'list' ? 'tab-pill-active' : ''}`}
        >
          <Disc size={16} className="shrink-0" />
          <span className="whitespace-nowrap">กระบอก</span>
          <span className={`tab-pill-badge shrink-0 ${activeTab === 'list' ? 'bg-white/20 text-white' : ''}`}>
            {data.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('print_machine_tag')}
          className={`tab-pill flex-1 min-w-[170px] sm:min-w-[200px] h-11 justify-center whitespace-nowrap text-center ${
            activeTab === 'print_machine_tag'
              ? 'bg-emerald-600 text-white shadow-md shadow-emerald-500/30 scale-[1.02]'
              : ''
          }`}
        >
          <Tag size={16} className="shrink-0" />
          <span className="whitespace-nowrap">พิมพ์ Tack</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('print_tag')}
          className={`tab-pill flex-1 min-w-[170px] sm:min-w-[200px] h-11 justify-center whitespace-nowrap text-center ${
            activeTab === 'print_tag'
              ? 'bg-amber-600 text-white shadow-md shadow-amber-500/30 scale-[1.02]'
              : ''
          }`}
        >
          <Tag size={16} className="shrink-0" />
          <span className="whitespace-nowrap">พิมพ์ Tack Spare</span>
        </button>
      </div>

      {activeTab === 'print_machine_tag' ? (
        <CylinderMachineTagView
          cylinders={data}
          selectedCylinder={selectedTagCylinder}
          onSelectCylinder={setSelectedTagCylinder}
        />
      ) : activeTab === 'print_tag' ? (
        <CylinderTagView
          cylinders={data}
          selectedCylinder={selectedTagCylinder}
          onSelectCylinder={setSelectedTagCylinder}
        />
      ) : (
        <>
      {/* ── TOOLBAR ───────────────────────────────────────────── */}
      {isMobile ? (
        /* Mobile Collapsible Search & Filter Card (ADR-0002 / ADR-0017) */
        <div className="sticky top-0 z-20 -mx-3 px-3 py-1.5 bg-slate-50/95 dark:bg-slate-950/95 backdrop-blur-xl border-b border-slate-200/80 dark:border-slate-800/80 transition-colors space-y-1.5">
          {/* Row of Action Buttons (Placed ABOVE the search box, single row, 40% smaller) */}
          <CylinderActionButtons
            cols={cols}
            displayRows={displayRows}
            totalCount={data.length}
            onOpenBatchQr={() => setBatchQrOpen(true)}
            canAdd={canAdd}
            onOpenNew={openNew}
            canEdit={canEdit}
            onOpenSwap={openSwapWithLatestData}
            onOpenSwapCfg={() => setSwapCfgOpen(true)}
            openingSwap={openingSwap}
            loading={loading}
            onOpenMachineImport={() => setImportModalOpen(true)}
            unlinkedCount={importAnalysis.totalCandidates}
          />

          <div className="rounded-2xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800/90 shadow-2xs overflow-hidden transition-all">
            {/* Card Accordion Header */}
            <div className="flex items-center justify-between px-3.5 py-2 cursor-pointer select-none">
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
                    {data.length} กระบอก
                  </span>
                )}
                <div className="flex items-center gap-1.5 ml-auto shrink-0 pr-0.5">
                  {(hasActiveFilters || displayRows.length < data.length) && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation()
                        clearAllFilters()
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.stopPropagation()
                          clearAllFilters()
                        }
                      }}
                      className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 flex items-center gap-1 transition-colors px-2 py-0.5 rounded-md hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                      title="ล้างตัวกรองทั้งหมด"
                    >
                      <X size={11} />
                      <span>ล้าง</span>
                    </span>
                  )}
                  <div className="text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors p-1">
                    {isFilterOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </div>
                </div>
              </button>
            </div>

            {/* Collapsible Content */}
            {isFilterOpen && (
              <div
                data-testid="cylinders-mobile-filter-content"
                className="px-3 pb-3 pt-1 border-t border-slate-200/60 dark:border-slate-800/60 space-y-2.5 animate-fadeIn"
              >
                {/* Row 1: Search input (full width) + Refresh button */}
                <div className="flex items-center gap-2 pt-0.5">
                  <div className="flex-1 min-w-0">
                    <SearchInput
                      value={search}
                      onChange={setSearch}
                      placeholder={t('cyl_search')}
                      className="w-full"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={load}
                    disabled={loading}
                    className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-slate-500 active:scale-90 transition-transform flex-shrink-0 min-w-[40px] min-h-[40px] flex items-center justify-center shadow-2xs"
                    title={t('refresh')}
                    aria-label={t('refresh')}
                  >
                    <RefreshCw size={15} className={loading ? 'animate-spin text-blue-500' : ''} />
                  </button>
                </div>

                {/* Row 2: Multi-Select Filter Cards (Horizontal scroll on mobile) */}
                <CylindersFilterCards
                  isMobile={true}
                  totalCount={data.length}
                  sortOptions={sortOptions}
                  activeSortKey={filterSort.sort?.key || ''}
                  activeSortDir={filterSort.sort?.dir || 'asc'}
                  onToggleSort={toggleSort}
                  onSetSortDir={setSortDir}
                  statusStats={statusStats}
                  locationStats={locationStats}
                  typeStats={typeStats}
                  manufacturerStats={manufacturerStats}
                  diameterStats={diameterStats}
                  gaugeStats={gaugeStats}
                  machineRefStats={machineRefStats}
                  activeStatusFilters={activeStatusFilters}
                  activeLocationFilters={activeLocationFilters}
                  activeTypeFilters={activeTypeFilters}
                  activeManufacturerFilters={activeManufacturerFilters}
                  activeDiameterFilters={activeDiameterFilters}
                  activeGaugeFilters={activeGaugeFilters}
                  activeMachineRefFilters={activeMachineRefFilters}
                  toggleStatusFilter={toggleStatusFilter}
                  toggleLocationFilter={toggleLocationFilter}
                  toggleTypeFilter={toggleTypeFilter}
                  toggleManufacturerFilter={toggleManufacturerFilter}
                  toggleDiameterFilter={toggleDiameterFilter}
                  toggleGaugeFilter={toggleGaugeFilter}
                  toggleMachineRefFilter={toggleMachineRefFilter}
                  clearCategoryFilter={clearCategoryFilter}
                />

                {/* Row 3: Active Filter Notice & Reset */}
                {hasActiveFilters && (
                  <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-blue-50/60 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-900/60 text-[11px]">
                    <span className="text-blue-800 dark:text-blue-300 font-semibold truncate">
                      แสดง {displayRows.length} จาก {data.length} กระบอก
                    </span>
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="text-rose-600 dark:text-rose-400 font-bold hover:underline shrink-0 ml-2"
                    >
                      ล้างตัวกรอง
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Desktop & Tablet View */
        <div className="space-y-3">
          {/* Top Utility Action Buttons Row (Placed directly below menu tabs, matching Mobile) */}
          <div className="flex items-center justify-end gap-2 overflow-x-auto no-scrollbar py-0.5 select-none">
            <CylinderActionButtons
              cols={cols}
              displayRows={displayRows}
              totalCount={data.length}
              onOpenBatchQr={() => setBatchQrOpen(true)}
              canAdd={canAdd}
              onOpenNew={openNew}
              canEdit={canEdit}
              onOpenSwap={openSwapWithLatestData}
              onOpenSwapCfg={() => setSwapCfgOpen(true)}
              openingSwap={openingSwap}
              loading={loading}
              onOpenMachineImport={() => setImportModalOpen(true)}
              unlinkedCount={importAnalysis.totalCandidates}
            />
          </div>

          {/* Desktop & Tablet Unified Collapsible Filter Box */}
          <div
            data-testid="cylinders-desktop-unified-filter-box"
            className="rounded-2xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800/90 shadow-2xs overflow-hidden transition-all"
          >
            {/* Card Accordion Header */}
            <div className="flex items-center justify-between px-3.5 py-2.5 cursor-pointer select-none bg-slate-50/50 dark:bg-slate-800/40">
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
                    {data.length} กระบอก
                  </span>
                )}
                <div className="flex items-center gap-1.5 ml-auto shrink-0 pr-0.5">
                  {(hasActiveFilters || displayRows.length < data.length) && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation()
                        clearAllFilters()
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.stopPropagation()
                          clearAllFilters()
                        }
                      }}
                      className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 flex items-center gap-1 transition-colors px-2 py-0.5 rounded-md hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                      title="ล้างตัวกรองทั้งหมด"
                    >
                      <X size={11} />
                      <span>ล้าง</span>
                    </span>
                  )}
                  <div className="text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors p-1">
                    {isFilterOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </div>
                </div>
              </button>
            </div>

            {/* Collapsible Content */}
            {isFilterOpen && (
              <div
                data-testid="cylinders-desktop-filter-content"
                className="p-3.5 pt-3 border-t border-slate-200/60 dark:border-slate-800/60 space-y-3 animate-fadeIn"
              >
                {/* Row 1: Search & Desktop Actions */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex-1">
                    <SearchInput
                      value={search}
                      onChange={setSearch}
                      placeholder={t('cyl_search')}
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
                  </div>
                </div>

                {/* Row 2: CylindersFilterCards (Single row scroll) */}
                <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800">
                  <CylindersFilterCards
                  isMobile={false}
                  totalCount={data.length}
                  sortOptions={sortOptions}
                  activeSortKey={filterSort.sort?.key || ''}
                  activeSortDir={filterSort.sort?.dir || 'asc'}
                  onToggleSort={toggleSort}
                  onSetSortDir={setSortDir}
                  statusStats={statusStats}
                  locationStats={locationStats}
                  typeStats={typeStats}
                  manufacturerStats={manufacturerStats}
                  diameterStats={diameterStats}
                  gaugeStats={gaugeStats}
                  machineRefStats={machineRefStats}
                  activeStatusFilters={activeStatusFilters}
                  activeLocationFilters={activeLocationFilters}
                  activeTypeFilters={activeTypeFilters}
                  activeManufacturerFilters={activeManufacturerFilters}
                  activeDiameterFilters={activeDiameterFilters}
                  activeGaugeFilters={activeGaugeFilters}
                  activeMachineRefFilters={activeMachineRefFilters}
                  toggleStatusFilter={toggleStatusFilter}
                  toggleLocationFilter={toggleLocationFilter}
                  toggleTypeFilter={toggleTypeFilter}
                  toggleManufacturerFilter={toggleManufacturerFilter}
                  toggleDiameterFilter={toggleDiameterFilter}
                  toggleGaugeFilter={toggleGaugeFilter}
                  toggleMachineRefFilter={toggleMachineRefFilter}
                  clearCategoryFilter={clearCategoryFilter}
                />
              </div>

              {/* Row 4: Active Filter Notice & Reset */}
              {hasActiveFilters && (
                <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-blue-50/60 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-900/60 text-xs">
                  <span className="text-blue-800 dark:text-blue-300 font-semibold truncate">
                    แสดง {displayRows.length} จาก {data.length} กระบอก
                  </span>
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="text-rose-600 dark:text-rose-400 font-bold hover:underline shrink-0 ml-2 cursor-pointer"
                  >
                    ล้างตัวกรองทั้งหมด
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    )}

      {/* ── UNIFIED SUMMARY CARD (MACHINE REF & SPEC GROUP) ─────────────── */}
      <div className="card overflow-hidden border border-slate-200/90 dark:border-slate-800/90 shadow-2xs rounded-2xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-md">
        {/* Unified Card Header */}
        <div className="flex items-center justify-between px-3.5 py-2 bg-slate-50/80 dark:bg-slate-900/60 gap-2">
          <div className="flex items-center gap-1.5 sm:gap-2 flex-1 min-w-0 overflow-x-auto no-scrollbar py-0.5">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 shrink-0 whitespace-nowrap">
              <Layers size={14} className="text-blue-500 shrink-0" />
              <span>สเป็กเครื่อง</span>
            </span>
            <span className="px-1.5 py-0.5 rounded-full text-[8.5px] sm:text-[9px] font-bold tracking-tight bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20 font-mono shrink-0 whitespace-nowrap">
              {data.length} กระบอก · {inUseCount} เครื่องเดินงาน
            </span>
            {selectedMachineRef && (
              <button
                type="button"
                onClick={() => setSelectedMachineRef('')}
                className="px-2 py-0.5 rounded-full text-[8.5px] sm:text-[9px] font-bold bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95 whitespace-nowrap shrink-0"
                title="กดเพื่อล้างการกรองอ้างอิง"
              >
                <span className="whitespace-nowrap">อ้างอิง: <strong>{selectedMachineRef}</strong></span>
                <span className="text-amber-600 dark:text-amber-400 font-black text-xs shrink-0">✕</span>
              </button>
            )}
            {selectedGroup && (
              <button
                type="button"
                onClick={() => setSelectedGroup('')}
                className="px-2 py-0.5 rounded-full text-[8.5px] sm:text-[9px] font-bold bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95 whitespace-nowrap shrink-0"
                title="กดเพื่อล้างตัวกรองกลุ่มสเปกนี้"
              >
                <span className="whitespace-nowrap">สเปก: <strong>{selectedGroup.replace(/\|/g, ', ')}</strong></span>
                <span className="text-amber-600 dark:text-amber-400 font-black text-xs shrink-0">✕</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowUnifiedSummary((s) => !s)}
            className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 active:scale-95 transition-all flex items-center justify-center shadow-2xs cursor-pointer shrink-0 ml-1.5"
            title={showUnifiedSummary ? 'พับเก็บสรุป' : 'เปิดดูสรุป'}
            aria-label={showUnifiedSummary ? 'พับเก็บสรุป' : 'เปิดดูสรุป'}
            aria-expanded={showUnifiedSummary}
          >
            {showUnifiedSummary ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>

        {/* Unified Card Body */}
        {showUnifiedSummary && (
          <div className="p-3.5 space-y-4 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 animate-fadeIn">
            {/* Section 1: สรุปอ้างอิงกระบอก (In-use vs Spare) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Disc size={13} className="text-blue-500" />
                  <span>สรุปอ้างอิงกระบอก ({machineRefSummary.length} กลุ่ม)</span>
                </span>
                {selectedMachineRef && (
                  <span className="text-[10px] text-amber-600 dark:text-amber-400 font-medium">
                    คลิกการ์ดที่เลือกซ้ำเพื่อยกเลิก
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {machineRefSummary.map((item) => {
                  const isInUse = item.value.startsWith('In-use-')
                  const isSelected = selectedMachineRef === item.value
                  return (
                    <div
                      key={item.value}
                      onClick={() => handleToggleMachineRef(item.value)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleToggleMachineRef(item.value) }}
                      className={`card p-3 flex items-center justify-between cursor-pointer transition-all duration-150 select-none hover:scale-[1.02] active:scale-[0.98] ${
                        isSelected
                          ? isInUse
                            ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/40 ring-2 ring-blue-500/40 shadow-sm'
                            : 'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 ring-2 ring-emerald-500/40 shadow-sm'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-2xs'
                      }`}
                      title={isSelected ? `คลิกซ้ำเพื่อยกเลิกการกรอง ${item.value}` : `คลิกเพื่อกรองเฉพาะ ${item.value}`}
                    >
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{item.value}</span>
                          {isSelected && (
                            <span className={`w-2 h-2 rounded-full ${isInUse ? 'bg-blue-500' : 'bg-emerald-500'} animate-pulse`} />
                          )}
                        </div>
                        <div className="text-lg sm:text-xl font-black mt-0.5" style={{ color: 'var(--text-900)' }}>
                          {item.count.toLocaleString()}
                        </div>
                      </div>
                      <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center font-bold transition-transform ${
                        isSelected ? 'scale-110' : ''
                      } ${
                        isInUse
                          ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                          : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      }`}>
                        <Disc size={16} />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Divider */}
            <hr className="border-slate-100 dark:border-slate-800 my-1" />

            {/* Section 2: สรุปสเปกเครื่องเดินงาน (Type / Dia / Gauge) */}
            {summary.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Layers size={13} className="text-blue-500" />
                      <span>{specOnlyInUse ? 'สเปกเครื่องเดินงาน (In-use)' : 'สเปกกระบอกทั้งหมด (รวม Spare)'}</span>
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20">
                      {summary.length} กลุ่มสเปก
                    </span>
                  </div>

                  {/* Toggle Scope: In-use vs All */}
                  <div className="flex items-center rounded-lg p-0.5 bg-slate-200/70 dark:bg-slate-800 border border-slate-300/60 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => setSpecOnlyInUse(true)}
                      className={`px-2 py-0.5 text-[10.5px] font-bold rounded-md transition-all ${
                        specOnlyInUse
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                      title="สรุปเฉพาะกระบอกที่กำลังใช้งานบนเครื่องเดินงาน (In-use)"
                    >
                      เฉพาะ In-use ({inUseCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSpecOnlyInUse(false)}
                      className={`px-2 py-0.5 text-[10.5px] font-bold rounded-md transition-all ${
                        !specOnlyInUse
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                      title="สรุปกระบอกทั้งหมดในคลัง (รวม In-use และ Spare)"
                    >
                      ทั้งหมด ({data.length})
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
                  {summary.map((g) => {
                    const key = `${g.Type}|${g.Diameter}|${g.Gauge}`
                    const isSelected = selectedGroup === key
                    const typeLabel = g.Type === 'D' ? 'D' : g.Type === 'S' ? 'S' : (g.Type || '—')
                    const typeBadgeClass =
                      g.Type === 'D'
                        ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                        : g.Type === 'S'
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                        : 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300 border-amber-200 dark:border-amber-800'

                    return (
                      <div
                        key={key}
                        onClick={() => handleToggleGroup(key)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            handleToggleGroup(key)
                          }
                        }}
                        className={`p-2 rounded-xl border text-xs cursor-pointer select-none transition-all duration-150 flex items-center justify-between gap-1.5 ${
                          isSelected
                            ? 'bg-blue-500/15 border-blue-500 text-blue-700 dark:text-blue-300 ring-2 ring-blue-500 shadow-sm scale-[1.02]'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500 hover:bg-slate-100 dark:hover:bg-slate-800/90'
                        }`}
                        title={`คลิกเพื่อกรองเฉพาะกลุ่ม: ${typeLabel}, ${g.Diameter || '—'}", ${g.Gauge || '—'}G`}
                      >
                        <div className="min-w-0 pr-1 flex items-center gap-1.5 flex-wrap">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${typeBadgeClass}`}>
                            {typeLabel}
                          </span>
                          <span className="font-mono font-bold text-slate-800 dark:text-slate-200 text-xs whitespace-nowrap">
                            {g.Diameter || '—'}" · {g.Gauge || '—'}G
                          </span>
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          <span className="text-[11px] font-bold text-slate-400">=</span>
                          <span className={`px-1.5 py-0.5 rounded-md font-mono font-extrabold text-[11px] flex items-center gap-0.5 flex-shrink-0 ${
                            isSelected
                              ? 'bg-blue-600 text-white'
                              : 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20'
                          }`}>
                            <span>{g.count}</span>
                            <span className="text-[9px] font-bold opacity-80">{specOnlyInUse ? 'เครื่อง' : 'ตัว'}</span>
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── DATA PRESENTATION (Tri-View ADR-0002) ────────────────── */}
      {/* 1. Mobile View: Single Column Rich Card List + FAB */}
      {isMobile && (
        <CylindersMobileView
          loading={loading}
          t={t}
          displayRows={displayRows}
          canEdit={canEdit}
          canDelete={canDelete}
          setDetailRec={setDetailRec}
          setPdfItem={setPdfItem}
          openQR={openQR}
          openEdit={openEdit}
          del={del}
          setPreviewImageModal={setPreviewImageModal}
          setHistoryTarget={setHistoryTarget}
          setSelectedTagCylinder={setSelectedTagCylinder}
          setActiveTab={setActiveTab}
          canAdd={canAdd}
          openNew={openNew}
        />
      )}

      {/* 2. Tablet View: 2-Column Responsive Card Grid */}
      {isTablet && (
        <div className="space-y-3">
          {loading && (
            <div className="text-center py-16 text-slate-400">
              <RefreshCw size={24} className="animate-spin mx-auto mb-2 opacity-50 text-blue-500" />
              <span>{t('loading')}</span>
            </div>
          )}
          {!loading && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {displayRows.map((c, i) => (
                <CylinderCard
                  key={c._id || c.id || i}
                  c={c}
                  canEdit={canEdit}
                  canDelete={canDelete}
                  onDetail={setDetailRec}
                  onPdf={setPdfItem}
                  onQr={openQR}
                  onEdit={openEdit}
                  onDelete={(id) => del(id)}
                  onPreviewImage={setPreviewImageModal}
                  onHistory={setHistoryTarget}
                  onPrintMachineTag={(cyl) => { setSelectedTagCylinder(cyl); setActiveTab('print_machine_tag'); }}
              onPrintTag={(cyl) => { setSelectedTagCylinder(cyl); setActiveTab('print_tag'); }}
                />
              ))}
            </div>
          )}
          {!loading && !displayRows.length && (
            <div className="card p-10 text-center text-slate-400 border border-dashed border-slate-200 dark:border-slate-800">
              <Disc size={32} className="mx-auto mb-2 opacity-40 text-slate-400" />
              <p className="font-semibold text-slate-600 dark:text-slate-400">{t('no_data')}</p>
            </div>
          )}
        </div>
      )}

      {/* 3. Desktop View: Full Data Table */}
      <CylindersTable isDesktop={isDesktop} displayRows={displayRows} cols={cols} loading={loading} canEdit={canEdit} canDelete={canDelete} setDetailRec={setDetailRec} setHistoryTarget={setHistoryTarget} setPdfItem={setPdfItem} openQR={openQR} openEdit={openEdit} del={del} setSelectedTagCylinder={setSelectedTagCylinder} setActiveTab={setActiveTab} t={t} />

        </>
      )}

      {/* ── DETAIL DRAWER ─────────────────────────────────────── */}
      <DetailDrawer
        open={!!detailRec}
        onClose={() => setDetailRec(null)}
        title={detailRec?.Serial_NOW}
        subtitle={detailRec?.Location ? `ตำแหน่ง: ${detailRec.Location}` : ''}
        icon={Disc}
        accentColor="#2563eb"
        badge={detailRec && <StatusBadge value={detailRec.Status_Now || 'STANDARD'} />}
        canEdit={canEdit}
        canDelete={canDelete}
        onPdf={() => setPdfItem(detailRec)}
        onEdit={() => openEdit(detailRec)}
        onDelete={async () => {
          const deleted = await del(detailRec._id || detailRec.id)
          if (deleted) setDetailRec(null)
        }}
        extraActions={detailRec && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSelectedTagCylinder(detailRec)
                setActiveTab('print_machine_tag')
                setDetailRec(null)
              }}
              className="btn-outline text-xs flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
              title="พิมพ์ Tack (เครื่องปัจจุบัน 20x7cm)"
            >
              <Tag size={13} />
              <span>พิมพ์ Tack</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedTagCylinder(detailRec)
                setActiveTab('print_tag')
                setDetailRec(null)
              }}
              className="btn-outline text-xs flex items-center gap-1.5 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800 hover:bg-amber-50 dark:hover:bg-amber-950/40"
              title="พิมพ์ Tack Spare (A4 แนวนอน)"
            >
              <Tag size={13} />
              <span>พิมพ์ Tack Spare</span>
            </button>
            <button
              type="button"
              onClick={() => setHistoryTarget(detailRec)}
              className="btn-outline text-xs flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40"
              title="ดูประวัติการเปลี่ยน/สลับกระบอก"
            >
              <History size={13} />
              <span>ประวัติ</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setQrRec(detailRec)
                setDetailRec(null)
              }}
              className="btn-outline text-xs flex items-center gap-1.5"
            >
              <QrCode size={13} />
              <span>QR Code</span>
            </button>
          </div>
        )}
        groups={detailRec ? [
          {
            label: t('dr_general_info'),
            fields: [
              { label: t('cyl_th_serial_now'), value: detailRec.Serial_NOW, mono: true },
              { label: t('cyl_th_serial_old'), value: detailRec.Serial_OLD, mono: true },
              { label: t('cyl_th_standard'), value: detailRec.Standard },
              { label: t('cyl_th_loc'), value: detailRec.Location },
              { label: t('cyl_th_newmc'), value: detailRec.NewMC },
              { label: t('cyl_th_machine_ref'), value: detailRec.Machine_Ref },
              ...(getCylinderImageUrl(detailRec) ? [{
                label: 'รูปถ่ายกระบอกเข็ม',
                full: true,
                node: (
                  <div className="pt-1">
                    <ImageThumbnail
                      url={getCylinderImageUrl(detailRec)}
                      alt={`กระบอก ${detailRec.Serial_NOW}`}
                      size={48}
                      onClick={() => setPreviewImageModal({ url: getCylinderImageUrl(detailRec), title: `กระบอก ${detailRec.Serial_NOW}` })}
                    />
                  </div>
                ),
              }] : []),
            ].filter((f) => f && (f.node || f.value)),
          },
          {
            label: t('dr_specs'),
            fields: [
              { label: t('cyl_th_type'), value: detailRec.Type },
              { label: t('cyl_th_mfr'), value: detailRec.Manufacturer },
              { label: t('cyl_th_feeder'), value: detailRec.Feeder },
              { label: t('cyl_th_dia'), value: detailRec.Diameter ? `${detailRec.Diameter}"` : null },
              { label: t('cyl_th_gauge'), value: detailRec.Gauge ? `${detailRec.Gauge}G` : null },
              { label: t('cyl_th_needle'), value: detailRec.Needle },
            ].filter((f) => f.value),
          },
          {
            label: 'ประวัติการเปลี่ยน / สลับกระบอก',
            single: true,
            fields: [
              {
                label: 'ประวัติการใช้งาน',
                full: true,
                node: (
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/40 text-xs">
                    <div className="flex items-center gap-2">
                      <History size={14} className="text-indigo-600 dark:text-indigo-400" />
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        ตรวจสอบประวัติการสลับ/ย้ายเครื่องย้อนหลัง
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setHistoryTarget(detailRec)}
                      className="btn-outline text-[11px] py-1 px-2.5 text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 flex items-center gap-1 font-bold"
                    >
                      <History size={11} />
                      <span>เปิดดูไทม์ไลน์</span>
                    </button>
                  </div>
                ),
              },
            ],
          },
          {
            label: t('remark'),
            single: true,
            fields: [
              { label: t('remark'), value: stripCylinderImageMeta(detailRec.Comment), full: true },
            ].filter((f) => f.value),
          },
          {
            label: t('dr_updated'),
            fields: [
              {
                label: t('field_updated_at'),
                value: formatSafeDate(detailRec.updated_at, 'dd/MM/yyyy HH:mm', null),
              },
            ].filter((f) => f.value),
          },
        ].filter((g) => g.fields.length > 0) : []}
      />

      {/* ── Batch QR Modal ── */}
      <BatchQRModal
        open={batchQrOpen}
        onClose={() => setBatchQrOpen(false)}
        cylinders={data}
      />

      {/* ── QR Modal ── */}
      <CylinderQRModal
        open={!!qrRec}
        onClose={() => setQrRec(null)}
        cylinder={qrRec}
      />

      {/* ── Swap Cylinder Modals ── */}
      <SwapCylinderModal
        open={swapOpen}
        onClose={() => setSwapOpen(false)}
        data={data}
        onSwap={handleSwap}
      />
      <SwapSettingsModal
        open={swapCfgOpen}
        onClose={() => setSwapCfgOpen(false)}
      />

      {/* ── ADD / EDIT MODAL ──────────────────────────────────── */}
      <CylinderEditModal modal={modal} setModal={setModal} form={form} setForm={setForm} saving={saving} uploadingImage={uploadingImage} submit={submit} handleFieldChange={handleFieldChange} handleSelectMachineToImport={handleSelectMachineToImport} selectedImportMcKey={selectedImportMcKey} setSelectedImportMcKey={setSelectedImportMcKey} machineOptions={machineOptions} unlinkedMachines={unlinkedMachines} onPickImageFile={onPickImageFile} t={t} />

      {/* ── MACHINE IMPORT MODAL ─────────────────────────────── */}
      <CylinderMachineImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        analysis={importAnalysis}
        onConfirmImport={handleBatchImportCylinders}
        importing={importingBatch}
      />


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
          {...generateCylinderPdfProps(pdfItem, { machines })}
        />
      )}

      {/* ── CYLINDER HISTORY MODAL ─────────────────────────── */}
      <CylinderHistoryModal
        open={!!historyTarget}
        onClose={() => setHistoryTarget(null)}
        cylinder={historyTarget}
        machineCode={historyTarget?.NewMC || ''}
        auditLogs={auditLogs}
        cylinders={data}
      />
    </div>
  )
}
