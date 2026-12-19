import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import jsQR from 'jsqr'
import { format } from 'date-fns'
import {
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react'
import {
  CylinderAPI,
  MachineAPI,
  NeedleConditionAPI,
  NEEDLE_STATUSES,
  AuditLogAPI,
} from '../../api/entities'
import { useAuth } from '../../contexts/AuthContext'
import { useRealtimeTables } from '../../api/realtimeSync'
import { useToast } from '../../components/ui/Toast'
import { conflictVersionOf, loadConflictLiveRow } from '../../utils/conflictVersion'
import { useT } from '../../contexts/LanguageContext'
import usePagePerms from '../../hooks/usePagePerms'
import SearchInput from '../../components/ui/SearchInput'
import { INIT_FS } from '../../components/ui/FilterSortPanel'
import { applyFilterSort } from '../../utils/filterSort'
import { getDirectImageUrl, getImageFallbackUrls } from '../../utils/imageUrlUtils'
import { uploadMediaBatch, convertHeicDataUrlIfNeeded } from '../../modules/media'
import {
  buildCylinderInspectionSync,
  shouldApplyCylinderInspectionSync,
  sortInspectionsNewestFirst,
  sortCylindersActiveFirst,
  findMatchingCylinderBySerial,
  normalizeCylinderType,
  getCylinderTypeOptions,
  resolveInspectionOrderTimestamp,
  normalizeNeedleStatusForFilter,
  STANDARD_NEEDLE_STATUSES,
} from '../../utils/needleConditionSync'
import { isMissingRowErrorStrict } from '../../utils/inventory'
import { buildCounterFields, computeCounterDiff, isCounterTargetChanged, normalizeCounter, pickPreviousWithCounter } from '../../utils/counterDiff'

import { NEEDLE_IMAGE_FOLDER, normalizeSerial, normalizeMachine, parseNeedleImages, resolveNeedleCounterDiff } from './needleConditionParts.jsx'
import NeedleConditionActionButtons from './NeedleConditionActionButtons.jsx'
import { NeedleConditionStats } from './needleConditionStats.jsx'
import { NeedleConditionTable } from './needleConditionTable.jsx'
import { NeedleConditionForm } from './needleConditionForm.jsx'
import { NeedleHistoryDrawer } from './needleHistoryDrawer.jsx'
import { NeedleDetailDrawer } from './needleDetailDrawer.jsx'
import { NeedleImageModal } from './needleImageModal.jsx'
import { NeedlePdfModal } from './needlePdfModal.jsx'
import { NeedleScannerModal } from './needleScannerModal.jsx'

export default function NeedleCondition() {
  const { t } = useT()
  const { user } = useAuth()
  const toast = useToast()
  const { canAdd, canEdit, canDelete } = usePagePerms('pm')

  const [records, setRecords] = useState([])
  const [cylinders, setCylinders] = useState([])
  const [machines, setMachines] = useState([])
  const [loading, setLoading] = useState(true)

  // Filters & Search
  const [search, setSearch] = useState('')
  const [filterSort, setFilterSort] = useState(INIT_FS)
  const [selectedType, setSelectedType] = useState('ALL')
  const [selectedStatus, setSelectedStatus] = useState('ALL')

  const [isFilterOpen, setIsFilterOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('needle_condition_filter_open')
      return saved !== null ? JSON.parse(saved) : false
    } catch {
      return false
    }
  })

  const toggleFilter = useCallback(() => {
    setIsFilterOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem('needle_condition_filter_open', JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  // Modals & Drawers
  const [formModalOpen, setFormModalOpen] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [historyDrawerItem, setHistoryDrawerItem] = useState(null)
  const [detailItem, setDetailItem] = useState(null)
  const [previewImageModal, setPreviewImageModal] = useState(null) // { url, title }
  const [pdfItem, setPdfItem] = useState(null)

  // Form State
  const initialForm = {
    id: null,
    serial: '',
    machine_mc: '',
    location: '',
    type: 'Single Jersey',
    doc_date: format(new Date(), 'yyyy-MM-dd'),
    counter: '',
    counter_prev: '',
    counter_prev_date: '',
    counter_diff: 0,
    status: 'สึกเล็กน้อย',
    custom_status: '',
    needle_condition: '',
    remark: '',
    images: [],
    inspector: user?.full_name || user?.username || 'ช่างประจำกะ',
  }
  const [formData, setFormData] = useState(initialForm)
  const [uploadingImage, setUploadingImage] = useState(false)
  const uploadGenRef = useRef(0)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const lastAutoSerialRef = useRef('')

  // Scanner Video & Stream State
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const streamRef = useRef(null)
  const animationFrameRef = useRef(null)
  const [facingMode, setFacingMode] = useState('environment') // 'environment' or 'user'
  const [cameraError, setCameraError] = useState('')
  const [scanning, setScanning] = useState(false)

  // Load all initial data
  const loadData = async ({ silent = false } = {}) => {
    if (!silent) setLoading(true)
    try {
      const [ncData, cylData, mcData] = await Promise.allSettled([
        NeedleConditionAPI.list(),
        CylinderAPI.list(),
        MachineAPI.list(),
      ])

      const list = ncData.status === 'fulfilled' ? (ncData.value || []) : []
      const cyls = cylData.status === 'fulfilled' ? (cylData.value?.data || cylData.value || []) : []
      const mcs = mcData.status === 'fulfilled' ? (mcData.value?.data || mcData.value || []) : []

      setRecords(list)
      setCylinders(cyls)
      setMachines(mcs)
    } catch (e) {
      if (!silent) toast.error('โหลดข้อมูลสภาพเข็มไม่สำเร็จ', e.message)
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useRealtimeTables(['needle_conditions', 'cylinders', 'machines', 'appconfigs'], () => {
    loadData({ silent: true })
  })

  useEffect(() => {
    loadData()
  }, [])

  // Fast Cylinder lookup map by Serial & Machine
  const cylinderMap = useMemo(() => {
    const map = new Map()
    const activeFirst = sortCylindersActiveFirst(cylinders)
    // Pass 1: register primary serial identifiers (active/in-use cylinders take precedence over SWAPPED rows)
    activeFirst.forEach((cyl) => {
      const sOld = normalizeSerial(cyl.Serial_OLD)
      const sNow = normalizeSerial(cyl.Serial_NOW)
      const sId = cyl.id ? String(cyl.id).toUpperCase() : ''
      if (sOld && !map.has(sOld)) map.set(sOld, cyl)
      if (sNow && !map.has(sNow)) map.set(sNow, cyl)
      if (sId && !map.has(sId)) map.set(sId, cyl)
    })
    // Pass 2: register current active NewMC (prioritize Machine_Ref "in-use" and non-SWAPPED cylinders over historical/swapped rows)
    activeFirst.forEach((cyl) => {
      const mcNew = normalizeMachine(cyl.NewMC)
      if (mcNew && !map.has(mcNew)) map.set(mcNew, cyl)
    })
    // Pass 3: register Standard / Machine_Ref fallbacks only if no active NewMC matched
    activeFirst.forEach((cyl) => {
      const mcStd = normalizeMachine(cyl.Standard)
      const mcRef = normalizeMachine(cyl.Machine_Ref)
      if (mcStd && !map.has(mcStd)) map.set(mcStd, cyl)
      if (mcRef && !map.has(mcRef)) map.set(mcRef, cyl)
    })
    return map
  }, [cylinders])

  // Dynamic Cylinder Types from DB + knitting standards
  const cylinderTypeOptions = useMemo(() => {
    return getCylinderTypeOptions(cylinders)
  }, [cylinders])

  // Group inspections to get the LATEST state per Serial/Cylinder
  // "เมื่อมีการเพิ่มข้อมูลเข้าไปใหม่ ให้แทนที่ด้วยข้อมูลล่าสุด"
  const { latestRecords, historyMap } = useMemo(() => {
    const history = new Map()
    const latest = new Map()

    // Newest first: inspection date, then save time — two inspections on the
    // same day must not fall back to insertion order (the older one used to win).
    const sorted = sortInspectionsNewestFirst(records)

    sorted.forEach((rec) => {
      const key = normalizeSerial(rec.serial) || normalizeMachine(rec.machine_mc) || rec.id
      if (!history.has(key)) {
        history.set(key, [])
      }
      history.get(key).push(rec)

      // Only set latest once (first one encountered since sorted descending)
      if (!latest.has(key)) {
        latest.set(key, rec)
      }
    })

    return {
      latestRecords: Array.from(latest.values()),
      historyMap: history,
    }
  }, [records])

  // KPI Summary Counts
  const stats = useMemo(() => {
    const total = latestRecords.length
    const normal = latestRecords.filter((r) => r.status === 'สึกเล็กน้อย' || r.status === 'NORMAL').length
    const watch = latestRecords.filter((r) => r.status === 'สึกปานกลาง' || r.status === 'สึกมาก' || r.status === 'WATCH' || r.status === 'WORN').length
    const broken = latestRecords.filter((r) => r.status === 'สึกมาก(ควรเปลี่ยน)' || r.status === 'BROKEN').length
    const custom = latestRecords.filter((r) => !['สึกเล็กน้อย', 'สึกปานกลาง', 'สึกมาก', 'สึกมาก(ควรเปลี่ยน)', 'NORMAL', 'WATCH', 'WORN', 'BROKEN'].includes(r.status)).length

    return { total, normal, watch, broken, custom }
  }, [latestRecords])

  // Filtered & Searched Rows
  const filteredRows = useMemo(() => {
    return latestRecords.filter((r) => {
      // Type filter
      if (selectedType !== 'ALL') {
        const typeStr = String(r.type || '').toLowerCase()
        if (selectedType === 'Single' && !typeStr.includes('single') && typeStr !== 's') return false
        if (selectedType === 'Double' && !typeStr.includes('double') && typeStr !== 'd') return false
        if (selectedType === 'Jac' && !typeStr.includes('jac')) return false
      }

      // Status filter
      if (selectedStatus !== 'ALL' && normalizeNeedleStatusForFilter(r.status) !== selectedStatus) {
        return false
      }

      // Search term
      if (search.trim()) {
        const term = search.toLowerCase()
        const match = [
          r.serial,
          r.machine_mc,
          r.location,
          r.type,
          r.counter,
          r.status,
          r.needle_condition,
          r.remark,
          r.inspector,
        ].some((v) => String(v || '').toLowerCase().includes(term))
        if (!match) return false
      }

      return true
    })
  }, [latestRecords, selectedType, selectedStatus, search])

  // Columns for Table & FilterSort
  const cols = useMemo(() => [
    { field: 'serial', label: 'ซีเรียล (Serial)', type: 'text', width: '130px' },
    { field: 'machine_mc', label: 'เครื่อง (MC)', type: 'text', width: '120px' },
    { field: 'location', label: 'ตำแหน่ง', type: 'text', width: '120px' },
    { field: 'type', label: 'ประเภท', type: 'text', width: '130px' },
    { field: 'counter', label: 'Counter ล่าสุด', type: 'number', width: '130px' },
    { field: 'status', label: 'สภาพเข็ม', type: 'select', width: '150px' },
    { field: 'images', label: 'รูปภาพ', type: 'text', width: '120px' },
    { field: 'doc_date', label: 'วันที่ตรวจล่าสุด', type: 'date', width: '130px' },
    { field: 'inspector', label: 'ผู้ตรวจ', type: 'text', width: '130px' },
    { field: 'needle_condition', label: 'รายละเอียดสภาพเข็ม', type: 'text', width: '180px' },
  ], [])

  const displayRows = useMemo(
    () => applyFilterSort(filteredRows, cols, filterSort),
    [filteredRows, cols, filterSort]
  )

  // Auto-populate when Serial is selected/scanned
  const populateFromSerial = (inputSerial, { silent = false } = {}) => {
    const raw = String(inputSerial || '').trim()
    if (!raw) return

    // Clean any URL scheme if scanned from QR URL (e.g. https://.../repair/SN-1234)
    let cleanCode = raw
    if (raw.includes('/repair/')) {
      const parts = raw.split('/repair/')
      cleanCode = decodeURIComponent(parts[1]?.split('?')[0] || raw)
    }

    const serialKey = normalizeSerial(cleanCode)
    const machineKey = normalizeMachine(cleanCode)
    const cyl = cylinderMap.get(serialKey) || cylinderMap.get(machineKey)
    const resolvedMcKey = normalizeMachine(cyl?.NewMC || cyl?.Standard || machineKey)
    const resolvedSerialKey = normalizeSerial(cyl?.Serial_OLD || cyl?.Serial_NOW || serialKey)
    const mcObj = machines.find((m) => {
      const mKey = normalizeMachine(m.Mc || m.Machine_MC || m.name)
      return (machineKey && mKey === machineKey) || (resolvedMcKey && mKey === resolvedMcKey)
    })

    // If typing manually and no matching cylinder/machine is resolved yet, do not overwrite fields
    if (!cyl && !mcObj && silent) {
      return
    }

    // Lookup the most recent earlier inspection that actually has a counter,
    // so the difference can be worked out when the new reading is typed in.
    const prevCondition = pickPreviousWithCounter(records, {
      matches: (r) =>
        (resolvedSerialKey && normalizeSerial(r.serial) === resolvedSerialKey) ||
        (resolvedMcKey && normalizeMachine(r.machine_mc) === resolvedMcKey),
      excludeId: formData.id || undefined,
      getCounter: (r) => r.counter,
      beforeDate: formData.doc_date,
    })

    const serialOld = cyl?.Serial_OLD || cyl?.Serial_NOW || ''
    const scannedFallbackSerial = !cyl && !mcObj && !silent ? cleanCode : ''
    const machineMc = cyl?.NewMC || cyl?.Standard || mcObj?.Mc || mcObj?.Machine_MC || ''
    const location = cyl?.Location || mcObj?.Location || 'In-use'
    const resolvedType = normalizeCylinderType(cyl?.Type || mcObj?.Type)
    const targetChanged = isCounterTargetChanged(
      { serial: normalizeSerial(formData.serial), machine: normalizeMachine(formData.machine_mc) },
      {
        serial: normalizeSerial(serialOld || scannedFallbackSerial || formData.serial),
        machine: normalizeMachine(machineMc || formData.machine_mc),
      }
    )

    if (serialOld || scannedFallbackSerial) {
      lastAutoSerialRef.current = serialOld || scannedFallbackSerial
    }

    setFormData((prev) => ({
      ...prev,
      serial: serialOld || scannedFallbackSerial || prev.serial,
      machine_mc: machineMc || prev.machine_mc,
      location: location || prev.location,
      type: resolvedType || prev.type || 'Single Jersey',
      doc_date: prev.doc_date || format(new Date(), 'yyyy-MM-dd'),
      inspector: prev.inspector || user?.full_name || user?.username || 'ช่างประจำกะ',
      counter: targetChanged ? '' : (prev.counter || ''),
      counter_prev: prevCondition ? String(normalizeCounter(prevCondition.counter)) : (targetChanged ? '' : (prev.counter_prev || '')),
      counter_prev_date: prevCondition?.doc_date || (targetChanged ? '' : (prev.counter_prev_date || '')),
      counter_diff: targetChanged ? 0 : (prev.counter ? computeCounterDiff(prev.counter, prevCondition?.counter) : 0),
    }))

    if (cyl) {
      toast.success(
        'ดึงข้อมูลกระบอกอัตโนมัติสำเร็จ',
        `ซีเรียล: ${serialOld} · เครื่อง: ${machineMc || '—'} · ประเภท: ${resolvedType}`
      )
    } else if (mcObj) {
      toast.success(
        'ดึงข้อมูลเครื่องจักรสำเร็จ',
        `เครื่อง: ${machineMc || '—'} · ประเภท: ${resolvedType}`
      )
    } else if (!silent) {
      toast.warning(
        'ไม่พบข้อมูลกระบอกในทะเบียน',
        `กรอกซีเรียล ${cleanCode} ให้อัตโนมัติ กรุณาตรวจสอบเครื่องจักร`
      )
    }
  }

  // Auto-populate when Machine MC is selected/changed
  const populateFromMachine = (inputMachine) => {
    const raw = String(inputMachine || '').trim()
    if (!raw) return

    const key = normalizeMachine(raw)
    const prevKey = normalizeMachine(formData.machine_mc)
    const mcSwitched = Boolean(prevKey && prevKey !== key)
    const cyl = cylinderMap.get(key)
    const mcObj = machines.find((m) => normalizeMachine(m.Mc || m.Machine_MC || m.name) === key)

    if (!cyl && !mcObj) return

    const serialOld = cyl?.Serial_OLD || cyl?.Serial_NOW || ''
    const location = cyl?.Location || mcObj?.Location || 'In-use'
    const resolvedType = normalizeCylinderType(cyl?.Type || mcObj?.Type)

    const prevCondition = pickPreviousWithCounter(records, {
      matches: (r) => normalizeMachine(r.machine_mc) === key || (serialOld && normalizeSerial(r.serial) === normalizeSerial(serialOld)),
      excludeId: formData.id || undefined,
      getCounter: (r) => r.counter,
      beforeDate: formData.doc_date,
    })

    const prevAutoSerial = lastAutoSerialRef.current
    const prevTargetSerial = normalizeSerial(formData.serial)
    const prevTargetMachine = normalizeMachine(formData.machine_mc)
    if (serialOld) {
      lastAutoSerialRef.current = serialOld
    } else if (mcSwitched && formData.serial === prevAutoSerial) {
      lastAutoSerialRef.current = ''
    }

    setFormData((prev) => {
      const nextSerial = mcSwitched
        ? (serialOld || (prev.serial === prevAutoSerial ? '' : prev.serial))
        : (prev.serial || serialOld)
      const nextLocation = mcSwitched ? location : (prev.location || location)
      const targetChanged = isCounterTargetChanged(
        { serial: prevTargetSerial, machine: prevTargetMachine },
        { serial: normalizeSerial(nextSerial), machine: normalizeMachine(raw) }
      )
      return {
        ...prev,
        machine_mc: raw,
        serial: nextSerial,
        location: nextLocation,
        type: resolvedType || prev.type || 'Single Jersey',
        counter: targetChanged ? '' : prev.counter,
        counter_prev: prevCondition
          ? String(normalizeCounter(prevCondition.counter))
          : (targetChanged ? '' : prev.counter_prev),
        counter_prev_date: prevCondition?.doc_date || (targetChanged ? '' : prev.counter_prev_date),
        counter_diff: targetChanged
          ? 0
          : (prev.counter
            ? (prevCondition ? computeCounterDiff(prev.counter, prevCondition.counter) : prev.counter_diff)
            : prev.counter_diff),
      }
    })

    toast.success(
      'ดึงข้อมูลเครื่องและกระบอกสำเร็จ',
      `เครื่อง: ${raw} · กระบอก: ${serialOld || '—'} · ประเภท: ${resolvedType}`
    )
  }

  // ── QR CAMERA SCANNER LOGIC ──────────────────────────────
  const scannerActiveRef = useRef(false)
  const mountedRef = useRef(true)
  const cameraReqGenRef = useRef(0)
  const scannerOpenTimerRef = useRef(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      scannerActiveRef.current = false
      cameraReqGenRef.current += 1
      if (scannerOpenTimerRef.current) {
        clearTimeout(scannerOpenTimerRef.current)
        scannerOpenTimerRef.current = null
      }
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current)
        animationFrameRef.current = null
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop())
        streamRef.current = null
      }
    }
  }, [])

  const startCamera = async (mode = facingMode) => {
    if (!mountedRef.current) return
    const reqGen = ++cameraReqGenRef.current
    scannerActiveRef.current = true
    setCameraError('')
    setScanning(true)
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop())
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: mode,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      })
      if (!mountedRef.current || !scannerActiveRef.current || cameraReqGenRef.current !== reqGen) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        videoRef.current.setAttribute('playsinline', true)
        videoRef.current.play()
        animationFrameRef.current = requestAnimationFrame(tickScan)
      }
    } catch (err) {
      if (!mountedRef.current || !scannerActiveRef.current || cameraReqGenRef.current !== reqGen) return
      console.error('Camera access error:', err)
      setCameraError('ไม่สามารถเข้าถึงกล้องได้ กรุณาอนุญาตการใช้งานกล้อง หรือเลือกไฟล์รูป QR แทน')
      setScanning(false)
    }
  }

  const stopCamera = () => {
    scannerActiveRef.current = false
    cameraReqGenRef.current += 1
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current)
      animationFrameRef.current = null
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
    setScanning(false)
  }

  const tickScan = () => {
    if (videoRef.current && videoRef.current.readyState === videoRef.current.HAVE_ENOUGH_DATA) {
      const video = videoRef.current
      const canvas = canvasRef.current
      if (canvas) {
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)

        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const code = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'dontInvert',
        })

        if (code && code.data) {
          // Success! Found QR code
          try {
            if (navigator.vibrate) navigator.vibrate(100)
          } catch {}

          stopCamera()
          setScannerOpen(false)
          populateFromSerial(code.data)
          setFormModalOpen(true)
          return
        }
      }
    }
    animationFrameRef.current = requestAnimationFrame(tickScan)
  }

  const toggleCameraFacing = () => {
    const nextMode = facingMode === 'environment' ? 'user' : 'environment'
    setFacingMode(nextMode)
    startCamera(nextMode)
  }

  // Scan QR code from uploaded image file
  const handleQrImageUpload = (e) => {
    const file = e.target.files?.[0]
    if (e.target) e.target.value = ''
    if (!file) return

    const reader = new FileReader()
    reader.onload = (event) => {
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        canvas.width = img.width
        canvas.height = img.height
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0)
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const code = jsQR(imgData.data, imgData.width, imgData.height)

        if (code && code.data) {
          setScannerOpen(false)
          populateFromSerial(code.data)
          setFormModalOpen(true)
        } else {
          toast.warning('ไม่พบ QR Code ในรูปภาพ', 'กรุณาลองเลือกรูปที่ชัดเจนกว่านี้')
        }
      }
      img.src = event.target.result
    }
    reader.readAsDataURL(file)
  }

  // Cancel any in-flight photo upload UI lock when closing/switching inspection modal
  useEffect(() => {
    uploadGenRef.current += 1
    setUploadingImage(false)
  }, [formModalOpen, formData?.id])

  // Handle Photo upload for Needle Condition
  const handlePhotoUpload = async (e) => {
    const files = Array.from(e.target.files || [])
    if (e.target) e.target.value = ''
    if (!files.length) return

    const activeGen = uploadGenRef.current
    setUploadingImage(true)
    try {
      const results = await uploadMediaBatch(files, {
        folderName: NEEDLE_IMAGE_FOLDER,
        fallbackToLocal: true,
      })
      if (uploadGenRef.current !== activeGen) return
      const newUrls = results.map((r) => r.imageUrl || r.url || r.dataUrl).filter(Boolean)
      const hasLocalFallback = results.some((r) => r?.isLocalFallback || r?.source === 'local')

      setFormData((prev) => ({
        ...prev,
        images: [...(prev.images || []), ...newUrls],
      }))
      if (hasLocalFallback) {
        toast.warning('อัปโหลดขึ้น Drive ไม่สำเร็จ', `แนบ ${newUrls.length} รูปเป็นข้อมูลชั่วคราวในเครื่องแทน`)
      } else {
        toast.success('อัปโหลดรูปสำเร็จ', `เพิ่ม ${newUrls.length} รูป (แปลงเป็น JPEG คมชัดเรียบร้อย)`)
      }
    } catch (err) {
      if (uploadGenRef.current === activeGen) {
        toast.error('อัปโหลดรูปไม่สำเร็จ', err?.message || String(err || ''))
      }
    } finally {
      if (uploadGenRef.current === activeGen) {
        setUploadingImage(false)
      }
    }
  }

  const readFileAsDataUrl = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = (ev) => resolve(ev.target.result)
      reader.onerror = reject
      reader.readAsDataURL(file)
    })

  const removePhoto = (idx) => {
    setFormData((prev) => ({
      ...prev,
      images: prev.images.filter((_, i) => i !== idx),
    }))
  }

  // Save / Submit Inspection Record
  const handleSubmitForm = async (e) => {
    e.preventDefault()
    if (formData.id ? !canEdit : !canAdd) return
    if (savingRef.current || saving || uploadingImage) return
    if (!formData.serial && !formData.machine_mc) {
      return toast.warning('กรุณาระบุข้อมูล', 'กรุณาระบุซีเรียล หรือรหัสเครื่องจักร')
    }

    savingRef.current = true
    setSaving(true)
    try {
      const finalStatus = formData.status === 'ระบุเอง'
        ? (formData.custom_status?.trim() || 'ระบุเอง')
        : (formData.status || 'สึกเล็กน้อย')

      const payload = {
        serial: formData.serial,
        machine_mc: formData.machine_mc,
        location: formData.location,
        type: formData.type,
        doc_date: formData.doc_date || format(new Date(), 'yyyy-MM-dd'),
        counter: Number(formData.counter) || 0,
        counter_prev: normalizeCounter(formData.counter_prev),
        counter_diff: computeCounterDiff(formData.counter, formData.counter_prev),
        counter_prev_date: formData.counter_prev_date || '',
        status: finalStatus,
        needle_condition: formData.needle_condition || '',
        remark: formData.remark || '',
        images: formData.images || [],
        inspector: formData.inspector || user?.full_name || user?.username || 'ช่างประจำกะ',
      }

      let savedCondition = null
      if (formData.id) {
        const expectedVersion = formData.updated_at || formData.Updated_At || null
        if (expectedVersion && typeof NeedleConditionAPI.updateCas === 'function') {
          savedCondition = await NeedleConditionAPI.updateCas(formData.id, payload, { expectedUpdatedAt: expectedVersion })
        } else {
          savedCondition = await NeedleConditionAPI.update(formData.id, payload)
        }
        toast.success('แก้ไขข้อมูลสภาพเข็มสำเร็จ')
      } else {
        savedCondition = await NeedleConditionAPI.create(payload)
        toast.success('บันทึกข้อมูลสภาพเข็มสำเร็จ', `อัปเดตสถานะล่าสุดของ ${payload.serial || payload.machine_mc} เรียบร้อย`)
      }

      // Auto-Sync Q3: Update matching cylinder's Last_Check_Date and status
      const targetSerial = payload.serial
      if (targetSerial && Array.isArray(cylinders)) {
        try {
          const matchingCyl = findMatchingCylinderBySerial(cylinders, targetSerial)
          if (matchingCyl) {
            const cylId = matchingCyl.id || matchingCyl._id
            const docDateStr = String(payload.doc_date || format(new Date(), 'yyyy-MM-dd')).slice(0, 10)
            // Use the inspection's own created_at as its ordering identity so
            // an older same-day form saved later cannot overwrite a newer one.
            // Editing the same record compares equal and is still applied.
            const existingCondition = formData.id
              ? records.find((r) => r.id === formData.id)
              : null
            const incomingCheckAt = resolveInspectionOrderTimestamp({
              existingCheck: existingCondition,
              savedCheck: savedCondition,
              fallback: new Date().toISOString(),
            })
            // Re-read the live cylinder so a stale list snapshot cannot roll
            // Last_Check_Date/Status back after a concurrent swap/inspection.
            let liveCyl = matchingCyl
            try {
              if (typeof CylinderAPI.get === 'function') {
                liveCyl = (await CylinderAPI.get(cylId)) || matchingCyl
              }
            } catch (liveErr) {
              // Missing live row → skip the sync; transient read failure falls
              // back to the snapshot so the feature keeps working offline.
              if (isMissingRowErrorStrict(liveErr)) liveCyl = null
              else liveCyl = matchingCyl
            }
            if (liveCyl && shouldApplyCylinderInspectionSync(
              liveCyl.Last_Check_Date,
              docDateStr,
              liveCyl.Last_Check_At,
              incomingCheckAt,
            )) {
              const updateFields = buildCylinderInspectionSync({
                docDate: docDateStr,
                checkAt: incomingCheckAt,
                inspectionStatus: payload.status,
                currentStatus: liveCyl.Status_Now,
              })
              if (liveCyl.updated_at && typeof CylinderAPI.updateCas === 'function') {
                await CylinderAPI.updateCas(cylId, updateFields, { expectedUpdatedAt: liveCyl.updated_at })
              } else {
                await CylinderAPI.update(cylId, updateFields)
              }
            }
          }
        } catch (cylSyncErr) {
          console.warn('Cylinder auto-update from NeedleCondition warning:', cylSyncErr)
        }
      }

      // Log in AuditLog
      try {
        await AuditLogAPI.create({
          Module: 'PM_NEEDLE',
          ActionType: formData.id ? 'UPDATE' : 'CREATE',
          RecordID: payload.serial || payload.machine_mc,
          FieldName: 'NeedleCondition',
          NewValue: JSON.stringify(payload),
          User: user?.full_name || user?.username || 'system',
          Comment: `บันทึกสภาพเข็ม: ${payload.serial} (Counter: ${payload.counter}, สถานะ: ${payload.status})`,
        })
      } catch {}

      setFormModalOpen(false)
      setFormData(initialForm)
      await loadData()
    } catch (err) {
      const live = await loadConflictLiveRow({ api: NeedleConditionAPI, id: formData.id, error: err })
      if (live) {
        const version = conflictVersionOf(live)
        setFormData((prev) => ({ ...prev, updated_at: version, Updated_At: version }))
        toast.warning('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น', 'โหลดเวอร์ชันล่าสุดแล้ว กรุณาตรวจสอบและกดบันทึกอีกครั้ง')
        return
      }
      toast.error('บันทึกข้อมูลไม่สำเร็จ', err?.message || String(err || ''))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const handleEdit = (item) => {
    if (!canEdit) return
    const rawStatus = item.status === 'NORMAL' ? 'สึกเล็กน้อย' :
      item.status === 'WATCH' ? 'สึกปานกลาง' :
      item.status === 'WORN' ? 'สึกมาก' :
      item.status === 'BROKEN' ? 'สึกมาก(ควรเปลี่ยน)' :
      item.status || 'สึกเล็กน้อย'

    const isStandard = STANDARD_NEEDLE_STATUSES.includes(rawStatus)
    setFormData({
      id: item.id,
      updated_at: item.updated_at ?? item.Updated_At ?? null,
      serial: item.serial || '',
      machine_mc: item.machine_mc || '',
      location: item.location || '',
      type: normalizeCylinderType(item.type) || 'Single Jersey',
      doc_date: item.doc_date || format(new Date(), 'yyyy-MM-dd'),
      counter: item.counter ? String(item.counter) : '',
      counter_prev: item.counter_prev ? String(item.counter_prev) : '',
      counter_prev_date: item.counter_prev_date || '',
      counter_diff: resolveNeedleCounterDiff(item),
      status: isStandard ? rawStatus : 'ระบุเอง',
      custom_status: isStandard ? '' : rawStatus,
      needle_condition: item.needle_condition || '',
      remark: item.remark || '',
      images: parseNeedleImages(item.images),
      inspector: item.inspector || user?.full_name || user?.username || 'ช่างประจำกะ',
    })
    setFormModalOpen(true)
  }

  const handleDelete = async (id, serial) => {
    if (!canDelete) return
    if (!confirm(`ต้องการลบรายการสภาพเข็มของ "${serial || 'รายการนี้'}" หรือไม่?`)) return
    try {
      await NeedleConditionAPI.delete(id)
      toast.success('ลบข้อมูลสภาพเข็มสำเร็จ')
      await loadData()
    } catch (err) {
      toast.error('ลบข้อมูลไม่สำเร็จ', err?.message || String(err || ''))
    }
  }

  // Open Scanner Modal
  const openQrScanner = () => {
    setScannerOpen(true)
    if (scannerOpenTimerRef.current) clearTimeout(scannerOpenTimerRef.current)
    scannerOpenTimerRef.current = setTimeout(() => {
      scannerOpenTimerRef.current = null
      if (!mountedRef.current) return
      startCamera('environment')
    }, 200)
  }

  const closeQrScanner = () => {
    if (scannerOpenTimerRef.current) {
      clearTimeout(scannerOpenTimerRef.current)
      scannerOpenTimerRef.current = null
    }
    stopCamera()
    setScannerOpen(false)
  }

  // Helper for Status Badge
  const renderStatusBadge = (statusValue) => {
    const normalized = statusValue === 'NORMAL' ? 'สึกเล็กน้อย' :
      statusValue === 'WATCH' ? 'สึกปานกลาง' :
      statusValue === 'WORN' ? 'สึกมาก' :
      statusValue === 'BROKEN' ? 'สึกมาก(ควรเปลี่ยน)' :
      statusValue

    const config = NEEDLE_STATUSES.find((s) => s.value === normalized || s.value === statusValue) || {
      label: normalized || statusValue || 'สึกเล็กน้อย',
      bg: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20',
    }
    return (
      <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${config.bg}`}>
        <span className="w-1.5 h-1.5 rounded-full bg-current" />
        <span>{config.label}</span>
      </span>
    )
  }

  const hasActiveFilters = Boolean(search.trim() || selectedType !== 'ALL' || selectedStatus !== 'ALL')
  const clearAllFilters = useCallback(() => {
    setSearch('')
    setSelectedType('ALL')
    setSelectedStatus('ALL')
  }, [])

  return (
    <div className="space-y-4">
      {/* ── TOP UTILITY ACTION BUTTONS ROW (Placed directly below menu tabs) ── */}
      <NeedleConditionActionButtons
        canAdd={canAdd}
        openQrScanner={openQrScanner}
        onOpenCreateForm={() => {
          setFormData(initialForm)
          setFormModalOpen(true)
        }}
        cols={cols}
        displayRows={displayRows}
        loadData={loadData}
        loading={loading}
      />

      {/* ── TOP KPI STATS SUMMARY ─────────────────────────────────── */}
      <NeedleConditionStats stats={stats} />

      {/* ── UNIFIED COLLAPSIBLE SEARCH & FILTERS TOOLBAR ─────────────────────────────── */}
      <div
        data-testid="needle-condition-unified-filter-box"
        className="rounded-2xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800/90 shadow-2xs overflow-hidden transition-all"
      >
        {/* Accordion Header */}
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
            {hasActiveFilters ? (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shrink-0">
                กำลังกรอง ({displayRows.length}/{latestRecords.length})
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono text-slate-500 bg-slate-100 dark:bg-slate-800 shrink-0">
                {latestRecords.length} รายการ
              </span>
            )}
            <div className="flex items-center gap-1.5 ml-auto shrink-0 pr-0.5">
              {hasActiveFilters && (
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
            data-testid="needle-condition-filter-content"
            className="p-3.5 pt-3 border-t border-slate-200/60 dark:border-slate-800/60 space-y-3 animate-fadeIn"
          >
            {/* Single-row horizontal scrollable search & filters */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 select-none whitespace-nowrap">
              <div className="min-w-[220px] sm:min-w-[280px] flex-1">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="ค้นหา Serial, เครื่อง MC, ตำแหน่ง, ช่างผู้ตรวจ..."
                  className="w-full"
                />
              </div>

              {/* Type Filter */}
              <select
                value={selectedType}
                onChange={(e) => setSelectedType(e.target.value)}
                className="select text-xs font-semibold py-2 px-3 min-w-[130px] shrink-0"
              >
                <option value="ALL">ทุกประเภทเครื่อง</option>
                <option value="Single">🔵 Single Jersey</option>
                <option value="Double">🟢 Double Jersey</option>
                <option value="Jac">✨ Jacquard</option>
              </select>

              {/* Status Filter */}
              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="select text-xs font-semibold py-2 px-3 min-w-[130px] shrink-0"
              >
                <option value="ALL">ทุกสภาพเข็ม</option>
                {NEEDLE_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>

      <NeedleConditionTable displayRows={displayRows} loading={loading} canEdit={canEdit} canDelete={canDelete} historyMap={historyMap} setDetailItem={setDetailItem} setHistoryDrawerItem={setHistoryDrawerItem} setPdfItem={setPdfItem} setPreviewImageModal={setPreviewImageModal} handleEdit={handleEdit} handleDelete={handleDelete} renderStatusBadge={renderStatusBadge} />


      {/* ── MODAL 1: LIVE QR CAMERA SCANNER ───────────────────────── */}
      <NeedleScannerModal scannerOpen={scannerOpen} closeQrScanner={closeQrScanner} videoRef={videoRef} canvasRef={canvasRef} cameraError={cameraError} facingMode={facingMode} toggleCameraFacing={toggleCameraFacing} handleQrImageUpload={handleQrImageUpload} t={t} />


      <NeedleConditionForm formModalOpen={formModalOpen} setFormModalOpen={setFormModalOpen} formData={formData} setFormData={setFormData} saving={saving} uploadingImage={uploadingImage} cylinders={cylinders} machines={machines} cylinderTypeOptions={cylinderTypeOptions} handleSubmitForm={handleSubmitForm} handlePhotoUpload={handlePhotoUpload} removePhoto={removePhoto} openQrScanner={openQrScanner} populateFromSerial={populateFromSerial} populateFromMachine={populateFromMachine} setPreviewImageModal={setPreviewImageModal} t={t} />


      {/* ── MODAL 3: HISTORY TIMELINE DRAWER ──────────────────────── */}
      <NeedleHistoryDrawer historyDrawerItem={historyDrawerItem} setHistoryDrawerItem={setHistoryDrawerItem} renderStatusBadge={renderStatusBadge} setPreviewImageModal={setPreviewImageModal} setPdfItem={setPdfItem} />


      {/* ── DETAIL DRAWER FOR SINGLE NEEDLE RECORD ────────────────── */}
      <NeedleDetailDrawer detailItem={detailItem} setDetailItem={setDetailItem} canEdit={canEdit} canDelete={canDelete} handleEdit={handleEdit} handleDelete={handleDelete} setPdfItem={setPdfItem} setPreviewImageModal={setPreviewImageModal} renderStatusBadge={renderStatusBadge} t={t} />


      <NeedleImageModal previewImageModal={previewImageModal} setPreviewImageModal={setPreviewImageModal} />

      <NeedlePdfModal pdfItem={pdfItem} setPdfItem={setPdfItem} historyMap={historyMap} cylinders={cylinders} />

    </div>
  )
}
