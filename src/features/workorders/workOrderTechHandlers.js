import { TechnicianAPI, KpiSettingsAPI, UserAPI, CylinderAPI } from '../../api/entities'
import { db } from '../../api/dbClient'
import { buildTechFromUser } from './WorkOrders.jsx'
import { isAdminUser } from './workOrderNormalize.js'
import { syncTechToNotifications } from './workOrderTechSync.js'
import { validateTechnicianName } from '../../utils/technicianName'
import { reportDataLoadError, clearDataLoadError } from '../../stores/dataLoadErrors'

// Technician management + initial data load moved verbatim out of the
// WorkOrders component. Every free variable of the original closure is an
// explicit deps field; bodies run at call time exactly as before.

// Was the form-building part of `const openAddTech = (userToPreFill = null) => {...}`.
export function buildAddTechForm(technicians, userToPreFill = null, { canManageRoutingIds = true } = {}) {
  const maxNum = technicians.reduce((max, t) => {
    const match = String(t.Technician_ID || t.id || '').match(/TECH-(\d+)/i)
    return match ? Math.max(max, parseInt(match[1], 10)) : max
  }, 0)
  const nextId = `TECH-${String(maxNum + 1).padStart(3, '0')}`
  const baseForm = {
    id: nextId,
    Technician_ID: nextId,
    Name: '',
    Phone: '',
    SkillLevel: 'Senior',
    Specialization: '',
    Status: 'ACTIVE',
    Line_ID: '',
    Telegram_ID: '',
    Avatar_URL: '',
    User_ID: '',
  }
  return {
    editingTechId: null,
    selectedUserId: userToPreFill?.id || '',
    form: userToPreFill ? buildTechFromUser(userToPreFill, baseForm, { canManageRoutingIds }) : baseForm,
  }
}

// Was the form-building part of `const openEditTech = (tech) => {...}`.
export function buildEditTechForm(tech, systemUsers) {
  const techId = tech.id || tech.Technician_ID
  const matchedUser = systemUsers.find(
    (u) => (u.id && u.id === tech.User_ID) || (u.line_user_id && u.line_user_id === (tech.Line_ID || tech.line_id))
  )
  return {
    techId,
    selectedUserId: matchedUser?.id || '',
    form: {
      ...tech,
      id: techId,
      Technician_ID: tech.Technician_ID || techId,
      Name: tech.Name || '',
      Phone: tech.Phone || '',
      SkillLevel: tech.SkillLevel || 'Senior',
      Specialization: tech.Specialization || '',
      Status: tech.Status || tech.status || 'ACTIVE',
      Line_ID: tech.Line_ID || tech.line_id || '',
      Telegram_ID: tech.Telegram_ID || tech.telegram_id || '',
      Avatar_URL: tech.Avatar_URL || matchedUser?.line_picture_url || '',
      User_ID: tech.User_ID || matchedUser?.id || '',
    },
  }
}

// Was `const handleSelectUserForTech = (userId) => {...}`.
export function selectUserForTech({ userId, systemUsers, setSelectedUserId, setTechForm, canManageRoutingIds = true }) {
  setSelectedUserId(userId)
  if (!userId) return
  const userObj = systemUsers.find((u) => u.id === userId)
  if (!userObj) return
  setTechForm((prev) => {
    const base = prev?.User_ID && prev.User_ID !== userObj.id
      ? { ...prev, Name: '', Line_ID: '', Avatar_URL: '', User_ID: '' }
      : prev
    return buildTechFromUser(userObj, base, { canManageRoutingIds })
  })
}

let isSavingTechInFlight = false

// Human-readable description of a failed notification-roster mirror:
// names the channels that rejected the write plus the first underlying message.
function describeNotificationSyncFailure(errors = []) {
  const list = Array.isArray(errors) ? errors.filter(Boolean) : []
  const channels = [...new Set(list.map((e) => e.channel).filter(Boolean))]
  const firstMessage = list.find((e) => e.message)?.message || ''
  const channelText = channels.length > 0 ? channels.join(', ') : 'ไม่ทราบช่องทาง'
  return firstMessage ? `${channelText}: ${firstMessage}` : channelText
}

function warnIfNotificationSyncFailed(syncRes, toast) {
  if (syncRes && syncRes.ok === false) {
    toast?.warning?.(
      'ซิงค์รายชื่อแจ้งเตือนไม่สำเร็จ',
      describeNotificationSyncFailure(syncRes.errors)
    )
  }
}

export function replaceTechnicianNameInList(rawValue, oldName, newName) {
  const oldNorm = String(oldName ?? '').trim().toLowerCase()
  const cleanNew = String(newName ?? '').trim()
  if (!oldNorm || !cleanNew) return { changed: false, value: rawValue }
  const isArray = Array.isArray(rawValue)
  const parts = isArray
    ? rawValue.map((v) => String(v ?? '').trim()).filter(Boolean)
    : String(rawValue ?? '').split(/[,/]+/).map((v) => v.trim()).filter(Boolean)
  let changed = false
  const seen = new Set()
  const nextParts = []
  for (const part of parts) {
    const replaced = part.toLowerCase() === oldNorm ? cleanNew : part
    if (replaced !== part) changed = true
    const key = replaced.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      nextParts.push(replaced)
    }
  }
  if (!changed) return { changed: false, value: rawValue }
  return { changed: true, value: isArray ? nextParts : nextParts.join(', ') }
}

async function cascadeTechnicianRename({
  oldName, newName, workOrderApi, repairRequestApi, spareNeedleRequestApi, pmPlanApi, toast,
}) {
  const oldClean = String(oldName ?? '').trim()
  const newClean = String(newName ?? '').trim()
  if (!oldClean || !newClean || oldClean === newClean) {
    return { updatedJobs: 0, updatedRepairs: 0, updatedSpareNeedles: 0, updatedPmPlans: 0, failed: 0 }
  }
  let updatedJobs = 0
  let updatedRepairs = 0
  let updatedSpareNeedles = 0
  let updatedPmPlans = 0
  let failed = 0
  const failedTables = new Set()

  if (workOrderApi && typeof workOrderApi.list === 'function') {
    try {
      const jobs = await workOrderApi.list()
      for (const job of Array.isArray(jobs) ? jobs : []) {
        const jobId = job?.id ?? job?._id
        if (!jobId) continue
        const resTechs = replaceTechnicianNameInList(job?.Technicians, oldClean, newClean)
        const resTech = replaceTechnicianNameInList(job?.Tech, oldClean, newClean)
        if (!resTechs.changed && !resTech.changed) continue
        const nextVal = resTechs.changed ? resTechs.value : resTech.value
        const patch = { Technicians: nextVal, Tech: nextVal }
        try {
          if (typeof workOrderApi.updateCas === 'function' && job?.updated_at) {
            await workOrderApi.updateCas(jobId, patch, { expectedUpdatedAt: job.updated_at })
          } else if (typeof workOrderApi.update === 'function') {
            await workOrderApi.update(jobId, patch)
          }
          updatedJobs += 1
        } catch {
          failed += 1
        }
      }
    } catch {
      failed += 1
    }
  }

  if (repairRequestApi && typeof repairRequestApi.list === 'function' && typeof repairRequestApi.update === 'function') {
    try {
      const repairs = await repairRequestApi.list()
      for (const req of Array.isArray(repairs) ? repairs : []) {
        const reqId = req?.id ?? req?._id
        if (!reqId) continue
        const resName = replaceTechnicianNameInList(req?.technician_name, oldClean, newClean)
        if (!resName.changed) continue
        try {
          await repairRequestApi.update(reqId, { technician_name: resName.value })
          updatedRepairs += 1
        } catch {
          failed += 1
        }
      }
    } catch {
      failed += 1
    }
  }

  if (spareNeedleRequestApi && typeof spareNeedleRequestApi.list === 'function' && typeof spareNeedleRequestApi.update === 'function') {
    try {
      const snrs = await spareNeedleRequestApi.list()
      for (const snr of Array.isArray(snrs) ? snrs : []) {
        const snrId = snr?.id ?? snr?._id
        if (!snrId) continue
        const resName = replaceTechnicianNameInList(snr?.technician_name, oldClean, newClean)
        if (!resName.changed) continue
        try {
          await spareNeedleRequestApi.update(snrId, { technician_name: resName.value })
          updatedSpareNeedles += 1
        } catch {
          failed += 1
          failedTables.add('ใบเบิกเข็ม')
        }
      }
    } catch {
      failed += 1
      failedTables.add('ใบเบิกเข็ม')
    }
  }

  if (pmPlanApi && typeof pmPlanApi.list === 'function' && (typeof pmPlanApi.updateCas === 'function' || typeof pmPlanApi.update === 'function')) {
    try {
      const plans = await pmPlanApi.list()
      for (const plan of Array.isArray(plans) ? plans : []) {
        const planId = plan?.id ?? plan?._id
        if (!planId) continue
        const resName = replaceTechnicianNameInList(plan?.Assigned_Tech, oldClean, newClean)
        if (!resName.changed) continue
        try {
          if (typeof pmPlanApi.updateCas === 'function' && plan?.updated_at) {
            await pmPlanApi.updateCas(planId, { Assigned_Tech: resName.value }, { expectedUpdatedAt: plan.updated_at })
          } else if (typeof pmPlanApi.update === 'function') {
            await pmPlanApi.update(planId, { Assigned_Tech: resName.value })
          }
          updatedPmPlans += 1
        } catch {
          failed += 1
          failedTables.add('แผน PM')
        }
      }
    } catch {
      failed += 1
      failedTables.add('แผน PM')
    }
  }

  const totalUpdated = updatedJobs + updatedRepairs + updatedSpareNeedles + updatedPmPlans
  if (failed > 0) {
    const tablesText = failedTables.size > 0 ? ` (${Array.from(failedTables).join(', ')})` : ''
    toast?.warning?.(
      'อัปเดตชื่อช่างในใบงานบางรายการไม่สำเร็จ',
      `อัปเดตแล้ว ${totalUpdated} รายการ, ล้มเหลว ${failed} รายการ${tablesText} — หากไม่มีสิทธิ์แก้ไข กรุณาให้ Admin ตรวจสอบ`
    )
  } else if (totalUpdated > 0) {
    toast?.info?.(
      'อัปเดตชื่อช่างในใบงานที่เกี่ยวข้องแล้ว',
      `ใบสั่งงาน ${updatedJobs} ใบ, ใบแจ้งซ่อม ${updatedRepairs} ใบ, เบิกเข็ม ${updatedSpareNeedles} ใบ, แผน PM ${updatedPmPlans} รายการ`
    )
  }
  return { updatedJobs, updatedRepairs, updatedSpareNeedles, updatedPmPlans, failed }
}

// Was `const handleSaveTech = async () => {...}`.
export async function saveTech({
  techForm, editingTechId, technicians, saveTechFn, setTechnicians,
  setTechModalOpen, reloadFn, toast, canAdd = true, canEdit = true,
  workOrderApi = null, repairRequestApi = null, spareNeedleRequestApi = null, pmPlanApi = null,
  user = null,
}) {
  if (editingTechId ? !canEdit : (!canAdd || !canEdit)) {
    toast?.warning?.('ไม่มีสิทธิ์', editingTechId ? 'บัญชีนี้ไม่สามารถแก้ไขข้อมูลช่างได้' : 'บัญชีนี้ไม่สามารถเพิ่มช่างได้')
    return
  }
  if (isSavingTechInFlight) return
  const nameCheck = validateTechnicianName(techForm?.Name)
  if (!nameCheck.valid) { toast.error(nameCheck.error); return }
  const cleanName = nameCheck.name
  const duplicateTech = (Array.isArray(technicians) ? technicians : []).find((t) => {
    const tId = t?.id || t?.Technician_ID
    if (editingTechId && (tId === editingTechId || t?.Technician_ID === editingTechId)) return false
    return String(t?.Name || t?.name || '').trim().toLowerCase() === cleanName.toLowerCase()
  })
  if (duplicateTech) {
    toast.error('พบชื่อช่างซ้ำในระบบ', `มีชื่อ "${cleanName}" อยู่ในทะเบียนช่างแล้ว`)
    return
  }
  isSavingTechInFlight = true
  const targetId = editingTechId || techForm.id || techForm.Technician_ID || `TECH-${Date.now()}`
  const resolvedStatus = techForm.Status || techForm.status || 'ACTIVE'
  const cleanLineId = techForm.Line_ID ?? techForm.line_id ?? ''
  const cleanTelegramId = techForm.Telegram_ID ?? techForm.telegram_id ?? ''
  const payload = {
    ...techForm,
    Name: cleanName,
    id: targetId,
    Technician_ID: techForm.Technician_ID || targetId,
    Status: resolvedStatus,
    status: resolvedStatus,
    Line_ID: cleanLineId,
    line_id: cleanLineId,
    Telegram_ID: cleanTelegramId,
    telegram_id: cleanTelegramId,
  }

  try {
    let nextList
    if (editingTechId) {
      const prevTech = (Array.isArray(technicians) ? technicians : []).find(
        (t) => t.id === editingTechId || t.Technician_ID === editingTechId
      )
      const oldName = String(prevTech?.Name || prevTech?.name || '').trim()
      // A14: renaming a technician requires cascading across pmplans/spare_needle_requests
      // (which require separate menu permissions). Restrict renames to admin when user is known
      // so non-admins never leave half-updated tables behind.
      if (user && !isAdminUser(user) && oldName && oldName !== cleanName) {
        toast?.warning?.(
          'เฉพาะ Admin เท่านั้นที่เปลี่ยนชื่อช่างได้',
          'เพื่อป้องกันชื่อช่างไม่ตรงกันในใบเบิกเข็มและแผน PM (ยังแก้ไขเบอร์โทร/สถานะได้ตามปกติ ส่วน LINE/Telegram ID ต้องให้ Admin แก้ไข)'
        )
        return
      }
      // B18: record explicit cleared tombstones so notification resolvers can
      // distinguish an intentional clear from an unmigrated legacy blank row (B17).
      const prevLineId = String(prevTech?.Line_ID ?? prevTech?.line_id ?? '').trim()
      const prevTelegramId = String(prevTech?.Telegram_ID ?? prevTech?.telegram_id ?? '').trim()
      const editPayload = {
        ...payload,
        Line_ID_Cleared: Boolean(!String(cleanLineId ?? '').trim() && (prevLineId || prevTech?.Line_ID_Cleared === true)),
        Telegram_ID_Cleared: Boolean(!String(cleanTelegramId ?? '').trim() && (prevTelegramId || prevTech?.Telegram_ID_Cleared === true)),
      }
      await saveTechFn.update(editingTechId, editPayload)
      nextList = technicians.map((t) => (t.id === editingTechId || t.Technician_ID === editingTechId ? { ...t, ...editPayload } : t))
      setTechnicians(nextList)
      toast.success('อัปเดตข้อมูลช่างเรียบร้อย', payload.Name)
      if (oldName && oldName !== cleanName && (workOrderApi || repairRequestApi || spareNeedleRequestApi || pmPlanApi)) {
        await cascadeTechnicianRename({
          oldName,
          newName: cleanName,
          workOrderApi,
          repairRequestApi,
          spareNeedleRequestApi,
          pmPlanApi,
          toast,
        })
      }
    } else {
      const created = await saveTechFn.create(payload)
      const itemToAdd = created || payload
      nextList = [...technicians, itemToAdd]
      setTechnicians(nextList)
      toast.success('เพิ่มช่างใหม่เรียบร้อย', payload.Name)
    }
    setTechModalOpen(false)
    const syncRes = await syncTechToNotifications(nextList, { activeLocalIds: [targetId] })
    warnIfNotificationSyncFailed(syncRes, toast)
    await reloadFn()
  } catch (err) {
    console.warn('Backend update failed:', err)
    toast.error('ไม่สามารถบันทึกข้อมูลช่างไปยังเซิร์ฟเวอร์ได้', err?.message || 'กรุณาตรวจสอบสิทธิ์หรือการเชื่อมต่อ')
  } finally {
    isSavingTechInFlight = false
  }
}

let isDeletingTechInFlight = false

// Was `const handleDeleteTech = async (tech) => {...}`.
export async function deleteTech({
  tech, confirmFn, deleteTechFn, technicians, setTechnicians, reloadFn, toast, canDelete = true, canEdit = true, user = null,
}) {
  if (!canDelete || !canEdit) {
    toast?.warning?.('ไม่มีสิทธิ์', 'บัญชีนี้ไม่สามารถลบข้อมูลช่างได้')
    return
  }
  if (isDeletingTechInFlight) return
  // Only an admin may clear the registry: the server rejects an empty-registry
  // write, so block before confirmation/API instead of surfacing a raw 409.
  const isAdmin = isAdminUser(user)
  if (!isAdmin && Array.isArray(technicians) && technicians.length === 1) {
    toast?.warning?.('ต้องเก็บช่างอย่างน้อย 1 คน', 'เฉพาะ Admin เท่านั้นที่ล้างทะเบียนช่างทั้งหมดได้')
    return
  }
  // A14 round8: match server-side delete/replace guard so non-admins never hit a 403 after confirming.
  if (user && !isAdmin) {
    toast?.warning?.('เฉพาะ Admin เท่านั้นที่ลบช่างได้', 'เพื่อป้องกันข้อมูลชื่อช่างไม่ตรงกันข้ามตาราง กรุณาติดต่อ Admin')
    return
  }
  const techId = tech.id || tech.Technician_ID
  if (!confirmFn(`ยืนยันการลบช่าง "${tech.Name}" ออกจากระบบหรือไม่?`)) return
  isDeletingTechInFlight = true
  try {
    await deleteTechFn.delete(techId)
    const nextList = technicians.filter((t) => t.id !== techId && t.Technician_ID !== techId)
    setTechnicians(nextList)
    const syncRes = await syncTechToNotifications(nextList)
    warnIfNotificationSyncFailed(syncRes, toast)
    await reloadFn()
    toast.success('ลบข้อมูลช่างเรียบร้อย', tech.Name)
  } catch (e) {
    console.warn('Backend delete error:', e)
    // Race/legacy path: the pre-check passed but the registry is empty server
    // side. Adapters differ on `status`, so the message is the stable signal.
    const isEmptyRegistryWrite = /ทะเบียนช่างว่างเปล่า/.test(String(e?.message || ''))
    if (isEmptyRegistryWrite) {
      toast.error('ต้องเก็บช่างอย่างน้อย 1 คน', 'เฉพาะ Admin เท่านั้นที่ล้างทะเบียนช่างทั้งหมดได้')
      await reloadFn?.()
      return
    }
    toast.error('ไม่สามารถลบข้อมูลช่างได้', e.message || 'กรุณาตรวจสอบสิทธิ์หรือการเชื่อมต่อ')
  } finally {
    isDeletingTechInFlight = false
  }
}

// BUG-083: load failures for technicians/KPI/users/cylinders used to be
// swallowed by Promise.allSettled. Each rejection is now reported in the shared
// banner store with a retry; a failed technician refresh keeps the current list
// and never overwrites localStorage with an empty fallback.
export const TECH_LOAD_ERROR_KEYS = {
  technicians: 'workorders_technicians',
  kpi: 'workorders_kpi_settings',
  users: 'workorders_users',
  cylinders: 'workorders_cylinders',
}

export async function loadTechData({
  setTechLoading, setSystemUsers, setCylinders, setTechnicians,
  setKpiTargets, setDraftKpi, setKpiVersions = null, defaultKpiTargets, defaultTechs,
  currentTechnicians = [], setTechLoadError = null,
  retry = null, errorTokens = {}, shouldPreserveKpiDraft = null,
}) {
  const retryFn = typeof retry === 'function'
    ? retry
    : () => loadTechData({
        setTechLoading, setSystemUsers, setCylinders, setTechnicians,
        setKpiTargets, setDraftKpi, setKpiVersions, defaultKpiTargets, defaultTechs,
        currentTechnicians, setTechLoadError, errorTokens, shouldPreserveKpiDraft,
      })
  const tokenFor = (key) => {
    if (!errorTokens[key]) errorTokens[key] = {}
    return errorTokens[key]
  }
  const reportFailure = (key, label, reason, fallbackMessage) => {
    const message = reason?.message || fallbackMessage
    reportDataLoadError(TECH_LOAD_ERROR_KEYS[key], {
      token: tokenFor(key),
      label,
      message,
      retry: retryFn,
    })
    return message
  }
  const clearFailure = (key) => {
    clearDataLoadError(TECH_LOAD_ERROR_KEYS[key], errorTokens[key])
  }
  setTechLoading(true)
  try {
    const [techRes, kpiRes, usersRes, cylRes] = await Promise.allSettled([
      TechnicianAPI.list(),
      KpiSettingsAPI.list(),
      UserAPI.list(),
      CylinderAPI.list(),
    ])

    if (usersRes.status === 'fulfilled' && Array.isArray(usersRes.value)) {
      setSystemUsers(usersRes.value)
      clearFailure('users')
    } else if (usersRes.status === 'rejected') {
      reportFailure('users', 'ผู้ใช้งาน', usersRes.reason, 'โหลดรายการผู้ใช้ไม่สำเร็จ')
    }

    if (cylRes.status === 'fulfilled' && Array.isArray(cylRes.value)) {
      setCylinders(cylRes.value)
      clearFailure('cylinders')
    } else {
      if (cylRes.status === 'rejected') {
        reportFailure('cylinders', 'ข้อมูล Cylinder', cylRes.reason, 'โหลดรายการ Cylinder ไม่สำเร็จ')
      } else {
        clearFailure('cylinders')
      }
      const stored =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem('textileops_tbl_cylinders') || localStorage.getItem('txops_tbl_cylinders')
          : null
      if (stored) {
        try {
          const parsed = JSON.parse(stored)
          if (Array.isArray(parsed) && parsed.length > 0) {
            setCylinders(parsed)
          }
        } catch {}
      }
    }

    if (techRes.status === 'fulfilled' && Array.isArray(techRes.value)) {
      setTechnicians(techRes.value)
      clearFailure('technicians')
      if (typeof setTechLoadError === 'function') setTechLoadError(null)
    } else {
      const techRejected = techRes.status === 'rejected'
      if (techRejected) {
        const message = reportFailure('technicians', 'รายชื่อช่าง', techRes.reason, 'โหลดรายชื่อช่างไม่สำเร็จ')
        if (typeof setTechLoadError === 'function') setTechLoadError(message)
      } else {
        clearFailure('technicians')
        if (typeof setTechLoadError === 'function') setTechLoadError(null)
      }
      const hasCurrentTechs = Array.isArray(currentTechnicians) && currentTechnicians.length > 0
      if (!hasCurrentTechs) {
        const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('txops_tbl_technicians') : null
        let resolvedFromCache = false
        if (stored) {
          try {
            const parsed = JSON.parse(stored)
            if (Array.isArray(parsed) && parsed.length > 0) {
              setTechnicians(parsed)
              resolvedFromCache = true
            }
          } catch {}
        }
        if (!resolvedFromCache) {
          setTechnicians(defaultTechs)
          // A rejected API call must not overwrite the cached registry with [].
          if (!techRejected) {
            try { localStorage.setItem('txops_tbl_technicians', JSON.stringify(defaultTechs)) } catch {}
          }
        }
      }
    }

    const map = { ...defaultKpiTargets }
    const kpiVersions = {}
    const hasLoadedKpiRows = kpiRes.status === 'fulfilled' && Array.isArray(kpiRes.value)
    let hasKpiUpdate = false
    if (hasLoadedKpiRows) {
      clearFailure('kpi')
      hasKpiUpdate = true
      kpiRes.value.forEach((item) => {
        if (item.Key === 'kpi_target_repair') {
          kpiVersions.kpi_target_repair = item.updated_at || null
          const v = parseFloat(item.Value)
          if (Number.isFinite(v) && v > 0) map.REPAIR = v
        }
        if (item.Key === 'kpi_target_design') {
          kpiVersions.kpi_target_design = item.updated_at || null
          const v = parseFloat(item.Value)
          if (Number.isFinite(v) && v > 0) map.DESIGN = v
        }
        if (item.Key === 'kpi_target_pm') {
          kpiVersions.kpi_target_pm = item.updated_at || null
          const v = parseFloat(item.Value)
          if (Number.isFinite(v) && v > 0) map.PM = v
        }
        if (item.Key === 'kpi_target_setup') {
          kpiVersions.kpi_target_setup = item.updated_at || null
          const v = parseFloat(item.Value)
          if (Number.isFinite(v) && v > 0) map.SETUP = v
        }
      })
    } else if (kpiRes.status === 'rejected') {
      reportFailure('kpi', 'ค่าเป้าหมาย KPI', kpiRes.reason, 'โหลดค่าเป้าหมาย KPI ไม่สำเร็จ')
    } else {
      clearFailure('kpi')
    }
    if ((!hasKpiUpdate || (Array.isArray(kpiRes.value) && kpiRes.value.length === 0)) && typeof localStorage !== 'undefined') {
      try {
        const localRaw = localStorage.getItem('txops_kpi_targets')
        if (localRaw) {
          const parsed = JSON.parse(localRaw)
          if (parsed && typeof parsed === 'object') {
            if (Number.isFinite(parseFloat(parsed.REPAIR)) && parseFloat(parsed.REPAIR) > 0) map.REPAIR = parseFloat(parsed.REPAIR)
            if (Number.isFinite(parseFloat(parsed.DESIGN)) && parseFloat(parsed.DESIGN) > 0) map.DESIGN = parseFloat(parsed.DESIGN)
            if (Number.isFinite(parseFloat(parsed.PM)) && parseFloat(parsed.PM) > 0) map.PM = parseFloat(parsed.PM)
            if (Number.isFinite(parseFloat(parsed.SETUP)) && parseFloat(parsed.SETUP) > 0) map.SETUP = parseFloat(parsed.SETUP)
            hasKpiUpdate = true
          }
        }
      } catch {}
    }
    if (typeof setKpiVersions === 'function') {
      setKpiVersions(hasLoadedKpiRows ? kpiVersions : null)
    }
    if (hasKpiUpdate) {
      setKpiTargets(map)
      if (!(typeof shouldPreserveKpiDraft === 'function' && shouldPreserveKpiDraft())) {
        setDraftKpi(map)
      }
    }
  } catch (err) {
    console.warn('Could not load technicians/settings, using defaults:', err)
    setTechnicians(defaultTechs)
  } finally {
    setTechLoading(false)
  }
}

// Was `const handleDrilldownByCause = (causeKey) => {...}`.
export function drilldownByCause({ causeKey, setCauseFilter, setCurrentTab }) {
  setCauseFilter(causeKey)
  setCurrentTab('records')
}
