import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarRange,
  ScrollText,
  Layers,
  Target,
  Disc,
  ExternalLink,
  Sparkles,
  ChevronRight,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Zap,
} from 'lucide-react'
import { format, addDays, differenceInCalendarDays, startOfDay } from 'date-fns'
import { addDaysFormattedSafe, parseValidDate } from '../../utils/safeDate'
import useEntity from '../../hooks/useEntity'
import { useRealtimeTables } from '../../api/realtimeSync'
import { AuditLogAPI, CylinderAPI, PMPlanAPI, CenterCheckAPI, PM_TYPE, PM_STATUS, WO_PRIORITY, countWorkingDaysExcludingSundays } from '../../api/entities'
import useWebBuilderMenu from '../../hooks/useWebBuilderMenu'
import StatusBadge from '../../components/ui/StatusBadge'
import { useT } from '../../contexts/LanguageContext'
import usePagePerms from '../../hooks/usePagePerms'
import { useToast } from '../../components/ui/Toast'
import { INIT_FS } from '../../components/ui/FilterSortPanel'
import { applyFilterSort } from '../../utils/filterSort'
import { isMissingRowErrorStrict } from '../../utils/inventory'
import { uploadMedia } from '../../modules/media'
import { useAuth } from '../../contexts/AuthContext'
import PMLog from './PMLog'
import CenterCheck from './CenterCheck'
import NeedleCondition from './NeedleCondition'
import PMMonthlyScheduleView from '../../components/pm/PMMonthlyScheduleView'
import ImageThumbnail from '../../components/ui/ImageThumbnail'

import {
  PM_IMAGE_FOLDER,
  normalizeMachineCode,
  normalizeSerial,
  uniqueSorted,
  matchesText,
  isInUseCylinder,
  pickCylinderForPM,
  buildPMBySerial,
  writePMAuditLog,
  stripImageUrlMeta,
  getPMImageUrl,
  appendPMImageMeta,
  omitKeys,
  getMissingPMColumn,
  getPMFallbackCols,
  orderPMColumns,
  EMPTY,
  pmColumnLabel,
  getPMCountdown,
  PMCountdownBadge,
  formatPMCycle,
  getPMCycleValue,
  resolvePMCycleDays,
  buildCenterCheckLookup,
  resolveCenterCheckForPlan,
  shouldOverrideLastPMWithCenterCheck,
  selectPMGroupsForSync,
  withPmEffectiveStatus,
  matchesPmStatusFilter,
  stripSyntheticPMFields,
  isMissingPmTableError,
} from './pmHelpers.jsx'
import { PMTabNav } from './pmTabNav.jsx'
import PMPlanActionButtons from './PMPlanActionButtons.jsx'
import { PMToolbar } from './pmToolbar.jsx'
import { PMPlanTable } from './pmPlanTable.jsx'
import { PMSyncModal } from './pmSyncModal.jsx'
import { PMEditModal } from './pmEditModal.jsx'
import { PMDetailDrawer } from './pmDetailDrawer.jsx'
import { PMPdfModal } from './pmPdfModal.jsx'
import { PMImageModal } from './pmImageModal.jsx'
import { PMTypeCards } from './pmTypeCards.jsx'


export default function PMPlan({ defaultTab = 'plan' }) {
  const { t } = useT()
  const { canAdd, canEdit, canDelete } = usePagePerms('pm')
  const { user } = useAuth()
  const toast = useToast()
  const [activeTab, setActiveTab] = useState(defaultTab)
  const [centerCheckPreset, setCenterCheckPreset] = useState(null)

  useEffect(() => {
    if (defaultTab) setActiveTab(defaultTab)
  }, [defaultTab])

  const { data, loading, load, save, remove } = useEntity(PMPlanAPI)
  const { data: centerChecksList } = useEntity(CenterCheckAPI)
  const [search, setSearch] = useState('')
  const [filterSort, setFilterSort] = useState(INIT_FS)
  const [modal, setModal] = useState(false)
  const [syncModal, setSyncModal] = useState(false)
  const [syncForm, setSyncForm] = useState({
    Location: '',
    Machine_MC: '',
    Machine_KI: '',
    PM_Cycle: '90',
    Custom_PM_Days: '',
    Last_PM_Date: '',
    Assigned_Tech: '',
    ImageUrl: '',
    Remark: '',
  })
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const quickCycleLocksRef = useRef(new Set())
  // Snapshot of the editable date/status fields when the modal opened, used to
  // tell a real user edit apart from a stale form value on concurrent saves.
  const editInitialRef = useRef(null)
  const [uploadingImage, setUploadingImage] = useState(false)
  const uploadGenRef = useRef(0)
  useEffect(() => {
    uploadGenRef.current += 1
    setUploadingImage(false)
  }, [modal, form?.id, form?._id])
  const [previewImageModal, setPreviewImageModal] = useState(null)
  const [syncingPM, setSyncingPM] = useState(false)
  const [cylinders, setCylinders] = useState(() => {
    if (typeof localStorage === 'undefined') return []
    try {
      const raw =
        localStorage.getItem('textileops_tbl_cylinders') ||
        localStorage.getItem('txops_tbl_cylinders')
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  const autoSyncDoneRef = useRef(false)
  const syncingRef = useRef(false)

  useEffect(() => {
    CylinderAPI.list()
      .then((data) => {
        if (Array.isArray(data) && data.length > 0) {
          setCylinders(data)
        }
      })
      .catch(() => {})
  }, [])

  const cylWbCols = useWebBuilderMenu('/cylinders')
  const cylCurrentMachineField = useMemo(() => {
    if (!cylWbCols) return 'NewMC'
    const col = cylWbCols.find((c) =>
      c.field === 'NewMC' ||
      String(c.label).toLowerCase().replace(/\s+/g, '') === 'currentmachine' ||
      String(c.label).includes('เครื่องปัจจุบัน')
    )
    return col?.field || 'NewMC'
  }, [cylWbCols])

  const cylinderByCurrentMachine = useMemo(() => {
    const grouped = new Map()
    cylinders.forEach((cyl) => {
      const key = normalizeMachineCode(cyl?.[cylCurrentMachineField])
      if (!key) return
      grouped.set(key, [...(grouped.get(key) || []), cyl])
    })
    return new Map([...grouped.entries()].map(([key, matches]) => [key, pickCylinderForPM(matches)]))
  }, [cylCurrentMachineField, cylinders])

  const cylinderBySerial = useMemo(() => {
    const grouped = new Map()
    cylinders.forEach((cyl) => {
      const key = normalizeSerial(cyl.Serial_OLD)
      if (!key || !isInUseCylinder(cyl)) return
      grouped.set(key, [...(grouped.get(key) || []), cyl])
    })
    return new Map([...grouped.entries()].map(([key, matches]) => [key, pickCylinderForPM(matches)]))
  }, [cylinders])

  const pmBySerial = useMemo(() => buildPMBySerial(data), [data])
  const uniquePMRows = useMemo(() => [...pmBySerial.values()].map((entry) => entry.keeper).filter(Boolean), [pmBySerial])

  const getPMCylinder = (pm = {}) => cylinderBySerial.get(normalizeSerial(pm.Machine_KI)) || null

  const getPMMachine = (pm = {}) => {
    const cyl = getPMCylinder(pm)
    return String(cyl?.[cylCurrentMachineField] || pm.Machine_MC || '').trim()
  }

  const getPMLocation = (pm = {}) => {
    return getPMCylinder(pm)?.Location ||
      pm.Location ||
      cylinderByCurrentMachine.get(normalizeMachineCode(pm.Machine_MC))?.Location ||
      ''
  }

  const getPMCylinderType = (pm = {}) => {
    const cyl = getPMCylinder(pm) || cylinderByCurrentMachine.get(normalizeMachineCode(pm.Machine_MC))
    return String(cyl?.Type || pm.Type || '').trim()
  }

  const cylinderPMSource = useMemo(() => (
    [...cylinderBySerial.values()]
      .filter((cyl) => isInUseCylinder(cyl))
      .filter((cyl) => String(cyl?.[cylCurrentMachineField] || '').trim() && String(cyl?.Serial_OLD || '').trim())
  ), [cylCurrentMachineField, cylinderBySerial])

  // Current active machines (เครื่องปัจจุบัน) derived from in-use cylinders with natural sorting
  const activeInUseMachines = useMemo(() => {
    const list = cylinderPMSource.map((cyl) => ({
      mc: String(cyl?.[cylCurrentMachineField] || cyl?.NewMC || cyl?.Machine_MC || '').trim(),
      ki: String(cyl?.Serial_OLD || cyl?.Machine_KI || '').trim(),
      location: String(cyl?.Location || '').trim(),
      type: String(cyl?.Type || '').trim(),
      needle: cyl?.Needle,
      gauge: cyl?.Gauge,
      diameter: cyl?.Diameter,
      status: cyl?.Status,
      raw: cyl,
    })).filter((m) => m.mc)

    return list.sort((a, b) => a.mc.localeCompare(b.mc, undefined, { numeric: true, sensitivity: 'base' }))
  }, [cylCurrentMachineField, cylinderPMSource])

  const syncLocationOptions = useMemo(
    () => uniqueSorted(cylinderPMSource.map((cyl) => cyl.Location)),
    [cylinderPMSource]
  )
  const syncMachineOptions = useMemo(
    () => uniqueSorted(cylinderPMSource.map((cyl) => cyl?.[cylCurrentMachineField])),
    [cylCurrentMachineField, cylinderPMSource]
  )
  const syncSerialOptions = useMemo(
    () => uniqueSorted(cylinderPMSource.map((cyl) => cyl.Serial_OLD)),
    [cylinderPMSource]
  )

  const syncCylinderSource = useMemo(() => (
    cylinderPMSource.filter((cyl) =>
      matchesText(cyl.Location, syncForm.Location) &&
      matchesText(cyl?.[cylCurrentMachineField], syncForm.Machine_MC) &&
      matchesText(cyl.Serial_OLD, syncForm.Machine_KI)
    )
  ), [cylCurrentMachineField, cylinderPMSource, syncForm.Location, syncForm.Machine_KI, syncForm.Machine_MC])

  const latestCenterCheckMap = useMemo(
    () => buildCenterCheckLookup(centerChecksList),
    [centerChecksList]
  )

  const cylinderDrivenPMRows = useMemo(() => {
    return cylinderPMSource.map((cyl) => {
      const serialOld = String(cyl?.Serial_OLD || '').trim()
      const machine = String(cyl?.[cylCurrentMachineField] || '').trim()
      const location = String(cyl?.Location || '').trim()
      const type = String(cyl?.Type || '').trim()
      const existing = pmBySerial.get(normalizeSerial(serialOld))?.keeper

      const latestCC = resolveCenterCheckForPlan({
        serial: serialOld,
        machine,
        type,
        lookup: latestCenterCheckMap,
      })

      const frequencyValue = resolvePMCycleDays(existing, 90)
      const pmType = existing?.PM_Type || 'RUNTIME'

      const useLatestCC = Boolean(
        latestCC && shouldOverrideLastPMWithCenterCheck(existing?.Last_PM_Date, latestCC.doc_date)
      )
      const resolvedLastDate = useLatestCC
        ? latestCC.doc_date
        : (existing?.Last_PM_Date || latestCC?.doc_date || '')
      const resolvedNextDate = useLatestCC
        ? addDaysFormattedSafe(resolvedLastDate, frequencyValue, 'yyyy-MM-dd', existing?.Next_PM_Date || '')
        : (existing?.Next_PM_Date || (resolvedLastDate ? addDaysFormattedSafe(resolvedLastDate, frequencyValue, 'yyyy-MM-dd', '') : ''))

      const resolvedTech = existing?.Assigned_Tech || latestCC?.mechanic || 'ช.หนึ่ง'
      const cleanRemark = stripImageUrlMeta(existing?.Remark || '')
      const resolvedRemark = latestCC
        ? [
            cleanRemark.split('\n').filter((l) => !l.trim().startsWith('เช็คศูนย์ล่าสุด:')).join('\n').trim(),
            `เช็คศูนย์ล่าสุด: ${latestCC.doc_no} (${latestCC.status || 'PASS'}) เมื่อ ${latestCC.doc_date}`,
          ].filter(Boolean).join('\n')
        : cleanRemark

      return {
        ...(existing || {}),
        Machine_KI: serialOld,
        Machine_MC: machine,
        Location: location,
        Type: type,
        PM_Type: pmType,
        Frequency_Type: existing?.Frequency_Type || 'CALENDAR',
        Frequency_Value: frequencyValue,
        Last_PM_Date: resolvedLastDate,
        Next_PM_Date: resolvedNextDate,
        Assigned_Tech: resolvedTech,
        Remark: resolvedRemark,
        Priority: existing?.Priority || 'MEDIUM',
        Status: existing?.Status || (resolvedLastDate ? 'COMPLETED' : 'SCHEDULED'),
        __hasPMPlan: Boolean(existing),
        __latestCenterCheck: latestCC,
      }
    })
  }, [cylCurrentMachineField, cylinderPMSource, pmBySerial, latestCenterCheckMap])

  const pmSyncPreviewRows = useMemo(() => {
    const localPMBySerial = buildPMBySerial(data)
    return syncCylinderSource.map((cyl) => {
      const serialOld = String(cyl?.Serial_OLD || '').trim()
      const machine = String(cyl?.[cylCurrentMachineField] || '').trim()
      const location = String(cyl?.Location || '').trim()
      const existing = localPMBySerial.get(normalizeSerial(serialOld))?.keeper
      const duplicates = localPMBySerial.get(normalizeSerial(serialOld))?.duplicates || []
      const changed = existing && (
        String(existing.Machine_MC || '') !== machine ||
        String(existing.Location || '') !== location
      )
      return {
        serialOld,
        machine,
        location,
        cycle: '',
        action: existing ? (changed ? 'อัพเดต' : 'เพิ่ม Log') : 'เพิ่มใหม่',
        duplicateCount: duplicates.length,
      }
    })
  }, [cylCurrentMachineField, data, syncCylinderSource])

  const syncCycleDays = useMemo(() => {
    const raw = syncForm.PM_Cycle === 'CUSTOM' ? syncForm.Custom_PM_Days : syncForm.PM_Cycle
    const days = Number(raw)
    return Number.isFinite(days) && days > 0 ? days : 0
  }, [syncForm.Custom_PM_Days, syncForm.PM_Cycle])

  const syncNextPMDate = useMemo(() => {
    if (!syncForm.Last_PM_Date || !syncCycleDays) return ''
    try {
      return format(addDays(new Date(syncForm.Last_PM_Date), syncCycleDays), 'yyyy-MM-dd')
    } catch {
      return ''
    }
  }, [syncCycleDays, syncForm.Last_PM_Date])

  const openSyncPMModal = () => {
    if (!canAdd && !canEdit) return
    setSyncForm((prev) => ({
      ...prev,
      Last_PM_Date: prev.Last_PM_Date || format(new Date(), 'yyyy-MM-dd'),
    }))
    setSyncModal(true)
  }

  const findSyncCylinderByField = (field, value) => {
    const query = String(value || '').trim()
    if (!query) return null
    const normalize = field === 'Machine_MC'
      ? normalizeMachineCode
      : field === 'Machine_KI'
        ? normalizeSerial
        : (text) => String(text || '').trim().toLowerCase()
    const getValue = (cyl) => {
      if (field === 'Machine_MC') return cyl?.[cylCurrentMachineField]
      if (field === 'Machine_KI') return cyl.Serial_OLD
      return cyl.Location
    }
    const normalizedQuery = normalize(query)
    return cylinderPMSource.find((cyl) => normalize(getValue(cyl)) === normalizedQuery)
  }

  const handleSyncSourceChange = (field, value) => {
    if (!String(value || '').trim()) {
      setSyncForm((prev) => ({
        ...prev,
        Location: '',
        Machine_MC: '',
        Machine_KI: '',
      }))
      return
    }
    const cyl = findSyncCylinderByField(field, value)
    if (!cyl) {
      setSyncForm((prev) => ({
        ...prev,
        [field]: value,
      }))
      return
    }
    setSyncForm((prev) => ({
      ...prev,
      Location: String(cyl.Location || '').trim(),
      Machine_MC: String(cyl?.[cylCurrentMachineField] || '').trim(),
      Machine_KI: String(cyl.Serial_OLD || '').trim(),
    }))
  }

  const updatePMWithLocationFallback = async (id, payload, options = {}) => {
    let nextPayload = { ...payload }
    const removedCols = []
    while (true) {
      try {
        if (options.expectedUpdatedAt) {
          try {
            await PMPlanAPI.updateCas(id, nextPayload, {
              expectedUpdatedAt: options.expectedUpdatedAt,
              conflictCode: 'PM_PLAN_CONFLICT',
              conflictMessage: 'แผน PM ถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก กรุณาโหลดใหม่',
            })
          } catch (casErr) {
            // Local-only deployments have no pmplans table; keep the mirror path.
            if (!isMissingPmTableError(casErr)) throw casErr
            await PMPlanAPI.update(id, nextPayload)
          }
        } else {
          await PMPlanAPI.update(id, nextPayload)
        }
        return
      } catch (error) {
        const missingCol = getMissingPMColumn(error)
        if ((missingCol === 'Location' || missingCol === 'ImageUrl') && !removedCols.includes(missingCol)) {
          removedCols.push(missingCol)
          nextPayload = omitKeys(nextPayload, [missingCol])
          if (missingCol === 'ImageUrl') {
            nextPayload = {
              ...nextPayload,
              Remark: appendPMImageMeta(nextPayload.Remark, getPMImageUrl(payload)),
            }
          }
          continue
        }
        throw error
      }
    }
  }

  const createPMLog = async (entry) => {
    // Best effort: the plan write already succeeded, so an audit-log failure
    // must not make the save look failed.
    await writePMAuditLog({ auditLogApi: AuditLogAPI, user, ...entry })
  }

  const updatePMPlansFromCylinders = async () => {
    if (!canAdd && !canEdit) return
    if (syncingRef.current || !syncCylinderSource.length) return
    if (!syncCycleDays) return toast.warning('กรุณากรอกข้อมูล', 'กรุณาเลือกรอบ PM หรือระบุจำนวนวัน')
    if (!syncForm.Last_PM_Date || !syncNextPMDate) return toast.warning('กรุณากรอกข้อมูล', 'กรุณาเลือกวันที่ PM ล่าสุด')
    syncingRef.current = true
    setSyncingPM(true)
    try {
      const pmBySerialLocal = buildPMBySerial(data)
      let updated = 0
      let inserted = 0
      let checked = 0
      let removedDuplicates = 0
      let skipped = 0

      for (const { keeper, duplicates } of selectPMGroupsForSync(pmBySerialLocal, syncCylinderSource)) {
        if (!canDelete) break
        for (const duplicate of duplicates) {
          await createPMLog({
            actionType: 'MERGE_DUPLICATE',
            serialOld: duplicate.Machine_KI,
            oldRow: duplicate,
            newRow: keeper,
            comment: `ลบแผน PM ซ้ำของซีเรียล ${duplicate.Machine_KI}`,
          })
          await PMPlanAPI.delete(duplicate.id || duplicate._id)
          removedDuplicates += 1
        }
      }

      for (const cyl of syncCylinderSource) {
        const machine = String(cyl?.[cylCurrentMachineField] || '').trim()
        const serialOld = String(cyl?.Serial_OLD || '').trim()
        const location = String(cyl?.Location || '').trim()
        const serialKey = normalizeSerial(serialOld)
        const existing = pmBySerialLocal.get(serialKey)?.keeper

        if (existing) {
          const formTech = String(syncForm.Assigned_Tech || '').trim()
          const formImageUrl = String(syncForm.ImageUrl || '').trim()
          const formRemark = String(syncForm.Remark || '').trim()
          const effectiveTech = formTech || String(existing.Assigned_Tech || '').trim()
          const effectiveImageUrl = formImageUrl || String(getPMImageUrl(existing) || '').trim()
          const effectiveRemarkText = formRemark || String(stripImageUrlMeta(existing.Remark) || '').trim()

          const nextPayload = {
            ...existing,
            Machine_MC: machine,
            Machine_KI: serialOld,
            Location: location,
            PM_Type: 'RUNTIME',
            Frequency_Type: 'CALENDAR',
            Frequency_Value: syncCycleDays,
            Last_PM_Date: syncForm.Last_PM_Date,
            Next_PM_Date: syncNextPMDate,
            Assigned_Tech: effectiveTech,
            ImageUrl: effectiveImageUrl,
            Remark: appendPMImageMeta(effectiveRemarkText, effectiveImageUrl),
          }
          const changed =
            String(existing.Machine_MC || '') !== machine ||
            String(existing.Machine_KI || '') !== serialOld ||
            String(existing.Location || '') !== location ||
            Number(existing.Frequency_Value) !== syncCycleDays ||
            String(existing.Last_PM_Date || '') !== syncForm.Last_PM_Date ||
            String(existing.Next_PM_Date || '') !== syncNextPMDate ||
            String(existing.Assigned_Tech || '') !== effectiveTech ||
            String(getPMImageUrl(existing) || '') !== effectiveImageUrl ||
            String(stripImageUrlMeta(existing.Remark) || '') !== effectiveRemarkText

          if (changed && canEdit) {
            try {
              await updatePMWithLocationFallback(existing.id || existing._id, nextPayload, {
                expectedUpdatedAt: existing.updated_at,
              })
            } catch (syncErr) {
              if (syncErr?.code === 'PM_PLAN_CONFLICT') {
                // Another device changed this plan after the list snapshot;
                // skip it and let the operator rerun the backfill.
                skipped += 1
                console.warn('[PMPlan] bulk sync skipped a concurrently edited plan:', serialOld)
                continue
              }
              throw syncErr
            }
            await createPMLog({
              actionType: 'UPDATE_PLAN',
              serialOld,
              oldRow: existing,
              newRow: nextPayload,
              comment: `อัพเดตข้อมูลแผน PM ซีเรียล ${serialOld}`,
            })
            updated += 1
          } else if (!changed) {
            await createPMLog({
              actionType: 'LOG_PM',
              serialOld,
              oldRow: existing,
              newRow: nextPayload,
              comment: `บันทึก Log PM สำหรับซีเรียล ${serialOld}`,
            })
            checked += 1
          }
        } else if (canAdd) {
          const payload = {
            Machine_MC: machine,
            Machine_KI: serialOld,
            Location: location,
            PM_Type: 'RUNTIME',
            Frequency_Type: 'CALENDAR',
            Frequency_Value: syncCycleDays,
            Last_PM_Date: syncForm.Last_PM_Date,
            Next_PM_Date: syncNextPMDate,
            Assigned_Tech: syncForm.Assigned_Tech,
            Priority: 'MEDIUM',
            Status: 'SCHEDULED',
            ImageUrl: syncForm.ImageUrl,
            Remark: appendPMImageMeta(syncForm.Remark, syncForm.ImageUrl),
          }
          await PMPlanAPI.create(payload)
          inserted += 1
          await createPMLog({
            actionType: 'CREATE_PLAN',
            serialOld,
            newRow: payload,
            comment: `เพิ่มแผน PM ซีเรียล ${serialOld}`,
          })
        }
      }

      if (updated || inserted || removedDuplicates) await load()
      setSyncModal(false)
      toast.success(
        'อัพเดตแผน PM สำเร็จ',
        `เพิ่ม ${inserted}, อัปเดต ${updated}, ตรวจแล้ว ${checked}, ลบซ้ำ ${removedDuplicates}` +
        (skipped > 0 ? `, ข้ามรายการที่ถูกแก้ไขพร้อมกัน ${skipped}` : '')
      )
      return { updated, inserted, checked, removedDuplicates, skipped }
    } catch (e) {
      toast.error('อัพเดตแผน PM ไม่สำเร็จ', e.message)
      throw e
    } finally {
      syncingRef.current = false
      setSyncingPM(false)
    }
  }

  // Live-read a PM plan before writing so a stale list snapshot can never
  // overwrite a newer date saved by another user/session.
  const fetchLivePMPlan = async (id) => {
    if (!id || typeof PMPlanAPI.get !== 'function') return null
    try {
      return await PMPlanAPI.get(id)
    } catch (err) {
      // Missing row may fall back to snapshot; transient read errors must abort writes.
      if (isMissingRowErrorStrict(err)) return null
      throw err
    }
  }

  // ⚡ Auto-Sync & Backfill latest inspection dates from Center Check records
  const syncLatestFromCenterCheck = async () => {
    if (!canEdit || syncingRef.current || syncingPM) return
    syncingRef.current = true
    setSyncingPM(true)
    try {
      // 1. Load all Center Check records
      const ccList = await CenterCheckAPI.list()
      if (!Array.isArray(ccList) || ccList.length === 0) {
        toast.warning('ไม่พบข้อมูล', 'ไม่พบประวัติการเช็คศูนย์สำหรับซิงค์ข้อมูล')
        return
      }

      // 2. Find latest check per machine / serial (type-aware, serial preferred)
      const lookup = buildCenterCheckLookup(ccList)

      // 3. Update existing PM Plans (only advance to newer checks; never overwrite backwards)
      const pmList = Array.isArray(data) ? [...data] : []
      let updatedCount = 0

      for (const plan of pmList) {
        const cylType = cylinderBySerial.get(normalizeSerial(plan.Machine_KI))?.Type || plan.Type || ''
        const latestCC = resolveCenterCheckForPlan({
          serial: plan.Machine_KI,
          machine: plan.Machine_MC,
          type: cylType,
          lookup,
        })

        if (latestCC) {
          const planId = plan.id || plan._id
          // Re-read the live plan: `data` may predate a concurrent save/edit.
          const livePlan = await fetchLivePMPlan(planId)
          if (!livePlan) continue

          const currentLastDate = livePlan.Last_PM_Date || ''
          const cycleDays = resolvePMCycleDays(livePlan, 90)
          const computedNextDate = addDaysFormattedSafe(latestCC.doc_date, cycleDays, 'yyyy-MM-dd', livePlan.Next_PM_Date || '')
          const shouldAdvanceDate = shouldOverrideLastPMWithCenterCheck(currentLastDate, latestCC.doc_date)
          const currentDateObj = parseValidDate(currentLastDate)
          const ccDateObj = parseValidDate(latestCC.doc_date)
          const isSameDateMissingNext = Boolean(
            !livePlan.Next_PM_Date && currentDateObj && ccDateObj && currentDateObj.getTime() === ccDateObj.getTime()
          )

          if (shouldAdvanceDate || isSameDateMissingNext) {
            const cleanRemark = stripImageUrlMeta(livePlan.Remark || '')
              .split('\n')
              .filter((line) => !line.trim().startsWith('เช็คศูนย์ล่าสุด:'))
              .join('\n')
              .trim()

            const updatedRemark = [
              cleanRemark,
              `เช็คศูนย์ล่าสุด: ${latestCC.doc_no} (${latestCC.status}) เมื่อ ${latestCC.doc_date}`,
            ].filter(Boolean).join('\n')

            try {
              await updatePMWithLocationFallback(planId, {
                Last_PM_Date: latestCC.doc_date,
                Next_PM_Date: computedNextDate,
                Assigned_Tech: latestCC.mechanic || livePlan.Assigned_Tech || 'ช.หนึ่ง',
                Remark: appendPMImageMeta(updatedRemark, getPMImageUrl(livePlan)),
                Status: 'COMPLETED',
                Location: latestCC.location || livePlan.Location || '',
                updated_at: new Date().toISOString(),
              }, livePlan.updated_at ? { expectedUpdatedAt: livePlan.updated_at } : {})
            } catch (planSyncErr) {
              if (planSyncErr?.code === 'PM_PLAN_CONFLICT') {
                console.warn('[PMPlan] center-check backfill skipped a concurrently edited plan:', planId)
                continue
              }
              throw planSyncErr
            }

            // Log to AuditLog
            try {
              await AuditLogAPI.create({
                Module: 'PM',
                ActionType: 'BACKFILL_PM_LAST_DATE',
                RecordID: livePlan.Machine_KI || livePlan.Machine_MC,
                FieldName: 'Last_PM_Date',
                OldValue: JSON.stringify({ Last_PM_Date: currentLastDate, Next_PM_Date: livePlan.Next_PM_Date }),
                NewValue: JSON.stringify({ Last_PM_Date: latestCC.doc_date, Next_PM_Date: computedNextDate }),
                User: user?.full_name || user?.username || 'system',
                Comment: `ซิงค์วัน PM ล่าสุดจากประวัติเช็คศูนย์ ${latestCC.doc_no} (${latestCC.doc_date})`,
              })
            } catch {}

            updatedCount++
          }
        }
      }

      await load()
      toast.success(
        'ซิงค์ข้อมูลจากประวัติเช็คศูนย์สำเร็จ!',
        `อัปเดตวันที่ PM ล่าสุดแล้ว ${updatedCount} เครื่อง (จากประวัติเช็คศูนย์ทั้งหมด ${ccList.length} รายการ)`
      )
    } catch (err) {
      console.error(err)
      toast.error('ซิงค์ข้อมูลไม่สำเร็จ', err.message)
    } finally {
      syncingRef.current = false
      setSyncingPM(false)
    }
  }

  // Quick Action to start Center Check with auto-populated data
  const handleStartCenterCheck = (row, explicitType) => {
    const rawType = String(row.Type || getPMCylinderType(row) || '').trim()
    const detectedType = explicitType || (
      rawType.toUpperCase().includes('DOUBLE') || rawType.toUpperCase() === 'D'
        ? 'Double'
        : 'Single'
    )
    const cyl = getPMCylinder(row) || cylinderByCurrentMachine.get(normalizeMachineCode(row.Machine_MC))

    setCenterCheckPreset({
      type: detectedType,
      mc: row.Machine_MC || '',
      serial: row.Machine_KI || cyl?.Serial_OLD || cyl?.Serial_NOW || '',
      mechanic: row.Assigned_Tech || user?.full_name || '',
      prev_doc_date: row.Last_PM_Date || '',
      remark: row.Remark ? stripImageUrlMeta(row.Remark) : '',
      location: row.Location || cyl?.Location || '',
    })
    setActiveTab('center_check')
    toast.info(
      `เปิดฟอร์มเช็คศูนย์ ${detectedType === 'Double' ? 'Double Jersey' : 'Single Jersey'}`,
      `ดึงข้อมูลเครื่อง ${row.Machine_MC} (${row.Machine_KI || ''}) เรียบร้อย`
    )
  }

  const normalizeCylType = (raw = '') => {
    const s = String(raw || '').trim().toUpperCase()
    if (s === 'S' || s.includes('SINGLE')) return 'S'
    if (s === 'D' || s.includes('DOUBLE')) return 'D'
    if (s.includes('JAC')) return 'Jac.'
    return raw || ''
  }

  const searched = cylinderDrivenPMRows.filter((p) =>
    [getPMMachine(p), getPMLocation(p), p.Machine_KI, getPMCylinderType(p), p.PM_Type, p.Assigned_Tech, p.Department, getPMImageUrl(p), stripImageUrlMeta(p.Remark)].some((v) =>
      String(v || '').toLowerCase().includes(search.toLowerCase())
    )
  )

  const normalizedRows = withPmEffectiveStatus(searched.map((p) => ({
    ...p,
    Machine_MC: getPMMachine(p),
    Location: getPMLocation(p),
    Type: normalizeCylType(getPMCylinderType(p)),
    PM_Type: getPMCycleValue(p),
    PM_Type_DB: p.PM_Type,
    Countdown_Days: getPMCountdown(p.Next_PM_Date).days,
  })), format(new Date(), 'yyyy-MM-dd'))

  const typeSummary = useMemo(() => {
    const counts = { total: normalizedRows.length, S: 0, D: 0, Jac: 0, other: 0 }
    normalizedRows.forEach((r) => {
      const t = r.Type
      if (t === 'S') counts.S += 1
      else if (t === 'D') counts.D += 1
      else if (t === 'Jac.') counts.Jac += 1
      else counts.other += 1
    })
    return counts
  }, [normalizedRows])

  const typeStats = useMemo(() => {
    return [
      { key: 'S', label: 'Single Jersey', count: typeSummary.S },
      { key: 'D', label: 'Double Jersey', count: typeSummary.D },
      { key: 'Jac.', label: 'Jacquard', count: typeSummary.Jac },
    ]
  }, [typeSummary])

  const locationStats = useMemo(() => {
    const counts = {}
    normalizedRows.forEach((row) => {
      const loc = String(row.Location || '').trim()
      if (loc) {
        counts[loc] = (counts[loc] || 0) + 1
      }
    })
    return Object.entries(counts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'th', { numeric: true, sensitivity: 'base' }))
  }, [normalizedRows])

  const pmLocationOptions = useMemo(() => {
    return locationStats.map((loc) => ({ value: loc.name, label: loc.name }))
  }, [locationStats])

  const pmTypeFilterOptions = useMemo(() => [
    { value: 'S', label: 'Single Jersey (S)' },
    { value: 'D', label: 'Double Jersey (D)' },
    { value: 'Jac.', label: 'Jacquard (Jac.)' },
  ], [])

  const activeLocationFilters = useMemo(() => {
    const l = filterSort.filters?.Location
    if (Array.isArray(l)) return l
    if (l && l !== 'ALL') return [String(l)]
    return []
  }, [filterSort.filters?.Location])

  const activeTypeFilters = useMemo(() => {
    const t = filterSort.filters?.Type
    if (Array.isArray(t)) return t
    if (t && t !== 'ALL') return [String(t)]
    return []
  }, [filterSort.filters?.Type])

  const activeSortKey = filterSort.sort?.key || ''
  const activeSortDir = filterSort.sort?.dir || 'asc'

  const toggleLocationFilter = useCallback((locName) => {
    setFilterSort((p) => {
      const cur = p.filters?.Location
      const arr = Array.isArray(cur) ? cur : (cur && cur !== 'ALL' ? [cur] : [])
      const exists = arr.some((x) => String(x).toLowerCase() === String(locName).toLowerCase())
      const next = exists
        ? arr.filter((x) => String(x).toLowerCase() !== String(locName).toLowerCase())
        : [...arr, locName]
      const nextFilters = { ...p.filters }
      if (next.length === 0) {
        delete nextFilters.Location
      } else {
        nextFilters.Location = next
      }
      return { ...p, filters: nextFilters }
    })
  }, [])

  const clearLocationFilters = useCallback(() => {
    setFilterSort((p) => {
      const nextFilters = { ...p.filters }
      delete nextFilters.Location
      return { ...p, filters: nextFilters }
    })
  }, [])

  const toggleTypeFilter = useCallback((typeName) => {
    setFilterSort((p) => {
      const cur = p.filters?.Type
      const arr = Array.isArray(cur) ? cur : (cur && cur !== 'ALL' ? [cur] : [])
      const exists = arr.some((x) => String(x).toLowerCase() === String(typeName).toLowerCase())
      const next = exists
        ? arr.filter((x) => String(x).toLowerCase() !== String(typeName).toLowerCase())
        : [...arr, typeName]
      const nextFilters = { ...p.filters }
      if (next.length === 0) {
        delete nextFilters.Type
      } else {
        nextFilters.Type = next
      }
      return { ...p, filters: nextFilters }
    })
  }, [])

  const clearTypeFilters = useCallback(() => {
    setFilterSort((p) => {
      const nextFilters = { ...p.filters }
      delete nextFilters.Type
      return { ...p, filters: nextFilters }
    })
  }, [])

  const handleToggleSort = useCallback((sortKey) => {
    setFilterSort((p) => {
      if (p.sort?.key === sortKey) {
        return { ...p, sort: { key: sortKey, dir: p.sort?.dir === 'asc' ? 'desc' : 'asc' } }
      }
      return { ...p, sort: { key: sortKey, dir: 'asc' } }
    })
  }, [])

  const handleSetSortDir = useCallback((dir) => {
    setFilterSort((p) => ({
      ...p,
      sort: { ...p.sort, dir },
    }))
  }, [])

  const hasActiveFilters = useMemo(() => {
    const hasSearch = !!search?.trim()
    const hasSort = !!filterSort.sort?.key
    const hasLoc = activeLocationFilters.length > 0
    const hasType = activeTypeFilters.length > 0
    const hasOthers = Object.entries(filterSort.filters || {}).some(([k, v]) => {
      if (k === 'Location' || k === 'Type') return false
      return Array.isArray(v) ? v.length > 0 : !!v
    })
    return hasSearch || hasSort || hasLoc || hasType || hasOthers
  }, [search, filterSort, activeLocationFilters, activeTypeFilters])

  const clearAllFilters = useCallback(() => {
    setSearch('')
    setFilterSort(INIT_FS)
  }, [setSearch])

  const wbCols = useWebBuilderMenu('/pm')
  const normalizedWbCols = useMemo(() => (wbCols && wbCols.length > 0)
    ? orderPMColumns([
        ...wbCols.filter((col) => col.field !== 'Frequency_Value'),
        ...[
          { field: 'Location', label: 'ตำแหน่ง', type: 'text', width: '120px' },
          { field: 'Type', label: 'ประเภท', type: 'text', width: '130px' },
          { field: 'Center_Check', label: 'เช็คศูนย์', type: 'action', width: '200px' },
          { field: 'ImageUrl', label: 'URL', type: 'text', width: '220px' },
          { field: 'ImagePreview', label: 'รูป', type: 'text', width: '110px' },
          { field: 'Countdown_Days', label: 'นับถอยหลัง', type: 'number', width: '130px' },
        ].filter((required) => !wbCols.some((col) => col.field === required.field)),
      ])
    : null, [wbCols])
  const cols = normalizedWbCols || orderPMColumns(getPMFallbackCols(t))

  const FS_COLS = useMemo(() => cols.map((col) => {
    const key = col.field || col.key
    const label = pmColumnLabel(col, t)
    if (key === 'Location') {
      return {
        key,
        label,
        sortable: true,
        filter: { type: 'select', opts: pmLocationOptions, multi: true },
        matcher: (row, val) => {
          if (!val || (Array.isArray(val) && val.length === 0) || val === 'ALL') return true
          const list = Array.isArray(val) ? val : [val]
          const rowVal = String(row.Location || '').trim().toLowerCase()
          return list.some((l) => rowVal === String(l).trim().toLowerCase())
        },
      }
    }
    if (key === 'Type') {
      return {
        key,
        label,
        sortable: true,
        filter: { type: 'select', opts: pmTypeFilterOptions, multi: true },
        matcher: (row, val) => {
          if (!val || (Array.isArray(val) && val.length === 0) || val === 'ALL') return true
          const list = Array.isArray(val) ? val : [val]
          const rowVal = String(row.Type || '').trim().toLowerCase()
          const TYPE_MAP = { s: 'single', d: 'double', 'jac.': 'jacquard' }
          return list.some((t) => {
            const target = String(t).trim().toLowerCase()
            return rowVal === target || (TYPE_MAP[rowVal] && TYPE_MAP[rowVal] === target)
          })
        },
      }
    }
    if (key === 'Status') {
      return {
        key,
        label,
        sortable: true,
        getValue: (row) => row.__effectiveStatus || row.Status,
        filter: { type: 'select', opts: PM_STATUS.map((s) => ({ value: s.value, label: s.label })) },
        matcher: matchesPmStatusFilter,
      }
    }
    if (key === 'Priority') {
      return { key, label, sortable: true, filter: { type: 'select', opts: WO_PRIORITY.map((s) => ({ value: s.value, label: s.label })) } }
    }
    return { key, label, sortable: true }
  }), [cols, t, pmLocationOptions, pmTypeFilterOptions])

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

  const displayRows = useMemo(() => applyFilterSort(normalizedRows, FS_COLS, filterSort), [normalizedRows, FS_COLS, filterSort])

  const [detailRec, setDetailRec] = useState(null)
  const [pdfItem, setPdfItem] = useState(null)

  const openEdit = (p) => {
    const rawDays = resolvePMCycleDays(p, 90)
    const isStandard = [30, 60, 90, 120].includes(rawDays)
    const nextForm = {
      ...p,
      PM_Cycle_Select: isStandard ? String(rawDays) : 'CUSTOM',
      Custom_PM_Days: isStandard ? '' : String(rawDays),
      Frequency_Value: rawDays,
      ImageUrl: getPMImageUrl(p),
      Remark: stripImageUrlMeta(p.Remark),
    }
    editInitialRef.current = {
      ...nextForm,
      id: p.id || p._id,
      Last_PM_Date: nextForm.Last_PM_Date || '',
      Next_PM_Date: nextForm.Next_PM_Date || '',
      Status: nextForm.Status || '',
    }
    setForm(nextForm)
    setModal(true)
    setDetailRec(null)
  }

  const handlePMCycleChange = (cycleSelect, customDaysInput) => {
    const rawDays = cycleSelect === 'CUSTOM'
      ? (Number(customDaysInput) > 0 ? Number(customDaysInput) : 0)
      : (Number(cycleSelect) > 0 ? Number(cycleSelect) : 90)

    setForm((prev) => {
      const next = {
        ...prev,
        PM_Cycle_Select: cycleSelect,
        Custom_PM_Days: customDaysInput !== undefined ? customDaysInput : prev.Custom_PM_Days,
        Frequency_Value: rawDays,
      }

      if (rawDays > 0) {
        const baseDate = prev.Last_PM_Date ? new Date(prev.Last_PM_Date) : startOfDay(new Date())
        if (!isNaN(baseDate.getTime())) {
          next.Next_PM_Date = format(addDays(baseDate, rawDays), 'yyyy-MM-dd')
        }
      }
      return next
    })
  }

  const handleLastPMDateChange = (dateVal) => {
    setForm((prev) => {
      const cycleDays = prev.PM_Cycle_Select === 'CUSTOM'
        ? (Number(prev.Custom_PM_Days) > 0 ? Number(prev.Custom_PM_Days) : (Number(prev.Frequency_Value) || 90))
        : (Number(prev.PM_Cycle_Select) || (Number(prev.Frequency_Value) || 90))

      const next = { ...prev, Last_PM_Date: dateVal }
      if (dateVal && cycleDays > 0) {
        const baseDate = new Date(dateVal)
        if (!isNaN(baseDate.getTime())) {
          next.Next_PM_Date = format(addDays(baseDate, cycleDays), 'yyyy-MM-dd')
        }
      }
      return next
    })
  }

  const onQuickCycleSelect = async (row, selectedValue) => {
    if (!canEdit) return
    if (selectedValue === 'CUSTOM') {
      openEdit(row)
      return
    }
    const newDays = Number(selectedValue)
    if (!newDays || newDays <= 0) return

    const lockKey = String(row.id || row._id || row.Machine_KI || row.Machine_MC || '')
    if (lockKey && quickCycleLocksRef.current.has(lockKey)) return
    if (lockKey) quickCycleLocksRef.current.add(lockKey)

    try {
      // Quick-cycle only changes the PM frequency. Re-read the plan so the
      // replayed payload cannot roll Last/Next PM dates or Status back to the
      // stale table snapshot.
      const livePlan = await fetchLivePMPlan(row.id || row._id)
      const buildCycle = (base) => {
        const baseDate = parseValidDate(base.Last_PM_Date) || startOfDay(new Date())
        const nextDate = format(addDays(baseDate, newDays), 'yyyy-MM-dd')
        return {
          nextDate,
          payload: stripSyntheticPMFields({
            ...base,
            Frequency_Type: 'CALENDAR',
            Frequency_Value: newDays,
            PM_Type: 'RUNTIME',
            Next_PM_Date: nextDate,
            Remark: appendPMImageMeta(base.Remark, getPMImageUrl(base)),
          }),
          version: base.updated_at,
        }
      }
      let cycle = buildCycle(livePlan || row)
      const oldRow = row
      const retryCycle = async () => {
        // One fresh-read retry: the frequency edit only owns the cycle fields,
        // so re-applying it to the live row keeps a concurrent completion.
        const fresh = await fetchLivePMPlan(row.id || row._id)
        if (!fresh) return false
        cycle = buildCycle(fresh)
        await saveWithImageFallback(cycle.payload, cycle.version ? { expectedUpdatedAt: cycle.version } : {})
        return true
      }
      try {
        await saveWithImageFallback(cycle.payload, cycle.version ? { expectedUpdatedAt: cycle.version } : {})
      } catch (cycleErr) {
        if (cycleErr?.code !== 'RECORD_CONFLICT' || !(await retryCycle())) throw cycleErr
      }
      const newNextDate = cycle.nextDate
      const payload = cycle.payload
      await createPMLog({
        actionType: 'EDIT_PLAN',
        serialOld: payload.Machine_KI,
        oldRow,
        newRow: payload,
        comment: `ปรับรอบ PM ด่วนเป็น ${newDays} วัน (Next PM: ${newNextDate})`,
      })
      toast.success(
        'ปรับรอบ PM สำเร็จ',
        `เครื่อง ${row.Machine_MC} เปลี่ยนรอบเป็น ${newDays} วัน (Next: ${format(new Date(newNextDate), 'dd/MM/yyyy')})`
      )
      load()
    } catch (err) {
      toast.error('ไม่สามารถปรับรอบ PM ได้', err.message)
    } finally {
      if (lockKey) quickCycleLocksRef.current.delete(lockKey)
    }
  }

  const onPickImageFile = async (file) => {
    if (!file) return
    const activeGen = uploadGenRef.current
    setUploadingImage(true)
    try {
      const { imageUrl } = await uploadMedia(file, { folderName: PM_IMAGE_FOLDER })
      if (uploadGenRef.current !== activeGen) return
      setForm((prev) => ({
        ...prev,
        ImageUrl: imageUrl,
        Remark: appendPMImageMeta(prev.Remark, imageUrl),
      }))
      toast.success('อัปโหลดรูปสำเร็จ', `บันทึกไว้ในโฟลเดอร์ ${PM_IMAGE_FOLDER}`)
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

  const saveWithImageFallback = async (payload, options = {}) => {
    let toSave = payload
    try {
      await save(toSave, options)
    } catch (error) {
      if (options.expectedUpdatedAt && isMissingPmTableError(error)) {
        // Local-only deployment: no pmplans table to CAS, keep the mirror write.
        return await save(toSave)
      }
      if (getMissingPMColumn(error) === 'Location') {
        toSave = omitKeys(toSave, ['Location'])
        return await saveWithImageFallback(toSave, options)
      }
      if (getMissingPMColumn(error) === 'ImageUrl') {
        toSave = {
          ...omitKeys(toSave, ['ImageUrl']),
          Remark: appendPMImageMeta(toSave.Remark, toSave.ImageUrl),
        }
        return await saveWithImageFallback(toSave, options)
      }
      throw error
    }
  }

  const submit = async () => {
    if (savingRef.current || saving || uploadingImage) return
    const isEdit = !!(form._id || form.id)
    if (isEdit ? !canEdit : !canAdd) return
    if (!form.Machine_MC) return toast.warning('กรุณากรอกข้อมูล', 'กรุณากรอก Machine MC')
    if (!form.Next_PM_Date) return toast.warning('กรุณากรอกข้อมูล', 'กรุณากรอก PM ครั้งถัดไป')

    const cycleDays = form.PM_Cycle_Select === 'CUSTOM'
      ? (Number(form.Custom_PM_Days) || Number(form.Frequency_Value) || 0)
      : (Number(form.PM_Cycle_Select) || Number(form.Frequency_Value) || 90)

    if (cycleDays <= 0) {
      return toast.warning('กรุณากรอกข้อมูล', 'กรุณาระบุจำนวนวันรอบ PM ที่ถูกต้อง (> 0 วัน)')
    }

    savingRef.current = true
    setSaving(true)
    try {
      const cyl = cylinderBySerial.get(normalizeSerial(form.Machine_KI))
      const sourceMachine = String(cyl?.[cylCurrentMachineField] || form.Machine_MC || '').trim()
      const sourceLocation = String(cyl?.Location || form.Location || '').trim()
      const oldRow = data.find((row) => (row.id || row._id) === (form.id || form._id)) || null
      const cleanForm = stripSyntheticPMFields(form)
      let liveVersion

      if (isEdit) {
        // Re-read live dates/status so a save from a long-open modal cannot
        // move a concurrently updated plan backwards.
        const livePlan = await fetchLivePMPlan(form.id || form._id)
        if (livePlan) {
          liveVersion = livePlan.updated_at
          const initial = editInitialRef.current || {}
          const lastDateDirty = String(form.Last_PM_Date || '') !== String(initial.Last_PM_Date || '')
          const nextDateDirty = String(form.Next_PM_Date || '') !== String(initial.Next_PM_Date || '')
          const statusDirty = String(form.Status || '') !== String(initial.Status || '')
          const cycleChanged = Number(cycleDays) !== Number(resolvePMCycleDays(livePlan, 90))

          if (!lastDateDirty) {
            cleanForm.Last_PM_Date = livePlan.Last_PM_Date ?? cleanForm.Last_PM_Date
            if (cycleChanged) {
              // The cycle change was calculated from the stale snapshot; redo
              // it from the live Last_PM_Date so Next_PM_Date stays consistent.
              const liveBaseDate = parseValidDate(cleanForm.Last_PM_Date) || startOfDay(new Date())
              cleanForm.Next_PM_Date = format(addDays(liveBaseDate, cycleDays), 'yyyy-MM-dd')
            } else if (!nextDateDirty) {
              cleanForm.Next_PM_Date = livePlan.Next_PM_Date ?? cleanForm.Next_PM_Date
            }
          } else if (!nextDateDirty) {
            cleanForm.Next_PM_Date = livePlan.Next_PM_Date ?? cleanForm.Next_PM_Date
          }
          if (!statusDirty) cleanForm.Status = livePlan.Status ?? cleanForm.Status

          // Preserve concurrently updated non-date/status fields when the user did not edit them.
          const liveClean = stripSyntheticPMFields(livePlan)
          const skipKeys = new Set(['id', '_id', 'updated_at', 'Last_PM_Date', 'Next_PM_Date', 'Status', 'Remark', 'ImageUrl', 'Frequency_Value', 'Machine_MC', 'Machine_KI', 'Location'])
          for (const key of Object.keys(liveClean)) {
            if (skipKeys.has(key)) continue
            const formVal = form[key] ?? ''
            const initVal = initial[key] ?? ''
            if (String(formVal) === String(initVal)) {
              cleanForm[key] = liveClean[key]
            }
          }
          const remarkDirty = String(form.Remark || '') !== String(initial.Remark || '')
          if (!remarkDirty && livePlan.Remark !== undefined) {
            cleanForm.Remark = stripImageUrlMeta(livePlan.Remark)
          }
          const imageDirty = String(form.ImageUrl || '') !== String(initial.ImageUrl || '')
          if (!imageDirty) {
            cleanForm.ImageUrl = getPMImageUrl(livePlan) || ''
          }
        }
      }

      const payload = stripSyntheticPMFields({
        ...cleanForm,
        Machine_MC: sourceMachine,
        Machine_KI: form.Machine_KI,
        Location: sourceLocation,
        PM_Type: 'RUNTIME',
        Frequency_Type: 'CALENDAR',
        Frequency_Value: cycleDays,
        Remark: appendPMImageMeta(cleanForm.Remark, cleanForm.ImageUrl),
      })
      await saveWithImageFallback(payload, liveVersion ? { expectedUpdatedAt: liveVersion } : {})
      await createPMLog({
        actionType: 'EDIT_PLAN',
        serialOld: payload.Machine_KI,
        oldRow,
        newRow: payload,
        comment: `แก้ไขข้อมูลตรวจแผน PM ซีเรียล ${payload.Machine_KI} (รอบ PM ${cycleDays} วัน, Next PM: ${payload.Next_PM_Date})`,
      })
      toast.success(isEdit ? 'แก้ไขแผน PM สำเร็จ' : 'เพิ่มแผน PM สำเร็จ', `เครื่อง ${form.Machine_MC} (รอบ ${cycleDays} วัน)`)
      setModal(false)
    } catch (e) {
      toast.error('เกิดข้อผิดพลาด', e?.message || String(e || ''))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const del = async (id) => {
    if (!canDelete) return
    if (!confirm(t('pm_del_confirm'))) return
    try {
      await remove(id)
      toast.success('ลบแผน PM สำเร็จ')
    } catch (e) {
      toast.error('เกิดข้อผิดพลาด', e.message)
    }
  }

  const renderPMCell = (row, col) => {
    const val = col.field === 'ImageUrl' || col.field === 'ImagePreview'
      ? getPMImageUrl(row)
      : col.field === 'Countdown_Days'
        ? getPMCountdown(row.Next_PM_Date).days
        : col.field === 'Remark'
          ? stripImageUrlMeta(row.Remark)
          : row[col.field]

    if (col.field === 'Type') {
      const rawType = String(row.Type || getPMCylinderType(row) || '').trim()
      const isSingle = rawType === 'S' || rawType.toUpperCase().includes('SINGLE')
      const isDouble = rawType === 'D' || rawType.toUpperCase().includes('DOUBLE')
      if (isSingle) {
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20">
            Single (S)
          </span>
        )
      }
      if (isDouble) {
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-500/10 text-purple-700 dark:text-purple-300 border border-purple-500/20">
            Double (D)
          </span>
        )
      }
      if (rawType) {
        return <span className="font-semibold text-slate-700 dark:text-slate-300 text-xs">{rawType}</span>
      }
      return <span style={{ color: 'var(--text-400)' }}>—</span>
    }

    if (col.field === 'Center_Check') {
      if (!canAdd) return <span style={{ color: 'var(--text-400)' }}>—</span>
      const rawType = String(row.Type || getPMCylinderType(row) || '').trim()
      const isDouble = rawType === 'D' || rawType.toUpperCase().includes('DOUBLE')
      const isSingle = rawType === 'S' || rawType.toUpperCase().includes('SINGLE')

      if (isDouble) {
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              handleStartCenterCheck(row, 'Double')
            }}
            className="btn-sm text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-95 transition-all shadow-sm shadow-indigo-500/20 whitespace-nowrap"
            title="เปิดฟอร์มเช็คศูนย์ Double Jersey พร้อมดึงข้อมูลเครื่องนี้อัตโนมัติ"
          >
            <Target size={13} />
            <span className="line-clamp-2">เช็คศูนย์ Double Jersey</span>
          </button>
        )
      }

      if (isSingle || !rawType) {
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              handleStartCenterCheck(row, 'Single')
            }}
            className="btn-sm text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 active:scale-95 transition-all shadow-sm shadow-blue-500/20 whitespace-nowrap"
            title="เปิดฟอร์มเช็คศูนย์ Single Jersey พร้อมดึงข้อมูลเครื่องนี้อัตโนมัติ"
          >
            <Target size={13} />
            <span className="line-clamp-2">เช็คศูนย์ Single Jersey</span>
          </button>
        )
      }

      return (
        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => handleStartCenterCheck(row, 'Single')}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold text-blue-600 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/20 whitespace-nowrap"
          >
            <Target size={11} />
            <span>Single</span>
          </button>
          <button
            type="button"
            onClick={() => handleStartCenterCheck(row, 'Double')}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold text-indigo-600 bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/20 whitespace-nowrap"
          >
            <Target size={11} />
            <span>Double</span>
          </button>
        </div>
      )
    }

    if (val === null || val === undefined || val === '') {
      return <span style={{ color: 'var(--text-400)' }}>—</span>
    }

    if (col.field === 'Machine_MC') {
      return <span className="font-bold text-slate-800 dark:text-slate-100">{String(val)}</span>
    }

    if (col.field === 'Machine_KI') {
      return <span className="font-mono text-slate-600 dark:text-slate-400 font-semibold">{String(val)}</span>
    }

    if (col.field === 'Location') {
      return (
        <span className="font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md text-xs">
          {String(val)}
        </span>
      )
    }

    if (col.field === 'ImageUrl') {
      const imgUrl = String(val || '').trim()
      if (!imgUrl) return <span className="text-slate-300 dark:text-slate-700 font-mono text-center block">—</span>
      return (
        <a
          href={imgUrl}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-blue-600 hover:text-blue-800 dark:text-blue-400 font-mono text-[11px] flex items-center gap-1 hover:underline max-w-[200px] truncate"
        >
          <span className="truncate">{imgUrl}</span>
          <ExternalLink size={11} className="flex-shrink-0 opacity-70" />
        </a>
      )
    }

    if (col.field === 'ImagePreview') {
      const imgUrl = String(val || '').trim()
      if (!imgUrl) return <span className="text-slate-300 dark:text-slate-700 font-mono text-center block">—</span>
      return (
        <div className="flex items-center justify-center">
          <ImageThumbnail
            url={imgUrl}
            alt={`แผน PM ${row.Machine_MC || ''}`}
            onClick={() => setPreviewImageModal({ url: imgUrl, title: `แผน PM เครื่อง ${row.Machine_MC || ''}` })}
          />
        </div>
      )
    }

    if (col.field === 'Status') return <StatusBadge value={row.__effectiveStatus || val} />

    if (col.type === 'select') {
      const optColor = col.options?.find((o) => o.value === val || o.label === val)?.color
      if (optColor) return <StatusBadge value={val} color={optColor} />
    }
    if (col.field === 'Priority') return <StatusBadge value={val} />
    if (col.field === 'PM_Type') {
      const days = Number(row.Frequency_Value) || Number(row.PM_Type) || 0
      const isStandard = [30, 60, 90, 120].includes(days)

      if (!canEdit || !row.__hasPMPlan) {
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20">
            {formatPMCycle(row)}
          </span>
        )
      }

      return (
        <div onClick={(e) => e.stopPropagation()} className="relative inline-flex items-center">
          <select
            className="cursor-pointer text-[11px] font-bold bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/50 text-blue-700 dark:text-blue-300 border border-blue-300 dark:border-blue-700 rounded-full px-2.5 py-0.5 outline-none transition-all pr-5 appearance-none shadow-sm"
            value={isStandard ? String(days) : 'CUSTOM'}
            onChange={(e) => onQuickCycleSelect(row, e.target.value)}
            title="คลิกเพื่อเลือกปรับรอบ PM ทันที"
          >
            <option value="30">30 วัน</option>
            <option value="60">60 วัน</option>
            <option value="90">90 วัน</option>
            <option value="120">120 วัน</option>
            <option value="CUSTOM">
              {isStandard ? '✏️ ระบุเอง...' : `${days} วัน (Custom)`}
            </option>
          </select>
          <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-blue-500 text-[9px]">
            ▼
          </span>
        </div>
      )
    }
    if (col.field === 'Countdown_Days') return <PMCountdownBadge date={row.Next_PM_Date} />

    if (col.type === 'date' || col.field.includes('Date')) {
      try {
        return (
          <span className={`text-xs font-mono ${(row.__effectiveStatus || row.Status) === 'OVERDUE' && col.field === 'Next_PM_Date' ? 'text-red-500 font-bold' : 'text-slate-600 dark:text-slate-400'}`}>
            {format(new Date(val), 'dd/MM/yyyy')}
          </span>
        )
      } catch {
        return <span>{val}</span>
      }
    }

    if (col.type === 'number') return <span className="font-mono text-xs">{val}</span>
    return <span className="text-xs">{String(val)}</span>
  }

  return (
    <div className="space-y-4">
      {/* ── SUB-TAB SWITCHER ─────────────────────────────────── */}
      <PMTabNav activeTab={activeTab} setActiveTab={setActiveTab} displayRows={displayRows} />


      {activeTab === 'center_check' ? (
        <CenterCheck
          initialPreset={centerCheckPreset}
          onClearPreset={() => setCenterCheckPreset(null)}
          onBackToPMPlan={() => {
            load()
            setActiveTab('plan')
          }}
          onRecordSaved={() => load()}
        />
      ) : activeTab === 'needle' ? (
        <NeedleCondition />
      ) : activeTab === 'log' ? (
        <PMLog />
      ) : activeTab === 'monthly_schedule' ? (
        <PMMonthlyScheduleView
          machinesList={activeInUseMachines}
          pmPlansList={cylinderDrivenPMRows}
          onBackToPlan={() => setActiveTab('plan')}
          canEdit={canEdit}
          canAdd={canAdd && canEdit}
          canDelete={canDelete && canEdit}
          isAdmin={user?.role === 'admin'}
        />
      ) : (
        <>
          {/* ── TOP UTILITY ACTION BUTTONS ROW (Placed directly below menu tabs, matching Cylinders / Work Orders) ── */}
          <PMPlanActionButtons
            cols={cols}
            displayRows={displayRows}
            totalCount={cylinderDrivenPMRows.length}
            syncLatestFromCenterCheck={syncLatestFromCenterCheck}
            syncingPM={syncingPM}
            getPMCylinderType={getPMCylinderType}
            canAdd={canAdd}
            canEdit={canEdit}
            openSyncPMModal={openSyncPMModal}
            cylinderPMSource={cylinderPMSource}
          />

          <PMTypeCards filterSort={filterSort} setFilterSort={setFilterSort} typeSummary={typeSummary} />

          <PMToolbar
            search={search}
            setSearch={setSearch}
            loading={loading}
            load={load}
            totalCount={cylinderDrivenPMRows.length}
            displayedCount={displayRows.length}
            activeSortKey={activeSortKey}
            activeSortDir={activeSortDir}
            onToggleSort={handleToggleSort}
            onSetSortDir={handleSetSortDir}
            locationStats={locationStats}
            activeLocationFilters={activeLocationFilters}
            onToggleLocation={toggleLocationFilter}
            onClearLocations={clearLocationFilters}
            typeStats={typeStats}
            activeTypeFilters={activeTypeFilters}
            onToggleType={toggleTypeFilter}
            onClearTypes={clearTypeFilters}
            hasActiveFilters={hasActiveFilters}
            clearAllFilters={clearAllFilters}
          />


          {/* ── DATA TABLE ────────────────────────────────────────── */}
          <PMPlanTable displayRows={displayRows} cols={cols} loading={loading} t={t} canEdit={canEdit} canDelete={canDelete} setDetailRec={setDetailRec} setPdfItem={setPdfItem} openEdit={openEdit} del={del} renderPMCell={renderPMCell} />


          {/* ── DETAIL DRAWER ─────────────────────────────────────── */}
          <PMDetailDrawer detailRec={detailRec} setDetailRec={setDetailRec} canEdit={canEdit} canDelete={canDelete} openEdit={openEdit} del={del} setPdfItem={setPdfItem} getPMImageUrl={getPMImageUrl} setPreviewImageModal={setPreviewImageModal} getPMCylinderType={getPMCylinderType} t={t} />


          {/* ── SYNC MODAL ────────────────────────────────────────── */}
          <PMSyncModal syncModal={syncModal} setSyncModal={setSyncModal} syncForm={syncForm} setSyncForm={setSyncForm} pmSyncPreviewRows={pmSyncPreviewRows} syncCycleDays={syncCycleDays} syncNextPMDate={syncNextPMDate} syncingPM={syncingPM} handleSyncSourceChange={handleSyncSourceChange} updatePMPlansFromCylinders={updatePMPlansFromCylinders} syncLocationOptions={syncLocationOptions} syncMachineOptions={syncMachineOptions} syncSerialOptions={syncSerialOptions} t={t} />


          {/* ── ADD / EDIT MODAL ──────────────────────────────────── */}
          <PMEditModal modal={modal} setModal={setModal} form={form} setForm={setForm} saving={saving} uploadingImage={uploadingImage} submit={submit} handleLastPMDateChange={handleLastPMDateChange} handlePMCycleChange={handlePMCycleChange} onPickImageFile={onPickImageFile} t={t} />

        </>
      )}

      {/* ── PDF PREVIEW & PRINT MODAL ───────────────────────── */}
      <PMPdfModal pdfItem={pdfItem} setPdfItem={setPdfItem} />

      <PMImageModal previewImageModal={previewImageModal} setPreviewImageModal={setPreviewImageModal} />

    </div>
  )
}
