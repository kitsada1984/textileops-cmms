import { format } from 'date-fns'
import { getJobDailyLogs, getLatestDailyLog, getWorkOrderStatusMeta, haveSameTechnicians, parseAssignedTechList, resolveAutoWaitingStatus, syncCommentDailyLogs } from './workOrderNormalize.js'
import { canUserCompleteJob, getCompletionPermissionNotice } from './workOrderPermissions.js'
import { computeCompleteDuration, getJobInterruptions, closeActiveInterruptionsAt, resolveWorkOrderStartValue, isReopenTransition, REOPEN_CLEAR_FIELDS } from './workOrderInterruptions.js'
import { shouldRejectEndBeforeStart } from '../../utils/safeDate.js'
import { combineDateTimeInput, buildCompletionDurationFields, toDateInputValue, toTimeInputValue, mergeLiveTechnicianList } from './workOrderEdit.js'
import { syncPMWorkOrderToMonthlySchedule } from '../../components/pm/PMMonthlyScheduleView'
import { syncWorkOrderToRepairRequest, appendStatusHistoryEntry, parseStatusHistory, createClientEntryId } from '../../modules/repair'
import { readLiveSourceJobResult, createWorkOrderConflictError, handleDeletedWorkOrderWriteError } from './workOrderLiveSource.js'
import { buildCancelJobPayload } from './WorkOrders.jsx'
import { buildTechnicianAvailabilityMap, resolveTechnicianAvailabilityWarning } from './workOrderTechAvailability.js'
import { resolveLinkedRepairRequestId } from './workOrderSubmitHandlers.js'
import {
  claimWorkOrderTechLocks,
  finalizePostSaveTechLocks,
  mergeLockHolderWithRecord,
  releaseWorkOrderTechLocks,
  resolveWorkOrderLockHolder,
} from './workOrderTechLock.js'

const inFlightDailyLogSaves = new Set()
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
function resolveCompletionEndInstant(snapshot = {}) {
  const endTimestamp = String(snapshot.EndTimestamp || '').trim()
  if (endTimestamp) return endTimestamp
  const dateEnd = String(snapshot.DateEnd || '').trim()
  if (dateEnd) {
    if (dateEnd.includes('T')) return dateEnd
    return combineDateTimeInput(dateEnd, snapshot.EndTime) || dateEnd
  }
  if (typeof snapshot.EndTime === 'string' && snapshot.EndTime.includes('T')) return snapshot.EndTime
  const combined = combineDateTimeInput(snapshot.EndDate, snapshot.EndTime)
  if (combined) return combined
  return String(snapshot.EndDate || '').trim()
}

// BUG-074: decoded D1 rows only carry DateEnd/EndTime (EndTimestamp/EndDate are
// UI-only). Normalize any completion evidence into the canonical end fields so
// both capture and restore agree on what a real completion looks like.
function normalizeCompletionSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return null
  const hasEvidence = Boolean(
    String(snapshot.EndTimestamp || '').trim() ||
    String(snapshot.EndDate || '').trim() ||
    String(snapshot.DateEnd || '').trim() ||
    String(snapshot.EndTime || '').trim()
  )
  if (!hasEvidence) return null
  const normalized = { ...snapshot }
  const endInstant = resolveCompletionEndInstant(snapshot)
  if (endInstant) {
    normalized.EndTimestamp = endInstant
    if (!normalized.DateEnd) normalized.DateEnd = endInstant
  }
  if (!normalized.EndDate) {
    const dateSource = normalized.DateEnd || normalized.EndTimestamp ||
      (String(normalized.EndTime || '').includes('T') ? normalized.EndTime : '')
    const derivedDate = toDateInputValue(dateSource)
    if (derivedDate) normalized.EndDate = derivedDate
  }
  if (!normalized.EndTime && (normalized.EndTimestamp || normalized.DateEnd)) {
    const derivedTime = toTimeInputValue(normalized.EndTimestamp || normalized.DateEnd)
    if (derivedTime) normalized.EndTime = derivedTime
  }
  return normalized
}

function captureCompletionSnapshot(job = {}) {
  if (!job) return null
  const snapshot = {}
  for (const key of Object.keys(REOPEN_CLEAR_FIELDS)) {
    if (job[key] !== undefined) snapshot[key] = job[key]
  }
  return normalizeCompletionSnapshot(snapshot)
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
    id: createClientEntryId('DLOG'),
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
  repairRequests = [], repairsLoaded = null, repairsError = null, technicians = [],
  repairRequestApi = null, onRepairChanged = null,
  workOrderApi = null,
}) {
  if (!canEdit || dailyLogSubmitting || !dailyLogJob) return
  if (!dailyLogDetails.trim()) {
    toast.warning('กรุณาระบุรายละเอียดงานประจำวัน / สิ่งที่ทำได้ในวันนี้')
    return
  }
  const snapshotJob = resolveDailyLogJob(allJobs, dailyLogJob)
  const lockKey = String(snapshotJob?.id || snapshotJob?._id || snapshotJob?.Job_ID || snapshotJob?.WO_ID || '')
  if (lockKey && inFlightDailyLogSaves.has(lockKey)) return
  if (lockKey) inFlightDailyLogSaves.add(lockKey)
  let liveJob = snapshotJob
  // BUG-081 v2: server-side technician lease for the effective final status.
  let techLockHolder = null
  let techLockTechs = []
  let techLockLeaseId = null
  setDailyLogSubmitting(true)
  try {
    // Build and save from the live row so a log appended from another device
    // while this modal was open is merged, not overwritten by the snapshot.
    // liveVersion stays undefined unless a live row was actually read, so a
    // failed read keeps the old absolute-save path.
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
      // BUG-072: guard effective/newly assigned technicians with the same fresh
      // availability map used by edits (excluding this WO and its linked RR).
      const effectiveTechs = parseAssignedTechList(payload.Technicians || payload.Tech || '')
      const liveTechs = parseAssignedTechList(liveJob.Technicians || liveJob.Tech || '')
      const addedTechs = effectiveTechs.filter((name) => !liveTechs.includes(name))
      const guardTechs = nextMeta.value === 'IN_PROGRESS' && effectiveTechs.length > 0
        ? effectiveTechs
        : addedTechs
      if (guardTechs.length > 0) {
        const liveJobId = liveJob?.id || liveJob?.WO_ID || liveJob?.wo_id || liveJob?.Job_ID || liveJob?.['Job ID'] || null
        const availability = buildTechnicianAvailabilityMap({
          technicians,
          allJobs,
          repairRequests,
          currentJobId: liveJobId,
          currentRepairId: resolveLinkedRepairRequestId(liveJob, repairRequests),
        })
        const availabilityWarning = resolveTechnicianAvailabilityWarning({
          techNames: guardTechs,
          availability,
          repairsLoaded,
          repairsError,
        })
        if (availabilityWarning) {
          toast.warning(availabilityWarning.title, availabilityWarning.message)
          return
        }
      }

      // BUG-081 v2: claim before the save when the effective status is active;
      // a save that leaves IN_PROGRESS releases committed locks after success.
      techLockHolder = resolveWorkOrderLockHolder(liveJob, 'WORK_ORDER')
      techLockTechs = nextMeta.value === 'IN_PROGRESS' ? effectiveTechs : []
      if (techLockTechs.length > 0) {
        const claim = await claimWorkOrderTechLocks({ holder: techLockHolder, techs: techLockTechs, toast })
        if (!claim.ok) return
        techLockLeaseId = claim.leaseId
      }

      let savedLogJob
      try {
        savedLogJob = await saveJob(payload, { expectedUpdatedAt: liveVersion })
      } catch (err) {
        if (techLockLeaseId) {
          await releaseWorkOrderTechLocks({
            holder: techLockHolder,
            techs: techLockTechs,
            leaseId: techLockLeaseId,
          })
          techLockLeaseId = null
        }
        if (err?.code !== 'RECORD_CONFLICT') throw err
        if (attempt > 0) {
          const handledDeleted = await handleDeletedWorkOrderWriteError({
            err,
            job: liveJob,
            workOrderApi,
            toast,
            onDeleted: () => {
              setDailyLogModalOpen(false)
              setDailyLogJob(null)
            },
          })
          if (handledDeleted) return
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

      if (techLockLeaseId) {
        const leaseId = techLockLeaseId
        techLockLeaseId = null
        const lockResult = await finalizePostSaveTechLocks({
          holder: techLockHolder,
          techs: techLockTechs,
          leaseId,
          saveJob,
          previousRow: liveJob,
          savedRow: savedLogJob,
          toast,
          rowLabel: liveJob.Job_ID || liveJob['Job ID'] || liveJob.WO_ID || liveJob.id,
        })
        // Never report success/sync/close when the lease could not be confirmed.
        if (!lockResult.ok) return
      } else if (techLockTechs.length === 0) {
        await releaseWorkOrderTechLocks({ holder: techLockHolder })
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
    if (techLockLeaseId) {
      await releaseWorkOrderTechLocks({
        holder: techLockHolder,
        techs: techLockTechs,
        leaseId: techLockLeaseId,
      })
      techLockLeaseId = null
    }
    const handledDeleted = await handleDeletedWorkOrderWriteError({
      err,
      job: liveJob || snapshotJob,
      workOrderApi,
      toast,
      onDeleted: () => {
        setDailyLogModalOpen(false)
        setDailyLogJob(null)
      },
    })
    if (!handledDeleted) {
      toast.error('บันทึกความคืบหน้าไม่สำเร็จ', err?.message || String(err || ''))
    }
  } finally {
    if (lockKey) inFlightDailyLogSaves.delete(lockKey)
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
  const snapshotJob = resolveDailyLogJob(allJobs, dailyLogJob)
  let currentJob = snapshotJob
  setCancellingJobSubmitting(true)
  try {
    // Cancel against the live row so an edit made while this modal was open is
    // kept, and guard the write with the live version. liveVersion stays
    // undefined unless a live row was actually read, so a failed read keeps the
    // old absolute-save path.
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

    // BUG-081 v2: CANCELLED is terminal — release the WO holder's committed
    // locks (id/WO_ID/Job_ID aliases) and its linked repair holder after save.
    let cancelledLockHolder = null
    for (const record of [currentJob, payload, snapshotJob, dailyLogJob]) {
      if (!record) continue
      const nextHolder = resolveWorkOrderLockHolder(record, 'WORK_ORDER')
      if (!nextHolder?.holderId) continue
      cancelledLockHolder = cancelledLockHolder
        ? mergeLockHolderWithRecord(cancelledLockHolder, record, 'WORK_ORDER')
        : nextHolder
    }
    if (cancelledLockHolder?.holderId) {
      await releaseWorkOrderTechLocks({ holder: cancelledLockHolder })
    }
    const linkedRepairId = resolveLinkedRepairRequestId(currentJob, repairRequests)
    if (linkedRepairId) {
      const linkedKey = String(linkedRepairId).trim().toUpperCase()
      const linkedRepairRow = (Array.isArray(repairRequests) ? repairRequests : []).find(
        (r) =>
          r &&
          (String(r.id ?? '').trim().toUpperCase() === linkedKey ||
            String(r._id ?? '').trim().toUpperCase() === linkedKey ||
            String(r.request_no ?? '').trim().toUpperCase() === linkedKey)
      )
      const repairHolder = linkedRepairRow
        ? resolveWorkOrderLockHolder(linkedRepairRow, 'REPAIR')
        : resolveWorkOrderLockHolder(String(linkedRepairId), 'REPAIR')
      await releaseWorkOrderTechLocks({ holder: repairHolder })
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
    const handledDeleted = await handleDeletedWorkOrderWriteError({
      err,
      job: currentJob || dailyLogJob,
      workOrderApi,
      toast,
      onDeleted: () => {
        setCancelJobModalOpen(false)
        setDailyLogModalOpen(false)
        setDailyLogJob(null)
      },
    })
    if (!handledDeleted) {
      toast.error('ยกเลิกใบสั่งงานไม่สำเร็จ', err?.message || String(err || ''))
    }
  } finally {
    inFlightJobCancels.delete(cancelLockKey)
    setCancellingJobSubmitting(false)
  }
}

function reconcileStatusAfterLogDelete({ currentJob, existingLogs, updatedLogs, deletedEntry, allowRevertToCompleted = false }) {
  if (!deletedEntry || !deletedEntry.status) return {}
  const latestBefore = getLatestDailyLog({ DailyLogs: existingLogs, daily_logs: existingLogs })
  const isLatestEntry = !latestBefore || (latestBefore.id && latestBefore.id === deletedEntry.id) || latestBefore === deletedEntry
  if (!isLatestEntry) return {}

  const currentStatusVal = getWorkOrderStatusMeta(currentJob.Status || currentJob.status).value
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
  const latestBefore = getLatestDailyLog({ DailyLogs: existingLogs, daily_logs: existingLogs })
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
  const restoredCompletion = isLatestEntry && logTechsStillCurrent
    ? normalizeCompletionSnapshot(deletedEntry?.previousCompletion)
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
    : {}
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
  setDailyLogStatus = null, setDailyLogTechs = null, setDailyLogSubmitting = null,
  repairRequests = [], repairsLoaded = null, repairsError = null, technicians = [],
  repairRequestApi = null, onRepairChanged = null,
  workOrderApi = null,
}) {
  if (!dailyLogJob || !canDelete) return
  if (logId === undefined || logId === null || logId === '') return
  const snapshotJob = resolveDailyLogJob(allJobs, dailyLogJob)
  let liveJob = snapshotJob
  const lockKey = String(snapshotJob.id || snapshotJob.Job_ID || snapshotJob.WO_ID || 'job')
  if (inFlightDailyLogDeletes.has(lockKey)) return
  inFlightDailyLogDeletes.add(lockKey)
  setDailyLogSubmitting?.(true)
  // BUG-081 v2: server-side technician lease for the effective final status.
  let techLockHolder = null
  let techLockTechs = []
  let techLockLeaseId = null
  try {
    // Delete against the live row so a log appended by another device while
    // this list was stale is kept, and only the requested entry is removed.
    // liveVersion stays undefined unless a live row was actually read, so a
    // failed read keeps the old absolute-save path.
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
      const finalStatus = getWorkOrderStatusMeta(payload.Status || liveJob.Status).value
      const finalTechs = parseAssignedTechList(payload.Technicians || payload.Tech || '')
      techLockHolder = resolveWorkOrderLockHolder(liveJob, 'WORK_ORDER')
      techLockTechs = finalStatus === 'IN_PROGRESS' ? finalTechs : []
      if (techLockTechs.length > 0) {
        // BUG-081 v2 / BUG-072: deleting a log can restore IN_PROGRESS with
        // technicians, so guard them and claim the server lease before saving.
        const liveJobId = liveJob?.id || liveJob?.WO_ID || liveJob?.wo_id || liveJob?.Job_ID || liveJob?.['Job ID'] || null
        const availability = buildTechnicianAvailabilityMap({
          technicians,
          allJobs,
          repairRequests,
          currentJobId: liveJobId,
          currentRepairId: resolveLinkedRepairRequestId(liveJob, repairRequests),
        })
        const availabilityWarning = resolveTechnicianAvailabilityWarning({
          techNames: techLockTechs,
          availability,
          repairsLoaded,
          repairsError,
        })
        if (availabilityWarning) {
          toast.warning(availabilityWarning.title, availabilityWarning.message)
          return
        }
        const claim = await claimWorkOrderTechLocks({ holder: techLockHolder, techs: techLockTechs, toast })
        if (!claim.ok) return
        techLockLeaseId = claim.leaseId
      }
      let savedDeleteJob
      try {
        savedDeleteJob = await saveJob(payload, { expectedUpdatedAt: liveVersion })
      } catch (err) {
        if (techLockLeaseId) {
          await releaseWorkOrderTechLocks({
            holder: techLockHolder,
            techs: techLockTechs,
            leaseId: techLockLeaseId,
          })
          techLockLeaseId = null
        }
        if (err?.code !== 'RECORD_CONFLICT') throw err
        if (attempt > 0) {
          const handledDeleted = await handleDeletedWorkOrderWriteError({
            err,
            job: liveJob,
            workOrderApi,
            toast,
            onDeleted: () => {
              setDailyLogModalOpen?.(false)
              setDailyLogJob(null)
            },
          })
          if (handledDeleted) return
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
      if (techLockLeaseId) {
        const leaseId = techLockLeaseId
        techLockLeaseId = null
        const lockResult = await finalizePostSaveTechLocks({
          holder: techLockHolder,
          techs: techLockTechs,
          leaseId,
          saveJob,
          previousRow: liveJob,
          savedRow: savedDeleteJob,
          toast,
          rowLabel: liveJob.Job_ID || liveJob['Job ID'] || liveJob.WO_ID || liveJob.id,
        })
        // Never report success/sync/update the modal when the lease could not be confirmed.
        if (!lockResult.ok) return
      } else if (techLockTechs.length === 0) {
        await releaseWorkOrderTechLocks({ holder: techLockHolder })
      }
      setDailyLogJob(payload)
      // BUG-073: the open modal must follow the restored row so the next save
      // does not re-apply the pre-delete status/technician snapshot.
      if (typeof setDailyLogStatus === 'function') {
        setDailyLogStatus(getWorkOrderStatusMeta(payload.Status || payload.status).value)
      }
      if (typeof setDailyLogTechs === 'function') {
        setDailyLogTechs(parseAssignedTechList(payload.Technicians || payload.Tech || ''))
      }
      if (String(payload.JobType || liveJob?.JobType || '').toUpperCase() === 'PM') {
        syncPMWorkOrderToMonthlySchedule(payload, cylinders).catch((e) => {
          console.warn('[WorkOrders] Failed to sync deleted daily log to monthly schedule:', e)
        })
      }
      const techChanged =
        parseAssignedTechList(liveJob.Technicians || liveJob.Tech || '').join(', ') !==
        finalTechs.join(', ')
      if (finalStatusPatch.Status || techChanged) {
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
    if (techLockLeaseId) {
      await releaseWorkOrderTechLocks({
        holder: techLockHolder,
        techs: techLockTechs,
        leaseId: techLockLeaseId,
      })
    }
    const handledDeleted = await handleDeletedWorkOrderWriteError({
      err,
      job: liveJob || snapshotJob,
      workOrderApi,
      toast,
      onDeleted: () => {
        setDailyLogModalOpen?.(false)
        setDailyLogJob(null)
      },
    })
    if (!handledDeleted) {
      toast.error('ลบรายการไม่สำเร็จ', err?.message || String(err || ''))
    }
  } finally {
    inFlightDailyLogDeletes.delete(lockKey)
    setDailyLogSubmitting?.(false)
  }
}
