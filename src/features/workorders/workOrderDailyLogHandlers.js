import { format } from 'date-fns'
import { getJobDailyLogs, getLatestDailyLog, getWorkOrderStatusMeta, parseAssignedTechList, resolveAutoWaitingStatus, syncCommentDailyLogs } from './workOrderNormalize.js'
import { syncPMWorkOrderToMonthlySchedule } from '../../components/pm/PMMonthlyScheduleView'
import { syncWorkOrderToRepairRequest, appendStatusHistoryEntry, parseStatusHistory } from '../../modules/repair'
import { buildCancelJobPayload } from './WorkOrders.jsx'

// Stateful daily-log handlers moved verbatim out of the WorkOrders
// component. Every free variable of the original closure is an explicit
// deps field; bodies run at call time exactly as before.

// Shared fresh-job lookup, identical in all three handlers below
// (deduplicated with output-identical behavior — same expression).
export function resolveDailyLogJob(allJobs, dailyLogJob) {
  return (
    allJobs.find(
      (j) =>
        (j.id && j.id === dailyLogJob.id) ||
        (j.WO_ID && j.WO_ID === (dailyLogJob.WO_ID || dailyLogJob.Job_ID)) ||
        (j.Job_ID && j.Job_ID === (dailyLogJob.Job_ID || dailyLogJob.WO_ID))
    ) || dailyLogJob
  )
}

function buildDailyLogSavePayload({
  currentJob, dailyLogDetails, dailyLogDate, dailyLogStatus, dailyLogHours, dailyLogTechs, user,
}) {
  const existingLogs = getJobDailyLogs(currentJob)
  const validSelectedTechs = parseAssignedTechList(dailyLogTechs)
  const currentMeta = getWorkOrderStatusMeta(currentJob.Status)
  const requestedMeta = getWorkOrderStatusMeta(dailyLogStatus || currentJob.Status || 'IN_PROGRESS')
  const effectiveTechs = Array.isArray(dailyLogTechs) ? validSelectedTechs : parseAssignedTechList(currentJob.Technicians || currentJob.Tech || '')
  const resolvedStatus = resolveAutoWaitingStatus({
    currentStatus: requestedMeta.value,
    technicians: effectiveTechs,
    wasExplicitWaiting: requestedMeta.value === 'WAITING_TECH' && effectiveTechs.length === 0,
  })
  const nextMeta = getWorkOrderStatusMeta(resolvedStatus)
  const nowIso = new Date().toISOString()
  const newEntry = {
    id: `DLOG-${Date.now()}`,
    date: dailyLogDate || format(new Date(), 'yyyy-MM-dd'),
    timestamp: nowIso,
    status: nextMeta.value,
    previousStatus: currentMeta.value,
    details: dailyLogDetails.trim(),
    hours: dailyLogHours ? parseFloat(dailyLogHours) : null,
    techs: effectiveTechs,
    recorded_by: user?.username || user?.full_name || 'ช่างประจำกะ',
  }
  const updatedLogs = [...existingLogs, newEntry]
  const isReopening = currentMeta.isCompleted && !nextMeta.isCompleted && !nextMeta.isCancelled
  const logsJson = JSON.stringify(updatedLogs)
  const syncedComment = syncCommentDailyLogs(currentJob.Comment, updatedLogs)
  const techStr = effectiveTechs.join(', ')
  const nextHistory = appendStatusHistoryEntry(parseStatusHistory(currentJob), nextMeta.value, {
    nowIso,
    techNames: effectiveTechs,
  })

  return {
    nextMeta,
    payload: {
      ...currentJob,
      ...(isReopening ? { EndDate: '', EndTime: '', EndTimestamp: '', DateEnd: '' } : {}),
      ...(syncedComment !== currentJob.Comment ? { Comment: syncedComment } : {}),
      DailyLogs: logsJson,
      daily_logs: logsJson,
      Status: nextMeta.value,
      StatusHistory: nextHistory,
      Tech: techStr,
      Technicians: techStr,
      UpdatedBy: user?.username || user?.full_name || 'ผู้บันทึกรายวัน',
      updated_at: nowIso,
    },
  }
}

// Was `const handleSaveDailyLog = async () => {...}`.
export async function saveDailyLog({
  dailyLogJob, dailyLogDetails, dailyLogDate, dailyLogStatus, dailyLogHours, dailyLogTechs,
  allJobs, saveJob, setDailyLogSubmitting, setDailyLogModalOpen, setDailyLogJob,
  toast, user, cylinders, dailyLogSubmitting,
  repairRequests = [], repairsLoaded = null, repairRequestApi = null, onRepairChanged = null,
}) {
  if (dailyLogSubmitting || !dailyLogJob) return
  if (!dailyLogDetails.trim()) {
    toast.warning('กรุณาระบุรายละเอียดงานประจำวัน / สิ่งที่ทำได้ในวันนี้')
    return
  }
  setDailyLogSubmitting(true)
  try {
    const currentJob = resolveDailyLogJob(allJobs, dailyLogJob)
    const { payload, nextMeta } = buildDailyLogSavePayload({
      currentJob, dailyLogDetails, dailyLogDate, dailyLogStatus, dailyLogHours, dailyLogTechs, user,
    })

    await saveJob(payload)
    toast.success(
      'บันทึกความคืบหน้ารายวันสำเร็จ',
      `${currentJob.Job_ID || currentJob['Job ID'] || currentJob.WO_ID} • สถานะ: ${nextMeta.label}`
    )

    // Auto-sync daily log PM work order to Monthly PM Schedule
    if (String(payload.JobType || currentJob?.JobType || '').toUpperCase() === 'PM') {
      syncPMWorkOrderToMonthlySchedule(payload, cylinders).catch((e) => {
        console.warn('[WorkOrders] Failed to sync daily log to monthly schedule:', e)
      })
    }

    // Auto-sync status change from daily log to linked repair request
    syncWorkOrderToRepairRequest(payload, {
      repairRequests,
      repairsLoaded,
      repairRequestApi,
      onRepairChanged,
    }).catch((e) => {
      console.warn('[WorkOrders] Failed to reverse sync daily log status change to repair request:', e)
    })

    setDailyLogModalOpen(false)
    setDailyLogJob(null)
  } catch (err) {
    toast.error('บันทึกความคืบหน้าไม่สำเร็จ', err.message)
  } finally {
    setDailyLogSubmitting(false)
  }
}

// Was `const handleConfirmCancelJob = async () => {...}`.
export async function confirmCancelJob({
  dailyLogJob, cancelJobReason, allJobs, user,
  saveJob, setCancellingJobSubmitting, setCancelJobModalOpen, setDailyLogModalOpen, setDailyLogJob,
  toast, cylinders = [],
  repairRequests = [], repairsLoaded = null, repairRequestApi = null, onRepairChanged = null,
}) {
  if (!dailyLogJob) return
  const reason = cancelJobReason.trim()
  if (!reason) {
    toast.warning('กรุณาระบุเหตุผล', 'กรุณาระบุเหตุผลในการยกเลิกใบสั่งงาน')
    return
  }

  setCancellingJobSubmitting(true)
  try {
    const currentJob = resolveDailyLogJob(allJobs, dailyLogJob)

    const userName = user?.full_name || user?.line_display_name || user?.username || user?.Name || 'ช่างผู้ใช้งาน'
    const basePayload = buildCancelJobPayload({
      job: currentJob,
      cancelDate: format(new Date(), 'yyyy-MM-dd'),
      reason,
      technician: userName,
    })
    const payload = {
      ...basePayload,
      StatusHistory: appendStatusHistoryEntry(parseStatusHistory(currentJob), 'CANCELLED', {
        nowIso: new Date().toISOString(),
        techNames: currentJob.Technicians || currentJob.Tech || '',
      }),
    }

    await saveJob(payload)

    toast.success(
      'ยกเลิกใบสั่งงานสำเร็จ',
      `${currentJob.Job_ID || currentJob['Job ID'] || currentJob.WO_ID} • สถานะ: ยกเลิก`
    )

    if (String(payload?.JobType || currentJob?.JobType || '').toUpperCase() === 'PM') {
      syncPMWorkOrderToMonthlySchedule(payload, cylinders).catch((e) => {
        console.warn('[WorkOrders] Failed to sync cancelled PM work order to monthly schedule:', e)
      })
    }

    // Auto-sync cancellation to linked repair request
    syncWorkOrderToRepairRequest(payload, {
      repairRequests,
      repairsLoaded,
      repairRequestApi,
      onRepairChanged,
    }).catch((e) => {
      console.warn('[WorkOrders] Failed to reverse sync cancellation to repair request:', e)
    })

    setCancelJobModalOpen(false)
    setDailyLogModalOpen(false)
    setDailyLogJob(null)
  } catch (err) {
    toast.error('ยกเลิกใบสั่งงานไม่สำเร็จ', err.message)
  } finally {
    setCancellingJobSubmitting(false)
  }
}

function reconcileStatusAfterLogDelete({ currentJob, existingLogs, updatedLogs, deletedEntry }) {
  if (!deletedEntry || !deletedEntry.status) return {}
  const latestBefore = getLatestDailyLog({ ...currentJob, DailyLogs: existingLogs, daily_logs: existingLogs })
  const isLatestEntry = !latestBefore || (latestBefore.id && latestBefore.id === deletedEntry.id) || latestBefore === deletedEntry
  if (!isLatestEntry) return {}

  const currentStatusVal = getWorkOrderStatusMeta(currentJob.Status).value
  const deletedStatusVal = getWorkOrderStatusMeta(deletedEntry.status).value
  if (currentStatusVal !== deletedStatusVal) return {}

  const remainingLatest = getLatestDailyLog({ DailyLogs: updatedLogs, daily_logs: updatedLogs })
  const fallbackStatus = remainingLatest?.status || deletedEntry.previousStatus
  if (!fallbackStatus) return {}

  const revertedMeta = getWorkOrderStatusMeta(fallbackStatus)
  return revertedMeta.value !== currentStatusVal ? { Status: revertedMeta.value } : {}
}

// Was `const handleDeleteDailyLog = async (logId) => {...}`.
export async function deleteDailyLog({
  dailyLogJob, canDelete, allJobs, logId,
  saveJob, setDailyLogJob, toast, user, cylinders = [],
  repairRequests = [], repairsLoaded = null, repairRequestApi = null, onRepairChanged = null,
}) {
  if (!dailyLogJob || !canDelete) return
  const currentJob = resolveDailyLogJob(allJobs, dailyLogJob)
  const existingLogs = getJobDailyLogs(currentJob)
  const deletedEntry = existingLogs.find((l) => l && (l.id === logId || (logId && l.timestamp === logId))) || null
  const updatedLogs = existingLogs.filter((l) => !(l && (l.id === logId || (logId && l.timestamp === logId))))
  const logsJson = JSON.stringify(updatedLogs)
  const syncedComment = syncCommentDailyLogs(currentJob.Comment, updatedLogs)
  const statusPatch = reconcileStatusAfterLogDelete({ currentJob, existingLogs, updatedLogs, deletedEntry })
  const wasCompleted = getWorkOrderStatusMeta(currentJob.Status || currentJob.status).value === 'COMPLETED'
  const revertedFromCompleted = wasCompleted && statusPatch.Status && statusPatch.Status !== 'COMPLETED'
  const nowIso = new Date().toISOString()
  const nextHistory = statusPatch.Status
    ? appendStatusHistoryEntry(parseStatusHistory(currentJob), statusPatch.Status, {
        nowIso,
        techNames: parseAssignedTechList(currentJob.Technicians || currentJob.Tech || ''),
      })
    : parseStatusHistory(currentJob)

  const payload = {
    ...currentJob,
    ...statusPatch,
    ...(statusPatch.Status ? { StatusHistory: nextHistory } : {}),
    ...(revertedFromCompleted ? { EndDate: '', EndTime: '', EndTimestamp: '', DateEnd: '' } : {}),
    ...(syncedComment !== currentJob.Comment ? { Comment: syncedComment } : {}),
    DailyLogs: logsJson,
    daily_logs: logsJson,
    UpdatedBy: user?.username || user?.full_name || 'ผู้แก้ไข',
    updated_at: nowIso,
  }
  try {
    await saveJob(payload)
    setDailyLogJob(payload)
    if (String(payload.JobType || currentJob?.JobType || '').toUpperCase() === 'PM') {
      syncPMWorkOrderToMonthlySchedule(payload, cylinders).catch((e) => {
        console.warn('[WorkOrders] Failed to sync deleted daily log to monthly schedule:', e)
      })
    }
    if (statusPatch.Status) {
      syncWorkOrderToRepairRequest(payload, {
        repairRequests,
        repairsLoaded,
        repairRequestApi,
        onRepairChanged,
      }).catch((e) => {
        console.warn('[WorkOrders] Failed to reverse sync deleted daily log to repair request:', e)
      })
    }
    toast.success('ลบรายการบันทึกรายวันเรียบร้อย')
  } catch (err) {
    toast.error('ลบรายการไม่สำเร็จ', err.message)
  }
}
