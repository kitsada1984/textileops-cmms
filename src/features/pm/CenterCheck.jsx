import { useState, useMemo, useEffect, useRef } from 'react'
import {
  Search,
  FileSpreadsheet,
  XCircle,
  AlertCircle,
  Clock,
  Sparkles,
  ArrowRight,
  UserCheck,
  Image as ImageIcon,
} from 'lucide-react'
import { format, differenceInCalendarDays, addDays } from 'date-fns'
import { parseValidDate } from '../../utils/safeDate'
import useEntity from '../../hooks/useEntity'
import { useRealtimeTables } from '../../api/realtimeSync'
import {
  CenterCheckAPI,
  CenterCheckStandardsAPI,
  PMPlanAPI,
  AuditLogAPI,
  MachineAPI,
  CylinderAPI,
  TechnicianAPI,
  DEFAULT_SINGLE_CHECKLIST_ITEMS,
  DEFAULT_DOUBLE_CHECKLIST_ITEMS,
  generateCenterCheckDocNo,
} from '../../api/entities'
import { conflictVersionOf, loadConflictLiveRow } from '../../utils/conflictVersion'
import { useT } from '../../contexts/LanguageContext'
import { useAuth } from '../../contexts/AuthContext'
import usePagePerms from '../../hooks/usePagePerms'
import { useToast } from '../../components/ui/Toast'
import { uploadImageToGoogleDrive } from '../../utils/googleDriveUpload'

import { getDirectImageUrl, getImageFallbackUrls } from '../../utils/imageUrlUtils'
import { shouldOverrideLastPMWithCenterCheck, resolvePMCycleDays, pickCenterCheckPMPlan } from './pmHelpers.jsx'
import { uploadMediaBatch, convertHeicDataUrlIfNeeded } from '../../modules/media'
import { buildCylinderInspectionSync, sortCylindersActiveFirst, findMatchingCylinderBySerial, shouldApplyCylinderInspectionSync, resolveInspectionOrderTimestamp } from '../../utils/needleConditionSync'
import { isMissingRowErrorStrict } from '../../utils/inventory'
import { pickPreviousWithCounter } from '../../utils/counterDiff'
import { sendPMReportLineNotification } from '../../utils/line'
import { CENTER_CHECK_IMAGE_FOLDER } from './centerCheckParts.jsx'
import { CenterCheckToolbar } from './centerCheckToolbar.jsx'
import { useCenterCheckFilters } from './useCenterCheckFilters'
import { CenterCheckForm } from './centerCheckForm.jsx'
import { CenterCheckTable } from './centerCheckTable.jsx'
import { CenterCheckViewModal } from './centerCheckViewModal.jsx'
import { CenterCheckStandardsModal } from './centerCheckStandardsModal.jsx'
import { CenterCheckSqlModal } from './centerCheckSqlModal.jsx'
import { CenterCheckPrintModal } from './centerCheckPrintModal.jsx'
import { CenterCheckImageModal } from './centerCheckImageModal.jsx'
import CenterCheckActionButtons from './CenterCheckActionButtons.jsx'
import { CenterCheckStats } from './centerCheckStats.jsx'

export default function CenterCheck({ initialPreset, onClearPreset, onBackToPMPlan, onRecordSaved }) {
  const { t } = useT()
  const { user } = useAuth()
  const toast = useToast()
  const { canAdd, canEdit, canDelete } = usePagePerms('pm')

  // Center Checks Entity
  const {
    data: rawRecords,
    loading: recordsLoading,
    load: loadRecords,
    save: saveRecord,
    remove: removeRecord,
  } = useEntity(CenterCheckAPI)

  // Auxiliary entities for quick pickers
  const { data: rawMachines } = useEntity(MachineAPI)
  const { data: rawCylinders } = useEntity(CylinderAPI)
  const { data: rawTechs } = useEntity(TechnicianAPI)

  // Sub-tabs: 'history' | 'single_form' | 'double_form'
  const [activeSubTab, setActiveSubTab] = useState('history')



  // Form State
  const [editingId, setEditingId] = useState(null)
  const [formType, setFormType] = useState('Single') // 'Single' | 'Double'
  const [formData, setFormData] = useState({
    doc_no: '',
    doc_date: format(new Date(), 'yyyy-MM-dd'),
    mechanic: '',
    mc: '',
    serial: '',
    location: '',
    needle_cond: 'สึกเล็กน้อย',
    needle_arr: '',
    needle_images: [],
    comment: '',
    counter_latest: '',
    counter_prev: '',
    counter_total: '',
    prev_doc_date: '',
    days_since_last: 0,
    items: [],
    greasing: false,
    oil_change: false,
    belt_tape1: false,
    belt_tape2: false,
    belt_tape3: false,
    belt_tape4: false,
    belt_tape5: false,
    remark: '',
    sign_name: '',
    sign_date: format(new Date(), 'yyyy-MM-dd'),
    sup_name: '',
    sup_date: format(new Date(), 'yyyy-MM-dd'),
    status: 'ผ่าน',
  })

  // Modals
  const editingVersionRef = useRef(null)
  const [viewRecord, setViewRecord] = useState(null)
  const [printRecord, setPrintRecord] = useState(null)
  const [previewImage, setPreviewImage] = useState(null)
  const [sqlModalOpen, setSqlModalOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const lastAutoSerialRef = useRef('')
  const [uploadingImage, setUploadingImage] = useState(false)
  const uploadGenRef = useRef(0)
  useEffect(() => {
    uploadGenRef.current += 1
    setUploadingImage(false)
  }, [activeSubTab, editingId, formType])

  // Standards configuration state
  const [standardsConfig, setStandardsConfig] = useState({
    Single: DEFAULT_SINGLE_CHECKLIST_ITEMS,
    Double: DEFAULT_DOUBLE_CHECKLIST_ITEMS,
  })
  const [standardsModalOpen, setStandardsModalOpen] = useState(false)
  const [standardsDraft, setStandardsDraft] = useState({
    Single: DEFAULT_SINGLE_CHECKLIST_ITEMS,
    Double: DEFAULT_DOUBLE_CHECKLIST_ITEMS,
  })
  const [standardsTab, setStandardsTab] = useState('Double')
  const [savingStandards, setSavingStandards] = useState(false)
  const standardsDraftRef = useRef(standardsDraft)
  const standardsDraftBaselineRef = useRef(null)
  const standardsModalOpenRef = useRef(standardsModalOpen)

  useEffect(() => {
    standardsDraftRef.current = standardsDraft
  }, [standardsDraft])

  useEffect(() => {
    standardsModalOpenRef.current = standardsModalOpen
    if (standardsModalOpen) {
      standardsDraftBaselineRef.current = JSON.parse(JSON.stringify(standardsDraftRef.current))
    }
  }, [standardsModalOpen])

  const applyFreshStandards = (stds) => {
    const clone = JSON.parse(JSON.stringify(stds))
    standardsDraftRef.current = clone
    standardsDraftBaselineRef.current = clone
    setStandardsConfig(stds)
    setStandardsDraft(clone)
  }

  // Load custom standards from Supabase / localStorage
  useEffect(() => {
    CenterCheckStandardsAPI.getStandards().then((stds) => {
      if (stds) applyFreshStandards(stds)
    }).catch((err) => console.warn('Failed to load standards:', err))
  }, [])

  useRealtimeTables(['appconfigs'], () => {
    CenterCheckStandardsAPI.getStandards().then((stds) => {
      if (!stds) return
      const isOpen = standardsModalOpenRef.current
      const baseline = standardsDraftBaselineRef.current
      const dirty = Boolean(
        isOpen && baseline != null &&
        JSON.stringify(standardsDraftRef.current) !== JSON.stringify(baseline)
      )
      if (dirty) {
        // Keep the operator's in-progress edits; only refresh the saved config.
        setStandardsConfig(stds)
      } else {
        applyFreshStandards(stds)
      }
    }).catch(() => {})
  })

  // Normalized list of records
  const records = useMemo(() => {
    // The data layer already seeds the bundled samples on first run and
    // deliberately returns [] after the last row is deleted. Falling back to
    // the samples here would make deletion impossible and feed phantom rows to
    // KPI, doc-number and counter calculations.
    const list = Array.isArray(rawRecords) ? rawRecords : []
    // D1 returns booleans as strings "1"/"0"/"1.0"/"0.0" — coerce properly
    // ("0" is truthy as a string, so !!val would wrongly show ✅ everywhere)
    const toBool = (val) => val === true || val === 1 || String(val).trim() === '1' || String(val).trim() === '1.0' || String(val).trim().toLowerCase() === 'true'
    const parseJsonArray = (val) => {
      if (Array.isArray(val)) return val
      if (typeof val === 'string' && val.trim()) {
        try {
          const parsed = JSON.parse(val)
          if (Array.isArray(parsed)) return parsed
        } catch {}
      }
      return []
    }
    return list.map((r) => ({
      ...r,
      type: r.type || 'Single',
      doc_no: r.doc_no || r.Doc_No || '—',
      doc_date: r.doc_date || r.Doc_Date || r.created_at?.split('T')[0] || '—',
      mc: r.mc || r.MC || '—',
      mechanic: r.mechanic || r.Mechanic || r.sign_name || '—',
      status: r.status || r.Status || 'ผ่าน',
      counter_total: Number(r.counter_total || 0),
      items: parseJsonArray(r.items),
      needle_images: parseJsonArray(r.needle_images),
      greasing: toBool(r.greasing),
      oil_change: toBool(r.oil_change),
      belt_tape1: toBool(r.belt_tape1),
      belt_tape2: toBool(r.belt_tape2),
      belt_tape3: toBool(r.belt_tape3),
      belt_tape4: toBool(r.belt_tape4),
      belt_tape5: toBool(r.belt_tape5),
      greasing_text: toBool(r.greasing) ? 'ดำเนินการแล้ว' : '—',
      oil_change_text: toBool(r.oil_change) ? 'ดำเนินการแล้ว' : '—',
      yarn_belts_text: [1, 2, 3, 4, 5].filter((n) => toBool(r[`belt_tape${n}`])).map((n) => `เทป ${n}`).join(', ') || '—',
    }))
  }, [rawRecords])

  // Search, Multi-Select Filters, and Sorting via useCenterCheckFilters
  const {
    search,
    setSearch,
    selectedMcs,
    selectedTypes,
    selectedStatuses,
    sortKey,
    sortDir,
    isFilterOpen,
    toggleAccordion,
    mcStats,
    typeStats,
    statusStats,
    filteredRecords,
    hasActiveFilters,
    handleToggleMc,
    handleClearMcs,
    handleToggleType,
    handleClearTypes,
    handleToggleStatus,
    handleClearStatuses,
    handleToggleSort,
    handleSetSortDir,
    handleClearAllFilters,
  } = useCenterCheckFilters(records)

  // Statistics
  const stats = useMemo(() => {
    const total = records.length
    const singleCount = records.filter((r) => r.type === 'Single').length
    const doubleCount = records.filter((r) => r.type === 'Double').length
    const passedCount = records.filter((r) => r.status === 'ผ่าน').length
    const passRate = total > 0 ? Math.round((passedCount / total) * 100) : 100
    return { total, singleCount, doubleCount, passedCount, passRate }
  }, [records])

  // Initialize from initialPreset (e.g. triggered from PM Plan table)
  useEffect(() => {
    if (initialPreset && initialPreset.type && !recordsLoading) {
      const type = initialPreset.type === 'Double' ? 'Double' : 'Single'
      setEditingId(null)
      editingVersionRef.current = null
      setFormType(type)
      const activeStandards = type === 'Double' ? standardsConfig.Double : standardsConfig.Single
      const defaults = Array.isArray(activeStandards) && activeStandards.length > 0
        ? activeStandards
        : (type === 'Double' ? DEFAULT_DOUBLE_CHECKLIST_ITEMS : DEFAULT_SINGLE_CHECKLIST_ITEMS)
      const defaultItems = defaults.map((d, idx) => ({
        no: d.no || idx + 1,
        item: d.item,
        std: d.std || '0.03',
        val_before: '',
        val_after: '',
        result: 'ผ่าน',
        remark: '',
      }))

      const newDocNo = generateCenterCheckDocNo(type, records)
      const todayStr = format(new Date(), 'yyyy-MM-dd')
      const prevPresetDate = parseValidDate(initialPreset.prev_doc_date)
      const daysSince = prevPresetDate
        ? Math.max(0, differenceInCalendarDays(new Date(todayStr), prevPresetDate))
        : 0

      // Look up the previous counter (skip checks saved without a reading)
      const cleanMc = String(initialPreset.mc || '').trim().toUpperCase()
      let prevVal = 0
      if (cleanMc) {
        const prevCheck = pickPreviousWithCounter(records, {
          matches: (r) => r.mc && r.mc.toUpperCase() === cleanMc,
          getCounter: (r) => r.counter_latest,
        })
        prevVal = Number(prevCheck?.counter_latest || 0)
      }

      setFormData({
        doc_no: newDocNo,
        doc_date: todayStr,
        mechanic: initialPreset.mechanic || '',
        mc: initialPreset.mc || '',
        serial: initialPreset.serial || '',
        location: initialPreset.location || '',
        needle_cond: 'สึกเล็กน้อย',
        needle_arr: 'ตามแบบมาตรฐาน',
        needle_images: [],
        comment: '',
        counter_latest: '',
        counter_prev: prevVal > 0 ? String(prevVal) : '',
        counter_total: 0,
        prev_doc_date: initialPreset.prev_doc_date || '',
        days_since_last: daysSince,
        items: defaultItems,
        greasing: !!initialPreset.greasing,
        oil_change: !!initialPreset.oil_change,
        belt_tape1: !!initialPreset.belt_tape1,
        belt_tape2: !!initialPreset.belt_tape2,
        belt_tape3: !!initialPreset.belt_tape3,
        belt_tape4: !!initialPreset.belt_tape4,
        belt_tape5: !!initialPreset.belt_tape5,
        remark: initialPreset.remark || '',
        sign_name: initialPreset.mechanic || '',
        sign_date: todayStr,
        sup_name: '',
        sup_date: todayStr,
        status: 'ผ่าน',
      })
      setActiveSubTab(type === 'Double' ? 'double_form' : 'single_form')
      if (onClearPreset) onClearPreset()
    }
  }, [initialPreset, records, recordsLoading, standardsConfig])

  // Save customized standards
  const handleSaveStandards = async () => {
    if (!canEdit) {
      toast.warning('ไม่มีสิทธิ์', 'คุณไม่มีสิทธิ์แก้ไขค่ามาตรฐานเช็คศูนย์')
      return
    }
    setSavingStandards(true)
    try {
      const saved = await CenterCheckStandardsAPI.saveStandards(standardsDraft)
      const savedClone = JSON.parse(JSON.stringify(saved))
      standardsDraftBaselineRef.current = savedClone
      standardsDraftRef.current = savedClone
      setStandardsConfig(saved)
      setStandardsDraft(savedClone)
      toast.success('บันทึกค่ามาตรฐานระบบสำเร็จ', 'ค่ามาตรฐานใหม่จะถูกนำไปใช้เป็นค่าเริ่มต้นสำหรับใบตรวจเช็ค')

      // Sync active form items if in new form
      if (!editingId && (activeSubTab === 'single_form' || activeSubTab === 'double_form')) {
        const activeStds = formType === 'Double' ? saved.Double : saved.Single
        if (Array.isArray(activeStds)) {
          setFormData((prev) => ({
            ...prev,
            items: activeStds.map((stdItem, idx) => {
              const existingItem = (prev.items || [])[idx]
              return {
                no: stdItem.no || idx + 1,
                item: stdItem.item,
                std: stdItem.std,
                val_before: existingItem?.val_before || '',
                val_after: existingItem?.val_after || '',
                result: existingItem?.result || 'ผ่าน',
                remark: existingItem?.remark || '',
              }
            }),
          }))
        }
      }
      setStandardsModalOpen(false)
    } catch (err) {
      toast.error('ไม่สามารถบันทึกค่ามาตรฐานได้', err.message)
    } finally {
      setSavingStandards(false)
    }
  }

  // Reset standards to factory defaults
  const handleResetStandards = async () => {
    if (!canEdit) {
      toast.warning('ไม่มีสิทธิ์', 'คุณไม่มีสิทธิ์แก้ไขค่ามาตรฐานเช็คศูนย์')
      return
    }
    if (!confirm('ต้องการคืนค่ามาตรฐานเริ่มต้นโรงงานทั้งหมดใช่หรือไม่?')) return
    setSavingStandards(true)
    try {
      const reset = await CenterCheckStandardsAPI.resetStandards()
      applyFreshStandards(reset)
      toast.info('คืนค่ามาตรฐานเริ่มต้นโรงงานเรียบร้อยแล้ว')
    } catch (err) {
      toast.error('เกิดข้อผิดพลาดในการคืนค่า', err.message)
    } finally {
      setSavingStandards(false)
    }
  }

  // Standards draft item mutation handlers
  const handleDraftItemChange = (tab, idx, field, value) => {
    setStandardsDraft((prev) => {
      const list = [...(prev[tab] || [])]
      list[idx] = { ...list[idx], [field]: value }
      return { ...prev, [tab]: list }
    })
  }

  const handleAddDraftItem = (tab) => {
    setStandardsDraft((prev) => {
      const list = [...(prev[tab] || [])]
      list.push({
        no: list.length + 1,
        item: '',
        std: '0.03',
      })
      return { ...prev, [tab]: list }
    })
  }

  const handleRemoveDraftItem = (tab, idx) => {
    setStandardsDraft((prev) => {
      const list = (prev[tab] || []).filter((_, i) => i !== idx).map((it, i) => ({
        ...it,
        no: i + 1,
      }))
      return { ...prev, [tab]: list }
    })
  }

  // Initialize new form
  const initNewForm = (type = 'Single') => {
    setEditingId(null)
    editingVersionRef.current = null
    setFormType(type)
    const activeStandards = type === 'Double' ? standardsConfig.Double : standardsConfig.Single
    const defaults = Array.isArray(activeStandards) && activeStandards.length > 0
      ? activeStandards
      : (type === 'Double' ? DEFAULT_DOUBLE_CHECKLIST_ITEMS : DEFAULT_SINGLE_CHECKLIST_ITEMS)
    const defaultItems = defaults.map((d, idx) => ({
      no: d.no || idx + 1,
      item: d.item,
      std: d.std || '0.03',
      val_before: '',
      val_after: '',
      result: 'ผ่าน',
      remark: '',
    }))

    const newDocNo = generateCenterCheckDocNo(type, records)
    const todayStr = format(new Date(), 'yyyy-MM-dd')

    setFormData({
      doc_no: newDocNo,
      doc_date: todayStr,
      mechanic: 'ช.หนึ่ง',
      mc: '',
      serial: '',
      location: '',
      needle_cond: 'สึกเล็กน้อย',
      needle_arr: 'ตามแบบมาตรฐาน',
      needle_images: [],
      comment: '',
      counter_latest: '',
      counter_prev: '',
      counter_total: 0,
      prev_doc_date: '',
      days_since_last: 0,
      items: defaultItems,
      greasing: false,
      oil_change: false,
      belt_tape1: false,
      belt_tape2: false,
      belt_tape3: false,
      belt_tape4: false,
      belt_tape5: false,
      remark: '',
      sign_name: 'ช.หนึ่ง',
      sign_date: todayStr,
      sup_name: '',
      sup_date: todayStr,
      status: 'ผ่าน',
    })
    setActiveSubTab(type === 'Double' ? 'double_form' : 'single_form')
  }

  // Edit existing record
  const handleEditRecord = (record) => {
    if (!canEdit) {
      toast.warning('ไม่มีสิทธิ์', 'คุณไม่มีสิทธิ์แก้ไขข้อมูลเช็คศูนย์')
      return
    }
    setEditingId(record.id || record._id)
    editingVersionRef.current = record.updated_at ?? record.Updated_At ?? null
    setFormType(record.type || 'Single')

    const activeStandards = record.type === 'Double' ? standardsConfig.Double : standardsConfig.Single
    const defaults = Array.isArray(activeStandards) && activeStandards.length > 0
      ? activeStandards
      : (record.type === 'Double' ? DEFAULT_DOUBLE_CHECKLIST_ITEMS : DEFAULT_SINGLE_CHECKLIST_ITEMS)
    const currentItems = Array.isArray(record.items) && record.items.length > 0
      ? record.items
      : defaults.map((d, idx) => ({
          no: d.no || idx + 1,
          item: d.item,
          std: d.std || '0.03',
          val_before: '',
          val_after: '',
          result: 'ผ่าน',
          remark: '',
        }))

    setFormData({
      doc_no: record.doc_no || '',
      doc_date: record.doc_date || format(new Date(), 'yyyy-MM-dd'),
      mechanic: record.mechanic || '',
      mc: record.mc || '',
      serial: record.serial || '',
      location: record.location || '',
      needle_cond: record.needle_cond === 'ปกติ' ? 'สึกเล็กน้อย' : (record.needle_cond || 'สึกเล็กน้อย'),
      needle_arr: record.needle_arr || 'ตามแบบมาตรฐาน',
      needle_images: Array.isArray(record.needle_images) ? record.needle_images : [],
      comment: record.comment || '',
      counter_latest: record.counter_latest !== undefined ? String(record.counter_latest) : '',
      counter_prev: record.counter_prev !== undefined ? String(record.counter_prev) : '',
      counter_total: record.counter_total || 0,
      prev_doc_date: record.prev_doc_date || '',
      days_since_last: record.days_since_last || 0,
      items: currentItems,
      greasing: !!record.greasing,
      oil_change: !!record.oil_change,
      belt_tape1: !!record.belt_tape1,
      belt_tape2: !!record.belt_tape2,
      belt_tape3: !!record.belt_tape3,
      belt_tape4: !!record.belt_tape4,
      belt_tape5: !!record.belt_tape5,
      remark: record.remark || '',
      sign_name: record.sign_name || record.mechanic || '',
      sign_date: record.sign_date || record.doc_date || format(new Date(), 'yyyy-MM-dd'),
      sup_name: record.sup_name || '',
      sup_date: record.sup_date || record.doc_date || format(new Date(), 'yyyy-MM-dd'),
      status: record.status || 'ผ่าน',
    })
    setActiveSubTab(record.type === 'Double' ? 'double_form' : 'single_form')
  }

  const normalizeCode = (val = '') =>
    String(val || '').toUpperCase().replace(/\s+/g, '').replace(/-/g, '').trim()

  const getLatestLocation = (mcVal, serialVal, fallback = '') => {
    const cleanMc = normalizeCode(mcVal)
    const cleanSerial = String(serialVal || '').toUpperCase().replace(/\s+/g, '').trim()
    const cleanSerialStr = (s) => String(s || '').toUpperCase().replace(/\s+/g, '').trim()

    // 1. Check CylinderAPI (prioritize active in-use & non-SWAPPED cylinders, and NewMC over Standard)
    if (rawCylinders && rawCylinders.length > 0) {
      const orderedCyls = sortCylindersActiveFirst(rawCylinders)
      if (cleanSerial) {
        const found =
          orderedCyls.find((c) => {
            const sNow = cleanSerialStr(c.Serial_NOW || c.serial)
            return sNow && sNow === cleanSerial
          }) ||
          orderedCyls.find((c) => {
            const sOld = cleanSerialStr(c.Serial_OLD)
            return sOld && sOld === cleanSerial
          })
        if (found && (found.Location || found.location)) {
          return found.Location || found.location
        }
      }
      if (cleanMc) {
        const found =
          orderedCyls.find((c) => {
            const cMc = normalizeCode(c.NewMC)
            return cMc && cMc === cleanMc
          }) ||
          orderedCyls.find((c) => {
            const cMc = normalizeCode(c.Standard || c.Machine_Ref || c.mc)
            return cMc && cMc === cleanMc
          })
        if (found && (found.Location || found.location)) {
          return found.Location || found.location
        }
      }
    }

    // 2. Check MachineAPI (Machines have Location, Mc, Machine_MC, MC, name)
    if (rawMachines && rawMachines.length > 0 && cleanMc) {
      const found = rawMachines.find((m) => {
        const mCode = normalizeCode(m.Mc || m.Machine_MC || m.MC || m.name)
        return mCode && mCode === cleanMc
      })
      if (found && (found.Location || found.location)) {
        return found.Location || found.location
      }
    }

    // 3. Check past CenterCheck records
    if (records && records.length > 0) {
      if (cleanMc) {
        const past = records.find((r) => normalizeCode(r.mc) === cleanMc && r.location && r.location !== '—')
        if (past) return past.location
      }
      if (cleanSerial) {
        const past = records.find(
          (r) => String(r.serial || '').toUpperCase().trim() === cleanSerial && r.location && r.location !== '—'
        )
        if (past) return past.location
      }
    }

    return fallback || ''
  }

  // Handle M/C change and lookup previous Counter & Date & Location
  const handleMcChange = (mcVal) => {
    const cleanMc = String(mcVal || '').trim().toUpperCase()
    let prevVal = 0
    let prevDate = ''

    if (cleanMc) {
        const lastCheck = pickPreviousWithCounter(records, {
          matches: (r) => r.mc && r.mc.toUpperCase() === cleanMc,
          excludeId: editingId || undefined,
          getCounter: (r) => r.counter_latest,
          beforeDate: formData.doc_date,
        })
      if (lastCheck) {
        prevVal = Number(lastCheck.counter_latest || 0)
        prevDate = lastCheck.doc_date || ''
      }
    }

    let daysDiff = 0
    const docDateObj = parseValidDate(formData.doc_date)
    const prevDateObj = parseValidDate(prevDate)
    if (docDateObj && prevDateObj) {
      daysDiff = Math.max(0, differenceInCalendarDays(docDateObj, prevDateObj))
    }

    const prevMcNorm = normalizeCode(formData.mc)
    const nextMcNorm = normalizeCode(mcVal)
    const mcSwitched = Boolean(prevMcNorm && prevMcNorm !== nextMcNorm)

    const currentLatest = mcSwitched ? 0 : (parseFloat(formData.counter_latest) || 0)
    const diff = currentLatest > 0 && prevVal > 0 ? Math.max(0, currentLatest - prevVal) : 0

    // Auto lookup Serial first, then resolve latest Location using the matched Serial & Machine
    let matchedSerial = ''
    if (cleanMc && rawCylinders) {
      const orderedCyls = sortCylindersActiveFirst(rawCylinders)
      const matchCyl =
        orderedCyls.find((c) => normalizeCode(c.NewMC) === nextMcNorm) ||
        orderedCyls.find((c) => normalizeCode(c.Standard) === nextMcNorm)
      if (matchCyl) {
        matchedSerial = matchCyl.Serial_OLD || matchCyl.Serial_NOW || ''
      }
    }
    const autoSerial = mcSwitched
      ? (matchedSerial || (formData.serial === lastAutoSerialRef.current ? '' : formData.serial))
      : (formData.serial || matchedSerial)
    if (matchedSerial) {
      lastAutoSerialRef.current = matchedSerial
    } else if (mcSwitched && formData.serial === lastAutoSerialRef.current) {
      lastAutoSerialRef.current = ''
    }
    const autoLoc = getLatestLocation(mcVal, autoSerial, mcSwitched ? '' : formData.location)

    setFormData((prev) => ({
      ...prev,
      mc: mcVal,
      serial: autoSerial,
      location: autoLoc || (mcSwitched ? '' : prev.location) || '',
      counter_latest: mcSwitched ? '' : prev.counter_latest,
      counter_prev: prevVal > 0 ? String(prevVal) : '',
      prev_doc_date: prevDate,
      days_since_last: daysDiff,
      counter_total: diff,
    }))
  }

  // Handle Serial change and lookup latest Location
  const handleSerialChange = (serialVal) => {
    const autoLoc = getLatestLocation(formData.mc, serialVal, formData.location)
    setFormData((prev) => ({
      ...prev,
      serial: serialVal,
      location: autoLoc || prev.location || '',
    }))
  }

  // Handle counter latest change
  const handleCounterLatestChange = (val) => {
    const latest = parseFloat(val) || 0
    const prev = parseFloat(formData.counter_prev) || 0
    const diff = latest > 0 && prev > 0 ? Math.max(0, latest - prev) : 0

    setFormData((prevForm) => ({
      ...prevForm,
      counter_latest: val,
      counter_total: diff,
    }))
  }

  // Handle item change
  const handleItemChange = (index, field, value) => {
    const updatedItems = [...formData.items]
    updatedItems[index] = { ...updatedItems[index], [field]: value }

    // Re-evaluate overall status (Pass only if every item is 'ผ่าน')
    const allPassed = updatedItems.every((it) => it.result === 'ผ่าน')
    const overallStatus = allPassed ? 'ผ่าน' : 'ไม่ผ่าน'

    setFormData({
      ...formData,
      items: updatedItems,
      status: overallStatus,
    })
  }

  // Handle Image Upload (Auto HEIC normalize & Google Drive with Base64 fallback)
  const handleImageUpload = async (e) => {
    const files = Array.from(e.target.files || [])
    if (e.target) e.target.value = ''
    if (!files.length) return

    const activeGen = uploadGenRef.current
    setUploadingImage(true)
    try {
      const results = await uploadMediaBatch(files, {
        folderName: CENTER_CHECK_IMAGE_FOLDER,
        fallbackToLocal: true,
      })
      if (uploadGenRef.current !== activeGen) return
      const newUrls = results.map((r) => r.imageUrl || r.url || r.dataUrl).filter(Boolean)
      const hasLocalFallback = results.some((r) => r?.isLocalFallback || r?.source === 'local')

      setFormData((prev) => ({
        ...prev,
        needle_images: [...(prev.needle_images || []), ...newUrls],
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

  const removeImage = (imgIdx) => {
    setFormData((prev) => ({
      ...prev,
      needle_images: (prev.needle_images || []).filter((_, idx) => idx !== imgIdx),
    }))
  }

  // Save Record Form
  const handleSubmitForm = async (e) => {
    e.preventDefault()
    if (editingId ? !canEdit : !canAdd) {
      toast.warning('ไม่มีสิทธิ์', 'คุณไม่มีสิทธิ์บันทึกหรือแก้ไขข้อมูลเช็คศูนย์')
      return
    }
    if (savingRef.current || saving || uploadingImage) return
    if (!formData.mc?.trim()) {
      toast.warning('กรุณาระบุรหัสเครื่องจักร (M/C)')
      return
    }

    savingRef.current = true
    setSaving(true)
    const payload = {
      ...formData,
      type: formType,
      counter_latest: parseFloat(formData.counter_latest) || 0,
      counter_prev: parseFloat(formData.counter_prev) || 0,
      counter_total: parseFloat(formData.counter_total) || 0,
      days_since_last: parseInt(formData.days_since_last, 10) || 0,
      timestamp: new Date().toISOString(),
    }
    // D1's center_checks table has no default for created_at; stamp it on
    // create so same-day ordering has an immutable identity.
    if (!editingId) payload.created_at = payload.timestamp

    try {
      let savedCheck = null
      if (editingId) {
        const expectedVersion = editingVersionRef.current || formData.updated_at || null
        if (expectedVersion && typeof CenterCheckAPI.updateCas === 'function') {
          savedCheck = await CenterCheckAPI.updateCas(editingId, payload, { expectedUpdatedAt: expectedVersion })
        } else {
          savedCheck = await CenterCheckAPI.update(editingId, payload)
        }
        toast.success('อัปเดตใบบันทึกเช็คศูนย์สำเร็จ', `${payload.doc_no} (M/C: ${payload.mc})`)
      } else {
        savedCheck = await CenterCheckAPI.create(payload)
        toast.success('บันทึกการเช็คศูนย์เรียบร้อยแล้ว', `${payload.doc_no} (M/C: ${payload.mc})`)
      }

      // Dispatch LINE Notification for Center Check & PM report
      sendPMReportLineNotification(payload).catch((lineErr) => {
        console.warn('CenterCheck LINE notification warning:', lineErr)
      })

      // Auto-Sync Q3: Update matching cylinder's Last_Check_Date and status
      const targetSerial = payload.serial || formData.serial
      if (targetSerial && Array.isArray(rawCylinders)) {
        try {
          const matchingCyl = findMatchingCylinderBySerial(rawCylinders, targetSerial)
          if (matchingCyl) {
            const cylId = matchingCyl.id || matchingCyl._id
            const docDateStr = String(payload.doc_date || format(new Date(), 'yyyy-MM-dd')).slice(0, 10)
            // The inspection's own created_at is its ordering identity: a stale
            // same-day form saved later must not leapfrog a newer inspection.
            // Re-saving the same record compares equal and is still applied.
            const existingCheck = editingId
              ? records.find((r) => (r.id || r._id) === editingId)
              : null
            const incomingCheckAt = resolveInspectionOrderTimestamp({
              existingCheck,
              savedCheck,
              fallback: payload.timestamp || new Date().toISOString(),
            })
            // Re-read the live cylinder: the list snapshot may predate a
            // concurrent inspection/swap. Never overwrite a newer date.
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
                inspectionStatus: payload.needle_cond,
                forceWorn: payload.status === 'ไม่ผ่าน' || payload.status === 'FAILED',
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
          console.warn('Cylinder auto-update from CenterCheck warning:', cylSyncErr)
        }
      }

      // Auto-Sync to PM Plan (pmplans) so user never has to re-enter!
      try {
        const pmPlansList = await PMPlanAPI.list()
        const targetMc = (payload.mc || formData.mc || '').trim()
        const targetSerialClean = (payload.serial || formData.serial || '').trim()

        // Machine type: derive from the doc number prefix first (CS-S-* / CS-D-*),
        // then fall back to the form selection — keeps Single and Double plans separate.
        const machineType = String(payload.doc_no || '').startsWith('CS-D-')
          ? 'Double'
          : String(payload.doc_no || '').startsWith('CS-S-')
            ? 'Single'
            : (payload.type || formType || 'Single')

        const matchingPlan = pickCenterCheckPMPlan(pmPlansList, {
          mc: targetMc,
          serial: targetSerialClean,
          machineType,
        })

        const parsedLastPm = parseValidDate(payload.doc_date) || new Date()
        const lastPmDate = format(parsedLastPm, 'yyyy-MM-dd')
        // Snapshot values for the no-plan auto-create and the audit log; the
        // matching-plan retry recomputes its own from the CAS base.
        const cycleDays = matchingPlan ? resolvePMCycleDays(matchingPlan, 90) : 90
        const nextPmDate = format(addDays(parsedLastPm, cycleDays), 'yyyy-MM-dd')
        const techName = payload.mechanic || (matchingPlan ? matchingPlan.Assigned_Tech : '') || ''
        // What the plan row actually ends up with, for the audit entry.
        let writtenNextPmDate = nextPmDate
        let writtenLocation = payload.location || matchingPlan?.Location || ''

        if (matchingPlan) {
          const planId = matchingPlan.id || matchingPlan._id
          let livePlan = matchingPlan
          try {
            if (planId && typeof PMPlanAPI.get === 'function') {
              livePlan = (await PMPlanAPI.get(planId)) || matchingPlan
            }
          } catch {
            livePlan = matchingPlan
          }
          const currentLastDate = String(livePlan.Last_PM_Date || '').slice(0, 10)
          const shouldAdvance =
            shouldOverrideLastPMWithCenterCheck(currentLastDate, lastPmDate) ||
            (currentLastDate === lastPmDate && !livePlan.Next_PM_Date)
          if (shouldAdvance) {
            let currentPlan = livePlan
            let saved = false
            for (let attempt = 0; attempt < 2 && !saved; attempt += 1) {
              // Rebuild the fields this write owns from the plan it is about to
              // CAS, so a retry keeps a concurrent frequency/remark/tech edit.
              const cycleDays = resolvePMCycleDays(currentPlan, 90)
              const nextPmDate = format(addDays(parsedLastPm, cycleDays), 'yyyy-MM-dd')
              const techName = payload.mechanic || currentPlan.Assigned_Tech || ''
              const cleanRemark = String(currentPlan.Remark || '')
                .split('\n')
                .filter((line) => !line.trim().startsWith('เช็คศูนย์ล่าสุด:'))
                .join('\n')
                .trim()
              const updatedRemark = [
                cleanRemark,
                `เช็คศูนย์ล่าสุด: ${payload.doc_no} (${payload.status || 'PASS'}) เมื่อ ${lastPmDate}`,
              ].filter(Boolean).join('\n')
              const planUpdate = {
                Last_PM_Date: lastPmDate,
                Next_PM_Date: nextPmDate,
                Assigned_Tech: techName,
                Status: 'COMPLETED',
                Type: machineType,
                Remark: updatedRemark,
                Location: payload.location || currentPlan.Location || '',
                updated_at: new Date().toISOString(),
              }
              try {
                if (currentPlan.updated_at) {
                  await PMPlanAPI.updateCas(planId, planUpdate, {
                    expectedUpdatedAt: currentPlan.updated_at,
                    conflictCode: 'PM_PLAN_CONFLICT',
                    conflictMessage: 'แผน PM ถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก กรุณาโหลดใหม่',
                  })
                } else {
                  await PMPlanAPI.update(planId, planUpdate)
                }
                saved = true
                writtenNextPmDate = nextPmDate
                writtenLocation = planUpdate.Location || ''
              } catch (pmUpdateErr) {
                if (pmUpdateErr?.code === 'PM_PLAN_CONFLICT' && attempt === 0) {
                  const fresh = await PMPlanAPI.get(planId).catch(() => null)
                  if (!fresh) throw pmUpdateErr
                  const freshLast = String(fresh.Last_PM_Date || '').slice(0, 10)
                  const stillNeeded =
                    shouldOverrideLastPMWithCenterCheck(freshLast, lastPmDate) ||
                    (freshLast === lastPmDate && !fresh.Next_PM_Date)
                  if (!stillNeeded) { saved = true; break }
                  currentPlan = fresh
                  continue
                }
                if (/Location/i.test(String(pmUpdateErr?.message || ''))) {
                  const { Location: _ignored, ...withoutLocation } = planUpdate
                  await PMPlanAPI.update(planId, withoutLocation)
                  writtenLocation = currentPlan.Location || ''
                  saved = true
                  break
                }
                throw pmUpdateErr
              }
            }
          }
        } else if (targetMc || targetSerialClean) {
          await PMPlanAPI.create({
            PM_ID: `PM-${targetMc || targetSerialClean || Date.now()}`,
            Machine_MC: targetMc,
            Machine_KI: targetSerialClean,
            Location: payload.location || '',
            Type: machineType,
            PM_Type: '90',
            Frequency_Type: 'CALENDAR',
            Frequency_Value: 90,
            Last_PM_Date: lastPmDate,
            Next_PM_Date: nextPmDate,
            Estimated_Hours: 1,
            Assigned_Tech: techName,
            Priority: 'MEDIUM',
            Status: 'COMPLETED',
            Remark: `สร้างอัตโนมัติจากการเช็คศูนย์ ${payload.doc_no} (${payload.status || 'PASS'})`,
          })
        }

        // Log to AuditLog for PM Log table
        try {
          await AuditLogAPI.create({
            Module: 'PM',
            ActionType: 'CHECK_PLAN',
            RecordID: targetSerialClean || targetMc,
            FieldName: 'CenterCheck',
            NewValue: JSON.stringify({
              Machine_MC: targetMc,
              Machine_KI: targetSerialClean,
              Location: writtenLocation,
              Last_PM_Date: lastPmDate,
              Next_PM_Date: writtenNextPmDate,
              DocNo: payload.doc_no,
            }),
            User: user?.full_name || user?.username || techName || 'system',
            Comment: `บันทึกเช็คศูนย์: ${payload.doc_no} (M/C: ${targetMc || '-'}, ผล: ${payload.status || 'PASS'})`,
          })
        } catch {}
      } catch (pmSyncErr) {
        console.warn('PM Plan auto-sync from CenterCheck warning:', pmSyncErr)
      }

      if (typeof onRecordSaved === 'function') {
        try {
          onRecordSaved(payload)
        } catch {}
      }

      await loadRecords()
      setActiveSubTab('history')
    } catch (err) {
      const live = await loadConflictLiveRow({ api: CenterCheckAPI, id: editingId, error: err })
      if (live) {
        const version = conflictVersionOf(live)
        editingVersionRef.current = version
        setFormData((prev) => ({ ...prev, updated_at: version, Updated_At: version }))
        toast.warning('ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น', 'โหลดเวอร์ชันล่าสุดแล้ว กรุณาตรวจสอบและกดบันทึกอีกครั้ง')
        return
      }
      console.error(err)
      toast.error('เกิดข้อผิดพลาดในการบันทึก', err.message)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  // Delete Record
  const handleDeleteRecord = async (record) => {
    if (!canDelete) {
      toast.warning('ไม่มีสิทธิ์', 'คุณไม่มีสิทธิ์ลบข้อมูลเช็คศูนย์')
      return
    }
    const id = record.id || record._id
    if (!confirm(`ยืนยันการลบใบบันทึกเช็คศูนย์ ${record.doc_no} เครื่อง ${record.mc}?`)) return

    try {
      await CenterCheckAPI.delete(id)
      toast.success('ลบใบบันทึกเช็คศูนย์สำเร็จ', record.doc_no)
      await loadRecords()
    } catch (err) {
      toast.error('ไม่สามารถลบข้อมูลได้', err.message)
    }
  }

  // Columns for Google Sheet export
  const sheetColumns = [
    { key: 'doc_no', label: 'เลขที่เอกสาร' },
    { key: 'doc_date', label: 'วันที่ตรวจ' },
    { key: 'type', label: 'ประเภท' },
    { key: 'mc', label: 'เครื่องจักร' },
    { key: 'serial', label: 'Serial No.' },
    { key: 'mechanic', label: 'ช่างตั้งศูนย์' },
    { key: 'counter_latest', label: 'Counter ล่าสุด' },
    { key: 'counter_prev', label: 'Counter ครั้งก่อน' },
    { key: 'counter_total', label: 'ผลต่างรอบ' },
    { key: 'days_since_last', label: 'ระยะห่าง(วัน)' },
    { key: 'status', label: 'ผลการตรวจ' },
    { key: 'greasing_text', label: 'อัดจารบี' },
    { key: 'oil_change_text', label: 'ถ่ายน้ำมันเกียร์' },
    { key: 'yarn_belts_text', label: 'สายพานส่งด้าย' },
    { key: 'needle_cond', label: 'สภาพเข็ม' },
    { key: 'needle_arr', label: 'การเรียงเข็ม' },
    { key: 'remark', label: 'หมายเหตุ' },
  ]

  return (
    <div className="space-y-6">
      {/* ── TOP UTILITY ACTION BUTTONS ROW (Placed directly below menu, matching Cylinders / PM Plan) ── */}
      <CenterCheckActionButtons
        activeSubTab={activeSubTab}
        setActiveSubTab={setActiveSubTab}
        count={filteredRecords.length}
        editingId={editingId}
        formType={formType}
        canAdd={canAdd}
        canEdit={canEdit}
        onBackToPMPlan={onBackToPMPlan}
        initNewForm={initNewForm}
        sheetColumns={sheetColumns}
        filteredRecords={filteredRecords}
        loadRecords={loadRecords}
        recordsLoading={recordsLoading}
        onOpenStandards={() => {
          setStandardsDraft(JSON.parse(JSON.stringify(standardsConfig)))
          setStandardsTab(formType === 'Double' ? 'Double' : 'Single')
          setStandardsModalOpen(true)
        }}
        onOpenSql={() => setSqlModalOpen(true)}
      />

      {/* ── STATS SUMMARY CARDS ────────────────────────────── */}
      <CenterCheckStats stats={stats} />
      {/* ══════════════════════════════════════════════════════════ */}
      {/* ── TAB CONTENT: 1. HISTORY LOG ──────────────────────────── */}
      {/* ══════════════════════════════════════════════════════════ */}
      {activeSubTab === 'history' && (
        <div className="space-y-4">
          <CenterCheckToolbar
            search={search}
            setSearch={setSearch}
            loading={recordsLoading}
            loadRecords={loadRecords}
            totalCount={records.length}
            displayedCount={filteredRecords.length}
            // Sort
            activeSortKey={sortKey}
            activeSortDir={sortDir}
            onToggleSort={handleToggleSort}
            onSetSortDir={handleSetSortDir}
            // Machine M/C
            mcStats={mcStats}
            selectedMcs={selectedMcs}
            onToggleMc={handleToggleMc}
            onClearMcs={handleClearMcs}
            // Type
            typeStats={typeStats}
            selectedTypes={selectedTypes}
            onToggleType={handleToggleType}
            onClearTypes={handleClearTypes}
            // Inspection Status
            statusStats={statusStats}
            selectedStatuses={selectedStatuses}
            onToggleStatus={handleToggleStatus}
            onClearStatuses={handleClearStatuses}
            // Status & Accordion
            hasActiveFilters={hasActiveFilters}
            clearAllFilters={handleClearAllFilters}
            isFilterOpen={isFilterOpen}
            toggleAccordion={toggleAccordion}
          />


          {/* Records Table */}
          <CenterCheckTable filteredRecords={filteredRecords} canEdit={canEdit} canDelete={canDelete} setViewRecord={setViewRecord} setPrintRecord={setPrintRecord} handleEditRecord={handleEditRecord} handleDeleteRecord={handleDeleteRecord} />
        </div>

      )}

      {/* ══════════════════════════════════════════════════════════ */}
      {/* ── TAB CONTENT: 2. FORM (Single & Double Jersey) ────────── */}
      {/* ══════════════════════════════════════════════════════════ */}
      <CenterCheckForm activeSubTab={activeSubTab} setActiveSubTab={setActiveSubTab} formType={formType} editingId={editingId} formData={formData} setFormData={setFormData} saving={saving} uploadingImage={uploadingImage} standardsConfig={standardsConfig} rawMachines={rawMachines} rawTechs={rawTechs} handleSubmitForm={handleSubmitForm} handleMcChange={handleMcChange} handleSerialChange={handleSerialChange} handleCounterLatestChange={handleCounterLatestChange} handleItemChange={handleItemChange} handleImageUpload={handleImageUpload} removeImage={removeImage} setPreviewImage={setPreviewImage} setStandardsDraft={setStandardsDraft} setStandardsTab={setStandardsTab} setStandardsModalOpen={setStandardsModalOpen} canEdit={canEdit} />


      {/* ══════════════════════════════════════════════════════════ */}
      {/* ── MODAL: 1. VIEW RECORD DETAILS ────────────────────────── */}
      {/* ══════════════════════════════════════════════════════════ */}
      <CenterCheckViewModal viewRecord={viewRecord} setViewRecord={setViewRecord} setPrintRecord={setPrintRecord} getLatestLocation={getLatestLocation} setPreviewImage={setPreviewImage} />


      {/* ══════════════════════════════════════════════════════════ */}
      {/* ── MODAL: 2. PRINT A4 SHEET (PDF PREVIEW MODAL) ──────────── */}
      {/* ══════════════════════════════════════════════════════════ */}
      <CenterCheckPrintModal printRecord={printRecord} setPrintRecord={setPrintRecord} getLatestLocation={getLatestLocation} rawCylinders={rawCylinders} rawRecords={rawRecords} />


      {/* ══════════════════════════════════════════════════════════ */}
      {/* ── MODAL: 2.5 STANDARDS CONFIG MODAL ────────────────────── */}
      {/* ══════════════════════════════════════════════════════════ */}
      <CenterCheckStandardsModal standardsModalOpen={standardsModalOpen} setStandardsModalOpen={setStandardsModalOpen} standardsDraft={standardsDraft} setStandardsDraft={setStandardsDraft} standardsTab={standardsTab} setStandardsTab={setStandardsTab} savingStandards={savingStandards} handleSaveStandards={handleSaveStandards} handleResetStandards={handleResetStandards} handleAddDraftItem={handleAddDraftItem} handleDraftItemChange={handleDraftItemChange} handleRemoveDraftItem={handleRemoveDraftItem} />


      {/* ══════════════════════════════════════════════════════════ */}
      {/* ── MODAL: 3. SQL SCHEMA SCRIPT MODAL ─────────────────────── */}
      {/* ══════════════════════════════════════════════════════════ */}
      <CenterCheckSqlModal sqlModalOpen={sqlModalOpen} setSqlModalOpen={setSqlModalOpen} toast={toast} />


      {/* ── MODAL: 4. IMAGE PREVIEW MODAL ───────────────────────── */}
      <CenterCheckImageModal previewImage={previewImage} setPreviewImage={setPreviewImage} />

    </div>
  )
}
