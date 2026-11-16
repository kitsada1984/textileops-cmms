import { format } from 'date-fns'
import { syncPMWorkOrderToMonthlySchedule } from '../../components/pm/PMMonthlyScheduleView'
import { parseJobTechnicians } from './workOrderPendingMachines.js'
import { parseAssignedTechList } from './workOrderNormalize.js'
import { computeCompleteDuration } from './workOrderInterruptions.js'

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
  }
  return patch
}

export function buildEditJobPayload(editJob, editTechs, user) {
  const isComp = editJob.Status === 'COMPLETED' || editJob.Status === 'เสร็จสิ้น'
  const isCancelled = editJob.Status === 'CANCELLED' || editJob.Status === 'ยกเลิก'
  const isFinished = isComp || isCancelled
  const detailVal = editJob.Comment || editJob.Details || ''
  const validTechs = parseAssignedTechList(editTechs)
  const hasTech = validTechs.length > 0
  let nextStatus = editJob.Status || 'IN_PROGRESS'
  if (!isFinished) {
    if (!hasTech) {
      nextStatus = 'WAITING_TECH'
    } else if (editJob.Status === 'WAITING_TECH' || editJob.Status === 'รอช่าง') {
      nextStatus = 'IN_PROGRESS'
    }
  }
  const techStr = validTechs.join(', ')
  return {
    ...editJob,
    ...syncEditedDateFields(editJob),
    Comment: detailVal,
    Details: detailVal,
    details: detailVal,
    Problem: detailVal,
    Detail: detailVal,
    Status: nextStatus,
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

export async function confirmAndRemoveJob({ job, confirmFn, removeJob, syncRemoveFn, cylinders, toast }) {
  const id = job.id || job._id
  if (!id) return toast.error('ลบใบสั่งงานไม่สำเร็จ', 'ไม่พบ ID ของรายการ')
  if (!confirmFn(`ยืนยันการลบใบสั่งงาน ${job.Job_ID || job['Job ID'] || id} หรือไม่?`)) return
  try {
    await removeJob(id)

    // Sync deletion with PM Monthly Schedule if it is a PM work order
    const jobType = String(job.JobType || job.Job_Type || job.job_type || job.jobType || '').toUpperCase()
    if (jobType === 'PM') {
      syncRemoveFn(job, cylinders).catch((e) => {
        console.warn('[handleDeleteJob] PM monthly schedule remove sync failed:', e)
      })
    }

    const assignedTechs = parseJobTechnicians(job)
    const techNotice = assignedTechs.length > 0 ? ` (คืนช่าง ${assignedTechs.join(', ')} สู่ส่วนกลางเรียบร้อย)` : ''
    toast.success('ลบใบสั่งงานสำเร็จ', `${job.Job_ID || job['Job ID'] || id}${techNotice}`)
  } catch (err) {
    toast.error('ลบใบสั่งงานไม่สำเร็จ', err.message)
  }
}

// Was `const handleEditJob = async () => {...}` in the WorkOrders component.
// Stateful submit moved verbatim; every closure variable is a deps field.
export async function saveEditJob({
  editJob, editTechs, user, saveJob, setEditSubmitting, setEditModalOpen, setEditJob,
  technicians, systemUsers, notifyFn, cylinders, toast, editSubmitting,
}) {
  if (editSubmitting) return
  if (!editJob) return
  setEditSubmitting(true)
  try {
    const payload = buildEditJobPayload(editJob, editTechs, user)
    const newlyAddedTechs = resolveNewlyAddedTechs(editJob, editTechs)

    await saveJob(payload)
    toast.success('แก้ไขข้อมูลใบสั่งงานสำเร็จ', editJob.Job_ID || editJob['Job ID'])

    // Auto-sync edited PM work order to Monthly PM Schedule
    if (String(payload.JobType || editJob?.JobType || '').toUpperCase() === 'PM') {
      syncPMWorkOrderToMonthlySchedule(payload, cylinders).catch((e) => {
        console.warn('[WorkOrders] Failed to sync edited PM work order to monthly schedule:', e)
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
