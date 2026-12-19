import { format } from 'date-fns'
import { syncPMWorkOrderToMonthlySchedule } from '../../components/pm/PMMonthlyScheduleView'
import {
  isWorkOrderLinkedToRepair,
  syncWorkOrderToRepairRequest,
  syncRepairWorkOrderRecord,
  updateRepairRequest,
  canonicalizeTimelineStatus,
  appendStatusHistoryEntry,
  parseStatusHistory,
  normalizeRepairRecord,
  encodeRepairProblemDescription,
  buildRepairProblemDescriptionMeta,
  isFinishedStatusValue,
} from '../../modules/repair'
import { triggerLocalTableChange } from '../../api/realtimeSync'
import { parseJobTechnicians } from './workOrderPendingMachines.js'
import { getWorkOrderStatusMeta, haveSameTechnicians, parseAssignedTechList, resolveAutoWaitingStatus } from './workOrderNormalize.js'
import { computeCompleteDuration, getJobInterruptions, closeActiveInterruptionsAt, resolveWorkOrderStartValue, isReopenTransition, REOPEN_CLEAR_FIELDS } from './workOrderInterruptions.js'
import { shouldRejectEndBeforeStart } from '../../utils/safeDate.js'
import { canUserCompleteJob, getCompletionPermissionNotice } from './workOrderPermissions.js'
import { readLiveSourceJobResult, createWorkOrderConflictError, isMissingWorkOrderRowError } from './workOrderLiveSource.js'
import { isMissingRowErrorStrict } from '../../utils/inventory'
import { buildTechnicianAvailabilityMap, resolveTechnicianAvailabilityWarning } from './workOrderTechAvailability.js'
import {
  claimWorkOrderTechLocks,
  finalizePostSaveTechLocks,
  reclaimSourceTechLocks,
  releaseWorkOrderTechLocks,
  resolveWorkOrderLockHolder,
} from './workOrderTechLock.js'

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

// The end instant an edited row means: the stored timestamp when present, else
// the date + time inputs (the same resolution the completion guard uses).
export function resolveEditEndValue(job) {
  if (!job) return null
  return job.EndTimestamp || job.DateEnd || combineDateTimeInput(job.EndDate, job.EndTime)
}

// Compares two stored instants at the resolution the edit modal can actually
// change: its date/time inputs are minute-granular, while a legacy row keeps
// seconds in its stored timestamp. Re-serializing an unchanged legacy instant
// from the form is therefore not a change. Unparseable/empty values fall back
// to an exact string comparison (same rule as the completion guard).
function sameInstant(a, b) {
  const ta = String(a || '').trim()
  const tb = String(b || '').trim()
  if (!ta && !tb) return true
  const ma = Date.parse(ta)
  const mb = Date.parse(tb)
  if (!Number.isFinite(ma) || !Number.isFinite(mb)) return ta === tb
  return Math.floor(ma / 60000) === Math.floor(mb / 60000)
}

// Recompute Duration with the exact complete-flow formula (no new logic).
// Returns null when dates are incomplete. Pure: reads editJob only.
export function recomputeDurationForEdit(editJob) {
  if (!editJob) return null
  const syncedJob = { ...editJob, ...syncEditedDateFields(editJob) }
  const endDate = toDateInputValue(syncedJob.EndDate)
  const endTime = toTimeInputValue(syncedJob.EndTime)
  if (!endDate || !endTime) return null
  return computeCompleteDuration(syncedJob, endDate, endTime)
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
      if (startIso) {
        patch.StartTimestamp = startIso
        patch.StartTime = startIso
      }
    }
  }
  const endDateVal = toDateInputValue(editJob.EndDate)
  if (endDateVal) {
    patch.EndDate = endDateVal
    const prevEndVal = toDateInputValue(editJob.EndTimestamp || editJob.DateEnd)
    const hasIsoEndTime = typeof editJob.EndTime === 'string' && editJob.EndTime.includes('T')
    if (editJob.EndTimestamp || hasIsoEndTime || (editJob.DateEnd && prevEndVal !== endDateVal) || (prevEndVal && prevEndVal !== endDateVal)) {
      // A legacy completion can store the end instant only in EndTimestamp /
      // DateEnd. Derive the time from that instant instead of stamping the
      // 17:00 default, which would move the stored completion.
      const endIso = combineDateTimeInput(
        endDateVal,
        toTimeInputValue(editJob.EndTime) || toTimeInputValue(editJob.EndTimestamp || editJob.DateEnd) || '17:00'
      )
      if (endIso) {
        patch.EndTimestamp = endIso
        patch.EndTime = endIso
        patch.DateEnd = endIso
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

// The duration/text fields written to a completed work order, extracted from a
// `computeCompleteDuration` result. Shared between the modal payload builder and
// the live-log recompute so both write the exact same shape.
export function buildCompletionDurationFields(d) {
  return {
    Duration: d.netHoursDecimal,
    WorkingHoursDecimal: d.netHoursDecimal,
    WorkingDurationText: d.daysText || (typeof d.daysCount === 'number' ? `${d.daysCount} วัน` : d.netDurationText),
    GrossDurationHours: d.grossHoursDecimal,
    GrossDurationText: d.grossDurationText,
    OffShiftDurationHours: d.offShiftHoursDecimal,
    OffShiftDurationText: d.offShiftDurationText,
    SundayDurationHours: d.sundayHoursDecimal,
    SundayDurationText: d.sundayDurationText,
    LostDurationHours: d.lostHoursDecimal,
    LostDurationText: d.lostDurationText,
  }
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

  const { _rawRepairCommentMeta, _originalComment, _prevStatus, statusTouched, _initialStartValue, _initialEndValue, ...cleanJob } = editJob
  const syncedDates = syncEditedDateFields(editJob)
  const syncedJob = { ...cleanJob, ...syncedDates }

  let autoCompPatch = {}
  if (isComp) {
    const now = new Date()
    const effectiveEndDate = toDateInputValue(syncedJob.EndDate) || format(now, 'yyyy-MM-dd')
    // BUG-004: a legacy completion can store its end instant only in
    // EndTimestamp / DateEnd. Derive the end time from that instant instead of
    // falling back to "now", so a comment-only save never moves the completion.
    const effectiveEndTime =
      toTimeInputValue(syncedJob.EndTime) ||
      toTimeInputValue(syncedJob.EndTimestamp || syncedJob.DateEnd) ||
      format(now, 'HH:mm')
    const effectiveEndIso = syncedJob.EndTimestamp || combineDateTimeInput(effectiveEndDate, effectiveEndTime) || now.toISOString()
    const existingInterruptions = getJobInterruptions(syncedJob)
    const closedInterruptions = closeActiveInterruptionsAt(existingInterruptions, effectiveEndIso)
    const jobForDuration = closedInterruptions !== existingInterruptions
      ? { ...syncedJob, Interruption_Logs: closedInterruptions }
      : syncedJob
    const prevMeta = getWorkOrderStatusMeta(editJob._prevStatus ?? ((editJob.EndTimestamp || editJob.EndDate) ? 'COMPLETED' : ''))
    const wasTransitioningToCompleted = Boolean(editJob._prevStatus) && !prevMeta.isCompleted
    // Compare the actual start/end instants (payload vs the modal snapshot)
    // instead of the patch keys `syncEditedDateFields` writes: re-serializing
    // the same instant is not an edit, and only a real change may recompute the
    // stored historical duration of a completed row.
    const snapshotStart = editJob._initialStartValue !== undefined
      ? editJob._initialStartValue
      : resolveWorkOrderStartValue(editJob)
    const payloadStart = resolveWorkOrderStartValue(syncedJob)
    const snapshotEnd = editJob._initialEndValue !== undefined
      ? editJob._initialEndValue
      : resolveEditEndValue(editJob)
    const payloadEnd = resolveEditEndValue(syncedJob)
    const datesChanged =
      !sameInstant(snapshotStart, payloadStart) ||
      !sameInstant(snapshotEnd, payloadEnd)
    const needsEndStamp = !toDateInputValue(syncedJob.EndDate)
    const needsEndTimeStamp = !toTimeInputValue(syncedJob.EndTime)
    const needsEndIsoStamp = !syncedJob.EndTimestamp || !syncedJob.DateEnd
    const needsCompletedByStamp = (needsEndStamp || wasTransitioningToCompleted) && !editJob.CompletedBy
    const needsDurationCalc = wasTransitioningToCompleted || datesChanged || needsEndStamp
    const d = needsDurationCalc
      ? computeCompleteDuration(jobForDuration, effectiveEndDate, effectiveEndTime.slice(0, 5))
      : null
    const formattedEndTime = effectiveEndTime.length === 5 ? `${effectiveEndTime}:00` : effectiveEndTime
    autoCompPatch = {
      ...(closedInterruptions.length > 0 ? { Interruption_Logs: closedInterruptions } : {}),
      ...(needsEndStamp ? { EndDate: effectiveEndDate } : {}),
      ...(needsEndStamp || needsEndTimeStamp ? { EndTime: formattedEndTime } : {}),
      ...(needsEndStamp || needsEndIsoStamp ? { EndTimestamp: effectiveEndIso, DateEnd: effectiveEndIso } : {}),
      ...(needsCompletedByStamp ? { CompletedBy: user?.username || user?.full_name || 'ผู้แก้ไข' } : {}),
      ...(d ? buildCompletionDurationFields(d) : {}),
    }
  } else if (
    editJob.EndDate || editJob.EndTimestamp || editJob.DateEnd || editJob.WorkingDurationText ||
    editJob.WorkingHoursDecimal || editJob.Duration || editJob.GrossDurationHours ||
    editJob.OffShiftDurationHours || editJob.SundayDurationHours || editJob.LostDurationHours
  ) {
    // Reopening from COMPLETED (or a cancelled row that was completed first)
    // back to active clears stale completion timestamps and cached duration stats
    const prevMeta = getWorkOrderStatusMeta(editJob._prevStatus || (editJob.EndTimestamp ? 'COMPLETED' : ''))
    const nextMeta = getWorkOrderStatusMeta(nextStatus)
    if (isReopenTransition(prevMeta, nextMeta)) {
      autoCompPatch = { ...REOPEN_CLEAR_FIELDS }
    }
  }

  const resolvedProblemCause = editJob.ProblemCause !== undefined
    ? editJob.ProblemCause
    : (editJob.problem_cause ?? '')

  return {
    ...cleanJob,
    ...syncedDates,
    Comment: finalComment,
    Details: detailVal,
    details: detailVal,
    Problem: detailVal,
    Detail: detailVal,
    ProblemCause: resolvedProblemCause,
    problem_cause: resolvedProblemCause,
    Status: nextStatus,
    StatusHistory: nextHistory,
    Technicians: techStr,
    Tech: techStr,
    UpdatedBy: user?.username || user?.full_name || 'ผู้แก้ไข',
    ...autoCompPatch,
  }
}

export function resolveNewlyAddedTechs(editJob, editTechs) {
  const prevTechs = parseAssignedTechList(editJob.Technicians || editJob.Tech || '')
  const validNewTechs = parseAssignedTechList(editTechs)
  return validNewTechs.filter((t) => !prevTechs.includes(t))
}

/**
 * Synchronizes Edit Modal status live when technicians are toggled:
 * - IN_PROGRESS + 0 techs -> WAITING_TECH
 * - WAITING_TECH + >=1 techs -> IN_PROGRESS
 * - All other pause/terminal statuses remain untouched.
 */
export function syncEditStatusOnTechToggle(currentStatus, nextTechs = []) {
  const validTechs = parseAssignedTechList(nextTechs)
  const canonical = canonicalizeTimelineStatus(currentStatus)
  if (canonical === 'IN_PROGRESS' && validTechs.length === 0) {
    return 'WAITING_TECH'
  }
  if (canonical === 'WAITING_TECH' && validTechs.length > 0) {
    return 'IN_PROGRESS'
  }
  return currentStatus || 'IN_PROGRESS'
}

function collectJobIdentityKeys(job) {
  if (!job) return new Set()
  return new Set(
    [job.id, job._id, job.WO_ID, job.wo_id, job.Job_ID, job['Job ID']]
      .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
      .map((v) => String(v).trim().toLowerCase())
  )
}

function resolveTransferWorkOrder({ info, currentJobKeys, allJobs }) {
  const candidateId = String(info.jobId ?? '').trim().toLowerCase()
  const matchedJob =
    (Array.isArray(allJobs) ? allJobs : []).find((j) => candidateId && collectJobIdentityKeys(j).has(candidateId)) ||
    info.jobRecord
  if (!matchedJob) return null
  for (const k of collectJobIdentityKeys(matchedJob)) {
    if (currentJobKeys.has(k)) return null
  }
  return {
    key: String(matchedJob.id || matchedJob._id || matchedJob.WO_ID || matchedJob.Job_ID || info.jobId),
    record: matchedJob,
  }
}

function resolveTransferRepair({ info, editJob, repairRequests }) {
  const candidateId = String(info.jobId ?? '').trim().toLowerCase()
  const matchedRepair =
    (Array.isArray(repairRequests) ? repairRequests : []).find((r) => {
      const rId = r?.id != null ? String(r.id).trim().toLowerCase() : ''
      const rNo = String(r?.request_no || '').trim().toLowerCase()
      return candidateId && (rId === candidateId || rNo === candidateId)
    }) || info.jobRecord
  if (!matchedRepair) return null
  if (isWorkOrderLinkedToRepair(editJob, { reqNo: matchedRepair.request_no, reqId: matchedRepair.id ?? matchedRepair._id })) {
    return null
  }
  return {
    key: String(matchedRepair.id ?? matchedRepair._id ?? matchedRepair.request_no ?? info.jobId),
    record: matchedRepair,
  }
}

function appendGroupedTransfer(groupMap, key, fieldName, record, techName) {
  if (!groupMap.has(key)) {
    groupMap.set(key, { [fieldName]: record, pulledTechs: [] })
  }
  groupMap.get(key).pulledTechs.push(techName)
}

/**
 * Finds busy technicians selected inside Edit Modal that currently belong to other
 * active Work Orders or Repair Requests, grouped by source record so releasing them
 * updates each source cleanly without double-saving or touching the job being edited.
 */
export function planEditTechnicianTransfers({
  editJob,
  nextTechs = [],
  techAvailabilityMap = {},
  allJobs = [],
  repairRequests = [],
} = {}) {
  const validTechs = parseAssignedTechList(nextTechs)
  if (!editJob || validTechs.length === 0 || !techAvailabilityMap) {
    return { workOrderTransfers: [], repairTransfers: [] }
  }

  const currentJobKeys = collectJobIdentityKeys(editJob)
  const woGroupMap = new Map()
  const repairGroupMap = new Map()

  validTechs.forEach((techName) => {
    const info = techAvailabilityMap[techName]
    if (!info?.isBusy) return
    if (info.source === 'WORK_ORDER') {
      const resolved = resolveTransferWorkOrder({ info, currentJobKeys, allJobs })
      if (resolved) appendGroupedTransfer(woGroupMap, resolved.key, 'sourceJob', resolved.record, techName)
    } else if (info.source === 'REPAIR') {
      const resolved = resolveTransferRepair({ info, editJob, repairRequests })
      if (resolved) appendGroupedTransfer(repairGroupMap, resolved.key, 'sourceRepair', resolved.record, techName)
    }
  })

  return {
    workOrderTransfers: Array.from(woGroupMap.values()),
    repairTransfers: Array.from(repairGroupMap.values()),
  }
}

/**
 * Builds an updated payload for a source Work Order after technicians are reassigned away from it.
 * Transitions IN_PROGRESS -> WAITING_TECH automatically when 0 technicians remain.
 */
export function buildSourceWorkOrderReleasePayload(
  sourceJob,
  pulledTechNames = [],
  { nowIso = new Date().toISOString(), updatedBy = 'ผู้แก้ไข' } = {}
) {
  const pulledSet = new Set(parseAssignedTechList(pulledTechNames))
  const prevTechs = parseJobTechnicians(sourceJob)
  const remainingTechs = prevTechs.filter((t) => !pulledSet.has(t))
  const prevStatus = sourceJob.Status || sourceJob.status || 'IN_PROGRESS'
  const nextStatus = resolveAutoWaitingStatus({
    currentStatus: prevStatus,
    technicians: remainingTechs,
    wasExplicitWaiting: canonicalizeTimelineStatus(prevStatus) === 'IN_PROGRESS' && remainingTechs.length === 0,
  })
  const nextHistory = appendStatusHistoryEntry(parseStatusHistory(sourceJob), nextStatus, {
    nowIso,
    techNames: remainingTechs,
  })
  const techStr = remainingTechs.join(', ')

  let nextComment = sourceJob.Comment
  if (typeof sourceJob.Comment === 'string' && sourceJob.Comment.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(sourceJob.Comment.trim())
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && nextHistory.length > 0) {
        nextComment = JSON.stringify({ ...parsed, status_history: nextHistory })
      }
    } catch {
      // Preserve raw comment string if non-JSON
    }
  }

  return {
    ...sourceJob,
    ...(nextComment !== sourceJob.Comment ? { Comment: nextComment } : {}),
    Status: nextStatus,
    StatusHistory: nextHistory,
    Technicians: techStr,
    ...(sourceJob.Tech !== undefined ? { Tech: techStr } : {}),
    UpdatedBy: updatedBy,
    updated_at: nowIso,
  }
}

export async function releaseSourceRepair({
  sourceRepair,
  pulledTechs,
  nowIso,
  repairRequestApi,
  workOrderApi,
  onRepairChanged,
  updateRepairFn,
  syncRepairWoFn,
  onReleaseSkipped = null,
}) {
  const targetId = sourceRepair.id ?? sourceRepair._id ?? sourceRepair.request_no
  if (!targetId) return null

  // Release from the live repair row so a concurrent completion/reassignment is
  // reflected in the remaining-tech merge, and CAS the release against the live
  // `updated_at`. A transient live-read failure keeps the snapshot + old
  // absolute path (liveUpdatedAt stays undefined); a deleted source repair is
  // skipped as already gone instead of throwing and failing the whole edit.
  let liveRepair = sourceRepair
  let liveUpdatedAt
  if (repairRequestApi && typeof repairRequestApi.get === 'function') {
    try {
      const live = await repairRequestApi.get(targetId)
      if (live) {
        liveRepair = live
        liveUpdatedAt = live.updated_at
      } else {
        console.warn('[WorkOrders] Source repair no longer exists; skipping release:', targetId)
        onReleaseSkipped?.({ source: sourceRepair, reason: 'NOT_FOUND' })
        return null
      }
    } catch (err) {
      if (isMissingRowErrorStrict(err)) {
        console.warn('[WorkOrders] Source repair no longer exists; skipping release:', err)
        onReleaseSkipped?.({ source: sourceRepair, reason: 'NOT_FOUND', error: err })
        return null
      }
      console.warn('[WorkOrders] Live repair read failed; falling back to snapshot:', err)
    }
  }

  // Another device may have completed/cancelled the repair while this edit was
  // open. Releasing now would compute IN_PROGRESS and CAS-write it against the
  // fresh version, silently reopening a finished request. Skip the release the
  // same way the conflict path does so the caller never rolls it back.
  if (isFinishedStatusValue(liveRepair.status || liveRepair.Status)) return null

  const prevTechs = parseAssignedTechList(liveRepair.technician_name || liveRepair.technician || '')
  const pulledSet = new Set(parseAssignedTechList(pulledTechs))
  const remainingTechs = prevTechs.filter((t) => !pulledSet.has(t))
  const remainingStr = remainingTechs.join(', ')
  const prevCanon = canonicalizeTimelineStatus(liveRepair.status || liveRepair.Status)
  const pausedStatuses = new Set(['WAITING_PARTS', 'WAITING_DYE_TEST', 'WAITING_SUMMARY'])
  const nextStatus = remainingTechs.length === 0
    ? 'WAITING_TECH'
    : (prevCanon === 'APPROVED' ? 'APPROVED' : (pausedStatuses.has(prevCanon) ? prevCanon : 'IN_PROGRESS'))
  const nextHistory = appendStatusHistoryEntry(parseStatusHistory(liveRepair), nextStatus, {
    nowIso,
    techNames: remainingTechs,
  })

  const normSource = normalizeRepairRecord(liveRepair) || liveRepair
  const encodedProblem = (liveRepair.raw_problem_description || liveRepair.problem_description)
    ? encodeRepairProblemDescription(normSource.problem_description || '', {
        ...buildRepairProblemDescriptionMeta(normSource),
        Design: normSource.Design,
        KI: normSource.KI,
        roll_no: normSource.roll_no,
        priority: normSource.priority || 'ปกติ',
        repair_type: normSource.repair_type || 'COMPLEX',
        problem_cause: normSource.problem_cause,
        status_history: nextHistory,
      })
    : undefined

  const patch = {
    status: nextStatus,
    technician_name: remainingStr,
    ...(encodedProblem ? { problem_description: encodedProblem } : {}),
    updated_at: nowIso,
  }

  let updatedRecord = null
  let updateError = null
  const hasUpdateRepairFn = typeof updateRepairFn === 'function'
  if (hasUpdateRepairFn) {
    try {
      const res = liveUpdatedAt
        ? await updateRepairFn(targetId, patch, { expectedUpdatedAt: liveUpdatedAt })
        : await updateRepairFn(targetId, patch)
      updatedRecord = res?.data || null
    } catch (err) {
      updateError = err
    }
  }

  if (!updatedRecord && updateError?.code === 'RECORD_CONFLICT') {
    // Best-effort: losing the race skips this source release instead of
    // clobbering a concurrent edit with an absolute write.
    console.warn('[WorkOrders] Released source repair skipped (edited elsewhere):', updateError)
    // Let the caller surface an aggregated warning: the technician may still be
    // on both the source repair and the edit target.
    onReleaseSkipped?.({ source: sourceRepair, reason: 'RECORD_CONFLICT', error: updateError })
    return null
  }

  // Never downgrade a failed CAS update into an unguarded absolute write; the
  // absolute path exists only for callers that supplied no updater at all.
  if (hasUpdateRepairFn && updateError) throw updateError

  if (!updatedRecord && !hasUpdateRepairFn && repairRequestApi && typeof repairRequestApi.update === 'function') {
    updatedRecord = await repairRequestApi.update(targetId, patch)
    updateError = null
  } else if (!updatedRecord && updateError) {
    throw updateError
  }

  const mergedRecord = {
    ...liveRepair,
    ...(updatedRecord || {}),
    ...patch,
    status_history: nextHistory,
  }
  onRepairChanged?.({ type: 'update', record: mergedRecord, woSyncAction: 'none' })

  let syncError = null
  if (workOrderApi && typeof syncRepairWoFn === 'function') {
    try {
      const syncResult = await Promise.resolve(
        syncRepairWoFn(mergedRecord, { workOrderApi, createIfMissing: false })
      )
      if (syncResult?.action === 'failed' || syncResult?.error) {
        const error = syncResult.error
        syncError = error instanceof Error
          ? error
          : new Error(
              error?.message ||
                'ไม่สามารถซิงก์ใบแจ้งซ่อมที่เชื่อมอยู่ไปยังใบสั่งงานได้'
            )
      }
    } catch (e) {
      syncError = e instanceof Error ? e : new Error(String(e || 'sync failed'))
    }
    if (syncError) {
      console.warn('[WorkOrders] Failed to sync released source repair to work order:', syncError)
    }
  }

  // Return the version our own release save produced (so the caller can roll
  // back through a CAS instead of an absolute write that could clobber a
  // concurrent edit) along with the pre-release live row (so the rollback
  // restores what was actually there, not the stale modal snapshot). `null`
  // (returned above) means the release was skipped (finished live row or
  // conflict); the caller must not roll it back.
  return { version: updatedRecord?.updated_at, liveRepair, syncError }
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
    return { matchedRepairs: localMatches, listFailed: false }
  }
  // A failed list must not look like "no links": the caller warns instead of
  // reporting a clean cascade.
  let listFailed = false
  const allRepairs = await repairRequestApi.list().catch(() => {
    listFailed = true
    return []
  })
  const matchedRepairs = (Array.isArray(allRepairs) ? allRepairs : []).filter((req) =>
    req && isWorkOrderLinkedToRepair(job, { reqNo: req.request_no, reqId: req.id ?? req._id })
  )
  return { matchedRepairs, listFailed }
}

async function cascadeDeleteLinkedRepairs({ job, repairRequests, repairRequestApi, onJobRemoved }) {
  if (!isRepairLinkedWorkOrder(job)) {
    onJobRemoved?.({ deletedJob: job, deletedRepairIds: [], deletedRequestNos: [] })
    return { deletedRepairIds: [], deletedRequestNos: [], deletedRepairs: [], failedRequestNos: [], listFailed: false }
  }

  const { matchedRepairs, listFailed } = await resolveLinkedRepairs(job, repairRequests, repairRequestApi)
  const deletedRepairIds = []
  const deletedRequestNos = []
  const deletedRepairs = []
  const failedRequestNos = []

  if (repairRequestApi && typeof repairRequestApi.delete === 'function' && matchedRepairs.length > 0) {
    const outcomes = await Promise.all(
      matchedRepairs.map(async (req) => {
        const targetId = req.id ?? req._id
        if (!targetId) return { ok: false, requestNo: req.request_no || String(targetId ?? '') }
        try {
          await repairRequestApi.delete(targetId)
          triggerLocalTableChange('repair_requests', { eventType: 'DELETE', old: { id: targetId } })
          return { ok: true, id: targetId, requestNo: req.request_no || '', record: req }
        } catch (err) {
          console.warn('[handleDeleteJob] Linked repair request cascade delete failed:', err)
          return { ok: false, requestNo: req.request_no || String(targetId) }
        }
      })
    )
    outcomes.forEach((res) => {
      if (res.ok) {
        deletedRepairIds.push(res.id)
        if (res.requestNo) deletedRequestNos.push(res.requestNo)
        if (res.record || res.id) deletedRepairs.push(res.record || { id: res.id, request_no: res.requestNo })
      } else if (res.requestNo) {
        failedRequestNos.push(res.requestNo)
      }
    })
  }

  onJobRemoved?.({ deletedJob: job, deletedRepairIds, deletedRequestNos })
  return { deletedRepairIds, deletedRequestNos, deletedRepairs, failedRequestNos, listFailed }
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
    // BUG-081 v2: after the row is deleted, terminal-release committed locks
    // for the WO holder aliases (only after removeJob actually succeeded).
    await releaseWorkOrderTechLocks({
      holder: resolveWorkOrderLockHolder(job, 'WORK_ORDER'),
    })

    // Sync deletion with PM Monthly Schedule if it is a PM work order
    const jobType = String(job.JobType || job.Job_Type || job.job_type || job.jobType || '').toUpperCase()
    if (jobType === 'PM' && typeof syncRemoveFn === 'function') {
      try {
        await syncRemoveFn(job, cylinders)
      } catch (e) {
        console.warn('[handleDeleteJob] PM monthly schedule remove sync failed:', e)
      }
    }

    let cascadeResult = null
    if (repairRequestApi || onJobRemoved) {
      cascadeResult = await cascadeDeleteLinkedRepairs({ job, repairRequests, repairRequestApi, onJobRemoved })
    }
    if (cascadeResult?.deletedRepairs?.length > 0) {
      for (const repair of cascadeResult.deletedRepairs) {
        await releaseWorkOrderTechLocks({
          holder: resolveWorkOrderLockHolder(repair, 'REPAIR'),
        })
      }
    }

    const assignedTechs = parseJobTechnicians(job)
    const techNotice = assignedTechs.length > 0 ? ` (คืนช่าง ${assignedTechs.join(', ')} สู่ส่วนกลางเรียบร้อย)` : ''
    toast.success('ลบใบสั่งงานสำเร็จ', `${jobLabel}${techNotice}`)
    // The work order is gone; name any linked repair request that survived so
    // the cascade never reports a clean success while orphaning one.
    if (cascadeResult?.failedRequestNos?.length > 0) {
      toast.warning(
        'ลบใบแจ้งซ่อมที่เชื่อมกันไม่สำเร็จ',
        `ใบสั่งงานถูกลบแล้ว แต่ใบแจ้งซ่อมต่อไปนี้ยังคงอยู่: ${cascadeResult.failedRequestNos.join(', ')}`
      )
    } else if (cascadeResult?.listFailed) {
      toast.warning(
        'ตรวจสอบใบแจ้งซ่อมที่เชื่อมกันไม่สำเร็จ',
        'ใบสั่งงานถูกลบแล้ว แต่โหลดรายการใบแจ้งซ่อมไม่ได้ กรุณาตรวจสอบและลบใบแจ้งซ่อมที่เชื่อมกันด้วยตนเอง'
      )
    }
  } catch (err) {
    toast.error('ลบใบสั่งงานไม่สำเร็จ', err?.message || String(err || ''))
  }
}

// Await every release before surfacing a failure: with a bare `Promise.all`
// the batch rejects on the first failure while slower siblings keep running, so
// a late successful release can land after the rollback loop already ran and
// leave a technician released from a source that was never restored.
async function settleTransferReleases(tasks) {
  const results = await Promise.allSettled(tasks)
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) throw failed.reason
}

async function releaseTransferredSources({
  workOrderTransfers,
  repairTransfers,
  nowIso,
  updatedBy,
  saveJob,
  cylinders,
  repairRequests,
  repairsLoaded,
  repairRequestApi,
  workOrderApi,
  onRepairChanged,
  updateRepairFn,
  syncRepairWoFn,
  succeededWoTransfers = [],
  succeededRepairTransfers = [],
  skippedTransfers = [],
}) {
  await settleTransferReleases(
    workOrderTransfers.map(async (tr) => {
      const { sourceJob, pulledTechs } = tr
      // Release from the live row and CAS against its version so a concurrent
      // edit is not silently replaced by the stale render snapshot. A failed
      // live read keeps the old snapshot/absolute path (liveVersion undefined).
      const { job: liveSourceJob, liveVersion, missing: sourceMissing } = await readLiveSourceJobResult({ job: sourceJob, workOrderApi })
      // A source deleted or already finished by another device has no active
      // assignment left to release; writing to a finished row would strip its
      // historical technicians.
      if (sourceMissing) return
      if (isFinishedStatusValue(liveSourceJob?.Status || liveSourceJob?.status)) {
        skippedTransfers.push({
          sourceType: 'WORK_ORDER',
          label: sourceJob.Job_ID || sourceJob['Job ID'] || sourceJob.WO_ID || sourceJob.id || '',
        })
        return
      }
      const updatedSourceJob = buildSourceWorkOrderReleasePayload(liveSourceJob, pulledTechs, { nowIso, updatedBy })
      let savedSource
      try {
        savedSource = await saveJob(updatedSourceJob, { expectedUpdatedAt: liveVersion })
      } catch (err) {
        // Best-effort compensation: losing the race skips this source release
        // (warn and continue) instead of failing the whole edit save.
        if (err?.code !== 'RECORD_CONFLICT') throw err
        console.warn('[WorkOrders] Released source work order skipped (edited elsewhere):', err)
        skippedTransfers.push({
          sourceType: 'WORK_ORDER',
          label: sourceJob.Job_ID || sourceJob['Job ID'] || sourceJob.WO_ID || sourceJob.id || '',
        })
        return
      }
      // Stash the version our own release save produced so a later rollback
      // restores the source through a CAS instead of an absolute write that
      // could clobber a concurrent edit in the meantime. Also stash the live
      // pre-release row so the rollback restores what was actually there (not
      // the stale modal snapshot).
      tr.releasedVersion = savedSource?.updated_at
      tr.liveSourceJob = liveSourceJob
      succeededWoTransfers.push(tr)

      // Terminal release: the source row no longer holds the pulled techs, so
      // its committed server locks must go before the target claims them.
      await releaseWorkOrderTechLocks({
        holder: resolveWorkOrderLockHolder(liveSourceJob, 'WORK_ORDER'),
        techs: pulledTechs,
      })

      if (String(updatedSourceJob.JobType || '').toUpperCase() === 'PM') {
        syncPMWorkOrderToMonthlySchedule(updatedSourceJob, cylinders).catch((e) => {
          console.warn('[WorkOrders] Failed to sync released PM source work order to monthly schedule:', e)
        })
      }

      if (isRepairLinkedWorkOrder(updatedSourceJob)) {
        // Awaited so the linked repair request no longer holds the pulled
        // technician before the target lock is claimed (BUG-081 v2 live scan).
        // A failed sync must abort and roll back the released source instead of
        // leaving the stale RR to surface as a misleading TECH_BUSY conflict.
        const sourceSyncResult = await syncWorkOrderToRepairRequest(updatedSourceJob, {
          repairRequests,
          repairsLoaded,
          repairRequestApi,
          onRepairChanged,
        })
        if (sourceSyncResult?.action === 'failed' || sourceSyncResult?.error) {
          const syncError = sourceSyncResult.error
          throw syncError instanceof Error
            ? syncError
            : new Error(
                syncError?.message ||
                  'ไม่สามารถซิงก์งานต้นทางไปยังใบแจ้งซ่อมที่เชื่อมอยู่ได้'
              )
        }
      }
    })
  )

  await settleTransferReleases(
    repairTransfers.map(async (tr) => {
      const { sourceRepair, pulledTechs } = tr
      let result
      try {
        result = await releaseSourceRepair({
          sourceRepair,
          pulledTechs,
          nowIso,
          repairRequestApi,
          workOrderApi,
          onRepairChanged,
          updateRepairFn,
          syncRepairWoFn,
          onReleaseSkipped: ({ source }) => skippedTransfers.push({
            sourceType: 'REPAIR_REQUEST',
            label: source.request_no || String(source.id ?? source._id ?? ''),
          }),
        })
      } catch (err) {
        // Repair-source failures must not be mapped to the deleted-WO flow
        // (BUG-078); tag them so saveEditJob keeps the form open.
        if (err && typeof err === 'object') err.isRepairSourceError = true
        throw err
      }
      // `null` means the release lost the race and was skipped (not released);
      // a skipped release must not be rolled back afterwards.
      if (result === null) return
      tr.releasedVersion = result.version
      tr.liveSourceRepair = result.liveRepair
      succeededRepairTransfers.push(tr)
      if (result.syncError) {
        if (typeof result.syncError === 'object') result.syncError.isRepairSourceError = true
        throw result.syncError
      }

      // Terminal release of the source repair's committed locks for the pulled
      // techs, before the target claims them.
      await releaseWorkOrderTechLocks({
        holder: resolveWorkOrderLockHolder(result.liveRepair || sourceRepair, 'REPAIR'),
        techs: pulledTechs,
      })
    })
  )
}

// One aggregated body for every source whose release lost the CAS race, so the
// user knows the technician may still be assigned to the skipped source(s).
function formatSkippedTransferWarning(skippedTransfers = []) {
  const labels = skippedTransfers.map(({ sourceType, label }) => {
    const name = String(label || '').trim() || 'ไม่ทราบรหัส'
    return sourceType === 'REPAIR_REQUEST' ? `ใบแจ้งซ่อม ${name}` : name
  })
  return `${labels.join(', ')} ถูกแก้ไขโดยผู้ใช้อื่น ช่างอาจยังอยู่ทั้งสองงาน กรุณาตรวจสอบ`
}

// Collection keys that only ever accumulate (never edited by the modal).
// When the edit payload leaves one untouched it still carries the stale
// modal-open snapshot, so the live row's value is merged back in before saving.
const APPEND_ONLY_COLLECTION_KEYS = ['Interruption_Logs', 'DailyLogs', 'daily_logs']

export function mergeLiveAppendOnlyCollections(payload, snapshotJob, liveJob) {
  if (!payload) return payload
  if (!liveJob) return payload
  const merged = { ...payload }
  for (const key of APPEND_ONLY_COLLECTION_KEYS) {
    // Only override when the payload left the collection untouched (still the
    // modal-open snapshot value). A deliberate change — the completion path's
    // closed interruptions — wins over the live row.
    if (payload[key] === snapshotJob?.[key] && liveJob[key] !== undefined) {
      merged[key] = liveJob[key]
    }
  }
  return merged
}

// Completion output written to the row (and mirrored into `_wo_meta` by
// encodeWorkOrderForDb). Copied back from the live row only when the modal did
// not change them, so a concurrent completion is not silently undone.
const COMPLETION_SNAPSHOT_KEYS = [
  'CompletedBy',
  'WorkingDurationText',
  'WorkingHoursDecimal',
  'Duration',
  'GrossDurationHours',
  'GrossDurationText',
  'OffShiftDurationHours',
  'OffShiftDurationText',
  'SundayDurationHours',
  'SundayDurationText',
  'LostDurationHours',
  'LostDurationText',
  'EndDate',
  'EndTime',
  'EndTimestamp',
  'DateEnd',
  'CancellationReason',
]

// Identity of one timeline segment: the stable entry id when the row carries
// one, else the canonical status plus the segment start.
function statusHistorySignature(entry) {
  const record = entry || {}
  if (record.id !== undefined && record.id !== null && String(record.id).trim() !== '') {
    return `id:${String(record.id).trim()}`
  }
  return `${canonicalizeTimelineStatus(record.status)}|${String(record.start_at ?? '')}`
}

// The live row is authoritative for the timeline when the user did not edit the
// status. Start from the live history and only add snapshot segments the live
// row lost entirely: a segment already present (or a status the live row
// already carries) is never re-appended, because appending the payload's own
// current-status segment after a concurrent COMPLETED would reopen a finished
// timeline.
function mergeStatusHistory(liveHistory, payloadHistory) {
  const merged = parseStatusHistory(liveHistory).map((entry) => ({ ...entry }))
  const seenSignatures = new Set(merged.map(statusHistorySignature))
  const seenStatuses = new Set(merged.map((entry) => canonicalizeTimelineStatus(entry?.status)))
  for (const entry of parseStatusHistory(payloadHistory)) {
    const signature = statusHistorySignature(entry)
    if (seenSignatures.has(signature)) continue
    const canonical = canonicalizeTimelineStatus(entry?.status)
    if (seenStatuses.has(canonical)) continue
    seenSignatures.add(signature)
    seenStatuses.add(canonical)
    merged.push({ ...entry })
  }
  return merged
}

// Effective technician list after applying only the user's add/remove delta on
// top of the live row. Also returns the technicians this save actually adds
// (effective − live) and removes (live names the user unticked), so transfer
// planning and the availability guard use the exact same assignment state.
function resolveEditTechnicianDelta(snapshotJob, payloadJob, liveJob) {
  const snapshotTechs = parseAssignedTechList(snapshotJob?.Technicians || snapshotJob?.Tech || '')
  const payloadTechs = parseAssignedTechList(payloadJob?.Technicians || payloadJob?.Tech || '')
  const liveTechs = (!liveJob || liveJob === snapshotJob)
    ? snapshotTechs
    : parseAssignedTechList(liveJob.Technicians || liveJob.Tech || '')
  let effectiveTechs = liveTechs
  let removed = []
  if (!haveSameTechnicians(payloadTechs, snapshotTechs)) {
    removed = snapshotTechs.filter((name) => !payloadTechs.includes(name))
    const added = payloadTechs.filter((name) => !snapshotTechs.includes(name))
    effectiveTechs = liveTechs.filter((name) => !removed.includes(name))
    for (const name of added) {
      if (!effectiveTechs.includes(name)) effectiveTechs.push(name)
    }
  }
  return {
    effectiveTechs,
    addedTechs: effectiveTechs.filter((name) => !liveTechs.includes(name)),
    removedTechs: liveTechs.filter((name) => removed.includes(name)),
  }
}

// The payload's technician list is a copy of the modal-open snapshot, so a
// concurrent assignment made while the modal was open would be erased by an
// otherwise-unrelated save (CAS passes at the fresh version).
// - Untouched list (payload === snapshot): the live list wins verbatim.
// - User-edited list: apply only the add/remove delta on top of the live list,
//   keeping the names the user never saw.
// Both legacy keys are kept in sync (`Technicians` + `Tech`).
export function mergeLiveTechnicianList(merged, snapshotJob, liveJob) {
  const { effectiveTechs } = resolveEditTechnicianDelta(snapshotJob, merged, liveJob)
  const techStr = effectiveTechs.join(', ')
  merged.Technicians = techStr
  merged.Tech = techStr
}

// A merged row must never stay `WAITING_TECH` while technicians are assigned:
// the availability map then reports those technicians as free. Resolve the
// derived status with the same rule the technician toggle uses. A genuine
// concurrent transition was adopted before this runs, so a finished/paused live
// status is untouched.
function resolveMergedTechnicianStatus(merged) {
  if (canonicalizeTimelineStatus(merged.Status) !== 'WAITING_TECH') return merged
  const techs = parseAssignedTechList(merged.Technicians || merged.Tech || '')
  if (techs.length === 0) return merged
  const nextStatus = resolveAutoWaitingStatus({ currentStatus: merged.Status, technicians: techs })
  merged.Status = nextStatus
  // BUG-047: the derived flip must also close the open WAITING_TECH segment
  // and append the IN_PROGRESS entry at the same instant.
  merged.StatusHistory = appendStatusHistoryEntry(parseStatusHistory(merged), nextStatus, {
    nowIso: new Date().toISOString(),
    techNames: techs,
  })
  return merged
}

// undefined stays undefined so "the live row has no status field" is distinct
// from an empty status (which canonicalizes to IN_PROGRESS).
function canonicalStatusOrUndefined(status) {
  return status !== undefined ? canonicalizeTimelineStatus(status) : undefined
}

// A deliberate status edit only counts when the user touched the dropdown AND
// the canonical final status differs from the modal-open baseline. Selecting
// another status then back to the baseline must not let the stale snapshot
// overwrite a concurrent completion.
function resolveStatusEdited(payload, snapshotJob) {
  const hasStatusTouched = typeof snapshotJob?.statusTouched === 'boolean'
  const prevStatus = snapshotJob?._prevStatus
  if (hasStatusTouched) {
    if (!snapshotJob.statusTouched) return false
    return prevStatus === undefined ||
      canonicalizeTimelineStatus(payload?.Status) !== canonicalizeTimelineStatus(prevStatus)
  }
  return prevStatus === undefined || payload?.Status !== prevStatus
}

// Preview of the status `mergeLiveStatusFields` will produce, shared by the
// save path's transfer/guard/completion-closure decisions so they agree with
// the final merged row.
function resolveEffectiveEditStatus(payload, snapshotJob, liveJob, effectiveTechs = []) {
  const hasLive = Boolean(liveJob) && liveJob !== snapshotJob
  let status = payload?.Status
  if (hasLive && !resolveStatusEdited(payload, snapshotJob)) {
    const snapshotStatus = snapshotJob?._prevStatus || snapshotJob?.Status
    const liveCanonicalStatus = canonicalStatusOrUndefined(liveJob.Status)
    const snapshotCanonicalStatus = canonicalStatusOrUndefined(snapshotStatus)
    const liveStatusChanged =
      liveCanonicalStatus !== undefined && liveCanonicalStatus !== snapshotCanonicalStatus
    if (liveStatusChanged) status = liveCanonicalStatus
  }
  if (
    hasLive &&
    canonicalizeTimelineStatus(status) === 'WAITING_TECH' &&
    effectiveTechs.length > 0
  ) {
    status = resolveAutoWaitingStatus({ currentStatus: status, technicians: effectiveTechs })
  }
  return status
}

/**
 * Keeps a concurrent completion (or cancellation) made while the edit modal was
 * open from being reverted by a non-status edit. The payload is a full-row
 * spread of the modal-open snapshot, so saving it as-is would restore the stale
 * Status/StatusHistory/completion stamps and drop the live `_wo_meta`.
 *
 * `statusTouched` (UI-only, set by the status dropdown) is authoritative when
 * present: the auto IN_PROGRESS <-> WAITING_TECH flip from editing technicians
 * must not count as a deliberate status change. On such an auto flip the live
 * status timeline is adopted verbatim *when the live status actually changed*
 * (the synthesized open segment is dropped); if the live row is unchanged the
 * derived flip is saved as-is. A normal non-status edit still merges in
 * segments the live row lost.
 * Legacy snapshots without the flag keep the old
 * `payload.Status !== _prevStatus` heuristic.
 * Completion keys are copied only when the payload
 * still carries the snapshot value, so a user-edited value always wins.
 * `Technicians` are merged from the live row: an untouched modal list keeps the
 * live list, a user-edited list applies only its add/remove delta. The comment
 * text is never taken from the live row. A live reopen (finished snapshot →
 * active live status) clears the completion output via `REOPEN_CLEAR_FIELDS`
 * instead of leaving stale meta on the active row.
 */
export function mergeLiveStatusFields(payload, snapshotJob, liveJob) {
  if (!payload || !liveJob) return payload
  // No live row was read: the payload already came from the only row we have.
  if (liveJob === snapshotJob) return payload
  const hasStatusTouched = typeof snapshotJob?.statusTouched === 'boolean'
  const statusEdited = resolveStatusEdited(payload, snapshotJob)

  const merged = { ...payload }
  // Applied before the early return: a concurrent assignment must survive even
  // when the user only changed the status dropdown.
  mergeLiveTechnicianList(merged, snapshotJob, liveJob)
  if (statusEdited) return resolveMergedTechnicianStatus(merged)

  // Auto technician flip: `statusTouched` is explicitly false but the derived
  // status moved (IN_PROGRESS <-> WAITING_TECH). The user never edited the
  // status, so the live timeline is authoritative and the payload's synthesized
  // current-status segment must not be appended — an open segment after a
  // concurrent COMPLETED (or a paused live row) would skew the duration buckets.
  const autoTechFlip =
    hasStatusTouched &&
    snapshotJob.statusTouched === false &&
    payload.Status !== snapshotJob._prevStatus

  // Compare the live row against the status the modal *opened* on, not the
  // current editJob.Status: the technician toggle rewrites editJob.Status to the
  // derived flip (WorkOrders `toggleEditTechSelection`), so comparing against it
  // would misread an unchanged live row as a concurrent transition and drop the
  // flip. `_prevStatus` is the modal-open baseline.
  const snapshotStatus = snapshotJob?._prevStatus || snapshotJob?.Status
  // Only a live status that differs from the modal-open status is a real
  // concurrent transition (completion, cancel, reopen). When the live row still
  // carries the snapshot status, the technician-driven derived status must be
  // saved as is: adopting the live status would drop the flip and leave
  // `WAITING_TECH` with a technician, which the availability map reports as free.
  // Both sides are canonicalized first: a legacy/Thai live value (`กำลังทำ`,
  // `รอช่าง`) is the same status as the canonical one the modal opened on, not a
  // concurrent change; a real change is adopted in its canonical form.
  const liveCanonicalStatus = canonicalStatusOrUndefined(liveJob.Status)
  const snapshotCanonicalStatus = canonicalStatusOrUndefined(snapshotStatus)
  const liveStatusChanged =
    liveCanonicalStatus !== undefined && liveCanonicalStatus !== snapshotCanonicalStatus
  if (liveStatusChanged) merged.Status = liveCanonicalStatus
  // `parseStatusHistory(liveJob)` also covers a repair-linked row whose history
  // only exists inside the JSON Comment (or a raw JSON-string StatusHistory).
  merged.StatusHistory = autoTechFlip
    ? (liveStatusChanged
        ? parseStatusHistory(liveJob).map((entry) => ({ ...entry }))
        : parseStatusHistory(payload.StatusHistory).map((entry) => ({ ...entry })))
    : mergeStatusHistory(parseStatusHistory(liveJob), payload.StatusHistory)

  for (const key of COMPLETION_SNAPSHOT_KEYS) {
    // `undefined !== ''`: a field the snapshot did not have is not overridden,
    // which keeps the existing reopen path (REOPEN_CLEAR_FIELDS) intact.
    if (payload[key] === snapshotJob?.[key] && liveJob[key] !== undefined) {
      merged[key] = liveJob[key]
    }
  }

  // Reverse race: the live row was reopened (or is being worked on) while the
  // modal was open on a finished snapshot. `decodeWorkOrderFromDb` only
  // re-hydrates the meta-only completion fields when they are truthy, so the
  // cleared values arrive as absent (not ''), the copy above cannot see them,
  // and `buildWoMetaFromItem` would write `completed_by`/durations back onto an
  // active row (AGENTS.md §2.6). Clear the completion output explicitly.
  const snapshotFinished = isFinishedStatusValue(snapshotStatus || snapshotJob?.status)
  const liveFinished = isFinishedStatusValue(liveJob.Status || liveJob.status)
  // BUG-043: a COMPLETED snapshot saved onto a row another device cancelled
  // must not write the stale completion metrics/snapshot fields back. Apply
  // the explicit clear (cancellation keeps only its reason).
  const snapshotCompleted = getWorkOrderStatusMeta(snapshotStatus || snapshotJob?.status).isCompleted
  const mergedCancelled = getWorkOrderStatusMeta(merged.Status).isCancelled
  if ((snapshotFinished && !liveFinished) || (snapshotCompleted && mergedCancelled)) {
    Object.assign(merged, REOPEN_CLEAR_FIELDS)
  }

  // Repair-linked rows keep their history inside the JSON Comment; rewrite only
  // that key so the concurrent completion survives the decode/encode round trip.
  if (typeof merged.Comment === 'string' && merged.Comment.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(merged.Comment.trim())
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.status_history !== undefined) {
        merged.Comment = JSON.stringify({ ...parsed, status_history: merged.StatusHistory })
      }
    } catch {
      // Preserve a malformed comment string untouched
    }
  }

  return resolveMergedTechnicianStatus(merged)
}

// Human label for one released source, used in the aggregated rollback warning.
function rollbackSourceLabel(transfer) {
  const job = transfer?.sourceJob
  return job?.Job_ID || job?.['Job ID'] || job?.WO_ID || job?.id || 'ไม่ทราบรหัส'
}

function rollbackRepairLabel(repair) {
  return repair?.request_no || String(repair?.id ?? repair?._id ?? repair?.request_no ?? '')
}

// Aggregated Thai warning for sources whose rollback restore failed.
function warnFailedTransferRollbacks(toast, failedRollbacks = []) {
  if (!Array.isArray(failedRollbacks) || failedRollbacks.length === 0) return
  toast.warning(
    'คืนช่างกลับงานต้นทางไม่สำเร็จ',
    `${failedRollbacks.join(', ')} ถูกปล่อยช่างออกแล้วแต่กู้คืนไม่สำเร็จ กรุณาตรวจสอบและกำหนดช่างใหม่`
  )
}

// Target restore failed after LEASE_LOST: the target may still hold the moved
// technicians, so the released sources are intentionally left without them to
// avoid a double assignment; warn once for manual correction.
function warnSourcesKeptReleasedAfterTargetRollbackFailure(toast) {
  toast.warning(
    'ไม่ได้คืนช่างกลับงานต้นทาง',
    'ไม่สามารถคืนสถานะใบสั่งงานปลายทางได้ ช่างที่ย้ายมาอาจยังอยู่ในงานปลายทาง งานต้นทางจึงยังไม่ได้รับช่างคืน กรุณาตรวจสอบและกำหนดช่างด้วยตนเอง'
  )
}

// Lock identities of the sources whose technician release already landed, used
// to re-claim their server locks after a rollback (BUG-081 v2).
function buildTransferLockSources(releasedWoTransfers = [], releasedRepairTransfers = []) {
  const sources = []
  for (const tr of releasedWoTransfers) {
    if (!tr?.liveSourceJob) continue
    sources.push({
      holder: resolveWorkOrderLockHolder(tr.liveSourceJob, 'WORK_ORDER'),
      techs: tr.pulledTechs || [],
    })
  }
  for (const tr of releasedRepairTransfers) {
    const source = tr?.liveSourceRepair || tr?.sourceRepair
    if (!source) continue
    sources.push({
      holder: resolveWorkOrderLockHolder(source, 'REPAIR'),
      techs: tr.pulledTechs || [],
    })
  }
  return sources
}

// Restores every source whose technician release already committed. Returns the
// labels that could not be restored so the caller can warn once (a failed
// restore silently leaves the technician off the source). Never throws.
async function rollbackReleasedTransfers({
  releasedWoTransfers,
  releasedRepairTransfers,
  saveJob,
  updateRepairFn,
  onRepairChanged,
  cylinders = [],
  repairRequests = [],
  repairsLoaded = null,
  repairRequestApi = null,
  syncRepairWoFn = null,
  workOrderApi = null,
}) {
  const failedRollbacks = []
  for (const tr of releasedWoTransfers) {
    if (!tr?.liveSourceJob) continue
    const restoredJob = tr.liveSourceJob
    let rolledBack = false
    try {
      await saveJob(restoredJob, { expectedUpdatedAt: tr.releasedVersion })
      rolledBack = true
    } catch (rollbackErr) {
      console.warn('[WorkOrders] Rollback released source work order failed:', rollbackErr)
      failedRollbacks.push(rollbackSourceLabel(tr))
    }
    if (!rolledBack) continue
    // The release fired PM/repair syncs; the restore must reverse them from the
    // restored source row too, otherwise the linked record keeps the released
    // technician/status.
    if (String(restoredJob.JobType || '').toUpperCase() === 'PM') {
      try {
        syncPMWorkOrderToMonthlySchedule(restoredJob, cylinders).catch((e) => {
          console.warn('[WorkOrders] Failed to sync rolled-back PM source work order to monthly schedule:', e)
        })
      } catch (e) {
        console.warn('[WorkOrders] Failed to sync rolled-back PM source work order to monthly schedule:', e)
      }
    }
    if (isRepairLinkedWorkOrder(restoredJob)) {
      try {
        syncWorkOrderToRepairRequest(restoredJob, {
          repairRequests,
          repairsLoaded,
          repairRequestApi,
          onRepairChanged,
        }).catch((e) => {
          console.warn('[WorkOrders] Failed to reverse sync rolled-back source work order to repair request:', e)
        })
      } catch (e) {
        console.warn('[WorkOrders] Failed to reverse sync rolled-back source work order to repair request:', e)
      }
    }
  }
  for (const tr of releasedRepairTransfers) {
    if (!tr?.sourceRepair) continue
    const rollbackRepair = tr.liveSourceRepair || tr.sourceRepair
    const origProb = rollbackRepair.raw_problem_description ?? rollbackRepair.problem_description
    const repairTargetId = rollbackRepair.id ?? rollbackRepair._id ?? rollbackRepair.request_no
    const origPatch = {
      status: rollbackRepair.status,
      technician_name: rollbackRepair.technician_name || '',
      approval_notes: rollbackRepair.approval_notes || '',
      ...(origProb !== undefined ? { problem_description: origProb } : {}),
      updated_at: new Date().toISOString(),
    }
    let rolledBack = false
    let rollbackResult = null
    try {
      rollbackResult = await (updateRepairFn || updateRepairRequest)(repairTargetId, origPatch, {
        skipNotification: true,
        expectedUpdatedAt: tr.releasedVersion,
      })
      rolledBack = true
    } catch (rollbackErr) {
      console.warn('[WorkOrders] Rollback released source repair failed:', rollbackErr)
      failedRollbacks.push(rollbackRepairLabel(rollbackRepair))
    }
    // Notify only for a rollback that actually landed; a failed write leaves the
    // repair on its released (WAITING_TECH / empty-tech) state. Deliberately
    // outside the write's try: a throwing UI callback is not a failed rollback
    // write and must never raise the "restore failed" warning. It also gets its
    // own guard so this helper keeps its "never throws" contract.
    if (rolledBack && typeof onRepairChanged === 'function') {
      try {
        onRepairChanged({ type: 'update', record: rollbackRepair, woSyncAction: 'none' })
      } catch (notifyErr) {
        console.warn('[WorkOrders] Repair list notify after rollback failed:', notifyErr)
      }
    }
    if (rolledBack && workOrderApi && typeof syncRepairWoFn === 'function') {
      const restoredRecord = {
        ...rollbackRepair,
        ...(rollbackResult?.data || {}),
        ...origPatch,
      }
      try {
        syncRepairWoFn(restoredRecord, { workOrderApi, createIfMissing: false }).catch((e) => {
          console.warn('[WorkOrders] Failed to sync rolled-back source repair to work order:', e)
        })
      } catch (e) {
        console.warn('[WorkOrders] Failed to sync rolled-back source repair to work order:', e)
      }
    }
  }
  return failedRollbacks
}

// Was `const handleEditJob = async () => {...}` in the WorkOrders component.
// Stateful submit moved verbatim; every closure variable is a deps field.
export async function saveEditJob({
  editJob, editTechs, user, saveJob, setEditSubmitting, setEditModalOpen, setEditJob,
  technicians, systemUsers, notifyFn, cylinders, toast, editSubmitting,
  repairRequests = [], repairsLoaded = null, repairsError = null, repairRequestApi = null, onRepairChanged = null,
  techAvailabilityMap = {}, allJobs = [], workOrderApi = null,
  updateRepairFn = updateRepairRequest, syncRepairWoFn = syncRepairWorkOrderRecord,
}) {
  if (editSubmitting) return
  if (!editJob) return
  setEditSubmitting(true)
  let transfersReleased = false
  let releasedWoTransfers = []
  let releasedRepairTransfers = []
  let skippedTransfers = []
  let targetLockHolder = null
  let targetLockTechs = []
  let targetLockLeaseId = null
  // Rolls back every released transfer source and re-claims its server lock.
  const rollbackSourcesAfterFailure = async () => {
    if (!(transfersReleased || releasedWoTransfers.length > 0 || releasedRepairTransfers.length > 0)) {
      return []
    }
    const failedRollbacks = await rollbackReleasedTransfers({
      releasedWoTransfers,
      releasedRepairTransfers,
      saveJob,
      updateRepairFn,
      onRepairChanged,
      cylinders,
      repairRequests,
      repairsLoaded,
      repairRequestApi,
      syncRepairWoFn,
      workOrderApi,
    })
    await reclaimSourceTechLocks({
      sources: buildTransferLockSources(releasedWoTransfers, releasedRepairTransfers),
      toast,
    })
    return failedRollbacks
  }
  try {
    let payload = buildEditJobPayload(editJob, editTechs, user)
    const isCompleted = payload.Status === 'COMPLETED' || payload.Status === 'เสร็จสิ้น'
    const wasCompleted = getWorkOrderStatusMeta(editJob._prevStatus).isCompleted

    // Reject an inverted completion before any transfer release or write. The
    // guard runs on a fresh completion transition or a date edit only, so a
    // comment-only save of a legacy completed row stays untouched. Dates are
    // compared as instants (start/end resolved exactly like duration math), not
    // raw fields: syncEditedDateFields rewrites a bare EndTime to an ISO string,
    // which is the same instant and must not count as a change.
    const snapshotStart = editJob._initialStartValue !== undefined
      ? editJob._initialStartValue
      : resolveWorkOrderStartValue(editJob)
    const payloadStart = resolveWorkOrderStartValue(payload)
    const snapshotEnd = editJob._initialEndValue !== undefined
      ? editJob._initialEndValue
      : resolveEditEndValue(editJob)
    const payloadEnd = resolveEditEndValue(payload)
    const datesChanged =
      !sameInstant(snapshotStart, payloadStart) ||
      !sameInstant(snapshotEnd, payloadEnd)
    if (isCompleted && (!wasCompleted || datesChanged)) {
      const startValue = resolveWorkOrderStartValue(payload)
      // Mirror the snapshot comparison: a payload whose EndTimestamp/DateEnd is
      // absent or unparseable must still be checked via its EndDate/EndTime
      // inputs instead of silently skipping the guard.
      const payloadEndRaw = payload.EndTimestamp || payload.DateEnd
      const payloadEndFromInputs = combineDateTimeInput(payload.EndDate, payload.EndTime)
      const endValue = Number.isFinite(Date.parse(payloadEndRaw))
        ? payloadEndRaw
        : (payloadEndFromInputs || payloadEndRaw)
      if (shouldRejectEndBeforeStart(startValue, endValue)) {
        toast.error('เวลาจบงานไม่ถูกต้อง', 'เวลาจบงานต้องไม่ก่อนเวลาเริ่มงานเกิน 1 นาที กรุณาตรวจสอบอีกครั้ง')
        return
      }
    }

    if (isCompleted && !wasCompleted) {
      let authJob = editJob
      const liveId = editJob.id || editJob._id || editJob.Job_ID || editJob.WO_ID
      if (liveId && typeof workOrderApi?.get === 'function') {
        try {
          authJob = (await workOrderApi.get(liveId)) || editJob
        } catch {
          // A13: fail closed when live row read fails during completion auth check.
          toast.error('ตรวจสอบสิทธิ์จบงานไม่สำเร็จ', 'ไม่สามารถอ่านข้อมูลล่าสุดของใบสั่งงานได้ กรุณาลองใหม่อีกครั้ง')
          return
        }
      }
      if (!canUserCompleteJob(authJob, user)) {
        toast.error('ไม่มีสิทธิ์จบงาน', getCompletionPermissionNotice(authJob, user))
        return
      }
    }

    // Save the modal payload with the live row's version so a concurrent CAS'd
    // write cannot be silently replaced. liveVersion stays undefined when there
    // is no API or the live read fails, keeping the old absolute-save path.
    // A conflict aborts without retrying; the catch below surfaces the Thai
    // conflict message and rolls back any released source transfers.
    const { job: liveJob, liveVersion, missing: liveMissing } = await readLiveSourceJobResult({ job: editJob, workOrderApi })
    // The row was deleted while the modal was open: saving the snapshot would
    // recreate it. Go through the catch so the user gets the deleted-row
    // message instead of a raw error.
    if (liveMissing) {
      throw Object.assign(new Error('ใบสั่งงานนี้ถูกลบไปแล้ว'), { code: 'WORK_ORDER_DELETED' })
    }
    // BUG-048: a cancelled row can only be completed after reopening it to an
    // active status first. A stale COMPLETED snapshot left untouched is not a
    // completion attempt: mergeLiveStatusFields adopts the live CANCELLED row
    // and clears its completion output (BUG-043).
    const parkedCompletedSnapshot =
      getWorkOrderStatusMeta(editJob._prevStatus || editJob.Status).isCompleted &&
      !resolveStatusEdited(payload, editJob)
    if (
      isCompleted &&
      getWorkOrderStatusMeta(liveJob?.Status || liveJob?.status).isCancelled &&
      !parkedCompletedSnapshot
    ) {
      toast.warning('ไม่สามารถจบงานได้', 'ต้อง reopen เป็นสถานะ active ก่อนจึงจะจบงานได้.')
      return
    }

    // BUG-066/070: derive the effective technician delta and final status once
    // so transfers, the availability guard and completion closure all use the
    // same assignment/status the merged save will actually write.
    const { effectiveTechs, addedTechs } = resolveEditTechnicianDelta(editJob, payload, liveJob)
    const finalStatus = resolveEffectiveEditStatus(payload, editJob, liveJob, effectiveTechs)
    const finalIsCompleted = getWorkOrderStatusMeta(finalStatus).isCompleted
    const finalIsActive = canonicalizeTimelineStatus(finalStatus) === 'IN_PROGRESS'
    const guardTechs = finalIsActive && effectiveTechs.length > 0 ? effectiveTechs : addedTechs
    // BUG-081 v2: the target holder is identified from the live merged row and
    // the server lease is only taken when the FINAL merged status is active.
    targetLockHolder = resolveWorkOrderLockHolder(liveJob || editJob, 'WORK_ORDER')
    targetLockTechs = finalIsActive && effectiveTechs.length > 0 ? effectiveTechs : []

    // Transfer planning uses the FINAL merged status: never release sources when
    // the live merged target is finished/paused; only an active target claims
    // and holds the server technician locks.
    const shouldTransferBusyTechs = finalIsActive && effectiveTechs.length > 0
    const { workOrderTransfers, repairTransfers } = shouldTransferBusyTechs
      ? planEditTechnicianTransfers({
          editJob,
          nextTechs: addedTechs,
          techAvailabilityMap,
          allJobs,
          repairRequests,
        })
      : { workOrderTransfers: [], repairTransfers: [] }

    // BUG-044/070: re-check technicians against the fresh availability map
    // (exclude the current WO/linked RR). A failed/unknown repair list or a
    // busy tech that this save is not transferring blocks the edit.
    if (guardTechs.length > 0) {
      const liveJobId = liveJob?.id || liveJob?.WO_ID || liveJob?.wo_id || liveJob?.Job_ID || liveJob?.['Job ID'] || null
      const linkedRepair = (Array.isArray(repairRequests) ? repairRequests : []).find((r) =>
        r && isWorkOrderLinkedToRepair(liveJob, { reqNo: r.request_no, reqId: r.id ?? r._id })
      )
      const meta = liveJob?._rawRepairCommentMeta || null
      const linkedRepairId =
        linkedRepair?.id ?? linkedRepair?.request_no ?? meta?.req_id ?? meta?.reqId ?? meta?.request_id ?? meta?.request_no ?? null
      const freshAvailability = buildTechnicianAvailabilityMap({
        technicians,
        allJobs,
        repairRequests,
        currentJobId: liveJobId,
        currentRepairId: linkedRepairId,
      })
      const plannedSourceIds = [
        ...workOrderTransfers.map((tr) => tr.sourceJob?.id ?? tr.sourceJob?.WO_ID ?? tr.sourceJob?.wo_id ?? tr.sourceJob?.Job_ID ?? tr.sourceJob?.['Job ID']),
        ...repairTransfers.map((tr) => tr.sourceRepair?.id ?? tr.sourceRepair?._id ?? tr.sourceRepair?.request_no),
      ]
      const availabilityWarning = resolveTechnicianAvailabilityWarning({
        techNames: guardTechs,
        availability: freshAvailability,
        repairsLoaded,
        repairsError,
        ignoreBusyJobIds: plannedSourceIds,
      })
      if (availabilityWarning) {
        toast.warning(availabilityWarning.title, availabilityWarning.message)
        return
      }
    }

    if (workOrderTransfers.length > 0 || repairTransfers.length > 0) {
      await releaseTransferredSources({
        workOrderTransfers,
        repairTransfers,
        nowIso: new Date().toISOString(),
        updatedBy: user?.username || user?.full_name || 'ผู้แก้ไข',
        saveJob,
        cylinders,
        repairRequests,
        repairsLoaded,
        repairRequestApi,
        workOrderApi,
        onRepairChanged,
        updateRepairFn,
        syncRepairWoFn,
        succeededWoTransfers: releasedWoTransfers,
        succeededRepairTransfers: releasedRepairTransfers,
        skippedTransfers,
      })
      transfersReleased = true
    }

    // BUG-081 v2: sources were released (and their linked repair syncs awaited)
    // first so the server's live scan no longer sees them; now claim the target.
    if (targetLockTechs.length > 0) {
      const claim = await claimWorkOrderTechLocks({
        holder: targetLockHolder,
        techs: targetLockTechs,
        toast,
      })
      if (!claim.ok) {
        const failedRollbacks = await rollbackSourcesAfterFailure()
        warnFailedTransferRollbacks(toast, failedRollbacks)
        return
      }
      targetLockLeaseId = claim.leaseId
    }

    const newlyAddedTechs = resolveNewlyAddedTechs(editJob, editTechs)
    // The payload is a full-row spread of the modal-open snapshot, so an
    // append-only collection (interruption log or daily log) written by another
    // device while the modal was open would be silently erased once the stale
    // payload passes the CAS at the fresh version. Merge the live row's
    // append-only collections into the payload instead — modal-edited fields
    // (status/techs/dates/comment) always win, and the completion path's
    // deliberate interruption closing is preserved because a changed collection
    // is never overridden.
    payload = mergeLiveAppendOnlyCollections(payload, editJob, liveJob)
    // BUG-067: a stale COMPLETED snapshot must not close/recompute the live
    // interruptions when the final merged row is no longer COMPLETED (a
    // concurrent reopen may have started a new active interruption).
    if (isCompleted && !finalIsCompleted && liveJob && liveJob.Interruption_Logs !== undefined) {
      payload = { ...payload, Interruption_Logs: liveJob.Interruption_Logs }
    }
    // Completing from the edit modal must close interruptions over the *live*
    // log list (which may have gained a concurrently-added entry since the
    // modal opened), not the stale snapshot captured above.
    if (isCompleted && finalIsCompleted) {
      const snapshotLogs = getJobInterruptions(editJob)
      const liveLogs = getJobInterruptions(liveJob)
      const liveClosed = closeActiveInterruptionsAt(
        liveLogs,
        payload.EndTimestamp || new Date().toISOString()
      )
      payload = { ...payload, Interruption_Logs: liveClosed }
      // The duration fields were computed from the modal-open snapshot logs.
      // When a concurrent entry landed on the live row, recompute those fields
      // from the (now closed) live list so Duration/LostDurationHours/etc.
      // account for the full downtime instead of the stale snapshot.
      if (JSON.stringify(snapshotLogs) !== JSON.stringify(liveLogs)) {
        payload = {
          ...payload,
          ...buildCompletionDurationFields(
            computeCompleteDuration(
              { ...payload, Interruption_Logs: liveClosed },
              payload.EndDate,
              toTimeInputValue(payload.EndTime)
            )
          ),
        }
      }
    }
    // Applied last: when the user left the status selector untouched, the live
    // row's status/history/completion meta (and `_wo_meta`) win over the stale
    // modal-open snapshot, so a concurrent completion is not reverted. The
    // explicit `statusTouched` flag decides: an auto IN_PROGRESS <->
    // WAITING_TECH flip from editing technicians is not a status edit, while a
    // deliberate dropdown change keeps the payload exactly as today.
    payload = mergeLiveStatusFields(payload, editJob, liveJob)
    let savedTargetJob
    try {
      savedTargetJob = await saveJob(payload, { expectedUpdatedAt: liveVersion })
    } catch (err) {
      if (err?.code === 'RECORD_CONFLICT') throw createWorkOrderConflictError()
      throw err
    }
    // BUG-081 v2: commit the claimed lease (rekeyed to the persisted row); a
    // final status that is no longer IN_PROGRESS releases the holder's
    // committed locks only after the save landed.
    if (targetLockLeaseId) {
      const leaseId = targetLockLeaseId
      targetLockLeaseId = null
      const lockResult = await finalizePostSaveTechLocks({
        holder: targetLockHolder,
        techs: targetLockTechs,
        leaseId,
        saveJob,
        previousRow: liveJob || editJob,
        savedRow: savedTargetJob,
        toast,
        rowLabel: editJob.Job_ID || editJob['Job ID'] || editJob.WO_ID || editJob.id,
      })
      if (!lockResult.ok) {
        // The target row was saved but the lease could not be confirmed: never
        // report success, sync PM/repair or close on an unconfirmed assignment.
        if (lockResult.leaseLost) {
          if (lockResult.restored) {
            const failedRollbacks = await rollbackSourcesAfterFailure()
            warnFailedTransferRollbacks(toast, failedRollbacks)
          } else {
            // The target may still hold the technicians; putting them back on the
            // sources too would double-assign them. Leave sources released and
            // warn for manual correction.
            warnSourcesKeptReleasedAfterTargetRollbackFailure(toast)
          }
        }
        return
      }
    } else if (targetLockTechs.length === 0) {
      await releaseWorkOrderTechLocks({ holder: targetLockHolder })
    }
    toast.success('แก้ไขข้อมูลใบสั่งงานสำเร็จ', editJob.Job_ID || editJob['Job ID'])

    // The edit succeeded, but a source release lost its CAS race and stayed
    // assigned. Warn once, naming every skipped source; never roll it back.
    if (skippedTransfers.length > 0) {
      toast.warning('คืนช่างจากงานต้นทางไม่สำเร็จ', formatSkippedTransferWarning(skippedTransfers))
    }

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
    // A row deleted by another device (during or right after the live read)
    // must show the deleted-row message and refresh/close, not the generic
    // save error or a conflict prompt for a record that no longer exists.
    // Repair-source errors are not WO missing-row errors (BUG-078).
    const deletedRow = err?.code === 'WORK_ORDER_DELETED' ||
      (!err?.isRepairSourceError && isMissingWorkOrderRowError(err))
    if (targetLockLeaseId) {
      // Target save failed: roll back the lease, then restore the sources and
      // re-claim their locks (BUG-081 v2).
      await releaseWorkOrderTechLocks({
        holder: targetLockHolder,
        techs: targetLockTechs,
        leaseId: targetLockLeaseId,
      })
    }
    let failedRollbacks = []
    if (transfersReleased || releasedWoTransfers.length > 0 || releasedRepairTransfers.length > 0) {
      // Roll back any already-committed source jobs/repairs if a transfer or target save failed.
      // A failed restore leaves the technician released from the source with only a
      // generic error, so collect every failure and warn once.
      failedRollbacks = await rollbackSourcesAfterFailure()
    }
    if (deletedRow) {
      toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
      setEditModalOpen(false)
      setEditJob(null)
    } else {
      toast.error('ไม่สามารถแก้ไขใบสั่งงานได้', err?.message || String(err || ''))
    }
    warnFailedTransferRollbacks(toast, failedRollbacks)
  } finally {
    setEditSubmitting(false)
  }
}
