import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { NeedleKpiCards } from './needleKpiCards.jsx'
import { NeedleActivityStrip } from './needleActivityStrip.jsx'
import { NeedleModals } from './needleModals.jsx'
import { SpareRequestRow } from './spareRequestRow.jsx'
import { NeedleToolbar } from './needleToolbar.jsx'
import {
  Layers, Package, ScrollText, AlertTriangle,
  ArrowDownLeft, ArrowUpRight, SlidersHorizontal, Trash2,
  Search, ChevronRight, X, RotateCw, RotateCcw, Download, PlusCircle, ArrowLeftRight,
  Edit3, History, Camera, Upload, ZoomIn, ZoomOut, RefreshCw, Check, Sparkles, MapPin,
  ChevronDown, Image as ImageIcon, Cloud, ExternalLink, CheckCircle, QrCode
} from 'lucide-react'
import { useRealtimeTables } from '../../api/realtimeSync'
import { useToast } from '../../components/ui/Toast'
import { isMissingRowErrorStrict } from '../../utils/inventory'
import { useAuth } from '../../contexts/AuthContext'
import usePagePerms from '../../hooks/usePagePerms'
import {
  classifyNeedleAction,
  needleActionLabel,
  needleActionBadgeClass,
  sumNeedleLedger,
  VOID_ACTION_LABEL,
  isReversibleLedgerAction,
  findVoidEntry,
  buildVoidLedgerEntry,
  needleStatusForQuantity,
  formatSignedQty,
  isQrSpareLedgerAction,
  matchSpareRequestForLedgerLog,
  formatSpareTracksList,
  isInSystemIssuedItem,
  getInSystemIssuedItems,
  doesLedgerLogBelongToSpareRequest,
  resolveSpareLedgerDisplayMeta,
  formatLocalDateYMD,
  buildSpareReturnLogId,
  findSpareReturnLog,
} from '../../utils/needleLedger'
import {
  NeedleSetAPI, NeedleHistoryAPI, SpareNeedleRequestAPI, normalizeNeedleLog
} from '../../api/entities'
import { uploadMedia } from '../../modules/media/mediaUploader'
import { getDirectImageUrl, isGoogleDriveUrl, getImageFallbackUrls, extractImageUrl, getFullResolutionImageUrl } from '../../utils/imageUrlUtils'
import { formatNeedleStockFileName, isLowStockQuantity } from '../../utils/needleStockUtils'
import { StockTransactionModal, NeedleImage, NEEDLE_IMAGE_FOLDER } from './StockTransactionModal'
import { NeedleStockTabs } from './needleStockTabs.jsx'
import { SpareNeedleMonthlySummary } from './SpareNeedleMonthlySummary.jsx'
import TrackNeedleConfigModal from '../../components/repair/TrackNeedleConfigModal'
import GrozNeedleReferenceModal from '../../components/repair/GrozNeedleReferenceModal'


export default function NeedleStock() {
  const toast = useToast()
  const { user } = useAuth()
  const { canAdd, canEdit, canDelete } = usePagePerms('needlestock')

  // Main state
  const [needleSets, setNeedleSets] = useState([])
  const [historyLogs, setHistoryLogs] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  // Navigation & View state
  const [activeTab, setActiveTab] = useState('inventory') // 'inventory' | 'ledger' | 'spare_requests'
  const [viewMode, setViewMode] = useState('grid') // 'grid' | 'table'

  // Spare Requests State
  const [spareRequests, setSpareRequests] = useState([])
  const [spareFilterStatus, setSpareFilterStatus] = useState('ALL') // 'ALL' | 'PENDING' | 'PREPARED' | 'COMPLETED'
  const [spareSearchQuery, setSpareSearchQuery] = useState('')
  const [prepareModalOpen, setPrepareModalOpen] = useState(false)
  const [selectedSpareReq, setSelectedSpareReq] = useState(null)
  const [keeperConfigModalOpen, setKeeperConfigModalOpen] = useState(false)
  const [trackConfigModalOpen, setTrackConfigModalOpen] = useState(false)
  const [grozRefModalOpen, setGrozRefModalOpen] = useState(false)
  const [createSpareModalOpen, setCreateSpareModalOpen] = useState(false)
  const [editSpareModalOpen, setEditSpareModalOpen] = useState(false)
  const [selectedEditReq, setSelectedEditReq] = useState(null)
  const [deleteConfirmModalOpen, setDeleteConfirmModalOpen] = useState(false)
  const [deleteAckReturned, setDeleteAckReturned] = useState(false)

  // Ledger reversal (ยกเลิกรายการ + คืนยอด)
  const [voidTarget, setVoidTarget] = useState(null)
  const [voidReason, setVoidReason] = useState('')
  const [voidSaving, setVoidSaving] = useState(false)
  const [selectedDeleteReq, setSelectedDeleteReq] = useState(null)
  const [deleteLoading, setDeleteLoading] = useState(false)
  const voidLockRef = useRef(false)
  const deleteLockRef = useRef(false)

  // Inventory Filters (Default: เกรด B ที่พร้อมใช้งาน คงเหลือ > 0)
  const [searchQuery, setSearchQuery] = useState('')
  const [filterLocation, setFilterLocation] = useState('')
  const [filterGrade, setFilterGrade] = useState('เกรด B')
  const [onlyReadyGradeB, setOnlyReadyGradeB] = useState(true)
  const [filterMachineType, setFilterMachineType] = useState('')
  const [filterGauge, setFilterGauge] = useState('')
  const [onlyLowStock, setOnlyLowStock] = useState(false)

  // Ledger Filters
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState('all') // 'all' | 'qr_spare' | 'in' | 'out' | 'adjust' | 'scrap'
  const [ledgerSearchQuery, setLedgerSearchQuery] = useState('')

  // Modals state
  const [stockModalOpen, setStockModalOpen] = useState(false)
  const [currentStockSet, setCurrentStockSet] = useState(null)

  const [addModalOpen, setAddModalOpen] = useState(false)
  const [updateModalOpen, setUpdateModalOpen] = useState(false)
  const [currentUpdateSet, setCurrentUpdateSet] = useState(null)

  const [historyModalOpen, setHistoryModalOpen] = useState(false)
  const [currentHistorySet, setCurrentHistorySet] = useState(null)

  const [galleryModalOpen, setGalleryModalOpen] = useState(false)
  const [galleryImages, setGalleryImages] = useState([])
  const [galleryTitle, setGalleryTitle] = useState('')
  const [gallerySubtitle, setGallerySubtitle] = useState('')
  const [activeGalleryIndex, setActiveGalleryIndex] = useState(0)
  const [galleryZoom, setGalleryZoom] = useState(1)
  const [currentGallerySet, setCurrentGallerySet] = useState(null)

  // Auto-learning combobox store
  const [comboboxStore, setComboboxStore] = useState({
    machineId: new Set(['MC-01', 'MC-02', 'MC-03', 'MC-04', 'MC-05']),
    needleModel: new Set(['WO 146.41 G 01', 'WO 146.41 G 02', 'VO 104.41 G 01']),
    brand: new Set(['GROZ-BECKERT', 'MAYER&CIE', 'TERROT', 'SAMSUNG']),
    conditionDetail: new Set(['สมบูรณ์', 'สึกหรอปานกลาง', 'ตะของอเล็กน้อย', 'ปลายเข็มทู่', 'ชำรุดหนัก']),
    technician: new Set(['tuk', 'ช่างตั๊ก', 'ช่างหนึ่ง', 'ช่างเอก']),
    stockDetail: new Set(['PM', 'SPARE']),
  })

  // Load Data
  const loadData = async (isManual = false, { silent = false } = {}) => {
    try {
      if (isManual) setRefreshing(true)
      else if (!silent) setLoading(true)

      const [setsData, logsData, spareData] = await Promise.all([
        NeedleSetAPI.list(),
        NeedleHistoryAPI.list(),
        SpareNeedleRequestAPI.list(),
      ])

      const validSets = Array.isArray(setsData) ? setsData : []
      if (validSets.length > 0 && typeof window !== 'undefined') {
        try { localStorage.setItem('txops_needle_sets_initialized', '1') } catch {}
      }

      setNeedleSets(validSets)
      setHistoryLogs(Array.isArray(logsData) ? logsData : [])
      setSpareRequests(Array.isArray(spareData) ? spareData : [])

      // Seed combobox store from loaded sets
      setComboboxStore(prev => {
        const next = {
          machineId: new Set(prev.machineId),
          needleModel: new Set(prev.needleModel),
          brand: new Set(prev.brand),
          conditionDetail: new Set(prev.conditionDetail),
          technician: new Set(prev.technician),
          stockDetail: new Set(prev.stockDetail),
        }
        validSets.forEach(s => {
          if (s.machineId) next.machineId.add(s.machineId)
          if (s.needleModel) next.needleModel.add(s.needleModel)
          if (s.brand) next.brand.add(s.brand)
          if (s.conditionDetail) next.conditionDetail.add(s.conditionDetail)
          if (s.inspector) next.technician.add(s.inspector)
        })
        return next
      })

      if (isManual) toast.success('รีเฟรชข้อมูลสต็อกเข็มสำเร็จ')
    } catch (err) {
      console.error('Failed to load needle stock data:', err)
      if (!silent) toast.error('ไม่สามารถโหลดข้อมูลสต็อกเข็มได้: ' + err.message)
    } finally {
      if (!silent) setLoading(false)
      setRefreshing(false)
    }
  }

  useRealtimeTables(['needle_sets', 'needle_history_logs', 'spare_needle_requests', 'appconfigs'], () => {
    loadData(false, { silent: true })
  })

  useEffect(() => {
    loadData()
  }, [])

  // Auto-learn helper
  const learnValues = (obj) => {
    setComboboxStore(prev => {
      const next = { ...prev }
      if (obj.machineId && obj.machineId.trim()) next.machineId = new Set([...prev.machineId, obj.machineId.trim()])
      if (obj.targetMachine && obj.targetMachine.trim()) next.machineId = new Set([...prev.machineId, obj.targetMachine.trim()])
      if (obj.needleModel && obj.needleModel.trim()) next.needleModel = new Set([...prev.needleModel, obj.needleModel.trim()])
      if (obj.brand && obj.brand.trim()) next.brand = new Set([...prev.brand, obj.brand.trim()])
      if (obj.conditionDetail && obj.conditionDetail.trim()) next.conditionDetail = new Set([...prev.conditionDetail, obj.conditionDetail.trim()])
      if (obj.technician && obj.technician.trim()) next.technician = new Set([...prev.technician, obj.technician.trim()])
      if (obj.inspector && obj.inspector.trim()) next.technician = new Set([...prev.technician, obj.inspector.trim()])
      if (obj.stockDetail && obj.stockDetail.trim()) next.stockDetail = new Set([...prev.stockDetail, obj.stockDetail.trim()])
      return next
    })
  }

  // Reverse a manual stock movement from the ledger (คืนยอด + เก็บบันทึกเดิมไว้)
  const handleConfirmVoidLedger = async () => {
    if (!canEdit) return
    if (voidLockRef.current || voidSaving) return
    const log = voidTarget
    if (!log) return
    if (!voidReason.trim()) {
      toast.warning('กรุณาระบุเหตุผล', 'ต้องระบุเหตุผลในการยกเลิกรายการ เพื่อให้ตรวจสอบย้อนหลังได้')
      return
    }
    if (!isReversibleLedgerAction(log.actionType)) {
      toast.warning('ยกเลิกไม่ได้', 'รายการนี้ต้องยกเลิกผ่านใบเบิก (ลบใบเบิกเพื่อคืนสต็อกอัตโนมัติ)')
      return
    }
    if (findVoidEntry(historyLogs, log.logId || log.id)) {
      toast.warning('รายการนี้ถูกยกเลิกไปแล้ว', 'ไม่สามารถยกเลิกซ้ำได้')
      return
    }

    voidLockRef.current = true
    setVoidSaving(true)
    try {
      let latestLogs = historyLogs
      try {
        const fetchedLogs = await NeedleHistoryAPI.list()
        if (Array.isArray(fetchedLogs)) {
          latestLogs = fetchedLogs
          setHistoryLogs(fetchedLogs)
        }
      } catch {}
      if (findVoidEntry(latestLogs, log.logId || log.id)) {
        toast.warning('รายการนี้ถูกยกเลิกไปแล้ว', 'ไม่สามารถยกเลิกซ้ำได้')
        return
      }

      let setRecord = undefined
      try { setRecord = await NeedleSetAPI.getById(log.setId) } catch {}
      if (setRecord === undefined) {
        setRecord = needleSets.find((x) => x.id === log.setId || x.setId === log.setId) || null
      }
      if (!setRecord) {
        toast.error('ไม่พบชุดเข็ม', `ไม่พบชุด ${log.setId} ในคลัง — ยกเลิกรายการไม่ได้`)
        return
      }

      const entry = buildVoidLedgerEntry({
        log,
        set: setRecord,
        technician: user?.full_name || user?.username || 'ผู้ดูแลสต็อก',
        reason: voidReason.trim(),
      })

      const nextStatus = needleStatusForQuantity(entry.balanceAfter)
      const voidLiveQty = parseInt(setRecord.quantity, 10) || 0

      // The marker is written before the stock CAS: its deterministic id is the
      // cross-tab claim (the PK rejects a duplicate), so a losing tab aborts
      // here and can never reverse stock a second time.
      let markerCreated = false
      try {
        await NeedleHistoryAPI.create(entry)
        markerCreated = true
      } catch (markerErr) {
        // The re-read is authoritative: a marker for this log means another tab
        // won (or a partial create landed its row before failing).
        const latest = await NeedleHistoryAPI.list().catch(() => null)
        if (latest && findVoidEntry(latest, log.logId || log.id)) {
          setHistoryLogs(latest)
          console.warn(`Void marker ${entry.id} already exists; leaving it untouched. If it is stale, remove it manually before retrying.`)
          toast.warning('รายการนี้ถูกยกเลิกไปแล้ว', 'ไม่สามารถยกเลิกซ้ำได้')
          return
        }
        console.error(`Void marker ${entry.id} was not created; if it exists it must be removed before retrying:`, markerErr)
        throw markerErr
      }

      try {
        const voidSetUpdatedAt = setRecord.updated_at || setRecord.Updated_At || undefined
        await NeedleSetAPI.updateStockCas({
          id: setRecord.id || setRecord.setId,
          expectedQty: voidLiveQty,
          nextQty: entry.balanceAfter,
          fields: {
            ...setRecord,
            quantity: entry.balanceAfter,
            Quantity: entry.balanceAfter,
            status: nextStatus,
            Status: nextStatus,
          },
          ...(voidSetUpdatedAt ? { expectedUpdatedAt: voidSetUpdatedAt } : {}),
        })
      } catch (casErr) {
        // Only this attempt's marker is removed, and only when the CAS definitely
        // did not apply, so a later retry can void again with the same
        // deterministic id. A NEEDLE_STOCK_CONFLICT is a definite loss, but any
        // other CAS error is ambiguous: the write may have committed before the
        // response was lost, so re-read the set and remove the marker only when
        // the live quantity still equals the pre-void quantity. Never delete the
        // marker after a successful CAS: stock would stay reversed without its
        // ledger row.
        const canRemoveMarker = markerCreated && typeof NeedleHistoryAPI.deleteManyByIds === 'function'
        const removeMarker = async (reason) => {
          await NeedleHistoryAPI.deleteManyByIds([entry.id]).catch((cleanupErr) => {
            console.error(`Failed to remove the void marker ${entry.id} (${reason}); remove it manually before retrying:`, cleanupErr)
          })
        }
        let definitelyLost = casErr?.code === 'NEEDLE_STOCK_CONFLICT'
        let ambiguousReason = ''
        if (canRemoveMarker && !definitelyLost) {
          try {
            const liveSet = await NeedleSetAPI.getById(setRecord.id || setRecord.setId)
            const rawLiveQty = liveSet ? (liveSet.quantity ?? liveSet.Quantity) : null
            const liveQty = rawLiveQty === null || rawLiveQty === undefined || rawLiveQty === ''
              ? null
              : (parseInt(rawLiveQty, 10) || 0)
            if (liveSet && liveQty !== null && liveQty === voidLiveQty) {
              definitelyLost = true
            } else {
              ambiguousReason = liveSet && liveQty !== null
                ? `live quantity ${liveQty} differs from the pre-void quantity ${voidLiveQty}`
                : 'the live set could not be read'
            }
          } catch (readErr) {
            ambiguousReason = `the live set could not be read (${readErr?.message || readErr})`
          }
        }
        if (canRemoveMarker && definitelyLost) {
          await removeMarker(casErr?.code === 'NEEDLE_STOCK_CONFLICT' ? 'stock CAS conflict' : 'stock CAS did not apply')
        } else if (canRemoveMarker) {
          console.error(`Void marker ${entry.id} was kept because the stock CAS outcome is unknown (${ambiguousReason}); inspect the set before removing it manually.`, casErr)
        }
        throw casErr
      }

      setNeedleSets((prev) => prev.map((x) => (
        (x.id === setRecord.id || x.setId === setRecord.setId)
          ? { ...x, quantity: entry.balanceAfter, Quantity: entry.balanceAfter, status: nextStatus, Status: nextStatus }
          : x
      )))
      setHistoryLogs((prev) => [entry, ...prev])
      setVoidTarget(null)
      setVoidReason('')
      toast.success('ยกเลิกรายการสำเร็จ', `คืนยอด ${Math.abs(entry.qtyChange).toLocaleString()} เล่ม → คงเหลือ ${entry.balanceAfter.toLocaleString()} เล่ม`)
      loadData(true)
    } catch (err) {
      console.error('Void ledger entry error:', err)
      toast.error('ยกเลิกรายการไม่สำเร็จ', err.message || String(err))
    } finally {
      voidLockRef.current = false
      setVoidSaving(false)
    }
  }

  const SPARE_DELETE_CLAIM_TTL_MS = 2 * 60 * 1000
  const spareReturnMarkerKey = (reqId, setId) => `txops_spare_return_pending:${reqId}:${setId}`
  const readSpareReturnMarker = (reqId, setId) => {
    try {
      const raw = localStorage.getItem(spareReturnMarkerKey(reqId, setId))
      return raw ? JSON.parse(raw) : null
    } catch { return null }
  }
  const writeSpareReturnMarker = (reqId, setId, marker) => {
    try { localStorage.setItem(spareReturnMarkerKey(reqId, setId), JSON.stringify(marker)) } catch {}
  }
  const clearSpareReturnMarker = (reqId, setId) => {
    try { localStorage.removeItem(spareReturnMarkerKey(reqId, setId)) } catch {}
  }
  const SPARE_RETURN_SERVER_TAG = '__SPARE_RETURN_PENDING__:'
  const parseServerReturnMarkers = (issuerComment) => {
    const text = String(issuerComment || '')
    const idx = text.indexOf(SPARE_RETURN_SERVER_TAG)
    if (idx < 0) return { original: text, pending: {} }
    try {
      const parsed = JSON.parse(text.slice(idx + SPARE_RETURN_SERVER_TAG.length))
      return {
        original: typeof parsed?.original === 'string' ? parsed.original : '',
        pending: parsed?.pending && typeof parsed.pending === 'object' ? parsed.pending : {},
      }
    } catch {
      return { original: text, pending: {} }
    }
  }
  const encodeServerReturnMarkers = (original, pending) => {
    const keys = pending && typeof pending === 'object' ? Object.keys(pending) : []
    if (keys.length === 0) return original || ''
    return `${SPARE_RETURN_SERVER_TAG}${JSON.stringify({ original: original || '', pending })}`
  }

  // Handle Delete Spare Needle Request (with Automatic Stock Refund)
  const handleConfirmDeleteSpareRequest = async () => {
    if (!canDelete || !canEdit) return
    if (deleteLockRef.current || deleteLoading || !selectedDeleteReq) return
    const initialReq = selectedDeleteReq
    deleteLockRef.current = true
    setDeleteLoading(true)
    const setRollbacks = []
    const createdLogIds = []
    let claimApplied = false
    let claimVersionAfter = null
    let requestDeleted = false
    let originalClaimStatus = ''
    let originalIssuerComment = ''
    let serverPendingMarkers = {}
    let serverMarkersDirty = false
    let nonStockLogSnapshot = []
    let req = initialReq
    try {
      let storedUpdatedAt
      const fetchLiveReq = SpareNeedleRequestAPI?.getById || SpareNeedleRequestAPI?.get
      if (typeof fetchLiveReq === 'function') {
        const liveResult = await fetchLiveReq(initialReq.id, { withMeta: true }).catch(() => null)
        const liveReq = liveResult?.record ?? liveResult
        storedUpdatedAt = liveResult?.record ? liveResult.storedUpdatedAt : undefined
        if (!liveReq) {
          toast.warning('ไม่พบใบเบิกเข็ม', 'รายการนี้อาจถูกลบไปแล้ว')
          setDeleteConfirmModalOpen(false)
          setSelectedDeleteReq(null)
          loadData(true)
          return
        }
        req = liveReq
      }

      const claimVersion = storedUpdatedAt !== undefined ? storedUpdatedAt : req.updated_at
      if (String(req.status || '').trim().toUpperCase() === 'DELETING') {
        const claimTimeSource = claimVersion || req.prepared_at || req.created_at || req.acknowledged_at
        const claimedAtMs = claimTimeSource ? Date.parse(String(claimTimeSource)) : NaN
        const isStaleClaim = Number.isFinite(claimedAtMs)
          && (Date.now() - claimedAtMs >= SPARE_DELETE_CLAIM_TTL_MS)
        if (!isStaleClaim) {
          toast.warning('ใบเบิกนี้กำลังถูกลบโดยผู้ใช้อื่น', 'กรุณารอสักครู่แล้วโหลดใหม่ก่อนลองอีกครั้ง')
          setDeleteConfirmModalOpen(false)
          setSelectedDeleteReq(null)
          loadData(true)
          return
        }
        req = {
          ...req,
          status: req.acknowledged_at
            ? 'COMPLETED'
            : (req.prepared_at || (Array.isArray(req.issued_items) && req.issued_items.length > 0)
                ? 'PREPARED'
                : 'PENDING'),
        }
      }

      const issuedItems = Array.isArray(req.issued_items) ? req.issued_items : []
      const inSystemItems = getInSystemIssuedItems(issuedItems)

      // A request the technician already received (COMPLETED) means the needles are
      // physically on the machine — refunding them without a real return would
      // overstate the store stock, so the keeper has to confirm the return first.
      if (req.status === 'COMPLETED' && inSystemItems.length > 0 && !deleteAckReturned) {
        toast.warning('ต้องยืนยันการรับคืนก่อน', 'ใบเบิกนี้ช่างรับเข็มไปแล้ว — ต้องติ๊กยืนยันว่ารับเข็มคืนจากช่างแล้วก่อนจึงจะคืนสต็อกได้')
        return
      }

      // Claim the request (CAS on its live updated_at) before any stock or log
      // write. The DELETING status makes the claim exclusive even for a tab
      // that starts after this bump and reads the new updated_at.
      originalClaimStatus = req.status
      if (claimVersion) {
        try {
          const claimed = await SpareNeedleRequestAPI.update(req.id, {
            status: 'DELETING',
            expectedUpdatedAt: claimVersion,
          })
          claimApplied = true
          claimVersionAfter = claimed?.updated_at ?? null
          if (claimed) {
            req = String(claimed.status || '').trim().toUpperCase() === 'DELETING'
              ? { ...req, ...claimed, status: originalClaimStatus }
              : { ...req, ...claimed }
          }
        } catch (e) {
          if (e?.code === 'SPARE_REQUEST_CLAIM_CONFLICT') {
            toast.warning('ใบเบิกนี้กำลังถูกลบโดยผู้ใช้อื่น', 'กรุณารอสักครู่แล้วโหลดใหม่ก่อนลองอีกครั้ง')
            setDeleteConfirmModalOpen(false)
            setSelectedDeleteReq(null)
            loadData(true)
            return
          }
          throw e
        }
      } else {
        // Legacy row with no stored version: keep the live-read guard instead of
        // fabricating a version normalize() invented locally.
        console.warn('SpareNeedleRequest: stored updated_at is empty; skipping the atomic claim on delete', { id: req.id })
      }

      const parsedServerMarkers = parseServerReturnMarkers(req?.issuer_comment)
      originalIssuerComment = parsedServerMarkers.original
      serverPendingMarkers = { ...parsedServerMarkers.pending }
      const persistServerMarkers = async () => {
        if (!claimApplied || !req?.id) return
        const nextComment = encodeServerReturnMarkers(originalIssuerComment, serverPendingMarkers)
        const updated = await SpareNeedleRequestAPI.update(req.id, {
          issuer_comment: nextComment,
          ...(claimVersionAfter ? { expectedUpdatedAt: claimVersionAfter } : {}),
        })
        if (updated?.updated_at) claimVersionAfter = updated.updated_at
        req = { ...req, issuer_comment: nextComment }
        serverMarkersDirty = true
      }

      let returnedCount = 0
      const missingSets = []

      // 1. Return issued stock & create RETURN_SPARE logs FIRST so a refund failure
      // cannot leave SpareNeedleRequest permanently deleted.
      let liveLogs = historyLogs
      try {
        const fetchedLogs = await NeedleHistoryAPI.list()
        if (Array.isArray(fetchedLogs)) liveLogs = fetchedLogs
      } catch (e) {
        console.warn('NeedleHistoryAPI.list failed during spare-request delete; using loaded logs:', e)
      }

      if (inSystemItems.length > 0) {

        const groupedBySetId = new Map()
        for (const item of inSystemItems) {
          if (!isInSystemIssuedItem(item) || !item.setId) continue
          const qty = parseInt(item.quantity, 10) || 0
          if (qty <= 0) continue
          groupedBySetId.set(item.setId, (groupedBySetId.get(item.setId) || 0) + qty)
        }

        for (const [targetSetId, totalReturnQty] of groupedBySetId.entries()) {
          const pendingReturn = readSpareReturnMarker(req.id, targetSetId) || serverPendingMarkers[targetSetId] || null
          // A RETURN_SPARE log is only written after its refund CAS succeeded, so
          // its existence normally proves a previous attempt already refunded
          // this set. When a retained pendingReturn marker also exists (e.g.
          // rollback reversed stock but deleting the log failed), verify the
          // live balance before trusting the log as refunded.
          const existingReturn = findSpareReturnLog(liveLogs, req, targetSetId)
          if (existingReturn) {
            if (pendingReturn) {
              let liveCheck = null
              try {
                liveCheck = await NeedleSetAPI.getById(targetSetId)
              } catch (checkErr) {
                if (!isMissingRowErrorStrict(checkErr)) throw checkErr
              }
              const liveBal = liveCheck ? (parseInt(liveCheck.quantity, 10) || 0) : null
              if (liveBal !== pendingReturn.nextBal) {
                throw new Error(
                  `พบประวัติการคืนสต็อกค้าง (${existingReturn.id || existingReturn.logId || targetSetId}) แต่ยอดสต็อกยังไม่ถูกคืน กรุณาลบประวัติคืนที่ค้างก่อนลองลบใบเบิกซ้ำ`
                )
              }
            }
            clearSpareReturnMarker(req.id, targetSetId)
            if (serverPendingMarkers[targetSetId]) {
              delete serverPendingMarkers[targetSetId]
              await persistServerMarkers().catch(() => {})
            }
            continue
          }
          if (pendingReturn && claimApplied && !serverPendingMarkers[targetSetId]) {
            // Sync a device-local marker to the shared request row before the
            // refund so another device cannot refund the same set after a crash.
            serverPendingMarkers[targetSetId] = pendingReturn
            await persistServerMarkers()
          }

          let setRecord = undefined
          try {
            setRecord = await NeedleSetAPI.getById(targetSetId)
          } catch (getErr) {
            if (!isMissingRowErrorStrict(getErr)) throw getErr
            setRecord = null
          }
          if (setRecord === undefined) {
            setRecord = needleSets.find((s) => s.id === targetSetId || s.setId === targetSetId) || null
          }
          if (!setRecord) {
            missingSets.push(targetSetId)
            continue
          }
          const currentBal = parseInt(setRecord.quantity, 10) || 0
          const newBal = currentBal + totalReturnQty
          if (pendingReturn) {
            if (currentBal === pendingReturn.nextBal) {
              // A previous attempt already committed the refund CAS but crashed
              // before creating the RETURN_SPARE log. Do not refund again.
            } else if (currentBal !== pendingReturn.prevBal) {
              throw new Error(`ยอดสต็อกชุดเข็ม ${targetSetId} เปลี่ยนไประหว่างการคืนย้อนหลัง กรุณาตรวจสอบก่อนลองใหม่`)
            }
          }
          const alreadyRefunded = Boolean(pendingReturn && currentBal === pendingReturn.nextBal)
          const effectiveNewBal = alreadyRefunded ? pendingReturn.nextBal : newBal
          const nextStatus = needleStatusForQuantity(effectiveNewBal)
          const setTargetId = setRecord.id || targetSetId
          let refundedSet = null
          if (!alreadyRefunded) {
            returnedCount += totalReturnQty
            if (!pendingReturn) {
              const marker = {
                prevBal: currentBal,
                nextBal: newBal,
              }
              writeSpareReturnMarker(req.id, targetSetId, marker)
              if (claimApplied) {
                serverPendingMarkers[targetSetId] = marker
                try {
                  await persistServerMarkers()
                } catch (persistErr) {
                  delete serverPendingMarkers[targetSetId]
                  clearSpareReturnMarker(req.id, targetSetId)
                  throw persistErr
                }
              }
            }
            try {
              const setUpdatedAt = setRecord.updated_at || setRecord.Updated_At || undefined
              refundedSet = await NeedleSetAPI.updateStockCas({
                id: setTargetId,
                expectedQty: currentBal,
                nextQty: newBal,
                fields: {
                  ...setRecord,
                  quantity: effectiveNewBal,
                  Quantity: effectiveNewBal,
                  status: nextStatus,
                  Status: nextStatus,
                },
                ...(setUpdatedAt ? { expectedUpdatedAt: setUpdatedAt } : {}),
              })
            } catch (casErr) {
              const definiteCasFailure =
                casErr?.code === 'NEEDLE_STOCK_CONFLICT' ||
                casErr?.code === 'NEEDLE_SET_NOT_MIGRATED' ||
                casErr?.status === 400 ||
                casErr?.status === 409
              if (definiteCasFailure && !alreadyRefunded) {
                clearSpareReturnMarker(req.id, targetSetId)
                delete serverPendingMarkers[targetSetId]
              }
              throw casErr
            }
          } else {
            returnedCount += totalReturnQty
          }
          const previousForRollback = alreadyRefunded && pendingReturn
            ? {
                ...setRecord,
                quantity: pendingReturn.prevBal,
                Quantity: pendingReturn.prevBal,
                status: needleStatusForQuantity(pendingReturn.prevBal),
                Status: needleStatusForQuantity(pendingReturn.prevBal),
              }
            : setRecord
          // Deterministic id: a retry can find this row and skip the refund above.
          let returnLogId = buildSpareReturnLogId(req, targetSetId)
          if (!returnLogId) {
            console.warn('SpareNeedleRequest: cannot build a deterministic RETURN_SPARE log id', {
              id: req.id,
              setId: targetSetId,
            })
            returnLogId = `LOG-RETURN-SPARE-${Date.now()}-${Math.floor(Math.random() * 1000)}`
          }

          const returnLogPayload = {
            id: returnLogId,
            setId: targetSetId,
            actionType: 'RETURN_SPARE',
            oldGrade: setRecord.grade,
            newGrade: setRecord.grade,
            conditionDetail: setRecord.conditionDetail,
            quantity: totalReturnQty,
            dateAction: `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`,
            technician: user?.name || user?.username || 'ผู้ดูแลระบบ',
            remarks: `ยกเลิก/ลบใบเบิก ${req.request_no || req.id} คืนเข็ม Spare เข้าคลังสต็อกอัตโนมัติ${req.status === 'COMPLETED' ? ' (ยืนยันรับคืนจากช่างแล้ว)' : ''}`,
            targetMachine: req.machine_mc,
            qtyChange: `+${totalReturnQty}`,
            balanceAfter: effectiveNewBal,
            stockDetail: 'SPARE',
            requestId: req.id,
            requestNo: req.request_no,
            shift: req.shift,
            tracksRequested: req.tracks_requested,
          }
          setRollbacks.push({
            id: setTargetId,
            prev: previousForRollback,
            applied: effectiveNewBal,
            updatedAtAfter: refundedSet?.updated_at || refundedSet?.Updated_At || null,
            logId: returnLogId,
            logPayload: returnLogPayload,
          })

          const createdLog = await NeedleHistoryAPI.create(returnLogPayload)
          clearSpareReturnMarker(req.id, targetSetId)
          if (serverPendingMarkers[targetSetId]) {
            delete serverPendingMarkers[targetSetId]
          }
          if (createdLog?.id || createdLog?.logId) {
            createdLogIds.push(createdLog.id || createdLog.logId)
          }
        }
      }

      if (missingSets.length > 0) {
        throw new Error(`ไม่พบชุดเข็ม ${missingSets.join(', ')} ในคลัง — ยกเลิกการลบใบเบิกเพื่อป้องกันยอดสต็อกไม่ตรง`)
      }

      // 2. Remove any non-stock (TRACK_AUTO / OFF_SYSTEM) history logs linked to this request
      const inSystemSetIds = new Set(inSystemItems.map((i) => i.setId))
      const nonStockLogIds = liveLogs
        .filter((log) => doesLedgerLogBelongToSpareRequest(log, req) && !inSystemSetIds.has(log.setId))
        .map((log) => log.id || log.logId)
        .filter(Boolean)
      if (nonStockLogIds.length > 0 && typeof NeedleHistoryAPI.deleteManyByIds === 'function') {
        nonStockLogSnapshot = liveLogs
          .filter((log) => nonStockLogIds.includes(log.id || log.logId))
          .map((log) => ({ ...log }))
        await NeedleHistoryAPI.deleteManyByIds(nonStockLogIds)
        setHistoryLogs((prev) => prev.filter((l) => !nonStockLogIds.includes(l.id) && !nonStockLogIds.includes(l.logId)))
      }

      // 3. Delete the request only after stock refund & log cleanup succeed
      await SpareNeedleRequestAPI.delete(req.id)
      if (Array.isArray(req.issued_items)) {
        for (const item of req.issued_items) {
          if (item?.setId) clearSpareReturnMarker(req.id, item.setId)
        }
      }
      requestDeleted = true

      setSpareRequests((prev) => prev.filter((r) => r.id !== req.id))
      setDeleteConfirmModalOpen(false)
      setSelectedDeleteReq(null)
      loadData(true)

      if (returnedCount > 0) {
        toast.success(`ลบใบเบิก ${req.request_no || req.id} สำเร็จ พร้อมคืนเข็ม ${returnedCount} ตัวกลับเข้าคลังสต็อกเรียบร้อยแล้ว`)
      } else {
        toast.success(`ลบใบเบิก ${req.request_no || req.id} เรียบร้อยแล้ว`)
      }
      if (missingSets.length > 0) {
        toast.warning('คืนสต็อกไม่ครบ', `ไม่พบชุดเข็ม ${missingSets.join(', ')} ในคลัง — ยังไม่ได้คืนยอดให้ชุดเหล่านี้ กรุณาตรวจสอบ`)
      }
    } catch (err) {
      // Undo each refund through the same quantity CAS: expectedQty is the
      // balance this flow applied, so a concurrent winner is never clobbered.
      // A rollback that cannot land leaves the refund applied; its RETURN_SPARE
      // marker must survive so a retry skips the refund instead of repeating it.
      const failedRollbacks = []
      for (const rb of [...setRollbacks].reverse()) {
        try {
          await NeedleSetAPI.updateStockCas({
            id: rb.id,
            expectedQty: rb.applied,
            nextQty: parseInt(rb.prev.quantity, 10) || 0,
            fields: rb.prev,
            ...(rb.updatedAtAfter ? { expectedUpdatedAt: rb.updatedAtAfter } : {}),
          })
        } catch (rollbackErr) {
          failedRollbacks.push(rb)
          console.warn('Spare needle refund rollback failed:', rollbackErr)
        }
      }
      const failedRollbackIds = new Set(failedRollbacks.map((rb) => rb.id))
      const keepLogIds = new Set(failedRollbacks.map((rb) => rb.logId).filter(Boolean))
      for (const rb of failedRollbacks) {
        if (!rb.logPayload) continue
        try {
          await NeedleHistoryAPI.create(rb.logPayload)
        } catch {
          // Marker likely already exists; findSpareReturnLog will skip the retry.
        }
      }
      const logIdsToDelete = createdLogIds.filter((id) => !keepLogIds.has(id))
      let failedLogDeleteIds = new Set()
      if (logIdsToDelete.length > 0 && typeof NeedleHistoryAPI.deleteManyByIds === 'function') {
        try {
          await NeedleHistoryAPI.deleteManyByIds(logIdsToDelete)
        } catch (logDelErr) {
          failedLogDeleteIds = new Set(logIdsToDelete)
          console.warn('[NeedleStock] Failed to delete rolled-back RETURN_SPARE log(s):', logIdsToDelete, logDelErr)
          toast.warning(
            'ลบประวัติการคืนสต็อกย้อนหลังไม่สำเร็จ',
            `กรุณาลบรายการประวัติคืน ${logIdsToDelete.join(', ')} ก่อนลองลบใบเบิกซ้ำ เพื่อไม่ให้ระบบข้ามการคืนยอดสต็อก`
          )
        }
      }
      for (const rb of setRollbacks) {
        const logStillPresent = rb.logId && failedLogDeleteIds.has(rb.logId)
        if (!failedRollbackIds.has(rb.id) && !logStillPresent) {
          clearSpareReturnMarker(req.id, rb.id)
          delete serverPendingMarkers[rb.id]
        }
      }
      if (failedRollbacks.length > 0) {
        toast.warning(
          'คืนยอดสต็อกอัตโนมัติไม่สำเร็จ',
          `ไม่สามารถคืนยอดชุดเข็ม ${failedRollbacks.map((rb) => rb.id).join(', ')} ได้ — ระบบเก็บประวัติการคืนไว้เพื่อกันการคืนซ้ำ กรุณาตรวจสอบยอดคงเหลือ`
        )
      }
      if (!requestDeleted && nonStockLogSnapshot.length > 0) {
        for (const log of nonStockLogSnapshot) {
          try {
            await NeedleHistoryAPI.create(log)
          } catch (restoreLogErr) {
            console.warn('Spare needle non-stock history restore failed:', restoreLogErr)
          }
        }
        setHistoryLogs((prev) => {
          const seen = new Set(prev.map((l) => l.id || l.logId))
          return [...nonStockLogSnapshot.filter((l) => !seen.has(l.id || l.logId)), ...prev]
        })
      }
      if (claimApplied && !requestDeleted && req?.id) {
        try {
          const hasLeftoverMarkers = Object.keys(serverPendingMarkers).length > 0
          const restoredComment = encodeServerReturnMarkers(originalIssuerComment, serverPendingMarkers)
          await SpareNeedleRequestAPI.update(req.id, {
            status: originalClaimStatus,
            expectedStatus: 'DELETING',
            ...(claimVersionAfter ? { expectedUpdatedAt: claimVersionAfter } : {}),
            ...((serverMarkersDirty || hasLeftoverMarkers || restoredComment !== (req.issuer_comment || originalIssuerComment))
              ? { issuer_comment: restoredComment }
              : {}),
          })
        } catch (restoreErr) {
          console.warn('Spare needle request status restore failed:', restoreErr)
          toast.warning(
            'คืนสถานะใบเบิกไม่สำเร็จ',
            `ใบเบิก ${req.request_no || req.id} อาจค้างสถานะกำลังลบ กรุณาลองลบใหม่ภายหลัง`
          )
        }
      }
      console.error('Delete spare needle request error:', err)
      toast.error('ไม่สามารถลบใบเบิกได้: ' + (err.message || err))
    } finally {
      deleteLockRef.current = false
      setDeleteLoading(false)
    }
  }

  // KPIs calculation
  const kpis = useMemo(() => {
    let totalNeedles = 0
    let gradeAQty = 0
    let gradeASets = 0
    let gradeBQty = 0
    let gradeBSets = 0
    let gradeBReadyQty = 0
    let gradeBReadySets = 0
    let waitQty = 0
    let waitSets = 0
    let scrapQty = 0
    let scrapSets = 0
    let lowStockCount = 0

    needleSets.forEach(s => {
      const qty = parseInt(s.quantity, 10) || 0
      totalNeedles += qty
      if (s.grade === 'เกรด A') {
        gradeAQty += qty
        gradeASets++
      } else if (s.grade === 'เกรด B') {
        gradeBQty += qty
        gradeBSets++
        if (qty > 0) {
          gradeBReadyQty += qty
          gradeBReadySets++
        }
      } else if (s.grade === 'รอคัดแยก') {
        waitQty += qty
        waitSets++
      } else if (s.grade === 'ปลดระวาง') {
        scrapQty += qty
        scrapSets++
      }
      if (isLowStockQuantity(qty)) lowStockCount++
    })

    // Ledger movements KPI (shared classifier covers the spare-needle codes too)
    const ledgerTotals = sumNeedleLedger(historyLogs)
    const totalReceived = ledgerTotals.received
    const totalIssued = ledgerTotals.issued
    const totalScrappedAccum = ledgerTotals.scrapped

    return {
      totalNeedles,
      totalSets: needleSets.length,
      gradeAQty,
      gradeASets,
      gradeBQty,
      gradeBSets,
      gradeBReadyQty,
      gradeBReadySets,
      waitQty,
      waitSets,
      scrapQty,
      scrapSets,
      totalAvailable: gradeAQty + gradeBQty,
      totalReceived,
      totalIssued,
      totalScrappedAccum,
      lowStockCount,
    }
  }, [needleSets, historyLogs])

  // Filtered Needle Sets
  const filteredSets = useMemo(() => {
    const q = searchQuery.toLowerCase().trim()
    return needleSets.filter(item => {
      const qty = parseInt(item.quantity, 10) || 0
      if (onlyReadyGradeB && (item.grade !== 'เกรด B' || qty <= 0)) return false
      if (onlyLowStock && !isLowStockQuantity(qty)) return false
      if (filterLocation && item.location !== filterLocation) return false
      if (filterGrade && item.grade !== filterGrade) return false
      if (filterMachineType && item.machineType !== filterMachineType) return false
      if (filterGauge && item.gauge !== filterGauge) return false

      if (q) {
        const text = `${item.setId} ${item.machineId} ${item.needleModel} ${item.brand} ${item.location} ${item.remarks} ${item.conditionDetail}`.toLowerCase()
        if (!text.includes(q)) return false
      }
      return true
    })
  }, [needleSets, searchQuery, filterLocation, filterGrade, filterMachineType, filterGauge, onlyLowStock, onlyReadyGradeB])

  // Count of QR Spare movements in Ledger
  const qrSpareLogCount = useMemo(
    () => historyLogs.filter((l) => isQrSpareLedgerAction(l)).length,
    [historyLogs]
  )

  // Filtered Ledger
  const filteredLedger = useMemo(() => {
    const q = ledgerSearchQuery.toLowerCase().trim()
    return historyLogs.filter(log => {
      const act = log.actionType || ''
      const isQr = isQrSpareLedgerAction(log)
      if (ledgerTypeFilter === 'qr_spare' && !isQr) return false
      if (ledgerTypeFilter !== 'all' && ledgerTypeFilter !== 'qr_spare' && classifyNeedleAction(act) !== ledgerTypeFilter) return false

      if (q) {
        const matchedReq = matchSpareRequestForLedgerLog(log, spareRequests)
        const { reqNo, tracksSource, issuer, targetMc } = resolveSpareLedgerDisplayMeta(log, matchedReq)
        const tracksText = formatSpareTracksList(tracksSource).map((t) => t.text).join(' ')
        const text = `${log.setId} ${targetMc} ${log.technician} ${log.actionType} ${log.remarks} ${log.scrapReason} ${log.sourceFrom} ${reqNo} ${tracksText} ${issuer}`.toLowerCase()
        if (!text.includes(q)) return false
      }
      return true
    })
  }, [historyLogs, ledgerTypeFilter, ledgerSearchQuery, spareRequests])

  // Grade badge helper
  const renderGradeBadge = (grade) => {
    if (grade === 'เกรด A') {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-500/30">
          เกรด A
        </span>
      )
    } else if (grade === 'เกรด B') {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-100 dark:bg-blue-500/15 text-blue-800 dark:text-blue-300 border border-blue-300 dark:border-blue-500/30">
          เกรด B
        </span>
      )
    } else if (grade === 'รอคัดแยก') {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/30">
          รอคัดแยก
        </span>
      )
    }
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-100 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 border border-rose-300 dark:border-rose-500/30">
        ปลดระวาง
      </span>
    )
  }

  // Export CSV functions
  // Every free-text cell must be quoted with internal quotes doubled: a comma
  // or quote in a remark would otherwise shift the remaining columns.
  const csvCell = (value) => {
    const raw = String(value ?? '')
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
    return `"${safe.replace(/"/g, '""')}"`
  }
  const exportSetsCSV = () => {
    const headers = [
      'Set_ID', 'Machine_ID', 'Machine_Type', 'Gauge', 'Brand', 'Needle_Model',
      'Grade', 'Condition_Detail', 'Quantity', 'Location', 'Inspector', 'Date_Recorded', 'Remarks'
    ]
    const rows = filteredSets.map(s => [
      csvCell(s.setId),
      csvCell(s.machineId),
      csvCell(s.machineType),
      csvCell(s.gauge),
      csvCell(s.brand),
      csvCell(s.needleModel),
      csvCell(s.grade),
      csvCell(s.conditionDetail),
      s.quantity || 0,
      csvCell(s.location),
      csvCell(s.inspector),
      csvCell(s.dateRecorded),
      csvCell(s.remarks),
    ])

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n')
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.setAttribute('download', `Needle_Stock_Inventory_${formatLocalDateYMD()}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    toast.success('ส่งออกไฟล์ CSV สำเร็จ')
  }

  const exportLedgerCSV = () => {
    const headers = [
      'Log_ID', 'Set_ID', 'Action_Type', 'QR_Request_No', 'Tracks_Requested', 'Date_Action', 'Qty_Change', 'Balance_After',
      'Target_Machine', 'Source_From', 'Scrap_Reason', 'Stock_Detail', 'Technician', 'Issuer', 'Remarks', 'Created_At'
    ]
    const rows = filteredLedger.map(l => {
      const matchedReq = matchSpareRequestForLedgerLog(l, spareRequests)
      const { reqNo, tracksSource, issuer, targetMc } = resolveSpareLedgerDisplayMeta(l, matchedReq)
      const tracksText = formatSpareTracksList(tracksSource).map((t) => t.text).join(' | ')
      return [
        csvCell(l.logId),
        csvCell(l.setId),
        csvCell(l.actionType),
        csvCell(reqNo),
        csvCell(tracksText),
        csvCell(l.dateAction),
        l.qtyChange || 0,
        l.balanceAfter || 0,
        csvCell(targetMc),
        csvCell(l.sourceFrom),
        csvCell(l.scrapReason),
        csvCell(l.stockDetail),
        csvCell(l.technician),
        csvCell(issuer),
        csvCell(l.remarks),
        csvCell(l.createdAt),
      ]
    })

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n')
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.setAttribute('download', `Needle_Stock_Ledger_${formatLocalDateYMD()}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    toast.success('ส่งออกไฟล์ CSV ประวัติสต็อกสำเร็จ')
  }

  // Open Image Gallery
  const openGallery = (set) => {
    const imgs = (set.images && set.images.length > 0)
      ? set.images.map(img => {
          const u = extractImageUrl(img)
          const n = typeof img === 'object' && img?.name ? img.name : 'รูปภาพ'
          return { url: u, name: n }
        }).filter(item => Boolean(item.url))
      : []

    setCurrentGallerySet(set)
    setGalleryImages(imgs)
    setGalleryTitle(`รูปภาพชุดเข็ม ${set.setId || set.id} (${set.machineId || 'ไม่ระบุ'})`)
    setGallerySubtitle(`${set.needleModel} • ${set.grade}`)
    setActiveGalleryIndex(0)
    setGalleryZoom(1)
    setGalleryModalOpen(true)
  }

  // Open Timeline History
  const openTimeline = (set) => {
    setCurrentHistorySet(set)
    setHistoryModalOpen(true)
  }

  // Open Update Grade / Inspect
  const openUpdate = (set) => {
    if (!canEdit) return
    setCurrentUpdateSet(set)
    setUpdateModalOpen(true)
  }

  // Open Stock Modal
  const openStockModal = (set = null) => {
    if (!canEdit) return
    setCurrentStockSet(set || needleSets[0] || null)
    setStockModalOpen(true)
  }

  return (
    <div className="w-full space-y-5 pb-16">
      {/* TOP HEADER / ACTION BAR */}
      <div className="w-full bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        {/* Title & Icon */}
        <div className="flex items-center space-x-3.5">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-tr from-sky-600 to-indigo-600 flex items-center justify-center text-white shadow-md shadow-sky-600/20 shrink-0">
            <Layers className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-800 dark:text-slate-100 leading-tight">Needle Grade & Stock</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">ระบบบันทึกประวัติและสต็อกเข็มแต่ละเกรด</p>
          </div>
        </div>

        {/* Header Action Buttons in Scrollable/Responsive Strip */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1 flex-nowrap w-full sm:w-auto justify-start sm:justify-end">
          <button
            type="button"
            onClick={() => setGrozRefModalOpen(true)}
            className="px-3 py-2 min-h-[44px] rounded-xl text-xs font-bold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/30 transition flex items-center gap-1.5 flex-shrink-0 cursor-pointer"
            title="ดูตารางอ้างอิงรหัสเข็ม & ซิงเกอร์ Groz-Beckert แยกตามผู้ผลิต รุ่น และเครื่องจักร"
          >
            <span>📘 ตารางรหัสเข็ม Groz</span>
          </button>

          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="btn-outline text-xs px-3 py-2 min-h-[44px] flex items-center gap-1.5 flex-shrink-0 cursor-pointer"
            title="รีเฟรชข้อมูล"
          >
            <RotateCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-sky-600' : ''}`} />
            <span className="hidden sm:inline">รีเฟรช</span>
          </button>

          <button
            type="button"
            onClick={activeTab === 'inventory' ? exportSetsCSV : exportLedgerCSV}
            className="btn-outline text-xs px-3 py-2 min-h-[44px] flex items-center gap-1.5 flex-shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>

          {canEdit && (
            <button
              type="button"
              onClick={() => openStockModal(null)}
              className="inline-flex items-center space-x-1.5 px-3.5 py-2 min-h-[44px] bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded-xl text-xs font-semibold shadow-xs transition shadow-blue-500/20 cursor-pointer flex-shrink-0"
              title="ทำรายการสต็อกเข็ม (เบิกออก / รับเข้า / ตัดยอด / ตัดทิ้ง)"
            >
              <ArrowLeftRight className="w-4 h-4" />
              <span>ทำรายการสต็อก</span>
            </button>
          )}

          {canAdd && (
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="inline-flex items-center space-x-1.5 px-3.5 py-2 min-h-[44px] bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-semibold shadow-xs transition shadow-sky-600/30 cursor-pointer flex-shrink-0 hidden sm:inline-flex"
            >
              <PlusCircle className="w-4 h-4" />
              <span>เพิ่มชุดเข็มใหม่</span>
            </button>
          )}
        </div>
      </div>

      {/* MAIN CONTENT AREA */}
      <div className="w-full space-y-5">
        {/* TABS: INVENTORY vs LEDGER */}
      <NeedleStockTabs activeTab={activeTab} setActiveTab={setActiveTab} needleSets={needleSets} historyLogs={historyLogs} spareRequests={spareRequests} />



        {/* LOW STOCK ALERT BANNER */}
        {kpis.lowStockCount > 0 && (
          <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-300/80 dark:border-amber-500/30 rounded-2xl p-3.5 sm:p-4 flex items-center justify-between text-xs sm:text-sm text-amber-900 dark:text-amber-200 shadow-xs">
            <div className="flex items-center space-x-3">
              <div className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <p className="font-bold">
                  แจ้งเตือนสต็อกเข็มเหลือน้อย: พบ <span className="underline font-extrabold text-amber-950 dark:text-amber-100">{kpis.lowStockCount}</span> ชุดเข็มที่ต่ำกว่าเกณฑ์ขั้นต่ำ (&le; 100 เล่ม)
                </p>
                <p className="text-[11px] text-amber-700 dark:text-amber-300/80 mt-0.5">ควรตรวจสอบเพื่อจัดเตรียมสั่งซื้อหรือส่งคัดเกรดเพิ่ม</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveTab('inventory')
                setOnlyLowStock((prev) => {
                  const next = !prev
                  if (next) {
                    setFilterGrade('')
                    setOnlyReadyGradeB(false)
                  }
                  return next
                })
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 shadow-xs transition flex items-center space-x-1 cursor-pointer ${
                onlyLowStock ? 'bg-amber-800 text-white' : 'bg-amber-600 hover:bg-amber-700 text-white'
              }`}
            >
              <span>{onlyLowStock ? 'แสดงทั้งหมด' : 'ดูเฉพาะที่เหลือน้อย'}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* TOP KPI CARDS */}
      <NeedleKpiCards kpis={kpis} filterGrade={filterGrade} onlyReadyGradeB={onlyReadyGradeB} setActiveTab={setActiveTab} setFilterGrade={setFilterGrade} setOnlyReadyGradeB={setOnlyReadyGradeB} />


        {/* STOCK ACTIVITY STRIP */}
      <NeedleActivityStrip
        kpis={kpis}
        setActiveTab={setActiveTab}
        setOnlyLowStock={(updater) => {
          setOnlyLowStock((prev) => {
            const next = typeof updater === 'function' ? updater(prev) : Boolean(updater)
            if (next) {
              setFilterGrade('')
              setOnlyReadyGradeB(false)
            }
            return next
          })
        }}
      />


        {/* TAB 1: INVENTORY VIEW */}
        {activeTab === 'inventory' && (
          <div className="space-y-6">
            {/* SEARCH & FILTERS TOOLBAR */}
      <NeedleToolbar searchQuery={searchQuery} setSearchQuery={setSearchQuery} filterLocation={filterLocation} setFilterLocation={setFilterLocation} filterGrade={filterGrade} setFilterGrade={setFilterGrade} filterMachineType={filterMachineType} setFilterMachineType={setFilterMachineType} filterGauge={filterGauge} setFilterGauge={setFilterGauge} viewMode={viewMode} setViewMode={setViewMode} filteredSets={filteredSets} onlyLowStock={onlyLowStock} setOnlyLowStock={setOnlyLowStock} onlyReadyGradeB={onlyReadyGradeB} setOnlyReadyGradeB={setOnlyReadyGradeB} />


            {/* CONTENT: LOADING / EMPTY / GRID / TABLE */}
            {loading ? (
              <div className="py-20 text-center">
                <div className="inline-block animate-spin w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full mb-3"></div>
                <p className="text-sm text-slate-500 dark:text-slate-400">กำลังโหลดข้อมูลประวัติเข็ม...</p>
              </div>
            ) : filteredSets.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center shadow-xs">
                <div className="w-14 h-14 bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 rounded-2xl flex items-center justify-center mx-auto mb-3">
                  <Package className="w-8 h-8 opacity-60" />
                </div>
                <h4 className="text-base font-semibold text-slate-700 dark:text-slate-200">ไม่พบข้อมูลชุดเข็ม</h4>
                <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">ลองปรับเปลี่ยนตัวกรอง หรือคลิก "เพิ่มชุดเข็มใหม่"</p>
              </div>
            ) : viewMode === 'grid' ? (
              /* GRID CARDS VIEW */
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-4">
                {filteredSets.map(item => {
                  const hasImages = item.images && item.images.length > 0
                  const mainImg = hasImages ? extractImageUrl(item.images[0]) : ''
                  const imgCount = hasImages ? item.images.length : 0
                  const qty = parseInt(item.quantity, 10) || 0
                  const isOutOfStock = qty === 0
                  const isLowStock = isLowStockQuantity(qty)

                  return (
                    <div
                      key={item.id || item.setId}
                      className={`bg-white dark:bg-slate-900 rounded-2xl border ${
                        isLowStock
                          ? 'border-amber-300 dark:border-amber-500/40 ring-1 ring-amber-100 dark:ring-amber-500/20'
                          : isOutOfStock
                          ? 'border-rose-300 dark:border-rose-500/40 ring-1 ring-rose-100 dark:ring-rose-500/20'
                          : 'border-slate-200/90 dark:border-slate-800'
                      } shadow-xs hover:shadow-md transition overflow-hidden flex flex-col`}
                    >
                      {/* Card Header */}
                      <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex justify-between items-start">
                        <div>
                          <div className="flex items-center space-x-2">
                            <span className="text-xs font-mono font-bold text-slate-400 dark:text-slate-500">{item.setId}</span>
                            <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold rounded-md text-xs">{item.machineId || 'ไม่ระบุ'}</span>
                            <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">{item.machineType} • {item.gauge}</span>
                          </div>
                          <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 mt-1.5 line-clamp-1" title={item.needleModel}>
                            {item.needleModel}
                          </h4>
                          <div className="flex items-center space-x-1.5 mt-0.5">
                            <span className="text-[11px] text-slate-400 dark:text-slate-500">{item.brand || 'MAYER&CIE'}</span>
                            {item.location && (
                              <>
                                <span className="text-[10px] text-slate-300 dark:text-slate-600">•</span>
                                <span className="inline-flex items-center text-[10px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 px-1.5 py-0.5 rounded border border-emerald-200/60 dark:border-emerald-500/30 max-w-[140px] truncate" title={item.location}>
                                  <MapPin className="w-2.5 h-2.5 mr-0.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  <span className="truncate">{item.location}</span>
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col items-end space-y-1">
                          {renderGradeBadge(item.grade)}
                          {isOutOfStock && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 font-bold border border-rose-200 dark:border-rose-500/30">
                              หมดสต็อก
                            </span>
                          )}
                          {isLowStock && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 font-bold border border-amber-200 dark:border-amber-500/30">
                              สต็อกเหลือน้อย
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Card Body */}
                      <div className="p-4 flex-1 space-y-3">
                        {/* Image Preview Thumbnail */}
                        <div
                          onClick={() => openGallery(item)}
                          className="relative h-36 bg-slate-100 dark:bg-slate-800 rounded-xl overflow-hidden cursor-pointer group flex items-center justify-center"
                        >
                          {hasImages ? (
                            <>
                              <NeedleImage
                                src={mainImg}
                                alt={item.needleModel}
                                size="w600"
                                fallbackSrcs={(item.images || []).slice(1)}
                                className="w-full h-full object-cover group-hover:scale-105 transition duration-200"
                              />
                              {isGoogleDriveUrl(mainImg) && (
                                <div className="absolute top-2 left-2 bg-emerald-950/85 text-emerald-300 border border-emerald-500/40 text-[10px] font-semibold px-2 py-0.5 rounded-md backdrop-blur-xs flex items-center space-x-1 shadow-xs">
                                  <Cloud className="w-3 h-3 text-emerald-400" />
                                  <span>Google Drive</span>
                                </div>
                              )}
                              {imgCount > 1 && (
                                <div className="absolute bottom-2 right-2 bg-black/70 text-white text-[11px] font-medium px-2 py-0.5 rounded-md backdrop-blur-xs flex items-center space-x-1">
                                  <ImageIcon className="w-3 h-3" />
                                  <span>+{imgCount - 1} รูป</span>
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300 transition">
                              <Camera className="w-8 h-8 mb-1 opacity-50" />
                              <span className="text-[11px]">คลิกเพื่อดู/เพิ่มรูปภาพ</span>
                            </div>
                          )}
                        </div>

                        {/* Specs Grid */}
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="bg-slate-50 dark:bg-slate-800/70 p-2 rounded-xl">
                            <p className="text-[10px] text-slate-400 dark:text-slate-500">สภาพการสึกหรอ</p>
                            <p className="font-semibold text-slate-700 dark:text-slate-200 mt-0.5 line-clamp-1">{item.conditionDetail || '-'}</p>
                          </div>
                          <div className="bg-slate-50 dark:bg-slate-800/70 p-2 rounded-xl">
                            <p className="text-[10px] text-slate-400 dark:text-slate-500">จำนวนคงเหลือ</p>
                            <p className={`font-bold ${isOutOfStock ? 'text-rose-600 dark:text-rose-400' : isLowStock ? 'text-amber-600 dark:text-amber-400' : 'text-sky-600 dark:text-sky-400'} mt-0.5`}>
                              {qty.toLocaleString()} เล่ม
                            </p>
                          </div>
                        </div>

                        {/* Location Row */}
                        <div className="flex items-center space-x-2 text-xs bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 px-2.5 py-1.5 rounded-xl min-h-[44px]">
                          <MapPin className={`w-3.5 h-3.5 ${item.location ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-300 dark:text-slate-600'} shrink-0`} />
                          <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0">ตำแหน่งจัดเก็บ:</span>
                          <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">{item.location || 'ไม่ระบุ'}</span>
                        </div>

                        {item.remarks && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-300 bg-amber-50/60 dark:bg-amber-500/10 border border-amber-100 dark:border-amber-500/20 p-2 rounded-xl">
                            <strong className="text-amber-800 dark:text-amber-300">หมายเหตุ:</strong> {item.remarks}
                          </p>
                        )}
                      </div>

                      {/* Card Footer Actions */}
                      <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs gap-1">
                        <button
                          type="button"
                          onClick={() => openTimeline(item)}
                          className="px-2.5 py-1.5 text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 font-medium flex items-center space-x-1 transition cursor-pointer"
                          title="ดูประวัติการเคลื่อนไหว"
                        >
                          <History className="w-3.5 h-3.5" />
                          <span>ประวัติ</span>
                        </button>

                        <div className="flex items-center space-x-1.5">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openStockModal(item)}
                              className="px-2.5 py-1.5 bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 hover:bg-blue-100 dark:hover:bg-blue-500/25 text-blue-700 dark:text-blue-300 rounded-lg font-semibold shadow-xs transition flex items-center space-x-1 cursor-pointer"
                              title="ทำรายการสต็อก (เบิกออก / รับเข้า / ตัดยอด / ตัดทิ้ง)"
                            >
                              <ArrowLeftRight className="w-3.5 h-3.5" />
                              <span>สต็อก</span>
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openUpdate(item)}
                              className="px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-sky-500 text-slate-700 dark:text-slate-200 hover:text-sky-600 dark:hover:text-sky-400 rounded-lg font-medium shadow-xs transition flex items-center space-x-1 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>ตรวจ/เกรด</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              /* TABLE VIEW */
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="p-3.5">รหัสชุด</th>
                        <th className="p-3.5">รูปภาพ</th>
                        <th className="p-3.5">เครื่องจักร</th>
                        <th className="p-3.5">รุ่นเข็ม / รายละเอียด</th>
                        <th className="p-3.5">เกรด / สภาพ</th>
                        <th className="p-3.5">ตำแหน่งจัดเก็บ</th>
                        <th className="p-3.5 text-right">จำนวน</th>
                        <th className="p-3.5 text-center">การจัดการ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredSets.map(item => {
                        const hasImages = item.images && item.images.length > 0
                        const mainImg = hasImages ? extractImageUrl(item.images[0]) : ''
                        const imgCount = hasImages ? item.images.length : 0
                        const qty = parseInt(item.quantity, 10) || 0
                        const isOutOfStock = qty === 0
                        const isLowStock = qty > 0 && qty <= 100

                        return (
                          <tr key={item.id || item.setId} className={`hover:bg-slate-50 dark:hover:bg-slate-800/60 transition ${isLowStock ? 'bg-amber-50/20 dark:bg-amber-500/5' : ''}`}>
                            <td className="p-3.5 font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">{item.setId}</td>
                            <td className="p-3.5">
                              <div
                                onClick={() => openGallery(item)}
                                className="w-12 h-12 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-hidden cursor-pointer relative"
                              >
                                {hasImages ? (
                                  <>
                                    <NeedleImage
                                      src={mainImg}
                                      alt=""
                                      size="w160"
                                      fallbackSrcs={(item.images || []).slice(1)}
                                      className="w-full h-full object-cover"
                                    />
                                    {imgCount > 1 && (
                                      <span className="absolute bottom-0 right-0 bg-black/70 text-[9px] text-white px-1 font-bold rounded-tl">
                                        +{imgCount}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-slate-300 dark:text-slate-600">
                                    <ImageIcon className="w-4 h-4" />
                                  </div>
                                )}
                              </div>
                            </td>
                            <td className="p-3.5">
                              <div className="font-bold text-slate-800 dark:text-slate-100">{item.machineId}</div>
                              <div className="text-xs text-slate-400 dark:text-slate-500">{item.machineType} • {item.gauge}</div>
                            </td>
                            <td className="p-3.5">
                              <div className="font-medium text-slate-800 dark:text-slate-100">{item.needleModel}</div>
                              <div className="text-xs text-slate-400 dark:text-slate-500">{item.remarks || item.brand || '-'}</div>
                            </td>
                            <td className="p-3.5">
                              <div>{renderGradeBadge(item.grade)}</div>
                              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">{item.conditionDetail || '-'}</div>
                            </td>
                            <td className="p-3.5">
                              {item.location && (
                                <div className="inline-flex items-center space-x-1.5 text-xs text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 rounded-lg border border-slate-200/60 dark:border-slate-700/60">
                                  <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  <span className="font-medium">{item.location}</span>
                                </div>
                              )}
                            </td>
                            <td className="p-3.5 text-right">
                              <div className={`font-bold ${isOutOfStock ? 'text-rose-600 dark:text-rose-400' : isLowStock ? 'text-amber-600 dark:text-amber-400' : 'text-sky-600 dark:text-sky-400'}`}>
                                {qty.toLocaleString()}
                              </div>
                              {isOutOfStock ? (
                                <span className="text-[10px] text-rose-600 dark:text-rose-400 font-semibold block">หมดสต็อก</span>
                              ) : isLowStock ? (
                                <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold block">สต็อกเหลือน้อย</span>
                              ) : null}
                            </td>
                            <td className="p-3.5 text-center">
                              <div className="inline-flex items-center space-x-1">
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => openStockModal(item)}
                                    className="px-2 py-1 text-xs bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/25 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30 rounded-lg font-semibold flex items-center space-x-1 cursor-pointer"
                                    title="ทำรายการสต็อก"
                                  >
                                    <ArrowLeftRight className="w-3.5 h-3.5" />
                                    <span>สต็อก</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openTimeline(item)}
                                  className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  title="ดูประวัติ"
                                >
                                  <History className="w-4 h-4" />
                                </button>
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => openUpdate(item)}
                                    className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                    title="อัปเดตเกรด"
                                  >
                                    <Edit3 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: STOCK LEDGER VIEW */}
        {activeTab === 'ledger' && (
          <section className="space-y-4">
            {/* Monthly & Yearly Machine Spare Needle Requisition Summary */}
            <SpareNeedleMonthlySummary spareRequests={spareRequests} />

            {/* Ledger Toolbar */}
            <div className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
              {/* Header Bar: บันทึกการเคลื่อนไหวสต็อกจากการเบิกเข็มที่สแกนผ่าน QR */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                    บันทึกการเคลื่อนไหวสต็อก & การเบิกเข็มที่สแกนผ่าน QR
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30">
                    เบิกผ่าน QR {qrSpareLogCount} รายการ
                  </span>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                {/* Movement Type Filter Pills */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLedgerTypeFilter('all')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer ${
                      ledgerTypeFilter === 'all' ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    ทั้งหมด
                  </button>
                  <button
                    type="button"
                    onClick={() => setLedgerTypeFilter('qr_spare')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center space-x-1.5 ${
                      ledgerTypeFilter === 'qr_spare'
                        ? 'bg-indigo-600 text-white font-bold shadow-xs'
                        : 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/30'
                    }`}
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>เบิกผ่าน QR (Spare)</span>
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                      ledgerTypeFilter === 'qr_spare' ? 'bg-white/20 text-white' : 'bg-indigo-100 dark:bg-indigo-500/25 text-indigo-800 dark:text-indigo-200'
                    }`}>
                      {qrSpareLogCount}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLedgerTypeFilter('in')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center space-x-1 ${
                      ledgerTypeFilter === 'in' ? 'bg-emerald-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/15 hover:text-emerald-700 dark:hover:text-emerald-300'
                    }`}
                  >
                    <ArrowDownLeft className="w-3.5 h-3.5" />
                    <span>รับเข้า (In)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLedgerTypeFilter('out')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center space-x-1 ${
                      ledgerTypeFilter === 'out' ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-500/15 hover:text-blue-700 dark:hover:text-blue-300'
                    }`}
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    <span>เบิกออก (Out)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLedgerTypeFilter('adjust')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center space-x-1 ${
                      ledgerTypeFilter === 'adjust' ? 'bg-amber-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-amber-50 dark:hover:bg-amber-500/15 hover:text-amber-800 dark:hover:text-amber-300'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>ตัดยอด (Adjust)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLedgerTypeFilter('scrap')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center space-x-1 ${
                      ledgerTypeFilter === 'scrap' ? 'bg-rose-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-rose-50 dark:hover:bg-rose-500/15 hover:text-rose-700 dark:hover:text-rose-300'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>ตัดทิ้ง (Scrap)</span>
                  </button>
                </div>

                {/* Search & Actions */}
                <div className="flex items-center space-x-2 w-full sm:w-auto">
                  <div className="relative flex-1 sm:w-64">
                    <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={ledgerSearchQuery}
                      onChange={(e) => setLedgerSearchQuery(e.target.value)}
                      placeholder="ค้นหา: เลขใบเบิก QR, รหัสชุด, เครื่อง, ช่าง"
                      className="w-full pl-9 pr-3 py-1.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500 transition"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => loadData(true)}
                    className="p-2 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-xl transition cursor-pointer"
                    title="รีเฟรชประวัติสต็อก"
                  >
                    <RotateCw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={exportLedgerCSV}
                    className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-medium transition flex items-center space-x-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Export</span>
                  </button>
                </div>
              </div>

              <div className="flex justify-between items-center pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <div>
                  <span>บันทึกการเคลื่อนไหวสต็อก: <strong className="text-slate-800 dark:text-slate-100 font-semibold">{filteredLedger.length}</strong> รายการ</span>
                </div>
                <div className="text-[11px] text-slate-400 dark:text-slate-500">
                  แสดงข้อมูลเรียงจากรายการล่าสุด
                </div>
              </div>
            </div>

            {/* Ledger Table */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="p-3.5">วัน-เวลา</th>
                      <th className="p-3.5">รหัสชุดเข็ม</th>
                      <th className="p-3.5">ประเภทรายการ / ใบเบิก QR</th>
                      <th className="p-3.5">รายละเอียด / Track ที่เบิก</th>
                      <th className="p-3.5 text-right">จำนวนที่เปลี่ยน</th>
                      <th className="p-3.5 text-right">คงเหลือหลังทำ</th>
                      <th className="p-3.5">เครื่องจักร / ที่มา / สาเหตุ</th>
                      <th className="p-3.5">ช่างผู้เบิก / ผู้ทำรายการ</th>
                      <th className="p-3.5 text-center">รูปถ่ายหลักฐาน</th>
                      <th className="p-3.5 text-center">ยกเลิกรายการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredLedger.length === 0 ? (
                      <tr>
                        <td colSpan="10" className="py-16 text-center text-slate-400 dark:text-slate-500">
                          <Package className="w-10 h-10 mx-auto mb-2 opacity-50" />
                          <p className="font-semibold text-slate-600 dark:text-slate-300">ไม่พบรายการเคลื่อนไหวสต็อก</p>
                          <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">ลองปรับตัวกรอง หรือทำรายการสต็อกใหม่</p>
                        </td>
                      </tr>
                    ) : (
                      filteredLedger.map(log => {
                        const act = log.actionType || ''
                        const change = parseInt(log.qtyChange, 10) || 0
                        const isPlus = change > 0
                        const hasImages = log.images && log.images.length > 0
                        const firstImg = hasImages ? extractImageUrl(log.images[0]) : ''
                        const isQr = isQrSpareLedgerAction(log)
                        const matchedReq = matchSpareRequestForLedgerLog(log, spareRequests)
                        const { reqNo, tracksSource, shift, issuer, targetMc } = resolveSpareLedgerDisplayMeta(log, matchedReq)
                        const tracksList = formatSpareTracksList(tracksSource)

                        const typeBadgeClass = needleActionBadgeClass(act)

                        return (
                          <tr key={log.id || log.logId} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition">
                            <td className="p-3.5 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {log.dateAction || log.createdAt?.split('T')[0] || '-'}
                            </td>
                            <td className="p-3.5 font-mono text-xs font-bold text-sky-700 dark:text-sky-400">
                              {log.setId}
                            </td>
                            <td className="p-3.5">
                              <div className="flex flex-col items-start gap-1">
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs border ${typeBadgeClass}`}>
                                  {needleActionLabel(act)}
                                </span>
                                {isQr && (
                                  <div className="flex items-center gap-1 flex-wrap">
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 text-[10px] font-bold">
                                      <QrCode className="w-3 h-3" />
                                      <span>สแกน QR</span>
                                    </span>
                                    {reqNo && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (matchedReq) {
                                            setSelectedSpareReq(matchedReq)
                                            setPrepareModalOpen(true)
                                          }
                                        }}
                                        className={`font-mono text-[11px] font-bold ${
                                          matchedReq ? 'text-indigo-700 dark:text-indigo-400 hover:underline cursor-pointer' : 'text-slate-600 dark:text-slate-300'
                                        }`}
                                        title={matchedReq ? 'คลิกเพื่อดูรายละเอียดใบเบิก QR' : reqNo}
                                      >
                                        {reqNo}
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </td>
                            <td className="p-3.5">
                              <span className="font-semibold text-slate-700 dark:text-slate-200">{log.stockDetail || 'PM'}</span>
                              {tracksList.length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {tracksList.map((tr) => (
                                    <span
                                      key={tr.key}
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                        tr.group === 'dial'
                                          ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200/70 dark:border-blue-500/30'
                                          : 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-500/30'
                                      }`}
                                    >
                                      {tr.text}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {log.remarks && <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 line-clamp-1">{log.remarks}</p>}
                            </td>
                            <td className="p-3.5 text-right font-bold">
                              <span className={isPlus ? 'text-emerald-600 dark:text-emerald-400' : change < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-600 dark:text-slate-300'}>
                                {isPlus ? `+${change.toLocaleString()}` : change.toLocaleString()}
                              </span>
                            </td>
                            <td className="p-3.5 text-right font-bold text-slate-800 dark:text-slate-100">
                              {log.balanceAfter?.toLocaleString() ?? '-'}
                            </td>
                            <td className="p-3.5 text-xs text-slate-600 dark:text-slate-300">
                              {targetMc && (
                                <div>
                                  <span>เครื่อง: <strong>{targetMc}</strong></span>
                                  {matchedReq?.gauge && <span className="ml-1 text-sky-600 dark:text-sky-400 font-semibold">({matchedReq.gauge})</span>}
                                </div>
                              )}
                              {log.sourceFrom && <span>แหล่งที่มา: {log.sourceFrom}</span>}
                              {log.scrapReason && <span className="text-rose-600 dark:text-rose-400 font-medium">สาเหตุ: {log.scrapReason}</span>}
                              {!targetMc && !log.sourceFrom && !log.scrapReason && '-'}
                            </td>
                            <td className="p-3.5 text-xs text-slate-700 dark:text-slate-200">
                              <div className="font-medium">
                                {log.technician || '-'}
                                {shift && <span className="text-[11px] text-slate-500 dark:text-slate-400 ml-1">({shift})</span>}
                              </div>
                              {issuer && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  ผู้จ่าย: <span className="font-semibold text-slate-700 dark:text-slate-200">{issuer}</span>
                                </div>
                              )}
                            </td>
                            <td className="p-3.5 text-center">
                              {hasImages ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const mappedImgs = log.images.map(img => ({
                                      url: extractImageUrl(img),
                                      name: typeof img === 'object' && img?.name ? img.name : 'หลักฐาน'
                                    })).filter(i => Boolean(i.url))
                                    setGalleryImages(mappedImgs)
                                    setGalleryTitle(`รูปถ่ายหลักฐาน ${log.logId || log.setId}`)
                                    setGallerySubtitle(`${log.actionType} โดย ${log.technician || 'ช่าง'}`)
                                    setActiveGalleryIndex(0)
                                    setGalleryZoom(1)
                                    setGalleryModalOpen(true)
                                  }}
                                  className="w-9 h-9 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 inline-block hover:opacity-80 transition cursor-pointer"
                                >
                                  <NeedleImage src={firstImg} alt="" size="w160" fallbackSrcs={(log.images || []).slice(1)} className="w-full h-full object-cover" />
                                </button>
                              ) : (
                                <span className="text-slate-300 dark:text-slate-600 text-xs">-</span>
                              )}
                            </td>
                            <td className="p-3.5 text-center">
                              {(() => {
                                if (!isReversibleLedgerAction(act)) {
                                  return <span className="text-slate-300 dark:text-slate-600 text-xs">-</span>
                                }
                                const voided = findVoidEntry(historyLogs, log.logId || log.id)
                                if (voided) {
                                  return (
                                    <span
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700"
                                      title={`ยกเลิกแล้วเมื่อ ${voided.dateAction || ''} โดย ${voided.technician || ''}`}
                                    >
                                      <RotateCcw className="w-3 h-3" /> ยกเลิกแล้ว
                                    </span>
                                  )
                                }
                                if (!canEdit) {
                                  return <span className="text-slate-300 dark:text-slate-600 text-xs">-</span>
                                }
                                return (
                                  <button
                                    type="button"
                                    onClick={() => { setVoidTarget(log); setVoidReason('') }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 transition cursor-pointer"
                                    title="ยกเลิกรายการนี้ และคืนยอดกลับเข้าชุดเข็ม"
                                  >
                                    <RotateCcw className="w-3 h-3" /> ยกเลิก + คืนยอด
                                  </button>
                                )
                              })()}
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* TAB 3: SPARE NEEDLE REQUESTS VIEW */}
        {activeTab === 'spare_requests' && (
          <section className="space-y-4">
            {/* Toolbar */}
            <div className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                {/* Status Filter Pills */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { key: 'ALL', label: 'ทั้งหมด', count: spareRequests.length, activeClass: 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900' },
                    { key: 'PENDING', label: '⏳ รอจัดเตรียม (รอจ่าย)', count: spareRequests.filter(r => r.status === 'PENDING').length, activeClass: 'bg-amber-600 text-white' },
                    { key: 'PREPARED', label: '📦 จัดเตรียมแล้ว (รอรับ)', count: spareRequests.filter(r => r.status === 'PREPARED').length, activeClass: 'bg-blue-600 text-white' },
                    { key: 'COMPLETED', label: '✅ รับเข็มเรียบร้อย', count: spareRequests.filter(r => r.status === 'COMPLETED').length, activeClass: 'bg-emerald-600 text-white' },
                    { key: 'DELETING', label: '⏳ กำลังถูกลบ (กู้คืน)', count: spareRequests.filter(r => r.status === 'DELETING').length, activeClass: 'bg-rose-600 text-white' },
                  ].map(tab => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setSpareFilterStatus(tab.key)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center space-x-1.5 ${
                        spareFilterStatus === tab.key ? `${tab.activeClass} font-bold shadow-xs` : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/10 dark:bg-white/15 font-bold">
                        {tab.count}
                      </span>
                    </button>
                  ))}
                </div>

                {/* Search & Keeper Config */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
                  <div className="relative w-full sm:w-64">
                    <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={spareSearchQuery}
                      onChange={(e) => setSpareSearchQuery(e.target.value)}
                      placeholder="ค้นหาเลขที่, เครื่อง, ช่าง..."
                      className="w-full pl-9 pr-4 py-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:border-sky-500 focus:outline-none transition"
                    />
                    {spareSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setSpareSearchQuery('')}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {canAdd && (
                    <button
                      type="button"
                      onClick={() => setCreateSpareModalOpen(true)}
                      className="px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white transition flex items-center justify-center space-x-1.5 cursor-pointer shadow-xs whitespace-nowrap"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>+ ขอเบิกเข็ม Spare</span>
                    </button>
                  )}
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => setTrackConfigModalOpen(true)}
                        className="px-3 py-2 rounded-xl text-xs font-bold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/30 transition flex items-center justify-center space-x-1.5 cursor-pointer shadow-2xs whitespace-nowrap"
                        title="ตั้งค่ารหัสเข็มอัตโนมัติตามเงื่อนไข (เกจ, ประเภท, ผู้ผลิต) และแต่ละ Track"
                      >
                        <span>⚙️ ตั้งค่ารหัสเข็มประจำ Track</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setKeeperConfigModalOpen(true)}
                        className="px-3 py-2 rounded-xl text-xs font-bold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/30 transition flex items-center justify-center space-x-1.5 cursor-pointer shadow-2xs whitespace-nowrap"
                        title="ล็อค LINE USER ID คนคัดเข็มที่จะรับแจ้งเตือนเมื่อมีใบเบิกเข็ม Spare"
                      >
                        <span>🎯 ล็อคคนคัดเข็ม (LINE / TG)</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* List / Table */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-500 dark:text-slate-300 uppercase tracking-wider">
                      <th className="p-3.5">วันที่ / เวลา</th>
                      <th className="p-3.5">เลขที่ใบเบิก</th>
                      <th className="p-3.5">เครื่องจักร (MC)</th>
                      <th className="p-3.5">ช่างผู้ขอ / กะ</th>
                      <th className="p-3.5">Track ที่ต้องการ</th>
                      <th className="p-3.5">หมายเหตุ</th>
                      <th className="p-3.5">สถานะ</th>
                      <th className="p-3.5 text-center">จัดการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {spareRequests
                      .filter(r => {
                        if (spareFilterStatus !== 'ALL' && r.status !== spareFilterStatus) return false
                        if (spareSearchQuery) {
                          const q = spareSearchQuery.toLowerCase()
                          const matchNo = (r.request_no || r.id || '').toLowerCase().includes(q)
                          const matchMc = (r.machine_mc || '').toLowerCase().includes(q)
                          const matchTech = (r.technician_name || '').toLowerCase().includes(q)
                          const matchComment = (r.request_comment || '').toLowerCase().includes(q)
                          if (!matchNo && !matchMc && !matchTech && !matchComment) return false
                        }
                        return true
                      })
                      .length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-12 text-center text-slate-400 dark:text-slate-500">
                          <Layers className="w-10 h-10 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
                          <p className="font-semibold text-sm text-slate-600 dark:text-slate-300">ไม่พบรายการขอเบิกเข็ม Spare</p>
                          <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">ช่างสามารถสแกน QR Code ประจำเครื่องเพื่อส่งคำขอเบิกเข็มได้</p>
                        </td>
                      </tr>
                    ) : (
                      spareRequests
                        .filter(r => {
                          if (spareFilterStatus !== 'ALL' && r.status !== spareFilterStatus) return false
                          if (spareSearchQuery) {
                            const q = spareSearchQuery.toLowerCase()
                            const matchNo = (r.request_no || r.id || '').toLowerCase().includes(q)
                            const matchMc = (r.machine_mc || '').toLowerCase().includes(q)
                            const matchTech = (r.technician_name || '').toLowerCase().includes(q)
                            const matchComment = (r.request_comment || '').toLowerCase().includes(q)
                            if (!matchNo && !matchMc && !matchTech && !matchComment) return false
                          }
                          return true
                        })
                        .map((req) => (
                          <SpareRequestRow key={req.id} req={req} canEdit={canEdit} canDelete={canDelete && canEdit} setSelectedSpareReq={setSelectedSpareReq} setPrepareModalOpen={setPrepareModalOpen} setSelectedEditReq={setSelectedEditReq} setEditSpareModalOpen={setEditSpareModalOpen} setSelectedDeleteReq={setSelectedDeleteReq} setDeleteAckReturned={setDeleteAckReturned} setDeleteConfirmModalOpen={setDeleteConfirmModalOpen} />
                        ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}
      </div>

      {/* ================= MODALS ================= */}

      <TrackNeedleConfigModal
        isOpen={trackConfigModalOpen}
        onClose={() => setTrackConfigModalOpen(false)}
      />

      <GrozNeedleReferenceModal
        isOpen={grozRefModalOpen}
        onClose={() => setGrozRefModalOpen(false)}
      />

      <NeedleModals prepareModalOpen={prepareModalOpen} setPrepareModalOpen={setPrepareModalOpen} selectedSpareReq={selectedSpareReq} keeperConfigModalOpen={keeperConfigModalOpen} setKeeperConfigModalOpen={setKeeperConfigModalOpen} createSpareModalOpen={createSpareModalOpen} setCreateSpareModalOpen={setCreateSpareModalOpen} editSpareModalOpen={editSpareModalOpen} setEditSpareModalOpen={setEditSpareModalOpen} selectedDeleteReq={selectedDeleteReq} deleteConfirmModalOpen={deleteConfirmModalOpen} setDeleteConfirmModalOpen={setDeleteConfirmModalOpen} handleConfirmDeleteSpareRequest={handleConfirmDeleteSpareRequest} stockModalOpen={stockModalOpen} currentStockSet={currentStockSet} needleSets={needleSets} comboboxStore={comboboxStore} addModalOpen={addModalOpen} setAddModalOpen={setAddModalOpen} updateModalOpen={updateModalOpen} setUpdateModalOpen={setUpdateModalOpen} currentUpdateSet={currentUpdateSet} historyModalOpen={historyModalOpen} setHistoryModalOpen={setHistoryModalOpen} currentHistorySet={currentHistorySet} galleryModalOpen={galleryModalOpen} setGalleryModalOpen={setGalleryModalOpen} galleryImages={galleryImages} openStockModal={openStockModal} toast={toast} voidTarget={voidTarget} setVoidTarget={setVoidTarget} voidReason={voidReason} setVoidReason={setVoidReason} voidSaving={voidSaving} handleConfirmVoidLedger={handleConfirmVoidLedger} needleActionLabel={needleActionLabel} formatSignedQty={formatSignedQty} activeGalleryIndex={activeGalleryIndex} setActiveGalleryIndex={setActiveGalleryIndex} currentGallerySet={currentGallerySet} galleryTitle={galleryTitle} setGalleryTitle={setGalleryTitle} gallerySubtitle={gallerySubtitle} setGallerySubtitle={setGallerySubtitle} galleryZoom={galleryZoom} setGalleryZoom={setGalleryZoom} setGalleryImages={setGalleryImages} historyLogs={historyLogs} setHistoryLogs={setHistoryLogs} deleteAckReturned={deleteAckReturned} setDeleteAckReturned={setDeleteAckReturned} deleteLoading={deleteLoading} openUpdate={openUpdate} selectedEditReq={selectedEditReq} setSelectedEditReq={setSelectedEditReq} canAdd={canAdd} canEdit={canEdit} canManageSecurityFields={user?.role === 'admin'} learnValues={learnValues} loadData={loadData} setNeedleSets={setNeedleSets} setSpareRequests={setSpareRequests} setStockModalOpen={setStockModalOpen} user={user} NeedleHistoryAPI={NeedleHistoryAPI} />

    </div>
  )
}


