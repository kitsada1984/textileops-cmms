import { format } from 'date-fns'
import { syncPMWorkOrderToMonthlySchedule } from '../../components/pm/PMMonthlyScheduleView'
import { isWorkOrderLinkedToRepair, syncWorkOrderToRepairRequest, appendStatusHistoryEntry, parseStatusHistory } from '../../modules/repair'
import { triggerLocalTableChange } from '../../api/realtimeSync'
import { parseJobTechnicians } from './workOrderPendingMachines.js'
import { parseAssignedTechList, resolveAutoWaitingStatus } from './workOrderNormalize.js'
import { computeCompleteDuration } from './workOrderInterruptions.js'
import { canUserCompleteJob, getCompletionPermissionNotice } from './workOrderPermissions.js'

// Edit-job shaping moved out of the submit handler (grill-approved,
// behavior-preserving restructure: same fields, same fallbacks, same order).

// Date-time helpers for the edit modal. Mirror the complete-flow convention:
// StartDate/EndDate = yyyy-MM-dd, StartTime/EndTime = ISO timestamp.
export function combineDateTimeInput(dateStr, timeStr) {
  const d = String(dateStr || '').trim()
  const t = String(timeStr || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^\d{2}:\d{2}/.test(t)) return ''
  const dt = new Date(`${d}T${t.slice(0, 5)}:00`)
  if (Number.isNaN(dt.getTime())) return ''
  return dt.toISOString()
}

export function toDateInputValue(v) {
  const s = String(v || '').trim()
  if (!s) return ''
  if (s.includes('T')) {
    const d = new Date(s)
    if (!Number.isNaN(d.getTime())) {
      const year = d.getFullYear()
      const month = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      return `${year}-${month}-${day}`
    }
  }
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : ''
}

export function toTimeInputValue(v) {
  const s = String(v || '').trim()
  if (!s) return ''
  if (s.includes('T')) {
    const d = new Date(s)
    if (!Number.isNaN(d.getTime())) {
      const hours = String(d.getHours()).padStart(2, '0')
      const mins = String(d.getMinutes()).padStart(2, '0')
      return `${hours}:${mins}`
    }
  }
  const m = s.match(/(\d{2}):(\d{2})/)
  return m ? `${m[1]}:${m[2]}` : ''
}

// Recompute Duration with the exact complete-flow formula (no new logic).
// Returns null when dates are incomplete. Pure: reads editJob only.
export function recomputeDurationForEdit(editJob) {
  if (!editJob) return null
  const endDate = toDateInputValue(editJob.EndDate)
  const endTime = toTimeInputValue(editJob.EndTime)
  if (!endDate || !endTime) return null
  return computeCompleteDuration(editJob, endDate, endTime)
}

// Syncs edited DateStart/EndDate back onto StartDate/StartTimestamp/EndDate/EndTimestamp
// so normalizeWorkOrderRow and dashboard monthly grouping reflect date edits right away.
function syncEditedDateFields(editJob) {
  const patch = {}
  const startDateVal = toDateInputValue(editJob.DateStart)
  if (startDateVal) {
    patch.StartDate = startDateVal
    const prevStartVal = toDateInputValue(editJob.StartTimestamp || editJob.StartDate)
    const hasIsoStartTime = typeof editJob.StartTime === 'string' && editJob.StartTime.includes('T')
    if (editJob.StartTimestamp || hasIsoStartTime || (prevStartVal && prevStartVal !== startDateVal)) {
      const startIso = combineDateTimeInput(startDateVal, toTimeInputValue(editJob.StartTime) || '08:00')
      if (startIso) patch.StartTimestamp = startIso
    }
  }
  const endDateVal = toDateInputValue(editJob.EndDate)
  if (endDateVal) {
    patch.EndDate = endDateVal
    const prevEndVal = toDateInputValue(editJob.EndTimestamp || editJob.DateEnd)
    const hasIsoEndTime = typeof editJob.EndTime === 'string' && editJob.EndTime.includes('T')
    if (editJob.EndTimestamp || hasIsoEndTime || (editJob.DateEnd && prevEndVal !== endDateVal)) {
      const endIso = combineDateTimeInput(endDateVal, toTimeInputValue(editJob.EndTime) || '17:00')
      if (endIso) {
        patch.EndTimestamp = endIso
        if (editJob.DateEnd) patch.DateEnd = endIso
      }
    }
  } else if (editJob.EndDate === '') {
    patch.EndDate = ''
    patch.EndTime = ''
    patch.EndTimestamp = ''
    patch.DateEnd = ''
  }
  return patch
}

export function buildEditJobPayload(editJob, editTechs, user) {
  const detailVal = editJob.Comment || editJob.Details || ''
  const validTechs = parseAssignedTechList(editTechs)
  const requestedStatus = editJob.Status || 'IN_PROGRESS'
  const nextStatus = resolveAutoWaitingStatus({
    currentStatus: requestedStatus,
    technicians: validTechs,
    wasExplicitWaiting: requestedStatus === 'WAITING_TECH' && validTechs.length === 0,
  })
  const isComp = nextStatus === 'COMPLETED' || nextStatus === 'เสร็จสิ้น'
  const techStr = validTechs.join(', ')
  const nextHistory = appendStatusHistoryEntry(parseStatusHistory(editJob), nextStatus, {
    nowIso: new Date().toISOString(),
    techNames: validTechs,
  })

  // Preserve original Comment JSON metadata so repair linkage and logs are never destroyed
  let finalComment = detailVal
  if (editJob._rawRepairCommentMeta && typeof editJob._rawRepairCommentMeta === 'object') {
    finalComment = JSON.stringify({
      ...editJob._rawRepairCommentMeta,
      title: editJob.Design ? `ซ่อมเครื่อง ${editJob.MC} (ลาย ${editJob.Design})` : (editJob._rawRepairCommentMeta.title || detailVal),
      solution: detailVal,
      detail: detailVal,
      ...(nextHistory.length > 0 ? { status_history: nextHistory } : {}),
    })
  }

  const { _rawRepairCommentMeta, _originalComment, ...cleanJob } = editJob

  return {
    ...cleanJob,
    ...syncEditedDateFields(editJob),
    Comment: finalComment,
    Details: detailVal,
    details: detailVal,
    Problem: detailVal,
    Detail: detailVal,
    Status: nextStatus,
    StatusHistory: nextHistory,
    Technicians: techStr,
    Tech: techStr,
    UpdatedBy: user?.username || user?.full_name || 'ผู้แก้ไข',
    ...(isComp && !editJob.EndDate ? {
      EndDate: format(new Date(), 'yyyy-MM-dd'),
      EndTime: format(new Date(), 'HH:mm:ss'),
      EndTimestamp: new Date().toISOString(),
      DateEnd: new Date().toISOString(),
      CompletedBy: user?.username || user?.full_name || 'ผู้แก้ไข',
    } : {}),
  }
}

export function resolveNewlyAddedTechs(editJob, editTechs) {
  const prevTechs = parseAssignedTechList(editJob.Technicians || editJob.Tech || '')
  const validNewTechs = parseAssignedTechList(editTechs)
  return validNewTechs.filter((t) => !prevTechs.includes(t))
}

export function notifyAddedTechs({ payload, newlyAddedTechs, technicians, systemUsers, notifyFn, toast }) {  // Notify newly assigned technicians via LINE (Non-blocking async background)
  if (newlyAddedTechs.length > 0) {
    try {
      notifyFn(payload, newlyAddedTechs, { technicians, systemUsers })
        .then((res) => {
          if (res?.ok && res.sentCount > 0) {
            toast.success('แจ้งเตือน LINE สำเร็จ 📲', `ส่งไปยัง ${res.recipientsText}`)
            if (res.techsWithoutLine?.length > 0) {
              toast.info('ช่างบางท่านยังไม่ได้ผูก LINE ID', res.techsWithoutLine.join(', '))
            }
          } else if (res?.reason === 'no_line_id') {
            toast.info('บันทึกใบสั่งงานแล้ว', `ช่างที่เพิ่ม (${res.techsWithoutLine?.join(', ') || ''}) ยังไม่ได้ผูก LINE ID`)
          } else if (res && !res.ok && !res.skipped) {
            toast.error('ส่งแจ้งเตือน LINE ไม่สำเร็จ', res.errors?.[0] || res.error || 'กรุณาตรวจสอบการตั้งค่า LINE OA')
          }
        })
        .catch((err) => {
          console.warn('[WorkOrders] LINE notification background error:', err)
        })
    } catch (e) {
      console.warn('[WorkOrders] LINE notification trigger error:', e)
    }
  }
}

function isRepairLinkedWorkOrder(job) {
  if (!job) return false
  const woCode = String(job.WO_ID || job.Job_ID || job['Job ID'] || '').trim().toUpperCase()
  if (woCode.startsWith('WO-RR')) return true
  const rawComment = String(job.Comment || '')
  return rawComment.includes('synced_from_repair') || rawComment.includes('"request_no"')
}

async function resolveLinkedRepairs(job, repairRequests, repairRequestApi) {
  const localMatches = (Array.isArray(repairRequests) ? repairRequests : []).filter((req) =>
    req && isWorkOrderLinkedToRepair(job, { reqNo: req.request_no, reqId: req.id ?? req._id })
  )
  if (localMatches.length > 0 || !repairRequestApi || typeof repairRequestApi.list !== 'function') {
    return localMatches
  }
  const allRepairs = await repairRequestApi.list().catch(() => [])
  return (Array.isArray(allRepairs) ? allRepairs : []).filter((req) =>
    req && isWorkOrderLinkedToRepair(job, { reqNo: req.request_no, reqId: req.id ?? req._id })
  )
}

async function cascadeDeleteLinkedRepairs({ job, repairRequests, repairRequestApi, onJobRemoved }) {
  if (!isRepairLinkedWorkOrder(job)) {
    onJobRemoved?.({ deletedJob: job, deletedRepairIds: [], deletedRequestNos: [] })
    return
  }

  const matchedRepairs = await resolveLinkedRepairs(job, repairRequests, repairRequestApi)
  const deletedRepairIds = []
  const deletedRequestNos = []

  if (repairRequestApi && typeof repairRequestApi.delete === 'function' && matchedRepairs.length > 0) {
    const outcomes = await Promise.all(
      matchedRepairs.map(async (req) => {
        const targetId = req.id ?? req._id
        if (!targetId) return null
        try {
          await repairRequestApi.delete(targetId)
          triggerLocalTableChange('repair_requests', { eventType: 'DELETE', old: { id: targetId } })
          return { id: targetId, requestNo: req.request_no || '' }
        } catch (err) {
          console.warn('[handleDeleteJob] Linked repair request cascade delete failed:', err)
          return null
        }
      })
    )
    outcomes.filter(Boolean).forEach((res) => {
      deletedRepairIds.push(res.id)
      if (res.requestNo) deletedRequestNos.push(res.requestNo)
    })
  }

  onJobRemoved?.({ deletedJob: job, deletedRepairIds, deletedRequestNos })
}

export async function confirmAndRemoveJob({
  job,
  confirmFn,
  removeJob,
  syncRemoveFn,
  cylinders,
  toast,
  repairRequests = [],
  repairRequestApi = null,
  onJobRemoved = null,
}) {
  const id = job.id || job._id
  if (!id) return toast.error('ลบใบสั่งงานไม่สำเร็จ', 'ไม่พบ ID ของรายการ')
  const jobLabel = job.Job_ID || job['Job ID'] || id
  const shouldWarnLinkedRepair = Boolean(repairRequestApi && isRepairLinkedWorkOrder(job))
  const confirmMessage = shouldWarnLinkedRepair
    ? `ยืนยันการลบใบสั่งงาน ${jobLabel} หรือไม่?\n(งานนี้เชื่อมจากใบแจ้งซ่อม ระบบจะลบใบแจ้งซ่อมที่เชื่อมกันออกด้วย)`
    : `ยืนยันการลบใบสั่งงาน ${jobLabel} หรือไม่?`
  if (!confirmFn(confirmMessage)) return

  try {
    await removeJob(id)

    // Sync deletion with PM Monthly Schedule if it is a PM work order
    const jobType = String(job.JobType || job.Job_Type || job.job_type || job.jobType || '').toUpperCase()
    if (jobType === 'PM' && typeof syncRemoveFn === 'function') {
      try {
        await syncRemoveFn(job, cylinders)
      } catch (e) {
        console.warn('[handleDeleteJob] PM monthly schedule remove sync failed:', e)
      }
    }

    if (repairRequestApi || onJobRemoved) {
      await cascadeDeleteLinkedRepairs({ job, repairRequests, repairRequestApi, onJobRemoved })
    }

    const assignedTechs = parseJobTechnicians(job)
    const techNotice = assignedTechs.length > 0 ? ` (คืนช่าง ${assignedTechs.join(', ')} สู่ส่วนกลางเรียบร้อย)` : ''
    toast.success('ลบใบสั่งงานสำเร็จ', `${jobLabel}${techNotice}`)
  } catch (err) {
    toast.error('ลบใบสั่งงานไม่สำเร็จ', err.message)
  }
}

// Was `const handleEditJob = async () => {...}` in the WorkOrders component.
// Stateful submit moved verbatim; every closure variable is a deps field.
export async function saveEditJob({
  editJob, editTechs, user, saveJob, setEditSubmitting, setEditModalOpen, setEditJob,
  technicians, systemUsers, notifyFn, cylinders, toast, editSubmitting,
  repairRequests = [], repairsLoaded = null, repairRequestApi = null, onRepairChanged = null,
}) {
  if (editSubmitting) return
  if (!editJob) return
  setEditSubmitting(true)
  try {
    const payload = buildEditJobPayload(editJob, editTechs, user)
    const isCompleted = payload.Status === 'COMPLETED' || payload.Status === 'เสร็จสิ้น'

    if (isCompleted && !canUserCompleteJob(editJob, user)) {
      toast.error('ไม่มีสิทธิ์จบงาน', getCompletionPermissionNotice(editJob, user))
      return
    }

    const newlyAddedTechs = resolveNewlyAddedTechs(editJob, editTechs)

    await saveJob(payload)
    toast.success('แก้ไขข้อมูลใบสั่งงานสำเร็จ', editJob.Job_ID || editJob['Job ID'])

    // Auto-sync edited PM work order to Monthly PM Schedule
    if (String(payload.JobType || editJob?.JobType || '').toUpperCase() === 'PM') {
      syncPMWorkOrderToMonthlySchedule(payload, cylinders).catch((e) => {
        console.warn('[WorkOrders] Failed to sync edited PM work order to monthly schedule:', e)
      })
    }

    // Auto-sync reverse changes to linked repair request
    if (isRepairLinkedWorkOrder(payload)) {
      syncWorkOrderToRepairRequest(payload, {
        repairRequests,
        repairsLoaded,
        repairRequestApi,
        onRepairChanged,
      }).catch((e) => {
        console.warn('[WorkOrders] Failed to reverse sync edited work order to repair request:', e)
      })
    }

    notifyAddedTechs({ payload, newlyAddedTechs, technicians, systemUsers, notifyFn, toast })

    setEditModalOpen(false)
    setEditJob(null)
  } catch (err) {
    toast.error('ไม่สามารถแก้ไขใบสั่งงานได้', err.message)
  } finally {
    setEditSubmitting(false)
  }
}
