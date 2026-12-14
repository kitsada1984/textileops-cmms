import { format } from 'date-fns'
import { getJobDailyLogs, getLatestDailyLog, getWorkOrderStatusMeta, haveSameTechnicians, parseAssignedTechList, resolveAutoWaitingStatus, syncCommentDailyLogs } from './workOrderNormalize.js'
import { canUserCompleteJob, getCompletionPermissionNotice } from './workOrderPermissions.js'
import { computeCompleteDuration, getJobInterruptions, closeActiveInterruptionsAt, resolveWorkOrderStartValue, isReopenTransition, REOPEN_CLEAR_FIELDS } from './workOrderInterruptions.js'
import { shouldRejectEndBeforeStart } from '../../utils/safeDate.js'
import { combineDateTimeInput, buildCompletionDurationFields, toTimeInputValue, mergeLiveTechnicianList } from './workOrderEdit.js'
import { syncPMWorkOrderToMonthlySchedule } from '../../components/pm/PMMonthlyScheduleView'
import { syncWorkOrderToRepairRequest, appendStatusHistoryEntry, parseStatusHistory } from '../../modules/repair'
import { readLiveSourceJobResult, createWorkOrderConflictError } from './workOrderLiveSource.js'
import { buildCancelJobPayload } from './WorkOrders.jsx'

const inFlightDailyLogDeletes = new Set()
const inFlightJobCancels = new Set()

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

// Shared technician-list comparison rule lives in workOrderNormalize.js so the
// edit merge and this daily-log merge agree on "the user did not touch it".

// Captures the completion fields that reopening clears, so deleting the log
// that reopened the job can restore them instead of leaving a COMPLETED row
// with no end time/duration.
function captureCompletionSnapshot(job = {}) {
  if (!job) return null
  const snapshot = {}
  for (const key of Object.keys(REOPEN_CLEAR_FIELDS)) {
    if (job[key] !== undefined) snapshot[key] = job[key]
  }
  return snapshot
}

// True only when this save moves the job into COMPLETED. A save on an already
// completed row is a documentary append (the live row may lack the UI-only
// EndDate), so it must never re-stamp completion fields or durations.
export function isFreshCompletion(currentMeta, nextMeta) {
  // BUG-048: CANCELLED -> COMPLETED is blocked; a cancelled row must be
  // reopened to an active status before it can complete.
  return Boolean(nextMeta?.isCompleted) && !currentMeta?.isCompleted && !currentMeta?.isCancelled
}

function buildDailyLogSavePayload({
  currentJob, dailyLogJob, dailyLogDetails, dailyLogDate, dailyLogStatus, dailyLogHours, dailyLogTechs, user,
}) {
  const existingLogs = getJobDailyLogs(currentJob)
  const currentMeta = getWorkOrderStatusMeta(currentJob.Status)
  const liveTechs = parseAssignedTechList(currentJob.Technicians || currentJob.Tech || '')

  // The modal captured technicians/status when it opened. If the user did not
  // change them, keep the live job values so a concurrent assignment/reassignment
  // is never reverted by an unrelated daily-log save.
  const snapshotTechs = dailyLogJob
    ? parseAssignedTechList(dailyLogJob.Technicians || dailyLogJob.Tech || '')
    : liveTechs
  const selectedTechs = Array.isArray(dailyLogTechs)
    ? parseAssignedTechList(dailyLogTechs)
    : liveTechs
  // BUG-046 (approved): apply the user's add/remove delta on the live list,
  // keeping technicians another device assigned while the modal was open.
  const mergedTechJob = {
    Technicians: selectedTechs.join(', '),
    Tech: selectedTechs.join(', '),
  }
  mergeLiveTechnicianList(
    mergedTechJob,
    { Technicians: snapshotTechs.join(', '), Tech: snapshotTechs.join(', ') },
    { Technicians: liveTechs.join(', '), Tech: liveTechs.join(', ') }
  )
  const effectiveTechs = parseAssignedTechList(mergedTechJob.Technicians)

  const snapshotMeta = dailyLogJob ? getWorkOrderStatusMeta(dailyLogJob.Status) : currentMeta
  const requestedMetaRaw = getWorkOrderStatusMeta(
    dailyLogStatus || snapshotMeta.value || currentJob.Status || 'IN_PROGRESS'
  )
  const userEditedStatus = Boolean(dailyLogStatus) && requestedMetaRaw.value !== snapshotMeta.value
  const requestedMeta = userEditedStatus ? requestedMetaRaw : currentMeta
  const resolvedStatus = resolveAutoWaitingStatus({
    currentStatus: requestedMeta.value,
    technicians: effectiveTechs,
    wasExplicitWaiting: requestedMeta.value === 'WAITING_TECH' && effectiveTechs.length === 0,
  })
  const nextMeta = getWorkOrderStatusMeta(resolvedStatus)
  const nowIso = new Date().toISOString()
  const previousTechs = parseAssignedTechList(currentJob.Technicians || currentJob.Tech || '')
  // `<input min="0">` is only a browser hint: a negative or non-numeric value
  // must never reach the stored log (it would corrupt the day totals).
  const parsedHours = parseFloat(dailyLogHours)
  const hours = Number.isFinite(parsedHours) && parsedHours >= 0 ? parsedHours : null
  // BUG-005: CANCELLED is a finished source for a reopen too, so a cancelled
  // row that was completed first also drops its completion output here.
  const isReopening = isReopenTransition(currentMeta, nextMeta)
  const capturedCompletion = currentMeta.isCompleted && isReopening
    ? captureCompletionSnapshot(currentJob)
    : null
  const newEntry = {
    id: `DLOG-${Date.now()}`,
    date: dailyLogDate || format(new Date(), 'yyyy-MM-dd'),
    timestamp: nowIso,
    status: nextMeta.value,
    previousStatus: currentMeta.value,
    previousTechs,
    ...(capturedCompletion ? { previousCompletion: capturedCompletion } : {}),
    details: dailyLogDetails.trim(),
    hours,
    techs: effectiveTechs,
    recorded_by: user?.username || user?.full_name || 'ช่างประจำกะ',
  }
  const updatedLogs = [...existingLogs, newEntry]
  // A save on an already-COMPLETED row is a documentary append: never rewrite
  // its completion stamps or durations. The live read never restores the
  // UI-only EndDate and the modal defaults the log date to today, so recomputing
  // here would replace the real duration with start→today.
  const shouldStampCompletion = isFreshCompletion(currentMeta, nextMeta)
  let completionPatch = {}
  if (shouldStampCompletion) {
    const now = new Date()
    const endDate = dailyLogDate || format(now, 'yyyy-MM-dd')
    const endTime = toTimeInputValue(currentJob.EndTime) ||
      toTimeInputValue(currentJob.EndTimestamp) ||
      format(now, 'HH:mm:ss')
    const effectiveEndIso = currentJob.EndTimestamp || currentJob.DateEnd || combineDateTimeInput(endDate, endTime) || nowIso
    const existingInterruptions = getJobInterruptions(currentJob)
    const closedInterruptions = closeActiveInterruptionsAt(existingInterruptions, effectiveEndIso)
    const jobForDuration = closedInterruptions !== existingInterruptions
      ? { ...currentJob, Interruption_Logs: closedInterruptions }
      : currentJob
    const d = computeCompleteDuration(jobForDuration, endDate, endTime)
    completionPatch = {
      ...(closedInterruptions.length > 0 ? { Interruption_Logs: closedInterruptions } : {}),
      EndDate: endDate,
      EndTime: endTime,
      EndTimestamp: effectiveEndIso,
      DateEnd: effectiveEndIso,
      CompletedBy: currentJob.CompletedBy || user?.username || user?.full_name || 'ผู้บันทึกรายวัน',
      // Same full duration set as the complete/edit modals.
      ...(d ? buildCompletionDurationFields(d) : {}),
    }
  }
  const logsJson = JSON.stringify(updatedLogs)
  const syncedComment = syncCommentDailyLogs(currentJob.Comment, updatedLogs)
  const techStr = effectiveTechs.join(', ')
  const statusHistoryIso = completionPatch.EndTimestamp || nowIso
  const nextHistory = appendStatusHistoryEntry(parseStatusHistory(currentJob), nextMeta.value, {
    nowIso: statusHistoryIso,
    techNames: effectiveTechs,
  })

  return {
    currentMeta,
    nextMeta,
    willStampCompletion: shouldStampCompletion,
    payload: {
      ...currentJob,
      ...(isReopening ? REOPEN_CLEAR_FIELDS : {}),
      ...completionPatch,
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
  canEdit = true,
  repairRequests = [], repairsLoaded = null, repairRequestApi = null, onRepairChanged = null,
  workOrderApi = null,
}) {
  if (!canEdit || dailyLogSubmitting || !dailyLogJob) return
  if (!dailyLogDetails.trim()) {
    toast.warning('กรุณาระบุรายละเอียดงานประจำวัน / สิ่งที่ทำได้ในวันนี้')
    return
  }
  const snapshotJob = resolveDailyLogJob(allJobs, dailyLogJob)
  setDailyLogSubmitting(true)
  try {
    // Build and save from the live row so a log appended from another device
    // while this modal was open is merged, not overwritten by the snapshot.
    // liveVersion stays undefined unless a live row was actually read, so a
    // failed read keeps the old absolute-save path.
    let liveJob = snapshotJob
    let liveVersion = undefined
    if (workOrderApi) {
      const liveRead = await readLiveSourceJobResult({ job: snapshotJob, workOrderApi })
      // The row was deleted by another device: saving the snapshot would
      // recreate it. Abort with the deleted-row message and close instead.
      if (liveRead.missing) {
        toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
        setDailyLogModalOpen(false)
        setDailyLogJob(null)
        return
      }
      liveJob = liveRead.job
      liveVersion = liveRead.liveVersion
    }
    // CANCELLED is written only by the cancel dialog (reason + audit log). The
    // status select no longer offers it; this blocks a genuine edit to CANCELLED
    // from a stale or scripted payload. A seeded draft that still says CANCELLED
    // from a previously cancelled row is not an edit — the live status wins.
    const requestedMeta = getWorkOrderStatusMeta(dailyLogStatus)
    const draftMeta = getWorkOrderStatusMeta(dailyLogJob?.Status)
    const isCancelEdit = Boolean(dailyLogStatus) && requestedMeta.value !== draftMeta.value && requestedMeta.isCancelled
    if (isCancelEdit && !getWorkOrderStatusMeta(liveJob.Status).isCancelled) {
      toast.warning('ต้องยกเลิกผ่านปุ่มยกเลิกเพื่อระบุเหตุผล', 'การบันทึกประจำวันไม่สามารถเปลี่ยนสถานะเป็น "ยกเลิก" ได้')
      return
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const { payload, currentMeta, nextMeta, willStampCompletion } = buildDailyLogSavePayload({
        currentJob: liveJob, dailyLogJob, dailyLogDetails, dailyLogDate, dailyLogStatus, dailyLogHours, dailyLogTechs, user,
      })
      // BUG-048: a cancelled row must be reopened to an active status before it
      // can be completed (a stale or scripted status payload is blocked here).
      if (nextMeta.value === 'COMPLETED' && currentMeta.isCancelled) {
        toast.warning('ไม่สามารถจบงานได้', 'ต้อง reopen เป็นสถานะ active ก่อนจึงจะจบงานได้.')
        return
      }
      // Only a save that actually (re)stamps completion needs the completion
      // right; a documentary log append on a finished row does not.
      if (willStampCompletion && !canUserCompleteJob(liveJob, user)) {
        toast.warning?.('ไม่มีสิทธิ์ปิดงาน', getCompletionPermissionNotice(liveJob, user))
        return
      }
      if (willStampCompletion) {
        const startValue = resolveWorkOrderStartValue(liveJob)
        const endValue = payload.EndTimestamp || payload.DateEnd
        if (shouldRejectEndBeforeStart(startValue, endValue)) {
          toast.error('เวลาจบงานไม่ถูกต้อง', 'เวลาจบงานต้องไม่ก่อนเวลาเริ่มงานเกิน 1 นาที กรุณาตรวจสอบอีกครั้ง')
          return
        }
      }

      try {
        await saveJob(payload, { expectedUpdatedAt: liveVersion })
      } catch (err) {
        if (err?.code !== 'RECORD_CONFLICT') throw err
        if (attempt > 0) {
          toast.warning('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
          return
        }
        // Another device won the race: re-read and merge once more.
        const retryRead = await readLiveSourceJobResult({ job: snapshotJob, workOrderApi })
        if (retryRead.missing) {
          // The row was deleted while retrying: nothing left to save.
          toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
          setDailyLogModalOpen(false)
          setDailyLogJob(null)
          return
        }
        liveJob = retryRead.job
        liveVersion = retryRead.liveVersion
        if (!liveVersion) {
          // The re-read failed (or the row carries no version): retrying would
          // fall back to the snapshot absolute save and silently erase the
          // concurrent winner. Stop instead of clobbering.
          toast.warning('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
          return
        }
        continue
      }

      toast.success(
        'บันทึกความคืบหน้ารายวันสำเร็จ',
        `${liveJob.Job_ID || liveJob['Job ID'] || liveJob.WO_ID} • สถานะ: ${nextMeta.label}`
      )

      // Auto-sync daily log PM work order to Monthly PM Schedule
      if (String(payload.JobType || liveJob?.JobType || '').toUpperCase() === 'PM') {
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
      break
    }
  } catch (err) {
    toast.error('บันทึกความคืบหน้าไม่สำเร็จ', err.message)
  } finally {
    setDailyLogSubmitting(false)
  }
}

// Was `const handleConfirmCancelJob = async () => {...}`.
export async function confirmCancelJob({
  dailyLogJob, cancelJobReason, allJobs, user,
  cancellingJobSubmitting = false, canEdit = true,
  saveJob, setCancellingJobSubmitting, setCancelJobModalOpen, setDailyLogModalOpen, setDailyLogJob,
  toast, cylinders = [],
  repairRequests = [], repairsLoaded = null, repairRequestApi = null, onRepairChanged = null,
  workOrderApi = null,
}) {
  if (!dailyLogJob || !canEdit || cancellingJobSubmitting) return
  const cancelLockKey = String(dailyLogJob.id || dailyLogJob.Job_ID || dailyLogJob.WO_ID || 'unknown')
  if (inFlightJobCancels.has(cancelLockKey)) return
  const reason = cancelJobReason.trim()
  if (!reason) {
    toast.warning('กรุณาระบุเหตุผล', 'กรุณาระบุเหตุผลในการยกเลิกใบสั่งงาน')
    return
  }

  inFlightJobCancels.add(cancelLockKey)
  setCancellingJobSubmitting(true)
  try {
    // Cancel against the live row so an edit made while this modal was open is
    // kept, and guard the write with the live version. liveVersion stays
    // undefined unless a live row was actually read, so a failed read keeps the
    // old absolute-save path.
    const snapshotJob = resolveDailyLogJob(allJobs, dailyLogJob)
    let currentJob = snapshotJob
    let liveVersion = undefined
    if (workOrderApi) {
      const liveRead = await readLiveSourceJobResult({ job: snapshotJob, workOrderApi })
      // The row was deleted by another device: cancelling the snapshot would
      // recreate it. Abort with the deleted-row message and close.
      if (liveRead.missing) {
        toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
        setCancelJobModalOpen(false)
        setDailyLogModalOpen(false)
        setDailyLogJob(null)
        return
      }
      currentJob = liveRead.job
      liveVersion = liveRead.liveVersion
    }

    // BUG-055: a second/stale cancel dialog must not append another cancel log
    // or overwrite the existing cancellation reason.
    if (getWorkOrderStatusMeta(currentJob.Status || currentJob.status).isCancelled) {
      toast.info('ใบสั่งงานนี้ถูกยกเลิกแล้ว', 'รายการนี้ถูกยกเลิกไปแล้ว ไม่สามารถยกเลิกซ้ำได้')
      setCancelJobModalOpen(false)
      setDailyLogModalOpen(false)
      setDailyLogJob(null)
      return
    }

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

    try {
      await saveJob(payload, { expectedUpdatedAt: liveVersion })
    } catch (err) {
      if (err?.code !== 'RECORD_CONFLICT') throw err
      // Someone else edited the row first. Cancelling rewrites the whole record
      // and reverse-syncs repair/PM side effects, so a blind retry could clobber
      // the winner; abort and let the user re-run on the fresh row. The outer
      // catch surfaces the Thai conflict message.
      throw createWorkOrderConflictError()
    }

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
    toast.error('ยกเลิกใบสั่งงานไม่สำเร็จ', err?.message || String(err || ''))
  } finally {
    inFlightJobCancels.delete(cancelLockKey)
    setCancellingJobSubmitting(false)
  }
}

function reconcileStatusAfterLogDelete({ currentJob, existingLogs, updatedLogs, deletedEntry, allowRevertToCompleted = false }) {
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
  // A COMPLETED row must carry an end time and duration. Legacy logs have no
  // completion snapshot, so keeping the job active is safer than reviving a
  // COMPLETED row with empty completion fields.
  if (revertedMeta.isCompleted && !allowRevertToCompleted) return {}
  return revertedMeta.value !== currentStatusVal ? { Status: revertedMeta.value } : {}
}

// Assembles the delete-daily-log payload from the (live) job. Extracted so the
// conflict retry loop can rebuild it against a freshly re-read row. Returns the
// payload plus the status patch so the caller keeps its reverse-sync behavior.
function buildDailyLogDeletePayload(currentJob, { logId, user, allowRevertToCompleted = false }) {
  const existingLogs = getJobDailyLogs(currentJob)
  const matchesEntry = (l, idx) => {
    if (!l) return false
    if (String(logId).startsWith('idx:')) {
      return `idx:${idx}` === String(logId)
    }
    return (l.id && l.id === logId) || (l.timestamp && l.timestamp === logId)
  }
  const deletedEntry = existingLogs.find((l, idx) => matchesEntry(l, idx)) || null
  const updatedLogs = existingLogs.filter((l, idx) => !matchesEntry(l, idx))
  const logsJson = JSON.stringify(updatedLogs)
  const syncedComment = syncCommentDailyLogs(currentJob.Comment, updatedLogs)
  const latestBefore = getLatestDailyLog({ ...currentJob, DailyLogs: existingLogs, daily_logs: existingLogs })
  const isLatestEntry = !latestBefore || (latestBefore.id && latestBefore.id === deletedEntry?.id) || latestBefore === deletedEntry
  // The log recorded the technician list it produced. If the live row no longer
  // carries that list, another writer changed it after the log; restoring the
  // log's `previousTechs` would silently drop the newer assignment. Legacy logs
  // without `techs` keep the old restore behavior.
  const currentTechs = parseAssignedTechList(currentJob.Technicians || currentJob.Tech || '')
  const logTechsStillCurrent = !Array.isArray(deletedEntry?.techs) ||
    haveSameTechnicians(currentTechs, deletedEntry.techs)
  const restoredTechs = isLatestEntry && logTechsStillCurrent && Array.isArray(deletedEntry?.previousTechs)
    ? deletedEntry.previousTechs
    : null
  const restoredCompletion = isLatestEntry &&
    logTechsStillCurrent &&
    deletedEntry?.previousCompletion &&
    (deletedEntry.previousCompletion.EndTimestamp || deletedEntry.previousCompletion.EndDate)
    ? deletedEntry.previousCompletion
    : null
  const effectiveNextTechs = restoredTechs !== null ? restoredTechs : parseAssignedTechList(currentJob.Technicians || currentJob.Tech || '')
  // When the live technicians drifted away from what the log produced, the
  // status revert belongs to the same stale snapshot: skip it too, or the row
  // can end up WAITING_TECH while a technician is still assigned (the A1
  // double-booking state).
  const statusPatch = logTechsStillCurrent
    ? reconcileStatusAfterLogDelete({
        currentJob,
        existingLogs,
        updatedLogs,
        deletedEntry,
        allowRevertToCompleted: allowRevertToCompleted || Boolean(restoredCompletion),
      })
    : {}
  const baseStatusAfterDelete = statusPatch.Status || getWorkOrderStatusMeta(currentJob.Status || currentJob.status).value
  const effectiveNextStatus = restoredTechs !== null
    ? resolveAutoWaitingStatus({
        currentStatus: baseStatusAfterDelete,
        technicians: effectiveNextTechs,
        wasExplicitWaiting: baseStatusAfterDelete === 'WAITING_TECH' && effectiveNextTechs.length === 0,
      })
    : baseStatusAfterDelete
  const finalStatusPatch = effectiveNextStatus !== getWorkOrderStatusMeta(currentJob.Status || currentJob.status).value
    ? { Status: effectiveNextStatus }
    : statusPatch
  const wasCompleted = getWorkOrderStatusMeta(currentJob.Status || currentJob.status).value === 'COMPLETED'
  const revertedFromCompleted = wasCompleted && finalStatusPatch.Status && finalStatusPatch.Status !== 'COMPLETED'
  const nowIso = new Date().toISOString()
  const nextHistory = finalStatusPatch.Status
    ? appendStatusHistoryEntry(parseStatusHistory(currentJob), finalStatusPatch.Status, {
        nowIso,
        techNames: effectiveNextTechs,
      })
    : parseStatusHistory(currentJob)

  const payload = {
    ...currentJob,
    ...finalStatusPatch,
    ...(restoredCompletion && finalStatusPatch.Status === 'COMPLETED' ? restoredCompletion : {}),
    ...(restoredTechs !== null ? { Technicians: effectiveNextTechs.join(', '), Tech: effectiveNextTechs.join(', ') } : {}),
    ...(finalStatusPatch.Status ? { StatusHistory: nextHistory } : {}),
    ...(revertedFromCompleted ? REOPEN_CLEAR_FIELDS : {}),
    ...(syncedComment !== currentJob.Comment ? { Comment: syncedComment } : {}),
    DailyLogs: logsJson,
    daily_logs: logsJson,
    UpdatedBy: user?.username || user?.full_name || 'ผู้แก้ไข',
    updated_at: nowIso,
  }
  return { payload, finalStatusPatch, deletedEntry }
}

// Was `const handleDeleteDailyLog = async (logId) => {...}`.
export async function deleteDailyLog({
  dailyLogJob, canDelete, allJobs, logId,
  saveJob, setDailyLogJob, setDailyLogModalOpen, toast, user, cylinders = [],
  repairRequests = [], repairsLoaded = null, repairRequestApi = null, onRepairChanged = null,
  workOrderApi = null,
}) {
  if (!dailyLogJob || !canDelete) return
  if (logId === undefined || logId === null || logId === '') return
  const snapshotJob = resolveDailyLogJob(allJobs, dailyLogJob)
  const lockKey = String(snapshotJob.id || snapshotJob.Job_ID || snapshotJob.WO_ID || 'job')
  if (inFlightDailyLogDeletes.has(lockKey)) return
  inFlightDailyLogDeletes.add(lockKey)
  try {
    // Delete against the live row so a log appended by another device while
    // this list was stale is kept, and only the requested entry is removed.
    // liveVersion stays undefined unless a live row was actually read, so a
    // failed read keeps the old absolute-save path.
    let liveJob = snapshotJob
    let liveVersion = undefined
    if (workOrderApi) {
      const liveRead = await readLiveSourceJobResult({ job: snapshotJob, workOrderApi })
      // The row was deleted by another device: there is nothing to update and
      // a snapshot save would recreate it. Abort and close the stale modal.
      if (liveRead.missing) {
        toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
        setDailyLogModalOpen?.(false)
        setDailyLogJob(null)
        return
      }
      liveJob = liveRead.job
      liveVersion = liveRead.liveVersion
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const { payload, finalStatusPatch, deletedEntry } = buildDailyLogDeletePayload(liveJob, { logId, user })
      if (!deletedEntry) {
        toast.info('ไม่พบรายการบันทึกประจำวัน', 'รายการนี้อาจถูกลบไปแล้ว')
        return
      }
      try {
        await saveJob(payload, { expectedUpdatedAt: liveVersion })
      } catch (err) {
        if (err?.code !== 'RECORD_CONFLICT') throw err
        if (attempt > 0) {
          toast.warning('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
          return
        }
        // Another device won the race: re-read and merge once more.
        const retryRead = await readLiveSourceJobResult({ job: snapshotJob, workOrderApi })
        if (retryRead.missing) {
          // The row was deleted while retrying: nothing left to update.
          toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
          setDailyLogModalOpen?.(false)
          setDailyLogJob(null)
          return
        }
        liveJob = retryRead.job
        liveVersion = retryRead.liveVersion
        if (!liveVersion) {
          // The re-read failed (or the row carries no version): retrying would
          // fall back to the snapshot absolute save and silently erase the
          // concurrent winner. Stop instead of clobbering.
          toast.warning('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
          return
        }
        continue
      }
      setDailyLogJob(payload)
      if (String(payload.JobType || liveJob?.JobType || '').toUpperCase() === 'PM') {
        syncPMWorkOrderToMonthlySchedule(payload, cylinders).catch((e) => {
          console.warn('[WorkOrders] Failed to sync deleted daily log to monthly schedule:', e)
        })
      }
      if (finalStatusPatch.Status) {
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
      break
    }
  } catch (err) {
    toast.error('ลบรายการไม่สำเร็จ', err.message)
  } finally {
    inFlightDailyLogDeletes.delete(lockKey)
  }
}
